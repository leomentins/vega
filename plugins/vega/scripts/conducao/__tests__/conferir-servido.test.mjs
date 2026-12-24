/**
 * conferir-servido.test.mjs — pedido contra servido na condução (VEGA-40 T6, AC-VEGA40-4).
 *
 * Depois de cada `create_session`, a maestra chama `conducao.mjs servido` com o que o
 * `get_session` reporta; o verbo casa com a ação pelo nonce no log do ciclo, grava pedido e
 * servido lado a lado e avisa quando divergem — servido igual grava sem aviso, servido abaixo
 * grava com aviso.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, cpSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { conferirServido, degrauDoModelo, pedidoDoNonce } from "../conducao.mjs";
import { registrar, validarLinha } from "../log-eventos.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(AQUI, "..", "conducao.mjs");
const CICLO = "TESTE-1-servido";
const QUANDO = "2026-12-16T10:00:00.000Z";
const ESCADA = { mecanico: { model: "haiku" }, parecer: { model: "sonnet" }, critico: { model: "opus" }, inherit: { model: "inherit" } };

function ler(arquivo) {
  return readFileSync(arquivo, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

/** O log com as duas ações que criam sessão: o `abrir` de uma leva e a `criar-condutora`. */
function logComPedidos(dir) {
  registrar(
    {
      acao: "abrir",
      ciclo: CICLO,
      fase: "F1",
      tarefas: [
        { task: "T3", tentativa: 1, nonce: "aaaa1111aaaa1111", modelo: "sonnet", esforco: "medium" },
        { task: "T6", tentativa: 2, nonce: "bbbb2222bbbb2222", modelo: "opus", esforco: "high" },
      ],
    },
    { procedencia: "intencao", quando: QUANDO, pasta: dir },
  );
  registrar({ acao: "criar-condutora", ciclo: CICLO, fase: "F2", nonce: "cccc3333cccc3333", modelo: "sonnet", esforco: "medium" }, { procedencia: "intencao", quando: QUANDO, pasta: dir });
}

/** O repositório de teste: o projeto de teste do corpo com um `despachoDoProjeto` de mentira, que dá a escada ao verbo. */
const REPO = pastaTemporaria("servido-repo-");
cpSync(path.join(AQUI, "fixtures", "projeto-de-teste"), REPO, { recursive: true });
appendFileSync(
  path.join(REPO, ".altair", "canonico.mjs"),
  `\nexport const despachoDoProjeto = { hostDaConducao: "h", tipoPorClasse: {}, escadaDoHost: () => (${JSON.stringify(ESCADA)}) };\n`,
);
process.on("exit", () => rmSync(REPO, { recursive: true, force: true }));

function servido(dir, args) {
  const r = spawnSync(process.execPath, [SCRIPT, "servido", "--ciclo", CICLO, "--quando", QUANDO, "--repo", REPO, ...args], {
    encoding: "utf8",
    env: { ...process.env, ALTAIR_CONDUCAO_LOG_DIR: dir },
  });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test("o pedido se acha pelo nonce, no abrir pela posição na leva e na criar-condutora pelo nonce próprio", () => {
  const dir = pastaTemporaria("servido-");
  try {
    logComPedidos(dir);
    const linhas = ler(path.join(dir, `${CICLO}.jsonl`));
    assert.deepEqual(pedidoDoNonce(linhas, "bbbb2222bbbb2222"), { acao: "abrir", fase: "F1", task: "T6", tentativa: 2, modelo: "opus", esforco: "high" });
    assert.deepEqual(pedidoDoNonce(linhas, "aaaa1111aaaa1111"), { acao: "abrir", fase: "F1", task: "T3", tentativa: 1, modelo: "sonnet", esforco: "medium" });
    assert.equal(pedidoDoNonce(linhas, "cccc3333cccc3333").modelo, "sonnet");
    assert.equal(pedidoDoNonce(linhas, "dddd4444dddd4444"), null);
    // A repetição sem par do mesmo nonce (`responder-de-novo`) não apaga o pedido.
    registrar({ acao: "responder-de-novo", ciclo: CICLO, nonce: "cccc3333cccc3333" }, { procedencia: "intencao", quando: QUANDO, pasta: dir });
    assert.equal(pedidoDoNonce(ler(path.join(dir, `${CICLO}.jsonl`)), "cccc3333cccc3333").acao, "criar-condutora");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("servido igual ao pedido grava sem aviso", () => {
  const dir = pastaTemporaria("servido-");
  try {
    logComPedidos(dir);
    const saida = servido(dir, ["--sessao", "session_01IGUAL", "--nonce", "bbbb2222bbbb2222", "--modelo", "claude-opus-5-5", "--modelo-do-turno", "claude-opus-5-5", "--esforco", "high"]);
    assert.equal(saida.acao, "servido");
    assert.equal(saida.aviso, null);
    assert.deepEqual(saida.divergencia, []);
    const ev = ler(path.join(dir, `${CICLO}.jsonl`)).filter((l) => l.linha === "evento" && l.acao === "servido");
    assert.equal(ev.length, 1);
    ev.forEach(validarLinha);
    assert.equal(ev[0].procedencia, "observado");
    assert.equal(ev[0].atributos.modelo, "opus");
    assert.equal(ev[0].atributos.esforco, "high");
    assert.equal(ev[0].atributos.modeloServido, "claude-opus-5-5");
    assert.equal(ev[0].atributos.esforcoServido, "high");
    assert.equal(ev[0].atributos.divergencia, undefined);
    assert.ok(ev[0].objetos.some((o) => o.id === "sessao:session_01IGUAL" && o.qualificador === "filha"));
    assert.ok(ev[0].objetos.some((o) => o.id === `tentativa:${CICLO}/T6/2`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("servido abaixo do pedido grava com aviso de rebaixamento", () => {
  const dir = pastaTemporaria("servido-");
  try {
    logComPedidos(dir);
    const saida = servido(dir, ["--sessao", "session_01ABAIXO", "--nonce", "bbbb2222bbbb2222", "--modelo", "claude-opus-5-5", "--modelo-do-turno", "claude-sonnet-5-5", "--esforco", "medium"]);
    assert.deepEqual(saida.divergencia, ["modelo-abaixo", "esforco-abaixo"]);
    assert.match(saida.aviso, /^rebaixamento: a sessão session_01ABAIXO pediu opus\/high/);
    const ev = ler(path.join(dir, `${CICLO}.jsonl`)).find((l) => l.linha === "evento" && l.acao === "servido");
    validarLinha(ev);
    assert.equal(ev.atributos.divergencia, "modelo-abaixo+esforco-abaixo");
    assert.equal(ev.atributos.modeloDoTurno, "claude-sonnet-5-5");
    assert.equal(ev.atributos.esforcoServido, "medium");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("nonce sem ação no log grava o servido e avisa que falta o pedido", () => {
  const dir = pastaTemporaria("servido-");
  try {
    logComPedidos(dir);
    const saida = servido(dir, ["--sessao", "session_01ORFA", "--nonce", "dddd4444dddd4444", "--modelo", "sonnet"]);
    assert.equal(saida.pedido, null);
    assert.match(saida.aviso, /não casa com nenhuma ação/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a conferência é pura: o pior dos dois modelos vale, fora da escada é diferente, esforço sem leitura avisa", () => {
  assert.equal(degrauDoModelo("claude-haiku-5-5", ESCADA), 0);
  assert.equal(degrauDoModelo("claude-opus-5[1m]", ESCADA), 2);
  assert.equal(degrauDoModelo("claude-fable-5-2", ESCADA), -1);
  const pedido = { modelo: "sonnet", esforco: "medium" };
  assert.deepEqual(conferirServido({ pedido, servido: { modelo: "claude-sonnet-5-5", esforco: "medium" }, escada: ESCADA }), { divergencia: [], aviso: null });
  assert.deepEqual(conferirServido({ pedido, servido: { modelo: "claude-opus-5-5", modeloDoTurno: "claude-haiku-5-5", esforco: "medium" }, escada: ESCADA }).divergencia, ["modelo-abaixo"]);
  assert.deepEqual(conferirServido({ pedido, servido: { modelo: "claude-opus-5-5", esforco: "high" }, escada: ESCADA }).divergencia, ["modelo-acima", "esforco-acima"]);
  const fora = conferirServido({ pedido, servido: { modelo: "gpt-x", esforco: "medium" }, escada: ESCADA });
  assert.deepEqual(fora.divergencia, ["modelo-diferente"]);
  assert.match(fora.aviso, /^servido diferente do pedido/);
  assert.deepEqual(conferirServido({ pedido, servido: { modelo: "sonnet" }, escada: ESCADA }).divergencia, ["esforco-sem-leitura"]);
  assert.deepEqual(conferirServido({ pedido: { modelo: null, esforco: null }, servido: { modelo: "haiku" }, escada: ESCADA }).divergencia, []);
});

test("o rótulo do app do Antigravity casa com o id do transcrito, com ou sem versão, e outro modelo não", () => {
  const escada = { mecanico: { model: "Gemini Hydrogen Medium" }, parecer: { model: "Gemini Helium High" }, critico: { model: "Gemini Helium High" } };
  const div = (pedido, servido) => conferirServido({ pedido: { modelo: pedido }, servido: { modelo: servido }, escada }).divergencia;
  assert.deepEqual(div("Gemini Helium High", "gemini-helium-high"), []);
  assert.deepEqual(div("Gemini Hydrogen Medium", "gemini-4-hydrogen-medium"), []);
  assert.deepEqual(div("Gemini Helium High", "gemini-4-hydrogen-medium"), ["modelo-abaixo"]);
  assert.deepEqual(div("Gemini Helium High", "gemini-helium-medium"), ["modelo-diferente"]);
  assert.deepEqual(div("sonnet", "claude-opus-5-6"), ["modelo-diferente"]);
  // Id contra id não é rótulo: a versão conta.
  assert.deepEqual(div("claude-fable-5", "claude-fable-4-5"), ["modelo-diferente"]);
});
