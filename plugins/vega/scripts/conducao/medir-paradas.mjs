#!/usr/bin/env node
/**
 * medir-paradas.mjs — as paradas por task conduzida saem do registro de perguntas, contra a linha
 * de base (VEGA-39 T24, AC-VEGA39-8, D-VEGA39-9).
 *
 * `medir-paradas.mjs [--desde <AAAA-MM-DD|ISO>] [--ate <AAAA-MM-DD|ISO>] [--ciclo <id>]... [--pasta <log>] [--repo <dir>] [--por-especie] [--json]`
 *
 * Parada = pergunta aberta no registro cujo `ponteiro` nasce da condução (`conducao:<motivo>:<id>` ou
 * `autorizar-ciclo:F<n>`). Task conduzida = task distinta que aparece como objeto no log da
 * condução (`<pasta>/<ciclo>.jsonl`). A janela é UTC, `[desde, ate)`, e vem declarada na saída.
 * O registro é lido por ciclo (`registro.ler({ ciclo })`), nunca inteiro: a leitura inteira trunca
 * nas 2.000 linhas mais novas e a conta saía pequena em silêncio (§2.2#25). Leitura que o registro
 * declara `truncado` sai `ErroDeMedida` (VEGA-42 T2): contar menos sem dizer nunca é medida.
 *
 * `--por-especie` (VEGA-42 T2): abre, por espécie de pergunta (tipo do ponteiro, motivo e hash do título
 * normalizado), quantas de item único com recomendação tiveram a recomendada seguida, o tempo de resposta
 * (avulsas separadas das respondidas em lote: mesmo ciclo, mesmo minuto UTC) e o histórico de avisos da
 * vigia. Nunca leva texto de pergunta; pergunta com `has_patient_data` diferente de `false` fica fora.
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
import { createHash } from "node:crypto";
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

// ── por espécie (VEGA-42 T2) ────────────────────────────────────────────────

/** Título sem acento, minúsculo, com número e id colapsados: a mesma espécie volta com outro número de decisão. */
export function tituloNormalizado(titulo) {
  return String(titulo ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\b[a-z]*\d[a-z0-9-]*\b/g, "#")
    .replace(/\s+/g, " ")
    .trim();
}

const hashDe = (texto) => createHash("sha256").update(texto).digest("hex").slice(0, 12);

/** Percentil por posto mais próximo (`p` em 0..1) de uma lista de números; vazio ⇒ null. */
export function percentil(valores, p) {
  if (valores.length === 0) return null;
  const v = [...valores].sort((a, b) => a - b);
  return v[Math.min(v.length - 1, Math.max(0, Math.ceil(p * v.length) - 1))];
}

const distribuicao = (minutos) => ({ n: minutos.length, p50: percentil(minutos, 0.5), p75: percentil(minutos, 0.75), p90: percentil(minutos, 0.9), max: percentil(minutos, 1) });

const tipoDoPonteiro = (ponteiro) => {
  const p = String(ponteiro ?? "");
  if (!p) return "comum";
  if (/^p-[0-9a-f]+$/.test(p)) return "ligada-a-pergunta";
  return p.includes(":") ? p.split(":")[0] : "outro";
};

/**
 * A letra que a resposta escolheu: `escolha` quando o registro a leu; senão o literal que é só uma letra
 * (`a`, `12a`) ou `sim` (que aceita a recomendada). Qualquer outro literal (lote, texto) volta `null`:
 * não se adivinha a escolha, conta-se à parte (`sem_leitura`). Só em memória: o literal nunca sai.
 */
export function escolhaDaResposta(resp) {
  if (typeof resp?.escolha === "string" && resp.escolha) return resp.escolha;
  const lit = String(resp?.resposta_literal ?? "").trim().toLowerCase();
  if (lit === "sim") return "sim";
  const m = /^(?:d?\d+)?\s*\(?([a-z])\)?$/.exec(lit);
  return m ? m[1] : null;
}

const recomendadaDe = (ab, resp) => {
  const item = ab.itens?.length === 1 ? ab.itens[0] : null;
  return item?.recomendada ?? (ab.itens?.length === 1 ? ab.recomendada : null) ?? resp?.recomendada ?? null;
};

/**
 * Por espécie, puro. `eventos`: abertura e resposta do registro (todos os ciclos lidos); `logs` como em
 * `medirParadas`. Só conta pergunta com abertura na janela e `has_patient_data === false`; de item único e
 * com recomendada, a taxa é `seguiram / com_recomendada` (seguiu = a escolha única igual à recomendada).
 */
export function medirPorEspecie({ eventos, logs = [], desde = null, ate = null }) {
  const abertas = new Map();
  const respostas = new Map();
  for (const e of eventos) {
    if (e?.evento === "abertura" && !abertas.has(e.pergunta_id)) abertas.set(e.pergunta_id, e);
    else if (e?.evento === "resposta" && !respostas.has(e.pergunta_id)) respostas.set(e.pergunta_id, e);
  }
  let foraPorPaciente = 0;
  const especies = new Map();
  const respondidas = [];
  for (const [id, ab] of abertas) {
    if (!naJanela(ab.carimbo, desde, ate)) continue;
    if (ab.has_patient_data !== false) {
      foraPorPaciente += 1;
      continue;
    }
    const resp = respostas.get(id) ?? null;
    const motivos = motivosDoPonteiro(ab.ponteiro);
    const chave = `${tipoDoPonteiro(ab.ponteiro)}|${motivos ? motivos.join(".") : "-"}|${hashDe(tituloNormalizado(ab.titulo))}`;
    const e = especies.get(chave) ?? { tipo: tipoDoPonteiro(ab.ponteiro), motivo: motivos ? motivos.join(".") : null, titulo_hash: hashDe(tituloNormalizado(ab.titulo)), perguntas: 0, respondidas: 0, item_unico_com_recomendada: 0, recomendada_seguida: 0, sem_leitura: 0 };
    especies.set(chave, e);
    e.perguntas += 1;
    if (resp) {
      e.respondidas += 1;
      const t0 = Date.parse(ab.carimbo ?? "");
      const t1 = Date.parse(resp.carimbo ?? "");
      if (!Number.isNaN(t0) && !Number.isNaN(t1) && t1 >= t0) respondidas.push({ ciclo: ab.ciclo ?? "", minuto: Math.floor(t1 / 60000), min: (t1 - t0) / 60000 });
    }
    const rec = ab.itens?.length === 1 ? recomendadaDe(ab, resp) : null;
    if (rec && resp) {
      e.item_unico_com_recomendada += 1;
      const esc = resp.alternativa_livre ? null : escolhaDaResposta(resp);
      if (esc === null && !resp.alternativa_livre) e.sem_leitura += 1;
      else if (esc === rec || esc === "sim") e.recomendada_seguida += 1;
    }
  }
  const lista = [...especies.values()]
    .map((e) => ({ ...e, taxa_recomendada_seguida: e.item_unico_com_recomendada - e.sem_leitura === 0 ? null : e.recomendada_seguida / (e.item_unico_com_recomendada - e.sem_leitura) }))
    .sort((a, b) => b.item_unico_com_recomendada - a.item_unico_com_recomendada || b.perguntas - a.perguntas || a.titulo_hash.localeCompare(b.titulo_hash));
  // Lote: duas ou mais respostas do mesmo ciclo no mesmo minuto UTC.
  const porMinuto = new Map();
  for (const r of respondidas) porMinuto.set(`${r.ciclo}|${r.minuto}`, (porMinuto.get(`${r.ciclo}|${r.minuto}`) ?? 0) + 1);
  const emLote = respondidas.filter((r) => porMinuto.get(`${r.ciclo}|${r.minuto}`) > 1).map((r) => r.min);
  const avulsas = respondidas.filter((r) => porMinuto.get(`${r.ciclo}|${r.minuto}`) === 1).map((r) => r.min);

  const avisosPorEstado = {};
  const porCicloDia = new Map();
  let avisos = 0;
  let lembretes = 0;
  for (const { ciclo, linhas } of logs) {
    for (const l of linhas) {
      if (l.linha !== "evento" || l.acao !== "aviso-da-vigia" || !naJanela(l.quando, desde, ate)) continue;
      avisos += 1;
      const estado = l.atributos?.estado ?? "desconhecido";
      avisosPorEstado[estado] = (avisosPorEstado[estado] ?? 0) + 1;
      if ((l.atributos?.vezes ?? 1) > 1) lembretes += 1;
      const k = `${ciclo}|${l.atributos?.dia ?? String(l.quando).slice(0, 10)}`;
      porCicloDia.set(k, (porCicloDia.get(k) ?? 0) + 1);
    }
  }
  const diarios = [...porCicloDia.values()];
  return {
    perguntas_na_janela: [...abertas.values()].filter((a) => naJanela(a.carimbo, desde, ate)).length,
    fora_por_dado_de_paciente: foraPorPaciente,
    especies: lista,
    total: {
      item_unico_com_recomendada: lista.reduce((s, e) => s + e.item_unico_com_recomendada, 0),
      recomendada_seguida: lista.reduce((s, e) => s + e.recomendada_seguida, 0),
      sem_leitura: lista.reduce((s, e) => s + e.sem_leitura, 0),
    },
    tempo_de_resposta_min: { avulsas: distribuicao(avulsas), em_lote: distribuicao(emLote) },
    avisos: { total: avisos, lembretes, por_estado: avisosPorEstado, por_ciclo_e_dia: distribuicao(diarios) },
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
  if (r.por_especie) {
    const e = r.por_especie;
    const d = (x) => `n ${x.n} · p50 ${x.p50 ?? "-"} · p75 ${x.p75 ?? "-"} · p90 ${x.p90 ?? "-"} · max ${x.max ?? "-"}`;
    l.push(
      `por_especie: ${e.especies.length} espécies · ${e.total.recomendada_seguida} de ${e.total.item_unico_com_recomendada} com a recomendada seguida (sem leitura da escolha: ${e.total.sem_leitura}) · ${e.fora_por_dado_de_paciente} fora por dado de paciente`,
      ...e.especies.map((x) => `  - ${x.tipo}|${x.motivo ?? "-"}|${x.titulo_hash}: ${x.recomendada_seguida} de ${x.item_unico_com_recomendada} (perguntas ${x.perguntas})`),
      `tempo_de_resposta_min avulsas: ${d(e.tempo_de_resposta_min.avulsas)}`,
      `tempo_de_resposta_min em_lote: ${d(e.tempo_de_resposta_min.em_lote)}`,
      `avisos: ${e.avisos.total} (lembretes ${e.avisos.lembretes}) · por ciclo e dia: ${d(e.avisos.por_ciclo_e_dia)}`,
    );
  }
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
export async function medir({ lerEventos, pasta, ciclos = null, desde = null, ate = null, porEspecie = false }) {
  const lista = ciclos?.length ? ciclos : ciclosDoLog(pasta);
  if (lista.length === 0) throw new ErroDeMedida(`nenhum ciclo no log da condução (${pasta})`);
  const aberturas = [];
  const todos = [];
  const logs = [];
  for (const ciclo of lista) {
    let lido;
    try {
      lido = await lerEventos(ciclo);
    } catch (e) {
      throw new ErroDeMedida(`registro de perguntas ilegível (${ciclo}): ${e?.message ?? String(e)}`);
    }
    if (lido?.sem_registro) throw new ErroDeMedida(`registro de perguntas fora do ar (${ciclo}): ${lido.motivo ?? "sem_registro"}`);
    // Leitura cortada no teto conta menos em silêncio: erro nomeado (débito debito-vega-o-medidor-de-paradas-ignora-registro-truncado).
    if (lido?.truncado) throw new ErroDeMedida(`registro de perguntas truncado (${ciclo}): a leitura passou do teto de linhas e a conta sairia menor; medida recusada`);
    if (!Array.isArray(lido?.eventos)) throw new ErroDeMedida(`registro de perguntas sem lista de eventos (${ciclo}): medida recusada`);
    for (const e of lido.eventos) {
      todos.push(e);
      if (e?.evento === "abertura") aberturas.push(e);
    }
    logs.push({ ciclo, linhas: lerLog(path.join(pasta, `${ciclo}.jsonl`)) });
  }
  const r = medirParadas({ aberturas, logs, desde, ate });
  return porEspecie ? { ...r, por_especie: medirPorEspecie({ eventos: todos, logs, desde, ate }) } : r;
}

const USO = "uso: medir-paradas.mjs [--desde <AAAA-MM-DD>] [--ate <AAAA-MM-DD>] [--ciclo <id>]... [--pasta <log>] [--repo <dir>] [--por-especie] [--json]\n";

export function parsear(argv) {
  const o = { json: false, ciclos: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") o.json = true;
    else if (a === "--por-especie") o.porEspecie = true;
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
      porEspecie: o.porEspecie === true,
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
