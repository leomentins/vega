/**
 * resultado-salvo.test.mjs — o recibo confere quando o `get_event` passou do teto da ferramenta
 * (hotfix vega-recibo-com-imagens, 11/12/2026).
 *
 * Mensagem do operador com prints colados: o evento traz as imagens em base64, o resultado do
 * `get_event` passa de 800 mil caracteres, e o Claude Code salva o resultado num arquivo da sessão,
 * deixando no `tool_result` só o aviso com o caminho. O leitor do resultado lê esse arquivo — só o
 * que o harness gravou para a sessão e a chamada, com o tamanho declarado e sem escrita posterior —
 * e confere pelos blocos de texto do evento, como antes. Os casos rodam contra a porta do plugin e,
 * na fonte, contra a lib da Sistoli (paridade).
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as prova from "../prova.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, "..", "..", "..", "..", "..", "..");
const LIB = path.join(RAIZ, ".claude", "scripts", "estado", "lib", "pergunta.mjs");
const lib = existsSync(LIB) ? await import(pathToFileURL(LIB).href) : null;
const PORTAS = [["plugin", prova], ...(lib ? [["lib", lib]] : [])];

const SESSAO = "sessao-da-condutora";
const HUB = "session_hub";
const EVENTO = "ev-imagens";
const ABERTA = "2026-12-11T19:00:00.000Z";
const NO_HUB = "2026-12-11T19:56:38.981Z";
const RESULTADO_EM = "2026-12-11T19:56:58.030Z";
const IMAGEM = "A".repeat(200_000);

function eventoDoHub({ texto = "74b\nsegue o que vi nos prints", sintetico = false } = {}) {
  const message = { role: "user", content: [1, 2, 3].map(() => ({ type: "image", source: { type: "base64", media_type: "image/png", data: IMAGEM } })).concat([{ type: "text", text: texto }]) };
  if (sintetico) message.isSynthetic = true;
  return { ccr: { data: [{ created_at: NO_HUB, user: { uuid: EVENTO, internal_anthropic_catchall: { message } } }] } };
}

function embrulhado(ev) {
  return `<other-session nonce="abc" untrusted="true">\nAnother Claude session's record (JSON).\n    ${JSON.stringify(ev)}\n</other-session nonce="abc">`;
}

/** Monta `<config>/projects/<p>/<sessão>.jsonl` e o arquivo salvo; devolve `{ arquivo, aviso, entradas }`. */
function cenario(raiz, { conteudo = embrulhado(eventoDoHub()), declarado = null, pasta = null, nome = "mcp-claude-code-remote-get_event-1797019017969-n8m7s1.txt", semTranscript = false } = {}) {
  const projeto = path.join(raiz, ".claude-x", "projects", "-home-proj");
  mkdirSync(projeto, { recursive: true });
  if (!semTranscript) writeFileSync(path.join(projeto, `${SESSAO}.jsonl`), "");
  const dir = pasta ?? path.join(projeto, SESSAO, "tool-results");
  mkdirSync(dir, { recursive: true });
  const arquivo = path.join(dir, nome);
  writeFileSync(arquivo, conteudo);
  const quando = new Date(Date.parse(RESULTADO_EM) - 60);
  utimesSync(arquivo, quando, quando);
  const n = (declarado ?? conteudo.length).toLocaleString("en-US");
  const aviso = `Error: result (${n} characters across 4 lines) exceeds maximum allowed tokens. Output has been saved to ${arquivo}.\nFormat: Plain text\n- For targeted searches (find a string): use grep on the file directly.`;
  const entradas = [
    { uuid: "a-1", sessionId: SESSAO, type: "assistant", timestamp: "2026-12-11T19:56:57.183Z", message: { content: [{ type: "tool_use", id: "tu-1", name: "mcp__claude-code-remote__get_event", input: { session_id: HUB, event_uuid: EVENTO } }] } },
    { uuid: "u-1", sessionId: SESSAO, type: "user", timestamp: RESULTADO_EM, message: { content: [{ type: "tool_result", tool_use_id: "tu-1", content: aviso }] } },
  ];
  return { arquivo, aviso, entradas };
}

function ler(P, entradas) {
  const ch = P.chamadasDeGetEvent(entradas);
  for (const e of entradas) {
    const r = P.resultadoDoGetEvent(e, ch);
    if (r) return r;
  }
  return null;
}

const ESCOLHAS = [{ numero: 74, letra: "b" }];

for (const [nome, P] of PORTAS) {
  describe(`resultado do get_event salvo em arquivo (${nome})`, () => {
    test("evento com imagens salvo pelo harness: lê o arquivo e confere pelos blocos de texto", () => {
      const raiz = pastaTemporaria("rci-");
      const { entradas } = cenario(raiz);
      const r = ler(P, entradas);
      assert.equal(r.erro, false);
      assert.ok(r.evento, "o evento sai do arquivo salvo");
      assert.equal(r.chamada.evento, EVENTO);
      assert.equal(P.eventoDoHubConfere(r.evento, { escolhas: ESCOLHAS, abertaEm: ABERTA }), null);
    });

    test("a prova não afrouxa: evento sintético no arquivo segue sem conferir", () => {
      const raiz = pastaTemporaria("rci-");
      const { entradas } = cenario(raiz, { conteudo: embrulhado(eventoDoHub({ sintetico: true })) });
      assert.equal(P.eventoDoHubConfere(ler(P, entradas).evento, { escolhas: ESCOLHAS, abertaEm: ABERTA }), "nao-confere");
    });

    test("a prova não afrouxa: evento anterior à abertura segue sem conferir", () => {
      const raiz = pastaTemporaria("rci-");
      const { entradas } = cenario(raiz);
      assert.equal(P.eventoDoHubConfere(ler(P, entradas).evento, { escolhas: ESCOLHAS, abertaEm: "2026-12-11T20:00:00.000Z" }), "nao-confere");
    });

    test("arquivo fora da pasta tool-results da sessão não prova", () => {
      const raiz = pastaTemporaria("rci-");
      const { entradas } = cenario(raiz, { pasta: path.join(raiz, "outro-lugar", SESSAO, "tool-results") });
      assert.equal(ler(P, entradas).evento, null);
    });

    test("pasta de outra sessão não prova", () => {
      const raiz = pastaTemporaria("rci-");
      const { entradas } = cenario(raiz, { pasta: path.join(raiz, ".claude-x", "projects", "-home-proj", "outra-sessao", "tool-results") });
      assert.equal(ler(P, entradas).evento, null);
    });

    test("sem o transcript da sessão ao lado, não prova", () => {
      const raiz = pastaTemporaria("rci-");
      const { entradas } = cenario(raiz, { semTranscript: true });
      assert.equal(ler(P, entradas).evento, null);
    });

    test("arquivo de outra ferramenta não prova", () => {
      const raiz = pastaTemporaria("rci-");
      const { entradas } = cenario(raiz, { nome: "mcp-claude-code-remote-list_events-1-abc.txt" });
      assert.equal(ler(P, entradas).evento, null);
    });

    test("tamanho diferente do declarado no aviso não prova", () => {
      const raiz = pastaTemporaria("rci-");
      const conteudo = embrulhado(eventoDoHub());
      const { entradas } = cenario(raiz, { conteudo, declarado: conteudo.length + 1 });
      assert.equal(ler(P, entradas).evento, null);
    });

    test("arquivo reescrito depois do resultado não prova", () => {
      const raiz = pastaTemporaria("rci-");
      const { arquivo, entradas } = cenario(raiz);
      const depois = new Date(Date.parse(RESULTADO_EM) + 60_000);
      utimesSync(arquivo, depois, depois);
      assert.equal(ler(P, entradas).evento, null);
    });

    test("o aviso sem o arquivo segue ilegível (fail-closed)", () => {
      const raiz = pastaTemporaria("rci-");
      const { entradas } = cenario(raiz);
      entradas[1].message.content[0].content = entradas[1].message.content[0].content.replace("n8m7s1", "sumiu0");
      assert.equal(ler(P, entradas).evento, null);
    });
  });
}
