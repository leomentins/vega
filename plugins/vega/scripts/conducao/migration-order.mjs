/**
 * migration-order.mjs — a mudança de banco é recurso único do ciclo (VEGA-38 T25, D-VEGA38-6): duas
 * tasks com migration não abrem nem entram juntas, em qualquer fase. Só no modo novo do ciclo.
 *
 * O recurso se solta quando uma rodada verde contém a migration e, se a task publica na condução,
 * depois de publicada. Desfeita, fora do plano ou com a publicação recusada, só depois de o arquivo
 * sair da ponta do ramo. A ordem é a do plano entre as prontas, igual em toda linha.
 *
 * `databaseGate` e `lowerNumber` são puros; `readDatabaseState` lê o git.
 * Chamadores: `regras.mjs` (abertura, pergunta), `join.mjs` (junção), `conducao.mjs` (o estado).
 */
import path from "node:path";

import { git, tentarGit } from "./git-exec.mjs";
import { PUBLICACAO_DECLARADA, casaProtegido, publicaNaConducao } from "./ler-plano.mjs";
import { lerMarcas } from "./marcas.mjs";

export const WAIT_REASON = "ordem-do-banco";
export const MIGRATION_TRAILER = "Conducao-Migration";

const lines = (s) => String(s ?? "").split("\n").filter(Boolean);
const nulls = (s) => String(s ?? "").split("\0").filter(Boolean);

/** `Conducao-Migration: T1:<caminho>,T2:<caminho>` → `[{ task, path }]`. */
export function parseTrailer(value) {
  return String(value ?? "")
    .split(",")
    .map((s) => /^(T\d{1,3}):(.+)$/.exec(s.trim()))
    .filter(Boolean)
    .map(([, task, file]) => ({ task, path: file }));
}

export const formatTrailer = (entries) => entries.map((e) => `${e.task}:${e.path}`).join(",");

// ── a ordem ──────────────────────────────────────────────────────────────────

/** A task que publica o grupo desta (`publicacaoEmOutraTask`), ou ela mesma quando é a que publica por outras. */
function publisherOf(plan, task) {
  const t = plan.porId.get(task);
  if (!t?.publicacaoEmOutraTask) return null;
  const cited = [...t.publicacaoEmOutraTask.matchAll(/\bT\d{1,3}\b/g)].map((m) => m[0]).filter((id) => plan.porId.get(id)?.publicacao.length);
  return cited.find((id) => publicaNaConducao(plan.porId.get(id))) ?? cited[0] ?? null;
}

/** O grupo de `publisher`: as tasks com migration que ela publica, e ela. */
function inGroup(plan, task, publisher) {
  return task === publisher || publisherOf(plan, task) === publisher;
}

/** Todas as tasks de que `task` depende, direta ou indiretamente. */
function ancestors(plan, task) {
  const seen = new Set();
  const queue = [...(plan.porId.get(task)?.deps ?? [])];
  while (queue.length) {
    const id = queue.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    queue.push(...(plan.porId.get(id)?.deps ?? []));
  }
  return seen;
}

const planTasks = (plan) => plan.tasks ?? [...plan.porId.values()];

/** O publicador do grupo a que a task pertence: o dela, ou ela mesma quando outras publicam por ela. */
function groupOf(plan, task) {
  return publisherOf(plan, task) ?? (planTasks(plan).some((t) => t.migracao && publisherOf(plan, t.id) === task) ? task : null);
}

/** Ordens que o plano pede e não existem: `[{ task, detalhe }]`, ditas na abertura. */
export function planErrors(plan) {
  const out = [];
  const tasks = planTasks(plan);
  for (const t of tasks) {
    if (publicaNaConducao(t)) {
      const closing = [...ancestors(plan, t.id)].find((d) => plan.porId.get(d)?.migracao && plan.porId.get(d).publicacaoNoFechamento);
      if (closing) out.push({ task: t.id, detalhe: `${t.id} publica durante a condução e depende da ${closing}, cuja migration só publica no fechamento` });
    }
    const publisher = t.migracao ? groupOf(plan, t.id) : null;
    if (!publisher) continue;
    for (const d of ancestors(plan, publisher)) {
      if (!plan.porId.get(d)?.migracao || inGroup(plan, d, publisher)) continue;
      const member = [...ancestors(plan, d)].find((a) => plan.porId.get(a)?.migracao && inGroup(plan, a, publisher));
      if (member && !out.some((e) => e.task === publisher))
        out.push({ task: publisher, detalhe: `${publisher} depende da migration da ${d}, que depende da ${member}, do grupo que ${publisher} publica: não há ordem` });
    }
  }
  return out;
}

/**
 * O estado vazio do recurso. `open` é a task com tentativa que nada encerrou (em voo, trazida, em
 * rodada ou recusada); `joined`, `Map task → { paths, at }` do que está na ponta do ramo, na ordem em
 * que entrou; `waived`, a publicação dispensada na conferência; `undone`, a desfeita cujo arquivo
 * ainda está na ponta; `done`, todas as conferidas que a leitura viu, de banco ou não.
 */
export const emptyState = () => ({ open: new Set(), conferred: new Set(), joined: new Map(), green: new Set(), published: new Set(), waived: new Set(), awaiting: new Set(), refused: new Set(), declined: new Set(), undone: new Set(), done: new Set() });

/** A publicação da task já se resolveu: saiu, ou o operador a dispensou. */
const settled = (state, id) => state.published.has(id) || state.waived.has(id);

/** A publicação da task leva o banco: o `db push`, ou a declarada sem verbo. */
const carriesDatabase = (t) => Boolean(t?.publicacao.some((v) => v === PUBLICACAO_DECLARADA || /\bdb push\b/.test(v)));

/** Por que `holder` ainda segura o recurso diante de `candidate`, ou `null` quando já o soltou. */
function holds(plan, state, holder, candidate) {
  if (state.refused.has(holder)) return "publicacao-recusada";
  if (state.undone.has(holder)) return "desfazimento-pendente";
  const t = plan.porId.get(holder);
  if (!t) return "fora-do-plano-sem-desfazimento";
  if (!state.green.has(holder)) return state.conferred.has(holder) || state.joined.has(holder) ? "rodada-verde-pendente" : "em-curso";
  if (publicaNaConducao(t) && !settled(state, holder)) return "publicacao-pendente";
  const publisher = publisherOf(plan, holder);
  if (publisher && publicaNaConducao(plan.porId.get(publisher)) && !inGroup(plan, candidate, publisher) && !settled(state, publisher)) return "publicacao-pendente";
  return null;
}

/** A migration da task pode abrir agora, pela posição dela no plano? (sem olhar quem segura o recurso) */
function eligible(plan, state, id, { done, skip }) {
  const t = plan.porId.get(id);
  if (!t?.migracao || done.has(id) || state.open.has(id) || state.conferred.has(id) || state.joined.has(id) || skip.has(id) || state.refused.has(id)) return false;
  // Dependente de publicação pendente não abre, então não toma a vez de quem pode abrir.
  if (!t.deps.every((d) => done.has(d) && (!state.awaiting?.has(d) || settled(state, d)))) return false;
  // A do fechamento vai para o fim: nada que publica na condução pode estar faltando.
  // Vale também para o grupo que uma task do fechamento publica.
  const closing = t.publicacaoNoFechamento || plan.porId.get(publisherOf(plan, id))?.publicacaoNoFechamento;
  if (closing && planTasks(plan).some((x) => publicaNaConducao(x) && !settled(state, x.id))) return false;
  const publisher = groupOf(plan, id);
  if (!publisher) return true;
  // A que publica o grupo entra por último; e migration de fora de que ela depende vem antes do grupo.
  if (id === publisher && planTasks(plan).some((x) => x.id !== id && x.migracao && publisherOf(plan, x.id) === id && !state.green.has(x.id))) return false;
  // A de fora que publica na condução tem de ter publicado; a que não publica basta estar verde.
  return [...ancestors(plan, publisher)].every(
    (d) => !plan.porId.get(d)?.migracao || inGroup(plan, d, publisher) || (publicaNaConducao(plan.porId.get(d)) ? settled(state, d) : state.green.has(d)),
  );
}

/**
 * `heldBy(task)`: `null` quando a task pode abrir, ou `{ task, segura, porque }`. `done` são as
 * conferidas que a linha vê; `skip`, as paradas numa pergunta, que não prendem as outras.
 */
export function databaseGate(plan, state, { done = state.conferred, skip = new Set() } = {}) {
  const started = [...new Set([...state.joined.keys(), ...state.conferred, ...state.open, ...state.refused])];
  // A que o operador recusou publicar vai para o fim da vez: só a tem quando nenhuma outra está elegível.
  const first = () => {
    const open = planTasks(plan).filter((t) => eligible(plan, state, t.id, { done, skip }));
    return (open.find((t) => !state.declined?.has(t.id)) ?? open[0])?.id ?? null;
  };
  return {
    heldBy(id) {
      const t = plan.porId.get(id);
      if (!t?.migracao) return null;
      for (const holder of started) {
        if (holder === id) continue;
        const porque = holds(plan, state, holder, id);
        if (porque) return { task: id, segura: holder, porque };
      }
      // A que já começou reabre sem disputar a vez.
      if (started.includes(id)) return null;
      const next = first();
      return next === id ? null : { task: id, segura: next, porque: next ? "vez-na-ordem-do-plano" : "fora-da-ordem" };
    },
  };
}

/**
 * Migrations juntadas sem publicação do banco declarada, que a próxima publicação levaria junto: as
 * que nenhuma publicação do banco entrou depois no ramo (o `db push` aplica tudo o que está na árvore).
 */
export function undeclaredPending(plan, state) {
  let pending = [];
  for (const [id, { paths, at }] of state.joined) {
    const t = plan.porId.get(id);
    // Dispensada conta como não declarada: o operador disse que ela não publica.
    const dismissed = t && publicaNaConducao(t) && state.waived.has(id) && !state.published.has(id);
    if (t && (!carriesDatabase(t) || dismissed)) pending.push({ task: id, paths, at });
    else if (state.published.has(id)) pending = [];
  }
  return pending;
}

// ── o número ─────────────────────────────────────────────────────────────────

function numbered(file) {
  const m = /^(\d+)_[^/]*\.sql$/.exec(path.posix.basename(file));
  return m ? { dir: path.posix.dirname(file), number: m[1] } : null;
}

const greater = (a, b) => (a.length !== b.length ? a.length > b.length : a > b);

/** A primeira de `incoming` cujo número não é maior que o da última de `joined` na mesma pasta. */
export function lowerNumber(incoming, joined) {
  const last = new Map();
  for (const file of joined) {
    const n = numbered(file);
    if (n && (!last.has(n.dir) || greater(n.number, last.get(n.dir).number))) last.set(n.dir, { ...n, file });
  }
  for (const file of incoming) {
    const n = numbered(file);
    const top = n && last.get(n.dir);
    if (top && !greater(n.number, top.number)) return { path: file, ultima: top.file };
  }
  return null;
}

/** Os arquivos de migration que `head` acrescenta sobre `base` e a `main` não traz iguais. */
export function addedMigrations(repo, base, head, globs) {
  const added = nulls(git(repo, ["diff", "--name-only", "--no-renames", "--diff-filter=A", "-z", base, head], { cru: true })).filter((f) => casaProtegido(f, globs ?? []));
  const blob = (rev, file) => {
    const r = tentarGit(repo, ["rev-parse", "-q", "--verify", `${rev}:${file}`]);
    return r.status === 0 ? r.saida : null;
  };
  return added.filter((f) => blob("refs/remotes/origin/main", f) !== blob(head, f));
}

// ── o estado, do git ─────────────────────────────────────────────────────────

/** As pontas das linhas das fases no origin: o que as outras já fizeram e ainda não entrou no ramo. */
function lineTips(repo, ciclo) {
  // Por processo: dois `proximo` no mesmo clone não apagam a leitura um do outro.
  const prefix = `refs/conducao-busca/${ciclo}/banco-${process.pid}/`;
  git(repo, ["fetch", "--no-tags", "--quiet", "origin", `+refs/conducao-linha/${ciclo}/*:${prefix}*`], { rede: true });
  return lines(git(repo, ["for-each-ref", "--format=%(refname) %(objectname)", prefix])).map((l) => {
    const [name, sha] = l.split(" ");
    tentarGit(repo, ["update-ref", "-d", name]);
    return sha;
  });
}

/** Os commits de task do ciclo nas pontas `tips`, fora o que a `main` já tem: `[{ task, sha }]`. */
function taskCommitsOn(repo, ciclo, tips) {
  const subject = new RegExp(`^([0-9a-f]{40}) ${ciclo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-F\\d{1,2}/(T\\d{1,3})\\b`);
  const main = tentarGit(repo, ["rev-parse", "-q", "--verify", "refs/remotes/origin/main^{commit}"]).status === 0;
  return lines(git(repo, ["log", "--no-merges", "--format=%H %s", ...tips, ...(main ? ["^refs/remotes/origin/main"] : [])]))
    .map((l) => subject.exec(l))
    .filter(Boolean)
    .map((m) => ({ sha: m[1], task: m[2] }));
}

const DECIDED = new Set(["conferida", "falhou", "revertida", "rodada", "carimbo", "desfeita"]);

/** As tasks com tentativa no origin que nenhuma marca decidiu. */
function openAttempts(repo, ciclo, marks) {
  const decided = new Set(marks.filter((m) => DECIDED.has(m.tipo)).map((m) => `${m.task}/${m.tentativa ?? Number(m.trailers?.["Conducao-Tentativa"] ?? 1)}`));
  const refs = lines(git(repo, ["ls-remote", "origin", `refs/conducao/${ciclo}/*`], { rede: true }));
  return new Set(
    refs
      .map((l) => /\/(T\d{1,3})\/(\d+)$/.exec(l))
      .filter((m) => m && !decided.has(`${m[1]}/${m[2]}`))
      .map((m) => m[1]),
  );
}

/**
 * O estado do recurso visto de `tip`. `green` é o sha da rodada verde. Com `remote`, soma as linhas e
 * as tentativas do origin (a abertura); sem ele, só o que o ramo já tem (a junção). O que uma marca
 * encerra se decide pela ancestralidade, porque as linhas não têm ordem entre si. Devolve
 * `{ state, plan }`: o plano marca como de banco também a task cuja migration só o diff mostrou.
 */
export function readDatabaseState({ repo, ciclo, plan, tip = "HEAD", green = null, remote = false }) {
  const own = lerMarcas(repo, tip, ciclo);
  const tips = remote ? lineTips(repo, ciclo) : [];
  const marks = [...new Map([...own, ...tips.flatMap((t) => lerMarcas(repo, t, ciclo))].map((m) => [m.sha, m])).values()];
  const isAncestor = (a, b) => tentarGit(repo, ["merge-base", "--is-ancestor", a, b]).status === 0;
  const byTask = new Map();
  for (const m of marks) if (m.task) byTask.set(m.task, [...(byTask.get(m.task) ?? []), m]);
  /** A marca segue valendo: nenhuma dos tipos `types` veio depois dela. */
  const current = (m, types) => !byTask.get(m.task).some((x) => types.includes(x.tipo) && x.sha !== m.sha && isAncestor(m.sha, x.sha));
  const state = emptyState();

  const detected = new Map();
  // A entrega de desfazimento também pode trazer migration; a que ela tirou sai pelo `inTip`.
  for (const m of own.filter((x) => x.tipo === "juntada")) {
    const at = git(repo, ["show", "-s", "--format=%cI", m.sha]);
    for (const e of parseTrailer(m.trailers?.["Conducao-Migration"])) {
      const entry = detected.get(e.task) ?? { paths: new Set(), at, sha: m.sha };
      entry.paths.add(e.path);
      // A data e o sha são os da junção mais recente.
      detected.set(e.task, { ...entry, at, sha: m.sha });
    }
  }
  const porId = new Map([...plan.porId].map(([id, t]) => [id, detected.has(id) ? { ...t, migracao: true } : t]));
  const effective = { ...plan, porId, tasks: planTasks(plan).map((t) => porId.get(t.id)) };
  const database = (id) => detected.has(id) || Boolean(porId.get(id)?.migracao);
  // Só conta como juntada a que ainda está na ponta: a que saiu não segura nem pesa no número.
  const inTip = (file) => tentarGit(repo, ["cat-file", "-e", `${tip}:${file}`]).status === 0;
  for (const [id, { paths, at }] of detected) {
    const left = [...paths].filter(inTip);
    if (left.length) state.joined.set(id, { paths: left, at });
  }

  const conferred = new Map();
  for (const m of marks.filter((x) => x.tipo === "conferida" && current(x, ["desfeita"]))) {
    state.done.add(m.task);
    const publication = m.trailers?.["Conducao-Publicacao"];
    if (publication === "feita") state.published.add(m.task);
    else if (publication === "nao-se-aplica") state.waived.add(m.task);
    else if (publication === "pendente") state.awaiting.add(m.task);
    if (database(m.task)) conferred.set(m.task, m);
  }
  for (const id of conferred.keys()) state.conferred.add(id);

  // Tentativa que nada encerrou: em voo, trazida, em rodada ou recusada, a migration pode estar na linha.
  const ended = (m) => byTask.get(m.task).some((x) => ["falhou", "revertida", "desfeita"].includes(x.tipo) && (x.tentativa === m.tentativa || isAncestor(m.sha, x.sha)));
  for (const m of marks) if (m.tipo === "marcador" && database(m.task) && !state.conferred.has(m.task) && !ended(m)) state.open.add(m.task);
  // Trazida por cherry-pick, o marcador não entra na linha e a referência já se apagou: vale o commit da task.
  for (const c of taskCommitsOn(repo, ciclo, [tip, ...tips])) {
    if (!database(c.task) || state.conferred.has(c.task)) continue;
    const over = (byTask.get(c.task) ?? []).some((x) => ["revertida", "desfeita"].includes(x.tipo) && isAncestor(c.sha, x.sha));
    if (!over) state.open.add(c.task);
  }
  if (remote) for (const id of openAttempts(repo, ciclo, marks)) if (database(id) && !state.conferred.has(id)) state.open.add(id);

  for (const m of marks) {
    if (m.tipo === "recusada" && database(m.task) && current(m, ["conferida", "desfeita", "revertida"])) state.refused.add(m.task);
    if (m.tipo === "recusada" && database(m.task) && current(m, ["conferida"])) state.declined.add(m.task);
    if (m.tipo === "desfeita" && state.joined.has(m.task) && current(m, ["conferida"])) state.undone.add(m.task);
  }

  if (green) {
    for (const [id, mark] of conferred) if (isAncestor(mark.sha, green)) state.green.add(id);
    // O que entrou e nenhuma conferência visível aponta vale pela marca da junção.
    for (const [id, { sha }] of detected) if (state.joined.has(id) && !conferred.has(id) && !state.open.has(id) && isAncestor(sha, green)) state.green.add(id);
  }
  return { state, plan: effective };
}
