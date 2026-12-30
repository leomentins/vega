/**
 * dependency-check.test.mjs — a dependência declarada é conferida contra o que a task mexeu
 * (VEGA-38 T19, D-VEGA38-9, AC-VEGA38-1, AC-VEGA38-4).
 *
 * NOMES DE TESTE SAO CONTRATO: conferidos por `assert-test-names.mjs --file/--name`.
 * Hooks desligados no repo de teste (core.hooksPath=/dev/null).
 *
 * destino: porta com memória
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { codigoDoAdaptador } from "../adaptador.mjs";
import { checkTaskDependencies, outputsOf } from "../dependency-check.mjs";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "..");

/** Repo com um commit de base; `entregar` grava os arquivos da task e devolve a conferência dela. */
function novo(t, base = {}) {
  const dir = pastaTemporaria("dependency-check-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const g = (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const gravar = (arquivos) => {
    for (const [p, corpo] of Object.entries(arquivos)) {
      mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
      writeFileSync(path.join(dir, p), corpo);
    }
    g("add", "-A");
    g("commit", "-q", "--allow-empty", "-m", "passo");
    return g("rev-parse", "HEAD");
  };
  g("init", "-q", "-b", "ciclo-teste");
  for (const [k, v] of [["core.hooksPath", "/dev/null"], ["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"]]) g("config", k, v);
  const inicio = gravar({ "README.md": "fixture\n", ...base });
  const entregar = (arquivos, task, tasks, extra = {}) => checkTaskDependencies({ repo: dir, task, base: inicio, head: gravar(arquivos), tasks, ...extra });
  return { dir, entregar };
}

/** Alvo de import dos exemplos: escrito direto, a conferência do pacote exportado o leria como import deste arquivo. */
const q = (alvo) => JSON.stringify(alvo);

const tk = (id, outputs, { deps = [], citadas = deps } = {}) => ({ id, deps, citadas, outputs: outputsOf(outputs) });

test("importar arquivo de outra task sem declarar vira dependência", (t) => {
  const { entregar } = novo(t, { "app/tsconfig.json": '{ // alias\n "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }\n' });
  const tasks = [
    tk("T1", "`lib/a.mjs` (create) · `app/src/c.ts` (create)"),
    tk("T2", "`lib/b.mjs` (create) · `app/src/d.ts` (create)"),
  ];
  // Os alvos ainda não existem no ramo: a origem os cria.
  const r = entregar({ "lib/b.mjs": `import {\n  a,\n} from ${q("./a.mjs")};\n`, "app/src/d.ts": 'import { c } from "@/c";\n' }, "T2", tasks);
  assert.deepEqual(r.derivadas, [
    { task: "T2", origem: "T1", arquivo: "app/src/c.ts", como: "importa" },
    { task: "T2", origem: "T1", arquivo: "lib/a.mjs", como: "importa" },
  ]);
  assert.deepEqual(r.naoMedido, []);

  // Citar por caminho também é usar.
  const citou = entregar({ "lib/b.mjs": 'spawn("node", ["lib/a.mjs"]);\n', "app/src/d.ts": "export {};\n" }, "T2", tasks);
  assert.deepEqual(citou.derivadas, [{ task: "T2", origem: "T1", arquivo: "lib/a.mjs", como: "cita" }]);
});

test("mudar arquivo de outra task sem declarar vira dependência", (t) => {
  const { dir, entregar } = novo(t, { "lib/a.mjs": "export const a = 1;\n" });
  const plano = `---
id: ciclo/TESTE-1-x/canonico
---
## 3. Tasks

### F1 — fase

#### T1 — a
- **Outputs:** \`lib/a.mjs\` (modify)

#### T2 — b
- **Inputs:** \`lib/a.mjs\`
- **Independente:** sim
- **Outputs:** \`lib/b.mjs\` (create)
`;
  const r = entregar({ "lib/a.mjs": "export const a = 2;\n", "lib/b.mjs": "export {};\n" }, "T2", undefined, { planText: plano, codigo: codigoDoAdaptador(RAIZ) });
  assert.deepEqual(r.derivadas, [{ task: "T2", origem: "T1", arquivo: "lib/a.mjs", como: "mudou" }]);
  assert.ok(dir);

  // Arquivo que ninguém tem nos Outputs não tem origem.
  assert.deepEqual(entregar({ "lib/solto.mjs": "export {};\n" }, "T2", [tk("T2", "`lib/b.mjs` (create)")]).derivadas, []);
});

test("dependência declarada e não usada avisa", (t) => {
  const { entregar } = novo(t, { "lib/a.mjs": "export const a = 1;\n" });
  const tasks = [tk("T1", "`lib/a.mjs` (modify)"), tk("T2", "`lib/b.mjs` (create)", { deps: ["T1"] })];
  const parada = entregar({ "lib/b.mjs": 'import path from "node:path";\nimport x from "react";\n' }, "T2", tasks);
  assert.deepEqual(parada.avisos, [{ task: "T2", declarada: "T1", motivo: "sem-uso" }]);
  // Importar um Output da declarada, mesmo que já exista no ramo, é uso.
  const usou = entregar({ "lib/b.mjs": `export { a } from ${q("./a.mjs")};\n` }, "T2", tasks);
  assert.deepEqual(usou.avisos, []);
  assert.deepEqual(usou.derivadas, []);
  // A dependência suposta (a anterior no plano) não é citação: não avisa.
  const suposta = [tasks[0], tk("T2", "`lib/b.mjs` (create)", { deps: ["T1"], citadas: [] })];
  assert.deepEqual(entregar({ "lib/b.mjs": "export {};\n" }, "T2", suposta).avisos, []);
});

test("import sem resolução sai não medido", (t) => {
  const { entregar } = novo(t);
  const tasks = [tk("T1", "`lib/a.mjs` (create)"), tk("T2", "`lib/b.mjs` (create)", { deps: ["T1"] })];
  for (const [corpo, alvo] of [
    [`import x from ${q("./nao-ha.mjs")};\n`, "./nao-ha.mjs"],
    ['import x from "@/nao-ha";\n', "@/nao-ha"],
    ["const m = await import(nome);\n", "import(…)"],
  ]) {
    const r = entregar({ "lib/b.mjs": corpo }, "T2", tasks);
    assert.deepEqual(r.naoMedido, [{ arquivo: "lib/b.mjs", alvo }, { declarada: "T1" }], corpo);
    assert.deepEqual(r.avisos, [], corpo);
  }
  // Import comentado não conta.
  assert.deepEqual(entregar({ "lib/b.mjs": `// import x from ${q("./nao-ha.mjs")};\n` }, "T2", tasks).naoMedido, []);
});

test("arquivo nos Outputs das duas não trava a primeira", (t) => {
  const { entregar } = novo(t, { "lib/a.mjs": "export const a = 1;\n" });
  const tasks = [tk("T1", "`lib/a.mjs` (modify)"), tk("T2", "`lib/a.mjs` (modify)")];
  const r = entregar({ "lib/a.mjs": "export const a = 2;\n" }, "T1", tasks);
  assert.deepEqual(r.derivadas, []);
  assert.deepEqual(r.registrados, [{ task: "T1", origem: "T2", arquivo: "lib/a.mjs", motivo: "nos-outputs-das-duas" }]);
});

test("origem que depende da task nunca vira dependência", (t) => {
  const { entregar } = novo(t, { "lib/c.mjs": "export const c = 1;\n" });
  const tasks = [
    tk("T1", "`lib/a.mjs` (create)"),
    tk("T2", "`lib/b.mjs` (create)", { deps: ["T1"] }),
    tk("T3", "`lib/c.mjs` (modify)", { deps: ["T2"] }),
  ];
  const r = entregar({ "lib/a.mjs": "export {};\n", "lib/c.mjs": "export const c = 2;\n" }, "T1", tasks);
  assert.deepEqual(r.derivadas, []);
  assert.deepEqual(r.registrados, [{ task: "T1", origem: "T3", arquivo: "lib/c.mjs", motivo: "origem-depende-da-task" }]);

  // A dependência já derivada antes conta no grafo: não se fecha um ciclo.
  const soltas = [tasks[0], tk("T3", "`lib/c.mjs` (modify)")];
  const volta = entregar({ "lib/c.mjs": "export const c = 3;\n" }, "T1", soltas, { derived: [{ task: "T3", origem: "T1" }] });
  assert.deepEqual(volta.derivadas, []);
});
