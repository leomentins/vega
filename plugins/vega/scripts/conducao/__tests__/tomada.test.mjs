/**
 * tomada.test.mjs — a tomada da task tem validade (VEGA-43 T11, D-VEGA43-6, AC-VEGA43-8).
 *
 * NOMES DE TESTE SAO CONTRATO: conferidos por `assert-test-names.mjs --file/--name`.
 * Hooks desligados no repo de teste (core.hooksPath=/dev/null); o log da condução é de fixture.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import * as logEventos from "../log-eventos.mjs";
import { conferirEntrega, exigirTomadaViva, prazoDoSilencio, situacaoDaTomada, tomadasDaTask, tomar } from "../tomada.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(AQUI, "..", "conducao.mjs");
const CICLO = "TESTE-1-conducao";
const NONCE_A = "aaaaaaaaaaaaaaaa";
const NONCE_B = "bbbbbbbbbbbbbbbb";
const T0 = Date.parse("2026-12-22T10:00:00Z");
const em = (min) => new Date(T0 + min * 60000).toISOString();

function novo(t, { nota = true } = {}) {
  const dir = pastaTemporaria("conducao-tomada-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const g = (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  g("init", "-q", "-b", "ciclo-teste");
  for (const [k, v] of [["core.hooksPath", "/dev/null"], ["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"]]) g("config", k, v);
  writeFileSync(path.join(dir, "README.md"), "fixture\n");
  if (nota) {
    const pasta = path.join(dir, ".agents", "ciclo", "vega", CICLO, "notes");
    mkdirSync(pasta, { recursive: true });
    writeFileSync(path.join(pasta, "prazos-medidos-T2.md"), "silencio-p95-min: 17\nsilencio-p99-min: 61\noperaria-p99-min: 493\n");
  }
  g("add", "-A");
  g("commit", "-q", "-m", "base");
  const log = path.join(dir, "log");
  const gravar = (saida, procedencia, min) => logEventos.registrar({ ciclo: CICLO, ...saida }, { procedencia, quando: em(min), pasta: log });
  const linhas = () => logEventos.lerLog(logEventos.arquivoDoLog(CICLO, log));
  return { dir, log, gravar, linhas, decl: { pastaDoLog: log } };
}

const tomada = (nonce, tentativa) => ({ acao: "tomada", task: "T11", nonce, tentativa, prazoMin: 61 });
const vida = (n = 1) => ({ acao: "vida", estado: "operaria", intervaloMin: n });
const livre = (min) => ({ acao: "trazer", task: "T11", nonce: NONCE_A, instante: em(min) });

test("a tomada sem sinal de vida no prazo vence e a entrega atrasada é recusada", (t) => {
  const { dir, log, gravar, linhas } = novo(t);
  gravar(tomada(NONCE_A, 1), "registrado", 0);
  // dentro do prazo (60 de 61 min sem sinal): a tomada segue e a entrega passa
  const viva = conferirEntrega({ linhas: linhas(), ciclo: CICLO, task: "T11", nonce: NONCE_A, agora: em(60) });
  assert.equal(viva.ok, true);
  assert.equal(situacaoDaTomada(linhas(), tomadasDaTask(linhas(), CICLO, "T11")[0], em(60)).vencida, false);
  // além do prazo (62 min): vence e a entrega é recusada, com motivo
  const vencida = conferirEntrega({ linhas: linhas(), ciclo: CICLO, task: "T11", nonce: NONCE_A, agora: em(62) });
  assert.equal(vencida.ok, false);
  assert.equal(vencida.motivo, "tomada-vencida");
  assert.equal(vencida.silencioMin, 62);
  assert.throws(() => exigirTomadaViva({ decl: { pastaDoLog: log }, ciclo: CICLO, task: "T11", nonce: NONCE_A, agora: em(62) }), (e) => e.codigo === "tomada-vencida");
  // o sinal de vida é o da própria operária: a renovação dela (o mesmo `tomar`) adia o vencimento
  gravar(tomar({ repo: dir, decl: { pastaDoLog: log }, ciclo: CICLO, task: "T11", nonce: NONCE_A, agora: em(50) }), "registrado", 50);
  assert.equal(conferirEntrega({ linhas: linhas(), ciclo: CICLO, task: "T11", nonce: NONCE_A, agora: em(62) }).ok, true);
  assert.equal(conferirEntrega({ linhas: linhas(), ciclo: CICLO, task: "T11", nonce: NONCE_A, agora: em(112) }).ok, false);
  // a task vencida volta à fila: outro nonce a toma, e a entrega do nonce velho é recusada mesmo com sinal de vida
  const nova = tomar({ repo: dir, decl: { pastaDoLog: log }, ciclo: CICLO, task: "T11", nonce: NONCE_B, tentativa: 2, agora: em(112) });
  assert.equal(nova.acao, "tomada");
  assert.equal(nova.prazoMin, 493);
  gravar({ ...nova, acao: "tomada" }, "registrado", 112);
  const velha = conferirEntrega({ linhas: linhas(), ciclo: CICLO, task: "T11", nonce: NONCE_A, agora: em(113) });
  assert.equal(velha.ok, false);
  assert.equal(velha.motivo, "tomada-substituida");
  assert.equal(conferirEntrega({ linhas: linhas(), ciclo: CICLO, task: "T11", nonce: NONCE_B, agora: em(113) }).ok, true);
});

test("tomar recusa a task com tomada viva, aceita o mesmo nonce de novo e não nasce sem prazo medido", (t) => {
  const { dir, gravar, decl } = novo(t);
  const sem = novo(t, { nota: false });
  assert.equal(prazoDoSilencio({ repo: dir, ciclo: CICLO }), 493);
  assert.equal(prazoDoSilencio({ repo: sem.dir, ciclo: CICLO }), null);
  assert.throws(() => tomar({ repo: sem.dir, decl: sem.decl, ciclo: CICLO, task: "T11", nonce: NONCE_A, agora: em(0) }), (e) => e.codigo === "prazo-nao-medido");
  assert.throws(() => tomar({ repo: dir, decl, ciclo: CICLO, task: "T11", nonce: "curto", agora: em(0) }), (e) => e.codigo === "uso");
  gravar(tomada(NONCE_A, 1), "registrado", 0);
  assert.equal(tomar({ repo: dir, decl, ciclo: CICLO, task: "T11", nonce: NONCE_A, agora: em(5) }).acao, "ja-tomada");
  assert.throws(() => tomar({ repo: dir, decl, ciclo: CICLO, task: "T11", nonce: NONCE_B, agora: em(5) }), (e) => e.codigo === "tomada-em-curso");
});

test("só o sinal da própria operária renova a tomada e nonce nunca tomado não passa", (t) => {
  const { dir, gravar, linhas, decl } = novo(t);
  gravar(tomada(NONCE_A, undefined), "registrado", 0);
  // intenção da maestra (até com o nonce da operária) e tomada de outra task não renovam
  gravar(vida(), "intencao", 50);
  gravar(livre(55), "intencao", 55);
  gravar({ ...tomada(NONCE_B, 1), task: "T12" }, "registrado", 56);
  const conferir = (extra, min) => conferirEntrega({ linhas: linhas(), ciclo: CICLO, task: "T11", agora: em(min), ...extra });
  assert.equal(conferir({ nonce: NONCE_A }, 62).motivo, "tomada-vencida");
  // tomada viva: nonce nunca tomado não passa; a tentativa não gravada na tomada é conferida por ela
  assert.equal(conferir({ nonce: NONCE_B }, 10).ok, false);
  assert.equal(conferir({ nonce: NONCE_B }, 10).motivo, "nonce-nao-tomado");
  assert.equal(conferir({ tentativa: 1 }, 62).motivo, "tomada-vencida");
  assert.equal(conferir({}, 62).motivo, "tomada-vencida");
  // vencida: nem o mesmo nonce a ressuscita
  const args = { repo: dir, decl, ciclo: CICLO, task: "T11" };
  assert.throws(() => tomar({ ...args, nonce: NONCE_A, agora: em(62) }), (e) => e.codigo === "tomada-vencida");
  // quem perdeu a task não a retoma com o nonce velho, nem depois de vencer a nova
  gravar(tomada(NONCE_B, 2), "registrado", 62);
  assert.equal(conferir({ tentativa: 1 }, 63).ok, false);
  assert.throws(() => tomar({ ...args, nonce: "dddddddddddddddd", tentativa: 2, agora: em(900) }), (e) => e.codigo === "tentativa-ja-tomada");
  assert.throws(() => tomar({ ...args, nonce: NONCE_A, agora: em(200) }), (e) => e.codigo === "tomada-substituida");
  // entregue: a tomada se cumpriu, o trazer atrasado passa e a task se toma de novo
  gravar({ acao: "entrega", task: "T11", nonce: NONCE_B, desfecho: "FALHA" }, "registrado", 70);
  assert.equal(conferir({ tentativa: 2 }, 900).ok, true);
  assert.equal(tomar({ ...args, nonce: "cccccccccccccccc", agora: em(71), prazoMin: 61 }).acao, "tomada");
});

test("nonce ou tentativa que nunca abriu nem tomou a task é recusado também com a tomada vencida", (t) => {
  const { dir, log, gravar, linhas, decl } = novo(t);
  const g = (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const [ABERTA_NO_HEAD, ABERTA_NA_REF, INVENTADO] = ["cccccccccccccccc", "dddddddddddddddd", "eeeeeeeeeeeeeeee"];
  // a tentativa 2 abriu no histórico; a 3, só na referência local da condução
  g("commit", "-q", "--allow-empty", "-m", `Conducao: abrir T11 tentativa 2 nonce ${ABERTA_NO_HEAD}`);
  const marcador = g("commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", `Conducao: abrir T11 tentativa 3 nonce ${ABERTA_NA_REF}`);
  g("update-ref", `refs/conducao-local/${CICLO}/T11/3`, marcador);
  const exigir = (extra, min = 62, task = "T11") => () => exigirTomadaViva({ repo: dir, decl, ciclo: CICLO, task, agora: em(min), ...extra });
  const desconhecido = (e) => e.codigo === "seletor-desconhecido";

  // sem tomada nenhuma: só o que abriu passa
  assert.throws(exigir({ nonce: INVENTADO }), desconhecido);
  assert.throws(exigir({ tentativa: 99 }), desconhecido);
  assert.doesNotThrow(exigir({ nonce: ABERTA_NO_HEAD }));
  assert.doesNotThrow(exigir({}));

  // tomada vencida e, depois, entregue: o inventado segue recusado e o aberto pela condução segue entregando
  gravar(tomada(NONCE_A, 1), "registrado", 0);
  for (const passo of ["vencida", "entregue"]) {
    if (passo === "entregue") gravar({ acao: "entrega", task: "T11", nonce: NONCE_A, desfecho: "OK" }, "registrado", 1);
    assert.throws(exigir({ nonce: INVENTADO }), desconhecido, passo);
    assert.throws(exigir({ tentativa: 99 }), desconhecido, passo);
    assert.throws(exigir({ nonce: ABERTA_NO_HEAD, tentativa: 3 }), desconhecido, passo);
    assert.doesNotThrow(exigir({ nonce: ABERTA_NO_HEAD, tentativa: 2 }), passo);
    assert.doesNotThrow(exigir({ tentativa: 3 }), passo);
    // a abertura é da task: a de outra não serve
    assert.throws(exigir({ nonce: ABERTA_NO_HEAD }, 62, "T12"), desconhecido, passo);
  }
  assert.equal(tomadasDaTask(linhas(), CICLO, "T11").length, 1);

  // no CLI, os três verbos
  const env = { ...process.env, ALTAIR_CONDUCAO_LOG_DIR: log, SISTOLI_AGENTE: "orca" };
  delete env.CLAUDECODE;
  const rodar = (...args) => spawnSync(process.execPath, [SCRIPT, ...args, "--repo", dir, "--ciclo", CICLO], { encoding: "utf8", env });
  for (const args of [
    ["marcar", "T11", "--modelo", "opus-5", "--nonce", INVENTADO],
    ["trazer", "T11", "--tentativa", "99"],
    ["entregar", "T11", "--desfecho", "OK", "--sha", "0123abcd", "--nonce", INVENTADO],
    ["entregar", "T12", "--desfecho", "OK", "--sha", "0123abcd", "--nonce", INVENTADO],
  ]) {
    const r = rodar(...args);
    assert.notEqual(r.status, 0, args.join(" "));
    assert.match(r.stdout + r.stderr, /seletor-desconhecido|nenhuma abertura nem tomada/, args.join(" "));
  }
  const entrega = rodar("entregar", "T11", "--desfecho", "OK", "--sha", "0123abcd", "--nonce", ABERTA_NO_HEAD);
  assert.equal(entrega.status, 1, "com tomada gravada, o entregar segue exigindo a tomada (T38)");
  assert.match(entrega.stderr, /nonce-nao-tomado|nunca a tomou/);
});

test("no CLI o trazer e o marcar do nonce vencido são recusados com o motivo", (t) => {
  const { dir, log, gravar } = novo(t);
  gravar(tomada(NONCE_A, 1), "registrado", -120); // sem sinal de vida há 2 h (o relógio do CLI é o real)
  const limpo = { ...process.env, ALTAIR_CONDUCAO_LOG_DIR: log, SISTOLI_AGENTE: "orca" };
  delete limpo.CLAUDECODE;
  const rodar = (...args) => spawnSync(process.execPath, [SCRIPT, ...args, "--repo", dir, "--ciclo", CICLO], { encoding: "utf8", env: limpo });
  const marcar = rodar("marcar", "T11", "--modelo", "opus-5", "--nonce", NONCE_A);
  assert.notEqual(marcar.status, 0);
  assert.match(marcar.stdout + marcar.stderr, /tomada-vencida|sem sinal de vida/);
  const trazer = rodar("trazer", "T11", "--tentativa", "1");
  assert.notEqual(trazer.status, 0);
  assert.match(trazer.stdout + trazer.stderr, /tomada-vencida|sem sinal de vida/);
  // task sem tomada gravada: a entrega segue como sempre (o `marcar` empurra a cópia, então há origin)
  const origin = pastaTemporaria("conducao-tomada-origin-");
  t.after(() => rmSync(origin, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", "--bare", origin]);
  execFileSync("git", ["-C", dir, "remote", "add", "origin", origin]);
  const livre = rodar("marcar", "T12", "--modelo", "opus-5");
  assert.equal(livre.status, 0, livre.stderr);
});
