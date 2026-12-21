/**
 * tropeco-vira-debito.test.mjs — o tropeço da condução vira débito `ae-*` estruturado no ato (VEGA-42 T18,
 * AC-VEGA42-7). O banco do harness é trocado por um armazém em memória que fala o contrato do `estado.mjs`
 * (`ler --tipo debito --json`, `registrar --arquivo -`): o teste prova o que a condução manda gravar.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import * as logEventos from "../log-eventos.mjs";
import { tropecoViraDebito } from "../conducao.mjs";
import { especieDaSaida, idDoTropeco, registrarTropeco } from "../tropeco.mjs";

const PHI_DE_TESTE = (campos) => {
  if (/CPF|paciente/i.test(JSON.stringify(campos))) throw new Error("dado-de-paciente");
};
const CICLO = "TESTE-9-tropeco";
const AGORA = new Date("2026-12-20T15:00:00Z");

function armazem({ recusaReRegistro = false } = {}) {
  const registros = new Map();
  const chamadas = [];
  const executar = (args, stdin) => {
    chamadas.push(args);
    if (args[0] === "ler") return { status: 0, stdout: JSON.stringify([...registros.values()]), stderr: "" };
    const reg = JSON.parse(stdin);
    if (recusaReRegistro && registros.has(reg.id) && registros.get(reg.id).estado === "aberto") return { status: 1, stdout: "", stderr: "id aberto ja existe" };
    registros.set(reg.id, reg);
    return { status: 0, stdout: "", stderr: "" };
  };
  return { executar, registros, chamadas };
}

const estouro = (motivo = "entrada-invalida") => ({ acao: "perguntar", ciclo: CICLO, motivo, nonce: "abc123" });

test("estouro do teto de conserto grava debito estruturado sem o operador mandar", () => {
  const { executar, registros } = armazem();
  const r = registrarTropeco({ saida: estouro(), ciclo: CICLO, repo: ".", phi: PHI_DE_TESTE, executar, agora: AGORA });
  assert.equal(r.gravado, true);
  const id = idDoTropeco({ ciclo: CICLO, especie: "conserto-no-teto" });
  assert.equal(r.id, id);
  const reg = registros.get(id);
  assert.equal(reg.tipo, "debito");
  assert.equal(reg.estado, "aberto");
  assert.equal(reg.escopo, "vega");
  assert.equal(reg.severidade, "baixa");
  assert.equal(reg.proveniencia.ciclo, "teste-9-tropeco");
  assert.equal(reg.proveniencia.registrado_em, "2026-12-20");
  assert.equal(reg.gatilho.ocorrencias, 1);
  assert.match(reg.gatilho.texto, /ler --tipo debito/);
  assert.ok(reg.titulo.length <= 200);
  assert.match(id, /^[a-z][a-z0-9-]{2,126}$/);
});

test("as tres especies saem da parada certa e o resto nao e tropeco", () => {
  assert.equal(especieDaSaida(estouro("posse-alheia")), "conserto-no-teto");
  assert.equal(especieDaSaida(estouro("teto-de-falhas")), "tentativa-falha-repetida");
  assert.equal(especieDaSaida(estouro("faixa-com-merge")), "parada-de-protocolo");
  assert.equal(especieDaSaida(estouro("publicacao")), null);
  assert.equal(especieDaSaida({ acao: "esperar", motivo: "refazer-entrada" }), null);
});

test("tropeco repetido nao duplica o debito", () => {
  const { executar, registros } = armazem();
  registrarTropeco({ saida: estouro("entrada-invalida"), ciclo: CICLO, repo: ".", phi: PHI_DE_TESTE, executar, agora: AGORA });
  const r2 = registrarTropeco({ saida: estouro("posse-alheia"), ciclo: CICLO, repo: ".", phi: PHI_DE_TESTE, executar, agora: AGORA });
  assert.equal(r2.repetido, true);
  assert.equal(r2.ocorrencias, 2);
  assert.equal(registros.size, 1, "um débito só");
  const reg = [...registros.values()][0];
  assert.equal(reg.gatilho.ocorrencias, 2);
  assert.deepEqual(reg.gatilho.motivos.sort(), ["entrada-invalida", "posse-alheia"]);
});

test("registrar que recusa o re-registro aberto leva a ocorrencia por id novo duplicado-de o primeiro", () => {
  const { executar, registros } = armazem({ recusaReRegistro: true });
  registrarTropeco({ saida: estouro(), ciclo: CICLO, repo: ".", phi: PHI_DE_TESTE, executar, agora: AGORA });
  const r2 = registrarTropeco({ saida: estouro(), ciclo: CICLO, repo: ".", phi: PHI_DE_TESTE, executar, agora: AGORA });
  assert.equal(r2.gravado, true);
  const primeiro = idDoTropeco({ ciclo: CICLO, especie: "conserto-no-teto" });
  assert.equal(r2.duplicadoDe, primeiro);
  const dup = registros.get(r2.id);
  assert.equal(dup.estado, "duplicado-de");
  assert.equal(dup.superseded_by, primeiro);
});

test("tropeco com texto de paciente e recusado", () => {
  const { executar, registros, chamadas } = armazem();
  const saida = { acao: "perguntar", ciclo: `CPF ${["529", "982", "247"].join(".")}-25 paciente`, motivo: "entrada-invalida" };
  const r = registrarTropeco({ saida, ciclo: saida.ciclo, repo: ".", phi: PHI_DE_TESTE, executar, agora: AGORA });
  assert.equal(r.gravado, false);
  assert.equal(registros.size, 0);
  assert.equal(chamadas.length, 0, "nada chegou ao banco");
});

test("registrar que falha deixa rastro no log e a conducao segue", () => {
  const pastaDoLog = pastaTemporaria("tropeco-log-");
  const executar = (args) => (args[0] === "ler" ? { status: 0, stdout: "[]", stderr: "" } : { status: 7, stdout: "", stderr: "banco fora do ar" });
  const r = tropecoViraDebito(estouro(), { pastaDoLog }, { repo: ".", phi: PHI_DE_TESTE, executar, agora: AGORA });
  assert.equal(r.gravado, false);
  assert.match(r.motivo, /registrar saiu 7/);
  const linhas = logEventos.lerLog(logEventos.arquivoDoLog(CICLO, pastaDoLog));
  const ev = linhas.find((l) => l.linha === "evento" && l.acao === "tropeco-nao-gravado");
  assert.ok(ev, "o evento tropeco-nao-gravado está no log");
  assert.match(ev.atributos.motivo, /registrar_saiu_7/);
});

test("a terceira ocorrencia com recusa de re-registro nao trava: cada duplicada ganha id novo e a contagem sobe", () => {
  const { executar, registros } = armazem({ recusaReRegistro: true });
  const r1 = registrarTropeco({ saida: estouro(), ciclo: CICLO, repo: ".", phi: PHI_DE_TESTE, executar, agora: AGORA });
  const r2 = registrarTropeco({ saida: estouro(), ciclo: CICLO, repo: ".", phi: PHI_DE_TESTE, executar, agora: AGORA });
  const r3 = registrarTropeco({ saida: estouro(), ciclo: CICLO, repo: ".", phi: PHI_DE_TESTE, executar, agora: AGORA });
  assert.equal(r1.gravado && r2.gravado && r3.gravado, true);
  assert.notEqual(r2.id, r3.id);
  assert.equal(r3.ocorrencias, 3);
  assert.equal(registros.size, 3);
});

test("saida de pergunta sem ciclo devolve sem-ciclo, nao sem-tropeco", () => {
  const r = tropecoViraDebito({ acao: "perguntar", motivo: "entrada-invalida" }, { pastaDoLog: "." }, { executar: () => ({ status: 0, stdout: "[]", stderr: "" }) });
  assert.equal(r.gravado, false);
  assert.ok(["sem-ciclo", "sem-tropeco"].includes(r.motivo));
});

test("o tropeco grava so com o recusador de paciente injetado e nao importa o sim.mjs", () => {
  const { executar, registros, chamadas } = armazem();
  const sem = registrarTropeco({ saida: estouro(), ciclo: CICLO, repo: ".", executar, agora: AGORA });
  assert.deepEqual(sem, { gravado: false, motivo: "phi-sem-gate" });
  assert.equal(chamadas.length, 0, "nada lido nem gravado sem o phi");
  assert.equal(registros.size, 0);
  const lanca = registrarTropeco({ saida: estouro(), ciclo: CICLO, repo: ".", phi: () => { throw new Error("recusado"); }, executar, agora: AGORA });
  assert.equal(lanca.gravado, false);
  assert.equal(registros.size, 0);
  const fonte = readFileSync(new URL("../tropeco.mjs", import.meta.url), "utf8");
  assert.equal(fonte.split("\n").some((l) => /^\s*import\b.*sim\.mjs/.test(l)), false, "sem import que aponte para sim.mjs");
});

test("sob o runner de teste, sem escritor injetado, nada alcanca o banco do harness", () => {
  const r = registrarTropeco({ saida: estouro(), ciclo: CICLO, phi: PHI_DE_TESTE, agora: AGORA, env: { NODE_TEST_CONTEXT: "child-v8" } });
  assert.deepEqual(r, { gravado: false, motivo: "sob-runner-de-teste" });
  // com escritor injetado o runner de teste segue gravando no armazem em memoria
  const { executar, registros } = armazem();
  const r2 = registrarTropeco({ saida: estouro(), ciclo: CICLO, phi: PHI_DE_TESTE, executar, agora: AGORA, env: { NODE_TEST_CONTEXT: "child-v8" } });
  assert.equal(r2.gravado, true);
  assert.equal(registros.size, 1);
});
