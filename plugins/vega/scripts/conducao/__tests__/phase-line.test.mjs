// destino: porta sempre
/**
 * phase-line.test.mjs — a linha de cada fase no modo novo e a varredura antes de subir (VEGA-38 T21).
 *
 * Repositório com origin bare em pasta temporária e hooks desligados (salvo o teste do gancho). Cada
 * condutora é uma árvore destacada do mesmo clone, como na condução. O dado de paciente e o segredo
 * das fixtures são montados em tempo de execução: nada aqui casa a varredura.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { rodar } from "./in-process.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../../../../..");
const SCRIPT = path.resolve(HERE, "../conducao.mjs");
// Os caminhos do varredor como o verbo os calcula, pelo lugar do plugin: ele muda no plugin exportado.
const CONDUCAO = path.resolve(HERE, "..");
const inTree = (rel) => path.relative(path.resolve(CONDUCAO, "../../../../.."), path.resolve(CONDUCAO, rel)).split(path.sep).join("/");
const SCANNER = inTree("range-scan.mjs");
const SCANNER_FILE = path.join(CONDUCAO, "range-scan.mjs");
const CYCLE = "TESTE-1-linha";
const PLAN = `.agents/ciclo/teste/${CYCLE}/canonico.md`;

// Os dois dígitos verificadores, calculados aqui: o número só existe em tempo de execução.
const digit = (base) => {
  const sum = [...base].reduce((acc, d, i) => acc + Number(d) * (base.length + 1 - i), 0);
  return String(((sum * 10) % 11) % 10);
};
const BASE = "111444777";
const CPF = BASE + digit(BASE) + digit(BASE + digit(BASE));
// Fora da árvore do projeto (plugin exportado) não há gancho nem gate de território para exercitar.
const EXPORTED = !existsSync(path.join(ROOT, ".husky/pre-push"));
const SECRET = `API_${"TOKEN"}=${"a1b2c3d4e5".repeat(3)}`;

const task = (id, phase, { inputs = "`README.md`", extra = [] } = {}) =>
  [
    `#### ${id} — tarefa ${id}`,
    "",
    `- **Objetivo:** tarefa ${id}`,
    "- **satisfies:** [AC-TESTE1-1]",
    `- **Inputs:** ${inputs}`,
    `- **Outputs:** \`src/${id.toLowerCase()}.mjs\` (create)`,
    "- **Estação:** servidor",
    "- **Independente:** sim",
    ...extra.map((e) => `- ${e}`),
    "- **Steps:** faz",
    `- **Verificação:** \`echo ${id}\`.`,
    "- **Esperado:** exit 0.",
    "- **Falha-se:** exit 1.",
    `- **Commit:** \`${CYCLE}-${phase}/${id} — tarefa ${id}\``,
    "",
  ].join("\n");

/** F1 (T1) e F2 (T2 solta, T3 depende da T1): as duas abrem juntas. */
const planText = () =>
  [
    "---",
    `cycle: ${CYCLE}`,
    "opened: 2026-12-01",
    "---",
    "",
    "## 1. Goal",
    "",
    "**Largura do ciclo:** 2",
    "",
    "## 3. Tasks",
    "",
    "### F1 — fase F1 (**Modelo:** sonnet)",
    "",
    task("T1", "F1"),
    "### F2 — fase F2 (**Modelo:** sonnet)",
    "",
    task("T2", "F2"),
    task("T3", "F2", { inputs: "T1" }),
    "## 4. Pronto",
    "",
  ].join("\n");

function world(t, { newMode = true } = {}) {
  const base = pastaTemporaria("phase-line-");
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const origin = path.join(base, "origin.git");
  const repo = path.join(base, "repo");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  const git = (dir) => (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const g = git(repo);
  g("config", "user.name", "teste");
  g("config", "user.email", "teste@example.invalid");
  g("config", "commit.gpgsign", "false");
  g("config", "core.hooksPath", "/dev/null");
  g("remote", "add", "origin", origin);
  writeFileSync(path.join(repo, "README.md"), "x\n");
  g("add", ".");
  g("commit", "-q", "-m", "base");
  g("push", "-q", "origin", "main");
  g("switch", "-q", "-c", `ciclo-${CYCLE}`);
  mkdirSync(path.join(repo, path.dirname(PLAN)), { recursive: true });
  writeFileSync(path.join(repo, PLAN), planText());
  g("add", ".");
  g("commit", "-q", "-m", "plano");
  const empty = (dir, ...paragraphs) => git(dir)("commit", "-q", "--allow-empty", ...paragraphs.flatMap((p) => ["-m", p]));
  if (newMode) empty(repo, "Conducao: ciclo ramo maestra", `Conducao-Ciclo-Id: ${CYCLE}`);
  const blob = g("rev-parse", `HEAD:${PLAN}`);
  empty(repo, "Conducao: F1 autorizada", "sim do operador", `Conducao-Plano: ${blob}\nConducao-Ciclo: sim`);
  g("push", "-q", "origin", `ciclo-${CYCLE}`);
  g("switch", "-q", "main");
  /** A árvore de uma condutora: destacada na ponta do ramo, como a linha da fase. */
  const tree = (name) => {
    const dir = path.join(base, name);
    g("worktree", "add", "-q", "--detach", dir, `ciclo-${CYCLE}`);
    return dir;
  };
  const commit = (dir, file, text, msg) => {
    mkdirSync(path.join(dir, path.dirname(file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
    git(dir)("add", "-f", "--", file);
    git(dir)("commit", "-q", "-m", msg);
    return git(dir)("rev-parse", "HEAD");
  };
  const authorize = (dir, phase) => empty(dir, `Conducao: ${phase} autorizada`, "sim do operador", `Conducao-Plano: ${blob}`);
  const conferred = (dir, id) =>
    empty(dir, `Conducao: ${id} conferida`, `Conducao-Task: ${id}\nConducao-Sha-Filha: 0000000\nConducao-Sessao-Filha: -\nConducao-Nonce: n\nConducao-Verificacao: verde`);
  const originRef = (ref) => {
    const r = spawnSync("git", ["-C", origin, "rev-parse", "-q", "--verify", ref], { encoding: "utf8" });
    return r.status === 0 ? r.stdout.trim() : null;
  };
  /** A ponta juntada, como a maestra a publicará: as linhas mescladas sobre o ramo. */
  const join = (...lines) => {
    const dir = path.join(base, `join-${lines.length}-${Date.now()}`);
    g("fetch", "-q", "origin");
    g("worktree", "add", "-q", "--detach", dir, `origin/ciclo-${CYCLE}`);
    for (const phase of lines) {
      git(dir)("fetch", "-q", "origin", `refs/conducao-linha/${CYCLE}/${phase}`);
      git(dir)("merge", "-q", "--no-ff", "--no-edit", "FETCH_HEAD");
    }
    git(dir)("push", "-q", "-f", "origin", `HEAD:refs/conducao-junta/${CYCLE}`);
    return git(dir)("rev-parse", "HEAD");
  };
  return { base, origin, repo, g, git, tree, commit, empty, authorize, conferred, originRef, join, blob };
}

function run(dir, args) {
  const r = rodar([...args, "--repo", dir, "--ciclo", CYCLE]);
  return { ...r, json: r.stdout.trim() ? JSON.parse(r.stdout.trim().split("\n").at(-1)) : null };
}

function next(dir, phase, input = { filhas: [] }) {
  const r = run(dir, ["proximo", ...(phase ? ["--fase", phase] : []), "--entrada", JSON.stringify(input)]);
  assert.equal(r.status, 0, r.stderr);
  return r.json;
}

const push = (dir) => run(dir, ["empurrar-copia"]);
const opened = (a) => (a.tarefas ?? []).map((x) => x.task);
const line = (phase) => `refs/conducao-linha/${CYCLE}/${phase}`;

test("duas fases respondem ao mesmo tempo, cada uma com a sua task", (t) => {
  const w = world(t);
  const f1 = w.tree("f1");
  const f2 = w.tree("f2");
  assert.deepEqual(opened(next(f1, "F1")), ["T1"]);
  // A F2 herda o sim do ciclo; autorizada na linha dela, abre a task dela.
  const inherit = next(f2, "F2");
  assert.equal(inherit.acao, "herdar-autorizacao");
  assert.equal(inherit.fase, "F2");
  w.authorize(f2, "F2");
  assert.deepEqual(opened(next(f2, "F2")), ["T2"]);
  assert.deepEqual(opened(next(f1, "F1")), ["T1"]);
});

test("a autorização de uma fase não apaga a da outra", (t) => {
  const w = world(t);
  const f1 = w.tree("f1");
  const f2 = w.tree("f2");
  next(f1, "F1");
  next(f2, "F2");
  w.authorize(f2, "F2");
  assert.equal(push(f2).status, 0);
  w.join("F2");
  // A F1 recebe a autorização mais nova, da F2, e segue com a dela. Sem --fase, a árvore lembra a sua.
  const a = next(f1, null);
  assert.equal(a.acao, "abrir", JSON.stringify(a));
  assert.deepEqual(opened(a), ["T1"]);
});

test("a fase vê a task da outra depois de juntada, e não antes", (t) => {
  const w = world(t);
  const f1 = w.tree("f1");
  const f2 = w.tree("f2");
  next(f1, "F1");
  next(f2, "F2");
  w.authorize(f2, "F2");
  // O caso que abre o processo de verdade: confere o código de saída que o shell vê.
  const other = spawnSync(process.execPath, [SCRIPT, "proximo", "--fase", "F1", "--repo", f2, "--ciclo", CYCLE], { encoding: "utf8" });
  assert.equal(other.status, 1, other.stdout + other.stderr);
  assert.match(other.stdout + other.stderr, /linha da F2, não da F1/);
  w.conferred(f2, "T2");
  const before = next(f2, "F2");
  assert.equal(before.motivo, "aguardando-outra-fase", JSON.stringify(before));
  assert.deepEqual(before.esperaDe, ["T1"]);
  w.conferred(f1, "T1");
  assert.equal(push(f1).status, 0);
  assert.equal(next(f2, "F2").motivo, "aguardando-outra-fase", "empurrada e não juntada, a F2 não vê");
  w.join("F1");
  assert.deepEqual(opened(next(f2, "F2")), ["T3"]);
});

test("no modo novo a passagem não é emitida", (t) => {
  const w = world(t);
  const f1 = w.tree("f1");
  next(f1, "F1");
  w.conferred(f1, "T1");
  assert.equal(push(f1).status, 0);
  const head = w.git(f1)("rev-parse", "HEAD");
  const closing = next(f1, "F1", { filhas: [], ci: { sha: head, veredito: "verde", run: "1" } });
  assert.equal(closing.acao, "encerrar-sessao");
  assert.equal(closing.depois, "fim");
  assert.equal(run(f1, ["encerrar-sessao", "--fase", "F1", "--nonce", closing.nonce]).status, 0);
  assert.doesNotMatch(w.git(f1)("log", "-1", "--format=%B"), /Conducao-Depois/);
  const after = next(f1, "F1");
  assert.equal(after.acao, "esperar");
  assert.equal(after.motivo, "fase-encerrada");
});

test("ciclo sem a marca segue o caminho antigo", (t) => {
  const w = world(t, { newMode: false });
  const f1 = w.tree("f1");
  const a = next(f1, null);
  assert.deepEqual(opened(a), ["T1"]);
  assert.equal(push(f1).status, 0);
  assert.equal(w.originRef(`refs/conducao/${CYCLE}/copia`), w.git(f1)("rev-parse", "HEAD"));
  assert.equal(w.originRef(line("F1")), null);
});

test("a condutora só encerra com rodada verde que contém o fechamento", (t) => {
  const w = world(t);
  const f1 = w.tree("f1");
  next(f1, "F1");
  const beforeClosing = w.git(f1)("rev-parse", "HEAD");
  w.conferred(f1, "T1");
  const head = w.git(f1)("rev-parse", "HEAD");
  for (const ci of [undefined, { sha: beforeClosing, veredito: "verde", run: "1" }, { sha: head, veredito: "vermelho", run: "2" }]) {
    const a = next(f1, "F1", { filhas: [], ...(ci ? { ci } : {}) });
    assert.equal(a.acao, "esperar", JSON.stringify(ci));
    assert.equal(a.motivo, "ci-pendente");
  }
  assert.equal(next(f1, "F1", { filhas: [], ci: { sha: head, veredito: "verde", run: "3" } }).acao, "encerrar-sessao");
});

test("commit com dado de paciente não entra na linha nem na cópia, mesmo apagado no seguinte", (t) => {
  const w = world(t);
  const f1 = w.tree("f1");
  next(f1, "F1");
  assert.equal(push(f1).status, 0);
  const sent = w.originRef(line("F1"));
  // A tentativa da operária: chega ao origin por fora do gancho, e o `trazer` a recusa.
  const opening = run(f1, ["abrir", "T1", "--tentativa", "1", "--nonce", next(f1, "F1").tarefas[0].nonce, "--modo-maestra", "auto"]);
  assert.equal(opening.json.acao, "aberta", opening.stderr + opening.stdout);
  const brief = w.git(f1)("log", "-1", "--format=%b", opening.json.brief.commit);
  assert.doesNotMatch(brief, new RegExp(`\\+refs/conducao/${CYCLE}/copia:`));
  assert.match(brief, new RegExp(`\\+${line("F1")}:`));
  const child = w.tree("child");
  w.git(child)("switch", "-q", "--detach", opening.json.marcador);
  w.commit(child, ".agents/nota.md", `cpf ${CPF}\n`, "com dado");
  w.commit(child, ".agents/nota.md", "limpo\n", "apaga");
  w.git(child)("push", "-q", "origin", `HEAD:${opening.json.ref}`);
  // Como na condução: a filha avisa (commit filho da ponta) e quem conduz lê o aviso antes de trazer.
  const notice = `refs/conducao-aviso/${CYCLE}/T1/1`;
  const note = w.git(child)("commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", `T1-OK 0000000 ${opening.json.nonce}`);
  w.git(child)("push", "-q", "origin", `${note}:${notice}`);
  w.git(f1)("fetch", "-q", "origin", notice);
  w.git(f1)("update-ref", `refs/conducao-local/${CYCLE}/aviso/T1/1`, note);
  const head = w.git(f1)("rev-parse", "HEAD");
  const brought = run(f1, ["trazer", "T1", "--tentativa", "1"]);
  assert.equal(brought.json.acao, "devolver-a-filha", brought.stderr + brought.stdout);
  assert.equal(brought.json.motivo, "dado-na-tentativa");
  assert.equal(brought.json.referenciaApagada, true);
  assert.equal(w.originRef(opening.json.ref), null);
  assert.equal(w.originRef(notice), null);
  assert.equal(w.git(f1)("rev-parse", "HEAD"), head);
  assert.doesNotMatch(brought.stdout + brought.stderr, new RegExp(CPF));
  // E na linha: o commit local com o dado, apagado no seguinte, não sobe.
  w.commit(f1, ".agents/nota.md", `cpf ${CPF}\n`, "com dado");
  w.commit(f1, ".agents/nota.md", "limpo\n", "apaga");
  const refused = push(f1);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /\.agents\/nota\.md:1\s+cpf/);
  assert.doesNotMatch(refused.stdout + refused.stderr, new RegExp(CPF));
  assert.equal(w.originRef(line("F1")), sent);
});

test("referência com segredo não sobe", (t) => {
  const w = world(t);
  const f1 = w.tree("f1");
  next(f1, "F1");
  w.commit(f1, "src/env.mjs", `// ${SECRET}\n`, "segredo");
  const refused = push(f1);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /src\/env\.mjs:1\s+sensitive-assignment/);
  assert.equal(w.originRef(line("F1")), null);
  // Com o marcador de fixture do gate de commit, a mesma linha passa.
  w.git(f1)("reset", "-q", "--hard", "HEAD~1");
  w.commit(f1, "src/env.mjs", `// ${SECRET} ${"SECRETS-SCAN"}-FIXTURE\n`, "fixture");
  assert.equal(push(f1).status, 0);
});

/** Um `range-scan.mjs` de mentira no origin/main, com as duas fontes que o verbo copia junto. */
function fakeScannerOnMain(w, body) {
  w.g("switch", "-q", "main");
  w.commit(w.repo, inTree("../../../../scripts/phi-scan-staged.mjs"), "export {};\n", "fontes");
  w.commit(w.repo, inTree("../../../../scripts/lib/varredura-phi-segredo.mjs"), "export {};\n", "fontes");
  w.commit(w.repo, SCANNER, body, "varredor");
  w.g("push", "-q", "origin", "main");
}

test("varredor que não roda recusa o push", (t) => {
  const w = world(t);
  const f1 = w.tree("f1");
  next(f1, "F1");
  fakeScannerOnMain(w, "throw new Error('quebrado');\n");
  const refused = push(f1);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /não rodou/);
  assert.equal(w.originRef(line("F1")), null);
});

test("ponta de antes sem o varredor usa o da main", (t) => {
  const w = world(t);
  const f1 = w.tree("f1");
  next(f1, "F1");
  const first = push(f1);
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stderr, /da árvore que roda o verbo/);
  fakeScannerOnMain(w, "process.stdout.write('varredor-da-main');\nprocess.exit(2);\n");
  w.commit(f1, "src/a.mjs", "1\n", "a");
  const refused = push(f1);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /range-scan de refs\/remotes\/origin\/main/);
  assert.match(refused.stderr, /varredor-da-main/);
});

test("push direto da operária com dado de paciente é recusado pelo gancho", { skip: EXPORTED }, (t) => {
  const w = world(t);
  // O gancho real, só o bloco da varredura (o resto chama guards do repositório), com o varredor ao lado.
  const home = path.join(w.base, "home");
  const hook = readFileSync(path.join(ROOT, ".husky/pre-push"), "utf8");
  const block = /# >>> varredura-da-conducao[\s\S]*?# <<< varredura-da-conducao\n/.exec(hook)?.[0];
  assert.ok(block, "o .husky/pre-push tem o bloco da varredura");
  mkdirSync(path.join(home, ".husky"), { recursive: true });
  writeFileSync(path.join(home, ".husky/pre-push"), `#!/usr/bin/env sh\nrefs=$(cat)\n${block}`);
  chmodSync(path.join(home, ".husky/pre-push"), 0o755);
  for (const f of [SCANNER, ".claude/scripts/phi-scan-staged.mjs", ".claude/scripts/lib/varredura-phi-segredo.mjs"]) {
    mkdirSync(path.dirname(path.join(home, f)), { recursive: true });
    cpSync(path.join(ROOT, f), path.join(home, f));
  }
  const child = w.tree("child");
  w.g("config", "core.hooksPath", path.join(home, ".husky"));
  const ref = `refs/conducao/${CYCLE}/T1/1`;
  const send = () => spawnSync("git", ["-C", child, "push", "origin", `HEAD:${ref}`], { encoding: "utf8" });
  w.commit(child, "src/limpo.mjs", "1\n", "limpo");
  const clean = send();
  assert.equal(clean.status, 0, clean.stderr);
  w.commit(child, ".agents/nota.md", `cpf ${CPF}\n`, "com dado");
  const dirty = send();
  assert.notEqual(dirty.status, 0);
  assert.match(dirty.stderr, /\.agents\/nota\.md:1\s+cpf/);
  assert.doesNotMatch(dirty.stdout + dirty.stderr, new RegExp(CPF));
  // Push que só apaga a referência passa.
  assert.equal(spawnSync("git", ["-C", child, "push", "origin", `:${ref}`]).status, 0);
});

test("dado na mensagem, no nome do arquivo, em imagem ou em merge é recusado sem ser impresso", (t) => {
  const w = world(t);
  const f1 = w.tree("f1");
  const g = w.git(f1);
  const scan = () => spawnSync(process.execPath, [SCANNER_FILE, "--repo", f1, "--tip", g("rev-parse", "HEAD")], { encoding: "utf8" });
  const refusedWith = (pattern) => {
    const r = scan();
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stdout, pattern);
    assert.doesNotMatch(r.stdout + r.stderr, new RegExp(CPF));
    g("reset", "-q", "--hard", `origin/ciclo-${CYCLE}`);
  };
  assert.equal(scan().status, 0);
  w.empty(f1, `paciente ${CPF}`);
  refusedWith(/mensagem: cpf/);
  w.commit(f1, `src/${CPF}.txt`, "nada\n", "nome");
  refusedWith(/nome de arquivo: cpf/);
  w.commit(f1, "docs/fora.md", `cpf ${CPF}\n`, "fora do território");
  g("mv", "docs/fora.md", ".agents/dentro.md");
  g("commit", "-q", "-m", "move para dentro");
  // Sem o gate de território (plugin exportado) todo arquivo é território: o dado é acusado já no
  // primeiro caminho, e a mudança de lugar, de conteúdo idêntico, não se relê.
  const territory = existsSync(path.join(CONDUCAO, "../../../../scripts/phi-scan-staged.mjs"));
  refusedWith(territory ? /\.agents\/dentro\.md:1\s+cpf/ : /docs\/fora\.md:1\s+cpf/);
  w.commit(f1, ".agents/foto.png", "x", "imagem");
  refusedWith(/\.agents\/foto\.png:0\s+PHI-IMAGE-BINARY/);
  // O merge que acrescenta uma linha que nenhum pai tem.
  w.commit(f1, "src/lado.mjs", "1\n", "lado");
  const side = g("rev-parse", "HEAD");
  g("reset", "-q", "--hard", `origin/ciclo-${CYCLE}`);
  w.commit(f1, "src/meu.mjs", "2\n", "meu");
  g("merge", "-q", "--no-ff", "--no-commit", side);
  writeFileSync(path.join(f1, ".agents/juntado.md"), `cpf ${CPF}\n`);
  g("add", "-f", ".agents/juntado.md");
  g("commit", "-q", "-m", "merge");
  refusedWith(/\.agents\/juntado\.md:1\s+cpf/);
});

test("a linha que recebeu a ponta juntada mantém só os commits dela no first-parent", (t) => {
  const w = world(t);
  const f1 = w.tree("f1");
  const f2 = w.tree("f2");
  next(f1, "F1");
  next(f2, "F2");
  w.commit(f1, "src/t1.mjs", "1\n", `${CYCLE}-F1/T1 — da F1`);
  assert.equal(push(f1).status, 0);
  w.join("F1");
  next(f2, "F2");
  const own = w.git(f2)("log", "--first-parent", "--format=%s", `origin/ciclo-${CYCLE}..HEAD`).split("\n");
  assert.deepEqual(own, [`Linha de F2 recebe a ponta juntada de ${CYCLE}`]);
  assert.equal(w.git(f2)("rev-list", "--parents", "-n", "1", "HEAD").split(" ").length, 3, "merge, nunca avanço rápido");
  assert.equal(w.originRef(line("F2")), w.git(f2)("rev-parse", "HEAD"), "a linha sobe na hora");
  // Conflito aborta a mescla e nomeia a task da linha.
  w.commit(f2, "src/t1.mjs", "2\n", `${CYCLE}-F2/T2 — mesma linha`);
  w.commit(f1, "src/t1.mjs", "3\n", `${CYCLE}-F1/T1 — outra vez`);
  assert.equal(push(f1).status, 0);
  w.join("F1");
  const head = w.git(f2)("rev-parse", "HEAD");
  const conflict = next(f2, "F2");
  assert.equal(conflict.acao, "conflito-na-junta");
  assert.deepEqual(conflict.tasks, ["T2"]);
  assert.equal(w.git(f2)("rev-parse", "HEAD"), head);
  assert.equal(w.git(f2)("status", "--porcelain", "--untracked-files=no"), "");
});

test("limpar apaga a linha e a cópia da junção", (t) => {
  const w = world(t);
  const f1 = w.tree("f1");
  next(f1, "F1");
  assert.equal(push(f1).status, 0);
  w.join("F1");
  assert.ok(w.originRef(line("F1")) && w.originRef(`refs/conducao-junta/${CYCLE}`));
  const r = run(f1, ["limpar"]);
  assert.equal(r.json.acao, "limpo", r.stderr + r.stdout);
  assert.equal(w.originRef(line("F1")), null);
  assert.equal(w.originRef(`refs/conducao-junta/${CYCLE}`), null);
});

test("trazer a main com achado antigo não recusa, e linha nova no merge recusa", (t) => {
  const w = world(t);
  // O achado antigo já está na main do origin.
  w.commit(w.repo, ".agents/antigo.md", `cpf ${CPF}\n`, "antigo");
  w.g("push", "-q", "origin", "main");
  const f1 = w.tree("f1");
  next(f1, "F1");
  const g = w.git(f1);
  g("merge", "-q", "--no-ff", "--no-edit", "origin/main");
  const clean = push(f1);
  assert.equal(clean.status, 0, clean.stderr);
  w.commit(w.repo, "src/outro.mjs", "1\n", "anda a main");
  w.g("push", "-q", "origin", "main");
  g("fetch", "-q", "origin");
  g("merge", "-q", "--no-ff", "--no-commit", "origin/main");
  writeFileSync(path.join(f1, ".agents/antigo.md"), `cpf ${CPF}\noutro ${CPF}\n`);
  g("add", "-f", ".agents/antigo.md");
  g("commit", "-q", "-m", "merge com linha nova");
  const refused = push(f1);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /\.agents\/antigo\.md:2\s+cpf/);
  assert.doesNotMatch(refused.stderr, /antigo\.md:1\s/);
});
