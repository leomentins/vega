/**
 * conflito-reabre.test.mjs — o conflito do `trazer` reabre a task sobre a ponta atual, sem pergunta (VEGA-42 T35;
 * AC-VEGA42-2, AC-VEGA42-8; D-VEGA42-24). A tentativa que bateu em conflito na cópia commit a commit vira falha
 * registrada e a seguinte abre sobre o HEAD atual, com os arquivos do conflito e a referência da anterior no brief;
 * conflito em caminho clínico, abort que falhou e o teto de falhas da task seguem perguntando. O tratamento do
 * conflito já respondido não existe mais no fonte. Fixture sintética, sem dado de paciente.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { caminhoDoContrato, decidirConflitoDoTrazer, trazer } from "../git-conducao.mjs";
import { ENV_GIT } from "../git-exec.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const CICLO_REAL = "TESTE-32-conflito";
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


const CODIGO = { caminhosProtegidos: ["app/telas/**"], caminhosQuePerguntam: [] };

test("conflito no trazer reabre a task sobre a ponta atual sem pergunta", (t) => {
  const a = ambienteDoConflito(t);
  const saida = trazer({ repo: a.maestra, ciclo: CICLO_REAL, task: "T1", tentativa: 1 });
  assert.equal(saida.acao, "conflito-reabre", JSON.stringify(saida));
  assert.deepEqual(saida.conflitos, ["README.md"]);
  assert.equal(saida.falha.acao, "falha-registrada");
  assert.equal(saida.falha.coberta, "nao", "o conflito é falha de trabalho: conta no teto");
  // O cherry-pick foi desfeito: a árvore não fica com conflito em andamento.
  assert.equal(a.g("status", "--porcelain"), "");
  assert.throws(() => a.g("rev-parse", "-q", "--verify", "CHERRY_PICK_HEAD"));
  // A marca da falha está no ramo, com os arquivos e a referência da tentativa no trailer.
  assert.equal(a.g("log", "-1", "--format=%s"), "Conducao: T1 tentativa 1 falhou");
  assert.match(a.g("log", "-1", "--format=%b"), /Conducao-Falha-Conflito: \S+/);
  // A referência da tentativa anterior segue no origin até a nova ser trazida.
  assert.match(a.g("ls-remote", "origin", `refs/conducao/${CICLO_REAL}/T1/1`), /refs\/conducao\/.*\/T1\/1/);
});

test("a tentativa nova leva no brief os arquivos do conflito e a referencia anterior", (t) => {
  const a = ambienteDoConflito(t);
  const saida = trazer({ repo: a.maestra, ciclo: CICLO_REAL, task: "T1", tentativa: 1 });
  assert.equal(saida.acao, "conflito-reabre", JSON.stringify(saida));
  const abre = a.cli("abrir", "T1", "--tentativa", "2", "--nonce", "nonceT35b", "--modo-maestra", "auto");
  assert.equal(abre.status, 0, abre.stderr + abre.stdout);
  const brief = execFileSync("git", ["--git-dir", path.join(a.raiz, "origin.git"), "log", "-1", "--format=%b", `refs/conducao-brief/${CICLO_REAL}/T1/2`], { encoding: "utf8" });
  assert.match(brief, /## o conflito da tentativa anterior/);
  assert.match(brief, /`README\.md`/);
  assert.ok(brief.includes(`refs/conducao/${CICLO_REAL}/T1/1`), "a referência da tentativa anterior vai no brief");
  // O motivo da recusa (T9) também vai: o conflito é uma falha com motivo.
  assert.match(brief, /## o motivo da recusa na tentativa anterior/);
});

test("conflito em caminho clinico segue perguntando", (t) => {
  const d = decidirConflitoDoTrazer({ arquivos: ["app/telas/laudo.tsx"], abortado: true, codigo: CODIGO, falhasDaTask: 0 });
  assert.equal(d.reabre, false);
  assert.match(d.porque, /clínico/);
  // Controle positivo: fora do caminho protegido, com folga no teto, reabre.
  assert.equal(decidirConflitoDoTrazer({ arquivos: ["src/livre.mjs"], abortado: true, codigo: CODIGO, falhasDaTask: 0 }).reabre, true);
  // Um arquivo protegido entre vários basta para perguntar.
  assert.equal(decidirConflitoDoTrazer({ arquivos: ["src/livre.mjs", "app/telas/laudo.tsx"], abortado: true, codigo: CODIGO, falhasDaTask: 0 }).reabre, false);
  // Abort que falhou e conflito sem lista de arquivos perguntam como hoje.
  assert.equal(decidirConflitoDoTrazer({ arquivos: ["src/livre.mjs"], abortado: false, codigo: CODIGO, falhasDaTask: 0 }).reabre, false);
  assert.equal(decidirConflitoDoTrazer({ arquivos: [], abortado: true, codigo: CODIGO, falhasDaTask: 0 }).reabre, false);
  t.diagnostic("o trazer real usa o mesmo veredito: decidirConflitoDoTrazer");
});

test("diff do conflito que falha pergunta em vez de reabrir a task", (t) => {
  // Projeto de teste com saída gerada declarada: o conflito da 1ª volta só nela é regerado; o da 2ª volta é em caminho
  // clínico, e o `git diff --diff-filter=U` dessa volta falha (um `git` de mentira no PATH falha a 3ª chamada).
  const GERADA = "gerado/saida.txt";
  const CLINICO = "app/telas/fichas/ficha.tsx";
  const AQUI = import.meta.dirname;
  const PROJETO = path.join(AQUI, "fixtures", "projeto-de-teste");
  const RAIZ_RELATIVA = 'path.resolve(path.dirname(ESTE), "..", "..", "..", "..", "..", "..")';
  const raiz = pastaTemporaria("diff-do-conflito-falha-");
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
  const origin = path.join(raiz, "origin.git");
  execFileSync("git", ["init", "-q", "--bare", origin]);
  const maestra = path.join(raiz, "maestra");
  mkdirSync(maestra);
  const g = em(maestra);
  g("init", "-q", "-b", "ciclo-teste");
  configurar(g);
  g("remote", "add", "origin", origin);
  const vega = path.join(maestra, ".vega");
  mkdirSync(vega, { recursive: true });
  const raizDoPlugin = path.resolve(AQUI, "..", "..", "..");
  for (const f of readdirSync(path.join(PROJETO, ".altair")).filter((f) => f.endsWith(".mjs"))) {
    const fonte = readFileSync(path.join(PROJETO, ".altair", f), "utf8");
    writeFileSync(path.join(vega, f), fonte.replace(RAIZ_RELATIVA, JSON.stringify(raizDoPlugin)));
  }
  mkdirSync(path.join(maestra, "docs"), { recursive: true });
  writeFileSync(path.join(maestra, "docs", "conducao-no-projeto.md"), readFileSync(path.join(PROJETO, "docs", "conducao-no-projeto.md")));
  const conducao = JSON.parse(readFileSync(path.join(PROJETO, ".altair", "adaptador.json"), "utf8"));
  const declaracao = { esquema: 1, papel: "consumidor", versao: { corpo: "1.0.0" }, decisoes: { destino: "git", arquivo: ".vega/decisoes.jsonl" }, conducao, saidas_geradas: [{ caminho: GERADA, comando: "node gerar.mjs" }] };
  writeFileSync(path.join(vega, "declaracao.json"), `${JSON.stringify(declaracao, null, 2)}\n`);
  const contrato = caminhoDoContrato() ?? ".claude/skills/vega/skills/conducao/references/contrato.md";
  const gerador = ['import { writeFileSync, mkdirSync } from "node:fs";', 'mkdirSync("gerado", { recursive: true });', `writeFileSync(${JSON.stringify(GERADA)}, "gerado\\n");`, ""].join("\n");
  escrever(maestra, {
    "README.md": "base\n",
    "gerar.mjs": gerador,
    [GERADA]: "base\n",
    [CLINICO]: "base\n",
    [CANONICO_REAL]: canonicoReal().replace("`README.md` (modify)", `\`${GERADA}\` (modify)`),
    [contrato]: readFileSync(path.resolve(AQUI, "../../../skills/conducao/references/contrato.md"), "utf8"),
  });
  g("add", "-A");
  g("commit", "-q", "-m", "plano");
  g("commit", "-q", "--allow-empty", "-m", "Conducao: ciclo niveis 2", "-m", "Conducao-Niveis: 2");
  g("push", "-q", "origin", "ciclo-teste");
  const filha = path.join(raiz, "filha");
  execFileSync("git", ["clone", "-q", origin, filha]);
  const f = em(filha);
  configurar(f);
  // Um `git` de mentira na frente do PATH: repassa ao real, mas a 3ª chamada de `diff … --diff-filter=U` sai 128.
  const bin = path.join(raiz, "bin");
  const contador = path.join(raiz, "contador");
  mkdirSync(bin);
  writeFileSync(contador, "0");
  const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  writeFileSync(
    path.join(bin, "git"),
    [
      "#!/bin/sh",
      'case " $* " in',
      '  *" diff "*"--diff-filter=U"*)',
      `    n=$(cat ${contador}); n=$((n+1)); echo $n > ${contador}`,
      '    if [ "$n" -ge 3 ]; then echo "fatal: diff de mentira" >&2; exit 128; fi;;',
      "esac",
      `exec ${real} "$@"`,
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  const cli = (extraPath, ...args) =>
    spawnSync(process.execPath, [SCRIPT, ...args, "--repo", maestra, "--ciclo", CICLO_REAL], {
      encoding: "utf8",
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...(extraPath ? { PATH: `${bin}:${process.env.PATH}` } : {}) },
    });
  const aberta = cli(false, "autorizar-ciclo", "F1", "--sim", "sim, pode tocar a F1", "--pergunta", "p-00000000000000a1");
  assert.equal(aberta.status, 0, aberta.stderr);
  const abre = cli(false, "abrir", "T1", "--tentativa", "1", "--nonce", "nonceT37", "--modo-maestra", "auto");
  assert.equal(abre.status, 0, abre.stderr + abre.stdout);
  // A maestra anda na saída gerada e no caminho clínico; a filha, partida da abertura, mexe nos dois em commits separados.
  escrever(maestra, { [GERADA]: "maestra\n", [CLINICO]: "maestra\n" });
  g("add", "-A");
  g("commit", "-q", "-m", "a maestra anda");
  const ref = `refs/conducao/${CICLO_REAL}/T1/1`;
  f("fetch", "-q", "origin", `+${ref}:refs/remotes/tentativa`);
  f("checkout", "-q", "--detach", "refs/remotes/tentativa");
  escrever(filha, { [GERADA]: "filha\n" });
  f("add", "-A");
  f("commit", "-q", "-m", `${CICLO_REAL}-F1/T1 — gerada`);
  escrever(filha, { [CLINICO]: "filha\n" });
  f("add", "-A");
  f("commit", "-q", "-m", `${CICLO_REAL}-F1/T1 — clinico`);
  f("push", "-q", "origin", `HEAD:${ref}`);
  const head = g("rev-parse", "HEAD");
  // `trazer` em processo: o `git` de mentira entra pelo PATH que o `git-exec` repassa (`ENV_GIT`), só nesta chamada.
  const pathAntes = ENV_GIT.PATH;
  ENV_GIT.PATH = `${bin}:${pathAntes}`;
  let saida;
  try {
    saida = trazer({ repo: maestra, ciclo: CICLO_REAL, task: "T1", tentativa: 1 });
  } finally {
    ENV_GIT.PATH = pathAntes;
  }
  assert.ok(Number(readFileSync(contador, "utf8")) >= 3, "o diff de mentira chegou a falhar na 2ª volta");
  assert.equal(saida.acao, "perguntar", JSON.stringify(saida));
  assert.equal(saida.motivo, "conflito");
  assert.match(saida.detalhe, /o git não leu o conflito/);
  assert.equal(g("rev-parse", "HEAD"), head, "nenhuma falha foi gravada nem a faixa entrou no ramo");
  // Controle: a função pura com a lista de conflitos medida e fora do caminho clínico reabre; não medida, pergunta.
  assert.equal(decidirConflitoDoTrazer({ arquivos: ["src/livre.mjs"], abortado: true, codigo: CODIGO, falhasDaTask: 0 }).reabre, true);
  assert.equal(decidirConflitoDoTrazer({ arquivos: ["src/livre.mjs"], abortado: true, codigo: CODIGO, falhasDaTask: 0, naoMedido: true }).reabre, false);
});

test("conflito no teto de falhas pergunta", (t) => {
  assert.equal(decidirConflitoDoTrazer({ arquivos: ["src/livre.mjs"], abortado: true, codigo: CODIGO, falhasDaTask: 1 }).reabre, true, "a segunda falha ainda reabre (a terceira tentativa é a última)");
  const noTeto = decidirConflitoDoTrazer({ arquivos: ["src/livre.mjs"], abortado: true, codigo: CODIGO, falhasDaTask: 2 });
  assert.equal(noTeto.reabre, false);
  assert.match(noTeto.porque, /teto/);
  // No trazer real: com duas falhas contadas no ramo, o conflito pergunta como hoje e não registra falha nova.
  const a = ambienteDoConflito(t);
  for (const n of [8, 9]) a.g("commit", "-q", "--allow-empty", "-m", `Conducao: T1 tentativa ${n} falhou`, "-m", "coberta-por-reinicio: nao");
  const saida = trazer({ repo: a.maestra, ciclo: CICLO_REAL, task: "T1", tentativa: 1 });
  assert.equal(saida.acao, "perguntar", JSON.stringify(saida));
  assert.equal(saida.motivo, "conflito");
  assert.equal(a.g("log", "-1", "--format=%s"), "Conducao: T1 tentativa 9 falhou", "nenhuma falha nova foi gravada");
});

test("o tratamento de conflito ja respondido nao existe no fonte", () => {
  const pasta = path.resolve(import.meta.dirname, "..");
  const proibidos = ["conflito-ja-respondido", "tratarConflitoRespondido", "tratar-conflito-respondido", "aplicar-resposta-do-conflito", "respondidoNoConflito", "gravarConflitoDoTrazer", "lerConflitoDoTrazer", "hunksDoConflito", "conflitoRespondidoPelaDecisao", "respondidosDoRegistro", "conflitoComCausaRespondida", "conflitoCasaPorHunk"];
  const achados = [];
  for (const arq of readdirSync(pasta).filter((f) => f.endsWith(".mjs") || f.endsWith(".json"))) {
    const texto = readFileSync(path.join(pasta, arq), "utf8");
    for (const p of proibidos) if (texto.includes(p)) achados.push(`${arq}: ${p}`);
  }
  assert.deepEqual(achados, []);
});
