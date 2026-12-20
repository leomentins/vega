/**
 * seguir-em-toda-espera.test.mjs — VEGA-42 T12 (AC-VEGA42-3): a pergunta de QUALQUER motivo da
 * task, fora integridade do trazer e publicação, segura só as tasks que dependem dela; a task cujo
 * item já foi respondido segue; o motivo novo herda o prazo da espera (a pausa da tentativa).
 *
 * Antes, só `conferencia-do-operador`, `pergunta-da-filha` e `task-sensivel` seguiam (hotfix
 * conducao-pergunta-aberta-nao-trava); `terceira-falha`, `teto-de-falhas`, `prazo-vencido`,
 * `filha-esperando-clique` e os outros paravam a fase inteira.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { comPerguntasAbertas, decidir, perguntaQueEspera, problemasDaEntrada, PERGUNTAS_QUE_NAO_SEGUEM } from "../conducao.mjs";

const item = (task, motivo, extra = {}) => ({ task, tentativa: 2, motivo, abertaEm: "2026-12-19T10:00:00Z", ...extra });

/** As regras de mentira: a T1 pergunta com o motivo; parada a T1, a T2 independente abre. */
const regrasDaT1 = (motivo) => (emEspera) =>
  emEspera.has("T1") ? { acao: "abrir", task: "T2", tentativa: 1 } : { acao: "perguntar", motivo, task: "T1", tentativa: 2 };

test("pergunta de qualquer motivo da task segura so as tasks que dependem dela", () => {
  for (const motivo of ["terceira-falha", "teto-de-falhas", "prazo-vencido", "filha-esperando-clique", "teto-de-falhas-ambiente", "trazida-sem-conferencia"]) {
    const d = comPerguntasAbertas(regrasDaT1(motivo), [item("T1", motivo)]);
    assert.equal(d.acao, "abrir", `${motivo}: ${JSON.stringify(d)}`);
    assert.equal(d.task, "T2", motivo);
    assert.deepEqual(d.perguntasAbertas, [{ task: "T1", tentativa: 2, motivo }], motivo);
  }
  // Sem outra coisa a fazer, a mesma pergunta volta (nunca `sem-saida`).
  const so = comPerguntasAbertas(() => ({ acao: "perguntar", motivo: "terceira-falha", task: "T1", tentativa: 2 }), [item("T1", "terceira-falha")]);
  assert.equal(so.motivo, "terceira-falha");
  assert.equal(so.task, "T1");
});

test("integridade e publicacao nao seguem: a pergunta fica como veio", () => {
  for (const motivo of ["plano-divergente", "faixa-com-merge", "canonico-do-ciclo", "caminho-clinico-fora-dos-outputs", "link-simbolico", "publicacao", "publicacao-pendente", "publicacao-do-ciclo", "publicacao-recusada"]) {
    assert.ok(PERGUNTAS_QUE_NAO_SEGUEM.includes(motivo), motivo);
    assert.equal(perguntaQueEspera(motivo), false, motivo);
    const d = comPerguntasAbertas(regrasDaT1(motivo), [item("T1", motivo)]);
    assert.equal(d.acao, "perguntar", `${motivo}: ${JSON.stringify(d)}`);
    assert.equal(d.perguntasAbertas, undefined, motivo);
  }
  // Pergunta de fase (sem task `T<k>`) também não congela.
  const fase = comPerguntasAbertas(() => ({ acao: "perguntar", motivo: "ci-vermelho", task: "F1" }), []);
  assert.equal(fase.motivo, "ci-vermelho");
});

test("resposta parcial solta a task cujo item ja tem resposta", () => {
  // A pergunta de sim próprio lista T1 e T2; o operador já respondeu a T1, falta a T2.
  const regras = (emEspera) =>
    emEspera.has("T2")
      ? { acao: "abrir", task: "T1", tentativa: 1 }
      : { acao: "perguntar", motivo: "task-sensivel", task: "T1", tentativa: 1, tasks: [{ task: "T1" }, { task: "T2" }] };
  const abertas = [
    item("T1", "task-sensivel", { tentativa: 1, respondidaEm: "2026-12-19T11:00:00Z" }),
    item("T2", "task-sensivel", { tentativa: 1 }),
  ];
  const d = comPerguntasAbertas(regras, abertas);
  assert.equal(d.acao, "abrir", JSON.stringify(d));
  assert.equal(d.task, "T1");
  assert.deepEqual(d.perguntasAbertas, [{ task: "T2", tentativa: 1, motivo: "task-sensivel" }]);
});

// ── o prazo da espera vale para o motivo novo ────────────────────────────────────────

function emVooHaTresHoras(perguntasAbertas, aviso = undefined) {
  const t1 = { id: "T1", fase: "F1", deps: [], outputs: ["src/t1.mjs"], estacao: "servidor", prazoMin: 120, publicacao: [], protegida: [], classe: "comum" };
  const plano = { fases: [{ id: "F1", tasks: ["T1"], modelo: "sonnet" }], porId: new Map([["T1", t1]]), largura: 1 };
  const abertaEm = Date.parse("2026-12-19T01:00:00Z") / 1000;
  return decidir({
    ciclo: "TESTE-12-seguir",
    head: "a".repeat(40),
    plano,
    planoBlob: "b".repeat(40),
    autorizacoes: [{ fase: "F1", sha: "c".repeat(40) }],
    estado: {
      feitas: new Set(),
      recusadas: new Set(),
      emVoo: new Map([["T1", { task: "T1", tentativa: 1, nonce: "n1", ref: "refs/conducao/x/T1/1", abertaEm }]]),
      falhas: new Map(),
      falhasAmbiente: new Map(),
      maxTent: new Map([["T1", 1]]),
      trazidas: new Map(),
      decididos: new Set(),
    },
    entrada: { filhas: [{ sessao: "s1", task: "T1", tentativa: 1, nonce: "n1", estado: "RUNNING", ...(aviso ? { aviso } : {}) }], perguntasAbertas },
    agora: Date.parse("2026-12-19T04:00:00Z") / 1000,
  });
}

test("motivo novo herda o prazo da espera", () => {
  assert.equal(emVooHaTresHoras(undefined).motivo, "prazo-vencido");
  // Pergunta de motivo novo ficou 90 min com o operador e foi respondida: 180 − 90 = 90 < 120 ⇒ segue esperando.
  const respondida = [{ task: "T1", tentativa: 1, motivo: "filha-esperando-clique", abertaEm: "2026-12-19T01:30:00Z", respondidaEm: "2026-12-19T03:00:00Z" }];
  const r = emVooHaTresHoras(respondida);
  assert.equal(r.acao, "esperar", JSON.stringify(r));
  // A entrada aceita o motivo novo e recusa o de integridade.
  assert.deepEqual(problemasDaEntrada({ perguntasAbertas: respondida }).filter((p) => /motivo/.test(p)), []);
  const recusado = problemasDaEntrada({ perguntasAbertas: [{ ...respondida[0], motivo: "plano-divergente" }] });
  assert.ok(recusado.some((p) => /motivo/.test(p)), JSON.stringify(recusado));
});
