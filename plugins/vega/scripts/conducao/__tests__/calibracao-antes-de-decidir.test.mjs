/**
 * calibracao-antes-de-decidir.test.mjs — o `andar` regrava a calibração antes de o `proximo` decidir
 * (VEGA-43 T7, AC-VEGA43-4, D-VEGA43-3). Pura: a regravação e o `proximo` são injetados.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { andar } from "../andar.mjs";

test("a calibração regravada antes de decidir e a falha volta ao agente", () => {
  // 1. A regravação roda antes do primeiro `proximo`.
  const ordem = [];
  const ok = andar({
    calibrar: () => (ordem.push("calibrar"), { ok: true }),
    proximo: () => (ordem.push("proximo"), { acao: "perguntar", nonce: "n1" }),
    executar: () => ({}),
  });
  assert.deepEqual(ordem, ["calibrar", "proximo"]);
  assert.equal(ok.parou, "julgamento");

  // 2. A falha volta ao agente com o motivo, e o `proximo` nem roda.
  let chamouProximo = false;
  const falha = andar({
    calibrar: () => ({ ok: false, motivo: "regravar calibracao: banco fora" }),
    proximo: () => ((chamouProximo = true), { acao: "perguntar", nonce: "n2" }),
    executar: () => ({}),
  });
  assert.equal(falha.parou, "calibracao-falhou");
  assert.match(falha.motivo, /banco fora/);
  assert.equal(chamouProximo, false);

  // 3. Calibrar que lança também vira falha devolvida, nunca exceção.
  const lancou = andar({ calibrar: () => { throw new Error("estourou"); }, proximo: () => ({ acao: "perguntar" }), executar: () => ({}) });
  assert.equal(lancou.parou, "calibracao-falhou");
  assert.match(lancou.motivo, /estourou/);

  // 4. Sem `calibrar` (projeto sem calibração) o andar segue como antes.
  assert.equal(andar({ proximo: () => ({ acao: "perguntar" }), executar: () => ({}) }).parou, "julgamento");
});
