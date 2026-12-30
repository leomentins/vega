/**
 * prosa-modo-novo.test.mjs — os textos da condução e da mescla dizem a regra do modo novo, e o
 * antigo fica dito uma vez (VEGA-38 T36, AC-VEGA38-5/6/12).
 *
 * NOMES DE TESTE SAO CONTRATO: conferidos por `assert-test-names.mjs --file/--name`.
 *
 * destino: portão rápido
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(AQUI, "..", "..", "..");
const RAIZ = path.resolve(PLUGIN, "..", "..", "..");
const CONDUCAO = path.join(PLUGIN, "skills", "conduct");

/** Os textos do projeto só existem na fonte: no consumidor do plugin, ficam de fora. */
const DO_PROJETO = [
  "CLAUDE.md",
  ".claude/skills/close-cycle/SKILL.md",
  ".claude/skills/close-branch/SKILL.md",
  ".claude/skills/write-plan/SKILL.md",
  ".claude/rules/dev-discipline.md",
  ".claude/rules/ramos-fora-de-ciclo.md",
  ".agents/conceito/conducao-na-sistoli.md",
]
  .map((p) => path.join(RAIZ, p))
  .filter((p) => existsSync(p));

const DO_PLUGIN = [
  path.join(CONDUCAO, "SKILL.md"),
  ...readdirSync(path.join(CONDUCAO, "references"))
    .filter((f) => f.endsWith(".md"))
    .map((f) => path.join(CONDUCAO, "references", f)),
  path.join(PLUGIN, "skills", "handoff", "SKILL.md"),
  path.join(PLUGIN, "scripts", "conducao", "contrato-atual.md"),
];

const TEXTOS = [...DO_PLUGIN, ...DO_PROJETO];
const ler = (arquivo) => readFileSync(arquivo, "utf8");
const nome = (arquivo) => path.relative(RAIZ, arquivo);
const queCasam = (re, arquivos = TEXTOS) => arquivos.filter((a) => re.test(ler(a))).map(nome);

test("nenhum texto pede o sim da primeira publicação", () => {
  assert.deepEqual(queCasam(/primeira publicação/i), []);
  // O contrato perdeu a linha do gate em todo verbo, e a exportação pede um sim só.
  assert.deepEqual(queCasam(/pergunta em todo verbo|publicacao-gate` pergunta de novo/i), []);
});

test("a regra da mescla mora em um lugar e os outros apontam", () => {
  const maestra = path.join(CONDUCAO, "references", "maestra.md");
  assert.match(ler(maestra), /merge-rule\.mjs <N>/);
  // A tabela de saídas só existe na casa da regra.
  assert.deepEqual(queCasam(/^\| `avisar` \(10\)/m), [nome(maestra)]);
  assert.deepEqual(queCasam(/(proposta|squash) do ciclo[^.\n]*(pede o sim|é perguntado)/i), []);
  for (const a of DO_PROJETO.filter((p) => /close-cycle|close-branch|dev-discipline/.test(p)))
    assert.match(ler(a), /maestra\.md`? §Mesclagem/, nome(a));
});

test("em ciclo conduzido a exportação se pergunta e se publica na maestra", () => {
  const maestra = ler(path.join(CONDUCAO, "references", "maestra.md"));
  const secao = /^## Peças exportadas\n([\s\S]*?)^## /m.exec(maestra)?.[1] ?? "";
  // A resposta entra no registro antes do `--publicar`, no mesmo turno.
  assert.match(secao, /comando\.mjs responder[\s\S]*--publicar/);
  assert.match(maestra, /`EXPORTAR <sha> /);
  assert.match(ler(path.join(CONDUCAO, "references", "condutora.md")), /`EXPORTAR`/);
  for (const a of DO_PROJETO.filter((p) => p.includes("close-cycle"))) {
    assert.match(ler(a), /`maestra\.md` §Peças exportadas/);
    assert.match(ler(a), /não abrir a pergunta aqui/);
  }
});

test("todo verbo citado existe no script", () => {
  const fonte = ler(path.join(PLUGIN, "scripts", "conducao", "conducao.mjs"));
  const citados = new Map();
  for (const a of TEXTOS) for (const [, v] of ler(a).matchAll(/conducao\.mjs ([a-z][a-z-]+)/g)) citados.set(v, nome(a));
  assert.ok(citados.has("maestra-laco"), "o laço do modo novo não é citado");
  assert.deepEqual([...citados].filter(([v]) => !new RegExp(`["']${v}["']`).test(fonte)), []);
});

test("a passagem entre condutoras só aparece no modo antigo", () => {
  const antigo = path.join(CONDUCAO, "references", "two-modes.md");
  assert.match(ler(antigo), /## Passagem entre condutoras/);
  assert.match(ler(antigo), /## CI devido/);
  // A tabela de ações do contrato lista tudo o que o `proximo` emite, nos dois modos.
  const resto = TEXTOS.filter((a) => a !== antigo && !a.endsWith("contrato-atual.md"));
  const soNoAntigo = /confirmar-passagem|retomar-da-passagem|arquivar-anterior|desmontar-anterior|passar F<n> --nota <arquivo> --entrada|registrar-conserto-ci|entrada\.ciDevido/;
  assert.deepEqual(queCasam(soNoAntigo, resto), []);
});
