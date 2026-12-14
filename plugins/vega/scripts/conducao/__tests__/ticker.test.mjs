import { test } from "node:test";
import assert from "node:assert/strict";
import { tickerDoCiclo } from "../ticker.mjs";
import { nomeDaCondutora, nomeDaOperaria } from "../regras.mjs";

test("ticker é o id do ciclo sem o slug", () => {
  assert.equal(tickerDoCiclo("LABS-24-porta-e-handoff"), "LABS-24");
  assert.equal(tickerDoCiclo("SEC-2-alcance-de-banco"), "SEC-2");
  assert.equal(tickerDoCiclo("LABS-26"), "LABS-26");
  assert.equal(tickerDoCiclo("C-1"), "C-1");
  assert.equal(tickerDoCiclo("sem-numero"), "sem-numero");
});

test("nomes de sessão levam o ticker, nunca o slug", () => {
  assert.equal(nomeDaCondutora("LABS-24-porta-e-handoff", "F2", 2), "LABS-24 · F2 · h2");
  assert.equal(nomeDaOperaria("SEC-2-alcance-de-banco", "F2", "T31", 1), "SEC-2 · F2 · T31 · t1");
});
