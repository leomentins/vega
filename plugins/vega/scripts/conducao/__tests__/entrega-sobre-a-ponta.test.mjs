/**
 * entrega-sobre-a-ponta.test.mjs — a operária entrega sobre a ponta do ramo e o `trazer` reconhece a tentativa refeita
 * (VEGA-42 T36; AC-VEGA42-2; D-VEGA42-24). Antes de avisar, a operária busca `refs/conducao/<ciclo>/copia` e refaz os
 * commits dela por rebase (o marcador da tentativa vai junto, com sha novo): o `trazer` traz por avanço rápido; se o ramo
 * andou depois, por cópia commit a commit, sem pergunta; faixa refeita sem o marcador da tentativa pergunta; tentativa sem
 * rebase segue como antes. Fixture sintética, sem dado de paciente.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { caminhoDoContrato, trazer } from "../git-conducao.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const CICLO_REAL = "TESTE-36-entrega";
const CANONICO_REAL = `.agents/ciclo/teste/${CICLO_REAL}/canonico.md`;
const SCRIPT = path.resolve(import.meta.dirname, "..", "conducao.mjs");

function canonicoReal() {
  return [
    "---",
    `cycle: ${CICLO_REAL}`,
    "opened: 2026-12-19",
    "---",
    "",
    "## 1. Goal",
    "",
    "### 1.5 Modo de Execução",
    "",
    "**Largura do ciclo:** 3",
    "",
    "## 3. Tasks",
    "",
    "### F1 — fase F1 (**Modelo:** sonnet)",
    "",
    "#### T1 — tarefa T1",
    "",
    "- **Objetivo:** tarefa T1",
    "- **satisfies:** [AC-TESTE1-1]",
    "- **Inputs:** `README.md`",
    "- **Outputs:** `README.md` (modify)",
    "- **Estação:** servidor",
    "- **Independente:** sim",
    "- **Steps:** faz",
    "- **Verificação:** `echo verificacao-T1`.",
    "- **Esperado:** exit 0.",
    "- **Falha-se:** exit 1.",
    `- **Commit:** \`${CICLO_REAL}-F1/T1 — tarefa T1\``,
    "",
    "## 4. Pronto",
    "",
  ].join("\n");
}

/**
 * Origin bare + árvore da maestra + clone da filha. A maestra e a filha mudam o MESMO trecho do README depois da
 * abertura da T1, e o `trazer` real bate em conflito de cherry-pick. `outroTexto` troca o que a filha escreve.
 */
function ambienteDoConflito(t, { textoDaFilha = "filha\n" } = {}) {
  const raiz = pastaTemporaria("conflito-do-trazer-");
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const em = (dir) => (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const configurar = (g) => {
    g("config", "core.hooksPath", "/dev/null");
    g("config", "user.name", "teste");
    g("config", "user.email", "teste@example.invalid");
    g("config", "commit.gpgsign", "false");
  };
  const escrever = (dir, arquivos) => {
    for (const [p, c] of Object.entries(arquivos)) {
      mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
      writeFileSync(path.join(dir, p), c);
    }
  };
  const contrato = caminhoDoContrato() ?? ".claude/skills/vega/skills/conducao/references/contrato.md";
  const origin = path.join(raiz, "origin.git");
  execFileSync("git", ["init", "-q", "--bare", origin]);
  const maestra = path.join(raiz, "maestra");
  mkdirSync(maestra);
  const g = em(maestra);
  g("init", "-q", "-b", "ciclo-teste");
  configurar(g);
  g("remote", "add", "origin", origin);
  escrever(maestra, { "README.md": "base\n", [CANONICO_REAL]: canonicoReal(), [contrato]: readFileSync(path.resolve(import.meta.dirname, "../../../skills/conducao/references/contrato.md"), "utf8") });
  g("add", "-A");
  g("commit", "-q", "-m", "plano");
  g("commit", "-q", "--allow-empty", "-m", "Conducao: ciclo niveis 2", "-m", "Conducao-Niveis: 2");
  g("push", "-q", "origin", "ciclo-teste");
  const filha = path.join(raiz, "filha");
  execFileSync("git", ["clone", "-q", origin, filha]);
  const f = em(filha);
  configurar(f);
  const cli = (...args) => spawnSync(process.execPath, [SCRIPT, ...args, "--repo", maestra, "--ciclo", CICLO_REAL], { encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  const aberta = cli("autorizar-ciclo", "F1", "--sim", "sim, pode tocar a F1", "--pergunta", "p-00000000000000a1");
  assert.equal(aberta.status, 0, aberta.stderr);
  const abre = cli("abrir", "T1", "--tentativa", "1", "--nonce", "nonceT32", "--modo-maestra", "auto");
  assert.equal(abre.status, 0, abre.stderr + abre.stdout);
  // A maestra anda no README; a filha, que partiu da abertura, muda o mesmo trecho: o cherry-pick conflita.
  escrever(maestra, { "README.md": "maestra\n" });
  g("add", "-A");
  g("commit", "-q", "-m", "a maestra anda no README");
  const ref = `refs/conducao/${CICLO_REAL}/T1/1`;
  f("fetch", "-q", "origin", `+${ref}:refs/remotes/tentativa`);
  f("checkout", "-q", "--detach", "refs/remotes/tentativa");
  escrever(filha, { "README.md": textoDaFilha });
  f("add", "-A");
  f("commit", "-q", "-m", `${CICLO_REAL}-F1/T1 — trabalho`);
  f("push", "-q", "origin", `HEAD:${ref}`);
  return { maestra, g, raiz, cli };
}


function ambienteDaEntrega(t) {
  const raiz = pastaTemporaria("entrega-sobre-a-ponta-");
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const em = (dir) => (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const configurar = (g) => {
    g("config", "core.hooksPath", "/dev/null");
    g("config", "user.name", "teste");
    g("config", "user.email", "teste@example.invalid");
    g("config", "commit.gpgsign", "false");
  };
  const escrever = (dir, arquivos) => {
    for (const [p, c] of Object.entries(arquivos)) {
      mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
      writeFileSync(path.join(dir, p), c);
    }
  };
  const contrato = caminhoDoContrato() ?? ".claude/skills/vega/skills/conducao/references/contrato.md";
  const origin = path.join(raiz, "origin.git");
  execFileSync("git", ["init", "-q", "--bare", origin]);
  const maestra = path.join(raiz, "maestra");
  mkdirSync(maestra);
  const g = em(maestra);
  g("init", "-q", "-b", "ciclo-teste");
  configurar(g);
  g("remote", "add", "origin", origin);
  escrever(maestra, { "README.md": "base\n", [CANONICO_REAL]: canonicoReal(), [contrato]: readFileSync(path.resolve(import.meta.dirname, "../../../skills/conducao/references/contrato.md"), "utf8") });
  g("add", "-A");
  g("commit", "-q", "-m", "plano");
  g("commit", "-q", "--allow-empty", "-m", "Conducao: ciclo niveis 2", "-m", "Conducao-Niveis: 2");
  g("push", "-q", "origin", "ciclo-teste");
  const filha = path.join(raiz, "filha");
  execFileSync("git", ["clone", "-q", origin, filha]);
  const f = em(filha);
  configurar(f);
  const cli = (...args) => spawnSync(process.execPath, [SCRIPT, ...args, "--repo", maestra, "--ciclo", CICLO_REAL], { encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  const aberta = cli("autorizar-ciclo", "F1", "--sim", "sim, pode tocar a F1", "--pergunta", "p-00000000000000a1");
  assert.equal(aberta.status, 0, aberta.stderr);
  const abre = cli("abrir", "T1", "--tentativa", "1", "--nonce", "nonceT36", "--modo-maestra", "auto");
  assert.equal(abre.status, 0, abre.stderr + abre.stdout);
  const ref = `refs/conducao/${CICLO_REAL}/T1/1`;
  const copia = `refs/conducao/${CICLO_REAL}/copia`;
  // O que a maestra faz no ramo e empurra como cópia (só avança).
  const andar = (arquivo) => {
    escrever(maestra, { [arquivo]: `${arquivo}\n` });
    g("add", "-A");
    g("commit", "-q", "-m", `a maestra anda em ${arquivo}`);
  };
  const empurrarCopia = () => g("push", "-q", "origin", `HEAD:${copia}`);
  // A filha parte da tentativa aberta; `rebase` refaz o trabalho sobre a cópia antes de avisar.
  const filhaTrabalha = ({ rebase }) => {
    f("fetch", "-q", "origin", `+${ref}:refs/remotes/tentativa`);
    f("checkout", "-q", "--detach", "refs/remotes/tentativa");
    escrever(filha, { "feito.txt": "filha\n" });
    f("add", "-A");
    f("commit", "-q", "-m", `${CICLO_REAL}-F1/T1 — trabalho`);
    if (rebase) {
      f("fetch", "-q", "origin", `+${copia}:refs/remotes/copia`);
      f("rebase", "-q", "refs/remotes/copia");
    }
    entregar();
  };
  // O rebase reescreve o marcador, então a referência da tentativa só aceita o push com a trava (lease) sobre o valor visto.
  const entregar = () => {
    const visto = f("rev-parse", "refs/remotes/tentativa");
    f("push", "-q", `--force-with-lease=${ref}:${visto}`, "origin", `HEAD:${ref}`);
  };
  return { maestra, g, raiz, cli, f, filha, escrever, andar, empurrarCopia, filhaTrabalha, entregar, ref, copia };
}


test("tentativa refeita sobre a copia do ramo traz por avanco rapido", (t) => {
  const a = ambienteDaEntrega(t);
  a.andar("outra.txt");
  a.empurrarCopia();
  a.filhaTrabalha({ rebase: true });
  const saida = trazer({ repo: a.maestra, ciclo: CICLO_REAL, task: "T1", tentativa: 1 });
  assert.equal(saida.modo, "fast-forward", JSON.stringify(saida));
  assert.notEqual(saida.acao, "perguntar", JSON.stringify(saida));
  assert.ok(saida.marcadorOriginal, "o marcador original fica registrado na saída");
  assert.notEqual(saida.marcadorOriginal, saida.marcador, "o marcador refeito tem outro sha");
  // O ramo ficou exatamente na ponta da operária: o sha do carimbo dela é o que o ramo tem.
  assert.equal(a.g("rev-parse", "HEAD"), a.f("rev-parse", "HEAD"));
  assert.equal(readFileSync(path.join(a.maestra, "feito.txt"), "utf8"), "filha\n");
  assert.equal(readFileSync(path.join(a.maestra, "outra.txt"), "utf8"), "outra.txt\n");
});

test("ramo que andou depois do rebase traz por copia sem pergunta", (t) => {
  const a = ambienteDaEntrega(t);
  a.andar("outra.txt");
  a.empurrarCopia();
  a.filhaTrabalha({ rebase: true });
  a.andar("depois.txt"); // a corrida: o ramo anda entre o rebase e o trazer
  const saida = trazer({ repo: a.maestra, ciclo: CICLO_REAL, task: "T1", tentativa: 1 });
  assert.equal(saida.modo, "cherry-pick", JSON.stringify(saida));
  assert.notEqual(saida.acao, "perguntar", JSON.stringify(saida));
  assert.equal(readFileSync(path.join(a.maestra, "feito.txt"), "utf8"), "filha\n");
  assert.equal(readFileSync(path.join(a.maestra, "depois.txt"), "utf8"), "depois.txt\n");
});

test("faixa refeita sem o marcador da tentativa pergunta", (t) => {
  const a = ambienteDaEntrega(t);
  a.andar("outra.txt");
  a.empurrarCopia();
  // A filha larga o marcador: parte da cópia e commita o trabalho direto.
  a.f("fetch", "-q", "origin", `+${a.ref}:refs/remotes/tentativa`);
  a.f("fetch", "-q", "origin", `+${a.copia}:refs/remotes/copia`);
  a.f("checkout", "-q", "--detach", "refs/remotes/copia");
  a.escrever(a.filha, { "feito.txt": "filha\n" });
  a.f("add", "-A");
  a.f("commit", "-q", "-m", `${CICLO_REAL}-F1/T1 — trabalho`);
  a.entregar();
  const saida = trazer({ repo: a.maestra, ciclo: CICLO_REAL, task: "T1", tentativa: 1 });
  assert.equal(saida.acao, "perguntar", JSON.stringify(saida));
  assert.equal(saida.motivo, "ponta-nao-descende-do-marcador");
});

test("tentativa sem rebase segue trazida como hoje", (t) => {
  const a = ambienteDaEntrega(t);
  a.filhaTrabalha({ rebase: false });
  const saida = trazer({ repo: a.maestra, ciclo: CICLO_REAL, task: "T1", tentativa: 1 });
  assert.equal(saida.modo, "fast-forward", JSON.stringify(saida));
  assert.equal(saida.marcadorOriginal, undefined, "sem rebase não há marcador refeito");
  // O ramo andou depois, sem rebase da filha: cópia commit a commit, como antes.
  const b = ambienteDaEntrega(t);
  b.filhaTrabalha({ rebase: false });
  b.andar("depois.txt");
  const s2 = trazer({ repo: b.maestra, ciclo: CICLO_REAL, task: "T1", tentativa: 1 });
  assert.equal(s2.modo, "cherry-pick", JSON.stringify(s2));
  assert.equal(s2.marcadorOriginal, undefined);
});
