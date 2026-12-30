/**
 * regras.test.mjs — tabela das regras nomeadas da decisão do `proximo`
 * (VEGA-29 T6: abrir, trazer e arquivar; T7: perguntar, esperar, CI e
 * fechamento). Sem git e sem fs: o plano, o estado e a entrada são objetos
 * montados aqui. A ordem passa pelo `decidir`: trocar duas regras de lugar
 * muda a ação de um caso e o teste falha; e `decidir` não tem ramo próprio.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ORDEM_DAS_REGRAS, contextoDoProximo, decidir, lerAviso, nonce } from "../conducao.mjs";
import * as regras from "../regras.mjs";
import { regraAbrir, regraArquivar, regraTrazer, vagasDoTeto } from "../regras.mjs";

const CICLO = "TESTE-1-regras";
const HEAD = "d".repeat(40);
const BLOB = "b".repeat(40);

const acao = (tipo, alvo, tentativa, campos) => ({ acao: tipo, nonce: nonce(CICLO, alvo, tentativa, HEAD), ciclo: CICLO, head: HEAD, plano: BLOB, ...campos });
const base = { ciclo: CICLO, head: HEAD, planoBlob: BLOB, acao, nonce, lerAviso };

function task(id, extra = {}) {
  return { id, fase: "F1", deps: [], outputs: [`a/${id}.mjs`], estacao: "servidor", fechamento: false, publicacao: [], protegida: [], classe: "comum", prazoMin: 120, posMerge: false, ...extra };
}
function plano(tasks, largura = 2) {
  return { largura, fases: [{ id: "F1", modelo: "opus", tasks: tasks.map((t) => t.id) }], porId: new Map(tasks.map((t) => [t.id, t])) };
}
const nT = (t, n) => nonce(CICLO, t, n, HEAD);
const filha = (t, n, aviso, extra = {}) => ({ sessao: `s-${t}-${n}`, nonce: nT(t, n), tentativa: n, estado: "RUNNING", aviso, ...extra });
const ok = (t, n) => `${t}-OK 1234abcd ${nT(t, n)}`;
const falha = (t, n) => `${t}-FALHA verificacao-vermelha ${nT(t, n)}`;

// ── arquivar ────────────────────────────────────────────────────────────────

const ARQUIVAR = [
  { caso: "sem filhas", filhas: [], decididos: [], espera: null },
  { caso: "filha avisou e a tentativa foi decidida", filhas: [filha("T1", 1, ok("T1", 1))], decididos: [nT("T1", 1)], espera: "arquivar" },
  { caso: "aviso de FALHA decidido também arquiva", filhas: [filha("T1", 1, falha("T1", 1))], decididos: [nT("T1", 1)], espera: "arquivar" },
  { caso: "tentativa ainda não decidida", filhas: [filha("T1", 1, ok("T1", 1))], decididos: [], espera: null },
  { caso: "sem aviso", filhas: [filha("T1", 1, null)], decididos: [nT("T1", 1)], espera: null },
  { caso: "aviso de outro nonce", filhas: [filha("T1", 1, ok("T1", 2))], decididos: [nT("T1", 2)], espera: null },
  { caso: "já arquivada", filhas: [filha("T1", 1, ok("T1", 1), { estado: "ARCHIVED" })], decididos: [nT("T1", 1)], espera: null },
  { caso: "sem sessão", filhas: [filha("T1", 1, ok("T1", 1), { sessao: null })], decididos: [nT("T1", 1)], espera: null },
];

for (const c of ARQUIVAR)
  test(`regraArquivar — ${c.caso} ⇒ ${c.espera ?? "null"}`, () => {
    const r = regraArquivar({ ...base, filhas: c.filhas, decididos: new Set(c.decididos) });
    assert.equal(r?.acao ?? null, c.espera, JSON.stringify(r));
  });

test("regraArquivar — nonce sem HEAD, igual em HEADs diferentes; 2ª execução repetida pergunta", () => {
  const f = filha("T1", 1, ok("T1", 1));
  const r = regraArquivar({ ...base, filhas: [f], decididos: new Set([nT("T1", 1)]) });
  assert.equal(r.nonce, nonce(CICLO, `arquivar:${f.sessao}`, nT("T1", 1), ""));
  assert.deepEqual(
    { sessao: r.sessao, task: r.task, tentativa: r.tentativa, nonceTentativa: r.nonceTentativa, aviso: r.aviso },
    { sessao: f.sessao, task: "T1", tentativa: 1, nonceTentativa: nT("T1", 1), aviso: "OK" },
  );
  const outroHead = regraArquivar({ ...base, head: "e".repeat(40), filhas: [f], decididos: new Set([nT("T1", 1)]) });
  assert.equal(outroHead.nonce, r.nonce);

  const uma = regraArquivar({ ...base, filhas: [{ ...f, arquivamentos: [r.nonce] }], decididos: new Set([nT("T1", 1)]) });
  assert.equal(uma.acao, "arquivar");
  const duas = regraArquivar({ ...base, filhas: [{ ...f, arquivamentos: [r.nonce, r.nonce] }], decididos: new Set([nT("T1", 1)]) });
  assert.equal(duas.acao, "perguntar");
  assert.equal(duas.motivo, "falha-de-arquivamento");
  assert.equal(duas.vezes, 2);
});

// ── trazer ──────────────────────────────────────────────────────────────────

const T1 = task("T1", { publicacao: ["db push"] });
const T2 = task("T2");
const voo = (...ts) => ts.map(([t, n]) => ({ t, r: { tentativa: n, nonce: nT(t.id, n), ref: `refs/conducao/${CICLO}/${t.id}/${n}` } }));

const TRAZER = [
  { caso: "nada em voo", voo: [], filhas: [], espera: null },
  { caso: "em voo sem aviso", voo: voo([T1, 1]), filhas: [filha("T1", 1, null)], espera: null },
  { caso: "em voo com FALHA", voo: voo([T1, 1]), filhas: [filha("T1", 1, falha("T1", 1))], espera: null },
  { caso: "OK de outra tentativa", voo: voo([T1, 2]), filhas: [filha("T1", 1, ok("T1", 1))], espera: null },
  { caso: "marcador sem nonce", voo: [{ t: T1, r: { tentativa: 1, nonce: null } }], filhas: [filha("T1", 1, ok("T1", 1))], espera: null },
  { caso: "OK da tentativa em voo", voo: voo([T1, 1]), filhas: [filha("T1", 1, ok("T1", 1))], espera: "T1" },
  { caso: "a primeira OK na ordem das tasks", voo: voo([T1, 1], [T2, 1]), filhas: [filha("T2", 1, ok("T2", 1)), filha("T1", 1, ok("T1", 1))], espera: "T1" },
  { caso: "pula a sem aviso e traz a seguinte", voo: voo([T1, 1], [T2, 1]), filhas: [filha("T2", 1, ok("T2", 1))], espera: "T2" },
];

for (const c of TRAZER)
  test(`regraTrazer — ${c.caso} ⇒ ${c.espera ?? "null"}`, () => {
    const r = regraTrazer({ ...base, fase: { id: "F1" }, voo: c.voo, filhas: c.filhas });
    assert.equal(r ? `${r.acao}:${r.task}` : null, c.espera ? `trazer:${c.espera}` : null, JSON.stringify(r));
  });

test("regraTrazer — campos da ação: sha do aviso, sessão, ref e o sim para publicar", () => {
  const r = regraTrazer({ ...base, fase: { id: "F1" }, voo: voo([T1, 1]), filhas: [filha("T1", 1, ok("T1", 1))] });
  assert.equal(r.nonce, nonce(CICLO, "T1", 1, HEAD));
  assert.deepEqual(
    { fase: r.fase, tentativa: r.tentativa, nonceTentativa: r.nonceTentativa, sha: r.sha, sessao: r.sessao, ref: r.ref, publicacao: r.publicacao, simParaPublicar: r.simParaPublicar },
    { fase: "F1", tentativa: 1, nonceTentativa: nT("T1", 1), sha: "1234abcd", sessao: "s-T1-1", ref: `refs/conducao/${CICLO}/T1/1`, publicacao: ["db push"], simParaPublicar: true },
  );
});

// ── abrir ───────────────────────────────────────────────────────────────────

const abrirCtx = (over = {}) => {
  const ts = over.tasks ?? [task("T1"), task("T2")];
  const p = plano(ts, over.largura ?? 2);
  return {
    ...base,
    plano: p,
    fase: { id: "F1" },
    servidor: over.servidor ?? ts,
    vooAtivo: over.vooAtivo ?? [],
    reabrir: over.reabrir ?? new Map(),
    maxTent: over.maxTent ?? new Map(),
    filhas: over.filhas ?? [],
    tetoPonte: over.tetoPonte ?? null,
    tetoPadrao: 3,
    cobertaPelaFase: over.cobertaPelaFase ?? false,
    aprovacoes: over.aprovacoes ?? [],
    ultimaAutorizacao: { sha: "a".repeat(40), fase: "F1" },
  };
};
const vivas = (n) => Array.from({ length: n }, (_, i) => ({ sessao: `v${i}`, estado: "RUNNING" }));
const sensivel = task("T1", { classe: "sensivel", publicacao: ["db push"], simProprio: "publicacao-que-altera" });
// D18a (16/11/2026): publicação só de acréscimo sai coberta pelo sim do ciclo, sem perguntar.
const aditiva = task("T1", { classe: "sensivel", publicacao: ["db push"], simProprio: null });
const clinica = task("T1", { classe: "sensivel", protegida: ["apps/x/labs/a.tsx"], simProprio: "caminho-clinico" });

const ABRIR = [
  { caso: "nada pronto", over: { servidor: [] }, espera: null },
  { caso: "duas prontas, largura 2", over: {}, espera: "abrir:T1+T2" },
  { caso: "largura 1 abre só a primeira", over: { largura: 1 }, espera: "abrir:T1" },
  { caso: "teto da ponte cheio", over: { filhas: vivas(3) }, espera: null },
  { caso: "tetoPonte da entrada vence o padrão", over: { tetoPonte: 4, filhas: vivas(3) }, espera: "abrir:T1" },
  { caso: "filha arquivada não ocupa vaga", over: { filhas: vivas(3).map((f, i) => (i ? f : { ...f, estado: "ARCHIVED" })) }, espera: "abrir:T1" },
  { caso: "Outputs em comum com a em voo pula a task", over: { tasks: [task("T1", { outputs: ["x"] }), task("T2")], vooAtivo: [{ t: task("T9", { outputs: ["x"] }) }], largura: 3 }, espera: "abrir:T2" },
  { caso: "Outputs em comum entre prontas abre só a primeira", over: { tasks: [task("T1", { outputs: ["x"] }), task("T2", { outputs: ["x"] })] }, espera: "abrir:T1" },
  { caso: "sensível sem sim pergunta", over: { tasks: [sensivel] }, espera: "perguntar:task-sensivel" },
  { caso: "sensível coberta pela fase abre", over: { tasks: [sensivel], cobertaPelaFase: true }, espera: "abrir:T1" },
  { caso: "sensível aprovada pelo nonce da tentativa abre", over: { tasks: [sensivel], aprovacoes: [{ task: "T1", nonce: nT("T1", 1) }] }, espera: "abrir:T1" },
  { caso: "aprovação de outra tentativa vale (D18a: o sim é da task)", over: { tasks: [sensivel], aprovacoes: [{ task: "T1", nonce: nT("T1", 2) }] }, espera: "abrir:T1" },
  { caso: "aprovação de outra task não vale", over: { tasks: [sensivel], aprovacoes: [{ task: "T2", nonce: nT("T2", 1) }] }, espera: "perguntar:task-sensivel" },
  { caso: "publicação aditiva de fase herdada sai coberta pelo sim do ciclo", over: { tasks: [aditiva] }, espera: "abrir:T1" },
  { caso: "caminho clínico de fase herdada pergunta", over: { tasks: [clinica] }, espera: "perguntar:task-sensivel" },
];

test("regraAbrir — a coberta pelo sim do ciclo sai com cobertasPeloCiclo; a pergunta diz o porquê", () => {
  const r = regraAbrir(abrirCtx({ tasks: [aditiva], ultimaAutorizacao: { sha: "a".repeat(40), fase: "F0" } }));
  assert.deepEqual(r.cobertasPeloCiclo, { autorizacao: "a".repeat(40), tasks: ["T1"] });
  assert.equal(r.cobertasPelaFase, undefined);
  const p = regraAbrir(abrirCtx({ tasks: [clinica] }));
  assert.equal(p.porque, "caminho-clinico");
});

// Hotfix vega-task-sensivel-publicacao-sem-pergunta (28/11/2026, "nao precisava ter pedido"): com o
// caso `publicacao-que-altera-na-abertura` gravado pela herança, abrir a task que só publica alterando
// o existente não pergunta; o caminho clínico e a publicação de verdade seguem perguntando.
const casoDeAbertura = (id) => ({ caso: "publicacao-que-altera-na-abertura", ciclo: CICLO, fase: "F1", task: id });

test("regraAbrir — publicação que altera, com o caso de abertura gravado, abre sem pergunta e avisa em uma linha", () => {
  const antes = regraAbrir(abrirCtx({ tasks: [sensivel] }));
  assert.equal(`${antes.acao}:${antes.motivo}`, "perguntar:task-sensivel", "sem o caso gravado, a pergunta de antes");
  const r = regraAbrir({ ...abrirCtx({ tasks: [sensivel] }), consentimentos: [casoDeAbertura("T1")] });
  assert.equal(r.acao, "abrir", JSON.stringify(r));
  assert.equal(r.avisoOperador.length, 1);
  assert.match(r.avisoOperador[0], /^T1 abre sem pergunta pelo sim do ciclo: publica alterando o existente, e abrir não publica/);
  // Segunda tentativa: o aviso já foi dado.
  const r2 = regraAbrir({ ...abrirCtx({ tasks: [sensivel], maxTent: new Map([["T1", 1]]) }), consentimentos: [casoDeAbertura("T1")] });
  assert.equal(r2.acao, "abrir");
  assert.equal(r2.avisoOperador, undefined);
  // Caso de outro ciclo não vale.
  const outro = regraAbrir({ ...abrirCtx({ tasks: [sensivel] }), consentimentos: [{ ...casoDeAbertura("T1"), ciclo: "OUTRO-1" }] });
  assert.equal(outro.acao, "perguntar");
  // Caso gravado em outra fase não vale (a task mudou de fase depois do caso).
  const outraFase = regraAbrir({ ...abrirCtx({ tasks: [sensivel] }), consentimentos: [{ ...casoDeAbertura("T1"), fase: "F2" }] });
  assert.equal(outraFase.acao, "perguntar");
});

test("regraAbrir — caminho clínico segue perguntando mesmo com caso de abertura gravado para a task", () => {
  const r = regraAbrir({ ...abrirCtx({ tasks: [clinica] }), consentimentos: [casoDeAbertura("T1")] });
  assert.equal(`${r.acao}:${r.motivo}`, "perguntar:task-sensivel", JSON.stringify(r));
  assert.equal(r.porque, "caminho-clinico");
});

test("regraAbrir — a pergunta de caminho clínico não lista a task de publicação que altera já com o caso", () => {
  const t1 = task("T1", { classe: "sensivel", protegida: ["apps/x/labs/a.tsx"], simProprio: "caminho-clinico" });
  const t3 = task("T3", { classe: "sensivel", publicacao: ["db push"], simProprio: "publicacao-que-altera" });
  const p = regraAbrir({ ...abrirCtx({ tasks: [t1, t3], servidor: [t1] }), fase: { id: "F1", tasks: ["T1", "T3"] }, feita: () => false, consentimentos: [casoDeAbertura("T3")] });
  assert.deepEqual(p.tasks.map((x) => x.task), ["T1"]);
});

test("regraTrazer — o caso de abertura não cobre a publicação: a primeira do ciclo segue pedindo o sim", () => {
  const r = regraTrazer({ ...base, fase: { id: "F1" }, voo: voo([T1, 1]), filhas: [filha("T1", 1, ok("T1", 1))], consentimentos: [casoDeAbertura("T1")] });
  assert.equal(r.simParaPublicar, true);
});

test("regraFazerCondutora — publicação que altera com o caso de abertura faz sem pergunta; a publicação segue pedindo o sim", () => {
  const t = task("T1", { estacao: "condutora", classe: "condutora", publicacao: ["db push"], simProprio: "publicacao-que-altera" });
  const ctx = (consentimentos) => ({
    ...base,
    plano: plano([t]),
    fase: { id: "F1", tasks: ["T1"] },
    daCondutora: [t],
    cobertaPelaFase: false,
    aprovacoes: [],
    consentimentos,
    autorizadas: new Set(["F1"]),
    estado: { emVoo: new Map(), feitas: new Set() },
    tasks: [t],
    feita: () => false,
  });
  const antes = regras.regraFazerCondutora(ctx([]));
  assert.equal(antes?.motivo, "task-sensivel", JSON.stringify(antes));
  const r = regras.regraFazerCondutora(ctx([casoDeAbertura("T1")]));
  assert.equal(r?.acao, "fazer-condutora", JSON.stringify(r));
  assert.equal(r.simParaPublicar, true);
  assert.match(r.avisoOperador?.[0] ?? "", /^T1 abre sem pergunta/);
});

test("regraAbrir — task-sensivel uma vez por fase: a pergunta lista pelo nome todas as sensíveis pendentes, e o sim cobre todas", () => {
  const t1 = task("T1", { classe: "sensivel", protegida: ["apps/x/labs/a.tsx"], simProprio: "caminho-clinico" });
  const t2 = task("T2");
  const t3 = task("T3", { classe: "sensivel", publicacao: ["db push"], simProprio: "publicacao-que-altera" });
  const ctx = (aprovacoes) => ({ ...abrirCtx({ tasks: [t1, t2, t3], servidor: [t1, t2], aprovacoes }), fase: { id: "F1", tasks: ["T1", "T2", "T3"] }, feita: () => false });
  const p = regraAbrir(ctx([]));
  assert.equal(p.acao, "perguntar");
  assert.equal(p.motivo, "task-sensivel");
  assert.equal(p.task, "T1");
  assert.deepEqual(p.tasks.map((x) => [x.task, x.porque]), [["T1", "caminho-clinico"], ["T3", "publicacao-que-altera"]]);
  // O sim gravado para as tasks listadas abre a fase inteira sem nova pergunta.
  const aprovacoes = p.tasks.map((x) => ({ task: x.task, nonce: p.nonce }));
  assert.equal(regraAbrir(ctx(aprovacoes)).acao, "abrir");
  // Formato antigo (só a primeira aprovada): a seguinte ainda pergunta, só ela.
  const so1 = regraAbrir({ ...ctx([{ task: "T1", nonce: "x" }]), servidor: [t3] });
  assert.deepEqual(so1.tasks.map((x) => x.task), ["T3"]);
});

for (const c of ABRIR)
  test(`regraAbrir — ${c.caso} ⇒ ${c.espera ?? "null"}`, () => {
    const r = regraAbrir(abrirCtx(c.over));
    const got = r ? (r.acao === "abrir" ? `abrir:${r.tarefas.map((x) => x.task).join("+")}` : `${r.acao}:${r.motivo}`) : null;
    assert.equal(got, c.espera, JSON.stringify(r));
  });

test("regraAbrir — tentativa seguinte, falha anterior, aviso do reinício e cobertas pela fase", () => {
  const r = regraAbrir(
    abrirCtx({
      tasks: [sensivel],
      cobertaPelaFase: true,
      maxTent: new Map([["T1", 2]]),
      reabrir: new Map([["T1", { tentativa: 2, coberta: "sim", motivo: "reinicio-da-ponte" }]]),
    }),
  );
  assert.equal(r.acao, "abrir");
  assert.equal(r.nonce, nonce(CICLO, "T1", "3", HEAD));
  const [x] = r.tarefas;
  assert.deepEqual(
    { tentativa: x.tentativa, nonce: x.nonce, modelo: x.modelo, falhaAnterior: x.falhaAnterior },
    { tentativa: 3, nonce: nT("T1", 3), modelo: "opus", falhaAnterior: { tentativa: 2, coberta: "sim", motivo: "reinicio-da-ponte" } },
  );
  assert.deepEqual(r.avisoOperador, ["T1 tentativa 2 caiu no reinício da ponte; reaberta como 3, sem contar falha"]);
  assert.deepEqual(r.cobertasPelaFase, { autorizacao: "a".repeat(40), tasks: ["T1"] });
  assert.deepEqual(r.largura, { prontas: 1, ciclo: 2, teto: 3, vivas: 0, emVoo: 0, abertas: 1 });
});

// O modelo da filha: o tier da task mapeado pela declaração, senão o `**Modelo:**` da fase.
const TIERS = { mecanico: "m-leve", parecer: "m-medio", inherit: "inherit" };
const MODELO = [
  { caso: "tier mapeado", tier: "mecanico", espera: "m-leve", avisa: false },
  { caso: "outro tier mapeado", tier: "parecer", espera: "m-medio", avisa: false },
  { caso: "sem tier", tier: undefined, espera: "opus", avisa: false },
  { caso: "inherit", tier: "inherit", espera: "opus", avisa: false },
  { caso: "tier que a declaração não mapeia", tier: "critico", espera: "opus", avisa: true },
];
for (const c of MODELO)
  test(`regraAbrir — modelo da filha, ${c.caso} ⇒ ${c.espera}`, () => {
    const t = task("T1", c.tier ? { tier: c.tier } : {});
    const r = regraAbrir({ ...abrirCtx({ tasks: [t] }), tiers: TIERS });
    assert.equal(r.acao, "abrir");
    assert.equal(r.tarefas[0].modelo, c.espera);
    const aviso = (r.avisoOperador ?? []).filter((a) => a.includes("tier"));
    assert.deepEqual(aviso, c.avisa ? [`T1 declara o tier ${c.tier}, que a declaração não mapeia; abre com o modelo da fase`] : []);
  });

test("regraAbrir — sem `tiers` no contexto, toda filha nasce com o modelo da fase", () => {
  const r = regraAbrir(abrirCtx({ tasks: [task("T1", { tier: "mecanico" }), task("T2")] }));
  assert.deepEqual(r.tarefas.map((x) => x.modelo), ["opus", "opus"]);
});

test("modeloDaTask — tier mapeado para `inherit` ou vazio cai na fase", () => {
  assert.deepEqual(regras.modeloDaTask({ tier: "parecer" }, "f", { parecer: "inherit" }), { modelo: "f", semMapa: false });
  assert.deepEqual(regras.modeloDaTask({ tier: "parecer" }, "f", { parecer: " " }), { modelo: "f", semMapa: true });
  assert.deepEqual(regras.modeloDaTask({ tier: "parecer" }, null, {}), { modelo: null, semMapa: true });
});

test("vagasDoTeto — menor entre largura livre e teto livre, nunca negativo", () => {
  const v = (filhas, largura, emVoo, tetoPonte = null) => vagasDoTeto({ filhas, tetoPonte, tetoPadrao: 3, largura, vooAtivo: Array(emVoo).fill({}) }).vagas;
  assert.equal(v([], 2, 0), 2);
  assert.equal(v(vivas(2), 4, 0), 1);
  assert.equal(v([], 2, 2), 0);
  assert.equal(v(vivas(5), 2, 0), 0);
  assert.equal(v(vivas(5), 2, 0, 9), 2);
});

// ── a ordem, pelo decidir ───────────────────────────────────────────────────

function estado({ emVoo = [], decididos = [], maxTent = [], falhas = [] } = {}) {
  return {
    feitas: new Set(),
    recusadas: new Set(),
    emVoo: new Map(emVoo.map(([t, n]) => [t, { tentativa: n, nonce: nT(t, n), ref: `refs/conducao/${CICLO}/${t}/${n}`, abertaEm: null }])),
    falhas: new Map(falhas),
    falhasAmbiente: new Map(),
    maxTent: new Map(maxTent),
    trazidas: new Map(),
    decididos: new Set(decididos),
    revertidasSemFalha: new Map(),
  };
}
const decidirCom = (ts, est, filhas, largura = 3) =>
  decidir({
    ciclo: CICLO,
    head: HEAD,
    plano: plano(ts, largura),
    planoBlob: BLOB,
    planoHead: null,
    planoHeadBlob: null,
    diffPlano: null,
    autorizacoes: [{ tipo: "autorizada", sha: "a".repeat(40), fase: "F1", plano: BLOB, herdada: null }],
    estado: est,
    entrada: { filhas },
  });

const ORDEM = [
  {
    caso: "arquivar vem antes de trazer",
    tasks: [task("T1"), task("T2")],
    estado: estado({ emVoo: [["T2", 1]], decididos: [nT("T1", 1)], maxTent: [["T1", 1], ["T2", 1]] }),
    filhas: [filha("T1", 1, ok("T1", 1)), filha("T2", 1, ok("T2", 1))],
    espera: "arquivar",
  },
  {
    caso: "trazer vem antes da pergunta da vigia",
    tasks: [task("T1"), task("T2")],
    estado: estado({ emVoo: [["T1", 3], ["T2", 1]], maxTent: [["T1", 3], ["T2", 1]], falhas: [["T1", 2]] }),
    filhas: [filha("T1", 3, falha("T1", 3)), filha("T2", 1, ok("T2", 1))],
    espera: "trazer",
  },
  {
    caso: "trazer vem antes de abrir",
    tasks: [task("T1"), task("T2")],
    estado: estado({ emVoo: [["T1", 1]], maxTent: [["T1", 1]] }),
    filhas: [filha("T1", 1, ok("T1", 1))],
    espera: "trazer",
  },
  {
    caso: "a pergunta da vigia vem antes de abrir",
    tasks: [task("T1"), task("T2")],
    estado: estado({ emVoo: [["T1", 3]], maxTent: [["T1", 3]], falhas: [["T1", 2]] }),
    filhas: [filha("T1", 3, falha("T1", 3))],
    espera: "perguntar",
  },
  {
    caso: "sem aviso, abre a pronta ao lado da em voo",
    tasks: [task("T1"), task("T2")],
    estado: estado({ emVoo: [["T1", 1]], maxTent: [["T1", 1]] }),
    filhas: [filha("T1", 1, null)],
    espera: "abrir",
  },
];

for (const c of ORDEM)
  test(`ordem — ${c.caso}`, () => {
    const r = decidirCom(c.tasks, c.estado, c.filhas);
    assert.equal(r.acao, c.espera, JSON.stringify(r));
  });

// ── perguntar, esperar, CI e fechamento (T7), pelo contexto do `proximo` ─────

const AUT = (fase, extra = {}) => ({ tipo: "autorizada", sha: "a".repeat(40), fase, plano: BLOB, herdada: null, ...extra });
function planoDe(fases, largura = 3) {
  const ts = fases.flatMap(([id, tasks]) => tasks.map((t) => ({ ...t, fase: id })));
  return { largura, fases: fases.map(([id, tasks]) => ({ id, modelo: "opus", tasks: tasks.map((t) => t.id) })), porId: new Map(ts.map((t) => [t.id, t])) };
}
function est(e = {}) {
  const tent = ([t, n, extra = {}]) => [t, { tentativa: n, nonce: nT(t, n), ref: `refs/conducao/${CICLO}/${t}/${n}`, abertaEm: null, ...extra }];
  return {
    feitas: new Set(e.feitas ?? []),
    recusadas: new Set(e.recusadas ?? []),
    emVoo: new Map((e.emVoo ?? []).map(tent)),
    falhas: new Map(e.falhas ?? []),
    falhasAmbiente: new Map(e.falhasAmbiente ?? []),
    maxTent: new Map(e.maxTent ?? []),
    trazidas: new Map((e.trazidas ?? []).map(tent)),
    decididos: new Set(),
    revertidasSemFalha: new Map(),
  };
}
/** Contexto do `proximo`; `fasesHead` monta o plano do HEAD (blob outro); `cicloSim` dá o sim do ciclo sobre o plano. */
function ctxDe({ fases, fasesHead = null, cicloSim = false, autorizacoes = [AUT("F1")], estado: e = {}, entrada = {}, encerradas = [], replanos = null, ciDevido = null }) {
  const p = planoDe(fases);
  const planoHead = fasesHead ? planoDe(fasesHead) : cicloSim ? p : null;
  return contextoDoProximo(
    {
      ciclo: CICLO,
      head: HEAD,
      plano: p,
      planoBlob: BLOB,
      planoHead,
      planoHeadBlob: fasesHead ? "c".repeat(40) : cicloSim ? BLOB : null,
      diffPlano: null,
      autorizacoes,
      estado: est(e),
      entrada,
      encerradas: new Set(encerradas),
      replanos,
      ciDevido,
      autorizacaoDoCiclo: cicloSim ? { sha: "e".repeat(40), plano: p } : null,
    },
    acao,
  );
}
const forma = (r) => (r ? (r.motivo ? `${r.acao}:${r.motivo}` : r.acao) : null);

const FECH = task("T9", { fechamento: true });
const CI_VERDE = { sha: HEAD, veredito: "verde", run: 1 };
const CI_VERMELHO = { sha: HEAD, veredito: "vermelho", run: 1 };
const DUAS_FASES = [["F1", [task("T1"), FECH]], ["F2", [task("T2")]]];
const F1_FECHADA = { feitas: ["T1", "T9"] };

const TABELA = {
  regraFaseForaDoPlano: [
    { caso: "autorização de fase que o plano não tem", ctx: { fases: [["F1", [task("T1")]]], autorizacoes: [AUT("F9")] }, espera: "perguntar:fase-autorizada-fora-do-plano" },
    { caso: "fase do plano autorizada", ctx: { fases: [["F1", [task("T1")]]] }, espera: null },
  ],
  regraFecharCiclo: [
    { caso: "task pendente", ctx: { fases: [["F1", [task("T1")]]] }, espera: null },
    { caso: "tudo feito, CI ausente", ctx: { fases: [["F1", [task("T1")]]], estado: { feitas: ["T1"] } }, espera: "esperar:ci-pendente" },
    { caso: "tudo feito, CI de outro sha", ctx: { fases: [["F1", [task("T1")]]], estado: { feitas: ["T1"] }, entrada: { ci: { sha: "f".repeat(40), veredito: "verde" } } }, espera: "esperar:ci-pendente" },
    { caso: "tudo feito, CI vermelho", ctx: { fases: [["F1", [task("T1")]]], estado: { feitas: ["T1"] }, entrada: { ci: CI_VERMELHO } }, espera: "perguntar:ci-vermelho" },
    { caso: "tudo feito, CI verde", ctx: { fases: [["F1", [task("T1")]]], estado: { feitas: ["T1"] }, entrada: { ci: CI_VERDE } }, espera: "fechar-ciclo" },
    { caso: "proposta mesclada", ctx: { fases: [["F1", [task("T1")]]], estado: { feitas: ["T1"] }, entrada: { ci: CI_VERDE, proposta: { state: "MERGED" } } }, espera: "esperar:mesclado" },
    { caso: "ciclo encerrado", ctx: { fases: [["F1", [task("T1")]]], estado: { feitas: ["T1"] }, encerradas: ["ciclo"] }, espera: "esperar:fechamento-em-sessao-limpa" },
    { caso: "última fase reaberta sem fechamento novo", ctx: { fases: [["F1", [FECH, task("T1")]]], estado: { feitas: ["T9", "T1"] }, autorizacoes: [AUT("F1"), AUT("F1")] }, espera: "perguntar:fase-reaberta-sem-fechamento" },
    { caso: "última fase reaberta por task nascida no plano do HEAD", ctx: { fases: [["F1", [FECH]]], fasesHead: [["F1", [FECH, task("T5", { fechamento: true })]]], estado: { feitas: ["T9"] } }, espera: "perguntar:plano-mudou" },
  ],
  regraEncerrarSessao: [
    { caso: "fase anterior fechada, CI ausente", ctx: { fases: DUAS_FASES, estado: F1_FECHADA }, espera: "esperar:ci-pendente" },
    { caso: "fase anterior fechada, CI vermelho com rodada", ctx: { fases: DUAS_FASES, estado: F1_FECHADA, entrada: { ci: CI_VERMELHO } }, espera: "encerrar-sessao" },
    { caso: "fase anterior fechada, CI vermelho sem id de rodada", ctx: { fases: DUAS_FASES, estado: F1_FECHADA, entrada: { ci: { sha: HEAD, veredito: "vermelho" } } }, espera: "perguntar:ci-vermelho" },
    { caso: "fase anterior fechada, CI verde", ctx: { fases: DUAS_FASES, estado: F1_FECHADA, entrada: { ci: CI_VERDE } }, espera: "encerrar-sessao" },
    { caso: "fase anterior já encerrada", ctx: { fases: DUAS_FASES, estado: F1_FECHADA, encerradas: ["F1"] }, espera: null },
    { caso: "fase em curso autorizada", ctx: { fases: DUAS_FASES }, espera: null },
  ],
  regraAutorizarFase: [
    { caso: "fase nova sem sim", ctx: { fases: DUAS_FASES, estado: F1_FECHADA, encerradas: ["F1"] }, espera: "perguntar:autorizar-ciclo" },
    { caso: "fase nova sob o sim do ciclo", ctx: { fases: DUAS_FASES, estado: F1_FECHADA, encerradas: ["F1"], cicloSim: true }, espera: "herdar-autorizacao" },
    { caso: "fase em curso autorizada", ctx: { fases: DUAS_FASES }, espera: null },
  ],
  regraReplano: [
    { caso: "plano do HEAD igual", ctx: { fases: [["F1", [task("T1")]]] }, espera: null },
    { caso: "task nova no meio da fase, sem commit de re-plano", ctx: { fases: [["F1", [task("T1")]]], fasesHead: [["F1", [task("T1"), task("T3")]]] }, espera: "perguntar:plano-mudou" },
    {
      caso: "task nova no meio da fase, commitada sem ruling, herda pela pré-autorização (ruling de 23/11/2026)",
      ctx: { fases: [["F1", [task("T1")]]], fasesHead: [["F1", [task("T1"), task("T3")]]], replanos: [{ sha: "1".repeat(40), subject: "re-plano à mão", motivo: null, pergunta: null }] },
      espera: "herdar-autorizacao",
    },
    {
      caso: "re-plano que cita a pergunta respondida (Replano-Pergunta) reautoriza pela resposta, sem segunda pergunta",
      ctx: {
        fases: [["F1", [task("T1")]]],
        fasesHead: [["F1", [task("T1"), task("T3", { classe: "sensivel", protegida: ["apps/x/labs/a.tsx"], simProprio: "caminho-clinico" })]]],
        replanos: [{ sha: "1".repeat(40), subject: "re-plano à mão", motivo: null, pergunta: "p-0123456789abcdef" }],
      },
      espera: "autorizar-pela-resposta",
    },
    {
      caso: "re-plano pela resposta que mexe em task de outra fase herda pela pré-autorização (ruling de 23/11/2026)",
      ctx: {
        fases: [["F1", [task("T1")]], ["F2", [task("T2", { fase: "F2" })]]],
        fasesHead: [["F1", [task("T1"), task("T3")]], ["F2", [task("T2", { fase: "F2" }), task("T4", { fase: "F2" })]]],
        replanos: [{ sha: "1".repeat(40), subject: "re-plano à mão", motivo: null, pergunta: "p-0123456789abcdef" }],
      },
      espera: "herdar-autorizacao",
    },
    {
      caso: "re-plano pela resposta que traz task de outra fase para esta herda pela pré-autorização (ruling de 23/11/2026)",
      ctx: {
        fases: [["F1", [task("T1")]], ["F2", [task("T2")]]],
        fasesHead: [["F1", [task("T1"), task("T2")]], ["F2", []]],
        replanos: [{ sha: "1".repeat(40), subject: "re-plano à mão", motivo: null, pergunta: "p-0123456789abcdef" }],
      },
      espera: "herdar-autorizacao",
    },
    {
      caso: "re-plano com dois commits que citam perguntas diferentes herda pela pré-autorização (ruling de 23/11/2026)",
      ctx: {
        fases: [["F1", [task("T1")]]],
        fasesHead: [["F1", [task("T1"), task("T3")]]],
        replanos: [
          { sha: "1".repeat(40), subject: "a", motivo: null, pergunta: "p-0123456789abcdef" },
          { sha: "2".repeat(40), subject: "b", motivo: null, pergunta: null },
        ],
      },
      espera: "herdar-autorizacao",
    },
    {
      caso: "re-plano de ruling sem mudar classe herda",
      ctx: { fases: [["F1", [task("T1")]]], fasesHead: [["F1", [task("T1"), task("T3")]]], replanos: [{ sha: "1".repeat(40), subject: `${CICLO}-F1/D-TESTE1-2 — re-plano de T3: tarefa nova` }] },
      espera: "herdar-autorizacao",
    },
    { caso: "blob outro com o plano parseado igual", ctx: { fases: [["F1", [task("T1")]]], fasesHead: [["F1", [task("T1")]]] }, espera: null },
  ],
  regraReabertaSemFechamento: [
    { caso: "reautorizada com o fechamento velho feito", ctx: { fases: [["F1", [FECH, task("T1")]]], estado: { feitas: ["T9"] }, autorizacoes: [AUT("F1"), AUT("F1")] }, espera: "perguntar:fase-reaberta-sem-fechamento" },
    { caso: "autorizada uma vez", ctx: { fases: [["F1", [FECH, task("T1")]]], estado: { feitas: ["T9"] } }, espera: null },
  ],
  regraOrdemDoBanco: [
    { caso: "sem o recurso do banco (ciclo do modo antigo)", ctx: { fases: [["F1", [task("T1")]]] }, espera: null },
  ],
  regraBancoSemPublicacao: [
    { caso: "sem o recurso do banco (ciclo do modo antigo)", ctx: { fases: [["F1", [task("T1")]]] }, espera: null },
  ],
  regraCiDevido: [
    { caso: "sem CI devido", ctx: { fases: [["F1", [task("T1")]]] }, espera: null },
  ],
  regraPublicacaoRecusada: [
    { caso: "publicação recusada", ctx: { fases: [["F1", [task("T1")]]], estado: { recusadas: ["T1"] } }, espera: "parar:publicacao-recusada" },
    { caso: "nada recusado", ctx: { fases: [["F1", [task("T1")]]] }, espera: null },
  ],
  regraTrazidaSemConferencia: [
    { caso: "trazida sem conferência", ctx: { fases: [["F1", [task("T1")]]], estado: { trazidas: [["T1", 1]] } }, espera: "perguntar:trazida-sem-conferencia" },
    { caso: "nada trazido", ctx: { fases: [["F1", [task("T1")]]] }, espera: null },
  ],
  regraVigia: [
    { caso: "em voo, filha viva sem aviso", ctx: { fases: [["F1", [task("T1")]]], estado: { emVoo: [["T1", 1]] }, entrada: { filhas: [filha("T1", 1, null)] } }, espera: null },
    { caso: "marcador sem nonce", ctx: { fases: [["F1", [task("T1")]]], estado: { emVoo: [["T1", 1, { nonce: null }]] } }, espera: "perguntar:marcador-invalido" },
    { caso: "tentativa sem filha", ctx: { fases: [["F1", [task("T1")]]], estado: { emVoo: [["T1", 1]] } }, espera: "perguntar:tentativa-sem-filha" },
    { caso: "filha arquivada sem aviso", ctx: { fases: [["F1", [task("T1")]]], estado: { emVoo: [["T1", 1]] }, entrada: { filhas: [filha("T1", 1, null, { estado: "ARCHIVED" })] } }, espera: "perguntar:filha-sumiu" },
    { caso: "pergunta da filha", ctx: { fases: [["F1", [task("T1")]]], estado: { emVoo: [["T1", 1]] }, entrada: { filhas: [filha("T1", 1, `T1-FALHA pergunta ${nT("T1", 1)}`)] } }, espera: "perguntar:pergunta-da-filha" },
    { caso: "primeira falha reabre", ctx: { fases: [["F1", [task("T1")]]], estado: { emVoo: [["T1", 1]] }, entrada: { filhas: [filha("T1", 1, falha("T1", 1))] } }, espera: null },
    { caso: "segunda falha reabre a tentativa 3 (D-VEGA40-5)", ctx: { fases: [["F1", [task("T1")]]], estado: { emVoo: [["T1", 2]], falhas: [["T1", 1]] }, entrada: { filhas: [filha("T1", 2, falha("T1", 2))] } }, espera: null },
    { caso: "terceira falha pergunta", ctx: { fases: [["F1", [task("T1")]]], estado: { emVoo: [["T1", 3]], falhas: [["T1", 2]] }, entrada: { filhas: [filha("T1", 3, falha("T1", 3))] } }, espera: "perguntar:terceira-falha" },
    { caso: "prazo vencido", ctx: { fases: [["F1", [task("T1", { prazoMin: 1 })]]], estado: { emVoo: [["T1", 1, { abertaEm: 0 }]] }, entrada: { filhas: [filha("T1", 1, null)] } }, agora: 3600, espera: "perguntar:prazo-vencido" },
    { caso: "2 falhas fora de voo não param no teto: a tentativa 3 abre", ctx: { fases: [["F1", [task("T1")]]], estado: { falhas: [["T1", 2]], maxTent: [["T1", 2]] } }, espera: null },
    { caso: "teto de falhas", ctx: { fases: [["F1", [task("T1")]]], estado: { falhas: [["T1", 3]], maxTent: [["T1", 3]] } }, espera: "perguntar:teto-de-falhas" },
    { caso: "teto de falhas de ambiente", ctx: { fases: [["F1", [task("T1")]]], estado: { falhasAmbiente: [["T1", 99]] } }, espera: "perguntar:teto-de-falhas-ambiente" },
  ],
  regraFazerCondutora: [
    { caso: "task da condutora", ctx: { fases: [["F1", [task("T1", { estacao: "condutora" })]]] }, espera: "fazer-condutora" },
    { caso: "task da condutora sensível sem sim", ctx: { fases: [["F1", [task("T1", { estacao: "condutora", publicacao: ["db push"], simProprio: "publicacao-que-altera" })]]], autorizacoes: [AUT("F0"), AUT("F1", { herdada: "a".repeat(40) })] }, espera: "perguntar:task-sensivel" },
    { caso: "task da condutora que só acrescenta, em fase herdada", ctx: { fases: [["F1", [task("T1", { estacao: "condutora", publicacao: ["db push"], simProprio: null })]]], autorizacoes: [AUT("F0"), AUT("F1", { herdada: "a".repeat(40) })] }, espera: "fazer-condutora" },
    { caso: "só task de servidor", ctx: { fases: [["F1", [task("T1")]]] }, espera: null },
  ],
  regraEsperar: [
    { caso: "filha em voo", ctx: { fases: [["F1", [task("T1")]]], estado: { emVoo: [["T1", 1]] }, entrada: { filhas: [filha("T1", 1, null)] } }, espera: "esperar:filhas-em-voo" },
    { caso: "pronta sem vaga no teto", ctx: { fases: [["F1", [task("T1")]]], entrada: { filhas: vivas(3) } }, espera: "esperar:sem-vaga" },
    { caso: "nada em voo nem pronto", ctx: { fases: [["F1", [task("T1", { estacao: "workstation" })]]] }, espera: null },
  ],
  regraWorkstation: [
    { caso: "task de workstation pronta", ctx: { fases: [["F1", [task("T1", { estacao: "workstation" })]]] }, espera: "parar:workstation" },
    { caso: "só task de servidor", ctx: { fases: [["F1", [task("T1")]]] }, espera: null },
  ],
  regraFecharFase: [
    { caso: "só o fechamento resta", ctx: { fases: [["F1", [task("T1"), FECH]]], estado: { feitas: ["T1"] } }, espera: "fechar-fase" },
    { caso: "task comum pendente", ctx: { fases: [["F1", [task("T1"), FECH]]] }, espera: null },
  ],
  // A ordem da troca (VEGA-37 T16): os casos com passagem estão em passagem-ordem.test.mjs.
  regraPassagem: [{ caso: "sem passagem no resumo", ctx: { fases: [["F1", [task("T1")]]] }, espera: null }],
  regraPassarNaFronteira: [{ caso: "sem passagem no resumo", ctx: { fases: [["F1", [task("T1")]]] }, espera: null }],
  regraSemSaida: [{ caso: "dependência que nunca fica pronta", ctx: { fases: [["F1", [task("T1", { deps: ["T0"] })]]] }, espera: "perguntar:sem-saida" }],
};

for (const [nome, casos] of Object.entries(TABELA))
  for (const c of casos)
    test(`${nome} — ${c.caso} ⇒ ${c.espera ?? "null"}`, () => {
      const ctx = ctxDe(c.ctx);
      if (c.agora !== undefined) ctx.agora = c.agora;
      const r = regras[nome](ctx);
      assert.equal(forma(r), c.espera, JSON.stringify(r));
    });

test("regraVigia — a falha avisada e a queda no reinício preenchem `reabrir`, que o abrir leva na frente", () => {
  const ctx = ctxDe({ fases: [["F1", [task("T1"), task("T2")]]], estado: { emVoo: [["T1", 1], ["T2", 1, { abertaEm: 10 }]], maxTent: [["T1", 1], ["T2", 1]] }, entrada: { filhas: [filha("T1", 1, falha("T1", 1))] } });
  ctx.reinicioEm = 20;
  assert.equal(regras.regraVigia(ctx), null);
  assert.deepEqual(Object.fromEntries(ctx.reabrir), {
    T1: { tentativa: 1, coberta: "nao", motivo: "falha-avisada" },
    T2: { tentativa: 1, coberta: "sim", motivo: "reinicio-da-ponte" },
  });
  const r = regraAbrir(ctx);
  assert.deepEqual(r.tarefas.map((x) => [x.task, x.tentativa]), [["T1", 2], ["T2", 2]]);
});

test("a tabela cobre toda regra, e a ordem do decidir é a lista inteira, com sem-saida por último", () => {
  const exportadas = Object.keys(regras).filter((n) => n.startsWith("regra"));
  const comTabela = new Set([...Object.keys(TABELA), "regraArquivar", "regraTrazer", "regraAbrir"]);
  assert.deepEqual(exportadas.filter((n) => !comTabela.has(n)), [], "regra sem caso na tabela");
  assert.deepEqual([...ORDEM_DAS_REGRAS.map((f) => f.name)].sort(), [...exportadas].sort(), "regra fora da ordem, ou nome repetido");
  assert.equal(new Set(ORDEM_DAS_REGRAS).size, ORDEM_DAS_REGRAS.length);
  assert.equal(ORDEM_DAS_REGRAS.at(-1), regras.regraSemSaida);
});

test("decidir não tem ramo próprio: o corpo é a fábrica de ações e o laço sobre a ordem", () => {
  const src = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "conducao.mjs"), "utf8");
  const ini = src.indexOf("export function decidir(");
  assert.ok(ini >= 0, "decidir não encontrada");
  const corpo = src.slice(ini, src.indexOf("\n}\n", ini));
  assert.deepEqual(corpo.match(/\bif\b|\?\s|\bswitch\b|&&|\|\|/g), ["if"], corpo);
  assert.match(corpo, /for \(const regra of ORDEM_DAS_REGRAS\)/);
});

// ── a pergunta da troca de modelo na ação de abrir (VEGA-40 T22, D-VEGA40-14) ────────────────────

test("regraAbrir — a pergunta da troca de modelo que a regra devolve sobe na ação, uma por classe, com as coordenadas", () => {
  const ESC = ["low", "medium", "high"];
  const mapa = { mecanico: { model: "h", effort: ESC }, parecer: { model: "sonnet", effort: ESC }, critico: { model: "opus", effort: ESC } };
  const pergunta = {
    classe: "C5", host: "claude", modelo: "sonnet", esforco: "high",
    coordenadas: { estrago: "desfaz_no_git/ramo_do_ciclo", etapa: "execucao/task", quem_decide: "engenharia/operador_da_sessao", o_que_toca: "harness" },
    numero: { medidas: 4, falhas_na_primeira: 4, falhou_em: "C-1/T9" },
    texto: "A classe C5 falhou na primeira tentativa no topo do esforço (high) de sonnet no host claude: 4 falha(s) em 4 task(s) medida(s) com esse modelo. Trocar o modelo da classe?",
  };
  const despacho = (comPergunta) => ({
    hostDaConducao: "claude",
    especies: { o_que_toca: { harness: ["C5"] } },
    tipoPorClasse: { C5: "mecanico" },
    escadaDoHost: () => mapa,
    calibracao: () => ({ esforco: "high", motivo: "calibrado", ...(comPergunta ? { pergunta } : {}) }),
  });
  const coord = (t) => ({ ...t, coordenadas: { estrago: ["", "desfaz_no_git", "ramo_do_ciclo"], etapa: ["", "execucao", "task"], quem_decide: ["", "engenharia", "operador_da_sessao"], o_que_toca: ["", "harness", "C5"] } });
  const ts = [coord(task("T1")), coord(task("T2"))];

  const com = regraAbrir({ ...abrirCtx({ tasks: ts }), despacho: despacho(true) });
  assert.equal(com.acao, "abrir", "a task abre mesmo assim (o estrago volta no git)");
  assert.equal(com.perguntasDeModelo.length, 1, "uma por classe × host × modelo, não por task");
  const [p] = com.perguntasDeModelo;
  assert.equal(p.tipo, "troca-de-modelo");
  assert.deepEqual(p.coordenadas, pergunta.coordenadas);
  assert.equal(p.texto, pergunta.texto);
  assert.ok(com.tarefas.every((x) => x.perguntaDeModelo?.classe === "C5"));
  assert.ok(com.avisoOperador.some((a) => a.includes("Trocar o modelo da classe?") && a.includes("troca-de-modelo")));

  const sem = regraAbrir({ ...abrirCtx({ tasks: ts }), despacho: despacho(false) });
  assert.equal(sem.perguntasDeModelo, undefined, "sem pergunta da regra, a ação não leva nenhuma");
  assert.ok(sem.tarefas.every((x) => x.perguntaDeModelo === undefined));
});

test("antes de dormir compacta quando a espera passa do tempo de vida do cache", () => {
  const { antesDeDormir, ttlDoCacheMin } = regras;
  assert.equal(ttlDoCacheMin({ FORCE_PROMPT_CACHING_5M: "1" }), 5, "com a flag, o cache vive 5 min");
  assert.equal(ttlDoCacheMin({}), 60, "sem a flag, 60 min");
  assert.equal(antesDeDormir({ esperaPrevistaMin: 20, ttlMin: 5 }), "compactar", "espera acima do tempo de vida");
  assert.equal(antesDeDormir({ esperaPrevistaMin: 4, ttlMin: 5 }), "seguir", "espera abaixo");
  assert.equal(antesDeDormir({ esperaPrevistaMin: 5, ttlMin: 5 }), "seguir", "na borda o cache ainda vale");
  assert.equal(antesDeDormir({ esperaPrevistaMin: 20, ttlMin: 60 }), "seguir", "com 60 min a mesma espera segue");
  assert.equal(antesDeDormir({ esperaPrevistaMin: Number.NaN, ttlMin: 5 }), "seguir", "sem espera medida, segue");
});

// ── a fase seguinte não espera o CI (VEGA-44 T43, D-VEGA44-20) ───────────────

const ANTES = "a1".repeat(20);
const DEVIDO = (extra = {}) => ({ fase: "F1", sha: ANTES, run: "11", vermelho: false, consertos: [], validos: [ANTES, HEAD], ramo: "ciclo-teste", aEmpurrar: false, semCarimbo: null, ...extra });
const RODANDO = { sha: HEAD, veredito: "rodando", run: 11 };
const lido = (veredito, run = 11, sha = ANTES) => ({ sha, veredito, run });
const TRES_FASES = [["F1", [task("T1"), FECH]], ["F2", [task("T2"), task("T8", { fechamento: true })]], ["F3", [task("T3")]]];
const NA_F2 = { fases: DUAS_FASES, estado: F1_FECHADA, encerradas: ["F1"], autorizacoes: [AUT("F1"), AUT("F2")] };
const decidirNa = (over) => {
  const fases = over.fases ?? DUAS_FASES;
  return decidir({
    ciclo: CICLO,
    head: HEAD,
    plano: planoDe(fases),
    planoBlob: BLOB,
    planoHead: null,
    planoHeadBlob: null,
    diffPlano: null,
    autorizacoes: over.autorizacoes ?? [AUT("F1"), AUT("F2")],
    estado: est(over.estado ?? F1_FECHADA),
    entrada: over.entrada ?? {},
    encerradas: new Set(over.encerradas ?? ["F1"]),
    ciDevido: over.ciDevido ?? null,
  });
};

test("CI rodando não segura a fase seguinte", () => {
  const r = regras.regraEncerrarSessao(ctxDe({ fases: DUAS_FASES, estado: F1_FECHADA, entrada: { ci: RODANDO } }));
  assert.equal(r.acao, "encerrar-sessao", JSON.stringify(r));
  assert.deepEqual(r.ciDevido, { fase: "F1", sha: HEAD, run: "11", estado: "rodando" });
  assert.equal(r.argumentos, `--ci-devido ${HEAD}:11`);
  assert.equal(r.nonce, nonce(CICLO, "encerrar:F1:devido", 0, HEAD));
  const f2 = decidirNa({ ciDevido: DEVIDO(), entrada: { ciDevido: lido("rodando") } });
  assert.equal(f2.acao, "abrir", JSON.stringify(f2));
});

test("sem rodada para o commit a fase não começa", () => {
  const casos = [
    [undefined, "ausente"],
    [{ sha: "f".repeat(40), veredito: "rodando", run: 11 }, "de-outro-commit"],
    [{ sha: HEAD, veredito: "sem-run" }, "sem-run"],
    [{ sha: HEAD, veredito: "cancelado", run: 11 }, "cancelado"],
    [{ sha: HEAD, veredito: "rodando" }, "ausente"],
  ];
  for (const [ci, motivo] of casos) {
    const r = regras.regraEncerrarSessao(ctxDe({ fases: DUAS_FASES, estado: F1_FECHADA, entrada: { ci } }));
    assert.equal(forma(r), "esperar:ci-pendente", JSON.stringify(ci));
    assert.equal(r.ciMotivo, motivo, JSON.stringify(ci));
  }
});

test("CI vermelho vira a primeira tarefa sem perguntar", () => {
  const r = decidirNa({ ciDevido: DEVIDO(), entrada: { ciDevido: lido("vermelho") } });
  assert.equal(r.acao, "consertar-ci", JSON.stringify(r));
  assert.deepEqual([r.fase, r.faseDevedora, r.run], ["F2", "F1", "11"]);
  // Vermelho gravado na marca vale sem leitura; o já consertado não volta.
  assert.equal(decidirNa({ ciDevido: DEVIDO({ vermelho: true }) }).acao, "consertar-ci");
  assert.equal(decidirNa({ ciDevido: DEVIDO({ consertos: ["11"] }), entrada: { ciDevido: lido("vermelho") } }).acao, "abrir");
});

test("a segunda fase à frente espera", () => {
  const base = { fases: TRES_FASES, estado: { feitas: ["T1", "T9", "T2", "T8"] }, encerradas: ["F1"], autorizacoes: [AUT("F1"), AUT("F2")], ciDevido: DEVIDO({ validos: [ANTES] }) };
  const r = regras.regraEncerrarSessao(ctxDe({ ...base, entrada: { ci: RODANDO, ciDevido: lido("rodando") } }));
  assert.equal(forma(r), "esperar:ci-pendente", JSON.stringify(r));
  assert.equal(r.ciMotivo, "fase-anterior-sem-verde");
  const pago = regras.regraEncerrarSessao(ctxDe({ ...base, entrada: { ci: RODANDO, ciDevido: lido("verde") } }));
  assert.equal(pago.acao, "encerrar-sessao", JSON.stringify(pago));
});

test("fechar o ciclo com CI pendente continua esperando", () => {
  for (const ci of [undefined, RODANDO, { sha: HEAD, veredito: "sem-run" }]) {
    const r = regras.regraFecharCiclo(ctxDe({ fases: [["F1", [task("T1")]]], estado: { feitas: ["T1"] }, entrada: { ci } }));
    assert.equal(forma(r), "esperar:ci-pendente", JSON.stringify(ci));
  }
});

test("a herdeira lê o CI devido da fase anterior", () => {
  const r = decidirNa({ ciDevido: DEVIDO() });
  assert.equal(r.acao, "abrir", JSON.stringify(r));
  assert.deepEqual(r.ciDevido, { fase: "F1", sha: ANTES, run: "11", estado: "pendente" });
  assert.equal(decidirNa({ ciDevido: DEVIDO(), entrada: { ciDevido: lido("verde") } }).ciDevido, undefined);
});

test("rodada cancelada passa a dívida para a nova", () => {
  const entrada = { ciDevido: lido("cancelado"), ci: { sha: HEAD, veredito: "rodando", run: 12 } };
  const r = decidirNa({ ciDevido: DEVIDO(), entrada });
  assert.deepEqual(r.ciDevido, { fase: "F1", sha: HEAD, run: "12", estado: "rodando" });
  const paga = decidirNa({ ciDevido: DEVIDO(), entrada: { ciDevido: lido("cancelado"), ci: { sha: HEAD, veredito: "verde", run: 12 } } });
  assert.equal(paga.ciDevido, undefined);
});

test("task que publica espera o CI devido ficar verde", () => {
  const fases = [["F1", [task("T1"), FECH]], ["F2", [task("T2", { publicacao: ["db push"] })]]];
  const r = decidirNa({ fases, ciDevido: DEVIDO(), entrada: { ciDevido: lido("rodando") } });
  assert.equal(forma(r), "esperar:ci-devido", JSON.stringify(r));
  assert.deepEqual(r.seguradas, ["T2"]);
  const verde = decidirNa({ fases, ciDevido: DEVIDO(), entrada: { ciDevido: lido("verde") } });
  assert.equal(verde.acao, "abrir", JSON.stringify(verde));
});

test("fechamento de fase que publica espera o CI devido ficar verde", () => {
  const fases = [["F1", [task("T1"), FECH]], ["F2", [task("T2"), task("T8", { fechamento: true, publicacao: ["db push"] })]]];
  const base = { fases, estado: { feitas: ["T1", "T9", "T2"] }, ciDevido: DEVIDO() };
  const r = decidirNa({ ...base, entrada: { ciDevido: lido("rodando") } });
  assert.equal(forma(r), "esperar:ci-devido", JSON.stringify(r));
  assert.deepEqual(r.seguradas, ["T8"]);
  assert.equal(decidirNa({ ...base, entrada: { ciDevido: lido("verde") } }).acao, "fechar-fase");
  // Fechamento que não publica segue sem esperar.
  const semPublicar = [fases[0], ["F2", [task("T2"), task("T8", { fechamento: true })]]];
  assert.equal(decidirNa({ ...base, fases: semPublicar, entrada: { ciDevido: lido("rodando") } }).acao, "fechar-fase");
});

test("vermelho da marca sem leitura não prende o push do fim da fase", () => {
  const base = { fases: TRES_FASES, estado: { feitas: ["T1", "T9", "T2", "T8"] }, encerradas: ["F1"], autorizacoes: [AUT("F1"), AUT("F2")], ciDevido: DEVIDO({ vermelho: true }) };
  // O verbo refaz o proximo sem a entrada: espera (que vira o push do ramo), nunca conserto nem encerramento.
  const semEntrada = regras.regraEncerrarSessao(ctxDe(base));
  assert.equal(forma(semEntrada), "esperar:ci-pendente", JSON.stringify(semEntrada));
  assert.equal(semEntrada.ciMotivo, "fase-anterior-sem-verde");
  // Vermelho lido segue pedindo o conserto.
  assert.equal(regras.regraEncerrarSessao(ctxDe({ ...base, entrada: { ciDevido: lido("vermelho") } })).acao, "consertar-ci");
});

test("conserto do vermelho sobe antes do fim da fase", () => {
  const ciDevido = DEVIDO({ consertos: ["11"], validos: [HEAD], aEmpurrar: true });
  const r = decidirNa({ ciDevido });
  assert.equal(r.acao, "empurrar-ramo", JSON.stringify(r));
  assert.deepEqual([r.fase, r.ramo, r.sha, r.nonce], ["F2", "ciclo-teste", HEAD, nonce(CICLO, "ramo:ci:11", 0, HEAD)]);
  assert.equal(regras.regraCiDevido(ctxDe({ ...NA_F2, ciDevido })).acao, "empurrar-ramo");
});

test("push antecipado sem carimbo abre o carimbo antes", () => {
  const semCarimbo = { sha: "c".repeat(40), desde: ANTES, destinos: "notes/reviews/<sha8>.md" };
  const ciDevido = DEVIDO({ consertos: ["11"], validos: [HEAD], aEmpurrar: true, semCarimbo });
  const r = decidirNa({ ciDevido });
  assert.equal(r.acao, "abrir-carimbo", JSON.stringify(r));
  assert.ok(r.texto.includes(`CARIMBO-OK cccccccc ${r.nonceDaFilha}`), r.texto);
  const viva = (aviso) => ({ filhas: [{ sessao: "s-c", nonce: r.nonceDaFilha, estado: "RUNNING", aviso }] });
  assert.equal(forma(decidirNa({ ciDevido, entrada: viva(null) })), "esperar:carimbo-em-voo");
  assert.equal(decidirNa({ ciDevido, entrada: viva(`CARIMBO-OK cccccccc ${r.nonceDaFilha}`) }).acao, "trazer-carimbo");
});
