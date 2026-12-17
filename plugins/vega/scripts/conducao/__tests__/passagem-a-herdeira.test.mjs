/** hotfix passagem-a-herdeira — pedinte = maestra pergunta; a herdeira leva a linha `Coordenadas:`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { textoDaHerdeira } from "../conducao.mjs";
import { decidirMaestra, comNiveis } from "../niveis.mjs";

const trazer = { ramo: "r", passagem: "a".repeat(40), tentativa: 1, nonce: "0".repeat(16) };
const perguntar = (o) => o;

test("A: pedinte igual à maestra pergunta, no lado da condutora e no da maestra", () => {
  const criar = { acao: "criar-condutora", nonce: "1".repeat(16), ciclo: "X-1", head: "h", fase: "F2", texto: "x" };
  const r = comNiveis(criar, { niveis: 3, entrada: { sessaoMaestra: "session_m", maestra: "session_m" }, perguntar });
  assert.equal(r.acao, "perguntar");
  assert.equal(r.motivo, "pedinte-e-maestra");
  const ok = comNiveis(criar, { niveis: 3, entrada: { sessaoMaestra: "session_c", maestra: "session_m" }, perguntar });
  assert.equal(ok.acao, "pedir-herdeira");
  const pedido = { tipo: "herdeira", fase: "F2", nome: "X-1 · F2", modelo: "sonnet", texto: "x", de: "session_m" };
  const m = decidirMaestra({ ciclo: "X-1", sessao: "session_m", criar: pedido, nonce: "3".repeat(16), raiz: "/r", perguntar, linhagem: { depth: 0, limit: 8 }, contexto: { usados: 1, max: 10 } });
  assert.equal(m.motivo, "pedinte-e-maestra");
});

test("B: o texto da herdeira, nos dois arranjos, traz a linha Coordenadas", () => {
  for (const niveis of [2, 3]) {
    const texto = textoDaHerdeira({ ciclo: "X-1", fase: "F2", sessao: "s", nota: "n.md", trazer, niveis });
    assert.match(texto, /^Coordenadas: estrago=desfaz_no_git\/ramo_do_ciclo · etapa=\S+ · quem_decide=\S+ · o_que_toca=harness$/m, `niveis ${niveis}`);
  }
});
