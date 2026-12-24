/**
 * aviso-teto-e-agrupamento.test.mjs — o aviso tem teto por operador, junta as perguntas da mesma
 * janela num aviso só e soa pela espécie (VEGA-42 T16, AC-VEGA42-5 e AC-VEGA42-9).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BOTOES } from "../botoes.mjs";
import * as logEventos from "../log-eventos.mjs";
import * as vigia from "../vigia.mjs";
import { checarTodos, enviarNtfy, montarAvisoAgrupado, sequenciaDoAviso } from "../vigia-de-fora.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const T0 = Date.parse("2026-12-20T12:00:00.000Z");
const em = (min) => new Date(T0 + min * 60_000).toISOString();
const pastaTmp = (t) => {
  const p = pastaTemporaria("aviso-teto-");
  t.after(() => rmSync(p, { recursive: true, force: true }));
  return p;
};
const gravar = (pasta, ciclo, saida, min, procedencia = "observado") => logEventos.registrar({ ciclo, ...saida }, { procedencia, quando: em(min), pasta });
const vida = (pasta, ciclo, min) => gravar(pasta, ciclo, vigia.sinalDeVida({ ciclo, estado: "livre", intervaloMin: vigia.janelaDoSinal("livre").de, fase: "F3", agora: em(min) }), min);
const pergunta = (pasta, ciclo, min, { decisao, task = "T9", hash = "a" } = {}) =>
  gravar(pasta, ciclo, { acao: "pergunta", motivo: "task-sensivel", decisao, destinatario: "operador", textoSha256: hash.repeat(64), fase: "F3", ...(task ? { task, tentativa: 1 } : {}) }, min, "intencao");
const canal = (t) => {
  const cfg = pastaTmp(t);
  const arquivoModo = path.join(cfg, "modo");
  const arquivoTopico = path.join(cfg, "topico");
  writeFileSync(arquivoModo, "ligado\n");
  writeFileSync(arquivoTopico, "topico-de-teste\n");
  const enviados = [];
  return { arquivoModo, arquivoTopico, enviados, enviar: async (a) => (enviados.push(a), { ok: true, motivo: null }), limpar: async () => ({ ok: true, motivo: null }) };
};
const linhasDe = (pasta, ciclo) => logEventos.lerLog(logEventos.arquivoDoLog(ciclo, pasta));
const decisaoDe = (n) => `d-${String(n).padStart(16, "0")}`;

test("teto por operador soma os ciclos do dia", () => {
  const botoes = { ...BOTOES, tetoAvisosPorOperadorPorDia: 3 };
  const pasta = pastaTemporaria("aviso-teto-op-");
  try {
    // três ciclos, um aviso de pergunta cada, no dia: o quarto aviso (de um quarto ciclo) bate o teto do operador
    for (const [i, c] of ["TESTE-1-a", "TESTE-2-b", "TESTE-3-c"].entries()) {
      vida(pasta, c, 0);
      pergunta(pasta, c, 1, { decisao: decisaoDe(i + 1) });
      gravar(pasta, c, { acao: "aviso-da-vigia", estado: "pergunta", ref: "p-x", vezes: 1, dia: "2026-12-20" }, 20);
    }
    const c4 = "TESTE-4-d";
    vida(pasta, c4, 0);
    pergunta(pasta, c4, 1, { decisao: decisaoDe(4) });
    const todas = ["TESTE-1-a", "TESTE-2-b", "TESTE-3-c", c4].flatMap((c) => linhasDe(pasta, c));
    const d = vigia.decidir({ linhas: linhasDe(pasta, c4), todasAsLinhas: todas, agora: em(30) }, botoes);
    assert.equal(d.avisar, false);
    assert.equal(d.motivo, "teto-do-operador");
    assert.equal(d.avisosNoDia, 3);
    // o teto por ciclo sozinho (os avisos estão em outros ciclos) deixaria avisar
    const sozinho = vigia.decidir({ linhas: linhasDe(pasta, c4), agora: em(30) }, botoes);
    assert.equal(sozinho.avisar, true);
    // dia seguinte: zera
    const amanha = vigia.decidir({ linhas: linhasDe(pasta, c4), todasAsLinhas: todas, agora: em(24 * 60 + 30) }, botoes);
    assert.notEqual(amanha.motivo, "teto-do-operador");
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});

test("perguntas abertas na mesma janela saem num aviso so", async (t) => {
  const pasta = pastaTmp(t);
  const c = canal(t);
  const ciclos = ["TESTE-1-a", "TESTE-2-b", "TESTE-3-c"];
  vida(pasta, ciclos[0], 0);
  vida(pasta, ciclos[1], 0);
  vida(pasta, ciclos[2], 0);
  pergunta(pasta, ciclos[0], 1, { decisao: decisaoDe(1) });
  pergunta(pasta, ciclos[1], 2, { decisao: decisaoDe(2) });
  pergunta(pasta, ciclos[2], 30, { decisao: decisaoDe(3) }); // fora da janela de 3 min
  const r = await checarTodos({ pastaDoLog: pasta, agora: em(60), ...c, repo: "/repo", respondidasDe: async () => new Set() });
  assert.equal(c.enviados.length, 2, "um aviso do par agrupado e um da pergunta isolada");
  const agrupado = c.enviados.find((e) => /2 perguntas/.test(e.titulo));
  assert.ok(agrupado, "o par sai agrupado");
  assert.match(agrupado.corpo, /TESTE-1-a T9/);
  assert.match(agrupado.corpo, /TESTE-2-b T9/);
  assert.doesNotMatch(agrupado.corpo, /TESTE-3-c/);
  assert.match(agrupado.sequencia ?? "", /^q-/, "o aviso agrupado leva sequencia, para a limpeza o alcancar");
  for (const ciclo of ciclos.slice(0, 2)) {
    const { ref, avisos } = vigia.perguntaAberta(linhasDe(pasta, ciclo));
    assert.notEqual(agrupado.sequencia, sequenciaDoAviso(ref), "a sequência é do grupo: limpar uma pergunta não apaga a outra");
    assert.equal(avisos[0].atributos.aviso, agrupado.sequencia, "cada membro guarda a sequência em que saiu");
  }
  // cada pergunta do par grava o seu `aviso-da-vigia`: nenhuma avisa de novo na passada seguinte
  for (const ciclo of ciclos) assert.equal(vigia.perguntaAberta(linhasDe(pasta, ciclo)).avisos.length, 1, ciclo);
  assert.ok(r.ciclos.every((x) => x.enviado));
  await checarTodos({ pastaDoLog: pasta, agora: em(61), ...c, repo: "/repo", respondidasDe: async () => new Set() });
  assert.equal(c.enviados.length, 2);
  // a janela é a da linha de base
  assert.deepEqual(vigia.agruparPerguntas([{ ciclo: "a", perguntaEm: em(0) }, { ciclo: "b", perguntaEm: em(3) }, { ciclo: "c", perguntaEm: em(7) }]), [["a", "b"], ["c"]]);
});

test("aviso agrupado nao leva titulo da pergunta", () => {
  const aviso = montarAvisoAgrupado({ itens: [{ ciclo: "TESTE-1-a", task: "T9" }, { ciclo: "TESTE-2-b", task: null }] });
  const texto = `${aviso.titulo}\n${aviso.corpo}`;
  assert.match(texto, /2 perguntas/);
  assert.match(texto, /TESTE-1-a T9/);
  assert.doesNotMatch(texto, /task-sensivel/, "nem a espécie em texto");
  assert.throws(() => montarAvisoAgrupado({ itens: [{ ciclo: "texto livre com paciente", task: null }, { ciclo: "TESTE-2-b", task: null }] }), /fora do padrão/);
  assert.throws(() => montarAvisoAgrupado({ itens: [{ ciclo: "TESTE-1-a", task: "Maria da Silva" }, { ciclo: "TESTE-2-b", task: null }] }), /task fora do padrão/);
  assert.throws(() => montarAvisoAgrupado({ itens: [{ ciclo: "TESTE-1-a", task: null }] }), /menos de duas/);
});

test("pergunta que para uma task soa abaixo da que para a fase", async (t) => {
  const pasta = pastaTmp(t);
  const decide = (ciclo, opcoes) => {
    vida(pasta, ciclo, 0);
    pergunta(pasta, ciclo, 1, { decisao: decisaoDe(opcoes.n), ...opcoes });
    return vigia.decidir({ linhas: linhasDe(pasta, ciclo), agora: em(30) });
  };
  const daFase = decide("TESTE-1-a", { n: 1, task: null });
  const daTask = decide("TESTE-2-b", { n: 2, task: "T9" });
  assert.equal(daFase.prioridade, BOTOES.prioridadePerguntaDaFase);
  assert.equal(daTask.prioridade, BOTOES.prioridadePerguntaDaTask);
  assert.ok(daTask.prioridade < daFase.prioridade);
  // o lembrete desce abaixo das duas
  assert.ok(BOTOES.prioridadeLembrete < daTask.prioridade);
  const p = vigia.perguntaAberta(linhasDe(pasta, "TESTE-1-a"));
  assert.equal(vigia.prioridadeDaPergunta(p, 1), BOTOES.prioridadeLembrete);
  // chega ao canal como cabeçalho `Priority` do ntfy
  let cabecalho;
  await enviarNtfy({ topico: "t", titulo: "x", corpo: "y", prioridade: 4 }, { fetch: async (_u, o) => ((cabecalho = o.headers), { ok: true }) });
  assert.equal(cabecalho.Priority, "4");
});

test("constante nova cita a medida de origem", () => {
  const texto = readFileSync(path.resolve(AQUI, "..", "botoes.mjs"), "utf8");
  const casos = [
    ["janelaAgrupamentoPerguntaMin:", 3, /Origem:[\s\S]*linha-de-base-T2[\s\S]*19\/12\/2026/],
    ["tetoAvisosPorOperadorPorDia:", 19, /Origem:[\s\S]*linha-de-base-T2[\s\S]*19\/12\/2026/],
    ["prioridadePerguntaDaFase:", 4, /Origem:[\s\S]*ntfy[\s\S]*19\/12\/2026/],
  ];
  for (const [nome, valor, origem] of casos) {
    const i = texto.indexOf(nome);
    assert.ok(i > 0, `${nome} existe`);
    const doc = texto.slice(texto.lastIndexOf("/**", i), i);
    assert.match(doc, origem, `${nome} cita a medida e a data`);
    assert.match(doc, /Muda quando:/, `${nome} diz quando muda`);
    assert.equal(BOTOES[nome.slice(0, -1)], valor);
  }
});
