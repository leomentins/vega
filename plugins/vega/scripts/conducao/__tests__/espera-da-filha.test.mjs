// espera-da-filha.test.mjs — hotfix vega-janela-quase-cheia (NEXS-32 T25, D115): pré-condição do
// plano que só o relógio cumpre (janela da sonda com 6d22h40 de 7 dias) não sobe ao operador. A
// operária avisa `T<k>-FALHA espera ate:<ISO> <nonce>`; se o instante cabe no prazo da tentativa
// (o Prazo da task, `BOTOES.prazoPadraoMin` sem declarado), a vigia espera calada e reabre a task
// no instante, sem contar falha; fora do prazo, ou sem instante legível, é pergunta ao operador.
import { test } from "node:test";
import assert from "node:assert/strict";
import { regraVigia } from "../regras.mjs";
import { comPergunta } from "../pergunta.mjs";
import { lerAviso } from "../conducao.mjs";

const NONCE = "abcdef0123456789";
const ABERTA = 1_000_000; // s
const PRAZO_MIN = 120;
const iso = (s) => new Date(s * 1000).toISOString();

function acaoBase(tipo, id, tentativa, extra = {}) {
  return { acao: tipo, chave: `${tipo}:${id}:${tentativa}`, ...extra };
}

function vigiar(aviso, agora) {
  const t = { id: "T25", prazoMin: PRAZO_MIN };
  const r = { tentativa: 1, nonce: NONCE, abertaEm: ABERTA, ref: "refs/conducao/C/T25/1" };
  const ctx = {
    acao: comPergunta(acaoBase),
    lerAviso,
    fase: { id: "F5", status: "em-curso" },
    autorizadas: new Set(["F5"]),
    tasks: [t],
    voo: [{ t, r }],
    filhas: [{ nonce: NONCE, aviso, sessao: "session_x", estado: "IDLE", statusBucket: "IDLE" }],
    estado: { falhas: new Map(), falhasAmbiente: new Map(), revertidasSemFalha: new Map(), emVoo: new Map([["T25", r]]), maxTent: new Map([["T25", 1]]) },
    agora,
    reinicioEm: null,
    feita: () => false,
    reabrir: new Map(),
    esperas: [],
    tetoFalhasAmbiente: 3,
    silencioFilhaCaidaMin: 30,
    epoch: (v) => (v == null ? null : Date.parse(v) / 1000),
  };
  return { a: regraVigia(ctx), ctx };
}

// T25 real: aberta 21:37, aviso 21:39, a janela fecha em ~1h20 → 22:59, dentro dos 120 min.
const ATE = ABERTA + 82 * 60;

test("espera dentro do prazo: não pergunta nem conta falha, e a espera sai numa linha", () => {
  const { a, ctx } = vigiar(`T25-FALHA espera ate:${iso(ATE)} ${NONCE}`, ABERTA + 2 * 60);
  assert.ok(!a || a.acao !== "perguntar", `não pergunta (veio ${a?.motivo})`);
  assert.equal(ctx.reabrir.size, 0, "não reabre antes do instante");
  assert.equal(ctx.esperas.length, 1);
  assert.equal(ctx.esperas[0].task, "T25");
  assert.equal(ctx.esperas[0].ate, iso(ATE));
});

test("instante cumprido: reabre a task sem contar falha", () => {
  const { a, ctx } = vigiar(`T25-FALHA espera ate:${iso(ATE)} ${NONCE}`, ATE + 60);
  assert.ok(!a || a.acao !== "perguntar", `não pergunta (veio ${a?.motivo})`);
  assert.deepEqual(ctx.reabrir.get("T25"), { tentativa: 1, coberta: "sim", motivo: "espera-cumprida" });
});

test("espera além do prazo da tentativa sobe ao operador", () => {
  const ate = ABERTA + (PRAZO_MIN + 1) * 60;
  const { a, ctx } = vigiar(`T25-FALHA espera ate:${iso(ate)} ${NONCE}`, ABERTA + 2 * 60);
  assert.equal(a?.acao, "perguntar");
  assert.equal(a.motivo, "pergunta-da-filha");
  assert.equal(a.destinatario, "operador");
  assert.equal(a.classe, "define-a-parada");
  assert.equal(ctx.reabrir.size, 0, "não reabre: a resposta é do operador");
});

test("espera sem instante legível sobe ao operador", () => {
  for (const aviso of [`T25-FALHA espera ${NONCE}`, `T25-FALHA espera ate:amanha ${NONCE}`]) {
    const { a, ctx } = vigiar(aviso, ABERTA + 2 * 60);
    assert.equal(a?.motivo, "pergunta-da-filha", aviso);
    assert.equal(a.destinatario, "operador", aviso);
    assert.equal(ctx.reabrir.size, 0, aviso);
  }
});

// Revisão do hotfix: uma espera por task, instante depois da abertura e com fuso explícito.
function vigiarCom(aviso, agora, esperasCumpridas) {
  const t = { id: "T25", prazoMin: PRAZO_MIN };
  const r = { tentativa: 2, nonce: NONCE, abertaEm: ABERTA, ref: "refs/conducao/C/T25/2" };
  const ctx = {
    acao: comPergunta(acaoBase),
    lerAviso,
    fase: { id: "F5", status: "em-curso" },
    autorizadas: new Set(["F5"]),
    tasks: [t],
    voo: [{ t, r }],
    filhas: [{ nonce: NONCE, aviso, sessao: "session_y", estado: "IDLE", statusBucket: "IDLE" }],
    estado: { falhas: new Map(), falhasAmbiente: new Map(), esperasCumpridas, revertidasSemFalha: new Map(), emVoo: new Map([["T25", r]]), maxTent: new Map([["T25", 2]]) },
    agora,
    reinicioEm: null,
    feita: () => false,
    reabrir: new Map(),
    esperas: [],
    tetoFalhasAmbiente: 3,
    silencioFilhaCaidaMin: 30,
    epoch: (v) => (v == null ? null : Date.parse(v) / 1000),
  };
  return { a: regraVigia(ctx), ctx };
}

test("segunda espera da mesma task sobe ao operador: a espera medida não cumpriu o limiar", () => {
  const { a, ctx } = vigiarCom(`T25-FALHA espera ate:${iso(ATE)} ${NONCE}`, ABERTA + 2 * 60, new Map([["T25", 1]]));
  assert.equal(a?.motivo, "pergunta-da-filha");
  assert.equal(a.destinatario, "operador");
  assert.equal(a.jaEsperou, true);
  assert.equal(ctx.reabrir.size, 0);
  assert.equal(ctx.esperas.length, 0);
});

test("instante antes da abertura ou sem fuso não reabre grátis: sobe ao operador", () => {
  for (const ate of [iso(ABERTA - 60), iso(ATE).replace(/\.\d{3}Z$/, "")]) {
    const { a, ctx } = vigiarCom(`T25-FALHA espera ate:${ate} ${NONCE}`, ABERTA + 2 * 60, new Map());
    assert.equal(a?.motivo, "pergunta-da-filha", ate);
    assert.equal(a.destinatario, "operador", ate);
    assert.equal(ctx.reabrir.size, 0, ate);
  }
  // Fuso por offset também vale: 82 min depois da abertura, escrito em -03:00.
  const local = new Date((ATE - 3 * 3600) * 1000).toISOString().replace(/\.\d{3}Z$/, "-03:00");
  const comOffset = vigiarCom(`T25-FALHA espera ate:${local} ${NONCE}`, ABERTA + 2 * 60, new Map());
  assert.ok(!comOffset.a || comOffset.a.acao !== "perguntar", local);
  assert.equal(comOffset.ctx.esperas[0]?.ate, iso(ATE));
});

test("a marca falhou com Conducao-Falha-Espera conta a espera no estado, fora do teto", async () => {
  const { marcasDoLog } = await import("../marcas.mjs");
  const { estadoDasTasks } = await import("../conducao.mjs");
  const bruto = `abc\x1fConducao: T25 tentativa 1 falhou\x1fConducao-Task: T25\ncoberta-por-reinicio: sim\nConducao-Falha-Espera: sim\n\x1e`;
  const marcas = marcasDoLog(bruto);
  assert.equal(marcas[0].espera, true);
  const estado = estadoDasTasks(marcas, []);
  assert.equal(estado.esperasCumpridas.get("T25"), 1);
  assert.equal(estado.falhas.get("T25") ?? 0, 0, "não conta falha");
});
