/**
 * ci-round.mjs — um CI por vez no ramo das fases juntas: quando abrir a próxima rodada, quais tasks
 * ela contém e, no vermelho, qual junção quebrou (VEGA-38 T24, AC-VEGA38-4).
 *
 * A rodada é a do HEAD do ramo, e abri-la é empurrar o ramo até a última ponta juntada. Tudo aqui é
 * estado lido do git e do CI, nunca evento guardado: rodada cancelada ou ausente volta a ser devida.
 * `conclusion` sozinho não é veredito e verde pede o trabalho principal
 * executado, e o vermelho se lê por dentro do run, no agregador.
 *
 * `nextRound` é puro. `provingReasons` e `roundJunctions` leem o git; `readRuns` e `readRunDetail`
 * leem o CI pelo `gh` injetável; `diagnoseRed` roda o teste que falhou em árvore temporária, no
 * ambiente sem credencial de produção. Quem liga tudo ao laço é a maestra (T35).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { codigoDoAdaptador } from "./adaptador.mjs";
import { PRAZO_REDE_MS, ambienteDoRamo, git, tentarGit, verificacaoDoRamo } from "./git-exec.mjs";
import { empurrarRamo, fixarListaNaArvore, ligarDependencias } from "./git-conducao.mjs";
import { publicaNaConducao } from "./ler-plano.mjs";
import { activeConferred, lerMarcas } from "./marcas.mjs";
import { MIGRATION_TRAILER, addedMigrations, parseTrailer, readDatabaseState } from "./migration-order.mjs";

const WORKFLOW = "ci.yml";
const MAIN_JOB = "type-check-and-build";
const STAMP_CHECK = "Carimbo de review";
const STAMP_GATE_ITEM = "carimbo-review";
const GATE_CHECK = /^Portão rápido/;
const DATABASE_STEP = /banco|substrato/i;
const TEST_CHECK = /^(Test |Suites )|^Bateria de banco|^Motor do Ritmun/;
const TEST_TIMEOUT_MS = 900_000;

const lines = (s) => String(s ?? "").split("\n").filter(Boolean);
const isAncestor = (repo, a, b) => tentarGit(repo, ["merge-base", "--is-ancestor", a, b]).status === 0;

// ── o veredito de uma rodada ─────────────────────────────────────────────────

const finished = (run) => run?.status === "completed";
const failed = (run) => finished(run) && ["failure", "timed_out", "startup_failure"].includes(run.conclusion);

/** Vermelho cujo único motivo é o carimbo: os outros passos rodaram e passaram. */
export function onlyStampRed(detail) {
  if (!detail || detail.notRun.length || !detail.red.includes(STAMP_CHECK)) return false;
  return detail.red.every((c) => c === STAMP_CHECK || GATE_CHECK.test(c)) && gateIsStampOnly(detail);
}

/** O portão vermelho que não nomeou item nenhum (erro interno) não prova que é só o carimbo. */
function gateIsStampOnly(detail) {
  if (!detail.red.some((c) => GATE_CHECK.test(c))) return true;
  return detail.gateItems.length > 0 && detail.gateItems.every((i) => i === STAMP_GATE_ITEM);
}

/** Verde é rodada que existe, terminou com sucesso e executou o trabalho principal, no commit `sha`. */
export function isGreen(run, sha, detail) {
  return Boolean(run) && run.sha === sha && finished(run) && run.conclusion === "success" && detail?.mainJob === "success";
}

/**
 * O próximo passo da rodada. `runs` são as do ramo, a mais nova primeiro; `detail(run)` lê uma por
 * dentro; `reasons` é o que há a provar (`provingReasons`).
 */
export function nextRound({ head, runs, detail, reasons, tasks = [] }) {
  const base = { sha: head, tasks };
  const running = runs.find((r) => !finished(r));
  if (running) return { acao: "esperar", motivo: "rodada-em-curso", ...base, rodada: running.sha, run: running.id };
  const own = runs.find((r) => r.sha === head);
  if (own && isGreen(own, head, detail(own))) return { acao: "verde", ...base, run: own.id };
  if (failed(own)) return { acao: "diagnosticar", ...base, run: own.id, tentativa: own.attempt ?? 1 };
  // Ausente, cancelada, pulada ou verde sem o trabalho principal: não prova nada, e segue devida.
  if (!reasons.length) return { acao: "nada-a-provar", ...base };
  return { acao: "abrir-rodada", ...base, motivos: reasons, como: own ? "refazer" : "empurrar", run: own?.id ?? null };
}

/** A última ponta verde do ramo de `head`, ou `null`. */
export function lastGreen({ repo, head, runs, detail }) {
  return runs.find((r) => finished(r) && r.conclusion === "success" && isAncestor(repo, r.sha, head) && isGreen(r, r.sha, detail(r)))?.sha ?? null;
}

// ── a lista da rodada, do git ────────────────────────────────────────────────

/** A base da lista: a última ponta verde; sem nenhuma, o merge-base com a `main`. */
export const roundBase = (repo, head, green) => green ?? git(repo, ["merge-base", "refs/remotes/origin/main", head]);

/** As junções entre `base` e `head`, na ordem em que entraram: `[{ task, sha, migrations }]`. */
export function roundJunctions({ repo, ciclo, head, base }) {
  return lerMarcas(repo, head, ciclo)
    .filter((m) => m.tipo === "juntada" && !isAncestor(repo, m.sha, base))
    .map((m) => ({ task: m.task, sha: m.sha, migrations: parseTrailer(m.trailers?.[MIGRATION_TRAILER]).map((e) => e.path) }))
    .sort((a, b) => (isAncestor(repo, a.sha, b.sha) ? -1 : 1));
}

const openPhase = (phase, conferred) => phase.tasks.some((id) => !conferred.has(id));

/**
 * O que há a provar, como estado: uma fase fechou, uma task espera para publicar, algo entrou depois
 * de um vermelho (o conserto) ou uma migration juntada segura o banco. `culprit` é a fase do
 * conserto, quando o diagnóstico a nomeou.
 */
export function provingReasons({ repo, ciclo, plan, head, green, junctions, runs, culprit = null }) {
  if (!junctions.length) return [];
  const conferred = activeConferred(lerMarcas(repo, head, ciclo));
  const inRound = new Set(junctions.map((j) => j.task));
  const out = [];
  const closed = plan.fases.filter((f) => !openPhase(f, conferred) && f.tasks.some((id) => inRound.has(id)));
  if (closed.length) out.push("fase-fechou");
  const waiting = [...inRound].filter((id) => {
    const t = plan.porId.get(id);
    const done = conferred.get(id)?.trailers?.["Conducao-Publicacao"];
    return t && publicaNaConducao(t) && done !== "feita" && done !== "nao-se-aplica";
  });
  if (waiting.length) out.push("publicacao-espera");
  const last = runs.find((r) => failed(r) || (finished(r) && r.conclusion === "success"));
  if (failed(last) && last.sha !== head && isAncestor(repo, last.sha, head)) {
    const after = junctions.filter((j) => !isAncestor(repo, j.sha, last.sha));
    if (after.some((j) => !culprit || plan.porId.get(j.task)?.fase === culprit)) out.push("conserto-entrou");
  }
  const { state } = readDatabaseState({ repo, ciclo, plan, tip: head, green });
  if ([...state.joined.keys()].some((id) => !state.green.has(id))) out.push("banco-preso");
  return out;
}

// ── abrir ────────────────────────────────────────────────────────────────────

const ghDefault = (repo, args) =>
  execFileSync("gh", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: PRAZO_REDE_MS, maxBuffer: 256 * 1024 * 1024 });

/** Abre a rodada que `nextRound` pediu: refaz a que não provou, ou empurra o ramo até a ponta. */
export function openRound({ repo, ciclo, decision, gh = ghDefault, push = empurrarRamo }) {
  if (decision.acao !== "abrir-rodada") return decision;
  if (decision.como === "refazer") {
    gh(repo, ["run", "rerun", String(decision.run)]);
    return { ...decision, acao: "rodada-refeita" };
  }
  // Ponta já no origin e sem run: o push não muda nada e nenhum run nasceria.
  const remote = tentarGit(repo, ["ls-remote", "origin", `refs/heads/ciclo-${ciclo}`], { rede: true });
  if (remote.status === 0 && String(remote.saida).split("\t")[0] === decision.sha) return { ...decision, acao: "rodada-ausente", para: "maestra" };
  const pushed = push({ repo, ciclo, head: decision.sha });
  return { ...decision, acao: "rodada-aberta", ramo: pushed.ramo, proposta: pushed.proposta };
}

// ── a leitura do CI ──────────────────────────────────────────────────────────

/** As rodadas do ramo, a mais nova primeiro. */
export function readRuns({ repo, ramo, gh = ghDefault }) {
  const raw = JSON.parse(gh(repo, ["run", "list", "--workflow", WORKFLOW, "--branch", ramo, "--limit", "40", "--json", "databaseId,headSha,status,conclusion,attempt,createdAt"]));
  return raw
    .map((r) => ({ id: r.databaseId, sha: r.headSha, status: r.status, conclusion: r.conclusion, attempt: r.attempt, createdAt: r.createdAt }))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

const TEST_PATH = /(?:test at |FAIL\s+|location: ')([^\s':]+\.test\.[cm]?[jt]sx?)/;

/**
 * O que o log diz: `red` e `notRun` saem das linhas `desfecho | nome` do agregador, `gateItems` dos
 * erros do portão, `tests` dos arquivos que o executor apontou como reprovados. `uncovered` são os
 * commits que a regra do carimbo listou sem cobertura, ou `null` quando ela reprovou um carimbo ou não
 * nomeou commit: aí não há fase aberta que o desculpe.
 */
export function parseLog(log) {
  const red = new Set();
  const notRun = new Set();
  const gateItems = new Set();
  const tests = new Map();
  let missing = null;
  let rejected = false;
  for (const raw of lines(log)) {
    const [, step = "", text = raw] = /^[^\t]*\t([^\t]*)\t(.*)$/.exec(raw) ?? [];
    // eslint-disable-next-line no-control-regex
    const line = text.replace(/\u001b\[[0-9;]*m/g, "").replace(/^\S+Z /, "");
    const verdict = /^(failure|nao-rodou|cancelled|timed_out|action_required|neutral|stale|<vazio>) +\| (.+?)(?: — .*)?$/.exec(line);
    if (verdict) (verdict[1] === "nao-rodou" ? notRun : red).add(verdict[2].trim());
    const gate = /portão: ([a-z0-9-]+) — dono:/.exec(line);
    if (gate) gateItems.add(gate[1]);
    rejected ||= /tem carimbo REPROVADO/.test(line);
    const stamp = /sem carimbo: ([0-9a-f]{8}(?:, [0-9a-f]{8})*)/.exec(line);
    if (stamp) missing = stamp[1].split(", ");
    const test = TEST_PATH.exec(line);
    if (test) tests.set(test[1], { file: test[1], database: DATABASE_STEP.test(step) });
  }
  return { red: [...red], notRun: [...notRun], gateItems: [...gateItems], tests: [...tests.values()], uncovered: rejected ? null : missing };
}

/** A rodada por dentro. Só a vermelha baixa o log. */
export function readRunDetail({ repo, run, gh = ghDefault }) {
  const { jobs } = JSON.parse(gh(repo, ["run", "view", String(run.id), "--json", "jobs"]));
  const mainJob = jobs.find((j) => j.name?.endsWith(MAIN_JOB))?.conclusion ?? null;
  const log = failed(run) ? gh(repo, ["run", "view", String(run.id), "--log"]) : "";
  return { mainJob, ...parseLog(log) };
}

// ── o teste isolado ──────────────────────────────────────────────────────────

/** O caminho do repositório em `sha` para o caminho que o log citou (absoluto do runner ou do pacote). */
export function repoPath(repo, sha, cited) {
  const files = lines(git(repo, ["ls-tree", "-r", "--name-only", sha]));
  if (files.includes(cited)) return cited;
  const inside = files.filter((f) => cited.endsWith(`/${f}`));
  if (inside.length) return inside.sort((a, b) => b.length - a.length)[0];
  const suffix = files.filter((f) => f.endsWith(`/${cited.replace(/^\.\//, "")}`));
  return suffix.length === 1 ? suffix[0] : null;
}

function testCommand(dir, file) {
  if (/\.test\.[cm]?js$/.test(file)) return { cwd: dir, cmd: process.execPath, args: ["--test", file] };
  let folder = path.dirname(path.join(dir, file));
  while (folder !== dir && !existsSync(path.join(folder, "package.json"))) folder = path.dirname(folder);
  return { cwd: folder, cmd: "pnpm", args: ["exec", "vitest", "run", path.relative(folder, path.join(dir, file))] };
}

/**
 * Roda um arquivo de teste numa árvore temporária em `sha`, sem `.env` e no ambiente limpo do ramo;
 * `env` soma as variáveis da pista de teste. `ausente` = o teste não existe naquele commit.
 */
export function runTestAt({ repo, sha, file, env = {} }) {
  if (tentarGit(repo, ["cat-file", "-e", `${sha}:${file}`]).status !== 0) return "ausente";
  const folder = mkdtempSync(path.join(tmpdir(), "conducao-ci-"));
  const dir = path.join(folder, "arvore");
  try {
    git(repo, ["-c", "core.hooksPath=/dev/null", "worktree", "add", "--quiet", "--detach", dir, sha]);
    const linked = ligarDependencias(repo, dir);
    if (linked.erro) throw new Error(`árvore do teste isolado: ${linked.erro}`);
    fixarListaNaArvore(dir, verificacaoDoRamo(repo));
    // Um `node --test` filho de `node --test` muda de protocolo e sai 0 sem rodar.
    const clean = Object.fromEntries(Object.entries({ ...ambienteDoRamo(repo), ...env }).filter(([k]) => k !== "NODE_TEST_CONTEXT"));
    const { cwd, cmd, args } = testCommand(dir, file);
    const r = spawnSync(cmd, args, { cwd, env: clean, encoding: "utf8", timeout: TEST_TIMEOUT_MS, killSignal: "SIGKILL", maxBuffer: 64 * 1024 * 1024 });
    if (r.error && r.error.code !== "ETIMEDOUT") throw r.error;
    return r.status === 0 ? "passa" : "falha";
  } finally {
    tentarGit(repo, ["worktree", "remove", "--force", dir]);
    rmSync(folder, { recursive: true, force: true });
    tentarGit(repo, ["worktree", "prune"]);
  }
}

// ── o diagnóstico do vermelho ────────────────────────────────────────────────

const phaseOfCommit = (repo, sha) => /-(F\d{1,2})[/.]T\d{1,3}\b/.exec(git(repo, ["log", "-1", "--format=%s", sha]))?.[1] ?? null;

/** Para quem vai o achado: a condutora da fase da junção. */
const toJunction = (plan, junction) => ({ task: junction?.task ?? null, fase: plan.porId.get(junction?.task)?.fase ?? null });

/**
 * Lê o vermelho da rodada `head` e diz o que fazer:
 *   - `verde-para-banco`: só falta o carimbo de fase ainda aberta; solta o banco e o encerramento de
 *     outra fase, nunca publica nem mescla;
 *   - `refazer-rodada`: ambiente ou não reproduzido, na primeira vez;
 *   - `consertar`: os `achados`, cada um com `motivo`, destino (`para`), `fase` e, se houver, `marca`.
 * `testDatabase` são as variáveis da pista de teste livre; sem ela, teste de banco não se isola.
 */
export function diagnoseRed({ repo, ciclo, plan, head, base, junctions, detail, attempt = 1, testDatabase = null, runTest = runTestAt }) {
  const last = junctions.at(-1) ?? null;
  const red = { sha: head, tasks: junctions.map((j) => j.task) };
  const findings = [];
  // Carimbo de fase ainda aberta não é devido: só vira achado se nada mais explicar o vermelho.
  const openStamp = [];

  if (detail.red.includes(STAMP_CHECK)) {
    const conferred = activeConferred(lerMarcas(repo, head, ciclo));
    const open = new Set(plan.fases.filter((f) => openPhase(f, conferred)).map((f) => f.id));
    const missing = detail.uncovered ? detail.uncovered.map((s) => git(repo, ["rev-parse", `${s}^{commit}`])) : null;
    const phases = missing?.length ? missing.map((sha) => phaseOfCommit(repo, sha)) : [null];
    const closed = phases.filter((f) => !open.has(f));
    if (onlyStampRed(detail) && !closed.length)
      return { acao: "verde-para-banco", ...red, vale: ["banco", "encerrar"], nunca: ["publicar", "mesclar"], semCarimbo: missing };
    for (const fase of new Set(closed.length ? closed : phases))
      (closed.length ? findings : openStamp).push({ motivo: "ci-vermelho", para: "condutora", check: STAMP_CHECK, ...(fase ? { fase, task: null } : toJunction(plan, last)) });
  }

  const others = detail.red.filter((c) => c !== STAMP_CHECK && !(detail.red.includes(STAMP_CHECK) && GATE_CHECK.test(c) && gateIsStampOnly(detail)));
  const maestra = (check, extra = {}) => ({ motivo: "ci-vermelho", para: "maestra", check, ...toJunction(plan, last), ...extra });
  const isolable = detail.tests.map((t) => ({ ...t, file: repoPath(repo, head, t.file) })).filter((t) => t.file);
  // O log não diz de que check é cada teste: com menos arquivos isolados que checks ou citações, todos sobem.
  const testChecks = others.filter((c) => TEST_CHECK.test(c)).length;
  const unnamed = !isolable.length || testChecks > isolable.length || detail.tests.length > isolable.length;
  for (const check of others) if (unnamed || !TEST_CHECK.test(check)) findings.push(maestra(check));

  const migrated = isolable.some((t) => t.database) && addedMigrations(repo, base, head, codigoDoAdaptador(repo).migracoes).length > 0;
  let repeatable = 0;
  for (const { file, database } of isolable) {
    const found = (extra) => findings.push({ motivo: "ci-vermelho", para: "condutora", teste: file, ...extra });
    if (database && migrated) {
      found({ ...toJunction(plan, junctions.findLast((j) => j.migrations.length) ?? last), marca: "suspeita" });
      continue;
    }
    if (database && !testDatabase) {
      findings.push(maestra("banco sem pista livre", { teste: file }));
      continue;
    }
    const at = (sha) => runTest({ repo, sha, file, env: database ? testDatabase : {} });
    if (at(base) === "falha") {
      // Falha também antes da rodada: a causa é o ambiente, e ninguém desta rodada tem o que consertar.
      if (attempt < 2) repeatable++;
      else found({ motivo: "ci-ambiente", ...toJunction(plan, last) });
      continue;
    }
    const culprit = junctions.find((j) => at(j.sha) === "falha") ?? (at(head) === "falha" ? last : null);
    if (culprit) found(toJunction(plan, culprit));
    else if (attempt < 2) repeatable++;
    else found({ ...toJunction(plan, last), marca: "nao-reproduzido" });
  }
  if (!findings.length && repeatable) return { acao: "refazer-rodada", ...red };
  if (!findings.length) findings.push(...openStamp);
  // Vermelho que o log não nomeia: nunca sai calado.
  if (!findings.length) findings.push(maestra("sem check nomeado"));
  return { acao: "consertar", ...red, achados: findings };
}
