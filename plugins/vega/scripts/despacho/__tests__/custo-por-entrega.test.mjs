/**
 * custo-por-entrega.test.mjs — o custo por entrega aceita por coordenada (VEGA-40 T14, AC-VEGA40-5).
 *
 * Fixtures: linhas de despacho, log da condução (via `linhasDoEvento`), transcript e sessão do
 * Codex com frase-sentinela em `tool_result` e na mensagem (a sentinela sai 0 vezes).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { linhasDoEvento } from "../../conducao/log-eventos.mjs";
import { CHAVES, arquivoPadrao } from "../linha.mjs";
import { lerAdaptador } from "../../conducao/adaptador.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import {
  FONTE_TABELA,
  FONTE_SEM_TARIFA,
  FONTE_SEM_TOKENS,
  completarComTranscripts,
  custoDaLinha,
  custoPorEntrega,
  desfechoDoLog,
  juntarLinhas,
  lerLinhasDoArquivo,
  ligacaoPorNonce,
  linhaDaSessaoCodex,
  linhasDoCodex,
  transcriptsPorNonce,
} from "../custo-por-entrega.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(AQUI, "..", "custo-por-entrega.mjs");
const CICLO = "VEGA-99-teste";
const SENTINELA = "FRASE-SENTINELA-DO-CODEX-5521";
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const nonce = (n) => String(n).padStart(16, "0");

// O corpo não importa nada do projeto: a tarifa e a leitura de transcript entram como o adaptador as daria.
const TARIFA_SONNET = { in: 3, out: 15, cacheRead: 0.3, cacheWrite: 3.75 };
const tarifa = (modelo) => (/sonnet/.test(modelo ?? "") ? TARIFA_SONNET : null);
/** Leitura de sessão de teste: soma o `usage` de cada linha, sem a regra de dedupe do projeto. */
const usoDaSessao = (linhas) => {
  const u = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, models: [] };
  for (const t of linhas) {
    let o;
    try {
      o = JSON.parse(t);
    } catch {
      continue;
    }
    const x = o?.message?.usage;
    if (!x) continue;
    u.input += x.input_tokens ?? 0;
    u.output += x.output_tokens ?? 0;
    u.cacheRead += x.cache_read_input_tokens ?? 0;
    u.cacheWrite += x.cache_creation_input_tokens ?? 0;
    u.reasoning += x.output_tokens_details?.reasoning_tokens ?? 0;
    if (o.message.model && !u.models.includes(o.message.model)) u.models.push(o.message.model);
  }
  return u;
};

const COORD_A = { estrago: "desfaz_no_git/ramo_do_ciclo", etapa: "execucao/task", quem_decide: "engenharia/operador_da_sessao", o_que_toca: "harness" };

const linha = (n, task, tentativa, modelo, entrada, saida, coordenadas = COORD_A) => ({
  tipo: "pedido",
  despacho_id: uuid(n),
  nonce: nonce(n),
  host: "claude",
  quem_despachou: "Agent",
  coordenadas,
  "gen_ai.request.model": modelo,
  "gen_ai.response.model": modelo,
  "gen_ai.usage.input_tokens": entrada,
  "gen_ai.usage.output_tokens": saida,
  "gen_ai.usage.reasoning_tokens": 0,
  ciclo: CICLO,
  task,
  tentativa,
});

/** Log de um ciclo: T1 abre 1 e fecha; T2 abre 1 e 2 e fecha; T3 abre 1 e não fecha. */
function logDoCiclo() {
  const ev = (saida, procedencia) => linhasDoEvento({ ciclo: CICLO, fase: "F1", ...saida }, { procedencia, quando: "2026-12-16T12:00:00Z" }).linhas;
  return [
    ...ev({ acao: "abrir", task: "T1", tentativa: 1 }, "intencao"),
    ...ev({ acao: "conferida", task: "T1", tentativa: 1 }, "registrado"),
    ...ev({ acao: "abrir", task: "T2", tentativa: 1 }, "intencao"),
    ...ev({ acao: "abrir", task: "T2", tentativa: 2 }, "intencao"),
    ...ev({ acao: "conferida", task: "T2", tentativa: 2 }, "registrado"),
    ...ev({ acao: "abrir", task: "T3", tentativa: 1 }, "intencao"),
  ];
}

test("o desfecho sai do log: fechou na primeira, refez, aberta", () => {
  const d = desfechoDoLog(logDoCiclo());
  assert.deepEqual(
    { T1: d.T1.desfecho, T2: d.T2.desfecho, T3: d.T3.desfecho, t2: d.T2.tentativas },
    { T1: "fechou-na-primeira", T2: "refez", T3: "aberta", t2: 2 },
  );
});

test("duas entregas aceitas e uma refeita dão o custo por coordenada esperado, com a fonte", () => {
  // sonnet: in 3 · out 15 por 1M. T1: 1 despacho (1M in, 0,1M out) = 3 + 1,5 = 4,5
  // T2 refeita: tentativa 1 (1M, 0) = 3 e tentativa 2 (1M, 0,2M) = 3 + 3 = 6 → 9
  // T3 não fechou: fora da soma.
  const linhas = juntarLinhas([
    linha(1, "T1", 1, "claude-sonnet-5-5", 1_000_000, 100_000),
    linha(2, "T2", 1, "claude-sonnet-5-5", 1_000_000, 0),
    linha(3, "T2", 2, "claude-sonnet-5-5", 1_000_000, 200_000),
    linha(4, "T3", 1, "claude-sonnet-5-5", 500_000, 0),
    { ...linha(5, null, null, "claude-sonnet-5-5", 10, 10), ciclo: null },
  ]);
  const r = custoPorEntrega(linhas, { [CICLO]: logDoCiclo() }, { tarifa });
  assert.equal(r.coordenadas.length, 1);
  const g = r.coordenadas[0];
  assert.equal(g.entregas, 2);
  assert.equal(g.naPrimeira, 1);
  assert.equal(g.refeitas, 1);
  assert.equal(g.despachos, 3);
  assert.ok(Math.abs(g.usd - 13.5) < 1e-9, `usd ${g.usd}`);
  assert.ok(Math.abs(g.usdPorEntrega - 6.75) < 1e-9);
  assert.equal(g.fonte, FONTE_TABELA);
  assert.deepEqual(r.semEntrega, [uuid(4)]);
  assert.deepEqual(r.semLigacao, [uuid(5)]);
});

test("coordenadas diferentes ficam em grupos separados e o --por agrupa por nível", () => {
  const outra = { ...COORD_A, o_que_toca: "produto" };
  const linhas = juntarLinhas([linha(1, "T1", 1, "claude-sonnet-5-5", 1_000_000, 0), linha(2, "T2", 1, "claude-sonnet-5-5", 1_000_000, 0, outra), linha(3, "T2", 2, "claude-sonnet-5-5", 0, 0, outra)]);
  const logs = { [CICLO]: logDoCiclo() };
  assert.equal(custoPorEntrega(linhas, logs).coordenadas.length, 2);
  const p = custoPorEntrega(linhas, logs, { por: "estrago" });
  assert.equal(p.coordenadas.length, 1);
  assert.equal(p.coordenadas[0].entregas, 2);
  assert.throws(() => custoPorEntrega(linhas, logs, { por: "nada" }), /nível de coordenada/);
});

test("modelo fora da tabela soma tokens e não inventa preço", () => {
  const linhas = juntarLinhas([linha(1, "T1", 1, null, 100, 50)]);
  const g = custoPorEntrega(linhas, { [CICLO]: logDoCiclo() }, { tarifa }).coordenadas[0];
  assert.equal(g.usd, 0);
  assert.equal(g.despachosSemPreco, 1);
  assert.match(g.fonte, /sem-preco/);
  assert.equal(g.tokens.saida, 50);
});

test("pedido e servido do mesmo despacho_id viram uma linha só", () => {
  const pedido = { ...linha(1, "T1", 1, "claude-sonnet-5-5", null, null), "gen_ai.response.model": null };
  const servido = { tipo: "servido", despacho_id: uuid(1), "gen_ai.response.model": "claude-sonnet-5-5", "gen_ai.usage.input_tokens": 7, "gen_ai.usage.output_tokens": 3 };
  const [l] = juntarLinhas([pedido, servido]);
  assert.equal(l.entrada, 7);
  assert.equal(l.saida, 3);
  assert.equal(l.task, "T1");
});

test("tokens e raciocínio vêm do transcript que o nonce abriu; o cache tem tarifa própria", () => {
  const msg = (id, out, rac) =>
    JSON.stringify({ type: "assistant", message: { id, model: "claude-sonnet-5-5", usage: { input_tokens: 100, output_tokens: out, cache_read_input_tokens: 1_000_000, cache_creation_input_tokens: 0, output_tokens_details: { reasoning_tokens: rac } } } });
  const pasta = pastaTemporaria("custo-transcript-");
  // A sessão da operária: o nonce está no primeiro pedido.
  writeFileSync(path.join(pasta, "b-filha.jsonl"), [JSON.stringify({ type: "user", message: { content: `contrato · nonce ${nonce(9)}` } }), msg("m1", 40, 12), msg("m2", 60, 8)].join("\n"));
  // A sessão de quem a criou: o nonce aparece depois do primeiro pedido (no create_session); não conta.
  writeFileSync(
    path.join(pasta, "a-mae.jsonl"),
    [JSON.stringify({ type: "user", message: { content: "conduzir o ciclo" } }), JSON.stringify({ type: "assistant", message: { content: `create_session nonce ${nonce(9)}` } }), msg("m9", 9_000_000, 0)].join("\n"),
  );
  const { porNonce, ambiguos } = transcriptsPorNonce(pasta, [nonce(9), nonce(8)], { usoDaSessao });
  assert.deepEqual(Object.keys(porNonce), [nonce(9)]);
  assert.deepEqual(ambiguos, []);
  assert.equal(porNonce[nonce(9)].output, 100);
  const [l] = completarComTranscripts(juntarLinhas([{ ...linha(9, "T1", 1, null, null, null), "gen_ai.usage.input_tokens": null, "gen_ai.usage.output_tokens": null }]), porNonce);
  assert.equal(l.saida, 100);
  assert.equal(l.raciocinio, 20);
  assert.equal(l.entrada, 200);
  assert.equal(l.cacheLido, 2_000_000);
  assert.equal(l.modelo, "claude-sonnet-5-5");
  // sonnet: 200 in × 3 + 100 out × 15 + 2M cache lido × 0,30 = 0,0006 + 0,0015 + 0,6 (nunca 2M × 3 = 6)
  const c = custoDaLinha(l, { tarifa });
  assert.ok(Math.abs(c.usd - 0.6021) < 1e-9, `usd ${c.usd}`);
  const g = custoPorEntrega([l], { [CICLO]: logDoCiclo() }, { tarifa }).coordenadas[0];
  assert.match(g.fonte, /tokens do transcript/);
  assert.equal(g.tokens.cacheLido, 2_000_000);
});

test("nonce no primeiro pedido de dois transcripts fica ambíguo, sem tokens", () => {
  const pasta = pastaTemporaria("custo-ambiguo-");
  const pedido = JSON.stringify({ type: "user", message: { content: [{ type: "text", text: `nonce ${nonce(5)}` }] } });
  writeFileSync(path.join(pasta, "x.jsonl"), pedido);
  writeFileSync(path.join(pasta, "y.jsonl"), pedido);
  const r = transcriptsPorNonce(pasta, [nonce(5)], { usoDaSessao });
  assert.deepEqual(r, { porNonce: {}, ambiguos: [nonce(5)] });
  assert.throws(() => transcriptsPorNonce(pasta, [nonce(5)], {}), /usoDaSessao/);
});

test("a linha do guard, sem ciclo nem task, liga à task pelo nonce do log", () => {
  const ev = (saida, procedencia) => linhasDoEvento({ ciclo: CICLO, fase: "F1", ...saida }, { procedencia, quando: "2026-12-16T12:00:00Z" }).linhas;
  const log = [...ev({ acao: "abrir", task: "T1", tentativa: 1, nonce: nonce(1) }, "intencao"), ...ev({ acao: "conferida", task: "T1", tentativa: 1 }, "registrado")];
  assert.deepEqual(ligacaoPorNonce({ [CICLO]: log })[nonce(1)], { ciclo: CICLO, task: "T1", tentativa: 1 });
  const doGuard = { ...linha(1, null, null, "claude-sonnet-5-5", 1_000_000, 0), ciclo: null, task: null, tentativa: 1 };
  const r = custoPorEntrega(juntarLinhas([doGuard]), { [CICLO]: log }, { tarifa });
  assert.deepEqual(r.semLigacao, []);
  assert.equal(r.coordenadas[0].entregas, 1);
  assert.deepEqual(r.coordenadas[0].tasks, [`${CICLO}/T1`]);
});

test("sem tarifa do adaptador o custo não inventa preço e diz por quê", () => {
  const linhas = juntarLinhas([linha(1, "T1", 1, "claude-sonnet-5-5", 1_000_000, 0)]);
  const r = custoPorEntrega(linhas, { [CICLO]: logDoCiclo() });
  assert.equal(r.fonteDoCusto, FONTE_SEM_TARIFA);
  assert.equal(r.coordenadas[0].usd, 0);
  assert.equal(r.coordenadas[0].despachosSemPreco, 1);
});

test("o arquivo de linhas pode ser o array do --json de um verbo, e o JSONL conta o que não leu", () => {
  const pasta = pastaTemporaria("custo-arquivo-");
  const arr = path.join(pasta, "a.json");
  writeFileSync(arr, JSON.stringify([linha(1, "T1", 1, "x", 1, 1), linha(2, "T1", 1, "x", 1, 1)], null, 2));
  assert.equal(lerLinhasDoArquivo(arr).linhas.length, 2);
  const jl = path.join(pasta, "b.jsonl");
  writeFileSync(jl, `${JSON.stringify(linha(1, "T1", 1, "x", 1, 1))}\n{quebrada\n`);
  assert.deepEqual({ n: lerLinhasDoArquivo(jl).linhas.length, d: lerLinhasDoArquivo(jl).descartadas }, { n: 1, d: 1 });
});

// ── Codex ────────────────────────────────────────────────────────────────────────

const sessaoCodex = (id) =>
  [
    { type: "session_meta", timestamp: "2026-12-16T20:05:04Z", payload: { id, base_instructions: { text: SENTINELA }, source: { subagent: { thread_spawn: { agent_role: "code_reviewer", parent_thread_id: "x" } } } } },
    { type: "turn_context", payload: { model: "gpt-5.6-luna", effort: "medium", cwd: "/x" } },
    { type: "response_item", payload: { type: "message", content: [{ text: `mensagem ${SENTINELA}` }] } },
    { type: "response_item", payload: { type: "function_call_output", output: `tool_result ${SENTINELA}` } },
    { type: "event_msg", payload: { type: "task_complete", last_agent_message: SENTINELA } },
    { type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: 10, output_tokens: 2, reasoning_output_tokens: 1 } } } },
    { type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: 30, output_tokens: 9, reasoning_output_tokens: 4 } } } },
  ].map((o) => JSON.stringify(o));

test("a sessão do Codex vira uma linha da lista fechada, e a sentinela some", () => {
  const l = linhaDaSessaoCodex(sessaoCodex(uuid(77)));
  assert.deepEqual(Object.keys(l).sort(), [...CHAVES].sort());
  assert.equal(l.host, "codex");
  assert.equal(l["gen_ai.request.model"], null);
  assert.equal(l["gen_ai.response.model"], "gpt-5.6-luna");
  assert.equal(l["gen_ai.response.reasoning.level"], "medium");
  assert.equal(l["gen_ai.usage.input_tokens"], 30);
  assert.equal(l["gen_ai.usage.reasoning_tokens"], 4);
  assert.equal(l.tipo_de_agente, "code_reviewer");
  assert.equal(JSON.stringify(l).split(SENTINELA).length - 1, 0);
});

test("--codex imprime só as linhas montadas: sentinela 0 vezes no stdout", () => {
  const pasta = pastaTemporaria("custo-codex-");
  mkdirSync(path.join(pasta, "2026", "12", "16"), { recursive: true });
  writeFileSync(path.join(pasta, "2026", "12", "16", "rollout-a.jsonl"), sessaoCodex(uuid(77)).join("\n"));
  writeFileSync(path.join(pasta, "2026", "12", "16", "outro.txt"), SENTINELA);
  assert.equal(linhasDoCodex(pasta).length, 1);
  const r = spawnSync(process.execPath, [SCRIPT, "--codex", pasta], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.split(SENTINELA).length - 1, 0);
  const saida = r.stdout.trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(saida.length, 1);
  assert.deepEqual(Object.keys(saida[0]).sort(), [...CHAVES].sort());
});

test("sessão do Codex sem session_meta não vira linha", () => {
  assert.equal(linhaDaSessaoCodex([JSON.stringify({ type: "turn_context", payload: { model: "x" } })]), null);
});

test("CLI: linhas + log → texto com a fonte do custo", () => {
  const pasta = pastaTemporaria("custo-cli-");
  const arqL = path.join(pasta, "l.jsonl");
  const arqLog = path.join(pasta, "log.jsonl");
  writeFileSync(arqL, [linha(1, "T1", 1, "claude-sonnet-5-5", 1_000_000, 0)].map((l) => JSON.stringify(l)).join("\n"));
  writeFileSync(arqLog, logDoCiclo().map((l) => JSON.stringify(l)).join("\n"));
  // Raiz sem adaptador: o relatório sai sem tarifa e diz isso.
  const r = spawnSync(process.execPath, [SCRIPT, "--linhas", arqL, "--log", arqLog, "--raiz", pasta], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /fonte do custo: sem-preco: o adaptador não dá tarifa/);
  assert.match(r.stdout, /1 entrega\(s\)/);
});

test("CLI: log que não existe, ou sem ciclo, sai 2 em vez de relatório vazio", () => {
  const pasta = pastaTemporaria("custo-cli-log-");
  const arqL = path.join(pasta, "l.jsonl");
  writeFileSync(arqL, JSON.stringify(linha(1, "T1", 1, "x", 1, 1)));
  const semArquivo = spawnSync(process.execPath, [SCRIPT, "--linhas", arqL, "--log", path.join(pasta, "nao-existe.jsonl"), "--raiz", pasta], { encoding: "utf8" });
  assert.equal(semArquivo.status, 2);
  assert.match(semArquivo.stderr, /não existe/);
  const vazio = path.join(pasta, "vazio.jsonl");
  writeFileSync(vazio, "");
  const semCiclo = spawnSync(process.execPath, [SCRIPT, "--linhas", arqL, "--log", vazio, "--raiz", pasta], { encoding: "utf8" });
  assert.equal(semCiclo.status, 2);
  assert.match(semCiclo.stderr, /nenhum objeto ciclo/);
});

test("CLI: sem --linhas, lê o destino padrão do corpo", () => {
  const pasta = pastaTemporaria("custo-cli-destino-");
  const raiz = path.join(pasta, "projeto-x");
  mkdirSync(raiz);
  const estado = path.join(pasta, "estado");
  // O nome do arquivo é o projeto que o adaptador declara para a raiz (o do núcleo, numa pasta sem declaração).
  let projeto = "projeto-x";
  try {
    projeto = lerAdaptador(raiz, {}).projeto || projeto;
  } catch {
    /* sem declaração nenhuma: o CLI usa o nome da pasta */
  }
  const arquivo = arquivoPadrao({ projeto, env: { XDG_STATE_HOME: estado } });
  mkdirSync(path.dirname(arquivo), { recursive: true });
  writeFileSync(arquivo, JSON.stringify(linha(1, "T1", 1, "x", 1, 1)));
  const arqLog = path.join(pasta, "log.jsonl");
  writeFileSync(arqLog, logDoCiclo().map((l) => JSON.stringify(l)).join("\n"));
  const r = spawnSync(process.execPath, [SCRIPT, "--log", arqLog, "--raiz", raiz, "--json"], { encoding: "utf8", env: { ...process.env, XDG_STATE_HOME: estado } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).coordenadas[0].entregas, 1);
});

test("sem tokens, o custo por entrega é desconhecido e não zero; a fonte diz que faltam tokens (review da execução, T18)", () => {
  const linhas = juntarLinhas([linha(1, "T1", 1, "claude-sonnet-5-5", null, null), linha(2, "T2", 1, "claude-sonnet-5-5", null, null), linha(3, "T2", 2, "claude-sonnet-5-5", null, null)]);
  const g = custoPorEntrega(linhas, { [CICLO]: logDoCiclo() }, { tarifa }).coordenadas[0];
  assert.equal(g.usdPorEntrega, null);
  assert.equal(g.despachosSemPreco, 3);
  assert.equal(g.fonte, FONTE_SEM_TOKENS);
});
