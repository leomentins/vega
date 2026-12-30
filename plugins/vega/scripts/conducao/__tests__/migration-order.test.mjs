// destino: porta sempre
/**
 * migration-order.test.mjs — a mudança de banco entra uma por vez (VEGA-38 T25, AC-VEGA38-3,
 * AC-VEGA38-4, D-VEGA38-6). A ordem se prova sobre a decisão pura; a junção, sobre um repositório
 * com origin bare em pasta temporária, com a declaração do projeto de teste.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { PROJETO_DE_TESTE } from "../adaptador.mjs";
import { decidir } from "../conducao.mjs";
import { empurrarCopia } from "../git-conducao.mjs";
import { joinDelivery, undoDelivery } from "../join.mjs";
import { lerPlanoNoCommit } from "../ler-plano.mjs";
import { linhasDoEvento } from "../log-eventos.mjs";
import { measureQueue } from "../measure-queue.mjs";
import { databaseGate, emptyState, lowerNumber, planErrors, readDatabaseState } from "../migration-order.mjs";
import { setLinePhase } from "../phase-line.mjs";

const task = (id, fase, extra = {}) => ({ id, fase, deps: [], outputs: [`src/${id}.mjs`], estacao: "servidor", prazoMin: 120, publicacao: [], protegida: [], classe: "comum", migracao: false, publicacaoNoFechamento: null, publicacaoEmOutraTask: null, ...extra });
const db = (id, fase, extra = {}) => task(id, fase, { migracao: true, ...extra });
const planOf = (tasks) => ({
  fases: [...new Set(tasks.map((t) => t.fase))].map((id) => ({ id, tasks: tasks.filter((t) => t.fase === id).map((t) => t.id), modelo: "sonnet" })),
  porId: new Map(tasks.map((t) => [t.id, t])),
  tasks,
  largura: 3,
});
const stateOf = ({ joined = [], ...sets } = {}) => {
  const state = emptyState();
  for (const [key, ids] of Object.entries(sets)) for (const id of ids) state[key].add(id);
  for (const [id, paths] of joined) state.joined.set(id, { paths });
  return state;
};
const emptyDone = () => ({ feitas: new Set(), recusadas: new Set(), emVoo: new Map(), falhas: new Map(), falhasAmbiente: new Map(), maxTent: new Map(), trazidas: new Map(), decididos: new Set() });

/** A decisão da linha `phase`, com o recurso no estado dado. */
function decide(tasks, phase, state, { done = [], perguntasAbertas } = {}) {
  const plano = planOf(tasks);
  return decidir({
    ciclo: "TESTE-25-banco",
    head: "a".repeat(40),
    plano,
    planoBlob: "b".repeat(40),
    autorizacoes: [{ fase: phase, sha: "c".repeat(40) }],
    estado: { ...emptyDone(), feitas: new Set(done) },
    entrada: { filhas: [], ...(perguntasAbertas ? { perguntasAbertas } : {}) },
    agora: Date.parse("2026-12-26T10:00:00Z") / 1000,
    newMode: true,
    linePhaseId: phase,
    banco: { plan: plano, state },
  });
}

const opened = (d) => (d.acao === "abrir" ? d.tarefas.map((t) => t.task) : []);

test("duas tasks com migration de fases diferentes não abrem juntas", () => {
  const tasks = [db("T1", "F1"), db("T2", "F2")];
  // Nada começou: a vez é a da ordem do plano, igual nas duas linhas.
  assert.deepEqual(opened(decide(tasks, "F1", stateOf())), ["T1"]);
  const second = decide(tasks, "F2", stateOf());
  assert.equal(second.acao, "esperar", JSON.stringify(second));
  assert.equal(second.motivo, "ordem-do-banco");
  // Com a T1 em curso na outra linha, o mesmo.
  const running = decide(tasks, "F2", stateOf({ open: ["T1"] }));
  assert.equal(running.motivo, "ordem-do-banco", JSON.stringify(running));
  assert.equal(running.banco[0].segura, "T1");
});

test("a espera pela ordem do banco é gravada à parte", () => {
  const d = decide([db("T1", "F1"), db("T2", "F2")], "F2", stateOf({ open: ["T1"] }));
  assert.equal(d.task, "T2");
  const event = linhasDoEvento(d, { procedencia: "intencao", quando: "2026-12-26T10:00:00Z" }).linhas.find((l) => l.linha === "evento");
  assert.equal(event.atributos.motivo, "ordem-do-banco");
  assert.ok(event.objetos.some((o) => o.id === "task:TESTE-25-banco/T2"));
  const measured = measureQueue({
    ciclo: "TESTE-25-banco",
    tasks: [{ id: "T2", fase: "F2", deps: ["T0"] }],
    marks: [{ tipo: "conferida", task: "T0", quando: "2026-12-26T09:00:00.000Z" }, { tipo: "marcador", task: "T2", quando: "2026-12-26T11:00:00.000Z" }],
    lines: [event],
  });
  assert.equal(measured.abrir.n, 0, "fora da fila");
  assert.equal(measured.banco.abrir.n, 1);
});

test("task sem migration não espera o banco", () => {
  const tasks = [db("T1", "F1"), db("T2", "F2"), task("T3", "F2")];
  assert.deepEqual(opened(decide(tasks, "F2", stateOf({ open: ["T1"] }))), ["T3"]);
});

test("migration do fechamento entra por último e não prende a outra", () => {
  const closing = db("T1", "F1", { publicacao: ["db push"], publicacaoNoFechamento: "o push sai no Pós-merge do /close-cycle" });
  const now = db("T2", "F1", { publicacao: ["db push"] });
  const screen = task("T3", "F1", { publicacao: ["vercel --prod"] });
  const plan = planOf([closing, now, screen]);
  // Antes na ordem do plano, e não toma a vez.
  assert.equal(databaseGate(plan, stateOf()).heldBy("T2"), null);
  assert.ok(databaseGate(plan, stateOf()).heldBy("T1"));
  // Falta publicar a tela: ainda não abre.
  const almost = stateOf({ conferred: ["T2"], green: ["T2"], published: ["T2"] });
  assert.ok(databaseGate(plan, almost).heldBy("T1"));
  almost.published.add("T3");
  assert.equal(databaseGate(plan, almost).heldBy("T1"), null);
  const bad = planOf([closing, db("T2", "F1", { publicacao: ["db push"], deps: ["T1"] })]);
  assert.equal(planErrors(bad)[0].task, "T2");
});

test("duas do fechamento entram em sequência", () => {
  const extra = { publicacao: ["db push"], publicacaoNoFechamento: "sai no Pós-merge" };
  const plan = planOf([db("T1", "F1", extra), db("T2", "F1", extra)]);
  assert.equal(databaseGate(plan, stateOf()).heldBy("T2").segura, "T1");
  assert.equal(databaseGate(plan, stateOf({ conferred: ["T1"] })).heldBy("T2").segura, "T1");
  // Sobem juntas no Pós-merge: entre elas o verde solta.
  assert.equal(databaseGate(plan, stateOf({ conferred: ["T1"], green: ["T1"] })).heldBy("T2"), null);
});

test("duas migrations publicadas pela mesma task entram em sequência e a task que publica abre", () => {
  const member = (id) => db(id, "F1", { publicacao: ["db push"], publicacaoEmOutraTask: "o push sai na T3; esta task não publica" });
  const publisher = task("T3", "F1", { publicacao: ["db push"], deps: ["T1", "T2"] });
  const other = db("T4", "F1", { publicacao: ["db push"] });
  const tasks = [member("T1"), member("T2"), publisher, other];
  const plan = planOf(tasks);
  const first = stateOf({ conferred: ["T1"], green: ["T1"] });
  assert.equal(databaseGate(plan, first).heldBy("T2"), null);
  assert.equal(databaseGate(plan, first).heldBy("T4").porque, "publicacao-pendente");
  const both = stateOf({ conferred: ["T1", "T2"], green: ["T1", "T2"] });
  assert.equal(databaseGate(plan, both).heldBy("T4").porque, "publicacao-pendente");
  assert.deepEqual(opened(decide(tasks, "F1", both, { done: ["T1", "T2"] })), ["T3"]);
  both.published.add("T3");
  assert.equal(databaseGate(plan, both).heldBy("T4"), null);
  assert.deepEqual(planErrors(plan), []);
  // A que publica depende de migration de fora, que depende de uma do grupo: não há ordem.
  const outside = db("T4", "F1", { deps: ["T1"] });
  const cycle = planOf([member("T1"), outside, task("T3", "F1", { publicacao: ["db push"], deps: ["T4"] })]);
  assert.equal(planErrors(cycle)[0].task, "T3");
  const asked = decide([member("T1"), outside, task("T3", "F1", { publicacao: ["db push"], deps: ["T4"] })], "F1", stateOf());
  assert.equal(asked.motivo, "plano-sem-ordem-do-banco", JSON.stringify(asked));
});

test("migration sem publicação declarada não sobe junto calada", () => {
  const silent = db("T1", "F1");
  const publishing = db("T2", "F1", { publicacao: ["db push"] });
  const file = "db/migrations/20261226000001_a.sql";
  const state = stateOf({ conferred: ["T1"], green: ["T1"], joined: [["T1", [file]]] });
  const d = decide([silent, publishing], "F1", state, { done: ["T1"] });
  assert.equal(d.acao, "perguntar", JSON.stringify(d));
  assert.equal(d.motivo, "migration-sem-publicacao");
  assert.deepEqual(d.migrations, [file]);
  // A tela que espera por ela pergunta na hora, ainda que não leve migration.
  const screen = task("T3", "F1", { publicacao: ["vercel --prod"], deps: ["T1"] });
  assert.equal(decide([silent, screen], "F1", state, { done: ["T1"] }).motivo, "migration-sem-publicacao");
  const answered = [{ task: "T2", tentativa: 0, motivo: "migration-sem-publicacao", abertaEm: "2026-12-26T09:00:00Z", respondidaEm: "2026-12-26T09:30:00Z" }];
  assert.deepEqual(opened(decide([silent, publishing], "F1", state, { done: ["T1"], perguntasAbertas: answered })), ["T2"]);
});

// ── a junção ─────────────────────────────────────────────────────────────────

const CYCLE = "TESTE-25-juncao";
const PLAN = `.agents/ciclo/teste/${CYCLE}/canonico.md`;
// O glob das migrations do projeto de teste.
const DIR = "db/migrations";
const migration = (number, name) => `${DIR}/${number}_${name}.sql`;

const block = ({ id, phase, outputs, publication = null }) =>
  [
    `#### ${id} — tarefa ${id}`,
    "",
    `- **Objetivo:** tarefa ${id}`,
    "- **satisfies:** [AC-TESTE25-1]",
    "- **Inputs:** `README.md`",
    `- **Outputs:** ${outputs.map((o) => `\`${o}\` (create)`).join(" · ")}`,
    "- **Estação:** servidor",
    "- **Independente:** sim",
    ...(publication ? [`- **Publicação:** ${publication}`] : []),
    "- **Steps:** faz",
    "- **Verificação:** `true`.",
    "- **Esperado:** exit 0.",
    "- **Falha-se:** exit 1.",
    `- **Commit:** \`${CYCLE}-${phase}/${id} — tarefa ${id}\``,
    "",
  ].join("\n");

const planText = (tasks) =>
  ["---", `cycle: ${CYCLE}`, "opened: 2026-12-01", "---", "", "## 1. Goal", "", "**Largura do ciclo:** 3", "", "## 3. Tasks", "",
    ...[...new Set(tasks.map((t) => t.phase))].flatMap((phase) => [`### ${phase} — fase ${phase} (**Modelo:** sonnet)`, "", ...tasks.filter((t) => t.phase === phase).map(block)]),
    "## 4. Pronto", ""].join("\n");

const write = (dir, file, text) => {
  mkdirSync(path.join(dir, path.dirname(file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
};
const gitIn = (dir) => (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** `main` entra na `main` e no ramo do ciclo antes das linhas. */
function world(t, tasks, { main = {} } = {}) {
  const base = pastaTemporaria("banco-");
  t.after(() => rmSync(base, { recursive: true, force: true }));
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
  cpSync(path.join(PROJETO_DE_TESTE, ".altair"), path.join(repo, ".altair"), { recursive: true });
  for (const [file, text] of Object.entries(main)) write(repo, file, text);
  g("add", "-A", "-f");
  g("commit", "-q", "-m", "base");
  g("push", "-q", "origin", "main");
  g("switch", "-q", "-c", `ciclo-${CYCLE}`);
  write(repo, PLAN, planText(tasks));
  g("add", "-A");
  g("commit", "-q", "-m", "plano");
  g("commit", "-q", "--allow-empty", "-m", "Conducao: ciclo ramo maestra", "-m", `Conducao-Ciclo-Id: ${CYCLE}`);
  g("push", "-q", "origin", `ciclo-${CYCLE}`);
  const start = g("rev-parse", "HEAD");
  const lines = new Map();
  const line = (phase) => {
    if (lines.has(phase)) return lines.get(phase);
    const dir = path.join(base, phase);
    g("worktree", "add", "-q", "--detach", dir, start);
    setLinePhase(dir, CYCLE, phase);
    lines.set(phase, dir);
    return dir;
  };
  const deliver = (phase, id, changes, { publication = "nao-se-aplica" } = {}) => {
    const dir = line(phase);
    const g2 = gitIn(dir);
    const before = g2("rev-parse", "HEAD");
    for (const [file, text] of Object.entries(changes)) write(dir, file, text);
    g2("add", "-A", "-f", "--", ...Object.keys(changes));
    g2("commit", "-q", "-m", `${CYCLE}-${phase}/${id} — tarefa ${id}`);
    const until = g2("rev-parse", "HEAD");
    g2("commit", "-q", "--allow-empty", "-m", `Conducao: ${id} conferida`, "-m", [
      `Conducao-Task: ${id}`,
      "Conducao-Sha-Filha: 0000000",
      "Conducao-Sessao-Filha: -",
      `Conducao-Nonce: n-${id}-1`,
      "Conducao-Verificacao: verde",
      ...(publication ? [`Conducao-Publicacao: ${publication}`] : []),
      `Conducao-Base: ${before}`,
      `Conducao-Ate: ${until}`,
      "Conducao-Tentativa: 1",
    ].join("\n"));
    empurrarCopia({ repo: dir, ciclo: CYCLE });
    return g2("rev-parse", "HEAD");
  };
  const join = (id, sha, options = {}) => joinDelivery({ repo, ciclo: CYCLE, task: id, sha, ...options });
  const read = (options = {}) => readDatabaseState({ repo, ciclo: CYCLE, plan: lerPlanoNoCommit(repo, "HEAD", CYCLE).plano, ...options });
  const gate = (id, options = {}) => {
    const r = read(options);
    return databaseGate(r.plan, r.state).heldBy(id);
  };
  return { repo, g, line, deliver, join, read, gate };
}

const FIRST = migration("20261226000010", "um");
const SECOND = migration("20261226000020", "dois");
const PAIR = (publication) => [
  { id: "T1", phase: "F1", outputs: [FIRST], publication },
  { id: "T2", phase: "F2", outputs: [SECOND] },
];
const sql = "select 1;\n";

test("a segunda migration só entra depois de a primeira ficar verde e publicada", (t) => {
  const w = world(t, PAIR("sim, nesta task"));
  const one = w.deliver("F1", "T1", { [FIRST]: sql }, { publication: "feita" });
  const two = w.deliver("F2", "T2", { [SECOND]: sql });
  assert.equal(w.join("T1", one).acao, "juntada");
  const waiting = w.join("T2", two);
  assert.equal(waiting.acao, "juncao-adiada", JSON.stringify(waiting));
  assert.equal(waiting.motivo, "ordem-do-banco");
  assert.equal(waiting.porque, "rodada-verde-pendente");
  const green = w.g("rev-parse", "HEAD");
  assert.equal(w.join("T2", two, { green }).acao, "juntada");
  // Sem a publicação gravada, o verde sozinho não solta.
  const other = world(t, PAIR("sim, nesta task"));
  const a = other.deliver("F1", "T1", { [FIRST]: sql }, { publication: null });
  const b = other.deliver("F2", "T2", { [SECOND]: sql });
  assert.equal(other.join("T1", a).acao, "juntada");
  assert.equal(other.join("T2", b, { green: other.g("rev-parse", "HEAD") }).porque, "publicacao-pendente");
});

test("número menor que o último volta para renumerar", (t) => {
  const low = migration("20261226000005", "antes");
  const w = world(t, [{ id: "T1", phase: "F1", outputs: [FIRST] }, { id: "T2", phase: "F2", outputs: [low] }]);
  const one = w.deliver("F1", "T1", { [FIRST]: sql });
  const two = w.deliver("F2", "T2", { [low]: sql });
  assert.equal(w.join("T1", one).acao, "juntada");
  const green = w.g("rev-parse", "HEAD");
  const r = w.join("T2", two, { green });
  assert.equal(r.acao, "juncao-recusada", JSON.stringify(r));
  assert.equal(r.motivo, "migration-fora-de-ordem");
  assert.match(r.detalhe, /renumerar/);
  assert.equal(lowerNumber([SECOND], [FIRST]), null);
});

test("migration maior que veio da main não manda renumerar", (t) => {
  const main = migration("20991231000000", "de-outro-ciclo");
  const w = world(t, [{ id: "T1", phase: "F1", outputs: [FIRST] }], { main: { [main]: sql } });
  const r = w.join("T1", w.deliver("F1", "T1", { [FIRST]: sql }));
  assert.equal(r.acao, "juntada", JSON.stringify(r));
  assert.deepEqual([...w.read().state.joined.values()].flatMap((j) => j.paths), [FIRST]);
});

test("migration fora dos Outputs também ocupa o banco", (t) => {
  const w = world(t, [{ id: "T1", phase: "F1", outputs: ["src/t1.mjs"] }, { id: "T2", phase: "F2", outputs: [SECOND] }]);
  assert.equal(w.gate("T2"), null);
  const r = w.join("T1", w.deliver("F1", "T1", { "src/t1.mjs": "export const one = 1;\n", [FIRST]: sql }));
  assert.equal(r.acao, "juntada", JSON.stringify(r));
  assert.equal(w.gate("T2").segura, "T1");
  assert.equal(w.gate("T2", { green: w.g("rev-parse", "HEAD") }), null);
});

test("migration desfeita solta o banco", (t) => {
  const w = world(t, PAIR(null));
  assert.equal(w.join("T1", w.deliver("F1", "T1", { [FIRST]: sql })).acao, "juntada");
  const dir = w.line("F1");
  undoDelivery({ repo: dir, ciclo: CYCLE, task: "T1", motivo: "teste" });
  // O arquivo ainda está na ponta do ramo: segue preso.
  assert.equal(w.gate("T2").segura, "T1");
  const undone = w.join("T1", gitIn(dir)("rev-parse", "HEAD"), { undo: true });
  assert.equal(undone.acao, "juntada", JSON.stringify(undone));
  // Solto: o que resta à T2 é só a vez na ordem do plano, que a T1 desfeita retoma.
  assert.equal(w.read().state.joined.has("T1"), false);
  assert.equal(w.gate("T2").porque, "vez-na-ordem-do-plano");
});

// ── o que a revisão achou ────────────────────────────────────────────────────

/** Marca vazia da condução na linha, sem trabalho. */
const mark = (dir, subject, trailers = []) => gitIn(dir)("commit", "-q", "--allow-empty", "-m", subject, ...(trailers.length ? ["-m", trailers.join("\n")] : []));
const marker = (dir, id, attempt) => mark(dir, `Conducao: abrir ${id} tentativa ${attempt} nonce ${"0".repeat(16)}`);

test("a trazida sem conferência e a desfeita que reabre seguem ocupando o banco", (t) => {
  const w = world(t, PAIR(null));
  const dir = w.line("F1");
  // Marcador sem nada que o encerre: a referência da tentativa já se apagou no trazer.
  marker(dir, "T1", 1);
  empurrarCopia({ repo: dir, ciclo: CYCLE });
  assert.equal(w.gate("T2", { remote: true }).segura, "T1");
  assert.equal(w.gate("T2", { remote: true }).porque, "em-curso");

  assert.equal(w.join("T1", w.deliver("F1", "T1", { [FIRST]: sql })).acao, "juntada");
  undoDelivery({ repo: dir, ciclo: CYCLE, task: "T1", motivo: "teste" });
  assert.equal(w.join("T1", gitIn(dir)("rev-parse", "HEAD"), { undo: true }).acao, "juntada");
  marker(dir, "T1", 2);
  empurrarCopia({ repo: dir, ciclo: CYCLE });
  assert.equal(w.gate("T2", { remote: true }).porque, "em-curso");
});

test("a recusa superada por nova conferência e a publicação dispensada soltam o banco", (t) => {
  const w = world(t, PAIR("sim, nesta task"));
  const dir = w.line("F1");
  marker(dir, "T1", 1);
  mark(dir, "Conducao: T1 publicacao recusada");
  empurrarCopia({ repo: dir, ciclo: CYCLE });
  assert.equal(w.gate("T2", { remote: true }).porque, "publicacao-recusada");
  assert.equal(w.join("T1", w.deliver("F1", "T1", { [FIRST]: sql }, { publication: "nao-se-aplica" })).acao, "juntada");
  assert.equal(w.gate("T2", { remote: true, green: w.g("rev-parse", "HEAD") }), null);
});

test("duas migrations na mesma entrega entram uma por vez", (t) => {
  const w = world(t, [{ id: "T1", phase: "F1", outputs: ["src/t1.mjs"] }, { id: "T2", phase: "F1", outputs: [SECOND] }]);
  const first = w.deliver("F1", "T1", { "src/t1.mjs": "export const one = 1;\n", [FIRST]: sql });
  const both = w.deliver("F1", "T2", { [SECOND]: sql });
  const held = w.join("T2", both);
  assert.equal(held.acao, "juncao-adiada", JSON.stringify(held));
  assert.equal(held.segura, "T1");
  assert.equal(w.join("T1", first).acao, "juntada");
});

test("join recusa verde que não é sha de um commit do clone", (t) => {
  const w = world(t, PAIR(null));
  const sha = w.deliver("F1", "T1", { [FIRST]: sql });
  assert.throws(() => w.join("T1", sha, { green: "HEAD" }), /--verde/);
  assert.throws(() => w.join("T1", sha, { green: "f".repeat(40) }), /--verde/);
});

test("publicar a tela não publica a migration, e a resposta não cala a que entrou depois", () => {
  const screen = db("T1", "F1", { publicacao: ["vercel --prod"] });
  const publishing = db("T2", "F1", { publicacao: ["db push"] });
  const state = stateOf({ conferred: ["T1"], green: ["T1"], published: ["T1"] });
  state.joined.set("T1", { paths: ["db/migrations/1_a.sql"], at: "2026-12-26T09:00:00Z" });
  const answered = (abertaEm) => [{ task: "T2", tentativa: 0, motivo: "migration-sem-publicacao", abertaEm, respondidaEm: "2026-12-26T10:00:00Z" }];
  assert.equal(decide([screen, publishing], "F1", state, { done: ["T1"] }).motivo, "migration-sem-publicacao");
  assert.deepEqual(opened(decide([screen, publishing], "F1", state, { done: ["T1"], perguntasAbertas: answered("2026-12-26T09:30:00Z") })), ["T2"]);
  assert.equal(decide([screen, publishing], "F1", state, { done: ["T1"], perguntasAbertas: answered("2026-12-26T08:30:00Z") }).motivo, "migration-sem-publicacao");
  // Epoch em segundos vale como o instante ISO.
  assert.equal(decide([screen, publishing], "F1", state, { done: ["T1"], perguntasAbertas: answered(Date.parse("2026-12-26T08:30:00Z") / 1000) }).motivo, "migration-sem-publicacao");
  // A dispensada também não sobe calada.
  const dismissed = stateOf({ conferred: ["T2"], green: ["T2"], waived: ["T2"] });
  dismissed.joined.set("T2", { paths: ["db/migrations/2_b.sql"], at: "2026-12-26T09:00:00Z" });
  assert.equal(decide([publishing, db("T3", "F1", { publicacao: ["db push"] })], "F1", dismissed, { done: ["T2"] }).motivo, "migration-sem-publicacao");
});

test("o grupo abre quando a migration de fora de que depende não publica e está verde", () => {
  const silent = db("T4", "F1");
  const member = db("T1", "F1", { publicacao: ["db push"], publicacaoEmOutraTask: "o push sai na T3; esta task não publica" });
  const publisher = task("T3", "F1", { publicacao: ["db push"], deps: ["T1", "T4"] });
  const plan = planOf([member, publisher, silent]);
  assert.equal(databaseGate(plan, stateOf()).heldBy("T4"), null);
  assert.equal(databaseGate(plan, stateOf({ conferred: ["T4"], green: ["T4"] }), { done: new Set(["T4"]) }).heldBy("T1"), null);
});

test("a trazida por cherry-pick, sem marcador na linha, ocupa o banco, e a recusada também", (t) => {
  const w = world(t, PAIR(null));
  const dir = w.line("F1");
  write(dir, FIRST, sql);
  gitIn(dir)("add", "-A", "-f", "--", FIRST);
  gitIn(dir)("commit", "-q", "-m", `${CYCLE}-F1/T1 — tarefa T1`);
  empurrarCopia({ repo: dir, ciclo: CYCLE });
  assert.equal(w.gate("T2", { remote: true }).porque, "em-curso");
  mark(dir, "Conducao: T1 publicacao recusada");
  empurrarCopia({ repo: dir, ciclo: CYCLE });
  assert.equal(w.gate("T2", { remote: true }).porque, "publicacao-recusada");
});

test("migration que chega na entrega de desfazimento entra na conta", (t) => {
  const w = world(t, [{ id: "T1", phase: "F1", outputs: ["src/t1.mjs"] }, { id: "T2", phase: "F1", outputs: [SECOND] }]);
  assert.equal(w.join("T1", w.deliver("F1", "T1", { "src/t1.mjs": "export const one = 1;\n" })).acao, "juntada");
  w.deliver("F1", "T2", { [SECOND]: sql });
  const dir = w.line("F1");
  undoDelivery({ repo: dir, ciclo: CYCLE, task: "T1", motivo: "teste" });
  const r = w.join("T1", gitIn(dir)("rev-parse", "HEAD"), { undo: true });
  assert.equal(r.acao, "juntada", JSON.stringify(r));
  assert.deepEqual([...w.read().state.joined.values()].flatMap((j) => j.paths), [SECOND]);
});

test("o desfazimento que o ramo já tem não solta a task refeita", (t) => {
  const third = migration("20261226000030", "tres");
  const w = world(t, [{ id: "T1", phase: "F1", outputs: ["src/t1.mjs"] }, { id: "T2", phase: "F2", outputs: [SECOND] }]);
  assert.equal(w.join("T1", w.deliver("F1", "T1", { [FIRST]: sql })).acao, "juntada");
  const dir = w.line("F1");
  undoDelivery({ repo: dir, ciclo: CYCLE, task: "T1", motivo: "teste" });
  assert.equal(w.join("T1", gitIn(dir)("rev-parse", "HEAD"), { undo: true }).acao, "juntada");
  // A outra linha recebe a ponta com o desfazimento antes de a T1 voltar.
  const other = gitIn(w.line("F2"));
  other("fetch", "-q", "origin", `refs/conducao-junta/${CYCLE}`);
  other("merge", "-q", "--no-ff", "--no-edit", "FETCH_HEAD");
  const two = w.deliver("F2", "T2", { [SECOND]: sql });
  assert.equal(w.join("T1", w.deliver("F1", "T1", { [third]: sql })).acao, "juntada");
  const held = w.join("T2", two);
  assert.equal(held.acao, "juncao-adiada", JSON.stringify(held));
  assert.equal(held.segura, "T1");
});
