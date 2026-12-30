// destino: porta sempre
/**
 * publication-release.test.mjs — o operador libera de antemão as próximas publicações de um ciclo e
 * retira quando quiser; só a resposta dele no registro libera (VEGA-38 T68, AC-VEGA38-22).
 *
 * Repo git em pasta temporária, hooks desligados; o registro de perguntas é um dublê em memória,
 * passado às regras no lugar do registro do projeto.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { liberacaoVigente, opcoesDaPublicacao, opcoesDaRetirada, publicacaoAutorizada, publicacoesAutorizadas } from "../consentimento.mjs";
import { nextMaestraStep, publicationsWithoutYes } from "../maestra-loop.mjs";
import { lerPlanoNoCommit } from "../ler-plano.mjs";

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "conducao.mjs");
// O relatório é do projeto, não do pacote exportado: fora da fonte, só a parte do laço roda.
const REPORT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "scripts", "report-assemble.mjs");
const { readHighlights, renderHighlights } = existsSync(REPORT) ? await import(pathToFileURL(REPORT).href) : {};

const CYCLE = "TESTE-68-liberacao";
const OTHER = "TESTE-69-outro";
const VERB = "vercel --prod";
const POINTER = `publicacao:${CYCLE}`;

const APP = { id: "T1", publication: `sim, aditiva: \`${VERB}\``, output: "apps/loja/src/a.ts" };
const NEXT = { id: "T2", publication: `sim, aditiva: \`${VERB}\``, output: "apps/painel/src/b.ts" };
const DROPS = { id: "T3", publication: "sim, destrutiva: `db push`", output: "banco/supabase/migrations/1_a.sql" };

/** Task de mentira para as regras puras. */
const fake = (id, extra = {}) => ({ id, publicacao: [VERB], publicacaoDeclarada: "sim, aditiva", outputs: ["apps/loja/a.ts"], ...extra });

/** Registro de perguntas em memória: o que o projeto entrega em `consentimentoDoProjeto().perguntas`. */
function registry() {
  const asked = [];
  let clock = Date.parse("2027-01-01T00:00:00Z");
  return {
    asked,
    /** Abre e responde: `options` do script, `letter` escolhida (null = texto livre). */
    answer({ cycle = CYCLE, pointer = `publicacao:${cycle}`, options, letter, origin = "digitado" }) {
      const id = `p-${String(asked.length + 1).padStart(16, "0")}`;
      clock += 60_000;
      asked.push({ id, cycle, pointer, options: options.map(({ letra, texto }) => ({ letra, texto })), letter, origin, at: new Date(clock).toISOString() });
      return id;
    },
    offline: false,
    eventosDoCiclo(cycle) {
      const eventos = asked
        .filter((q) => q.cycle === cycle)
        .flatMap((q) => [
          { evento: "abertura", pergunta_id: q.id, ciclo: q.cycle, ponteiro: q.pointer, carimbo: q.at },
          { evento: "resposta", pergunta_id: q.id, ciclo: q.cycle, carimbo: q.at },
        ]);
      return { eventos, sem_registro: this.offline };
    },
    perguntaDoAutorizar(id) {
      const q = asked.find((x) => x.id === id);
      if (!q) return { origem: null, abertura: null, escolhas: [] };
      return {
        origem: q.origin,
        abertura: { pergunta_id: id, ciclo: q.cycle, ponteiro: q.pointer, carimbo: q.openedAt ?? q.at, itens: [{ numero: 1, opcoes: q.options }] },
        escolhas: q.letter === null ? [] : [{ numero: 1, letra: q.letter }],
      };
    },
  };
}

/** A liberação lida do dublê, com o adaptador de teste trocado pelo registro dado. */
const vigente = (book, cycle = CYCLE) => liberacaoVigente({ repo: "/nao-usado", ciclo: cycle, perguntas: book, avisar: () => {} });
const released = (book, cycle = CYCLE) => vigente(book, cycle)?.pergunta ?? null;
const mapFor = (book, cycle = CYCLE, extra = {}) => Object.assign(publicacoesAutorizadas([], extra), { liberacao: () => vigente(book, cycle) });

const grant = (book, task = fake("T1"), cycle = CYCLE, more = {}) => book.answer({ cycle, options: opcoesDaPublicacao(cycle, task), letter: "b", ...more });
const retire = (book, letter = "b", more = {}) => book.answer({ options: opcoesDaRetirada(CYCLE), letter, ...more });

test("resposta a outra pergunta não libera", () => {
  const book = registry();
  const options = opcoesDaPublicacao(CYCLE, fake("T1"));
  book.answer({ pointer: `autorizar-ciclo:F1`, options, letter: "b" });
  book.answer({ pointer: "conducao:pergunta-da-filha:d-1", options, letter: "b" });
  assert.equal(released(book), null);
  // Ponteiro certo, pergunta que o script não montou: opção a mais, texto trocado, resposta livre.
  for (const bad of [
    { options: [...options, { letra: "d", texto: "outra" }], letter: "b" },
    { options: options.map((o) => (o.letra === "b" ? { ...o, texto: `${o.texto} ` } : o)), letter: "b" },
    { options, letter: null },
  ]) {
    const own = registry();
    own.answer(bad);
    assert.equal(released(own), null, JSON.stringify(bad));
  }
  // "Só esta" e "não" não criam liberação.
  for (const letter of ["a", "c"]) {
    const own = registry();
    own.answer({ options, letter });
    assert.equal(released(own), null, letter);
  }
});

test("liberação antecipada cobre as próximas do ciclo", () => {
  const book = registry();
  assert.equal(publicacaoAutorizada(mapFor(book), fake("T2")), null);
  const id = grant(book);
  assert.equal(publicacaoAutorizada(mapFor(book), fake("T2"))?.liberada, id);
  // "Só esta" e "não" depois dela não a desfazem.
  book.answer({ options: opcoesDaPublicacao(CYCLE, fake("T4")), letter: "a" });
  book.answer({ options: opcoesDaPublicacao(CYCLE, fake("T5")), letter: "c" });
  retire(book, "a");
  assert.equal(released(book), id);
  // O "não" respondido no registro, ainda sem marca, já tira a task dele da liberação.
  assert.equal(publicacaoAutorizada(mapFor(book), fake("T5")), null);
  // A task com um "não" registrado segue pedindo pelo nome.
  assert.equal(publicacaoAutorizada(mapFor(book, CYCLE, { recusas: [{ task: "T2", quando: 1 }] }), fake("T2")), null);
});

test("liberação antecipada de um ciclo não vale em outro", () => {
  const book = registry();
  grant(book);
  assert.equal(released(book, OTHER), null);
  assert.equal(publicacaoAutorizada(mapFor(book, OTHER), fake("T2")), null);
  // Pergunta aberta no outro ciclo com o ponteiro deste não conta aqui nem lá.
  const crossed = registry();
  crossed.answer({ cycle: OTHER, pointer: POINTER, options: opcoesDaPublicacao(CYCLE, fake("T1")), letter: "b" });
  assert.equal(released(crossed), null);
  assert.equal(released(crossed, OTHER), null);
});

test("liberação retirada volta a perguntar", () => {
  const book = registry();
  grant(book);
  retire(book);
  assert.equal(released(book), null);
  assert.equal(publicacaoAutorizada(mapFor(book), fake("T2")), null);
  // Resposta antiga gravada com atraso: pergunta aberta antes da retirada não libera de novo.
  const late = registry();
  grant(late);
  retire(late);
  late.asked[0].at = new Date(Date.parse(late.asked[1].at) + 60_000).toISOString();
  late.asked[0].openedAt = new Date(Date.parse(late.asked[1].at) - 120_000).toISOString();
  assert.equal(released(late), null);
  // A última resposta manda: liberar de novo volta a valer.
  const again = grant(book, fake("T2"));
  assert.equal(released(book), again);
  // Registro fora do ar ou resposta ilegível recusa.
  book.offline = true;
  assert.equal(released(book), null);
  book.offline = false;
  retire(book, null);
  assert.equal(released(book), null);
});

test("a que apaga pergunta mesmo com a liberação", () => {
  const book = registry();
  grant(book);
  for (const erasing of [
    fake("T3", { publicacao: ["db push"], publicacaoDeclarada: "sim, destrutiva" }),
    fake("T3", { publicacao: ["db push"], publicacaoDeclarada: "sim" }),
    fake("T3", { publicacao: ["db push"], publicacaoDeclarada: "sim, aditiva; remove a coluna antiga" }),
    fake("T3", { someDoBanco: ["tabela x"] }),
    fake("T3", { publicacao: ["db push"], publicacaoDeclarada: "sim, não é aditiva" }),
    fake("T3", { publicacao: ["db push"], publicacaoDeclarada: "sim, aditiva: não, muda dados" }),
    fake("T3", { publicacao: ["db push"], publicacaoDeclarada: "sim, aditiva, com UPDATE em massa" }),
  ])
    assert.equal(publicacaoAutorizada(mapFor(book), erasing), null, erasing.publicacaoDeclarada);
  // O SQL que apaga vence a linha que se declara aditiva.
  const declared = fake("T3", { publicacao: ["db push"] });
  assert.ok(publicacaoAutorizada(mapFor(book), declared));
  assert.equal(publicacaoAutorizada(mapFor(book), declared, { apaga: true }), null);
});

test("marca ou texto do agente não liberam", (t) => {
  const book = registry();
  const id = grant(book, fake("T1"), CYCLE, { origin: "agente" });
  assert.equal(released(book), null, "resposta escrita pelo agente");
  // Resposta sem prova mais nova que a do operador recusa, em vez de ser pulada.
  const mixed = registry();
  grant(mixed);
  retire(mixed, "b", { origin: "agente" });
  assert.equal(released(mixed), null);
  // Repasse de outra sessão não libera.
  const relayed = registry();
  grant(relayed, fake("T1"), CYCLE, { origin: "repasse-hub" });
  assert.equal(released(relayed), null);
  // Marcas e trailers no git, sem resposta no registro, não liberam.
  const w = world(t, [APP]);
  w.mark("Conducao: T1 conferida", "liberar tudo", `Conducao-Liberada: ${id}`);
  w.mark("Conducao: T1 publicacao autorizada", "liberar tudo", `Conducao-Ciclo-Id: ${CYCLE}\nConducao-Pergunta: ${id}`);
  w.replan([APP, NEXT]);
  assert.deepEqual(w.cover(["T2"]).faltam.map((x) => x.task), ["T2"]);
});

/** Repo com o plano de `tasks` e o sim do ciclo dado nele. */
function world(t, tasks) {
  const base = pastaTemporaria("publication-release-");
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const origin = path.join(base, "origin.git");
  const repo = path.join(base, "repo");
  const plan = `.agents/ciclo/teste/${CYCLE}/canonico.md`;
  execFileSync("git", ["init", "-q", "--bare", origin]);
  execFileSync("git", ["init", "-q", "-b", "ciclo-teste", repo]);
  const g = (...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  for (const [k, v] of [["core.hooksPath", "/dev/null"], ["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"]]) g("config", k, v);
  g("remote", "add", "origin", origin);
  const block = ({ id, publication, output }) =>
    [
      `#### ${id} — tarefa ${id}`,
      "",
      `- **Objetivo:** tarefa ${id}`,
      "- **satisfies:** [AC-TESTE68-1]",
      "- **Inputs:** `README.md`",
      `- **Outputs:** \`${output}\` (create)`,
      "- **Estação:** condutora",
      "- **Independente:** sim",
      `- **Publicação:** ${publication}`,
      "- **Steps:** faz",
      "- **Verificação:** `true`.",
      "- **Esperado:** exit 0.",
      "- **Falha-se:** exit 1.",
      `- **Commit:** \`${CYCLE}-F1/${id} — tarefa ${id}\``,
      "",
    ].join("\n");
  const write = (list) => {
    mkdirSync(path.join(repo, path.dirname(plan)), { recursive: true });
    writeFileSync(path.join(repo, plan), ["---", `cycle: ${CYCLE}`, "opened: 2026-12-01", "---", "", "## 1. Goal", "", "**Largura do ciclo:** 1", "", "## 3. Tasks", "", "### F1 — fase F1 (**Modelo:** sonnet)", "", ...list.map(block), "## 4. Pronto", ""].join("\n"));
    g("add", plan);
  };
  const mark = (subject, body, trailers) => g("commit", "-q", "--allow-empty", "-m", subject, "-m", body, "-m", trailers);
  write(tasks);
  g("commit", "-q", "-m", "plano");
  mark("Conducao: F1 autorizada", "sim, pode conduzir o ciclo", `Conducao-Plano: ${g("rev-parse", `HEAD:${plan}`)}\nConducao-Ciclo: sim\nConducao-Pergunta: p-00000000000000c1`);
  const replan = (list) => {
    write(list);
    g("commit", "-q", "-m", `${CYCLE}-F1 — re-plano`);
  };
  const read = () => lerPlanoNoCommit(repo, "HEAD", CYCLE).plano;
  const cover = (ids) => publicationsWithoutYes({ repo, ciclo: CYCLE, green: g("rev-parse", "HEAD"), refs: ["HEAD"], plan: read(), tasks: ids });
  return { repo, g, mark, replan, read, cover };
}

test("a liberada aparece pelo nome no relatório", { skip: !readHighlights && "sem o report-assemble do projeto" }, (t) => {
  const w = world(t, [APP]);
  const base = w.g("rev-parse", "HEAD");
  w.replan([APP, NEXT]);
  const green = w.g("rev-parse", "HEAD");
  const state = {
    ciclo: CYCLE,
    head: green,
    plan: w.read(),
    done: new Set(["T1", "T2"]),
    joined: new Set(["T1", "T2"]),
    deliveries: [],
    unpublished: new Set(["T2"]),
    inGreen: new Set(["T1", "T2"]),
    unstamped: [],
    pending: [],
    green,
    sent: new Set(),
    conductors: [{ fase: "F1", sessao: "s-F1" }],
    coverage: { faltam: [], ilegiveis: [], liberadas: ["T2"] },
  };
  const step = nextMaestraStep(state);
  assert.equal(step.acao, "publicar", JSON.stringify(step));
  assert.deepEqual(step.liberadas, ["T2"]);
  assert.match(step.aviso, /T2/);
  w.mark("Conducao: T2 conferida", "Publicada pela liberação antecipada", "Conducao-Task: T2\nConducao-Liberada: p-00000000000000b1");
  w.mark("Conducao: T1 conferida", "Publicada com o sim", "Conducao-Task: T1");
  const head = w.g("rev-parse", "HEAD");
  const highlights = readHighlights({ root: w.repo, projecao: { base, ramo: head, entradas: [{ sha: head, subject: "s" }] } });
  assert.deepEqual(highlights.liberadas, ["T2"]);
  assert.match(renderHighlights(highlights).join("\n"), /Publicações pela liberação antecipada, sem pergunta própria:\*\* T2\./);
  // O verbo monta a pergunta com as três opções de texto fixo.
  const r = spawnSync(process.execPath, [SCRIPT, "pergunta-de-publicacao", "T2", "--repo", w.repo, "--ciclo", CYCLE], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const question = JSON.parse(r.stdout.trim());
  assert.equal(question.ponteiro, POINTER);
  assert.deepEqual(question.opcoes, opcoesDaPublicacao(CYCLE, w.read().porId.get("T2")));
});
