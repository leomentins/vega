/**
 * medir-paradas.test.mjs — as paradas por task conduzida saem do registro, contra a linha de base
 * (VEGA-39 T24, AC-VEGA39-8). Registro e log de fixture, contagem conhecida: nenhuma biblioteca da
 * Sistoli, o leitor do registro chega por parâmetro.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { LINHA_DE_BASE, MOTIVOS_DE_JULGAMENTO, MOTIVOS_DE_PROTOCOLO, formatar, instante, medir, medirParadas, motivosDoPonteiro, naturezaDe, parsear, principal } from "../medir-paradas.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const CICLO = "TESTE-1-medida";

const abertura = (id, ponteiro, carimbo, extra = {}) => ({ evento: "abertura", pergunta_id: id, ciclo: CICLO, ponteiro, carimbo, itens: [{ numero: 1, opcoes: [{ letra: "a", texto: "x" }, { letra: "b", texto: "y" }] }], ...extra });
const comProEContra = { itens: [{ numero: 1, opcoes: [{ letra: "a", texto: "x", pro: "p", contra: "c" }, { letra: "b", texto: "y", pro: "p", contra: "c" }] }] };

const linhaDeTask = (task, quando) => ({ v: 1, linha: "evento", acao: "task-aberta", quando, objetos: [{ id: `ciclo:${CICLO}`, tipo: "ciclo" }, { id: `task:${CICLO}/${task}`, tipo: "task" }], atributos: {} });
const linhaDePergunta = (quando) => ({ v: 1, linha: "evento", acao: "pergunta", quando, objetos: [{ id: `ciclo:${CICLO}`, tipo: "ciclo" }], atributos: { motivo: "conflito", destinatario: "operador" } });

function pastaDeLog(linhas, ciclo = CICLO) {
  const dir = pastaTemporaria("medir-paradas-");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${ciclo}.jsonl`), linhas.map((l) => JSON.stringify(l)).join("\n") + "\n");
  return dir;
}

// 4 tasks no log, janela inteira; 5 paradas: 2 protocolo, 2 julgamento (1 com pró e contra), 1 desconhecida.
const ABERTURAS = [
  abertura("p1", "conducao:conflito:d-1", "2026-12-01T10:00:00.000Z"),
  abertura("p2", "conducao:marcador-invalido:d-2", "2026-12-02T10:00:00.000Z"),
  abertura("p3", "conducao:pergunta-da-filha:d-3", "2026-12-03T10:00:00.000Z", comProEContra),
  abertura("p4", "autorizar-ciclo:F2", "2026-12-04T10:00:00.000Z"),
  abertura("p5", "conducao:motivo-que-ninguem-conhece:d-5", "2026-12-05T10:00:00.000Z"),
  abertura("p6", null, "2026-12-05T11:00:00.000Z"), // pergunta comum: não é parada
  abertura("p7", "replano:abcdef12", "2026-12-05T12:00:00.000Z"), // ponteiro de outra coisa: não é parada
];
const LINHAS = [
  linhaDeTask("T1", "2026-12-01T09:00:00.000Z"),
  linhaDeTask("T2", "2026-12-02T09:00:00.000Z"),
  linhaDeTask("T3", "2026-12-03T09:00:00.000Z"),
  linhaDeTask("T3", "2026-12-03T09:30:00.000Z"), // a mesma task duas vezes conta uma
  linhaDeTask("T4", "2026-12-04T09:00:00.000Z"),
  linhaDePergunta("2026-12-01T10:00:00.000Z"),
];

test("fixture de contagem conhecida devolve o número", () => {
  const r = medirParadas({ aberturas: ABERTURAS, logs: [{ ciclo: CICLO, linhas: LINHAS }] });
  assert.equal(r.tasks_conduzidas, 4);
  assert.equal(r.paradas, 5);
  assert.deepEqual(r.por_natureza, { protocolo: 2, julgamento: 2, "nao-classificado": 1 });
  assert.equal(r.paradas_por_task, 5 / 4);
  assert.equal(r.protocolo_por_task, 2 / 4);
  assert.equal(r.julgamento_com_pro_e_contra, 1);
  assert.equal(r.julgamento_sem_pro_e_contra, 1);
  assert.equal(r.paradas_no_log, 1);
  assert.equal(r.contra_a_base, "acima");
  assert.equal(r.por_motivo.conflito, 1);
  assert.equal(r.por_motivo["autorizar-ciclo"], 1);
});

test("a janela é [desde, ate) em UTC e entra na saída", () => {
  const r = medirParadas({ aberturas: ABERTURAS, logs: [{ ciclo: CICLO, linhas: LINHAS }], desde: instante("2026-12-02", "x"), ate: instante("2026-12-04", "x") });
  assert.equal(r.tasks_conduzidas, 2); // T2 e T3
  assert.equal(r.paradas, 2); // p2 e p3; p4 é de 04/12 00:00 em diante... p4 às 10h fica fora
  assert.deepEqual(r.janela_utc, { desde: "2026-12-02T00:00:00.000Z", ate: "2026-12-04T00:00:00.000Z" });
});

test("abertura repetida da mesma pergunta conta uma", () => {
  const r = medirParadas({ aberturas: [...ABERTURAS, ABERTURAS[0]], logs: [{ ciclo: CICLO, linhas: LINHAS }] });
  assert.equal(r.paradas, 5);
});

test("registro vazio sai erro, nunca zero", () => {
  assert.throws(() => medirParadas({ aberturas: [], logs: [{ ciclo: CICLO, linhas: LINHAS }] }), /sem nenhuma abertura/);
});

test("janela sem task conduzida sai erro, nunca zero por task", () => {
  assert.throws(() => medirParadas({ aberturas: ABERTURAS, logs: [{ ciclo: CICLO, linhas: LINHAS }], desde: instante("2027-01-01", "x") }), /nenhuma task conduzida/);
});

test("medir lê o registro por ciclo; sem_registro e leitura que falha saem erro", async () => {
  const pasta = pastaDeLog(LINHAS);
  const pedidos = [];
  const r = await medir({ pasta, lerEventos: async (c) => (pedidos.push(c), { eventos: ABERTURAS }) });
  assert.deepEqual(pedidos, [CICLO]);
  assert.equal(r.paradas, 5);
  await assert.rejects(medir({ pasta, lerEventos: async () => ({ eventos: [], sem_registro: true, motivo: "fora do ar" }) }), /fora do ar/);
  await assert.rejects(
    medir({
      pasta,
      lerEventos: async () => {
        throw new Error("verbo caiu");
      },
    }),
    /ilegível.*verbo caiu/,
  );
  await assert.rejects(medir({ pasta, lerEventos: async () => ({ eventos: [] }) }), /sem nenhuma abertura/);
});

test("pasta de log ausente ou sem ciclo sai erro", async () => {
  await assert.rejects(medir({ pasta: "/nao/existe/mesmo", lerEventos: async () => ({ eventos: ABERTURAS }) }), /ausente/);
  const vazia = pastaTemporaria("medir-paradas-vazia-");
  await assert.rejects(medir({ pasta: vazia, lerEventos: async () => ({ eventos: ABERTURAS }) }), /nenhum ciclo/);
});

test("motivos do ponteiro e natureza", () => {
  assert.deepEqual(motivosDoPonteiro("conducao:conflito:d-1"), ["conflito"]);
  assert.deepEqual(motivosDoPonteiro("conducao:conflito.sem-saida:d-1"), ["conflito", "sem-saida"]);
  assert.deepEqual(motivosDoPonteiro("autorizar-ciclo:F3"), ["autorizar-ciclo"]);
  assert.equal(motivosDoPonteiro("replano:abcdef12"), null);
  assert.equal(motivosDoPonteiro(null), null);
  assert.equal(naturezaDe(["conflito", "pergunta-da-filha"]), "protocolo"); // basta um de protocolo
  assert.equal(naturezaDe(["plano-mudou", "task-sensivel"]), "julgamento");
  assert.equal(naturezaDe(["plano-mudou", "desconhecido"]), "nao-classificado");
  assert.equal(MOTIVOS_DE_JULGAMENTO.filter((m) => MOTIVOS_DE_PROTOCOLO.includes(m)).length, 0, "motivo em dois lados");
});

test("a linha de base são 29 paradas em 567 tasks", () => {
  assert.equal(LINHA_DE_BASE.paradas, 29);
  assert.equal(LINHA_DE_BASE.tasks, 567);
});

test("parsear e principal: uso, saída de texto e JSON, erro com exit 1", async () => {
  assert.ok(parsear(["--desde"]).erro);
  assert.ok(parsear(["--x"]).erro);
  assert.deepEqual(parsear(["--ciclo", "a", "--ciclo", "b"]).opcoes.ciclos, ["a", "b"]);
  const pasta = pastaDeLog(LINHAS);
  const saida = () => {
    const b = { t: "", write(x) { this.t += x; } };
    return b;
  };
  const so = saida();
  const se = saida();
  const lerEventos = async () => ({ eventos: ABERTURAS });
  assert.equal(await principal(["--pasta", pasta, "--ciclo", CICLO, "--json"], { stdout: so, stderr: se, lerEventos }), 0);
  assert.equal(JSON.parse(so.t).paradas, 5);
  const so2 = saida();
  assert.equal(await principal(["--pasta", pasta], { stdout: so2, stderr: se, lerEventos }), 0);
  assert.match(so2.t, /protocolo_por_task: 0\.5000 \(base 0\.0511/);
  assert.match(formatar(JSON.parse(so.t)), /tasks_conduzidas: 4/);
  assert.equal(await principal(["--pasta", pasta], { stdout: saida(), stderr: se, lerEventos: async () => ({ eventos: [] }) }), 1);
  assert.match(se.t, /sem nenhuma abertura/);
  assert.equal(await principal(["--nada"], { stdout: saida(), stderr: se }), 2);
  assert.equal(await principal(["--desde", "ontem", "--pasta", pasta], { stdout: saida(), stderr: se, lerEventos }), 1);
});
