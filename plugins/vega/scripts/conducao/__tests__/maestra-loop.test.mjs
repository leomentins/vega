// destino: porta sempre
/**
 * maestra-loop.test.mjs — o laço da maestra devolve uma ação por vez, na ordem certa, para todas as
 * fases abertas (VEGA-38 T35, AC-VEGA38-3, AC-VEGA38-5, AC-VEGA38-6).
 *
 * A decisão é pura e se testa com estado montado; a árvore de publicação e o desfazimento de linha
 * encerrada rodam num repositório com origin bare em pasta temporária, com hooks desligados.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { estadoDasTasks } from "../conducao.mjs";
import { empurrarCopia } from "../git-conducao.mjs";
import { joinDelivery } from "../join.mjs";
import { classifyMigration, nextMaestraStep, publishCommand, publishTree, stillStands, undoFromClosedLine } from "../maestra-loop.mjs";
import { lerMarcas } from "../marcas.mjs";
import { setLinePhase } from "../phase-line.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../../..");
const EXTRACTOR = path.join(ROOT, ".claude/hooks/lib/destructive-objects.mjs");
// No plugin exportado o extrator do projeto não existe: os casos de banco não se montam.
const EXPORTED = !existsSync(EXTRACTOR);
const destructive = EXPORTED ? null : (await import(pathToFileURL(EXTRACTOR).href)).destructiveObjects;

const HEAD = "a".repeat(40);
const GREEN = "b".repeat(40);
const task = (id, fase, extra = {}) => ({ id, fase, deps: [], publicacao: [], outputs: [], ...extra });
function planOf(...tasks) {
  const ids = [...new Set(tasks.map((t) => t.fase))];
  return { fases: ids.map((id) => ({ id, tasks: tasks.filter((t) => t.fase === id).map((t) => t.id), modelo: "sonnet" })), porId: new Map(tasks.map((t) => [t.id, t])) };
}
const conductor = (fase, extra = {}) => ({ fase, sessao: `s-${fase}`, ...extra });
const state = (plan, extra = {}) => ({
  ciclo: "TESTE-35-laco",
  head: HEAD,
  plan,
  done: new Set(),
  joined: new Set(),
  deliveries: [],
  unpublished: new Set(),
  inGreen: new Set(),
  unstamped: [],
  coverage: { faltam: [] },
  pending: [],
  destructive,
  green: null,
  sent: new Set(),
  ...extra,
});

/** Publicação pronta: todas as tasks conferidas, no ramo e na rodada verde. */
function publishing(plan, extra = {}) {
  const ids = [...plan.porId.keys()];
  return state(plan, {
    done: new Set(ids),
    joined: new Set(ids),
    unpublished: new Set(ids.filter((id) => plan.porId.get(id).publicacao.length)),
    inGreen: new Set(ids),
    green: GREEN,
    conductors: plan.fases.map((f) => conductor(f.id)),
    ...extra,
  });
}

/** Executa o laço marcando cada ação como feita, até `esperar`; devolve as ações. */
function run(s) {
  const actions = [];
  for (let i = 0; i < 20; i++) {
    const a = nextMaestraStep(s);
    actions.push(a);
    if (a.acao === "esperar") return actions;
    s.sent.add(a.chave);
  }
  throw new Error("o laço não parou");
}
const published = (actions) => actions.filter((a) => a.acao === "publicar").map((a) => `${a.task}:${a.verbo}`);

test("duas fases prontas abrem duas condutoras", () => {
  const s = state(planOf(task("T1", "F1"), task("T2", "F2"), task("T3", "F3", { deps: ["T1"] })));
  const first = nextMaestraStep(s);
  assert.deepEqual([first.acao, first.fase], ["criar-condutora", "F1"]);
  s.conductors = [conductor("F1")];
  const second = nextMaestraStep(s);
  assert.deepEqual([second.acao, second.fase], ["criar-condutora", "F2"]);
  s.conductors.push(conductor("F2"));
  assert.equal(nextMaestraStep(s).acao, "esperar", "a F3 depende de task que ainda não entrou");
  assert.equal(nextMaestraStep(state(s.plan, { slots: 0 })).acao, "esperar");
});

test("fase presa a outra por uma task dela mesma não abre condutora", () => {
  // O caso do BNFT-4: a T27 só depende da T26, da mesma fase, e a T26 espera a T8, da F1.
  const plan = planOf(task("T8", "F1"), task("T26", "F2", { deps: ["T8"] }), task("T27", "F2", { deps: ["T26"] }));
  const waiting = nextMaestraStep(state(plan, { conductors: [conductor("F1")] }));
  assert.equal(waiting.acao, "esperar", JSON.stringify(waiting));
  // A T8 no ramo solta a T26; com a T26 feita na linha, a pronta é a T27.
  for (const done of [["T8"], ["T8", "T26"]]) {
    const a = nextMaestraStep(state(plan, { conductors: [conductor("F1")], done: new Set(done), joined: new Set(["T8"]) }));
    assert.deepEqual([a.acao, a.fase], ["criar-condutora", "F2"], done.join());
  }
  // Uma task sem dependência basta, com as outras ainda presas.
  const loose = planOf(task("T8", "F1"), task("T26", "F2", { deps: ["T8"] }), task("T27", "F2", { deps: ["T26"] }), task("T28", "F2"));
  const a = nextMaestraStep(state(loose, { conductors: [conductor("F1")] }));
  assert.deepEqual([a.acao, a.fase], ["criar-condutora", "F2"]);
});

test("a entrega é juntada com pergunta aberta ao operador", () => {
  const s = state(planOf(task("T1", "F1"), task("T2", "F2")), {
    openQuestions: ["p-aberta"],
    conductors: [conductor("F1"), conductor("F2")],
    done: new Set(["T1"]),
    deliveries: [{ task: "T1", fase: "F1", sha: GREEN }],
  });
  const a = nextMaestraStep(s);
  assert.deepEqual([a.acao, a.task, a.sha, a.segundoPlano], ["juntar", "T1", GREEN, true]);
  s.joining = true;
  const waiting = nextMaestraStep(s);
  assert.equal(waiting.acao, "esperar");
  assert.ok(waiting.motivos.some((m) => m.motivo === "juncao-em-curso"));
});

test("junção recusada vai à condutora da fase", () => {
  const s = state(planOf(task("T1", "F1")), {
    done: new Set(["T1"]),
    conductors: [conductor("F1")],
    deliveries: [{ task: "T1", fase: "F1", sha: GREEN }],
    refusals: [{ task: "T1", sha: GREEN, fase: "F1", motivo: "conflito:src/a.mjs" }],
  });
  const a = nextMaestraStep(s);
  assert.deepEqual([a.acao, a.para], ["mensagem", "s-F1"]);
  assert.match(a.mensagem, /JUNÇÃO RECUSADA T1: conflito:src\/a\.mjs/);
  s.sent.add(a.chave);
  assert.equal(nextMaestraStep(s).acao, "esperar", "a mesma entrega recusada não se junta de novo");
});

test("publica só com rodada verde que contém a task", () => {
  const plan = planOf(task("T1", "F1", { publicacao: ["vercel --prod"] }));
  const without = publishing(plan, { green: null });
  assert.deepEqual(published(run(without)), []);
  const outside = publishing(plan, { inGreen: new Set() });
  const actions = run(outside);
  assert.deepEqual(published(actions), []);
  assert.ok(actions.at(-1).motivos.some((m) => m.motivo === "sem-rodada-verde"));
  const ok = nextMaestraStep(publishing(plan));
  assert.deepEqual([ok.acao, ok.task, ok.commit], ["publicar", "T1", GREEN]);
});

test("ciclo da fábrica pronto mescla e ciclo de produto avisa", () => {
  const plan = planOf(task("T1", "F1"));
  // O `MESCLAR` da condutora de fechamento já chegou: sem ele o laço abre a sessão e espera.
  const ready = (merge) => publishing(plan, { head: GREEN, merge, mergeRequest: { proposta: merge.pr, sha: GREEN }, highlights: "## Travas: stop-scope.mjs (T1)", conductors: [conductor("F1", { encerrada: true })] });
  const factory = nextMaestraStep(ready({ action: "mesclar", pr: 7 }));
  assert.deepEqual([factory.acao, factory.proposta], ["mesclar", 7]);
  assert.match(factory.mensagem, /stop-scope\.mjs/);
  const product = ready({ action: "avisar", notify: true, pr: 8, reasons: ["módulo que avisa: labs"] });
  const warn = nextMaestraStep(product);
  assert.equal(warn.acao, "avisar");
  assert.match(warn.mensagem, /labs[\s\S]*stop-scope\.mjs/);
  product.sent.add(warn.chave);
  assert.equal(nextMaestraStep(product).acao, "esperar", "o aviso sai uma vez");
  const missing = nextMaestraStep(ready({ action: "falta", missing: ["CI vermelho no HEAD"], pr: 9 }));
  assert.deepEqual([missing.acao, missing.motivos[0].motivo], ["esperar", "mescla-falta"]);
});

test("nada a fazer espera e diz por quê", () => {
  const s = state(planOf(task("T1", "F1")), { conductors: [conductor("F1")], round: { acao: "esperar", motivo: "rodada-em-curso", run: 3 }, openQuestions: ["p-1"] });
  const a = nextMaestraStep(s);
  assert.equal(a.acao, "esperar");
  assert.deepEqual(a.motivos.map((m) => m.motivo), ["rodada-em-curso", "fases-em-curso", "esperando-operador"]);
});

test("condutora à espera é avisada de verde, de entrada e de banco livre", () => {
  const plan = planOf(task("T1", "F1"), task("T2", "F2", { deps: ["T1"] }), task("T3", "F3", { migracao: true }));
  const s = state(plan, {
    done: new Set(["T1"]),
    joined: new Set(["T1"]),
    inGreen: new Set(["T1"]),
    green: GREEN,
    conductors: [conductor("F1"), conductor("F2"), conductor("F3")],
    databaseWaited: new Set(["T3"]),
    databaseHeld: () => null,
  });
  const messages = run(s).filter((a) => a.acao === "mensagem").map((a) => `${a.fase} ${a.mensagem}`);
  assert.deepEqual(messages, [`F1 VERDE ${"b".repeat(8)}`, "F2 ENTROU T1", `F3 BANCO LIVRE ${GREEN}`]);
});

function git(dir, ...args) {
  return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
function write(dir, file, text) {
  mkdirSync(path.join(dir, path.dirname(file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
}
function repository(t) {
  const base = pastaTemporaria("maestra-loop-");
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const origin = path.join(base, "origin.git");
  const repo = path.join(base, "repo");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  for (const [k, v] of [["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"], ["core.hooksPath", "/dev/null"]]) git(repo, "config", k, v);
  git(repo, "remote", "add", "origin", origin);
  const commit = (dir, file, text, message) => {
    write(dir, file, text);
    git(dir, "add", "-A", "-f");
    git(dir, "commit", "-q", "-m", message);
    return git(dir, "rev-parse", "HEAD");
  };
  commit(repo, "README.md", "x\n", "base");
  git(repo, "push", "-q", "origin", "main");
  return { base, origin, repo, commit };
}

test("publica da árvore no commit da rodada verde", (t) => {
  const { base, repo, commit } = repository(t);
  const green = commit(repo, "a.txt", "verde\n", "rodada verde");
  commit(repo, "b.txt", "depois\n", "entrou depois do verde");
  const tree = publishTree({ repo, ciclo: "TESTE-35-laco", sha: green, root: base });
  assert.equal(git(tree, "rev-parse", "HEAD"), green);
  assert.equal(existsSync(path.join(tree, "b.txt")), false);
  assert.equal(publishTree({ repo, ciclo: "TESTE-35-laco", sha: green, root: base }), tree);
  const script = "scripts/publish.mjs";
  const publisher = `node '${path.join(tree, script)}' --repo '${tree}'`;
  assert.deepEqual(publishCommand({ verb: "db push", tree, script }), [`${publisher} db push`]);
  assert.deepEqual(publishCommand({ verb: "functions deploy", tree, script, outputs: ["supabase/functions/nodus-chat/index.ts"] }), [`${publisher} functions deploy nodus-chat`]);
  assert.equal(publishCommand({ verb: "estado.mjs db push", tree, script }), null);
  assert.equal(publishCommand({ verb: "db push", tree }), null, "sem o publicador declarado não há comando");
  assert.deepEqual(publishCommand({ verb: "vercel --prod", tree }), [`vercel --prod --cwd '${tree}'`]);
});

const SCREEN = task("T1", "F1", { publicacao: ["vercel --prod"] });
const BANK = task("T2", "F1", { publicacao: ["db push"] });
const migration = (sql, extra = {}) => ({ file: "20260101000000_m.sql", sql, task: "T2", ...extra });

test("tela não sobe antes da migration de que a árvore depende", { skip: EXPORTED }, () => {
  const plan = planOf(SCREEN, BANK);
  const pending = [migration("alter table public.x add column y int;")];
  const ready = publishing(plan, { pending });
  assert.equal(published([nextMaestraStep(ready)])[0], "T2:db push");
  const blocked = publishing(plan, { pending, inGreen: new Set(["T1"]) });
  const actions = run(blocked);
  assert.deepEqual(published(actions), []);
  assert.ok(actions.at(-1).motivos.some((m) => m.motivo === "banco-antes-da-tela"));
  const unreadable = run(publishing(plan, { pending: { erro: "histórico ilegível" } }));
  assert.deepEqual(published(unreadable), []);
});

test("commit sem carimbo de outra fase segura a publicação e chega à condutora dela", () => {
  const plan = planOf(SCREEN, task("T3", "F2"));
  const s = publishing(plan, { unstamped: [{ sha: "c".repeat(40), fase: "F2" }] });
  const actions = run(s);
  assert.deepEqual(published(actions), []);
  const message = actions.find((a) => a.acao === "mensagem");
  assert.equal(message.para, "s-F2");
  assert.match(message.mensagem, /carimbar\.mjs --fase F2/);
  assert.ok(actions.at(-1).motivos.some((m) => m.motivo === "carimbo-pendente"));
  assert.deepEqual(published(run(publishing(plan, { unstamped: null }))), [], "carimbo ilegível também segura");
});

/** Publica em sequência, tirando das pendentes o que o `db push` levou. */
function order(s) {
  const out = [];
  for (let a = nextMaestraStep(s); a.acao !== "esperar"; a = nextMaestraStep(s)) {
    s.sent.add(a.chave);
    if (a.acao !== "publicar") continue;
    s.results = new Map([...(s.results ?? []), [a.chave, { resultado: "ok" }]]);
    out.push(`${a.task}:${a.verbo}`);
    if (a.verbo === "db push") s.pending = [];
  }
  return out;
}

test("a que apaga sobe depois da tela", { skip: EXPORTED }, () => {
  const s = publishing(planOf(SCREEN, BANK), { pending: [migration("drop table public.velha;")] });
  assert.deepEqual(order(s), ["T1:vercel --prod", "T2:db push"]);
});

test("função recriada sobe antes da tela", { skip: EXPORTED }, () => {
  const sql = "drop function public.f(uuid);\ncreate function public.f(uuid, text) returns int language sql as $$ select 1 $$;";
  assert.equal(classifyMigration(sql, destructive), "aditiva");
  const s = publishing(planOf(SCREEN, BANK), { pending: [migration(sql)] });
  assert.deepEqual(order(s), ["T2:db push", "T1:vercel --prod"]);
});

const MIXED = "drop table public.velha;\ncreate table public.nova (id int);";

test("migration mista não sobe e volta para dividir", { skip: EXPORTED }, () => {
  assert.equal(classifyMigration(MIXED, destructive), "mista");
  const s = publishing(planOf(SCREEN, BANK), { pending: [migration(MIXED)] });
  const actions = run(s);
  assert.deepEqual(published(actions), []);
  const message = actions.find((a) => a.acao === "mensagem");
  assert.equal(message.mensagem, "undo-delivery T2 (migration-mista)");
  assert.ok(actions.at(-1).motivos.some((m) => m.motivo === "migration-mista"));
});

const CYCLE = "TESTE-35-laco";
const FILE = "supabase/migrations/20260101000000_m.sql";
const PLAN = [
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
  "#### T1 — banco",
  "",
  "- **Objetivo:** banco",
  "- **satisfies:** [AC-TESTE35-1]",
  "- **Inputs:** `README.md`",
  `- **Outputs:** \`${FILE}\` (create)`,
  "- **Estação:** servidor",
  "- **Independente:** sim",
  "- **Steps:** faz",
  "- **Verificação:** `true`.",
  "- **Esperado:** exit 0.",
  "- **Falha-se:** exit diferente de 0.",
  `- **Commit:** \`${CYCLE}-F1/T1 — banco\``,
  "",
  "## 4. Pronto",
  "",
].join("\n");

test("migration mista com a condutora encerrada sai do ramo e a task reabre", { skip: EXPORTED }, (t) => {
  const { base, repo, commit } = repository(t);
  git(repo, "switch", "-q", "-c", `ciclo-${CYCLE}`);
  commit(repo, `.agents/ciclo/teste/${CYCLE}/canonico.md`, PLAN, "plano");
  git(repo, "commit", "-q", "--allow-empty", "-m", "Conducao: ciclo ramo maestra", "-m", `Conducao-Ciclo-Id: ${CYCLE}`);
  git(repo, "push", "-q", "origin", `ciclo-${CYCLE}`);
  const line = path.join(base, "F1");
  git(repo, "worktree", "add", "-q", "--detach", line, "HEAD");
  setLinePhase(line, CYCLE, "F1");
  const before = git(line, "rev-parse", "HEAD");
  const until = commit(line, FILE, `${MIXED}\n`, `${CYCLE}-F1/T1 — banco`);
  git(line, "commit", "-q", "--allow-empty", "-m", "Conducao: T1 conferida", "-m", ["Conducao-Task: T1", "Conducao-Sha-Filha: 0000000", "Conducao-Sessao-Filha: -", "Conducao-Nonce: n-T1-1", "Conducao-Verificacao: verde", `Conducao-Base: ${before}`, `Conducao-Ate: ${until}`, "Conducao-Tentativa: 1"].join("\n"));
  empurrarCopia({ repo: line, ciclo: CYCLE });
  assert.equal(joinDelivery({ repo, ciclo: CYCLE, task: "T1", sha: git(line, "rev-parse", "HEAD") }).acao, "juntada");
  git(repo, "worktree", "remove", "--force", line);
  assert.ok(existsSync(path.join(repo, FILE)));

  const s = publishing(planOf(task("T1", "F1", { publicacao: ["db push"] })), { pending: [migration(MIXED, { task: "T1" })], conductors: [conductor("F1", { encerrada: true })] });
  const action = nextMaestraStep(s);
  assert.deepEqual([action.acao, action.task, action.motivo], ["desfazer", "T1", "migration-mista"]);
  const result = undoFromClosedLine({ repo, ciclo: CYCLE, phase: action.fase, task: action.task, motivo: action.motivo });
  assert.deepEqual([result.acao, result.juncao], ["desfeita", "juntada"]);
  assert.equal(existsSync(path.join(repo, FILE)), false);
  assert.equal(estadoDasTasks(lerMarcas(repo, "HEAD", CYCLE), []).feitas.has("T1"), false);
});

test("task refeita publica de novo e a memória da anterior não vale", () => {
  const plan = planOf(SCREEN);
  const s = publishing(plan, { version: new Map([["T1", "1".repeat(40)]]) });
  assert.deepEqual(published(run(s)), ["T1:vercel --prod"]);
  s.version = new Map([["T1", "2".repeat(40)]]);
  assert.deepEqual(published(run(s)), ["T1:vercel --prod"]);
});

test("publicação recusada segura as outras enquanto o código está na árvore", () => {
  const plan = planOf(SCREEN, task("T3", "F1", { publicacao: ["vercel --prod"] }));
  assert.deepEqual(published(run(publishing(plan, { refusedPublication: new Set(["T1"]) }))), []);
  assert.deepEqual(published(run(publishing(plan, { undoneOutsideGreen: ["T1"] }))), []);
});

test("task que saiu do plano sem fase conhecida vira pergunta, não erro", () => {
  const s = state(planOf(task("T1", "F1")), { joined: new Set(["T9"]) });
  assert.deepEqual([nextMaestraStep(s).acao, nextMaestraStep(s).motivo], ["perguntar", "sem-condutora"]);
});

test("junção adiada não se repete nem segura o resto", () => {
  const s = state(planOf(task("T1", "F1"), task("T2", "F2")), { done: new Set(["T1"]), conductors: [conductor("F1"), conductor("F2")], deliveries: [{ task: "T1", fase: "F1", sha: GREEN }] });
  const actions = run(s);
  assert.deepEqual(actions.map((a) => a.acao), ["juntar", "esperar"]);
  assert.ok(actions.at(-1).motivos.some((m) => m.motivo === "juncao-adiada"));
});

test("migration de outra task ainda não liberada segura o banco", { skip: EXPORTED }, () => {
  const plan = planOf(SCREEN, BANK, task("T3", "F1", { publicacao: ["db push"], publicacaoNoFechamento: true }));
  const s = publishing(plan, { joined: new Set(["T1", "T2"]), unpublished: new Set(["T1", "T2"]), pending: [migration("create table public.y (id int);", { task: "T3" })] });
  const actions = run(s);
  assert.deepEqual(published(actions), []);
  assert.ok(actions.at(-1).motivos.some((m) => m.motivo === "banco-preso"));
});

test("not null retirado não conta como apagar e constraint recriada não é mista", { skip: EXPORTED }, () => {
  assert.equal(classifyMigration("alter table public.x alter column y drop not null;", destructive), "aditiva");
  assert.equal(classifyMigration("create table if not exists public.z (id int);\nalter table public.x drop constraint if exists c;\nalter table public.x add constraint c check (y > 0);", destructive), "aditiva");
});

test("a recusa de uma task desfeita depois não vale para a refeita", () => {
  const order = ["recusada", "desfeita", "recusada-nova"];
  const contains = (a, b) => order.indexOf(a) <= order.indexOf(b);
  const undone = [{ task: "T1", sha: "desfeita" }];
  assert.equal(stillStands({ task: "T1", sha: "recusada" }, undone, contains), false);
  assert.equal(stillStands({ task: "T1", sha: "recusada-nova" }, undone, contains), true);
  assert.equal(stillStands({ task: "T2", sha: "recusada" }, undone, contains), true);
});

test("tipo trocado e linha apagada sobem depois da tela", { skip: EXPORTED }, () => {
  assert.equal(classifyMigration("alter table public.x alter column y type text;", destructive), "apaga");
  assert.equal(classifyMigration("truncate public.x;", destructive), "apaga");
});
