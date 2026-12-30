/**
 * stop-scope.test.mjs — VEGA-38 T18 (AC-VEGA38-1, AC-VEGA38-2, D-VEGA38-10): cada parada com o seu
 * alcance. Os exemplos levam o nome dos casos que o plano aponta (ATRM-71, BNFT-3, GAME-3) com a forma
 * da parada de cada um; o plano não registra os dados deles, então nada aqui é réplica do histórico.
 *
 * destino: porta sempre
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { comPerguntasAbertas, decidir, estadoDasTasks, problemasDaEntrada } from "../conducao.mjs";
import { esperarFilha } from "../git-conducao.mjs";
import { marcasDoLog } from "../marcas.mjs";
import { NEW_MODE_SUBJECT, STOP_TABLE, isNewMode, scopeOf } from "../stop-scope.mjs";

const task = (id, deps = [], extra = {}) => ({ id, fase: "F1", deps, outputs: [`src/${id}.mjs`], estacao: "servidor", prazoMin: 120, publicacao: [], protegida: [], classe: "comum", ...extra });
const planoDe = (tasks) => ({ fases: [{ id: "F1", tasks: tasks.map((t) => t.id), modelo: "sonnet" }], porId: new Map(tasks.map((t) => [t.id, t])), largura: 3 });
const item = (t, motivo, extra = {}) => ({ task: t, tentativa: 1, motivo, abertaEm: "2026-12-26T10:00:00Z", ...extra });
const vazio = () => ({ feitas: new Set(), recusadas: new Set(), emVoo: new Map(), falhas: new Map(), falhasAmbiente: new Map(), maxTent: new Map(), trazidas: new Map(), decididos: new Set() });
const voo = (...ids) => new Map(ids.map((id) => [id, { task: id, tentativa: 1, nonce: `n-${id}`, ref: `refs/conducao/x/${id}/1`, abertaEm: Date.parse("2026-12-26T09:00:00Z") / 1000 }]));
const filha = (id, extra = {}) => ({ sessao: `s-${id}`, task: id, tentativa: 1, nonce: `n-${id}`, estado: "RUNNING", ...extra });

function decidirNovo({ tasks, estado = vazio(), perguntasAbertas, filhas = [], newMode = true, extra = {} }) {
  return decidir({
    ciclo: "TESTE-18-alcance",
    head: "a".repeat(40),
    plano: planoDe(tasks),
    planoBlob: "b".repeat(40),
    autorizacoes: [{ fase: "F1", sha: "c".repeat(40) }],
    estado,
    entrada: { filhas, ...(perguntasAbertas ? { perguntasAbertas } : {}) },
    agora: Date.parse("2026-12-26T10:00:00Z") / 1000,
    newMode,
    ...extra,
  });
}

test("pergunta da T1 não segura a T2 que não depende dela", () => {
  // Forma do ATRM-71: uma pergunta aberta numa task e outra task independente parada atrás dela.
  const d = decidirNovo({ tasks: [task("T1"), task("T2")], estado: { ...vazio(), emVoo: voo("T1") }, filhas: [filha("T1")], perguntasAbertas: [item("T1", "pergunta-da-filha")] });
  assert.equal(d.acao, "abrir", JSON.stringify(d));
  assert.deepEqual(d.tarefas.map((t) => t.task), ["T2"]);
  assert.deepEqual(d.presas, [{ task: "T1", motivo: "pergunta-da-filha" }]);
});

test("quem depende da task parada não abre", () => {
  const d = decidirNovo({ tasks: [task("T1"), task("T2", ["T1"]), task("T3")], perguntasAbertas: [item("T1", "terceira-falha")] });
  assert.equal(d.acao, "abrir", JSON.stringify(d));
  assert.deepEqual(d.tarefas.map((t) => t.task), ["T3"]);
});

test("conflito ao juntar segura só a task", () => {
  assert.equal(scopeOf("conflito"), "task");
  assert.equal(scopeOf("juncao-repetida"), "task");
  const tasks = [task("T1"), task("T2")];
  const estado = { ...vazio(), emVoo: voo("T1") };
  const d = decidirNovo({ tasks, estado, filhas: [filha("T1", { aviso: "T1-OK abcdef12 n-T1" })], perguntasAbertas: [item("T1", "conflito")] });
  assert.equal(d.acao, "abrir", JSON.stringify(d));
  assert.deepEqual(d.tarefas.map((t) => t.task), ["T2"]);
  assert.deepEqual(problemasDaEntrada({ perguntasAbertas: [item("T1", "conflito")] }, { newMode: true }), []);
  // No modo antigo vale a lista de hoje: conflito não entra em `perguntasAbertas`.
  assert.ok(problemasDaEntrada({ perguntasAbertas: [item("T1", "conflito")] }).some((p) => /motivo/.test(p)));
});

test("CI vermelho segura só a publicação", () => {
  // Forma do BNFT-3: o vermelho do CI com task que não publica ainda por fazer.
  const tasks = [task("T1", [], { publicacao: ["db push"] }), task("T2")];
  const d = decidirNovo({ tasks, perguntasAbertas: [{ motivo: "ci-vermelho", abertaEm: "2026-12-26T09:30:00Z" }] });
  assert.equal(d.acao, "abrir", JSON.stringify(d));
  assert.deepEqual(d.tarefas.map((t) => t.task), ["T2"]);
  assert.deepEqual(problemasDaEntrada({ perguntasAbertas: [{ motivo: "ci-vermelho", abertaEm: "2026-12-26T09:30:00Z" }] }, { newMode: true }), []);
});

test("sem mais nada independente a condução espera e diz o que está preso", () => {
  const d = decidirNovo({ tasks: [task("T1"), task("T2", ["T1"])], perguntasAbertas: [item("T1", "terceira-falha")] });
  assert.equal(d.acao, "esperar", JSON.stringify(d));
  assert.equal(d.motivo, "esperando-resposta");
  assert.deepEqual(d.presas, [{ task: "T1", motivo: "terceira-falha" }]);
  assert.deepEqual(d.dependentes, ["T2"]);
  assert.equal(d.opcoes, undefined);
  assert.equal(d.recomendada, undefined);
});

test("o não do operador não conta falha", () => {
  const marca = (coberta, extra) => `${"d".repeat(40)}\x1fConducao: T1 tentativa 1 falhou\x1fcoberta-por-reinicio: ${coberta}${extra}\x1e`;
  const recusada = marcasDoLog(marca("nao", "\nConducao-Falha-Recusada: sim"));
  assert.equal(estadoDasTasks(recusada, []).falhas.get("T1"), undefined);
  assert.equal(estadoDasTasks(marcasDoLog(marca("nao", "")), []).falhas.get("T1"), 1);
});

test("filha parada num clique avisa no primeiro turno", () => {
  // Forma do GAME-3: a filha parada num clique enquanto há outra coisa a fazer.
  const d = decidirNovo({ tasks: [task("T1"), task("T2")], estado: { ...vazio(), emVoo: voo("T1") }, filhas: [filha("T1", { statusBucket: "BLOCKED" })] });
  assert.equal(d.acao, "abrir", JSON.stringify(d));
  assert.match(d.avisoOperador[0], /T1 está parada num clique/);
  // No modo antigo é a pergunta de sempre.
  const antigo = decidirNovo({ tasks: [task("T1")], estado: { ...vazio(), emVoo: voo("T1") }, filhas: [filha("T1", { statusBucket: "BLOCKED" })], newMode: false });
  assert.equal(antigo.motivo, "filha-esperando-clique", JSON.stringify(antigo));
  assert.equal(antigo.avisoOperador, undefined);
});

test("a ordem do banco segura a task, e a migration sem publicação só o que publica", () => {
  assert.equal(scopeOf("ordem-do-banco"), "task");
  assert.equal(scopeOf("migration-fora-de-ordem"), "task");
  assert.equal(scopeOf("migration-sem-publicacao"), "publication");
  assert.equal(scopeOf("plano-sem-ordem-do-banco"), "all");
});

test("motivo sem alcance declarado para tudo", () => {
  assert.equal(scopeOf("motivo-que-ninguem-classificou"), "all");
  assert.equal(scopeOf("conflito+motivo-novo"), "all");
  const regras = () => ({ acao: "perguntar", motivo: "motivo-que-ninguem-classificou", task: "T1", tentativa: 1 });
  const d = comPerguntasAbertas(regras, [item("T1", "motivo-que-ninguem-classificou")], { newMode: true });
  assert.equal(d.acao, "perguntar");
  // Motivo novo sem linha na tabela reprova aqui.
  const pasta = path.resolve(import.meta.dirname, "..");
  const emitidos = new Set();
  for (const arq of ["conducao.mjs", "git-conducao.mjs", "regras.mjs", "verbos.mjs", "niveis.mjs", "pre-voo.mjs", "migration-order.mjs"]) {
    const fonte = readFileSync(path.join(pasta, arq), "utf8");
    for (const m of fonte.matchAll(/\bperguntar\(\s*"([a-z][a-z0-9-]*)"/g)) emitidos.add(m[1]);
    for (const m of fonte.matchAll(/perguntasDaVigia\.push\(\[(?:[^\]"]*\?\s*)?"([a-z][a-z0-9-]*)"(?:\s*:\s*"([a-z0-9-]+)")?/g)) for (const x of m.slice(1)) if (x) emitidos.add(x);
    for (const m of fonte.matchAll(/(?:"perguntar"|"parar"|perguntar\(\{)/g)) {
      const x = /motivo: "([a-z][a-z0-9-]*)"/.exec(fonte.slice(m.index, m.index + 700));
      if (x) emitidos.add(x[1]);
    }
  }
  // A rodada única (T24) emite os motivos nos achados do diagnóstico.
  for (const m of readFileSync(path.join(pasta, "ci-round.mjs"), "utf8").matchAll(/motivo: "(ci-[a-z-]+)"/g)) emitidos.add(m[1]);
  assert.ok(emitidos.has("ci-ambiente"));
  assert.ok(emitidos.size >= 40, `a varredura achou os emissores (${emitidos.size})`);
  assert.deepEqual([...emitidos].filter((m) => !Object.hasOwn(STOP_TABLE, m)), []);
});

test("task clínica sem resposta não abre e as outras seguem", () => {
  const clinica = task("T1", [], { protegida: ["apps/x/laudo.tsx"] });
  const d = decidirNovo({ tasks: [clinica, task("T2", ["T1"]), task("T3")], perguntasAbertas: [item("T1", "task-sensivel")] });
  assert.equal(d.acao, "abrir", JSON.stringify(d));
  assert.deepEqual(d.tarefas.map((t) => t.task), ["T3"]);
});

const git = (dir, args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } }).trim();

function arvore() {
  const base = pastaTemporaria("stop-scope-");
  const origem = path.join(base, "origem.git");
  const dir = path.join(base, "arvore");
  execFileSync("git", ["init", "-q", "--bare", origem]);
  execFileSync("git", ["clone", "-q", origem, dir], { stdio: "pipe" });
  git(dir, ["config", "core.hooksPath", "/dev/null"]);
  writeFileSync(path.join(dir, "a"), "a");
  git(dir, ["add", "a"]);
  git(dir, ["commit", "-q", "-m", "base"]);
  return { dir, limpar: () => rmSync(base, { recursive: true, force: true }) };
}

test("cópia que diverge do ramo para tudo", () => {
  assert.equal(scopeOf("copia-diverge-do-head"), "all");
  const regras = () => ({ acao: "perguntar", motivo: "copia-diverge-do-head", task: "T1", tentativa: 1 });
  const d = comPerguntasAbertas(regras, [item("T1", "copia-diverge-do-head")], { newMode: true });
  assert.equal(d.motivo, "copia-diverge-do-head");
  assert.equal(d.acao, "perguntar");
});

test("a espera acorda com a filha parada num clique", () => {
  const { dir, limpar } = arvore();
  try {
    const marcador = git(dir, ["commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "Conducao: abrir T1 tentativa 1 nonce 0123456789abcdef"]);
    git(dir, ["update-ref", "refs/conducao-local/C/T1/1", marcador]);
    git(dir, ["push", "-q", "origin", `${marcador}:refs/conducao/C/T1/1`]);
    const esperar = () => esperarFilha({ repo: dir, ciclo: "C", task: "T1", tentativa: 1, maxMin: 0, tetoChamadorMin: 1, lerClique: () => true });
    // Modo antigo: o clique não se lê.
    assert.equal(isNewMode(dir, "C"), false);
    assert.equal(esperar().desfecho, "prazo");
    git(dir, ["commit", "-q", "--allow-empty", "-m", NEW_MODE_SUBJECT]);
    assert.equal(isNewMode(dir, "C"), true);
    assert.equal(esperar().desfecho, "parada-num-clique");
    // Uma vez por tentativa: a espera rearmada não volta a acordar pelo mesmo clique.
    assert.equal(esperar().desfecho, "prazo");
  } finally {
    limpar();
  }
});

test("quem depende de task parada já conferida não abre", () => {
  const d = decidirNovo({ tasks: [task("T1"), task("T2", ["T1"]), task("T3")], estado: { ...vazio(), feitas: new Set(["T1"]) }, perguntasAbertas: [item("T1", "terceira-falha")] });
  assert.equal(d.acao, "abrir", JSON.stringify(d));
  assert.deepEqual(d.tarefas.map((t) => t.task), ["T3"]);
});

test("a fase não fecha com o fechamento dependendo de task parada", () => {
  const d = decidirNovo({ tasks: [task("T1"), task("T9", ["T1"], { fechamento: true })], estado: { ...vazio(), feitas: new Set(["T1"]) }, perguntasAbertas: [item("T1", "terceira-falha")] });
  assert.equal(d.acao, "esperar", JSON.stringify(d));
  assert.equal(d.motivo, "esperando-resposta");
});

test("a fase não fecha com pergunta aberta numa task dela", () => {
  const d = decidirNovo({ tasks: [task("T1"), task("T3"), task("T9", ["T3"], { fechamento: true })], estado: { ...vazio(), feitas: new Set(["T1", "T3"]) }, perguntasAbertas: [item("T1", "terceira-falha")] });
  assert.equal(d.acao, "esperar", JSON.stringify(d));
});

test("o que a publicação pendente espera segura só a publicação", () => {
  for (const motivo of ["publicacao-sem-registro", "publicacao-sem-resultado", "sem-conferencia-verde", "aguardando-mesclar", "publicacao-falhou"]) assert.equal(scopeOf(motivo), "publication", motivo);
});
