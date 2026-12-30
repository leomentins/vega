// destino: porta sempre
/**
 * publicacao-pelo-sim-do-ciclo.test.mjs — o sim do ciclo cobre toda publicação
 * declarada no plano que o operador autorizou (VEGA-38 T29, AC-VEGA38-12). Só a
 * que não estava lá pede o sim dele; a recusa do gate volta a quem conduz; a
 * task clínica segue com o `task-sensivel` dela.
 *
 * Hooks desligados no repo de teste (core.hooksPath=/dev/null); origin bare em pasta temporária.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { comPublicacaoPelaMaestra } from "../niveis.mjs";
import { lerConsentimentos, opcaoDaPublicacao } from "../consentimento.mjs";
import { lerPlanoNoCommit } from "../ler-plano.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(AQUI, "..", "conducao.mjs");
const CICLO = "TESTE-1-conducao";
const CAMINHO = `.agents/ciclo/teste/${CICLO}/canonico.md`;
const SIM = "sim, pode conduzir o ciclo";
const TELA = "app/telas/fichas/laudo/page.tsx";

function task(id, { publicacao = "não", steps = "faz", saida = `src/${id.toLowerCase()}.mjs`, estacao = "condutora" } = {}) {
  return [
    `#### ${id} — tarefa ${id}`,
    "",
    `- **Objetivo:** tarefa ${id}`,
    "- **satisfies:** [AC-TESTE1-1]",
    "- **Inputs:** `README.md`",
    `- **Outputs:** \`${saida}\` (create)`,
    `- **Estação:** ${estacao}`,
    "- **Independente:** sim",
    `- **Publicação:** ${publicacao}`,
    `- **Steps:** ${steps}`,
    `- **Verificação:** \`echo verificacao-${id}\`.`,
    "- **Esperado:** exit 0.",
    "- **Falha-se:** exit 1.",
    `- **Commit:** \`${CICLO}-F1/${id} — tarefa ${id}\``,
    "",
  ].join("\n");
}

const PUBLICA = { publicacao: "sim, aditiva", steps: "publica com `vercel --prod`" };

function canonico(tasks) {
  return [
    "---",
    `cycle: ${CICLO}`,
    "opened: 2026-10-23",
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
    ...tasks,
    "## 4. Pronto",
    "",
  ].join("\n");
}

/** Repo com o plano de `tasks` e o sim dado nele: o do ciclo, ou (`doCiclo: false`) só o da F1. */
function novoRepo(t, tasks, { doCiclo = true } = {}) {
  const raiz = pastaTemporaria("publicacao-pelo-sim-");
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const origin = path.join(raiz, "origin.git");
  execFileSync("git", ["init", "-q", "--bare", origin]);
  const dir = path.join(raiz, "condutora");
  mkdirSync(dir);
  const g = (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  g("init", "-q", "-b", "ciclo-teste");
  for (const [k, v] of [["core.hooksPath", "/dev/null"], ["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"]]) g("config", k, v);
  g("remote", "add", "origin", origin);
  mkdirSync(path.join(dir, path.dirname(CAMINHO)), { recursive: true });
  writeFileSync(path.join(dir, CAMINHO), canonico(tasks));
  g("add", CAMINHO);
  g("commit", "-q", "-m", "plano");
  const blob = g("rev-parse", `HEAD:${CAMINHO}`);
  g("commit", "-q", "--allow-empty", "-m", "Conducao: F1 autorizada", "-m", SIM, "-m", `Conducao-Plano: ${blob}${doCiclo ? "\nConducao-Ciclo: sim" : ""}\nConducao-Pergunta: p-00000000000000c1`);
  const sim = g("rev-parse", "HEAD");
  const cli = (...args) => spawnSync(process.execPath, [SCRIPT, ...args, "--repo", dir, "--ciclo", CICLO], { encoding: "utf8" });
  const proximo = () => {
    const r = cli("proximo");
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout.trim());
  };
  const conferir = (id, ...mais) => cli("registrar-conferencia", id, "--condutora", "--verificacao", "verde", "--publicacao", "feita", "--sessao", "m", ...mais);
  /** Re-plano depois do sim: o plano trocado, e a autorização herdada por ele (sem sim novo). */
  const replanejarEHerdar = (novas) => {
    writeFileSync(path.join(dir, CAMINHO), canonico(novas));
    g("commit", "-q", "-am", `${CICLO}-F1 — re-plano`);
    const h = proximo();
    assert.equal(h.acao, "herdar-autorizacao", JSON.stringify(h));
    const v = cli("herdar-autorizacao", "F1", "--nonce", h.nonce);
    assert.equal(v.status, 0, v.stderr);
  };
  return { dir, g, blob, sim, proximo, conferir, replanejarEHerdar };
}

test("a primeira publicação declarada no plano segue sem pergunta", (t) => {
  const r = novoRepo(t, [task("T1", PUBLICA), task("T2", PUBLICA)]);
  for (const id of ["T1", "T2"]) {
    const p = r.proximo();
    assert.equal(p.acao, "fazer-condutora", JSON.stringify(p));
    assert.equal(p.task, id);
    assert.equal(p.simParaPublicar, false);
    const c = r.conferir(id);
    assert.equal(c.status, 0, c.stderr);
    const s = JSON.parse(c.stdout.trim());
    assert.equal(s.acao, "conferida", c.stdout);
    const linha = `Publicada com o sim do ciclo: declarada no plano autorizado (origem ${r.sim})`;
    assert.ok(r.g("log", "-1", "--format=%B", s.sha).split("\n").includes(linha));
  }
  assert.deepEqual(lerConsentimentos(r.dir, { ciclo: CICLO }).filter((c) => c.caso === "publicacao-do-ciclo"), []);
});

test("publicação fora do plano autorizado pergunta", (t) => {
  const r = novoRepo(t, [task("T1"), task("T2", PUBLICA)]);
  r.replanejarEHerdar([task("T1", PUBLICA), task("T2", PUBLICA)]);
  const p = r.proximo();
  assert.equal(p.acao, "fazer-condutora", JSON.stringify(p));
  assert.equal(p.task, "T1");
  assert.equal(p.simParaPublicar, true);
  const sem = r.conferir("T1");
  assert.equal(sem.status, 1, sem.stdout);
  assert.match(sem.stderr, /sim-da-publicacao-ausente/);
  const texto = r.conferir("T1", "--sim", "pode publicar a T1");
  assert.match(texto.stderr, /sim-da-publicacao-ausente/);
  const opcao = opcaoDaPublicacao(CICLO, lerPlanoNoCommit(r.dir, "HEAD", CICLO).plano.porId.get("T1"));
  const com = r.conferir("T1", "--sim", opcao, "--pergunta", "p-00000000000000a1", "--sessao-da-maestra", "session_m");
  assert.equal(com.status, 0, com.stderr);
  // A que estava no plano do sim segue sem ele.
  assert.equal(r.proximo().simParaPublicar, false);
});

test("a recusa do gate volta à condutora com o motivo", (t) => {
  const r = novoRepo(t, [task("T1", PUBLICA)]);
  const p = r.proximo();
  assert.match(p.recusaDoGate, /volta a quem conduz com o que falta/);
  assert.match(p.recusaDoGate, /não é pergunta ao operador/);
  const m = comPublicacaoPelaMaestra(p, { niveis: 3, entrada: { maestra: "session_m" }, publicaNaConducao: true, perguntar: (x) => x });
  assert.match(m.publicacaoPelaMaestra.resposta, /em falhou, o que o gate disse que falta/);
  const falhou = m.publicacaoPelaMaestra.passos.find((x) => x.startsWith("com falhou:"));
  assert.match(falhou, /volta à condutora com o que falta.*sem pergunta ao operador/);
  // Nada gravado na recusa: o proximo devolve a mesma ação, nunca uma pergunta.
  assert.equal(r.proximo().acao, "fazer-condutora");
});

test("task clínica segue perguntando", (t) => {
  const r = novoRepo(t, [task("T1", { ...PUBLICA, saida: TELA, estacao: "servidor" }), task("T2", { estacao: "servidor" })], { doCiclo: false });
  // O sim em vigor passa a ser o de outra fase: a publicação declarada não dispensa o sim da tela clínica.
  r.g("commit", "-q", "--allow-empty", "-m", "Conducao: F2 autorizada", "-m", SIM, "-m", `Conducao-Plano: ${r.blob}`);
  const p = r.proximo();
  assert.equal(p.acao, "perguntar", JSON.stringify(p));
  assert.equal(p.motivo, "task-sensivel");
  assert.equal(p.task, "T1");
});
