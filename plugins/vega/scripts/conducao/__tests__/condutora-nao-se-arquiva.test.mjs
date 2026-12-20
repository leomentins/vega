/**
 * condutora-nao-se-arquiva.test.mjs — a rede de arquivamento nunca emite `arquivar` da sessão que
 * conduz (hotfix condutora-nao-se-arquiva, 19/12/2026).
 *
 * O caso real (F2 do VEGA-42): a condutora gravou `Conducao: T37 conferida` com
 * `Conducao-Sessao-Filha` igual ao id dela mesma. Desde então o `proximo` emitia só o `arquivar`
 * da própria condutora e o laço não andava; a única saída seria declará-la `ARCHIVED` na entrada,
 * o que é falso. Agora a sessão de quem conduz (o `sessaoMaestra` da entrada, ou a da árvore do
 * ciclo pela pasta da ponte) sai da rede, e a ação seguinte leva `avisoQuemConduz` com o remédio
 * (`corrigir-sessao`). A forma das marcas gravadas não muda.
 *
 * Hooks desligados no repo de teste (core.hooksPath=/dev/null).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(AQUI, "..", "conducao.mjs");
const CICLO = "TESTE-1-conducao";
const CAMINHO = `.agents/ciclo/teste/${CICLO}/canonico.md`;
const CONDUTORA = "session_COND0000000042";
const OPERARIA = "session_OPER0000000042";

function task(id) {
  return [
    `#### ${id} — tarefa ${id}`,
    "",
    `- **Objetivo:** tarefa ${id}`,
    "- **satisfies:** [AC-TESTE1-1]",
    "- **Inputs:** `README.md`",
    `- **Outputs:** \`src/${id.toLowerCase()}.mjs\` (create)`,
    "- **Estação:** servidor",
    "- **Independente:** sim",
    "- **Steps:** faz",
    `- **Verificação:** \`echo verificacao-${id}\`.`,
    "- **Esperado:** exit 0.",
    "- **Falha-se:** exit 1.",
    `- **Commit:** \`${CICLO}-F1/${id} — tarefa ${id}\``,
    "",
  ].join("\n");
}

const CANONICO = [
  "---",
  `cycle: ${CICLO}`,
  "opened: 2026-10-31",
  "---",
  "",
  "## 1. Goal",
  "",
  "### 1.5 Modo de Execução",
  "",
  "**Largura do ciclo:** 1",
  "",
  "## 3. Tasks",
  "",
  "### F1 — fase F1 (**Modelo:** sonnet)",
  "",
  task("T1"),
  task("T2"),
  "## 4. Pronto",
  "",
].join("\n");

/**
 * Repo com a T1 conferida gravando `sessaoGravada` como operária. `ponte` põe a árvore do ciclo
 * na pasta da ponte da condutora (`.claude/worktrees/bridge-cse_<X>`), como o app a cria.
 */
function novoRepo(t, { sessaoGravada = CONDUTORA, ponte = false } = {}) {
  const raiz = pastaTemporaria("conducao-condutora-nao-se-arquiva-");
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const origin = path.join(raiz, "origin.git");
  execFileSync("git", ["init", "-q", "--bare", origin]);
  const dir = ponte ? path.join(raiz, "sistoli", ".claude", "worktrees", `bridge-cse_${CONDUTORA.slice("session_".length)}`) : path.join(raiz, "condutora");
  mkdirSync(dir, { recursive: true });
  const g = (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  g("init", "-q", "-b", "ciclo-teste");
  for (const [k, v] of [["core.hooksPath", "/dev/null"], ["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"]])
    g("config", k, v);
  g("remote", "add", "origin", origin);
  mkdirSync(path.join(dir, path.dirname(CAMINHO)), { recursive: true });
  writeFileSync(path.join(dir, CAMINHO), CANONICO);
  writeFileSync(path.join(dir, "README.md"), "fixture\n");
  g("add", "-A");
  g("commit", "-q", "-m", "plano");
  const vazio = (...linhas) => g("commit", "-q", "--allow-empty", ...linhas.flatMap((l) => ["-m", l]));
  vazio("Conducao: F1 autorizada", "sim do operador, no turno dele", `Conducao-Plano: ${g("rev-parse", `HEAD:${CAMINHO}`)}`);
  const marcador = g("commit-tree", g("rev-parse", "HEAD^{tree}"), "-p", g("rev-parse", "HEAD"), "-m", "Conducao: abrir T1 tentativa 1 nonce a862de61ca4106f4");
  g("update-ref", `refs/conducao-local/${CICLO}/T1/1`, marcador);
  // A marca como o VEGA-42 a gravou: a sessão de quem conduz no lugar da operária.
  vazio("Conducao: T1 conferida", `Conducao-Task: T1\nConducao-Sha-Filha: abcdef12\nConducao-Sessao-Filha: ${sessaoGravada}\nConducao-Nonce: a862de61ca4106f4`);
  const rodar = (verbo, ...args) => spawnSync(process.execPath, [SCRIPT, verbo, ...args, "--repo", dir, "--ciclo", CICLO], { encoding: "utf8" });
  const proximo = (entrada) => {
    const r = rodar("proximo", "--entrada", JSON.stringify(entrada));
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout.trim().split("\n").at(-1));
  };
  return { proximo, rodar, dir, vazio };
}

test("o caso do VEGA-42: marca com a condutora e sessaoMaestra = ela ⇒ nada de arquivar dela mesma; o laço segue com aviso", (t) => {
  const r = novoRepo(t);
  const p = r.proximo({ filhas: [], tetoPonte: 4, sessaoMaestra: CONDUTORA });
  assert.notEqual(p.acao, "arquivar", JSON.stringify(p));
  assert.equal(p.acao, "abrir", JSON.stringify(p));
  assert.deepEqual(p.tarefas.map((x) => x.task), ["T2"]);
  assert.match(p.avisoQuemConduz ?? "", new RegExp(`T1[\\s\\S]*${CONDUTORA}[\\s\\S]*corrigir-sessao T1 --de ${CONDUTORA}`), JSON.stringify(p));
});

test("a outra grafia do id (cse_<X>) também é de quem conduz", (t) => {
  const r = novoRepo(t);
  const p = r.proximo({ filhas: [], tetoPonte: 4, sessaoMaestra: `cse_${CONDUTORA.slice("session_".length)}` });
  assert.equal(p.acao, "abrir", JSON.stringify(p));
  assert.ok(p.avisoQuemConduz, JSON.stringify(p));
});

test("a condutora que se lista em filhas, com aviso e sem ARCHIVED, também não é arquivada", (t) => {
  const r = novoRepo(t);
  const p = r.proximo({ filhas: [{ sessao: CONDUTORA, task: "T1", tentativa: 1, nonce: "a862de61ca4106f4", estado: "idle", aviso: "T1-OK abcdef12 a862de61ca4106f4" }], tetoPonte: 4, sessaoMaestra: CONDUTORA });
  assert.notEqual(p.acao, "arquivar", JSON.stringify(p));
});

test("sem sessaoMaestra, a árvore do ciclo na pasta da ponte diz quem conduz", (t) => {
  const r = novoRepo(t, { ponte: true });
  const p = r.proximo({ filhas: [], tetoPonte: 4 });
  assert.notEqual(p.acao, "arquivar", JSON.stringify(p));
  assert.ok(p.avisoQuemConduz, JSON.stringify(p));
});

test("contraprova: a marca com a operária segue arquivando a operária, sem aviso", (t) => {
  const r = novoRepo(t, { sessaoGravada: OPERARIA });
  const p = r.proximo({ filhas: [], tetoPonte: 4, sessaoMaestra: CONDUTORA });
  assert.equal(p.acao, "arquivar", JSON.stringify(p));
  assert.equal(p.sessao, OPERARIA);
  assert.equal(p.avisoQuemConduz, undefined);
});

test("contraprova: sem sessaoMaestra e fora da ponte, a leitura é a de antes (a rede não adivinha quem conduz)", (t) => {
  const r = novoRepo(t);
  const p = r.proximo({ filhas: [], tetoPonte: 4 });
  assert.equal(p.acao, "arquivar", JSON.stringify(p));
  assert.equal(p.sessao, CONDUTORA);
});

test("passar não conta quem conduz como filha viva da fronteira", (t) => {
  const r = novoRepo(t);
  r.vazio("Conducao: F1 sessao encerrada", "Conducao-Encerrada: F1\nConducao-Nonce: abcd1234abcd1234\nConducao-Depois: passar");
  const nota = path.join(r.dir, "..", "nota.md");
  writeFileSync(nota, "## Objetivo\n\nx\n");
  const s = r.rodar("passar", "F1", "--nota", nota, "--entrada", JSON.stringify({ filhas: [], sessaoMaestra: CONDUTORA }));
  assert.doesNotMatch(s.stdout + s.stderr, new RegExp(`filha ${CONDUTORA} viva`), s.stdout + s.stderr);
  // Contraprova: sem o sessaoMaestra a recusa é a de antes, pela "filha" viva no git.
  const antes = r.rodar("passar", "F1", "--nota", nota, "--entrada", JSON.stringify({ filhas: [] }));
  assert.match(antes.stdout + antes.stderr, new RegExp(CONDUTORA));
});
