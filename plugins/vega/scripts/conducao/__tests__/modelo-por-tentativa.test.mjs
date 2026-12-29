import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import path from "node:path";
import { linhasDoEvento, validarLinha, filtrarAtributos } from "../log-eventos.mjs";
import { medir, medirCiclo, texto } from "../modelo-por-tentativa.mjs";

const quando = "2026-12-10T10:00:00.000Z";
const abrir = (tarefas) => linhasDoEvento({ acao: "abrir", ciclo: "X-1", fase: "F1", tarefas }, { procedencia: "intencao", quando }).linhas;
const conferida = (task) => linhasDoEvento({ acao: "conferida", ciclo: "X-1", fase: "F1", task, tentativa: 1 }, { procedencia: "registrado", quando }).linhas;

test("abrir guarda o modelo de cada task e passa o esquema v1", () => {
  const ls = abrir([{ task: "T1", tentativa: 1, nonce: "a1", modelo: "sonnet" }, { task: "T2", tentativa: 1, nonce: "b2", modelo: "claude-opus-5[1m]" }]);
  ls.forEach(validarLinha);
  const ev = ls.find((l) => l.linha === "evento");
  assert.equal(ev.atributos.modelos, "T1:sonnet+T2:claude-opus-5_1m_");
});

test("criar-condutora guarda modelo e esforço; modelo nulo não grava", () => {
  const { atributos } = filtrarAtributos({ acao: "criar-condutora", ciclo: "X-1", modelo: "opus", esforco: "high" });
  assert.equal(atributos.modelo, "opus");
  assert.equal(atributos.esforco, "high");
  assert.equal("modelo" in filtrarAtributos({ acao: "criar-condutora", ciclo: "X-1", modelo: null }).atributos, false);
  linhasDoEvento({ acao: "criar-condutora", ciclo: "X-1", modelo: "opus", esforco: "high" }, { procedencia: "intencao", quando }).linhas.forEach(validarLinha);
});

test("contagem por modelo, 1ª tentativa × 2 ou mais × aberta", () => {
  const linhas = [
    ...abrir([{ task: "T1", tentativa: 1, nonce: "a", modelo: "sonnet" }, { task: "T2", tentativa: 1, nonce: "b", modelo: "sonnet" }, { task: "T3", tentativa: 1, nonce: "c", modelo: "opus" }]),
    ...conferida("T1"),
    ...abrir([{ task: "T2", tentativa: 2, nonce: "d", modelo: "sonnet" }]),
    ...conferida("T2"),
  ];
  const r = medirCiclo(linhas).porModelo;
  assert.deepEqual(r.sonnet, { tasks: 2, primeiraTentativa: 1, duasOuMais: 1, abertas: 0 });
  assert.deepEqual(r.opus, { tasks: 1, primeiraTentativa: 0, duasOuMais: 0, abertas: 1 });
});

test("log antigo, sem `modelos` e sem v, é lido e cai em desconhecido", () => {
  const velho = abrir([{ task: "T1", tentativa: 1, nonce: "a" }]);
  assert.equal(velho.find((l) => l.linha === "evento").atributos.modelos, undefined);
  const dir = pastaTemporaria("mpt-");
  const f = path.join(dir, "X-1.jsonl");
  const v0 = [...velho, ...conferida("T1")].map(({ v, ...l }) => JSON.stringify(l)).join("\n");
  writeFileSync(f, `${v0}\n`);
  const r = medir([f]);
  assert.deepEqual(r.total.desconhecido, { tasks: 1, primeiraTentativa: 1, duasOuMais: 0, abertas: 0 });
  assert.match(texto(r), /desconhecido: 1 tasks · 1 na 1ª/);
});

test("abrir guarda as tasks fora da calibração e passa o esquema v1", () => {
  const ls = abrir([{ task: "T1", tentativa: 1, nonce: "a1", modelo: "m" }, { task: "T2", tentativa: 1, nonce: "b2", modelo: "m", foraDaCalibracao: true }]);
  ls.forEach(validarLinha);
  assert.equal(ls.find((l) => l.linha === "evento").atributos.foraDaCalibracao, "T2");
});
