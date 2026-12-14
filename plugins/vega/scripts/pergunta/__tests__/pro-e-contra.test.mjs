// Toda opção que chega ao operador leva pró e contra, salvo o julgamento de tela, e o registro guarda
// os dois (VEGA-39 T18, AC-VEGA39-7). A forma recusa a opção sem eles; o renderizador monta a tabela
// `Opção | Pró | Contra`; o comando grava os dois e a releitura os devolve; a condução (que monta a
// pergunta pela forma) leva os dois nas opções fixas. Só imports de dentro do corpo: a lib real do
// registro mora em `.vega/__tests__/pro-e-contra-na-sistoli.test.mjs`.
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { afterEach, describe, test } from "node:test";

import { ESQUEMA_VERSAO, PRO_CONTRA_DESDE, criarPergunta, validar } from "../forma.mjs";
import { renderizar } from "../renderizar.mjs";
import { abrir } from "../comando.mjs";
import { tabelaPadrao } from "../destinatarios.mjs";
import { opcoesDaHerdeira } from "../../conducao/niveis.mjs";
import { opcoesDaConferencia } from "../../conducao/verbos.mjs";
import { formaDe, perguntar } from "../../conducao/pergunta.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { COORDENADAS_DE_TESTE, pecasDuble, registroBancoDuble } from "./dubles.mjs";

const destinatarios = tabelaPadrao();
const pastas = [];
afterEach(() => {
  while (pastas.length) rmSync(pastas.pop(), { recursive: true, force: true });
});

const item = (over = {}) => ({
  titulo: "a tela de repasse que o plano manda criar ja existe",
  opcoes: [
    { texto: "evoluir a tela existente", pro: "sem tela duplicada", contra: "mexe numa tela em uso" },
    { texto: "criar a nova e aposentar a velha", pro: "tela limpa desde o começo", contra: "duas telas até a troca" },
  ],
  recomendada: "a",
  motivo: "mesmo resultado, sem tela duplicada",
  coordenadas: COORDENADAS_DE_TESTE,
  ...over,
});
const pergunta = (it = item(), over = {}) => ({ sessao: "zz-test-sessao", numero: 3, assunto: "tela de repasse", papel: "operador", has_patient_data: false, itens: [it], ...over });
const semProContra = (o) => ({ texto: o.texto });

describe("a forma exige pró e contra em toda opção, salvo o julgamento de tela", () => {
  test("a versão da exigência é a das coordenadas, a atual", () => {
    assert.equal(PRO_CONTRA_DESDE, 3);
    assert.ok(ESQUEMA_VERSAO >= PRO_CONTRA_DESDE);
  });

  test("opção sem pró e contra é recusada", () => {
    const it = item();
    it.opcoes = it.opcoes.map(semProContra);
    assert.match(String(validar(pergunta(it))), /itens\[0\]\.opcoes\[0\]: pró e contra obrigatórios em toda opção/);
  });

  test("só uma das opções sem eles, ou só o pró, também recusa", () => {
    const a = item();
    a.opcoes[1] = semProContra(a.opcoes[1]);
    assert.match(String(validar(pergunta(a))), /opcoes\[1\]: pró e contra obrigatórios/);
    const b = item();
    delete b.opcoes[0].contra;
    assert.match(String(validar(pergunta(b))), /opcoes\[0\]: pró e contra obrigatórios/);
  });

  test("com os dois em todas, a forma passa e guarda os dois", () => {
    const p = criarPergunta(pergunta());
    assert.deepEqual(p.itens[0].opcoes.map((o) => [o.pro, o.contra]), [["sem tela duplicada", "mexe numa tela em uso"], ["tela limpa desde o começo", "duas telas até a troca"]]);
  });

  test("o julgamento de tela segue sem pró e contra e segue recusando-os", () => {
    const tela = { titulo: "o botão some no celular", julgamentoDeTela: true, opcoes: [{ texto: "conserta agora" }, { texto: "vira dívida" }, { texto: "aceita como está" }], coordenadas: COORDENADAS_DE_TESTE };
    const p = criarPergunta(pergunta(tela));
    assert.ok(p.itens[0].opcoes.every((o) => o.pro === null && o.contra === null));
    tela.opcoes = tela.opcoes.map((o) => ({ ...o, pro: "x", contra: "y" }));
    assert.match(String(validar(pergunta(tela))), /julgamento de tela não leva pró e contra/);
  });

  test("a versão anterior, relida, segue sem eles (id e resposta de antes não mudam)", () => {
    const it = item();
    it.opcoes = it.opcoes.map(semProContra);
    delete it.coordenadas;
    assert.equal(validar({ ...pergunta(it), versao: 2 }), true);
  });
});

describe("o renderizador monta a tabela em todo item fora do julgamento de tela", () => {
  test("a tabela leva a opção, o pró e o contra de cada uma", () => {
    const { texto } = renderizar(pergunta());
    assert.match(texto, /^\| Opção \| Pró \| Contra \|$/m);
    assert.match(texto, /^\| \(a\) evoluir a tela existente \| sem tela duplicada \| mexe numa tela em uso \|$/m);
    assert.doesNotMatch(texto, /^- \(a\)/m);
  });

  test("o julgamento de tela sai em lista, sem a tabela", () => {
    const tela = { titulo: "o botão some no celular", julgamentoDeTela: true, opcoes: [{ texto: "conserta agora" }, { texto: "vira dívida" }], coordenadas: COORDENADAS_DE_TESTE };
    const { texto } = renderizar(pergunta(tela));
    assert.doesNotMatch(texto, /Opção \| Pró/);
    assert.match(texto, /^- \(a\) conserta agora$/m);
  });
});

describe("o registro guarda os dois campos e a releitura os devolve", () => {
  test("abrir recusa a opção sem eles, sem gravar nada", async () => {
    const { pecas } = pecasDuble();
    const b = registroBancoDuble(pecas);
    const it = item();
    it.opcoes = it.opcoes.map(semProContra);
    await assert.rejects(() => abrir({ sessao: "zz-test-sessao", ciclo: "ZZ-1-teste", pergunta: pergunta(it) }, { registro: b.registro, destinatarios }), /pergunta fora da forma: .*pró e contra obrigatórios/);
    assert.equal(b.linhas.length, 0);
  });

  test("abrir com eles grava, e o evento relido traz os dois em cada opção", async () => {
    const { pecas } = pecasDuble();
    const b = registroBancoDuble(pecas);
    const { pergunta_id } = await abrir({ sessao: "zz-test-sessao", ciclo: "ZZ-1-teste", pergunta: pergunta() }, { registro: b.registro, destinatarios });
    const gravada = b.linhas.find((e) => e.evento === "abertura");
    assert.deepEqual(gravada.itens[0].opcoes.map((o) => [o.pro, o.contra]), [["sem tela duplicada", "mexe numa tela em uso"], ["tela limpa desde o começo", "duas telas até a troca"]]);
    const lida = await b.registro.ler({ pergunta_id });
    const abertura = lida.eventos.find((e) => e.evento === "abertura");
    assert.equal(abertura.itens[0].opcoes[1].contra, "duas telas até a troca");
  });

  test("o julgamento de tela grava sem os campos", async () => {
    const { pecas } = pecasDuble();
    const b = registroBancoDuble(pecas);
    const tela = { titulo: "o botão some no celular", julgamentoDeTela: true, opcoes: [{ texto: "conserta agora" }, { texto: "vira dívida" }], coordenadas: COORDENADAS_DE_TESTE };
    await abrir({ sessao: "zz-test-sessao", ciclo: "ZZ-1-teste", pergunta: pergunta(tela) }, { registro: b.registro, destinatarios });
    const o = b.linhas.find((e) => e.evento === "abertura").itens[0].opcoes[0];
    assert.equal("pro" in o || "contra" in o, false);
  });
});

describe("a condução leva pró e contra nas opções que monta", () => {
  test("as opções fixas da conferência e da herdeira trazem os dois", () => {
    for (const o of [...opcoesDaConferencia("T9"), ...opcoesDaHerdeira(1)]) {
      assert.equal(typeof o.pro, "string", `${o.id}: pró`);
      assert.equal(typeof o.contra, "string", `${o.id}: contra`);
      assert.ok(o.pro.trim() && o.contra.trim());
    }
  });

  test("a pergunta da condução sem pró e contra nas opções sai recusada pela forma; com eles, passa", () => {
    const so = { sessao: "s1", has_patient_data: false };
    const sem = perguntar({ motivo: "fase-sem-ci", numero: 5, opcoes: [{ id: "esperar", texto: "esperar o CI" }, { id: "seguir", texto: "seguir" }], recomendada: "seguir", recomendacao: "sem CI" });
    assert.throws(() => formaDe(sem, so), /pró e contra obrigatórios/);
    const com = perguntar({ motivo: "fase-sem-ci", numero: 5, opcoes: [{ id: "esperar", texto: "esperar o CI", pro: "prova a fase", contra: "espera" }, { id: "seguir", texto: "seguir", pro: "não espera", contra: "sem prova" }], recomendada: "seguir", recomendacao: "sem CI" });
    const f = formaDe(com, so);
    assert.equal(f.itens[0].opcoes[1].contra, "sem prova");
  });

  test("a conferência do operador monta a forma inteira, com pró e contra", () => {
    const s = perguntar({ motivo: "conferencia-do-operador", numero: 2, opcoes: opcoesDaConferencia("T9") });
    const f = formaDe(s, { sessao: "s1", has_patient_data: false });
    assert.ok(f.itens[0].opcoes.every((o) => o.pro && o.contra));
  });
});
