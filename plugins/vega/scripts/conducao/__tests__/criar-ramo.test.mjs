/**
 * criar-ramo.test.mjs — a maestra cria o ramo do ciclo sem checkout (D11b do L4;
 * hotfix conducao-pedido-da-etapa, 23/11/2026).
 *
 * Repositório com origin bare em pasta temporária e hooks desligados: o verbo
 * cria um commit vazio sobre origin/main, grava a referência sem mexer no HEAD
 * da árvore, empurra só a referência e recusa um segundo ramo do mesmo ciclo.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assuntoDoRamo, criarRamo, nomeDoRamo } from "../criar-ramo.mjs";
import { lerMarcas, niveisDasMarcas } from "../marcas.mjs";
import { isNewModeAt } from "../git-conducao.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(AQUI, "..", "conducao.mjs");
const RAIZ = path.resolve(AQUI, "fixtures", "projeto-de-teste");

function novoRepo(t) {
  const base = pastaTemporaria("criar-ramo-");
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const origin = path.join(base, "origin.git");
  const repo = path.join(base, "repo");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  const g = (...a) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.hooksPath=/dev/null", ...a], { encoding: "utf8" }).trim();
  writeFileSync(path.join(repo, "README.md"), "x\n");
  g("add", ".");
  g("commit", "-q", "-m", "base");
  g("remote", "add", "origin", origin);
  g("config", "core.hooksPath", "/dev/null");
  g("config", "user.name", "t");
  g("config", "user.email", "t@t");
  g("push", "-q", "origin", "main");
  return { repo, origin, g };
}

test("nome e assunto: plano leva o slug fixo; o assunto não vira marca nem commit de fase", () => {
  assert.equal(nomeDoRamo("L4-x", "plano"), "ciclo-L4-x-plano");
  assert.equal(nomeDoRamo("L4-x", "execucao"), "ciclo-L4-x");
  assert.throws(() => nomeDoRamo("L4-x", "outro"), /--tipo plano\|execucao/);
  assert.equal(assuntoDoRamo("ciclo-L4-x-plano"), "Abre ciclo-L4-x-plano sobre main");
  assert.throws(() => assuntoDoRamo("ciclo-X-F2-plano"), (e) => e.codigo === "assunto-ambiguo");
});

test("cria o ramo sem checkout: commit vazio sobre origin/main, no origin, HEAD intocado, sem marca", (t) => {
  const { repo, origin, g } = novoRepo(t);
  const headAntes = g("rev-parse", "--abbrev-ref", "HEAD");
  const r = criarRamo({ repo, ciclo: "C-1", tipo: "plano" });
  assert.equal(r.acao, "ramo-criado");
  assert.equal(r.ramo, "ciclo-C-1-plano");
  assert.equal(g("rev-parse", "--abbrev-ref", "HEAD"), headAntes);
  assert.equal(g("rev-parse", `${r.sha}^`), g("rev-parse", "origin/main"));
  assert.equal(g("rev-parse", `${r.sha}^{tree}`), g("rev-parse", "origin/main^{tree}"));
  assert.equal(execFileSync("git", ["-C", origin, "rev-parse", "refs/heads/ciclo-C-1-plano"], { encoding: "utf8" }).trim(), r.sha);
  assert.deepEqual(lerMarcas(repo, "refs/heads/ciclo-C-1-plano").filter((m) => m.sha === r.sha), []);
  assert.match(r.depois[0], /gh pr create --draft --base main --head ciclo-C-1-plano/);
});

test("um ramo por vez: com o de planejamento vivo, o de execução recusa; apagado, nasce", (t) => {
  const { repo, g } = novoRepo(t);
  criarRamo({ repo, ciclo: "C-2", tipo: "plano" });
  assert.throws(() => criarRamo({ repo, ciclo: "C-2", tipo: "execucao" }), (e) => e.codigo === "ramo-do-ciclo-vivo");
  // Só local apagado não basta: o origin ainda tem o ramo.
  g("branch", "-D", "ciclo-C-2-plano");
  assert.throws(() => criarRamo({ repo, ciclo: "C-2", tipo: "execucao" }), (e) => e.codigo === "ramo-do-ciclo-vivo");
  g("push", "-q", "origin", "--delete", "ciclo-C-2-plano");
  assert.equal(criarRamo({ repo, ciclo: "C-2", tipo: "execucao" }).ramo, "ciclo-C-2");
});

test("push recusado desfaz a referência local", (t) => {
  const { repo, g } = novoRepo(t);
  const falso = (r, args, o) => (args[0] === "push" ? { status: 1, saida: "", erro: "recusado pelo teste" } : spawnGit(r, args, o));
  assert.throws(() => criarRamo({ repo, ciclo: "C-3", tipo: "plano", git: falso }), (e) => e.codigo === "push-recusado" && /não chegou ao origin/.test(e.message) && /foi desfeita/.test(e.message));
  assert.equal(g("for-each-ref", "refs/heads/ciclo-C-3-plano"), "");
});

test("push que estoura o prazo depois do aceite diz que o ramo chegou ao origin; rollback que falha diz que não se desfez", (t) => {
  const { repo, g } = novoRepo(t);
  // O push real acontece, mas volta como prazo estourado; o update-ref -d falha.
  const falso = (r, args, o) => {
    if (args[0] === "push") {
      spawnGit(r, args, o);
      return { status: null, saida: "", erro: "" };
    }
    if (args[0] === "update-ref" && args[1] === "-d") return { status: 1, saida: "", erro: "lock em refs/heads" };
    return spawnGit(r, args, o);
  };
  assert.throws(
    () => criarRamo({ repo, ciclo: "C-4", tipo: "plano", git: falso }),
    (e) => e.codigo === "push-recusado" && /prazo de rede estourado/.test(e.message) && /chegou ao origin assim mesmo/.test(e.message) && /NÃO se desfez/.test(e.message),
  );
  assert.notEqual(g("for-each-ref", "refs/heads/ciclo-C-4-plano"), "");
});

function spawnGit(repo, args) {
  const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  return { status: r.status, saida: (r.stdout ?? "").trim(), erro: (r.stderr ?? "").trim() };
}

test("pela CLI: --tipo é obrigatório", () => {
  const r = spawnSync(process.execPath, [SCRIPT, "criar-ramo", "--ciclo", "C-4", "--repo", RAIZ], { encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--tipo plano\|execucao/);
});

// Hotfix conducao-niveis-e-replano: o ramo de execução nasce com a marca de 3 níveis (D10c do L4,
// p-2fe3674c014f0735), para a `Conducao: F0 autorizada` não fazê-lo ser lido como legado de 2.
test("o ramo de execução nasce com a marca de 3 níveis; a autorização da F0 não o torna legado", (t) => {
  const { repo, origin, g } = novoRepo(t);
  const r = criarRamo({ repo, ciclo: "C-4", tipo: "execucao", button: false });
  const ref = "refs/heads/ciclo-C-4";
  assert.equal(execFileSync("git", ["-C", origin, "rev-parse", ref], { encoding: "utf8" }).trim(), r.sha);
  assert.equal(g("rev-parse", `${r.sha}^{tree}`), g("rev-parse", "origin/main^{tree}"));
  assert.deepEqual(niveisDasMarcas(lerMarcas(repo, ref)), { niveis: 3, origem: "marca", sha: r.sha });
  assert.equal(g("log", "-1", "--format=%(trailers:key=Conducao-Origem,valueonly)", r.sha), "criar-ramo");
  // A F0 autorizada por cima segue em 3.
  g("checkout", "-q", "ciclo-C-4");
  g("commit", "-q", "--allow-empty", "-m", "Conducao: F0 autorizada", "-m", "Conducao-Plano: abc");
  assert.equal(niveisDasMarcas(lerMarcas(repo)).niveis, 3);
});

test("ramo antigo sem a marca, autorizado: segue legado de 2 (não vira 3 calado)", (t) => {
  const { repo, g } = novoRepo(t);
  g("checkout", "-q", "-b", "ciclo-C-5");
  g("commit", "-q", "--allow-empty", "-m", "Conducao: F0 autorizada", "-m", "Conducao-Plano: abc");
  assert.deepEqual(niveisDasMarcas(lerMarcas(repo)), { niveis: 2, origem: "legado", sha: null });
});

// VEGA-38 T38: o botão entra por parâmetro, nunca lido do arquivo — desligá-lo depois não reprova teste.
test("ciclo novo nasce no modo do ramo na maestra", (t) => {
  const { repo } = novoRepo(t);
  const r = criarRamo({ repo, ciclo: "C-6", tipo: "execucao", button: true });
  assert.equal(r.modo, "ramo-na-maestra");
  assert.equal(isNewModeAt(repo, "C-6", "refs/heads/ciclo-C-6"), true);
});

test("ciclo já aberto não muda de modo", (t) => {
  const { repo } = novoRepo(t);
  const antigo = criarRamo({ repo, ciclo: "C-7", tipo: "execucao", button: false });
  criarRamo({ repo, ciclo: "C-8", tipo: "execucao", button: true });
  assert.equal(isNewModeAt(repo, "C-7", "refs/heads/ciclo-C-7"), false);
  assert.throws(() => criarRamo({ repo, ciclo: "C-7", tipo: "execucao", button: true }), (e) => e.codigo === "ramo-do-ciclo-vivo");
  assert.equal(execFileSync("git", ["-C", repo, "rev-parse", "refs/heads/ciclo-C-7"], { encoding: "utf8" }).trim(), antigo.sha);
});

test("botão desligado cria ciclo no modo de hoje", (t) => {
  const { repo } = novoRepo(t);
  const r = criarRamo({ repo, ciclo: "C-9", tipo: "execucao", button: false });
  assert.equal(r.modo, undefined);
  assert.equal(isNewModeAt(repo, "C-9", "refs/heads/ciclo-C-9"), false);
});
