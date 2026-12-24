// pergunta-de-qualquer-agente.test.mjs — VEGA-43 T13 (AC-VEGA43-7, AC-VEGA43-16; D-VEGA43-5, D-VEGA43-16).
// A pergunta por verbo vale para qualquer agente: `abrir` devolve na hora, `--esperar` tem o teto
// medido em T2, a primeira resposta provada vale (a repetida não muda nada, a diferente é recusada
// com o motivo), a sem prova não conta como a primeira, e a falta de prova para só a publicação e a
// task sensível. A pergunta da troca de modelo abre pelo `comando.mjs`.
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { abrir, esperarResposta, julgarFrenteAProvada, minutosDaEspera, responder, TETO_DA_ESPERA_MIN } from "../comando.mjs";
import { tabelaPadrao } from "../destinatarios.mjs";
import { efeitoSemProva, hostProva, PROVA_DO_HOST, quemProva } from "../prova.mjs";
import { abrirDaTrocaDeModelo } from "../../conducao/regras.mjs";
import { COORDENADAS_DE_TESTE, pecasDuble, registroBancoDuble } from "./dubles.mjs";

const destinatarios = tabelaPadrao();

function banco() {
  const { pecas } = pecasDuble();
  return registroBancoDuble(pecas);
}

function perguntaDe({ numero = 6 } = {}) {
  return {
    sessao: "zz-test-sessao",
    ciclo: "ZZ-1-teste",
    pergunta: {
      sessao: "zz-test-sessao",
      numero,
      assunto: "tela de repasse",
      papel: "operador",
      has_patient_data: false,
      itens: [
        {
          titulo: `decisao ${numero}`,
          contexto: "o plano pede tela nova; o app ja tem uma",
          opcoes: [
            { texto: "evoluir a existente", pro: "ganho", contra: "custo" },
            { texto: "criar a nova", pro: "ganho", contra: "custo" },
          ],
          recomendada: "a",
          motivo: "sem tela duplicada",
          coordenadas: COORDENADAS_DE_TESTE,
        },
      ],
    },
  };
}

/** A autoria que o gancho grava quando a resposta do operador se prova no app do host. */
function autoria(resposta, { literal, host } = {}) {
  return { ...resposta, evento: "autoria", origem_resposta: "digitado", prova: "transcript:/t.jsonl#u-1", resposta_literal: literal, ...(host ? { host } : {}) };
}

describe("a prova por host", () => {
  test("o Claude prova pelo transcript; o Orca pela marca typedBy; o Antigravity sozinho nunca", () => {
    assert.equal(hostProva("claude"), true);
    assert.equal(quemProva("claude"), "transcript");
    assert.equal(hostProva(), true, "sem host vale o Claude");
    assert.equal(hostProva("orca"), true);
    assert.equal(PROVA_DO_HOST.orca.por, "typedBy");
    assert.equal(hostProva("antigravity"), false);
    assert.equal(quemProva("antigravity"), null);
    assert.equal(hostProva("host-que-nao-existe"), false);
  });

  test("sem prova a publicação e a task sensível param; a task comum segue; com prova nada para", () => {
    assert.equal(efeitoSemProva({ host: "antigravity", classe: "comum" }), "segue");
    assert.equal(efeitoSemProva({ host: "antigravity", classe: "fechamento" }), "segue");
    assert.equal(efeitoSemProva({ host: "antigravity", classe: "sensivel" }), "para");
    assert.equal(efeitoSemProva({ host: "orca", classe: "comum", publicacao: true }), "segue");
    assert.equal(efeitoSemProva({ host: "claude", classe: "sensivel", publicacao: true }), "segue");
  });
});

describe("a primeira resposta provada vale", () => {
  test("a primeira resposta provada vale e a diferente depois dela é recusada", async () => {
    const b = banco();
    const { pergunta_id } = await abrir(perguntaDe(), { registro: b.registro, destinatarios });
    await responder({ pergunta_id, literal: "D6b" }, { registro: b.registro });
    const resposta = (await b.registro.ler({ pergunta_id })).eventos.find((e) => e.evento === "resposta");
    b.linhas.push(autoria(resposta, { literal: "D6a" }));
    const semProva = () => ({ origem: "agente" });

    // a repetida não muda nada
    const repetida = await responder({ pergunta_id, literal: "D6a" }, { registro: b.registro, origemFn: semProva });
    assert.equal(repetida.cede, "resposta-provada-ja-gravada");
    assert.equal(b.linhas.filter((l) => l.evento === "resposta").length, 1);

    // a diferente é recusada com o motivo, e nada se grava
    const antes = b.linhas.length;
    await assert.rejects(responder({ pergunta_id, literal: "D6b" }, { registro: b.registro, origemFn: semProva }), /resposta-provada-diferente: a primeira resposta provada \(D6a\) vale/);
    assert.equal(b.linhas.length, antes);
  });

  test("a diferente é recusada também quando só a autoria provada existe (a resposta ainda não foi gravada)", async () => {
    const b = banco();
    const { pergunta_id } = await abrir(perguntaDe(), { registro: b.registro, destinatarios });
    b.linhas.push({ evento: "autoria", pergunta_id, sessao: "zz-test-sessao", carimbo: new Date().toISOString(), origem_resposta: "digitado", resposta_literal: "D6a", prova: "transcript:/t.jsonl#u-1" });
    await assert.rejects(responder({ pergunta_id, literal: "D6b" }, { registro: b.registro }), /resposta-provada-diferente/);
    const igual = await responder({ pergunta_id, literal: "D6a" }, { registro: b.registro });
    assert.equal(igual.gravados, 1, "a mesma letra da provada grava");
  });

  test("a resposta sem prova do host não conta como a primeira", async () => {
    const eventos = [{ evento: "autoria", pergunta_id: "p-1", origem_resposta: "digitado", resposta_literal: "D6a", host: "antigravity" }];
    assert.deepEqual(julgarFrenteAProvada("p-1", eventos, [{ numero: 6, letra: "b" }]), { veredito: "livre", motivo: null });
    const doClaude = [{ ...eventos[0], host: "claude" }];
    assert.equal(julgarFrenteAProvada("p-1", doClaude, [{ numero: 6, letra: "b" }]).veredito, "diferente");
    assert.equal(julgarFrenteAProvada("p-1", doClaude, [{ numero: 6, letra: "a" }]).veredito, "repetida");
    const repasse = [{ ...eventos[0], host: "claude", origem_resposta: "repasse-hub" }];
    assert.equal(julgarFrenteAProvada("p-1", repasse, [{ numero: 6, letra: "b" }]).veredito, "livre", "repasse não prova");
  });
});

describe("abrir devolve na hora; --esperar tem o teto de T2", () => {
  test("o teto é o p99 da operária medido em T2 e recusa o que passa dele", () => {
    assert.equal(TETO_DA_ESPERA_MIN, 493);
    assert.equal(minutosDaEspera("30"), 30);
    assert.equal(minutosDaEspera(String(TETO_DA_ESPERA_MIN)), TETO_DA_ESPERA_MIN);
    assert.throws(() => minutosDaEspera(String(TETO_DA_ESPERA_MIN + 1)), /acima do teto de 493 min/);
    assert.throws(() => minutosDaEspera("0"), /inteiro de minutos/);
    assert.throws(() => minutosDaEspera("abc"), /inteiro de minutos/);
  });

  test("abrir não espera; a espera opcional devolve a resposta ou desiste no prazo", async () => {
    const b = banco();
    const aberta = await abrir(perguntaDe(), { registro: b.registro, destinatarios });
    assert.ok(aberta.pergunta_id, "abrir devolve o id na hora, sem resposta");

    let agora = 0;
    const dormir = async (ms) => {
      agora += ms;
    };
    const sem = await esperarResposta(aberta.pergunta_id, { registro: b.registro, minutos: 1, passoMs: 20000, dormir, agora: () => agora });
    assert.equal(sem.respondida, false);
    assert.ok(agora >= 60000, "esperou o prazo pedido");

    await responder({ pergunta_id: aberta.pergunta_id, literal: "D6a" }, { registro: b.registro });
    const com = await esperarResposta(aberta.pergunta_id, { registro: b.registro, minutos: 1, dormir, agora: () => agora });
    assert.equal(com.respondida, true);
  });
});

describe("a pergunta da troca de modelo abre pelo comando", () => {
  test("a entrada que a regra monta passa pela forma do `abrir` com o número da sessão", async () => {
    const p = {
      classe: "C5",
      host: "claude",
      modelo: "sonnet",
      esforco: "high",
      coordenadas: { ...COORDENADAS_DE_TESTE, quem_decide: "engenharia/operador_da_sessao" },
      texto: "A classe C5 falhou na primeira tentativa no topo do esforço (high) de sonnet no host claude: 4 falha(s) em 4 task(s). Trocar o modelo da classe?",
    };
    const pedido = abrirDaTrocaDeModelo(p);
    assert.match(pedido.verbo, /pergunta\/comando\.mjs abrir/);
    assert.deepEqual(pedido.falta, ["pergunta.numero"]);
    const b = banco();
    const r = await abrir({ sessao: "zz-test-sessao", ciclo: "ZZ-1-teste", pergunta: { ...pedido.entrada.pergunta, numero: 9 } }, { registro: b.registro, destinatarios });
    assert.match(r.pergunta_id, /^p-[0-9a-f]{16}$/);
    assert.match(r.texto, /Trocar o modelo da classe C5/);
  });
});
