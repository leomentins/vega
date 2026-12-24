/**
 * marca-host-modelo.test.mjs — a marca da condução grava host e modelo, por verbo (VEGA-43 T10, D-VEGA43-4).
 *
 * NOMES DE TESTE SAO CONTRATO: conferidos por `assert-test-names.mjs --file/--name`.
 * Hooks desligados no repo de teste (core.hooksPath=/dev/null).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { lerMarcas } from "../marcas.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(AQUI, "..", "conducao.mjs");
const CICLO = "TESTE-1-conducao";

function novoRepo(t) {
  const dir = pastaTemporaria("conducao-marca-host-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const g = (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  g("init", "-q", "-b", "ciclo-teste");
  for (const [k, v] of [["core.hooksPath", "/dev/null"], ["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"]]) g("config", k, v);
  writeFileSync(path.join(dir, "README.md"), "fixture\n");
  g("add", "-A");
  g("commit", "-q", "-m", "base");
  // O `marcar` empurra a cópia do ciclo: o origin é um repositório vazio ao lado.
  const origin = pastaTemporaria("conducao-marca-origin-");
  t.after(() => rmSync(origin, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", "--bare", origin]);
  g("remote", "add", "origin", origin);
  const marcar = (args, env = {}) => {
    const limpo = { ...process.env };
    delete limpo.SISTOLI_AGENTE;
    delete limpo.SISTOLI_MODELO;
    delete limpo.CLAUDECODE;
    const r = spawnSync(process.execPath, [SCRIPT, "marcar", "T5", ...args, "--repo", dir, "--ciclo", CICLO], { encoding: "utf8", env: { ...limpo, ...env } });
    return { status: r.status, saida: r.stdout.trim() ? JSON.parse(r.stdout.trim().split("\n").pop()) : null, stderr: r.stderr };
  };
  return { dir, g, marcar };
}

test("a marca grava o host e o modelo separados e a mesma marca não se grava de novo", (t) => {
  const { dir, g, marcar } = novoRepo(t);
  const a = marcar(["--modelo", "opus-5"], { SISTOLI_AGENTE: "orca" });
  assert.equal(a.status, 0, a.stderr);
  assert.equal(a.saida.acao, "marcada");
  assert.equal(a.saida.host, "orca");
  assert.equal(a.saida.modelo, "opus-5");
  const ponta = g("rev-parse", "HEAD");
  assert.equal(g("log", "-1", "--format=%s"), "Conducao: T5 marcada");
  assert.equal(g("log", "-1", "--format=%(trailers:key=Conducao-Host,valueonly)"), "orca");
  assert.equal(g("log", "-1", "--format=%(trailers:key=Conducao-Modelo,valueonly)"), "opus-5");
  const m = lerMarcas(dir, "HEAD", CICLO).filter((x) => x.tipo === "marcada");
  assert.equal(m.length, 1);
  assert.deepEqual([m[0].task, m[0].host, m[0].modelo], ["T5", "orca", "opus-5"]);
  // A mesma marca: nenhum commit novo.
  const b = marcar(["--modelo", "opus-5"], { SISTOLI_AGENTE: "orca" });
  assert.equal(b.status, 0, b.stderr);
  assert.equal(b.saida.acao, "ja-marcada");
  assert.equal(b.saida.sha, a.saida.sha);
  assert.equal(g("rev-parse", "HEAD"), ponta);
  // Outro modelo no mesmo host é outra marca.
  const c = marcar(["--modelo", "sonnet-5"], { SISTOLI_AGENTE: "orca" });
  assert.equal(c.saida.acao, "marcada");
  assert.equal(lerMarcas(dir, "HEAD", CICLO).filter((x) => x.tipo === "marcada").length, 2);
});

test("sem SISTOLI_AGENTE a marca lê claude dentro do Claude Code e recusa fora dele", (t) => {
  const { marcar } = novoRepo(t);
  const dentro = marcar(["--modelo", "opus-5"], { CLAUDECODE: "1" });
  assert.equal(dentro.status, 0, dentro.stderr);
  assert.equal(dentro.saida.host, "claude");
  const fora = marcar(["--modelo", "opus-5"]);
  assert.notEqual(fora.status, 0);
  assert.match(fora.stderr + JSON.stringify(fora.saida), /host-ausente/);
});

test("a marca sem modelo declarado recusa", (t) => {
  const { marcar } = novoRepo(t);
  const r = marcar([], { SISTOLI_AGENTE: "orca" });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr + JSON.stringify(r.saida), /modelo-ausente/);
});

test("o marcar recusa índice sujo e commita só a marca", (t) => {
  const { dir, g, marcar } = novoRepo(t);
  writeFileSync(path.join(dir, "alheio.txt"), "de outro trabalho\n");
  g("add", "alheio.txt");
  const base = g("rev-parse", "HEAD");
  const sujo = marcar(["--modelo", "m-1"], { SISTOLI_AGENTE: "orca" });
  assert.notEqual(sujo.status, 0);
  assert.match(sujo.stderr + JSON.stringify(sujo.saida), /indice-sujo|índice/);
  assert.equal(g("rev-parse", "HEAD"), base);
  assert.equal(g("diff", "--cached", "--name-only"), "alheio.txt");

  g("reset", "-q", "--", "alheio.txt");
  // Mescla em aberto com índice limpo: a marca fecharia o merge.
  const mescla = path.join(dir, ".git", "MERGE_HEAD");
  writeFileSync(mescla, `${base}\n`);
  assert.match(marcar(["--modelo", "m-1"], { SISTOLI_AGENTE: "orca" }).stderr, /indice-sujo|mescla/);
  assert.equal(g("rev-parse", "HEAD"), base);
  rmSync(mescla);
  const limpo = marcar(["--modelo", "m-1"], { SISTOLI_AGENTE: "orca" });
  assert.equal(limpo.status, 0, limpo.stderr);
  assert.equal(limpo.saida.acao, "marcada");
  // A marca não leva arquivo (o não rastreado fica fora) e a cópia do ciclo sobe com ela.
  assert.equal(g("diff", "--name-only", "HEAD^", "HEAD"), "");
  const copia = () => g("ls-remote", "origin", `refs/conducao/${CICLO}/copia`).split("\t")[0];
  assert.equal(copia(), limpo.saida.sha);
  // Cópia que não subiu (origin e espelho local sem a referência): a repetição a empurra.
  g("push", "-q", "origin", `:refs/conducao/${CICLO}/copia`);
  for (const ref of g("for-each-ref", "--format=%(refname)", "refs/conducao-local").split("\n").filter(Boolean)) g("update-ref", "-d", ref);
  const deNovo = marcar(["--modelo", "m-1"], { SISTOLI_AGENTE: "orca" });
  assert.equal(deNovo.saida.acao, "ja-marcada", deNovo.stderr);
  assert.equal(copia(), limpo.saida.sha);
});
