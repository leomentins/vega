/**
 * aviso-carencia.test.mjs — o aviso de pergunta aberta espera a carência medida e a resposta
 * gravada fecha a espera e limpa o aviso já entregue (VEGA-42 T15, AC-VEGA42-5 e AC-VEGA42-9).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BOTOES } from "../botoes.mjs";
import * as logEventos from "../log-eventos.mjs";
import * as vigia from "../vigia.mjs";
import { checarTodos, sequenciaDoAviso } from "../vigia-de-fora.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const CV = "TESTE-1-carencia";
const T0 = Date.parse("2026-12-20T12:00:00.000Z");
const em = (min) => new Date(T0 + min * 60_000).toISOString();
const DECISAO = "d-1111111111111111";
const pastaTmp = (t) => {
  const p = pastaTemporaria("aviso-carencia-");
  t.after(() => rmSync(p, { recursive: true, force: true }));
  return p;
};
const gravar = (pasta, saida, min, procedencia = "observado") => logEventos.registrar({ ciclo: CV, ...saida }, { procedencia, quando: em(min), pasta });
const vida = (pasta, estado, min) => {
  const j = vigia.janelaDoSinal(estado);
  gravar(pasta, vigia.sinalDeVida({ ciclo: CV, estado, intervaloMin: j ? j.de : 30, fase: "F3", agora: em(min) }), min);
};
const pergunta = (pasta, min, decisao = DECISAO) =>
  gravar(pasta, { acao: "pergunta", motivo: "task-sensivel", decisao, destinatario: "operador", textoSha256: "a".repeat(64), fase: "F3", task: "T15", tentativa: 1 }, min, "intencao");
const canal = (t) => {
  const cfg = pastaTmp(t);
  const arquivoModo = path.join(cfg, "modo");
  const arquivoTopico = path.join(cfg, "topico");
  writeFileSync(arquivoModo, "ligado\n");
  writeFileSync(arquivoTopico, "topico-de-teste\n");
  const enviados = [];
  const limpos = [];
  return {
    arquivoModo,
    arquivoTopico,
    enviados,
    limpos,
    enviar: async (a) => (enviados.push(a), { ok: true, motivo: null }),
    limpar: async (a) => (limpos.push(a), { ok: true, motivo: null }),
  };
};
const linhasDe = (pasta) => logEventos.lerLog(logEventos.arquivoDoLog(CV, pasta));

test("a carencia da pergunta e a da linha de base", () => {
  assert.equal(BOTOES.carenciaPerguntaMin, 8);
});

test("pergunta respondida dentro da carencia nao avisa", async (t) => {
  const pasta = pastaTmp(t);
  const c = canal(t);
  vida(pasta, "livre", 0);
  pergunta(pasta, 1);
  const passar = (min, respondidasDe) => checarTodos({ pastaDoLog: pasta, agora: em(min), ...c, repo: "/repo", respondidasDe });
  // 4 min depois de aberta: dentro da carência, nada soa
  const a = await passar(5, async () => new Set());
  assert.equal(c.enviados.length, 0);
  assert.equal(a.ciclos[0].motivo, "carencia-da-pergunta");
  // o operador responde dentro da carência: passada seguinte (já fora dela) também não avisa
  const b = await passar(12, async () => new Set([DECISAO]));
  assert.equal(c.enviados.length, 0, "respondida: nunca avisou");
  assert.equal(b.ciclos[0].avisar, false);
  assert.equal(c.limpos.length, 0, "sem aviso entregue, nada a limpar");
});

test("pergunta aberta depois da carencia avisa uma vez", async (t) => {
  const pasta = pastaTmp(t);
  const c = canal(t);
  vida(pasta, "livre", 0);
  pergunta(pasta, 1);
  const passar = (min) => checarTodos({ pastaDoLog: pasta, agora: em(min), ...c, repo: "/repo", respondidasDe: async () => new Set() });
  await passar(8);
  assert.equal(c.enviados.length, 0, "7 min depois de aberta: dentro da carencia");
  await passar(10);
  assert.equal(c.enviados.length, 1, "passou da carência");
  assert.equal(c.enviados[0].sequencia, sequenciaDoAviso(vigia.perguntaAberta(linhasDe(pasta)).ref));
  await passar(11);
  assert.equal(c.enviados.length, 1, "o lembrete segue o prazo próprio");
});

test("resposta gravada fecha a espera mesmo com a vida em outro estado", async (t) => {
  const pasta = pastaTmp(t);
  vida(pasta, "livre", 0);
  pergunta(pasta, 1);
  const linhas = linhasDe(pasta);
  const aberta = vigia.decidir({ linhas, agora: em(20) });
  assert.equal(aberta.situacao, "esperando-operador");
  assert.equal(aberta.avisar, true);
  // respondida, com o último vida ainda em `livre` (a condutora não gravou o seguinte): sem aviso de pergunta
  const fechada = vigia.decidir({ linhas, agora: em(20), respondidas: new Set([DECISAO]) });
  assert.notEqual(fechada.situacao, "esperando-operador");
  assert.equal(fechada.avisar, false);
  // vida em `pergunta`: a espera fecha por inteiro, sem queda
  const pasta2 = pastaTmp(t);
  vida(pasta2, "pergunta", 0);
  pergunta(pasta2, 1);
  const d = vigia.decidir({ linhas: linhasDe(pasta2), agora: em(600), respondidas: new Set([DECISAO]) });
  assert.equal(d.motivo, "pergunta-respondida");
  assert.equal(d.avisar, false);
  assert.equal(d.situacao, "vivo");
});

test("a resposta da mesma pergunta reemitida com outro nonce fecha a espera", () => {
  const pasta = pastaTmp({ after() {} });
  try {
    vida(pasta, "pergunta", 0);
    pergunta(pasta, 1, "d-1111111111111111");
    pergunta(pasta, 20, "d-2222222222222222");
    const d = vigia.decidir({ linhas: linhasDe(pasta), agora: em(60), respondidas: new Set(["d-1111111111111111"]) });
    assert.equal(d.motivo, "pergunta-respondida");
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});

test("o aviso ja entregue e limpo no celular quando a pergunta e respondida, uma vez", async (t) => {
  const pasta = pastaTmp(t);
  const c = canal(t);
  vida(pasta, "livre", 0);
  pergunta(pasta, 1);
  await checarTodos({ pastaDoLog: pasta, agora: em(10), ...c, repo: "/repo", respondidasDe: async () => new Set() });
  assert.equal(c.enviados.length, 1);
  const seq = c.enviados[0].sequencia;
  const respondida = async () => new Set([DECISAO]);
  const r = await checarTodos({ pastaDoLog: pasta, agora: em(30), ...c, repo: "/repo", respondidasDe: respondida });
  assert.equal(r.ciclos[0].limpou, true);
  assert.equal(c.limpos.length, 1);
  assert.equal(c.limpos[0].sequencia, seq, "limpa a mesma sequência do aviso");
  assert.equal(c.limpos[0].topico, "topico-de-teste");
  assert.ok(linhasDe(pasta).some((l) => l.acao === "aviso-limpo"), "o log guarda a limpeza");
  await checarTodos({ pastaDoLog: pasta, agora: em(40), ...c, repo: "/repo", respondidasDe: respondida });
  assert.equal(c.limpos.length, 1, "limpa uma vez só");
  assert.equal(c.enviados.length, 1, "e não avisa de novo");
});

test("limpeza que o canal recusa tenta de novo na passada seguinte", async (t) => {
  const pasta = pastaTmp(t);
  const c = canal(t);
  vida(pasta, "livre", 0);
  pergunta(pasta, 1);
  await checarTodos({ pastaDoLog: pasta, agora: em(10), ...c, repo: "/repo", respondidasDe: async () => new Set() });
  let falha = true;
  const limpar = async (a) => (c.limpos.push(a), falha ? { ok: false, motivo: "http-500" } : { ok: true, motivo: null });
  const respondida = async () => new Set([DECISAO]);
  const r1 = await checarTodos({ pastaDoLog: pasta, agora: em(30), ...c, limpar, repo: "/repo", respondidasDe: respondida });
  assert.equal(r1.ciclos[0].limpou, false);
  falha = false;
  const r2 = await checarTodos({ pastaDoLog: pasta, agora: em(31), ...c, limpar, repo: "/repo", respondidasDe: respondida });
  assert.equal(r2.ciclos[0].limpou, true);
  assert.equal(c.limpos.length, 2);
});

test("constante nova cita a medida de origem", () => {
  const texto = readFileSync(path.resolve(AQUI, "..", "botoes.mjs"), "utf8");
  const i = texto.indexOf("carenciaPerguntaMin:");
  assert.ok(i > 0, "a constante existe");
  const doc = texto.slice(texto.lastIndexOf("/**", i), i);
  assert.match(doc, /Origem:[\s\S]*linha-de-base-T2[\s\S]*19\/12\/2026/, "cita a nota e a data da medida");
  assert.match(doc, /Muda quando:/);
  assert.equal(BOTOES.carenciaPerguntaMin, 8, "o valor da linha de base");
});
