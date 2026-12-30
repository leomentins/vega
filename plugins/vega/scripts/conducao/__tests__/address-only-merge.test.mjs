/**
 * address-only-merge.test.mjs — merge da `main` que só troca endereço no plano não derruba a
 * pré-autorização do re-plano (VEGA-38 T75, AC-VEGA38-24). Os dois casos medidos entram reduzidos:
 * o do NEXS-26 (só caminho trocado) e o do VEGA-38 (arquivo que a `main` apagou some do plano).
 *
 * destino: porta sempre — guarda o que deixa um re-plano seguir sem o sim do operador.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mergeSoDeEndereco } from "../git-conducao.mjs";
import { NEW_MODE_SUBJECT } from "../stop-scope.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(AQUI, "..", "conducao.mjs");
const CICLO = "TESTE-1-conducao";
const CAMINHO = `.agents/ciclo/teste/${CICLO}/canonico.md`;
const VELHO = ".agents/decisao/regra.md";
const NOVO = ".agents/decisions/regra.md";
const APAGADO = ".serena/memories/fluxo.md";
/** As trocas de pasta que o projeto de teste declara (as da Sistoli são conferidas em `.vega/__tests__`). */
const TROCAS = [[".agents/decisao", ".agents/decisions"], ["decisao/", "decisions/"]];

const task = (id, { outputs, steps = "faz", fase = "F1" }) =>
  [
    `#### ${id} — tarefa ${id}`,
    "",
    `- **Objetivo:** tarefa ${id}`,
    "- **satisfies:** [AC-TESTE1-1]",
    "- **Inputs:** `README.md`",
    `- **Outputs:** ${outputs}`,
    "- **Estação:** servidor",
    "- **Independente:** sim",
    `- **Steps:** ${steps}`,
    `- **Verificação:** \`echo verificacao-${id}\`.`,
    "- **Esperado:** exit 0.",
    "- **Falha-se:** exit 1.",
    `- **Commit:** \`${CICLO}-${fase}/${id} — tarefa ${id}\``,
    "",
  ].join("\n");

const PLANO = [
  "---",
  `cycle: ${CICLO}`,
  "opened: 2026-10-23",
  "related_decisions:",
  "  - decisao/regra",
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
  task("T1", { outputs: "`src/t1.mjs` (create)" }),
  task("T2", { outputs: `\`${VELHO}\` (modify) · \`${APAGADO}\` (modify)`, steps: "troca em `.cursor` e `.serena`; nas páginas de `decisao/`, só o nome" }),
  "## 9. Rollback",
  "",
  `| \`${VELHO}\` | Reversível |`,
  `| \`${APAGADO}\` | Reversível |`,
  "",
].join("\n");

/** As trocas do NEXS-26: só o endereço. */
const sohEndereco = (p) => p.replaceAll(".agents/decisao/", ".agents/decisions/").replace("- decisao/regra", "- decisions/regra").replace("`decisao/`", "`decisions/`");
/** As do VEGA-38: o que a `main` apagou sai dos Outputs, dos Steps e da tabela. */
const semApagado = (p) => p.replace(` · \`${APAGADO}\` (modify)`, "").replace(" e `.serena`", "").replace(`| \`${APAGADO}\` | Reversível |\n`, "");

/** Ramo do ciclo autorizado na F1 (sem o sim do ciclo inteiro) e a `main` do origin à frente. */
function novoRepo(t) {
  const raiz = pastaTemporaria("address-only-merge-");
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const origin = path.join(raiz, "origin.git");
  execFileSync("git", ["init", "-q", "--bare", origin]);
  const dir = path.join(raiz, "maestra");
  mkdirSync(dir);
  const g = (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const escreve = (arquivo, texto) => {
    mkdirSync(path.dirname(path.join(dir, arquivo)), { recursive: true });
    writeFileSync(path.join(dir, arquivo), texto);
  };
  g("init", "-q", "-b", "main");
  for (const [k, v] of [["core.hooksPath", "/dev/null"], ["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"]])
    g("config", k, v);
  g("remote", "add", "origin", origin);
  // O projeto de teste das suítes, com trocas de pasta por cima.
  cpSync(path.join(AQUI, "fixtures", "projeto-de-teste", ".altair"), path.join(dir, ".altair"), { recursive: true });
  appendFileSync(path.join(dir, ".altair", "canonico.mjs"), `\nexport const trocasDeEndereco = () => ${JSON.stringify(TROCAS)};\n`);
  escreve(CAMINHO, PLANO);
  escreve(VELHO, "regra\n");
  escreve(APAGADO, "memória\n");
  g("add", "-A");
  g("commit", "-q", "-m", "plano");
  g("push", "-q", "origin", "main");
  g("switch", "-q", "-c", "ciclo-teste");
  g("commit", "-q", "--allow-empty", "-m", "Conducao: F1 autorizada", "-m", "sim", "-m", `Conducao-Plano: ${g("rev-parse", `HEAD:${CAMINHO}`)}`);

  /** A `main` move um arquivo, apaga o outro e mexe no plano; `publicar: false` a deixa fora do origin. */
  const mainAnda = (editar, { publicar = true, ramo = "main" } = {}) => {
    if (ramo === "main") g("switch", "-q", "main");
    else g("switch", "-q", "-c", ramo, "main");
    mkdirSync(path.join(dir, path.dirname(NOVO)), { recursive: true });
    g("mv", VELHO, NOVO);
    g("rm", "-q", APAGADO);
    escreve(CAMINHO, editar(PLANO));
    g("commit", "-q", "-am", "a main anda");
    if (publicar) g("push", "-q", "origin", ramo);
    g("switch", "-q", "ciclo-teste");
  };
  /** Merge à mão no ramo do ciclo; `resolver` mexe na árvore antes do commit. */
  const mesclar = (resolver = null, ramo = "main") => {
    g("merge", "-q", "--no-ff", "--no-commit", ramo);
    resolver?.();
    g("add", "-A");
    g("commit", "-q", "-m", `Merge ${ramo} no ciclo`);
    return g("rev-parse", "HEAD");
  };
  const cli = (...args) => spawnSync(process.execPath, [SCRIPT, ...args, "--repo", dir, "--ciclo", CICLO], { encoding: "utf8" });
  const proximo = () => {
    const r = cli("proximo");
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout.trim());
  };
  const editarNaResolucao = (editar) => () => escreve(CAMINHO, editar(readFileSync(path.join(dir, CAMINHO), "utf8")));
  const veredito = (sha, feitas = []) => mergeSoDeEndereco({ repo: dir, sha, caminho: CAMINHO, trocas: TROCAS, feitas: new Set(feitas) });
  return { dir, g, escreve, mainAnda, mesclar, proximo, cli, editarNaResolucao, veredito };
}

const herdou = (p) => {
  assert.equal(p.acao, "herdar-autorizacao", JSON.stringify(p));
  assert.equal(p.origem, "preautorizado", JSON.stringify(p));
};
const perguntou = (p, motivo) => {
  assert.equal(p.acao, "perguntar", JSON.stringify(p));
  assert.match(p.motivoDoMerge ?? "", motivo, JSON.stringify(p));
};

test("merge que só troca endereço não derruba a pré-autorização", (t) => {
  const r = novoRepo(t);
  r.mainAnda(sohEndereco);
  r.mesclar();
  herdou(r.proximo());
});

test("arquivo que a main apagou some dos Outputs sem perguntar", (t) => {
  const r = novoRepo(t);
  r.mainAnda((p) => semApagado(sohEndereco(p)));
  r.mesclar();
  herdou(r.proximo());
});

test("mudança real em task não feita continua perguntando", (t) => {
  const r = novoRepo(t);
  r.mainAnda((p) => sohEndereco(p).replace("`src/t1.mjs` (create)", "`src/outro.mjs` (create)"));
  const sha = r.mesclar();
  perguntou(r.proximo(), /bloco da T1/);
  assert.deepEqual(r.veredito(sha, ["T1"]), { ok: true }, "o bloco de task feita fica fora da comparação");
});

test("Step reescrito no merge continua perguntando", (t) => {
  const r = novoRepo(t);
  r.mainAnda(sohEndereco);
  r.mesclar(r.editarNaResolucao((p) => p.replace("só o nome", "o texto inteiro")));
  perguntou(r.proximo(), /bloco da T2/);
});

test("a tolerância ao arquivo apagado não esconde mudança na mesma linha", (t) => {
  const r = novoRepo(t);
  r.mainAnda(sohEndereco);
  const sha = r.mesclar();
  const base = sohEndereco(PLANO);
  const casos = {
    "linha da tabela reescrita": base.replace(`\`${APAGADO}\` | Reversível`, `\`${APAGADO}\` | Irreversível`),
    "parêntese trocado": base.replace(`\`${APAGADO}\` (modify)`, `\`${APAGADO}\` (create)`),
    "citação que muda de campo": base.replace(` · \`${APAGADO}\` (modify)`, "").replace("troca em", `apaga \`${APAGADO}\` e troca em`),
  };
  for (const [nome, plano] of Object.entries(casos)) {
    r.g("switch", "-q", "--detach", sha);
    r.escreve(CAMINHO, plano);
    r.g("commit", "-q", "--amend", "--no-edit", "-a");
    assert.equal(r.veredito(r.g("rev-parse", "HEAD")).ok, false, nome);
  }
});

test("arquivo apagado só na resolução do merge pergunta", (t) => {
  const r = novoRepo(t);
  r.mainAnda(sohEndereco);
  r.escreve("docs/so-do-ciclo.md", "x\n");
  r.mesclar(() => {
    // Apagado na resolução: a `main` ainda o tem.
    r.g("rm", "-q", "-f", NOVO);
    r.editarNaResolucao((p) => p.replace(`\`${NOVO}\` (modify) · `, ""))();
  });
  perguntou(r.proximo(), /bloco da T2/);
});

test("merge de outro ramo continua perguntando", (t) => {
  const r = novoRepo(t);
  r.mainAnda(sohEndereco, { ramo: "outro" });
  r.mesclar(null, "outro");
  perguntou(r.proximo(), /não está em origin\/main/);
});

test("passar recusa no modo novo", (t) => {
  const r = novoRepo(t);
  r.g("commit", "-q", "--allow-empty", "-m", NEW_MODE_SUBJECT, "-m", `Conducao-Ciclo-Id: ${CICLO}`);
  const nota = path.join(r.dir, "nota.md");
  writeFileSync(nota, "nota\n");
  const saida = r.cli("passar", "F1", "--nota", nota);
  assert.notEqual(saida.status, 0);
  assert.match(saida.stdout + saida.stderr, /passar-no-modo-novo/);
});
