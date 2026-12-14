/**
 * replano-do-diff.test.mjs — o re-plano que nasce da resposta escreve os Outputs a partir do diff
 * da tentativa, e a auditoria não acusa trailer ausente na marca do re-plano da maestra
 * (VEGA-39 T21, AC-VEGA39-7; item 3 do LABS-24 e defeito 7 do LABS-23).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { outputsDoReplano } from "../git-conducao.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(AQUI, "..", "conducao.mjs");
const CICLO = "TESTE-21-replano";

test("os Outputs do re-plano somam os da task e o que o diff mudou fora deles, sem repetir", () => {
  const r = outputsDoReplano(["src/t2.mjs", "docs/a.md"], ["db/migrations/1.sql", "src/t2.mjs", "docs/b.md"]);
  assert.deepEqual(r.caminhos, ["src/t2.mjs", "docs/a.md", "db/migrations/1.sql", "docs/b.md"]);
  assert.equal(r.linha, "- **Outputs:** `src/t2.mjs` · `docs/a.md` · `db/migrations/1.sql` · `docs/b.md`");
});

test("diff sem nada fora dos Outputs deixa os Outputs como estão", () => {
  const r = outputsDoReplano(["src/t2.mjs"], []);
  assert.deepEqual(r.caminhos, ["src/t2.mjs"]);
  assert.equal(r.linha, "- **Outputs:** `src/t2.mjs`");
});

function repoComTask() {
  const dir = pastaTemporaria("replano-do-diff-");
  const g = (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  g("init", "-q", "-b", `ciclo-${CICLO}`);
  g("config", "core.hooksPath", "/dev/null");
  g("config", "user.name", "teste");
  g("config", "user.email", "teste@example.invalid");
  g("config", "commit.gpgsign", "false");
  const caminho = `.agents/ciclo/teste/${CICLO}/canonico.md`;
  mkdirSync(path.join(dir, path.dirname(caminho)), { recursive: true });
  const bloco = (id) => [
    `#### ${id} — tarefa ${id}`, "", `- **Objetivo:** tarefa ${id}`, "- **satisfies:** [AC-TESTE-1]", "- **Inputs:** `README.md`",
    `- **Outputs:** \`src/${id.toLowerCase()}.mjs\` (create)`, "- **Steps:** faz", `- **Verificação:** \`echo ${id}\`.`, "- **Esperado:** exit 0.",
    "- **Falha-se:** exit 1.", `- **Commit:** \`${CICLO}-F1/${id} — tarefa ${id}\``, "",
  ].join("\n");
  writeFileSync(path.join(dir, caminho), ["---", `cycle: ${CICLO}`, "---", "", "## 3. Tasks", "", "### F0 — a (**Modelo:** sonnet)", "", bloco("T1"), "### F1 — b (**Modelo:** sonnet)", "", bloco("T2"), "## 4. Pronto", ""].join("\n"));
  g("add", caminho);
  g("commit", "-q", "-m", "plano");
  const vazio = (...l) => g("commit", "-q", "--allow-empty", ...l.flatMap((x) => ["-m", x]));
  vazio(`Conducao: F1 autorizada`, "sim", `Conducao-Plano: ${g("rev-parse", `HEAD:${caminho}`)}`);
  return { dir, g, vazio, limpar: () => rmSync(dir, { recursive: true, force: true }) };
}

function auditar(r) {
  const nota = path.join(r.dir, "nota.md");
  writeFileSync(nota, `# pre-condicoes\n\nciclo_conduzido: ${CICLO}\nramo: ciclo-${CICLO}\nprecondicoes: todas\n`);
  const o = spawnSync(process.execPath, [SCRIPT, "auditar", "--nota", nota, "--repo", r.dir], { encoding: "utf8" });
  return { status: o.status, json: JSON.parse(o.stdout.split("\n").filter(Boolean)[0]) };
}

const COMUNS = "Conducao-Task: T2\nConducao-Verificacao: verde\nConducao-Publicacao: nao-se-aplica";

test("a marca do re-plano da maestra, com Replano-Pergunta, passa sem trailer de filha", (t) => {
  const r = repoComTask();
  t.after(r.limpar);
  r.vazio("Conducao: T2 conferida", `${COMUNS}\nReplano-Pergunta: p-0123456789abcdef`);
  const a = auditar(r);
  assert.equal(a.status, 0, JSON.stringify(a.json));
  assert.deepEqual(a.json.violacoes, []);
});

test("sem Replano-Pergunta a mesma marca segue acusando os trailers de filha", (t) => {
  const r = repoComTask();
  t.after(r.limpar);
  r.vazio("Conducao: T2 conferida", COMUNS);
  const a = auditar(r);
  assert.equal(a.status, 1);
  const v = a.json.violacoes.find((x) => x.regra === "trailers-ausentes");
  assert.deepEqual(v?.trailers, ["Conducao-Sha-Filha", "Conducao-Sessao-Filha", "Conducao-Nonce"]);
});

test("com Replano-Pergunta os trailers comuns continuam cobrados", (t) => {
  const r = repoComTask();
  t.after(r.limpar);
  r.vazio("Conducao: T2 conferida", "Conducao-Task: T2\nReplano-Pergunta: p-0123456789abcdef");
  const a = auditar(r);
  const v = a.json.violacoes.find((x) => x.regra === "trailers-ausentes");
  assert.deepEqual(v?.trailers, ["Conducao-Verificacao", "Conducao-Publicacao"]);
});
