/**
 * vigia-pergunta-identidade.test.mjs — a identidade da pergunta aberta na checagem de fora
 * (hotfix vigia-de-fora-avisa-pergunta, achados da revisão): a mesma pergunta não avisa de novo
 * quando o nonce muda com o HEAD, quando um sinal de vida trabalhando entra no meio, ou quando o
 * registro chega depois do sinal de vida em `pergunta`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { BOTOES } from "../botoes.mjs";
import * as logEventos from "../log-eventos.mjs";
import * as vigia from "../vigia.mjs";
import { checarTodos } from "../vigia-de-fora.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

// Estes testes medem outra regra (identidade, dobra, teto); a carência do primeiro aviso é testada em aviso-carencia.test.mjs.
const SEM_CARENCIA = { ...BOTOES, carenciaPerguntaMin: 0 };
const CV = "TESTE-1-vigia";
const T0 = Date.parse("2026-11-14T12:00:00.000Z");
const em = (min) => new Date(T0 + min * 60_000).toISOString();
const pastaTmp = (t) => {
  const p = pastaTemporaria("vigia-pergunta-");
  t.after(() => rmSync(p, { recursive: true, force: true }));
  return p;
};
const gravar = (pasta, saida, min, procedencia = "observado") => logEventos.registrar({ ciclo: CV, ...saida }, { procedencia, quando: em(min), pasta });
const vida = (pasta, estado, min) => {
  const j = vigia.janelaDoSinal(estado);
  gravar(pasta, vigia.sinalDeVida({ ciclo: CV, estado, intervaloMin: j ? j.de : 30, fase: "F2", agora: em(min) }), min);
};
const pergunta = (pasta, min, { decisao, motivo = "task-sensivel", task = "T7", tentativa = 1 }) =>
  gravar(pasta, { acao: "pergunta", motivo, decisao, destinatario: "operador", textoSha256: "a".repeat(64), fase: "F2", task, tentativa }, min, "intencao");
const canal = (t) => {
  const cfg = pastaTmp(t);
  const arquivoModo = path.join(cfg, "modo");
  const arquivoTopico = path.join(cfg, "topico");
  writeFileSync(arquivoModo, "ligado\n");
  writeFileSync(arquivoTopico, "topico-de-teste\n");
  const enviados = [];
  return { arquivoModo, arquivoTopico, enviados, enviar: async (a) => (enviados.push(a), { ok: true, motivo: null }) };
};

test("a mesma pergunta com outro nonce (outro id de decisão) não avisa de novo", async (t) => {
  const pasta = pastaTmp(t);
  const c = canal(t);
  vida(pasta, "livre", 0);
  pergunta(pasta, 1, { decisao: "d-1111111111111111" });
  const passar = (min) => checarTodos({ pastaDoLog: pasta, agora: em(min), ...c, repo: null }, SEM_CARENCIA);
  await passar(5);
  assert.equal(c.enviados.length, 1);
  // o HEAD andou: o `proximo` reemite a mesma parada com nonce novo
  pergunta(pasta, 20, { decisao: "d-2222222222222222" });
  await passar(25);
  assert.equal(c.enviados.length, 1, "mesmo motivo, fase, task e tentativa: mesma pergunta");
  // outra task é outra pergunta
  pergunta(pasta, 30, { decisao: "d-3333333333333333", task: "T8" });
  await passar(35);
  assert.equal(c.enviados.length, 2);
});

test("sinal de vida trabalhando no meio da espera não faz a mesma pergunta avisar de novo", async (t) => {
  const pasta = pastaTmp(t);
  const c = canal(t);
  vida(pasta, "livre", 0);
  pergunta(pasta, 1, { decisao: "d-1111111111111111" });
  const passar = (min) => checarTodos({ pastaDoLog: pasta, agora: em(min), ...c, repo: null }, SEM_CARENCIA);
  await passar(5);
  vida(pasta, "operaria", 10);
  await passar(15);
  pergunta(pasta, 40, { decisao: "d-4444444444444444" });
  await passar(45);
  assert.equal(c.enviados.length, 1, "o aviso já dado conta, ainda que a espera tenha recomeçado");
  // o lembrete segue o relógio do primeiro aviso
  await passar(5 + BOTOES.lembretePerguntaMin);
  assert.equal(c.enviados.length, 2);
});

test("sinal de vida em pergunta antes do registro: o registro que chega depois herda o aviso", async (t) => {
  const pasta = pastaTmp(t);
  const c = canal(t);
  vida(pasta, "livre", 0);
  vida(pasta, "pergunta", 5);
  const passar = (min) => checarTodos({ pastaDoLog: pasta, agora: em(min), ...c, repo: null }, SEM_CARENCIA);
  await passar(6);
  assert.equal(c.enviados.length, 1, "avisa pela chave do sinal");
  pergunta(pasta, 7, { decisao: "d-1111111111111111" });
  await passar(11);
  assert.equal(c.enviados.length, 1, "o registro da mesma espera não é pergunta nova");
});

test("sinal trabalhando e sinal de pergunta no mesmo instante: vale a ordem do log", async (t) => {
  const pasta = pastaTmp(t);
  const c = canal(t);
  vida(pasta, "livre", 0);
  vida(pasta, "pergunta", 0);
  const r = await checarTodos({ pastaDoLog: pasta, agora: em(5), ...c, repo: null }, SEM_CARENCIA);
  assert.equal(r.ciclos[0].situacao, "esperando-operador");
  assert.equal(c.enviados.length, 1);
});

test("o teto da pergunta é por ciclo: pergunta em laço num ciclo não cala a de outro", async (t) => {
  const pasta = pastaTmp(t);
  const c = canal(t);
  const OUTRO = "TESTE-2-outro";
  vida(pasta, "livre", 0);
  for (let i = 0; i < BOTOES.tetoAvisosPerguntaPorDia + 2; i++) {
    pergunta(pasta, 1 + i * 6, { decisao: `d-${String(i).padStart(16, "0")}`, task: `T${10 + i}` });
    await checarTodos({ pastaDoLog: pasta, agora: em(2 + i * 6), ...c, repo: null }, SEM_CARENCIA);
  }
  assert.equal(c.enviados.length, BOTOES.tetoAvisosPerguntaPorDia, "o laço para no teto do ciclo");
  logEventos.registrar(vigia.sinalDeVida({ ciclo: OUTRO, estado: "pergunta", intervaloMin: 30, agora: em(100) }), { procedencia: "observado", quando: em(100), pasta });
  const r = await checarTodos({ pastaDoLog: pasta, agora: em(101), ...c, repo: null }, SEM_CARENCIA);
  assert.equal(r.ciclos.find((x) => x.ciclo === OUTRO).enviado, true);
  assert.equal(r.ciclos.find((x) => x.ciclo === CV).motivo, "teto-da-pergunta");
});

test("duas perguntas diferentes da mesma tentativa (texto outro) avisam cada uma, mesmo depois de respondida a primeira", async (t) => {
  const pasta = pastaTmp(t);
  const c = canal(t);
  vida(pasta, "livre", 0);
  const daFilha = (min, decisao, texto) =>
    gravar(pasta, { acao: "pergunta", motivo: "pergunta-da-filha", decisao, destinatario: "operador", textoSha256: texto.repeat(64), fase: "F2", task: "T7", tentativa: 1 }, min, "intencao");
  daFilha(1, "d-1111111111111111", "a");
  const passar = (min) => checarTodos({ pastaDoLog: pasta, agora: em(min), ...c, repo: null }, SEM_CARENCIA);
  await passar(5);
  vida(pasta, "operaria", 30);
  daFilha(60, "d-2222222222222222", "b");
  await passar(65);
  assert.equal(c.enviados.length, 2, "pergunta nova da mesma tentativa avisa na hora");
  // a reemissão da segunda (nonce novo, mesmo texto) segue a mesma
  daFilha(80, "d-3333333333333333", "b");
  await passar(85);
  assert.equal(c.enviados.length, 2);
});
