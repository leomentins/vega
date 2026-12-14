// Toda pergunta nasce com as coordenadas, e o registro as guarda (VEGA-39 T4, AC-VEGA39-2, D-VEGA39-5).
// A forma exige as quatro coordenadas em cada item na versão 3 do esquema e segue lendo a 1 e a 2;
// a pergunta da condução nasce com as coordenadas do motivo dela. Só imports de dentro do corpo
// (VEGA-39 T27): o comando sobre o registro do banco (a lib real do estado da Sistoli) mora em
// `.vega/__tests__/coordenadas-na-sistoli.test.mjs`.
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { ESQUEMA_VERSAO, ESQUEMAS_ACEITOS, criarPergunta, validar } from "../forma.mjs";
import { coordenadasDoMotivo, formaDe, perguntar, ponteiroDa } from "../../conducao/pergunta.mjs";

const COORDENADAS = Object.freeze({ estrago: "desfaz_no_git/ramo_do_ciclo", etapa: "execucao/task", quem_decide: "engenharia", o_que_toca: "harness" });
/** Espécie própria de projeto, como o adaptador da Sistoli declara (`ESPECIES_DA_SISTOLI`). */
const ESPECIES = Object.freeze({ o_que_toca: { tela: ["C4", "C12"] } });

function itemDe({ coordenadas = COORDENADAS } = {}) {
  return {
    titulo: "a tela de repasse que o plano manda criar ja existe",
    opcoes: [{ texto: "evoluir a tela existente", pro: "ganho", contra: "custo" }, { texto: "criar a nova e aposentar a velha", pro: "ganho", contra: "custo" }],
    recomendada: "a",
    motivo: "mesmo resultado, sem tela duplicada",
    ...(coordenadas ? { coordenadas } : {}),
  };
}

function perguntaDe({ coordenadas = COORDENADAS, versao, numero = 3 } = {}) {
  return {
    sessao: "zz-test-sessao",
    numero,
    assunto: "tela de repasse",
    papel: "operador",
    has_patient_data: false,
    ...(versao !== undefined ? { versao } : {}),
    itens: [itemDe({ coordenadas })],
  };
}

describe("a forma exige as coordenadas na versão nova e segue lendo as antigas", () => {
  test("o esquema subiu e as versões antigas seguem aceitas", () => {
    assert.equal(ESQUEMA_VERSAO, 3);
    assert.deepEqual([...ESQUEMAS_ACEITOS], [1, 2, 3]);
  });

  test("pergunta sem coordenadas sai recusada", () => {
    assert.match(String(validar(perguntaDe({ coordenadas: null }))), /itens\[0\]\.coordenadas: obrigatória/);
  });

  test("a com as quatro coordenadas passa e as guarda no item", () => {
    const p = criarPergunta(perguntaDe());
    assert.equal(p.versao, 3);
    assert.deepEqual({ ...p.itens[0].coordenadas }, COORDENADAS);
  });

  test("coordenada faltando, gênero inexistente e espécie fora do gênero são recusados", () => {
    const { o_que_toca: _o, ...semUma } = COORDENADAS;
    assert.match(String(validar(perguntaDe({ coordenadas: semUma }))), /o_que_toca: coordenada faltando/);
    assert.match(String(validar(perguntaDe({ coordenadas: { ...COORDENADAS, estrago: "talvez" } }))), /estrago: gênero inexistente/);
    assert.match(String(validar(perguntaDe({ coordenadas: { ...COORDENADAS, etapa: "execucao/brainstorm" } }))), /etapa: espécie "brainstorm" fora do gênero execucao/);
    assert.match(String(validar(perguntaDe({ coordenadas: { ...COORDENADAS, sobra: "x" } }))), /coordenada inexistente/);
  });

  test("a espécie própria do projeto só vale com as espécies que o adaptador declara", () => {
    const comC4 = perguntaDe({ coordenadas: { ...COORDENADAS, o_que_toca: "tela/C4" } });
    assert.match(String(validar(comC4)), /espécie "C4" fora do gênero tela/);
    assert.equal(validar(comC4, { especies: ESPECIES }), true);
  });

  test("a leitura segue aceitando a versão 1 e a 2 sem coordenadas", () => {
    for (const versao of [1, 2]) {
      const p = criarPergunta(perguntaDe({ coordenadas: null, versao }));
      assert.equal(p.versao, versao);
      assert.equal(p.itens[0].coordenadas, null);
    }
  });

  test("o id da versão 3 é o da 2: a mesma pergunta reaberta depois da troca de esquema mantém o id", () => {
    const v2 = criarPergunta(perguntaDe({ coordenadas: null, versao: 2 }));
    const v3 = criarPergunta(perguntaDe());
    assert.equal(v3.id, v2.id);
  });
});

describe("a pergunta da condução nasce com as coordenadas do motivo", () => {
  test("todo motivo ganha as quatro; o caminho clínico é do médico; a publicação não volta", () => {
    assert.deepEqual(Object.keys(coordenadasDoMotivo("verificacao-vermelha")).sort(), ["estrago", "etapa", "o_que_toca", "quem_decide"]);
    assert.equal(coordenadasDoMotivo("caminho-clinico-fora-dos-outputs").estrago, "do_medico/caminho_clinico");
    assert.equal(coordenadasDoMotivo("caminho-clinico-fora-dos-outputs").quem_decide, "medico");
    assert.equal(coordenadasDoMotivo("publicacao-recusada").estrago, "nao_volta/publicacao");
    // O que sempre sobe ao operador e não tem linha própria leva a alçada de arquitetura.
    assert.equal(coordenadasDoMotivo("alcance-dos-hooks").quem_decide, "engenharia/alcada_de_arquitetura");
    assert.equal(coordenadasDoMotivo("verificacao-vermelha").quem_decide, "engenharia/operador_da_sessao");
    // No empate de estrago, a alçada mais alta vence, em qualquer ordem do `a+b`.
    assert.equal(coordenadasDoMotivo("ci-vermelho+alcance-dos-hooks").quem_decide, "engenharia/alcada_de_arquitetura");
    assert.equal(coordenadasDoMotivo("alcance-dos-hooks+ci-vermelho").quem_decide, "engenharia/alcada_de_arquitetura");
    // A parada que junta motivos leva o pior estrago entre eles.
    assert.equal(coordenadasDoMotivo("ci-vermelho+caminho-clinico-fora-dos-outputs").estrago, "do_medico/caminho_clinico");
  });

  test("a pergunta de motivo `conducao:` leva as coordenadas do motivo à forma", () => {
    const saida = perguntar({ motivo: "verificacao-vermelha", ciclo: "ZZ-1-teste", fase: "F1", task: "T4", numero: 7, opcoes: [{ id: "reabrir", texto: "reabrir a tentativa", pro: "ganho", contra: "custo" }, { id: "parar", texto: "parar o ciclo", pro: "ganho", contra: "custo" }], recomendada: "reabrir", recomendacao: "a falha e da task" });
    assert.deepEqual(saida.coordenadas, coordenadasDoMotivo("verificacao-vermelha"));
    const ponteiro = ponteiroDa(saida);
    assert.match(ponteiro, /^conducao:verificacao-vermelha:d-[0-9a-f]{16}$/);
    const forma = formaDe(saida, { sessao: "zz-test-sessao", has_patient_data: false });
    assert.deepEqual({ ...forma.itens[0].coordenadas }, saida.coordenadas);
  });

  test("coordenadas dadas pelo chamador valem e se conferem", () => {
    const dadas = { estrago: "nao_volta/mensagem_externa", etapa: "execucao", quem_decide: "engenharia", o_que_toca: "harness" };
    assert.deepEqual(perguntar({ motivo: "canal-indisponivel", ciclo: "ZZ-1-teste", coordenadas: dadas }).coordenadas, dadas);
    assert.throws(() => perguntar({ motivo: "canal-indisponivel", ciclo: "ZZ-1-teste", coordenadas: { ...dadas, etapa: "nenhuma" } }), /coordenadas/);
  });
});
