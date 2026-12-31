/**
 * conserto-de-protocolo.test.mjs — o conserto da cauda de protocolo (D-VEGA42-2, T8 do VEGA-42):
 * o marcador da tentativa sobrescrito se refaz, a `posse-alheia` transitória relê, a trazida sem
 * conferência espera, tudo dentro do teto por espécie e fase (`BOTOES.tetoConsertoDeProtocolo`);
 * no estouro, e nos motivos que nunca entram, a condução pergunta como antes.
 *
 * Montagem de git como a de `conducao-consertos-git.test.mjs`: origin bare, árvore da maestra no ramo
 * do ciclo, clone da filha, hooks desligados.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { BOTOES } from "../botoes.mjs";
import { ErroPlano } from "../ler-plano.mjs";
import { ESPECIES_DE_CONSERTO, consertoDeProtocolo, regraTrazidaSemConferencia } from "../regras.mjs";
import { exigirPosseComConserto, refazerMarcador, refs, trazer, trocarLeitorDaPosse } from "../git-conducao.mjs";
import { rodar } from "./in-process.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(AQUI, "..", "conducao.mjs");
const CICLO = "TESTE-1-conducao";
const CAMINHO = `.agents/ciclo/teste/${CICLO}/canonico.md`;

function task(id) {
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
    `- **Commit:** \`${CICLO}-F1/${id} — tarefa ${id}\``,
    "",
  ].join("\n");
}

const canonico = () =>
  [
    "---",
    `cycle: ${CICLO}`,
    "opened: 2026-12-19",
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
    task("T1"),
    "## 4. Pronto",
    "",
  ].join("\n");

const gitEm = (dir) => (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function configurar(g) {
  for (const [k, v] of [["core.hooksPath", "/dev/null"], ["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"]])
    g("config", k, v);
}

function ambiente(t) {
  const raiz = pastaTemporaria("conserto-de-protocolo-");
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const origin = path.join(raiz, "origin.git");
  execFileSync("git", ["init", "-q", "--bare", origin]);
  const maestra = path.join(raiz, "maestra");
  mkdirSync(maestra);
  const g = gitEm(maestra);
  g("init", "-q", "-b", "ciclo-teste");
  configurar(g);
  g("remote", "add", "origin", origin);
  mkdirSync(path.join(maestra, path.dirname(CAMINHO)), { recursive: true });
  writeFileSync(path.join(maestra, "README.md"), "fixture\n");
  writeFileSync(path.join(maestra, CAMINHO), canonico());
  g("add", "-A");
  g("commit", "-q", "-m", "plano");
  g("commit", "-q", "--allow-empty", "-m", "Conducao: ciclo niveis 2", "-m", "Conducao-Niveis: 2");
  g("push", "-q", "origin", "ciclo-teste", "ciclo-teste:main");
  const filha = path.join(raiz, "filha");
  execFileSync("git", ["clone", "-q", origin, filha]);
  const f = gitEm(filha);
  configurar(f);
  const ok = (...args) => {
    const r = rodar([...args, "--repo", maestra, "--ciclo", CICLO], { env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
    assert.equal(r.status, 0, `${args.join(" ")} → ${r.status}\n${r.stderr}\n${r.stdout}`);
    return JSON.parse(r.stdout.split("\n").filter(Boolean).at(-1));
  };
  ok("autorizar-ciclo", "F1", "--sim", "sim, pode tocar a F1", "--pergunta", "p-00000000000000a1");
  // O caso que abre o processo de verdade: confere o código de saída que o shell vê.
  const abriu = spawnSync(process.execPath, [SCRIPT, "abrir", "T1", "--tentativa", "1", "--nonce", "nonceT11", "--modo-maestra", "auto", "--repo", maestra, "--ciclo", CICLO], { encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  assert.equal(abriu.status, 0, abriu.stderr);
  f("fetch", "-q", "origin", `+${refs.tentativa(CICLO, "T1", 1)}:refs/remotes/tentativa`);
  f("checkout", "-q", "--detach", "refs/remotes/tentativa");
  mkdirSync(path.join(filha, "src"), { recursive: true });
  writeFileSync(path.join(filha, "src/t1.mjs"), "1\n");
  f("add", "-A");
  f("commit", "-q", "-m", `${CICLO}-F1/T1 — trabalho`);
  f("push", "-q", "origin", `HEAD:${refs.tentativa(CICLO, "T1", 1)}`);
  return { maestra, g, f, local: refs.tentativaLocal(CICLO, "T1", 1), ponta: f("rev-parse", "HEAD") };
}

const traz = (a, consertos) => trazer({ repo: a.maestra, ciclo: CICLO, task: "T1", tentativa: 1, consertos });

test("marcador sobrescrito pela condutora e refeito e o trazer segue", (t) => {
  const a = ambiente(t);
  const marcador = a.g("rev-parse", a.local);
  // O incidente: a condutora busca a ponta por cima da referência local.
  a.g("fetch", "-q", "origin", `+${refs.tentativa(CICLO, "T1", 1)}:${a.local}`);
  assert.notEqual(a.g("rev-parse", a.local), marcador);
  const sem = traz(a, null);
  assert.equal(sem.acao, "perguntar");
  assert.equal(sem.motivo, "marcador-invalido");
  const r = traz(a, {});
  assert.notEqual(r.acao, "perguntar", JSON.stringify(r));
  assert.deepEqual(r.consertoDeMarcador, { n: 1, teto: BOTOES.tetoConsertoDeProtocolo });
  assert.equal(a.g("log", "-1", "--format=%s"), `${CICLO}-F1/T1 — trabalho`);
});

test("conserto repetido nao repete commit nem abre operaria duas vezes", (t) => {
  const a = ambiente(t);
  const marcador = a.g("rev-parse", a.local);
  a.g("fetch", "-q", "origin", `+${refs.tentativa(CICLO, "T1", 1)}:${a.local}`);
  const cabeca = a.g("rev-parse", "HEAD");
  const refsAntes = a.g("for-each-ref", "--format=%(refname)", "refs/conducao", "refs/conducao-local");
  const um = refazerMarcador({ repo: a.maestra, ciclo: CICLO, task: "T1", tentativa: 1 });
  const dois = refazerMarcador({ repo: a.maestra, ciclo: CICLO, task: "T1", tentativa: 1 });
  assert.equal(um, marcador);
  assert.equal(dois, marcador);
  assert.equal(a.g("rev-parse", "HEAD"), cabeca, "refazer o marcador não commita");
  assert.equal(a.g("for-each-ref", "--format=%(refname)", "refs/conducao", "refs/conducao-local"), refsAntes, "nenhuma referência de tentativa nova (nenhuma operária a mais)");
  assert.equal(a.g("for-each-ref", "refs/conducao-busca"), "", "a busca temporária é apagada");
});

test("estouro do teto de conserto pergunta como hoje", (t) => {
  const teto = BOTOES.tetoConsertoDeProtocolo;
  for (const especie of ESPECIES_DE_CONSERTO) {
    assert.equal(consertoDeProtocolo({ especie, contas: { [especie]: teto - 1 } }).conserta, true, `${especie}: abaixo do teto conserta`);
    const c = consertoDeProtocolo({ especie, contas: { [especie]: teto } });
    assert.equal(c.conserta, false, `${especie}: no teto pergunta`);
    assert.equal(c.porque, "teto-estourado");
  }
  // Sem a conta da fase não há como contar o teto: pergunta, nunca espera sem prazo.
  assert.equal(consertoDeProtocolo({ especie: "marcador-invalido" }).conserta, false);
  // No git: com a conta no teto, o marcador sobrescrito pergunta como hoje.
  const a = ambiente(t);
  a.g("fetch", "-q", "origin", `+${refs.tentativa(CICLO, "T1", 1)}:${a.local}`);
  const r = traz(a, { "marcador-invalido": teto });
  assert.equal(r.acao, "perguntar");
  assert.equal(r.motivo, "marcador-invalido");
  // A trazida sem conferência: dentro do teto espera, no teto pergunta.
  const ctx = (consertosDaFase) => ({
    acao: (tipo, alvo, tentativa, campos) => ({ acao: tipo, alvo, tentativa, ...campos }),
    fase: { id: "F1" },
    tasks: [{ id: "T1" }],
    trazidas: new Map([["T1", { tentativa: 1, nonce: "n", ref: "r" }]]),
    conferencia: null,
    casoDeConferencia: () => null,
    opcoesDaConferencia: () => [],
    autorizadas: new Set(["F1"]),
    consertosDaFase,
  });
  const espera = regraTrazidaSemConferencia(ctx({ "trazida-sem-conferencia": 0 }));
  if (espera) {
    assert.equal(espera.acao, "esperar");
    assert.equal(espera.motivo, "aguardando-conferencia");
    assert.equal(regraTrazidaSemConferencia(ctx({ "trazida-sem-conferencia": teto })).motivo, "trazida-sem-conferencia");
  }
});

test("posse alheia transitoria relê dentro do teto e persistente pergunta como hoje", (t) => {
  const a = ambiente(t);
  const dona = { estado: "dona", lock_id: "L", epoca: 1 };
  const alheia = { estado: "outra", motivo: "outra árvore" };
  const leituras = [alheia, dona];
  const antes = trocarLeitorDaPosse(() => leituras.shift() ?? dona);
  t.after(() => trocarLeitorDaPosse(antes));
  assert.throws(() => exigirPosseComConserto({ repo: a.maestra, ciclo: CICLO }), (e) => e instanceof ErroPlano && e.codigo === "posse-alheia");
  leituras.splice(0, leituras.length, alheia, dona);
  const r = exigirPosseComConserto({ repo: a.maestra, ciclo: CICLO, consertos: {} });
  assert.equal(r.estado, "dona");
  assert.equal(r.consertos, 1);
  trocarLeitorDaPosse(() => alheia);
  assert.throws(() => exigirPosseComConserto({ repo: a.maestra, ciclo: CICLO, consertos: {} }), (e) => e.codigo === "posse-alheia");
});

test("motivo de integridade nunca entra no conserto", () => {
  for (const motivo of ["integridade", "dado-de-pessoa", "decisao-de-pessoa"]) {
    const c = consertoDeProtocolo({ especie: "marcador-invalido", contas: {}, motivo });
    assert.equal(c.conserta, false, motivo);
    assert.equal(c.porque, "nunca-entra-no-conserto");
  }
  assert.equal(consertoDeProtocolo({ especie: "ponta-divergente", contas: {} }).conserta, false);
});

test("conflito do trazer nao e especie de conserto: reabre a task como falha", () => {
  assert.equal(consertoDeProtocolo({ especie: "conflito-ja-respondido", contas: {} }).conserta, false);
  assert.equal(consertoDeProtocolo({ especie: "conflito-ja-respondido", contas: {} }).porque, "especie-fora-do-conserto");
});

test("constante nova cita a medida de origem", () => {
  const texto = readFileSync(path.resolve(AQUI, "..", "botoes.mjs"), "utf8");
  const i = texto.indexOf("tetoConsertoDeProtocolo:");
  assert.ok(i > 0, "a constante existe");
  const doc = texto.slice(texto.lastIndexOf("/**", i), i);
  assert.match(doc, /Origem:[\s\S]*linha-de-base-T2[\s\S]*19\/12\/2026/, "cita a nota e a data da medida");
  assert.match(doc, /Muda quando:/);
  assert.equal(BOTOES.tetoConsertoDeProtocolo, 2, "o valor da linha de base");
});
