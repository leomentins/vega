/**
 * escada-de-falha.test.mjs — a condução escreve modelo e esforço em toda sessão que cria e sobe pela
 * escada de três degraus (VEGA-40 T5; AC-VEGA40-2, AC-VEGA40-3; D-VEGA40-5, D-VEGA40-6).
 *
 * Sem git e sem fs. A prova contra o adaptador real da Sistoli mora na suíte da Sistoli do repositório (D-VEGA40-13).
 * O adaptador de despacho é falso: a escada é do corpo, e o par esperado sai da tabela abaixo.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { contextoDoProximo, nonce } from "../conducao.mjs";
import { decidirMaestra } from "../niveis.mjs";
import { degrauDaTask, faseFalhou, parDaCondutora, parDoDespacho, regraAbrir, regraFecharCiclo, regraPassagem, regraVigia } from "../regras.mjs";

const CICLO = "TESTE-1-escada";
const HEAD = "d".repeat(40);
const BLOB = "b".repeat(40);
const acao = (tipo, alvo, tentativa, campos) => ({ acao: tipo, nonce: nonce(CICLO, alvo, tentativa, HEAD), ciclo: CICLO, head: HEAD, plano: BLOB, ...campos });

const ESCADA = ["low", "medium", "high", "xhigh", "max"];
const DESPACHO = Object.freeze({
  hostDaConducao: "h1",
  especies: { o_que_toca: { harness: ["C5"] } },
  tipoPorClasse: { C5: "mecanico" },
  escadaDoHost: (host) =>
    ({
      h1: { mecanico: { model: "m-barato", effort: ESCADA }, parecer: { model: "m-medio", effort: ESCADA }, critico: { model: "m-forte", effort: ESCADA } },
      h2: { mecanico: { model: "x-barato", effort: null }, parecer: { model: "x-medio", effort: null }, critico: { model: "x-forte", effort: null } },
    })[host],
});

const COORD = (estrago) => `estrago=${estrago} · etapa=execucao/task · quem_decide=engenharia/operador_da_sessao · o_que_toca=harness`;
const caminhos = (estrago) => {
  const c = {};
  for (const par of COORD(estrago).split(" · ")) {
    const [k, v] = par.split("=");
    c[k] = [k, ...v.split("/")];
  }
  return c;
};
function task(id, extra = {}) {
  return { id, fase: "F1", deps: [], outputs: [`a/${id}.mjs`], estacao: "servidor", fechamento: false, publicacao: [], protegida: [], classe: "comum", prazoMin: 120, posMerge: false, coordenadas: caminhos("desfaz_no_git/ramo_do_ciclo"), ...extra };
}
function planoDe(fases, largura = 3) {
  const ts = fases.flatMap(([id, tasks]) => tasks.map((t) => ({ ...t, fase: id })));
  return { largura, fases: fases.map(([id, tasks]) => ({ id, modelo: "modelo-da-fase", tasks: tasks.map((t) => t.id) })), porId: new Map(ts.map((t) => [t.id, t])) };
}
const nT = (t, n) => nonce(CICLO, t, n, HEAD);
function est(e = {}) {
  const tent = ([t, n, extra = {}]) => [t, { tentativa: n, nonce: nT(t, n), ref: `refs/conducao/${CICLO}/${t}/${n}`, abertaEm: null, ...extra }];
  return {
    feitas: new Set(e.feitas ?? []),
    recusadas: new Set(),
    emVoo: new Map((e.emVoo ?? []).map(tent)),
    falhas: new Map(e.falhas ?? []),
    falhasAmbiente: new Map(),
    maxTent: new Map(e.maxTent ?? []),
    trazidas: new Map(),
    decididos: new Set(),
    revertidasSemFalha: new Map(),
  };
}
function ctxDe({ fases, estado = {}, entrada = {}, despacho = DESPACHO, host = null }) {
  return contextoDoProximo(
    { ciclo: CICLO, head: HEAD, plano: planoDe(fases), planoBlob: BLOB, planoHead: null, planoHeadBlob: null, diffPlano: null, autorizacoes: [{ tipo: "autorizada", sha: "a".repeat(40), fase: "F1", plano: BLOB, herdada: null }], estado: est(estado), entrada, encerradas: new Set(), despacho, host },
    acao,
  );
}
const par = (x) => [x.modelo, x.esforco];
const filha = (t, n, aviso) => ({ sessao: `s-${t}-${n}`, nonce: nT(t, n), tentativa: n, estado: "RUNNING", aviso });
const falha = (t, n) => `${t}-FALHA verificacao-vermelha ${nT(t, n)}`;

// ── AC-VEGA40-2: tentativas 1, 2 e 3 com o par esperado ──────────────────────

const ESCADA_DA_TASK = [
  // estrago, falhas contadas → [modelo, esforço] da tentativa que abre
  ["desfaz_no_git/ramo_do_ciclo", 0, ["m-medio", "medium"]],
  ["desfaz_no_git/ramo_do_ciclo", 1, ["m-medio", "high"]],
  ["desfaz_no_git/ramo_do_ciclo", 2, ["m-forte", "medium"]],
  ["nao_volta/publicacao", 0, ["m-forte", "medium"]],
  ["nao_volta/publicacao", 1, ["m-forte", "high"]],
  ["nao_volta/publicacao", 2, ["m-forte", "xhigh"]],
];
for (const [estrago, falhas, esperado] of ESCADA_DA_TASK)
  test(`abrir — ${estrago} com ${falhas} falha(s) contada(s): tentativa ${falhas + 1} nasce com ${esperado.join("/")}`, () => {
    const t = task("T1", { coordenadas: caminhos(estrago) });
    const ctx = ctxDe({ fases: [["F1", [t]]], estado: { falhas: falhas ? [["T1", falhas]] : [], maxTent: falhas ? [["T1", falhas]] : [] } });
    const a = regraAbrir(ctx);
    assert.equal(a.acao, "abrir");
    const x = a.tarefas[0];
    assert.equal(x.tentativa, falhas + 1);
    assert.deepEqual(par(x), esperado);
    assert.ok(x.motivoDoDespacho.length > 0);
  });

// O fluxo real: a vigia põe a falha em `reabrir` e o `abrir` do mesmo proximo calcula o par, antes do
// `abrir --falhou` gravá-la. A escada não pode andar uma tentativa atrasada (revisão da T5).
for (const [falhasGravadas, esperado] of [
  [0, ["m-medio", "high"]],
  [1, ["m-forte", "medium"]],
])
  test(`vigia e abrir no mesmo proximo: falha avisada com ${falhasGravadas} gravada(s) abre a tentativa ${falhasGravadas + 2} com ${esperado.join("/")}`, () => {
    const n = falhasGravadas + 1;
    const ctx = ctxDe({ fases: [["F1", [task("T1")]]], estado: { emVoo: [["T1", n]], maxTent: [["T1", n]], falhas: falhasGravadas ? [["T1", falhasGravadas]] : [] }, entrada: { filhas: [filha("T1", n, falha("T1", n))] } });
    assert.equal(regraVigia(ctx), null);
    const x = regraAbrir(ctx).tarefas.find((y) => y.task === "T1");
    assert.equal(x.tentativa, n + 1);
    assert.deepEqual(x.falhaAnterior, { tentativa: n, coberta: "nao", motivo: "falha-avisada" });
    assert.deepEqual(par(x), esperado);
  });

test("a condutora e a herdeira da maestra sem o par da regra levam o aviso na ação", () => {
  const semRegra = parDaCondutora(ctxDe({ fases: [["F1", [task("T1")]]], despacho: null }), { legado: "modelo-da-fase" });
  assert.deepEqual(par(semRegra), ["modelo-da-fase", null]);
  assert.match(semRegra.avisoDoDespacho, /não declara despachoDoProjeto/);
  assert.equal(parDaCondutora(ctxDe({ fases: [["F1", [task("T1")]]] })).avisoDoDespacho, undefined);
});

test("a tentativa reaberta sem falha contada (reinício da ponte) não sobe a escada", () => {
  const ctx = ctxDe({ fases: [["F1", [task("T1")]]], estado: { maxTent: [["T1", 2]] } });
  const x = regraAbrir(ctx).tarefas[0];
  assert.equal(x.tentativa, 3);
  assert.deepEqual(par(x), ["m-medio", "medium"]);
  assert.equal(degrauDaTask(ctx.estado, "T1"), 1);
});

test("o degrau não passa de 3, e a regra nunca recebe uma quarta tentativa", () => {
  assert.equal(degrauDaTask(est({ falhas: [["T1", 7]] }), "T1"), 3);
});

test("a parada sai na terceira falha, não na segunda", () => {
  const fases = [["F1", [task("T1")]]];
  // Segunda falha: a vigia não pergunta, a tentativa 3 entra em `reabrir`.
  const c2 = ctxDe({ fases, estado: { emVoo: [["T1", 2]], falhas: [["T1", 1]] }, entrada: { filhas: [filha("T1", 2, falha("T1", 2))] } });
  assert.equal(regraVigia(c2), null);
  assert.deepEqual(c2.reabrir.get("T1"), { tentativa: 2, coberta: "nao", motivo: "falha-avisada" });
  // Terceira falha: pergunta, com a falha a gravar.
  const c3 = ctxDe({ fases, estado: { emVoo: [["T1", 3]], falhas: [["T1", 2]] }, entrada: { filhas: [filha("T1", 3, falha("T1", 3))] } });
  const p = regraVigia(c3);
  assert.equal(p.motivo, "terceira-falha");
  assert.deepEqual(p.registrarFalha, { task: "T1", tentativa: 3, coberta: "nao" });
});

test("task fora de voo com 2 falhas registradas reabre a tentativa 3 no topo, e nunca sai em teto-de-falhas", () => {
  const ctx = ctxDe({ fases: [["F1", [task("T1")]]], estado: { falhas: [["T1", 2]], maxTent: [["T1", 2]] } });
  assert.equal(regraVigia(ctx), null);
  const x = regraAbrir(ctx).tarefas[0];
  assert.equal(x.tentativa, 3);
  assert.deepEqual(par(x), ["m-forte", "medium"]);
  // Com 3 falhas, o teto.
  const teto = regraVigia(ctxDe({ fases: [["F1", [task("T1")]]], estado: { falhas: [["T1", 3]], maxTent: [["T1", 3]] } }));
  assert.equal(teto.motivo, "teto-de-falhas");
});

test("sem adaptador de despacho, ou task sem coordenadas, o legado com aviso; o host do adaptador vale sobre o da entrada", () => {
  const sem = regraAbrir(ctxDe({ fases: [["F1", [task("T1")]]], despacho: null })).tarefas[0];
  assert.deepEqual(par(sem), ["modelo-da-fase", null]);
  const semCoord = regraAbrir(ctxDe({ fases: [["F1", [task("T1", { coordenadas: null })]]] }));
  assert.deepEqual(par(semCoord.tarefas[0]), ["modelo-da-fase", null]);
  assert.match(semCoord.avisoOperador.join("\n"), /T1 abre sem o par da regra de despacho \(a task não declara Coordenadas\)/);
  const naEntrada = regraAbrir(ctxDe({ fases: [["F1", [task("T1")]]], host: "h2" })).tarefas[0];
  assert.deepEqual(par(naEntrada), ["m-medio", "medium"], "o adaptador declara o host da condução");
  const { hostDaConducao: _h, ...semHost } = DESPACHO;
  const soEntrada = regraAbrir(ctxDe({ fases: [["F1", [task("T1")]]], despacho: semHost, host: "h2" })).tarefas[0];
  assert.deepEqual(par(soEntrada), ["x-medio", null]);
});

// ── AC-VEGA40-3: nenhuma ação de criação com modelo nulo ─────────────────────

test("a condutora nasce no topo em esforço baixo e sobe um degrau quando a fase falhou", () => {
  const fases = [["F1", [task("T1"), task("T2")]]];
  const limpa = ctxDe({ fases });
  assert.deepEqual(par(parDaCondutora(limpa)), ["m-forte", "low"]);
  const falhada = ctxDe({ fases, estado: { falhas: [["T2", 1]] } });
  assert.equal(faseFalhou(falhada.plano, falhada.estado, "F1"), true);
  assert.deepEqual(par(parDaCondutora(falhada, { faseFalhou: true })), ["m-forte", "medium"]);
});

test("a condutora de fechamento do fechar-ciclo sai com o par da regra, nunca modelo nulo", () => {
  const ctx = ctxDe({ fases: [["F1", [task("T1")]]], estado: { feitas: ["T1"] }, entrada: { ci: { sha: HEAD, veredito: "verde", run: 1 } } });
  const a = regraFecharCiclo(ctx);
  assert.equal(a.acao, "fechar-ciclo");
  assert.equal(a.criar.acao, "criar-condutora");
  assert.deepEqual(par(a.criar), ["m-forte", "low"]);
  assert.notEqual(a.criar.modelo, null);
});

test("a herdeira da passagem passa pela regra, um degrau acima quando a fase dela falhou", () => {
  const fases = [["F1", [task("T1")]]];
  const passagem = {
    aberta: { tipo: "passagem", sha: "f".repeat(40), fase: "F1", epoca: 4, ramo: `ciclo-${CICLO}`, nota: "n" },
    posse: { estado: "dona", epoca: 4 },
    anexado: false,
    falhas: new Map(),
    noMeio: new Map(),
  };
  const base = (estado) => ({ ...ctxDe({ fases, estado }), passagem, textoDaHerdeira: () => "texto" });
  const limpa = regraPassagem(base({}));
  assert.equal(limpa.acao, "criar-condutora");
  assert.deepEqual(par(limpa), ["m-forte", "low"]);
  const falhada = regraPassagem(base({ falhas: [["T1", 1]] }));
  assert.deepEqual(par(falhada), ["m-forte", "medium"]);
});

test("a herdeira da maestra nasce com o par da regra, nunca o modelo da sessão que passa", () => {
  const parDaMaestra = parDoDespacho({ despacho: DESPACHO }, { papel: "maestra" });
  assert.deepEqual(par(parDaMaestra), ["m-forte", "low"]);
  const comum = {
    ciclo: CICLO,
    sessao: "session_maestra",
    linhagem: { depth: 0, limit: 10 },
    contexto: { usados: 900, max: 1000 },
    criar: { tipo: "herdeira", fase: "F2", nome: "x", modelo: "m-forte", esforco: "low", texto: "t", de: "session_condutora" },
    nonce: "1".repeat(16),
    raiz: "r",
    perguntar: (o) => o,
    herdeira: { escolha: "sim", pergunta: "p-0123456789abcdef" },
    parDaMaestra,
  };
  const passa = decidirMaestra(comum);
  assert.equal(passa.acao, "passar-maestra");
  assert.deepEqual(par(passa), ["m-forte", "low"]);
  assert.doesNotMatch(passa.depois, /model = o session_context/);
  // Abaixo do corte, a condutora pedida leva o par que viajou no pedido.
  const cria = decidirMaestra({ ...comum, contexto: { usados: 10, max: 1000 } });
  assert.equal(cria.acao, "criar-condutora");
  assert.deepEqual(par(cria), ["m-forte", "low"]);
});

test("quem carimba não conduz: o par da etapa, nunca o esforço baixo da condutora", () => {
  const ctx = ctxDe({ fases: [["F1", [task("T1")]]] });
  assert.deepEqual(par(parDaCondutora(ctx, { papel: "etapa" })), ["m-medio", "medium"]);
});

// ── a regra própria da task (`regraDaTask` do adaptador) ─────────────────────

const PROPRIA = { nome: "g", tier: "parecer", esforco: "medium", gatilho: "causa-nao-explicada", preparar: "node sobe.mjs T1" };
const comPropria = (regra = PROPRIA) => ({ ...DESPACHO, calibracao: () => ({ esforco: "low", motivo: "calibrada" }), regraDaTask: ({ marcas }) => (marcas.includes("g") ? regra : null) });
const abrirCom = ({ falhas = [], avisos = null, despacho = comPropria(), marcas = ["g"], estrago = "desfaz_no_git/ramo_do_ciclo" } = {}) => {
  const n = falhas[0]?.[1] ?? 0;
  const ctx = ctxDe({
    fases: [["F1", [task("T1", { marcas, coordenadas: { ...caminhos(estrago), o_que_toca: ["o_que_toca", "harness", "C5"] } })]]],
    estado: avisos ? { emVoo: [["T1", n + 1]], maxTent: [["T1", n + 1]], falhas } : { falhas, maxTent: n ? [["T1", n]] : [] },
    entrada: avisos ? { filhas: [{ ...filha("T1", n + 1, avisos), task: "T1" }] } : {},
    despacho,
  });
  if (avisos) regraVigia(ctx);
  return regraAbrir(ctx).tarefas[0];
};

test("regra própria: par dela na partida, sem a calibração da classe nem o topo do estrago, com o comando de preparo", () => {
  const t = abrirCom();
  assert.deepEqual(par(t), ["m-medio", "medium"]);
  assert.equal(t.preparar, PROPRIA.preparar);
  assert.equal(t.foraDaCalibracao, true);
  assert.deepEqual(par(abrirCom({ estrago: "nao_volta/publicacao" })), ["m-medio", "medium"]);
});

test("regra própria: a escada por falha segue, um degrau e depois o critico", () => {
  assert.deepEqual(par(abrirCom({ falhas: [["T1", 1]] })), ["m-medio", "high"]);
  assert.deepEqual(par(abrirCom({ falhas: [["T1", 2]] })), ["m-forte", "medium"]);
});

test("regra própria: a FALHA com o gatilho sobe já ao critico; outra FALHA sobe só o degrau", () => {
  const com = (motivo) => abrirCom({ avisos: `T1-FALHA ${motivo} ${nT("T1", 1)}` });
  assert.deepEqual(par(com("causa-nao-explicada")), ["m-forte", "medium"]);
  assert.deepEqual(par(com("verificacao-vermelha")), ["m-medio", "high"]);
});

test("task sem regra própria segue na classe, sem campo novo", () => {
  const t = abrirCom({ marcas: [] });
  assert.deepEqual(par(t), ["m-medio", "low"]);
  assert.equal("preparar" in t || "foraDaCalibracao" in t, false);
});
