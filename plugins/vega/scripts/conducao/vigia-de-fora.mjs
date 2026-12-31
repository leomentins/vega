#!/usr/bin/env node
/**
 * vigia-de-fora.mjs — a checagem de fora da condução (VEGA-37 T22, D-VEGA37-15, D-VEGA37-24).
 *
 * Roda fora de toda sessão, por um temporizador do servidor que o projeto instala. Lê os logs da
 * condução, chama `vigia.mjs` por ciclo e, para cada ciclo parado, manda o aviso direto ao celular
 * do operador por ntfy, sem abrir sessão, respeitando a dobra e o teto do dia que a vigia decide.
 * Neutro de projeto: a pasta do log vem da declaração (`lerAdaptador`); o tópico e o modo vêm de
 * arquivos que quem instala nomeia.
 *
 * Texto do aviso: molde fixo, só com campos validados — ciclo pelo padrão de id, fase `F\d{1,2}`
 * ou `fechamento`, estado do enum da vigia, minutos inteiros. Nenhum texto livre do log entra, e o
 * envio não lê transcript. Dois moldes: o da queda (`montarAviso`) e o da pergunta aberta ao
 * operador (`montarAvisoDePergunta`, hotfix vigia-de-fora-avisa-pergunta) — este sem título nem
 * texto da pergunta e sem o id da decisão, que é opaco (`d-<hex>`) e não diz nada ao operador.
 *
 * Tópico: lido de arquivo fora do repositório (`--topico <arquivo>`), nunca do git. Arquivo
 * ausente, ilegível ou fora do padrão ⇒ `canal-indisponivel` no log da vigia e o aviso NÃO conta
 * como enviado (o `aviso-da-vigia` só se grava depois do envio aceito).
 *
 * Só avisa pergunta que segue esperando o operador deste celular (hotfix vega-aviso-so-verdadeiro,
 * 23/12/2026: 12 dos 23 avisos de uma noite eram de pergunta morta). Fica fora a do registro cujo
 * ciclo fechou, cujo dono é outro operador, ou cuja sessão já recebeu fala do operador depois da
 * abertura; e o log de ciclo que não existe no git. Para isso a checagem lê o transcript local, só
 * para saber SE houve fala: nenhum texto dele sai daqui. O aviso já entregue da pergunta que morreu
 * é limpo no celular.
 *
 * O encerramento provado no principal do origin fica guardado no log da vigia (`encerrados.json`) e o
 * log do ciclo nem se relê, enquanto a chave não muda: ponta do log, sha do principal e refs do ciclo.
 * Ciclo reaberto troca uma das três e volta sozinho. Log com aviso nas últimas 24 h é sempre relido.
 *
 * Modo (`--modo <arquivo>`, lido a cada checagem): `ligado` avisa; `seco` decide e registra
 * (`queda`, checagem com motivo `seco`) sem avisar. Arquivo ausente ou valor desconhecido = `seco`,
 * com o motivo na linha da checagem.
 *
 * CLI (uma linha JSON no stdout):
 *   vigia-de-fora.mjs checar --repo R --topico ARQ --modo ARQ [--servidor URL] [--agora ISO]
 *   vigia-de-fora.mjs falha  --repo R [--agora ISO]   # ExecStopPost do serviço que caiu
 * Saída: 0 checagem feita (mesmo com canal indisponível) · 1 erro.
 */
import { perguntasFechadas } from "../pergunta/escolhas.mjs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
// O adaptador só serve ao encerramento do ciclo (sem ramo, plano arquivado): falha de carga dele não derruba a vigia.
let modoDoCiclo = null;
let codigoDoAdaptador = null;
try {
  ({ modoDoCiclo, codigoDoAdaptador } = await import("./adaptador.mjs"));
} catch {
  modoDoCiclo = null;
  codigoDoAdaptador = null;
}
import { fileURLToPath } from "node:url";
import { BOTOES } from "./botoes.mjs";
import * as logEventos from "./log-eventos.mjs";
import { shasAlheios } from "./marcas.mjs";
import * as vigia from "./vigia.mjs";

export const MODOS = Object.freeze(["seco", "ligado"]);
export const MODO_PADRAO = "seco";
export const SERVIDOR_PADRAO = "https://ntfy.sh";
/** "Ciclo" das linhas da vigia que não são de ciclo nenhum (falha do serviço). */
export const CICLO_DO_SERVICO = "vigia-de-fora";
/** Evento do log do ciclo: o aviso de pergunta já entregue foi limpo no celular (a pergunta foi respondida). */
export const ACAO_AVISO_LIMPO = "aviso-limpo";
// O slug é opcional (hotfix vega-sem-ramo-principal-preso): projeto consumidor nomeia o ciclo só `ATLAS-3`.
// O id da era antiga é letras e número colados (`L4-exames-…`, `N7-…`), sem o `-<n>`
// (hotfix vigia-de-fora-avisa-pergunta: o L4 fechado saía como queda porque o id recusava aqui).
/** Id de pergunta do registro (`p-<hex>`): o rótulo do aviso da pergunta sem ciclo conduzido. */
const PADRAO_PERGUNTA = /^p-[0-9a-f]{16}$/;
const PADRAO_CICLO = /^(?:[A-Z][A-Z0-9]*-\d{1,4}|[A-Z]{1,8}\d{1,4})(?:-[a-z0-9][a-z0-9-]{0,80})?$/;
const PADRAO_TASK = /^T\d{1,3}$/;
const PADRAO_FASE = /^(F\d{1,2}|fechamento)$/;
/** Tópico do ntfy: só o alfabeto que o ntfy aceita, sem barra nem espaço. */
const PADRAO_TOPICO = /^[A-Za-z0-9_-]{1,64}$/;
const PRAZO_ENVIO_MS = 10_000;
const DIA_MS = 24 * 60 * 60_000;
const ARQUIVO_DOS_ENCERRADOS = "encerrados.json";
/** Sobe quando o critério do encerramento ou a chave mudam: o guardado antigo deixa de valer. */
const VERSAO_DOS_ENCERRADOS = 1;

/** Erro do próprio código, que não pode sair como registro fora do ar. */
const ehErroDePrograma = (e) => [TypeError, ReferenceError, SyntaxError, RangeError].some((c) => e instanceof c);

/** Modo lido do arquivo; ausente ou desconhecido cai em `seco`, com o motivo. */
export function lerModo(arquivo) {
  if (!arquivo || !existsSync(arquivo)) return { modo: MODO_PADRAO, motivo: "modo-ausente" };
  let bruto;
  try {
    bruto = readFileSync(arquivo, "utf8").trim();
  } catch {
    return { modo: MODO_PADRAO, motivo: "modo-ilegivel" };
  }
  return MODOS.includes(bruto) ? { modo: bruto, motivo: null } : { modo: MODO_PADRAO, motivo: "modo-desconhecido" };
}

/** Tópico lido do arquivo fora do repositório; `null` com o motivo quando não serve. */
export function lerTopico(arquivo) {
  if (!arquivo) return { topico: null, motivo: "topico-sem-arquivo" };
  let bruto;
  try {
    bruto = readFileSync(arquivo, "utf8").trim();
  } catch {
    return { topico: null, motivo: existsSync(arquivo) ? "topico-ilegivel" : "topico-ausente" };
  }
  return PADRAO_TOPICO.test(bruto) ? { topico: bruto, motivo: null } : { topico: null, motivo: "topico-fora-do-padrao" };
}

/** Fase do sinal de vida (objeto `fase` da linha), ou `null`. */
export function faseDaVida(linhaVida) {
  for (const o of linhaVida?.objetos ?? []) {
    if (o?.tipo !== "fase" || typeof o.id !== "string") continue;
    const m = /(F\d{1,2})$/.exec(o.id);
    if (m) return m[1];
  }
  return null;
}

/** Minutos inteiros na unidade que se lê de relance: `12 min`, `5 h`, `4 dias`. */
export function duracaoLegivel(min) {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} h`;
  return `${Math.floor(h / 24)} dias`;
}

/** O nome que o celular mostra: a pergunta sem ciclo sai como sessão avulsa, nunca como o id opaco. */
const nomeNoAviso = (ciclo) => (PADRAO_PERGUNTA.test(ciclo) ? "sessão avulsa" : ciclo);

/**
 * Título e corpo do aviso, no molde fixo. Campo que não casa o padrão recusa o aviso inteiro —
 * nunca vai texto do log ao celular.
 */
export function montarAviso({ ciclo, fase, estado, silencioMin, vezes }) {
  if (typeof ciclo !== "string" || !PADRAO_CICLO.test(ciclo)) throw new Error("aviso recusado: ciclo fora do padrão");
  if (fase !== null && fase !== undefined && (typeof fase !== "string" || !PADRAO_FASE.test(fase))) throw new Error("aviso recusado: fase fora do padrão");
  if (!vigia.ESTADOS.includes(estado)) throw new Error("aviso recusado: estado fora do enum");
  const min = Math.floor(Number(silencioMin));
  if (!Number.isFinite(min) || min < 0) throw new Error("aviso recusado: minutos ilegíveis");
  const n = Number.isInteger(vezes) && vezes > 0 ? vezes : 1;
  const onde = fase ? `${ciclo} ${fase}` : ciclo;
  return {
    titulo: `Condução parada: ${onde}`,
    corpo: `${onde} sem sinal de vida há ${duracaoLegivel(min)} (estado ${estado}).${n > 1 ? " Lembrete." : ""}`,
  };
}

/** Aviso de pergunta aberta, no molde fixo: só ciclo, fase e minutos — nunca o texto da pergunta. */
export function montarAvisoDePergunta({ ciclo, fase, silencioMin, vezes }) {
  if (typeof ciclo !== "string" || !(PADRAO_CICLO.test(ciclo) || PADRAO_PERGUNTA.test(ciclo))) throw new Error("aviso recusado: ciclo fora do padrão");
  if (fase !== null && fase !== undefined && (typeof fase !== "string" || !PADRAO_FASE.test(fase))) throw new Error("aviso recusado: fase fora do padrão");
  const min = Math.floor(Number(silencioMin));
  if (!Number.isFinite(min) || min < 0) throw new Error("aviso recusado: minutos ilegíveis");
  const n = Number.isInteger(vezes) && vezes > 0 ? vezes : 1;
  const nome = nomeNoAviso(ciclo);
  const onde = fase ? `${nome} ${fase}` : nome;
  return { titulo: `Pergunta aberta: ${onde}`, corpo: `Espera a sua resposta há ${duracaoLegivel(min)}.${n > 1 ? " Lembrete." : ""}`, tags: "question" };
}

/**
 * Aviso único de várias perguntas abertas da mesma janela: só os ids de ciclo (com a task, quando
 * o log a tem) e a contagem. Nunca título nem espécie em texto — o corpo vai ao `ntfy.sh`.
 */
export function montarAvisoAgrupado({ itens }) {
  if (!Array.isArray(itens) || itens.length < 2) throw new Error("aviso recusado: grupo com menos de duas perguntas");
  const ids = itens.map(({ ciclo, task }) => {
    if (typeof ciclo !== "string" || !(PADRAO_CICLO.test(ciclo) || PADRAO_PERGUNTA.test(ciclo))) throw new Error("aviso recusado: ciclo fora do padrão");
    if (task !== null && task !== undefined && (typeof task !== "string" || !PADRAO_TASK.test(task))) throw new Error("aviso recusado: task fora do padrão");
    return task ? `${nomeNoAviso(ciclo)} ${task}` : nomeNoAviso(ciclo);
  });
  return { titulo: `${itens.length} perguntas abertas`, corpo: `${itens.length} perguntas esperam o operador: ${ids.join(", ")}.`, tags: "question" };
}

/** Task do objeto `task` da linha de pergunta (`T<n>` no fim do id), ou `null`. */
export function taskDaPergunta(linha) {
  for (const o of linha?.objetos ?? []) {
    if (o?.tipo !== "task" || typeof o.id !== "string") continue;
    const m = /(T\d{1,3})$/.exec(o.id);
    if (m) return m[1];
  }
  return null;
}

/** Sequência do ntfy do aviso de uma pergunta: id opaco derivado da identidade dela, o que o `clear` depois nomeia. */
export function sequenciaDoAviso(ref) {
  return `q-${createHash("sha256").update(String(ref)).digest("hex").slice(0, 16)}`;
}

/** Cabeçalho HTTP só leva ASCII: o título com acento vai em RFC 2047, que o ntfy decodifica (cru, "Condução" chegava como "Condu\uFFFDo"). */
export const cabecalhoAscii = (texto) => (/^[\x20-\x7e]*$/.test(texto) ? texto : `=?UTF-8?B?${Buffer.from(texto, "utf8").toString("base64")}?=`);

/** Envio pelo ntfy (POST no tópico). Com `sequencia`, o aviso entra numa sequência que `limparNtfy` apaga. Devolve `{ ok, motivo }`, nunca lança. */
export async function enviarNtfy({ servidor = SERVIDOR_PADRAO, topico, titulo, corpo, tags = "warning", sequencia = null, prioridade = null }, { fetch: f = globalThis.fetch } = {}) {
  try {
    const r = await f(`${servidor.replace(/\/+$/, "")}/${topico}`, {
      method: "POST",
      headers: { Title: cabecalhoAscii(titulo), Tags: tags === "question" ? "question" : "warning", ...(sequencia ? { "X-Sequence-ID": sequencia } : {}), ...(Number.isInteger(prioridade) && prioridade >= 1 && prioridade <= 5 ? { Priority: String(prioridade) } : {}) },
      body: corpo,
      signal: AbortSignal.timeout(PRAZO_ENVIO_MS),
    });
    return r.ok ? { ok: true, motivo: null } : { ok: false, motivo: `http-${r.status}` };
  } catch (e) {
    return { ok: false, motivo: e?.name === "TimeoutError" ? "envio-prazo" : "envio-falhou" };
  }
}

/** Limpa no celular o aviso já entregue da sequência (`PUT <tópico>/<sequência>/clear` do ntfy). Devolve `{ ok, motivo }`, nunca lança. */
export async function limparNtfy({ servidor = SERVIDOR_PADRAO, topico, sequencia }, { fetch: f = globalThis.fetch } = {}) {
  try {
    const r = await f(`${servidor.replace(/\/+$/, "")}/${topico}/${sequencia}/clear`, { method: "PUT", signal: AbortSignal.timeout(PRAZO_ENVIO_MS) });
    return r.ok ? { ok: true, motivo: null } : { ok: false, motivo: `http-${r.status}` };
  } catch (e) {
    return { ok: false, motivo: e?.name === "TimeoutError" ? "envio-prazo" : "envio-falhou" };
  }
}

/**
 * Ids de decisão (`d-<hex>`) com todos os itens respondidos no registro de perguntas, para um ciclo: a abertura
 * leva o ponteiro `conducao:<motivo>:<d-…>` e o evento `resposta` leva o mesmo `pergunta_id`. Só ids,
 * nunca texto. Registro que não responde ⇒ conjunto vazio (a vigia segue como antes: avisa pela carência);
 * erro de programa lança.
 */
export async function respondidasDoRegistro(repo, ciclo) {
  try {
    const { registroDoProjeto } = await import("../pergunta/comando.mjs");
    const registro = await registroDoProjeto(repo);
    const { eventos } = await registro.ler({ ciclo });
    // Parcial não é respondida: a vigia segue avisando o item que falta.
    const respondidas = perguntasFechadas(eventos);
    const ids = new Set();
    for (const e of eventos) {
      if (e.evento !== "abertura" || !respondidas.has(e.pergunta_id)) continue;
      const m = /^conducao:[^:]+:(d-[0-9a-f]{8,64})$/.exec(e.ponteiro ?? "");
      if (m) ids.add(m[1]);
    }
    return ids;
  } catch (e) {
    if (ehErroDePrograma(e)) throw e;
    return new Set();
  }
}

/**
 * As perguntas abertas do registro, para a vigia avisar as que nenhum log da condução vê (hotfix,
 * sessão avulsa, ciclo sem log; D-VEGA34-6). Só as que seguem esperando o operador: `aberta`, nem
 * `caducada` (passou do prazo do registro), nem `dispensada`, nem respondida com destino pendente.
 * Devolve `[{ pergunta_id, ciclo, aberta_em, sessao, dono, papel }]`; registro fora do ar lança, e quem chama segue só com os logs.
 */
export async function abertasDoRegistro(repo) {
  const { registroDoProjeto, ler } = await import("../pergunta/comando.mjs");
  const registro = await registroDoProjeto(repo);
  const r = await ler({ abertas: true }, { registro });
  if (r.sem_registro) throw new Error("registro-fora-do-ar");
  return aindaEsperando(r.abertas ?? []);
}

/** O corte de D-VEGA34-6: fica a `aberta` (ou `parcial`) em dia; saem a `caducada`, a `dispensada` e a respondida com destino pendente. */
export function aindaEsperando(abertas) {
  return abertas
    .filter((a) => (a.estado === "aberta" || a.estado === "parcial") && !a.caducada)
    .map((a) => ({ pergunta_id: a.pergunta_id, ciclo: a.ciclo ?? null, aberta_em: a.aberta_em, sessao: a.sessao ?? null, dono: a.dono ?? null, papel: a.papel ?? null }));
}

/**
 * O operador falou na sessão que perguntou, depois da abertura: ele esteve lá e viu a pergunta, e o
 * aviso não tem mais o que dizer, com ou sem a resposta gravada no registro. Sessão sem transcript
 * nesta máquina ⇒ false: sem prova da fala, o aviso segue. Transcript ilegível lança, e quem chama
 * registra o motivo e trata a pergunta como viva.
 */
export async function operadorFalouDepois({ sessao, aberta_em }, { achar = null } = {}) {
  const desde = Date.parse(aberta_em ?? "");
  if (!sessao || Number.isNaN(desde)) return false;
  const { acharTranscript, ehMensagemHumana } = await import("../pergunta/prova.mjs");
  const arquivo = (achar ?? acharTranscript)(sessao);
  if (!arquivo || statSync(arquivo).mtimeMs <= desde) return false;
  for await (const linha of createInterface({ input: createReadStream(arquivo, "utf8"), crlfDelay: Infinity })) {
    // A fala do operador sempre traz a marca `human` da plataforma: o resto nem se decodifica.
    if (!linha.includes("human")) continue;
    let e;
    try {
      e = JSON.parse(linha);
    } catch {
      continue; // linha ainda sendo escrita
    }
    if (Date.parse(e.timestamp ?? "") > desde && ehMensagemHumana(e)) return true;
  }
  return false;
}

/** O handle de quem recebe neste celular: o primeiro operador da declaração do projeto. */
async function donoDoCelular(repo) {
  const { lerAdaptador } = await import("./adaptador.mjs");
  return lerAdaptador(repo).operador?.handle ?? null;
}

/**
 * Por que a pergunta do registro não avisa mais, ou `null` se ela segue esperando. `encerrados` são
 * os ciclos fechados com log: o registro às vezes guarda só o id curto (`ATRM-40`), que casa pelo começo.
 * A de outro operador só se cala quando quem decide é o operador da sessão (`papel: operador`): a que
 * ele sobe a outro papel, ou sem papel gravado, segue avisando.
 */
async function motivoDaMorta(a, { repo, encerrado, encerrados, dono, falou }) {
  if (dono && a.dono && a.dono !== dono && a.papel === "operador") return "de-outro-operador";
  if (a.ciclo && (encerrados.some((c) => c.startsWith(`${a.ciclo}-`)) || encerrado(repo, a.ciclo))) return "ciclo-encerrado";
  return (await falou(a)) ? "operador-ja-esteve-na-sessao" : null;
}

/**
 * O log não é de ciclo nenhum: só tem pergunta, sem uma ação de condução sequer, e o git não tem nem
 * ramo nem plano com esse id (o pré-voo de diagnóstico com id inventado, `X-1-a`, avisava como ciclo).
 * Git ou adaptador que não responde ⇒ false: segue checado.
 */
export function cicloFantasma(repo, ciclo, linhas) {
  const doVigia = new Set([vigia.ACAO_AVISO, vigia.ACAO_QUEDA, ACAO_AVISO_LIMPO]);
  if (!repo || linhas.some((l) => l?.linha === "evento" && !doVigia.has(l.acao) && l.acao !== "perguntar" && l.acao !== "pergunta")) return false;
  const git = (args) => spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
  const refs = git(["for-each-ref", "--format=%(refname)", ...ramosDoCiclo(ciclo)]);
  if (refs.status !== 0 || refs.stdout.trim()) return false;
  try {
    const plano = codigoDoAdaptador(repo).plano;
    const ref = principalDoOrigin(git);
    if (!plano?.raiz || !ref) return false;
    const ls = git(["ls-tree", "-r", "--name-only", ref, "--", plano.raiz]);
    // Pasta do ciclo, com ou sem slug, ou arquivo do plano (`docs/planos/<id>.md`): cada projeto tem a sua forma.
    const comeca = (parte) => parte === ciclo || parte.startsWith(`${ciclo}-`) || parte.startsWith(`${ciclo}.`);
    return ls.status === 0 && !ls.stdout.split("\n").some((c) => c.split("/").some(comeca));
  } catch {
    return false;
  }
}

/** Os ramos de um ciclo, locais e de remoto (`ciclo-<id>` e `ciclo-<id>-<slug>`). */
const ramosDoCiclo = (ciclo) => [`refs/heads/ciclo-${ciclo}`, `refs/heads/ciclo-${ciclo}-*`, `refs/remotes/*/ciclo-${ciclo}`, `refs/remotes/*/ciclo-${ciclo}-*`];

/** Ciclos com log na pasta (`<ciclo>.jsonl`), fora a pasta da vigia. */
export function ciclosDoLog(pastaDoLog) {
  if (!existsSync(pastaDoLog)) return [];
  return readdirSync(pastaDoLog, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name.endsWith(".jsonl"))
    .map((d) => d.name.slice(0, -".jsonl".length))
    .filter((c) => c !== CICLO_DO_SERVICO)
    .sort();
}

/**
 * O ciclo já fechou (D-VEGA37-37): algum ramo do ciclo no git de `repo` (`ciclo-<id>` ou
 * `ciclo-<id>-*`, local ou de remoto) traz a marca `Conducao: ciclo sessao encerrada` com o trailer
 * `Conducao-Encerrada: ciclo`, sem o `Conducao-Ciclo-Id` de outro ciclo e, sem id nenhum, fora do
 * principal do origin (o ramo aberto depois herda as marcas que moram lá); ou, depois da mescla,
 * quando o ramo some (D-VEGA37-38), o ramo principal do origin (`origin/HEAD`, senão `origin/main`) traz o squash do ciclo: subject que
 * começa por `<id> ` e corpo com a linha `* Conducao: ciclo sessao encerrada` e a linha
 * `Conducao-Encerrada: ciclo`; ou, no ciclo sem ramo, a marca com o `Conducao-Ciclo-Id` dele no
 * principal (`encerradoSemRamo`); ou o plano do ciclo arquivado no principal do origin, sem plano
 * vivo ao lado (`planoArquivadoNoPrincipal`: o ciclo fechado antes da marca existir, ou fechado à
 * mão). O log não tem estado terminal, e o critério é só este. Sem `repo`,
 * sem ramo nem squash, ou git que não responde ⇒ false: sem critério legível, o ciclo segue checado.
 */
export function cicloEncerrado(repo, ciclo) {
  return provaDoEncerramento(repo, ciclo) !== null;
}

/**
 * Onde o encerramento está provado: `principal` (squash, marca do ciclo sem ramo ou plano arquivado no
 * principal do origin), `ramo` (só a marca num ramo do ciclo, que pode ser herdada) ou `null`.
 */
function provaDoEncerramento(repo, ciclo) {
  if (!repo || !PADRAO_CICLO.test(ciclo ?? "")) return null;
  // `maxBuffer` largo: o `ls-tree` do acervo de ciclos já passa de 0,5 MiB, e o estouro do padrão
  // (1 MiB) devolveria status não-zero calado — os fechados voltariam a sair como queda.
  const git = (args) => spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
  if (squashEncerradoNoPrincipal(git, ciclo) || encerradoSemRamo(git, repo, ciclo) || planoArquivadoNoPrincipal(git, repo, ciclo)) return "principal";
  // Os mesmos ramos que a condução aceita (`ehRamoDoCiclo`: `ciclo-<id>` e `ciclo-<id>-<slug>`). Limite
  // declarado: id sem slug (`ATLAS-3`) também casa `ciclo-ATLAS-3-foo`, ramo de um ciclo `ATLAS-3-foo`.
  const refs = git(["for-each-ref", "--format=%(refname)", ...ramosDoCiclo(ciclo)]);
  if (refs.status !== 0) return null;
  for (const ref of refs.stdout.split("\n").filter(Boolean)) {
    // O que só vem de ponta alheia trazida (D48a do ATRM-61) não encerra este ciclo; a busca que falha
    // não decide nada: o ref não conta, como o `log` que falha logo abaixo.
    let alheios;
    try {
      alheios = shasAlheios(repo, ref, (args) => {
        const r = git(args);
        if (r.status !== 0) throw new Error(`git ${args[0]} saiu ${r.status}`);
        return r.stdout;
      });
    } catch {
      continue;
    }
    const log = git(["log", "-F", "--grep=Conducao-Encerrada: ciclo", "--format=%H%x1f%s%x1f%(trailers:key=Conducao-Encerrada,valueonly)%x1f%(trailers:key=Conducao-Ciclo-Id,valueonly)%x1e", ref]);
    if (log.status !== 0) continue;
    for (const reg of log.stdout.split("\x1e")) {
      const [sha, subject, enc, id] = reg.trim().split("\x1f");
      if (alheios.has(sha)) continue;
      if (subject !== "Conducao: ciclo sessao encerrada" || enc?.trim() !== "ciclo") continue;
      const deQual = id?.trim();
      if (deQual ? deQual === ciclo : foraDoPrincipalDoOrigin(git, sha)) return "ramo";
    }
  }
  return null;
}

/**
 * O plano do ciclo está arquivado no principal do origin: sob `plano.raiz` do adaptador há um
 * caminho que `plano.arquivado` reconhece como o plano arquivado do ciclo, e nenhum que `plano.casa`
 * reconheça como o vivo (hotfix vigia-de-fora-avisa-pergunta: os ciclos fechados por squash antes do
 * trailer `Conducao-Encerrada` existir, ou fechados sem a condução, seguiam saindo como queda).
 * Adaptador sem `plano.arquivado`, ilegível, ou git que não responde ⇒ false. O ramo local não conta:
 * só o que chegou ao origin encerra.
 */
function planoArquivadoNoPrincipal(git, repo, ciclo) {
  let plano;
  try {
    plano = codigoDoAdaptador ? codigoDoAdaptador(repo).plano : null;
  } catch {
    return false;
  }
  if (!plano?.arquivado) return false;
  const ref = principalDoOrigin(git);
  if (!ref) return false;
  const ls = git(["ls-tree", "-r", "--name-only", ref, "--", plano.raiz]);
  if (ls.status !== 0) return false;
  const caminhos = ls.stdout.split("\n").filter(Boolean);
  try {
    if (caminhos.some((c) => plano.casa(c, ciclo))) return false;
    return caminhos.some((c) => plano.arquivado(c, ciclo));
  } catch {
    return false;
  }
}

/**
 * O ciclo sem ramo (`semRamo`; hotfix vega-sem-ramo-principal-preso) fecha com a marca
 * `Conducao: ciclo sessao encerrada` + `Conducao-Encerrada: ciclo` no principal do origin — o que
 * a declaração do ciclo nomeia; sem declaração legível, `origin/HEAD` ou `origin/main` —, e só
 * conta com o trailer `Conducao-Ciclo-Id: <id>` deste ciclo: no principal moram as marcas de outros
 * ciclos sem ramo. O ramo local da condução não conta: a marca que não subiu não encerra, e a
 * vigia segue olhando até ela chegar ao origin.
 */
function encerradoSemRamo(git, repo, ciclo) {
  let declarado = null;
  try {
    const modo = modoDoCiclo ? modoDoCiclo(repo, ciclo) : { semRamo: false };
    if (modo.semRamo) declarado = `refs/remotes/origin/${modo.principal}`;
  } catch {
    // Declaração ilegível: o principal do origin pelo palpite de sempre; a vigia não para por isso.
  }
  const refs = [declarado ?? principalDoOrigin(git)].filter(Boolean);
  for (const ref of refs) {
    const log = git([
      "log",
      "-F",
      "--grep=Conducao-Encerrada: ciclo",
      "--format=%s%x1f%(trailers:key=Conducao-Encerrada,valueonly)%x1f%(trailers:key=Conducao-Ciclo-Id,valueonly)%x1e",
      ref,
      "--",
    ]);
    if (log.status !== 0) continue;
    for (const reg of log.stdout.split("\x1e")) {
      const [subject, enc, id] = reg.trim().split("\x1f");
      if (subject === "Conducao: ciclo sessao encerrada" && enc?.trim() === "ciclo" && id?.trim() === ciclo) return true;
    }
  }
  return false;
}

/**
 * A marca sem id está fora do principal do origin: é do próprio ramo. A que o principal já alcança
 * não diz de que ciclo é, e todo ramo aberto depois a herda. Só o status 1 do `merge-base` prova que
 * está fora: git que falha (principal ilegível) ⇒ false, e o ciclo segue checado. Clone sem
 * `origin/HEAD` nem `origin/main` ⇒ true: a marca conta, porque não há principal com que comparar.
 * Limites declarados: projeto que mescla o ciclo sem squash leva a marca ao principal, e o ciclo só
 * segue encerrado pelo plano arquivado (aviso a mais); e a marca sem id herdada de outro ramo de
 * ciclo, ou de um principal que este clone ainda não buscou, ainda conta como do ramo (silêncio).
 */
function foraDoPrincipalDoOrigin(git, sha) {
  const ref = principalDoOrigin(git);
  return ref === null || git(["merge-base", "--is-ancestor", sha, ref]).status === 1;
}

/** O ramo principal do origin: `origin/HEAD` resolvido, senão `refs/remotes/origin/main`; ou null. */
function principalDoOrigin(git) {
  const sym = git(["symbolic-ref", "-q", "refs/remotes/origin/HEAD"]);
  if (sym.status === 0 && sym.stdout.trim()) return sym.stdout.trim();
  const main = git(["rev-parse", "-q", "--verify", "refs/remotes/origin/main"]);
  return main.status === 0 ? "refs/remotes/origin/main" : null;
}

/**
 * O squash do ciclo no ramo principal do origin (D-VEGA37-38): subject `<id> …` com, no corpo,
 * a linha `* Conducao: ciclo sessao encerrada` e a linha `Conducao-Encerrada: ciclo`. No squash
 * a marca vem no meio do corpo, fora do bloco final de trailers, por isso a leitura é por linha.
 */
function squashEncerradoNoPrincipal(git, ciclo) {
  const ref = principalDoOrigin(git);
  if (!ref) return false;
  const log = git(["log", "-F", "--all-match", "--grep=* Conducao: ciclo sessao encerrada", "--grep=Conducao-Encerrada: ciclo", "--format=%s%x1f%B%x1e", ref]);
  if (log.status !== 0) return false;
  for (const reg of log.stdout.split("\x1e")) {
    const [subject, corpo] = reg.replace(/^\n+/, "").split("\x1f");
    if (!subject?.startsWith(`${ciclo} `) || corpo === undefined) continue;
    const linhas = corpo.split("\n").map((l) => l.trim());
    if (linhas.includes("* Conducao: ciclo sessao encerrada") && linhas.includes("Conducao-Encerrada: ciclo")) return true;
  }
  return false;
}

/**
 * Os encerramentos guardados. `vale(ciclo)` diz se o log dele pode não ser relido, e se chama antes de
 * ler o log: a chave é a de antes da leitura, e o que for escrito depois a troca. Refs ilegíveis ⇒
 * nada vale nem se guarda.
 */
function encerradosGuardados(repo, pastaDoLog, agora) {
  const pasta = vigia.pastaDaVigia(pastaDoLog);
  const arquivo = path.join(pasta, ARQUIVO_DOS_ENCERRADOS);
  let antes = {};
  try {
    const lido = JSON.parse(readFileSync(arquivo, "utf8"));
    if (lido.versao === VERSAO_DOS_ENCERRADOS) antes = lido.ciclos ?? {};
  } catch {
    // Sem o arquivo, ou ilegível: tudo se relê.
  }
  const r = spawnSync("git", ["-C", repo, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads", "refs/remotes"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
  const shas = r.status === 0 ? new Map(r.stdout.split("\n").filter(Boolean).map((l) => l.split(" "))) : null;
  const chaves = new Map();
  const depois = {};
  const chaveDe = (ciclo) => {
    if (!shas || !PADRAO_CICLO.test(ciclo)) return null;
    let declarado = null;
    try {
      const modo = modoDoCiclo?.(repo, ciclo);
      if (modo?.semRamo) declarado = shas.get(`refs/remotes/origin/${modo.principal}`) ?? null;
    } catch {
      return null;
    }
    const doCiclo = new RegExp(`^refs/(?:heads|remotes/[^/]+)/ciclo-${ciclo}(?:-.*)?$`);
    const refs = [...shas].filter(([nome]) => doCiclo.test(nome)).map(([nome, sha]) => `${nome} ${sha}`).sort();
    const { size, mtimeMs } = statSync(logEventos.arquivoDoLog(ciclo, pastaDoLog));
    const principal = shas.get("refs/remotes/origin/HEAD") ?? shas.get("refs/remotes/origin/main") ?? null;
    return JSON.stringify([`${size}:${mtimeMs}`, [principal, declarado], refs]);
  };
  return {
    vale(ciclo) {
      chaves.set(ciclo, chaveDe(ciclo));
      const g = antes[ciclo];
      if (!g || g.chave !== chaves.get(ciclo) || (g.ultimoAviso !== null && Date.parse(agora) - g.ultimoAviso < DIA_MS)) return false;
      depois[ciclo] = g;
      return true;
    },
    guardar(ciclo, linhas) {
      const chave = chaves.get(ciclo);
      if (!chave) return;
      const avisos = linhas.filter((l) => l?.linha === "evento" && l.acao === vigia.ACAO_AVISO).map((l) => Date.parse(l.quando));
      depois[ciclo] = { chave, ultimoAviso: avisos.length ? Math.max(...avisos) : null };
    },
    gravar() {
      if (JSON.stringify(depois) === JSON.stringify(antes)) return;
      try {
        mkdirSync(pasta, { recursive: true });
        writeFileSync(`${arquivo}.tmp`, JSON.stringify({ versao: VERSAO_DOS_ENCERRADOS, ciclos: depois }));
        renameSync(`${arquivo}.tmp`, arquivo);
      } catch (e) {
        // Só custa reler na próxima passada.
        process.stderr.write(`aviso: encerrados não gravados: ${e.code ?? e.name}\n`);
      }
    },
  };
}

function linhaDaVigia(saida, agora, pastaDoLog) {
  return logEventos.registrar(saida, { procedencia: "observado", quando: agora, pasta: vigia.pastaDaVigia(pastaDoLog) });
}

/**
 * Uma passada: decide cada ciclo, grava `queda` (e, com o envio aceito, `aviso-da-vigia`) no log
 * do ciclo e uma checagem por ciclo no log da vigia. Ciclo fechado no git de `repo`
 * (`cicloEncerrado`) não conta: nem decisão, nem queda, nem checagem; sai em `encerrados`, e em
 * `guardados` o que nem precisou ser relido.
 * `enviar` e `encerrado` injetáveis para teste.
 */
export async function checarTodos({ pastaDoLog, agora, arquivoModo, arquivoTopico, servidor, repo = null, enviar = enviarNtfy, limpar = limparNtfy, encerrado = cicloEncerrado, respondidasDe = respondidasDoRegistro, abertasDe = abertasDoRegistro, falou = operadorFalouDepois, dono = undefined, registroInteiro = abertasDe === abertasDoRegistro }, botoes = BOTOES) {
  const { modo, motivo: motivoModo } = lerModo(arquivoModo);
  const doLog = ciclosDoLog(pastaDoLog);
  // Só o critério de verdade se guarda: o injetado não diz onde provou.
  const guarda = repo && encerrado === cicloEncerrado ? encerradosGuardados(repo, pastaDoLog, agora) : null;
  const guardados = doLog.filter((c) => guarda?.vale(c));
  const porCiclo = new Map(doLog.map((c) => [c, guardados.includes(c) ? [] : logEventos.lerLog(logEventos.arquivoDoLog(c, pastaDoLog))]));
  const encerrados = doLog.filter((c) => {
    if (guardados.includes(c)) return true;
    if (!guarda) return encerrado(repo, c);
    const prova = provaDoEncerramento(repo, c);
    if (prova === "principal") guarda.guardar(c, porCiclo.get(c));
    return prova !== null;
  });
  guarda?.gravar();
  const fantasmas = doLog.filter((c) => !encerrados.includes(c) && cicloFantasma(repo, c, porCiclo.get(c)));
  const ciclos = doLog.filter((c) => !encerrados.includes(c) && !fantasmas.includes(c));
  // Perguntas do registro que nenhum log da condução vê (D-VEGA34-6): cada uma é uma entrada com a
  // chave `p-…` do registro; o aviso e a checagem dela ficam no log da vigia (`vigia/<pergunta_id>.jsonl`).
  const doRegistro = new Map();
  const mortas = [];
  const comPendencia = []; // o ciclo, como o registro o escreveu, de cada pergunta que segue aberta lá
  const vivas = new Set(); // toda pergunta do registro que segue esperando, inclusive a que o log do ciclo avisa
  const filtroFora = (alvo, e) => linhaDaVigia({ acao: "checagem", ciclo: alvo, estado: "filtro-indisponivel", motivo: `filtro-${e?.code ?? e?.name ?? "erro"}`, instante: new Date(agora).toISOString() }, agora, pastaDoLog);
  let motivoRegistro = null;
  let houveErroDePrograma = false;
  const erroDePrograma = (alvo, e) => {
    houveErroDePrograma = true;
    // Sem a mensagem: a do `SyntaxError` cita o conteúdo lido.
    process.stderr.write(`erro de programa na vigia: ${e.name}\n${String(e.stack).split("\n").filter((l) => /^\s+at /.test(l)).join("\n")}\n`);
    linhaDaVigia({ acao: "checagem", ciclo: alvo, estado: "erro-de-programa", motivo: `erro-${e.name}`, instante: new Date(agora).toISOString() }, agora, pastaDoLog);
  };
  const lidasRespondidas = new Map();
  /** As respondidas de um ciclo, lidas uma vez por passada. */
  const lerRespondidas = (c) => {
    if (!lidasRespondidas.has(c))
      lidasRespondidas.set(
        c,
        Promise.resolve()
          .then(() => respondidasDe(repo, c))
          .catch((e) => {
            erroDePrograma(c, e);
            return new Set();
          }),
      );
    return lidasRespondidas.get(c);
  };
  if (repo) {
    try {
      const abertas = await abertasDe(repo);
      let doCelular = dono ?? null;
      if (dono === undefined) {
        try {
          doCelular = await donoDoCelular(repo);
        } catch (e) {
          filtroFora(CICLO_DO_SERVICO, e);
        }
      }
      for (const a of abertas) {
        if (!PADRAO_PERGUNTA.test(a.pergunta_id ?? "")) continue;
        if (a.ciclo) comPendencia.push(a.ciclo);
        if (a.ciclo && doLog.includes(a.ciclo)) {
          if (!encerrados.includes(a.ciclo)) vivas.add(a.pergunta_id);
          continue;
        }
        // Filtro que quebra não cala ninguém: a pergunta segue viva, e o motivo fica no log da vigia.
        let morta = null;
        try {
          morta = await motivoDaMorta(a, { repo, encerrado, encerrados, dono: doCelular, falou });
        } catch (e) {
          filtroFora(a.pergunta_id, e);
        }
        if (morta) {
          mortas.push({ pergunta_id: a.pergunta_id, motivo: morta });
          continue;
        }
        vivas.add(a.pergunta_id);
        doRegistro.set(a.pergunta_id, { rotulo: PADRAO_CICLO.test(a.ciclo ?? "") ? a.ciclo : a.pergunta_id, abertaEm: a.aberta_em });
      }
    } catch (e) {
      if (ehErroDePrograma(e)) {
        motivoRegistro = "erro-de-programa";
        erroDePrograma(CICLO_DO_SERVICO, e);
      } else {
        motivoRegistro = "registro-fora-do-ar";
        linhaDaVigia({ acao: "checagem", ciclo: CICLO_DO_SERVICO, estado: "registro-fora-do-ar", motivo: motivoRegistro, instante: new Date(agora).toISOString() }, agora, pastaDoLog);
      }
    }
  }
  const rotuloDe = (c) => doRegistro.get(c)?.rotulo ?? c;
  const pastaDe = (c) => (doRegistro.has(c) ? vigia.pastaDaVigia(pastaDoLog) : pastaDoLog);
  const lerLinhas = (c) => {
    const lidas = logEventos.lerLog(logEventos.arquivoDoLog(c, pastaDe(c)));
    const r = doRegistro.get(c);
    if (!r) return lidas;
    // A abertura sintética é a intenção `perguntar` na hora em que o registro abriu a pergunta, com a
    // chave igual ao `pergunta_id`: é a identidade que os avisos citam (`ref`) e que `decidir` conta.
    const { linhas } = logEventos.linhasDoEvento({ acao: "perguntar", ciclo: c }, { procedencia: "intencao", quando: r.abertaEm });
    return [...lidas, ...linhas.map((l) => (l.linha === "evento" ? { ...l, chave: c } : l))];
  };
  for (const c of doRegistro.keys()) {
    ciclos.push(c);
    porCiclo.set(c, lerLinhas(c));
  }
  // O teto do dia conta o aviso enviado nesta mesma passada: depois de cada ciclo o log dele é
  // relido e `todas` recomposto, para o segundo ciclo em queda ver o aviso do primeiro.
  let todas = [...porCiclo.values()].flat();
  const todasDoInicio = todas; // o grupo decide sobre o log do início da passada: o aviso do 1º membro não barra o 2º
  const resultado = [];

  // Agrupamento (D-VEGA42-5): as perguntas que avisam nesta passada e abriram dentro da janela sobem num aviso só.
  const candidatas = [];
  // Sequências do celular que ainda cobrem pergunta viva: aqui as da pergunta do registro que hoje é o
  // log do ciclo que avisa; as dos ciclos e perguntas em espera entram no laço.
  const emUso = new Set();
  // O que se limpa além da resposta gravada: a pergunta que a condução deixou para trás (não é mais a
  // atual do ciclo) e a do ciclo que fechou. Não achar no registro só prova que ela passou com a leitura
  // inteira e sem NENHUMA aberta do ciclo, pelo id inteiro ou curto; na dúvida o aviso fica, e segura o grupo.
  const paraTras = new Map();
  if (repo)
    for (const c of doLog) {
      if (fantasmas.includes(c)) continue;
      const linhas = porCiclo.get(c);
      const recentes = refsRecentes(linhas, agora);
      if (!recentes.length) continue;
      if (encerrados.includes(c)) {
        paraTras.set(c, recentes);
        continue;
      }
      // A atual fica com as regras dela: em espera segura a sequência no laço, respondida sai lá mesmo.
      // Condução que já seguiu (intenção mais nova que a pergunta, como o `abrir` depois do autorizar) não tem atual.
      const esperando = vigia.decidir({ linhas, agora }, botoes).situacao === "esperando-operador";
      const atual = esperando ? vigia.perguntaAberta(linhas) : null;
      const doAtual = new Set([atual?.ref, ...(atual?.avisos ?? []).map((l) => l.atributos.ref)]);
      const antigas = recentes.filter((ref) => !doAtual.has(ref));
      if (registroInteiro && !motivoRegistro && !comPendencia.some((a) => a === c || c.startsWith(`${a}-`))) paraTras.set(c, antigas);
      else {
        // Na dúvida o aviso fica, menos o da pergunta com resposta gravada.
        const comResposta = antigas.length ? await lerRespondidas(c) : null;
        const respondidas = antigas.filter((ref) => respondidaNoAviso(linhas, ref, comResposta));
        paraTras.set(c, respondidas);
        for (const ref of antigas) if (!respondidas.includes(ref)) for (const q of sequenciasPorRef(linhas).get(ref)) emUso.add(q);
      }
    }
  for (const id of vivas)
    if (!doRegistro.has(id))
      for (const qs of sequenciasPorRef(logEventos.lerLog(logEventos.arquivoDoLog(id, vigia.pastaDaVigia(pastaDoLog)))).values()) for (const q of qs) emUso.add(q);
  for (const ciclo of ciclos) {
    const linhas = porCiclo.get(ciclo);
    const respondidas = repo && !doRegistro.has(ciclo) && vigia.perguntaAberta(linhas) ? await lerRespondidas(ciclo) : null;
    const d0 = vigia.decidir({ linhas, agora, todasAsLinhas: todas, respondidas }, botoes);
    if (d0.situacao === "esperando-operador") for (const l of vigia.perguntaAberta(linhas)?.avisos ?? []) emUso.add(l.atributos.aviso ?? sequenciaDoAviso(l.atributos.ref));
    if (d0.avisar && d0.situacao === "esperando-operador") candidatas.push({ ciclo, rotulo: rotuloDe(ciclo), perguntaEm: d0.perguntaEm, ref: d0.pergunta, task: taskDaPergunta(d0.perguntaLinha), prioridade: d0.prioridade });
  }
  const grupoDe = new Map();
  for (const g of vigia.agruparPerguntas(candidatas, botoes)) {
    if (g.length < 2) continue;
    const itens = g.map((c) => candidatas.find((x) => x.ciclo === c));
    const compartilhado = { itens, resultado: null, sequencia: sequenciaDoAviso(itens.map((x) => x.ref).join("+")) };
    for (const c of g) grupoDe.set(c, compartilhado);
  }

  const canalDeLimpeza = { emUso, modo, arquivoTopico, servidor, limpar, agora, pastaDoLog };
  for (const ciclo of ciclos) {
    const linhas = porCiclo.get(ciclo);
    // O registro só se lê com pergunta aberta no log: ciclo sem espera não gasta uma chamada ao banco.
    const respondidas = repo && !doRegistro.has(ciclo) && vigia.perguntaAberta(linhas) ? await lerRespondidas(ciclo) : null;
    const d = vigia.decidir({ linhas, agora, todasAsLinhas: grupoDe.has(ciclo) ? todasDoInicio : todas, respondidas }, botoes);
    let decisao = d;
    let enviado = false;
    const ehPergunta = d.situacao === "esperando-operador";
    if (d.avisar && modo !== "ligado") decisao = { ...d, avisar: false, motivo: motivoModo ?? "seco" };
    else if (d.avisar) {
      const { topico, motivo: motivoTopico } = lerTopico(arquivoTopico);
      if (!topico) {
        linhaDaVigia({ acao: "canal-indisponivel", ciclo, motivo: motivoTopico, instante: new Date(agora).toISOString() }, agora, pastaDoLog);
        decisao = { ...d, avisar: false, motivo: "canal-indisponivel" };
      } else {
        const vida = vigia.ultimaVida(linhas);
        let aviso;
        const grupo = ehPergunta ? grupoDe.get(ciclo) : undefined;
        try {
          aviso = grupo
            ? grupo.resultado
              ? { jaEnviado: true }
              : { ...montarAvisoAgrupado({ itens: grupo.itens.map((i) => ({ ...i, ciclo: i.rotulo })) }), prioridade: Math.max(...grupo.itens.map((i) => i.prioridade ?? botoes.prioridadePerguntaDaTask)) }
            : ehPergunta
            ? montarAvisoDePergunta({ ciclo: rotuloDe(ciclo), fase: faseDaVida(d.perguntaLinha) ?? faseDaVida(vida), silencioMin: d.silencioMin, vezes: d.vezes + 1 })
            : montarAviso({ ciclo, fase: faseDaVida(vida), estado: d.estado, silencioMin: d.silencioMin, vezes: d.vezes + 1 });
        } catch (e) {
          linhaDaVigia({ acao: "aviso-recusado", ciclo, motivo: "campo-fora-do-padrao", instante: new Date(agora).toISOString() }, agora, pastaDoLog);
          decisao = { ...d, avisar: false, motivo: "aviso-recusado", erro: e.message };
        }
        if (aviso) {
          const r = aviso.jaEnviado
            ? grupo.resultado
            : await enviar({ servidor: servidor ?? SERVIDOR_PADRAO, topico, ...aviso, ...(ehPergunta && !grupo ? { sequencia: sequenciaDoAviso(d.pergunta), ...(d.prioridade ? { prioridade: d.prioridade } : {}) } : {}), ...(grupo ? { sequencia: grupo.sequencia } : {}) });
          if (grupo) grupo.resultado = r;
          if (r.ok) enviado = true;
          else {
            linhaDaVigia({ acao: "canal-indisponivel", ciclo, motivo: r.motivo, instante: new Date(agora).toISOString() }, agora, pastaDoLog);
            decisao = { ...d, avisar: false, motivo: "canal-indisponivel" };
          }
        }
      }
    }
    const fechada = doRegistro.has(ciclo) ? null : vigia.perguntaRespondida(linhas, respondidas);
    const limpou = fechada ? await limparAvisos({ ciclo, linhas, refs: [fechada.ref], pasta: pastaDoLog, ...canalDeLimpeza }) : false;
    const noCelular = ehPergunta && enviado ? { aviso: grupoDe.get(ciclo)?.sequencia ?? sequenciaDoAviso(d.pergunta) } : {};
    const saidas = vigia.eventosDaDecisao(ciclo, decisao, agora).map((x) => ({ ...x, ...noCelular }));
    for (const s of saidas) logEventos.registrar(s, { procedencia: "observado", quando: agora, pasta: pastaDe(ciclo) });
    if (saidas.length || limpou) {
      porCiclo.set(ciclo, lerLinhas(ciclo));
      todas = [...porCiclo.values()].flat();
    }
    vigia.registrarChecagem({ ciclo, decisao, agora, pastaDoLog });
    resultado.push({ ciclo, ...(doRegistro.has(ciclo) ? { fonte: "registro" } : {}), situacao: decisao.situacao, avisar: decisao.avisar, enviado, limpou, motivo: decisao.motivo ?? null });
  }
  // O aviso que ficou no celular de pergunta que não espera mais ninguém: ciclo que não existe, e
  // pergunta que saiu do registro ou morreu. Registro fora do ar não prova saída: aí nada dele se limpa.
  const limpos = [];
  const limparLog = async (c, pasta) => {
    if (await limparAvisos({ ciclo: c, linhas: logEventos.lerLog(logEventos.arquivoDoLog(c, pasta)), pasta, ...canalDeLimpeza })) limpos.push(c);
  };
  for (const c of fantasmas) await limparLog(c, pastaDoLog);
  for (const [c, refs] of paraTras)
    if (refs.length && (await limparAvisos({ ciclo: c, linhas: porCiclo.get(c), refs, pasta: pastaDoLog, ...canalDeLimpeza }))) limpos.push(c);
  if (repo && !motivoRegistro)
    for (const c of ciclosDoLog(vigia.pastaDaVigia(pastaDoLog))) if (PADRAO_PERGUNTA.test(c) && !vivas.has(c)) await limparLog(c, vigia.pastaDaVigia(pastaDoLog));
  return { acao: "vigia-de-fora", modo, motivoModo, agora: new Date(agora).toISOString(), ciclos: resultado, encerrados, guardados, fantasmas, mortas, limpos, ...(motivoRegistro ? { motivoRegistro } : {}), ...(houveErroDePrograma ? { erroDePrograma: true } : {}) };
}

/**
 * As sequências do ntfy em que os avisos de pergunta de um log saíram, por identidade: a gravada no
 * `aviso-da-vigia` (`aviso`), que no grupo é a do grupo; no aviso antigo, sem ela, a da própria pergunta.
 */
function sequenciasPorRef(linhas) {
  const porRef = new Map();
  for (const l of linhas) {
    if (l?.linha !== "evento" || l.acao !== vigia.ACAO_AVISO || l.atributos?.estado !== "pergunta") continue;
    const { ref, aviso } = l.atributos;
    porRef.set(ref, (porRef.get(ref) ?? new Set()).add(aviso ?? sequenciaDoAviso(ref)));
  }
  return porRef;
}

/** Identidades cuja última notícia no celular é a limpeza: a que voltou a avisar depois dela se limpa de novo. */
function refsLimpas(linhas) {
  const ultima = new Map();
  for (const l of linhas) {
    const limpeza = l?.linha === "evento" && l.acao === ACAO_AVISO_LIMPO;
    if (!limpeza && !(l?.linha === "evento" && l.acao === vigia.ACAO_AVISO && l.atributos?.estado === "pergunta")) continue;
    const t = Date.parse(l.quando);
    const antes = ultima.get(l.atributos.ref);
    if (!antes || t >= antes.t) ultima.set(l.atributos.ref, { t, limpeza });
  }
  return new Set([...ultima].filter(([, u]) => u.limpeza).map(([ref]) => ref));
}

/** Identidades avisadas nas últimas 24 h e ainda não limpas: o aviso mais velho não se varre, para não gastar o canal com o histórico. */
function refsRecentes(linhas, agora) {
  const evs = linhas.filter((l) => l?.linha === "evento");
  const limpas = refsLimpas(linhas);
  const desde = Date.parse(agora) - DIA_MS;
  const avisos = evs.filter((l) => l.acao === vigia.ACAO_AVISO && l.atributos?.estado === "pergunta" && Date.parse(l.quando) >= desde);
  return [...new Set(avisos.map((l) => l.atributos.ref))].filter((ref) => !limpas.has(ref));
}

/**
 * A pergunta que o aviso `ref` anunciou já tem resposta gravada. Lê o log até o primeiro sinal de vida
 * trabalhando depois do aviso: é a espera daquela pergunta, mesmo que a condução já tenha seguido.
 */
function respondidaNoAviso(linhas, ref, respondidas) {
  const evs = linhas.filter((l) => l?.linha === "evento");
  return evs
    .filter((a) => a.acao === vigia.ACAO_AVISO && a.atributos?.ref === ref)
    .some((a) => {
      const seguiu = evs.filter((l) => l.acao === vigia.ACAO_VIDA && l.atributos?.estado !== "pergunta" && Date.parse(l.quando) > Date.parse(a.quando)).map((l) => Date.parse(l.quando));
      const ate = Math.min(Infinity, ...seguiu);
      return vigia.perguntaRespondida(evs.filter((l) => Date.parse(l.quando) < ate), respondidas)?.ref === ref;
    });
}

/**
 * Limpa no celular os avisos das identidades `refs` (padrão: todas as do log), uma vez cada
 * (`aviso-limpo`). Sequência que ainda cobre pergunta viva (`emUso`, o aviso de grupo) fica: o último
 * membro a morrer a limpa. Canal que falha não grava, e a próxima passada tenta de novo.
 */
async function limparAvisos({ ciclo, linhas, refs = null, pasta, emUso, modo, arquivoTopico, servidor, limpar, agora, pastaDoLog }) {
  if (modo !== "ligado") return false;
  const limpas = refsLimpas(linhas);
  let limpou = false;
  for (const [ref, sequencias] of sequenciasPorRef(linhas)) {
    if (limpas.has(ref) || (refs && !refs.includes(ref)) || [...sequencias].some((q) => emUso.has(q))) continue;
    const { topico } = lerTopico(arquivoTopico);
    if (!topico) return limpou;
    for (const sequencia of sequencias) {
      const r = await limpar({ servidor: servidor ?? SERVIDOR_PADRAO, topico, sequencia });
      if (r.ok) continue;
      linhaDaVigia({ acao: "canal-indisponivel", ciclo, motivo: r.motivo, instante: new Date(agora).toISOString() }, agora, pastaDoLog);
      return limpou;
    }
    logEventos.registrar({ acao: ACAO_AVISO_LIMPO, ciclo, ref, dia: vigia.diaBrt(agora), instante: new Date(agora).toISOString() }, { procedencia: "observado", quando: agora, pasta });
    limpou = true;
  }
  return limpou;
}

/** `falha <timestamp>` no log da vigia: o serviço caiu (ExecStopPost). */
export function registrarFalha({ pastaDoLog, agora }) {
  const instante = new Date(agora).toISOString();
  const r = linhaDaVigia({ acao: "falha", ciclo: CICLO_DO_SERVICO, instante }, agora, pastaDoLog);
  return { acao: "falha", instante, arquivo: r.arquivo };
}

// ── CLI ─────────────────────────────────────────────────────────────────────

function flag(args, nome) {
  const i = args.indexOf(nome);
  return i >= 0 ? args[i + 1] : undefined;
}

async function main(argv) {
  const [verbo, ...resto] = argv;
  const repo = flag(resto, "--repo") ?? process.cwd();
  const agora = flag(resto, "--agora") ?? new Date().toISOString();
  if (Number.isNaN(Date.parse(agora))) throw new Error(`--agora ilegível: ${agora}`);
  const { lerAdaptador } = await import("./adaptador.mjs");
  const { pastaDoLog } = lerAdaptador(repo);
  if (verbo === "falha") return registrarFalha({ pastaDoLog, agora });
  if (verbo === "checar") {
    return checarTodos({
      pastaDoLog,
      agora,
      arquivoModo: flag(resto, "--modo"),
      arquivoTopico: flag(resto, "--topico"),
      servidor: flag(resto, "--servidor"),
      repo,
    });
  }
  throw new Error("uso: vigia-de-fora.mjs <checar|falha> --repo R [--topico ARQ] [--modo ARQ] [--servidor URL] [--agora ISO]");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (r) => {
      process.stdout.write(`${JSON.stringify(r)}\n`);
      // A passada termina (os ciclos já foram avisados), mas o serviço sai como falho.
      if (r.erroDePrograma) process.exitCode = 1;
    },
    (e) => {
      process.stdout.write(`${JSON.stringify({ acao: "erro", motivo: e.message })}\n`);
      process.exit(1);
    },
  );
}
