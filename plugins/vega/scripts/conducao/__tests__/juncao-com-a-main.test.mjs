/**
 * juncao-com-a-main.test.mjs — o verbo `juntar-main` (VEGA-42 T13, AC-VEGA42-4): trazer a
 * `origin/main` ao ramo do ciclo é passo da condução, sem re-plano, com o merge manual autorizado
 * registrado e o rerere ligado só dentro do verbo.
 *
 * Montagem: origin bare com `main`, clone `ramo` no ramo do ciclo, outro clone `dono` que avança a main.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { commitsDoCanonico } from "../conducao.mjs";
import { rodar } from "./in-process.mjs";

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "conducao.mjs");
const CICLO = "TESTE-1-conducao";
const CANONICO = `.agents/ciclo/teste/${CICLO}/canonico.md`;

const gitEm = (dir) => (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const configurar = (g) => {
  g("config", "core.hooksPath", "/dev/null");
  g("config", "user.name", "teste");
  g("config", "user.email", "teste@example.invalid");
  g("config", "commit.gpgsign", "false");
};
const escrever = (dir, arquivos) => {
  for (const [p, c] of Object.entries(arquivos)) {
    mkdirSync(path.join(dir, path.dirname(p)), { recursive: true });
    writeFileSync(path.join(dir, p), c);
  }
};

function ambiente(t) {
  const raiz = pastaTemporaria("juncao-main-");
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const origin = path.join(raiz, "origin.git");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  const dono = path.join(raiz, "dono");
  execFileSync("git", ["clone", "-q", origin, dono], { stdio: "ignore" });
  const d = gitEm(dono);
  configurar(d);
  d("checkout", "-q", "-b", "main");
  escrever(dono, { "README.md": "fixture\n", "src/comum.mjs": "export const v = 1;\n", [CANONICO]: "# plano\n" });
  d("add", "-A");
  d("commit", "-q", "-m", "base");
  d("push", "-q", "origin", "main");
  const ramo = path.join(raiz, "ramo");
  execFileSync("git", ["clone", "-q", origin, ramo], { stdio: "ignore" });
  const g = gitEm(ramo);
  configurar(g);
  g("checkout", "-q", "-b", "ciclo-teste");
  const cli = (...args) => {
    const r = rodar(["juntar-main", ...args, "--repo", ramo, "--ciclo", CICLO], { env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
    const linhas = r.stdout.split("\n").filter(Boolean);
    return { status: r.status, stderr: r.stderr, saida: linhas.length ? JSON.parse(linhas[0]) : null };
  };
  const mainAnda = (arquivos, msg = "main anda") => {
    escrever(dono, arquivos);
    d("add", "-A");
    d("commit", "-q", "-m", msg);
    d("push", "-q", "origin", "main");
  };
  return { raiz, ramo, dono, g, d, cli, mainAnda };
}

test("main a frente do ramo vira passo de juncao sem re-plano", (t) => {
  const a = ambiente(t);
  a.g("commit", "-q", "--allow-empty", "-m", "trabalho do ciclo");
  a.mainAnda({ "src/da-main.mjs": "export const m = 1;\n" });
  // A main também muda o canonico: o merge entra na lista de re-planos como `merge`, e a junção não é re-plano.
  a.mainAnda({ [CANONICO]: "# plano\nmudou na main\n" }, "main muda o plano");
  const r = a.cli();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.saida.acao, "main-juntada");
  assert.equal(r.saida.manual, false);
  const corpo = a.g("log", "-1", "--format=%B");
  assert.match(corpo, new RegExp(`Conducao-Junta-Main: ${r.saida.main}`));
  assert.equal(a.g("rev-list", "--parents", "-n", "1", "HEAD").split(" ").length, 3, "é um merge");
  const [c] = commitsDoCanonico(a.ramo, "HEAD~1..HEAD", CANONICO);
  assert.equal(c.merge, true);
  assert.equal(c.juntaMain, true, "o merge do verbo não conta como re-plano");
  // Main já no ramo: o verbo não faz nada.
  assert.equal(a.cli().saida.acao, "main-ja-no-ramo");
});

test("rr-cache presente nao liga o rerere fora do verbo", (t) => {
  const a = ambiente(t);
  mkdirSync(path.join(a.ramo, ".git", "rr-cache"), { recursive: true });
  a.mainAnda({ "src/da-main.mjs": "export const m = 1;\n" });
  assert.equal(a.cli().status, 0);
  assert.equal(a.g("config", "--get", "rerere.enabled"), "false", "o verbo grava rerere.enabled false no config comum");
  // Fora do verbo, o rerere está desligado apesar do rr-cache.
  assert.equal(a.g("rev-parse", "--git-path", "rr-cache").length > 0, true);
  assert.equal(a.g("config", "--type=bool", "rerere.enabled"), "false");
  assert.equal(a.cli().saida.acao, "main-ja-no-ramo", "idempotente");
});

test("merge manual autorizado registra a trazida", (t) => {
  const a = ambiente(t);
  a.g("commit", "-q", "--allow-empty", "-m", "trabalho do ciclo");
  a.mainAnda({ "src/da-main.mjs": "export const m = 1;\n" });
  a.g("fetch", "-q", "origin");
  a.g("merge", "-q", "--no-ff", "-m", "merge à mão", "origin/main");
  // O caso que abre o processo de verdade: confere o código de saída que o shell vê.
  const semSim = spawnSync(process.execPath, [SCRIPT, "juntar-main", "--manual", "--repo", a.ramo, "--ciclo", CICLO], { encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  assert.notEqual(semSim.status, 0);
  assert.match(semSim.stderr, /juntar-main-sem-autorizacao/);
  const r = a.cli("--manual", "--sim", "sim, Leo autorizou o merge à mão");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.saida.acao, "main-juntada");
  assert.equal(r.saida.manual, true);
  assert.equal(r.saida.autorizacao, "sim, Leo autorizou o merge à mão");
  assert.equal(r.saida.sha, a.g("rev-parse", "HEAD"));
  // HEAD que não é merge da main não se registra.
  a.g("commit", "-q", "--allow-empty", "-m", "depois");
  const nao = a.cli("--manual", "--sim", "sim");
  assert.notEqual(nao.status, 0);
  assert.match(nao.stderr, /juntar-main-nao-e-merge-da-main/);
});

test("conflito sem resolucao aborta e nao deixa mescla na arvore", (t) => {
  const a = ambiente(t);
  escrever(a.ramo, { "src/comum.mjs": "export const v = 2;\n" });
  a.g("add", "-A");
  a.g("commit", "-q", "-m", "ramo muda");
  a.mainAnda({ "src/comum.mjs": "export const v = 3;\n" });
  const r = a.cli();
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /juntar-main-conflito/);
  assert.throws(() => a.g("rev-parse", "-q", "--verify", "MERGE_HEAD"));
  assert.equal(readFileSync(path.join(a.ramo, "src/comum.mjs"), "utf8"), "export const v = 2;\n");
});

test("resolucao reaplicada pelo rerere passa pela conferencia", (t) => {
  const a = ambiente(t);
  escrever(a.ramo, { "src/comum.mjs": "export const v = 2;\n" });
  a.g("add", "-A");
  a.g("commit", "-q", "-m", "ramo muda");
  const antes = a.g("rev-parse", "HEAD");
  a.mainAnda({ "src/comum.mjs": "export const v = 3;\n" });
  a.g("fetch", "-q", "origin");
  const main = a.g("rev-parse", "origin/main");
  // A primeira resolução, à mão, com o rerere ligado só neste comando: o rr-cache grava a resolução.
  assert.throws(() => a.g("-c", "rerere.enabled=true", "merge", "--no-ff", "--no-commit", main));
  escrever(a.ramo, { "src/comum.mjs": "export const v = 5;\n" });
  a.g("add", "-A");
  a.g("-c", "rerere.enabled=true", "commit", "-q", "-m", "resolvido à mão");
  // Volta o ramo e deixa o verbo refazer: o rerere reaplica a resolução, e o verbo commita.
  a.g("reset", "-q", "--hard", antes);
  const r = a.cli();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.saida.acao, "main-juntada");
  assert.equal(readFileSync(path.join(a.ramo, "src/comum.mjs"), "utf8"), "export const v = 5;\n");
  // A conferência do trazer aceita o merge como qualquer merge de main (`mergesDoMainNoCiclo`).
  const m = r.saida.sha;
  const pais = a.g("rev-list", "--parents", "-n", "1", m).split(" ").slice(1);
  const ancestral = (x, y) => spawnSync("git", ["-C", a.ramo, "merge-base", "--is-ancestor", x, y]).status === 0;
  return import("../verbos.mjs").then((v) => {
    const aceitos = v.mergesDoMainNoCiclo({
      merges: [m],
      doMain: main,
      primeiroPaiAntes: () => ancestral(`${m}^1`, antes),
      paisDoMerge: () => pais.slice(1),
      paiNoMain: (p) => ancestral(p, main),
    });
    assert.equal(aceitos.has(m), true);
  });
});

test("juncao em caminho protegido pergunta mesmo com o rerere resolvendo", (t) => {
  const a = ambiente(t);
  const protegido = "db/migrations/20260101000000_fixture.sql";
  escrever(a.ramo, { [protegido]: "select 1;\n" });
  a.g("add", "-A");
  a.g("commit", "-q", "-m", "ramo cria a migration");
  a.g("push", "-q", "origin", "HEAD:refs/heads/base-comum");
  escrever(a.ramo, { [protegido]: "select 2;\n" });
  a.g("add", "-A");
  a.g("commit", "-q", "-m", "ramo muda");
  const antes = a.g("rev-parse", "HEAD");
  a.d("fetch", "-q", "origin", "base-comum");
  a.d("merge", "-q", "FETCH_HEAD");
  a.mainAnda({ [protegido]: "select 3;\n" });
  a.g("fetch", "-q", "origin");
  const main = a.g("rev-parse", "origin/main");
  // Resolução à mão, com o rerere ligado só neste comando: o rr-cache grava; depois o verbo reaplica sem conflito pendente.
  assert.throws(() => a.g("-c", "rerere.enabled=true", "merge", "--no-ff", "--no-commit", main));
  escrever(a.ramo, { [protegido]: "select 5;\n" });
  a.g("add", "-A");
  a.g("-c", "rerere.enabled=true", "commit", "-q", "-m", "resolvido à mão");
  a.g("reset", "-q", "--hard", antes);
  const r = a.cli();
  assert.notEqual(r.status, 0, `a mescla em caminho protegido não se commita sozinha: ${JSON.stringify(r.saida)} ${r.stderr}`);
  assert.match(r.stderr, /juntar-main-pergunta/);
  assert.throws(() => a.g("rev-parse", "-q", "--verify", "MERGE_HEAD"), "a mescla foi abortada");
  assert.equal(a.g("rev-parse", "HEAD"), antes, "nada foi commitado");
  assert.equal(readFileSync(path.join(a.ramo, protegido), "utf8"), "select 2;\n");
});

test("juncao com resolucao do rerere passa pela conferencia da trazida e lista os arquivos", (t) => {
  const a = ambiente(t);
  escrever(a.ramo, { "src/comum.mjs": "export const v = 2;\n" });
  a.g("add", "-A");
  a.g("commit", "-q", "-m", "ramo muda");
  const antes = a.g("rev-parse", "HEAD");
  a.mainAnda({ "src/comum.mjs": "export const v = 3;\n" });
  a.g("fetch", "-q", "origin");
  const main = a.g("rev-parse", "origin/main");
  // A resolução à mão grava o rr-cache; depois o verbo a reaplica sem conflito pendente.
  assert.throws(() => a.g("-c", "rerere.enabled=true", "merge", "--no-ff", "--no-commit", main));
  escrever(a.ramo, { "src/comum.mjs": "export const v = 5;\n" });
  a.g("add", "-A");
  a.g("-c", "rerere.enabled=true", "commit", "-q", "-m", "resolvido à mão");
  a.g("reset", "-q", "--hard", antes);
  const r = a.cli();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.saida.acao, "main-juntada");
  // A conferência da trazida rodou (sem ela o verbo perguntaria, falha fechada) e o commit lista o que o rerere resolveu.
  assert.deepEqual(r.saida.resolvidosPeloRerere, ["src/comum.mjs"]);
  const corpo = a.g("log", "-1", "--format=%B");
  assert.match(corpo, /O rerere resolveu 1 arquivo\(s\)/);
  assert.match(corpo, /^- src\/comum\.mjs$/m);
  assert.match(corpo, /Conducao-Junta-Main: [0-9a-f]{40}/);
  // O que a conferência da trazida acha (aqui, o que define a parada) vai ao aviso do operador, como no `trazer`.
  const a2 = ambiente(t);
  const hook = ".claude/hooks/gate-de-publicacao.js";
  escrever(a2.ramo, { [hook]: "export const v = 2;\n" });
  a2.g("add", "-A");
  a2.g("commit", "-q", "-m", "ramo cria o hook");
  a2.g("push", "-q", "origin", "HEAD:refs/heads/base-comum");
  escrever(a2.ramo, { [hook]: "export const v = 3;\n" });
  a2.g("add", "-A");
  a2.g("commit", "-q", "-m", "ramo muda o hook");
  const antes2 = a2.g("rev-parse", "HEAD");
  a2.d("fetch", "-q", "origin", "base-comum");
  a2.d("merge", "-q", "FETCH_HEAD");
  a2.mainAnda({ [hook]: "export const v = 4;\n" });
  a2.g("fetch", "-q", "origin");
  const main2 = a2.g("rev-parse", "origin/main");
  assert.throws(() => a2.g("-c", "rerere.enabled=true", "merge", "--no-ff", "--no-commit", main2));
  escrever(a2.ramo, { [hook]: "export const v = 6;\n" });
  a2.g("add", "-A");
  a2.g("-c", "rerere.enabled=true", "commit", "-q", "-m", "resolvido à mão");
  a2.g("reset", "-q", "--hard", antes2);
  const r2 = a2.cli();
  assert.equal(r2.status, 0, r2.stderr);
  assert.ok(r2.saida.avisoOperador?.some((l) => l.includes(hook) && l.includes("define-a-parada")), JSON.stringify(r2.saida));
  assert.deepEqual(r2.saida.resolvidosPeloRerere, [hook]);
});

test("commit da juncao recusado desfaz a mescla e o diff falho pergunta", (t) => {
  // (1) O pre-commit recusa o commit da junção: a mescla se desfaz e o verbo pergunta, sem MERGE_HEAD aberto.
  const a = ambiente(t);
  escrever(a.ramo, { "src/ramo.mjs": "export const r = 1;\n" });
  a.g("add", "-A");
  a.g("commit", "-q", "-m", "ramo anda");
  const antes = a.g("rev-parse", "HEAD");
  a.mainAnda({ "src/main.mjs": "export const m = 1;\n" });
  const hooks = path.join(a.raiz, "hooks");
  mkdirSync(hooks, { recursive: true });
  writeFileSync(path.join(hooks, "pre-commit"), "#!/bin/sh\necho recusado-pelo-teste >&2\nexit 1\n", { mode: 0o755 });
  a.g("config", "core.hooksPath", hooks);
  const r = a.cli();
  assert.notEqual(r.status, 0, `o commit recusado não vira junção: ${JSON.stringify(r.saida)}`);
  assert.match(r.stderr, /juntar-main-pergunta/);
  assert.match(r.stderr, /recusado/);
  assert.throws(() => a.g("rev-parse", "-q", "--verify", "MERGE_HEAD"), "a mescla foi desfeita, nenhum MERGE_HEAD aberto");
  assert.equal(a.g("rev-parse", "HEAD"), antes, "nada foi commitado");

  // (2) O `git diff --diff-filter=U` que falha não é "nada sem resolver": pergunta, também sem mescla aberta.
  const b = ambiente(t);
  escrever(b.ramo, { "src/comum.mjs": "export const v = 2;\n" });
  b.g("add", "-A");
  b.g("commit", "-q", "-m", "ramo muda");
  const antesB = b.g("rev-parse", "HEAD");
  b.mainAnda({ "src/comum.mjs": "export const v = 3;\n" });
  const bin = path.join(b.raiz, "bin");
  mkdirSync(bin, { recursive: true });
  const gitReal = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  writeFileSync(path.join(bin, "git"), `#!/bin/sh\ncase "$*" in *--diff-filter=U*) echo diff-quebrado >&2; exit 128;; esac\nexec ${gitReal} "$@"\n`, { mode: 0o755 });
  const rb = rodar(["juntar-main", "--repo", b.ramo, "--ciclo", CICLO], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GIT_TERMINAL_PROMPT: "0" } });
  assert.notEqual(rb.status, 0, `${rb.stdout} ${rb.stderr}`);
  assert.match(rb.stderr, /juntar-main-pergunta/);
  assert.throws(() => b.g("rev-parse", "-q", "--verify", "MERGE_HEAD"), "a mescla foi desfeita");
  assert.equal(b.g("rev-parse", "HEAD"), antesB);
});
