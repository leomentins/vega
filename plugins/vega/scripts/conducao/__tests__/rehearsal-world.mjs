/**
 * rehearsal-world.mjs — o mundo por script do ensaio de um ciclo de duas fases (VEGA-38 T37):
 * origin local, `gh` e peças de mentira, a condutora e a maestra que executam o que o verbo manda.
 * Usado pelos casos do ensaio e pelos consertos da T59.
 * O verbo roda dentro do teste (`in-process.mjs`); o `maestra-laco` devolve promessa, e por isso
 * `Maestra` é assíncrona.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { PROJETO_DE_TESTE } from "../adaptador.mjs";
import { rodar } from "./in-process.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const CYCLE = "TESTE-37-ensaio";
export const PLAN = `.agents/ciclo/teste/${CYCLE}/canonico.md`;
export const BRANCH = `ciclo-${CYCLE}`;
export const PHASES = ["F1", "F2"];

// ── o plano ──────────────────────────────────────────────────────────────────

/** O plano da fixture só com as tasks do caso; fase sem task sai. */
export function planWith(ids) {
  const [head, ...phases] = readFileSync(path.join(HERE, "fixtures/two-phases-plan.md"), "utf8").split(/^(?=### F\d)/m);
  const tail = phases.at(-1).slice(phases.at(-1).indexOf("## 4."));
  const kept = phases.flatMap((phase) => {
    const [title, ...tasks] = phase.split(/^## 4\./m)[0].split(/^(?=#### T\d)/m);
    const chosen = tasks.filter((t) => ids.includes(/^#### (T\d+)/.exec(t)[1]));
    return chosen.length ? [title, ...chosen] : [];
  });
  return [head, ...kept, tail].join("");
}

// ── as peças de mentira do projeto, na `main` ────────────────────────────────

const PIECES = {
  "tools/stamp.mjs": `export const avaliarRamo = () => ({ desfecho: "carimbado" });\n`,
  // O banco de mentira: o que está na árvore e não está na lista do que já foi publicado.
  "tools/history.mjs": `import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
export function pendingMigrations({ arvore }) {
  const dir = path.join(arvore, "db/migrations");
  const applied = existsSync(process.env.REHEARSAL_APPLIED) ? readFileSync(process.env.REHEARSAL_APPLIED, "utf8").split("\\n") : [];
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".sql") && !applied.includes(f)) : [];
  return { pending: files.map((file) => ({ file, sql: readFileSync(path.join(dir, file), "utf8") })) };
}
`,
  "tools/destructive.mjs": `export const destructiveObjects = () => [];\n`,
  "tools/report.mjs": `console.log("## Travas: nenhuma");\n`,
  "tools/merge.mjs": `console.log(JSON.stringify({ action: "mesclar" }));\n`,
  "tools/publish.mjs": `export {};\n`,
};

const PROJECT_EXTRA = `
export const maestraLoop = Object.freeze({
  stampGuard: "tools/stamp.mjs",
  productionHistory: "tools/history.mjs",
  destructiveExtractor: "tools/destructive.mjs",
  report: "tools/report.mjs",
  mergeRule: "tools/merge.mjs",
  publisher: "tools/publish.mjs",
});
`;

/**
 * O `gh` de mentira: a proposta está sempre aberta, e há um run completo para cada ponta que o ramo
 * teve no origin. Vermelho quando a ponta tem um teste com `assert.fail`.
 */
const GH = `#!/usr/bin/env node
const { execFileSync } = require("node:child_process");
const { existsSync, readFileSync, writeFileSync } = require("node:fs");
const dir = process.env.REHEARSAL_DIR;
const git = (...a) => execFileSync("git", ["-C", dir + "/origin.git", ...a], { encoding: "utf8" }).trim();
const args = process.argv.slice(2);
const file = dir + "/runs.json";
const runs = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
const red = (sha) => git("ls-tree", "-r", "--name-only", sha).split("\\n").filter((f) => f.endsWith(".test.mjs") && git("show", sha + ":" + f).includes("assert.fail"));
const out = (v) => process.stdout.write(typeof v === "string" ? v : JSON.stringify(v));
if (args[0] === "pr") out({ number: 7, state: "OPEN" });
else if (args[1] === "list") {
  const sha = git("rev-parse", "refs/heads/${BRANCH}");
  if (!runs.some((r) => r.headSha === sha)) {
    const n = runs.length + 1;
    runs.push({ databaseId: n, headSha: sha, status: "completed", conclusion: red(sha).length ? "failure" : "success", attempt: 1, createdAt: new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString() });
    writeFileSync(file, JSON.stringify(runs));
  }
  out(runs);
} else {
  const run = runs.find((r) => String(r.databaseId) === args[2]);
  if (args.includes("--log")) out(red(run.headSha).map((f) => "ci\\tTest unit\\tlocation: '" + f + ":1:1'\\n").join("") + "ci\\tagregador\\tfailure | Test unit\\n");
  else out({ jobs: [{ name: "ci / type-check-and-build", conclusion: run.conclusion }] });
}
`;

// ── o mundo ──────────────────────────────────────────────────────────────────

export const gitIn = (dir) => (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

export function write(dir, file, text) {
  mkdirSync(path.join(dir, path.dirname(file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
}

/** O conteúdo que a operária entrega quando o caso não diz outro. */
export const WORK = {
  T1: { "src/t1.mjs": "export const t1 = 1;\n", "src/t1.test.mjs": "export {};\n" },
  T2: { "src/t2.mjs": "export const t2 = 2;\n" },
  T3: { "db/migrations/20260101000001_t3.sql": "create table public.t3 (id int);\n" },
  T4: { "db/migrations/20260101000002_t4.sql": "create table public.t4 (id int);\n" },
  T5: { "src/t5.mjs": "export const t5 = 5;\n" },
};

/** Nada do ensaio toca o estado da máquina: log, vigia e árvore de publicação ficam na pasta dele. */
const environment = (base) => ({
  ...process.env,
  PATH: `${path.join(base, "bin")}${path.delimiter}${process.env.PATH}`,
  HOME: path.join(base, "home"),
  XDG_STATE_HOME: path.join(base, "state"),
  XDG_CACHE_HOME: path.join(base, "cache"),
  XDG_CONFIG_HOME: path.join(base, "config"),
  GIT_TERMINAL_PROMPT: "0",
  REHEARSAL_DIR: base,
  REHEARSAL_APPLIED: path.join(base, "applied.txt"),
});

/** Um verbo, como a sessão o roda: a última linha é o JSON da saída. O `maestra-laco` devolve promessa. */
function commands(env) {
  const verb = (dir, ...args) => {
    const read = (r) => {
      const last = r.stdout.trim().split("\n").at(-1);
      return { status: r.status, stderr: r.stderr, json: last?.startsWith("{") ? JSON.parse(last) : null };
    };
    const r = rodar([...args, "--repo", dir, "--ciclo", CYCLE], { env });
    return typeof r.then === "function" ? r.then(read) : read(r);
  };
  const ok = (dir, ...args) => {
    const r = verb(dir, ...args);
    assert.equal(r.status, 0, `${args.join(" ")} → ${r.status}\n${r.stderr}\n${JSON.stringify(r.json)}`);
    return r.json;
  };
  return { verb, ok };
}

/** Monta em `base` o ciclo aberto de `world`. */
function mount(base, { tasks, newMode, files, extra, authorize }) {
  const origin = path.join(base, "origin.git");
  const repo = path.join(base, "repo");
  write(base, "bin/gh", GH);
  chmodSync(path.join(base, "bin/gh"), 0o755);
  const env = environment(base);
  mkdirSync(env.HOME, { recursive: true });
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  const g = gitIn(repo);
  for (const [k, v] of [["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"], ["core.hooksPath", "/dev/null"]]) g("config", k, v);
  g("remote", "add", "origin", origin);
  write(repo, "README.md", "x\n");
  write(repo, "src/shared.mjs", "export const limit = 1;\n");
  // O projeto de teste, com as peças do laço por cima: o código segue no lugar dele, de onde o brief sai.
  cpSync(path.join(PROJETO_DE_TESTE, ".altair/adaptador.json"), path.join(repo, ".altair/adaptador.json"), { recursive: true });
  const original = JSON.stringify(pathToFileURL(path.join(PROJETO_DE_TESTE, ".altair/canonico.mjs")).href);
  write(repo, ".altair/canonico.mjs", `export * from ${original};\nexport { default } from ${original};\n${PROJECT_EXTRA}${extra}`);
  for (const [file, text] of Object.entries({ ...PIECES, ...files })) write(repo, file, text);
  write(repo, "docs/conducao-no-projeto.md", "# página do projeto de teste\n");
  g("add", "-A", "-f");
  g("commit", "-q", "-m", "base");
  g("push", "-q", "origin", "main");

  const { verb, ok } = commands(env);
  if (newMode) {
    ok(repo, "criar-ramo", "--tipo", "execucao", "--modo", "ramo-na-maestra");
    g("fetch", "-q", "origin");
    g("switch", "-q", BRANCH);
  } else g("switch", "-q", "-c", BRANCH);
  write(repo, PLAN, planWith(tasks));
  g("add", "-A");
  g("commit", "-q", "-m", "plano");
  // O ciclo antigo declara o arranjo de 2 níveis: sem a marca, o núcleo roda em 3.
  if (!newMode) g("commit", "-q", "--allow-empty", "-m", "Conducao: ciclo niveis 2", "-m", "Conducao-Niveis: 2");
  g("push", "-q", "origin", BRANCH);
  if (authorize) {
    const first = planWith(tasks).match(/^### (F\d+)/m)[1];
    // No modo novo a árvore da maestra não é linha de fase: a marca fica no ramo, e quem sobe é o push dele.
    const authorized = verb(repo, "autorizar-ciclo", first, "--sim", "sim, pode tocar o ciclo", "--pergunta", "p-00000000000000a1", ...(newMode ? ["--maestra", "s-maestra"] : []));
    assert.equal(authorized.json?.desfecho ?? authorized.json?.acao, "autorizada", `${authorized.stderr}${JSON.stringify(authorized.json)}`);
    if (newMode) g("push", "-q", "origin", BRANCH);
  }
}

/**
 * Moldes: cada combinação é montada uma vez por arquivo de teste, e o caso recebe uma cópia
 * (`cp -a`) com o origin reapontado para ela (o caminho absoluto vai na config).
 */
const MOLDS_DIR = pastaTemporaria("rehearsal-molds-");
const molds = new Map();

function mold(options) {
  const key = JSON.stringify(options);
  let dir = molds.get(key);
  if (dir) return dir;
  dir = path.join(MOLDS_DIR, String(molds.size));
  mkdirSync(dir);
  mount(dir, options);
  molds.set(key, dir);
  return dir;
}

/**
 * O ciclo aberto: `main` com o projeto de teste, o ramo com o plano e o sim do operador ao ciclo.
 * `newMode: false` é o mesmo plano sem a marca do modo novo.
 */
export function world(t, { tasks, newMode = true, files = {}, extra = "", authorize = true }) {
  const base = pastaTemporaria("rehearsal-");
  t.after(() => rmSync(base, { recursive: true, force: true }));
  execFileSync("cp", ["-a", `${mold({ tasks, newMode, files, extra, authorize })}/.`, base]);
  const origin = path.join(base, "origin.git");
  const repo = path.join(base, "repo");
  const applied = path.join(base, "applied.txt");
  const env = environment(base);
  const g = gitIn(repo);
  g("remote", "set-url", "origin", origin);
  const { verb, ok } = commands(env);

  const originRef = (ref) => {
    const r = spawnSync("git", ["-C", origin, "rev-parse", "-q", "--verify", ref], { encoding: "utf8" });
    return r.status === 0 ? r.stdout.trim() : null;
  };
  const w = { base, origin, repo, g, env, verb, ok, applied, originRef, newMode, lines: {} };

  /** A condutora de uma fase: a árvore dela e o que a sessão lembra entre uma decisão e outra. */
  w.conductor = (phase) => {
    if (w.lines[phase]) return w.lines[phase];
    let dir = repo;
    if (newMode) {
      dir = path.join(base, phase);
      g("worktree", "add", "-q", "--detach", dir, BRANCH);
    }
    w.lines[phase] = new Conductor(w, phase, dir);
    return w.lines[phase];
  };
  return w;
}

class Conductor {
  constructor(w, phase, dir) {
    Object.assign(this, { w, phase, dir, children: [], approvals: [], questions: [], ci: null, inbox: [], seen: [] });
  }

  input() {
    return {
      filhas: this.children,
      ...(this.approvals.length ? { aprovacoes: this.approvals } : {}),
      ...(this.questions.length ? { perguntasAbertas: this.questions } : {}),
      ...(this.ci ? { ci: this.ci } : {}),
    };
  }

  next() {
    const r = this.w.verb(this.dir, "proximo", ...(this.w.newMode ? ["--fase", this.phase] : []), "--entrada", JSON.stringify(this.input()));
    assert.ok(r.json, `proximo ${this.phase} → ${r.status}\n${r.stderr}`);
    this.seen.push(r.json);
    return r.json;
  }

  /**
   * Executa o que o `proximo` manda até ele só esperar (ou perguntar o que o ensaio não responde).
   * Devolve a última ação.
   */
  run() {
    for (let i = 0; i < 40; i++) {
      const a = this.next();
      if (a.acao === "abrir") {
        for (const x of a.tarefas) this.open(x);
      } else if (a.acao === "herdar-autorizacao") {
        this.w.ok(this.dir, "herdar-autorizacao", a.fase, "--nonce", a.nonce);
      } else if (a.acao === "trazer") {
        this.bring(a);
      } else if (a.acao === "perguntar" && a.motivo === "task-sensivel") {
        const listed = a.tasks ?? [{ task: a.task }];
        for (const x of listed) this.approvals.push({ task: x.task, nonce: a.nonce });
      } else if (a.acao === "empurrar-ramo") {
        this.w.ok(this.dir, "empurrar-ramo", "--nonce", a.nonce);
        this.ci = { sha: gitIn(this.dir)("rev-parse", "HEAD"), veredito: "verde", run: "1" };
      } else if (a.acao === "arquivar") {
        // Arquivada: a entrada seguinte a traz com o estado do `get_session`.
        Object.assign(this.children.find((c) => c.sessao === a.sessao), { estado: "ARCHIVED", arquivamentos: [a.nonce] });
      } else return a;
    }
    throw new Error(`a condutora da ${this.phase} não parou: ${JSON.stringify(this.seen.slice(-3))}`);
  }

  open({ task, nonce, tentativa = 1 }) {
    const a = this.w.ok(this.dir, "abrir", task, "--tentativa", String(tentativa), "--nonce", nonce, "--modo-maestra", "auto");
    assert.equal(a.acao, "aberta", JSON.stringify(a));
    this.children.push({ sessao: `s-${task}-${tentativa}`, task, tentativa, nonce, estado: "RUNNING", opening: a });
  }

  /** A operária da task entrega: um commit pronto na referência da tentativa, e o aviso. */
  deliver(task, files = WORK[task]) {
    const child = this.children.find((c) => c.task === task && c.estado !== "ARCHIVED");
    assert.ok(child, `${task} não está em curso na ${this.phase}`);
    const dir = path.join(this.w.base, `child-${task}-${child.tentativa}`);
    this.w.g("worktree", "add", "-q", "--detach", dir, child.opening.marcador);
    const c = gitIn(dir);
    for (const [file, text] of Object.entries(files)) write(dir, file, text);
    c("add", "-A", "-f", "--", ...Object.keys(files));
    c("commit", "-q", "-m", `${CYCLE}-${this.phase}/${task} — trabalho`);
    c("push", "-q", "origin", `HEAD:${child.opening.ref}`);
    child.aviso = `${task}-OK ${c("rev-parse", "--short=8", "HEAD")} ${child.nonce}`;
    child.estado = "IDLE";
    this.w.g("worktree", "remove", "--force", dir);
  }

  /** Trazer, conferir e registrar; a task que publica na condução entra pendente no modo novo. */
  bring(a) {
    const brought = this.w.verb(this.dir, "trazer", a.task, "--tentativa", String(a.tentativa), "--sha", a.sha, "--sessao", a.sessao);
    assert.equal(brought.status, 0, `trazer ${a.task}: ${brought.stderr} ${JSON.stringify(brought.json)}`);
    const check = this.w.ok(this.dir, "conferir", a.task);
    execFileSync("bash", ["-c", check.comando], { cwd: this.dir, env: this.w.env });
    const publishes = ["T3", "T4"].includes(a.task);
    const publication = publishes ? (this.w.newMode ? "pendente" : "feita") : "nao-se-aplica";
    this.w.ok(this.dir, "registrar-conferencia", a.task, "--verificacao", "verde", "--publicacao", publication, "--sessao", a.sessao);
    if (publication === "feita") appendFileSync(this.w.applied, Object.keys(WORK[a.task]).map((f) => `${path.basename(f)}\n`).join(""));
  }

  /** O que a maestra mandou: verde, entrada de outra fase, publicada, desfazer. */
  receive(message) {
    this.inbox.push(message);
    const green = /^(?:VERDE|BANCO LIVRE) ([0-9a-f]{7,40})/.exec(message);
    if (green) this.ci = { sha: this.w.g("rev-parse", green[1]), veredito: "verde", run: "1" };
    const published = /^PUBLICADA (T\d+) ([0-9a-f]+)/.exec(message);
    if (published) {
      this.w.ok(this.dir, "registrar-conferencia", published[1], "--verificacao", "verde", "--publicacao", "feita");
      this.ci = { sha: this.w.g("rev-parse", published[2]), veredito: "verde", run: "1" };
    }
    const undo = /^undo-delivery (T\d+) \(([\w-]+)\)/.exec(message);
    if (undo) this.w.ok(this.dir, "undo-delivery", undo[1], "--motivo", undo[2]);
  }
}

/** A maestra: a árvore do ramo e o que a sessão dela lembra. */
export class Maestra {
  constructor(w) {
    Object.assign(this, { w, conductors: [], done: [], results: [], messages: [], published: [], questions: [], seen: [], mergeRequest: null, merged: false });
  }

  async next(extra = {}) {
    const entry = {
      condutoras: this.conductors,
      feito: this.done,
      resultados: this.results,
      ...(this.mergeRequest ? { mesclar: this.mergeRequest } : {}),
      ...extra,
    };
    const r = await this.w.verb(this.w.repo, "maestra-laco", "--sessao", "s-maestra", "--entrada", JSON.stringify(entry));
    assert.ok(r.json, `maestra-laco → ${r.status}\n${r.stderr}`);
    this.seen.push(r.json);
    return r.json;
  }

  /** Um passo executado; devolve a ação. */
  async step() {
    const a = await this.next();
    if (a.acao === "criar-condutora") {
      this.conductors.push({ fase: a.fase, sessao: `s-${a.fase}` });
      if (a.fase !== "fechamento") {
        const c = this.w.conductor(a.fase);
        if (a.recado) c.receive(a.recado);
      }
    } else if (a.acao === "juntar") {
      const r = spawnSync("bash", ["-c", a.comando], { cwd: this.w.repo, env: this.w.env, encoding: "utf8" });
      assert.equal(r.status, 0, `${a.comando}\n${r.stderr}`);
    } else if (a.acao === "mensagem") {
      this.messages.push(a);
      this.w.lines[a.fase].receive(a.mensagem);
      this.onMessage?.(a);
    } else if (a.acao === "publicar") {
      this.publish(a);
    } else if (a.acao === "perguntar") {
      this.questions.push(a);
    } else if (a.acao === "mesclar") {
      this.merge();
    }
    if (a.chave && a.acao !== "abrir-rodada") this.done.push(a.chave);
    return a;
  }

  publish(a) {
    // O não do operador: a condutora grava a recusa na linha dela, e nada vai ao ar.
    if (this.refuse?.includes(a.task)) {
      this.w.ok(this.w.lines.F1.dir, "recusar-publicacao", a.task, "--motivo", "o operador disse não");
      return;
    }
    this.published.push(a.task);
    for (const file of readdirSync(path.join(a.arvore, "db/migrations"))) appendFileSync(this.w.applied, `${file}\n`);
    this.results.push({ chave: a.chave, resultado: "ok", commit: a.commit });
  }

  /** A mescla por squash, como a regra do projeto faria. */
  merge() {
    const g = this.w.g;
    g("fetch", "-q", "origin");
    const squash = g("commit-tree", `${BRANCH}^{tree}`, "-p", "origin/main", "-m", `${CYCLE} mesclado`);
    g("push", "-q", "origin", `${squash}:refs/heads/main`);
    this.merged = true;
  }

  /** Passos até o laço só esperar. */
  async run() {
    for (let i = 0; i < 40; i++) {
      const a = await this.step();
      if (a.acao === "esperar" || a.acao === "mesclar") return a;
    }
    throw new Error(`o laço não parou: ${JSON.stringify(this.seen.slice(-4))}`);
  }
}

/** A condutora cuja fase já fechou encerra a sessão. */
export function closeIfDone(maestra, conductor) {
  const a = conductor.seen.at(-1);
  if (a?.acao !== "encerrar-sessao") return;
  conductor.w.ok(conductor.dir, "encerrar-sessao", "--fase", conductor.phase, "--nonce", a.nonce, "--entrada", JSON.stringify(conductor.input()));
  maestra.conductors.find((c) => c.fase === conductor.phase).encerrada = true;
}

/**
 * Roda maestra e condutoras em rodízio até o ciclo mesclar ou nada mais andar. `deliver` diz quais
 * operárias entregam na volta (por padrão, todas as que estão em curso).
 */
export async function play(maestra, { deliver = () => true, files = {}, turns = 30 } = {}) {
  const w = maestra.w;
  const signature = () => [w.g("rev-parse", "HEAD"), maestra.done.length, maestra.conductors.length, ...Object.values(w.lines).map((c) => gitIn(c.dir)("rev-parse", "HEAD"))].join();
  for (let turn = 0; turn < turns; turn++) {
    const before = signature();
    let delivered = false;
    await maestra.run();
    if (maestra.merged) return;
    for (const c of Object.values(w.lines)) {
      if (maestra.conductors.find((x) => x.fase === c.phase)?.encerrada) continue;
      c.run();
      closeIfDone(maestra, c);
      for (const child of c.children)
        if (!child.aviso && deliver(child.task)) {
          c.deliver(child.task, files[child.task] ?? WORK[child.task]);
          delivered = true;
        }
    }
    if (maestra.conductors.some((c) => c.fase === "fechamento")) maestra.mergeRequest ??= { proposta: 7, sha: w.g("rev-parse", "HEAD") };
    if (!delivered && before === signature()) return;
  }
}

/** As tasks que entraram no ramo aberto. */
export const joinedTasks = (w) => w.g("log", "--format=%s", "HEAD").split("\n").map((s) => /^Conducao: (T\d+) juntada$/.exec(s)?.[1]).filter(Boolean).sort();
export const inMain = (w, file) => w.originRef(`refs/heads/main:${file}`) !== null;
export const opened = (conductor) => conductor.children.filter((c) => c.estado !== "ARCHIVED").map((c) => c.task);

/** A maestra abre as duas fases e cada condutora abre o que pode. */
export async function start(w) {
  const maestra = new Maestra(w);
  await maestra.run();
  const f1 = w.conductor("F1");
  const f2 = w.conductor("F2");
  f1.run();
  f2.run();
  return { maestra, f1, f2 };
}

