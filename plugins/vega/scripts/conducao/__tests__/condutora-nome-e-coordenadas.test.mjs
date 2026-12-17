/** hotfix condutora-nome-e-coordenadas — nome `plano` e a linha `Coordenadas:` no texto da condutora. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { nomeDaCondutora } from "../regras.mjs";
import { textoDaProximaSessao } from "../conducao.mjs";

test("a condutora de planejamento se chama `plano`, não `planejamento`", () => {
  assert.equal(nomeDaCondutora("VEGA-41-regua", "planejamento"), "VEGA-41 · plano");
  assert.equal(nomeDaCondutora("VEGA-41-regua", "F2"), "VEGA-41 · F2");
  assert.equal(nomeDaCondutora("VEGA-41-regua", "fechamento", 2), "VEGA-41 · fechamento · h2");
});

test("o texto da condutora de toda fase traz a linha de coordenadas", () => {
  for (const fase of ["planejamento", "F1", "fechamento"]) {
    const texto = textoDaProximaSessao({ ciclo: "VEGA-41-regua", fase, repo: "/x", sessao: null });
    assert.match(texto, /^Coordenadas: estrago=desfaz_no_git\/ramo_do_ciclo · etapa=\S+ · quem_decide=engenharia\/operador_da_sessao · o_que_toca=harness$/m, fase);
  }
  assert.match(textoDaProximaSessao({ ciclo: "V-1-a", fase: "planejamento", repo: "/x" }), /etapa=planejamento\/write_plan/);
});
