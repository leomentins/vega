/**
 * sim-sobrevive-ao-replano.test.mjs — o sim do ciclo sobrevive ao re-plano vindo de decisão
 * registrada, e a reautorização compara as marcas do `satisfies` (VEGA-39 T14, AC-VEGA39-1).
 *
 * Antes: o plano coberto pelo sim do ciclo era só o congelado na marca do `autorizar-ciclo`. O
 * primeiro re-plano que mudava a classe de uma task, mesmo o que nasceu da resposta do operador a
 * uma pergunta registrada (`Replano-Pergunta`), virava divergência até o fim do ciclo, e a fase
 * seguinte com publicação voltava a pedir o `autorizar-ciclo` (item 4 das paradas do LABS-24; as
 * D63 a D66 do ATRM-60 são a mesma família: a resposta que pediu o re-plano já é o sim dele). E a
 * marca do `satisfies` trocada por re-plano não contava como mudança do plano: o re-plano passava
 * calado e o sim do ciclo a cobria sem a ver (T52 do L4, D-L4-39).
 *
 * Agora: a herança cuja faixa de re-plano cita, em todo commit, pergunta deste ciclo respondida
 * pelo operador avança o plano coberto pelo sim; o re-plano sozinho (`Replano-Motivo`, sem
 * pergunta) não avança, e a fase seguinte com publicação segue perguntando; a marca trocada é
 * mudança do plano e mudança que pergunta. Roda no projeto de exemplo do plugin (registro do
 * destino git), na forma de `replano-pela-pergunta.test.mjs`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { autorizarCiclo } from "../git-conducao.mjs";
import { diferencaDoPlano, herdarAutorizacao, mudancasQuePerguntam, proximo } from "../conducao.mjs";
import { lerMarcas, marcasDoSatisfiesTrocadas } from "../marcas.mjs";
import { perguntaRespondidaDoCiclo } from "../consentimento.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const EXEMPLO = path.resolve(AQUI, "..", "..", "..", "exemplo");
const CICLO = "EXEMPLO-1-despedida";
const SIM = "sim, pode conduzir o ciclo";
const ANTIGA = "2026-11-18T10:00:00.000Z";
const RESPONDIDA_ANTIGA = "2026-11-18T10:05:00.000Z";
const chave = (...partes) => createHash("sha256").update(partes.join("|")).digest("hex");

let seq = 0;
const novoId = () => `p-${(0xe40 + ++seq).toString(16).padStart(16, "0")}`;

function tarefa(n, { fase, publicacao = "não", marcas = null, verificacao = `test -n t${n}` }) {
  return [
    `### Tarefa ${n}: tarefa ${n}`,
    "",
    "**Estação:** servidor",
    `**Publicação:** ${publicacao}`,
    "**Sensível:** não",
    ...(marcas ? [`**Marcas:** ${marcas}`] : []),
    `**Verificação:** \`${verificacao}\``,
    `**Commit:** ${CICLO}-${fase}/T${n} — tarefa ${n}`,
    "",
    "**Arquivos:**",
    `- Criar: \`src/t${n}.mjs\``,
    "",
    `- [ ] **Passo 1: fazer a tarefa ${n}**`,
    "",
  ].join("\n");
}

/** Duas fases: o re-plano faz a F2 publicar (a T3), e é a fase em que a herança pelo sim do ciclo se decide. */
const PLANO = [
  "# Despedida: plano de implementação",
  "",
  "**Objetivo:** o projeto ganha uma despedida, em duas fases.",
  "",
  "**Modelo:** sonnet",
  "",
  "**Largura do ciclo:** 1",
  "",
  "## Fase F1",
  "",
  tarefa(1, { fase: "F1" }),
  tarefa(2, { fase: "F1", marcas: "fechamento-de-fase" }),
  "## Fase F2",
  "",
  tarefa(3, { fase: "F2" }),
  tarefa(4, { fase: "F2", marcas: "fechamento-de-fase" }),
].join("\n");

// O re-plano que muda a classe da T1 (comum → sensível: passa a publicar) e mexe na T3 da F2: a
// faixa toca outra fase, e a herança da F1 sai pela pré-autorização, não pelo `autorizar-ciclo`.
const T1_PUBLICA = ["**Publicação:** não\n**Sensível:** não\n**Verificação:** `test -n t1`", "**Publicação:** sim\n**Sensível:** não\n**Verificação:** `test -n t1`"];
const T3_VERIFICA = [
  "**Publicação:** não\n**Sensível:** não\n**Verificação:** `test -n t3`",
  "**Publicação:** sim\n**Sensível:** não\n**Verificação:** `test -n t3-replanejada`",
];
const T3_MARCA = ["**Sensível:** não\n**Verificação:** `test -n t3`", "**Sensível:** não\n**Marcas:** preparo\n**Verificação:** `test -n t3`"];

function exemplo(t) {
  const raiz = pastaTemporaria("sim-sobrevive-ao-replano-");
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const dir = path.join(raiz, "projeto");
  const config = path.join(raiz, "claude-config");
  cpSync(EXEMPLO, dir, { recursive: true });
  const ARQUIVO = path.join(dir, "docs", "planos", `${CICLO}.md`);
  writeFileSync(ARQUIVO, PLANO);
  const g = (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  g("init", "-q", "-b", `ciclo-${CICLO}`);
  for (const [k, v] of [["core.hooksPath", "/dev/null"], ["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"]]) g("config", k, v);
  g("add", "-A");
  g("commit", "-q", "-m", "projeto de exemplo em duas fases");
  g("commit", "-q", "--allow-empty", "-m", "Conducao: ciclo niveis 2", "-m", "Conducao-Niveis: 2");
  const antes = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = config;
  t.after(() => (antes === undefined ? delete process.env.CLAUDE_CONFIG_DIR : (process.env.CLAUDE_CONFIG_DIR = antes)));
  /** Um re-plano: cada par `[de, para]` trocado no canonico, num commit com os `trailers` dados. */
  const replano = (pares, trailers = null) => {
    let texto = readFileSync(ARQUIVO, "utf8");
    for (const [de, para] of pares) {
      assert.ok(texto.includes(de), de);
      texto = texto.replace(de, para);
    }
    writeFileSync(ARQUIVO, texto);
    g("add", "-A");
    g("commit", "-q", "-m", `${CICLO}-F1 — re-plano`, ...(trailers ? ["-m", trailers] : []));
  };
  const conferidas = (...ids) => {
    for (const id of ids) g("commit", "-q", "--allow-empty", "-m", `Conducao: ${id} conferida`, "-m", `Conducao-Task: ${id}`);
  };
  return { dir, config, g, replano, conferidas, proximo: () => proximo({ repo: dir, ciclo: CICLO }) };
}

/**
 * Uma pergunta no registro do exemplo: abertura de um item (a opção `a` com o sim), resposta `a` e
 * — salvo `autoria: null` — a autoria `digitado` com a mensagem do operador no transcript dublê.
 */
function pergunta(e, { abertura = {}, autoria = {}, quando = "depois" } = {}) {
  const id = novoId();
  const aberta = quando === "antes" ? ANTIGA : new Date(Date.now() + 60_000).toISOString();
  const respondida = quando === "antes" ? RESPONDIDA_ANTIGA : new Date(Date.now() + 120_000).toISOString();
  const sessao = `operador-${id}`;
  const transcript = path.join(e.config, "projects", "exemplo", `${sessao}.jsonl`);
  const comum = { pergunta_id: id, sessao, ciclo: "ciclo" in abertura ? abertura.ciclo : CICLO, item: "D1", titulo: "o re-plano" };
  const linhas = [
    { chave: chave("abertura", id), versao_esquema: 1, evento: "abertura", carimbo: aberta, ...comum, ponteiro: null, itens: [{ numero: 1, titulo: "o re-plano", recomendada: "a", opcoes: [{ letra: "a", texto: SIM }, { letra: "b", texto: "não, espera" }] }], ...abertura },
    { chave: chave("resposta", id), versao_esquema: 1, evento: "resposta", carimbo: respondida, ...comum, perguntado_em: aberta, resposta_literal: "a", escolha: "a", origem_resposta: "agente" },
  ];
  if (autoria !== null) {
    const a = { origem_resposta: "digitado", prova: `transcript:${transcript}#u-${id}`, ...autoria };
    linhas.push({ chave: chave("autoria", id, a.origem_resposta, a.prova), versao_esquema: 1, evento: "autoria", carimbo: respondida, ...comum, ...a });
  }
  mkdirSync(path.join(e.dir, ".vega"), { recursive: true });
  writeFileSync(path.join(e.dir, ".vega", `sessao-${sessao}.jsonl`), linhas.map((l) => JSON.stringify(l)).join("\n") + "\n");
  mkdirSync(path.dirname(transcript), { recursive: true });
  writeFileSync(transcript, `${JSON.stringify({ uuid: `u-${id}`, sessionId: sessao, type: "user", origin: { kind: "human" }, timestamp: respondida, message: { content: "a" } })}\n`);
  return id;
}

/** O sim do ciclo dado na F1, pela pergunta do autorizar (aberta antes do re-plano). */
function autorizarOCiclo(e) {
  const id = pergunta(e, { abertura: { ponteiro: "autorizar-ciclo:F1" }, quando: "antes" });
  autorizarCiclo({ repo: e.dir, ciclo: CICLO, fase: "F1", sim: SIM, pergunta: id });
  return id;
}

/** A F1 herda pela pré-autorização (a faixa toca a F2) e é gravada pelo verbo; depois, T1 e T2 conferidas. */
function herdarAF1EConduzi_la(e) {
  const h = e.proximo();
  assert.equal(h.acao, "herdar-autorizacao", JSON.stringify(h));
  assert.equal(h.fase, "F1");
  herdarAutorizacao({ repo: e.dir, ciclo: CICLO, fase: "F1", nonce: h.nonce });
  e.conferidas("T1", "T2");
  // A sessão da F1 encerra na fronteira; a seguinte decide a F2.
  e.g("commit", "-q", "--allow-empty", "-m", "Conducao: F1 sessao encerrada", "-m", "Conducao-Encerrada: F1");
}

test("depois de re-plano de decisão registrada que muda classe, a F2 com publicação herda pelo sim do ciclo", (t) => {
  const e = exemplo(t);
  const sim = autorizarOCiclo(e);
  const decisao = pergunta(e, { abertura: { ponteiro: "VEGA-39-o-replano-da-T1" } });
  e.replano([T1_PUBLICA, T3_VERIFICA], `Replano-Pergunta: ${decisao}`);
  herdarAF1EConduzi_la(e);
  const p = e.proximo();
  assert.equal(p.acao, "herdar-autorizacao", JSON.stringify(p));
  assert.equal(p.fase, "F2");
  assert.equal(p.origem, "ciclo");
  // O sim que a herança segue é o do operador ao ciclo; a decisão só avançou o plano que ele cobre.
  const marcaDoSim = lerMarcas(e.dir, "HEAD", CICLO).find((m) => m.tipo === "autorizada" && m.ciclo);
  assert.equal(p.autorizacao, marcaDoSim.sha);
  // O verbo refaz o `proximo` e grava a herança: a pergunta do sim se confere pela cadeia.
  const r = herdarAutorizacao({ repo: e.dir, ciclo: CICLO, fase: "F2", nonce: p.nonce });
  assert.equal(r.fase, "F2");
  assert.equal(e.g("log", "-1", "--format=%s"), "Conducao: F2 autorizada");
  assert.equal(e.g("log", "-1", "--format=%(trailers:key=Conducao-Herdada,valueonly)"), marcaDoSim.sha);
  assert.equal(e.g("log", "-1", "--format=%(trailers:key=Conducao-Pergunta,valueonly)"), sim);
});

test("re-plano sozinho (Replano-Motivo: escopo, sem pergunta) que muda classe: a F2 com publicação pergunta", (t) => {
  const e = exemplo(t);
  autorizarOCiclo(e);
  e.replano([T1_PUBLICA, T3_VERIFICA], "Replano-Motivo: escopo:t1-publica");
  herdarAF1EConduzi_la(e);
  const p = e.proximo();
  assert.equal(p.acao, "perguntar", JSON.stringify(p));
  assert.equal(p.motivo, "autorizar-ciclo");
  assert.equal(p.fase, "F2");
});

test("a pergunta citada sem resposta do operador não avança o sim: a F2 com publicação pergunta", (t) => {
  const e = exemplo(t);
  autorizarOCiclo(e);
  const semAutoria = pergunta(e, { abertura: { ponteiro: "VEGA-39-o-replano-da-T1" }, autoria: null });
  e.replano([T1_PUBLICA, T3_VERIFICA], `Replano-Pergunta: ${semAutoria}`);
  herdarAF1EConduzi_la(e);
  const p = e.proximo();
  assert.equal(p.acao, "perguntar", JSON.stringify(p));
  assert.equal(p.motivo, "autorizar-ciclo");
});

test("a pergunta citada de outro ciclo não avança o sim: a F2 com publicação pergunta", (t) => {
  const e = exemplo(t);
  autorizarOCiclo(e);
  const deOutro = pergunta(e, { abertura: { ciclo: "OUTRO-9-ciclo", ponteiro: "OUTRO-9-o-replano" } });
  e.replano([T1_PUBLICA, T3_VERIFICA], `Replano-Pergunta: ${deOutro}`);
  herdarAF1EConduzi_la(e);
  const p = e.proximo();
  assert.equal(p.acao, "perguntar", JSON.stringify(p));
  assert.equal(p.motivo, "autorizar-ciclo");
});

test("a pergunta do próprio sim citada como decisão não avança: a F2 com publicação pergunta", (t) => {
  const e = exemplo(t);
  const sim = autorizarOCiclo(e);
  e.replano([T1_PUBLICA, T3_VERIFICA], `Replano-Pergunta: ${sim}`);
  herdarAF1EConduzi_la(e);
  const p = e.proximo();
  assert.equal(p.acao, "perguntar", JSON.stringify(p));
  assert.equal(p.motivo, "autorizar-ciclo");
});

test("a pergunta aberta antes da autorização que o re-plano mudou não avança: a F2 com publicação pergunta", (t) => {
  const e = exemplo(t);
  autorizarOCiclo(e);
  const velha = pergunta(e, { abertura: { ponteiro: "VEGA-39-o-replano-da-T1" }, quando: "antes" });
  e.replano([T1_PUBLICA, T3_VERIFICA], `Replano-Pergunta: ${velha}`);
  herdarAF1EConduzi_la(e);
  const p = e.proximo();
  assert.equal(p.acao, "perguntar", JSON.stringify(p));
  assert.equal(p.motivo, "autorizar-ciclo");
});

test("re-plano que mistura commit com e sem Replano-Pergunta não avança: a F2 com publicação pergunta", (t) => {
  const e = exemplo(t);
  autorizarOCiclo(e);
  const decisao = pergunta(e, { abertura: { ponteiro: "VEGA-39-o-replano-da-T3" } });
  e.replano([T3_VERIFICA], `Replano-Pergunta: ${decisao}`);
  e.replano([T1_PUBLICA]);
  herdarAF1EConduzi_la(e);
  const p = e.proximo();
  assert.equal(p.acao, "perguntar", JSON.stringify(p));
  assert.equal(p.motivo, "autorizar-ciclo");
});

test("re-plano sozinho depois do de decisão: o avanço para nele, e a F2 com publicação pergunta", (t) => {
  const e = exemplo(t);
  autorizarOCiclo(e);
  const decisao = pergunta(e, { abertura: { ponteiro: "VEGA-39-o-replano-da-T1" } });
  e.replano([T3_VERIFICA], `Replano-Pergunta: ${decisao}`);
  const h = e.proximo();
  assert.equal(h.acao, "herdar-autorizacao", JSON.stringify(h));
  herdarAutorizacao({ repo: e.dir, ciclo: CICLO, fase: "F1", nonce: h.nonce });
  // O segundo re-plano, sem pergunta, faz a T4 publicar: fica fora do que o sim cobre.
  const T4_PUBLICA = ["**Publicação:** não\n**Sensível:** não\n**Marcas:** fechamento-de-fase\n**Verificação:** `test -n t4`", "**Publicação:** sim\n**Sensível:** não\n**Marcas:** fechamento-de-fase\n**Verificação:** `test -n t4`"];
  e.replano([T1_PUBLICA, T4_PUBLICA], "Replano-Motivo: escopo:t1-publica");
  herdarAF1EConduzi_la(e);
  const p = e.proximo();
  assert.equal(p.acao, "perguntar", JSON.stringify(p));
  assert.equal(p.motivo, "autorizar-ciclo");
});

test("marca do satisfies trocada por re-plano sem decisão: o re-plano se vê na F1 e a F2 com publicação pergunta", (t) => {
  const e = exemplo(t);
  autorizarOCiclo(e);
  e.replano([T3_MARCA]);
  // Antes, a troca só da marca não mudava o plano lido: a condução seguia abrindo a T1 sob o plano velho.
  herdarAF1EConduzi_la(e);
  const p = e.proximo();
  assert.equal(p.acao, "perguntar", JSON.stringify(p));
  assert.equal(p.motivo, "autorizar-ciclo");
  assert.equal(p.fase, "F2");
});

test("marca do satisfies trocada por re-plano de decisão registrada: a F2 herda", (t) => {
  const e = exemplo(t);
  autorizarOCiclo(e);
  const decisao = pergunta(e, { abertura: { ponteiro: "VEGA-39-a-marca-da-T3" } });
  e.replano([T3_MARCA], `Replano-Pergunta: ${decisao}`);
  herdarAF1EConduzi_la(e);
  const p = e.proximo();
  assert.equal(p.acao, "herdar-autorizacao", JSON.stringify(p));
  assert.equal(p.fase, "F2");
  assert.equal(p.origem, "ciclo");
});

test("a comparação das marcas do satisfies: troca, acréscimo e ordem", () => {
  assert.equal(marcasDoSatisfiesTrocadas({ marcas: ["a"] }, { marcas: ["a"] }), null);
  assert.equal(marcasDoSatisfiesTrocadas({ marcas: ["a", "b"] }, { marcas: ["b", "a"] }), null);
  assert.deepEqual(marcasDoSatisfiesTrocadas({ marcas: [] }, { marcas: ["preparo"] }), { de: [], para: ["preparo"] });
  assert.deepEqual(marcasDoSatisfiesTrocadas({ marcas: ["x"] }, { marcas: ["y"] }), { de: ["x"], para: ["y"] });
  // Task que nasce ou some não é troca de marca: é outra mudança.
  assert.equal(marcasDoSatisfiesTrocadas(null, { marcas: ["y"] }), null);
  assert.equal(marcasDoSatisfiesTrocadas({}, {}), null);
});

test("diferencaDoPlano e mudancasQuePerguntam veem a marca trocada", () => {
  const plano = (marcas) => ({ porId: new Map([["T3", { id: "T3", fase: "F2", classe: "comum", marcas, publicacao: [], protegida: [], passos: [] }]]), fases: [{ id: "F2", tasks: ["T3"] }] });
  const de = plano([]);
  const para = plano(["preparo"]);
  assert.deepEqual(diferencaDoPlano(de, para), [{ task: "T3", mudou: "campos", campos: { marcas: { de: [], para: ["preparo"] } } }]);
  assert.deepEqual(mudancasQuePerguntam(de, para), [{ task: "T3", marcas: { de: [], para: ["preparo"] } }]);
  assert.deepEqual(mudancasQuePerguntam(de, plano([])), []);
});

test("perguntaRespondidaDoCiclo: só a resposta humana a pergunta deste ciclo", () => {
  const registro = (r) => ({ perguntaDoAutorizar: () => r });
  const ok = { origem: "digitado", abertura: { pergunta_id: "p-0000000000000001", ciclo: CICLO }, escolhas: [{ letra: "a" }] };
  assert.equal(perguntaRespondidaDoCiclo({ perguntas: registro(ok), pergunta_id: "p-0000000000000001", ciclo: CICLO }), true);
  assert.equal(perguntaRespondidaDoCiclo({ perguntas: registro({ ...ok, origem: "agente" }), pergunta_id: "p-0000000000000001", ciclo: CICLO }), false);
  assert.equal(perguntaRespondidaDoCiclo({ perguntas: registro({ ...ok, escolhas: [] }), pergunta_id: "p-0000000000000001", ciclo: CICLO }), false);
  assert.equal(perguntaRespondidaDoCiclo({ perguntas: registro({ ...ok, abertura: { ...ok.abertura, ciclo: "OUTRO-1" } }), pergunta_id: "p-0000000000000001", ciclo: CICLO }), false);
  assert.equal(perguntaRespondidaDoCiclo({ perguntas: registro({ ...ok, sem_registro: true }), pergunta_id: "p-0000000000000001", ciclo: CICLO }), false);
  assert.equal(perguntaRespondidaDoCiclo({ perguntas: null, pergunta_id: "p-0000000000000001", ciclo: CICLO }), false);
  assert.equal(perguntaRespondidaDoCiclo({ perguntas: { perguntaDoAutorizar: () => { throw new Error("x"); } }, pergunta_id: "p-0000000000000001", ciclo: CICLO }), false);
  assert.equal(perguntaRespondidaDoCiclo({ perguntas: registro(ok), pergunta_id: "fora-da-forma", ciclo: CICLO }), false);
  // Uso único, a pergunta do próprio sim e a janela da fase, como no `autorizar-ciclo`.
  const base = { perguntas: registro({ ...ok, abertura: { ...ok.abertura, carimbo: "2026-12-01T10:00:00.000Z" } }), pergunta_id: "p-0000000000000001", ciclo: CICLO };
  assert.equal(perguntaRespondidaDoCiclo({ ...base, usada: () => true }), false);
  assert.equal(perguntaRespondidaDoCiclo({ ...base, usada: () => { throw new Error("git"); } }), false);
  assert.equal(perguntaRespondidaDoCiclo({ ...base, abertaDesde: Date.parse("2026-12-02T00:00:00Z") / 1000 }), false);
  assert.equal(perguntaRespondidaDoCiclo({ ...base, abertaDesde: Date.parse("2026-11-30T00:00:00Z") / 1000 }), true);
  assert.equal(perguntaRespondidaDoCiclo({ perguntas: registro({ ...ok, abertura: { ...ok.abertura, ponteiro: "autorizar-ciclo:F1" } }), pergunta_id: "p-0000000000000001", ciclo: CICLO }), false);
  const motivos = [];
  perguntaRespondidaDoCiclo({ ...base, usada: () => true, aoRecusar: (m) => motivos.push(m) });
  assert.deepEqual(motivos, ["já citada por uma marca"]);
});

test("Conducao-Replano com sha fora da forma esvazia a lista de re-planos da herdada", async () => {
  const { marcasDoLog } = await import("../marcas.mjs");
  const sha = "a".repeat(40);
  const reg = (replano) => `${"b".repeat(40)}\x1fConducao: F1 autorizada\x1fConducao-Herdada: ${"c".repeat(40)}\nConducao-Replano: ${replano}\x1e`;
  assert.deepEqual(marcasDoLog(reg(`${sha} ${sha}`))[0].replanos, [sha, sha]);
  assert.deepEqual(marcasDoLog(reg(`${sha} abc`))[0].replanos, []);
});
