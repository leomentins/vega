/** hotfix fechamento-pedinte-e-maestra — o fechamento em 3 níveis nunca nomeia a maestra como a condutora a arquivar. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { decidirMaestra, comNiveis } from "../niveis.mjs";

const perguntar = (o) => o;
const fechar = { acao: "fechar-ciclo", nonce: "1".repeat(16), ciclo: "X-1", head: "h", texto: "t", criar: { acao: "criar-condutora", nonce: "1".repeat(16), ciclo: "X-1", head: "h", fase: "fechamento", sessaoLimpa: true, texto: "arquive a condutora anterior session_c" } };

test("3 níveis: fechamento com sessaoMaestra = a maestra pergunta, nos dois lados", () => {
  const r = comNiveis(fechar, { niveis: 3, entrada: { sessaoMaestra: "session_m", maestra: "session_m" }, perguntar });
  assert.equal(r.acao, "perguntar");
  assert.equal(r.motivo, "pedinte-e-maestra");
  const ok = comNiveis(fechar, { niveis: 3, entrada: { sessaoMaestra: "session_c", maestra: "session_m" }, perguntar });
  assert.equal(ok.acao, "fechar-ciclo");
  assert.equal(ok.criar.acao, "pedir-herdeira");
  assert.equal(ok.criar.de, "session_c");
  const pedido = { tipo: "fechamento", fase: "fechamento", nome: "n", modelo: "sonnet", texto: "x", de: "session_m" };
  const m = decidirMaestra({ ciclo: "X-1", sessao: "session_m", criar: pedido, nonce: "3".repeat(16), raiz: "/r", perguntar, linhagem: { depth: 0, limit: 8 }, contexto: { usados: 1, max: 10 } });
  assert.equal(m.motivo, "pedinte-e-maestra");
});

test("controle: 2 níveis não muda", () => {
  const r = comNiveis(fechar, { niveis: 2, entrada: { sessaoMaestra: "session_m" }, perguntar });
  assert.equal(r.acao, "fechar-ciclo");
  assert.equal(r.criar.acao, "criar-condutora");
});
