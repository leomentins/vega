// destino: porta sempre
/**
 * publication-new-mode.test.mjs — no modo novo, a task que publica entra no ramo conferida como
 * pendente, a maestra publica e só então ela conta como publicada (VEGA-38 T55, AC-VEGA38-3 e -12).
 *
 * As marcas, a junção e a auditoria rodam num repositório com origin bare em pasta temporária e hooks
 * desligados; as decisões (`decidir`, `nextMaestraStep`) são puras, com estado montado.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { auditar, decidir, estadoDasTasks } from "../conducao.mjs";
import { opcaoDaPublicacao } from "../consentimento.mjs";
import { lerPlanoNoCommit } from "../ler-plano.mjs";
import { empurrarCopia, recusarPublicacao, registrarConferencia } from "../git-conducao.mjs";
import { joinDelivery, undoDelivery } from "../join.mjs";
import { coverageRefs, nextMaestraStep, rememberResults } from "../maestra-loop.mjs";
import { lerMarcas } from "../marcas.mjs";
import { databaseGate, emptyState } from "../migration-order.mjs";
import { setLinePhase } from "../phase-line.mjs";

const CONDUCTION = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../conducao.mjs");
const CYCLE = "TESTE-55-publicacao";
const PLAN = `.agents/ciclo/teste/${CYCLE}/canonico.md`;
const HEAD = "a".repeat(40);
const GREEN = "b".repeat(40);

// ── o repositório ────────────────────────────────────────────────────────────

const block = ({ id, phase, station = "condutora", publication = null, deps = null }) =>
  [
    `#### ${id} — tarefa ${id}`,
    "",
    `- **Objetivo:** tarefa ${id}`,
    "- **satisfies:** [AC-TESTE55-1]",
    `- **Inputs:** ${deps ?? "`README.md`"}`,
    `- **Outputs:** \`src/${id.toLowerCase()}.mjs\` (create)`,
    `- **Estação:** ${station}`,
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
    ...[...new Set(tasks.map((t) => t.phase))].flatMap((phase) => [`### ${phase} — fase ${phase} (**Modelo:** sonnet)`, "", ...tasks.filter((t) => t.phase === phase).map(block)]),
    "## 4. Pronto",
    "",
  ].join("\n");

const PUBLISHES = { id: "T1", phase: "F1", publication: "vercel --prod" };
const PLAIN = { id: "T2", phase: "F1" };

const gitIn = (dir) => (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
function write(dir, file, text) {
  mkdirSync(path.join(dir, path.dirname(file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
}

/** O ramo do ciclo aberto em `repo`, com a F1 autorizada, e a linha dela numa árvore destacada. */
function world(t, { tasks = [PUBLISHES, PLAIN], newMode = true } = {}) {
  const base = pastaTemporaria("publication-");
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const origin = path.join(base, "origin.git");
  const repo = path.join(base, "repo");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  const g = gitIn(repo);
  for (const [k, v] of [["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"], ["core.hooksPath", "/dev/null"]]) g("config", k, v);
  g("remote", "add", "origin", origin);
  write(repo, "README.md", "x\n");
  g("add", "-A");
  g("commit", "-q", "-m", "base");
  g("push", "-q", "origin", "main");
  g("switch", "-q", "-c", `ciclo-${CYCLE}`);
  write(repo, PLAN, planText(tasks));
  g("add", "-A");
  g("commit", "-q", "-m", "plano");
  if (newMode) g("commit", "-q", "--allow-empty", "-m", "Conducao: ciclo ramo maestra", "-m", `Conducao-Ciclo-Id: ${CYCLE}`);
  g("commit", "-q", "--allow-empty", "-m", "Conducao: F1 autorizada", "-m", "sim do operador", "-m", `Conducao-Plano: ${g("rev-parse", `HEAD:${PLAN}`)}`);
  g("push", "-q", "origin", `ciclo-${CYCLE}`);
  let line = repo;
  if (newMode) {
    line = path.join(base, "F1");
    g("worktree", "add", "-q", "--detach", line, "HEAD");
    setLinePhase(line, CYCLE, "F1");
  }
  const l = gitIn(line);
  const code = (id) => {
    const before = l("rev-parse", "HEAD");
    write(line, `src/${id.toLowerCase()}.mjs`, `export const id = "${id}";\n`);
    l("add", "-A");
    l("commit", "-q", "-m", `${CYCLE}-F1/${id} — tarefa ${id}`);
    return { before, until: l("rev-parse", "HEAD") };
  };
  const conferir = (task, publicacao, extra = {}) => registrarConferencia({ repo: line, ciclo: CYCLE, task, verificacao: "verde", publicacao, maestra: true, sessao: "s-condutora", ...extra });
  const push = () => empurrarCopia({ repo: line, ciclo: CYCLE });
  const join = (task) => joinDelivery({ repo, ciclo: CYCLE, task, sha: l("rev-parse", "HEAD") });
  const state = () => estadoDasTasks(lerMarcas(line, "HEAD", CYCLE), []);
  const lastMark = (task) => lerMarcas(line, "HEAD", CYCLE).filter((m) => m.task === task).at(-1);
  return { repo, line, g, l, code, conferir, push, join, state, lastMark };
}

/** A pendente de task trazida de filha, como a conferência a grava (o registro `trazida` já apagado). */
function pendingFromChild(w, task) {
  const { before, until } = w.code(task);
  w.l("commit", "-q", "--allow-empty", "-m", `Conducao: ${task} conferida`, "-m", [
    `Conducao-Task: ${task}`,
    "Conducao-Sha-Filha: 1234567",
    "Conducao-Sessao-Filha: s-filha",
    "Conducao-Nonce: n-T1-1",
    "Conducao-Verificacao: verde",
    "Conducao-Publicacao: pendente",
    `Conducao-Base: ${before}`,
    `Conducao-Ate: ${until}`,
    "Conducao-Tentativa: 1",
  ].join("\n"));
  w.push();
}

/** O sim à pergunta própria da publicação da T1, como a conferência o recebe (VEGA-38 T67). */
const ownYes = (w) => ({ sim: opcaoDaPublicacao(CYCLE, lerPlanoNoCommit(w.line, "HEAD", CYCLE).plano.porId.get("T1")), pergunta: "p-00000000000000a1", conductorSession: "session_m" });

// ── as decisões ──────────────────────────────────────────────────────────────

const task = (id, fase, extra = {}) => ({ id, fase, deps: [], publicacao: [], outputs: [`src/${id}.mjs`], estacao: "servidor", prazoMin: 120, protegida: [], classe: "comum", ...extra });
function planOf(...tasks) {
  const ids = [...new Set(tasks.map((t) => t.fase))];
  return { fases: ids.map((id) => ({ id, tasks: tasks.filter((t) => t.fase === id).map((t) => t.id), modelo: "sonnet" })), porId: new Map(tasks.map((t) => [t.id, t])), tasks, largura: 3 };
}

const conducted = (plan, conferred, pending, extra = {}) =>
  decidir({
    ciclo: CYCLE,
    head: HEAD,
    plano: plan,
    planoBlob: "c".repeat(40),
    autorizacoes: plan.fases.map((f) => ({ fase: f.id, sha: "d".repeat(40) })),
    estado: { feitas: new Set(conferred), publicacaoPendente: new Set(pending), recusadas: new Set(), emVoo: new Map(), falhas: new Map(), falhasAmbiente: new Map(), maxTent: new Map(), trazidas: new Map(), decididos: new Set() },
    entrada: { filhas: [] },
    agora: Date.parse("2026-12-27T10:00:00Z") / 1000,
    newMode: true,
    ...extra,
  });

const publisher = (extra = {}) => task("T1", "F1", { publicacao: ["vercel --prod"], ...extra });
const conductor = (fase, extra = {}) => ({ fase, sessao: `s-${fase}`, ...extra });

/** O laço com as tasks de `joined` no ramo e na rodada verde, e as de `unpublished` por publicar. */
function loop(plan, joined, unpublished, extra = {}) {
  return {
    ciclo: CYCLE,
    head: HEAD,
    plan,
    done: new Set(joined),
    joined: new Set(joined),
    deliveries: [],
    unpublished: new Set(unpublished),
    inGreen: new Set(joined),
    unstamped: [],
    coverage: { faltam: [] },
    pending: [],
    green: GREEN,
    conductors: [conductor("F1")],
    results: new Map(),
    sent: new Set(),
    ...extra,
  };
}

/** Executa o laço marcando cada ação como feita, até `esperar`. */
function drain(s) {
  const actions = [];
  for (let i = 0; i < 20; i++) {
    const a = nextMaestraStep(s);
    actions.push(a);
    if (a.acao === "esperar") return actions;
    s.sent.add(a.chave);
  }
  throw new Error("o laço não parou");
}
const reasons = (action) => (action.motivos ?? []).map((m) => m.motivo);

// ── os quinze ────────────────────────────────────────────────────────────────

test("no modo novo a task que publica é conferida com publicação pendente e é juntada", (t) => {
  const w = world(t);
  w.code("T1");
  assert.equal(w.conferir("T1", "pendente").acao, "conferida");
  assert.equal(w.join("T1").acao, "juntada");
  assert.equal(lerMarcas(w.repo, "HEAD", CYCLE).findLast((m) => m.tipo === "conferida").trailers["Conducao-Publicacao"], "pendente");
});

test("pendente não conta como publicada e segura quem depende da publicação", (t) => {
  const w = world(t);
  w.code("T1");
  w.conferir("T1", "pendente");
  assert.deepEqual([...w.state().publicacaoPendente], ["T1"]);

  const plan = planOf(publisher(), task("T2", "F1", { deps: ["T1"] }), task("T3", "F1"));
  const open = conducted(plan, ["T1"], ["T1"]);
  assert.deepEqual([open.acao, open.tarefas.map((x) => x.task)], ["abrir", ["T3"]]);
  const held = conducted(plan, ["T1", "T3"], ["T1"]);
  assert.deepEqual([held.acao, held.motivo, held.tasks], ["esperar", "publicacao-pendente", ["T1"]]);

  const across = planOf(publisher(), task("T2", "F2", { deps: ["T1"] }));
  const other = conducted(across, ["T1"], ["T1"], { linePhaseId: "F2" });
  assert.deepEqual([other.acao, other.motivo], ["esperar", "publicacao-pendente"]);
});

test("a fase com publicação pendente não fecha", () => {
  const closing = task("T2", "F1", { fechamento: true });
  const plan = planOf(publisher(), closing);
  const before = conducted(plan, ["T1"], ["T1"]);
  assert.deepEqual([before.acao, before.motivo], ["esperar", "publicacao-pendente"]);
  assert.equal(conducted(plan, ["T1"], []).acao, "fechar-fase");

  const line = { linePhaseId: "F1", greenContainsClosing: true };
  const after = conducted(plan, ["T1", "T2"], ["T1"], line);
  assert.deepEqual([after.acao, after.motivo], ["esperar", "publicacao-pendente"]);
  assert.equal(conducted(plan, ["T1", "T2"], [], line).acao, "encerrar-sessao");
});

test("depois de publicada a condutora grava feita sem o registro da trazida", (t) => {
  const w = world(t, { tasks: [{ ...PUBLISHES, station: "servidor" }, PLAIN] });
  pendingFromChild(w, "T1");
  assert.equal(w.join("T1").acao, "juntada");
  const done = w.conferir("T1", "feita", { maestra: false, sessao: null, ...ownYes(w) });
  assert.equal(done.acao, "conferida");
  const mark = w.lastMark("T1");
  assert.deepEqual(
    ["Conducao-Publicacao", "Conducao-Sha-Filha", "Conducao-Sessao-Filha", "Conducao-Nonce"].map((k) => mark.trailers[k]),
    ["feita", "1234567", "s-filha", "n-T1-1"],
  );
  assert.equal(w.state().publicacaoPendente.size, 0);
  assert.equal(w.join("T1").acao, "juntada", "a conferência final também entra no ramo");
});

test("publicação recusada fica gravada e as dependentes não abrem", (t) => {
  const w = world(t, { tasks: [{ ...PUBLISHES, station: "servidor" }, PLAIN] });
  pendingFromChild(w, "T1");
  const refused = recusarPublicacao({ repo: w.line, ciclo: CYCLE, task: "T1", motivo: "o operador disse não" });
  assert.deepEqual([refused.acao, refused.nonce], ["publicacao-recusada", "n-T1-1"]);
  assert.equal(w.lastMark("T1").tipo, "recusada");
  const state = w.state();
  assert.deepEqual([state.feitas.has("T1"), state.recusadas.has("T1")], [false, true]);

  const plan = planOf(publisher(), task("T2", "F1", { deps: ["T1"] }));
  const next = conducted(plan, [], [], { estado: { ...state, decididasComSessao: [] } });
  assert.deepEqual([next.acao, next.motivo], ["parar", "publicacao-recusada"]);

  undoDelivery({ repo: w.line, ciclo: CYCLE, task: "T1", motivo: "publicacao-recusada" });
  assert.deepEqual([w.state().feitas.has("T1"), w.state().recusadas.has("T1")], [false, false]);
});

test("fora do modo novo pendente é recusado", (t) => {
  const w = world(t, { newMode: false });
  w.code("T1");
  assert.throws(() => w.conferir("T1", "pendente"), { codigo: "pendente-fora-do-modo-novo" });
});

test("pendente em task que não publica é recusado", (t) => {
  const w = world(t, { tasks: [PUBLISHES, PLAIN, { id: "T3", phase: "F1", publication: "vercel --prod sai no Pós-merge do `/close-cycle`" }] });
  w.code("T2");
  assert.throws(() => w.conferir("T2", "pendente"), { codigo: "pendente-sem-publicacao" });
  w.code("T3");
  assert.throws(() => w.conferir("T3", "pendente"), { codigo: "pendente-sem-publicacao" });
});

test("laço não publica task sem conferência verde", () => {
  const actions = drain(loop(planOf(publisher()), ["T1"], ["T1"], { unverified: new Set(["T1"]) }));
  assert.deepEqual(actions.filter((a) => a.acao === "publicar"), []);
  assert.ok(reasons(actions.at(-1)).includes("sem-conferencia-verde"));
  assert.equal(nextMaestraStep(loop(planOf(publisher()), ["T1"], ["T1"])).acao, "publicar");
});

test("publicação que falhou não vira publicada", (t) => {
  const s = loop(planOf(publisher()), ["T1"], ["T1"]);
  const first = nextMaestraStep(s);
  assert.equal(first.acao, "publicar");
  s.sent.add(first.chave);
  const silent = drain(s);
  assert.deepEqual(silent.filter((a) => a.acao === "publicar" || a.mensagem?.startsWith("PUBLICADA")), [], "feita sem resultado não conta");
  assert.ok(reasons(silent.at(-1)).includes("publicacao-sem-resultado"));

  s.results.set(first.chave, { resultado: "falhou", motivo: "o gate recusou", commit: GREEN });
  const actions = drain(s);
  assert.deepEqual(actions.map((a) => a.acao), ["mensagem", "perguntar", "esperar"]);
  assert.match(actions[0].mensagem, /PUBLICAÇÃO FALHOU T1.*o gate recusou/);
  assert.equal(actions[1].motivo, "publicacao-falhou");
  assert.ok(reasons(actions[2]).includes("publicacao-falhou"));

  s.green = "e".repeat(40);
  const again = nextMaestraStep(s);
  assert.deepEqual([again.acao, again.chave], ["publicar", `${first.chave}:r1`], "o conserto publica de novo");

  const w = world(t);
  const stored = rememberResults(w.repo, CYCLE, [{ chave: first.chave, resultado: "falhou", motivo: "x" }], GREEN);
  assert.equal(stored.get(first.chave).commit, GREEN);
  assert.equal(rememberResults(w.repo, CYCLE, [{ chave: first.chave, resultado: "falhou" }], "e".repeat(40)).get(first.chave).commit, GREEN, "repetir o registro não muda o commit");
  assert.throws(() => rememberResults(w.repo, CYCLE, [{ chave: first.chave, resultado: "talvez" }]), /inválido/);
});

test("a maestra não abre fase que depende de pendente", () => {
  const plan = planOf(publisher(), task("T2", "F2", { deps: ["T1"] }));
  const s = loop(plan, ["T1"], ["T1"], { green: null, inGreen: new Set() });
  assert.equal(nextMaestraStep(s).acao, "esperar");
  s.unpublished = new Set();
  const open = nextMaestraStep(s);
  assert.deepEqual([open.acao, open.fase], ["criar-condutora", "F2"]);

  const waiting = loop(plan, ["T1"], ["T1"], { green: null, inGreen: new Set(), conductors: [conductor("F1"), conductor("F2")] });
  assert.equal(nextMaestraStep(waiting).acao, "esperar", "nem acorda quem espera a dependência");
  waiting.unpublished = new Set();
  assert.equal(nextMaestraStep(waiting).mensagem, "ENTROU T1");
});

test("auditoria reprova pendente sem feita", (t) => {
  const w = world(t);
  w.code("T1");
  w.conferir("T1", "pendente");
  const rules = () => auditar({ repo: w.line, ciclo: CYCLE, ref: "HEAD" }).violacoes.filter((v) => v.task === "T1").map((v) => v.regra);
  assert.deepEqual(rules(), ["publicacao-pendente"]);
  w.conferir("T1", "feita", ownYes(w));
  assert.deepEqual(rules(), []);
});

test("ciclo com publicação pendente não mescla", () => {
  const plan = planOf(publisher());
  const merge = { merge: { action: "mesclar", pr: 7 }, mergeRequest: { proposta: 7, sha: GREEN }, head: GREEN };
  const held = drain(loop(plan, ["T1"], ["T1"], merge));
  assert.deepEqual(held.filter((a) => a.acao === "mesclar" || a.fase === "fechamento"), []);

  const closing = conducted(plan, ["T1"], ["T1"]);
  assert.deepEqual([closing.acao, closing.motivo], ["esperar", "publicacao-pendente"]);
});

test("o que o operador recusou publicar não mescla enquanto está no ramo", () => {
  const s = loop(planOf(publisher()), ["T1"], [], { merge: { action: "mesclar", pr: 7 }, mergeRequest: { proposta: 7, sha: GREEN }, head: GREEN, refusedPublication: new Set(["T1"]) });
  const actions = drain(s);
  assert.deepEqual(actions.filter((a) => a.acao === "mesclar" || a.fase === "fechamento"), []);
  assert.ok(reasons(actions.at(-1)).includes("publicacao-recusada"));
});

test("publicada sem registro é esperada e reenviada", () => {
  const s = loop(planOf(publisher()), ["T1"], ["T1"]);
  const first = nextMaestraStep(s);
  s.sent.add(first.chave);
  s.results.set(first.chave, { resultado: "ok", motivo: null, commit: GREEN });
  const actions = drain(s);
  assert.deepEqual([actions[0].acao, actions[0].para], ["mensagem", "s-F1"]);
  assert.match(actions[0].mensagem, /^PUBLICADA T1 /);
  assert.ok(reasons(actions.at(-1)).includes("publicacao-sem-registro"));
  assert.equal(actions.filter((a) => a.acao === "publicar").length, 0);

  s.conductors = [conductor("F1", { sessao: "s-nova" })];
  assert.deepEqual([nextMaestraStep(s).acao, nextMaestraStep(s).para], ["mensagem", "s-nova"]);
  s.conductors = [conductor("F1", { encerrada: true })];
  const reopened = nextMaestraStep(s);
  assert.deepEqual([reopened.acao, reopened.fase], ["criar-condutora", "F1"]);
  assert.match(reopened.recado, /^PUBLICADA T1 /);
});

test("banco livre leva a rodada verde e a fase destrava", () => {
  const plan = planOf(task("T1", "F1", { migracao: true }), task("T2", "F2", { migracao: true }));
  const s = loop(plan, ["T1"], [], { conductors: [conductor("F2")], databaseWaited: new Set(["T2"]), databaseHeld: () => null, inGreen: new Set() });
  const message = nextMaestraStep(s);
  assert.equal(message.mensagem, `BANCO LIVRE ${GREEN}`);

  const database = { ...emptyState(), joined: new Map([["T1", { paths: ["x.sql"] }]]), conferred: new Set(["T1"]), done: new Set(["T1"]) };
  const done = new Set(["T1"]);
  assert.equal(databaseGate(plan, database, { done }).heldBy("T2").porque, "rodada-verde-pendente");
  // O sha do recado é o `ci` verde com que a condutora chama o `proximo`: a T1 sai do caminho.
  database.green.add("T1");
  assert.equal(databaseGate(plan, database, { done }).heldBy("T2"), null);
});

test("o laço abre o fechamento antes de mesclar ou avisar", () => {
  for (const [action, expected] of [["mesclar", "mesclar"], ["avisar", "avisar"]]) {
    const s = loop(planOf(task("T1", "F1")), ["T1"], [], { head: GREEN, conductors: [conductor("F1", { encerrada: true })], merge: { action, notify: true, pr: 7 } });
    const open = nextMaestraStep(s);
    assert.deepEqual([open.acao, open.fase], ["criar-condutora", "fechamento"]);
    s.sent.add(open.chave);
    s.conductors.push(conductor("fechamento"));
    const waiting = nextMaestraStep(s);
    assert.deepEqual([waiting.acao, reasons(waiting).includes("aguardando-mesclar")], ["esperar", true]);
    // Os commits do fechamento andam o ramo além do verde: o `MESCLAR` vale mesmo assim.
    s.mergeRequest = { proposta: 7, sha: HEAD };
    s.head = HEAD;
    assert.equal(nextMaestraStep(s).acao, expected);
  }
});

test("com a tela falhada a migration que apaga não sobe", () => {
  const plan = planOf(publisher(), task("T2", "F1", { publicacao: ["db push"] }));
  const s = loop(plan, ["T1", "T2"], ["T1", "T2"], { pending: [{ file: "m.sql", sql: "drop", task: "T2" }], destructive: () => [{ operation: "drop", kind: "table", name: "x" }] });
  const screen = nextMaestraStep(s);
  assert.equal(screen.verbo, "vercel --prod");
  s.sent.add(screen.chave);
  assert.deepEqual(drain(s).filter((a) => a.acao === "publicar"), [], "sem resultado da tela o banco espera");
  s.results.set(screen.chave, { resultado: "falhou", motivo: "x", commit: GREEN });
  const actions = drain(s);
  assert.deepEqual(actions.filter((a) => a.acao === "publicar"), []);
  assert.ok(reasons(actions.at(-1)).includes("tela-antes-do-banco"));
  // O conserto da tela entrou e a rodada nova corre: a T1 saiu do verde, e o banco segue esperando.
  s.inGreen = new Set(["T2"]);
  assert.deepEqual(drain(s).filter((a) => a.acao === "publicar"), []);
  // A tela dita feita sem `ok` também segura o banco.
  const said = loop(plan, ["T1", "T2"], ["T2"], { pending: s.pending, destructive: s.destructive, unrecorded: new Set(["T1"]) });
  assert.deepEqual(drain(said).filter((a) => a.acao === "publicar"), []);
});

test("o conserto reconfere pendente, e feita sem pendente é recusada", (t) => {
  const w = world(t, { tasks: [{ ...PUBLISHES, station: "servidor" }, PLAIN] });
  assert.throws(() => w.conferir("T1", "feita", { maestra: false, sim: "pode" }), { codigo: "feita-sem-pendente" });
  pendingFromChild(w, "T1");
  assert.equal(w.conferir("T1", "pendente", { maestra: false, sessao: null }).acao, "conferida");
  const mark = w.lastMark("T1");
  assert.deepEqual([mark.trailers["Conducao-Nonce"], mark.trailers["Conducao-Ate"]], ["n-T1-1", undefined]);
});

test("sessão de fechamento morta se reabre e a feita sem ok pergunta", () => {
  const closed = loop(planOf(task("T1", "F1")), ["T1"], [], { head: GREEN, conductors: [conductor("fechamento", { encerrada: true })], sent: new Set(["condutora:fechamento"]) });
  assert.deepEqual([nextMaestraStep(closed).acao, nextMaestraStep(closed).fase], ["criar-condutora", "fechamento"]);
  const said = loop(planOf(publisher(), task("T2", "F2", { deps: ["T1"] })), ["T1"], [], { unrecorded: new Set(["T1"]) });
  const actions = drain(said);
  assert.equal(actions[0].motivo, "feita-sem-resultado");
  assert.deepEqual(actions.filter((a) => a.acao === "criar-condutora"), []);
});

test("o verbo maestra-laco lê a entrada", (t) => {
  const w = world(t);
  const bin = path.join(path.dirname(w.repo), "bin");
  write(bin, "gh", "#!/bin/sh\necho '[]'\n");
  chmodSync(path.join(bin, "gh"), 0o755);
  const entry = JSON.stringify({ resultados: [{ chave: "publicar:T1:x", resultado: "talvez" }] });
  const run = spawnSync(process.execPath, [CONDUCTION, "maestra-laco", "--repo", w.repo, "--ciclo", CYCLE, "--sessao", "s", "--entrada", entry], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
  assert.match(`${run.stdout}${run.stderr}`, /resultado de publicação inválido/);
});

test("o não do operador se grava na task já conferida, e sobe na ponta juntada", (t) => {
  const w = world(t);
  w.g("commit", "-q", "--allow-empty", "-m", "Conducao: T1 conferida", "-m", "Conducao-Task: T1\nConducao-Verificacao: verde\nConducao-Publicacao: nao-se-aplica");
  // Sem o registro da trazida, que a conferência apaga.
  const r = recusarPublicacao({ repo: w.repo, ciclo: CYCLE, task: "T1", motivo: "o operador disse não" });
  assert.equal(r.acao, "publicacao-recusada", JSON.stringify(r));
  const [up] = w.g("ls-remote", "origin", `refs/conducao-junta/${CYCLE}`).split("\t");
  assert.equal(up, w.g("rev-parse", "HEAD"));
  // A linha da fase lê os sins também na ponta juntada, sem tê-la mesclado.
  assert.deepEqual(coverageRefs(w.line, CYCLE), ["HEAD", up]);
  w.g("commit", "-q", "--allow-empty", "-m", "Conducao: T1 conferida", "-m", "Conducao-Task: T1\nConducao-Verificacao: verde\nConducao-Publicacao: feita");
  assert.throws(() => recusarPublicacao({ repo: w.repo, ciclo: CYCLE, task: "T1", motivo: "tarde" }), (e) => e.codigo === "publicacao-ja-feita");
});

