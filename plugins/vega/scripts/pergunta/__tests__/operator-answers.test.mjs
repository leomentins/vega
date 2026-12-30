// destino: porta sempre
// operator-answers.test.mjs — VEGA-38 T74 (AC-VEGA38-23): o que a fala do operador escolhe, no corpo
// da fabrica. Falas do censo de 01 a 28/12; registro git dublado.
import { strict as assert } from "node:assert";
import { test } from "node:test";

import { abrir, interpretarResposta, registroGit, responder } from "../comando.mjs";
import { tabelaPadrao } from "../destinatarios.mjs";
import { escolhasDoTexto } from "../escolhas.mjs";
import { COORDENADAS_DE_TESTE, pecasDuble } from "./dubles.mjs";

const T0 = "2027-01-05T10:00:00.000Z";
const itens = (numeros, { recomendada = () => "a" } = {}) => numeros.map((numero) => ({ numero, recomendada: recomendada(numero), opcoes: [{ letra: "a" }, { letra: "b" }] }));

async function abrirEm(registro, numeros, assunto) {
  const item = () => ({
    titulo: "onde a tela mora",
    contexto: "o plano pede tela nova; o app ja tem uma",
    opcoes: [{ texto: "evoluir a tela existente", pro: "ganho", contra: "custo" }, { texto: "criar a nova", pro: "ganho", contra: "custo" }],
    recomendada: "a",
    motivo: "sem tela duplicada",
    coordenadas: COORDENADAS_DE_TESTE,
  });
  const r = await abrir(
    { sessao: "zz-t74", ciclo: "X-1", pergunta: { numero: numeros[0], assunto, papel: "operador", has_patient_data: false, itens: numeros.map(item) } },
    { registro, destinatarios: tabelaPadrao(), carimbo: T0 },
  );
  return r.pergunta_id;
}

test("letra de outra pergunta não anula a da pergunta certa", async () => {
  const registro = registroGit({ arquivo: "/tmp/zz-t74/decisoes.jsonl", pecas: pecasDuble().pecas });
  await abrirEm(registro, [5], "primeira tela");
  await abrirEm(registro, [6], "segunda tela");
  const setima = await abrirEm(registro, [7], "terceira tela");
  const desconhecida = await responder({ pergunta_id: setima, literal: "D7a D9a" }, { registro });
  assert.equal(desconhecida.tipo, "a-confirmar", "numero que nenhuma pergunta aberta tem segue recusado");
  const r = await responder({ pergunta_id: setima, literal: "D7a D5a D6a" }, { registro });
  assert.deepEqual(r.ecoada, ["D7a"]);
});

test("pergunta de volta não vira resposta", () => {
  for (const fala of ["54: o ciclo não cobriu isso?", "isso vale para o ciclo todo?", "54: faz uma pesquisa na web antes"]) {
    assert.equal(interpretarResposta(fala, itens([54])).tipo, "a-confirmar", fala);
  }
  for (const fala of ["1a ou 1b?", "1a ou b", "1a, ou melhor esperar?", "evitaria 1a"]) {
    assert.deepEqual(interpretarResposta(fala, itens([1])).escolhas, [], fala);
  }
  for (const [fala, n] of [["1a, 1b?", 1], ["1a 1b?", 1], ["1a. 1b?", 1], ["1a 2b 1b?", 1], ["71a, 71b?", 71], ["1a? 1b", 1], ["71.a, 71.b?", 71], ["71.a 71.b?", 71], ["71.a\n71.b?", 71], ["71.a, 71-b?", 71], ["71a\n71b ou 71c?", 71], ["71.a, 71.b.", 71], ["71.a\n71.b.", 71], ["71.a, 71.b...", 71], ["71.a, 71.b mesmo?", 71], ["71.a, **71.b**?", 71], ["71.a, 71.b (?)", 71]]) {
    assert.deepEqual(escolhasDoTexto(fala).conflito, [n], fala);
    assert.throws(() => interpretarResposta(fala, itens([...new Set([n, 2])])), /duas letras/, fala);
  }
  assert.deepEqual(escolhasDoTexto("71a? não sei").escolhas, []);
  assert.deepEqual(escolhasDoTexto("Decisão 71: a?").escolhas, []);
  for (const fala of ["1b 2a\n\nObs:\n1. A tela precisa abrir\n2. E o botão some", "1b\n1. E se der erro?"]) assert.deepEqual(escolhasDoTexto(fala).conflito, [], fala);
  assert.deepEqual(escolhasDoTexto("71a? 71b? 71a").escolhas, [{ numero: 71, letra: "a" }]);
  assert.deepEqual(interpretarResposta("3.a, mas tem que prevenir x", itens([3])).ecoada, ["D3a"]);
  assert.deepEqual(interpretarResposta("1a ou seja, segue", itens([1])).ecoada, ["D1a"]);
  const mista = interpretarResposta("53a 54: o ciclo não cobriu isso?", itens([53, 54]));
  assert.deepEqual([mista.ecoada, mista.livres, mista.antes], [["D53a"], [], [54]]);
  assert.equal(interpretarResposta("3.a, mas tem que prevenir a volta", itens([3])).tipo, "opcao-com-comentario");
  for (const fala of ["14: dívida", "34: meio termo"]) assert.equal(interpretarResposta(fala, itens([Number(fala.split(":")[0])])).tipo, "alternativa-livre", fala);
});

test("sim solto não fecha pergunta com letras", () => {
  assert.equal(interpretarResposta("sim", itens([4])).tipo, "a-confirmar");
  assert.equal(interpretarResposta("Sim.", itens([4, 5])).tipo, "a-confirmar");
  assert.equal(interpretarResposta("sim", [{ numero: 4, opcoes: [] }]).tipo, "alternativa-livre", "uma decisao aberta e sem letras");
});

test("seguir recomendações vale a recomendada de cada item aberto", () => {
  const bloco = itens([1, 2, 3], { recomendada: (n) => (n === 3 ? null : n === 2 ? "b" : "a") });
  const r = interpretarResposta("seguir recomendações", bloco, { respondidos: new Map([[1, "b"]]) });
  assert.deepEqual(r.ecoada, ["D2b"], "o item respondido fica, e o sem recomendada segue aberto");
  assert.deepEqual(interpretarResposta("recomendadas", bloco).ecoada, ["D1a", "D2b"]);
  assert.equal(interpretarResposta("gera o texto das recomendadas", bloco).tipo, "alternativa-livre");
});

test("seguir recomendações não autoriza publicação nem ciclo", () => {
  for (const ponteiro of ["autorizar-ciclo:F1", "publicacao:X-1", "exportar:vega", "conducao:task-sensivel:d-0123abcd"]) {
    const r = interpretarResposta("seguir recomendações", itens([1]), { ponteiro });
    assert.equal(r.tipo, "a-confirmar", ponteiro);
    assert.deepEqual(r.escolhas, []);
  }
});

test("fala que só cogita uma opção não é escolha", () => {
  for (const fala of ["se formos por 5a", "se 5a", "eu tinha imaginado 5b, mas não sei", "combinação de 5a e 5b", "talvez 5a", "será 5a", "5a?", "discordo 5a", "cogito 5a", "5a72", "5a80 dias"]) {
    const r = interpretarResposta(fala, itens([5]));
    assert.deepEqual(r.escolhas, [], fala);
  }
});

test("ponto, sinal de mais e duas letras coladas se leem", () => {
  const lidas = (t) => escolhasDoTexto(t).escolhas.map((e) => `${e.numero}${e.letra}`);
  assert.deepEqual(lidas("1.a"), ["1a"]);
  assert.deepEqual(lidas("+58a"), ["58a"]);
  assert.deepEqual(lidas("38a 39a4"), ["38a", "39a"]);
  assert.deepEqual(lidas("39a40a"), ["39a", "40a"]);
  assert.deepEqual(lidas("51a 52a 53a 54a 55a"), ["51a", "52a", "53a", "54a", "55a"]);
  assert.deepEqual(lidas("1. A solução é outra"), [], "numeracao de lista segue texto");
  assert.deepEqual(lidas("4h30 de sono"), []);
  assert.equal(interpretarResposta("71-ainda não decidi", itens([71, 72])).tipo, "a-confirmar", "indecisao nao fecha o item");
});
