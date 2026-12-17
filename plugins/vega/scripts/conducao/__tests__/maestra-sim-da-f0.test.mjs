/**
 * maestra-sim-da-f0.test.mjs — hotfix conducao-atrm64-seis-defeitos, débito
 * ae-atrm64-autorizar-ciclo-nao-aceita-sim-do-ramo-novo. Teste de texto sobre `maestra.md`.
 *
 * O `autorizar-ciclo F0 --pergunta` só aceita a pergunta de ponteiro `autorizar-ciclo:F0`, de um
 * item, cuja resposta escolhe a letra que autoriza (`exigirPerguntaDoAutorizar`, consentimento.mjs).
 * A pergunta da mesclagem do planejamento tem outro ponteiro: o roteiro que prometia que o sim dela
 * valia como o sim da F0 fazia a maestra repassar a resposta errada (ATRM-64, 16/12/2026: `a-confirmar`,
 * `resposta-ausente`, `pergunta-de-outra-fase`). O roteiro diz o que o verbo faz.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REFS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "skills", "conducao", "references");
const maestra = readFileSync(path.join(REFS, "maestra.md"), "utf8");

function secao(texto, titulo) {
  const i = texto.indexOf(`## ${titulo}`);
  assert.ok(i >= 0, `seção "${titulo}" ausente`);
  const fim = texto.indexOf("\n## ", i + 1);
  return texto.slice(i, fim < 0 ? undefined : fim);
}

test("§Começo não promete que o sim da mesclagem vale como o sim da F0", () => {
  const s = secao(maestra, "Começo");
  assert.doesNotMatch(s, /sim do operador ao ramo novo é o sim do ciclo/);
  assert.doesNotMatch(s, /nenhuma pergunta a mais/);
});

test("§Começo manda a pergunta da F0 pelo caminho de toda pergunta e proíbe o repasse da resposta da mesclagem", () => {
  const s = secao(maestra, "Começo");
  assert.match(s, /autorizar-ciclo F0/);
  assert.match(s, /autorizar-ciclo:F0/);
  assert.match(s, /§A pergunta/);
  assert.match(s, /nunca a repassa/);
});
