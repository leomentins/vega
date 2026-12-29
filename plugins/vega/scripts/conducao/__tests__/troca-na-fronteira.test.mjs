/**
 * troca-na-fronteira.test.mjs — a condutora que assumiu por troca de conta ou de
 * estação depois do encerramento da fase já é a sessão nova que a passagem
 * garante (hotfix vega-troca-de-comando).
 *
 * O caso real: a conta que saía encerrou a fase com `Conducao-Depois: passar`,
 * rodou o `entregar` e soltou a posse; a condutora da fase seguinte, na outra
 * conta, rodou o `assumir`, e o `proximo` dela emitiu o `passar` da fase
 * encerrada: nota de passagem e uma segunda condutora, só para confirmar.
 *
 * A ligação é o marco da troca (`gravarTroca`), que o `assumir` grava no HEAD.
 * destino: porta com memória
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { resumoDaPassagem } from "../conducao.mjs";
import { passagemAberta } from "../git-conducao.mjs";
import { gravarTroca, lerMarcas } from "../marcas.mjs";
import { passagemDaHerdeira } from "../pre-voo.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(AQUI, "..", "conducao.mjs");
const CICLO = "TESTE-1-conducao";
const CAMINHO = `.agents/ciclo/teste/${CICLO}/canonico.md`;

const task = (id, fase) =>
  [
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
    `- **Commit:** \`${CICLO}-${fase}/${id} — tarefa ${id}\``,
    "",
  ].join("\n");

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
  task("T1", "F1"),
  "### F2 — fase F2 (**Modelo:** sonnet)",
  "",
  task("T2", "F2"),
  "## 4. Pronto",
  "",
].join("\n");

function novoRepo(t) {
  const raiz = pastaTemporaria("conducao-troca-na-fronteira-");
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
  writeFileSync(path.join(dir, CAMINHO), CANONICO);
  writeFileSync(path.join(dir, "README.md"), "fixture\n");
  g("add", "-A");
  g("commit", "-q", "-m", "plano");
  const vazio = (...linhas) => g("commit", "-q", "--allow-empty", ...linhas.flatMap((l) => ["-m", l]));
  vazio("Conducao: ciclo niveis 3", "Conducao-Niveis: 3");
  vazio("Conducao: F1 autorizada", `Conducao-Plano: ${g("rev-parse", `HEAD:${CAMINHO}`)}\nConducao-Ciclo: sim`);
  const marcador = g("commit-tree", g("rev-parse", "HEAD^{tree}"), "-p", g("rev-parse", "HEAD"), "-m", "Conducao: abrir T1 tentativa 1 nonce nonceT1a");
  g("update-ref", `refs/conducao-local/${CICLO}/T1/1`, marcador);
  vazio("Conducao: T1 conferida", "Conducao-Task: T1\nConducao-Sha-Filha: abcdef12\nConducao-Sessao-Filha: s-T1\nConducao-Nonce: nonceT1a");
  const encerrar = () => vazio("Conducao: F1 sessao encerrada", "Conducao-Encerrada: F1\nConducao-Nonce: abcd1234abcd1234\nConducao-Depois: passar");
  const emPassagem = (fase = "F1") =>
    vazio(`Conducao: ${fase} em passagem`, `Conducao-Passagem: ${fase}\nConducao-Nota: notes/passagem-${fase}-1.md\nConducao-Epoca: 1\nConducao-Lock: lock-velho\nConducao-Ramo: ciclo-teste`);
  const proximo = (entrada = {}) => {
    const r = spawnSync(process.execPath, [SCRIPT, "proximo", "--entrada", JSON.stringify({ filhas: [{ sessao: "s-T1", estado: "archived" }], tetoPonte: 4, ...entrada }), "--repo", dir, "--ciclo", CICLO], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout.trim());
  };
  const resumo = (posse = { estado: "dona", epoca: 1 }) => resumoDaPassagem(dir, CICLO, lerMarcas(dir, "HEAD", CICLO), { lerPosse: () => posse });
  return { dir, g, vazio, encerrar, emPassagem, proximo, resumo };
}

const autorizaF2 = (p) => {
  assert.equal(p.acao, "herdar-autorizacao", JSON.stringify(p));
  assert.equal(p.fase, "F2");
};
const passaF1 = (p) => {
  assert.equal(p.acao, "passar", JSON.stringify(p));
  assert.equal(p.fase, "F1");
};

test("encerrada com depois=passar, troca assumida depois ⇒ a fase seguinte, sem passar de novo", (t) => {
  const r = novoRepo(t);
  r.encerrar();
  passaF1(r.proximo()); // contraprova: sem a troca, a condutora que encerrou passa
  assert.equal(gravarTroca(r.dir, CICLO, "lock-novo"), true);
  autorizaF2(r.proximo());
});

test("assumir no meio da fase não vira passagem da fase que ainda não encerrou", (t) => {
  const r = novoRepo(t);
  gravarTroca(r.dir, CICLO, "lock-novo");
  r.encerrar();
  passaF1(r.proximo());
});

test("assumir repetido com a mesma posse não anda o marco: a condutora que encerrou segue passando", (t) => {
  const r = novoRepo(t);
  gravarTroca(r.dir, CICLO, "lock-novo");
  r.encerrar();
  assert.equal(gravarTroca(r.dir, CICLO, "lock-novo"), false);
  passaF1(r.proximo());
});

test("a posse que volta à árvore de onde saiu não conta como passagem, mas esconde as operárias de antes", (t) => {
  const r = novoRepo(t);
  r.encerrar();
  assert.equal(gravarTroca(r.dir, CICLO, "lock-novo", { volta: true }), true);
  passaF1(r.proximo());
  assert.ok(lerMarcas(r.dir, "HEAD", CICLO).every((m) => m.antesDaTroca));
  // A mesma posse não ganha dois marcos, um de cada tipo.
  assert.equal(gravarTroca(r.dir, CICLO, "lock-novo"), false);
  // Uma troca de verdade, depois, vale.
  assert.equal(gravarTroca(r.dir, CICLO, "lock-de-outra"), true);
  autorizaF2(r.proximo());
});

test("o marco de outro ciclo não vale aqui", (t) => {
  const r = novoRepo(t);
  r.encerrar();
  gravarTroca(r.dir, "OUTRO-1-ciclo", "lock-novo");
  passaF1(r.proximo());
});

test("passagem já aberta na fronteira: a troca a fecha, e quem assumiu segue na fase seguinte", (t) => {
  const r = novoRepo(t);
  r.encerrar();
  r.emPassagem();
  // Contraprova: aberta e dona pela época da nota, a regra a leria como a anterior e pediria outra condutora.
  assert.equal(r.resumo().aberta?.fase, "F1");
  assert.ok(passagemAberta(lerMarcas(r.dir, "HEAD", CICLO)));
  gravarTroca(r.dir, CICLO, "lock-novo");
  const depois = r.resumo();
  assert.equal(depois.aberta, null);
  assert.ok(depois.confirmadas.has("F1"));
  assert.equal(passagemAberta(lerMarcas(r.dir, "HEAD", CICLO)), null, "o abrir e a publicação deixam de recusar");
  autorizaF2(r.proximo());
});

test("passagem aberta no meio da fase: a troca a fecha e conta no contador da herdeira", (t) => {
  const r = novoRepo(t);
  r.emPassagem();
  gravarTroca(r.dir, CICLO, "lock-novo");
  const um = r.resumo();
  assert.equal(um.aberta, null);
  assert.equal(um.noMeio.get("F1"), 1);
  assert.ok(!um.confirmadas.has("F1"), "a fase não encerrou");
  // A passagem seguinte, depois da troca, segue aberta e não apaga a conta.
  r.emPassagem();
  const dois = r.resumo();
  assert.equal(dois.aberta?.fase, "F1");
  assert.equal(dois.noMeio.get("F1"), 1);
  assert.ok(passagemAberta(lerMarcas(r.dir, "HEAD", CICLO)));
});

test("passagem de meio de fase fechada pela troca, e a fase encerrada depois: quem encerrou ainda passa", (t) => {
  const r = novoRepo(t);
  r.emPassagem();
  gravarTroca(r.dir, CICLO, "lock-novo");
  r.encerrar();
  const s = r.resumo();
  assert.equal(s.noMeio.get("F1"), 1);
  assert.ok(!s.confirmadas.has("F1"));
  passaF1(r.proximo());
});

test("pré-voo: passagem fechada pela troca não faz de quem assumiu a herdeira da passagem anterior", (t) => {
  const r = novoRepo(t);
  r.emPassagem();
  const sha = r.g("rev-parse", "HEAD");
  r.vazio("Conducao: F1 passagem confirmada", `Conducao-Passagem: F1\nConducao-Confirma: ${sha}\nConducao-Epoca: 2`);
  assert.equal(passagemDaHerdeira(lerMarcas(r.dir, "HEAD", CICLO))?.sha, sha);
  r.emPassagem();
  gravarTroca(r.dir, CICLO, "lock-novo");
  assert.equal(passagemDaHerdeira(lerMarcas(r.dir, "HEAD", CICLO)), null);
});

test("passagem desistida ou confirmada antes da troca não conta de novo", (t) => {
  const r = novoRepo(t);
  r.emPassagem();
  const sha = r.g("rev-parse", "HEAD");
  r.vazio("Conducao: F1 passagem confirmada", `Conducao-Passagem: F1\nConducao-Confirma: ${sha}\nConducao-Epoca: 2`);
  gravarTroca(r.dir, CICLO, "lock-novo");
  assert.equal(r.resumo().noMeio.get("F1"), 1);
});
