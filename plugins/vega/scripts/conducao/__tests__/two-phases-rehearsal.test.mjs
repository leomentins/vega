// destino: porta sempre
/**
 * two-phases-rehearsal.test.mjs — o ensaio por script de um ciclo de duas fases, do começo ao fim
 * pelos verbos reais (VEGA-38 T37, AC-VEGA38-1, -3, -4 e -11).
 *
 * Origin local em pasta temporária, sem rede e sem agente: a operária é um commit pronto, o `gh` é um
 * script que lê o origin, e as peças do projeto (carimbo, histórico de produção, mescla) são módulos de
 * mentira na `main`. Cada condutora é uma árvore destacada; a maestra é a árvore do ramo. O ensaio
 * executa o que cada verbo manda, como as sessões fariam.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { PROJETO_DE_TESTE } from "../adaptador.mjs";
import { BRANCH, CYCLE, Maestra, PHASES, WORK, gitIn, inMain, joinedTasks, opened, play, start, world, write } from "./rehearsal-world.mjs";

// ── os dez casos ─────────────────────────────────────────────────────────────

test("duas fases têm task em curso ao mesmo tempo e o ciclo fecha", async (t) => {
  const w = world(t, { tasks: ["T1", "T2"] });
  const { maestra, f1, f2 } = await start(w);
  assert.deepEqual([opened(f1), opened(f2)], [["T1"], ["T2"]]);
  await play(maestra);
  assert.ok(maestra.merged, JSON.stringify(maestra.seen.at(-1)));
  assert.deepEqual(joinedTasks(w), ["T1", "T2"]);
  assert.ok(inMain(w, "src/t1.mjs") && inMain(w, "src/t2.mjs"));
  assert.ok(maestra.conductors.filter((c) => PHASES.includes(c.fase)).every((c) => c.encerrada));
});

test("a pergunta de uma fase não para a outra", async (t) => {
  const w = world(t, { tasks: ["T1", "T2"] });
  const { maestra, f1 } = await start(w);
  const child = f1.children[0];
  child.aviso = `T1-FALHA pergunta classe:tecnica trabalho:parado ${child.nonce}`;
  child.estado = "IDLE";
  const asked = f1.run();
  assert.deepEqual([asked.acao, asked.task], ["perguntar", "T1"], JSON.stringify(asked));
  f1.questions.push({ task: "T1", tentativa: 1, motivo: asked.motivo, abertaEm: new Date().toISOString() });
  await play(maestra);
  // A F2 foi até o fim dela; a F1 segue esperando a resposta, sem nada no ramo.
  assert.deepEqual(joinedTasks(w), ["T2"]);
  assert.ok(maestra.conductors.find((c) => c.fase === "F2").encerrada);
  assert.equal(maestra.merged, false);
  assert.equal(f1.seen.at(-1).acao, "esperar", JSON.stringify(f1.seen.at(-1)));

  f1.questions[0].respondidaEm = new Date().toISOString();
  child.aviso = undefined;
  f1.deliver("T1");
  await play(maestra);
  assert.ok(maestra.merged, JSON.stringify(maestra.seen.at(-1)));
});

/** A T6 importa o módulo comum e se confere com o valor 1; a T7 muda o valor. */
const TOGETHER = {
  T6: { "src/t6.mjs": `import { limit } from "${["."]}/shared.mjs";\nif (limit !== 1) process.exit(1);\n` },
  T7: { "src/shared.mjs": "export const limit = 2;\n" },
};

/** A condutora conserta na linha dela e sobe a cópia. */
function repair(conductor, task, files) {
  const c = gitIn(conductor.dir);
  for (const [file, text] of Object.entries(files)) write(conductor.dir, file, text);
  c("add", "-A", "-f", "--", ...Object.keys(files));
  c("commit", "-q", "-m", `${CYCLE}-${conductor.phase}/${task} — conserto`);
  conductor.w.ok(conductor.dir, "empurrar-copia");
}

test("a quebra conjunta aparece na junção e volta à fase certa", async (t) => {
  const w = world(t, { tasks: ["T6", "T7"] });
  const { maestra, f2 } = await start(w);
  // A condutora conserta ao receber o recado: o `proximo` traz à linha o que entrou, e o conserto sobe.
  let atRefusal;
  maestra.onMessage = (m) => {
    if (!m.mensagem.startsWith("JUNÇÃO RECUSADA")) return;
    atRefusal = joinedTasks(w);
    f2.next();
    repair(f2, "T7", { "src/shared.mjs": "export const limit = 1;\nexport const extra = 2;\n" });
  };
  await play(maestra, { files: TOGETHER });
  const refused = maestra.messages.filter((m) => m.mensagem.startsWith("JUNÇÃO RECUSADA"));
  assert.deepEqual(refused.map((m) => [m.fase, m.task]), [["F2", "T7"]]);
  assert.match(refused[0].mensagem, /conferencia/);
  assert.deepEqual(atRefusal, ["T6"], "na recusa, a outra fase já tinha entrado");
  assert.ok(maestra.conductors.find((c) => c.fase === "F1").encerrada, "a outra fase não parou");
  assert.ok(maestra.merged, JSON.stringify(maestra.seen.at(-1)));
  assert.deepEqual(joinedTasks(w), ["T6", "T7"]);
});

/** O código do projeto de teste, visto da pasta `.vega/` da fixture. */
const ALTAIR_CODE = JSON.stringify("../.altair/canonico.mjs");

/**
 * O leitor de posse de mentira, declarado pelo projeto na `main`: a dona é a árvore do `posse.json`
 * da pasta do ensaio. A regra da indicação da dona é de `maestra-holds-branch.test.mjs`. A posse só se
 * declara em `.vega/`, que passa a valer no lugar de `.altair/`: ela leva o mesmo adaptador e código.
 */
const OWNERSHIP = {
  ".vega/declaracao.json": `${JSON.stringify({
    esquema: 1,
    papel: "fonte",
    decisoes: { destino: "banco" },
    listas: { corpo: "a", empresa: "b" },
    conducao: JSON.parse(readFileSync(path.join(PROJETO_DE_TESTE, ".altair/adaptador.json"), "utf8")),
    posse: { comando: ["node", "tools/posse.mjs"] },
  })}\n`,
  ".vega/canonico.mjs": `export * from ${ALTAIR_CODE};\nexport { default } from ${ALTAIR_CODE};\n`,
  "tools/posse.mjs": `import { existsSync, readFileSync, realpathSync } from "node:fs";
const file = process.env.REHEARSAL_DIR + "/posse.json";
const tree = realpathSync(process.argv[process.argv.indexOf("--arvore") + 1]);
const held = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
const state = !held ? { estado: "sem-posse" } : held.arvore === tree ? { estado: "dona", lock_id: held.lock_id, epoca: held.epoca, epoca_gravada: held.epoca } : { estado: "outra", motivo: "a posse passou" };
console.log(JSON.stringify(state));
`,
};

test("a maestra passa o comando no modo novo com uma fase em curso e outra entregue", async (t) => {
  const w = world(t, { tasks: ["T1", "T2"], files: OWNERSHIP });
  const hold = (tree, epoca) => writeFileSync(path.join(w.base, "posse.json"), JSON.stringify({ arvore: realpathSync(tree), lock_id: `l${epoca}`, epoca }));
  hold(w.repo, 1);
  const { maestra, f1, f2 } = await start(w);
  // F1 entregou e a anterior já tem a junção na mão; a F2 segue com a task em curso.
  f1.deliver("T1");
  f1.run();
  const pending = await maestra.next();
  assert.equal(pending.acao, "juntar", JSON.stringify(pending));
  assert.deepEqual([opened(f2), f2.children[0].aviso], [["T2"], undefined]);
  const tip = w.originRef(`refs/heads/${BRANCH}`);

  // A troca: a herdeira nasce de HEAD solto, a anterior solta o ramo, a posse passa e a herdeira o abre.
  const heirTree = path.join(w.base, "herdeira");
  w.g("worktree", "add", "-q", "--detach", heirTree, BRANCH);
  w.g("switch", "-q", "--detach");
  hold(heirTree, 2);
  const heirGit = gitIn(heirTree);
  heirGit("switch", "-q", BRANCH);

  const late = spawnSync("bash", ["-c", pending.comando], { cwd: w.repo, env: w.env, encoding: "utf8" });
  assert.notEqual(late.status, 0, late.stdout);
  assert.match(late.stdout + late.stderr, /posse-alheia/);
  assert.equal(w.originRef(`refs/heads/${BRANCH}`), tip);
  assert.equal(heirGit("rev-parse", "HEAD"), tip, "a anterior não moveu o ramo");

  // A herdeira não tem a conversa: leva as condutoras do registro e mais nada.
  const verb = (dir, ...args) => w.verb(dir, ...args.map((a) => (a === "s-maestra" ? "s-maestra-h2" : a)));
  const heir = new Maestra({ ...w, repo: heirTree, g: heirGit, verb });
  heir.conductors = maestra.conductors;
  await play(heir);
  assert.ok(heir.merged, JSON.stringify(heir.seen.at(-1)));
  assert.deepEqual(joinedTasks(heir.w), ["T1", "T2"]);
  assert.ok(inMain(w, "src/t1.mjs") && inMain(w, "src/t2.mjs"));
});

/** O comando que o projeto roda logo depois de o ramo avançar: trava uma vez, quando pedido. */
const HANG = 'if [ -f "$REHEARSAL_DIR/hang" ]; then rm "$REHEARSAL_DIR/hang"; touch "$REHEARSAL_DIR/hung"; sleep 80; fi';

test("a maestra que cai no meio da junção retoma do git", async (t) => {
  const w = world(t, { tasks: ["T1", "T2"], extra: `export const juncao = Object.freeze({ conferencia: [], presente: ${JSON.stringify(HANG)} });\n` });
  const { maestra, f1 } = await start(w);
  f1.deliver("T1");
  f1.run();
  const join = await maestra.next();
  assert.equal(join.acao, "juntar", JSON.stringify(join));
  writeFileSync(path.join(w.base, "hang"), "");
  const session = spawn("bash", ["-c", join.comando], { cwd: w.repo, env: w.env, detached: true, stdio: "ignore" });
  const gone = new Promise((resolve) => session.on("close", resolve));
  for (let i = 0; !existsSync(path.join(w.base, "hung")); i++) {
    assert.ok(i < 600, "a junção não chegou ao ponto da queda");
    await new Promise((r) => setTimeout(r, 100));
  }
  process.kill(-session.pid, "SIGKILL");
  await gone;
  // O ramo avançou e a queda veio antes da marca da junção e da cópia.
  assert.ok(existsSync(path.join(w.repo, "src/t1.mjs")));
  assert.deepEqual(joinedTasks(w), []);

  // A sessão nova não tem memória nenhuma da anterior: só o git e as sessões vivas.
  for (const f of readdirSync(path.join(w.repo, ".git")).filter((f) => f.startsWith("conducao-maestra-"))) rmSync(path.join(w.repo, ".git", f));
  const next = new Maestra(w);
  next.conductors = maestra.conductors;
  await play(next);
  assert.ok(next.merged, JSON.stringify(next.seen.at(-1)));
  assert.deepEqual(joinedTasks(w), ["T1", "T2"]);
  const merges = w.g("log", "--merges", "--format=%s", "HEAD").split("\n").filter((s) => s === `Junta a F1 ao ciclo ${CYCLE}: T1`);
  assert.equal(merges.length, 1, "a retomada completa a junção, não mescla de novo");
});

test("CI vermelho de uma fase não para a outra", async (t) => {
  const w = world(t, { tasks: ["T1", "T2"] });
  const { maestra, f1 } = await start(w);
  const broken = { T1: { ...WORK.T1, "src/t1.test.mjs": 'import assert from "node:assert";\nassert.fail("quebrado");\n' } };
  await play(maestra, { files: broken, deliver: (task) => task === "T1" });
  const red = maestra.messages.filter((m) => m.mensagem.startsWith("CI VERMELHO"));
  assert.deepEqual(red.map((m) => m.fase), ["F1"], JSON.stringify(maestra.seen.at(-1)));

  // A F2 entrega com o ramo vermelho, e a entrega entra.
  await play(maestra, { files: broken });
  assert.deepEqual(joinedTasks(w), ["T1", "T2"]);
  assert.equal(maestra.merged, false);
  assert.ok(!maestra.messages.some((m) => m.fase === "F2" && m.mensagem.startsWith("CI VERMELHO")));

  repair(f1, "T1", { "src/t1.test.mjs": "export {};\n" });
  w.ok(f1.dir, "registrar-conferencia", "T1", "--verificacao", "verde", "--publicacao", "nao-se-aplica");
  await play(maestra);
  assert.ok(maestra.merged, JSON.stringify(maestra.seen.at(-1)));
});

test("duas mudanças de banco entram uma por vez", async (t) => {
  const w = world(t, { tasks: ["T3", "T4"] });
  const { maestra, f1, f2 } = await start(w);
  assert.deepEqual([opened(f1), opened(f2)], [["T3"], []]);
  assert.equal(f2.seen.at(-1).motivo, "ordem-do-banco", JSON.stringify(f2.seen.at(-1)));
  const before = [];
  const open = f2.open.bind(f2);
  f2.open = (x) => {
    before.push([x.task, [...maestra.published]]);
    open(x);
  };
  await play(maestra);
  assert.deepEqual(before, [["T4", ["T3"]]], "a segunda só abre com a primeira publicada");
  assert.deepEqual(maestra.published, ["T3", "T4"]);
  assert.ok(maestra.merged, JSON.stringify(maestra.seen.at(-1)));
});

test("publicação recusada tira a migration do ramo e a outra fase abre", async (t) => {
  const w = world(t, { tasks: ["T3", "T4"] });
  const { maestra, f1, f2 } = await start(w);
  maestra.refuse = ["T3"];
  assert.equal(f2.seen.at(-1).motivo, "ordem-do-banco");
  f1.deliver("T3");
  f1.run();
  // Junta, roda o CI, pede a publicação (recusada) e manda desfazer; a entrega do desfazimento entra.
  for (let i = 0; i < 3; i++) await maestra.run();
  assert.ok(maestra.messages.some((m) => m.fase === "F1" && m.mensagem.startsWith("undo-delivery T3")), JSON.stringify(maestra.seen.slice(-3)));
  assert.equal(existsSync(path.join(w.repo, Object.keys(WORK.T3)[0])), false);
  assert.deepEqual(maestra.published, []);
  // A recusada não toma a vez de volta: só uma migration abre, a da outra fase.
  assert.notEqual(f1.next().acao, "abrir", JSON.stringify(f1.seen.at(-1)));
  f2.run();
  assert.deepEqual(opened(f2), ["T4"], JSON.stringify(f2.seen.at(-1)));
});

test("publicação pendente que é publicada solta quem depende dela", async (t) => {
  const w = world(t, { tasks: ["T3", "T5"] });
  const maestra = new Maestra(w);
  await maestra.run();
  assert.deepEqual(maestra.conductors.map((c) => c.fase), ["F1"], "a fase que depende não abre");
  const f1 = w.conductor("F1");
  f1.run();
  f1.deliver("T3");
  f1.run();
  for (let i = 0, a = {}; a.acao !== "publicar"; i++) {
    assert.ok(i < 10, JSON.stringify(maestra.seen.slice(-3)));
    assert.ok(!maestra.conductors.some((c) => c.fase === "F2"), "juntada e pendente, a dependente ainda não abre");
    a = await maestra.step();
  }
  await play(maestra);
  assert.deepEqual(maestra.published, ["T3"]);
  assert.ok(maestra.merged, JSON.stringify(maestra.seen.at(-1)));
  assert.deepEqual(joinedTasks(w).filter((x) => x === "T5"), ["T5"]);
});

test("o mesmo plano fecha no modo antigo", (t) => {
  const w = world(t, { tasks: ["T1", "T2"], newMode: false });
  const c = w.conductor("F1");
  for (let i = 0; i < 8; i++) {
    const a = c.run();
    for (const child of c.children) if (!child.aviso) c.deliver(child.task);
    if (a.acao === "fechar-ciclo") break;
  }
  assert.equal(c.seen.at(-1).acao, "fechar-ciclo", JSON.stringify(c.seen.at(-1)));
  const marks = w.g("log", "--format=%s", "HEAD").split("\n");
  assert.ok(["T1", "T2"].every((id) => marks.includes(`Conducao: ${id} conferida`)));
});
