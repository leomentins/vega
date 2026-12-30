// ciclo-da-abertura.test.mjs — hotfix vega-pergunta-ciclo-replano (10/12/2026). Peça do corpo da
// fábrica: o teste não importa biblioteca de projeto; as peças são os dublês de `dubles.mjs`.
//
// O caso: a D60 do ATRM-60 abriu com a chave `ATRM-60-papeis-e-salas/F3/T28/60` e o JSON sem
// `ciclo`; o registro a gravou sem ciclo, e o `autorizar-ciclo` a recusou depois da resposta. O
// `abrir` grava o ciclo que a chave resolve (flag, chave dada, log ou ramo), recusa os dois ditos e
// diferentes, e recusa na abertura a pergunta da condução sem ciclo nenhum.
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { abrir, cicloDaAbertura, registroGit } from "../comando.mjs";
import { tabelaPadrao } from "../destinatarios.mjs";
import { COORDENADAS_DE_TESTE, pecasDuble } from "./dubles.mjs";

const C = "ATRM-60-papeis-e-salas";
const T0 = "2026-12-10T16:00:00.000Z";
const ITEM = (numero) => ({ titulo: `decisao ${numero}`, contexto: "contexto curto", opcoes: [{ texto: "re-planejar a task", pro: "ganho", contra: "custo" }, { texto: "parar a fase", pro: "ganho", contra: "custo" }], recomendada: "a", motivo: "motivo curto", coordenadas: COORDENADAS_DE_TESTE });
let n = 0;
const entradaDe = (numero, extra = {}, pergunta = {}) => ({
  sessao: `zz-test-ciclo-da-abertura-${++n}`,
  pergunta: { numero, assunto: "assunto", papel: "operador", has_patient_data: false, itens: [ITEM(numero)], ...pergunta },
  ...extra,
});

async function abrirLendo(entrada, opcoes = {}) {
  const registro = registroGit({ arquivo: "decisoes/decisoes.jsonl", pecas: pecasDuble().pecas });
  const r = await abrir(entrada, { registro, destinatarios: tabelaPadrao(), carimbo: T0, ...opcoes });
  const ab = (await registro.ler({ pergunta_id: r.pergunta_id })).eventos.find((e) => e.evento === "abertura" && e.pergunta_id === r.pergunta_id);
  return { r, ab };
}

describe("o ciclo da abertura", () => {
  test("a D60: chave com o ciclo e JSON sem ciclo grava o ciclo", async () => {
    const { ab } = await abrirLendo(entradaDe(60, { chave: { ciclo: C, fase: "F3", task: "T28" } }, { ponteiro: "conducao:ci-vermelho:F3" }));
    assert.equal(ab.ciclo, C);
  });

  test("o ramo da árvore do ciclo dá o ciclo da abertura", async () => {
    const { ab } = await abrirLendo(entradaDe(61), { ramo: `ciclo-${C}` });
    assert.equal(ab.ciclo, C);
  });

  test("a flag --ciclo (o ciclo da entrada) segue valendo", async () => {
    const { ab } = await abrirLendo(entradaDe(62, { ciclo: C }));
    assert.equal(ab.ciclo, C);
  });

  test("fora de ciclo e sem ponteiro da condução, grava sem ciclo como antes", async () => {
    // O slug do ramo hotfix/docs ocupa a posição do ciclo na chave, mas não é ciclo.
    for (const ramo of ["hotfix/x-20261210", "hotfix/vega-pergunta-ciclo-replano-20261210", "docs/um-esboco-20261210", "main"]) {
      const { ab } = await abrirLendo(entradaDe(3), { ramo });
      assert.equal(ab.ciclo ?? null, null, ramo);
    }
  });

  test("hotfix de dentro de um ciclo: o ciclo dado na chave (a flag) vale", async () => {
    const { ab } = await abrirLendo(entradaDe(65, { chave: { ciclo: C } }), { ramo: "hotfix/x-20261210" });
    assert.equal(ab.ciclo, C);
  });

  test("entrada e chave com ciclos diferentes recusam na abertura", async () => {
    await assert.rejects(abrirLendo(entradaDe(63, { ciclo: "OUTRO-2-ciclo", chave: { ciclo: C } })), /ciclo-divergente/);
  });

  test("a pergunta da condução sem ciclo resolvido recusa na abertura", async () => {
    for (const ponteiro of ["autorizar-ciclo:F3", "conducao:ci-vermelho:F3"])
      await assert.rejects(abrirLendo(entradaDe(64, {}, { ponteiro }), { ramo: "worktree-bridge-cse_x" }), /pergunta-sem-ciclo/, ponteiro);
  });

  // ATLAS-5, p-dc74933fffa87eb2 (23/12/2026): o autorizar com mais de um item abria, e só o
  // `autorizar-ciclo` recusava, depois da resposta.
  test("o autorizar com mais de um item recusa na abertura e não grava", async () => {
    const registro = registroGit({ arquivo: "decisoes/decisoes.jsonl", pecas: pecasDuble().pecas });
    const entrada = entradaDe(66, { ciclo: C }, { ponteiro: "autorizar-ciclo:F3", itens: [ITEM(66), ITEM(67)] });
    await assert.rejects(abrir(entrada, { registro, destinatarios: tabelaPadrao(), carimbo: T0 }), /autorizar-com-varios-itens: .*sozinho numa pergunta/);
    assert.deepEqual((await registro.ler({ sessao: entrada.sessao })).eventos, []);
  });

  test("o autorizar sem recomendada recusa na abertura e não grava; a adoção abre", async () => {
    const sem = (n, texto) => {
      const { recomendada: _r, motivo: _m, ...item } = ITEM(n);
      const opcoes = item.opcoes.map((o, i) => (i === 0 ? { ...o, texto } : o));
      return { ...item, opcoes, semRecomendacao: "só o operador sabe" };
    };
    const registro = registroGit({ arquivo: "decisoes/decisoes.jsonl", pecas: pecasDuble().pecas });
    const entrada = entradaDe(71, { ciclo: C }, { ponteiro: "autorizar-ciclo:F3", itens: [sem(71, "sim, toca o ciclo")] });
    await assert.rejects(abrir(entrada, { registro, destinatarios: tabelaPadrao(), carimbo: T0 }), /autorizar-sem-recomendada/);
    assert.deepEqual((await registro.ler({ sessao: entrada.sessao })).eventos, []);
    const adocao = await abrirLendo(entradaDe(72, { ciclo: C }, { ponteiro: "autorizar-ciclo:F3", itens: [sem(72, "adotar T1–T3 como feitas à mão e retomar o laço na T4")] }));
    assert.equal(adocao.ab.itens.length, 1);
  });

  test("o autorizar de um item e a parada de vários itens abrem como antes", async () => {
    const um = await abrirLendo(entradaDe(68, { ciclo: C }, { ponteiro: "autorizar-ciclo:F3" }));
    assert.equal(um.ab.itens.length, 1);
    const parada = await abrirLendo(entradaDe(69, { ciclo: C }, { ponteiro: "conducao:ci-vermelho:F3", itens: [ITEM(69), ITEM(70)] }));
    assert.equal(parada.ab.itens.length, 2);
  });

  test("cicloDaAbertura: a entrada, a chave, a posição vazia e a forma", () => {
    assert.equal(cicloDaAbertura(null, { ciclo: C, fase: "F3" }), C);
    assert.equal(cicloDaAbertura(C, null), C);
    assert.equal(cicloDaAbertura(C, { ciclo: C }), C);
    assert.equal(cicloDaAbertura(null, { ciclo: "-" }), null);
    assert.equal(cicloDaAbertura(null, null), null);
    // Deduzido fora da forma do registro cai calado; dado na chave (a flag) recusa.
    assert.equal(cicloDaAbertura(null, { ciclo: "9-comeca-com-numero" }), null);
    assert.throws(() => cicloDaAbertura(null, { ciclo: "9-comeca-com-numero" }, { daChaveDada: "9-comeca-com-numero" }), /fora da forma/);
    // Chave dada com `-` num ramo hotfix: sem ciclo.
    assert.equal(cicloDaAbertura(null, { ciclo: "-", origem: "hotfix" }, { ramo: "hotfix/x-20261210", daChaveDada: "-" }), null);
  });
});
