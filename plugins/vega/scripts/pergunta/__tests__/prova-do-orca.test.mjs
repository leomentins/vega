// prova-do-orca.test.mjs — VEGA-43 T23 (AC-VEGA43-16; D-VEGA43-16). A resposta digitada na tela do
// Orca prova pela marca `typedBy.by: host` do banco dele; comando, outra sessão, texto de antes,
// banco fabricado e letra diferente não provam. O banco de teste tem as duas tabelas que a prova lê,
// no formato do Orca 1.4.319.
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";

import { acharBancosDoOrca, origemEfetiva, pastaDoOrca, pastasDoOrca } from "../prova.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const sqlite = process.getBuiltinModule?.("node:sqlite");

const ID = "p-00000000000000c1";
const SESSAO = "11111111-2222-4333-8444-555555555555";
const ABERTA = "2026-12-22T10:00:00.000Z";
const DEPOIS = Date.parse("2026-12-22T10:05:00.000Z");
const ANTES = Date.parse("2026-12-22T09:55:00.000Z");

const abertura = (extra = {}) => ({
  evento: "abertura",
  pergunta_id: ID,
  sessao: SESSAO,
  carimbo: ABERTA,
  itens: [{ numero: 1, opcoes: [{ letra: "a" }, { letra: "b" }] }],
  ...extra,
});
const resposta = { evento: "resposta", pergunta_id: ID, sessao: SESSAO, item: "D1", resposta_literal: "D1a", origem_resposta: "agente" };

/** O transcript da sessão: o que o Orca entregou ao Claude. */
const entrega = { type: "user", sessionId: SESSAO, timestamp: "2026-12-22T10:05:01.000Z", promptSource: "sdk", message: { content: "D1a" } };

/** Cada caso: o item do banco, pelo id curto. */
const ITENS = {
  tela: { typedBy: { by: "host" } },
  comando: { typedBy: { by: "agent" } },
  semMarca: {},
  aparelho: { typedBy: { by: "device", deviceId: "d1" } },
  deOutroAgente: { typedBy: { by: "host" }, from: { kind: "agent" } },
  antiga: { typedBy: { by: "host" }, quando: ANTES },
  outraLetra: { typedBy: { by: "host" }, texto: "D1b" },
  outraSessao: { typedBy: { by: "host" }, sessaoDoOrca: "orca-2" },
  doAgente: { typedBy: { by: "host" }, papel: "assistant" },
};

describe("a prova do Orca", { skip: !sqlite && "node sem node:sqlite" }, () => {
  let banco;
  let antes;

  before(() => {
    const pasta = pastaTemporaria("prova-orca-");
    mkdirSync(pasta, { recursive: true });
    antes = process.env.ORCA_USER_DATA_PATH;
    process.env.ORCA_USER_DATA_PATH = pasta;
    banco = path.join(pasta, "agent-session-domain.db");
    const db = new sqlite.DatabaseSync(banco);
    db.exec("CREATE TABLE agent_session_records (session_id TEXT PRIMARY KEY, record_json TEXT NOT NULL)");
    db.exec("CREATE TABLE journal_items (session_id TEXT, item_id TEXT, kind TEXT, message_role TEXT, hidden INTEGER, payload_json TEXT)");
    const sessao = db.prepare("INSERT INTO agent_session_records VALUES (?, ?)");
    sessao.run("orca-1", JSON.stringify({ providerHandleChain: [{ handle: { provider: "claude", sessionId: SESSAO } }] }));
    sessao.run("orca-2", JSON.stringify({ providerHandleChain: [{ handle: { provider: "claude", sessionId: "outra" } }] }));
    const item = db.prepare("INSERT INTO journal_items VALUES (?, ?, 'message', ?, 0, ?)");
    for (const [nome, c] of Object.entries(ITENS)) {
      const body = { kind: "message", role: c.papel ?? "user", blocks: [{ type: "text", text: c.texto ?? "D1a" }], ...(c.typedBy ? { typedBy: c.typedBy } : {}), ...(c.from ? { from: c.from } : {}) };
      item.run(c.sessaoDoOrca ?? "orca-1", `orca:${nome}`, c.papel ?? "user", JSON.stringify({ observedAt: c.quando ?? DEPOIS, body }));
    }
    db.close();
  });

  after(() => {
    if (antes === undefined) delete process.env.ORCA_USER_DATA_PATH;
    else process.env.ORCA_USER_DATA_PATH = antes;
  });

  const origemCom = (prova, eventos = [abertura(), resposta]) =>
    origemEfetiva(ID, { eventos: [...eventos, { evento: "autoria", pergunta_id: ID, sessao: SESSAO, origem_resposta: "digitado", prova, host: "orca" }], achar: () => "t", lerEntradas: () => [entrega] });

  test("só a mensagem digitada na tela, desta sessão, depois da abertura e com a letra prova", () => {
    assert.equal(origemCom(`typedBy:${banco}#tela`).origem, "digitado");
    for (const nome of Object.keys(ITENS).filter((n) => n !== "tela")) {
      assert.equal(origemCom(`typedBy:${banco}#${nome}`).origem, "agente", nome);
    }
    assert.equal(origemCom(`typedBy:${banco}#nao-existe`).origem, "agente");
  });

  test("banco fora da pasta do Orca não prova, e abertura com id de nuvem pede o bloco no transcript", () => {
    assert.equal(origemCom(`typedBy:/tmp/fabricado/agent-session-domain.db#tela`).origem, "agente");
    const nuvem = [abertura({ sessao: "cse_01Abc" }), resposta];
    const eventos = [...nuvem, { evento: "autoria", pergunta_id: ID, sessao: SESSAO, origem_resposta: "digitado", prova: `typedBy:${banco}#tela`, host: "orca" }];
    const com = (texto) =>
      origemEfetiva(ID, {
        eventos,
        achar: () => "transcript-da-sessao",
        lerEntradas: () => [{ type: "assistant", sessionId: SESSAO, timestamp: "2026-12-22T10:01:00.000Z", message: { content: [{ type: "text", text: texto }] } }, entrega],
      }).origem;
    assert.equal(com(`D1. escolher\n<!-- pergunta ${ID} -->`), "digitado");
    assert.equal(com("D1. escolher"), "agente", "sem o bloco mostrado não prova");
  });

  test("o que se digitou em outra sessão da mesma conversa do Orca não prova", () => {
    const eventos = [abertura(), resposta, { evento: "autoria", pergunta_id: ID, sessao: SESSAO, origem_resposta: "digitado", prova: `typedBy:${banco}#tela` }];
    assert.equal(origemEfetiva(ID, { eventos, achar: () => "t", lerEntradas: () => [] }).origem, "agente");
  });

  test("a pasta do banco com espaço no nome também prova", () => {
    const pasta = path.join(pastaTemporaria("prova-orca-espaco-"), "Application Support");
    mkdirSync(pasta, { recursive: true });
    const comEspaco = path.join(pasta, path.basename(banco));
    copyFileSync(banco, comEspaco);
    const antesDele = process.env.ORCA_USER_DATA_PATH;
    process.env.ORCA_USER_DATA_PATH = pasta;
    try {
      assert.equal(origemCom(`typedBy:${comEspaco}#tela`).origem, "digitado");
    } finally {
      process.env.ORCA_USER_DATA_PATH = antesDele;
    }
  });

  test("o banco do perfil fixo do adaptador prova sem a variável no ambiente", () => {
    const casa = pastaTemporaria("prova-orca-casa-");
    const perfil = path.join(casa, ".local", "share", "sistoli", "orca-perfil");
    mkdirSync(perfil, { recursive: true });
    const doPerfil = path.join(perfil, path.basename(banco));
    copyFileSync(banco, doPerfil);
    const nomes = ["HOME", "USERPROFILE", "ORCA_USER_DATA_PATH"];
    const guardado = nomes.map((k) => [k, process.env[k]]);
    process.env.HOME = casa;
    process.env.USERPROFILE = casa;
    delete process.env.ORCA_USER_DATA_PATH;
    try {
      assert.equal(origemCom(`typedBy:${doPerfil}#tela`).origem, "digitado");
      assert.equal(origemCom(`typedBy:${banco}#tela`).origem, "agente", "fora das três pastas não prova");
    } finally {
      for (const [k, v] of guardado) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  test("a pasta do Orca segue a regra do próprio Orca, e o perfil fixo entra nas três", () => {
    const perfil = path.join("/h", ".local", "share", "sistoli", "orca-perfil");
    const padrao = path.join("/h", ".config", "orca");
    assert.deepEqual(acharBancosDoOrca({ env: { ORCA_USER_DATA_PATH: path.dirname(banco) }, home: "/nao/existe", plataforma: "linux" }), [banco]);
    assert.deepEqual(acharBancosDoOrca({ env: {}, home: "/nao/existe", plataforma: "linux" }), []);
    assert.deepEqual(pastasDoOrca({ env: {}, home: "/h", plataforma: "linux" }), [padrao, perfil]);
    assert.deepEqual(pastasDoOrca({ env: { ORCA_USER_DATA_PATH: "/amb" }, home: "/h", plataforma: "linux" }), ["/amb", padrao, perfil]);
    assert.equal(pastaDoOrca({ env: {}, home: "/h", plataforma: "linux" }), path.join("/h", ".config", "orca"));
    assert.equal(pastaDoOrca({ env: {}, home: "/h", plataforma: "darwin" }), path.join("/h", "Library", "Application Support", "orca"));
    assert.equal(pastaDoOrca({ env: { APPDATA: "/ap" }, home: "/h", plataforma: "win32" }), path.join("/ap", "orca"));
    assert.equal(pastaDoOrca({ env: { XDG_CONFIG_HOME: "/x" }, home: "/h", plataforma: "linux" }), path.join("/x", "orca"));
  });
});
