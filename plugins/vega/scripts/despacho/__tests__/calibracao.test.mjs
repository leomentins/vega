// calibracao.test.mjs — o esforço de partida se move pela medição (VEGA-40 T16; AC-VEGA40-6, D-VEGA40-8).
import { test } from "node:test";
import assert from "node:assert/strict";
import { calibrar, entregasMedidas, calibracaoDaClasse, corridaDoModelo, COORDENADAS_DA_PERGUNTA } from "../calibracao.mjs";
import { regraDoDespacho } from "../regra.mjs";

const ESCADA = ["low", "medium", "high", "xhigh", "max"];
const O = true; // fechou de primeira
const X = false; // falhou na primeira

test("três de primeira seguidas descem um degrau e a sequência zera", () => {
  assert.equal(calibrar({ desfechos: [O, O], escada: ESCADA, semente: "high" }).esforco, "high");
  const r = calibrar({ desfechos: [O, O, O], escada: ESCADA, semente: "high" });
  assert.equal(r.esforco, "medium");
  assert.equal(r.seguidas, 0);
  assert.equal(calibrar({ desfechos: [O, O, O, O, O, O], escada: ESCADA, semente: "high" }).esforco, "low");
});

test("no piso da escada, três de primeira seguidas não descem mais", () => {
  assert.equal(calibrar({ desfechos: [O, O, O, O, O, O], escada: ESCADA, semente: "low" }).esforco, "low");
});

test("uma falha na primeira sobe um degrau e zera a sequência", () => {
  assert.equal(calibrar({ desfechos: [X], escada: ESCADA, semente: "medium" }).esforco, "high");
  // duas de primeira, falha, e a falha zera: mais duas de primeira não descem
  const r = calibrar({ desfechos: [O, O, X, O, O], escada: ESCADA, semente: "medium" });
  assert.equal(r.esforco, "high");
  assert.equal(r.seguidas, 2);
});

test("no topo da escada, a falha seguinte devolve a pergunta; um fechamento só não a apaga, descer do topo sim", () => {
  const r = calibrar({ desfechos: [X, X, X, X], escada: ESCADA, semente: "medium" });
  assert.equal(r.esforco, "max");
  assert.equal(r.topo, true);
  assert.equal(r.pergunta, true);
  // a terceira falha só chegou ao topo (medium → high → xhigh → max); a pergunta nasce na falha SEGUINTE
  const chegou = calibrar({ desfechos: [X, X, X], escada: ESCADA, semente: "medium" });
  assert.equal(chegou.esforco, "max");
  assert.equal(chegou.pergunta, false);
  // D-VEGA40-14 (débito 3): a pergunta aberta sobrevive a uma entrega de primeira (o módulo não guarda estado)
  assert.equal(calibrar({ desfechos: [X, X, X, X, O], escada: ESCADA, semente: "medium" }).pergunta, true);
  assert.equal(calibrar({ desfechos: [X, X, X, X, O, O], escada: ESCADA, semente: "medium" }).pergunta, true);
  // descer do topo (três de primeira) a fecha: a classe já não está no teto
  const desceu = calibrar({ desfechos: [X, X, X, X, O, O, O], escada: ESCADA, semente: "medium" });
  assert.equal(desceu.esforco, "xhigh");
  assert.equal(desceu.pergunta, false);
});

test("a semente fora da escada do host cai no primeiro degrau acima; escada vazia não calibra", () => {
  assert.equal(calibrar({ desfechos: [], escada: ["medium", "high"], semente: "low" }).esforco, "medium");
  assert.equal(calibrar({ desfechos: [X], escada: [], semente: "low" }).esforco, null);
});

const linhaDe = (task, modelo, { ciclo = "C-1", host = "claude", tentativa = 1, classe = "harness/C5", t = null } = {}) => ({
  ciclo, task, host, tentativa, "gen_ai.request.model": modelo,
  coordenadas: { estrago: "desfaz_no_git/ramo_do_ciclo", etapa: "execucao/task", quem_decide: "engenharia/operador_da_sessao", o_que_toca: classe },
  criado_em: t ?? `2026-12-16T10:${String(task.slice(1)).padStart(2, "0")}:00Z`,
});
const bom = { fechou: true, tentativas: 1 };
const refeito = { fechou: true, tentativas: 2 };

test("entregasMedidas: uma por task, pela primeira tentativa; aberta de uma tentativa não conta; duas tentativas é falha", () => {
  const linhas = [
    linhaDe("T1", "sonnet"), linhaDe("T2", "sonnet"), linhaDe("T2", "sonnet", { tentativa: 2 }),
    linhaDe("T3", "sonnet"), linhaDe("T4", "sonnet"), linhaDe("T4", "sonnet", { tentativa: 2 }),
  ];
  const e = entregasMedidas(linhas, { "C-1": { T1: bom, T2: refeito, T3: { fechou: false, tentativas: 1 }, T4: { fechou: false, tentativas: 2 } } });
  assert.deepEqual(e.map((x) => [x.task, x.deuCerto]), [["T1", true], ["T2", false], ["T4", false]]);
  assert.equal(e[0].classe, "C5");
});

test("as três sequências pela calibracaoDaClasse: desce, sobe e pergunta com as coordenadas", () => {
  const args = { classe: "C5", host: "claude", modelo: "sonnet", escada: ESCADA, semente: "medium" };
  const tres = ["T1", "T2", "T3"].map((t) => linhaDe(t, "sonnet"));
  const desce = calibracaoDaClasse({ ...args, entregas: entregasMedidas(tres, { "C-1": { T1: bom, T2: bom, T3: bom } }) });
  assert.equal(desce.esforco, "low");
  assert.equal(desce.calibrado, true);

  const sobe = calibracaoDaClasse({ ...args, entregas: entregasMedidas([linhaDe("T1", "sonnet"), linhaDe("T1", "sonnet", { tentativa: 2 })], { "C-1": { T1: refeito } }) });
  assert.equal(sobe.esforco, "high");

  const falhas = ["T1", "T2", "T3"].flatMap((t) => [linhaDe(t, "sonnet"), linhaDe(t, "sonnet", { tentativa: 2 })]);
  const desf = Object.fromEntries(["T1", "T2", "T3"].map((t) => [t, refeito]));
  const topo = calibracaoDaClasse({ ...args, entregas: entregasMedidas(falhas, { "C-1": desf }) });
  assert.equal(topo.esforco, "max");
  assert.equal(topo.pergunta, null);
  const mais = [...falhas, linhaDe("T4", "sonnet"), linhaDe("T4", "sonnet", { tentativa: 2 })];
  const p = calibracaoDaClasse({ ...args, entregas: entregasMedidas(mais, { "C-1": { ...desf, T4: refeito } }) });
  assert.ok(p.pergunta);
  assert.deepEqual(p.pergunta.coordenadas, COORDENADAS_DA_PERGUNTA);
  assert.equal(p.pergunta.numero.medidas, 4);
  assert.equal(p.pergunta.numero.falhas_na_primeira, 4);
  assert.match(p.pergunta.texto, /4 falha\(s\) em 4 task/);
});

test("trocar o modelo re-semeia e zera; voltar ao modelo antigo não retoma a sequência", () => {
  const velho = ["T1", "T2", "T3"].flatMap((t) => [linhaDe(t, "sonnet"), linhaDe(t, "sonnet", { tentativa: 2 })]);
  const desf = { T1: refeito, T2: refeito, T3: refeito, T4: bom, T5: bom };
  const args = { classe: "C5", host: "claude", escada: ESCADA, semente: "medium" };
  const antes = calibracaoDaClasse({ ...args, modelo: "sonnet", entregas: entregasMedidas(velho, { "C-1": desf }) });
  assert.equal(antes.esforco, "max");

  const comOpus = [...velho, linhaDe("T4", "opus"), linhaDe("T5", "opus")];
  const entregas = entregasMedidas(comOpus, { "C-1": desf });
  const novo = calibracaoDaClasse({ ...args, modelo: "opus", entregas });
  assert.equal(novo.esforco, "medium"); // a semente, sem as falhas do sonnet
  assert.equal(novo.medidas, 2);
  assert.equal(novo.seguidas, 2);
  // o modelo que a classe já deixou parte da semente, não do que tinha
  const deVolta = calibracaoDaClasse({ ...args, modelo: "sonnet", entregas });
  assert.equal(deVolta.esforco, "medium");
  assert.equal(deVolta.calibrado, false);
  assert.deepEqual(corridaDoModelo(entregas, { classe: "C5", host: "claude", modelo: "sonnet" }), []);
});

test("classe e host não se misturam", () => {
  const linhas = [linhaDe("T1", "sonnet", { classe: "harness/C9" }), linhaDe("T1", "sonnet", { classe: "harness/C9", tentativa: 2 }), linhaDe("T2", "sonnet", { host: "codex" })];
  const e = entregasMedidas(linhas, { "C-1": { T1: refeito, T2: bom } });
  assert.equal(calibracaoDaClasse({ entregas: e, classe: "C5", host: "claude", modelo: "sonnet", escada: ESCADA, semente: "low" }).medidas, 0);
  assert.equal(calibracaoDaClasse({ entregas: e, classe: "C9", host: "claude", modelo: "sonnet", escada: ESCADA, semente: "low" }).esforco, "medium");
});

test("regraDoDespacho consulta a calibração antes da semente, e a tentativa sobe a partir dela", () => {
  const mapa = { mecanico: { model: "h", effort: ESCADA }, parecer: { model: "sonnet", effort: ESCADA }, critico: { model: "opus", effort: ESCADA } };
  const entregas = entregasMedidas(["T1", "T2", "T3"].map((t) => linhaDe(t, "sonnet")), { "C-1": { T1: bom, T2: bom, T3: bom } });
  const adaptador = {
    especies: { o_que_toca: { harness: ["C5"] } },
    tipoPorClasse: { C5: "execucao_de_plano_revisado" },
    escadaDoHost: () => mapa,
    calibracao: ({ classe, modelo, host, escada }) => calibracaoDaClasse({ entregas, classe, host, modelo, escada, semente: "medium" }),
  };
  const coordenadas = { estrago: "desfaz_no_git/ramo_do_ciclo", etapa: "execucao/task", quem_decide: "engenharia/operador_da_sessao", o_que_toca: "harness/C5" };
  const sem = regraDoDespacho({ papel: "executor", coordenadas, host: "claude", adaptador: { ...adaptador, calibracao: undefined } });
  assert.equal(sem.esforco, "medium");
  const com = regraDoDespacho({ papel: "executor", coordenadas, host: "claude", adaptador });
  assert.equal(com.esforco, "low");
  assert.match(com.motivo, /esforço calibrado low/);
  const t2 = regraDoDespacho({ papel: "executor", coordenadas, tentativa: 2, host: "claude", adaptador });
  assert.equal(t2.esforco, "medium");
  // tipo declarado tem semente própria: a calibração da classe não vale
  const rev = regraDoDespacho({ papel: "subagente", coordenadas, tipo: "julgamento", host: "claude", adaptador });
  assert.equal(rev.esforco, "high");
});

// ── conserto da review da execução (VEGA-40 T18) ─────────────────────────────────

test("a linha do guard (sem ciclo nem task) acha a task pelo nonce do log da condução", () => {
  const doGuard = (nonce, modelo) => ({ despacho_id: null, nonce, host: "claude", "gen_ai.request.model": modelo, coordenadas: linhaDe("T1", modelo).coordenadas, created_at: "2026-12-16T10:00:00Z" });
  const log = [
    { linha: "evento", atributos: { nonce: "aaaaaaaaaaaaaaaa" }, objetos: [{ id: "tentativa:C-1/T1/1" }] },
    { linha: "evento", atributos: { nonce: "bbbbbbbbbbbbbbbb" }, objetos: [{ id: "tentativa:C-1/T2/1" }] },
  ];
  const linhas = [doGuard("aaaaaaaaaaaaaaaa", "sonnet"), doGuard("bbbbbbbbbbbbbbbb", "sonnet")];
  const desfechos = { "C-1": { T1: bom, T2: refeito } };
  assert.equal(entregasMedidas(linhas, desfechos).length, 0); // sem o log, nada liga
  const e = entregasMedidas(linhas, desfechos, { logsPorCiclo: { "C-1": log } });
  assert.deepEqual(e.map((x) => [x.task, x.deuCerto]), [["T1", true], ["T2", false]]);
});

test("a entrega guarda o modelo PEDIDO (o alias do mapa), não o servido; o servido completa sem trocar o modelo", () => {
  const pedido = { ...linhaDe("T1", "sonnet"), despacho_id: "11111111-1111-4111-8111-111111111111" };
  const servido = { despacho_id: pedido.despacho_id, tipo: "servido", "gen_ai.response.model": "claude-sonnet-5-5" };
  const e = entregasMedidas([pedido, servido], { "C-1": { T1: bom } });
  assert.equal(e[0].modelo, "sonnet");
});

test("coordenada só com o gênero não tem classe; semente fora dos níveis recusa", () => {
  assert.equal(entregasMedidas([linhaDe("T1", "sonnet", { classe: "harness" })], { "C-1": { T1: bom } }).length, 0);
  assert.throws(() => calibrar({ desfechos: [], escada: ESCADA, semente: "medio" }), /fora dos níveis/);
});

test("a regra passa a semente à calibração, devolve a pergunta e recusa calibração assíncrona", () => {
  const mapa = { mecanico: { model: "h", effort: ESCADA }, parecer: { model: "sonnet", effort: ESCADA }, critico: { model: "opus", effort: ESCADA } };
  const coordenadas = { estrago: "desfaz_no_git/ramo_do_ciclo", etapa: "execucao/task", quem_decide: "engenharia/operador_da_sessao", o_que_toca: "harness/C5" };
  const base = { especies: { o_que_toca: { harness: ["C5"] } }, tipoPorClasse: { C5: "execucao_de_plano_revisado" }, escadaDoHost: () => mapa };
  let vista = null;
  const pergunta = { texto: "Trocar o modelo da classe?" };
  const r = regraDoDespacho({ papel: "executor", coordenadas, host: "claude", adaptador: { ...base, calibracao: (a) => ((vista = a.semente), { esforco: "max", motivo: "topo", pergunta }) } });
  assert.equal(vista, "medium");
  assert.deepEqual(r.pergunta, pergunta);
  assert.equal(Object.hasOwn(regraDoDespacho({ papel: "executor", coordenadas, host: "claude", adaptador: base }), "pergunta"), false);
  assert.throws(() => regraDoDespacho({ papel: "executor", coordenadas, host: "claude", adaptador: { ...base, calibracao: async () => null } }), /promessa/);
});

// ── o instantâneo local (VEGA-40 T22, D-VEGA40-14) ──────────────────────────────────────

import { calibracaoDoInstantaneo, intervaloMaisLongoMs, montarInstantaneo, VERSAO_DO_INSTANTANEO } from "../calibracao.mjs";

test("intervaloMaisLongoMs: o maior vão entre duas linhas consecutivas; menos de duas ⇒ null", () => {
  assert.equal(intervaloMaisLongoMs([]), null);
  assert.equal(intervaloMaisLongoMs([{ criado_em: "2026-12-16T10:00:00Z" }]), null);
  const l = (t) => ({ created_at: t });
  assert.equal(intervaloMaisLongoMs([l("2026-12-16T10:30:00Z"), l("2026-12-16T10:00:00Z"), l("2026-12-16T10:10:00Z")]), 20 * 60000);
});

const logDe = (task, ...tentativas) => [
  ...tentativas.map((n) => ({ linha: "evento", objetos: [{ id: `tentativa:C-1/${task}/${n}` }] })),
  { linha: "evento", procedencia: "registrado", acao: "conferida", objetos: [{ id: `task:C-1/${task}` }] },
];
const ARGS = { classe: "C5", tier: "mecanico", host: "claude", modelo: "sonnet", escada: ESCADA, semente: "medium" };
const AGORA = new Date("2026-12-16T12:00:00Z");

test("o instantâneo guarda as entregas e a validade; o ramo de lê-lo calibra como a regra manda", () => {
  const linhas = ["T1", "T2", "T3"].map((t) => linhaDe(t, "sonnet", { t: `2026-12-16T11:${t.slice(1)}0:00Z` }));
  const logsPorCiclo = { "C-1": [...logDe("T1", 1), ...logDe("T2", 1), ...logDe("T3", 1)] };
  const inst = montarInstantaneo({ linhas, logsPorCiclo, agora: AGORA });
  assert.equal(inst.versao, VERSAO_DO_INSTANTANEO);
  assert.equal(inst.entregas.length, 3);
  assert.equal(inst.validade_ms, 10 * 60000);
  const c = calibracaoDoInstantaneo({ ...ARGS, instantaneo: inst, agora: new Date("2026-12-16T12:05:00Z") });
  assert.equal(c.esforco, "low", "três de primeira descem");
  assert.match(c.motivo, /3 task\(s\) medida\(s\)/);
});

test("instantâneo ausente, de outra versão, sem validade ou velho cai na semente, com o motivo dito", () => {
  const bom = montarInstantaneo({ linhas: [linhaDe("T1", "sonnet", { t: "2026-12-16T11:00:00Z" }), linhaDe("T2", "sonnet", { t: "2026-12-16T11:10:00Z" })], logsPorCiclo: { "C-1": [...logDe("T1", 1), ...logDe("T2", 1)] }, agora: AGORA });
  const casos = [
    [null, /ausente/],
    [{ ...bom, versao: 99 }, /versão 99/],
    [{ ...bom, gerado_em: "ontem" }, /sem hora legível/],
    [{ ...bom, validade_ms: null }, /sem intervalo medido/],
    [{ ...bom, entregas: "x" }, /sem lista de entregas legível/],
  ];
  for (const [instantaneo, motivo] of casos) {
    const c = calibracaoDoInstantaneo({ ...ARGS, instantaneo, agora: AGORA });
    assert.equal(c.esforco, "medium", "semente");
    assert.match(c.motivo, motivo);
    assert.match(c.motivo, /vale a semente medium/);
  }
  const velho = calibracaoDoInstantaneo({ ...ARGS, instantaneo: bom, agora: new Date("2026-12-16T12:30:00Z") });
  assert.equal(velho.esforco, "medium");
  assert.match(velho.motivo, /velho: 30 min, limite 10 min/);
  const fresco = calibracaoDoInstantaneo({ ...ARGS, instantaneo: bom, agora: new Date("2026-12-16T12:09:00Z") });
  assert.match(fresco.motivo, /2 task\(s\) medida\(s\)/);
});

test("a regra, com um adaptador de teste que lê o instantâneo, desce, sobe e leva a pergunta da troca de modelo", () => {
  const mapa = { mecanico: { model: "h", effort: ESCADA }, parecer: { model: "sonnet", effort: ESCADA }, critico: { model: "opus", effort: ESCADA } };
  const coord = { estrago: "desfaz_no_git/ramo_do_ciclo", etapa: "execucao/task", quem_decide: "engenharia/operador_da_sessao", o_que_toca: "harness/C5" };
  const doInstantaneo = (instantaneo) => ({
    especies: { o_que_toca: { harness: ["C5"] } },
    tipoPorClasse: { C5: "execucao_de_plano_revisado" },
    escadaDoHost: () => mapa,
    calibracao: (a) => calibracaoDoInstantaneo({ ...a, instantaneo, agora: AGORA }),
  });
  const rodar = (instantaneo) => regraDoDespacho({ papel: "executor", coordenadas: coord, host: "claude", adaptador: doInstantaneo(instantaneo) });
  const na = (task, n) => linhaDe(task, "sonnet", { tentativa: n, t: `2026-12-16T11:${task.slice(1)}${n}:00Z` });
  const montar = (tasks, tentativas) => montarInstantaneo({
    linhas: tasks.flatMap((t) => Array.from({ length: tentativas }, (_, i) => na(t, i + 1))),
    logsPorCiclo: { "C-1": tasks.flatMap((t) => logDe(t, ...Array.from({ length: tentativas }, (_, i) => i + 1))) },
    agora: AGORA,
  });
  // três de primeira descem; uma falha sobe; no topo, a falha seguinte leva a pergunta
  assert.equal(rodar(montar(["T1", "T2", "T3"], 1)).esforco, "low");
  assert.equal(rodar(montar(["T1"], 2)).esforco, "high");
  const topo = rodar(montar(["T1", "T2", "T3", "T4"], 2));
  assert.equal(topo.esforco, "max");
  assert.ok(topo.pergunta);
  assert.deepEqual(topo.pergunta.coordenadas, COORDENADAS_DA_PERGUNTA);
  // instantâneo ausente: a semente do tipo, sem pergunta, com o motivo na ação
  const sem = rodar(null);
  assert.equal(sem.esforco, "medium");
  assert.equal(sem.pergunta, undefined);
  assert.match(sem.motivo, /instantâneo da calibração ausente/);
});
