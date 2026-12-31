/**
 * trazer-conserto-de-migration.test.mjs — o caso `conserto-de-migration-do-ciclo`
 * (hotfix conducao-conserto-de-migration-do-ciclo, 10/12/2026; D56a do ATRM-60,
 * pergunta p-6c474f5aff0b4028, "nao me pede mais isso").
 *
 * O caso medido: a T22 da F3 do ATRM-60 revisava e publicava as migrations m09,
 * m10 e m11 do próprio ciclo; a revisão pediu consertos, a operária os fez
 * nessas migrations (fora dos Outputs da T22) e o `trazer` saiu `perguntar`
 * por `caminho-clinico-fora-dos-outputs`, com carimbo APPROVED na tentativa.
 * Agora o conserto, sob carimbo que aprova sem crítico, de migration que o
 * ciclo criou em task anterior e ainda não publicou segue sem pergunta, grava o
 * caso e avisa (`avisoOperador`). Seguem perguntando: migration publicada, de
 * fora do ciclo (veio pelo main), nova na tentativa, tela de laudo, carimbo
 * ausente ou com bloqueante.
 *
 * Hotfix trazer-sem-pergunta, 16/12/2026: o `trazer` não pergunta mais por nada que o diff
 * toca. O que não é consentido sai `trazida` com a linha `<task> trouxe sem pergunta (<motivo>):
 * <caminho>` no `avisoOperador`, e sem a linha do caso consentido ("consertou migration do ciclo").
 *
 * Duas camadas: a função pura (`consertoDeMigrationDoCiclo`, a cadeia do
 * `decidirNoTrazer` e do registro) e o `trazer` de verdade sobre um origin
 * bare com `main` e o ramo do ciclo, como em `trazer-sem-parada-de-arquivo`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as c from "../consentimento.mjs";
import { decidirNoTrazer } from "../verbos.mjs";
import { caminhoDoContrato } from "../git-conducao.mjs";
import { validarCodigo } from "../adaptador.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { rodar } from "./in-process.mjs";
import { doMolde } from "./molde.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const CONTRATO = readFileSync(path.resolve(AQUI, "../../../skills/conduct/references/contrato.md"), "utf8");

// ── a função pura ────────────────────────────────────────────────────────────

const SHA = "a".repeat(40);
const ULTIMO = "b".repeat(40);
const MIGRACOES = ["db/migrations/**"];
const M09 = "db/migrations/20261201000009_m09.sql";
const CARIMBO_OK = `sha: ${ULTIMO.slice(0, 8)}\nreviewers: database-reviewer · security-reviewer\nachados: database-reviewer=C0/H2/M1/L0\nveredito: APPROVED\n`;

function fatos(sobre = {}) {
  return {
    caminho: M09,
    migracoes: MIGRACOES,
    antes: "create table x();\n",
    depois: "create table x();\nalter table x enable row level security;\n",
    criadaEm: SHA,
    criadaNoMain: false,
    publicadaDesde: false,
    carimbo: { ...c.camposDoCarimbo(CARIMBO_OK), texto: CARIMBO_OK, ultimo: ULTIMO, ponta: ULTIMO },
    ...sobre,
  };
}

function carimbo(texto) {
  return { ...c.camposDoCarimbo(texto), texto, ultimo: ULTIMO, ponta: ULTIMO };
}

test("conserto sob carimbo que aprova, em migration do ciclo não publicada, não pergunta", () => {
  assert.equal(c.consertoDeMigrationDoCiclo(fatos()), true);
});

test("segue perguntando: cada condição que falta", () => {
  const casos = [
    ["tela de laudo (não é migration)", { caminho: "app/telas/fichas/laudo/page.tsx" }],
    ["Edge Function (não é migration)", { caminho: "db/funcoes/assinar/index.ts" }],
    ["adaptador sem migracoes", { migracoes: [] }],
    ["migration nova na tentativa", { antes: null }],
    ["migration apagada na tentativa", { depois: null }],
    ["sem o commit que a criou", { criadaEm: null }],
    ["migration de antes do ciclo ou de outro ciclo (veio pelo main)", { criadaNoMain: true }],
    ["main ilegível", { criadaNoMain: null }],
    ["migration já publicada (conferência com publicação depois dela)", { publicadaDesde: true }],
    ["publicação ilegível", { publicadaDesde: null }],
    ["carimbo ausente", { carimbo: null }],
    ["carimbo que reprova", { carimbo: carimbo(CARIMBO_OK.replace("APPROVED", "REJECTED")) }],
    ["carimbo com crítico (bloqueante)", { carimbo: carimbo(CARIMBO_OK.replace("C0/H2", "C1/H2")) }],
    ["carimbo leve", { carimbo: carimbo(CARIMBO_OK.replace(/^reviewers:.*$/m, "reviewers: gerado (blast-radius.mjs)")) }],
    ["carimbo de outro sha", { carimbo: { ...carimbo(CARIMBO_OK), ultimo: "c".repeat(40) } }],
  ];
  for (const [nome, sobre] of casos) assert.equal(c.consertoDeMigrationDoCiclo(fatos(sobre)), false, nome);
});

test("carimboTemBloqueante lê o crítico da linha de achados", () => {
  assert.equal(c.carimboTemBloqueante("achados: a=C0/H3/M1/L0 b=C0/H0/M0/L2\n"), false);
  assert.equal(c.carimboTemBloqueante("achados: a=C0/H3 b=C2/H0\n"), true);
  assert.equal(c.carimboTemBloqueante("achados: a=C10/H0\n"), true);
  assert.equal(c.carimboTemBloqueante("veredito: APPROVED\n"), true, "sem a linha, não prova que está sem crítico");
  assert.equal(c.carimboTemBloqueante("achados: 12\n"), true, "formato antigo não conta crítico");
  assert.equal(c.carimboTemBloqueante("achados:\n"), true, "linha vazia");
  assert.equal(c.carimboTemBloqueante("achados: a=C0/H1/M0/L0 solto\n"), true, "par fora da forma");
  assert.equal(c.carimboTemBloqueante("achados: [a=C0/H1/M0/L0, b-reviewer=C0/H0/M2/L1]\n"), false);
});

const CODIGO = {
  definemAParada: ["db/scripts/**"],
  caminhosProtegidos: ["app/telas/fichas/**", "db/migrations/**"],
  telasProtegidasDosSteps: ["app/telas/fichas/**"],
  foraDasTelasDosSteps: [],
  alcanceDosHooks: [],
};

test("validarCodigo: migracoes é opcional, lista de textos, e vazia por padrão", () => {
  const minimo = {
    plano: { raiz: "planos", casa: () => false, ler: () => ({}), brief: () => [] },
    publicacao: [],
    caminhosProtegidos: [],
    telasProtegidasDosSteps: [],
    foraDasTelasDosSteps: [],
    carimbo: null,
    ci: null,
  };
  assert.deepEqual(validarCodigo(minimo).migracoes, []);
  assert.deepEqual(validarCodigo({ ...minimo, migracoes: MIGRACOES }).migracoes, MIGRACOES);
  assert.throws(() => validarCodigo({ ...minimo, migracoes: "db/migrations/**" }), /migracoes: esperada lista de textos/);
  assert.throws(() => validarCodigo({ ...minimo, migracoes: [3] }), /migracoes: esperada lista de textos/);
});

test("gateDoPlano: caso fora do que o padrão grava segue null", () => {
  const canon = "# X\n\n### 1.5 Modo de Execução\n\n## 3. Tasks\n";
  assert.equal(c.gateDoPlano(canon, c.CASOS.respostaDoOperador, { contrato: CONTRATO }), null);
  assert.ok(c.gateDoPlano(canon, c.CASOS.consertoDeMigrationDoCiclo, { contrato: CONTRATO }));
});

test("carimboTemBloqueante: crítico em qualquer linha de achados", () => {
  assert.equal(c.carimboTemBloqueante("achados: a=C0/H1\nachados: b=C1/H0\n"), true);
});

test("decidirNoTrazer: o conserto vira consentido e sai dos motivos; o resto pergunta", () => {
  const tela = "app/telas/fichas/laudo/page.tsx";
  const d = decidirNoTrazer({ caminhos: [M09, tela], canonico: "c.md", outputs: [], codigo: CODIGO, consertoDeMigration: (x) => x === M09 });
  assert.deepEqual(d.motivos, [{ motivo: "caminho-clinico-fora-dos-outputs", caminhos: [tela] }]);
  assert.deepEqual(d.consentidos, [{ caso: c.CASOS.consertoDeMigrationDoCiclo, motivo: "caminho-clinico-fora-dos-outputs", caminhos: [M09] }]);
  assert.deepEqual(d.consertadas, [M09]);
});

test("decidirNoTrazer: predicado que falha pergunta", () => {
  const d = decidirNoTrazer({
    caminhos: [M09],
    canonico: "c.md",
    outputs: [],
    codigo: CODIGO,
    consertoDeMigration: () => {
      throw new Error("git caiu");
    },
  });
  assert.deepEqual(d.motivos, [{ motivo: "caminho-clinico-fora-dos-outputs", caminhos: [M09] }]);
  assert.deepEqual(d.consertadas, []);
});

test("o registro grava a linha própria do contrato, byte a byte; sem ela, volta a perguntar", () => {
  const comum = { canonico: "# X\n\n### 1.5 Modo de Execução\n\n## 3. Tasks\n", ciclo: "X-1", fase: "F3", task: "T22", tentativa: 1, quem: "op", quando: "2026-12-10T00:00:00Z" };
  const consentidos = [{ caso: c.CASOS.consertoDeMigrationDoCiclo, motivo: "caminho-clinico-fora-dos-outputs", caminhos: [M09] }];
  const linha = CONTRATO.split("\n").find((l) => l.startsWith(c.ROTULO_CONSERTO_DE_MIGRATION));
  assert.ok(linha, "o contrato tem a linha do caso");
  const r = c.registrosDoTrazer({ ...comum, consentidos, contrato: CONTRATO });
  assert.deepEqual(r.voltam, []);
  assert.equal(r.registros.length, 1);
  assert.equal(r.registros[0].registro.caso, c.CASOS.consertoDeMigrationDoCiclo);
  assert.equal(r.registros[0].registro.sim, linha.slice(c.ROTULO_CONSERTO_DE_MIGRATION.length).trim());
  assert.equal(r.registros[0].gate({ corpo: r.registros[0].registro.sim }).recusar, false);
  const sem = c.registrosDoTrazer({ ...comum, consentidos, contrato: CONTRATO.replace(c.ROTULO_CONSERTO_DE_MIGRATION, "Conserto: ") });
  assert.deepEqual(sem.voltam, [{ motivo: "caminho-clinico-fora-dos-outputs", caminhos: [M09] }]);
  // `→ pergunta` na linha de Consentimentos devolve o caso.
  const restrito = c.registrosDoTrazer({
    ...comum,
    canonico: "# X\n\n### 1.5 Modo de Execução\n\n**Consentimentos:** `conserto-de-migration-do-ciclo` → pergunta\n\n## 3. Tasks\n",
    consentidos,
    contrato: CONTRATO,
  });
  assert.equal(restrito.registros.length, 0);
});

// ── o trazer de verdade ──────────────────────────────────────────────────────

const CICLO = "TESTE-56-conducao";
const CAMINHO = `.agents/ciclo/teste/${CICLO}/canonico.md`;
const DO_CICLO = "db/migrations/20261201000009_m09.sql";
const ANTIGA = "db/migrations/20260101000000_antiga.sql";
const NOVA = "db/migrations/20261210000000_nova.sql";
const M10 = "db/migrations/20261201000010_m10.sql";
const TELA = "app/telas/fichas/laudo/page.tsx";
const PASTA_DE_CARIMBO = ".projeto/state/revisoes";

function task(id, outputs, steps = "faz") {
  return [
    `#### ${id} — tarefa ${id}`,
    "",
    `- **Objetivo:** tarefa ${id}`,
    "- **satisfies:** [AC-TESTE56-1]",
    "- **Inputs:** `README.md`",
    `- **Outputs:** ${outputs}`,
    "- **Estação:** servidor",
    "- **Independente:** sim",
    `- **Steps:** ${steps}`,
    `- **Verificação:** \`echo verificacao-${id}\`.`,
    "- **Esperado:** exit 0.",
    "- **Falha-se:** exit 1.",
    `- **Commit:** \`${CICLO}-F1/${id} — tarefa ${id}\``,
    "",
  ].join("\n");
}

function canonico() {
  return [
    "---",
    `cycle: ${CICLO}`,
    "opened: 2026-12-10",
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
    task("T1", `\`${DO_CICLO}\` (create)`),
    task("T22", "`docs/revisao-t22.md` (create)"),
    task("T5", "`docs/t5.md` (create)", "publica com `db push` pelo verbo sancionado"),
    "## 4. Pronto",
    "",
  ].join("\n");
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
 * Origin bare com `main` (a migration antiga) e o ramo do ciclo, que criou a m09 na T1 antes da
 * T22. `publicada`: uma conferência da T1 com publicação feita depois da m09. `recriada`: a m09
 * publicada, apagada e recriada com o mesmo nome. `noMain`: o mesmo caminho chega ao main por
 * outro ramo (squash). `emVoo`: a T5, que publica, aberta e ainda não conferida. `t5Fechada`: a T5
 * aberta e conferida antes da m09. `t5Reaberta`: e reaberta depois dela. `daPropria`: a m10 criada
 * pela própria T22, num commit anterior à tentativa.
 */
function montar(t, opcoes = {}) {
  const { publicada = false, recriada = false, noMain = false, emVoo = false, t5Fechada = false, t5Reaberta = false, daPropria = false, depoisDoMarcador = false } = opcoes;
  const raiz = pastaTemporaria("trazer-conserto-de-migration-");
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  doMolde(raiz, opcoes, (pasta) => {
    const origin = path.join(pasta, "origin.git");
    execFileSync("git", ["init", "-q", "--bare", origin]);
    const maestra = path.join(pasta, "maestra");
    mkdirSync(maestra);
    const g = gitEm(maestra);
    g("init", "-q", "-b", "main");
    configurar(g);
    g("remote", "add", "origin", origin);
    escreverEm(maestra, { "README.md": "fixture\n", [ANTIGA]: "create table antiga();\n", [TELA]: "export default 1;\n" });
    g("add", "-A");
    g("commit", "-q", "-m", "base");
    g("push", "-q", "origin", "main");
    g("checkout", "-q", "-b", "ciclo-teste");
    const contrato = caminhoDoContrato();
    escreverEm(maestra, { [CAMINHO]: canonico(), ...(contrato ? { [contrato]: CONTRATO } : {}) });
    g("add", "-A");
    g("commit", "-q", "-m", "plano");
    if (t5Fechada || t5Reaberta) {
      g("commit", "-q", "--allow-empty", "-m", "Conducao: abrir T5 tentativa 1 nonce nonceT51");
      g("commit", "-q", "--allow-empty", "-m", "Conducao: T5 conferida", "-m", "Conducao-Task: T5\nConducao-Verificacao: verde\nConducao-Publicacao: nao-se-aplica");
    }
    escreverEm(maestra, { [DO_CICLO]: "create table m09();\n" });
    g("add", "-A");
    g("commit", "-q", "-m", `${CICLO}-F1/T1 — m09`);
    const conferidaComPublicacao = () => g("commit", "-q", "--allow-empty", "-m", "Conducao: T1 conferida", "-m", "Conducao-Task: T1\nConducao-Verificacao: verde\nConducao-Publicacao: feita");
    if (publicada || recriada) conferidaComPublicacao();
    if (recriada) {
      g("rm", "-q", DO_CICLO);
      g("commit", "-q", "-m", "apaga a m09");
      escreverEm(maestra, { [DO_CICLO]: "create table m09();\n" });
      g("add", "-A");
      g("commit", "-q", "-m", "recria a m09");
    }
    if (noMain) {
      g("checkout", "-q", "main");
      escreverEm(maestra, { [DO_CICLO]: "create table m09();\n" });
      g("add", "-A");
      g("commit", "-q", "-m", "hotfix leva a m09 ao main por squash");
      g("push", "-q", "origin", "main");
      g("checkout", "-q", "ciclo-teste");
    }
    if (t5Reaberta) g("commit", "-q", "--allow-empty", "-m", "Conducao: abrir T5 tentativa 2 nonce nonceT52");
    if (depoisDoMarcador) {
      // Marcador de uma tentativa anterior da T22 e a m10 criada depois dele, com subject fora da forma.
      g("commit", "-q", "--allow-empty", "-m", "Conducao: abrir T22 tentativa 7 nonce nonceT227");
      escreverEm(maestra, { [M10]: "create table m10();\n" });
      g("add", "-A");
      g("commit", "-q", "-m", "wip m10");
    }
    if (daPropria) {
      escreverEm(maestra, { [M10]: "create table m10();\n" });
      g("add", "-A");
      g("commit", "-q", "-m", `${CICLO}-F1/T22 — m10`);
    }
    // A T5 aberta: a referência local da tentativa, como o `abrir` deixa.
    if (emVoo) g("update-ref", `refs/conducao-local/${CICLO}/T5/1`, "HEAD");
    g("commit", "-q", "--allow-empty", "-m", "Conducao: ciclo niveis 2", "-m", "Conducao-Niveis: 2");
    g("push", "-q", "origin", "ciclo-teste");
    const filha = path.join(pasta, "filha");
    execFileSync("git", ["clone", "-q", origin, filha]);
    const f = gitEm(filha);
    configurar(f);
  });
  const maestra = path.join(raiz, "maestra");
  const filha = path.join(raiz, "filha");
  const f = gitEm(filha);

  const cli = (...args) => {
    const r = rodar([...args, "--repo", maestra, "--ciclo", CICLO], { env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
    const linhas = r.stdout.split("\n").filter(Boolean);
    return { status: r.status, stderr: r.stderr, saida: linhas.length === 1 ? JSON.parse(linhas[0]) : null, linhas };
  };
  const ok = (...args) => {
    const r = cli(...args);
    assert.equal(r.status, 0, `${args.join(" ")} → ${r.status}\n${r.stderr}\n${r.linhas.join("\n")}`);
    return r.saida;
  };
  const ref = `refs/conducao/${CICLO}/T22/1`;
  /** A filha faz o conserto num commit de código e, com `carimbo`, carimba esse commit noutro. */
  const filhaTrabalha = (arquivos, carimbo = null) => {
    f("fetch", "-q", "origin", `+${ref}:refs/remotes/tentativa`);
    f("checkout", "-q", "--detach", "refs/remotes/tentativa");
    escreverEm(filha, arquivos);
    f("add", "-A");
    f("commit", "-q", "-m", `${CICLO}-F1/T22 — consertos da revisão`);
    const sha = f("rev-parse", "HEAD");
    if (carimbo) {
      escreverEm(filha, { [`${PASTA_DE_CARIMBO}/${sha.slice(0, 8)}.md`]: carimbo(sha) });
      f("add", "-A");
      f("commit", "-q", "-m", `${CICLO}-F1/T22 — carimbo`);
    }
    f("push", "-q", "origin", `HEAD:${ref}`);
    return f("rev-parse", "HEAD");
  };
  ok("autorizar-ciclo", "F1", "--sim", "sim, pode tocar a F1", "--pergunta", "p-00000000000000a1");
  ok("abrir", "T22", "--tentativa", "1", "--nonce", "nonceT221", "--modo-maestra", "auto");
  return { cli, ok, filhaTrabalha };
}

const aprova = (sha) => `---\nsha: ${sha}\nreviewers: database-reviewer · security-reviewer\nachados: database-reviewer=C0/H2/M1/L0 security-reviewer=C0/H0/M1/L0\nveredito: APPROVED\n---\n\nConsertos aplicados.\n`;
const comCritico = (sha) => aprova(sha).replace("security-reviewer=C0", "security-reviewer=C1");
const CONSERTO = { "docs/revisao-t22.md": "revisão\n", [DO_CICLO]: "create table m09();\nalter table m09 enable row level security;\n" };

function avisaSemPerguntar(a, caminhos) {
  const s = a.ok("trazer", "T22", "--tentativa", "1", "--sessao", "s22");
  assert.equal(s.acao, "trazida", JSON.stringify(s));
  assert.equal(s.motivo, undefined, JSON.stringify(s));
  const aviso = s.avisoOperador ?? [];
  for (const caminho of caminhos) {
    assert.ok(aviso.includes(`T22 trouxe sem pergunta (caminho-clinico-fora-dos-outputs): ${caminho}`), JSON.stringify(aviso));
  }
  assert.ok(!aviso.some((l) => l.includes("consertou migration do ciclo")), JSON.stringify(aviso));
  assert.ok(!(s.consentimentos ?? []).some((x) => x.caso === c.CASOS.consertoDeMigrationDoCiclo), JSON.stringify(s.consentimentos));
}

test("trazer: o conserto da m09 do ciclo, sob carimbo que aprova, traz sem pergunta e avisa", (t) => {
  // Só o corpo instalado sem `.git` pula; dentro de um repositório git o contrato tem de ter caminho,
  // senão o positivo sumiria calado e os negativos passariam sozinhos.
  const comGit = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: AQUI, encoding: "utf8" }).status === 0;
  if (!comGit) return t.skip("fora de um repositório git o contrato não tem caminho");
  assert.ok(caminhoDoContrato(), "dentro do git o contrato tem caminho");
  const a = montar(t);
  a.filhaTrabalha(CONSERTO, aprova);
  const s = a.ok("trazer", "T22", "--tentativa", "1", "--sessao", "s22");
  assert.equal(s.acao, "trazida", JSON.stringify(s));
  assert.deepEqual(
    s.consentimentos.map((x) => [x.caso, x.caminhos]),
    [[c.CASOS.consertoDeMigrationDoCiclo, [DO_CICLO]]],
  );
  assert.ok(s.avisoOperador.some((l) => l.includes("consertou migration do ciclo") && l.includes(DO_CICLO)), JSON.stringify(s.avisoOperador));
});

test("trazer: sem carimbo, o conserto da m09 avisa sem pergunta", (t) => {
  const a = montar(t);
  a.filhaTrabalha(CONSERTO);
  avisaSemPerguntar(a, [DO_CICLO]);
});

test("trazer: carimbo com crítico avisa sem pergunta", (t) => {
  const a = montar(t);
  a.filhaTrabalha(CONSERTO, comCritico);
  avisaSemPerguntar(a, [DO_CICLO]);
});

test("trazer: migration já publicada no ciclo avisa sem pergunta", (t) => {
  const a = montar(t, { publicada: true });
  a.filhaTrabalha(CONSERTO, aprova);
  avisaSemPerguntar(a, [DO_CICLO]);
});

test("trazer: migration de antes do ciclo (veio pelo main) avisa sem pergunta", (t) => {
  const a = montar(t);
  a.filhaTrabalha({ "docs/revisao-t22.md": "r\n", [ANTIGA]: "create table antiga();\n-- conserto\n" }, aprova);
  avisaSemPerguntar(a, [ANTIGA]);
});

test("trazer: migration nova na tentativa avisa sem pergunta", (t) => {
  const a = montar(t);
  a.filhaTrabalha({ "docs/revisao-t22.md": "r\n", [NOVA]: "create table nova();\n" }, aprova);
  avisaSemPerguntar(a, [NOVA]);
});

test("trazer: a tela de laudo avisa sem pergunta, mesmo com carimbo", (t) => {
  const a = montar(t);
  a.filhaTrabalha({ "docs/revisao-t22.md": "r\n", [TELA]: "export default 2;\n" }, aprova);
  avisaSemPerguntar(a, [TELA]);
});

test("trazer: outra task que publica, aberta e não conferida, avisa sem pergunta", (t) => {
  const a = montar(t, { emVoo: true });
  a.filhaTrabalha(CONSERTO, aprova);
  avisaSemPerguntar(a, [DO_CICLO]);
});

test("trazer: m09 publicada, apagada e recriada com o mesmo nome avisa sem pergunta", (t) => {
  const a = montar(t, { recriada: true });
  a.filhaTrabalha(CONSERTO, aprova);
  avisaSemPerguntar(a, [DO_CICLO]);
});

test("trazer: o mesmo caminho já no main (squash de outro ramo) avisa sem pergunta", (t) => {
  const a = montar(t, { noMain: true });
  a.filhaTrabalha(CONSERTO, aprova);
  avisaSemPerguntar(a, [DO_CICLO]);
});

test("trazer: carimbo sem a linha de achados avisa sem pergunta", (t) => {
  const a = montar(t);
  a.filhaTrabalha(CONSERTO, (sha) => aprova(sha).replace(/^achados:.*\n/m, ""));
  avisaSemPerguntar(a, [DO_CICLO]);
});

test("trazer: a T5 que publica, aberta e conferida antes da m09, não trava o conserto", (t) => {
  if (!caminhoDoContrato()) return t.skip("fora de um repositório git o contrato não tem caminho");
  const a = montar(t, { t5Fechada: true });
  a.filhaTrabalha(CONSERTO, aprova);
  const s = a.ok("trazer", "T22", "--tentativa", "1", "--sessao", "s22");
  assert.equal(s.acao, "trazida", JSON.stringify(s));
});

test("trazer: a T5 que publica, conferida e reaberta depois da m09, avisa sem pergunta", (t) => {
  const a = montar(t, { t5Reaberta: true });
  a.filhaTrabalha(CONSERTO, aprova);
  avisaSemPerguntar(a, [DO_CICLO]);
});

test("trazer: migration criada pela própria task (não de task anterior) avisa sem pergunta", (t) => {
  const a = montar(t, { daPropria: true });
  a.filhaTrabalha({ "docs/revisao-t22.md": "r\n", [M10]: "create table m10();\n-- conserto\n" }, aprova);
  avisaSemPerguntar(a, [M10]);
});

test("trazer: migration criada depois de um marcador anterior da própria task avisa sem pergunta", (t) => {
  const a = montar(t, { depoisDoMarcador: true });
  a.filhaTrabalha({ "docs/revisao-t22.md": "r\n", [M10]: "create table m10();\n-- conserto\n" }, aprova);
  avisaSemPerguntar(a, [M10]);
});
