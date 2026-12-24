/**
 * agents-md.test.mjs — o AGENTS.md leva qualquer agente aos verbos do contrato (VEGA-43 T19,
 * D-VEGA43-14, AC-VEGA43-13).
 *
 * NOMES DE TESTE SAO CONTRATO: conferidos por `assert-test-names.mjs --file/--name`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, "..", "..", "..", "..", "..", "..");
const LINHAS_ANTES = 63; // §2.2#12; cresce no máximo uma linha por verbo
const AGENTS = path.join(RAIZ, "AGENTS.md");
const fora = !existsSync(AGENTS) && "fora da fonte";
const VERBOS = ["marcar", "tomar", "entregar", "pergunta/comando.mjs abrir"];
const SCRIPT = path.resolve(AQUI, "..", "conducao.mjs");

test("o AGENTS.md cita os quatro verbos do contrato sem crescer além do índice", { skip: fora }, () => {
  const texto = readFileSync(AGENTS, "utf8");
  for (const v of VERBOS) assert.ok(texto.includes(v), `AGENTS.md não cita o verbo ${v}`);
  assert.ok(texto.includes(".claude/rules/"), "AGENTS.md perde o ponteiro das regras");
  assert.match(texto, /só de leitura/, "AGENTS.md não diz que a memória automática é só de leitura");
  const linhas = texto.split("\n").length - (texto.endsWith("\n") ? 1 : 0);
  assert.ok(linhas <= LINHAS_ANTES + VERBOS.length, `AGENTS.md tem ${linhas} linhas (teto ${LINHAS_ANTES + VERBOS.length})`);
});

test("o AGENTS.md diz que o marcar é de quem conduz", { skip: fora }, () => {
  const linha = readFileSync(AGENTS, "utf8").split("\n").find((l) => l.includes("conducao.mjs marcar"));
  assert.match(linha ?? "", /marcar` \(host e modelo; é de quem conduz o ciclo, na árvore que tem a posse\)/);
});

test("fora da árvore que tem a posse o marcar sai posse-alheia e não grava", (t) => {
  const dir = pastaTemporaria("conducao-agents-posse-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const g = (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  g("init", "-q", "-b", "ciclo-teste");
  for (const [k, v] of [["core.hooksPath", "/dev/null"], ["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"]]) g("config", k, v);
  mkdirSync(path.join(dir, ".vega"), { recursive: true });
  const declaracao = { esquema: 1, papel: "consumidor", versao: { corpo: "0.1.18" }, decisoes: { destino: "git", arquivo: ".vega/decisoes.jsonl" }, posse: { comando: ["node", "posse.mjs"] }, conducao: { projeto: "fixture", operadores: [{ handle: "op", nome: "Op" }], estado: { pasta: ".estado" }, log: { pasta: ".log" }, pergunta: { destino: "log" } } };
  writeFileSync(path.join(dir, ".vega", "declaracao.json"), JSON.stringify(declaracao));
  writeFileSync(path.join(dir, "posse.mjs"), 'console.log(JSON.stringify({ estado: "outra", motivo: "outra árvore" }));\n');
  g("add", "-A");
  g("commit", "-q", "-m", "base");
  const antes = g("rev-parse", "HEAD");
  const env = { ...process.env, SISTOLI_AGENTE: "orca", ALTAIR_CONDUCAO_LOG_DIR: path.join(dir, "log") };
  delete env.CLAUDECODE;
  const r = spawnSync(process.execPath, [SCRIPT, "marcar", "T5", "--modelo", "opus-5", "--repo", dir, "--ciclo", "TESTE-1-conducao"], { encoding: "utf8", env });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /posse-alheia|não é a dona da posse/);
  assert.equal(g("rev-parse", "HEAD"), antes);
});
