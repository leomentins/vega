/**
 * claude.test.mjs — a porta e o adaptador de host do Claude (VEGA-43 T14, D-VEGA43-8, AC-VEGA43-10).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { hostClaude } from "../claude.mjs";
import { CAMPOS_DO_HOST, VERBOS_DA_PORTA, camposQueDa, conferirEntrada, erradosDoAdaptador, exigirAdaptador } from "../porta.mjs";
import { andar, chamadasDoLote } from "../../andar.mjs";

test("o adaptador do Claude devolve as quatro ações da porta pelas ferramentas de sessão de hoje", () => {
  assert.deepEqual(VERBOS_DA_PORTA, ["abrir", "acompanhar", "avisar", "encerrar"]);
  const abrir = hostClaude.abrir({ acao: "criar-condutora", nonce: "n1", pedido: "texto", pasta: "/p", modelo: "opus", esforco: "high" });
  assert.deepEqual(abrir, { ferramenta: "create_session", acao: "criar-condutora", nonce: "n1", argumento: "texto", pasta: "/p", modelo: "opus", esforco: "high" });
  const acompanhar = hostClaude.acompanhar({ id: "session_a" });
  assert.equal(acompanhar.ferramenta, "list_events");
  assert.equal(acompanhar.argumento.session_id, "session_a");
  assert.equal(hostClaude.avisar({ acao: "cutucar", nonce: "n2", id: "session_a", mensagem: "oi" }).ferramenta, "send_message");
  assert.equal(hostClaude.encerrar({ acao: "arquivar", nonce: "n3", id: "session_a" }).ferramenta, "archive_session");
});

test("o adaptador do Claude dá os cinco campos da entrada do proximo", () => {
  assert.deepEqual(hostClaude.naoDa, []);
  assert.deepEqual(camposQueDa(hostClaude), [...CAMPOS_DO_HOST]);
  assert.equal(CAMPOS_DO_HOST.length, 5);
  assert.deepEqual(erradosDoAdaptador(hostClaude), []);
});

test("a porta recusa adaptador sem verbo ou com campo fora da lista, e acusa campo que o host disse não dar", () => {
  assert.match(erradosDoAdaptador({ nome: "x", naoDa: [], abrir() {} }).join(";"), /acompanhar/);
  assert.match(erradosDoAdaptador({ ...hostClaude, naoDa: ["proposta"] }).join(";"), /fora da porta: proposta/);
  assert.throws(() => exigirAdaptador({}), /inválido/);
  const semLinhagem = { ...hostClaude, naoDa: ["linhagem"] };
  assert.deepEqual(conferirEntrada(semLinhagem, { linhagem: { depth: 1, limit: 3 } }), { ok: false, indevidos: ["linhagem"] });
  assert.equal(conferirEntrada(semLinhagem, { inscrita: true }).ok, true);
});

test("o andar fala com o host só pela porta: o lote sai do adaptador injetado", () => {
  const visto = [];
  const falso = { ...hostClaude, nome: "falso", abrir: (p) => (visto.push(p), { ferramenta: "x", argumento: p.pedido }) };
  const r = andar({ proximo: () => ({ acao: "criar-condutora", nonce: "n9", texto: "t" }), executar: () => ({}), host: falso });
  assert.equal(r.parou, "lote");
  assert.deepEqual(r.chamadas, [{ ferramenta: "x", argumento: "t" }]);
  assert.equal(visto[0].nonce, "n9");
  assert.deepEqual(chamadasDoLote({ acao: "arquivar", nonce: "n", sessao: "s" }).map((c) => c.ferramenta), ["archive_session"]);
});
