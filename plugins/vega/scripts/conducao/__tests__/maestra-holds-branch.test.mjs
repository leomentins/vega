// destino: porta sempre
/**
 * maestra-holds-branch.test.mjs — no modo novo o ramo e a posse ficam com a maestra (VEGA-38 T23).
 *
 * Repositório com origin bare em pasta temporária, árvores de verdade (a identidade da posse sai
 * delas) e uma tabela de lanes em memória no lugar do banco do harness: nenhum teste toca o banco.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { maestra, textoDaProximaSessao, textoDoFechamento } from "../conducao.mjs";
import { criarRamo } from "../criar-ramo.mjs";
import { empurrarRamo, exigirPosse, trocarLeitorDaPosse } from "../git-conducao.mjs";
import { textoDaMaestra } from "../niveis.mjs";
import { setLinePhase } from "../phase-line.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../../../../..");
// Fora da árvore do projeto (plugin exportado) não há posse, troca nem guard do projeto para exercitar.
const EXPORTED = !existsSync(path.join(ROOT, ".claude/scripts/estado/lib/lane.mjs"));
const load = (rel) => import(path.join(ROOT, rel));
const project = EXPORTED
  ? {}
  : {
      ...(await load(".claude/scripts/estado/lib/lane.mjs")),
      ...(await load(".claude/scripts/estado/lib/estacao.mjs")),
      ...(await load(".claude/scripts/estacao/troca/lib/assumir.mjs")),
      ...(await load(".claude/scripts/estacao/troca/lib/entregar.mjs")),
    };
const skip = { skip: EXPORTED };

const CYCLE = "TESTE-2-maestra";
const BRANCH = `ciclo-${CYCLE}`;
const PLAN = `.agents/ciclo/teste/${CYCLE}/canonico.md`;
const ENV = { ...process.env, SISTOLI_ESTACAO: "zz-t23" };

const planText = [
  "---", `cycle: ${CYCLE}`, "opened: 2026-12-01", "---", "",
  "## 1. Goal", "", "**Largura do ciclo:** 1", "",
  "## 3. Tasks", "", "### F1 — fase F1 (**Modelo:** sonnet)", "",
  "#### T1 — tarefa T1", "",
  "- **Objetivo:** tarefa T1", "- **satisfies:** [AC-TESTE2-1]", "- **Inputs:** `README.md`",
  "- **Outputs:** `src/t1.mjs` (create)", "- **Estação:** servidor", "- **Independente:** sim", "- **Steps:** faz",
  "- **Verificação:** `echo T1`.", "- **Esperado:** exit 0.", "- **Falha-se:** exit 1.",
  `- **Commit:** \`${CYCLE}-F1/T1 — tarefa T1\``, "",
  "## 4. Pronto", "",
].join("\n");

function world(t, { newMode = true } = {}) {
  const base = realpathSync(pastaTemporaria("maestra-ramo-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const origin = path.join(base, "origin.git");
  const repo = path.join(base, "repo");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  const git = (dir) => (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const g = git(repo);
  for (const [k, v] of [["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"], ["core.hooksPath", "/dev/null"]]) g("config", k, v);
  g("remote", "add", "origin", origin);
  writeFileSync(path.join(repo, "README.md"), "x\n");
  g("add", ".");
  g("commit", "-q", "-m", "base");
  g("push", "-q", "origin", "main");
  criarRamo({ repo, ciclo: CYCLE, tipo: "execucao", button: newMode });
  const tree = (name, ...args) => {
    const dir = path.join(base, name);
    g("worktree", "add", "-q", ...(args.length ? [dir, ...args] : ["--detach", dir, BRANCH]));
    return dir;
  };
  const maestraTree = tree("maestra", BRANCH);
  mkdirSync(path.join(maestraTree, path.dirname(PLAN)), { recursive: true });
  writeFileSync(path.join(maestraTree, PLAN), planText);
  git(maestraTree)("add", ".");
  git(maestraTree)("commit", "-q", "-m", "plano");
  git(maestraTree)("push", "-q", "origin", BRANCH);
  const lineTree = (name, phase) => {
    const dir = tree(name);
    setLinePhase(dir, CYCLE, phase);
    return dir;
  };
  const originSha = (ref) => g("ls-remote", "origin", ref).split("\t")[0];
  return { base, repo, g, git, tree, lineTree, maestraTree, originSha };
}

/** A tabela de lanes em memória: responde às consultas do verbo, com a mesma condição do UPDATE. */
function lanes() {
  const rows = new Map();
  const queries = [];
  const sql = async (strings, ...v) => {
    const q = strings.join("?").replace(/\s+/g, " ").trim();
    queries.push(q);
    if (q.startsWith("INSERT INTO harness.lanes")) {
      const [eixo, lane, ciclo, holder, meta] = v;
      const row = { eixo, lane, ciclo, holder, meta, lock_id: randomUUID(), desde: new Date().toISOString() };
      rows.set(ciclo, row);
      return [row];
    }
    if (q.startsWith("SELECT") && q.includes("FROM harness.lanes")) return rows.has(v[1]) ? [rows.get(v[1])] : [];
    if (q.startsWith("UPDATE harness.lanes") && q.includes("'{passa_para}'")) {
      const [to, , ciclo, arvore, host] = v;
      const row = rows.get(ciclo);
      if (!row || row.holder.arvore !== arvore || row.holder.host !== host) return [];
      row.meta = { ...row.meta, passa_para: to };
      return [row];
    }
    if (q.startsWith("UPDATE harness.lanes") && q.includes("gen_random_uuid()")) {
      // A condição do modo tem de estar no próprio UPDATE, com a indicação apagada na mesma escrita.
      assert.match(q, /- 'passa_para'/);
      assert.match(q, /coalesce\(meta->>'modo', ''\) <> \? OR \( meta->'passa_para'->>'arvore' = \? AND meta->'passa_para'->>'host' = \? \)/);
      const [holder, , ciclo, lockId, epoch, mode, arvore, host] = v;
      const row = rows.get(ciclo);
      if (!row || row.lock_id !== lockId || (row.meta.epoca ?? 1) !== epoch) return [];
      if (row.meta.modo === mode && (row.meta.passa_para?.arvore !== arvore || row.meta.passa_para?.host !== host)) return [];
      const { passa_para: _used, ...meta } = row.meta;
      Object.assign(row, { holder, lock_id: randomUUID(), meta: { ...meta, epoca: (meta.epoca ?? 1) + 1 } });
      return [row];
    }
    // O evento da lane.
    if (q.startsWith("INSERT INTO")) return [{ id: 1 }];
    return [];
  };
  sql.begin = (fn) => fn(sql);
  sql.savepoint = (fn) => fn(sql);
  sql.end = async () => {};
  return { rows, queries, conectarFn: async () => sql };
}

/** A posse na maestra, como o `tomar-posse` a toma (o modo lido da marca no origin). */
async function held(w, db) {
  const r = await project.reservarPossePadrao({ ciclo: CYCLE, arvore: w.maestraTree, env: ENV, conectarFn: db.conectarFn });
  assert.equal(r.exit, 0, r.mensagem);
  return { lockId: r.lock_id, epoca: 1 };
}

const identityOf = (dir) => project.identidade({ env: ENV, cwd: dir });
const indicate = (db, from, to) => {
  const { arvore, host } = identityOf(to);
  return project.indicarHerdeiraLane({ ciclo: CYCLE, arvore, host, env: ENV, cwd: from, raiz: from, conectarFn: db.conectarFn });
};
const pass = (db, to, pair) =>
  project.passarPosseLane({ ciclo: CYCLE, lockId: pair.lockId, epoca: pair.epoca, env: ENV, cwd: to, raiz: to, conectarFn: db.conectarFn });

function withPosse(t, reading) {
  const before = trocarLeitorDaPosse(() => reading);
  t.after(() => trocarLeitorDaPosse(before));
}

test("a condutora não empurra o ramo no modo novo", (t) => {
  const w = world(t);
  const f1 = w.lineTree("f1", "F1");
  const before = w.originSha(`refs/heads/${BRANCH}`);
  w.git(f1)("commit", "-q", "--allow-empty", "-m", "da linha");
  assert.throws(() => empurrarRamo({ repo: f1, ciclo: CYCLE, head: w.git(f1)("rev-parse", "HEAD"), posse: null, temProposta: false }), (e) => e.codigo === "condutora-nao-empurra-ramo");
  assert.equal(w.originSha(`refs/heads/${BRANCH}`), before);
});

test("a herdeira da maestra leva ramo e posse", skip, async (t) => {
  const w = world(t);
  const call = () => maestra({ repo: w.maestraTree, ciclo: CYCLE, sessao: "sessao-m", linhagem: "1/8", contexto: "1000/1000000" });
  withPosse(t, { estado: "sem-posse" });
  const first = call();
  assert.equal(first.acao, "adotar-ramo", JSON.stringify(first));
  assert.match(first.passos.join("\n"), /tomar-posse/);
  trocarLeitorDaPosse(() => ({ estado: "dona", lock_id: "l", epoca: 1 }));
  const child = call();
  assert.equal(child.acao, "criar-condutora", JSON.stringify(child));
  assert.match(child.texto, /git switch --detach FETCH_HEAD/);
  assert.match(child.texto, /proximo --repo <árvore> --ciclo TESTE-2-maestra --fase F/);
  assert.doesNotMatch(child.texto, /b\. troca\.mjs tomar-posse/);
  assert.equal(w.git(w.maestraTree)("symbolic-ref", "--short", "HEAD"), BRANCH, "a maestra não solta o ramo");

  const db = lanes();
  const pair = await held(w, db);
  assert.equal(db.rows.get(CYCLE).meta.modo, "ramo-na-maestra");
  const heir = w.tree("herdeira", BRANCH + "^{commit}");
  assert.equal((await indicate(db, w.maestraTree, heir)).exit, 0);
  const r = await pass(db, heir, pair);
  assert.equal(r.exit, 0, r.mensagem);
  assert.equal(db.rows.get(CYCLE).holder.arvore, identityOf(heir).arvore);
  assert.equal(db.rows.get(CYCLE).meta.passa_para, undefined, "a indicação se apaga na mesma escrita");
  w.git(w.maestraTree)("switch", "-q", "--detach");
  w.git(heir)("switch", "-q", BRANCH);
  assert.equal(w.git(heir)("symbolic-ref", "--short", "HEAD"), BRANCH);
  const text = textoDaMaestra({ ciclo: CYCLE, anterior: "sessao-m", ordinal: 2, raiz: "r", newMode: true });
  assert.ok(text.indexOf("indicar-herdeira") > 0 && text.indexOf("indicar-herdeira") < text.indexOf("archive_session"), text);
});

test("a troca de conta leva as linhas abertas", skip, async (t) => {
  const w = world(t);
  for (const phase of ["F1", "F2"]) w.git(w.maestraTree)("push", "-q", "origin", `HEAD:refs/conducao-linha/${CYCLE}/${phase}`);
  const open = project.openLines({ arvore: w.maestraTree, remoto: "origin", ciclo: CYCLE });
  assert.deepEqual(open.lines.map((l) => l.phase), ["F1", "F2"]);
  assert.equal(open.report.length, 2);
  assert.ok(open.report.every((l) => /condutora "/.test(l)), open.report.join("\n"));
  // Os dois lados da troca levam a lista, e nenhum passa pelo retomar-da-passagem.
  for (const lib of ["entregar.mjs", "assumir.mjs"]) {
    const source = readFileSync(path.join(ROOT, ".claude/scripts/estacao/troca/lib", lib), "utf8");
    assert.match(source, /openLines\(\{ arvore/, lib);
    assert.doesNotMatch(source, /retomar-da-passagem|retomarDaPassagem/, lib);
  }
});

test("o par versionado sem a indicação da dona não passa a posse", skip, async (t) => {
  const w = world(t);
  const db = lanes();
  const pair = await held(w, db);
  const r = await pass(db, w.tree("herdeira"), pair);
  assert.notEqual(r.exit, 0);
  assert.match(r.mensagem, /nao indicou/);
  assert.equal(db.rows.get(CYCLE).lock_id, pair.lockId);
  assert.equal(db.rows.get(CYCLE).holder.arvore, identityOf(w.maestraTree).arvore);
});

test("outra árvore com o par certo é recusada", skip, async (t) => {
  const w = world(t);
  const db = lanes();
  const pair = await held(w, db);
  const heir = w.tree("herdeira");
  const other = w.tree("outra");
  assert.notEqual((await indicate(db, other, other)).exit, 0, "só a dona indica");
  assert.equal((await indicate(db, w.maestraTree, heir)).exit, 0);
  assert.notEqual((await pass(db, other, pair)).exit, 0);
  assert.equal(db.rows.get(CYCLE).lock_id, pair.lockId);
});

test("a condutora só grava na linha dela", skip, (t) => {
  const w = world(t);
  const f1 = w.lineTree("f1", "F1");
  const f2 = w.lineTree("f2", "F2");
  const other = { estado: "outra", motivo: "posse da maestra" };
  withPosse(t, other);
  assert.equal(exigirPosse({ repo: f1, ciclo: CYCLE }).estado, "linha");
  w.git(f1)("switch", "-q", "-c", "ramo-qualquer");
  assert.throws(() => exigirPosse({ repo: f1, ciclo: CYCLE }), (e) => e.codigo === "linha-no-ramo");
  w.git(f1)("switch", "-q", "--detach");
  const guard = createRequire(import.meta.url)(path.join(ROOT, ".claude/hooks/cycle-write-tree-guard.js"));
  const write = (tree, cwd) =>
    guard.classificar(path.join(tree, path.dirname(PLAN), "notes", "n.md"), cwd, { lerPosse: () => ({ estado: "outra", aviso: "da maestra" }), lerNeta: () => ({ neta: false }) }).decisao;
  assert.equal(write(f1, f1), "livre");
  assert.equal(write(f2, f1), "bloqueia");
  assert.equal(write(f1, f2), "bloqueia");
});

test("ciclo antigo segue com a posse na condutora", skip, async (t) => {
  const w = world(t, { newMode: false });
  const db = lanes();
  const pair = await held(w, db);
  assert.equal(db.rows.get(CYCLE).meta.modo, undefined);
  const heir = w.tree("herdeira");
  assert.equal((await pass(db, heir, pair)).exit, 0, "sem indicação, como hoje");
  withPosse(t, { estado: "outra" });
  assert.throws(() => exigirPosse({ repo: w.lineTree("f1", "F1"), ciclo: CYCLE }), (e) => e.codigo === "posse-alheia");
  const text = textoDaProximaSessao({ ciclo: CYCLE, fase: "F1", repo: null, sessao: null, primeira: true, adotar: { posse: true } });
  assert.match(text, /tomar-posse/);
  assert.doesNotMatch(text, /--fase F1/);
});

test("a sessão de fechamento toma a posse pela indicação da dona", skip, async (t) => {
  const w = world(t);
  const args = { ciclo: CYCLE, sessao: "s", conduzidas: ["F1"], exigirEncerramentos: ["F1"], fechamento: null, ramo: BRANCH, adotar: null };
  const text = textoDoFechamento({ ...args, repo: w.maestraTree });
  const at = (word) => text.indexOf(word);
  assert.ok(at("posse.mjs eu") > 0 && at("posse.mjs eu") < at("indicar-herdeira") && at("indicar-herdeira") < at("o passar-posse"), text);
  assert.doesNotMatch(text, /posse-do-fechamento/);
  assert.match(textoDoFechamento({ ...args, repo: world(t, { newMode: false }).maestraTree }), /posse-do-fechamento/);
  const db = lanes();
  const pair = await held(w, db);
  const closing = w.tree("fechamento");
  assert.notEqual((await pass(db, closing, pair)).exit, 0);
  assert.equal((await indicate(db, w.maestraTree, closing)).exit, 0);
  assert.equal((await pass(db, closing, pair)).exit, 0);
});

test("o par certo rodado de árvore sem o ramo não passa a posse no modo novo", skip, async (t) => {
  const w = world(t);
  const db = lanes();
  const pair = await held(w, db);
  const f1 = w.lineTree("f1", "F1");
  const r = await pass(db, f1, pair);
  assert.notEqual(r.exit, 0);
  assert.equal(db.rows.get(CYCLE).holder.arvore, identityOf(w.maestraTree).arvore);
});

test("depois da troca de conta, o par sem a indicação segue recusado", skip, async (t) => {
  const w = world(t);
  const db = lanes();
  await held(w, db);
  // `entregar` solta a posse; o `assumir` da outra conta a reserva de novo, com o modo lido do origin.
  db.rows.delete(CYCLE);
  w.git(w.maestraTree)("switch", "-q", "--detach");
  const taker = w.tree("outra-conta", BRANCH);
  const r = await project.reservarPossePadrao({ ciclo: CYCLE, arvore: taker, env: ENV, conectarFn: db.conectarFn });
  assert.equal(r.exit, 0, r.mensagem);
  assert.equal(db.rows.get(CYCLE).meta.modo, "ramo-na-maestra");
  const pair = { lockId: r.lock_id, epoca: 1 };
  assert.notEqual((await pass(db, w.tree("intrusa"), pair)).exit, 0);
  // Linha da posse sem o modo num ciclo com a marca: também recusa.
  delete db.rows.get(CYCLE).meta.modo;
  const torn = await pass(db, w.tree("intrusa-2"), pair);
  assert.notEqual(torn.exit, 0);
  assert.match(torn.mensagem, /meta\.modo/);
});
