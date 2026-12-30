/**
 * join.mjs — juntar a entrega de uma fase ao ramo é um script: mescla, confere e só então sobe
 * (VEGA-38 T22, D-VEGA38-3). Nada aqui julga nem resolve conflito.
 *
 * A entrega é um ponto da linha da fase com a task conferida. `joinDelivery` roda na árvore da
 * maestra (o ramo do ciclo na ponta): a mescla e a conferência acontecem numa árvore temporária sem
 * `.env`, no ambiente sem credencial de produção, e a árvore da maestra só avança para a ponta já
 * conferida. Em ordem: (1) varredura de dado de paciente e de segredo, com o varredor da ponta de
 * antes; (2) dependência declarada; (3) `merge --no-ff` sem hooks; (4) conferência rápida; (5) cópia
 * da ponta em `refs/conducao-junta/<ciclo>`. A recusa grava só a marca `juncao recusada`.
 *
 * `undoDelivery` e `rebuildLine` rodam na árvore da linha: o primeiro reverte uma task conferida (e
 * as que dependem dela); o segundo refaz a linha sem o commit que a varredura recusa.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import path from "node:path";

import { codigoDoAdaptador } from "./adaptador.mjs";
import { checkTaskDependencies, tasksFromPlan } from "./dependency-check.mjs";
import { PRAZO_REDE_MS, ambienteDoRamo, git, tentarGit, verificacaoDoRamo } from "./git-exec.mjs";
import {
  ARQUIVO_DE_AMBIENTE,
  comCopia,
  commitsDaTask,
  exigirPosse,
  fixarListaNaArvore,
  ligarDependencias,
  refs,
  registrarFalha,
  scanBeforePush,
  trailerDoCiclo,
  isConductorLine,
} from "./git-conducao.mjs";
import { ErroPlano, casaAlgum, casaProtegido, lerPlanoNoCommit, withMarkedDependencies } from "./ler-plano.mjs";
import { activeConferred, lerMarcas } from "./marcas.mjs";
import { perguntar } from "./pergunta.mjs";
import {
  MIGRATION_TRAILER,
  WAIT_REASON,
  addedMigrations,
  databaseGate,
  formatTrailer,
  lowerNumber,
  readDatabaseState,
} from "./migration-order.mjs";
import { PHASE_RE, joinRef, linePhase, lineLocalRef, lineRef } from "./phase-line.mjs";

/** Prazo de cada comando da conferência rápida. */
const CHECK_TIMEOUT_MS = 900_000;
/** Quanto uma junção espera a que está em curso. */
const LOCK_WAIT_MS = 1_800_000;

const NO_HOOKS = ["-c", "core.hooksPath=/dev/null"];
const lines = (s) => String(s ?? "").split("\n").filter(Boolean);
const nulls = (s) => String(s ?? "").split("\0").filter(Boolean);
const fail = (code, message) => {
  throw new ErroPlano(code, message);
};
const succeeds = (repo, args) => tentarGit(repo, args).status === 0;
const isAncestor = (repo, a, b) => succeeds(repo, ["merge-base", "--is-ancestor", a, b]);
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// ── uma junção por vez ───────────────────────────────────────────────────────

const holderIsDead = (file) => {
  try {
    const { pid, host } = JSON.parse(readFileSync(file, "utf8"));
    if (host !== hostname()) return false;
    process.kill(pid, 0);
    return false;
  } catch (e) {
    if (e.code === "ESRCH") return true;
    // Trava ainda sem conteúdo (quem a criou não escreveu): só é morta se ficou assim.
    if (e instanceof SyntaxError) return Date.now() - (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > 60_000;
    return false;
  }
};

/** Roda `run` com a trava de arquivo do ciclo; a de dono morto se solta sozinha. */
export function withJoinLock(repo, ciclo, run, { waitMs = LOCK_WAIT_MS } = {}) {
  const file = path.join(path.resolve(repo, git(repo, ["rev-parse", "--git-common-dir"])), `conducao-junta-${ciclo}.lock`);
  const until = Date.now() + waitMs;
  for (;;) {
    try {
      writeFileSync(file, JSON.stringify({ pid: process.pid, host: hostname() }), { flag: "wx" });
      break;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    }
    if (holderIsDead(file)) {
      // Renomear e não apagar: de duas que viram o dono morto, só uma leva a trava velha.
      const taken = `${file}.${process.pid}`;
      try {
        renameSync(file, taken);
        if (holderIsDead(taken)) rmSync(taken, { force: true });
        else renameSync(taken, file);
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
      continue;
    }
    if (Date.now() > until) fail("juncao-ocupada", `outra junção de ${ciclo} segura ${file} há mais de ${Math.round(waitMs / 60_000)} min`);
    sleep(200);
  }
  try {
    return run();
  } finally {
    rmSync(file, { force: true });
  }
}

// ── as tasks de uma ponta ────────────────────────────────────────────────────

/**
 * O que a junção lê de uma task: os commits de todas as tentativas trazidas até `tip`, os mesmos que o
 * desfazer tira, do mais novo ao mais velho (VEGA-38 T70). `complete` falso diz que uma rodada ficou
 * sem faixa provada: o que se mediu não é tudo, e a junção avisa em vez de parar.
 */
function taskCommits(repo, ciclo, plan, task, marks, tip) {
  let complete = true;
  const found = new Set(everyAttemptCommit(repo, ciclo, plan, task, marks, { tip, unproven: () => (complete = false) }));
  return { commits: lines(git(repo, ["rev-list", "--topo-order", tip])).filter((c) => found.has(c)), complete };
}

/**
 * Os commits de todas as tentativas trazidas da task nesta linha desde o último desfazimento: a
 * faixa de cada conferida, rodada e carimbo, mais os do subject dela. Rodada sem faixa gravada se
 * prova pelo marcador até a ponta da filha; sem prova, chama `unproven`, que por padrão lança:
 * desfazer pela metade não desfaz (VEGA-38 T69).
 */
function everyAttemptCommit(repo, ciclo, plan, task, marks, { tip = "HEAD", unproven = null } = {}) {
  const undone = marks.findLastIndex((m) => m.tipo === "desfeita" && m.task === task);
  const own = marks.slice(undone + 1).filter((m) => m.task === task);
  const range = (from, to) => lines(git(repo, ["rev-list", "--first-parent", "--no-merges", `${from}..${to}`]));
  const found = [];
  for (const m of own) {
    if (!["conferida", "rodada", "carimbo"].includes(m.tipo)) continue;
    const { "Conducao-Base": base, "Conducao-Ate": until, "Conducao-Sha-Filha": child, "Conducao-Nonce": nonce } = m.trailers ?? {};
    if (base && until && succeeds(repo, ["cat-file", "-e", `${until}^{commit}`])) found.push(...range(base, until));
    else if (m.tipo === "rodada") {
      const marker = own.find((x) => x.tipo === "marcador" && x.nonce === nonce);
      if (marker && child && isAncestor(repo, marker.sha, child) && isAncestor(repo, child, tip)) found.push(...range(marker.sha, child));
      else if (unproven) unproven();
      else fail("desfazimento-incompleto", `${task} tem código de uma rodada anterior (marca ${m.sha.slice(0, 8)}) sem a faixa gravada: não dá para tirar todo ele; nada desfeito`);
    }
  }
  // O commit que a faixa não leva (conserto da linha, feito à mão): pelo subject, desde o último desfazimento.
  const conferred = own.findLast((m) => m.tipo === "conferida");
  const t = plan.porId.get(task) ?? (conferred ? planAt(repo, ciclo, conferred.sha, marks).plano.porId.get(task) : null);
  // No ramo, o primeiro pai não passa pelas linhas: o subject também se procura a partir do que veio delas.
  const lineTips = [...own.filter((m) => m.tipo === "conferida").map((m) => m.sha), ...marks.filter((m) => m.tipo === "juntada").map((m) => m.trailers?.["Conducao-Entrega"])];
  if (t)
    for (const c of commitsDaTask(repo, ciclo, t, commitsSince(repo, [tip, ...lineTips.filter(Boolean)], undone >= 0 ? marks[undone].sha : null))) found.push(c.sha);
  // Marcas e commits vazios não têm o que reverter.
  return found.filter((c) => tentarGit(repo, ["diff-tree", "--quiet", `${c}^`, c]).status === 1);
}

function commitsSince(repo, from, after) {
  return lines(git(repo, ["log", "--first-parent", "--no-merges", "--format=%H%x1f%s", ...[from].flat(), ...(after ? [`^${after}`] : [])])).map((l) => {
    const [sha, subject] = l.split("\x1f");
    return { sha, subject };
  });
}

/** Os caminhos que os commits mudam; `filter` é o `--diff-filter` do git (`A`: só os criados). */
const changedBy = (repo, commits, filter = null) =>
  [...new Set(commits.flatMap((c) => nulls(git(repo, ["diff-tree", "-r", "-z", "--no-commit-id", "--name-only", "--no-renames", ...(filter ? [`--diff-filter=${filter}`] : []), c], { cru: true }))))];

function attemptOf(marks, task, mark) {
  const written = Number(mark?.trailers?.["Conducao-Tentativa"]);
  if (written > 0) return written;
  const nonce = mark?.trailers?.["Conducao-Nonce"];
  const marker = marks.findLast((m) => m.tipo === "marcador" && m.task === task && (!nonce || m.nonce === nonce));
  return marker?.tentativa ?? 1;
}

/** O plano de um commit, com as dependências que as marcas gravaram. */
function planAt(repo, ciclo, commit, marks) {
  const read = lerPlanoNoCommit(repo, commit, ciclo);
  return { ...read, plano: withMarkedDependencies(read.plano, marks) };
}

/** Commit vazio de marca, sem hooks: o presente do ciclo quem grava é o verbo. */
function writeMark(repo, ciclo, subject, { body = null, trailers = {} } = {}) {
  const block = Object.entries({ ...trailers, ...trailerDoCiclo(repo, ciclo) }).map(([k, v]) => `${k}: ${v}`);
  git(repo, [...NO_HOOKS, "commit", "-q", "--allow-empty", "--no-verify", "-m", [subject, body, block.join("\n")].filter(Boolean).join("\n\n")]);
  return git(repo, ["rev-parse", "HEAD"]);
}

function markDependencies(repo, ciclo, derived) {
  for (const d of derived) {
    const known = lerMarcas(repo, "HEAD", ciclo).some((m) => m.tipo === "dependencia" && m.task === d.task && m.origem === d.origem);
    if (!known)
      writeMark(repo, ciclo, `Conducao: ${d.task} dependencia`, { trailers: { "Conducao-Task": d.task, "Conducao-Origem-Da-Dependencia": d.origem, "Conducao-Arquivo": d.arquivo } });
  }
}

// ── (5) a cópia da ponta juntada ─────────────────────────────────────────────

/**
 * A cópia só avança. O lease do push usa o valor lido na hora e sempre casa: quem segura é a
 * ancestralidade.
 */
function assertCopyBehind(repo, ciclo, head, remote = git(repo, ["ls-remote", "origin", joinRef(ciclo)], { rede: true }).split("\t")[0] || "") {
  if (remote && !isAncestor(repo, remote, head))
    fail("junta-nao-avanca", `a cópia ${joinRef(ciclo)} (${remote.slice(0, 8)}) não está na ponta desta árvore (${head.slice(0, 8)}): trazer a cópia antes de juntar; nada subiu`);
}

/** A cópia juntada no origin, ou "". Rede fora sai como recusa da subida: a marca local fica e se reenvia. */
function remoteJoined(repo, ciclo) {
  const r = tentarGit(repo, ["ls-remote", "origin", joinRef(ciclo)], { rede: true });
  if (r.status !== 0) fail("junta-push-falhou", `não li ${joinRef(ciclo)} no origin: ${r.erro.split("\n")[0]} — a ponta local fica; repetir com a rede no ar`);
  return r.saida.split("\t")[0] || "";
}

/** Sobe a ponta em `refs/conducao-junta/<ciclo>`, depois da mesma varredura; a cópia só avança. */
function publishJoined(repo, ciclo, before) {
  const ref = joinRef(ciclo);
  const head = git(repo, ["rev-parse", "HEAD"]);
  const remote = remoteJoined(repo, ciclo);
  if (remote === head) return head;
  assertCopyBehind(repo, ciclo, head, remote);
  // `before` só diz de onde vem o varredor: a ponta local pode não estar no origin, e nela se varre.
  scanBeforePush({ repo, tips: [head], scannerFrom: before, have: remote ? [remote] : [] });
  // Sem hooks: o gancho de push roda script da árvore, que aqui já tem a entrega; a varredura já rodou acima.
  const push = tentarGit(repo, [...NO_HOOKS, "push", "--porcelain", `--force-with-lease=${ref}:${remote}`, "origin", `${head}:${ref}`], { rede: true });
  if (push.status !== 0) fail("junta-push-falhou", `a cópia ${ref} não subiu: ${push.erro.split("\n").slice(-3).join(" | ")} — a ponta local fica; rodar o join de novo`);
  return head;
}

/**
 * A cópia juntada que não subiu (push que falhou depois de a junção avançar o ramo, ou depois de
 * uma recusa, ou o não do operador à publicação): o laço a reenvia, porque entrega já juntada não volta a ele (VEGA-38 T69). `null`
 * quando a cópia já tem a última junção; devolve a ponta que subiu. Falha de push lança.
 */
export function resendJoinedCopy({ repo, ciclo, waitMs = LOCK_WAIT_MS }) {
  const last = lerMarcas(repo, "HEAD", ciclo).findLast((m) => ["juntada", "devolvida", "recusada"].includes(m.tipo));
  if (!last) return null;
  const remote = () => git(repo, ["ls-remote", "origin", joinRef(ciclo)], { rede: true }).split("\t")[0] || "";
  const has = (copy) => copy && succeeds(repo, ["cat-file", "-e", `${copy}^{commit}`]) && isAncestor(repo, last.sha, copy);
  if (has(remote())) return null;
  return withJoinLock(
    repo,
    ciclo,
    () => {
      exigirPosse({ repo, ciclo });
      const copy = remote();
      if (has(copy)) return null;
      // O varredor é o de antes da entrega: a cópia que há, ou o primeiro pai da mescla dela.
      const delivered = last.trailers?.["Conducao-Entrega"];
      const merge = lines(git(repo, ["log", "--first-parent", "--merges", "--format=%P", last.sha]))
        .map((l) => l.split(" "))
        .find(([, second]) => second === delivered);
      const before = copy || merge?.[0] || git(repo, ["rev-parse", "refs/remotes/origin/main"]);
      return publishJoined(repo, ciclo, before);
    },
    { waitMs },
  );
}

/** A marca que a maestra gravou no ramo (sim ou recusa de publicação) sobe na ponta juntada. */
export function publishBranchMark({ repo, ciclo, waitMs = LOCK_WAIT_MS }) {
  return withJoinLock(
    repo,
    ciclo,
    () => {
      exigirPosse({ repo, ciclo });
      const copy = remoteJoined(repo, ciclo);
      const known = copy && succeeds(repo, ["cat-file", "-e", `${copy}^{commit}`]);
      const head = publishJoined(repo, ciclo, known ? copy : git(repo, ["rev-parse", "refs/remotes/origin/main"]));
      return { copia: head, anterior: copy || null, empurrada: copy !== head };
    },
    { waitMs },
  );
}

// ── (4) a conferência rápida ─────────────────────────────────────────────────

const SOURCE_EXTENSIONS = ["", ".ts", ".tsx", ".mjs", ".js", ".jsx", ".cjs", ".mts", ".cts", ".json", "/index.ts", "/index.tsx", "/index.mjs", "/index.js"];
const CODE_FILE = /\.(mjs|cjs|js|jsx|ts|tsx|mts|cts)$/;

/** `file` (com o texto `source`) importa algum dos `targets`? Caminho relativo ou o apelido `@/`. */
function importsAny(file, source, targets) {
  if (!CODE_FILE.test(file)) return false;
  for (const m of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'`]([^"'`\n]+)["'`]/g)) {
    const spec = m[1];
    if (spec.startsWith(".")) {
      const stem = path.posix.join(path.posix.dirname(file), spec);
      const stems = [stem, stem.replace(/\.[mc]?jsx?$/, "")];
      if (stems.some((s) => SOURCE_EXTENSIONS.some((e) => targets.has(s + e)))) return true;
    } else if (spec.startsWith("@/")) {
      const rest = spec.slice(2);
      if ([...targets].some((t) => SOURCE_EXTENSIONS.some((e) => t.endsWith(`/${rest}${e}`)))) return true;
    }
  }
  return false;
}

/** As Verificações das tasks já juntadas que tocam ou importam os mesmos arquivos da entrega. */
function relatedVerifications({ repo, ciclo, plan, marks, joined, merged, incoming, tip }) {
  const files = new Set(nulls(git(repo, ["ls-tree", "-r", "-z", "--name-only", merged], { cru: true })));
  const read = (f) => (files.has(f) ? git(repo, ["show", `${merged}:${f}`], { cru: true }) : "");
  const incomingSet = new Set(incoming);
  const out = [];
  for (const [task] of joined) {
    const t = plan.porId.get(task);
    if (!t || !t.verificacao || t.posMerge || t.verificacaoVence || t.estacao === "workstation") continue;
    const own = new Set([...changedBy(repo, taskCommits(repo, ciclo, plan, task, marks, tip).commits), ...[...files].filter((f) => casaAlgum(f, t.outputs))]);
    const related =
      incoming.some((f) => own.has(f) || casaAlgum(f, t.outputs)) ||
      [...own].some((f) => importsAny(f, read(f), incomingSet)) ||
      incoming.some((f) => importsAny(f, read(f), own));
    if (related) out.push({ task, comando: t.verificacao });
  }
  return out;
}

/** Roda a conferência na árvore `dir`. Devolve a falha `{ comando, saida, log }`, ou `null`. */
function runChecks({ repo, dir, commands }) {
  const linked = ligarDependencias(repo, dir);
  if (linked.erro) return { comando: "ligar dependências", saida: "erro", log: linked.erro };
  fixarListaNaArvore(dir, verificacaoDoRamo(repo));
  const env = ambienteDoRamo(repo);
  // Um `node --test` filho de `node --test` muda de protocolo e sai 0 sem rodar.
  const clean = Object.fromEntries(Object.entries(env).filter(([k]) => k !== "NODE_TEST_CONTEXT"));
  for (const comando of commands) {
    const r = spawnSync("bash", ["-c", comando], { cwd: dir, env: clean, encoding: "utf8", timeout: CHECK_TIMEOUT_MS, killSignal: "SIGKILL", maxBuffer: 64 * 1024 * 1024 });
    if (r.status !== 0) {
      const all = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
      // Os portões que o conferidor nomeou, lidos da saída inteira: a cauda pode não os trazer.
      const gates = [...new Set([...all.matchAll(/portão: ([a-z0-9-]+) — dono:/g)].map((m) => m[1]))];
      return { comando, saida: r.error?.code ?? r.signal ?? r.status, gates, log: all.trim().split("\n").slice(-20).join("\n") };
    }
  }
  return null;
}

// ── a junção ─────────────────────────────────────────────────────────────────

/**
 * As tasks cuja última junção foi recusada e que a ponta `tip` ainda não consertou: não contam como
 * feitas nem se entregam, e a condutora conserta (VEGA-38 T59). Commit com o subject da task depois da
 * entrega recusada, conferência nova ou junção feita as soltam. `Map task → { recusa, entrega,
 * portoes }`, lido das marcas, sem depender de mensagem.
 */
export function openRefusals(repo, marks, tip = "HEAD") {
  const last = new Map();
  for (const m of marks) if (m.tipo === "devolvida" || m.tipo === "juntada") last.set(m.task, m);
  const conferred = activeConferred(marks);
  const out = new Map();
  for (const [task, m] of last) {
    const delivered = m.trailers?.["Conducao-Entrega"];
    if (m.tipo !== "devolvida" || !conferred.has(task) || !isAncestor(repo, conferred.get(task).sha, delivered)) continue;
    // Varredor que não rodou não é código a consertar: a junção se repete, e a segunda recusa pergunta.
    if (m.chave === "varredura-nao-rodou") continue;
    const carried = marks.slice(marks.indexOf(m) + 1).some((j) => j.tipo === "juntada" && isAncestor(repo, conferred.get(task).sha, j.trailers?.["Conducao-Entrega"]));
    if (carried) continue;
    const own = new RegExp(`[/.]${task}(?!\\d)`);
    if (lines(git(repo, ["log", "--no-merges", "--format=%s", `${delivered}..${tip}`])).some((s) => own.test(s))) continue;
    out.set(task, { recusa: m.chave ?? "", entrega: delivered, portoes: (m.trailers?.["Conducao-Portoes"] ?? "").split(",").filter(Boolean) });
  }
  return out;
}

/** As pontas das linhas do ciclo no origin: `Map fase → sha`. */
function fetchLines(repo, ciclo) {
  const prefix = `refs/conducao-busca/${ciclo}/linha/`;
  const f = tentarGit(repo, ["fetch", "--no-tags", "--quiet", "origin", `+refs/conducao-linha/${ciclo}/*:${prefix}*`], { rede: true });
  if (f.status !== 0) fail("linha-ilegivel", `não li as linhas de ${ciclo} no origin: ${f.erro.split("\n")[0]}`);
  const out = new Map();
  for (const l of lines(git(repo, ["for-each-ref", "--format=%(refname) %(objectname)", prefix]))) {
    const [name, sha] = l.split(" ");
    out.set(name.slice(prefix.length), sha);
    tentarGit(repo, ["update-ref", "-d", name]);
  }
  return out;
}

const isDirty = (repo) => !succeeds(repo, ["diff", "--quiet", "HEAD"]) || succeeds(repo, ["rev-parse", "-q", "--verify", "MERGE_HEAD"]);

/**
 * Junta a entrega `sha` da task ao ramo aberto em `repo`. `undo` é a entrega de desfazimento: não
 * exige task conferida, e sim a marca `desfeita`. Devolve `juntada`, `ja-juntada`,
 * `entrega-descartada`, `juncao-recusada` ou a pergunta `juncao-repetida`.
 */
export function joinDelivery({ repo, ciclo, task, sha, undo = false, green = null, waitMs = LOCK_WAIT_MS }) {
  if (!/^T\d{1,3}$/.test(task ?? "")) fail("uso", `join exige T<k>, veio ${JSON.stringify(task ?? null)}`);
  if (!/^[0-9a-f]{7,40}$/.test(sha ?? "")) fail("uso", `join exige --sha <sha>, veio ${JSON.stringify(sha ?? null)}`);
  // O verde solta o banco: só vale um sha que este clone tem.
  if (green !== null && (!/^[0-9a-f]{7,40}$/.test(green) || !succeeds(repo, ["cat-file", "-e", `${green}^{commit}`])))
    fail("uso", `join --verde exige o sha de um commit deste clone, veio ${JSON.stringify(green)}`);
  return withJoinLock(repo, ciclo, () => joinLocked({ repo, ciclo, task, sha, undo, green }), { waitMs });
}

function joinLocked({ repo, ciclo, task, sha, undo, green }) {
  exigirPosse({ repo, ciclo });
  // A cerca da posse deixa a linha passar (é a cópia dela que ela grava); juntar é só da maestra.
  if (isConductorLine(repo, ciclo)) fail("condutora-nao-junta", `esta árvore é uma linha de ${ciclo}: quem junta é a maestra, na árvore do ramo`);
  if (isDirty(repo)) fail("arvore-suja", "a árvore que junta tem mudança não commitada ou mescla em aberto");
  const tip = git(repo, ["rev-parse", "HEAD"]);
  // Antes de mesclar: recusar depois deixaria o ramo local adiantado e divergente da cópia.
  assertCopyBehind(repo, ciclo, tip);
  const lineTips = fetchLines(repo, ciclo);
  const found = tentarGit(repo, ["rev-parse", "-q", "--verify", `${sha}^{commit}`]);
  const base = { ciclo, task, sha: found.status === 0 ? found.saida : sha, ...(undo ? { desfazimento: true } : {}) };
  // A entrega tem de estar numa linha; a de linha refeita não está mais em nenhuma.
  const holders = found.status === 0 ? [...lineTips].filter(([, t]) => isAncestor(repo, found.saida, t)) : [];
  if (!holders.length) return { acao: "entrega-descartada", ...base, motivo: "fora-da-linha" };
  const delivered = found.saida;
  if (isAncestor(repo, delivered, tip)) return finishJoined({ repo, ciclo, task, delivered, undo, base });

  const marks = lerMarcas(repo, delivered, ciclo);
  const read = planAt(repo, ciclo, delivered, marks);
  const plan = read.plano;
  const phase = plan.porId.get(task)?.fase ?? holders[0][0];
  const lineTip = lineTips.get(phase) && isAncestor(repo, delivered, lineTips.get(phase)) ? lineTips.get(phase) : holders[0][1];
  // Entrega anterior a um desfazimento da mesma linha: a condutora entrega de novo a ponta que o contém.
  const later = lerMarcas(repo, lineTip, ciclo).filter((m) => m.tipo === "desfeita" && !isAncestor(repo, m.sha, delivered) && !isAncestor(repo, m.sha, tip));
  if (later.length) return { acao: "entrega-descartada", ...base, motivo: "anterior-a-desfazimento", desfeitas: later.map((m) => m.task) };

  const conferred = activeConferred(marks);
  if (undo) {
    const last = marks.findLast((m) => (m.tipo === "conferida" || m.tipo === "desfeita") && m.task === task);
    if (last?.tipo !== "desfeita") fail("entrega-sem-desfazimento", `${task} não está desfeita em ${delivered.slice(0, 8)}`);
  } else if (!conferred.has(task)) fail("entrega-sem-conferencia", `${task} não está conferida em ${delivered.slice(0, 8)}`);

  const onBranch = activeConferred(lerMarcas(repo, tip, ciclo));
  const entering = [...conferred].filter(([, m]) => !isAncestor(repo, m.sha, tip));
  // A task que a própria entrega desfaz; o desfazimento que o ramo já tem não conta.
  const leaving = new Set(marks.filter((m) => m.tipo === "desfeita" && !conferred.has(m.task) && !isAncestor(repo, m.sha, tip)).map((m) => m.task));
  // O que está no ramo depois desta junção. A marca conferida que a linha ainda traz não basta: a task
  // que o ramo desfez saiu dele (VEGA-38 T66).
  const present = new Set([...[...onBranch.keys()].filter((id) => !leaving.has(id)), ...entering.map(([id]) => id)]);
  // Quem já está no ramo e usa a que sai: a linha que desfaz pode nem ter recebido essa task (VEGA-38 T40).
  const stranded = leaving.size ? dependentsLeft({ repo, ciclo, tip, onBranch, leaving, entering }) : [];
  const refuse = (code, key, detail, extra = {}, who = task) => {
    const attempt = attemptOf(marks, who, marks.findLast((m) => m.task === who && (m.tipo === "conferida" || m.tipo === "desfeita")));
    const fase = who === task ? phase : (plan.porId.get(who)?.fase ?? phase);
    return refusal({ repo, ciclo, task: who, attempt, tip, delivered, code, key, detail, base: { ...base, task: who, fase, ...extra } });
  };

  if (stranded.length)
    return refuse("dependente-no-ramo", `dependente-no-ramo:${stranded.join(",")}`, `${stranded.join(", ")} já está no ramo e usa ${[...leaving].join(", ")}: desfazer antes ${stranded.at(-1)}, na linha da fase dela, e juntar; depois a linha que desfaz traz a ponta juntada e entrega de novo`);

  // (1) dado de paciente e segredo, commit por commit, com o varredor da ponta de antes.
  const have = [tip, ...(succeeds(repo, ["cat-file", "-e", "refs/remotes/origin/main^{commit}"]) ? ["refs/remotes/origin/main"] : [])];
  try {
    scanBeforePush({ repo, tips: [delivered], before: tip, have, onlyHave: true });
  } catch (e) {
    if (!(e instanceof ErroPlano) || e.codigo !== "varredura-recusou") throw e;
    return e.found
      ? refuse("dado-na-entrega", "dado-na-entrega", e.message, { remedio: "rebuild-line" })
      : refuse("varredura-nao-rodou", "varredura-nao-rodou", e.message);
  }

  // (2) a dependência declarada contra o que cada task mexeu. A marca sai com a junção, ou com a recusa.
  // Vale também para a entrega de desfazimento: ela leva as outras tasks conferidas da linha.
  let pendingDeps = [];
  const unmeasured = [];
  if (entering.length) {
    const planText = git(repo, ["show", `${delivered}:${read.caminho}`], { cru: true });
    const tasks = tasksFromPlan(planText, codigoDoAdaptador(repo)).map((t) => ({ ...t, deps: plan.porId.get(t.id)?.deps ?? t.deps }));
    const undone = [...lerMarcas(repo, tip, ciclo).filter((m) => m.tipo === "desfeita" && !onBranch.has(m.task)).map((m) => m.task), ...leaving];
    const gone = new Set(undone.filter((id) => !present.has(id)));
    // A origem que o plano da entrega já não tem segue dona dos arquivos dela, pelo plano em que foi conferida.
    for (const id of gone) {
      // Do histórico: a linha que já recebeu o desfazimento não a tem mais entre as conferidas.
      const mark = marks.findLast((m) => m.tipo === "conferida" && m.task === id);
      if (!mark || tasks.some((t) => t.id === id)) continue;
      const then = git(repo, ["show", `${mark.sha}:${read.caminho}`], { cru: true });
      tasks.push(...tasksFromPlan(then, codigoDoAdaptador(repo)).filter((t) => t.id === id));
    }
    const derived = [];
    for (const [id] of entering) {
      const { commits, complete } = taskCommits(repo, ciclo, plan, id, marks, delivered);
      const measurable = commits.length > 0 && tasks.some((t) => t.id === id);
      if (!measurable || !complete) unmeasured.push(id);
      if (!measurable) continue;
      // Commit por commit: uma faixa contínua levaria à task o que é de commit alheio no meio dela.
      for (const c of commits) {
        const found = checkTaskDependencies({ repo, task: id, base: `${c}^`, head: c, planPath: read.caminho, tasks, derived });
        derived.push(...found.derivadas.filter((d) => !derived.some((x) => x.task === d.task && x.origem === d.origem)));
      }
    }
    pendingDeps = derived;
    const missing = derived.filter((d) => !present.has(d.origem));
    // A que o plano ou uma recusa já declara não é derivada de novo. Dela se cobra a que saiu do ramo e a
    // que uma junção mediu em código; a dependência implícita da task anterior não se cobra aqui.
    const measured = (id, origem) => marks.some((m) => m.tipo === "dependencia" && m.task === id && m.origem === origem);
    for (const [id] of entering)
      for (const origem of plan.porId.get(id)?.deps ?? [])
        if (!present.has(origem) && (gone.has(origem) || measured(id, origem)) && !missing.some((d) => d.task === id && d.origem === origem))
          missing.push({ task: id, origem });
    if (missing.length) {
      const origins = [...new Set(missing.map((d) => d.origem))].sort();
      const inPlan = lerPlanoNoCommit(repo, tip, ciclo).plano.porId;
      const orphaned = origins.filter((id) => !inPlan.has(id));
      const { task: user, arquivo } = missing[0];
      const why = orphaned.length
        ? `que ${orphaned.join(", ")} saiu do plano e não volta: desfazer na linha e levar ao operador`
        : "que não está no ramo: desfazer na linha; reabre quando a origem entrar, e reescrever sem usá-la não a solta antes";
      markDependencies(repo, ciclo, derived);
      // A recusa é de quem usa a origem, que nem sempre é a task entregue.
      return refuse("dependencia-fora-do-ramo", `dependencia:${origins.join(",")}`, `${user} ${arquivo ? `usa ${arquivo}, de` : "depende de"} ${origins.join(", ")}, ${why}`, { origens: origins }, user);
    }
  }

  // (3) e (4): mescla e confere numa árvore própria; a da maestra não se mexe até passar.
  const project = codigoDoAdaptador(repo);
  const folder = mkdtempSync(path.join(tmpdir(), "conducao-junta-"));
  const dir = path.join(folder, "arvore");
  let merged;
  try {
    git(repo, [...NO_HOOKS, "worktree", "add", "--quiet", "--detach", dir, tip]);
    const merge = tentarGit(dir, [...NO_HOOKS, "merge", "--no-ff", "--no-edit", "--quiet", "-m", `Junta a ${phase} ao ciclo ${ciclo}: ${undo ? "desfaz " : ""}${task}`, delivered]);
    if (merge.status !== 0) {
      const files = lines(tentarGit(dir, ["diff", "--name-only", "--diff-filter=U"]).saida);
      tentarGit(dir, ["merge", "--abort"]);
      if (!files.length) fail("junta-falhou", `a mescla de ${delivered.slice(0, 8)} falhou: ${merge.erro.split("\n").slice(-2).join(" | ")}`);
      return refuse("conflito", `conflito:${[...files].sort().join(",")}`, `conflito ao juntar em ${files.join(", ")}: refazer sobre a ponta juntada`, { arquivos: files });
    }
    merged = git(dir, ["rev-parse", "HEAD"]);
    const withEnv = nulls(git(dir, ["ls-files", "-z", "--cached", "--others"], { cru: true })).filter((f) => ARQUIVO_DE_AMBIENTE.test(f));
    if (withEnv.length) return refuse("env-na-arvore", `env:${withEnv.join(",")}`, `a árvore de junção tem ${withEnv.join(", ")}: nada do ramo roda com arquivo de ambiente`, { arquivos: withEnv });

    const incoming = nulls(git(repo, ["diff", "--name-only", "--no-renames", "-z", tip, merged], { cru: true }));
    // A mudança de banco entra uma por vez, e quem diz se há migration é o diff (VEGA-38 T25).
    const migrations = migrationsByTask({ repo, ciclo, plan, task, entering, marks, delivered, added: addedMigrations(repo, tip, merged, project.migracoes) });
    // Sem dona, o desfazer alcançaria a task errada e o SQL ficaria no ramo (VEGA-38 T70).
    const orphans = migrations.filter((m) => !m.task).map((m) => m.path);
    if (orphans.length) {
      const ids = entering.map(([id]) => id).join(", ");
      return refuse("migration-sem-dona", `migration-sem-dona:${[...orphans].sort().join(",")}`, `${orphans.join(", ")} entra e nenhuma das tasks desta entrega (${ids}) a criou: se a dona ainda não está conferida, conferir e entregar; se o commit que a criou ficou sem o nome de uma task, apagar o arquivo na linha, recriá-lo num commit com o subject da dona e entregar de novo (só editar não basta: o desfazer não o tiraria)`, { arquivos: orphans });
    }
    if (migrations.length) {
      const read = readDatabaseState({ repo, ciclo, plan, tip, green });
      const ids = new Set(migrations.map((m) => m.task));
      const porId = new Map([...read.plan.porId].map(([id, t]) => [id, ids.has(id) ? { ...t, migracao: true } : t]));
      // A task que a própria entrega desfaz não segura a retirada dela.
      for (const key of ["joined", "open", "conferred", "refused", "undone"]) for (const id of leaving) read.state[key].delete(id);
      // Feita é o mesmo conjunto da dependência. Aqui o `done` só decide de quem é a vez, que não prende
      // junção: não muda desfecho observável, e a origem desfeita já foi recusada acima.
      const gate = databaseGate({ ...read.plan, porId, tasks: [...porId.values()] }, read.state, { done: present });
      // Só o que já entrou prende a junção (a vez na ordem do plano é da abertura), e duas na mesma
      // entrega entram uma por vez: a mais antiga primeiro.
      const held = [...ids]
        .map((id) => gate.heldBy(id))
        .find((h) => h && read.state.joined.has(h.segura) && !ids.has(h.segura));
      const together = held ? null : heldInside(read, porId, [...ids], conferred);
      const waiting = held ?? together;
      if (waiting) return { acao: "juncao-adiada", ...base, fase: phase, motivo: WAIT_REASON, segura: waiting.segura, porque: waiting.porque };
      const published = (id) => conferred.get(id)?.trailers?.["Conducao-Publicacao"] === "feita";
      const low = lowerNumber(
        migrations.filter((m) => !published(m.task)).map((m) => m.path),
        [...read.state.joined.values()].flatMap((j) => j.paths),
      );
      if (low)
        return refuse("migration-fora-de-ordem", `numero:${low.path}`, `${low.path} tem número menor que o de ${low.ultima}, que já entrou: renumerar acima dela (caso migrationRenumerada) e entregar de novo`, { arquivos: [low.path] });
    }
    const declared = (project.juncao?.conferencia ?? [])
      .filter((c) => !c.quando || incoming.some((f) => casaAlgum(f, c.quando)))
      .map((c) => c.comando.replaceAll("{base}", tip));
    // A que a entrega desfaz não se confere: a Verificação dela falharia sobre a própria reversão.
    const undoneInDelivery = new Set(marks.filter((m) => m.tipo === "desfeita" && !conferred.has(m.task)).map((m) => m.task));
    const already = [...onBranch].filter(([id]) => id !== task && !undoneInDelivery.has(id) && !entering.some(([e]) => e === id));
    // O comando que julga vem do plano da ponta de antes: a entrega não reescreve a Verificação de ninguém.
    const branchMarks = lerMarcas(repo, tip, ciclo);
    const before = planAt(repo, ciclo, tip, branchMarks).plano;
    const related = relatedVerifications({ repo, ciclo, plan: before, marks: branchMarks, joined: already, merged, incoming, tip });
    const failed = runChecks({ repo, dir, commands: [...declared, ...related.map((r) => r.comando)] });
    if (failed) {
      const owner = related.find((r) => r.comando === failed.comando)?.task;
      const gates = failed.gates?.length ? failed.gates : null;
      return refuse("conferencia", `conferencia:${failed.comando}`, `a conferência rápida falhou (saída ${failed.saida}) em \`${failed.comando}\`${owner ? `, a Verificação da ${owner}` : ""}${gates ? `; portões reprovados: ${gates.join(", ")}` : ""}`, { comando: failed.comando, log: failed.log, ...(gates ? { portoes: gates } : {}) });
    }

    const touched = touchedLocks(project, incoming);
    // Só avança para a ponta conferida: HEAD que andou no meio faz o `--ff-only` recusar.
    exigirPosse({ repo, ciclo });
    git(repo, [...NO_HOOKS, "merge", "--ff-only", "--quiet", merged]);
    markDependencies(repo, ciclo, pendingDeps);
    recordPresent(repo, project);
    const mark = writeJoinedMark(repo, ciclo, { task, delivered, undo, touched, migrations });
    publishJoined(repo, ciclo, tip);
    return { acao: "juntada", ...base, fase: phase, antes: tip, depois: mark, conferidas: [...declared, ...related.map((r) => r.comando)], ...(unmeasured.length ? { dependenciasNaoMedidas: unmeasured } : {}), ...(touched.length ? { travas: touched } : {}) };
  } finally {
    tentarGit(repo, ["worktree", "remove", "--force", dir]);
    rmSync(folder, { recursive: true, force: true });
    tentarGit(repo, ["worktree", "prune"]);
  }
}

/** As conferidas do ramo que ficam nele e dependem, pelo plano ou por marca medida, do que sai. */
function dependentsLeft({ repo, ciclo, tip, onBranch, leaving, entering }) {
  const marks = lerMarcas(repo, tip, ciclo);
  const plan = planAt(repo, ciclo, tip, marks).plano;
  const measured = (id) => marks.filter((m) => m.tipo === "dependencia" && m.task === id).map((m) => m.origem);
  // O que a mesma entrega traz conferido de novo se mede na entrada dela.
  const again = new Set(entering.map(([id]) => id));
  const left = [];
  const out = new Set(leaving);
  for (let grew = true; grew; ) {
    grew = false;
    for (const id of onBranch.keys())
      if (!out.has(id) && !again.has(id) && [...(plan.porId.get(id)?.deps ?? []), ...measured(id)].some((d) => out.has(d))) {
        out.add(id);
        left.push(id);
        grew = true;
      }
  }
  return left;
}

/**
 * A entrega que o ramo já tem: a junção que avançou e caiu antes da marca ou da cópia se completa
 * aqui, sem mesclar de novo.
 */
function finishJoined({ repo, ciclo, task, delivered, undo, base }) {
  const merge = lines(git(repo, ["log", "--first-parent", "--merges", "--format=%H %P", `${delivered}..HEAD`]))
    .map((l) => l.split(" "))
    .find(([, , second]) => second === delivered);
  const marked = lerMarcas(repo, "HEAD", ciclo).some((m) => m.tipo === "juntada" && m.task === task && m.trailers?.["Conducao-Entrega"] === delivered);
  if (merge && !marked) {
    const [, before] = merge;
    const incoming = nulls(git(repo, ["diff", "--name-only", "--no-renames", "-z", before, merge[0]], { cru: true }));
    const project = codigoDoAdaptador(repo);
    const added = addedMigrations(repo, before, merge[0], project.migracoes);
    const marks = lerMarcas(repo, delivered, ciclo);
    const entering = [...activeConferred(marks)].filter(([, m]) => !isAncestor(repo, m.sha, before));
    const owned = migrationsByTask({ repo, ciclo, plan: planAt(repo, ciclo, delivered, marks).plano, task, entering, marks, delivered, added });
    // Já entrou: aqui não há o que recusar, e a sem dona fica registrada na entregue.
    writeJoinedMark(repo, ciclo, { task, delivered, undo, touched: touchedLocks(project, incoming), migrations: owned.map((m) => ({ ...m, task: m.task ?? task })) });
  }
  publishJoined(repo, ciclo, merge ? merge[1] : git(repo, ["rev-parse", "HEAD"]));
  return { acao: "ja-juntada", ...base };
}

const touchedLocks = (project, incoming) => ((project.travasDestacadas ?? []).length ? incoming.filter((f) => casaProtegido(f, project.travasDestacadas)) : []);

/** Entre as que chegam na mesma entrega, a primeira que prende outra: `{ segura, porque }`. */
function heldInside(read, porId, ids, conferred) {
  const plan = { ...read.plan, porId, tasks: [...porId.values()] };
  const order = [...conferred.keys()];
  const sorted = ids.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  for (let i = 1; i < sorted.length; i++) {
    const state = { ...read.state, joined: new Map([[sorted[i - 1], { paths: [] }]]), conferred: new Set(), open: new Set() };
    if (databaseGate(plan, state).heldBy(sorted[i])?.segura === sorted[i - 1]) return { segura: sorted[i - 1], porque: "juntas-na-entrega" };
  }
  return null;
}

/**
 * Cada migration que entra com a task entrante que a criou, em qualquer tentativa: é o commit que cria
 * que o desfazer precisa alcançar, e quem só editou viaja junto. A que nenhuma criou é da task juntada
 * quando ela entra sozinha; entre várias, fica sem dona (`task: null`).
 */
function migrationsByTask({ repo, ciclo, plan, task, entering, marks, delivered, added }) {
  if (!added.length) return [];
  const owners = new Map();
  for (const [id] of entering)
    for (const file of changedBy(repo, taskCommits(repo, ciclo, plan, id, marks, delivered).commits, "A")) owners.set(file, id);
  const alone = entering.length > 1 ? null : task;
  return added.map((file) => ({ task: owners.get(file) ?? alone, path: file }));
}

function writeJoinedMark(repo, ciclo, { task, delivered, undo, touched, migrations = [] }) {
  return writeMark(repo, ciclo, `Conducao: ${task} juntada`, {
    trailers: {
      "Conducao-Task": task,
      "Conducao-Entrega": delivered,
      ...(undo ? { "Conducao-Desfaz": "sim" } : {}),
      ...(touched.length ? { "Conducao-Travas": touched.join(",") } : {}),
      ...(migrations.length ? { [MIGRATION_TRAILER]: formatTrailer(migrations) } : {}),
    },
  });
}

/** O comando do projeto que registra o presente do ciclo, sem credencial de produção; falha só avisa. */
function recordPresent(repo, project) {
  const command = project.juncao?.presente;
  if (!command) return;
  // Esta árvore tem `.env`: o comando só roda se o código que ele carrega é o do principal.
  const code = project.juncao.codigoDoPresente ?? [];
  const main = succeeds(repo, ["cat-file", "-e", "refs/remotes/origin/main^{commit}"]);
  const changed = main ? nulls(git(repo, ["diff", "--name-only", "--no-renames", "-z", "refs/remotes/origin/main", "HEAD"], { cru: true })) : null;
  if (!changed || changed.some((f) => casaProtegido(f, code))) {
    process.stderr.write("conducao: presente do ciclo não gravado pela junção: o código dele difere do principal, ou o principal não se lê\n");
    return;
  }
  const r = spawnSync("bash", ["-c", command], { cwd: repo, env: ambienteDoRamo(repo), encoding: "utf8", timeout: 90_000, killSignal: "SIGKILL" });
  if (r.status !== 0 || r.stderr) process.stderr.write(`conducao: presente do ciclo: ${String(r.stderr || `saída ${r.status}`).trim().split("\n").at(-1)}\n`);
}

/**
 * A recusa: a marca no ramo, a cópia juntada com ela (é por onde a condutora a vê) e nada da entrega.
 * O mesmo motivo duas vezes seguidas, sem junção da task entre elas, sai como pergunta.
 */
function refusal({ repo, ciclo, task, attempt, tip, delivered, code, key, detail, base }) {
  const history = lerMarcas(repo, "HEAD", ciclo).filter((m) => m.task === task && (m.tipo === "devolvida" || m.tipo === "juntada"));
  const last = history.at(-1);
  const flat = key.replace(/\s+/g, " ").trim();
  // A mesma entrega recusada de novo (a cópia não subiu e o join repetiu) não é segunda recusa.
  const same = last?.tipo === "devolvida" && last.chave === flat && last.trailers?.["Conducao-Entrega"] === delivered;
  const mark = same
    ? last.sha
    : writeMark(repo, ciclo, `Conducao: ${task} tentativa ${attempt} juncao recusada`, {
        body: detail,
        trailers: { "Conducao-Task": task, "Conducao-Tentativa": String(attempt), "Conducao-Entrega": delivered, "Conducao-Motivo-Chave": flat, ...(base.portoes ? { "Conducao-Portoes": base.portoes.join(",") } : {}) },
      });
  publishJoined(repo, ciclo, tip);
  const result = { ...base, tentativa: attempt, motivo: code, detalhe: detail, marca: mark };
  if (same || last?.tipo !== "devolvida" || last.chave !== flat) return { acao: "juncao-recusada", ...result };
  return perguntar({
    ...result,
    motivo: "juncao-repetida",
    recusa: code,
    detalhe: `a junção recusou ${task} duas vezes seguidas pelo mesmo motivo (${detail}): reabrir com o que o operador disser (registrar-falha --coberta recusada --motivo) ou tirar do plano`,
  });
}

// ── desfazer na linha ────────────────────────────────────────────────────────

/** As tasks conferidas na linha que dependem de `task`, direta ou indiretamente. */
function dependentsConferred(plan, conferred, task) {
  const set = new Set([task]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const id of conferred.keys())
      if (!set.has(id) && plan.porId.get(id)?.deps.some((d) => set.has(d))) {
        set.add(id);
        grew = true;
      }
  }
  return set;
}

/**
 * Reverte a task já conferida na linha desta árvore, com as que dependem dela, e grava a marca
 * `desfeita`, que a tira das feitas. Reversão que conflita leva junto, da mais nova para a mais
 * velha, as tasks conferidas depois, sem perguntar.
 */
export function undoDelivery({ repo, ciclo, task, motivo = null }) {
  if (!/^T\d{1,3}$/.test(task ?? "")) fail("uso", `undo-delivery exige T<k>, veio ${JSON.stringify(task ?? null)}`);
  exigirPosse({ repo, ciclo });
  if (isDirty(repo)) fail("arvore-suja", "a árvore da linha tem mudança não commitada ou mescla em aberto");
  const marks = lerMarcas(repo, "HEAD", ciclo);
  const { plano: plan } = planAt(repo, ciclo, "HEAD", marks);
  const conferred = activeConferred(marks);
  if (!conferred.has(task)) fail("sem-entrega", `${task} não está conferida nesta linha`);
  const order = [...conferred.keys()];
  const commitsOf = (ids) => {
    const all = new Set([...ids].flatMap((id) => everyAttemptCommit(repo, ciclo, plan, id, marks)));
    return lines(git(repo, ["rev-list", "--topo-order", "HEAD"])).filter((c) => all.has(c));
  };
  const revert = (commits) => {
    if (!commits.length) return true;
    const r = tentarGit(repo, [...NO_HOOKS, "revert", "--no-commit", "--no-edit", ...commits]);
    if (r.status === 0) return true;
    tentarGit(repo, ["revert", "--abort"]);
    return false;
  };

  let undone = dependentsConferred(plan, conferred, task);
  let commits = commitsOf(undone);
  if (!revert(commits)) {
    const first = Math.min(...[...undone].map((id) => order.indexOf(id)));
    undone = new Set([...undone, ...order.slice(first)]);
    commits = commitsOf(undone);
    if (!revert(commits)) fail("desfazimento-em-conflito", `a reversão de ${[...undone].join(", ")} conflita mesmo com as tasks posteriores da linha`);
  }
  const ids = [...undone].sort((a, b) => order.indexOf(b) - order.indexOf(a));
  if (!succeeds(repo, ["diff", "--cached", "--quiet"]))
    git(repo, [...NO_HOOKS, "commit", "-q", "--no-verify", "-m", `Desfaz ${ids.join(", ")} na linha de ${ciclo}`, "-m", commits.map((c) => `Reverte ${c}`).join("\n")]);
  tentarGit(repo, ["revert", "--quit"]);
  const attempts = ids.map((id) => writeUndone(repo, ciclo, marks, id, conferred.get(id), motivo));
  return comCopia(repo, ciclo, { acao: "desfeita", ciclo, task, tasks: ids, tentativas: attempts, revertidos: commits });
}

function writeUndone(repo, ciclo, marks, id, mark, motivo) {
  const attempt = attemptOf(marks, id, mark);
  const nonce = mark?.trailers?.["Conducao-Nonce"];
  writeMark(repo, ciclo, `Conducao: ${id} tentativa ${attempt} desfeita`, {
    body: motivo,
    trailers: { "Conducao-Task": id, "Conducao-Tentativa": String(attempt), ...(nonce ? { "Conducao-Nonce": nonce } : {}) },
  });
  return { task: id, tentativa: attempt };
}

// ── refazer a linha ──────────────────────────────────────────────────────────

/** As tentativas da fase com referência nesta máquina: `{ task, tentativa }`. */
function attemptsInFlight(repo, ciclo, tasks) {
  const re = new RegExp(`^refs/conducao-local/${ciclo}/(T\\d{1,3})/(\\d+)$`);
  return lines(git(repo, ["for-each-ref", "--format=%(refname)", `refs/conducao-local/${ciclo}/`]))
    .map((n) => re.exec(n))
    .filter((m) => m && tasks.has(m[1]))
    .map((m) => ({ task: m[1], tentativa: Number(m[2]) }));
}

/**
 * A recusa pela varredura: reverter deixaria o commit no histórico, então a linha volta à última
 * ponta limpa e a cópia dela é trocada no origin. As tasks que ficaram fora reabrem; as tentativas
 * em voo da fase se encerram, com a referência apagada, e reabrem da linha nova.
 */
export function rebuildLine({ repo, ciclo, phase }) {
  if (!PHASE_RE.test(phase ?? "")) fail("uso", `rebuild-line exige F<n>, veio ${JSON.stringify(phase ?? null)}`);
  if (linePhase(repo, ciclo) !== phase) fail("linha-de-outra-fase", `esta árvore não é a linha da ${phase}`);
  exigirPosse({ repo, ciclo });
  if (isDirty(repo)) fail("arvore-suja", "a árvore da linha tem mudança não commitada ou mescla em aberto");
  const head = git(repo, ["rev-parse", "HEAD"]);
  const source = [joinRef(ciclo), `refs/heads/ciclo-${ciclo}`].find((r) => git(repo, ["ls-remote", "origin", r], { rede: true }));
  if (!source) fail("junta-ausente", `o origin não tem a ponta juntada nem o ramo de ${ciclo}`);
  git(repo, ["fetch", "--no-tags", "--quiet", "origin", source], { rede: true });
  const joined = git(repo, ["rev-parse", "FETCH_HEAD"]);
  let clean = null;
  let previous = git(repo, ["merge-base", "HEAD", joined]);
  for (const c of lines(git(repo, ["rev-list", "--first-parent", "--reverse", `${previous}..HEAD`]))) {
    try {
      scanBeforePush({ repo, tips: [c], before: joined, have: [previous, joined], onlyHave: true });
    } catch (e) {
      if (!(e instanceof ErroPlano) || !e.found) throw e;
      clean = previous;
      break;
    }
    previous = c;
  }
  if (!clean) fail("linha-limpa", `a varredura não acha nada na linha da ${phase}: nada a refazer`);

  const marks = lerMarcas(repo, head, ciclo);
  const { plano: plan } = planAt(repo, ciclo, head, marks);
  const conferred = activeConferred(marks);
  const lost = [...conferred].filter(([, m]) => !isAncestor(repo, m.sha, clean) && !isAncestor(repo, m.sha, joined));
  const inPhase = new Set(plan.fases.find((f) => f.id === phase)?.tasks ?? []);
  const flying = attemptsInFlight(repo, ciclo, inPhase).filter((a) => !conferred.has(a.task));

  const ref = lineRef(ciclo, phase);
  const remote = git(repo, ["ls-remote", "origin", ref], { rede: true }).split("\t")[0] || "";
  scanBeforePush({ repo, tips: [clean], before: joined });
  // O origin antes da árvore: push que falha deixa a linha como estava, para repetir o verbo.
  git(repo, ["push", "--porcelain", `--force-with-lease=${ref}:${remote}`, "origin", `${clean}:${ref}`], { rede: true });
  git(repo, ["reset", "--quiet", "--keep", clean]);
  git(repo, ["update-ref", lineLocalRef(ciclo, phase), clean]);

  const reopened = lost.map(([id, m]) => writeUndone(repo, ciclo, marks, id, m, "linha refeita sem o commit que a varredura recusou"));
  const closed = [];
  const pending = [];
  for (const a of flying) {
    const failure = registrarFalha({ repo, ciclo, task: a.task, tentativa: a.tentativa, coberta: "sim", motivo: "linha refeita sem o commit que a varredura recusou" });
    // Sem a falha gravada (trazida por conferir, marca de outra classe), a referência fica: é a pergunta que decide.
    if ((failure.desfecho ?? failure.acao) !== "falha-registrada") {
      pending.push(failure);
      continue;
    }
    closed.push(a);
    for (const gone of [refs.tentativa(ciclo, a.task, a.tentativa), refs.aviso(ciclo, a.task, a.tentativa)])
      if (git(repo, ["ls-remote", "origin", gone], { rede: true })) git(repo, ["push", "--porcelain", "origin", `:${gone}`], { rede: true });
    tentarGit(repo, ["update-ref", "-d", refs.tentativaLocal(ciclo, a.task, a.tentativa)]);
  }
  return comCopia(repo, ciclo, { acao: "linha-refeita", ciclo, fase: phase, antes: head, limpa: clean, reabertas: reopened, encerradas: closed, ...(pending.length ? { semEncerrar: pending } : {}) });
}
