/**
 * linha.mjs — a linha por despacho (VEGA-40 T12, D-VEGA40-7, AC-VEGA40-5).
 *
 * Cada despacho que o guard deixa passar vira UMA linha no formato do corpo, e quem a recebe é o
 * destino que o adaptador escolhe. Sem destino no adaptador, o padrão do corpo: JSONL em
 * `$XDG_STATE_HOME/vega/despachos/<projeto>.jsonl` (`~/.local/state` quando `XDG_STATE_HOME`
 * não existe, como na estação Windows).
 *
 * O QUE ENTRA. `montarLinha` aceita só as chaves de `CHAVES` (lista fechada): `prompt`, `description`
 * e qualquer outra chave de fora somem. As coordenadas passam pelo vocabulário fechado, campo a campo
 * (`coordenadasDaLinha`). A linha guarda modelo, esforço, coordenadas, tokens e desfecho, nunca
 * texto de pedido (PHI não atravessa a fronteira).
 *
 * O CONTRATO DO DESTINO (no `despachoDoProjeto` do adaptador, ambos opcionais):
 *   destinoDaLinha(linha)        recebe a linha montada; uma linha de `tipo: "servido"` traz
 *                                `despacho_id` e os campos que completam a linha de pedido
 *   acharDespacho(nonce)         devolve o `despacho_id` da linha cujo `nonce` é o da ação, ou `null`
 * Sem `destinoDaLinha` vale o JSONL do corpo. A Sistoli liga o destino dela ao verbo na T13.
 *
 * O GUARD chama este arquivo por `--stdin`, síncrono (o hook tem `timeout: 5`): ver `gravarSincrono`.
 * O `servido` da condução chama o mesmo caminho por `completarSincrono`.
 */
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { aproveitarCoordenada } from "../coordenadas/coordenadas.mjs";

const ESTE = fileURLToPath(import.meta.url);
export const TIMEOUT_DO_DESTINO_MS = 1500;
const NIVEIS_DE_COORDENADA = ["estrago", "etapa", "quem_decide", "o_que_toca"];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NONCE_RE = /^[0-9a-f]{16}$/;

/**
 * A lista fechada de chaves da linha. Nomes `gen_ai.*` do OpenTelemetry onde há um (pedido contra
 * servido portátil entre hosts); o resto é do corpo.
 */
export const CHAVES = Object.freeze([
  "tipo", // "pedido" (padrão) | "servido" (completa o pedido pelo despacho_id)
  "despacho_id",
  "nonce",
  "criado_em",
  "host",
  "projeto",
  "quem_despachou", // a ferramenta: Agent | create_session
  "tipo_de_agente", // subagent_type, quando houver
  "coordenadas",
  "gen_ai.request.model",
  "gen_ai.response.model",
  "gen_ai.request.reasoning.level",
  "gen_ai.response.reasoning.level",
  "gen_ai.usage.input_tokens",
  "gen_ai.usage.output_tokens",
  "gen_ai.usage.reasoning_tokens", // coluna própria: o raciocínio não se mistura com a saída
  "desfecho",
  "ciclo",
  "task",
  "tentativa",
  "jeito", // jeito de tocar: `JEITOS`; fora da lista vira `null` (VEGA-41 T18)
]);

/** Mesma lista do CHECK `despachos_jeito_check` e de `sessoes_jeito_check`. */
export const JEITOS = Object.freeze(["conduzido", "orquestrado", "a_mao"]);
/** O que a declaração da estação pode dizer; `conduzido` nasce só do primeiro prompt da sessão. */
const JEITOS_DA_ESTACAO = Object.freeze(["orquestrado", "a_mao"]);

const TIPOS = new Set(["pedido", "servido"]);

/**
 * As coordenadas que se aproveitam, campo a campo, pelo vocabulário fechado; nunca texto livre, e `null` se
 * nenhuma vale. Um campo errado não apaga os outros, e espécie desconhecida vale pelo gênero. `especies`: as
 * do projeto (`despachoDoProjeto.especies`).
 */
export function coordenadasDaLinha(escritas, { especies } = {}) {
  if (!escritas || typeof escritas !== "object" || Array.isArray(escritas)) return null;
  const so = {};
  for (const c of NIVEIS_DE_COORDENADA) {
    if (!Object.hasOwn(escritas, c)) continue;
    const r = aproveitarCoordenada(c, escritas[c], { especies });
    if (r.ok) so[c] = r.valor;
  }
  return Object.keys(so).length ? so : null;
}

const escalar = (v) => (typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? v : null);

/** Só as chaves de `CHAVES`; escalar ou `null`; as coordenadas pelo vocabulário. Nunca lança. */
export function montarLinha(campos = {}, { agora = () => new Date(), especies } = {}) {
  const c = campos && typeof campos === "object" ? campos : {};
  const linha = {};
  for (const k of CHAVES) {
    if (k === "coordenadas") linha[k] = coordenadasDaLinha(c[k], { especies });
    else linha[k] = escalar(c[k]);
  }
  if (!TIPOS.has(linha.tipo)) linha.tipo = "pedido";
  if (linha.despacho_id !== null && !UUID_RE.test(String(linha.despacho_id))) linha.despacho_id = null;
  if (linha.nonce !== null && !NONCE_RE.test(String(linha.nonce))) linha.nonce = null;
  if (linha.criado_em === null) linha.criado_em = agora().toISOString();
  if (linha.jeito !== null && !JEITOS.includes(linha.jeito)) linha.jeito = null;
  return linha;
}

/**
 * A declaração da estação (`~/.claude/sistoli/jeito`, uma palavra), a mesma que a sessão lê em
 * `sessao-marca.mjs` (`lerJeitoDaEstacao`). Ausente ou fora da lista: `null`, nunca um palpite.
 */
export function jeitoDaEstacao({ jeitoPath = path.join(os.homedir(), ".claude", "sistoli", "jeito") } = {}) {
  try {
    const v = readFileSync(jeitoPath, "utf8").trim();
    return JEITOS_DA_ESTACAO.includes(v) ? v : null;
  } catch {
    return null;
  }
}

/** O arquivo do destino padrão do corpo. */
export function arquivoPadrao({ projeto, env = process.env } = {}) {
  const base = env.XDG_STATE_HOME || path.join(os.homedir(), ".local", "state");
  const nome = String(projeto || "projeto").replace(/[^A-Za-z0-9._-]/g, "_") || "projeto";
  return path.join(base, "vega", "despachos", `${nome}.jsonl`);
}

function lerJsonl(arquivo) {
  let texto;
  try {
    texto = readFileSync(arquivo, "utf8");
  } catch {
    return [];
  }
  const saida = [];
  for (const l of texto.split("\n")) {
    if (!l.trim()) continue;
    try {
      saida.push(JSON.parse(l));
    } catch {
      /* linha corrompida não derruba a leitura */
    }
  }
  return saida;
}

/** O destino padrão do corpo: JSONL só de anexar. */
export function destinoPadrao({ projeto, env = process.env } = {}) {
  const arquivo = arquivoPadrao({ projeto, env });
  return {
    arquivo,
    gravar(linha) {
      mkdirSync(path.dirname(arquivo), { recursive: true });
      appendFileSync(arquivo, `${JSON.stringify(linha)}\n`);
    },
    acharDespacho(nonce) {
      const l = lerJsonl(arquivo).find((x) => x?.tipo !== "servido" && x?.nonce === nonce && x?.despacho_id);
      return l ? l.despacho_id : null;
    },
  };
}

/** O destino escolhido: o do adaptador, quando declara `destinoDaLinha`; senão o padrão. */
export function destinoDoProjeto({ despacho = null, projeto, env = process.env } = {}) {
  const padrao = destinoPadrao({ projeto, env });
  if (despacho && typeof despacho.destinoDaLinha === "function")
    return {
      arquivo: null,
      gravar: (linha) => despacho.destinoDaLinha(linha),
      acharDespacho: typeof despacho.acharDespacho === "function" ? (n) => despacho.acharDespacho(n) : () => null,
    };
  return padrao;
}

/** Grava a linha no destino. Lança se o destino lançar (quem chama decide o que fazer). */
export function gravarLinha(linha, opcoes = {}) {
  const destino = opcoes.destino ?? destinoDoProjeto(opcoes);
  return destino.gravar(linha);
}

/** O servido completa a linha de pedido pelo `despacho_id`. Sem id, nada a completar. */
export function completarLinha(despacho_id, campos, opcoes = {}) {
  const linha = montarLinha({ ...campos, tipo: "servido", despacho_id }, { especies: opcoes.despacho?.especies });
  if (!linha.despacho_id) throw new Error("completarLinha: despacho_id ilegível");
  return gravarLinha(linha, opcoes);
}

// ── a entrada `--stdin` (o guard e o servido chamam por aqui) ────────────────────────────────

function despachoDaRaiz(raiz) {
  return { despacho: null, projeto: raiz ? path.basename(raiz) : null };
}

async function despachoDoProjetoAsync(raiz) {
  const base = despachoDaRaiz(raiz);
  if (!raiz) return base;
  try {
    const adaptador = await import("../conducao/adaptador.mjs");
    const decl = adaptador.lerAdaptador(raiz, {});
    const projeto = typeof decl.projeto === "string" && decl.projeto ? decl.projeto : base.projeto;
    let despacho = null;
    try {
      despacho = adaptador.codigoDoAdaptador(raiz).despacho ?? null;
    } catch {
      despacho = null;
    }
    return { despacho, projeto };
  } catch {
    return base;
  }
}

/**
 * O que o `--stdin` aceita: `{ op: "gravar", raiz, linha }`, `{ op: "completar", raiz, despacho_id, campos }`
 * ou `{ op: "achar", raiz, nonce }`. Saída: JSON no stdout. Exit 0 feito · 1 não achou · 2 erro.
 */
export async function executarEntrada(entrada, { env = process.env } = {}) {
  const { despacho, projeto } = await despachoDoProjetoAsync(entrada?.raiz);
  const opcoes = { despacho, projeto, env };
  if (entrada?.op === "gravar") {
    // O jeito que o guard não trouxe vem da declaração da estação.
    const bruta = entrada.linha && typeof entrada.linha === "object" ? entrada.linha : {};
    const comJeito = { ...bruta, jeito: bruta.jeito ?? jeitoDaEstacao({ jeitoPath: entrada.jeitoPath ?? undefined }) };
    await gravarLinha(montarLinha(comJeito, { especies: despacho?.especies }), opcoes);
    return { code: 0, saida: { ok: true } };
  }
  if (entrada?.op === "achar") {
    // `await`: o destino do adaptador pode achar no banco (a Sistoli, T13); o padrão é síncrono.
    const id = await destinoDoProjeto(opcoes).acharDespacho(entrada.nonce);
    return id ? { code: 0, saida: { ok: true, despacho_id: id } } : { code: 1, saida: { ok: false, motivo: "linha-nao-achada" } };
  }
  if (entrada?.op === "completar") {
    await completarLinha(entrada.despacho_id, entrada.campos, opcoes);
    return { code: 0, saida: { ok: true } };
  }
  return { code: 2, saida: { ok: false, motivo: "op-desconhecida" } };
}

// `VEGA_LINHA_PRAZO_MS` existe para a suíte: com 8 arquivos de teste em paralelo só o node do filho já
// passa de 1,5 s, e o teste media a máquina em vez da regra (CI de 23/12/2026, runner da VPS).
function chamarFilho(entrada, { env = process.env, timeout = Number(env.VEGA_LINHA_PRAZO_MS) || TIMEOUT_DO_DESTINO_MS } = {}) {
  return execFileSync(process.execPath, [ESTE, "--stdin"], {
    input: JSON.stringify(entrada),
    timeout,
    env,
    stdio: ["pipe", "pipe", "ignore"],
    encoding: "utf8",
  });
}

/**
 * Grava a linha por processo filho, síncrono, com prazo (para o hook, que sai logo depois: um
 * `import()` morreria no `exit`). Devolve `{ ok: true }` ou `{ ok: false, motivo }` com o motivo
 * de `linha-perdida` (`timeout` | `exit` | `throw`); nunca lança.
 */
export function gravarSincrono(linha, { raiz, env = process.env, timeout } = {}) {
  return rodarFilho({ op: "gravar", raiz, linha }, { env, timeout });
}

/** O `servido` acha a linha pelo nonce da ação. `{ ok, despacho_id }` ou `{ ok: false, motivo }`. */
export function acharSincrono(nonce, { raiz, env = process.env, timeout } = {}) {
  return rodarFilho({ op: "achar", raiz, nonce }, { env, timeout });
}

/** O `servido` completa a linha pelo `despacho_id`. */
export function completarSincrono(despacho_id, campos, { raiz, env = process.env, timeout } = {}) {
  return rodarFilho({ op: "completar", raiz, despacho_id, campos }, { env, timeout });
}

function rodarFilho(entrada, { env, timeout }) {
  try {
    const bruto = chamarFilho(entrada, { env, timeout });
    let r = { ok: true };
    try {
      r = JSON.parse(bruto);
    } catch {
      /* saída vazia: o exit 0 diz que deu certo */
    }
    return r;
  } catch (e) {
    const motivo = e && e.code === "ETIMEDOUT" ? "timeout" : e && typeof e.status === "number" ? "exit" : "throw";
    return { ok: false, motivo, status: typeof e?.status === "number" ? e.status : null };
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === ESTE && process.argv.includes("--stdin")) {
  let bruto = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => (bruto += c));
  process.stdin.on("end", async () => {
    let r;
    try {
      r = await executarEntrada(JSON.parse(bruto));
    } catch {
      process.exit(2);
    }
    process.stdout.write(JSON.stringify(r.saida));
    process.exit(r.code);
  });
}
