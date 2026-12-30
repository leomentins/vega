/**
 * measure-queue.test.mjs — a espera de cada task conduzida (VEGA-38 T3, AC-VEGA38-3): para abrir
 * depois de pronta e para ser trazida depois de entregue, das marcas do git e do log da condução.
 *
 * destino: porta com memória
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { linhasDoEvento, validarLinha } from "../log-eventos.mjs";
import { UNMEASURED, branchOf, collectMarks, measureQueue, measureSince } from "../measure-queue.mjs";

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "measure-queue.mjs");

const at = (hhmm) => `2026-12-20T${hhmm}:00.000Z`;

/** Linha de evento como o log a grava (`linhasDoEvento`). */
function event(hhmm, saida, procedencia = "registrado") {
  return linhasDoEvento({ ciclo: "X-1", ...saida }, { procedencia, quando: at(hhmm) }).linhas.find((l) => l.linha === "evento");
}

const TASKS = [
  { id: "T1", fase: "F1", deps: [] },
  { id: "T2", fase: "F1", deps: [] },
  { id: "T3", fase: "F1", deps: ["T1", "T2"] },
];

test("a espera conta da última dependência conferida até a abertura", () => {
  const out = measureQueue({
    ciclo: "X-1",
    tasks: TASKS,
    marks: [
      { tipo: "conferida", task: "T1", quando: at("10:00") },
      { tipo: "conferida", task: "T2", quando: at("10:30") },
      { tipo: "marcador", task: "T3", tentativa: 1, quando: at("10:42") },
    ],
    lines: [
      event("10:35", { acao: "esperar", fase: "F1", motivo: "sem-vaga" }, "intencao"),
      // Antes de T3 ficar pronta: não é causa dela.
      event("10:10", { acao: "perguntar", fase: "F1", motivo: "pergunta-da-filha" }, "intencao"),
      event("10:50", { acao: "aberta", fase: "F1", task: "T3", tentativa: 2 }),
    ],
  });
  const t3 = out.tasks.find((t) => t.task === "T3");
  assert.equal(t3.abrir.min, 12);
  assert.deepEqual(t3.abrir.causas, ["sem-vaga"]);
  assert.equal(out.abrir.n, 1);
  assert.equal(out.abrir.medianaMin, 12);
  assert.equal(out.abrir.p90Min, 12);
  assert.deepEqual(out.abrir.causas, { "sem-vaga": 1 });
});

test("a espera de trazer conta da entrega até a trazida", () => {
  const out = measureQueue({
    ciclo: "X-1",
    tasks: TASKS,
    marks: [
      { tipo: "marcador", task: "T1", tentativa: 1, quando: at("09:00") },
      { tipo: "marcador", task: "T2", tentativa: 1, quando: at("09:00") },
      // T1: a hora do push é a do commit entregue, mesmo com aviso mais tarde.
      { tipo: "conferida", task: "T1", quando: at("10:30"), trailers: { "Conducao-Nonce": "aaaaaaaaaaaaaaaa" }, entregueEm: at("10:00") },
    ],
    lines: [
      event("10:15", { acao: "aviso", task: "T1", tentativa: 1 }, "observado"),
      event("10:20", { acao: "trazida", task: "T1", tentativa: 1, nonce: "aaaaaaaaaaaaaaaa" }),
      // T2: sem marca de conferência, vale o aviso da tentativa trazida.
      event("10:00", { acao: "aviso", task: "T2", tentativa: 1 }, "observado"),
      event("10:05", { acao: "pergunta-da-filha", task: "T2", tentativa: 1 }, "observado"),
      event("10:40", { acao: "trazida", task: "T2", tentativa: 1 }),
    ],
  });
  const by = Object.fromEntries(out.tasks.map((t) => [t.task, t]));
  assert.equal(by.T1.trazer.min, 20);
  assert.equal(by.T2.trazer.min, 40);
  assert.deepEqual(by.T2.trazer.causas, ["pergunta-aberta"]);
  assert.equal(out.trazer.n, 2);
  assert.equal(out.trazer.medianaMin, 30);
  assert.equal(out.trazer.p90Min, 40);
});

test("a espera pela ordem do banco sai separada", () => {
  const out = measureQueue({
    ciclo: "X-1",
    tasks: [...TASKS, { id: "T4", fase: "F1", deps: ["T1"] }],
    marks: [
      { tipo: "conferida", task: "T1", quando: at("10:00") },
      { tipo: "conferida", task: "T2", quando: at("10:00") },
      { tipo: "marcador", task: "T3", tentativa: 1, quando: at("11:00") },
      { tipo: "marcador", task: "T4", tentativa: 1, quando: at("10:05") },
    ],
    lines: [event("10:20", { acao: "esperar", fase: "F1", task: "T3", motivo: "ordem-do-banco" }, "intencao")],
  });
  assert.equal(out.abrir.n, 1, "a fila não conta a espera do banco");
  assert.equal(out.abrir.medianaMin, 5);
  assert.equal(out.banco.abrir.n, 1);
  assert.equal(out.banco.abrir.medianaMin, 60);
  assert.deepEqual(out.tasks.find((t) => t.task === "T3").abrir.causas, ["ordem-do-banco"]);
});

test("hora ausente sai sem medida, nunca zero", () => {
  const out = measureQueue({
    ciclo: "X-1",
    tasks: TASKS,
    marks: [
      // T2 (dependência de T3) sem conferência; T1 sem entrega legível.
      { tipo: "conferida", task: "T1", quando: at("10:00") },
      { tipo: "marcador", task: "T1", tentativa: 1, quando: at("09:00") },
      { tipo: "marcador", task: "T3", tentativa: 1, quando: at("10:42") },
    ],
    lines: [event("10:20", { acao: "trazida", task: "T1", tentativa: 1 })],
  });
  const by = Object.fromEntries(out.tasks.map((t) => [t.task, t]));
  assert.equal(by.T3.abrir.min, UNMEASURED);
  assert.equal(by.T1.abrir.min, UNMEASURED, "sem dependência não há hora de pronta");
  assert.equal(by.T1.trazer.min, UNMEASURED);
  assert.equal(by.T3.trazer.min, UNMEASURED);
  assert.equal(out.abrir.n, 0);
  assert.equal(out.abrir.medianaMin, UNMEASURED);
  assert.equal(out.abrir.p90Min, UNMEASURED);
  assert.equal(out.abrir.semMedida, 2);
});

test("o verbo lê as marcas do git e o log, e recusa ciclo sem nada a medir", () => {
  const repo = pastaTemporaria("measure-queue-repo-");
  const logDir = pastaTemporaria("measure-queue-log-");
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const git = (args, hhmm) => execFileSync("git", ["-C", repo, ...args], { env: { ...env, GIT_COMMITTER_DATE: at(hhmm ?? "09:00") }, encoding: "utf8" }).trim();
  git(["init", "-q"]);
  const commit = (hhmm, ...msg) => git(["commit", "-q", "--allow-empty", "--no-verify", ...msg.flatMap((m) => ["-m", m])], hhmm);
  commit("09:00", "Conducao: abrir T1 tentativa 1 nonce aaaaaaaaaaaaaaaa");
  commit("09:30", "entrega");
  const tip = git(["rev-parse", "HEAD"]);
  commit("10:00", "Conducao: T1 conferida", `Conducao-Nonce: aaaaaaaaaaaaaaaa\nConducao-Sha-Filha: ${tip}`);

  const marks = collectMarks(repo, "HEAD", "X-1");
  assert.equal(marks.find((m) => m.tipo === "conferida").entregueEm, at("09:30"));
  assert.equal(marks.find((m) => m.tipo === "marcador").quando, at("09:00"));

  const run = () => execFileSync(process.execPath, [CLI, "--ciclo", "NADA-1", "--repo", repo, "--pasta", logDir], { encoding: "utf8", stdio: "pipe" });
  assert.throws(run, (e) => e.status === 1 && /measure-queue:/.test(e.stderr));
});

test("o ramo lido é o local quando contém o do origin, e o do origin nos outros casos", () => {
  const repo = pastaTemporaria("measure-queue-branch-");
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { env, encoding: "utf8" }).trim();
  const commit = (msg) => git("commit", "-q", "--allow-empty", "--no-verify", "-m", msg);
  git("init", "-q", "-b", "main");
  commit("base");
  assert.equal(branchOf(repo, "X-1"), null);
  git("switch", "-q", "-c", "ciclo-X-1");
  assert.equal(branchOf(repo, "X-1"), "ciclo-X-1");
  git("update-ref", "refs/remotes/origin/ciclo-X-1", "HEAD");
  commit("fase em curso, sem push");
  assert.equal(branchOf(repo, "X-1"), "ciclo-X-1");
  git("update-ref", "refs/remotes/origin/ciclo-X-1", "HEAD");
  git("reset", "-q", "--soft", "main");
  assert.equal(branchOf(repo, "X-1"), "origin/ciclo-X-1");
  commit("outra ponta");
  assert.throws(() => branchOf(repo, "X-1"), /divergem.*--ref/);
});

const PHASES = [
  { id: "T1", fase: "F1", deps: [] },
  { id: "T2", fase: "F2", deps: [] },
];

test("entrega que esperou a maestra aparece com a espera", () => {
  const out = measureQueue({
    ciclo: "X-1",
    tasks: PHASES,
    // T2: sem evento de entrega, vale a conferida; a marca `juntada` fecha a espera.
    marks: [
      { tipo: "conferida", task: "T2", quando: at("10:05") },
      { tipo: "juntada", task: "T2", quando: at("10:30"), trailers: {} },
    ],
    lines: [
      event("10:00", { acao: "entregue", fase: "F1", task: "T1", sha: "aaaaaaaa" }),
      event("10:12", { acao: "juntada", fase: "F1", task: "T1", sha: "aaaaaaaa" }),
    ],
  });
  const by = Object.fromEntries(out.entregas.map((e) => [e.task, e]));
  assert.equal(by.T1.min, 12);
  assert.equal(by.T1.linha, "F1");
  assert.equal(by.T1.ocupada, false);
  assert.equal(by.T2.min, 25);
  assert.equal(by.T2.ocupada, true, "a maestra juntou a T1 enquanto a T2 esperava");
  assert.equal(out.fila.n, 2);
  assert.equal(out.fila.totalMin, 37);
  assert.deepEqual(out.fila.ocupada, { n: 1, totalMin: 25 });
});

test("a espera pela ordem do banco não conta como fila da maestra", () => {
  const out = measureQueue({
    ciclo: "X-1",
    tasks: PHASES,
    lines: [
      event("10:00", { acao: "entregue", fase: "F1", task: "T1", sha: "aaaaaaaa" }),
      event("10:10", { acao: "esperar", fase: "F1", task: "T1", motivo: "ordem-do-banco" }, "intencao"),
      event("11:00", { acao: "juntada", fase: "F1", task: "T1", sha: "aaaaaaaa" }),
      event("10:00", { acao: "entregue", fase: "F2", task: "T2", sha: "bbbbbbbb" }),
    ],
  });
  assert.equal(out.fila.n, 0);
  assert.equal(out.fila.totalMin, 0);
  assert.equal(out.fila.semMedida, 1, "entrega ainda fora do ramo não vira zero");
  assert.equal(out.banco.fila.n, 1);
  assert.equal(out.banco.fila.totalMin, 60);
});

test("a medida diz por quanto tempo duas fases correram juntas", () => {
  const lines = [
    event("10:00", { acao: "aberta", fase: "F1", task: "T1", tentativa: 1 }),
    event("10:20", { acao: "aberta", fase: "F2", task: "T2", tentativa: 1 }),
    event("10:50", { acao: "trazida", fase: "F1", task: "T1", tentativa: 1 }),
    event("11:30", { acao: "trazida", fase: "F2", task: "T2", tentativa: 1 }),
  ];
  assert.equal(measureQueue({ ciclo: "X-1", tasks: PHASES, lines }).fasesJuntasMin, 30);
  const samePhase = PHASES.map((t) => ({ ...t, fase: "F1" }));
  assert.equal(measureQueue({ ciclo: "X-1", tasks: samePhase, lines }).fasesJuntasMin, 0);
  assert.equal(measureQueue({ ciclo: "X-1", tasks: PHASES, lines: lines.slice(0, 2) }).fasesJuntasMin, UNMEASURED);
});

test("o antes-de-dormir grava a linha do log", () => {
  const { linhas, descartados } = linhasDoEvento({ acao: "antes-de-dormir", ciclo: "X-1", decisao: "compactar" }, { procedencia: "registrado", quando: at("10:00") });
  linhas.forEach(validarLinha);
  const e = linhas.find((l) => l.linha === "evento");
  assert.equal(e.atributos.decisao, undefined);
  assert.equal(e.atributos.motivo, "compactar");
  assert.deepEqual(descartados, []);
});

test("ciclo sem plano na árvore é medido pelo log", () => {
  const repo = pastaTemporaria("measure-queue-since-repo-");
  const logDir = pastaTemporaria("measure-queue-since-log-");
  execFileSync("git", ["-C", repo, "init", "-q"]);
  const lines = [
    event("10:00", { acao: "entregue", fase: "F1", task: "T1", sha: "aaaaaaaa" }),
    event("10:07", { acao: "juntada", fase: "F1", task: "T1", sha: "aaaaaaaa" }),
  ];
  writeFileSync(path.join(logDir, "X-1.jsonl"), lines.map((l) => `${JSON.stringify(l)}\n`).join(""));
  const [out] = measureSince({ repo, pasta: logDir, since: "2026-12-20" });
  assert.equal(out.fila.totalMin, 7);
  assert.ok(out.soDoLog);
  assert.deepEqual(measureSince({ repo, pasta: logDir, since: "2026-12-21" }), []);
});
