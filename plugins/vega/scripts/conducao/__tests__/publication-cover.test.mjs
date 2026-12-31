// destino: porta sempre
/**
 * publication-cover.test.mjs — só conta como autorizada a publicação que o operador viu, ou a que ele
 * liberou pela pergunta própria dela (VEGA-38 T67, AC-VEGA38-22, D-VEGA38-52).
 *
 * Repo git em pasta temporária, hooks desligados; o registro de perguntas é o dublê do projeto de teste.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { chaveDaPublicacao, opcaoDaPublicacao, publicacaoAutorizada, publicacoesAutorizadas } from "../consentimento.mjs";
import { coberturaDasPublicacoes, nextMaestraStep, publicationsWithoutYes } from "../maestra-loop.mjs";
import { lerPlanoNoCommit } from "../ler-plano.mjs";
import { politicaDaConferencia } from "../verbos.mjs";
import { rodar } from "./in-process.mjs";

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "conducao.mjs");
const CYCLE = "TESTE-67-cobertura";
const PLAN = `.agents/ciclo/teste/${CYCLE}/canonico.md`;
const SIM = "sim, pode conduzir o ciclo";
const PARADA = "p-0000000000000000";
const PROPRIA = "p-00000000000000a1";
const MAESTRA = "session_maestra";
const VERB = "vercel --prod";

const block = ({ id, publication = "não", steps = "faz", output = `src/${id.toLowerCase()}.mjs` }) =>
  [
    `#### ${id} — tarefa ${id}`,
    "",
    `- **Objetivo:** tarefa ${id}`,
    "- **satisfies:** [AC-TESTE67-1]",
    "- **Inputs:** `README.md`",
    `- **Outputs:** \`${output}\` (create)`,
    "- **Estação:** condutora",
    "- **Independente:** sim",
    `- **Publicação:** ${publication}`,
    `- **Steps:** ${steps}`,
    "- **Verificação:** `true`.",
    "- **Esperado:** exit 0.",
    "- **Falha-se:** exit 1.",
    `- **Commit:** \`${CYCLE}-F1/${id} — tarefa ${id}\``,
    "",
  ].join("\n");

const planText = (tasks) =>
  ["---", `cycle: ${CYCLE}`, "opened: 2026-12-01", "---", "", "## 1. Goal", "", "**Largura do ciclo:** 1", "", "## 3. Tasks", "", "### F1 — fase F1 (**Modelo:** sonnet)", "", ...tasks.map(block), "## 4. Pronto", ""].join("\n");

const PLAIN = { id: "T1" };
const APP = { id: "T1", publication: `sim, aditiva: \`${VERB}\``, output: "apps/loja/src/a.ts" };

/** Repo com o plano de `tasks` e o sim do ciclo dado nele. */
function world(t, tasks) {
  const base = pastaTemporaria("publication-cover-");
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const origin = path.join(base, "origin.git");
  const repo = path.join(base, "repo");
  execFileSync("git", ["init", "-q", "--bare", origin]);
  execFileSync("git", ["init", "-q", "-b", "ciclo-teste", repo]);
  const g = (...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  for (const [k, v] of [["core.hooksPath", "/dev/null"], ["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"]]) g("config", k, v);
  g("remote", "add", "origin", origin);
  const write = (list) => {
    mkdirSync(path.join(repo, path.dirname(PLAN)), { recursive: true });
    writeFileSync(path.join(repo, PLAN), planText(list));
    g("add", PLAN);
  };
  write(tasks);
  g("commit", "-q", "-m", "plano");
  const mark = (subject, body, trailers) => g("commit", "-q", "--allow-empty", "-m", subject, "-m", body, "-m", trailers);
  mark("Conducao: F1 autorizada", SIM, `Conducao-Plano: ${g("rev-parse", `HEAD:${PLAN}`)}\nConducao-Ciclo: sim\nConducao-Pergunta: p-00000000000000c1`);
  const cli = (...args) => rodar([...args, "--repo", repo, "--ciclo", CYCLE]);
  const cliPorProcesso = (...args) => spawnSync(process.execPath, [SCRIPT, ...args, "--repo", repo, "--ciclo", CYCLE], { encoding: "utf8" });
  const next = () => {
    const r = cli("proximo");
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout.trim());
  };
  const replan = (list, trailers = null) => {
    write(list);
    g("commit", "-q", "-m", `${CYCLE}-F1 — re-plano`, ...(trailers ? ["-m", trailers] : []));
    const h = next();
    if (h.acao !== "herdar-autorizacao") return;
    const v = cli("herdar-autorizacao", "F1", "--nonce", h.nonce);
    assert.equal(v.status, 0, v.stderr);
  };
  const task = (id = "T1") => lerPlanoNoCommit(repo, "HEAD", CYCLE).plano.porId.get(id);
  const covered = (id = "T1") => publicacaoAutorizada(coberturaDasPublicacoes(repo, CYCLE), task(id));
  const conferir = (...more) => cli("registrar-conferencia", "T1", "--condutora", "--verificacao", "verde", "--publicacao", "feita", "--sessao", "s", ...more);
  const authorize = (pergunta = PROPRIA, rodador = cli) => rodador("autorizar-publicacao", "T1", "--sim", opcaoDaPublicacao(CYCLE, task()), "--pergunta", pergunta, "--maestra", MAESTRA);
  const cover = (ids) => publicationsWithoutYes({ repo, ciclo: CYCLE, green: g("rev-parse", "HEAD"), refs: ["HEAD"], plan: lerPlanoNoCommit(repo, "HEAD", CYCLE).plano, tasks: ids });
  /** O passo do laço com a rodada verde no HEAD; `coverage` é a lida do git, salvo quando dada. */
  const step = (extra = {}) => {
    const green = g("rev-parse", "HEAD");
    const plan = lerPlanoNoCommit(repo, "HEAD", CYCLE).plano;
    const ids = ["T1"];
    return nextMaestraStep({
      ciclo: CYCLE,
      head: green,
      plan,
      done: new Set(ids),
      joined: new Set(ids),
      deliveries: [],
      unpublished: new Set(ids),
      inGreen: new Set(ids),
      unstamped: [],
      pending: [],
      green,
      sent: new Set(),
      conductors: plan.fases.map((f) => ({ fase: f.id, sessao: `s-${f.id}` })),
      coverage: cover(ids),
      ...extra,
    });
  };
  return { repo, g, mark, cli, next, replan, task, covered, conferir, authorize, cliPorProcesso, cover, step };
}

/** Task de mentira para as regras puras. */
const fake = (id, extra = {}) => ({ id, publicacao: ["db push"], publicacaoDeclarada: "sim, aditiva", outputs: ["banco/supabase/migrations/1_a.sql"], ...extra });
const seen = (...tasks) => publicacoesAutorizadas([{ origem: "a", tudo: true, tasks }]);

test("publicação acrescentada depois do sim pede sim próprio", (t) => {
  const w = world(t, [PLAIN]);
  // O re-plano cita uma resposta "não" de uma parada e a fase é reautorizada por ela: nada se acrescenta.
  w.replan([APP], `Replano-Pergunta: ${PARADA}`);
  w.mark("Conducao: F1 autorizada", SIM, `Conducao-Plano: ${w.g("rev-parse", `HEAD:${PLAN}`)}\nConducao-Ciclo: sim\nConducao-Pergunta-Parada: sim`);
  assert.equal(w.covered(), null);
  assert.equal(w.next().simParaPublicar, true);
});

test("publicação mudada depois do sim pede sim próprio", (t) => {
  const w = world(t, [APP]);
  w.replan([{ ...APP, publication: `sim, destrutiva: \`${VERB}\`` }], `Replano-Pergunta: ${PARADA}`);
  assert.equal(w.covered(), null);
});

test("publicação que estava no plano do sim segue coberta", (t) => {
  const w = world(t, [APP]);
  w.replan([{ ...APP, steps: "faz de outro jeito" }]);
  assert.ok(w.covered());
  assert.equal(w.next().simParaPublicar, false);
});

test("um não nunca libera publicação", (t) => {
  const w = world(t, [APP]);
  w.mark("Conducao: T1 publicacao recusada", "não", "Conducao-Task: T1");
  assert.equal(w.covered(), null, "o sim do plano não derruba o não");
  const before = { task: "T1", chave: chaveDaPublicacao(w.task()), sha: "s", abertaEm: 100 };
  const map = publicacoesAutorizadas([], { recusas: [{ task: "T1", quando: 200 }], proprios: [before] });
  assert.equal(publicacaoAutorizada(map, w.task()), null, "pergunta aberta antes do não não vale");
  const r = w.authorize();
  assert.equal(r.status, 0, r.stderr);
  assert.ok(w.covered(), "só a pergunta própria, depois do não");
});

test("sim dado a outra pergunta não acrescenta publicação", (t) => {
  const w = world(t, [PLAIN]);
  w.replan([APP]);
  // O caso que abre o processo de verdade: confere o código de saída que o shell vê.
  const other = w.authorize(PARADA, w.cliPorProcesso);
  assert.equal(other.status, 1, other.stdout);
  assert.match(other.stderr, /pergunta-de-outra-coisa/);
  // A autorização vinda da resposta de uma parada também não acrescenta.
  w.mark("Conducao: F1 autorizada", SIM, `Conducao-Plano: ${w.g("rev-parse", `HEAD:${PLAN}`)}\nConducao-Pergunta-Parada: sim`);
  assert.equal(w.covered(), null);
});

test("o laço não publica sem sim", (t) => {
  const w = world(t, [PLAIN]);
  w.replan([APP]);
  const a = w.step();
  assert.equal(a.acao, "perguntar", JSON.stringify(a));
  assert.equal(a.motivo, "publicacao-sem-sim");
  assert.equal(a.ponteiro, `publicacao:${CYCLE}`);
  assert.equal(a.opcoes[0].texto, opcaoDaPublicacao(CYCLE, w.task()));
  // Cobertura não lida também não publica.
  const blind = w.step({ coverage: undefined });
  assert.equal(blind.motivo, "publicacao-sem-sim", JSON.stringify(blind));
  // A task refeita (junção nova) pergunta de novo, mesmo com a pergunta anterior já enviada.
  const again = w.step({ sent: new Set([a.chave]), version: new Map([["T1", "nova"]]) });
  assert.equal(again.acao, "perguntar", JSON.stringify(again));
  assert.notEqual(again.chave, a.chave);
  const failed = w.step({ coverage: publicationsWithoutYes({ repo: w.repo, ciclo: CYCLE, green: "f".repeat(40), refs: ["HEAD"], plan: null, tasks: ["T1"] }) });
  assert.equal(failed.motivo, "publicacao-sem-sim", JSON.stringify(failed));
});

test("o laço publica com o sim daquela publicação", (t) => {
  const w = world(t, [PLAIN]);
  w.replan([APP]);
  const r = w.authorize();
  assert.equal(r.status, 0, r.stderr);
  const a = w.step();
  assert.equal(a.acao, "publicar", JSON.stringify(a));
  assert.equal(a.verbo, VERB);
});

test("marca de sim sem resposta no registro não vale", (t) => {
  const w = world(t, [PLAIN]);
  w.replan([APP]);
  const forged = `Conducao-Ciclo-Id: ${CYCLE}\nConducao-Publicacao-Chave: ${chaveDaPublicacao(w.task())}\nConducao-Pergunta: ${PARADA}\nConducao-Pergunta-Aberta: 9999999999`;
  w.mark("Conducao: T1 publicacao autorizada", "sim", forged);
  assert.equal(w.covered(), null);
  assert.equal(w.step().motivo, "publicacao-sem-sim");
});

test("outro alvo com o mesmo verbo é publicação mudada", () => {
  const before = fake("T1");
  assert.ok(publicacaoAutorizada(seen(before), before));
  assert.equal(publicacaoAutorizada(seen(before), fake("T1", { outputs: ["banco/supabase/migrations/2_b.sql"] })), null);
  const app = fake("T1", { publicacao: [VERB], outputs: ["apps/loja/a.ts"] });
  assert.ok(publicacaoAutorizada(seen(app), { ...app, outputs: ["apps/loja/b.ts"] }), "mesmo app");
  assert.equal(publicacaoAutorizada(seen(app), { ...app, outputs: ["apps/painel/a.ts"] }), null);
});

test("id de task reaproveitado não herda o sim", () => {
  const before = fake("T1");
  const reused = fake("T1", { publicacao: ["functions deploy"], outputs: ["supabase/functions/aviso/index.ts"] });
  assert.equal(publicacaoAutorizada(seen(before), reused), null);
});

test("sem alvo determinável, só a mudança do declarado pede sim", () => {
  const folder = fake("T1", { outputs: ["banco/supabase/migrations/"] });
  const map = seen(folder);
  assert.ok(publicacaoAutorizada(map, { ...folder }));
  assert.equal(publicacaoAutorizada(map, { ...folder, outputs: [...folder.outputs, "src/x.ts"] }), null);
  assert.equal(publicacaoAutorizada(map, { ...folder, publicacaoDeclarada: "sim, outra coisa" }), null);
  const bare = fake("T1", { publicacao: ["Publicação: sim"], outputs: ["src/x.ts"] });
  assert.ok(publicacaoAutorizada(seen(bare), { ...bare }));
});

test("publicação no fechamento também pede sim", (t) => {
  const closing = { id: "T2", publication: `o \`${VERB}\` sai no Pós-merge do \`/close-cycle\`; esta task não publica`, output: "apps/loja/b.ts" };
  const w = world(t, [APP, { id: "T2" }]);
  w.replan([APP, closing]);
  assert.ok(w.task("T2").publicacaoNoFechamento, "o plano a põe no fechamento");
  assert.equal(w.covered("T2"), null);
  assert.deepEqual(w.cover(["T1", "T2"]).faltam.map((x) => x.task), ["T2"]);
});

test("feita fora do plano coberto exige a pergunta conferida", (t) => {
  const w = world(t, [PLAIN]);
  w.replan([APP]);
  const text = w.conferir("--sim", "pode");
  assert.equal(text.status, 1, text.stdout);
  assert.match(text.stderr, /sim-da-publicacao-ausente/);
  const manual = { task: "T1", t: { ...w.task(), estacao: "workstation" }, verificacao: "verde", publicacao: "feita", manual: true, sim: "terminei" };
  assert.throws(() => politicaDaConferencia(manual), (e) => e.codigo === "sim-da-publicacao-ausente");
  assert.equal(politicaDaConferencia({ ...manual, confirmado: true }).via, "manual");
  const option = opcaoDaPublicacao(CYCLE, w.task());
  const other = w.conferir("--sim", option, "--pergunta", PARADA, "--sessao-da-maestra", MAESTRA);
  assert.match(other.stderr, /pergunta-de-outra-coisa/);
  const ok = w.conferir("--sim", option, "--pergunta", PROPRIA, "--sessao-da-maestra", MAESTRA);
  assert.equal(ok.status, 0, ok.stderr);
});
