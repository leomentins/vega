/**
 * clean-env.test.mjs — juntar e regerar não enxergam a chave de produção (VEGA-38 T20, AC-VEGA38-15).
 *
 * Todo comando que roda código do ramo na junção (git com os hooks dele, o comando que regera a
 * saída gerada) sai sem as `verificacao.variaveisDeProducao` e com a marca `marcaSemCofre`; o
 * regerar roda numa árvore temporária sem `.env`, montada com o que está entrando.
 * Repositório de mentira, como o de `saidas-geradas.test.mjs`.
 *
 * destino: porta sempre
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(AQUI, "..", "conducao.mjs");
const GIT_EXEC = path.resolve(AQUI, "..", "git-exec.mjs");
const PROJETO = path.join(AQUI, "fixtures", "projeto-de-teste");
const RAIZ_DO_PLUGIN = path.resolve(AQUI, "..", "..", "..");
const REPOSITORIO = path.resolve(AQUI, "..", "..", "..", "..", "..", "..");
const RAIZ_RELATIVA = 'path.resolve(path.dirname(ESTE), "..", "..", "..", "..", "..", "..")';
const CICLO = "TESTE-1-conducao";
const CAMINHO = `.agents/ciclo/teste/${CICLO}/canonico.md`;
const GERADA = "gerado/saida.txt";
const MARCA = "TESTE_SEM_COFRE";
const PRODUCAO = ["PROD_TEST_TOKEN", "PROD_TEST_URL"];
const VERIFICACAO = { marcaSemCofre: MARCA, variaveisDeProducao: PRODUCAO };
// O ambiente "cheio" de quem conduz: as duas chaves presentes, a marca ausente.
const CHEIO = { ...process.env, GIT_TERMINAL_PROMPT: "0", PROD_TEST_TOKEN: "segredo-token", PROD_TEST_URL: "segredo-url" };
delete CHEIO[MARCA];

function task(id) {
  return [
    `#### ${id} — tarefa ${id}`,
    "",
    `- **Objetivo:** tarefa ${id}`,
    "- **satisfies:** [AC-TESTE1-1]",
    "- **Inputs:** `README.md`",
    `- **Outputs:** \`src/${id.toLowerCase()}.mjs\` (modify) · \`${GERADA}\` (modify)`,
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
  "---", `cycle: ${CICLO}`, "opened: 2026-10-15", "---", "",
  "## 1. Goal", "", "### 1.5 Modo de Execução", "", "**Largura do ciclo:** 3", "",
  "## 3. Tasks", "", "### F1 — fase F1 (**Modelo:** sonnet)", "",
  task("T1"), task("T2"),
  "## 4. Pronto", "",
].join("\n");

function declarar(dir) {
  const vega = path.join(dir, ".vega");
  mkdirSync(vega, { recursive: true });
  for (const f of readdirSync(path.join(PROJETO, ".altair")).filter((f) => f.endsWith(".mjs"))) {
    const fonte = readFileSync(path.join(PROJETO, ".altair", f), "utf8");
    writeFileSync(path.join(vega, f), fonte.replace(RAIZ_RELATIVA, JSON.stringify(RAIZ_DO_PLUGIN)));
  }
  mkdirSync(path.join(dir, "docs"), { recursive: true });
  copyFileSync(path.join(PROJETO, "docs", "conducao-no-projeto.md"), path.join(dir, "docs", "conducao-no-projeto.md"));
  const conducao = JSON.parse(readFileSync(path.join(PROJETO, ".altair", "adaptador.json"), "utf8"));
  conducao.verificacao = VERIFICACAO;
  const declaracao = { esquema: 1, papel: "consumidor", versao: { corpo: "1.0.0" }, decisoes: { destino: "git", arquivo: ".vega/decisoes.jsonl" }, conducao, saidas_geradas: [{ caminho: GERADA, comando: "node gerar.mjs" }] };
  writeFileSync(path.join(vega, "declaracao.json"), `${JSON.stringify(declaracao, null, 2)}\n`);
}

const gitEm = (dir) => (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function configurar(g) {
  g("config", "core.hooksPath", "/dev/null");
  g("config", "user.name", "teste");
  g("config", "user.email", "teste@example.invalid");
  g("config", "commit.gpgsign", "false");
}

function escreverEm(dir, arquivos) {
  for (const [p, conteudo] of Object.entries(arquivos)) {
    mkdirSync(path.join(dir, path.dirname(p)), { recursive: true });
    writeFileSync(path.join(dir, p), conteudo);
  }
}

/**
 * As duas tasks abertas e a T1 trazida: a T2 que mexer na gerada conflita. `gerador` é o corpo do
 * `gerar.mjs`, que escreve `out`; `t2` é um objeto por commit; `naArvore` são arquivos não
 * rastreados da árvore do ciclo. Devolve a saída do `trazer` da T2, feito com o ambiente cheio.
 */
function trazerComConflito(t, { gerador, t2, naArvore = {} }) {
  const raiz = pastaTemporaria("conducao-limpo-");
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const origin = path.join(raiz, "origin.git");
  execFileSync("git", ["init", "-q", "--bare", origin]);
  const maestra = path.join(raiz, "maestra");
  mkdirSync(maestra);
  const g = gitEm(maestra);
  g("init", "-q", "-b", "ciclo-teste");
  configurar(g);
  g("remote", "add", "origin", origin);
  declarar(maestra);
  const corpo = ['import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";', 'let out = "";', gerador, 'mkdirSync("gerado", { recursive: true });', `writeFileSync(${JSON.stringify(GERADA)}, out);`, ""].join("\n");
  escreverEm(maestra, { "README.md": "fixture\n", ".gitignore": ".env\n", "gerar.mjs": corpo, "src/t1.mjs": "t1 = 0\n", "src/t2.mjs": "t2 = 0\n", [GERADA]: "base\n", [CAMINHO]: CANONICO });
  g("add", "-A");
  g("commit", "-q", "-m", "plano");
  g("commit", "-q", "--allow-empty", "-m", "Conducao: ciclo niveis 2", "-m", "Conducao-Niveis: 2");
  g("push", "-q", "origin", "ciclo-teste");
  const filha = path.join(raiz, "filha");
  execFileSync("git", ["clone", "-q", origin, filha]);
  const f = gitEm(filha);
  configurar(f);

  const cli = (...args) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args, "--repo", maestra, "--ciclo", CICLO], { encoding: "utf8", env: CHEIO });
    assert.equal(r.status, 0, `${args.join(" ")} → ${r.status}\n${r.stderr}\n${r.stdout}`);
    return JSON.parse(r.stdout.split("\n").filter(Boolean)[0]);
  };
  const filhaTrabalha = (tk, commits) => {
    const ref = `refs/conducao/${CICLO}/${tk}/1`;
    f("fetch", "-q", "origin", `+${ref}:refs/remotes/tentativa`);
    f("checkout", "-q", "--detach", "refs/remotes/tentativa");
    for (const arquivos of commits) {
      escreverEm(filha, arquivos);
      f("add", "-A");
      f("commit", "-q", "-m", `${CICLO}-F1/${tk} — trabalho`);
    }
    f("push", "-q", "origin", `HEAD:${ref}`);
  };

  cli("autorizar-ciclo", "F1", "--sim", "sim, pode tocar a F1", "--pergunta", "p-00000000000000a1");
  const aberta = cli("proximo", "--entrada", "{}");
  assert.equal(aberta.acao, "abrir", JSON.stringify(aberta));
  for (const tk of ["T1", "T2"]) cli("abrir", tk, "--tentativa", "1", "--nonce", `nonce${tk}1`, "--modo-maestra", "auto");
  filhaTrabalha("T1", [{ "src/t1.mjs": "t1 = 1\n", [GERADA]: "da T1\n" }]);
  cli("trazer", "T1", "--tentativa", "1");
  filhaTrabalha("T2", t2);
  escreverEm(maestra, naArvore);
  const antes = g("rev-parse", "HEAD");
  const saida = cli("trazer", "T2", "--tentativa", "1");
  return { saida, antes, g, maestra };
}

const T2_EM_CONFLITO = { "src/t2.mjs": "t2 = 2\n", [GERADA]: "à mão pela T2\n" };

test("o comando de regerar não vê a chave de produção", (t) => {
  const { saida, g } = trazerComConflito(t, {
    gerador: `for (const n of ${JSON.stringify([...PRODUCAO, MARCA])}) out += n + "=" + (process.env[n] ?? "ausente") + "\\n";`,
    t2: [T2_EM_CONFLITO],
  });
  assert.equal(saida.acao, "trazida", JSON.stringify(saida));
  assert.equal(g("show", `HEAD:${GERADA}`), `PROD_TEST_TOKEN=ausente\nPROD_TEST_URL=ausente\n${MARCA}=1`);
});

test("regerar roda em árvore sem arquivo env, mesmo com ele na árvore do ciclo", (t) => {
  const { saida, g, maestra } = trazerComConflito(t, {
    gerador: 'out = `env=${existsSync(".env")} cwd-do-ciclo=${process.cwd().endsWith("maestra")}\\n`;',
    t2: [T2_EM_CONFLITO],
    naArvore: { ".env": "PROD_TEST_TOKEN=segredo-do-arquivo\n" },
  });
  assert.equal(saida.acao, "trazida", JSON.stringify(saida));
  assert.equal(g("show", `HEAD:${GERADA}`), "env=false cwd-do-ciclo=false");
  assert.equal(readFileSync(path.join(maestra, ".env"), "utf8"), "PROD_TEST_TOKEN=segredo-do-arquivo\n");
  assert.equal(g("status", "--porcelain"), "");
  assert.equal(g("worktree", "list").split("\n").length, 1, "a árvore temporária não fica registrada");
});

test("a variável que falta é dita pelo nome e a junção recusa", (t) => {
  const { saida, antes, g } = trazerComConflito(t, {
    gerador: 'if (!process.env.PROD_TEST_URL) { console.error("erro: PROD_TEST_URL ausente"); for (let i = 0; i < 5; i++) console.error("rodapé " + i); process.exit(1); }',
    t2: [T2_EM_CONFLITO],
  });
  assert.equal(saida.acao, "conflito-reabre", JSON.stringify(saida));
  assert.match(saida.detalhe, /falta a variável PROD_TEST_URL/);
  assert.equal(g("rev-parse", "HEAD^"), antes, "só a marca da falha entrou no ramo");
});

test("o regerar vê a migration que está entrando", (t) => {
  const { saida, g } = trazerComConflito(t, {
    gerador: 'out = (existsSync("migrations") ? readdirSync("migrations").sort().join(",") : "nenhuma") + "\\n";',
    // A migration chega num commit DEPOIS do que conflita na gerada.
    t2: [T2_EM_CONFLITO, { "migrations/20261226000000_nova.sql": "select 1;\n" }],
  });
  assert.equal(saida.acao, "trazida", JSON.stringify(saida));
  assert.equal(g("show", `HEAD:${GERADA}`), "20261226000000_nova.sql");
});

test("o git local segue funcionando no ambiente limpo", (t) => {
  const raiz = pastaTemporaria("conducao-limpo-git-");
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const g = gitEm(raiz);
  g("init", "-q", "-b", "main");
  configurar(g);
  declarar(raiz);
  mkdirSync(path.join(raiz, "hooks"));
  const hook = path.join(raiz, "hooks", "post-commit");
  writeFileSync(hook, `#!/bin/sh\necho "token=\${PROD_TEST_TOKEN:-ausente} marca=\${${MARCA}:-ausente}" > visto\n`);
  chmodSync(hook, 0o755);
  g("config", "core.hooksPath", path.join(raiz, "hooks"));
  const sonda = [
    `import { git, tentarGit } from ${JSON.stringify(GIT_EXEC)};`,
    `git(${JSON.stringify(raiz)}, ["add", "-A"]);`,
    `git(${JSON.stringify(raiz)}, ["commit", "-q", "-m", "um"]);`,
    `process.stdout.write(tentarGit(${JSON.stringify(raiz)}, ["log", "-1", "--format=%s"]).saida);`,
  ].join("\n");
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", sonda], { encoding: "utf8", env: CHEIO });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "um");
  assert.equal(readFileSync(path.join(raiz, "visto"), "utf8"), "token=ausente marca=1\n");
});

test("a lista do principal não encolhe pelo que o ramo traz", (t) => {
  const raiz = pastaTemporaria("conducao-limpo-principal-");
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const g = gitEm(raiz);
  g("init", "-q", "-b", "main");
  configurar(g);
  declarar(raiz);
  g("add", "-A");
  g("commit", "-q", "-m", "principal");
  g("update-ref", "refs/remotes/origin/main", "HEAD");
  const arquivo = path.join(raiz, ".vega", "declaracao.json");
  const declaracao = JSON.parse(readFileSync(arquivo, "utf8"));
  delete declaracao.conducao.verificacao;
  writeFileSync(arquivo, JSON.stringify(declaracao));
  const sonda = `import { ambienteDoRamo } from ${JSON.stringify(GIT_EXEC)};\nconst e = ambienteDoRamo(${JSON.stringify(raiz)});\nprocess.stdout.write([e.PROD_TEST_TOKEN ?? "ausente", e.${MARCA}].join(" "));`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", sonda], { encoding: "utf8", env: CHEIO });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "ausente 1");
});

// O `gen-types` é do projeto, e este plugin é exportado sem ele: o caso mora num roteiro do projeto,
// fora do plugin, e onde o roteiro não existe o teste é pulado.
const ROTEIRO_DO_GEN_TYPES = path.join(REPOSITORIO, ".claude", "scripts", "testes", "gen-types-sem-cofre.mjs");

test("gen-types com a marca não acha a chave no env da árvore principal", { skip: !existsSync(ROTEIRO_DO_GEN_TYPES) && "projeto sem gen-types" }, () => {
  const r = spawnSync(process.execPath, [ROTEIRO_DO_GEN_TYPES], { encoding: "utf8", env: CHEIO, timeout: 120_000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
