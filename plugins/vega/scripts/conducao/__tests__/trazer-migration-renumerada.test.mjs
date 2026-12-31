/**
 * trazer-migration-renumerada.test.mjs — o caso `migration-renumerada` (hotfix
 * conducao-paradas-fabricadas, 10/12/2026; ATRM-60 D39 e D41).
 *
 * O caso medido: os Outputs da T12 do ATRM-60 declaravam a m06 em
 * `…20261211010500_atrm60_m06_papeis_copia_e_espelho.sql`; a operária a criou em
 * `…20261211010800_atrm60_m06_…`, acima do máximo no ato de criar, como a regra
 * de migration manda, e o `trazer` perguntou por `caminho-clinico-fora-dos-outputs`.
 * O plano não tem como saber o timestamp antes de criar. Agora a migration
 * declarada, criada pela tentativa com o mesmo nome e timestamp maior, segue
 * sem pergunta, grava o caso e avisa. Seguem perguntando: migration nova de nome
 * que o plano não declara (a m07b da D41), timestamp menor que o declarado,
 * outro diretório, a declarada também criada, duas renumerações da mesma,
 * migration que já existia, tela de laudo.
 *
 * Hotfix trazer-sem-pergunta, 16/12/2026: o `trazer` não pergunta mais por nada que o diff
 * toca. O que não é consentido sai `trazida` com a linha `<task> trouxe sem pergunta (<motivo>):
 * <caminho>` no `avisoOperador`, e sem a linha do caso consentido ("com outro timestamp").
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
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { rodar } from "./in-process.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(AQUI, "..", "conducao.mjs");
const CONTRATO = readFileSync(path.resolve(AQUI, "../../../skills/conduct/references/contrato.md"), "utf8");

// ── a função pura ────────────────────────────────────────────────────────────

const MIGRACOES = ["db/migrations/**"];
const DECLARADA = "db/migrations/20261211010500_m06_papeis.sql";
const CRIADA = "db/migrations/20261211010800_m06_papeis.sql";

const fatos = (sobre = {}) => ({ caminho: CRIADA, migracoes: MIGRACOES, outputs: [DECLARADA, "db/tests/T12.sql"], caminhos: [CRIADA, "db/tests/T12.sql"], criada: true, ...sobre });

test("D39: a migration declarada, criada com timestamp maior e o mesmo nome, corresponde à declarada", () => {
  assert.equal(c.migrationRenumerada(fatos()), DECLARADA);
});

test("segue perguntando: cada condição que falta", () => {
  const casos = [
    ["adaptador sem migracoes", { migracoes: [] }],
    ["não é migration do adaptador", { caminho: "app/telas/fichas/laudo/20261211010800_m06_papeis.sql" }],
    ["sem timestamp de 14 dígitos", { caminho: "db/migrations/m06_papeis.sql" }],
    ["a tentativa não criou (já existia)", { criada: false }],
    ["predicado que não diz true", { criada: "sim" }],
    ["nome que o plano não declara (a m07b)", { caminho: "db/migrations/20261211010950_m07b_policies.sql" }],
    ["timestamp menor que o declarado", { caminho: "db/migrations/20261211010400_m06_papeis.sql" }],
    ["outro diretório", { caminho: "db/migrations/velhas/20261211010800_m06_papeis.sql", migracoes: ["db/migrations/**"] }],
    ["a declarada também criada", { caminhos: [CRIADA, DECLARADA] }],
    ["duas renumerações da mesma declarada", { caminhos: [CRIADA, "db/migrations/20261211010900_m06_papeis.sql"] }],
    [
      "duas declaradas com o mesmo nome (ambígua)",
      { outputs: [DECLARADA, "db/migrations/20261211010600_m06_papeis.sql"] },
    ],
    ["o próprio caminho declarado", { outputs: [DECLARADA, CRIADA] }],
  ];
  for (const [nome, sobre] of casos) assert.equal(c.migrationRenumerada(fatos(sobre)), null, nome);
});

const CODIGO = {
  definemAParada: ["db/scripts/**"],
  caminhosProtegidos: ["app/telas/fichas/**", "db/migrations/**"],
  telasProtegidasDosSteps: ["app/telas/fichas/**"],
  foraDasTelasDosSteps: [],
  alcanceDosHooks: [],
  migracoes: MIGRACOES,
};

test("decidirNoTrazer: a renumerada vira consentido e sai dos motivos; a m07b e a tela perguntam", () => {
  const m07b = "db/migrations/20261211010950_m07b_policies.sql";
  const tela = "app/telas/fichas/laudo/page.tsx";
  const d = decidirNoTrazer({ caminhos: [CRIADA, m07b, tela], canonico: "c.md", outputs: [DECLARADA], codigo: CODIGO, criadaNaFaixa: () => true, declaradaAusente: () => true });
  assert.deepEqual(d.motivos, [{ motivo: "caminho-clinico-fora-dos-outputs", caminhos: [m07b, tela] }]);
  assert.deepEqual(d.consentidos, [{ caso: c.CASOS.migrationRenumerada, motivo: "caminho-clinico-fora-dos-outputs", caminhos: [CRIADA] }]);
  assert.deepEqual(d.renumeradas, [{ caminho: CRIADA, declarada: DECLARADA }]);
  assert.ok(d.foraDosOutputs.includes(CRIADA), "a renumerada vai ao relato de fora dos Outputs");
});

test("decidirNoTrazer: a declarada que já existe (de task anterior, re-listada) faz a renumerada perguntar", () => {
  let pedida = null;
  const d = decidirNoTrazer({
    caminhos: [CRIADA],
    canonico: "c.md",
    outputs: [DECLARADA],
    codigo: CODIGO,
    criadaNaFaixa: () => true,
    declaradaAusente: (x) => {
      pedida = x;
      return false;
    },
  });
  assert.equal(pedida, DECLARADA);
  assert.deepEqual(d.motivos, [{ motivo: "caminho-clinico-fora-dos-outputs", caminhos: [CRIADA] }]);
  assert.deepEqual(d.renumeradas, []);
  const falha = decidirNoTrazer({
    caminhos: [CRIADA],
    canonico: "c.md",
    outputs: [DECLARADA],
    codigo: CODIGO,
    criadaNaFaixa: () => true,
    declaradaAusente: () => {
      throw new Error("git caiu");
    },
  });
  assert.deepEqual(falha.renumeradas, []);
});

test("decidirNoTrazer: caminho protegido que não é migration nem chega aos predicados", () => {
  const tela = "app/telas/fichas/laudo/page.tsx";
  const vistos = [];
  decidirNoTrazer({ caminhos: [tela], canonico: "c.md", outputs: [], codigo: CODIGO, criadaNaFaixa: (x) => (vistos.push(x), true), declaradaAusente: () => true });
  assert.deepEqual(vistos, []);
});

test("decidirNoTrazer: sem o predicado, ou com ele falhando, a renumerada pergunta", () => {
  const sem = decidirNoTrazer({ caminhos: [CRIADA], canonico: "c.md", outputs: [DECLARADA], codigo: CODIGO });
  assert.deepEqual(sem.motivos, [{ motivo: "caminho-clinico-fora-dos-outputs", caminhos: [CRIADA] }]);
  const falha = decidirNoTrazer({
    caminhos: [CRIADA],
    canonico: "c.md",
    outputs: [DECLARADA],
    codigo: CODIGO,
    criadaNaFaixa: () => {
      throw new Error("git caiu");
    },
  });
  assert.deepEqual(falha.motivos, [{ motivo: "caminho-clinico-fora-dos-outputs", caminhos: [CRIADA] }]);
  assert.deepEqual(falha.renumeradas, []);
});

test("o registro grava a linha própria do contrato, byte a byte; sem ela, ou com `→ pergunta`, volta a perguntar", () => {
  const comum = { canonico: "# X\n\n### 1.5 Modo de Execução\n\n## 3. Tasks\n", ciclo: "X-1", fase: "F2", task: "T12", tentativa: 1, quem: "op", quando: "2026-12-10T00:00:00Z" };
  const consentidos = [{ caso: c.CASOS.migrationRenumerada, motivo: "caminho-clinico-fora-dos-outputs", caminhos: [CRIADA] }];
  const linha = CONTRATO.split("\n").find((l) => l.startsWith(c.ROTULO_MIGRATION_RENUMERADA));
  assert.ok(linha, "o contrato tem a linha do caso");
  const r = c.registrosDoTrazer({ ...comum, consentidos, contrato: CONTRATO });
  assert.deepEqual(r.voltam, []);
  assert.equal(r.registros.length, 1);
  assert.equal(r.registros[0].registro.caso, c.CASOS.migrationRenumerada);
  assert.equal(r.registros[0].registro.sim, linha.slice(c.ROTULO_MIGRATION_RENUMERADA.length).trim());
  const sem = c.registrosDoTrazer({ ...comum, consentidos, contrato: CONTRATO.replace(c.ROTULO_MIGRATION_RENUMERADA, "Renumerada: ") });
  assert.deepEqual(sem.voltam, [{ motivo: "caminho-clinico-fora-dos-outputs", caminhos: [CRIADA] }]);
  const restrito = c.registrosDoTrazer({
    ...comum,
    canonico: "# X\n\n### 1.5 Modo de Execução\n\n**Consentimentos:** `migration-renumerada` → pergunta\n\n## 3. Tasks\n",
    consentidos,
    contrato: CONTRATO,
  });
  assert.equal(restrito.registros.length, 0);
});

// ── o trazer de verdade ──────────────────────────────────────────────────────

const CICLO = "TESTE-57-conducao";
const CAMINHO = `.agents/ciclo/teste/${CICLO}/canonico.md`;
const TESTE_DA_TASK = "db/tests/T12.sql";
const ANTIGA = "db/migrations/20260101000000_antiga.sql";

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
    "**Largura do ciclo:** 1",
    "",
    "## 3. Tasks",
    "",
    "### F1 — fase F1 (**Modelo:** sonnet)",
    "",
    "#### T12 — a m06",
    "",
    "- **Objetivo:** a m06",
    "- **satisfies:** [AC-TESTE57-1]",
    "- **Inputs:** `README.md`",
    `- **Outputs:** \`${DECLARADA}\` (create) · \`${TESTE_DA_TASK}\` (create)`,
    "- **Estação:** servidor",
    "- **Independente:** sim",
    "- **Steps:** escreve a m06",
    "- **Verificação:** `echo ok`.",
    "- **Esperado:** exit 0.",
    "- **Falha-se:** exit 1.",
    `- **Commit:** \`${CICLO}-F1/T12 — m06\``,
    "",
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
 * `jaExiste`: a migration de nome renumerado já está no ramo antes da tentativa (não é criação dela).
 * `declaradaExiste`: a declarada já está no ramo (criada por task anterior e re-listada nos Outputs).
 */
function montar(t, { jaExiste = false, declaradaExiste = false } = {}) {
  const raiz = pastaTemporaria("trazer-migration-renumerada-");
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const origin = path.join(raiz, "origin.git");
  execFileSync("git", ["init", "-q", "--bare", origin]);
  const maestra = path.join(raiz, "maestra");
  mkdirSync(maestra);
  const g = gitEm(maestra);
  g("init", "-q", "-b", "main");
  configurar(g);
  g("remote", "add", "origin", origin);
  escreverEm(maestra, { "README.md": "fixture\n", [ANTIGA]: "create table antiga();\n" });
  g("add", "-A");
  g("commit", "-q", "-m", "base");
  g("push", "-q", "origin", "main");
  g("checkout", "-q", "-b", "ciclo-teste");
  const contrato = caminhoDoContrato();
  escreverEm(maestra, { [CAMINHO]: canonico(), ...(contrato ? { [contrato]: CONTRATO } : {}) });
  g("add", "-A");
  g("commit", "-q", "-m", "plano");
  if (jaExiste || declaradaExiste) {
    escreverEm(maestra, { [jaExiste ? CRIADA : DECLARADA]: "create table m06();\n" });
    g("add", "-A");
    g("commit", "-q", "-m", "m06 de antes");
  }
  g("commit", "-q", "--allow-empty", "-m", "Conducao: ciclo niveis 2", "-m", "Conducao-Niveis: 2");
  g("push", "-q", "origin", "ciclo-teste");
  const filha = path.join(raiz, "filha");
  execFileSync("git", ["clone", "-q", origin, filha]);
  const f = gitEm(filha);
  configurar(f);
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
  const ref = `refs/conducao/${CICLO}/T12/1`;
  const filhaTrabalha = (arquivos) => {
    f("fetch", "-q", "origin", `+${ref}:refs/remotes/tentativa`);
    f("checkout", "-q", "--detach", "refs/remotes/tentativa");
    escreverEm(filha, arquivos);
    f("add", "-A");
    f("commit", "-q", "-m", `${CICLO}-F1/T12 — m06`);
    f("push", "-q", "origin", `HEAD:${ref}`);
  };
  ok("autorizar-ciclo", "F1", "--sim", "sim, pode tocar a F1", "--pergunta", "p-00000000000000b1");
  // O caso que abre o processo de verdade: confere o código de saída que o shell vê.
  const abriu = spawnSync(process.execPath, [SCRIPT, "abrir", "T12", "--tentativa", "1", "--nonce", "nonceT121", "--modo-maestra", "auto", "--repo", maestra, "--ciclo", CICLO], { encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  assert.equal(abriu.status, 0, abriu.stderr);
  return { cli, ok, filhaTrabalha };
}

function avisaSemPerguntar(a, caminhos) {
  const s = a.ok("trazer", "T12", "--tentativa", "1", "--sessao", "s12");
  assert.equal(s.acao, "trazida", JSON.stringify(s));
  assert.equal(s.motivo, undefined, JSON.stringify(s));
  const aviso = s.avisoOperador ?? [];
  for (const caminho of caminhos) {
    assert.ok(aviso.includes(`T12 trouxe sem pergunta (caminho-clinico-fora-dos-outputs): ${caminho}`), JSON.stringify(aviso));
  }
  assert.ok(!aviso.some((l) => l.includes("com outro timestamp")), JSON.stringify(aviso));
  assert.ok(!(s.consentimentos ?? []).some((x) => x.caso === c.CASOS.migrationRenumerada), JSON.stringify(s.consentimentos));
}

test("trazer: a m06 criada com timestamp acima do declarado traz sem pergunta e avisa", (t) => {
  const comGit = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: AQUI, encoding: "utf8" }).status === 0;
  if (!comGit) return t.skip("fora de um repositório git o contrato não tem caminho");
  assert.ok(caminhoDoContrato(), "dentro do git o contrato tem caminho");
  const a = montar(t);
  a.filhaTrabalha({ [CRIADA]: "create table m06();\n", [TESTE_DA_TASK]: "select 1;\n" });
  const s = a.ok("trazer", "T12", "--tentativa", "1", "--sessao", "s12");
  assert.equal(s.acao, "trazida", JSON.stringify(s));
  assert.deepEqual(s.consentimentos.map((x) => [x.caso, x.caminhos]), [[c.CASOS.migrationRenumerada, [CRIADA]]]);
  assert.ok(s.avisoOperador.some((l) => l.includes("com outro timestamp") && l.includes(CRIADA) && l.includes(DECLARADA)), JSON.stringify(s.avisoOperador));
});

test("trazer: a m07b, migration de nome que o plano não declara, avisa sem pergunta", (t) => {
  const m07b = "db/migrations/20261211010950_m07b_policies.sql";
  const a = montar(t);
  a.filhaTrabalha({ [CRIADA]: "create table m06();\n", [m07b]: "create policy p on x;\n", [TESTE_DA_TASK]: "select 1;\n" });
  // A m07b avisa sem pergunta. A m06 renumerada sempre leva o aviso "com outro timestamp"; quando o
  // contrato do HEAD não tem caminho (o corpo instalado num repositório limpo) o caso não se grava,
  // volta aos motivos e leva também a linha "sem pergunta"; com contrato, só a primeira.
  const s = a.ok("trazer", "T12", "--tentativa", "1", "--sessao", "s12");
  assert.equal(s.acao, "trazida", JSON.stringify(s));
  const aviso = s.avisoOperador ?? [];
  assert.ok(aviso.includes(`T12 trouxe sem pergunta (caminho-clinico-fora-dos-outputs): ${m07b}`), JSON.stringify(aviso));
  const consentida = aviso.some((l) => l.includes("com outro timestamp") && l.includes(CRIADA));
  const semPergunta = aviso.includes(`T12 trouxe sem pergunta (caminho-clinico-fora-dos-outputs): ${CRIADA}`);
  assert.ok(consentida, JSON.stringify(aviso));
  assert.equal(semPergunta, !caminhoDoContrato(), JSON.stringify(aviso));
});

test("trazer: timestamp menor que o declarado avisa sem pergunta", (t) => {
  const menor = "db/migrations/20261211010400_m06_papeis.sql";
  const a = montar(t);
  a.filhaTrabalha({ [menor]: "create table m06();\n", [TESTE_DA_TASK]: "select 1;\n" });
  avisaSemPerguntar(a, [menor]);
});

test("trazer: a migration de nome renumerado que já existia no ramo, mexida pela tentativa, avisa sem pergunta", (t) => {
  const a = montar(t, { jaExiste: true });
  a.filhaTrabalha({ [CRIADA]: "create table m06();\n-- mexida\n", [TESTE_DA_TASK]: "select 1;\n" });
  avisaSemPerguntar(a, [CRIADA]);
});

test("trazer: a declarada já existe no ramo (task anterior) e a tentativa cria outra com o mesmo nome: avisa sem pergunta", (t) => {
  const a = montar(t, { declaradaExiste: true });
  a.filhaTrabalha({ [CRIADA]: "alter table m06 add column y int;\n", [TESTE_DA_TASK]: "select 1;\n" });
  avisaSemPerguntar(a, [CRIADA]);
});
