/**
 * andar-retoma.test.mjs — o `andar` retoma pelo log (VEGA-43 T6, AC-VEGA43-2 e AC-VEGA43-3).
 * Pura: o log é um registro de fixture por nonce; o `proximo` devolve a primeira ação ainda não feita.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { TETO_DE_FALHAS_POR_PASSO, andar } from "../andar.mjs";

const SEQUENCIA = [
  { acao: "herdar-autorizacao", nonce: "n1", fase: "F1" },
  { acao: "empurrar-ramo", nonce: "n2", fase: "F1" },
  { acao: "abrir", nonce: "n3", fase: "F1", tarefas: [{ task: "T1", partida: "a" }] },
];

/** Log de fixture: estado por nonce, lido e gravado como o log idempotente da condução. */
const novoLog = () => {
  const estado = new Map();
  const falhas = new Map();
  return {
    estado,
    registro: {
      feito: (n) => estado.get(n) === "feito",
      emitido: (n) => estado.get(n) === "emitido",
      falhas: (n) => falhas.get(n) ?? 0,
      gravar: (n, e) => {
        if (e === "falhou") falhas.set(n, (falhas.get(n) ?? 0) + 1);
        else estado.set(n, e);
      },
    },
  };
};
/** `proximo` derivado do log: a primeira ação da sequência que ainda não saiu do estado. */
const proximoDe = (log) => () => SEQUENCIA.find((a) => !["feito"].includes(log.estado.get(a.nonce))) ?? SEQUENCIA.at(-1);

test("o andar que cai no meio retoma pelo log sem criar a sessão duas vezes", () => {
  const log = novoLog();
  const rodados = [];
  // Queda simulada: o segundo passo derruba o processo depois de o primeiro já estar gravado.
  assert.throws(() =>
    andar({
      proximo: proximoDe(log),
      registro: log.registro,
      executar: (a) => {
        if (a.acao === "empurrar-ramo") throw new Error("queda");
        rodados.push(a.acao);
        return { acao: a.acao };
      },
    }),
  /queda/);
  assert.deepEqual(rodados, ["herdar-autorizacao"]);
  // Retomada: o passo feito não roda de novo; o seguinte roda; o lote sai uma vez.
  const r = andar({ proximo: proximoDe(log), registro: log.registro, executar: (a) => (rodados.push(a.acao), { acao: a.acao }) });
  assert.deepEqual(rodados, ["herdar-autorizacao", "empurrar-ramo"]);
  assert.equal(r.parou, "lote");
  assert.equal(r.chamadas.length, 1);
  // Nova queda depois do lote: a retomada não devolve a criação de novo.
  const de_novo = andar({ proximo: proximoDe(log), registro: log.registro, executar: () => assert.fail("nada a rodar") });
  assert.equal(de_novo.parou, "lote");
  assert.deepEqual(de_novo.chamadas, []);
  assert.equal(de_novo.jaEmitido, true);
  assert.match(de_novo.motivo, /list_sessions/);
  // Caso do passo que falha: para com o passo e o motivo, e não vira "feito".
  const f = novoLog();
  const falha = andar({ proximo: proximoDe(f), registro: f.registro, executar: () => ({ erro: "push-recusado: sem rede" }) });
  assert.equal(falha.parou, "passo-falhou");
  assert.equal(falha.ultima.acao, "herdar-autorizacao");
  assert.match(falha.motivo, /push-recusado/);
  assert.equal(f.registro.feito("n1"), false);
});

test("a falha repetida do mesmo passo para no teto, sem rodar de novo", () => {
  const log = novoLog();
  let execucoes = 0;
  const executar = () => (execucoes++, { erro: "trava-de-git" });
  for (let i = 0; i < TETO_DE_FALHAS_POR_PASSO; i++) assert.equal(andar({ proximo: proximoDe(log), registro: log.registro, executar }).parou, "passo-falhou");
  assert.equal(execucoes, TETO_DE_FALHAS_POR_PASSO);
  const barrado = andar({ proximo: proximoDe(log), registro: log.registro, executar: () => assert.fail("passou do teto") });
  assert.equal(barrado.parou, "passo-falhou");
  assert.match(barrado.motivo, /já falhou 2 vezes/);
});

test("ação aberta com o mesmo nonce (jaAberta) não devolve a criação da sessão", () => {
  const r = andar({ proximo: () => ({ acao: "abrir", nonce: "n9", jaAberta: true, tarefas: [{ task: "T1" }] }), executar: () => assert.fail() });
  assert.equal(r.parou, "lote");
  assert.deepEqual(r.chamadas, []);
  assert.equal(r.jaEmitido, true);
});
