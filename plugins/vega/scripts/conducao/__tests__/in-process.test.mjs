/**
 * in-process.test.mjs — o apoio que chama o `main` sem abrir processo devolve o mesmo que o processo.
 * destino: porta com memória
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { rodar } from "./in-process.mjs";
import { criarRamo } from "../criar-ramo.mjs";
import { pastaDoLog } from "../log-eventos.mjs";

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "conducao.mjs");

function caso(t) {
  const raiz = pastaTemporaria("conducao-em-processo-");
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const repo = path.join(raiz, "repo");
  const casa = path.join(raiz, "casa");
  mkdirSync(casa);
  execFileSync("git", ["init", "-q", repo]);
  return { raiz, repo, casa, env: { ...process.env, HOME: casa, XDG_CACHE_HOME: path.join(casa, ".cache") } };
}

test("a saída e o código de dentro são os do processo", async (t) => {
  const { repo, env } = caso(t);
  const pedidos = [
    ["reinicio-valido", "--arquivo", "nao-existe.json"],
    ["reinicio-valido"],
    ["proximo"],
    ["conferir-workflows"],
    ["verbo-que-nao-ha", "--ciclo", "TESTE-1-x"],
    ["maestra-laco", "--ciclo", "TESTE-1-x", "--sessao", "s"],
  ];
  for (const pedido of pedidos) {
    const argv = [...pedido, "--repo", repo];
    const fora = spawnSync(process.execPath, [SCRIPT, ...argv], { encoding: "utf8", env, cwd: repo });
    const dentro = await rodar(argv, { env, cwd: repo });
    assert.deepEqual(dentro, { status: fora.status, stdout: fora.stdout, stderr: fora.stderr }, pedido.join(" "));
  }
});

test("o ambiente de um caso não vaza para o seguinte", (t) => {
  const { repo, env } = caso(t);
  const antes = { env: { ...process.env }, cwd: process.cwd() };
  const comPrazo = rodar(["etapa", "--ciclo", "TESTE-1-x", "--repo", repo, "--arvore", repo], { env: { ...env, ALTAIR_CONDUCAO_GIT_PRAZO_MS: "1" }, cwd: repo });
  assert.match(comPrazo.stderr, /passou de 1 ms/);
  assert.deepEqual({ ...process.env }, antes.env);
  assert.equal(process.cwd(), antes.cwd);
  const semPrazo = rodar(["etapa", "--ciclo", "TESTE-1-x", "--repo", repo, "--arvore", repo], { env, cwd: repo });
  assert.doesNotMatch(semPrazo.stderr, /passou de 1 ms/);
});

test("nada é gravado fora da pasta do caso", async (t) => {
  const { raiz, repo, casa, env } = caso(t);
  const deFora = path.join(raiz, "de-fora");
  mkdirSync(deFora);
  // Ciclo com ramo criado: só assim a `maestra` chega a gravar o marcador dela.
  const origin = path.join(raiz, "origin.git");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  const git = (...a) => execFileSync("git", ["-C", repo, ...a], { stdio: "ignore" });
  for (const [k, v] of [["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"], ["core.hooksPath", "/dev/null"]]) git("config", k, v);
  git("remote", "add", "origin", origin);
  git("commit", "-q", "--allow-empty", "-m", "base");
  git("push", "-q", "origin", "HEAD:main");
  criarRamo({ repo, ciclo: "TESTE-1-x", tipo: "execucao", button: true });
  git("fetch", "-q", "origin");
  git("switch", "-q", "ciclo-TESTE-1-x");
  const plano = path.join(repo, ".agents/ciclo/teste/TESTE-1-x/canonico.md");
  mkdirSync(path.dirname(plano), { recursive: true });
  writeFileSync(plano, [
    "---", "cycle: TESTE-1-x", "opened: 2026-12-01", "---", "",
    "## 1. Goal", "", "**Largura do ciclo:** 1", "",
    "## 3. Tasks", "", "### F1 — fase F1 (**Modelo:** sonnet)", "",
    "#### T1 — tarefa T1", "",
    "- **Objetivo:** tarefa T1", "- **satisfies:** [AC-TESTE1-1]", "- **Inputs:** `README.md`",
    "- **Outputs:** `src/t1.mjs` (create)", "- **Estação:** servidor", "- **Independente:** sim", "- **Steps:** faz",
    "- **Verificação:** `echo T1`.", "- **Esperado:** exit 0.", "- **Falha-se:** exit 1.",
    "- **Commit:** `TESTE-1-x-F1/T1 — tarefa T1`", "",
    "## 4. Pronto", "",
  ].join("\n"));
  git("add", ".");
  git("commit", "-q", "-m", "plano");
  git("push", "-q", "origin", "HEAD");
  const semSessao = Object.fromEntries(Object.entries(env).filter(([k]) => !/_CODE_SESSION_ID$/.test(k) && k !== "SISTOLI_MAESTRA_DIR"));
  const guardado = { HOME: process.env.HOME, XDG_CACHE_HOME: process.env.XDG_CACHE_HOME };
  t.after(() => {
    for (const [k, v] of Object.entries(guardado)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  });
  Object.assign(process.env, { HOME: deFora, XDG_CACHE_HOME: deFora });
  const saida = await rodar(["maestra", "--ciclo", "TESTE-1-x", "--repo", repo, "--sessao", "s", "--linhagem", "1/3", "--contexto", "1/10"], {
    env: { ...semSessao, XPTO_CODE_SESSION_ID: "sessao-do-caso" },
    cwd: repo,
  });
  assert.ok(existsSync(path.join(casa, ".cache", "sistoli-maestra", "sessao-do-caso.json")), saida.stderr);
  assert.deepEqual(readdirSync(deFora), []);
});

test("o log de eventos do teste é só deste processo, e o filho herda", () => {
  const filho = spawnSync(process.execPath, ["-p", "require('node:os').tmpdir()"], { encoding: "utf8" });
  assert.match(path.basename(filho.stdout.trim()), /^sistoli-teste-conducao-tmp-/);
  // O CI fixa a pasta do log por esta variável, que vence o tmpdir: aqui se prova o caminho sem ela.
  const semPastaFixa = { ...process.env, ALTAIR_CONDUCAO_LOG_DIR: undefined };
  assert.equal(path.dirname(pastaDoLog(semPastaFixa)), filho.stdout.trim());
});
