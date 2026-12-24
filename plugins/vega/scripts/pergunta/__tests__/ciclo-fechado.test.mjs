// ciclo-fechado.test.mjs — D30a (24/12/2026): a pergunta feita depois que o ciclo fechou sai fora de
// ciclo, na chave e no registro. Peça do corpo da fábrica: as peças são os dublês de `dubles.mjs`.
//
// O caso: no fechamento do VEGA-43 o contador recusou o número (ciclo fechado na main) e mandou contar
// a partir de D1; o `abrir` devolveu `VEGA-43-harness-agnostico/F4/-/1 · origem fechamento`.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";

import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { abrir, principal, responder } from "../comando.mjs";
import { tabelaPadrao } from "../destinatarios.mjs";
import { COORDENADAS_DE_TESTE, pecasDuble, registroBancoDuble } from "./dubles.mjs";

const C = "VEGA-43-harness-agnostico";
const FECHADO = async () => true;
const VIVO = async () => false;
const ITEM = (titulo) => ({ titulo, contexto: "contexto curto", opcoes: [{ texto: "publicar", pro: "ganho", contra: "custo" }, { texto: "esperar", pro: "ganho", contra: "custo" }], recomendada: "a", motivo: "motivo curto", coordenadas: COORDENADAS_DE_TESTE });
const entradaDe = (numero, { titulo = `decisao ${numero}`, pergunta = {}, ...extra } = {}) => ({
  sessao: "zz-test-ciclo-fechado",
  pergunta: { numero, assunto: "assunto", papel: "operador", has_patient_data: false, itens: [ITEM(titulo)], ...pergunta },
  ...extra,
});
const banco = () => registroBancoDuble(pecasDuble().pecas);
const abrirEm = (b, entrada, opcoes) => abrir(entrada, { registro: b.registro, destinatarios: tabelaPadrao(), ...opcoes });
const abertura = (b, id) => b.linhas.find((e) => e.evento === "abertura" && e.pergunta_id === id);
const chaveDe = (texto) => /<!-- decisao D\d+ = (.*?) -->/.exec(texto)?.[1];

let avisos;
const escrever = process.stderr.write;
beforeEach(() => {
  avisos = "";
  process.stderr.write = (t) => ((avisos += t), true);
});
afterEach(() => {
  process.stderr.write = escrever;
});

describe("ciclo já fechado", () => {
  test("o caso do VEGA-43: a pergunta nova sai fora de ciclo, na chave e no registro", async () => {
    const b = banco();
    const r = await abrirEm(b, entradaDe(1, { chave: { ciclo: C, fase: "F4", origem: "fechamento" } }), { cicloFechado: FECHADO });
    assert.equal(chaveDe(r.texto), "-/-/-/1 · origem fechamento");
    assert.equal(abertura(b, r.pergunta_id).ciclo, null);
    assert.match(avisos, /ciclo-fechado: VEGA-43-harness-agnostico já fechou/);
  });

  test("os quatro caminhos do ciclo caem na mesma regra", async () => {
    const pasta = pastaTemporaria("ciclo-fechado-");
    mkdirSync(pasta, { recursive: true });
    const sessao = "session_01AAAAAAAAAAAAAAAAAAAAT9";
    const objetos = [{ id: `ciclo:${C}`, tipo: "ciclo" }, { id: `task:${C}/T9`, tipo: "task" }, { id: `sessao:${sessao}`, tipo: "sessao", qualificador: "filha" }];
    writeFileSync(path.join(pasta, `${C}.jsonl`), `${JSON.stringify({ v: 1, linha: "evento", procedencia: "observado", acao: "abrir", objetos, atributos: {}, chave: "k1", quando: "2026-12-24T07:00:00.000Z" })}\n`);
    const caminhos = {
      entrada: [{ ciclo: C }, {}],
      chave: [{ chave: { ciclo: C } }, {}],
      log: [{}, { conducao: { pasta, sessao } }],
      ramo: [{}, { ramo: `ciclo-${C}` }],
    };
    for (const [nome, [extra, opcoes]] of Object.entries(caminhos)) {
      const vivo = banco();
      const antes = await abrirEm(vivo, entradaDe(1, extra), { ...opcoes, cicloFechado: VIVO });
      assert.equal(abertura(vivo, antes.pergunta_id).ciclo, C, `${nome}: o caminho dá o ciclo`);
      const b = banco();
      const r = await abrirEm(b, entradaDe(1, extra), { ...opcoes, cicloFechado: FECHADO });
      assert.match(chaveDe(r.texto), /^-\/-\/-\/1 · /, nome);
      assert.equal(abertura(b, r.pergunta_id).ciclo, null, nome);
    }
  });

  test("num ramo hotfix, a chave volta ao slug dele", async () => {
    const b = banco();
    const r = await abrirEm(b, entradaDe(1, { chave: { ciclo: C, fase: "F4" } }), { ramo: "hotfix/conserto-20261224", cicloFechado: FECHADO });
    assert.equal(chaveDe(r.texto), "conserto/-/-/1 · origem hotfix");
    assert.equal(abertura(b, r.pergunta_id).ciclo, null);
  });

  test("a pergunta da condução fica no ciclo dela, sem consulta", async () => {
    for (const ponteiro of ["autorizar-ciclo:F4", "conducao:publicacao:F4"]) {
      const b = banco();
      const r = await abrirEm(b, entradaDe(1, { ciclo: C, pergunta: { ponteiro } }), { cicloFechado: () => assert.fail("consultou") });
      assert.equal(abertura(b, r.pergunta_id).ciclo, C, ponteiro);
      assert.match(chaveDe(r.texto), new RegExp(`^${C}/`), ponteiro);
    }
  });
});

describe("aberta antes do merge", () => {
  const antes = { chave: { ciclo: C, fase: "F4" } };

  test("reaberta depois, é a mesma pergunta, no ciclo, e a resposta vale", async () => {
    const b = banco();
    const a = await abrirEm(b, entradaDe(29, antes), { cicloFechado: VIVO });
    const r = await abrirEm(b, entradaDe(29, antes), { cicloFechado: FECHADO });
    assert.equal(r.pergunta_id, a.pergunta_id);
    assert.equal(r.texto, a.texto);
    assert.equal(b.linhas.filter((e) => e.evento === "abertura").length, 1);
    await responder({ pergunta_id: a.pergunta_id, literal: "D29a" }, { registro: b.registro });
    const depois = await abrirEm(b, entradaDe(29, antes), { cicloFechado: FECHADO });
    assert.equal(depois.pergunta_id, a.pergunta_id);
    assert.equal(abertura(b, a.pergunta_id).ciclo, C);
    assert.equal(b.linhas.filter((e) => e.evento === "resposta" && e.pergunta_id === a.pergunta_id).length, 1);
  });

  test("a que a supera segue no ciclo, com o elo", async () => {
    const b = banco();
    const a = await abrirEm(b, entradaDe(29, antes), { cicloFechado: VIVO });
    const r = await abrirEm(b, entradaDe(29, { ...antes, titulo: "outra redação", supersedes: a.pergunta_id }), { cicloFechado: FECHADO });
    assert.notEqual(r.pergunta_id, a.pergunta_id);
    const ab = abertura(b, r.pergunta_id);
    assert.deepEqual([ab.ciclo, ab.supersedes], [C, a.pergunta_id]);
  });

  test("o mesmo assunto e número com outro conteúdo segue recusando, sem reabertura calada", async () => {
    const b = banco();
    await abrirEm(b, entradaDe(29, antes), { cicloFechado: VIVO });
    await assert.rejects(abrirEm(b, entradaDe(29, { ...antes, titulo: "outra redação" }), { cicloFechado: FECHADO }), /conteudo-diferente/);
  });

  test("a nova, de D1, não esbarra no D1 do ciclo", async () => {
    const b = banco();
    await abrirEm(b, { ...entradaDe(1, { ...antes, titulo: "a primeira do ciclo" }), sessao: "zz-test-outra-sessao" }, { cicloFechado: VIVO });
    const r = await abrirEm(b, entradaDe(1, antes), { cicloFechado: FECHADO });
    assert.equal(abertura(b, r.pergunta_id).ciclo, null);
  });

  test("outra sessão não a duplica fora do ciclo: recusa citando o id, até ela ter resposta", async () => {
    const b = banco();
    const a = await abrirEm(b, { ...entradaDe(29, antes), sessao: "zz-test-outra-sessao" }, { cicloFechado: VIVO });
    await assert.rejects(abrirEm(b, entradaDe(29, antes), { cicloFechado: FECHADO }), new RegExp(`numero-ja-usado.*${a.pergunta_id}`));
    await responder({ pergunta_id: a.pergunta_id, literal: "D29a" }, { registro: b.registro });
    const r = await abrirEm(b, entradaDe(29, antes), { cicloFechado: FECHADO });
    assert.equal(abertura(b, r.pergunta_id).ciclo, null);
  });
});

describe("sem o que tirar do ciclo", () => {
  test("ciclo vivo não muda em nada, e não avisa", async () => {
    const b = banco();
    const r = await abrirEm(b, entradaDe(7, { chave: { ciclo: C, fase: "F4", task: "T9", origem: "condutora" } }), { cicloFechado: VIVO });
    assert.equal(chaveDe(r.texto), `${C}/F4/T9/7 · origem condutora`);
    assert.equal(abertura(b, r.pergunta_id).ciclo, C);
    assert.equal(avisos, "");
  });

  test("banco fora, resposta torta ou peça ausente: abre no ciclo, com aviso", async () => {
    const casos = [[async () => Promise.reject(new Error("sem rede")), /sem rede/], [async () => undefined, /não devolveu booleano/], [null, /não entrega a peça/]];
    for (const [cicloFechado, motivo] of casos) {
      avisos = "";
      const b = banco();
      const r = await abrirEm(b, entradaDe(7, { ciclo: C }), { cicloFechado });
      assert.equal(abertura(b, r.pergunta_id).ciclo, C);
      assert.match(avisos, /ciclo-fechado-nao-conferido/);
      assert.match(avisos, motivo);
    }
  });

  test("fechado, mas o registro caiu: abre no ciclo, com aviso, e não trava", async () => {
    const b = banco();
    b.fora = true;
    const r = await abrirEm(b, entradaDe(7, { ciclo: C }), { cicloFechado: FECHADO });
    assert.equal(r.sem_registro, true);
    assert.equal(b.fila[0].ciclo, C);
    assert.match(avisos, /ciclo-fechado-nao-conferido: registro fora do ar/);
  });

  test("sem ciclo nenhum, nem consulta nem aviso", async () => {
    const b = banco();
    const r = await abrirEm(b, entradaDe(3), { ramo: "hotfix/x-20261224", cicloFechado: () => assert.fail("consultou") });
    assert.equal(chaveDe(r.texto), "x/-/-/3 · origem hotfix");
    assert.equal(avisos, "");
  });
});

test("pela linha de comando, a peça do projeto chega ao abrir", async () => {
  const dir = pastaTemporaria("ciclo-fechado-cli-");
  mkdirSync(dir, { recursive: true });
  const arquivo = path.join(dir, "entrada.json");
  writeFileSync(arquivo, JSON.stringify(entradaDe(1)));
  const b = registroBancoDuble({ ...pecasDuble().pecas, cicloFechado: FECHADO });
  let saida = "";
  const fluxo = { write: (t) => (saida += t) };
  const code = await principal(["abrir", "--arquivo", arquivo, "--ciclo", C, "--fase", "F4", "--origem", "fechamento", "--json", "--repo", dir], { registro: b.registro, stdout: fluxo, stderr: fluxo });
  assert.equal(code, 0, saida);
  const r = JSON.parse(saida);
  assert.equal(chaveDe(r.texto), "-/-/-/1 · origem fechamento");
  assert.equal(abertura(b, r.pergunta_id).ciclo, null);
});
