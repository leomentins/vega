// destino: porta sempre
/**
 * rehearsal-findings.test.mjs — o que o ensaio real e a conferência do PD-3 acharam no laço do modo
 * novo (VEGA-38 T59, AC-VEGA38-3 e -11). A decisão pura se testa com estado montado; o que é de linha,
 * junção e sim do ciclo, no mundo por script do ensaio de duas fases.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { decidir } from "../conducao.mjs";
import { openRefusals } from "../join.mjs";
import { nextMaestraStep, readLoopState } from "../maestra-loop.mjs";
import { BRANCH, CYCLE, Maestra, PLAN, WORK, gitIn, inMain, joinedTasks, planWith, play, start, world, write } from "./rehearsal-world.mjs";

// ── a decisão pura ───────────────────────────────────────────────────────────

const HEAD = "a".repeat(40);
const task = (id, fase, extra = {}) => ({ id, fase, deps: [], publicacao: [], protegida: [], outputs: [`src/${id}.mjs`], estacao: "servidor", prazoMin: 120, classe: "comum", ...extra });
function planOf(...tasks) {
  const ids = [...new Set(tasks.map((t) => t.fase))];
  return { fases: ids.map((id) => ({ id, tasks: tasks.filter((t) => t.fase === id).map((t) => t.id), modelo: "sonnet" })), porId: new Map(tasks.map((t) => [t.id, t])), tasks, largura: 3 };
}

/** O estado do laço da maestra com um vermelho diagnosticado e as duas condutoras vivas. */
const redState = (findings) => ({
  ciclo: "TESTE-59",
  head: HEAD,
  plan: planOf(task("T1", "F1"), task("T2", "F2")),
  done: new Set(),
  joined: new Set(),
  deliveries: [],
  unpublished: new Set(),
  findings,
  conductors: [{ fase: "F1", sessao: "s-F1" }, { fase: "F2", sessao: "s-F2" }],
  sent: new Set(),
});

/** Executa o laço marcando cada ação como feita, até ele parar. */
function loop(state) {
  const actions = [];
  for (let i = 0; i < 10; i++) {
    const a = nextMaestraStep(state);
    actions.push(a);
    if (a.acao === "esperar" || a.acao === "travado") return actions;
    state.sent.add(a.chave);
  }
  throw new Error("o laço não parou");
}

test("quem entrou de carona na junção de outra task não fica recusada", (t) => {
  const w = world(t, { tasks: ["T1", "T2"] });
  const commit = (subject) => {
    w.g("commit", "-q", "--allow-empty", "-m", subject);
    return w.g("rev-parse", "HEAD");
  };
  const delivered = commit("entrega com as duas");
  const later = commit("entrega seguinte");
  const marks = [
    { tipo: "conferida", task: "T1", sha: delivered },
    { tipo: "devolvida", task: "T1", chave: "conferencia:x", trailers: { "Conducao-Entrega": delivered } },
  ];
  assert.deepEqual([...openRefusals(w.repo, marks).keys()], ["T1"]);
  const joined = { tipo: "juntada", task: "T2", trailers: { "Conducao-Entrega": later } };
  assert.deepEqual([...openRefusals(w.repo, [...marks, joined]).keys()], []);
  const noScan = [marks[0], { ...marks[1], chave: "varredura-nao-rodou" }];
  assert.deepEqual([...openRefusals(w.repo, noScan).keys()], [], "varredor que não rodou não pede conserto");
});

test("o fechamento é acordado pela dependência que volta refeita", () => {
  const state = {
    ...redState([]),
    plan: planOf(task("T1", "F1", { deps: ["T3"] }), task("T2", "F1", { fechamento: true, deps: ["T1"] }), task("T3", "F2")),
    done: new Set(["T1", "T3"]),
    joined: new Set(["T1", "T3"]),
    conductors: [{ fase: "F1", sessao: "s-F1" }],
    version: new Map([["T3", "1".repeat(40)]]),
  };
  const woken = () => loop(state).filter((a) => a.mensagem === "ENTROU T3").length;
  assert.equal(woken(), 1);
  assert.equal(woken(), 0, "uma vez por junção");
  state.version = new Map([["T3", "2".repeat(40)]]);
  assert.equal(woken(), 1);
});

test("a fase não fecha com dependência de outra fase fora da linha", () => {
  const plan = planOf(task("T1", "F1"), task("T2", "F1", { fechamento: true, deps: ["T1", "T3"] }), task("T3", "F2"));
  const decide = (done, newMode) =>
    decidir({
      ciclo: "TESTE-59",
      head: HEAD,
      plano: plan,
      planoBlob: "b".repeat(40),
      autorizacoes: [{ fase: "F1", sha: "c".repeat(40) }],
      estado: { feitas: new Set(done), recusadas: new Set(), emVoo: new Map(), falhas: new Map(), falhasAmbiente: new Map(), maxTent: new Map(), trazidas: new Map(), decididos: new Set() },
      entrada: { filhas: [] },
      agora: 0,
      newMode,
      linePhaseId: newMode ? "F1" : null,
    });
  const held = decide(["T1"], true);
  assert.deepEqual([held.acao, held.motivo, held.tasks], ["esperar", "dependencia-fora-da-linha", ["T3"]], JSON.stringify(held));
  assert.equal(decide(["T1", "T3"], true).acao, "fechar-fase");
  assert.equal(decide(["T1"], false).acao, "fechar-fase", "o modo antigo não muda");
});

test("vermelho anterior às fases não sai como sem condutora repetido", () => {
  const actions = loop(redState([{ check: "Lint", fase: null, task: null }, { check: "Type-check", fase: null, task: null }]));
  const asked = actions.filter((a) => a.acao === "perguntar");
  assert.deepEqual(asked.map((a) => [a.motivo, a.checks]), [["ci-travado", ["Lint", "Type-check"]]], "um aviso só, que chega a alguém");
  const last = actions.at(-1);
  assert.equal(last.acao, "travado", JSON.stringify(last));
  assert.deepEqual(last.motivos[0], { motivo: "ci-travado", checks: ["Lint", "Type-check"] });
  assert.ok(!actions.some((a) => a.motivo === "sem-condutora"));
});

test("vermelho que as fases não consertam diz que o laço travou", () => {
  const actions = loop(redState([{ teste: "src/x.test.mjs", motivo: "ci-ambiente", fase: "F1", task: "T1" }]));
  assert.ok(!actions.some((a) => a.acao === "mensagem" || a.acao === "esperar"), JSON.stringify(actions));
  assert.equal(actions.at(-1).acao, "travado");
  // O que a fase conserta segue indo à condutora dela, e o laço só espera.
  const fixable = loop(redState([{ check: "Lint", motivo: "ci-vermelho", fase: "F1", task: "T1" }]));
  assert.deepEqual(fixable.map((a) => a.acao), ["mensagem", "esperar"]);
});

test("migration mista sem task dona vira pergunta", () => {
  const state = {
    ...redState([]),
    plan: planOf(task("T1", "F1", { publicacao: ["db push"] })),
    done: new Set(["T1"]),
    joined: new Set(["T1"]),
    unpublished: new Set(["T1"]),
    inGreen: new Set(["T1"]),
    green: "b".repeat(40),
    unstamped: [],
    coverage: { faltam: [] },
    pending: [{ file: "1_m.sql", sql: "drop table public.velha;\ncreate table public.nova (id int);", task: null }],
    destructive: () => [{ operation: "drop", kind: "table", name: "velha" }],
  };
  const asked = loop(state).filter((a) => a.acao === "perguntar");
  assert.deepEqual(asked.map((a) => [a.motivo, a.migration]), [["migration-mista-sem-task", "1_m.sql"]]);
});

// ── no mundo por script ──────────────────────────────────────────────────────

/** A T6 importa o módulo comum e se confere com o valor 1; a T7 muda o valor. */
const TOGETHER = {
  T6: { "src/t6.mjs": `import { limit } from "${["."]}/shared.mjs";\nif (limit !== 1) process.exit(1);\n` },
  T7: { "src/shared.mjs": "export const limit = 2;\n" },
};

test("junção recusada tira a task das feitas e o proximo pede o conserto", async (t) => {
  const w = world(t, { tasks: ["T6", "T7"] });
  const { maestra, f2 } = await start(w);
  await play(maestra, { files: TOGETHER });
  assert.deepEqual(joinedTasks(w), ["T6"]);
  assert.ok(!maestra.questions.some((q) => q.motivo === "juncao-repetida"), "a linha andar sozinha não reentrega a quebrada");
  // A condutora nada faz com a mensagem: quem pede o conserto é o `proximo`, das marcas que a linha recebeu.
  const asked = f2.next();
  assert.deepEqual([asked.acao, asked.task, asked.conserto?.remedio], ["fazer-condutora", "T7", "consertar"], JSON.stringify(asked));
  assert.match(asked.conserto.recusa, /^conferencia:/);
  assert.ok(!maestra.conductors.find((c) => c.fase === "F2").encerrada);

  const git = gitIn(f2.dir);
  write(f2.dir, "src/shared.mjs", "export const limit = 1;\nexport const extra = 2;\n");
  git("add", "-A", "-f", "--", "src/shared.mjs");
  git("commit", "-q", "-m", `${CYCLE}-F2/T7 — conserto`);
  w.ok(f2.dir, "empurrar-copia");
  assert.equal(f2.next().conserto, undefined, "consertada, volta a contar como feita");
  await play(maestra);
  assert.ok(maestra.merged, JSON.stringify(maestra.seen.at(-1)));
  assert.deepEqual(joinedTasks(w), ["T6", "T7"]);
});

test("a mensagem de junção recusada diz quais portões reprovaram", async (t) => {
  const gate = "test ! -f src/t2.mjs || { echo '::error::portão: lint-do-ensaio — dono: máquina. Saída: 1'; seq 40; exit 1; }";
  const w = world(t, { tasks: ["T1", "T2"], extra: `export const juncao = Object.freeze({ conferencia: [{ comando: ${JSON.stringify(gate)} }] });\n` });
  const { maestra, f2 } = await start(w);
  await play(maestra);
  const refused = maestra.messages.find((m) => m.mensagem.startsWith("JUNÇÃO RECUSADA T2"));
  assert.match(refused?.mensagem ?? "", /portões reprovados: lint-do-ensaio/);
  assert.deepEqual(f2.next().conserto?.portoes, ["lint-do-ensaio"]);
});

const MIXED = "drop table public.velha;\ncreate table public.nova (id int);\n";
const DESTRUCTIVE = 'export const destructiveObjects = (sql) => (sql.includes("drop table") ? [{ operation: "drop", kind: "table", name: "velha" }] : []);\n';
const FILE = "db/migrations/20260101000001_t3.sql";

/** Uma migration mista entregue, com a condutora dela já encerrada: o desfazimento é do laço. */
async function mixedWithClosedConductor(t, { extra = "" } = {}) {
  const w = world(t, { tasks: ["T3"], files: { "tools/destructive.mjs": DESTRUCTIVE }, extra });
  const maestra = new Maestra(w);
  await maestra.run();
  const f1 = w.conductor("F1");
  f1.run();
  f1.deliver("T3", { [FILE]: MIXED });
  f1.run();
  maestra.conductors = [{ fase: "F1", sessao: "s-F1", encerrada: true }];
  const untilUndo = async () => {
    for (let i = 0; i < 12; i++) {
      const a = await maestra.step();
      if (a.acao.startsWith("desfa")) return a;
    }
    throw new Error(`o laço não desfez: ${JSON.stringify(maestra.seen.slice(-4))}`);
  };
  const recorded = () => {
    const file = path.join(w.repo, ".git", `conducao-maestra-${CYCLE}.json`);
    return (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : []).filter((k) => k.startsWith("desfazer:"));
  };
  return { w, maestra, untilUndo, recorded };
}

test("falha no push da cópia ao desfazer não grava o desfazimento", async (t) => {
  const { w, untilUndo, recorded } = await mixedWithClosedConductor(t);
  const flag = path.join(w.base, "refuse-push");
  const hook = path.join(w.origin, "hooks", "pre-receive");
  mkdirSync(path.dirname(hook), { recursive: true });
  writeFileSync(hook, `#!/bin/sh\nwhile read old new ref; do case "$ref" in refs/conducao-linha/*) [ -f '${flag}' ] && exit 1;; esac; done\nexit 0\n`);
  chmodSync(hook, 0o755);
  writeFileSync(flag, "");
  const failed = await untilUndo();
  assert.deepEqual([failed.acao, failed.motivo], ["desfazimento-falhou", "copia-push-falhou"], JSON.stringify(failed));
  assert.deepEqual(recorded(), []);
  assert.ok(existsSync(path.join(w.repo, FILE)), "a migration segue no ramo");
  assert.equal((await untilUndo()).acao, "desfazimento-falhou", "a falha se repete, não se esquece");
});

test("desfazimento com junção recusada não é gravado como feito", async (t) => {
  const check = 'test ! -f "$REHEARSAL_DIR/refuse-join"';
  const { w, untilUndo, recorded } = await mixedWithClosedConductor(t, { extra: `export const juncao = Object.freeze({ conferencia: [{ comando: ${JSON.stringify(check)} }] });\n` });
  // Só recusa depois de a entrega da task ter entrado (a cópia juntada sobe): o que se recusa é o desfazimento.
  const hook = path.join(w.origin, "hooks", "post-receive");
  mkdirSync(path.dirname(hook), { recursive: true });
  writeFileSync(hook, `#!/bin/sh\nwhile read old new ref; do case "$ref" in refs/conducao-junta/*) touch '${path.join(w.base, "refuse-join")}';; esac; done\n`);
  chmodSync(hook, 0o755);
  const failed = await untilUndo();
  assert.deepEqual([failed.acao, failed.juncao], ["desfazimento-falhou", "juncao-recusada"], JSON.stringify(failed));
  assert.deepEqual(recorded(), []);
  assert.ok(existsSync(path.join(w.repo, FILE)), "a migration segue no ramo");
});

const ASK = "p-00000000000000a1";
const YES = "sim, pode tocar o ciclo";
const authorize = (w, conductor) => w.verb(conductor.dir, "autorizar-ciclo", conductor.phase, "--sim", YES, "--pergunta", ASK, "--maestra", "s-maestra");

/** As duas condutoras na linha delas, num ciclo ainda sem o sim. */
function twoLines(t) {
  const w = world(t, { tasks: ["T1", "T2"], authorize: false });
  const f1 = w.conductor("F1");
  const f2 = w.conductor("F2");
  assert.equal(f1.next().motivo, "autorizar-ciclo");
  return { w, f1, f2 };
}

test("o sim do ciclo dado a uma fase não volta na outra", (t) => {
  const { w, f1, f2 } = twoLines(t);
  assert.equal(f2.next().motivo, "sim-do-ciclo-pendente");
  assert.equal(authorize(w, f1).status, 0);
  // Nada juntou: a F2 lê o sim na linha da F1.
  const inherited = f2.next();
  assert.deepEqual([inherited.acao, inherited.fase], ["herdar-autorizacao", "F2"], JSON.stringify(inherited));
  f2.run();
  assert.deepEqual(f2.children.map((c) => c.task), ["T2"]);
  assert.deepEqual(joinedTasks(w), []);
});

test("sim reusado de outra linha é recusado", (t) => {
  const { w, f1, f2 } = twoLines(t);
  f2.next();
  // Marca forjada na linha alheia, sem pergunta: não vale.
  const git = gitIn(f1.dir);
  const plan = git("rev-parse", `HEAD:.agents/ciclo/teste/${CYCLE}/canonico.md`);
  const clean = git("rev-parse", "HEAD");
  git("commit", "-q", "--allow-empty", "-m", "Conducao: F1 autorizada", "-m", YES, "-m", `Conducao-Plano: ${plan}\nConducao-Ciclo: sim`);
  w.ok(f1.dir, "empurrar-copia");
  assert.equal(f2.next().motivo, "sim-do-ciclo-pendente");

  // Marca forjada que se diz resposta de parada também não vale antes de juntar.
  git("reset", "-q", "--hard", clean);
  git("commit", "-q", "--allow-empty", "-m", "Conducao: F1 autorizada", "-m", YES, "-m", `Conducao-Plano: ${plan}\nConducao-Ciclo: sim\nConducao-Pergunta: p-00000000000000b2\nConducao-Pergunta-Parada: sim`);
  git("push", "-q", "--force", "origin", `HEAD:refs/conducao-linha/${CYCLE}/F1`);
  assert.equal(f2.next().motivo, "sim-do-ciclo-pendente");

  // O mesmo trailer recuado, que o git lê como continuação da linha de cima.
  git("reset", "-q", "--hard", clean);
  git("commit", "-q", "--allow-empty", "-m", "Conducao: F1 autorizada", "-m", YES, "-m", `Conducao-Plano: ${plan}\nConducao-Ciclo: sim\nConducao-Pergunta: p-00000000000000b3\nX-Nota: y\n Conducao-Pergunta-Parada: sim`);
  git("push", "-q", "--force", "origin", `HEAD:refs/conducao-linha/${CYCLE}/F1`);
  assert.equal(f2.next().motivo, "sim-do-ciclo-pendente");

  // Herança recuada que aponta uma marca de parada forjada: a prova subiria até ela.
  git("reset", "-q", "--hard", clean);
  git("commit", "-q", "--allow-empty", "-m", "Conducao: F1 autorizada", "-m", YES, "-m", `Conducao-Plano: ${plan}\nConducao-Pergunta: p-00000000000000b4\nConducao-Pergunta-Parada: sim`);
  const root = git("rev-parse", "HEAD");
  git("commit", "-q", "--allow-empty", "-m", "Conducao: F1 autorizada", "-m", YES, "-m", `Conducao-Plano: ${plan}\nConducao-Ciclo: sim\nConducao-Pergunta: p-00000000000000b4\nX-Nota: y\n Conducao-Herdada: ${root}`);
  git("push", "-q", "--force", "origin", `HEAD:refs/conducao-linha/${CYCLE}/F1`);
  assert.equal(f2.next().motivo, "sim-do-ciclo-pendente");

  // A pergunta já usada na linha alheia não autoriza de novo, mesmo sem nada dela no HEAD desta.
  git("reset", "-q", "--hard", clean);
  git("push", "-q", "--force", "origin", `HEAD:refs/conducao-linha/${CYCLE}/F1`);
  git("update-ref", `refs/conducao-local/${CYCLE}/linha/F1`, clean);
  const real = authorize(w, f1);
  assert.equal(real.status, 0, `${real.stderr}${JSON.stringify(real.json)}`);
  const reused = authorize(w, f2);
  assert.notEqual(reused.status, 0);
  assert.match(`${reused.stderr}${JSON.stringify(reused.json)}`, /pergunta-reusada|já autorizou/);
});

test("a condutora do modo novo não recebe ordem do modo antigo", async (t) => {
  const w = world(t, { tasks: ["T1", "T2"] });
  const created = await new Maestra(w).next();
  assert.equal(created.acao, "criar-condutora", JSON.stringify(created));
  assert.doesNotMatch(created.texto, /pedir-herdeira|HERDEIRA|empurrando o ramo|empurrar o ramo|mandar a ela PUBLICAR|maestra anterior|subscribe_pr_activity|pedir o sim do ciclo/);
  assert.match(created.texto, /ENTREGA <T<k>> <sha8>/);
  assert.match(created.texto, /proximo --repo <árvore> --ciclo \S+ --fase F1/);
});

// ── a task desfeita com a marca antiga na linha de outra fase (T64) ──────────

/** As feitas que o laço lê, no ambiente do ensaio (o `gh` de mentira é o do mundo). */
async function doneOf(w) {
  const before = { ...process.env };
  Object.assign(process.env, w.env);
  try {
    return [...(await readLoopState({ repo: w.repo, ciclo: CYCLE })).done].sort();
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key];
    Object.assign(process.env, before);
  }
}

/**
 * A `first` (da F1) entra no ramo, a F2 a recebe na linha com a marca dela e entrega a T2, e as duas
 * condutoras encerram.
 */
async function carriedToOtherLine(t, { first, work = WORK[first], ...options }) {
  const w = world(t, { tasks: [first, "T2"], ...options });
  const { maestra, f1, f2 } = await start(w);
  f1.deliver(first, work);
  f1.run();
  for (let i = 0; i < 12 && !joinedTasks(w).includes(first); i++) await maestra.step();
  assert.deepEqual(joinedTasks(w), [first]);
  f2.deliver("T2");
  f2.run();
  assert.ok(gitIn(f2.dir)("log", "--format=%s").includes(`Conducao: ${first} conferida`), "a linha da F2 carrega a marca");
  maestra.conductors = maestra.conductors.map((c) => ({ ...c, encerrada: true }));
  return { w, maestra, f1, f2 };
}

/** Passos até a ação pedida; o laço que só espera antes dela falha com o que disse. */
async function until(maestra, matches) {
  for (let i = 0; i < 30; i++) {
    const a = await maestra.step();
    if (matches(a)) return a;
    if (a.acao === "esperar" || a.acao === "travado") break;
  }
  throw new Error(`o laço parou antes: ${JSON.stringify(maestra.seen.slice(-3))}`);
}

const reopensF1 = (a) => a.acao === "criar-condutora" && a.fase === "F1";

test("linha antiga de outra fase não mantém como feita a task desfeita", async (t) => {
  const { w, maestra } = await carriedToOtherLine(t, { first: "T3", work: { [FILE]: MIXED }, files: { "tools/destructive.mjs": DESTRUCTIVE } });
  await until(maestra, (a) => a.acao === "desfeita");
  assert.ok(!(await doneOf(w)).includes("T3"));
  await until(maestra, reopensF1);
});

test("task desfeita por publicação recusada volta a ser aberta", async (t) => {
  const { w, maestra, f1 } = await carriedToOtherLine(t, { first: "T3" });
  maestra.refuse = ["T3"];
  await until(maestra, (a) => a.acao === "desfeita" && a.task === "T3");
  assert.ok(!(await doneOf(w)).includes("T3"));
  await until(maestra, reopensF1);
  maestra.conductors.push({ fase: "F1", sessao: "s-F1-2" });
  const asked = f1.run();
  assert.deepEqual(f1.children.filter((c) => c.tentativa > 1).map((c) => c.task), ["T3"], JSON.stringify(asked));
});

test("task desfeita por sair do plano não vira espera sem fim", async (t) => {
  const { w, maestra } = await carriedToOtherLine(t, { first: "T1" });
  write(w.repo, PLAN, planWith(["T2"]));
  w.g("commit", "-q", "-am", "plano sem a T1");
  w.g("push", "-q", "origin", BRANCH);
  await until(maestra, (a) => a.acao === "desfeita" && a.task === "T1");
  assert.ok(!(await doneOf(w)).includes("T1"));
  maestra.conductors = [];
  await play(maestra);
  assert.ok(maestra.merged, JSON.stringify(maestra.seen.at(-1)));
  assert.ok(!inMain(w, "src/t1.mjs") && inMain(w, "src/t2.mjs"));
});

test("task que segue no ramo continua feita", async (t) => {
  const { w, maestra } = await carriedToOtherLine(t, { first: "T1" });
  assert.deepEqual(await doneOf(w), ["T1", "T2"], "a T1 está no ramo; a T2, conferida na linha e ainda não juntada");
  await until(maestra, (a) => a.acao === "juntar" && a.task === "T2");
  assert.deepEqual(await doneOf(w), ["T1", "T2"]);
  assert.ok(!maestra.conductors.some((c) => !c.encerrada && c.fase !== "fechamento"), "nenhuma fase reabre");
});
