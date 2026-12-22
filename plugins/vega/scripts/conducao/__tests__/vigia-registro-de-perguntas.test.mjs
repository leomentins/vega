/**
 * vigia-registro-de-perguntas.test.mjs — o registro de perguntas é fonte do aviso para a pergunta
 * que nenhum log da condução vê (VEGA-34 T6, AC-VEGA34-2 e AC-VEGA34-4, D-VEGA34-6).
 * Fixtures sintéticas; a fonte do registro entra injetada, sem tocar o banco.
 *
 * NOMES DE TESTE SAO CONTRATO: conferidos por `assert-test-names.mjs --file/--name`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { BOTOES } from "../botoes.mjs";
import * as logEventos from "../log-eventos.mjs";
import * as vigia from "../vigia.mjs";
import { aindaEsperando, checarTodos } from "../vigia-de-fora.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const T0 = Date.parse("2026-12-22T12:00:00.000Z");
const em = (min) => new Date(T0 + min * 60_000).toISOString();
const AVULSA = "p-aaaaaaaaaaaaaaaa";
const DO_CICLO = "p-bbbbbbbbbbbbbbbb";
const CV = "TESTE-1-com-log";
const pastaTmp = (t) => {
  const p = pastaTemporaria("vigia-registro-");
  t.after(() => rmSync(p, { recursive: true, force: true }));
  return p;
};
const canal = (t) => {
  const cfg = pastaTmp(t);
  const arquivoModo = path.join(cfg, "modo");
  const arquivoTopico = path.join(cfg, "topico");
  writeFileSync(arquivoModo, "ligado\n");
  writeFileSync(arquivoTopico, "topico-de-teste\n");
  const enviados = [];
  return { arquivoModo, arquivoTopico, enviados, enviar: async (a) => (enviados.push(a), { ok: true, motivo: null }), limpar: async () => ({ ok: true, motivo: null }) };
};
const aberta = (pergunta_id, ciclo, min) => ({ pergunta_id, ciclo, aberta_em: em(min) });
const doLogDaVigia = (pasta, pid) => logEventos.lerLog(logEventos.arquivoDoLog(pid, vigia.pastaDaVigia(pasta)));
const avisosGravados = (pasta, pid) => doLogDaVigia(pasta, pid).filter((l) => l.linha === "evento" && l.acao === vigia.ACAO_AVISO);
const passar = (pasta, c, min, abertasDe) => checarTodos({ pastaDoLog: pasta, agora: em(min), ...c, repo: "/repo", respondidasDe: async () => new Set(), abertasDe });

test("pergunta de sessão avulsa no registro avisa sem log da condução", async (t) => {
  const pasta = pastaTmp(t);
  const c = canal(t);
  const abertasDe = async () => [aberta(AVULSA, null, 0)];
  // Dentro da carência: espera, sem avisar.
  const cedo = await passar(pasta, c, 1, abertasDe);
  assert.equal(c.enviados.length, 0);
  assert.equal(cedo.ciclos[0].ciclo, AVULSA);
  assert.equal(cedo.ciclos[0].fonte, "registro");
  assert.equal(cedo.ciclos[0].motivo, "carencia-da-pergunta");
  // Passada a carência: avisa, no molde sem título nem texto, e grava o aviso no log da vigia pelo pergunta_id.
  const tarde = await passar(pasta, c, BOTOES.carenciaPerguntaMin + 1, abertasDe);
  assert.equal(tarde.ciclos[0].avisar, true);
  assert.equal(tarde.ciclos[0].enviado, true);
  assert.equal(c.enviados.length, 1);
  assert.match(c.enviados[0].titulo, new RegExp(`^Pergunta aberta: ${AVULSA}$`));
  assert.doesNotMatch(JSON.stringify(c.enviados[0]), /d-[0-9a-f]{8,}/, "o id opaco da decisão não vai ao celular");
  const gravados = avisosGravados(pasta, AVULSA);
  assert.equal(gravados.length, 1);
  assert.equal(gravados[0].atributos.ref, AVULSA);
  // A mesma pergunta não avisa de novo dentro do lembrete.
  await passar(pasta, c, BOTOES.carenciaPerguntaMin + 2, abertasDe);
  assert.equal(c.enviados.length, 1, "pergunta já avisada espera o lembrete");
});

test("pergunta de ciclo com log não duplica o aviso do registro", async (t) => {
  const pasta = pastaTmp(t);
  const c = canal(t);
  const g = (saida, min, procedencia = "intencao") => logEventos.registrar({ ciclo: CV, ...saida }, { procedencia, quando: em(min), pasta });
  g({ acao: "pergunta", motivo: "task-sensivel", decisao: "d-1111111111111111", destinatario: "operador", textoSha256: "a".repeat(64), fase: "F1", task: "T6", tentativa: 1 }, 0);
  const abertasDe = async () => [aberta(DO_CICLO, CV, 0), aberta(AVULSA, null, 0)];
  const r = await passar(pasta, c, BOTOES.carenciaPerguntaMin + 1, abertasDe);
  const fontes = r.ciclos.map((x) => [x.ciclo, x.fonte ?? "log"]);
  assert.deepEqual(fontes.sort(), [[AVULSA, "registro"], [CV, "log"]].sort(), "a pergunta do ciclo com log fica só com o log");
  assert.equal(doLogDaVigia(pasta, DO_CICLO).filter((l) => l.acao === vigia.ACAO_AVISO).length, 0, "nenhum aviso gravado para a do ciclo pelo registro");
  // Duas perguntas abertas juntas (a do log e a avulsa) sobem num aviso só, pela regra de agrupamento.
  assert.equal(c.enviados.length, 1, "agrupadas na mesma janela: um aviso só");
});

test("pergunta caducada ou dispensada no registro não avisa", async (t) => {
  const pasta = pastaTmp(t);
  const c = canal(t);
  // A fonte padrão (`abertasDoRegistro`) entrega só o que `aindaEsperando` deixa; a passada recebe esse recorte.
  const bruta = [
    { pergunta_id: AVULSA, ciclo: null, estado: "aberta", caducada: false, aberta_em: em(0) },
    { pergunta_id: "p-cccccccccccccccc", ciclo: null, estado: "aberta", caducada: true, aberta_em: em(-60 * 24 * 20) },
    { pergunta_id: "p-dddddddddddddddd", ciclo: null, estado: "dispensada", caducada: false, aberta_em: em(0) },
  ];
  bruta.push({ pergunta_id: "p-eeeeeeeeeeeeeeee", ciclo: null, estado: "destino-sem-ponteiro", caducada: false, aberta_em: em(0) });
  assert.deepEqual(aindaEsperando(bruta).map((a) => a.pergunta_id), [AVULSA], "o corte da fonte padrão");
  const abertasDe = async () => aindaEsperando(bruta);
  await passar(pasta, c, BOTOES.carenciaPerguntaMin + 1, abertasDe);
  assert.equal(c.enviados.length, 1, "só a aberta e em dia avisa");
  assert.equal(avisosGravados(pasta, "p-cccccccccccccccc").length, 0, "caducada fica fora");
  assert.equal(avisosGravados(pasta, "p-dddddddddddddddd").length, 0, "dispensada fica fora");
  assert.equal(avisosGravados(pasta, AVULSA).length, 1);
});

test("registro fora do ar não derruba a passada", async (t) => {
  const pasta = pastaTmp(t);
  const c = canal(t);
  const g = (saida, min, procedencia = "intencao") => logEventos.registrar({ ciclo: CV, ...saida }, { procedencia, quando: em(min), pasta });
  g({ acao: "pergunta", motivo: "task-sensivel", decisao: "d-1111111111111111", destinatario: "operador", textoSha256: "a".repeat(64), fase: "F1", task: "T6", tentativa: 1 }, 0);
  const r = await passar(pasta, c, BOTOES.carenciaPerguntaMin + 1, async () => {
    throw new Error("banco fora");
  });
  assert.equal(r.motivoRegistro, "registro-fora-do-ar");
  assert.equal(r.ciclos.length, 1, "a passada segue só com os logs");
  assert.equal(r.ciclos[0].ciclo, CV);
  assert.equal(r.ciclos[0].avisar, true);
  assert.equal(c.enviados.length, 1);
  const checagens = logEventos.lerLog(logEventos.arquivoDoLog("vigia-de-fora", vigia.pastaDaVigia(pasta))).filter((l) => l.linha === "evento" && l.acao === vigia.ACAO_CHECAGEM);
  assert.ok(checagens.some((l) => l.atributos?.motivo === "registro-fora-do-ar"), "o motivo vai na linha da checagem");
});
