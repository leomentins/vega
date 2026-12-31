// destino: porta sempre
/**
 * rehearsal-round2.test.mjs — o que os revisores acharam na segunda rodada do ensaio (VEGA-38 T69):
 * desfazer pela metade, laço parado sem motivo, cópia que não sobe, juiz sem causa e sim sem prova
 * liberando publicação.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { exigirPerguntaDaPublicacao, opcoesDaPublicacao } from "../consentimento.mjs";
import { undoDelivery } from "../join.mjs";
import { nextMaestraStep, overwritesRows, readLoopState } from "../maestra-loop.mjs";
import { lerPlanoNoCommit } from "../ler-plano.mjs";
import { lerMarcas } from "../marcas.mjs";
import { MIGRATION_TRAILER } from "../migration-order.mjs";
import { linhaDaMaestra } from "../niveis.mjs";
import { lineRef, setLinePhase } from "../phase-line.mjs";
import { trailersDaRodada } from "../verbos.mjs";
import { BRANCH, CYCLE, Maestra, gitIn, world, write } from "./rehearsal-world.mjs";

// O gate de publicação é do projeto: fora da árvore dele (plugin exportado) o teste dele não roda.
const NAMES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../../hooks/lib/publicacao-nomes.mjs");

// ── desfazer ─────────────────────────────────────────────────────────────────

/** A linha da F1, onde as tentativas da T1 entram como a condutora as traz. */
function line(t, tasks = ["T1", "T2"]) {
  const w = world(t, { tasks });
  const dir = path.join(w.base, "line");
  w.g("worktree", "add", "-q", "--detach", dir, BRANCH);
  setLinePhase(dir, CYCLE, "F1");
  const g = gitIn(dir);
  const commit = (file, subject, text = "export {};\n") => {
    write(dir, file, text);
    g("add", "-A", "-f", "--", file);
    g("commit", "-q", "-m", subject);
    return g("rev-parse", "HEAD");
  };
  const mark = (subject, trailers) => g("commit", "-q", "--allow-empty", "-m", subject, "-m", Object.entries(trailers).map(([k, v]) => `${k}: ${v}`).join("\n"));
  /** Uma tentativa trazida: o commit dela e a faixa que o trazer copiou. */
  const brought = (file, subject = "ajuste sem o nome da task", text) => {
    const base = g("rev-parse", "HEAD");
    return { base, ate: commit(file, subject, text) };
  };
  const round = (attempt, r, task = "T1") => mark(`Conducao: ${task} tentativa ${attempt} rodada`, trailersDaRodada({ task, r: { ...r, ponta: r.ponta ?? "0".repeat(40), nonce: `n${attempt}` }, sessaoFilha: "-", rodada: "nao" }));
  const conferred = (attempt, r, task = "T1") => mark(`Conducao: ${task} conferida`, { "Conducao-Task": task, "Conducao-Base": r.base, "Conducao-Ate": r.ate, "Conducao-Tentativa": String(attempt) });
  /** A maestra junta a ponta da linha, entregue pela task `task`. */
  const join = (task) => {
    g("push", "-q", "origin", `HEAD:${lineRef(CYCLE, "F1")}`);
    const r = w.verb(w.repo, "join", task, "--sha", g("rev-parse", "HEAD"));
    assert.ok(r.json, r.stderr);
    return r.json;
  };
  const undo = () => undoDelivery({ repo: dir, ciclo: CYCLE, task: "T1", motivo: "recusada" });
  const has = (file) => existsSync(path.join(dir, file));
  return { w, dir, g, commit, mark, brought, round, conferred, join, undo, has };
}

test("desfazer tira o trecho de todas as rodadas da task", (t) => {
  const l = line(t);
  l.round(1, l.brought("src/first.mjs"));
  l.conferred(2, l.brought("src/second.mjs", `${CYCLE}-F1/T1 — segunda`));
  l.undo();
  assert.equal(l.has("src/second.mjs"), false);
  assert.equal(l.has("src/first.mjs"), false, "o código da rodada também sai");
});

test("sem tirar todo o código a task não conta como desfeita", (t) => {
  const l = line(t);
  l.commit("src/first.mjs", "ajuste sem o nome da task");
  // Marca antiga, sem a faixa, e a ponta da filha fora do ramo (cereja).
  l.mark("Conducao: T1 tentativa 1 rodada", { "Conducao-Task": "T1", "Conducao-Sha-Filha": "0".repeat(40), "Conducao-Nonce": "n1", "Conducao-Rodada": "nao" });
  l.conferred(2, l.brought("src/second.mjs", `${CYCLE}-F1/T1 — segunda`));
  const before = l.g("rev-parse", "HEAD");
  assert.throws(l.undo, (e) => e.codigo === "desfazimento-incompleto");
  assert.equal(l.g("rev-parse", "HEAD"), before);
  assert.ok(!lerMarcas(l.dir, "HEAD", CYCLE).some((m) => m.tipo === "desfeita"));
});

// ── a junção ─────────────────────────────────────────────────────────────────

const SQL = "db/migrations/20260101000001_t3.sql";

test("a junção lê todas as rodadas para saber de quem é o arquivo", (t) => {
  const l = line(t, ["T1", "T3"]);
  l.round(1, l.brought(SQL, undefined, "create table public.t3 (id int);\n"), "T3");
  l.conferred(2, l.brought("src/t3-notes.mjs"), "T3");
  l.conferred(1, l.brought("src/t1.mjs"));
  const joined = l.join("T1");
  assert.equal(joined.acao, "juntada", JSON.stringify(joined));
  assert.equal(l.w.g("log", "-1", `--format=%(trailers:key=${MIGRATION_TRAILER},valueonly)`), `T3:${SQL}`);
});

test("quem só editou a migration não vira a dona dela", (t) => {
  const l = line(t, ["T1", "T3"]);
  l.conferred(1, l.brought(SQL, undefined, "create table public.t3 (id int);\n"), "T3");
  l.round(1, l.brought(SQL, undefined, "create table public.t3 (id bigint);\n"));
  l.conferred(2, l.brought("src/t1.mjs"));
  const joined = l.join("T1");
  assert.equal(joined.acao, "juntada", JSON.stringify(joined));
  assert.equal(l.w.g("log", "-1", `--format=%(trailers:key=${MIGRATION_TRAILER},valueonly)`), `T3:${SQL}`);
});

test("a junção que caiu antes da marca grava a migration na task que a trouxe", (t) => {
  const l = line(t, ["T1", "T3"]);
  l.round(1, l.brought(SQL, undefined, "create table public.t3 (id int);\n"), "T3");
  l.conferred(2, l.brought("src/t3-notes.mjs"), "T3");
  l.conferred(1, l.brought("src/t1.mjs"));
  l.w.g("merge", "-q", "--no-ff", "--no-edit", l.g("rev-parse", "HEAD"));
  assert.equal(l.join("T1").acao, "ja-juntada");
  assert.equal(l.w.g("log", "-1", `--format=%(trailers:key=${MIGRATION_TRAILER},valueonly)`), `T3:${SQL}`);
});

test("dependência usada só em rodada anterior é medida", (t) => {
  const l = line(t);
  // Montado em partes: escrito inteiro, o exportador do plugin o lê como import deste teste.
  l.round(1, l.brought("src/t2.mjs", undefined, ["import", '"./t1.mjs";\n'].join(" ")), "T2");
  l.commit("src/t1.mjs", "ajuste sem o nome da task");
  l.conferred(2, l.brought("src/t2-notes.mjs"), "T2");
  const joined = l.join("T2");
  assert.deepEqual([joined.acao, joined.motivo, joined.origens], ["juncao-recusada", "dependencia-fora-do-ramo", ["T1"]], JSON.stringify(joined));
});

test("migration sem dona clara entre várias entrantes não cai na task entregue", (t) => {
  const l = line(t);
  l.conferred(1, l.brought("src/t1.mjs"));
  l.commit("db/migrations/20260101000009_solta.sql", "ajuste sem o nome da task", "create table public.solta (id int);\n");
  l.conferred(1, l.brought("src/t2.mjs"), "T2");
  const before = l.w.g("rev-parse", `${BRANCH}^{tree}`);
  const joined = l.join("T2");
  assert.deepEqual([joined.acao, joined.motivo, joined.arquivos], ["juncao-recusada", "migration-sem-dona", ["db/migrations/20260101000009_solta.sql"]], JSON.stringify(joined));
  assert.equal(l.w.g("rev-parse", `${BRANCH}^{tree}`), before, "nada da entrega entra");
  // Editar com o nome de uma task não a faz dona: o desfazer dela deixaria o SQL.
  l.commit("db/migrations/20260101000009_solta.sql", `${CYCLE}-F1/T1 — ajuste`, "create table public.solta (id bigint);\n");
  const again = l.join("T2");
  assert.deepEqual([again.motivo, again.recusa], ["juncao-repetida", "migration-sem-dona"], JSON.stringify(again));
});

test("recriada no nome da dona, a migration solta sai no desfazer dela", (t) => {
  const file = "db/migrations/20260101000009_solta.sql";
  const l = line(t);
  l.conferred(1, l.brought("src/t1.mjs"));
  l.commit(file, "ajuste sem o nome da task", "create table public.solta (id int);\n");
  l.conferred(1, l.brought("src/t2.mjs"), "T2");
  assert.equal(l.join("T2").motivo, "migration-sem-dona");
  // O remédio da recusa: apagar e recriar no nome da dona.
  l.g("rm", "-q", file);
  l.g("commit", "-q", "-m", "tira o arquivo sem dona");
  l.commit(file, `${CYCLE}-F1/T1 — a migration`, "create table public.solta (id int);\n");
  const redone = l.join("T2");
  assert.equal(redone.acao, "juntada", JSON.stringify(redone));
  assert.equal(l.w.g("log", "-1", `--format=%(trailers:key=${MIGRATION_TRAILER},valueonly)`), `T1:${file}`);
  l.undo();
  assert.equal(l.has(file), false);
});

// ── o laço ───────────────────────────────────────────────────────────────────

/** O ciclo com a task juntada no ramo, sem passar pelas condutoras. */
function joinedCycle(t, task, options = {}) {
  const w = world(t, { tasks: [task], ...options });
  const mark = (subject, ...trailers) => w.g("commit", "-q", "--allow-empty", "-m", subject, "-m", trailers.join("\n"));
  mark(`Conducao: ${task} conferida`, `Conducao-Task: ${task}`, "Conducao-Verificacao: verde", "Conducao-Publicacao: pendente");
  mark(`Conducao: ${task} juntada`, `Conducao-Task: ${task}`, `Conducao-Entrega: ${w.g("rev-parse", "HEAD")}`);
  w.g("push", "-q", "origin", BRANCH);
  const cache = process.env.XDG_CACHE_HOME;
  process.env.XDG_CACHE_HOME = w.env.XDG_CACHE_HOME;
  t.after(() => (cache === undefined ? delete process.env.XDG_CACHE_HOME : (process.env.XDG_CACHE_HOME = cache)));
  /** O CI com um run verde em `sha`. */
  const gh = (sha) => (_, args) =>
    JSON.stringify(args[1] === "list" ? [{ databaseId: 1, headSha: sha, status: "completed", conclusion: "success", attempt: 1, createdAt: "2026-12-01T00:00:00Z" }] : { jobs: [{ name: "ci / type-check-and-build", conclusion: "success" }] });
  const state = (green = w.g("rev-parse", "HEAD")) => readLoopState({ repo: w.repo, ciclo: CYCLE, gh: gh(green) });
  return { w, mark, state };
}

test("ciclo juntado com ponta sem verde abre rodada", async (t) => {
  const { w, mark, state } = joinedCycle(t, "T1");
  const green = w.g("rev-parse", "HEAD");
  mark("Conducao: F1 sessao encerrada", "Conducao-Encerrada: F1");
  const step = nextMaestraStep(await state(green));
  assert.equal(step.acao, "abrir-rodada", JSON.stringify(step));
});

test("cópia juntada que não subiu sobe de novo", async (t) => {
  const { w, state } = joinedCycle(t, "T1");
  const before = w.originRef(`refs/conducao-junta/${CYCLE}`);
  const hook = path.join(w.origin, "hooks", "pre-receive");
  mkdirSync(path.dirname(hook), { recursive: true });
  writeFileSync(hook, `#!/bin/sh\nwhile read old new ref; do case "$ref" in refs/conducao-junta/*) exit 1;; esac; done\n`);
  chmodSync(hook, 0o755);
  const failed = await state();
  assert.match(failed.copyFailure ?? "", /não subiu/);
  failed.sent.add("condutora:fechamento");
  const step = nextMaestraStep(failed);
  assert.deepEqual([step.acao, step.motivos?.[0]?.motivo], ["esperar", "copia-juntada-nao-subiu"], JSON.stringify(step));
  assert.equal(w.originRef(`refs/conducao-junta/${CYCLE}`), before);
  rmSync(hook);
  assert.equal((await state()).copyFailure, null);
  assert.equal(w.originRef(`refs/conducao-junta/${CYCLE}`), w.g("rev-parse", "HEAD"));
});

test("a causa da publicação ilegível aparece", async (t) => {
  const { state } = joinedCycle(t, "T3", { files: { "tools/destructive.mjs": 'throw new Error("juiz-quebrado-de-proposito");\n' } });
  const read = await state();
  assert.match(read.pending?.erro ?? "", /tools\/destructive\.mjs: juiz-quebrado-de-proposito/);
});

// ── sim sem prova ────────────────────────────────────────────────────────────

const ID = "p-0123456789abcdef";

test("sim repassado sem prova não libera o que apaga", { skip: !existsSync(NAMES) }, async () => {
  const { releaseByName } = await import(pathToFileURL(NAMES).href);
  const dir = pastaTemporaria("t69-nomes-");
  const g = (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  g("init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "t"], ["user.email", "t@t"], ["commit.gpgsign", "false"]]) g("config", k, v);
  g("commit", "-q", "--allow-empty", "-m", "base");
  g("checkout", "-qb", "ciclo-X-1");
  const sim = "Sim, pode conduzir o ciclo";
  g("commit", "-q", "--allow-empty", "-m", "Conducao: F1 autorizada", "-m", sim, "-m", `Conducao-Plano: abc\nConducao-Ciclo: sim\nConducao-Pergunta: ${ID}\nConducao-Some: ["drop table public.velha"]`);
  const main = g("rev-parse", "main");
  const ask = (origem) =>
    releaseByName({
      arvore: dir,
      pending: [{ file: "1_x.sql", sql: "drop table public.velha;" }],
      ghFn: (args) => ({ ok: true, saida: args[1].includes("/contents/") ? 'export const RELEASE_BY_NAME = "on";' : main }),
      questionFn: async () => ({
        origem,
        vista: true,
        abertura: {
          pergunta_id: ID,
          ciclo: "X-1",
          ponteiro: "autorizar-ciclo:F1",
          itens: [{ numero: 1, recomendada: "a", contexto: "Some do banco — F1: `drop table public.velha`", opcoes: [{ letra: "a", texto: sim }, { letra: "b", texto: "Não" }] }],
        },
        escolhas: [{ letra: "a", numero: 1 }],
      }),
      deployFn: async () => ({ erro: "vercel fora do ensaio" }),
      usesFn: async () => ({ uses: [], missing: [] }),
    });
  const relayed = await ask("repasse-hub");
  assert.equal(relayed.libera, false);
  assert.match(relayed.motivo, /^nomes: .*sem resposta do operador \(repasse-hub, repasse sem prova\)/);
  // Com prova os nomes passam: o que segura é a conferência seguinte.
  assert.match((await ask("digitado")).motivo, /^no ar:/);
});

test("sim repassado sem prova não vale como sim próprio da publicação", () => {
  const task = { id: "T1", publicacao: ["db push"], publicacaoDeclarada: "db push (aditiva)" };
  const options = opcoesDaPublicacao("X-1", task);
  const registry = (origem, letra) => ({
    perguntaDoAutorizar: () => ({
      origem,
      abertura: { pergunta_id: ID, ciclo: "X-1", ponteiro: "publicacao:X-1", carimbo: "2026-12-01T00:00:00Z", itens: [{ numero: 1, opcoes: options }] },
      escolhas: [{ letra, numero: 1 }],
    }),
  });
  const check = (origem, letra) => exigirPerguntaDaPublicacao({ perguntas: registry(origem, letra), pergunta_id: ID, ciclo: "X-1", t: task });
  for (const letra of ["a", "b"]) {
    assert.throws(() => check("repasse-hub", letra), (e) => e.codigo === "origem-sem-prova");
    for (const origem of ["digitado", "digitado-no-hub-conferido"]) assert.equal(check(origem, letra).origem, origem);
  }
});

test("SQL que regrava linhas não conta como só acréscimo", () => {
  for (const sql of [
    "insert into public.a (id) values (1) on conflict (id) do update set x = 1;",
    "merge into public.a using public.b on a.id = b.id when matched then delete;",
    "update /* /* nota */ aqui */ public.a set x = 1;",
    "update -- nota\n public.a set x = 1;",
    'update public.a as "linha a" set x = 1;',
    'update "public"."a" "l" set x = 1;',
    "insert into t values (1, 'a--b') on conflict (id) do update set x = 1;",
    "/* -- nota */ update public.t set a = 1;",
    "update public.t /* ajuste -- lote 2 */ set a = null;",
    "select '/*'; update t set a = 1; select '*/';",
    "update public.repasse_competência set a = 1;",
    "do $$ begin execute format('update %I.%I set a = 1', 'public', 't'); end $$;",
  ])
    assert.equal(overwritesRows(sql), true, sql);
  for (const sql of ["alter table public.a add column x int;", "insert into public.a values (1) on conflict do nothing;", "-- update public.a set x = 1\nselect 1;"])
    assert.equal(overwritesRows(sql), false, sql);
});

// ── as falhas do ensaio com sessões ──────────────────────────────────────────

test("o fechamento espera as condutoras das fases encerrarem", async (t) => {
  const { w, state } = joinedCycle(t, "T1");
  const read = await state();
  /** O passo com estas condutoras, já sem os avisos que acordam quem está vivo. */
  const step = (conductors) => {
    const s = { ...read, conductors, sent: new Set() };
    let a = nextMaestraStep(s);
    for (; a.acao === "mensagem"; a = nextMaestraStep(s)) s.sent.add(a.chave);
    return a;
  };
  const alive = step([{ fase: "F1", sessao: "s-F1" }]);
  const wait = alive.motivos?.find((m) => m.motivo === "aguardando-encerrar");
  assert.deepEqual([alive.acao, wait?.fases], ["esperar", ["F1"]], JSON.stringify(alive));
  // A que morreu entra como encerrada, e não trava.
  const dead = step([{ fase: "F1", sessao: "s-F1", encerrada: true }]);
  assert.deepEqual([dead.acao, dead.fase], ["criar-condutora", "fechamento"], JSON.stringify(dead));
  // A marca de encerrada na linha vale sem a sessão precisar lembrar.
  const dir = path.join(w.base, "closed");
  w.g("worktree", "add", "-q", "--detach", dir, BRANCH);
  const g = gitIn(dir);
  g("commit", "-q", "--allow-empty", "-m", "Conducao: F1 sessao encerrada", "-m", "Conducao-Encerrada: F1");
  g("push", "-q", "origin", `HEAD:${lineRef(CYCLE, "F1")}`);
  assert.deepEqual([...(await state()).closedPhases], ["F1"]);
});

test("a condutora criada pelo laço leva o nonce do pedido", async (t) => {
  const w = world(t, { tasks: ["T1"] });
  const created = await new Maestra(w).next();
  assert.equal(created.acao, "criar-condutora", JSON.stringify(created));
  assert.match(created.nonce ?? "", /^[0-9a-f]{16}$/);
  assert.ok(created.texto.includes(`nonce \`${created.nonce}\``), created.texto);
  const served = w.ok(w.repo, "servido", "--sessao", "s-F1", "--nonce", created.nonce, "--modelo", created.modelo ?? "opus");
  assert.doesNotMatch(served.aviso ?? "", /sem ação|sem pedido|no log/, JSON.stringify(served));
});

test("o texto da condutora do modo novo não se contradiz sobre o ramo", async (t) => {
  const w = world(t, { tasks: ["T1"] });
  const { texto } = await new Maestra(w).next();
  assert.doesNotMatch(texto, /o ramo do ciclo abre nela/);
  assert.match(texto, /linha da fase/);
  // A do fechamento toma o ramo e a posse: a linha da maestra não diz o contrário.
  const closing = linhaDaMaestra("s-maestra", { newMode: true, closing: true });
  assert.doesNotMatch(closing, /grava só na linha da fase|O ramo, a posse/);
  assert.match(closing, /MESCLAR/);
});

test("com a pergunta do sim do ciclo aberta a outra fase não abre outra", async (t) => {
  const w = world(t, { tasks: ["T1", "T2"], authorize: false });
  const f1 = w.conductor("F1");
  const f2 = w.conductor("F2");
  const asked = (a) => [a.acao, a.motivo];
  assert.deepEqual(asked(f1.next()), ["perguntar", "autorizar-ciclo"]);
  const waiting = f2.next();
  assert.deepEqual([...asked(waiting), waiting.pedidoPor], ["esperar", "sim-do-ciclo-pendente", "F1"], JSON.stringify(waiting));
  // O pedido no origin não leva arquivo nem commit da linha.
  const claim = w.originRef(`refs/conducao-brief/${CYCLE}/sim-do-ciclo`);
  assert.equal(gitIn(w.origin)("log", "-1", "--format=%T %P", claim).trim(), "4b825dc642cb6eb9a060e54bf8d69288fbee4904");
  // Quem abriu segue perguntando.
  assert.deepEqual(asked(f1.next()), ["perguntar", "autorizar-ciclo"]);
  w.ok(f1.dir, "autorizar-ciclo", "F1", "--sim", "sim, pode tocar o ciclo", "--pergunta", "p-00000000000000a1", "--maestra", "s-maestra");
  // A maestra acorda a que esperava.
  const maestra = new Maestra(w);
  maestra.conductors.push({ fase: "F1", sessao: "s-F1" }, { fase: "F2", sessao: "s-F2" });
  const woke = await maestra.next();
  assert.deepEqual([woke.acao, woke.fase, woke.mensagem?.startsWith("SIM DO CICLO")], ["mensagem", "F2", true], JSON.stringify(woke));
  const after = f2.next();
  assert.equal(after.acao, "herdar-autorizacao", JSON.stringify(after));
});

test("o ok de uma versão anterior não dá por publicado o conserto que veio depois", async (t) => {
  const { w, mark } = joinedCycle(t, "T3");
  const old = w.g("rev-parse", "HEAD");
  const conferred = (publication) => mark("Conducao: T3 conferida", "Conducao-Task: T3", "Conducao-Verificacao: verde", `Conducao-Publicacao: ${publication}`);
  const read = (commit) => {
    const plan = lerPlanoNoCommit(w.repo, "HEAD", CYCLE).plano.porId.get("T3");
    const resultados = plan.publicacao.map((v) => ({ chave: `publicar:T3:${v}:${commit}`, resultado: "ok", commit }));
    return readLoopState({ repo: w.repo, ciclo: CYCLE, gh: () => "[]", entry: { resultados } });
  };
  assert.ok(lerPlanoNoCommit(w.repo, "HEAD", CYCLE).plano.porId.get("T3").publicacao.length, "a T3 publica");
  conferred("feita");
  assert.equal((await read(old)).unrecorded.has("T3"), false, "a versão que foi ao ar conta");
  conferred("pendente");
  const fix = w.g("rev-parse", "HEAD");
  conferred("feita");
  const state = await read(old);
  assert.equal(state.unrecorded.has("T3"), true, "o conserto ainda não foi ao ar");
  assert.deepEqual(state.pendingOf.get("T3"), [fix]);
  // A resposta à pergunta destrava, na chave que ela nomeia, mesmo sem dizer o commit.
  const ask = nextMaestraStep({ ...state, sent: new Set() });
  const answer = async (chave) => readLoopState({ repo: w.repo, ciclo: CYCLE, gh: () => "[]", entry: { resultados: [{ chave, resultado: "ok" }] } });
  const verb = lerPlanoNoCommit(w.repo, "HEAD", CYCLE).plano.porId.get("T3").publicacao[0];
  const named = `publicar:T3:${verb}:conferida:${fix.slice(0, 8)}`;
  assert.ok(JSON.stringify(ask).includes(named), JSON.stringify(ask));
  // Sem commit, a chave comum não diz qual versão foi ao ar.
  assert.equal((await answer(`publicar:T3:${verb}:solta`)).unrecorded.has("T3"), true);
  assert.equal((await answer(named)).unrecorded.has("T3"), false);
});
