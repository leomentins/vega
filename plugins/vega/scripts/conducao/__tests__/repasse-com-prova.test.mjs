// repasse-com-prova.test.mjs — VEGA-39 T19 (AC-VEGA39-7; D-VEGA39-29). A resposta do operador
// repassada pela maestra, com o recibo conferido por `get_event`, ganha prova de origem; o recibo não
// custa redigitação nem caça ao uuid, e o bloco chega à maestra pelo registro.
//
// Casos: o repasse `RESPOSTA <p-…>` + `Recibo:` (sem letra) pareia pelo texto do evento conferido e
// grava a origem; sem o `get_event`, segue `origem-sem-prova`; um evento `27a 28a` prova as duas
// perguntas (o `get_event` chamado uma vez); `D91-D92-D93 (a)` é a escolha `a` de cada item; a
// resposta provada substitui a gravada sem prova, e a gravada com prova segue sem troca; `supersedes`
// de conteúdo idêntico abre com id novo; `bloco` devolve o bloco com a marca; `recibo` devolve o
// uuid da última mensagem do operador. Fixture sintética: nenhum dado de paciente.
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, test } from "node:test";

import { exigirRespostaDaMaestra } from "../consentimento.mjs";
import { ErroPlano } from "../ler-plano.mjs";
import { escolhasDoTexto } from "../../pergunta/escolhas.mjs";
import { origemEfetiva, perguntaDoAutorizar } from "../../pergunta/prova.mjs";
import { aberturasDoTurno, parearTranscript } from "../../pergunta/pareador.mjs";
import { abrir, bloco, interpretarResposta, principal, recibo, responder } from "../../pergunta/comando.mjs";
import { tabelaPadrao } from "../../pergunta/destinatarios.mjs";
import { COORDENADAS_DE_TESTE, pecasDuble, registroBancoDuble } from "../../pergunta/__tests__/dubles.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const pastas = [];
afterEach(() => {
  while (pastas.length) rmSync(pastas.pop(), { recursive: true, force: true });
});

const CONDUTORA = "zz-teste-condutora-t19";
const MAESTRA = "session_zzmaestrat19";
const EVENTO = "e0000000-0000-4000-8000-000000000019";
const CICLO = "VEGA-39-taxonomia-e-sim-que-aprende";
const P27 = "p-0000000000000027";
const P28 = "p-0000000000000028";
const P91 = "p-0000000000000091";
const T = (m) => `2026-12-14T12:${String(m).padStart(2, "0")}:00.000Z`;

function aberturaDe(pergunta_id, numeros) {
  return {
    evento: "abertura",
    pergunta_id,
    sessao: CONDUTORA,
    ciclo: CICLO,
    carimbo: T(0),
    item: numeros.length === 1 ? `D${numeros[0]}` : `D${numeros[0]}-D${numeros.at(-1)}`,
    titulo: "decisao de teste",
    papel: "operador",
    rota: { para: { papel: "operador", mandato: "engenharia" } },
    itens: numeros.map((numero) => ({ numero, titulo: `decisao ${numero}`, opcoes: [{ letra: "a", texto: "uma" }, { letra: "b", texto: "outra" }] })),
  };
}

const marca = (uuid, quando, ids) => ({
  type: "assistant",
  uuid,
  sessionId: CONDUTORA,
  timestamp: quando,
  message: { role: "assistant", content: [{ type: "text", text: ids.map((p) => `bloco\n<!-- pergunta ${p} -->`).join("\n") }] },
});
const repasse = (uuid, quando, pergunta_id) => ({
  type: "user",
  uuid,
  sessionId: CONDUTORA,
  timestamp: quando,
  message: { role: "user", content: `<cross-session-message from-session="${MAESTRA}">RESPOSTA ${pergunta_id}\nRecibo: ${MAESTRA} ${EVENTO}</cross-session-message>` },
});
const chamadaGetEvent = (uuid, quando) => ({
  type: "assistant",
  uuid,
  sessionId: CONDUTORA,
  timestamp: quando,
  message: { role: "assistant", content: [{ type: "tool_use", id: "tu-get-event-t19", name: "mcp__claude-code-remote__get_event", input: { session_id: MAESTRA, event_uuid: EVENTO } }] },
});
/** O resultado do `get_event`: o evento do operador, com um print colado (bloco de imagem) e o texto. */
const resultadoGetEvent = (uuid, quando, texto) => ({
  type: "user",
  uuid,
  sessionId: CONDUTORA,
  timestamp: quando,
  message: {
    role: "user",
    content: [
      {
        type: "tool_result",
        tool_use_id: "tu-get-event-t19",
        content: JSON.stringify({
          ccr: {
            data: [
              {
                created_at: T(1),
                user: {
                  uuid: EVENTO,
                  internal_anthropic_catchall: { message: { role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo=" } }, { type: "text", text: texto }] } },
                },
              },
            ],
          },
        }),
      },
    ],
  },
});

/** Grava o transcript da condutora numa pasta de projetos e devolve `{ arquivo, entradas, achar }`. */
function transcript(entradas) {
  const raiz = pastaTemporaria("t19-repasse-");
  pastas.push(raiz);
  const pasta = path.join(raiz, "projects", "zz-projeto");
  mkdirSync(pasta, { recursive: true });
  const arquivo = path.join(pasta, `${CONDUTORA}.jsonl`);
  writeFileSync(arquivo, entradas.map((e) => JSON.stringify(e)).join("\n") + "\n");
  return { arquivo, entradas, achar: (s) => (s === CONDUTORA ? arquivo : null) };
}

/** O pareador sobre o transcript: as `autoria` e `resposta` que ele grava. */
function parear(t, aberturas) {
  const doTurno = aberturasDoTurno(t.entradas, aberturas, { sessao: CONDUTORA });
  return parearTranscript(t.entradas, { sessao: CONDUTORA, transcript: t.arquivo, desde: 0, aberturas: doTurno }).eventos;
}

const perguntasDe = (eventos, achar) => ({ origemEfetiva: (id) => origemEfetiva(id, { eventos, achar }) });

describe("o repasse da maestra com recibo conferido grava a origem", () => {
  test("RESPOSTA sem letra + Recibo + get_event (com imagem no evento): digitado-no-hub-conferido, e o resposta-da-maestra aplica", () => {
    const ab = aberturaDe(P27, [27]);
    const t = transcript([marca("m1", T(0), [P27]), repasse("r1", T(2), P27), chamadaGetEvent("c1", T(3)), resultadoGetEvent("g1", T(3), "27a")]);
    const gravados = parear(t, [ab]);
    const autoria = gravados.find((e) => e.evento === "autoria");
    assert.equal(autoria?.origem_resposta, "digitado-no-hub-conferido");
    assert.equal(autoria.prova, `get_event:${MAESTRA}#g1`);
    assert.deepEqual(autoria.escolhas, [{ numero: 27, letra: "a" }]);
    const eventos = [ab, ...gravados];
    assert.equal(origemEfetiva(P27, { eventos, achar: t.achar }).origem, "digitado-no-hub-conferido");
    const r = exigirRespostaDaMaestra({ perguntas: perguntasDe(eventos, t.achar), pergunta_id: P27, maestra: MAESTRA });
    assert.equal(r.origem, "digitado-no-hub-conferido");
    assert.equal(r.recibo, `${MAESTRA} ${EVENTO}`);
  });

  test("o mesmo repasse sem o get_event do recibo segue origem-sem-prova", () => {
    const ab = aberturaDe(P27, [27]);
    const t = transcript([marca("m1", T(0), [P27]), repasse("r1", T(2), P27)]);
    const gravados = parear(t, [ab]);
    assert.equal(gravados.filter((e) => e.evento === "autoria").length, 0, "sem get_event, nada pareia");
    // A condutora gravou a resposta pelo `responder` (origem agente): a origem segue sem prova.
    const resposta = { evento: "resposta", pergunta_id: P27, sessao: CONDUTORA, carimbo: T(4), resposta_literal: "27a", escolhas: [{ numero: 27, letra: "a" }], origem_resposta: "agente" };
    const eventos = [ab, resposta, ...gravados];
    assert.equal(origemEfetiva(P27, { eventos, achar: t.achar }).origem, "agente");
    assert.throws(() => exigirRespostaDaMaestra({ perguntas: perguntasDe(eventos, t.achar), pergunta_id: P27, maestra: MAESTRA }), (e) => e instanceof ErroPlano && e.codigo === "origem-sem-prova");
  });

  test("o evento que o get_event devolve sem a escolha da pergunta não prova", () => {
    const ab = aberturaDe(P27, [27]);
    const t = transcript([marca("m1", T(0), [P27]), repasse("r1", T(2), P27), chamadaGetEvent("c1", T(3)), resultadoGetEvent("g1", T(3), "a")]);
    assert.equal(parear(t, [ab]).filter((e) => e.evento === "autoria").length, 0, "a letra sozinha no hub não diz a que pergunta responde");
  });
});

describe("um evento com vários números é recibo de cada pergunta", () => {
  test("27a 28a num evento só, dois repasses com o mesmo recibo e um get_event: as duas provadas", () => {
    const a27 = aberturaDe(P27, [27]);
    const a28 = aberturaDe(P28, [28]);
    const t = transcript([
      marca("m1", T(0), [P27, P28]),
      repasse("r1", T(2), P27),
      chamadaGetEvent("c1", T(3)),
      resultadoGetEvent("g1", T(3), "27a 28a"),
      repasse("r2", T(4), P28),
    ]);
    const gravados = parear(t, [a27, a28]);
    const eventos = [a27, a28, ...gravados];
    for (const [p, n] of [[P27, 27], [P28, 28]]) {
      const autoria = gravados.find((e) => e.evento === "autoria" && e.pergunta_id === p);
      assert.equal(autoria?.origem_resposta, "digitado-no-hub-conferido", `${p}: o segundo número do evento não sai recibo-nao-conferido`);
      assert.deepEqual(autoria.escolhas, [{ numero: n, letra: "a" }]);
      assert.equal(origemEfetiva(p, { eventos, achar: t.achar }).origem, "digitado-no-hub-conferido");
      assert.equal(exigirRespostaDaMaestra({ perguntas: perguntasDe(eventos, t.achar), pergunta_id: p, maestra: MAESTRA }).origem, "digitado-no-hub-conferido");
    }
  });

  test("D91-D92-D93 (a) é a escolha a de cada item, também no responder", () => {
    assert.deepEqual(escolhasDoTexto("D91-D92-D93 (a)").escolhas, [91, 92, 93].map((numero) => ({ numero, letra: "a" })));
    assert.deepEqual(escolhasDoTexto("82a \nD91-…-D95 (a)").escolhas.map((e) => `${e.numero}${e.letra}`), ["82a", "91a", "92a", "93a", "94a", "95a"]);
    assert.deepEqual(escolhasDoTexto("16 a 23").escolhas, [], "número, letra e número sem hífen segue texto");
    const itens = [91, 92, 93].map((numero) => ({ numero, opcoes: [{ letra: "a" }, { letra: "b" }] }));
    const lida = interpretarResposta("D91-D92-D93 (a)", itens);
    assert.equal(lida.tipo, "opcao");
    assert.deepEqual(lida.ecoada, ["D91a", "D92a", "D93a"]);
  });
});

describe("a resposta provada substitui a gravada sem prova", () => {
  const a91 = aberturaDe(P91, [91, 92, 93]);
  const texto = "82a \nD91-D92-D93 (a)";
  // A gravada sem prova do caso do ATRM-60: o recibo de outra pergunta, gravado aqui como texto livre.
  const SEM_PROVA = { evento: "resposta", pergunta_id: P91, sessao: CONDUTORA, carimbo: T(2), resposta_literal: "82a", escolhas: [], alternativa_livre: true, origem_resposta: "agente" };
  const montar = () => transcript([marca("m1", T(0), [P91]), repasse("r1", T(2), P91), chamadaGetEvent("c1", T(3)), resultadoGetEvent("g1", T(3), texto)]);

  test("a gravada como texto livre, sem prova, cede à autoria provada com as escolhas dela", () => {
    const t = montar();
    const autorias = parear(t, [a91]).filter((e) => e.evento === "autoria");
    assert.equal(autorias[0]?.origem_resposta, "digitado-no-hub-conferido");
    const eventos = [a91, SEM_PROVA, ...autorias];
    const o = origemEfetiva(P91, { eventos, achar: t.achar });
    assert.equal(o.origem, "digitado-no-hub-conferido");
    assert.equal(o.substituida, true);
    assert.deepEqual(o.escolhas, [91, 92, 93].map((numero) => ({ numero, letra: "a" })));
    assert.deepEqual(perguntaDoAutorizar(P91, { eventos, achar: t.achar }).escolhas, o.escolhas);
    const r = exigirRespostaDaMaestra({ perguntas: perguntasDe(eventos, t.achar), pergunta_id: P91, maestra: MAESTRA });
    assert.deepEqual(r.escolhas, o.escolhas);
  });

  test("a gravada com prova segue sem troca", () => {
    const t = montar();
    const autorias = parear(t, [a91]).filter((e) => e.evento === "autoria");
    const provada = { evento: "resposta", pergunta_id: P91, sessao: CONDUTORA, carimbo: T(4), resposta_literal: "D91a D92a", escolhas: [{ numero: 91, letra: "a" }, { numero: 92, letra: "a" }], origem_resposta: "agente" };
    const o = origemEfetiva(P91, { eventos: [a91, provada, ...autorias], achar: t.achar });
    assert.equal(o.origem, "digitado-no-hub-conferido");
    assert.equal(o.substituida, undefined, "a gravada que se prova não é trocada");
    assert.equal(o.escolhas, undefined);
  });

  test("autoria com escolhas que o evento não traz não substitui", () => {
    const t = montar();
    const autorias = parear(t, [a91])
      .filter((e) => e.evento === "autoria")
      .map((e) => ({ ...e, escolhas: [{ numero: 91, letra: "b" }] }));
    assert.equal(origemEfetiva(P91, { eventos: [a91, SEM_PROVA, ...autorias], achar: t.achar }).origem, "agente");
  });
});

const destinatarios = tabelaPadrao();
function perguntaDe() {
  return {
    sessao: "zz-test-sessao-t19",
    ciclo: CICLO,
    pergunta: {
      numero: 6,
      assunto: "tela de repasse",
      papel: "operador",
      has_patient_data: false,
      itens: [
        {
          titulo: "decisao 6",
          contexto: "o plano pede tela nova; o app ja tem uma",
          opcoes: [
            { texto: "evoluir a tela existente", pro: "ganho", contra: "custo" },
            { texto: "criar a nova e aposentar a velha", pro: "ganho", contra: "custo" },
          ],
          recomendada: "a",
          motivo: "mesmo resultado, sem tela duplicada",
          coordenadas: COORDENADAS_DE_TESTE,
        },
      ],
    },
  };
}
const banco = () => registroBancoDuble(pecasDuble().pecas);

describe("supersedes, bloco e recibo", () => {
  test("supersedes sobre pergunta respondida de conteúdo idêntico abre com id novo, sem mudar o assunto", async () => {
    const b = banco();
    const primeira = await abrir(perguntaDe(), { registro: b.registro, destinatarios, carimbo: T(0) });
    await responder({ pergunta_id: primeira.pergunta_id, literal: "D6a" }, { registro: b.registro });
    const nova = await abrir({ ...perguntaDe(), supersedes: primeira.pergunta_id }, { registro: b.registro, destinatarios, carimbo: T(5) });
    assert.notEqual(nova.pergunta_id, primeira.pergunta_id);
    const ab = b.linhas.find((l) => l.evento === "abertura" && l.pergunta_id === nova.pergunta_id);
    assert.equal(ab.supersedes, primeira.pergunta_id);
    assert.equal(ab.assunto, "tela de repasse");
    const de_novo = await abrir({ ...perguntaDe(), supersedes: primeira.pergunta_id }, { registro: b.registro, destinatarios, carimbo: T(6) });
    assert.equal(de_novo.pergunta_id, nova.pergunta_id, "a mesma superação dá o mesmo id");
  });

  test("bloco devolve o bloco da pergunta registrada, com a marca, igual ao do abrir", async () => {
    const b = banco();
    const aberta = await abrir(perguntaDe(), { registro: b.registro, destinatarios, carimbo: T(0) });
    const r = await bloco({ pergunta_id: aberta.pergunta_id }, { registro: b.registro, destinatarios });
    assert.match(r.texto, new RegExp(`<!-- pergunta ${aberta.pergunta_id} -->$`));
    assert.equal(r.texto, aberta.texto);
    await assert.rejects(bloco({ pergunta_id: "p-ffffffffffffffff" }, { registro: b.registro, destinatarios }), /sem abertura/);
  });

  test("recibo devolve o uuid da última mensagem do operador num arquivo de eventos de amostra", async () => {
    const ev = (uuid, quando, content, extra = {}) => ({ created_at: quando, user: { uuid, internal_anthropic_catchall: { message: { role: "user", content }, ...extra } } });
    const amostra = {
      ccr: {
        data: [
          ev("u-antiga", T(1), "27a"),
          ev("u-operador", T(3), [{ type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo=" } }, { type: "text", text: "27a 28a" }]),
          ev("u-ferramenta", T(4), [{ type: "tool_result", tool_use_id: "x", content: "ok" }]),
          ev("u-outra-sessao", T(5), `<cross-session-message from-session="${CONDUTORA}">PERGUNTA ${P27}</cross-session-message>`),
          ev("u-sintetica", T(6), "continuar", { isSynthetic: true }),
        ],
        has_more: false,
      },
    };
    const embrulhado = `<other-session nonce="zz" untrusted="true">\nAnother Claude session's record (JSON):\n${JSON.stringify(amostra)}\n</other-session nonce="zz">`;
    for (const texto of [JSON.stringify(amostra), embrulhado]) {
      const r = recibo(texto);
      assert.equal(r.evento, "u-operador");
      assert.equal(r.texto, "27a 28a");
    }
    assert.throws(() => recibo(JSON.stringify({ ccr: { data: [ev("u-x", T(1), [{ type: "tool_result", tool_use_id: "x", content: "ok" }])] } })), /nenhuma mensagem do operador/);
    // Pelo CLI: o arquivo salvo da ferramenta.
    const raiz = pastaTemporaria("t19-recibo-");
    pastas.push(raiz);
    const arquivo = path.join(raiz, "list_events.txt");
    writeFileSync(arquivo, embrulhado);
    let saida = "";
    const codigo = await principal(["recibo", "--eventos", arquivo, "--json"], { stdout: { write: (s) => (saida += s) }, stderr: { write() {} } });
    assert.equal(codigo, 0);
    assert.equal(JSON.parse(saida).evento, "u-operador");
  });
});
