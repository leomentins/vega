/**
 * filha-conferida-arquivada.test.mjs — nenhuma condutora sai da fase com filha
 * conferida viva (hotfix conducao-filha-conferida-arquivada, 18/12/2026).
 *
 * O caso real: a condutora da F1 do ATRM-40 montou a entrada do `proximo` à mão,
 * primeiro tirando o `aviso` da filha da T8 (sem aviso a rede de arquivamento
 * pulava a filha) e depois passando `"filhas": []`. O `proximo` emitiu
 * `encerrar-sessao` e o `passar` aceitou a fronteira: as quatro operárias da
 * fase ficaram vivas, com o trabalho conferido.
 *
 * A fonte da verdade passa a ser o git: a marca `Conducao: T<k> conferida`
 * grava `Conducao-Sessao-Filha`. Filha decidida no git, de fase não encerrada
 * ou da última encerrada, que a entrada não traz como arquivada ⇒ `arquivar`,
 * antes de toda outra ação; e o `passar` recusa a fronteira enquanto ela viver.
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
import { gravarTroca } from "../marcas.mjs";
import { rodar as conduzir } from "./in-process.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(AQUI, "..", "conducao.mjs");
const CICLO = "TESTE-1-conducao";
const CAMINHO = `.agents/ciclo/teste/${CICLO}/canonico.md`;

function task(id, fase) {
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
    `- **Commit:** \`${CICLO}-${fase}/${id} — tarefa ${id}\``,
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
  task("T1", "F1"),
  task("T2", "F1"),
  "## 4. Pronto",
  "",
].join("\n");

function novoRepo(t) {
  const raiz = pastaTemporaria("conducao-filha-conferida-");
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const origin = path.join(raiz, "origin.git");
  execFileSync("git", ["init", "-q", "--bare", origin]);
  const dir = path.join(raiz, "maestra");
  mkdirSync(dir);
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
  // T1 aberta e conferida, trazida da filha s-T1 (a marca grava a sessão, como o registrar-conferencia).
  const marcador = g("commit-tree", g("rev-parse", "HEAD^{tree}"), "-p", g("rev-parse", "HEAD"), "-m", "Conducao: abrir T1 tentativa 1 nonce nonceT1a");
  g("update-ref", `refs/conducao-local/${CICLO}/T1/1`, marcador);
  vazio("Conducao: T1 conferida", "Conducao-Task: T1\nConducao-Sha-Filha: abcdef12\nConducao-Sessao-Filha: s-T1\nConducao-Nonce: nonceT1a");
  const rodar = (verbo, ...args) => conduzir([verbo, ...args, "--repo", dir, "--ciclo", CICLO]);
  const proximo = (entrada) => {
    const r = rodar("proximo", "--entrada", JSON.stringify(entrada));
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout.trim());
  };
  return { proximo, rodar, dir, vazio };
}

test("filha conferida fora da entrada ⇒ arquivar, antes de toda outra ação", (t) => {
  const r = novoRepo(t);
  const p = r.proximo({ filhas: [], tetoPonte: 4 });
  assert.equal(p.acao, "arquivar", JSON.stringify(p));
  assert.equal(p.sessao, "s-T1");
  assert.equal(p.task, "T1");
  assert.equal(p.foraDaEntrada, true);
  assert.deepEqual(p.faltando, ["s-T1"]);
});

test("filha conferida na entrada sem aviso e viva ⇒ arquivar (o aviso tirado não a esconde)", (t) => {
  const r = novoRepo(t);
  const p = r.proximo({ filhas: [{ sessao: "s-T1", task: "T1", tentativa: 1, nonce: "nonceT1a", estado: "SESSION_STATUS_IDLE" }], tetoPonte: 4 });
  assert.equal(p.acao, "arquivar", JSON.stringify(p));
  assert.equal(p.sessao, "s-T1");
  assert.equal(p.foraDaEntrada, undefined);
});

test("contraprova: a filha conferida trazida como arquivada libera o proximo", (t) => {
  const r = novoRepo(t);
  const primeira = r.proximo({ filhas: [], tetoPonte: 4 });
  const p = r.proximo({ filhas: [{ sessao: "s-T1", estado: "archived", arquivamentos: [primeira.nonce] }], tetoPonte: 4 });
  assert.notEqual(p.acao, "arquivar", JSON.stringify(p));
  assert.notEqual(p.motivo, "falha-de-arquivamento", JSON.stringify(p));
});

test("o mesmo nonce pelos dois caminhos: com aviso ou fora da entrada, um arquivar só", (t) => {
  const r = novoRepo(t);
  const fora = r.proximo({ filhas: [], tetoPonte: 4 });
  const comAviso = r.proximo({ filhas: [{ sessao: "s-T1", task: "T1", tentativa: 1, nonce: "nonceT1a", estado: "idle", aviso: "T1-OK abcdef12 nonceT1a" }], tetoPonte: 4 });
  assert.equal(comAviso.acao, "arquivar");
  assert.equal(fora.nonce, comAviso.nonce);
  // Executado duas vezes sem ARCHIVED ⇒ a pergunta de sempre, nunca um terceiro arquivar.
  const q = r.proximo({ filhas: [{ sessao: "s-T1", estado: "idle", arquivamentos: [fora.nonce, fora.nonce] }], tetoPonte: 4 });
  assert.equal(q.acao, "perguntar", JSON.stringify(q));
  assert.equal(q.motivo, "falha-de-arquivamento");
});

test("passar recusa a fronteira com filha conferida fora da entrada", (t) => {
  const r = novoRepo(t);
  const nota = path.join(r.dir, "..", "nota.md");
  writeFileSync(nota, "## Objetivo\n\nx\n");
  // O caso que abre o processo de verdade: confere o código de saída que o shell vê.
  const s = spawnSync(process.execPath, [SCRIPT, "passar", "F1", "--nota", nota, "--entrada", JSON.stringify({ filhas: [] }), "--repo", r.dir, "--ciclo", CICLO], { encoding: "utf8" });
  assert.notEqual(s.status, 0, s.stdout);
  assert.match(s.stdout + s.stderr, /fronteira-suja/);
  assert.match(s.stdout + s.stderr, /s-T1/);
});

test("alcance: só as fases não encerradas, mais a que o passar inclui; a herdeira não herda a conta", async () => {
  const { decididasNoAlcance } = await import("../regras.mjs");
  const plano = {
    fases: [{ id: "F0" }, { id: "F1" }, { id: "F2" }],
    porId: new Map([["T1", { fase: "F0" }], ["T2", { fase: "F1" }], ["T3", { fase: "F2" }]]),
  };
  const d = (task) => ({ sessao: `s-${task}`, task, nonce: `n-${task}` });
  const todas = [d("T1"), d("T2"), d("T3"), d("T9")];
  // F0 e F1 encerradas: a herdeira da F2 só responde pela F2 (e pela task fora do plano, no lado seguro).
  const r = decididasNoAlcance({ decididasComSessao: todas, plano, encerradas: new Set(["F0", "F1"]) });
  assert.deepEqual(r.map((x) => x.task), ["T3", "T9"]);
  // O passar da F1, já encerrada, a inclui.
  const p = decididasNoAlcance({ decididasComSessao: todas, plano, encerradas: new Set(["F0", "F1"]), incluir: "F1" });
  assert.deepEqual(p.map((x) => x.task), ["T2", "T3", "T9"]);
  // Nada encerrado: todas; sem plano: todas.
  assert.equal(decididasNoAlcance({ decididasComSessao: todas, plano, encerradas: new Set() }).length, 4);
  assert.equal(decididasNoAlcance({ decididasComSessao: todas }).length, 4);
});

test("passar depois do encerramento, com filhas: [] (o caso da F1 do ATRM-40), recusa pela filha viva no git", (t) => {
  const r = novoRepo(t);
  r.vazio("Conducao: F1 sessao encerrada", "Conducao-Encerrada: F1\nConducao-Nonce: abcd1234abcd1234\nConducao-Depois: passar");
  const nota = path.join(r.dir, "..", "nota.md");
  writeFileSync(nota, "## Objetivo\n\nx\n");
  for (const entrada of [{ filhas: [] }, { filhas: {} }, {}, { filhas: [], campoQueNaoExiste: 1 }]) {
    const s = r.rodar("passar", "F1", "--nota", nota, "--entrada", JSON.stringify(entrada));
    assert.notEqual(s.status, 0, `${JSON.stringify(entrada)}: ${s.stdout}`);
    assert.match(s.stdout + s.stderr, /fronteira-suja[\s\S]*s-T1|s-T1[\s\S]*fronteira-suja/, JSON.stringify(entrada));
  }
  // Contraprova: com ela arquivada na entrada, a recusa não é mais pela filha.
  const ok = r.rodar("passar", "F1", "--nota", nota, "--entrada", JSON.stringify({ filhas: [{ sessao: "s-T1", estado: "SESSION_STATUS_ARCHIVED" }] }));
  assert.doesNotMatch(ok.stdout + ok.stderr, /filha s-T1 viva/);
});

test("filhas: {} (a lista vazia escrita à mão) declara a lista como []", (t) => {
  const r = novoRepo(t);
  const p = r.proximo({ filhas: {}, tetoPonte: 4 });
  assert.equal(p.acao, "arquivar", JSON.stringify(p));
  assert.equal(p.foraDaEntrada, true);
});

test("herdeira da fase seguinte não recebe arquivar das operárias da anterior", (t) => {
  const r = novoRepo(t);
  r.vazio("Conducao: F1 sessao encerrada", "Conducao-Encerrada: F1\nConducao-Nonce: abcd1234abcd1234\nConducao-Depois: passar");
  const p = r.proximo({ filhas: [], tetoPonte: 4 });
  assert.notEqual(p.acao, "arquivar", JSON.stringify(p));
});

test("verbo que refaz o proximo sem entrada (empurrar-ramo, herdar-autorizacao) não vê a ausência", (t) => {
  const r = novoRepo(t);
  // Sem a chave `filhas` a entrada não declara filha nenhuma: decide como a entrada com ela arquivada.
  const semLista = r.proximo({ tetoPonte: 4 });
  const arquivada = r.proximo({ filhas: [{ sessao: "s-T1", estado: "archived" }], tetoPonte: 4 });
  assert.equal(semLista.acao, "abrir", JSON.stringify(semLista));
  assert.equal(semLista.nonce, arquivada.nonce);
});

// Troca de conta (hotfix vega-troca-de-conta-operarias, 23/12/2026): o `assumir` grava o marco da troca, e a
// operária decidida antes dele não é alcançável pela conta que entra.
const conferirT2 = (r) => r.vazio("Conducao: T2 conferida", "Conducao-Task: T2\nConducao-Sha-Filha: abcdef34\nConducao-Sessao-Filha: s-T2\nConducao-Nonce: nonceT2a");

test("troca: a decidida antes do assumir, fora da entrada, não gera arquivar", (t) => {
  const r = novoRepo(t);
  assert.equal(gravarTroca(r.dir, CICLO, "lock-1"), true);
  const p = r.proximo({ filhas: [], tetoPonte: 4 });
  assert.equal(p.acao, "abrir", JSON.stringify(p));
});

test("troca, contraprova: a decidida depois do assumir segue gerando arquivar, e só ela falta", (t) => {
  const r = novoRepo(t);
  gravarTroca(r.dir, CICLO, "lock-1");
  conferirT2(r);
  const p = r.proximo({ filhas: [], tetoPonte: 4 });
  assert.equal(p.acao, "arquivar", JSON.stringify(p));
  assert.equal(p.sessao, "s-T2");
  assert.deepEqual(p.faltando, ["s-T2"]);
});

test("troca: o assumir repetido com a mesma posse não anda o marco; posse nova grava outro", (t) => {
  const r = novoRepo(t);
  gravarTroca(r.dir, CICLO, "lock-1");
  conferirT2(r);
  assert.equal(gravarTroca(r.dir, CICLO, "lock-1"), false);
  assert.equal(r.proximo({ filhas: [], tetoPonte: 4 }).sessao, "s-T2");
  assert.equal(gravarTroca(r.dir, CICLO, "lock-2"), true);
  assert.notEqual(r.proximo({ filhas: [], tetoPonte: 4 }).acao, "arquivar");
});

test("troca: a sessão com rodada antes do assumir e conferência depois é da condutora de antes", (t) => {
  const r = novoRepo(t);
  r.vazio("Conducao: T2 tentativa 1 rodada", "Conducao-Task: T2\nConducao-Rodada: 1\nConducao-Sha-Filha: abcdef34\nConducao-Sessao-Filha: s-T2\nConducao-Nonce: nonceT2a");
  gravarTroca(r.dir, CICLO, "lock-1");
  conferirT2(r);
  assert.notEqual(r.proximo({ filhas: [], tetoPonte: 4 }).acao, "arquivar");
});

test("troca com a mesma conta: a decidida antes que a entrada traz viva segue gerando arquivar", (t) => {
  const r = novoRepo(t);
  gravarTroca(r.dir, CICLO, "lock-1");
  const p = r.proximo({ filhas: [{ sessao: "s-T1", estado: "idle" }], tetoPonte: 4 });
  assert.equal(p.acao, "arquivar", JSON.stringify(p));
  assert.equal(p.sessao, "s-T1");
});

test("troca: o marco de outro ciclo não vale aqui", (t) => {
  const r = novoRepo(t);
  gravarTroca(r.dir, "OUTRO-1-ciclo", "lock-1");
  assert.equal(r.proximo({ filhas: [], tetoPonte: 4 }).sessao, "s-T1");
});

test("troca: o passar não recusa pela decidida antes do assumir; pela decidida depois, recusa", (t) => {
  const r = novoRepo(t);
  gravarTroca(r.dir, CICLO, "lock-1");
  const nota = path.join(r.dir, "..", "nota.md");
  writeFileSync(nota, "## Objetivo\n\nx\n");
  const passar = () => {
    const s = r.rodar("passar", "F1", "--nota", nota, "--entrada", JSON.stringify({ filhas: [] }));
    return s.stdout + s.stderr;
  };
  assert.doesNotMatch(passar(), /s-T1/);
  conferirT2(r);
  const depois = passar();
  assert.match(depois, /fronteira-suja/);
  assert.match(depois, /s-T2/);
  assert.doesNotMatch(depois, /s-T1/);
});
