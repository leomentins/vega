// .claude/skills/vega/motor/__tests__/motor-pela-declaracao.test.mjs
//
// O motor lê da declaração do projeto (HN-29 T42): o `auto-bump-updated` tira a raiz do grafo de
// `raiz_do_grafo`. O `git-guard` deixou de ler `saidas_geradas` em 24/12/2026 (o descarte na
// árvore própria passa sempre); o campo segue da condução.
// Com a declaração do projeto, decidem por ela; sem declaração, a regra comum; declaração
// presente e quebrada, erro visível. Toda declaração aqui é montada num diretório temporário:
// o corpo passa fora da Sistoli (D-HN29-31), e o que se prova sobre a declaração da Sistoli
// mora no lado da fonte, em `.vega/__tests__/declaracao-da-fonte.test.mjs`.
//
// A raiz do projeto é o `CLAUDE_PROJECT_DIR` ou, sem ele, a árvore onde o motor mora
// (D-HN29-22a). Cada caso aqui fixa a variável, ou a apaga, de propósito.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { raizDoGrafo } from "../../scripts/vega/declaracao.mjs";
import { pastaTemporaria } from "../../scripts/testes/pasta-temporaria.mjs";

const MOTOR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BUMP = path.join(MOTOR, "auto-bump-updated.js");

const TYPES = "packages/shared/src/supabase/types.ts";
const NEXT_ENV = "apps/sistoli-os/next-env.d.ts";
const HOJE = new Date().toISOString().slice(0, 10);

const MINIMA = { esquema: 1, papel: "fonte", decisoes: { destino: "git", arquivo: ".vega/decisoes.jsonl" }, listas: { corpo: "a.txt", empresa: "b.txt" } };

function env(projeto) {
  const e = { ...process.env };
  delete e.CLAUDE_PROJECT_DIR;
  if (projeto) e.CLAUDE_PROJECT_DIR = projeto;
  return e;
}

function rodar(hook, entrada, projeto) {
  const r = spawnSync(process.execPath, [hook], {
    input: JSON.stringify(entrada),
    encoding: "utf8",
    env: env(projeto),
  });
  return { status: r.status, stderr: r.stderr };
}

const bump = (file_path, projeto) => rodar(BUMP, { tool_name: "Edit", tool_input: { file_path } }, projeto);

function tmp(prefixo) {
  return realpathSync.native(pastaTemporaria(prefixo));
}

function declarar(dir, declaracao) {
  mkdirSync(path.join(dir, ".vega"), { recursive: true });
  writeFileSync(
    path.join(dir, ".vega", "declaracao.json"),
    typeof declaracao === "string" ? declaracao : JSON.stringify(declaracao),
  );
}

const limpa = (dir) => rmSync(dir, { recursive: true, force: true });

/** As duas saídas que a Sistoli declara, com o comando de cada uma: aqui num projeto de mentira. */
const DECLARADAS = [
  { caminho: NEXT_ENV, comando: "next build" },
  { caminho: TYPES, comando: "pnpm --filter @sistoli/database gen-types" },
];

const QUEBRADAS = [
  ["JSON ilegível", "{ nao e json"],
  ["campo com tipo errado", { ...MINIMA, saidas_geradas: "types.ts" }],
  ["campo desconhecido na saída", { ...MINIMA, saidas_geradas: [{ caminho: "a.ts", comando: "x", extra: 1 }] }],
  ["campo desconhecido na raiz", { ...MINIMA, saida_gerada: [] }],
  ["valor desconhecido: glob no caminho", { ...MINIMA, saidas_geradas: [{ caminho: "src/*.ts", comando: "x" }] }],
  ["valor desconhecido: raiz do grafo vazia", { ...MINIMA, raiz_do_grafo: "." }],
  ["raiz do grafo com tipo errado", { ...MINIMA, raiz_do_grafo: ["grafo"] }],
];

for (const [nome, declaracao] of QUEBRADAS) {
  test(`auto-bump: declaração presente com ${nome} sai diferente de 0 com o motivo no stderr, sem tocar o arquivo`, () => {
    const dir = tmp("motor-bump-");
    try {
      declarar(dir, declaracao);
      const nota = escreverNota(dir, "grafo/no.md");
      const antes = readFileSync(nota, "utf8");
      const r = bump(nota, dir);
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /declaracao do projeto ilegivel/);
      assert.equal(readFileSync(nota, "utf8"), antes);
    } finally {
      limpa(dir);
    }
  });
}

function escreverNota(dir, rel) {
  const p = path.join(dir, rel);
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, "---\nid: x/no\nopened: 2026-01-01\nupdated: 2026-01-02\n---\n\ncorpo\n");
  return p;
}

test("auto-bump: com a raiz do grafo declarada em .agents, o bump sob .agents/ acontece", () => {
  const dir = tmp("motor-bump-");
  try {
    declarar(dir, { ...MINIMA, raiz_do_grafo: ".agents" });
    assert.equal(raizDoGrafo(dir), ".agents");
    const dentro = escreverNota(dir, ".agents/conceito/no.md");
    const fora = escreverNota(dir, "docs/no.md");
    assert.equal(bump(dentro, dir).status, 0);
    assert.equal(bump(fora, dir).status, 0);
    assert.match(readFileSync(dentro, "utf8"), new RegExp(`^updated: ${HOJE}$`, "m"));
    assert.match(readFileSync(fora, "utf8"), /^updated: 2026-01-02$/m, "fora da raiz do grafo não se toca");
  } finally {
    limpa(dir);
  }
});

test("auto-bump: num projeto sem declaração, sai 0 sem tocar o arquivo", () => {
  const dir = tmp("motor-bump-");
  try {
    const nota = escreverNota(dir, ".agents/conceito/no.md");
    const antes = readFileSync(nota, "utf8");
    assert.equal(bump(nota, dir).status, 0);
    assert.equal(readFileSync(nota, "utf8"), antes);
  } finally {
    limpa(dir);
  }
});

test("auto-bump: declaração sem raiz_do_grafo sai 0 sem tocar; com raiz própria, carimba nela", () => {
  const dir = tmp("motor-bump-");
  try {
    declarar(dir, MINIMA);
    const nota = escreverNota(dir, "grafo/no.md");
    const antes = readFileSync(nota, "utf8");
    assert.equal(bump(nota, dir).status, 0);
    assert.equal(readFileSync(nota, "utf8"), antes);

    declarar(dir, { ...MINIMA, raiz_do_grafo: "grafo/" });
    assert.equal(bump(nota, dir).status, 0);
    assert.match(readFileSync(nota, "utf8"), new RegExp(`^updated: ${HOJE}$`, "m"));
  } finally {
    limpa(dir);
  }
});

// A paridade esquema↔leitor precisa de validador de esquema, que o corpo não tem (zero
// dependência, E1.A2): ela mora no lado da fonte (D-HN29-31). Aqui, o esquema é conferido na
// estrutura, e cada recusa passa pelo leitor.
test("o esquema versionado declara os dois campos, e o leitor recusa o que eles não admitem", async () => {
  const { validar } = await import("../../scripts/vega/declaracao.mjs");
  const esquema = JSON.parse(readFileSync(path.resolve(MOTOR, "..", "scripts", "vega", "declaracao.schema.json"), "utf8"));
  assert.equal(esquema.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.equal(esquema.additionalProperties, false);
  assert.equal(esquema.properties.saidas_geradas?.type, "array");
  assert.equal(esquema.properties.raiz_do_grafo?.type, "string");
  const valida = { ...MINIMA, saidas_geradas: DECLARADAS, raiz_do_grafo: ".agents" };
  for (const k of Object.keys(valida)) assert.ok(k in esquema.properties, `campo ${k} fora do esquema`);
  assert.equal(validar(valida).raiz_do_grafo, ".agents");
  for (const [nome, d] of QUEBRADAS) {
    if (typeof d === "string") continue; // JSON ilegível não chega ao leitor
    assert.throws(() => validar(d), `leitor aceitou: ${nome}`);
  }
  const extras = [
    { ...MINIMA, saidas_geradas: [{ caminho: "gerado/", comando: "x" }] },
    { ...MINIMA, saidas_geradas: [{ caminho: "a.ts", comando: "" }] },
    { ...MINIMA, saidas_geradas: [{ caminho: "../fora.ts", comando: "x" }] },
    { ...MINIMA, raiz_do_grafo: "/" + "grafo" },
  ];
  for (const d of extras) assert.throws(() => validar(d), `leitor aceitou ${JSON.stringify(d)}`);
  assert.throws(
    () => validar({ ...MINIMA, saidas_geradas: [{ caminho: "a.ts", comando: "x" }, { caminho: "./a.ts", comando: "y" }] }),
    /caminho repetido/,
  );
});
