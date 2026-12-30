/**
 * replano-pela-resposta-de-varios-itens.test.mjs — a resposta a uma pergunta de VÁRIOS itens, citada
 * em `Replano-Pergunta` do re-plano, autoriza a fase sem a segunda pergunta de um item (hotfix
 * vega-autorizar-resposta-varios-itens, 10/12/2026: ATRM-60 F4, D63-D64 respondidas "63a 64a", e a
 * condutora teve de abrir a D65 pedindo o mesmo sim).
 *
 * Vale só para a pergunta da parada (ou de ponteiro livre) que o re-plano cita — a ligação de
 * `daParada` —, com qualquer número de itens, quando a resposta escolhe uma opção em cada item (o
 * comentário ao lado das letras passa, como no item único); o `--sim` é o texto de uma das opções
 * escolhidas. Segue recusando: item sem resposta (inclusive o respondido em outra mensagem, e o de
 * texto livre no lugar da letra), `--sim` de opção não escolhida, resposta sem prova, pergunta de
 * outro ciclo, de outra fase (aberta antes da autorização), reusada, e a pergunta
 * `autorizar-ciclo:<fase>` de vários itens (D-VEGA19-44). Roda no projeto de exemplo do plugin, como
 * `replano-pela-pergunta.test.mjs`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ErroPlano } from "../ler-plano.mjs";
import { autorizarCiclo, conferirPerguntaDaHeranca } from "../git-conducao.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const EXEMPLO = path.resolve(AQUI, "..", "..", "..", "exemplo");
const CICLO = "EXEMPLO-1-despedida";
const SIM = "sim, pode conduzir a F1";
const A63 = "aplicar a exceção em todo o atender";
const A64 = "levar a T32 para depois da T39";
const B64 = "manter a T32 onde está";
const ANTIGA = "2026-11-18T10:00:00.000Z";
const RESPONDIDA_ANTIGA = "2026-11-18T10:05:00.000Z";
const DA_FILHA = "conducao:pergunta-da-filha:d-cec6840d08ff2df0";
const chave = (...partes) => createHash("sha256").update(partes.join("|")).digest("hex");
const recusa = (codigo) => (e) => e instanceof ErroPlano && e.codigo === codigo;

let seq = 0;
const novoId = () => `p-${(0xe00 + ++seq).toString(16).padStart(16, "0")}`;

function exemplo(t) {
  const raiz = pastaTemporaria("replano-varios-itens-");
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const dir = path.join(raiz, "projeto");
  const config = path.join(raiz, "claude-config");
  cpSync(EXEMPLO, dir, { recursive: true });
  const g = (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  g("init", "-q", "-b", `ciclo-${CICLO}`);
  for (const [k, v] of [["core.hooksPath", "/dev/null"], ["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"]]) g("config", k, v);
  g("add", "-A");
  g("commit", "-q", "-m", "projeto de exemplo");
  g("commit", "-q", "--allow-empty", "-m", "Conducao: ciclo niveis 2", "-m", "Conducao-Niveis: 2");
  const antes = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = config;
  t.after(() => (antes === undefined ? delete process.env.CLAUDE_CONFIG_DIR : (process.env.CLAUDE_CONFIG_DIR = antes)));
  const PLANO = path.join(dir, "docs", "planos", `${CICLO}.md`);
  const replano = (id) => {
    writeFileSync(PLANO, readFileSync(PLANO, "utf8") + `\n<!-- re-plano ${++seq} -->\n`);
    g("add", "-A");
    g("commit", "-q", "-m", `${CICLO}-F1 — re-plano`, "-m", `Replano-Pergunta: ${id}`);
  };
  return { dir, config, g, replano, head: () => g("rev-parse", "HEAD") };
}

const ITENS_DE_UM = [{ numero: 1, titulo: "o sim", recomendada: "a", opcoes: [{ letra: "a", texto: SIM }, { letra: "b", texto: "não, espera" }] }];
const ITENS_DE_DOIS = [
  { numero: 63, titulo: "a exceção do atender", opcoes: [{ letra: "a", texto: A63 }, { letra: "b", texto: "só na agenda" }] },
  { numero: 64, titulo: "a ordem da T32", opcoes: [{ letra: "a", texto: A64 }, { letra: "b", texto: B64 }] },
];

/**
 * Uma pergunta no registro do exemplo. Padrão: a da operária (`pergunta-da-filha`), dois itens (D63,
 * D64), respondida "63a 64a" e provada pelo transcript do operador, aberta depois da autorização.
 * `resposta` muda o evento da resposta (comentário, alternativa livre, texto restrito).
 */
function pergunta(e, { abertura = {}, itens = ITENS_DE_DOIS, literal = "63a 64a", resposta = {}, autoria = {}, quando = "depois" } = {}) {
  const id = novoId();
  const aberta = quando === "antes" ? ANTIGA : new Date(Date.now() + 60_000).toISOString();
  const respondida = quando === "antes" ? RESPONDIDA_ANTIGA : new Date(Date.now() + 120_000).toISOString();
  const sessao = `operador-${id}`;
  const transcript = path.join(e.config, "projects", "exemplo", `${sessao}.jsonl`);
  const comum = { pergunta_id: id, sessao, ciclo: "ciclo" in abertura ? abertura.ciclo : CICLO, item: itens.length > 1 ? `D${itens[0].numero}-D${itens.at(-1).numero}` : "D1", titulo: "a pergunta da operária" };
  const linhas = [
    { chave: chave("abertura", id), versao_esquema: 1, evento: "abertura", carimbo: aberta, ...comum, ponteiro: DA_FILHA, itens, ...abertura },
    { chave: chave("resposta", id), versao_esquema: 1, evento: "resposta", carimbo: respondida, ...comum, perguntado_em: aberta, resposta_literal: literal, escolha: null, origem_resposta: "agente", ...resposta },
  ];
  if (autoria !== null) {
    const a = { origem_resposta: "digitado", prova: `transcript:${transcript}#u-${id}`, ...autoria };
    linhas.push({ chave: chave("autoria", id, a.origem_resposta, a.prova), versao_esquema: 1, evento: "autoria", carimbo: respondida, ...comum, ...a });
  }
  mkdirSync(path.join(e.dir, ".vega"), { recursive: true });
  writeFileSync(path.join(e.dir, ".vega", `sessao-${sessao}.jsonl`), linhas.map((l) => JSON.stringify(l)).join("\n") + "\n");
  mkdirSync(path.dirname(transcript), { recursive: true });
  writeFileSync(transcript, `${JSON.stringify({ uuid: `u-${id}`, sessionId: sessao, type: "user", origin: { kind: "human" }, timestamp: respondida, message: { content: literal } })}\n`);
  return id;
}

/** A primeira autorização da F1 (um item, aberta antes), que o re-plano muda. */
function autorizada(e) {
  const id = pergunta(e, { abertura: { ponteiro: "autorizar-ciclo:F1" }, itens: ITENS_DE_UM, literal: "a", resposta: { escolha: "a" }, quando: "antes" });
  autorizarCiclo({ repo: e.dir, ciclo: CICLO, fase: "F1", sim: SIM, pergunta: id });
}
const autorizar = (e, id, sim = A63) => autorizarCiclo({ repo: e.dir, ciclo: CICLO, fase: "F1", sim, pergunta: id });
/** A pergunta citada no re-plano, pronta para o `autorizar-ciclo`. */
function citada(e, opcoes) {
  autorizada(e);
  const id = pergunta(e, opcoes);
  e.replano(id);
  return id;
}

test("a resposta que escolhe uma opção em cada item, citada no re-plano, autoriza a fase sem segunda pergunta", (t) => {
  const e = exemplo(t);
  autorizada(e);
  const id = pergunta(e);
  // Sem o re-plano que a cita: a pergunta da parada não é o sim da fase.
  assert.throws(() => autorizar(e, id), recusa("pergunta-de-outra-fase"));
  e.replano(id);
  const r = autorizar(e, id);
  assert.ok(["autorizada", "registrado-sem-copia"].includes(r.acao), JSON.stringify(r));
  assert.equal(e.g("log", "-1", "--format=%(trailers:key=Conducao-Pergunta,valueonly)"), id);
  assert.equal(e.g("log", "-1", "--format=%(trailers:key=Conducao-Pergunta-Parada,valueonly)"), "sim");
  // A herança relê a mesma pergunta pela marca, com os dois itens.
  assert.equal(conferirPerguntaDaHeranca({ repo: e.dir, ciclo: CICLO, autorizacao: e.head() }), id);
});

test("o sim pode ser o texto de qualquer opção escolhida, nunca o de uma não escolhida", (t) => {
  const e = exemplo(t);
  const id = citada(e);
  assert.throws(() => autorizar(e, id, B64), recusa("resposta-nao-autoriza"));
  assert.throws(() => autorizar(e, id, "texto que nenhuma opção tem"), recusa("sim-diferente-da-pergunta"));
  assert.ok(["autorizada", "registrado-sem-copia"].includes(autorizar(e, id, A64).acao));
});

test("o comentário ao lado das letras não muda as escolhas e autoriza", (t) => {
  const e = exemplo(t);
  const id = citada(e, { literal: "63a 64a\n\nnao precisava ter me pedido", resposta: { comentario: "nao precisava ter me pedido" } });
  assert.ok(["autorizada", "registrado-sem-copia"].includes(autorizar(e, id).acao));
});

test("qualquer número de itens: três itens, uma letra em cada, autoriza", (t) => {
  const e = exemplo(t);
  const itens = [...ITENS_DE_DOIS, { numero: 65, titulo: "a nota", opcoes: [{ letra: "a", texto: "registrar no ledger" }, { letra: "b", texto: "não registrar" }] }];
  const id = citada(e, { itens, literal: "63a 64b 65a" });
  assert.ok(["autorizada", "registrado-sem-copia"].includes(autorizar(e, id, B64).acao));
});

test("item sem resposta recusa: respondido em outra mensagem, ou com texto livre no lugar da letra", (t) => {
  // A resposta registrada é uma só: "63a" numa mensagem e "64a" noutra deixa a D64 sem escolha nela.
  for (const opcoes of [{ literal: "63a" }, { literal: "63a 64-manter na agenda" }, { literal: "faz do jeito que achar melhor", resposta: { alternativa_livre: true } }]) {
    const e = exemplo(t);
    const id = citada(e, opcoes);
    assert.throws(() => autorizar(e, id), recusa("resposta-nao-autoriza"), JSON.stringify(opcoes));
  }
});

test("resposta sem prova recusa", (t) => {
  const e = exemplo(t);
  const id = citada(e, { autoria: null });
  assert.throws(() => autorizar(e, id), recusa("origem-sem-prova"));
});

test("pergunta de outro ciclo recusa", (t) => {
  const e = exemplo(t);
  const id = citada(e, { abertura: { ciclo: "OUTRO-9-ciclo" } });
  assert.throws(() => autorizar(e, id), recusa("pergunta-de-outro-ciclo"));
});

test("pergunta de outra fase recusa: aberta antes da autorização que o re-plano mudou", (t) => {
  const e = exemplo(t);
  const id = citada(e, { quando: "antes" });
  assert.throws(() => autorizar(e, id), recusa("pergunta-de-outra-fase"));
});

test("pergunta reusada recusa", (t) => {
  const e = exemplo(t);
  const id = citada(e);
  autorizar(e, id);
  e.replano(id);
  assert.throws(() => autorizar(e, id), recusa("pergunta-reusada"));
});

test("a pergunta autorizar-ciclo de vários itens segue fora da convenção (D-VEGA19-44)", (t) => {
  const e = exemplo(t);
  const id = pergunta(e, { abertura: { ponteiro: "autorizar-ciclo:F1" }, quando: "antes" });
  assert.throws(() => autorizar(e, id), recusa("pergunta-fora-da-convencao"));
});

test("escolha de item que a pergunta não tem ou letra fora do item recusa", (t) => {
  for (const literal of ["63a 64a 99a", "63a 64z"]) {
    const e = exemplo(t);
    const id = citada(e, { literal });
    assert.throws(() => autorizar(e, id), (x) => x instanceof ErroPlano && ["resposta-nao-autoriza", "origem-sem-prova"].includes(x.codigo), literal);
  }
});

test("o mesmo texto de opção em dois itens deixa o sim ambíguo e recusa", (t) => {
  const e = exemplo(t);
  const itens = [ITENS_DE_DOIS[0], { ...ITENS_DE_DOIS[1], opcoes: [{ letra: "a", texto: A63 }, { letra: "b", texto: B64 }] }];
  const id = citada(e, { itens });
  assert.throws(() => autorizar(e, id), recusa("sim-diferente-da-pergunta"));
});

test("abertura com item sem número, de número não inteiro positivo ou repetido segue fora da convenção", (t) => {
  for (const numero of [null, "", 0, 63]) {
    const e = exemplo(t);
    const itens = [ITENS_DE_DOIS[0], { ...ITENS_DE_DOIS[1], numero }];
    const id = citada(e, { itens });
    assert.throws(() => autorizar(e, id), recusa("pergunta-fora-da-convencao"), JSON.stringify(numero));
  }
});
