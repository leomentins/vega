// destino: porta sempre
/**
 * replano-pela-juncao.test.mjs — o sim do ciclo cobre o re-plano feito na linha de uma fase quando ele
 * chega à outra pelo merge da junção, e só ele: mudança de plano vinda da `main`, merge à mão e
 * re-plano restrito pelo plano seguem perguntando.
 *
 * Os verbos reais sobre o ensaio de duas fases: a F1 re-planeja a T2 (da F2), entrega a T1, a maestra
 * junta, e a F2 decide depois disso.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { Maestra, BRANCH, CYCLE, PLAN, gitIn, world, write } from "./rehearsal-world.mjs";

const FAZ_T2 = "- **Steps:** faz\n- **Verificação:** `node --check src/t2.mjs`";
const PUBLICA_T2 = "- **Steps:** publica com `vercel --prod`\n- **Verificação:** `node --check src/t2.mjs`";
const REVISTO = { from: "- **Objetivo:** um módulo da segunda fase", to: "- **Objetivo:** um módulo da segunda fase, revisto" };
// Mudam o alcance da task (a Verificação), não a classe.
const ALCANCE_T2 = { from: "`node --check src/t2.mjs`", to: "`node --check ./src/t2.mjs`" };
const ALCANCE_T6 = { from: "`node src/t6.mjs`", to: "`node ./src/t6.mjs`" };
const RESTRITO = {
  from: "**Largura do ciclo:** 4\n",
  to: "**Largura do ciclo:** 4\n\n### 1.5 Modo de Execução\n\n**Consentimentos:** `replano` → pergunta\n",
};

const edit = (dir, from, to) => {
  const text = readFileSync(path.join(dir, PLAN), "utf8");
  assert.ok(text.includes(from), from);
  write(dir, PLAN, text.replace(from, to));
};

/** O re-plano commitado em `dir`; sem `from`, o que muda a classe da T2. */
function replan(dir, { from = FAZ_T2, to = PUBLICA_T2, trailers = [] } = {}) {
  edit(dir, from, to);
  gitIn(dir)("commit", "-q", "-am", `${CYCLE}-F1/D-TESTE37-1 — re-plano de T2`, ...trailers.flatMap((x) => ["-m", x]));
  return gitIn(dir)("rev-parse", "HEAD");
}

/** O ciclo com a F1 em curso e a árvore da F2 já aberta, sem ter decidido nada. */
async function setup(t, tasks = ["T1", "T2"]) {
  const w = world(t, { tasks });
  const maestra = new Maestra(w);
  await maestra.run();
  const f1 = w.conductor("F1");
  const f2 = w.conductor("F2");
  f1.run();
  return { w, maestra, f1, f2 };
}

/** A F1 entrega a task e a maestra a junta. */
async function deliverAndJoin({ w, maestra, f1 }, task = "T1", files = undefined) {
  f1.deliver(task, files);
  f1.run();
  await maestra.run();
  assert.match(w.g("log", "--format=%s", BRANCH), new RegExp(`^Conducao: ${task} juntada$`, "m"), JSON.stringify([f1.seen.at(-1), maestra.seen.at(-1)]));
}

/** A `main` ganha a versão do plano com a mudança de classe. */
function mainWithPlan(w) {
  const dir = path.join(w.base, "main");
  w.g("worktree", "add", "-q", "--detach", dir, "origin/main");
  write(dir, PLAN, w.g("show", `${BRANCH}:${PLAN}`).replace(FAZ_T2, PUBLICA_T2) + "\n");
  const m = gitIn(dir);
  m("add", "-f", "--", PLAN);
  m("commit", "-q", "-m", `${CYCLE}-F1/D-TESTE37-1 — re-plano de T2`);
  m("push", "-q", "origin", "HEAD:refs/heads/main");
  w.g("fetch", "-q", "origin");
}

/** Mescla `ref` em `dir` fora dos verbos da condução. */
const mergeByHand = (dir, ref, ...message) => gitIn(dir)("merge", "-q", "--no-ff", "-X", "theirs", ...message.flatMap((m) => ["-m", m]), ref);

/** A pergunta do sim na abertura da fase: a F2 ainda não tem autorização dela. */
const asks = (a, motivo = "autorizar-ciclo") => assert.deepEqual([a.acao, a.motivo], ["perguntar", motivo], JSON.stringify(a));
const inherits = (a, shas) => {
  assert.deepEqual([a.acao, a.origem], ["herdar-autorizacao", "preautorizado"], JSON.stringify(a));
  assert.deepEqual(a.replanos.map((r) => r.sha), shas);
};

test("o re-plano da F1 que chega à F2 pela junção segue o sim do ciclo", async (t) => {
  const s = await setup(t);
  const sha = replan(s.f1.dir);
  await deliverAndJoin(s);
  const a = s.f2.next();
  inherits(a, [sha]);
  s.w.ok(s.f2.dir, "herdar-autorizacao", "F2", "--nonce", a.nonce);
  assert.equal(s.f2.next().acao, "abrir", JSON.stringify(s.f2.seen.at(-1)));
});

test("re-planos de duas junções seguidas chegam os dois à fase já em curso", async (t) => {
  const s = await setup(t, ["T1", "T6", "T2"]);
  s.f2.run();
  const first = replan(s.f1.dir, REVISTO);
  await deliverAndJoin(s);
  // A F1 recebe a ponta juntada (merge dentro da linha), re-planeja outra vez e entrega a outra task.
  s.f1.next();
  const second = replan(s.f1.dir);
  await deliverAndJoin(s, "T6", { "src/t6.mjs": "export {};\n" });
  inherits(s.f2.next(), [second, first]);
});

test("re-plano da F2 em cima do da F1 volta à F1 pela junção", async (t) => {
  const s = await setup(t, ["T1", "T6", "T2"]);
  replan(s.f1.dir, REVISTO);
  await deliverAndJoin(s);
  // A F2 recebe o da F1 (a linha dela muda de plano por merge), re-planeja a T6, da F1, e entrega.
  s.f2.run();
  const sha = replan(s.f2.dir, ALCANCE_T6);
  await deliverAndJoin({ ...s, f1: s.f2 }, "T2");
  const a = s.f1.next();
  assert.equal(a.acao, "herdar-autorizacao", JSON.stringify(a));
  assert.equal(a.replanos[0].sha, sha);
});

test("a pergunta do re-plano trazido não vale na fase que o recebe", async (t) => {
  const s = await setup(t);
  s.f2.run();
  const sha = replan(s.f1.dir, { ...ALCANCE_T2, trailers: ["Replano-Pergunta: p-00000000000000b2\nReplano-Motivo: gate:teste"] });
  await deliverAndJoin(s);
  inherits(s.f2.next(), [sha]);
});

test("com a restrição do plano, o ruling e a pergunta trazidos não dispensam a pergunta", async (t) => {
  const s = await setup(t);
  replan(s.f1.dir, RESTRITO);
  replan(s.f1.dir, { ...ALCANCE_T2, trailers: ["Replano-Pergunta: p-00000000000000b2\nReplano-Motivo: gate:teste"] });
  await deliverAndJoin(s);
  asks(s.f2.next());
});

test("com a F2 em curso, a restrição do plano também pergunta", async (t) => {
  const s = await setup(t);
  s.f2.run();
  replan(s.f1.dir, RESTRITO);
  replan(s.f1.dir, ALCANCE_T2);
  await deliverAndJoin(s);
  asks(s.f2.next(), "plano-mudou");
});

test("junção que tira da F2 o re-plano dela, descartado à mão na F1, segue perguntando", async (t) => {
  const s = await setup(t);
  s.f2.run();
  const x = replan(s.f2.dir, ALCANCE_T2);
  s.w.ok(s.f2.dir, "herdar-autorizacao", "F2", "--nonce", s.f2.next().nonce);
  gitIn(s.f1.dir)("merge", "-q", "-s", "ours", "-m", "Merge da linha da F2", x);
  replan(s.f1.dir, REVISTO);
  await deliverAndJoin(s);
  asks(s.f2.next(), "plano-mudou");
  assert.ok(!readFileSync(path.join(s.f2.dir, PLAN), "utf8").includes(ALCANCE_T2.to), "a junção desfez o re-plano da F2");
});

test("mudança de plano vinda da main na linha da F1 segue perguntando na F2", async (t) => {
  const s = await setup(t);
  mainWithPlan(s.w);
  mergeByHand(s.f1.dir, "origin/main", "Merge da main");
  await deliverAndJoin(s);
  asks(s.f2.next());
});

test("a main trazida junto de um re-plano da F1 segue perguntando, mesmo com a marca do verbo", async (t) => {
  const s = await setup(t);
  replan(s.f1.dir, REVISTO);
  mainWithPlan(s.w);
  mergeByHand(s.f1.dir, "origin/main", "Merge da main", `Conducao-Junta-Main: ${s.w.g("rev-parse", "origin/main")}`);
  await deliverAndJoin(s);
  asks(s.f2.next());
});

test("commit da main não vira re-plano do ciclo com o assunto da junção", async (t) => {
  const s = await setup(t);
  mainWithPlan(s.w);
  mergeByHand(s.f2.dir, "origin/main", `Junta a F1 ao ciclo ${CYCLE}: T1`);
  asks(s.f2.next());
});

test("a linha da F1 mesclada à mão na F2 segue perguntando", async (t) => {
  const s = await setup(t);
  mergeByHand(s.f2.dir, replan(s.f1.dir), "Merge da linha da F1");
  asks(s.f2.next());
});

test("junção com o plano mexido à mão dentro do merge segue perguntando", async (t) => {
  const s = await setup(t);
  const f2 = gitIn(s.f2.dir);
  f2("merge", "-q", "--no-ff", "--no-commit", replan(s.f1.dir, REVISTO));
  edit(s.f2.dir, FAZ_T2, PUBLICA_T2);
  f2("commit", "-q", "-am", `Junta a F1 ao ciclo ${CYCLE}: T1`);
  asks(s.f2.next());
});

test("re-plano trazido pela junção com a restrição do plano segue perguntando", async (t) => {
  const s = await setup(t);
  replan(s.f1.dir);
  replan(s.f1.dir, RESTRITO);
  await deliverAndJoin(s);
  asks(s.f2.next());
});
