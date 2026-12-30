/**
 * ci-round.test.mjs — um CI por vez no ramo das fases juntas (VEGA-38 T24, AC-VEGA38-4).
 *
 * Repositório com origin bare em pasta temporária: as junções são as marcas que a junção grava, o
 * teste que falha é um `node --test` de verdade, rodado em árvore temporária, e o CI é leitura
 * fabricada na forma que `readRuns` e `readRunDetail` devolvem.
 *
 * destino: porta sempre
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { PROJETO_DE_TESTE } from "../adaptador.mjs";
import { diagnoseRed, lastGreen, nextRound, onlyStampRed, openRound, parseLog, provingReasons, readRunDetail, readRuns, roundBase, roundJunctions } from "../ci-round.mjs";
import { NEW_MODE_SUBJECT, scopeOf } from "../stop-scope.mjs";

const CYCLE = "TESTE-24-rodada";
const PASSES = 'import { test } from "node:test";\ntest("ok", () => {});\n';

function write(dir, file, text) {
  mkdirSync(path.join(dir, path.dirname(file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
}

/** O teste que reprova quando todos os arquivos de `files` existem. */
const failsWith = (...files) =>
  [
    'import { test } from "node:test";',
    'import { existsSync } from "node:fs";',
    'import assert from "node:assert/strict";',
    `test("junto", () => assert.ok(!${JSON.stringify(files)}.every((f) => existsSync(f))));`,
    "",
  ].join("\n");

const task = (id, fase, extra = {}) => ({ id, fase, deps: [], outputs: [], publicacao: [], publicacaoNoFechamento: false, migracao: false, ...extra });
function planOf(...tasks) {
  const fases = [...new Set(tasks.map((t) => t.fase))].map((id) => ({ id, tasks: tasks.filter((t) => t.fase === id).map((t) => t.id) }));
  return { fases, porId: new Map(tasks.map((t) => [t.id, t])), tasks };
}
const PLAN = planOf(task("T1", "F1"), task("T2", "F2"), task("T3", "F3"), task("T4", "F3"));

function world(t, { files = {}, adapter = false } = {}) {
  const base = pastaTemporaria("ci-round-");
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const origin = path.join(base, "origin.git");
  const repo = path.join(base, "repo");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  const g = (...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  for (const [k, v] of [["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"], ["core.hooksPath", "/dev/null"]]) g("config", k, v);
  g("remote", "add", "origin", origin);
  if (adapter) cpSync(path.join(PROJETO_DE_TESTE, ".altair"), path.join(repo, ".altair"), { recursive: true });
  const commit = (changes, message, ...body) => {
    for (const [file, text] of Object.entries(changes)) write(repo, file, text);
    g("add", "-A");
    g("commit", "-q", "--allow-empty", "-m", message, ...body.flatMap((b) => ["-m", b]));
    return g("rev-parse", "HEAD");
  };
  commit({ "README.md": "x\n", ...files }, "base");
  g("push", "-q", "origin", "main");
  g("switch", "-q", "-c", `ciclo-${CYCLE}`);
  commit({}, NEW_MODE_SUBJECT, `Conducao-Ciclo-Id: ${CYCLE}`);
  /** A task juntada: o commit dela, a conferência e a marca da junção. Devolve a ponta. */
  const join = (id, changes, { phase = PLAN.porId.get(id).fase, migrations = [], publication = null } = {}) => {
    commit(changes, `${CYCLE}-${phase}/${id} — tarefa ${id}`);
    commit({}, `Conducao: ${id} conferida`, [`Conducao-Task: ${id}`, "Conducao-Sha-Filha: 0000000", `Conducao-Nonce: n-${id}`, "Conducao-Verificacao: verde", ...(publication ? [`Conducao-Publicacao: ${publication}`] : [])].join("\n"));
    const trailer = migrations.length ? [`Conducao-Migration: ${migrations.map((m) => `${id}:${m}`).join(",")}`] : [];
    return commit({}, `Conducao: ${id} juntada`, [`Conducao-Task: ${id}`, "Conducao-Entrega: 0000000", ...trailer].join("\n"));
  };
  const head = () => g("rev-parse", "HEAD");
  const list = (green = null) => roundJunctions({ repo, ciclo: CYCLE, head: head(), base: roundBase(repo, head(), green) });
  return { repo, g, commit, join, head, list };
}

const run = (id, sha, conclusion, extra = {}) => ({ id, sha, status: conclusion === null ? "in_progress" : "completed", conclusion, attempt: 1, ...extra });
const detailOf = (extra = {}) => ({ mainJob: "success", red: [], notRun: [], gateItems: [], tests: [], uncovered: null, ...extra });
const redTest = (file, extra = {}) => detailOf({ mainJob: "failure", red: ["Test enforcement guards"], tests: [{ file, database: false }], ...extra });
const diagnose = (w, plan, extra) => diagnoseRed({ repo: w.repo, ciclo: CYCLE, plan, head: w.head(), base: roundBase(w.repo, w.head(), null), junctions: w.list(), ...extra });
const reasonsOf = (w, plan, runs, green = null) => provingReasons({ repo: w.repo, ciclo: CYCLE, plan, head: w.head(), green, junctions: w.list(green), runs });

test("não abre rodada com outra em curso", () => {
  const d = nextRound({ head: "b".repeat(40), runs: [run(2, "a".repeat(40), null)], detail: () => detailOf(), reasons: ["fase-fechou"] });
  assert.equal(d.acao, "esperar");
  assert.equal(d.motivo, "rodada-em-curso");
});

test("a rodada lista as tasks que entraram", (t) => {
  const w = world(t);
  const green = w.join("T1", { "src/t1.mjs": "1\n" });
  w.join("T2", { "src/t2.mjs": "2\n" });
  w.join("T3", { "src/t3.mjs": "3\n" });
  assert.deepEqual(w.list().map((j) => j.task), ["T1", "T2", "T3"]);
  const runs = [run(1, green, "success")];
  assert.equal(lastGreen({ repo: w.repo, head: w.head(), runs, detail: () => detailOf() }), green);
  assert.deepEqual(w.list(green).map((j) => j.task), ["T2", "T3"]);
});

test("o vermelho aponta a junção que quebrou", (t) => {
  const w = world(t, { files: { "t/x.test.mjs": failsWith("src/t2.mjs") } });
  w.join("T1", { "src/t1.mjs": "1\n" });
  w.join("T2", { "src/t2.mjs": "2\n" });
  w.join("T3", { "src/t3.mjs": "3\n" });
  const d = diagnose(w, PLAN, { detail: redTest("t/x.test.mjs") });
  assert.equal(d.acao, "consertar", JSON.stringify(d));
  assert.deepEqual(d.achados, [{ motivo: "ci-vermelho", para: "condutora", teste: "t/x.test.mjs", task: "T2", fase: "F2" }]);
});

test("defeito que só aparece com duas juntas volta à que entrou por último", (t) => {
  const w = world(t, { files: { "t/x.test.mjs": failsWith("src/t1.mjs", "src/t3.mjs") } });
  w.join("T1", { "src/t1.mjs": "1\n" });
  w.join("T2", { "src/t2.mjs": "2\n" });
  w.join("T3", { "src/t3.mjs": "3\n" });
  w.join("T4", { "src/t4.mjs": "4\n" });
  const d = diagnose(w, PLAN, { detail: redTest("t/x.test.mjs") });
  assert.equal(d.achados[0].task, "T3", JSON.stringify(d));
  assert.equal(d.achados[0].fase, "F3");
});

test("vermelho segura a publicação e não a fase", () => {
  assert.equal(scopeOf("ci-vermelho"), "publication");
  assert.equal(scopeOf("ci-ambiente"), "publication");
});

test("o que não reproduz é refeito uma vez", (t) => {
  const w = world(t, { files: { "t/x.test.mjs": PASSES } });
  w.join("T1", { "src/t1.mjs": "1\n" });
  w.join("T2", { "src/t2.mjs": "2\n" });
  assert.equal(diagnose(w, PLAN, { detail: redTest("t/x.test.mjs") }).acao, "refazer-rodada");
  const again = diagnose(w, PLAN, { detail: redTest("t/x.test.mjs"), attempt: 2 });
  assert.equal(again.acao, "consertar");
  assert.equal(again.achados[0].marca, "nao-reproduzido");
  assert.equal(again.achados[0].task, "T2");
});

test("teste que já falha na última ponta verde não tem culpada", (t) => {
  const w = world(t, { files: { "t/x.test.mjs": failsWith("README.md") } });
  w.join("T1", { "src/t1.mjs": "1\n" });
  assert.equal(diagnose(w, PLAN, { detail: redTest("t/x.test.mjs") }).acao, "refazer-rodada");
  const ran = [];
  diagnose(w, PLAN, { detail: redTest("t/x.test.mjs"), runTest: ({ sha }) => (ran.push(sha), "falha") });
  assert.deepEqual(ran, [roundBase(w.repo, w.head(), null)], "não anda pelas junções");
});

test("ambiente que falha de novo vira conserto e não espera calado", (t) => {
  const w = world(t, { files: { "t/x.test.mjs": failsWith("README.md") } });
  w.join("T1", { "src/t1.mjs": "1\n" });
  const d = diagnose(w, PLAN, { detail: redTest("t/x.test.mjs"), attempt: 2 });
  assert.equal(d.acao, "consertar", JSON.stringify(d));
  assert.deepEqual(d.achados, [{ motivo: "ci-ambiente", para: "condutora", teste: "t/x.test.mjs", task: "T1", fase: "F1" }]);
});

test("vermelho sem teste isolável chega à maestra com o nome do check", (t) => {
  const w = world(t);
  w.join("T1", { "src/t1.mjs": "1\n" });
  w.join("T2", { "src/t2.mjs": "2\n" });
  const d = diagnose(w, PLAN, { detail: detailOf({ mainJob: "failure", red: ["Lint", "Type-check"] }) });
  assert.deepEqual(d.achados.map((a) => [a.para, a.check, a.fase]), [["maestra", "Lint", "F2"], ["maestra", "Type-check", "F2"]]);
  const log = [
    "type-check-and-build\tAgregador\t2026-12-26T10:00:00.0Z failure   | Lint",
    "type-check-and-build\tAgregador\t2026-12-26T10:00:00.0Z nao-rodou | Build — o portão parou a rodada",
    "type-check-and-build\tPortão\t2026-12-26T10:00:00.0Z ##[error]portão: carimbo-review — dono: fábrica. Saída: x",
    "type-check-and-build\tTest enforcement guards\t2026-12-26T10:00:00.0Z test at t/x.test.mjs:3:1",
    "type-check-and-build\tSuites contra o banco do harness\t2026-12-26T10:00:00.0Z test at /w/r/r/t/db.test.mjs:3:1",
  ].join("\n");
  assert.deepEqual(parseLog(log), {
    red: ["Lint"],
    notRun: ["Build"],
    gateItems: ["carimbo-review"],
    tests: [{ file: "t/x.test.mjs", database: false }, { file: "/w/r/r/t/db.test.mjs", database: true }],
    uncovered: null,
  });
});

test("rodada cancelada ou pulada não é verde", () => {
  const head = "a".repeat(40);
  for (const [conclusion, mainJob] of [["cancelled", "cancelled"], ["skipped", "skipped"], ["success", "skipped"]]) {
    const d = nextRound({ head, runs: [run(1, head, conclusion)], detail: () => detailOf({ mainJob }), reasons: ["fase-fechou"] });
    assert.equal(d.acao, "abrir-rodada", conclusion);
    assert.equal(d.como, "refazer");
  }
  assert.equal(nextRound({ head, runs: [], detail: () => detailOf(), reasons: ["fase-fechou"] }).como, "empurrar");
});

test("a rodada nomeada é a do HEAD", () => {
  const head = "b".repeat(40);
  const old = "a".repeat(40);
  const d = nextRound({ head, runs: [run(1, old, "success")], detail: () => detailOf(), reasons: ["fase-fechou"] });
  assert.equal(d.acao, "abrir-rodada");
  assert.equal(d.sha, head);
  const calls = [];
  const opened = openRound({ repo: "r", ciclo: CYCLE, decision: d, push: (a) => (calls.push(a), { ramo: "ciclo-x", proposta: 7 }) });
  assert.equal(opened.acao, "rodada-aberta");
  assert.equal(calls[0].head, head);
  const gh = (_repo, args) =>
    args[1] === "list"
      ? JSON.stringify([{ databaseId: 9, headSha: head, status: "completed", conclusion: "success", attempt: 1, createdAt: "2026-12-26T10:00:00Z" }])
      : JSON.stringify({ jobs: [{ name: "ci / type-check-and-build", conclusion: "success" }] });
  const runs = readRuns({ repo: "r", ramo: "ciclo-x", gh });
  assert.equal(nextRound({ head, runs, detail: (r) => readRunDetail({ repo: "r", run: r, gh }), reasons: [] }).acao, "verde");
});

test("rodada cancelada volta a ser devida", (t) => {
  const w = world(t);
  w.join("T1", { "src/t1.mjs": "1\n" });
  const runs = [run(1, w.head(), "cancelled")];
  const reasons = reasonsOf(w, PLAN, runs);
  assert.deepEqual(reasons, ["fase-fechou"]);
  assert.equal(nextRound({ head: w.head(), runs, detail: () => detailOf(), reasons }).acao, "abrir-rodada");
  // Verde no ramo: nada a provar, mesmo que a fase siga fechada.
  assert.deepEqual(reasonsOf(w, PLAN, [], w.head()), []);
  // Fase aberta sem nada a publicar nem banco: nada a provar ainda.
  const open = planOf(task("T1", "F1"), task("T2", "F1"));
  assert.deepEqual(reasonsOf(w, open, []), []);
  const publishing = planOf(task("T1", "F1", { publicacao: ["vercel --prod"] }), task("T2", "F1"));
  assert.deepEqual(reasonsOf(w, publishing, []), ["publicacao-espera"]);
  const red = w.head();
  w.join("T2", { "src/t2.mjs": "2\n" }, { phase: "F1" });
  assert.ok(reasonsOf(w, open, [run(2, red, "failure")]).includes("conserto-entrou"));
});

test("teste de banco em rodada sem migration acha a junção", (t) => {
  const w = world(t, { files: { "t/db.test.mjs": failsWith("src/t2.mjs") }, adapter: true });
  w.join("T1", { "src/t1.mjs": "1\n" });
  w.join("T2", { "src/t2.mjs": "2\n" });
  const detail = redTest("t/db.test.mjs", { red: ["Suites contra o banco do harness"], tests: [{ file: "t/db.test.mjs", database: true }] });
  assert.equal(diagnose(w, PLAN, { detail, testDatabase: { PISTA: "l3" } }).achados[0].task, "T2");
  // Sem pista livre, conta como não isolável.
  assert.equal(diagnose(w, PLAN, { detail }).achados[0].para, "maestra");
});

test("carimbo que falta em fase aberta não prende a outra e segura a publicação", (t) => {
  const w = world(t);
  const plan = planOf(task("T1", "F1"), task("T2", "F1"));
  w.join("T1", { "src/t1.mjs": "1\n" });
  // As linhas que o portão imprime no log do item reprovado, como o guard do carimbo as escreve.
  const commit = w.g("log", "-1", "--format=%h", "--abbrev=8", "--grep=-F1/T1 ");
  const log = [
    `p\tPortão\t2026-12-26T10:00:00Z   [linha] ramo das fases juntas: todo commit de codigo precisa estar numa faixa carimbada; sem carimbo: ${commit}`,
    "p\tPortão\t2026-12-26T10:00:00Z ##[error]portão: carimbo-review — dono: fábrica. Saída: x",
    "p\tAgregador\t2026-12-26T10:00:00Z failure   | Portão rápido (antes das dependências)",
    "p\tAgregador\t2026-12-26T10:00:00Z failure   | Carimbo de review",
  ].join("\n");
  const detail = { mainJob: "failure", ...parseLog(log) };
  const d = diagnose(w, plan, { detail });
  assert.equal(d.acao, "verde-para-banco", JSON.stringify(d));
  assert.deepEqual(d.vale, ["banco", "encerrar"]);
  assert.deepEqual(d.nunca, ["publicar", "mesclar"]);
  assert.equal(d.semCarimbo.length, 1);
  // Carimbo reprovado não se desculpa pela fase aberta.
  assert.equal(diagnose(w, plan, { detail: { mainJob: "failure", ...parseLog(`${log}\nx tem carimbo REPROVADO (y).`) } }).acao, "consertar");
  // Fase fechada sem carimbo: volta à condutora da fase do commit.
  const closed = diagnose(w, planOf(task("T1", "F1")), { detail });
  assert.equal(closed.acao, "consertar");
  assert.deepEqual(closed.achados.map((a) => [a.para, a.fase]), [["condutora", "F1"]]);
});

test("portão vermelho sem item nomeado não conta como só carimbo", () => {
  const base = { red: ["Carimbo de review", "Portão rápido (conferências baratas)"] };
  assert.equal(onlyStampRed(detailOf({ ...base, gateItems: [] })), false);
  assert.equal(onlyStampRed(detailOf({ ...base, gateItems: ["carimbo-review"] })), true);
  assert.equal(onlyStampRed(detailOf({ red: ["Carimbo de review"] })), true);
  const log = "type-check-and-build\tVeredito\t2026-12-26T10:00:00.0Z <vazio>   | Type-check";
  assert.deepEqual(parseLog(log).red, ["Type-check"]);
});

test("carimbo de fase aberta não engole o teste que não reproduz", (t) => {
  const w = world(t);
  w.join("T3", { "src/t3.mjs": "3\n" });
  const stampless = w.g("log", "-1", "--format=%h", "--abbrev=8", "--grep=-F3/T3");
  const detail = detailOf({ mainJob: "failure", uncovered: [stampless], red: ["Carimbo de review", "Test enforcement guards"], tests: [{ file: "src/t3.mjs", database: false }] });
  const d = diagnose(w, PLAN, { detail, runTest: () => "passa" });
  assert.equal(d.acao, "refazer-rodada", JSON.stringify(d));
});

test("segundo check de teste sem arquivo isolado sobe à maestra", (t) => {
  const w = world(t);
  w.join("T1", { "src/t1.mjs": "1\n" });
  const detail = redTest("src/t1.mjs", { red: ["Test enforcement guards", "Test Edge Functions"] });
  const d = diagnose(w, PLAN, { detail, runTest: () => "passa" });
  assert.ok(d.achados.some((a) => a.check === "Test Edge Functions"), JSON.stringify(d));
});

test("ponta já no origin sem run não sai como rodada aberta", (t) => {
  const w = world(t);
  const sha = w.join("T1", { "src/t1.mjs": "1\n" });
  w.g("push", "-q", "origin", `ciclo-${CYCLE}`);
  const calls = [];
  const out = openRound({ repo: w.repo, ciclo: CYCLE, decision: { acao: "abrir-rodada", sha, como: "empurrar" }, push: () => calls.push(1) });
  assert.equal(out.acao, "rodada-ausente");
  assert.equal(calls.length, 0);
});
