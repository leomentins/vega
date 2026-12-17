#!/usr/bin/env node
/**
 * medir-paradas.mjs — as paradas por task conduzida saem do registro de perguntas, contra a linha
 * de base (VEGA-39 T24, AC-VEGA39-8, D-VEGA39-9).
 *
 * `medir-paradas.mjs [--desde <AAAA-MM-DD|ISO>] [--ate <AAAA-MM-DD|ISO>] [--ciclo <id>]... [--pasta <log>] [--repo <dir>] [--json]`
 *
 * Parada = pergunta aberta no registro cujo `ponteiro` nasce da condução (`conducao:<motivo>:<id>` ou
 * `autorizar-ciclo:F<n>`). Task conduzida = task distinta que aparece como objeto no log da
 * condução (`<pasta>/<ciclo>.jsonl`). A janela é UTC, `[desde, ate)`, e vem declarada na saída.
 * O registro é lido por ciclo (`registro.ler({ ciclo })`), nunca inteiro: a leitura inteira trunca
 * nas 2.000 linhas mais novas e a conta saía pequena em silêncio (§2.2#25).
 *
 * Cada parada se separa por MOTIVO em `julgamento` (o operador decide algo que só ele decide),
 * `protocolo` (defeito do motor ou do ambiente que ele não conferiu: a pergunta não pedia
 * julgamento) ou `nao-classificado` (motivo que as tabelas abaixo não conhecem: aparece na saída,
 * nunca é forçado para um lado). A tabela é leitura inicial; mudar de lado é editar a constante.
 * Baseline: 29 paradas de protocolo em 567 tasks (20/11/2026, §2.2#26) — o número comparável é
 * `protocolo_por_task`, não o total.
 *
 * Registro ilegível (fora do ar, ciclo sem leitura) ou sem nenhuma abertura sai ERRO, nunca zero;
 * janela sem task conduzida também: dividir por zero não é "0 por task".
 *
 * Medidor, não guard: só lê. Sem rede nem credencial do banco do harness ⇒ erro do verbo.
 *
 * ── WIRING (script-created-without-invoker) ──
 *   1. PRODUÇÃO — o detector `paradas-por-task` do passe de harness do projeto (a lista `detectores.mjs`
 *      da skill harness-pass) roda este arquivo com `--desde {desde14}`.
 *   2. `__tests__/medir-paradas.test.mjs` — registro e log de fixture, janela e contagem conhecidas.
 */
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { lerAdaptador } from "./adaptador.mjs";
import { lerLog } from "./log-eventos.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ_PADRAO = path.resolve(AQUI, "..", "..", "..", "..", "..");

/** A linha de base de 20/11/2026: 29 paradas de protocolo em 567 tasks conduzidas (§2.2#26). */
export const LINHA_DE_BASE = Object.freeze({ paradas: 29, tasks: 567, por_task: 29 / 567, data: "2026-11-20" });

/** O operador decide algo que só ele decide (plano, sensível, sim do ciclo, conferência). */
export const MOTIVOS_DE_JULGAMENTO = Object.freeze([
  "autorizar-ciclo",
  "plano-mudou",
  "canonico-do-ciclo",
  "caminho-clinico-fora-dos-outputs",
  "define-a-parada",
  "task-sensivel",
  "pergunta-da-filha",
  "conferencia-do-operador",
  // Só no histórico: desde o hotfix trazer-sem-pergunta (16/12/2026) o `trazer` avisa e não abre esta parada.
  "trazer-exige-aprovacao",
  "trazida-sem-conferencia",
  "approval-fora-do-rito",
  "ci-vermelho",
  "publicacao",
  "publicacao-pendente",
  "publicacao-do-ciclo",
  "fechar-fase",
  "replano",
  "intra-plan",
  // A parada por falha de quem executa sai na terceira falha (VEGA-40 T5, D-VEGA40-5); `segunda-falha` fica
  // como histórico, para o log de antes do corte seguir contado como julgamento.
  "terceira-falha",
  "segunda-falha",
  "teto-de-falhas",
  "teto-de-rodadas",
]);

/** Defeito do motor ou do ambiente que ele não conferiu: nenhum pedia julgamento (débito `ae-vega-conducao-paradas-de-protocolo-restantes`). */
export const MOTIVOS_DE_PROTOCOLO = Object.freeze([
  // os nove que a linha de base de 20/11/2026 contou
  "marcador-invalido",
  "conflito",
  "sem-saida",
  "pre-voo",
  "pergunta-sem-aviso",
  "condutora-caida",
  "copia-diverge-do-head",
  "passagem-sem-posse",
  "niveis-nao-tres",
  // os quatro consertados na fonte pelo hotfix conducao-corta-paradas-de-regra: devem ficar perto de 0
  "entrada-invalida",
  "tentativa-ja-existe",
  "tentativa-sem-filha",
  "binario-ausente",
  // o mesmo gênero, vistos no log depois da linha de base
  "niveis",
  "prazo-vencido",
  "ci-sem-run",
  "sem-carimbo",
  "filha-esperando-clique",
  "ramo-preso",
  "posse-na-maestra",
  "linhagem-ausente",
  "faixa-fora-do-marcador",
  "merge-do-main-exige-fast-forward",
  "revert-em-conflito",
  "trazida-sem-revert",
  "fase-reaberta-sem-fechamento",
]);

export class ErroDeMedida extends Error {}

const ISO_DIA = /^\d{4}-\d{2}-\d{2}$/;

/** `--desde`/`--ate`: dia UTC (`AAAA-MM-DD`, meia-noite UTC) ou ISO completo; vazio ⇒ sem limite. */
export function instante(valor, nome) {
  if (valor === undefined || valor === null || valor === "") return null;
  const t = Date.parse(ISO_DIA.test(valor) ? `${valor}T00:00:00.000Z` : /(Z|[+-]\d{2}:?\d{2})$/.test(valor) ? valor : `${valor}Z`);
  if (Number.isNaN(t)) throw new ErroDeMedida(`${nome}: data ilegível (${valor})`);
  return t;
}

const naJanela = (carimbo, desde, ate) => {
  const t = Date.parse(carimbo ?? "");
  if (Number.isNaN(t)) return false;
  return (desde === null || t >= desde) && (ate === null || t < ate);
};

/** Os motivos do ponteiro da parada (`a.b` do `a+b`); `null` se o ponteiro não nasceu da condução. */
export function motivosDoPonteiro(ponteiro) {
  const p = String(ponteiro ?? "");
  if (/^autorizar-ciclo:F\d{1,2}$/.test(p)) return ["autorizar-ciclo"];
  const m = /^conducao:([a-z0-9][a-z0-9.-]*):/.exec(p);
  return m ? m[1].split(".") : null;
}

/** Natureza de uma parada pelos motivos dela: protocolo vence (basta um), julgamento só se todos são. */
export function naturezaDe(motivos) {
  if (motivos.some((m) => MOTIVOS_DE_PROTOCOLO.includes(m))) return "protocolo";
  if (motivos.every((m) => MOTIVOS_DE_JULGAMENTO.includes(m))) return "julgamento";
  return "nao-classificado";
}

const temProEContra = (abertura) => {
  const opcoes = (abertura.itens ?? []).flatMap((it) => it?.opcoes ?? []);
  return opcoes.length > 0 && opcoes.every((o) => typeof o?.pro === "string" && o.pro && typeof o?.contra === "string" && o.contra);
};

/**
 * Conta puro: `aberturas` (eventos `abertura` do registro, de todos os ciclos lidos) e `linhasDoLog`
 * (`{ ciclo, linhas }` por ciclo). Devolve a medida; recusa o que não dá para dividir.
 */
export function medirParadas({ aberturas, logs, desde = null, ate = null }) {
  if (aberturas.length === 0) throw new ErroDeMedida("registro de perguntas sem nenhuma abertura: medida recusada (zero lido não é zero parada)");
  const tasks = new Set();
  let paradasNoLog = 0;
  for (const { linhas } of logs) {
    for (const l of linhas) {
      if (l.linha !== "evento" || !naJanela(l.quando, desde, ate)) continue;
      for (const o of l.objetos ?? []) if (o?.tipo === "task") tasks.add(o.id);
      if (l.acao === "pergunta" && l.atributos?.destinatario === "operador") paradasNoLog += 1;
    }
  }
  if (tasks.size === 0) throw new ErroDeMedida("nenhuma task conduzida no log da janela: medida recusada (não há por quê dividir)");

  const porMotivo = {};
  const natureza = { protocolo: 0, julgamento: 0, "nao-classificado": 0 };
  let julgamentoComProEContra = 0;
  let paradas = 0;
  const vistas = new Set();
  for (const a of aberturas) {
    const motivos = motivosDoPonteiro(a.ponteiro);
    if (!motivos || !naJanela(a.carimbo, desde, ate) || vistas.has(a.pergunta_id)) continue;
    vistas.add(a.pergunta_id);
    paradas += 1;
    const n = naturezaDe(motivos);
    natureza[n] += 1;
    for (const m of motivos) porMotivo[m] = (porMotivo[m] ?? 0) + 1;
    if (n === "julgamento" && temProEContra(a)) julgamentoComProEContra += 1;
  }
  const t = tasks.size;
  const protocoloPorTask = natureza.protocolo / t;
  const base = LINHA_DE_BASE.por_task;
  return {
    janela_utc: { desde: desde === null ? null : new Date(desde).toISOString(), ate: ate === null ? null : new Date(ate).toISOString() },
    tasks_conduzidas: t,
    paradas,
    paradas_no_log: paradasNoLog,
    // o registro nasce depois do log em alguns ciclos: a lacuna é dita, nunca somada
    sem_registro_das_do_log: Math.max(0, paradasNoLog - paradas),
    por_natureza: natureza,
    // uma parada com motivos juntos (a+b) conta em cada um: a soma passa de `paradas`
    por_motivo: Object.fromEntries(Object.entries(porMotivo).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))),
    paradas_por_task: paradas / t,
    protocolo_por_task: protocoloPorTask,
    julgamento_com_pro_e_contra: julgamentoComProEContra,
    julgamento_sem_pro_e_contra: natureza.julgamento - julgamentoComProEContra,
    linha_de_base: { ...LINHA_DE_BASE },
    contra_a_base: protocoloPorTask < base ? "abaixo" : protocoloPorTask === base ? "igual" : "acima",
  };
}

const F = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(4));

export function formatar(r) {
  const l = [
    `janela_utc: ${r.janela_utc.desde ?? "(sem início)"} .. ${r.janela_utc.ate ?? "(sem fim)"}`,
    `tasks_conduzidas: ${r.tasks_conduzidas}`,
    `paradas: ${r.paradas} (no log: ${r.paradas_no_log}; sem registro: ${r.sem_registro_das_do_log})`,
    `por_natureza: protocolo ${r.por_natureza.protocolo} · julgamento ${r.por_natureza.julgamento} · nao-classificado ${r.por_natureza["nao-classificado"]}`,
    `paradas_por_task: ${F(r.paradas_por_task)}`,
    `protocolo_por_task: ${F(r.protocolo_por_task)} (base ${F(r.linha_de_base.por_task)}: ${r.linha_de_base.paradas} em ${r.linha_de_base.tasks} tasks, ${r.linha_de_base.data})`,
    `julgamento_com_pro_e_contra: ${r.julgamento_com_pro_e_contra} de ${r.por_natureza.julgamento}`,
    ...Object.entries(r.por_motivo).map(([m, n]) => `  - ${m}: ${n}`),
    `contra_a_base: ${r.contra_a_base}`,
  ];
  return l.join("\n");
}

/** Os ciclos com log na pasta (o nome do arquivo é o ciclo). */
export function ciclosDoLog(pasta) {
  if (!existsSync(pasta)) throw new ErroDeMedida(`pasta do log da condução ausente: ${pasta}`);
  return readdirSync(pasta)
    .filter((f) => f.endsWith(".jsonl"))
    .map((f) => f.slice(0, -".jsonl".length))
    .sort();
}

/**
 * Lê o registro por ciclo e o log, e mede. `lerEventos(ciclo)` = `async → { eventos, sem_registro, motivo }`
 * (o `registro.ler({ ciclo })` do comando da pergunta).
 */
export async function medir({ lerEventos, pasta, ciclos = null, desde = null, ate = null }) {
  const lista = ciclos?.length ? ciclos : ciclosDoLog(pasta);
  if (lista.length === 0) throw new ErroDeMedida(`nenhum ciclo no log da condução (${pasta})`);
  const aberturas = [];
  const logs = [];
  for (const ciclo of lista) {
    let lido;
    try {
      lido = await lerEventos(ciclo);
    } catch (e) {
      throw new ErroDeMedida(`registro de perguntas ilegível (${ciclo}): ${e?.message ?? String(e)}`);
    }
    if (lido?.sem_registro) throw new ErroDeMedida(`registro de perguntas fora do ar (${ciclo}): ${lido.motivo ?? "sem_registro"}`);
    for (const e of lido?.eventos ?? []) if (e?.evento === "abertura") aberturas.push(e);
    logs.push({ ciclo, linhas: lerLog(path.join(pasta, `${ciclo}.jsonl`)) });
  }
  return medirParadas({ aberturas, logs, desde, ate });
}

const USO = "uso: medir-paradas.mjs [--desde <AAAA-MM-DD>] [--ate <AAAA-MM-DD>] [--ciclo <id>]... [--pasta <log>] [--repo <dir>] [--json]\n";

export function parsear(argv) {
  const o = { json: false, ciclos: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") o.json = true;
    else if (["--desde", "--ate", "--ciclo", "--pasta", "--repo"].includes(a)) {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) return { erro: `${a} exige valor` };
      if (a === "--ciclo") o.ciclos.push(v);
      else o[a.slice(2)] = v;
    } else return { erro: `argumento desconhecido: ${a}` };
  }
  return { opcoes: o };
}

/** O leitor real: o registro que o adaptador do projeto em `repo` declara, lido por ciclo. */
export async function leitorDoProjeto(repo) {
  const { registroDoProjeto } = await import("../pergunta/comando.mjs");
  const registro = await registroDoProjeto(repo);
  return (ciclo) => registro.ler({ ciclo });
}

export async function principal(argv, { stdout = process.stdout, stderr = process.stderr, lerEventos = undefined } = {}) {
  const { erro, opcoes: o } = parsear(argv);
  if (erro) {
    stderr.write(`${erro}\n${USO}`);
    return 2;
  }
  try {
    const repo = path.resolve(o.repo ?? RAIZ_PADRAO);
    const leitor = lerEventos ?? (await leitorDoProjeto(repo));
    const r = await medir({
      lerEventos: leitor,
      pasta: o.pasta ?? lerAdaptador(repo).pastaDoLog, // só sem --pasta
      ciclos: o.ciclos,
      desde: instante(o.desde, "--desde"),
      ate: instante(o.ate, "--ate"),
    });
    stdout.write(`${o.json ? JSON.stringify(r, null, 2) : formatar(r)}\n`);
    return 0;
  } catch (e) {
    stderr.write(`medir-paradas: ${e?.message ?? String(e)}\n`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await principal(process.argv.slice(2));
}
