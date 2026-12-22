/**
 * vigia-sem-sinal-de-vida.test.mjs — a vigia não fica cega sem `vida` gravado à mão
 * (VEGA-34 T5, AC-VEGA34-1, D-VEGA34-4 e D-VEGA34-5). Fixtures sintéticas; o relógio é o `agora`.
 *
 * NOMES DE TESTE SAO CONTRATO: conferidos por `assert-test-names.mjs --file/--name`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { BOTOES } from "../botoes.mjs";
import * as logEventos from "../log-eventos.mjs";
import * as vigia from "../vigia.mjs";

const CV = "TESTE-1-sem-vida";
const T0 = Date.parse("2026-12-22T12:00:00.000Z");
const em = (min) => new Date(T0 + min * 60_000).toISOString();
const ev = (saida, min, procedencia = "intencao") => logEventos.linhasDoEvento({ ciclo: CV, ...saida }, { procedencia, quando: em(min) }).linhas;
const pergunta = (min) =>
  ev({ acao: "pergunta", motivo: "task-sensivel", decisao: "d-2222222222222222", destinatario: "operador", textoSha256: "b".repeat(64), fase: "F1", task: "T5", tentativa: 1 }, min);
const vida = (estado, min) => {
  const j = vigia.janelaDoSinal(estado);
  return ev(vigia.sinalDeVida({ ciclo: CV, estado, intervaloMin: j ? j.de : 30, agora: em(min) }), min, "observado");
};

test("pergunta registrada sem sinal de vida avisa o operador", () => {
  const linhas = pergunta(0);
  assert.equal(vigia.ultimaVida(linhas)?.atributos.estado, "pergunta", "a pergunta registrada é a intenção mais nova");
  // Dentro da carência: espera, sem avisar.
  const cedo = vigia.decidir({ linhas, agora: em(1) });
  assert.equal(cedo.situacao, "esperando-operador");
  assert.equal(cedo.avisar, false);
  assert.equal(cedo.motivo, "carencia-da-pergunta");
  // Passada a carência: avisa.
  const tarde = vigia.decidir({ linhas, agora: em(BOTOES.carenciaPerguntaMin + 1) });
  assert.equal(tarde.situacao, "esperando-operador");
  assert.equal(tarde.avisar, true);
  // A pergunta observada (sem intenção), também sem `vida`, avisa pelo mesmo caminho (D-VEGA34-5).
  const observada = ev({ acao: "pergunta", motivo: "task-sensivel", decisao: "d-3333333333333333", textoSha256: "c".repeat(64), fase: "F1" }, 0, "observado");
  const d = vigia.decidir({ linhas: observada, agora: em(BOTOES.carenciaPerguntaMin + 1) });
  assert.equal(d.situacao, "esperando-operador");
  assert.equal(d.avisar, true);
  // Par: o mesmo log sem a pergunta nunca é `desconhecido`.
  const sem = vigia.decidir({ linhas: ev({ acao: "abrir", fase: "F1", task: "T5" }, 0), agora: em(1) });
  assert.equal(sem.situacao, "vivo");
  const semQueda = vigia.decidir({ linhas: ev({ acao: "abrir", fase: "F1", task: "T5" }, 0), agora: em(BOTOES.prazoOperariaEmCursoMin + 1) });
  assert.equal(semQueda.situacao, "queda");
});

test("a intenção mais nova do log vale como sinal de vida dentro do prazo e queda fora dele", () => {
  assert.equal(vigia.estadoDaAcao("abrir"), "operaria");
  assert.equal(vigia.estadoDaAcao("esperar"), "operaria");
  assert.equal(vigia.estadoDaAcao("perguntar"), "pergunta");
  assert.equal(vigia.estadoDaAcao("conferir"), "livre");
  const livre = ev({ acao: "conferir", fase: "F1" }, 0);
  const dentro = vigia.decidir({ linhas: livre, agora: em(BOTOES.prazoCondutoraLivreMin - 1) });
  assert.equal(dentro.situacao, "vivo");
  assert.equal(dentro.estado, "livre");
  const fora = vigia.decidir({ linhas: livre, agora: em(BOTOES.prazoCondutoraLivreMin + 1) });
  assert.equal(fora.situacao, "queda");
  assert.equal(fora.estado, "livre");
  // `perguntar` na intenção abre a espera, sem prazo.
  const perguntou = ev({ acao: "perguntar", motivo: "teto-de-falhas" }, 0);
  assert.equal(vigia.decidir({ linhas: perguntou, agora: em(600) }).situacao, "esperando-operador");
});

test("o vida explícito mais novo vence a intenção mais velha, e o despertador sai dele", () => {
  const linhas = [...ev({ acao: "abrir", fase: "F1", task: "T5" }, 0), ...vida("ci", 10)];
  const v = vigia.ultimaVida(linhas);
  assert.equal(v.atributos.estado, "ci");
  assert.equal(v.implicita, undefined);
  const d = vigia.decidir({ linhas, agora: em(11) });
  assert.equal(d.estado, "ci");
  assert.equal(d.vidaEm, em(10));
  // O id do despertador nunca vem da intenção.
  const comDespertador = [...ev({ acao: "abrir" }, 0), ...ev(vigia.sinalDeVida({ ciclo: CV, estado: "livre", intervaloMin: 30, despertador: "desp-1", agora: em(5) }), 5, "observado"), ...ev({ acao: "abrir" }, 20)];
  assert.equal(vigia.ultimaVida(comDespertador).implicita, true, "a intenção mais nova que o vida vale");
  assert.equal(vigia.despertadorAnterior(comDespertador), "desp-1");
});
