/**
 * entrega.test.mjs — a entrega por verbo sai uma vez, com o desfecho, e liga o custo à task
 * (VEGA-43 T12, D-VEGA43-7, D-VEGA43-11, AC-VEGA43-9).
 *
 * NOMES DE TESTE SAO CONTRATO: conferidos por `assert-test-names.mjs --file/--name`.
 * Hooks desligados no repo de teste (core.hooksPath=/dev/null); o log da condução é de fixture.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { lerAviso } from "../conducao.mjs";
import { TABELA_DE_PRECO, custoDoProjeto, entregar, entregasDaTask } from "../entrega.mjs";
import * as logEventos from "../log-eventos.mjs";
import { rodar as conduzir } from "./in-process.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(AQUI, "..", "conducao.mjs");
const RAIZ = path.resolve(AQUI, "..", "..", "..", "..", "..", "..");
const custoDaTask = custoDoProjeto(RAIZ);
const fora = !existsSync(path.join(RAIZ, TABELA_DE_PRECO)) && "fora da fonte";
const CICLO = "TESTE-1-conducao";
const NONCE_A = "aaaaaaaaaaaaaaaa";
const NONCE_B = "bbbbbbbbbbbbbbbb";
const SHA = "0123abcd";
const T0 = Date.parse("2026-12-22T10:00:00Z");
const em = (min) => new Date(T0 + min * 60000).toISOString();
const TOKENS = { input: 1_000_000, output: 100_000 };

function novo(t) {
  const dir = pastaTemporaria("conducao-entrega-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const g = (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  g("init", "-q", "-b", "ciclo-teste");
  for (const [k, v] of [["core.hooksPath", "/dev/null"], ["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"]]) g("config", k, v);
  writeFileSync(path.join(dir, "README.md"), "fixture\n");
  g("add", "-A");
  g("commit", "-q", "-m", "base");
  const log = path.join(dir, "log");
  mkdirSync(log, { recursive: true });
  const gravar = (saida, procedencia, min) => logEventos.registrar({ ciclo: CICLO, ...saida }, { procedencia, quando: em(min), pasta: log });
  const linhas = () => logEventos.lerLog(logEventos.arquivoDoLog(CICLO, log));
  return { dir, log, gravar, linhas, decl: { pastaDoLog: log } };
}

const tomada = (nonce, tentativa) => ({ acao: "tomada", task: "T12", nonce, tentativa, prazoMin: 61 });
const base = (decl, extra) => ({ decl, ciclo: CICLO, task: "T12", nonce: NONCE_A, desfecho: "OK", sha: SHA, lerAviso, custoDaTask, agora: em(10), ...extra });

test("a entrega sai uma vez com o desfecho e liga o custo à task", { skip: fora }, (t) => {
  const { gravar, linhas, decl } = novo(t);
  gravar(tomada(NONCE_A, 3), "registrado", 0);
  assert.equal(typeof custoDaTask, "function", "a tabela do projeto carrega pelo caminho do repo");
  const marcas = [{ tipo: "marcada", task: "T12", host: "claude", modelo: "claude-sonnet-5-5" }];

  const e = entregar(base(decl, { tokens: TOKENS, marcas }));
  assert.equal(e.acao, "entrega");
  assert.equal(e.desfecho, "OK");
  assert.equal(e.sha, SHA);
  assert.equal(e.tentativa, 3, "o id da tentativa vem da tomada e liga o despacho à task");
  assert.equal(e.nonce, NONCE_A);
  assert.equal(e.host, "claude");
  assert.equal(e.modelo, "claude-sonnet-5-5");
  const esperado = custoDaTask({ host: "claude", model: "claude-sonnet-5-5", tokens: TOKENS }).custoUsd;
  assert.ok(esperado > 0);
  assert.equal(e.custo.custoUsd, esperado, "o custo sai da tabela única por host e modelo");

  // o despacho grava a entrega; a segunda entrega do mesmo nonce não muda nada
  gravar(e, "registrado", 10);
  const antes = linhas().length;
  const dupla = entregar(base(decl, { desfecho: "FALHA", sha: undefined, motivo: "verificacao-vermelha", tokens: TOKENS, marcas, agora: em(11) }));
  assert.equal(dupla.acao, "ja-entregue");
  assert.equal(dupla.desfecho, "OK", "vale o desfecho da primeira entrega");
  assert.equal(linhas().length, antes);
  assert.equal(entregasDaTask(linhas(), CICLO, "T12").length, 1);
  // projeto sem a tabela: entrega do mesmo jeito, com o motivo
  assert.equal(custoDoProjeto(path.join(RAIZ, "nao-existe")), null);
  // nonce nunca tomado não entrega, nem com a tomada cumprida ou vencida
  for (const min of [12, 900]) assert.throws(() => entregar(base(decl, { nonce: NONCE_B, agora: em(min) })), (x) => x.codigo === "nonce-nao-tomado");
  assert.throws(() => entregar(base(decl, { nonce: NONCE_B, task: "T13", host: "meu host" })), (x) => x.codigo === "uso");
  // evento depois de linha truncada continua legível
  appendFileSync(logEventos.arquivoDoLog(CICLO, decl.pastaDoLog), '{"v":1,"li');
  gravar(tomada(NONCE_B, 4), "registrado", 12);
  const sem = entregar(base(decl, { nonce: NONCE_B, custoDaTask: null, tokens: TOKENS, marcas, agora: em(12) }));
  assert.equal(sem.custo.motivo, "tabela-ausente");
});

test("a entrega de falha sai uma vez, com o motivo e o id da tentativa", (t) => {
  const { gravar, decl } = novo(t);
  gravar(tomada(NONCE_A, 2), "registrado", 0);
  const e = entregar(base(decl, { desfecho: "FALHA", sha: undefined, motivo: "verificacao-vermelha" }));
  assert.equal(e.desfecho, "FALHA");
  assert.equal(e.motivo, "verificacao-vermelha");
  assert.equal(e.tentativa, 2);
  assert.equal(e.custo.motivo, "sem-tokens");
  assert.throws(() => entregar(base(decl, { desfecho: "FALHA", sha: undefined, motivo: "com espaco" })), (x) => x.codigo === "uso");
  assert.throws(() => entregar(base(decl, { sha: "xyz" })), (x) => x.codigo === "uso");
  assert.throws(() => entregar(base(decl, { nonce: "curto" })), (x) => x.codigo === "uso");
});

test("a entrega de host sem preço sai com o motivo, e a tomada vencida ou substituída é recusada", { skip: fora }, (t) => {
  const { gravar, decl } = novo(t);
  gravar(tomada(NONCE_A, 1), "registrado", 0);
  const sem = entregar(base(decl, { host: "codex", modelo: "gemini-9", tokens: TOKENS }));
  assert.equal(sem.acao, "entrega", "host sem preço entrega do mesmo jeito");
  assert.equal(sem.custo.custoUsd, null);
  assert.equal(sem.custo.motivo, "host-sem-preco");
  const semModelo = entregar(base(decl, { host: "claude", modelo: "claude-nao-existe", tokens: TOKENS }));
  assert.equal(semModelo.custo.motivo, "modelo-sem-preco");
  // vencida (62 min sem sinal) e substituída pela tomada de outro nonce
  assert.throws(() => entregar(base(decl, { agora: em(62) })), (x) => x.codigo === "tomada-vencida");
  gravar(tomada(NONCE_B, 2), "registrado", 70);
  assert.throws(() => entregar(base(decl, { agora: em(71) })), (x) => x.codigo === "tomada-substituida");
  assert.equal(entregar(base(decl, { nonce: NONCE_B, agora: em(71) })).tentativa, 2);
});

test("no CLI o verbo entregar grava uma entrega só e a segunda volta como já entregue", (t) => {
  const { dir, log, linhas } = novo(t);
  logEventos.registrar({ ciclo: CICLO, ...tomada(NONCE_A, 1) }, { procedencia: "registrado", quando: new Date(Date.now() - 60000).toISOString(), pasta: log });
  const limpo = { ...process.env, ALTAIR_CONDUCAO_LOG_DIR: log, SISTOLI_AGENTE: "orca" };
  delete limpo.CLAUDECODE;
  const rodar = (...args) => conduzir(["entregar", "T12", ...args, "--repo", dir, "--ciclo", CICLO], { env: limpo });
  const args = ["--desfecho", "OK", "--sha", SHA, "--nonce", NONCE_A, "--host", "orca", "--modelo", "opus-5", "--tokens-in", "10", "--tokens-out", "5"];
  const um = rodar(...args);
  assert.equal(um.status, 0, um.stderr);
  const saida = JSON.parse(um.stdout.trim().split("\n").at(-1));
  assert.equal(saida.acao, "entrega");
  assert.equal(saida.custo.motivo, "tabela-ausente", "o repo da fixture não tem a tabela do projeto");
  const dois = rodar(...args);
  assert.equal(dois.status, 0, dois.stderr);
  assert.equal(JSON.parse(dois.stdout.trim().split("\n").at(-1)).acao, "ja-entregue");
  assert.equal(entregasDaTask(linhas(), CICLO, "T12").length, 1);
});

test("a entrega grava custo e host no log e sai com erro quando o log não grava", (t) => {
  const { dir, log, linhas } = novo(t);
  logEventos.registrar({ ciclo: CICLO, ...tomada(NONCE_A, 1) }, { procedencia: "registrado", quando: new Date(Date.now() - 60000).toISOString(), pasta: log });
  const env = { ...process.env, ALTAIR_CONDUCAO_LOG_DIR: log, SISTOLI_AGENTE: "orca" };
  delete env.CLAUDECODE;
  const rodar = (...args) => conduzir([...args, "--repo", dir, "--ciclo", CICLO], { env });
  const entrega = rodar("entregar", "T12", "--desfecho", "OK", "--sha", SHA, "--nonce", NONCE_A, "--host", "orca", "--modelo", "opus-5", "--tokens-in", "10");
  assert.equal(entrega.status, 0, entrega.stderr);
  const gravada = linhas().find((l) => l.linha === "evento" && l.acao === "entrega");
  assert.equal(gravada.atributos.host, "orca");
  assert.equal(gravada.atributos.custo, "sem-preco:tabela-ausente");
  // custo com preço vai como número
  assert.equal(logEventos.filtrarAtributos({ acao: "entrega", custo: { custoUsd: 1.5, tokens: {} } }).atributos.custo, 1.5);

  // o log não grava (arquivo v0, só leitura): os dois verbos saem com erro e sem a saída de sucesso
  writeFileSync(logEventos.arquivoDoLog(CICLO, log), '{"linha":"evento","acao":"x"}\n');
  // o `entregar` só chega à gravação com nonce de uma abertura ou tomada da task (T43)
  execFileSync("git", ["-C", dir, "commit", "-q", "--allow-empty", "-m", `Conducao: abrir T13 tentativa 1 nonce ${NONCE_B}`], { stdio: "ignore" });
  for (const args of [["tomar", "T13", "--nonce", NONCE_B], ["entregar", "T13", "--desfecho", "OK", "--sha", SHA, "--nonce", NONCE_B]]) {
    mkdirSync(path.join(dir, ".agents", "ciclo", "vega", CICLO, "notes"), { recursive: true });
    writeFileSync(path.join(dir, ".agents", "ciclo", "vega", CICLO, "notes", "prazos-medidos-T2.md"), "operaria-p99-min: 493\n");
    // O caso que abre o processo de verdade: confere o código de saída que o shell vê.
    const r = spawnSync(process.execPath, [SCRIPT, ...args, "--repo", dir, "--ciclo", CICLO], { encoding: "utf8", env });
    assert.notEqual(r.status, 0, `${args[0]} não pode reportar sucesso sem gravar`);
    assert.match(r.stderr, /log-nao-gravado/);
    assert.doesNotMatch(r.stdout, /"acao":"(tomada|entrega)"/);
  }
});
