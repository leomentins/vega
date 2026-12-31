// destino: porta sempre
/**
 * join.test.mjs — a junção por script: a entrega da linha entra no ramo conferida, e o que falha
 * deixa o ramo como estava (VEGA-38 T22, AC-VEGA38-4 e AC-VEGA38-15).
 *
 * Repositório com origin bare em pasta temporária e hooks desligados. O ramo do ciclo fica aberto em
 * `repo` (a árvore da maestra) e cada linha é uma árvore destacada. O dado de paciente das fixtures é
 * montado em tempo de execução: nada aqui casa a varredura.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { PROJETO_DE_TESTE } from "../adaptador.mjs";
import { decidir, estadoDasTasks } from "../conducao.mjs";
import { empurrarCopia, motivoDaRecusa, registrarFalha } from "../git-conducao.mjs";
import { joinDelivery, openRefusals, rebuildLine, undoDelivery } from "../join.mjs";
import { comandoDaVerificacao, lerPlanoNoCommit, withMarkedDependencies } from "../ler-plano.mjs";
import { heldByRepeatedRefusal, lerMarcas } from "../marcas.mjs";
import { nextMaestraStep, readLoopState } from "../maestra-loop.mjs";
import { setLinePhase } from "../phase-line.mjs";
import { doMolde } from "./molde.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../../../../..");
const CONDUCTION = path.resolve(HERE, "../conducao.mjs");
const SCANNER_FILES = [
  ".claude/skills/vega/scripts/conducao/range-scan.mjs",
  ".claude/scripts/phi-scan-staged.mjs",
  ".claude/scripts/lib/varredura-phi-segredo.mjs",
];
// Fora da árvore do projeto (plugin exportado) as fontes do varredor não estão nesses caminhos.
const EXPORTED = !existsSync(path.join(ROOT, SCANNER_FILES[1]));
const CYCLE = "TESTE-2-juncao";
const PLAN = `.agents/ciclo/teste/${CYCLE}/canonico.md`;
const JOINED = `refs/conducao-junta/${CYCLE}`;

// Os dois dígitos verificadores, calculados aqui: o número só existe em tempo de execução.
const digit = (base) => {
  const sum = [...base].reduce((acc, d, i) => acc + Number(d) * (base.length + 1 - i), 0);
  return String(((sum * 10) % 11) % 10);
};
const BASE = "111444777";
const CPF = BASE + digit(BASE) + digit(BASE + digit(BASE));
const PATIENT = `CPF do paciente: ${CPF}\n`;

/** `T<k>` na fase `F<n>`, com os Outputs e a Verificação do teste. */
const block = ({ id, phase, outputs = [`src/${id.toLowerCase()}.mjs`], inputs = "`README.md`", verify = "true", how = "create" }) =>
  [
    `#### ${id} — tarefa ${id}`,
    "",
    `- **Objetivo:** tarefa ${id}`,
    "- **satisfies:** [AC-TESTE2-1]",
    `- **Inputs:** ${inputs}`,
    `- **Outputs:** ${outputs.map((o) => `\`${o}\` (${how})`).join(" · ")}`,
    "- **Estação:** servidor",
    "- **Independente:** sim",
    "- **Steps:** faz",
    `- **Verificação:** \`${verify}\`.`,
    "- **Esperado:** exit 0.",
    "- **Falha-se:** exit 1.",
    `- **Commit:** \`${CYCLE}-${phase}/${id} — tarefa ${id}\``,
    "",
  ].join("\n");

const planText = (tasks) =>
  [
    "---",
    `cycle: ${CYCLE}`,
    "opened: 2026-12-01",
    "---",
    "",
    "## 1. Goal",
    "",
    "**Largura do ciclo:** 3",
    "",
    "## 3. Tasks",
    "",
    ...[...new Set(tasks.map((t) => t.phase))].flatMap((phase) => [
      `### ${phase} — fase ${phase} (**Modelo:** sonnet)`,
      "",
      ...tasks.filter((t) => t.phase === phase).map(block),
    ]),
    "## 4. Pronto",
    "",
  ].join("\n");

const TWO = [
  { id: "T1", phase: "F1" },
  { id: "T2", phase: "F2" },
];

function write(dir, file, text) {
  mkdirSync(path.join(dir, path.dirname(file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
}

const gitIn = (dir) => (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** O `main`, o ramo do ciclo e o plano já no origin, montados uma vez por combinação de opções. */
function mount(base, { tasks, files, adapter, adapterExtra }) {
  const origin = path.join(base, "origin.git");
  const repo = path.join(base, "repo");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  const g = gitIn(repo);
  g("config", "user.name", "teste");
  g("config", "user.email", "teste@example.invalid");
  g("config", "commit.gpgsign", "false");
  g("config", "core.hooksPath", "/dev/null");
  g("remote", "add", "origin", origin);
  write(repo, "README.md", "x\n");
  for (const [file, text] of Object.entries(files)) write(repo, file, text);
  if (adapter) {
    cpSync(path.join(PROJETO_DE_TESTE, ".altair"), path.join(repo, ".altair"), { recursive: true });
    if (adapterExtra) appendFileSync(path.join(repo, ".altair/canonico.mjs"), `\n${adapterExtra}\n`);
  }
  g("add", "-A", "-f");
  g("commit", "-q", "-m", "base");
  g("push", "-q", "origin", "main");
  g("switch", "-q", "-c", `ciclo-${CYCLE}`);
  write(repo, PLAN, planText(tasks));
  g("add", "-A");
  g("commit", "-q", "-m", "plano");
  g("commit", "-q", "--allow-empty", "-m", "Conducao: ciclo ramo maestra", "-m", `Conducao-Ciclo-Id: ${CYCLE}`);
  g("push", "-q", "origin", `ciclo-${CYCLE}`);
}

/**
 * `files` entram no commit base (o `main`); `adapter` copia a declaração do projeto de teste para o
 * repositório, e `adapterExtra` acrescenta export ao código dela.
 */
function world(t, { tasks = TWO, files = {}, adapter = false, adapterExtra = null } = {}) {
  const base = pastaTemporaria("join-");
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const options = { tasks, files, adapter, adapterExtra };
  doMolde(base, options, (dir) => mount(dir, options));
  const origin = path.join(base, "origin.git");
  const repo = path.join(base, "repo");
  const g = gitIn(repo);
  const start = g("rev-parse", "HEAD");

  const lines = new Map();
  /** A linha da fase: árvore destacada na ponta em que o ramo nasceu. */
  const line = (phase) => {
    if (lines.has(phase)) return lines.get(phase);
    const dir = path.join(base, phase);
    g("worktree", "add", "-q", "--detach", dir, start);
    setLinePhase(dir, CYCLE, phase);
    lines.set(phase, dir);
    return dir;
  };
  const push = (dir) => empurrarCopia({ repo: dir, ciclo: CYCLE });
  const commit = (dir, changes, message) => {
    for (const [file, text] of Object.entries(changes)) {
      if (text === null) rmSync(path.join(dir, file), { force: true });
      else write(dir, file, text);
    }
    gitIn(dir)("add", "-A", "-f", "--", ...Object.keys(changes));
    gitIn(dir)("commit", "-q", "-m", message);
    return gitIn(dir)("rev-parse", "HEAD");
  };
  /** A task trazida e conferida na linha: os commits dela e a marca; devolve a ponta entregue. */
  const deliver = (phase, id, changes, { attempt = 1, extraCommits = [], skipHook = false } = {}) => {
    const dir = line(phase);
    const g2 = gitIn(dir);
    const before = g2("rev-parse", "HEAD");
    for (const step of [changes, ...extraCommits]) commit(dir, step, `${CYCLE}-${phase}/${id} — tarefa ${id}`);
    const until = g2("rev-parse", "HEAD");
    g2("commit", "-q", "--allow-empty", "-m", `Conducao: ${id} conferida`, "-m", [
      `Conducao-Task: ${id}`,
      "Conducao-Sha-Filha: 0000000",
      "Conducao-Sessao-Filha: -",
      `Conducao-Nonce: n-${id}-${attempt}`,
      "Conducao-Verificacao: verde",
      `Conducao-Base: ${before}`,
      `Conducao-Ate: ${until}`,
      `Conducao-Tentativa: ${attempt}`,
    ].join("\n"));
    // `skipHook`: o commit que pulou a trava chega ao origin sem a varredura do push.
    if (skipHook) g2("push", "-q", "origin", `HEAD:refs/conducao-linha/${CYCLE}/${phase}`);
    else push(dir);
    return g2("rev-parse", "HEAD");
  };
  const join = (task, sha, options = {}) => joinDelivery({ repo, ciclo: CYCLE, task, sha, ...options });
  const undo = (phase, task, motivo) => {
    const dir = line(phase);
    const r = undoDelivery({ repo: dir, ciclo: CYCLE, task, motivo });
    return { ...r, tip: gitIn(dir)("rev-parse", "HEAD") };
  };
  /** A linha recebe a ponta juntada, como o `proximo` faz. */
  const receive = (phase) => {
    const g2 = gitIn(line(phase));
    g2("fetch", "-q", "origin", JOINED);
    g2("merge", "-q", "--no-ff", "--no-edit", "FETCH_HEAD");
    push(line(phase));
  };
  const originRef = (ref) => {
    try {
      return execFileSync("git", ["-C", origin, "rev-parse", "-q", "--verify", ref], { encoding: "utf8" }).trim();
    } catch {
      return null;
    }
  };
  const tip = () => g("rev-parse", "HEAD");
  const tree = () => g("rev-parse", "HEAD^{tree}");
  const has = (file) => existsSync(path.join(repo, file));
  const marks = (dir = repo) => lerMarcas(dir, "HEAD", CYCLE);
  const done = (dir = repo) => [...estadoDasTasks(marks(dir), []).feitas].sort();
  return { base, origin, repo, g, line, deliver, commit, push, join, undo, receive, originRef, tip, tree, has, marks, done };
}

// O especificador se monta aqui: escrito por inteiro, o exportador do plugin o leria como import deste arquivo.
const importing = (names, file) => `import ${names} from "${["."]}/${file}";\n`;
const T1_CODE = { "src/t1.mjs": "export const one = 1;\n" };
const T2_CODE = { "src/t2.mjs": "export const two = 2;\n" };

test("a task conferida entra no ramo com o mesmo commit", (t) => {
  const w = world(t);
  const sha = w.deliver("F1", "T1", T1_CODE);
  const work = gitIn(w.line("F1"))("rev-parse", `${sha}~1`);
  const r = w.join("T1", sha.slice(0, 8));
  assert.equal(r.acao, "juntada", JSON.stringify(r));
  assert.ok(w.has("src/t1.mjs"));
  w.g("merge-base", "--is-ancestor", work, "HEAD");
  assert.deepEqual(w.done(), ["T1"]);
  assert.equal(w.originRef(JOINED), w.tip());
  assert.equal(w.originRef(`refs/heads/ciclo-${CYCLE}`) === w.tip(), false, "o ramo da proposta não sobe aqui");
  assert.equal(w.join("T1", sha).acao, "ja-juntada");
});

/** T1 importa o `shared` e se confere; T2 muda o `shared`. */
const BROKEN_TOGETHER = [
  { id: "T1", phase: "F1", verify: "node src/t1.mjs" },
  { id: "T2", phase: "F2", outputs: ["src/shared.mjs"], how: "modify" },
];

test("duas tasks que passam sozinhas e quebram juntas são recusadas na segunda", (t) => {
  const w = world(t, { tasks: BROKEN_TOGETHER, files: { "src/shared.mjs": "export const limit = 1;\n" } });
  const one = w.deliver("F1", "T1", { "src/t1.mjs": `${importing("{ limit }", "shared.mjs")}if (limit !== 1) process.exit(1);\n` });
  const two = w.deliver("F2", "T2", { "src/shared.mjs": "export const limit = 2;\n" });
  assert.equal(w.join("T1", one).acao, "juntada");
  const before = w.tree();
  const r = w.join("T2", two);
  assert.equal(r.acao, "juncao-recusada", JSON.stringify(r));
  assert.equal(r.motivo, "conferencia");
  assert.match(r.detalhe, /Verificação da T1/);
  assert.equal(w.tree(), before);
  assert.equal(w.marks().at(-1).tipo, "devolvida");
});

const SAME_FILE = [
  { id: "T1", phase: "F1", outputs: ["shared.txt"] },
  { id: "T2", phase: "F2", outputs: ["shared.txt"] },
];

test("conflito deixa o ramo como estava e volta à condutora", (t) => {
  const w = world(t, { tasks: SAME_FILE });
  const one = w.deliver("F1", "T1", { "shared.txt": "um\n" });
  const two = w.deliver("F2", "T2", { "shared.txt": "dois\n" });
  assert.equal(w.join("T1", one).acao, "juntada");
  const before = w.tree();
  const r = w.join("T2", two);
  assert.equal(r.acao, "juncao-recusada", JSON.stringify(r));
  assert.equal(r.motivo, "conflito");
  assert.deepEqual(r.arquivos, ["shared.txt"]);
  assert.equal(w.tree(), before);
  assert.equal(readFileSync(path.join(w.repo, "shared.txt"), "utf8"), "um\n");
  assert.equal(w.g("status", "--porcelain"), "");
  assert.equal(w.originRef(JOINED), w.tip(), "a condutora vê a recusa pela ponta juntada");
});

test("commit que pulou a trava de dado de paciente é recusado", (t) => {
  const w = world(t);
  const sha = w.deliver("F1", "T1", { ".agents/nota.md": PATIENT }, { extraCommits: [{ ".agents/nota.md": "limpa\n" }], skipHook: true });
  const before = w.tree();
  const r = w.join("T1", sha);
  assert.equal(r.acao, "juncao-recusada", JSON.stringify(r));
  assert.equal(r.motivo, "dado-na-entrega");
  assert.equal(r.remedio, "rebuild-line");
  assert.ok(!JSON.stringify(r).includes(CPF), "a recusa não imprime o dado");
  assert.equal(w.tree(), before);
  assert.ok(!w.has(".agents/nota.md"));
});

test("dependência não declarada sai da linha e reabre quando a origem entra", (t) => {
  const w = world(t);
  const code = { "src/t2.mjs": `${importing("{ one }", "t1.mjs")}export const two = one + 1;\n` };
  const two = w.deliver("F2", "T2", code);
  const r = w.join("T2", two);
  assert.equal(r.acao, "juncao-recusada", JSON.stringify(r));
  assert.equal(r.motivo, "dependencia-fora-do-ramo");
  assert.deepEqual(r.origens, ["T1"]);
  w.receive("F2");
  w.undo("F2", "T2");
  assert.deepEqual(w.done(w.line("F2")), []);
  const planOf = () => withMarkedDependencies(lerPlanoNoCommit(w.line("F2"), "HEAD", CYCLE).plano, w.marks(w.line("F2")));
  assert.deepEqual(planOf().porId.get("T2").deps, ["T1"]);

  const one = w.deliver("F1", "T1", T1_CODE);
  assert.equal(w.join("T1", one).acao, "juntada");
  w.receive("F2");
  assert.ok(w.done(w.line("F2")).includes("T1"));
  const again = w.deliver("F2", "T2", code, { attempt: 2 });
  assert.equal(w.join("T2", again).acao, "juntada");
});

test("a entrega seguinte da linha entra sem a task retida", (t) => {
  const tasks = [...TWO, { id: "T3", phase: "F2" }];
  const w = world(t, { tasks });
  const two = w.deliver("F2", "T2", { "src/t2.mjs": `${importing("{ one }", "t1.mjs")}export default one;\n` });
  const three = w.deliver("F2", "T3", { "src/t3.mjs": "export const three = 3;\n" });
  assert.equal(w.join("T2", two).motivo, "dependencia-fora-do-ramo");
  const undone = w.undo("F2", "T2");
  const stale = w.join("T3", three);
  assert.equal(stale.acao, "entrega-descartada", JSON.stringify(stale));
  const r = w.join("T3", undone.tip);
  assert.equal(r.acao, "juntada", JSON.stringify(r));
  assert.ok(w.has("src/t3.mjs"));
  assert.ok(!w.has("src/t2.mjs"));
});

test("task conferida e recusada reabre e não conta como feita", (t) => {
  const w = world(t, { tasks: SAME_FILE });
  assert.equal(w.join("T1", w.deliver("F1", "T1", { "shared.txt": "um\n" })).acao, "juntada");
  assert.equal(w.join("T2", w.deliver("F2", "T2", { "shared.txt": "dois\n" })).motivo, "conflito");
  w.undo("F2", "T2", "o operador pediu outro texto");
  const state = estadoDasTasks(w.marks(w.line("F2")), []);
  assert.ok(!state.feitas.has("T2"));
  assert.equal(state.maxTent.get("T2"), 1, "a seguinte é a tentativa 2");
  assert.equal(state.falhas.get("T2"), undefined, "a recusa não conta falha");
  assert.match(motivoDaRecusa(w.line("F2"), "T2", 2, CYCLE).motivo, /o operador pediu outro texto/);
});

test("linha com dado de paciente é refeita sem o commit", { skip: EXPORTED }, (t) => {
  const tasks = [...TWO, { id: "T3", phase: "F2" }];
  const w = world(t, { tasks });
  w.deliver("F2", "T2", T2_CODE);
  const dir = w.line("F2");
  const clean = gitIn(dir)("rev-parse", "HEAD");
  // Posto na linha sem passar pela varredura do push, como o commit que pulou a trava.
  const dirty = w.commit(dir, { ".agents/nota.md": PATIENT }, `${CYCLE}-F2/T3 — tarefa T3`);
  gitIn(dir)("push", "-q", "origin", `HEAD:refs/conducao-linha/${CYCLE}/F2`);
  gitIn(dir)("update-ref", `refs/conducao-local/${CYCLE}/linha/F2`, dirty);
  const r = rebuildLine({ repo: dir, ciclo: CYCLE, phase: "F2" });
  assert.equal(r.acao, "linha-refeita", JSON.stringify(r));
  assert.equal(r.limpa, clean);
  assert.equal(gitIn(dir)("rev-parse", "HEAD"), clean);
  assert.equal(w.originRef(`refs/conducao-linha/${CYCLE}/F2`), clean);
  assert.throws(() => gitIn(dir)("merge-base", "--is-ancestor", dirty, "HEAD"));
  assert.deepEqual(w.done(dir), ["T2"]);
});

const LOCKS = 'export const travasDestacadas = Object.freeze([".claude/scripts/phi-scan-staged.mjs"]);';

test("mudar a trava de dado de paciente fica gravado na marca", (t) => {
  const w = world(t, { adapter: true, adapterExtra: LOCKS });
  const r = w.join("T1", w.deliver("F1", "T1", { ...T1_CODE, ".claude/scripts/phi-scan-staged.mjs": "// mudou\n" }));
  assert.equal(r.acao, "juntada", JSON.stringify(r));
  assert.deepEqual(r.travas, [".claude/scripts/phi-scan-staged.mjs"]);
  const mark = w.marks().findLast((m) => m.tipo === "juntada");
  assert.equal(mark.trailers["Conducao-Travas"], ".claude/scripts/phi-scan-staged.mjs");
});

test("duas junções ao mesmo tempo entram uma por vez", async (t) => {
  const w = world(t);
  const one = w.deliver("F1", "T1", T1_CODE);
  const two = w.deliver("F2", "T2", T2_CODE);
  const run = (task, sha) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [CONDUCTION, "join", task, "--sha", sha, "--repo", w.repo, "--ciclo", CYCLE]);
      let out = "";
      let err = "";
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (err += d));
      child.on("close", (status) => resolve({ status, out, err }));
    });
  const results = await Promise.all([run("T1", one), run("T2", two)]);
  for (const r of results) {
    assert.equal(r.status, 0, r.err);
    assert.equal(JSON.parse(r.out.trim().split("\n").at(-1)).acao, "juntada", r.out);
  }
  assert.ok(w.has("src/t1.mjs") && w.has("src/t2.mjs"));
  assert.equal(w.originRef(JOINED), w.tip());
});

test("entrega que afrouxa o varredor e traz dado é recusada", { skip: EXPORTED }, (t) => {
  const files = Object.fromEntries(SCANNER_FILES.map((f) => [f, readFileSync(path.join(ROOT, f), "utf8")]));
  const w = world(t, { files });
  const dir = w.line("F1");
  const loose = { [SCANNER_FILES[0]]: "process.exit(0);\n", ".agents/nota.md": PATIENT };
  // O push da linha usa o varredor de antes, então o commit vai ao origin por fora dele.
  w.commit(dir, loose, `${CYCLE}-F1/T1 — tarefa T1`);
  gitIn(dir)("commit", "-q", "--allow-empty", "-m", "Conducao: T1 conferida", "-m", "Conducao-Task: T1\nConducao-Nonce: n");
  gitIn(dir)("push", "-q", "origin", `HEAD:refs/conducao-linha/${CYCLE}/F1`);
  const r = w.join("T1", gitIn(dir)("rev-parse", "HEAD"));
  assert.equal(r.motivo, "dado-na-entrega", JSON.stringify(r));
  assert.ok(!w.has(".agents/nota.md"));
});

test("varredura que não roda recusa a junção", { skip: EXPORTED }, (t) => {
  const files = Object.fromEntries(SCANNER_FILES.map((f) => [f, readFileSync(path.join(ROOT, f), "utf8")]));
  files[SCANNER_FILES[0]] = 'throw new Error("quebrado");\n';
  const w = world(t, { files });
  const dir = w.line("F1");
  w.commit(dir, T1_CODE, `${CYCLE}-F1/T1 — tarefa T1`);
  gitIn(dir)("commit", "-q", "--allow-empty", "-m", "Conducao: T1 conferida", "-m", "Conducao-Task: T1\nConducao-Nonce: n");
  gitIn(dir)("push", "-q", "origin", `HEAD:refs/conducao-linha/${CYCLE}/F1`);
  // A ponta do ramo tem o varredor quebrado; a cópia da recusa também não sobe sem varrer.
  assert.throws(() => w.join("T1", gitIn(dir)("rev-parse", "HEAD")), (e) => e.codigo === "varredura-recusou");
  assert.ok(!w.has("src/t1.mjs"));
  assert.equal(w.originRef(JOINED), null);
});

test("a conferência rápida não acha arquivo env nem a chave de produção", (t) => {
  const probe = 'test ! -e .env && test -z "$BANCO_TOKEN" && test "$TESTE_SEM_COFRE_PRODUCAO" = 1';
  const tasks = [
    { id: "T1", phase: "F1", outputs: ["src/a.mjs"], verify: probe },
    { id: "T2", phase: "F2", outputs: ["src/a.mjs"] },
    { id: "T3", phase: "F2", outputs: [".env"] },
  ];
  const w = world(t, { tasks, adapter: true });
  const saved = process.env.BANCO_TOKEN;
  process.env.BANCO_TOKEN = "de-producao";
  t.after(() => (saved === undefined ? delete process.env.BANCO_TOKEN : (process.env.BANCO_TOKEN = saved)));
  assert.equal(w.join("T1", w.deliver("F1", "T1", { "src/a.mjs": "1;\n" })).acao, "juntada");
  writeFileSync(path.join(w.repo, ".env"), "BANCO_TOKEN=de-producao\n");
  w.receive("F2");
  const r = w.join("T2", w.deliver("F2", "T2", { "src/a.mjs": "2;\n" }));
  assert.equal(r.acao, "juntada", JSON.stringify(r));
  assert.ok(r.conferidas.includes(probe), "a Verificação da T1 rodou");
  rmSync(path.join(w.repo, ".env"));
  w.receive("F2");
  const env = w.join("T3", w.deliver("F2", "T3", { ".env": "A=1\n" }));
  assert.equal(env.motivo, "env-na-arvore", JSON.stringify(env));
  assert.ok(!w.has(".env"));
});

test("a dependência marcada segura quem depende dela", (t) => {
  const tasks = [
    { id: "T1", phase: "F1" },
    { id: "T2", phase: "F1", inputs: "`README.md` · o formato citado na T1 no meio da frase" },
  ];
  const w = world(t, { tasks });
  const plain = lerPlanoNoCommit(w.repo, "HEAD", CYCLE).plano;
  assert.deepEqual(plain.porId.get("T2").deps, [], "no modo novo, T1 no meio da frase não é dependência");
  const marked = withMarkedDependencies(plain, [{ tipo: "dependencia", task: "T2", origem: "T1" }]);
  assert.deepEqual(marked.porId.get("T2").deps, ["T1"]);
  const d = decidir({
    ciclo: CYCLE,
    head: "a".repeat(40),
    plano: marked,
    planoBlob: "b".repeat(40),
    autorizacoes: [{ fase: "F1", sha: "c".repeat(40) }],
    estado: estadoDasTasks([], []),
    entrada: { filhas: [], perguntasAbertas: [{ task: "T1", tentativa: 1, motivo: "terceira-falha", abertaEm: "2026-12-26T10:00:00Z" }] },
    agora: Date.parse("2026-12-26T10:00:00Z") / 1000,
    newMode: true,
  });
  assert.equal(d.acao, "esperar", JSON.stringify(d));
  assert.deepEqual(d.dependentes, ["T2"]);
  // Crase escapada dentro do trecho é parte do comando (D-VEGA38-26).
  assert.equal(comandoDaVerificacao("`grep \\`x\\` a.txt`."), "grep \\`x\\` a.txt");
});

test("a tentativa seguinte à recusa leva o motivo, e a repetição para a task, pergunta e reabre com a resposta", (t) => {
  const w = world(t, { tasks: SAME_FILE });
  assert.equal(w.join("T1", w.deliver("F1", "T1", { "shared.txt": "um\n" })).acao, "juntada");
  const dir = w.line("F2");
  assert.equal(w.join("T2", w.deliver("F2", "T2", { "shared.txt": "dois\n" })).acao, "juncao-recusada");
  w.undo("F2", "T2");
  // A linha ainda não recebeu a junta: a refeita conflita de novo, pelo mesmo motivo.
  const again = w.deliver("F2", "T2", { "shared.txt": "tres\n" }, { attempt: 2 });
  const r = w.join("T2", again);
  assert.equal(r.acao, "perguntar", JSON.stringify(r));
  assert.equal(r.motivo, "juncao-repetida");
  w.undo("F2", "T2");
  w.receive("F2");
  assert.match(motivoDaRecusa(dir, "T2", 3, CYCLE).motivo, /conflito ao juntar em shared\.txt/);
  assert.deepEqual(heldByRepeatedRefusal(w.marks(dir)).map((h) => h.task), ["T2"]);
  registrarFalha({ repo: dir, ciclo: CYCLE, task: "T2", tentativa: 2, coberta: "recusada", motivo: "junte os dois textos" });
  assert.deepEqual(heldByRepeatedRefusal(w.marks(dir)), []);
  assert.match(motivoDaRecusa(dir, "T2", 3, CYCLE).motivo, /junte os dois textos/);
});

test("o desfazimento em cascata passa pela conferência e a repetição completa a junção", (t) => {
  const tasks = [
    { id: "T1", phase: "F1", verify: "test -f src/t1.mjs" },
    { id: "T2", phase: "F1", inputs: "T1", verify: "test -f src/t2.mjs" },
  ];
  const w = world(t, { tasks });
  assert.equal(w.join("T1", w.deliver("F1", "T1", T1_CODE)).acao, "juntada");
  const two = w.deliver("F1", "T2", T2_CODE);
  // Um `pre-push` de verdade na árvore que junta: nem a junção nem a cópia o rodam.
  const hooks = path.join(w.base, "hooks");
  write(hooks, "pre-push", `#!/bin/sh\ntouch "${path.join(w.base, "rodou")}"\n`);
  chmodSync(path.join(hooks, "pre-push"), 0o755);
  w.g("config", "core.hooksPath", hooks);
  assert.equal(w.join("T2", two).acao, "juntada");
  assert.ok(!existsSync(path.join(w.base, "rodou")), "o gancho não rodou");
  w.g("config", "core.hooksPath", "/dev/null");
  // Junção que avançou sem deixar a cópia: a repetição sobe a ponta.
  w.g("push", "-q", "origin", `:${JOINED}`);
  assert.equal(w.join("T2", two).acao, "ja-juntada");
  assert.equal(w.originRef(JOINED), w.tip());
  w.receive("F1");
  const r = w.join("T1", w.undo("F1", "T1").tip, { undo: true });
  assert.equal(r.acao, "juntada", JSON.stringify(r));
  assert.ok(!w.has("src/t1.mjs") && !w.has("src/t2.mjs"));
});

test("a entrega de desfazimento entra sem task conferida e tira o arquivo da ponta", (t) => {
  const w = world(t);
  assert.equal(w.join("T1", w.deliver("F1", "T1", T1_CODE)).acao, "juntada");
  assert.ok(w.has("src/t1.mjs"));
  w.receive("F1");
  const undone = w.undo("F1", "T1");
  const r = w.join("T1", undone.tip, { undo: true });
  assert.equal(r.acao, "juntada", JSON.stringify(r));
  assert.ok(!w.has("src/t1.mjs"));
  assert.deepEqual(w.done(), []);
});

test("a linha da condutora não junta, e a cópia juntada não anda para trás", (t) => {
  const w = world(t);
  const one = w.deliver("F1", "T1", T1_CODE);
  const two = w.deliver("F2", "T2", T2_CODE);
  const start = w.tip();
  assert.equal(w.join("T1", one).acao, "juntada");
  const joined = w.originRef(JOINED);
  assert.throws(() => joinDelivery({ repo: w.line("F2"), ciclo: CYCLE, task: "T2", sha: two }), (e) => e.codigo === "condutora-nao-junta");
  // A maestra de ramo atrás da cópia (troca de máquina) não a sobrescreve.
  w.g("reset", "-q", "--hard", start);
  assert.throws(() => w.join("T2", two), (e) => e.codigo === "junta-nao-avanca");
  assert.equal(w.tip(), start, "a recusa vem antes de mesclar");
  assert.equal(w.originRef(JOINED), joined);
});

test("commit com dado de paciente só no ramo da maestra não sobe na cópia juntada", (t) => {
  const w = world(t);
  const one = w.deliver("F1", "T1", T1_CODE);
  w.commit(w.repo, { ".agents/nota.md": PATIENT }, "nota com dado");
  w.commit(w.repo, { ".agents/nota.md": "sem dado\n" }, "apaga");
  assert.throws(() => w.join("T1", one), (e) => e.codigo === "varredura-recusou");
  assert.equal(w.originRef(JOINED), null);
});

/** A T1 entra, a F2 a recebe, e a T1 é desfeita e juntada: a linha da F2 segue com a marca conferida e o código. */
function undoneOnBranch(w) {
  assert.equal(w.join("T1", w.deliver("F1", "T1", T1_CODE)).acao, "juntada");
  w.receive("F1");
  w.receive("F2");
  assert.equal(w.join("T1", w.undo("F1", "T1").tip, { undo: true }).acao, "juntada");
  assert.ok(!w.has("src/t1.mjs"));
}

const USES_T1 = { "src/t2.mjs": `${importing("{ one }", "t1.mjs")}export const two = one + 1;\n` };

test("task que usa origem já desfeita no ramo é recusada", (t) => {
  // Pelo import, que a junção mede, e pelo plano, que já declara a dependência.
  for (const [inputs, changes] of [[undefined, USES_T1], ["T1", T2_CODE]]) {
    const w = world(t, { tasks: [TWO[0], { ...TWO[1], inputs }] });
    undoneOnBranch(w);
    const before = w.tree();
    const r = w.join("T2", w.deliver("F2", "T2", changes));
    assert.equal(r.acao, "juncao-recusada", JSON.stringify(r));
    assert.equal(r.motivo, "dependencia-fora-do-ramo");
    assert.deepEqual(r.origens, ["T1"]);
    assert.equal(w.tree(), before);
    assert.ok(!w.has("src/t2.mjs"));
  }
});

test("a entrega de desfazimento não leva ao ramo quem usa a origem desfeita", (t) => {
  const w = world(t, { tasks: [...TWO, { id: "T3", phase: "F2" }] });
  undoneOnBranch(w);
  w.deliver("F2", "T2", USES_T1);
  w.deliver("F2", "T3", { "src/t3.mjs": "export const three = 3;\n" });
  const r = w.join("T3", w.undo("F2", "T3").tip, { undo: true });
  assert.equal(r.acao, "juncao-recusada", JSON.stringify(r));
  assert.equal(r.motivo, "dependencia-fora-do-ramo");
  assert.equal(r.task, "T2", "a recusa é de quem usa, e a condutora a vê");
  assert.ok(!w.has("src/t2.mjs"));
  w.receive("F2");
  const line = w.line("F2");
  assert.deepEqual([...openRefusals(line, w.marks(line)).keys()], ["T2"]);
});

test("origem que saiu do plano: quem a usa é recusado e o laço diz que travou", async (t) => {
  const w = world(t, { adapter: true });
  assert.equal(w.join("T1", w.deliver("F1", "T1", T1_CODE)).acao, "juntada");
  w.receive("F1");
  w.receive("F2");
  // O plano perde a T1 antes de o desfazimento entrar: a linha recebe o plano novo e o código velho.
  w.commit(w.repo, { [PLAN]: planText([TWO[1]]) }, "plano sem a T1");
  w.g("push", "-q", "origin", `HEAD:${JOINED}`);
  w.receive("F2");
  assert.equal(w.join("T1", w.undo("F1", "T1").tip, { undo: true }).acao, "juntada");
  const r = w.join("T2", w.deliver("F2", "T2", USES_T1));
  assert.equal(r.acao, "juncao-recusada", JSON.stringify(r));
  assert.deepEqual(r.origens, ["T1"]);
  assert.match(r.detalhe, /saiu do plano/);

  // A condutora da F2 viva: sem ela o laço a abre antes de dizer que travou.
  const entry = { condutoras: [{ fase: "F2", sessao: "s-F2" }] };
  const state = await readLoopState({ repo: w.repo, ciclo: CYCLE, gh: () => "[]", entry });
  let last;
  for (let i = 0; i < 10; i++) {
    last = nextMaestraStep(state);
    if (last.acao === "travado" || last.acao === "esperar") break;
    state.sent.add(last.chave);
  }
  assert.equal(last.acao, "travado", JSON.stringify(last));
  assert.deepEqual(last.motivos[0].tasks, ["T2"]);

  // A linha anda (recebe a recusa, desfaz): o laço segue dizendo que travou.
  w.receive("F2");
  w.undo("F2", "T2");
  const later = await readLoopState({ repo: w.repo, ciclo: CYCLE, gh: () => "[]", entry });
  for (let i = 0; i < 10; i++) {
    last = nextMaestraStep(later);
    if (last.acao === "travado" || last.acao === "esperar") break;
    later.sent.add(last.chave);
  }
  assert.equal(last.acao, "travado", JSON.stringify(last));
});

test("origem que saiu do plano segue recusada com a linha já sem o código dela", (t) => {
  // O uso escrito antes e depois de a linha receber o desfazimento.
  for (const writtenBefore of [true, false]) {
    const w = world(t);
    assert.equal(w.join("T1", w.deliver("F1", "T1", T1_CODE)).acao, "juntada");
    w.receive("F1");
    w.receive("F2");
    let sha = writtenBefore ? w.deliver("F2", "T2", USES_T1) : null;
    w.commit(w.repo, { [PLAN]: planText([TWO[1]]) }, "plano sem a T1");
    assert.equal(w.join("T1", w.undo("F1", "T1").tip, { undo: true }).acao, "juntada");
    w.receive("F2");
    sha = writtenBefore ? gitIn(w.line("F2"))("rev-parse", "HEAD") : w.deliver("F2", "T2", USES_T1);
    const r = w.join("T2", sha);
    assert.equal(r.acao, "juncao-recusada", `${writtenBefore}: ${JSON.stringify(r)}`);
    assert.deepEqual(r.origens, ["T1"]);
    assert.ok(!w.has("src/t2.mjs"));
  }
});

/** As ações do laço até ele parar, com a condutora da F2 viva. */
async function loopActions(w) {
  const state = await readLoopState({ repo: w.repo, ciclo: CYCLE, gh: () => "[]", entry: { condutoras: [{ fase: "F2", sessao: "s-F2" }] } });
  const actions = [];
  for (let i = 0; i < 10; i++) {
    const a = nextMaestraStep(state);
    actions.push(a);
    if (a.acao === "travado" || a.acao === "esperar") break;
    state.sent.add(a.chave);
  }
  return { state, actions };
}

test("a recusa é de quem usa a origem, não da task entregue junto", async (t) => {
  const w = world(t, { tasks: [...TWO, { id: "T3", phase: "F2" }] });
  undoneOnBranch(w);
  w.deliver("F2", "T2", USES_T1);
  const r = w.join("T3", w.deliver("F2", "T3", { "src/t3.mjs": "export const three = 3;\n" }));
  assert.equal(r.acao, "juncao-recusada", JSON.stringify(r));
  assert.equal(r.task, "T2");
  // A linha recebe o ramo antes de consertar: a ponta anda, e nada dela se junta de novo.
  const joinsOf = async () => (await loopActions(w)).actions.filter((a) => a.acao === "juntar").map((a) => a.task);
  assert.deepEqual(await joinsOf(), []);
  w.receive("F2");
  assert.deepEqual(await joinsOf(), []);
  w.commit(w.line("F2"), { "src/nota.mjs": "export const fix = 1;\n" }, `${CYCLE}-F2/T2 — conserto sem conferir`);
  w.push(w.line("F2"));
  assert.ok(!(await loopActions(w)).state.done.has("T2"), "presa não é feita");
  w.undo("F2", "T2");
  assert.ok((await joinsOf()).includes("T3"));
});

test("recusa já resolvida não volta a travar quando a task é desfeita por outro motivo", async (t) => {
  const w = world(t);
  assert.equal(w.join("T1", w.deliver("F1", "T1", T1_CODE)).acao, "juntada");
  w.receive("F1");
  w.receive("F2");
  w.commit(w.repo, { [PLAN]: planText([TWO[1]]) }, "plano sem a T1");
  assert.equal(w.join("T1", w.undo("F1", "T1").tip, { undo: true }).acao, "juntada");
  assert.equal(w.join("T2", w.deliver("F2", "T2", USES_T1)).acao, "juncao-recusada");
  w.receive("F2");
  w.undo("F2", "T2");
  assert.equal(w.join("T2", w.deliver("F2", "T2", T2_CODE, { attempt: 2 })).acao, "juntada");
  w.receive("F2");
  assert.equal(w.join("T2", w.undo("F2", "T2").tip, { undo: true }).acao, "juntada");
  assert.deepEqual((await loopActions(w)).state.orphaned, []);
});

test("quem entrou de carona depois da recusa não volta a travar ao ser desfeita", async (t) => {
  const w = world(t, { tasks: [...TWO, { id: "T3", phase: "F2" }] });
  assert.equal(w.join("T1", w.deliver("F1", "T1", T1_CODE)).acao, "juntada");
  w.receive("F1");
  w.receive("F2");
  w.commit(w.repo, { [PLAN]: planText([TWO[1], { id: "T3", phase: "F2" }]) }, "plano sem a T1");
  assert.equal(w.join("T1", w.undo("F1", "T1").tip, { undo: true }).acao, "juntada");
  assert.equal(w.join("T2", w.deliver("F2", "T2", USES_T1)).acao, "juncao-recusada");
  w.receive("F2");
  w.undo("F2", "T2");
  w.deliver("F2", "T2", T2_CODE, { attempt: 2 });
  assert.equal(w.join("T3", w.deliver("F2", "T3", { "src/t3.mjs": "export const three = 3;\n" })).acao, "juntada");
  w.receive("F2");
  // Saem juntas, numa entrega em nome da T3: a T2 não ganha marca de junção própria.
  w.undo("F2", "T2");
  assert.equal(w.join("T3", w.undo("F2", "T3").tip, { undo: true }).acao, "juntada");
  assert.ok(!w.has("src/t2.mjs"));
  assert.deepEqual((await loopActions(w)).state.orphaned, []);
});

test("a dependência medida numa recusa segue cobrada na entrega seguinte", (t) => {
  const w = world(t);
  assert.equal(w.join("T2", w.deliver("F2", "T2", USES_T1)).motivo, "dependencia-fora-do-ramo");
  w.receive("F2");
  const r = w.join("T2", w.deliver("F2", "T2", { "src/t2.mjs": `${USES_T1["src/t2.mjs"]}// de novo\n` }, { attempt: 2 }));
  assert.equal(r.recusa, "dependencia-fora-do-ramo", JSON.stringify(r));
  assert.ok(!w.has("src/t2.mjs"));
});

test("origem que entra na mesma junção continua aceita", (t) => {
  const w = world(t);
  undoneOnBranch(w);
  // A T1 refeita e quem a usa, na mesma entrega.
  w.receive("F1");
  w.deliver("F1", "T1", T1_CODE, { attempt: 2 });
  const r = w.join("T2", w.deliver("F1", "T2", USES_T1));
  assert.equal(r.acao, "juntada", JSON.stringify(r));
  assert.ok(w.has("src/t1.mjs") && w.has("src/t2.mjs"));
});

const BANK = [
  { id: "T1", phase: "F1", outputs: ["supabase/migrations/20260101000001_t1.sql"] },
  { id: "T2", phase: "F2", inputs: "T1", outputs: ["supabase/migrations/20260101000002_t2.sql"] },
];

test("origem desfeita não conta como feita no portão do banco", (t) => {
  const w = world(t, { tasks: BANK, adapter: true });
  assert.equal(w.join("T1", w.deliver("F1", "T1", { [BANK[0].outputs[0]]: "create table a (id int);\n" })).acao, "juntada");
  w.receive("F1");
  w.receive("F2");
  assert.equal(w.join("T1", w.undo("F1", "T1").tip, { undo: true }).acao, "juntada");
  const r = w.join("T2", w.deliver("F2", "T2", { [BANK[1].outputs[0]]: "alter table a add b int;\n" }));
  assert.equal(r.acao, "juncao-recusada", JSON.stringify(r));
  assert.equal(r.motivo, "dependencia-fora-do-ramo");
  assert.ok(!w.has(BANK[1].outputs[0]));
});

test("a task irmã que entra não apaga a recusa de quem ficou de fora", async (t) => {
  const w = world(t, { tasks: [...TWO, { id: "T3", phase: "F2" }] });
  assert.equal(w.join("T1", w.deliver("F1", "T1", T1_CODE)).acao, "juntada");
  w.receive("F1");
  w.receive("F2");
  w.commit(w.repo, { [PLAN]: planText([TWO[1], { id: "T3", phase: "F2" }]) }, "plano sem a T1");
  assert.equal(w.join("T1", w.undo("F1", "T1").tip, { undo: true }).acao, "juntada");
  assert.equal(w.join("T2", w.deliver("F2", "T2", USES_T1)).acao, "juncao-recusada");
  w.receive("F2");
  w.undo("F2", "T2");
  // A T3 leva ao histórico do ramo a conferência velha da T2, já desfeita.
  assert.equal(w.join("T3", w.deliver("F2", "T3", { "src/t3.mjs": "export const three = 3;\n" })).acao, "juntada");
  assert.deepEqual((await loopActions(w)).state.orphaned, ["T2"]);
});

test("desfazer não deixa no ramo quem usa a task desfeita e a linha não conhece", async (t) => {
  const w = world(t);
  assert.equal(w.join("T1", w.deliver("F1", "T1", T1_CODE)).acao, "juntada");
  w.receive("F1");
  w.receive("F2");
  assert.equal(w.join("T2", w.deliver("F2", "T2", { ...T2_CODE, "src/t1.mjs": `${Object.values(T1_CODE)[0]}export const extra = 1;\n` })).acao, "juntada");
  w.g("commit", "-q", "--allow-empty", "-m", "Conducao: T2 dependencia", "-m", "Conducao-Task: T2\nConducao-Origem-Da-Dependencia: T1\nConducao-Arquivo: src/t1.mjs");
  const tip = w.tip();
  // A linha da F1 desfaz a T1 sem ter recebido a T2.
  const r = w.join("T1", w.undo("F1", "T1").tip, { undo: true });
  assert.equal(r.acao, "juncao-recusada", JSON.stringify(r));
  assert.equal(r.motivo, "dependente-no-ramo");
  assert.match(r.detalhe, /T2 já está no ramo e usa T1/);
  assert.ok(w.has("src/t1.mjs") && w.has("src/t2.mjs"), tip);
  // A saída: a dependente sai na linha da fase dela, e o desfazimento se entrega de novo.
  const entry = { condutoras: [{ fase: "F1", sessao: "s-F1" }, { fase: "F2", sessao: "s-F2" }] };
  const step = async () => nextMaestraStep(await readLoopState({ repo: w.repo, ciclo: CYCLE, gh: () => "[]", entry }));
  const out = await step();
  assert.deepEqual([out.para, out.mensagem], ["s-F2", "undo-delivery T2 (dependente-no-ramo)"], JSON.stringify(out));
  assert.equal(w.join("T2", w.undo("F2", "T2").tip, { undo: true }).acao, "juntada");
  const back = await step();
  assert.equal(back.para, "s-F1", JSON.stringify(back));
  assert.match(back.mensagem, /T1: quem usava T1 já saiu do ramo/);
  w.receive("F1");
  const again = w.join("T1", gitIn(w.line("F1"))("rev-parse", "HEAD"), { undo: true });
  assert.equal(again.acao, "juntada", JSON.stringify(again));
  assert.ok(!w.has("src/t1.mjs") && !w.has("src/t2.mjs"));
});
