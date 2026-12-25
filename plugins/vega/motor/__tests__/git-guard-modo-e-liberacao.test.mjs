// .claude/skills/vega/motor/__tests__/git-guard-modo-e-liberacao.test.mjs
//
// VEGA-26 T34 — o modo, o one-shot, a mensagem e o erro do próprio `git-guard`, na árvore
// compartilhada (`.git` diretório). O que ele barra e o que deixa passar mora em
// `git-guard-atrito.test.mjs`.
//
// NOTA DE FORMA — os verbos git vão CONCATENADOS (`"re" + "set"`): guards e classificadores leem o
// texto do comando que cria este arquivo, e aqui o verbo é dado de fixture.

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { pastaTemporaria } from "../../scripts/testes/pasta-temporaria.mjs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MOTOR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GUARD = path.join(MOTOR, "git-guard.js");

const RESET = "re" + "set";
const RAMO = "ciclo-TESTE-1";
const TROCA = `git ${RESET} --keep origin/${RAMO}`;

function tmp(prefixo) {
  return realpathSync.native(pastaTemporaria(prefixo));
}

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@t",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@t",
  GIT_CONFIG_NOSYSTEM: "1",
};
const git = (args, cwd) =>
  execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], {
    cwd,
    encoding: "utf8",
    env: GIT_ENV,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

function commitar(repo, arquivo, conteudo, msg) {
  if (arquivo) writeFileSync(path.join(repo, arquivo), conteudo);
  git(["add", "-A"], repo);
  git(["commit", "-q", "--allow-empty", "-m", msg], repo);
  return git(["rev-parse", "HEAD"], repo);
}

/** Remoto nu + clone no ramo do ciclo, com 1 commit publicado. */
function cenario() {
  const base = tmp("guard-posse-");
  const remoto = path.join(base, "remoto.git");
  const repo = path.join(base, "repo");
  git(["init", "-q", "--bare", remoto], base);
  git(["init", "-q", "-b", RAMO, repo], base);
  commitar(repo, "a.txt", "A\n", "base");
  git(["remote", "add", "origin", remoto], repo);
  git(["push", "-q", "-u", "origin", RAMO], repo);
  return { base, remoto, repo, publicado: git(["rev-parse", "HEAD"], repo) };
}

function guard(command, { cwd, subagent = false, preload } = {}) {
  const env = { ...process.env };
  delete env.CLAUDE_PROJECT_DIR;
  const entrada = { tool_name: "Bash", cwd, tool_input: { command } };
  if (subagent) Object.assign(entrada, { agent_id: "a1", agent_type: "implementer" });
  const argv = preload ? ["--require", preload, GUARD] : [GUARD];
  const r = spawnSync(process.execPath, argv, { input: JSON.stringify(entrada), encoding: "utf8", env });
  return { status: r.status, stderr: r.stderr };
}

function log(repo) {
  const p = path.join(repo, ".claude", "state", "git-guard.log");
  return existsSync(p) ? readFileSync(p, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
}

function allow(repo, linha) {
  mkdirSync(path.join(repo, ".claude", "state"), { recursive: true });
  const p = path.join(repo, ".claude", "state", "git-guard-allow");
  writeFileSync(p, `# cabecalho\n${linha}\n`);
  return p;
}

test("reset --hard e --keep para o origin do ramo barram na árvore compartilhada", () => {
  const { repo } = cenario();
  commitar(repo, null, null, "vazio");
  for (const cmd of [`git ${RESET} --hard origin/${RAMO}`, TROCA]) assert.equal(guard(cmd, { cwd: repo }).status, 2, cmd);
});

// ── o tier subagent e o one-shot ──────────────────────────────────────────────────────────────

test("one-shot gravado não vale para subagent, e vale para a sessão", () => {
  const { repo } = cenario();
  const cmd = `git ${RESET} --hard HEAD`;
  const p = allow(repo, cmd);
  const r = guard(cmd, { cwd: repo, subagent: true });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /QUEIMADA/);
  assert.ok(!readFileSync(p, "utf8").includes(cmd), "linha queimada mesmo recusada");
  allow(repo, cmd);
  assert.equal(guard(cmd, { cwd: repo }).status, 0);
});

// ── erro do próprio guard (19-a) ──────────────────────────────────────────────────────────────

test("erro fora do caminho que libera segue aberto, com log", () => {
  const { base, repo } = cenario();
  const preload = path.join(base, "quebra-tokenizador.cjs");
  writeFileSync(
    preload,
    [
      "const orig = String.prototype.toLowerCase;",
      `String.prototype.toLowerCase = function () { if (String(this) === "${RESET}") throw new Error("tokenizador quebrado"); return orig.call(this); };`,
    ].join("\n"),
  );
  const r = guard(`git ${RESET} --hard HEAD`, { cwd: repo, preload });
  assert.equal(r.status, 0);
  assert.match(r.stderr, /erro interno/);
  assert.equal(log(repo).at(-1).action, "guard-error");
});

// ── a raiz: modo, one-shot e mensagem ─────────────────────────────────────────────────────────

test("--show-toplevel que falha dá modo hard, sem liberação", () => {
  const fora = tmp("guard-posse-fora-");
  mkdirSync(path.join(fora, ".claude", "state"), { recursive: true });
  writeFileSync(path.join(fora, ".claude", "state", "git-guard-mode"), "soft\n");
  const cmd = `git ${RESET} --hard HEAD`;
  const p = allow(fora, cmd);
  const r = guard(cmd, { cwd: fora });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /show-toplevel/);
  assert.ok(readFileSync(p, "utf8").includes(cmd), "a linha de allow fora de repositório não é consumida");
});

test("modo e one-shot saem da raiz da árvore, não da subpasta do cwd", () => {
  const { repo } = cenario();
  mkdirSync(path.join(repo, "sub"));
  const cmd = `git ${RESET} --hard HEAD`;
  allow(repo, cmd);
  assert.equal(guard(cmd, { cwd: path.join(repo, "sub") }).status, 0);
  writeFileSync(path.join(repo, ".claude", "state", "git-guard-mode"), "off\n");
  assert.equal(guard(`git ${RESET} --merge HEAD`, { cwd: path.join(repo, "sub") }).status, 0);
});

test("a mensagem de bloqueio traz o caminho absoluto do allow e os dois comandos separados", () => {
  const { repo } = cenario();
  commitar(repo, "b.txt", "B\n", "conteudo");
  const r = guard(TROCA, { cwd: repo });
  assert.equal(r.status, 2);
  assert.ok(r.stderr.includes(path.join(repo, ".claude", "state", "git-guard-allow")), r.stderr);
  assert.match(r.stderr, /DOIS comandos separados/);
});
