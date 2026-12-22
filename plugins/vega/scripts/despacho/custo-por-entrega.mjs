/**
 * custo-por-entrega.mjs — o custo por entrega aceita, por coordenada (VEGA-40 T14, AC-VEGA40-5).
 *
 * Liga três coisas:
 *   1. as LINHAS por despacho (T12/T13): quem despachou, coordenadas, modelo e esforço, tokens;
 *   2. o DESFECHO, lido do log da condução (`log-eventos.mjs`): a task fechou na primeira tentativa,
 *      foi refeita ou segue aberta, e o último estado de CI que o log guarda;
 *   3. os TOKENS dos transcripts (o `usoDaSessao` do adaptador) quando a linha não os traz, e a
 *      conversão da telemetria do Codex (`--codex`) em linhas pelo mesmo `montarLinha`.
 *
 * CICLO E TASK. A linha do guard não traz ciclo nem task; traz o `nonce` da ação. O log da condução
 * grava o mesmo nonce no evento da tentativa (`tentativa:<ciclo>/<task>/<n>`), e é por ele que a
 * linha sem ciclo/task se liga à task (`ligacaoPorNonce`). A linha que já traz os dois fica como está.
 *
 * ENTREGA ACEITA = task com evento `conferida` no log. Seu custo é a soma de TODOS os despachos da
 * task (a tentativa que fechou e as que foram refeitas: refazer é custo da entrega). O custo por
 * coordenada é essa soma, dividida pelas entregas aceitas daquela coordenada (a coordenada da
 * entrega é a do despacho da última tentativa). Despacho sem ciclo/task, ou de task que não
 * fechou, não entra na soma: aparece em `semEntrega` e em `semLigacao`, nunca some calado.
 *
 * DE ONDE VEM O NÚMERO. Todo custo diz a fonte: `tabela` = tokens × tarifa de lista que o
 * adaptador dá (`leitorDeCusto().tarifa`); é estimativa, nunca fatura. Cache lido e cache escrito
 * têm tarifa própria, nunca a da entrada. Modelo fora da tabela (o Codex escolhe o modelo pela
 * conta), ou projeto sem tarifa no adaptador, fica `sem-preco`: os tokens somam, o USD não. Tokens
 * de raciocínio são coluna própria e subconjunto de `output`: o custo conta `output` uma vez.
 *
 * CORPO E ADAPTADOR. O corpo não importa nada do projeto (a pasta sai inteira na vitrine): a
 * tarifa, a leitura de transcript e a leitura das linhas vêm do `despachoDoProjeto` do adaptador,
 * todos opcionais — `leitorDeCusto()` → `{ tarifa(modelo), usoDaSessao(linhas) }` e
 * `lerDespachos()` → as linhas do destino dele. Sem `lerDespachos`, o JSONL padrão do corpo.
 *
 * CODEX. `--codex <arquivo|pasta>` roda NA ESTAÇÃO (os arquivos de sessão ficam em
 * `~/.codex/sessions/AAAA/MM/DD/rollout-*.jsonl`) e imprime só as linhas montadas por `montarLinha`
 * (lista fechada de chaves). Só lê `session_meta`, `turn_context` e `event_msg` `token_count`;
 * `response_item`, `tool_result`, mensagens e instruções nunca são lidos nem copiados.
 *
 * Uso:
 *   custo-por-entrega.mjs --log <jsonl>... [--linhas <json|jsonl>...] [--raiz <repo>] [--transcripts <pasta>] [--por <nivel>] [--json]
 *     (sem --linhas, lê as linhas pelo destino do adaptador da raiz — a corrente, sem --raiz)
 *   custo-por-entrega.mjs --codex <caminho>          (imprime linhas JSONL, nada mais)
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { lerLog } from "../conducao/log-eventos.mjs";
import { arquivoPadrao, montarLinha } from "./linha.mjs";

export const NIVEIS = Object.freeze(["estrago", "etapa", "quem_decide", "o_que_toca"]);
export const FONTE_TABELA = "tabela: tokens × tarifa de lista (estimativa, não fatura)";
export const FONTE_SEM_PRECO = "sem-preco: modelo fora da tabela de tarifas, só tokens";
export const FONTE_SEM_TOKENS = "sem-tokens: a linha não traz tokens (complete com --transcripts)";
export const FONTE_SEM_TARIFA = "sem-preco: o adaptador não dá tarifa, só tokens";

// ── linha → forma plana ──────────────────────────────────────────────────────────

const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Number(v) : null);

/** Aceita a linha do corpo (`gen_ai.*`, `coordenadas`) ou a de colunas do banco (T13). */
export function normalizarLinha(l) {
  const c = l?.coordenadas && typeof l.coordenadas === "object" ? l.coordenadas : l ?? {};
  return {
    despacho_id: l?.despacho_id ?? null,
    nonce: l?.nonce ?? null,
    host: l?.host ?? null,
    projeto: l?.projeto ?? null,
    ciclo: l?.ciclo ?? null,
    task: l?.task ?? null,
    tentativa: num(l?.tentativa),
    tipo: l?.tipo ?? "pedido",
    modelo: l?.["gen_ai.response.model"] ?? l?.response_model ?? l?.["gen_ai.request.model"] ?? l?.request_model ?? null,
    modeloPedido: l?.["gen_ai.request.model"] ?? l?.request_model ?? null,
    entrada: num(l?.["gen_ai.usage.input_tokens"] ?? l?.input_tokens),
    saida: num(l?.["gen_ai.usage.output_tokens"] ?? l?.output_tokens),
    raciocinio: num(l?.["gen_ai.usage.reasoning_tokens"] ?? l?.reasoning_tokens),
    // A linha do corpo não tem coluna de cache: ele só entra pela leitura do transcript.
    cacheLido: null,
    cacheEscrito: null,
    coordenadas: Object.fromEntries(NIVEIS.map((n) => [n, c[n] ?? null])),
  };
}

/** Colapsa pedido + servido do mesmo `despacho_id` (o servido completa o pedido). */
export function juntarLinhas(linhas) {
  const por = new Map();
  const soltas = [];
  for (const bruta of linhas) {
    const l = normalizarLinha(bruta);
    if (!l.despacho_id) {
      soltas.push(l);
      continue;
    }
    const antes = por.get(l.despacho_id);
    if (!antes) por.set(l.despacho_id, l);
    else
      for (const [k, v] of Object.entries(l)) {
        if (k === "coordenadas") {
          for (const n of NIVEIS) antes.coordenadas[n] ??= v[n];
        } else if (v !== null && (antes[k] === null || ["modelo", "entrada", "saida", "raciocinio", "cacheLido", "cacheEscrito"].includes(k))) antes[k] = v;
      }
  }
  return [...por.values(), ...soltas];
}

// ── desfecho pelo log da condução ─────────────────────────────────────────────────

/**
 * Do log de UM ciclo: por task, `fechou`, quantas tentativas abriu e o último estado de CI.
 * `desfecho`: `fechou-na-primeira` · `refez` (fechou depois de 2 ou mais) · `aberta`.
 */
export function desfechoDoLog(linhas) {
  const tasks = new Map();
  const da = (t) => {
    if (!tasks.has(t)) tasks.set(t, { tentativas: new Set(), fechou: false, ci: null });
    return tasks.get(t);
  };
  for (const l of linhas) {
    if (l.linha !== "evento") continue;
    const ids = (l.objetos ?? []).map((o) => o.id);
    for (const id of ids) {
      // A task é o segmento inteiro (`T12`, `T12a`, ou a etapa de plano que a coluna aceita).
      const t = /^tentativa:[^/]+\/([^/]+)\/(\d+)$/.exec(id);
      if (t) da(t[1]).tentativas.add(Number(t[2]));
      const k = /^task:[^/]+\/([^/]+)$/.exec(id);
      if (k) {
        if (l.procedencia === "registrado" && l.acao === "conferida") da(k[1]).fechou = true;
        const ci = l.atributos?.verificacao ?? (l.acao === "ler-run" ? l.atributos?.estado : null);
        if (ci) da(k[1]).ci = ci;
      }
    }
  }
  const saida = {};
  for (const [task, t] of tasks) {
    const n = t.tentativas.size;
    saida[task] = {
      fechou: t.fechou,
      tentativas: n,
      ci: t.ci,
      desfecho: !t.fechou ? "aberta" : n <= 1 ? "fechou-na-primeira" : "refez",
    };
  }
  return saida;
}

/**
 * Dos logs: `{ nonce → { ciclo, task, tentativa } }`, pelo evento que traz o `nonce` da ação e o
 * objeto `tentativa:<ciclo>/<task>/<n>`. É como a linha do guard (sem ciclo nem task) acha a task.
 */
export function ligacaoPorNonce(logsPorCiclo) {
  const saida = {};
  for (const linhas of Object.values(logsPorCiclo ?? {}))
    for (const l of linhas ?? []) {
      const nonce = l?.linha === "evento" ? l.atributos?.nonce : null;
      if (typeof nonce !== "string" || !nonce || saida[nonce]) continue;
      for (const o of l.objetos ?? []) {
        const t = /^tentativa:([^/]+)\/([^/]+)\/(\d+)$/.exec(o?.id ?? "");
        if (t) {
          saida[nonce] = { ciclo: t[1], task: t[2], tentativa: Number(t[3]) };
          break;
        }
      }
    }
  return saida;
}

// ── custo ─────────────────────────────────────────────────────────────────────────

/**
 * USD de uma linha plana pela tarifa de lista, ou `null` sem preço (modelo fora da tabela, sem
 * tokens, ou sem `tarifa`). `tarifa(modelo, { host })` → `{ in, out, cacheRead, cacheWrite }` por 1M, ou `null`.
 */
export function custoDaLinha(l, { tarifa = null } = {}) {
  if (l.entrada === null && l.saida === null) return { usd: null, fonte: FONTE_SEM_TOKENS };
  // O transcript já traz o custo somado resposta a resposta (sessão com dois modelos, faixa de prompt).
  if (l.usdMedido === null) return { usd: null, fonte: FONTE_SEM_PRECO };
  if (typeof l.usdMedido === "number") return { usd: l.usdMedido, fonte: FONTE_TABELA };
  if (typeof tarifa !== "function") return { usd: null, fonte: FONTE_SEM_TARIFA };
  const r = tarifa(l.modelo ?? "", l.host ? { host: l.host } : {});
  if (!r) return { usd: null, fonte: FONTE_SEM_PRECO };
  const usd = (l.entrada ?? 0) * r.in + (l.saida ?? 0) * r.out + (l.cacheLido ?? 0) * r.cacheRead + (l.cacheEscrito ?? 0) * r.cacheWrite;
  return { usd: usd / 1e6, fonte: FONTE_TABELA };
}

/** Completa tokens que a linha não traz com a leitura de transcript por nonce (`{ nonce → usoDaSessao }`). */
export function completarComTranscripts(linhas, porNonce) {
  return linhas.map((l) => {
    if (l.entrada !== null || !l.nonce || !porNonce?.[l.nonce]) return l;
    const u = porNonce[l.nonce];
    return {
      ...l,
      entrada: u.input,
      cacheLido: u.cacheRead ?? 0,
      cacheEscrito: u.cacheWrite ?? 0,
      saida: u.output,
      raciocinio: u.reasoning,
      modelo: l.modelo ?? u.models?.[0] ?? null,
      daTranscript: true,
      // Leitor que dá `usd` manda nele; com resposta sem preço, o total seria menor que o real: `null`.
      ...(typeof u.usd === "number" ? { usdMedido: u.unpriced ? null : u.usd } : {}),
    };
  });
}

/**
 * O relatório. `logsPorCiclo`: `{ ciclo → linhas do log }`. `por`: um nível de coordenada
 * (`estrago`…) ou `todas` (a tupla inteira). `tarifa`: a do adaptador (ver `custoDaLinha`).
 */
export function custoPorEntrega(linhas, logsPorCiclo, { por = "todas", tarifa = null } = {}) {
  if (por !== "todas" && !NIVEIS.includes(por)) throw new Error(`--por: ${por} não é nível de coordenada (${NIVEIS.join(", ")} ou todas)`);
  const desfechos = Object.fromEntries(Object.entries(logsPorCiclo).map(([c, l]) => [c, desfechoDoLog(l)]));
  const ligacao = ligacaoPorNonce(logsPorCiclo);
  const porTask = new Map();
  const semLigacao = [];
  const semEntrega = [];
  for (const bruta of linhas) {
    const lig = !(bruta.ciclo && bruta.task) && bruta.nonce ? ligacao[bruta.nonce] : null;
    const l = lig ? { ...bruta, ciclo: lig.ciclo, task: lig.task, tentativa: bruta.tentativa ?? lig.tentativa } : bruta;
    const d = l.ciclo && l.task ? desfechos[l.ciclo]?.[l.task] : null;
    if (!d) {
      semLigacao.push(l.despacho_id ?? l.nonce ?? "(sem id)");
      continue;
    }
    if (!d.fechou) {
      semEntrega.push(l.despacho_id ?? l.nonce ?? "(sem id)");
      continue;
    }
    const chave = `${l.ciclo}/${l.task}`;
    if (!porTask.has(chave)) porTask.set(chave, { d, linhas: [] });
    porTask.get(chave).linhas.push(l);
  }
  const grupos = {};
  for (const [chave, { d, linhas: ls }] of porTask) {
    const ultima = [...ls].sort((a, b) => (a.tentativa ?? 0) - (b.tentativa ?? 0)).at(-1);
    const rotulo = por === "todas" ? NIVEIS.map((n) => ultima.coordenadas[n] ?? "-").join(" · ") : ultima.coordenadas[por] ?? "-";
    const g = (grupos[rotulo] ??= { entregas: 0, naPrimeira: 0, refeitas: 0, despachos: 0, entrada: 0, saida: 0, raciocinio: 0, cacheLido: 0, cacheEscrito: 0, usd: 0, semPreco: 0, fontes: new Set(), tasks: [] });
    g.entregas++;
    if (d.desfecho === "fechou-na-primeira") g.naPrimeira++;
    else g.refeitas++;
    g.tasks.push(chave);
    for (const l of ls) {
      const c = custoDaLinha(l, { tarifa });
      g.despachos++;
      g.entrada += l.entrada ?? 0;
      g.cacheLido += l.cacheLido ?? 0;
      g.cacheEscrito += l.cacheEscrito ?? 0;
      g.saida += l.saida ?? 0;
      g.raciocinio += l.raciocinio ?? 0;
      if (c.usd === null) g.semPreco++;
      else g.usd += c.usd;
      g.fontes.add(l.daTranscript && c.usd !== null ? `${c.fonte}, tokens do transcript` : c.fonte);
    }
  }
  const coordenadas = Object.entries(grupos)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([coordenada, g]) => ({
      coordenada,
      entregas: g.entregas,
      naPrimeira: g.naPrimeira,
      refeitas: g.refeitas,
      despachos: g.despachos,
      tokens: { entrada: g.entrada, saida: g.saida, raciocinio: g.raciocinio, cacheLido: g.cacheLido, cacheEscrito: g.cacheEscrito },
      usd: Number(g.usd.toFixed(6)),
      // Nenhum despacho com preço: o custo é desconhecido, não zero.
      usdPorEntrega: g.entregas && g.semPreco < g.despachos ? Number((g.usd / g.entregas).toFixed(6)) : null,
      despachosSemPreco: g.semPreco,
      fonte: [...g.fontes].sort().join(" + "),
      tasks: g.tasks.sort(),
    }));
  return { por, coordenadas, semLigacao, semEntrega, fonteDoCusto: typeof tarifa === "function" ? FONTE_TABELA : FONTE_SEM_TARIFA };
}

// ── Codex: arquivos de sessão → linhas montadas ───────────────────────────────────

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ARQUIVO_DE_SESSAO = /^rollout-.*\.jsonl$/;

/** `despacho_id` estável: o id da sessão do Codex quando é uuid, senão um uuid derivado do hash dele. */
function uuidDe(texto) {
  if (UUID.test(String(texto))) return String(texto);
  const h = createHash("sha1").update(String(texto)).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/**
 * UM arquivo de sessão do Codex → UMA linha montada, ou `null` sem `session_meta`. Só `session_meta`,
 * `turn_context` e `event_msg` do tipo `token_count` são lidos, e só números, ids e papéis saem.
 */
export function linhaDaSessaoCodex(textos, { projeto = null } = {}) {
  let id = null;
  let papel = null;
  let modelo = null;
  let esforco = null;
  let uso = null;
  let quando = null;
  for (const t of textos) {
    if (!t.trim()) continue;
    let o;
    try {
      o = JSON.parse(t);
    } catch {
      continue;
    }
    const p = o?.payload;
    if (o?.type === "session_meta" && p) {
      id ??= p.id ?? p.session_id ?? null;
      papel ??= p.source?.subagent?.thread_spawn?.agent_role ?? p.agent_role ?? null;
      quando ??= o.timestamp ?? null;
    } else if (o?.type === "turn_context" && p) {
      modelo = p.model ?? modelo;
      esforco = p.effort ?? esforco;
    } else if (o?.type === "event_msg" && p?.type === "token_count" && p.info?.total_token_usage) {
      uso = p.info.total_token_usage; // o total da sessão só cresce: vale o último
    }
  }
  if (!id) return null;
  return montarLinha({
    tipo: "servido",
    despacho_id: uuidDe(id),
    criado_em: quando,
    host: "codex",
    projeto,
    quem_despachou: "codex",
    tipo_de_agente: papel,
    "gen_ai.request.model": null, // o modelo fica com a conta (D-VEGA40-12)
    "gen_ai.response.model": modelo,
    "gen_ai.response.reasoning.level": esforco,
    "gen_ai.usage.input_tokens": uso?.input_tokens ?? null,
    "gen_ai.usage.output_tokens": uso?.output_tokens ?? null,
    "gen_ai.usage.reasoning_tokens": uso?.reasoning_output_tokens ?? null,
  });
}

function arquivosDeSessao(caminho) {
  const st = statSync(caminho);
  if (st.isFile()) return [caminho];
  const saida = [];
  for (const e of readdirSync(caminho, { withFileTypes: true })) {
    const cheio = path.join(caminho, e.name);
    if (e.isDirectory()) saida.push(...arquivosDeSessao(cheio));
    else if (ARQUIVO_DE_SESSAO.test(e.name)) saida.push(cheio);
  }
  return saida.sort();
}

export function linhasDoCodex(caminho, opcoes = {}) {
  return arquivosDeSessao(caminho)
    .map((f) => linhaDaSessaoCodex(readFileSync(f, "utf8").split("\n"), opcoes))
    .filter(Boolean);
}

// ── transcripts por nonce (só o número entra; o texto fica onde estava) ───────────

/** O texto da PRIMEIRA mensagem `user` do transcript (o pedido que abriu a sessão), ou "". */
export function primeiroPedido(linhas) {
  for (const t of linhas) {
    if (!t.trim()) continue;
    let o;
    try {
      o = JSON.parse(t);
    } catch {
      continue;
    }
    if (o?.type !== "user") continue;
    const c = o.message?.content;
    return typeof c === "string" ? c : JSON.stringify(c ?? "");
  }
  return "";
}

/**
 * Acha a sessão de cada nonce e devolve `{ porNonce: { nonce → usoDaSessao }, ambiguos: [nonce] }`.
 * A sessão de um despacho é a que o nonce ABRIU: ele está no primeiro pedido dela. O nonce também
 * aparece no transcript de quem criou a sessão (o `create_session` da condutora), e por isso
 * aparecer no texto não basta. Nonce no primeiro pedido de mais de um transcript fica fora, em
 * `ambiguos`: atribuir a um deles seria escolher pela ordem do disco.
 */
export function transcriptsPorNonce(pasta, nonces, { usoDaSessao }) {
  if (typeof usoDaSessao !== "function") throw new Error("transcriptsPorNonce: sem usoDaSessao (o adaptador não lê transcript)");
  const achados = {};
  const quer = [...new Set(nonces.filter(Boolean))];
  const jsonl = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? jsonl(path.join(dir, e.name)) : e.name.endsWith(".jsonl") ? [path.join(dir, e.name)] : []));
  for (const f of jsonl(pasta).sort()) {
    const linhas = readFileSync(f, "utf8").split("\n");
    const pedido = primeiroPedido(linhas);
    const meus = quer.filter((n) => pedido.includes(n));
    if (!meus.length) continue;
    const uso = usoDaSessao(linhas);
    for (const n of meus) (achados[n] ??= []).push(uso);
  }
  const porNonce = {};
  const ambiguos = [];
  for (const [n, usos] of Object.entries(achados)) {
    if (usos.length === 1) porNonce[n] = usos[0];
    else ambiguos.push(n);
  }
  return { porNonce, ambiguos };
}

// ── CLI ───────────────────────────────────────────────────────────────────────────

/** Linhas de um arquivo: um array JSON (o `--json` de um verbo de leitura) ou JSONL. Conta as que não leu. */
export function lerLinhasDoArquivo(arquivo) {
  const texto = readFileSync(arquivo, "utf8");
  if (texto.trimStart().startsWith("[")) {
    const a = JSON.parse(texto);
    if (!Array.isArray(a)) throw new Error(`${arquivo}: JSON que não é array de linhas`);
    return { linhas: a, descartadas: 0 };
  }
  const linhas = [];
  let descartadas = 0;
  for (const l of texto.split("\n")) {
    if (!l.trim()) continue;
    try {
      linhas.push(JSON.parse(l));
    } catch {
      descartadas++;
    }
  }
  return { linhas, descartadas };
}

/** O `despachoDoProjeto` e o projeto da raiz, pelo adaptador; sem adaptador, `{ despacho: null }`. */
async function despachoDaRaiz(raiz) {
  const adaptador = await import("../conducao/adaptador.mjs");
  const decl = adaptador.lerAdaptador(raiz, {});
  const projeto = typeof decl.projeto === "string" && decl.projeto ? decl.projeto : path.basename(raiz);
  return { despacho: adaptador.codigoDoAdaptador(raiz).despacho ?? null, projeto };
}

function valores(args, flag) {
  const v = [];
  for (let i = 0; i < args.length; i++) if (args[i] === flag && args[i + 1]) v.push(args[++i]);
  return v;
}

export function texto(r) {
  const out = [`custo por entrega aceita (por ${r.por}) — fonte do custo: ${r.fonteDoCusto}`];
  for (const g of r.coordenadas)
    out.push(
      `${g.coordenada}: ${g.entregas} entrega(s) (${g.naPrimeira} na 1ª, ${g.refeitas} refeita(s)) · ${g.despachos} despacho(s) · $${g.usdPorEntrega?.toFixed(4) ?? "?"}/entrega${g.despachosSemPreco && g.usdPorEntrega !== null ? ` (parcial: ${g.despachosSemPreco} despacho(s) sem preço)` : ""} · tokens ${g.tokens.entrada}/${g.tokens.saida} (raciocínio ${g.tokens.raciocinio}) · fonte: ${g.fonte}`,
    );
  if (r.semEntrega.length) out.push(`sem entrega aceita (fora da soma): ${r.semEntrega.length}`);
  if (r.semLigacao.length) out.push(`sem ligação com ciclo/task (fora da soma): ${r.semLigacao.length}`);
  return out.join("\n");
}

// A linha de comando mora numa função: um `await` no corpo do módulo faria o módulo (e todo importador,
// como o adaptador da Sistoli por `calibracao.mjs`) deixar de ser carregável por `require()` (T22).
async function principal() {
  const args = process.argv.slice(2);
  const codex = valores(args, "--codex");
  if (codex.length) {
    for (const c of codex) for (const l of linhasDoCodex(c)) process.stdout.write(`${JSON.stringify(l)}\n`);
    process.exit(0);
  }
  const arqLinhas = valores(args, "--linhas");
  const arqLogs = valores(args, "--log");
  const sair = (msg) => {
    process.stderr.write(`custo-por-entrega: ${msg}\n`);
    process.exit(2);
  };
  if (!arqLogs.length)
    sair("uso: custo-por-entrega.mjs --log <jsonl>... [--linhas <json|jsonl>...] [--raiz <repo>] [--transcripts <pasta>] [--por <nivel>] [--json]\n       custo-por-entrega.mjs --codex <arquivo|pasta>");
  const [raiz = process.cwd()] = valores(args, "--raiz");
  let despacho = null;
  let projeto = path.basename(raiz);
  try {
    ({ despacho, projeto } = await despachoDaRaiz(raiz));
  } catch (e) {
    // Sem adaptador legível o relatório segue sem tarifa e sem transcript, e diz isso.
    process.stderr.write(`custo-por-entrega: adaptador ilegível em ${raiz} (${e?.message ?? e}); sem tarifa nem leitura de transcript\n`);
  }

  let brutas = [];
  if (arqLinhas.length) {
    for (const f of arqLinhas) {
      const { linhas: ls, descartadas } = lerLinhasDoArquivo(f);
      if (descartadas) process.stderr.write(`custo-por-entrega: ${f}: ${descartadas} linha(s) ilegível(is) fora da soma\n`);
      brutas.push(...ls);
    }
  } else if (typeof despacho?.lerDespachos === "function") {
    brutas = await despacho.lerDespachos();
  } else {
    const arquivo = arquivoPadrao({ projeto });
    if (!existsSync(arquivo)) sair(`sem --linhas, e o destino padrão ${arquivo} não existe`);
    const { linhas: ls, descartadas } = lerLinhasDoArquivo(arquivo);
    if (descartadas) process.stderr.write(`custo-por-entrega: ${arquivo}: ${descartadas} linha(s) ilegível(is) fora da soma\n`);
    brutas = ls;
  }
  let linhas = juntarLinhas(brutas);

  const leitor = typeof despacho?.leitorDeCusto === "function" ? await despacho.leitorDeCusto() : null;
  const [pasta] = valores(args, "--transcripts");
  if (pasta) {
    if (typeof leitor?.usoDaSessao !== "function") sair("--transcripts: o adaptador não dá usoDaSessao");
    const { porNonce, ambiguos } = transcriptsPorNonce(pasta, linhas.filter((l) => l.entrada === null).map((l) => l.nonce), { usoDaSessao: leitor.usoDaSessao });
    if (ambiguos.length) process.stderr.write(`custo-por-entrega: ${ambiguos.length} nonce(s) no primeiro pedido de mais de um transcript, sem tokens: ${ambiguos.join(", ")}\n`);
    linhas = completarComTranscripts(linhas, porNonce);
  }

  const logs = {};
  for (const f of arqLogs) {
    if (!existsSync(f)) sair(`--log ${f}: arquivo não existe`);
    const ls = lerLog(f);
    const ciclo = ls.find((l) => l.linha === "objeto" && l.tipo === "ciclo")?.id?.replace(/^ciclo:/, "");
    if (!ciclo) sair(`--log ${f}: nenhum objeto ciclo no log (${ls.length} linha(s))`);
    logs[ciclo] = [...(logs[ciclo] ?? []), ...ls];
  }
  const [por] = valores(args, "--por");
  const r = custoPorEntrega(linhas, logs, { por: por ?? "todas", tarifa: leitor?.tarifa ?? null });
  process.stdout.write(args.includes("--json") ? `${JSON.stringify(r)}\n` : `${texto(r)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  principal().catch((e) => {
    process.stderr.write(`custo-por-entrega: ${e?.message ?? e}\n`);
    process.exit(1);
  });
}
