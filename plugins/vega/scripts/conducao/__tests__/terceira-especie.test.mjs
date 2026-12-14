/**
 * terceira-especie.test.mjs — na terceira espécie do mesmo gênero com sim vivo, a condução
 * pergunta uma vez se libera o gênero (VEGA-39 T13; AC-VEGA39-4; D-VEGA39-7, D-VEGA39-10).
 * O ponteiro da confirmação é um dublê dentro do corpo do plugin (VEGA-39 T29, D-VEGA39-34): a
 * mesma chave (efeito, coordenadas, alcance e nome) sem a lib do sim da Sistoli. As asserções com o
 * `ponteiroDaConfirmacao` e o `conferirCasosDaLinha` reais moram em
 * `.vega/__tests__/sim-na-sistoli.test.mjs`. Fixture sintética, sem dado de paciente.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { MOTIVO_DE_ALARGAR, terceiraEspecie } from "../calibracao.mjs";

/** Dublê do `ponteiroDaConfirmacao`: amarra efeito, as quatro coordenadas, alcance e nome. */
const ponteiroDaConfirmacao = (s) =>
  `sim-aprendido:${JSON.stringify([s.efeito, s.estrago ?? null, s.etapa ?? null, s.quem_decide ?? null, s.o_que_toca ?? null, String(s.alcance ?? "").trim(), s.nome_do_caso ?? null])}`;

let n = 0;
const sim = (o_que_toca, extra = {}) => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
  efeito: "permitir",
  estrago: "desfaz_no_git/ramo_do_ciclo",
  etapa: null,
  quem_decide: "engenharia",
  o_que_toca,
  alcance: `alcance de ${o_que_toca}`,
  nome_do_caso: null,
  pergunta_origem: `p-${String(n).padStart(16, "0")}`,
  revogado_em: null,
  ...extra,
});
const rodar = (sins, perguntas = []) => terceiraEspecie(sins, { perguntas, ponteiroDe: ponteiroDaConfirmacao });
const TRES = () => [sim("harness/C5"), sim("harness/C8"), sim("harness/C9")];
const ESPECIES = { o_que_toca: { harness: ["C5", "C8", "C9", "C10", "C11"] } };

test("três espécies do mesmo gênero dão uma pergunta, com gênero, alcance, casos de origem e caso que não cobre", () => {
  const [a] = terceiraEspecie(TRES(), { ponteiroDe: ponteiroDaConfirmacao, especies: ESPECIES });
  assert.equal(terceiraEspecie(TRES(), { ponteiroDe: ponteiroDaConfirmacao }).length, 1);
  assert.equal(a.acao, "perguntar");
  assert.equal(a.motivo, MOTIVO_DE_ALARGAR);
  assert.equal(a.coordenada, "o_que_toca");
  assert.equal(a.genero, "harness");
  assert.deepEqual(a.especies, ["C5", "C8", "C9"]);
  assert.equal(a.casos_origem.length, 3);
  assert.match(a.alcance, /gênero harness inteiro/);
  assert.match(a.alcance, /C10, C11/, "o alcance diz o que o gênero passa a cobrir");
  assert.ok(a.pro && a.contra, "pró e contra escritos");
  assert.equal(a.anotar.efeito, "permitir");
  assert.equal(a.anotar.o_que_toca, "harness");
  assert.equal(a.ponteiro, ponteiroDaConfirmacao(a.anotar), "o ponteiro é o da confirmação do alcance (D-VEGA39-10)");
  // O caso que o gênero não cobre fica de fora do alcance, e os de origem cabem nele (a conferência
  // real pela lib do sim: `.vega/__tests__/sim-na-sistoli.test.mjs`).
  assert.deepEqual(a.casos_origem.map((c) => c.o_que_toca), ["harness/C5", "harness/C8", "harness/C9"]);
  assert.ok(a.casos_origem.every((c) => c.o_que_toca.startsWith(`${a.anotar.o_que_toca}/`)), "os de origem cabem no gênero");
  assert.ok(a.caso_que_nao_cobre && !String(a.caso_que_nao_cobre.o_que_toca).startsWith(`${a.anotar.o_que_toca}/`), "o caso que não cobre fica fora do gênero");
});

test("duas espécies não perguntam", () => {
  assert.deepEqual(rodar(TRES().slice(0, 2)), []);
});

test("duas vezes a mesma espécie não são três espécies", () => {
  assert.deepEqual(rodar([sim("harness/C5"), sim("harness/C5"), sim("harness/C8")]), []);
});

test("a pergunta do gênero já feita (aberta ou respondida) não se repete", () => {
  const [a] = rodar(TRES());
  assert.deepEqual(rodar(TRES(), [a.ponteiro]), []);
});

test("sim do gênero, ou da coordenada inteira, ou 'pergunte sempre' do gênero: nenhuma pergunta", () => {
  assert.deepEqual(rodar([...TRES(), sim("harness")]), []);
  assert.deepEqual(rodar([...TRES(), sim(null)]), []);
  assert.deepEqual(rodar([...TRES(), sim("harness", { efeito: "perguntar" })]), []);
});

test("sim revogado, de nome de caso, de teste inválido ou da nascença não conta como espécie", () => {
  assert.deepEqual(rodar([sim("harness/C5"), sim("harness/C8"), sim("harness/C9", { revogado_em: "2026-12-01T00:00:00Z" })]), []);
  assert.deepEqual(rodar([sim("harness/C5"), sim("harness/C8"), sim("harness/C9", { nome_do_caso: "um-caso" })]), []);
  assert.deepEqual(rodar([sim("harness/C5"), sim("harness/C8"), sim("harness/C9", { invalida: ["x"] })]), []);
  assert.deepEqual(rodar([sim("harness/C5"), sim("harness/C8"), sim("harness/C9", { id: "nascenca", origem: "nascença" })]), []);
});

test("espécies de gêneros diferentes, ou com as outras coordenadas diferentes, não somam", () => {
  assert.deepEqual(rodar([sim("harness/C5"), sim("harness/C8"), sim("funcao/C3")]), []);
  assert.deepEqual(rodar([sim("harness/C5"), sim("harness/C8"), sim("harness/C9", { quem_decide: "socio" })]), []);
});

test("o que não volta e o que é do médico nunca viram pergunta de alargar", () => {
  const dePublicacao = (e) => sim("harness/" + e, { estrago: "nao_volta/publicacao", nome_do_caso: null });
  assert.deepEqual(rodar([dePublicacao("C5"), dePublicacao("C8"), dePublicacao("C9")]), []);
  const doMedico = (e) => sim("harness/" + e, { quem_decide: "medico/paridade" });
  assert.deepEqual(rodar([doMedico("C5"), doMedico("C8"), doMedico("C9")]), []);
});

test("sem o ponteiro injetado ou com listagem fora da forma, lança (VEGA-39 T32): nunca `[]` calado", () => {
  assert.throws(() => terceiraEspecie(TRES()), TypeError);
  assert.throws(() => terceiraEspecie(null, { ponteiroDe: ponteiroDaConfirmacao }), TypeError);
  assert.throws(() => terceiraEspecie([sim("harness/C5"), null], { ponteiroDe: ponteiroDaConfirmacao }), TypeError);
  assert.throws(() => terceiraEspecie(TRES(), { perguntas: "p", ponteiroDe: ponteiroDaConfirmacao }), TypeError);
});
