/**
 * maestra-anota-o-sim.test.mjs — VEGA-39 T16: a maestra anota o sim na hora, com a frase do
 * operador, e mostra o alcance antes de gravar. Teste de texto sobre `maestra.md` e `contrato.md`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REFS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "skills", "conducao", "references");
const maestra = readFileSync(path.join(REFS, "maestra.md"), "utf8");
const contrato = readFileSync(path.join(REFS, "contrato.md"), "utf8");

function secao(texto, titulo) {
  const i = texto.indexOf(`## ${titulo}`);
  assert.ok(i >= 0, `seção "${titulo}" ausente`);
  const fim = texto.indexOf("\n## ", i + 1);
  return texto.slice(i, fim < 0 ? undefined : fim);
}

test("maestra.md tem a seção do sim aprendido", () => {
  const s = secao(maestra, "O sim aprendido");
  assert.match(s, /\*\*Reconhecer a fala\./);
  assert.match(s, /\*\*Mostrar antes de gravar/);
});

test("a seção cita os três verbos: anotar, listar e revogar", () => {
  const s = secao(maestra, "O sim aprendido");
  for (const v of ["sim anotar", "sim listar", "sim revogar"]) assert.ok(s.includes(`estado.mjs ${v}`), v);
});

test("a anotação exige a pergunta registrada e respondida (D-VEGA39-10)", () => {
  const s = secao(maestra, "O sim aprendido");
  assert.match(s, /comando\.mjs abrir/);
  assert.match(s, /--pergunta <p-…>/);
  assert.match(s, /D-VEGA39-10/);
  assert.match(s, /`agente` e `repasse-hub` não valem/);
});

test("as duas exclusões: o que não volta só pelo nome e o que é do médico nunca", () => {
  const s = secao(maestra, "O sim aprendido");
  assert.match(s, /\*\*O que não volta só pelo nome\./);
  assert.match(s, /\*\*O que é do médico, nunca\./);
  assert.match(s, /--nome/);
});

test("contrato.md cita o verbo na linha da maestra", () => {
  const linha = contrato.split("\n").find((l) => l.startsWith("- **Maestra"));
  assert.ok(linha, "linha da maestra ausente");
  assert.match(linha, /estado\.mjs sim anotar/);
});
