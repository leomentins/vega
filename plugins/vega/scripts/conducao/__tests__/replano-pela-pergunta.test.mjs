/**
 * replano-pela-pergunta.test.mjs — a resposta que pediu o re-plano vale como o sim da fase, também
 * no trazer e na pergunta registrada (VEGA-20 T38; AC-VEGA20-17).
 *
 * O re-plano que cita em `Replano-Pergunta` a resposta do operador à parada `trazer-exige-aprovacao`,
 * ou a uma pergunta registrada DESTE ciclo aberta fora de task (ponteiro livre: nem
 * `autorizar-ciclo:` nem `conducao:`), herda o sim da fase sem a pergunta da fase de novo — pelas
 * mesmas conferências da parada: origem humana, aberta depois da autorização que o re-plano mudou,
 * uso único, a opção do `--sim` escolhida e todo commit do canonico desde a autorização citando-a.
 * Pergunta de outro ciclo, sem origem humana, aberta antes da autorização, reusada ou citada por só
 * parte dos commits do canonico recusa como antes. Roda no projeto de exemplo do plugin (registro do
 * destino git), a mesma forma de `pergunta-citada-git.test.mjs`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LEGADO_SEM_CICLO_ATE, PARADAS_QUE_REPLANEJAM } from "../consentimento.mjs";
import { ErroPlano } from "../ler-plano.mjs";
import { autorizarCiclo, conferirPerguntaDaHeranca } from "../git-conducao.mjs";
import { conferir, mudancasDeAlcance, proximo } from "../conducao.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const EXEMPLO = path.resolve(AQUI, "..", "..", "..", "exemplo");
const CICLO = "EXEMPLO-1-despedida";
const SIM = "sim, pode conduzir a F1";
const ANTIGA = "2026-11-18T10:00:00.000Z";
const RESPONDIDA_ANTIGA = "2026-11-18T10:05:00.000Z";
const chave = (...partes) => createHash("sha256").update(partes.join("|")).digest("hex");
const recusa = (codigo) => (e) => e instanceof ErroPlano && e.codigo === codigo;

let seq = 0;
const novoId = () => `p-${(0xd00 + ++seq).toString(16).padStart(16, "0")}`;

function exemplo(t) {
  const raiz = pastaTemporaria("replano-pela-pergunta-");
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const dir = path.join(raiz, "projeto");
  const config = path.join(raiz, "claude-config");
  cpSync(EXEMPLO, dir, { recursive: true });
  const g = (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  g("init", "-q", "-b", `ciclo-${CICLO}`);
  for (const [k, v] of [["core.hooksPath", "/dev/null"], ["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"]]) g("config", k, v);
  g("add", "-A");
  g("commit", "-q", "-m", "projeto de exemplo");
  // Ciclo de 2 níveis declarado: sem a marca, o núcleo roda em 3 (D10c do L4).
  g("commit", "-q", "--allow-empty", "-m", "Conducao: ciclo niveis 2", "-m", "Conducao-Niveis: 2");
  const antes = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = config;
  t.after(() => (antes === undefined ? delete process.env.CLAUDE_CONFIG_DIR : (process.env.CLAUDE_CONFIG_DIR = antes)));
  const PLANO = path.join(dir, "docs", "planos", `${CICLO}.md`);
  /** Um commit no canonico; `trailer` é o corpo de trailers (ou null, sem citação). */
  const replano = (trailer) => {
    writeFileSync(PLANO, readFileSync(PLANO, "utf8") + `\n<!-- re-plano ${++seq} -->\n`);
    g("add", "-A");
    g("commit", "-q", "-m", `${CICLO}-F1 — re-plano`, ...(trailer ? ["-m", trailer] : []));
  };
  return { dir, config, g, replano, head: () => g("rev-parse", "HEAD") };
}

/**
 * Uma pergunta no registro do exemplo: abertura (um item, a opção `a` com o sim), resposta `a` e —
 * salvo `autoria: null` — a autoria `digitado` com a mensagem do operador no transcript dublê.
 * `quando` é a hora da abertura (a resposta vem um minuto depois); o padrão é depois da autorização.
 */
function pergunta(e, { abertura = {}, autoria = {}, quando = "depois" } = {}) {
  const id = novoId();
  // `quando` também aceita a hora da abertura em ISO (a resposta vem um minuto depois).
  const fixa = quando !== "antes" && quando !== "depois" ? Date.parse(quando) : null;
  const aberta = quando === "antes" ? ANTIGA : fixa !== null ? new Date(fixa).toISOString() : new Date(Date.now() + 60_000).toISOString();
  const respondida = quando === "antes" ? RESPONDIDA_ANTIGA : fixa !== null ? new Date(fixa + 60_000).toISOString() : new Date(Date.now() + 120_000).toISOString();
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

/** A pergunta do autorizar da fase, aberta antes: a primeira autorização, que o re-plano muda. */
const doAutorizar = (e) => pergunta(e, { abertura: { ponteiro: "autorizar-ciclo:F1" }, quando: "antes" });
const autorizar = (e, id) => autorizarCiclo({ repo: e.dir, ciclo: CICLO, fase: "F1", sim: SIM, pergunta: id });
const DO_TRAZER = { ponteiro: "conducao:trazer-exige-aprovacao:d-0123456789abcdef" };
const LIVRE = { ponteiro: "VEGA-20-o-plano-da-T7" };

function autorizou(e, id) {
  assert.equal(e.g("log", "-1", "--format=%s"), "Conducao: F1 autorizada");
  assert.equal(e.g("log", "-1", "--format=%(trailers:key=Conducao-Pergunta,valueonly)"), id);
  assert.equal(e.g("log", "-1", "--format=%(trailers:key=Conducao-Pergunta-Parada,valueonly)"), "sim");
  // A herança relê a mesma pergunta pela marca, sem tropeçar no ponteiro.
  assert.equal(conferirPerguntaDaHeranca({ repo: e.dir, ciclo: CICLO, autorizacao: e.head() }), id);
}

test("a parada trazer-exige-aprovacao é das que replanejam", () => {
  assert.ok(PARADAS_QUE_REPLANEJAM.includes("trazer-exige-aprovacao"));
});

test("a resposta do trazer-exige-aprovacao citada no re-plano autoriza a fase", (t) => {
  const e = exemplo(t);
  autorizar(e, doAutorizar(e));
  const id = pergunta(e, { abertura: DO_TRAZER });
  // Sem re-plano citando-a: segue recusando como antes.
  assert.throws(() => autorizar(e, id), recusa("pergunta-de-outra-fase"));
  e.replano(`Replano-Pergunta: ${id}`);
  const r = autorizar(e, id);
  assert.ok(["autorizada", "registrado-sem-copia"].includes(r.acao), JSON.stringify(r));
  autorizou(e, id);
});

// VEGA-40 T5 (D-VEGA40-5): a parada por falha passou a `terceira-falha`; `segunda-falha` fica na lista como
// histórico, para a pergunta aberta antes do corte seguir replanejando ao ser respondida.
test("terceira-falha replaneja, e segunda-falha segue replanejando como histórico", () => {
  assert.ok(PARADAS_QUE_REPLANEJAM.includes("terceira-falha"));
  assert.ok(PARADAS_QUE_REPLANEJAM.includes("segunda-falha"));
});

for (const motivo of ["terceira-falha", "segunda-falha"])
  test(`a resposta da ${motivo} citada no re-plano autoriza a fase`, (t) => {
    const e = exemplo(t);
    autorizar(e, doAutorizar(e));
    const id = pergunta(e, { abertura: { ponteiro: `conducao:${motivo}:T1` } });
    assert.throws(() => autorizar(e, id), recusa("pergunta-de-outra-fase"));
    e.replano(`Replano-Pergunta: ${id}`);
    const r = autorizar(e, id);
    assert.ok(["autorizada", "registrado-sem-copia"].includes(r.acao), JSON.stringify(r));
    autorizou(e, id);
  });

test("a pergunta registrada do ciclo, de ponteiro livre, citada no re-plano autoriza a fase", (t) => {
  for (const abertura of [LIVRE, { ponteiro: null }]) {
    const e = exemplo(t);
    autorizar(e, doAutorizar(e));
    const id = pergunta(e, { abertura });
    e.replano(`Replano-Pergunta: ${id}`);
    const r = autorizar(e, id);
    assert.ok(["autorizada", "registrado-sem-copia"].includes(r.acao), JSON.stringify(r));
    autorizou(e, id);
  }
});

test("a pergunta de outro ciclo recusa", (t) => {
  const e = exemplo(t);
  autorizar(e, doAutorizar(e));
  const antes = e.head();
  const id = pergunta(e, { abertura: { ...LIVRE, ciclo: "OUTRO-2-ciclo" } });
  e.replano(`Replano-Pergunta: ${id}`);
  assert.throws(() => autorizar(e, id), recusa("pergunta-de-outro-ciclo"));
  assert.equal(e.g("log", "-1", "--format=%s"), `${CICLO}-F1 — re-plano`, "nada gravado");
  assert.notEqual(e.head(), antes);
});

test("a pergunta sem origem humana recusa", (t) => {
  for (const abertura of [LIVRE, DO_TRAZER]) {
    const e = exemplo(t);
    autorizar(e, doAutorizar(e));
    const id = pergunta(e, { abertura, autoria: null });
    e.replano(`Replano-Pergunta: ${id}`);
    assert.throws(() => autorizar(e, id), recusa("origem-sem-prova"));
  }
});

test("a pergunta aberta antes da autorização recusa", (t) => {
  for (const abertura of [LIVRE, DO_TRAZER]) {
    const e = exemplo(t);
    const id = pergunta(e, { abertura, quando: "antes" });
    autorizar(e, doAutorizar(e));
    e.replano(`Replano-Pergunta: ${id}`);
    assert.throws(() => autorizar(e, id), recusa("pergunta-de-outra-fase"));
  }
});

test("a pergunta reusada recusa", (t) => {
  for (const abertura of [LIVRE, DO_TRAZER]) {
    const e = exemplo(t);
    autorizar(e, doAutorizar(e));
    const id = pergunta(e, { abertura });
    e.replano(`Replano-Pergunta: ${id}`);
    autorizar(e, id);
    // Um segundo re-plano citando a mesma resposta: ela já autorizou uma marca.
    e.replano(`Replano-Pergunta: ${id}`);
    assert.throws(() => autorizar(e, id), recusa("pergunta-reusada"));
  }
});

test("a pergunta citada por só parte dos commits do canonico desde a autorização recusa", (t) => {
  for (const abertura of [LIVRE, DO_TRAZER]) {
    const e = exemplo(t);
    autorizar(e, doAutorizar(e));
    const id = pergunta(e, { abertura });
    e.replano(null);
    e.replano(`Replano-Pergunta: ${id}`);
    assert.throws(() => autorizar(e, id), recusa("pergunta-de-outra-fase"));
  }
});

/**
 * A D60 do ATRM-60 (hotfix vega-pergunta-ciclo-replano, 10/12/2026): a parada do CI vermelho foi
 * gravada sem ciclo e sem ponteiro, o operador escolheu o re-plano, o commit do re-plano a cita em
 * `Replano-Pergunta`, e o `autorizar-ciclo` recusava `pergunta-de-outro-ciclo` — a condutora teve de
 * abrir a D61 pedindo o mesmo sim. O ciclo se lê pelo commit do re-plano: a resposta autoriza a fase
 * sozinha, e a herança relê igual. Só o legado aberto antes do conserto (`LEGADO_SEM_CICLO_ATE`):
 * a pergunta sem ciclo aberta depois é de fora de ciclo e recusa. Sem o re-plano citando-a, ou sem
 * prova da resposta, segue recusando. As horas são fixas: a marca da autorização é datada no passado.
 */
const D60 = { ponteiro: null, ciclo: null };
const DO_CI_SEM_CICLO = { ponteiro: "conducao:ci-vermelho:F1", ciclo: null };
const ANTES_DO_CONSERTO = { autorizada: "2026-12-10T12:00:00Z", aberta: "2026-12-10T13:00:00Z" };
const DEPOIS_DO_CONSERTO = { autorizada: "2026-12-12T12:00:00Z", aberta: "2026-12-12T13:00:00Z" };

/** A autorização da fase, com a marca reescrita para a hora dada (a data do committer é a que conta). */
function autorizarEm(e, quando) {
  autorizar(e, doAutorizar(e));
  execFileSync("git", ["-C", e.dir, "commit", "-q", "--amend", "--no-edit", "--allow-empty"], { env: { ...process.env, GIT_COMMITTER_DATE: quando, GIT_AUTHOR_DATE: quando }, stdio: "ignore" });
}

/** O re-plano que muda uma task (a Verificação da T1), como a T38 trazida no ATRM-60. */
function replanoDaT1(e, id) {
  const PLANO = path.join(e.dir, "docs", "planos", `${CICLO}.md`);
  const VELHA = "grep -q 'export function despedida' src/despedida.mjs";
  writeFileSync(PLANO, readFileSync(PLANO, "utf8").replace(`**Verificação:** \`${VELHA}\``, "**Verificação:** `grep -q 'despedida' src/despedida.mjs`"));
  e.g("add", "-A");
  e.g("commit", "-q", "-m", `${CICLO}-F1 — re-plano do conserto do CI`, "-m", `Replano-Pergunta: ${id}`);
}

test("a D60: pergunta legada gravada sem ciclo, citada no re-plano, autoriza a fase pela resposta sem segunda pergunta", (t) => {
  assert.ok(Date.parse(ANTES_DO_CONSERTO.aberta) / 1000 < LEGADO_SEM_CICLO_ATE && Date.parse(DEPOIS_DO_CONSERTO.autorizada) / 1000 > LEGADO_SEM_CICLO_ATE);
  for (const abertura of [D60, DO_CI_SEM_CICLO]) {
    const e = exemplo(t);
    autorizarEm(e, ANTES_DO_CONSERTO.autorizada);
    const id = pergunta(e, { abertura, quando: ANTES_DO_CONSERTO.aberta });
    replanoDaT1(e, id);
    const r0 = proximo({ repo: e.dir, ciclo: CICLO, entrada: {} });
    assert.equal(r0.acao, "autorizar-pela-resposta", JSON.stringify(r0));
    assert.equal(r0.pergunta, id);
    const r = autorizar(e, id);
    assert.ok(["autorizada", "registrado-sem-copia"].includes(r.acao), JSON.stringify(r));
    autorizou(e, id);
    const depois = proximo({ repo: e.dir, ciclo: CICLO, entrada: {} });
    assert.notEqual(depois.acao, "autorizar-pela-resposta");
    assert.ok(!(depois.acao === "perguntar" && depois.motivo === "plano-mudou"), JSON.stringify(depois));
  }
});

test("a pergunta sem ciclo segue recusando: aberta depois do conserto, sem o re-plano que a cita, ou sem prova da resposta", (t) => {
  for (const abertura of [D60, DO_CI_SEM_CICLO]) {
    {
      // Aberta depois do conserto: pergunta de fora de ciclo não vira o sim da fase.
      const e = exemplo(t);
      autorizarEm(e, DEPOIS_DO_CONSERTO.autorizada);
      const id = pergunta(e, { abertura, quando: DEPOIS_DO_CONSERTO.aberta });
      replanoDaT1(e, id);
      assert.throws(() => autorizar(e, id), recusa("pergunta-de-outro-ciclo"));
    }
    {
      const e = exemplo(t);
      autorizarEm(e, ANTES_DO_CONSERTO.autorizada);
      const id = pergunta(e, { abertura, quando: ANTES_DO_CONSERTO.aberta });
      // Sem commit do re-plano citando-a: o ciclo não se lê de lugar nenhum.
      assert.throws(() => autorizar(e, id), recusa("pergunta-de-outro-ciclo"));
      // Re-plano que cita outra pergunta: idem.
      e.replano(`Replano-Pergunta: ${pergunta(e, { abertura: LIVRE })}`);
      assert.throws(() => autorizar(e, id), recusa("pergunta-de-outro-ciclo"));
    }
    {
      const e = exemplo(t);
      autorizarEm(e, ANTES_DO_CONSERTO.autorizada);
      const id = pergunta(e, { abertura, autoria: null, quando: ANTES_DO_CONSERTO.aberta });
      replanoDaT1(e, id);
      assert.throws(() => autorizar(e, id), recusa("origem-sem-prova"));
    }
    {
      // Aberta antes da autorização da fase: não é desta fase.
      const e = exemplo(t);
      const id = pergunta(e, { abertura, quando: "antes" });
      autorizarEm(e, ANTES_DO_CONSERTO.autorizada);
      replanoDaT1(e, id);
      assert.throws(() => autorizar(e, id), recusa("pergunta-de-outro-ciclo"));
    }
  }
});

/**
 * Re-plano que só troca a Verificação de uma task, com `Replano-Pergunta` (percalço 1 da F0 do L4,
 * hotfix conducao-niveis-e-replano): antes, `diferencaDoPlano` não contava a Verificação, o `proximo`
 * seguia sob o plano congelado sem `autorizar-pela-resposta`, e o `conferir` devolvia a Verificação
 * velha. Agora o laço reautoriza pela resposta e o `conferir` lê a do plano vigente.
 */
test("re-plano só de Verificação com Replano-Pergunta: autorizar-pela-resposta, e o conferir lê a Verificação nova", (t) => {
  const e = exemplo(t);
  autorizar(e, doAutorizar(e));
  const VELHA = "grep -q 'export function despedida' src/despedida.mjs";
  const NOVA = "grep -q 'despedida' src/despedida.mjs";
  assert.equal(conferir({ repo: e.dir, ciclo: CICLO, task: "T1" }).comando, VELHA);
  const id = pergunta(e, { abertura: LIVRE });
  const PLANO = path.join(e.dir, "docs", "planos", `${CICLO}.md`);
  writeFileSync(PLANO, readFileSync(PLANO, "utf8").replace(`**Verificação:** \`${VELHA}\``, `**Verificação:** \`${NOVA}\``));
  e.g("add", "-A");
  e.g("commit", "-q", "-m", `${CICLO}-F1 — re-plano da Verificação da T1`, "-m", `Replano-Pergunta: ${id}`);
  const r = proximo({ repo: e.dir, ciclo: CICLO, entrada: {} });
  assert.equal(r.acao, "autorizar-pela-resposta", JSON.stringify(r));
  assert.equal(r.pergunta, id);
  assert.deepEqual(r.tasksMudadas.map((d) => d.task), ["T1"]);
  autorizar(e, id);
  assert.equal(conferir({ repo: e.dir, ciclo: CICLO, task: "T1" }).comando, NOVA);
  assert.notEqual(proximo({ repo: e.dir, ciclo: CICLO, entrada: {} }).acao, "autorizar-pela-resposta");
});

test("pós-merge trocado é mudança de alcance (não herda pelo sim do ciclo nem segue sozinho)", () => {
  const plano = (posMerge) => ({ porId: new Map([["T1", { outputs: [], verificacao: "x", estacao: "servidor", fase: "F1", posMerge }]]) });
  assert.deepEqual(mudancasDeAlcance(plano(false), plano(true)), ["T1"]);
  assert.deepEqual(mudancasDeAlcance(plano(false), plano(undefined)), []);
});
