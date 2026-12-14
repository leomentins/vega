import test from "node:test";
import assert from "node:assert/strict";
import { COORDENADAS, ORDEM_DE_PESO, conferirCoordenada, conferirCoordenadas, pesoDoEstrago } from "../coordenadas.mjs";

// Só imports de dentro do corpo (VEGA-39 T27): as asserções com as espécies reais da Sistoli moram em
// `.vega/__tests__/coordenadas-na-sistoli.test.mjs`. Aqui, espécie própria de projeto sintética.
const ESP = { especies: { o_que_toca: { tela: ["C4"] } } };
const validas = { estrago: "desfaz_no_git/ramo_do_ciclo", etapa: "execucao/task", quem_decide: "engenharia", o_que_toca: "harness" };

test("as quatro coordenadas existem, na ordem de peso, o estrago limitando", () => {
  assert.deepEqual(ORDEM_DE_PESO, ["estrago", "etapa", "quem_decide", "o_que_toca"]);
  assert.equal(COORDENADAS.estrago.papel, "limita");
  for (const c of ORDEM_DE_PESO.slice(1)) assert.equal(COORDENADAS[c].papel, "agrupa");
});

test("coordenada válida devolve o caminho do topo até o nível escrito", () => {
  assert.deepEqual(conferirCoordenada("estrago", "nao_volta/publicacao"), { ok: true, caminho: ["estrago", "nao_volta", "publicacao"] });
  assert.deepEqual(conferirCoordenada("estrago", "nao_volta"), { ok: true, caminho: ["estrago", "nao_volta"] });
});

test("as quatro conferem juntas, com caminhos na ordem de peso", () => {
  const r = conferirCoordenadas(validas, ESP);
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r.caminhos), ORDEM_DE_PESO);
});

test("espécie própria do projeto só existe com as espécies declaradas", () => {
  assert.deepEqual(conferirCoordenada("o_que_toca", "tela/C4", ESP), { ok: true, caminho: ["o_que_toca", "tela", "C4"] });
  assert.equal(conferirCoordenada("o_que_toca", "tela/C4").ok, false, "sem as espécies do projeto, C4 não existe");
});

test("nível inexistente é recusado", () => {
  assert.equal(conferirCoordenada("estrago", "explode").ok, false);
  assert.equal(conferirCoordenada("inexistente", "x").ok, false);
  assert.equal(conferirCoordenada("estrago", "nao_volta/publicacao/mais").ok, false);
  assert.equal(conferirCoordenada("estrago", "nao_volta//x").ok, false);
});

test("espécie fora do gênero é recusada", () => {
  const r = conferirCoordenada("estrago", "desfaz_no_git/publicacao");
  assert.equal(r.ok, false);
  assert.match(r.motivo, /fora do gênero/);
});

test("coordenada faltando é recusada, e a a mais também", () => {
  const { etapa, ...sem } = validas;
  const r = conferirCoordenadas(sem);
  assert.equal(r.ok, false);
  assert.match(r.motivos.join(), /etapa: coordenada faltando/);
  assert.equal(conferirCoordenadas({ ...validas, cor: "azul" }).ok, false);
  assert.equal(conferirCoordenadas(null).ok, false);
});

test("nível acrescentado depois não invalida o escrito (prefixo)", () => {
  const extra = { especies: { estrago: { nao_volta: ["deploy_de_funcao"] } } };
  assert.equal(conferirCoordenada("estrago", "nao_volta/deploy_de_funcao", extra).ok, true);
  assert.deepEqual(conferirCoordenada("estrago", "nao_volta", extra).caminho, ["estrago", "nao_volta"]);
});

test("o peso do estrago cresce de desfaz_no_git a do_medico", () => {
  assert.ok(pesoDoEstrago("desfaz_no_git") < pesoDoEstrago("nao_volta"));
  assert.ok(pesoDoEstrago("nao_volta") < pesoDoEstrago("do_medico/laudo_assinado"));
  assert.equal(pesoDoEstrago("x"), null);
});
