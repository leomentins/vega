// destino: porta sempre
/**
 * names-in-cycle-consent.test.mjs — o sim do ciclo mostra o nome de tudo o que vai sumir do banco
 * (VEGA-38 T30, AC-VEGA38-7). O plano declara em `**Some do banco:**`, a pergunta lista por fase,
 * a marca guarda a lista e o `p-…`, e o re-plano que acrescenta nome pergunta só o nome novo.
 *
 * Hooks desligados no repo de teste (core.hooksPath=/dev/null); origin bare em pasta temporária.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { autorizarCiclo } from "../git-conducao.mjs";
import { lerMarcas } from "../marcas.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { abrir } from "../../pergunta/comando.mjs";
import { conteudoDaPergunta, idDaPergunta } from "../../pergunta/forma.mjs";
import { perguntaDoAutorizar } from "../../pergunta/prova.mjs";
import { COORDENADAS_DE_TESTE, pecasDuble, registroBancoDuble } from "../../pergunta/__tests__/dubles.mjs";

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "conducao.mjs");
const CICLO = "TESTE-1-conducao";
const CAMINHO = `.agents/ciclo/teste/${CICLO}/canonico.md`;
const PERGUNTA = "p-0123456789abcdef";
const SIM = "sim, pode conduzir o ciclo";

function task(id, some) {
  return [
    `#### ${id} — tarefa ${id}`,
    "",
    `- **Objetivo:** tarefa ${id}`,
    "- **satisfies:** [AC-TESTE1-1]",
    "- **Inputs:** `README.md`",
    `- **Outputs:** \`src/${id.toLowerCase()}.mjs\` (create)`,
    "- **Estação:** condutora",
    "- **Independente:** sim",
    "- **Publicação:** não",
    ...(some ? [`- **Some do banco:** ${some}`] : []),
    "- **Steps:** faz",
    `- **Verificação:** \`echo ${id}\`.`,
    "- **Esperado:** exit 0.",
    "- **Falha-se:** exit 1.",
    `- **Commit:** \`${CICLO}-F1/${id} — tarefa ${id}\``,
    "",
  ].join("\n");
}

const plano = (f1, f2) =>
  ["---", `cycle: ${CICLO}`, "opened: 2026-10-23", "---", "", "## 1. Goal", "", "### 1.5 Modo de Execução", "", "**Largura do ciclo:** 1", "", "## 3. Tasks", "", "### F1 — fase F1 (**Modelo:** sonnet)", "", ...f1, "### F2 — fase F2 (**Modelo:** sonnet)", "", ...f2, "## 4. Pronto", ""].join("\n");

function novoRepo(t, texto) {
  const raiz = pastaTemporaria("nomes-no-sim-");
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const origin = path.join(raiz, "origin.git");
  execFileSync("git", ["init", "-q", "--bare", origin]);
  const dir = path.join(raiz, "condutora");
  mkdirSync(dir);
  const g = (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  g("init", "-q", "-b", "ciclo-teste");
  for (const [k, v] of [["core.hooksPath", "/dev/null"], ["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"]]) g("config", k, v);
  g("remote", "add", "origin", origin);
  mkdirSync(path.join(dir, path.dirname(CAMINHO)), { recursive: true });
  const escrever = (novo, msg) => {
    writeFileSync(path.join(dir, CAMINHO), novo);
    g("add", CAMINHO);
    g("commit", "-q", "-m", msg);
  };
  escrever(texto, "plano");
  g("commit", "-q", "--allow-empty", "-m", "Conducao: ciclo niveis 2", "-m", "sim", "-m", "Conducao-Niveis: 2");
  const proximo = () => {
    const r = spawnSync(process.execPath, [SCRIPT, "proximo", "--repo", dir, "--ciclo", CICLO], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout.trim());
  };
  /** O sim do ciclo por uma pergunta cujo contexto é `mostrado`. */
  const autorizar = (id, mostrado) => {
    const opcao = { letra: "a", texto: SIM };
    const perguntas = {
      perguntaDoAutorizar: () => ({
        origem: "digitado",
        abertura: { pergunta_id: id, ciclo: CICLO, ponteiro: "autorizar-ciclo:F1", itens: [{ numero: 1, contexto: mostrado, recomendada: "a", opcoes: [opcao] }] },
        escolhas: [{ numero: 1, letra: "a" }],
      }),
    };
    return autorizarCiclo({ repo: dir, ciclo: CICLO, fase: "F1", sim: SIM, pergunta: id, pecas: { perguntas } });
  };
  const autorizarCom = (id, perguntas) => autorizarCiclo({ repo: dir, ciclo: CICLO, fase: "F1", sim: SIM, pergunta: id, pecas: { perguntas } });
  return { dir, escrever, proximo, autorizar, autorizarCom };
}

const INICIAL = plano([task("T1", "`drop table public.velha` · `retype column public.t.c`")], [task("T2", "`drop column public.t.x`")]);

test("a pergunta do sim do ciclo lista o que some", (t) => {
  const r = novoRepo(t, INICIAL);
  const p = r.proximo();
  assert.equal(p.motivo, "autorizar-ciclo", JSON.stringify(p));
  assert.deepEqual(p.someDoBanco, [
    { fase: "F1", nomes: [{ nome: "drop table public.velha", perguntaNaPublicacao: false }, { nome: "retype column public.t.c", perguntaNaPublicacao: true }] },
    { fase: "F2", nomes: [{ nome: "drop column public.t.x", perguntaNaPublicacao: false }] },
  ]);
  assert.equal(p.listaNaPergunta, "Some do banco — F1: `drop table public.velha`, `retype column public.t.c` (pergunta de novo na publicação); F2: `drop column public.t.x`");
  // Pergunta que omite um nome (ou só traz um parecido) não grava nada.
  assert.throws(() => r.autorizar(PERGUNTA, "`drop table public.velha_2` · `retype column public.t.c` · `drop column public.t.x`"), /drop table public\.velha/);
  // Comentário escondido não conta como mostrado.
  assert.throws(() => r.autorizar(PERGUNTA, `ok <!-- ${p.listaNaPergunta} -->`), /não mostra o que some/);
  assert.equal(lerMarcas(r.dir, "HEAD", CICLO).filter((m) => m.tipo === "autorizada").length, 0);
  r.autorizar(PERGUNTA, p.listaNaPergunta);
  const [marca] = lerMarcas(r.dir, "HEAD", CICLO).filter((m) => m.tipo === "autorizada");
  assert.deepEqual(marca.some, ["drop table public.velha", "retype column public.t.c", "drop column public.t.x"]);
  assert.equal(marca.pergunta, PERGUNTA);
});

test("o re-plano que acrescenta nome pergunta só o nome novo", (t) => {
  const r = novoRepo(t, INICIAL);
  r.autorizar(PERGUNTA, r.proximo().listaNaPergunta);
  assert.notEqual(r.proximo().acao, "perguntar");
  r.escrever(plano([task("T1", "`drop table public.velha` · `retype column public.t.c` · `drop view public.nova`")], [task("T2", "`drop column public.t.x`")]), `${CICLO}-F1 — re-plano`);
  const p = r.proximo();
  assert.equal(p.acao, "perguntar", JSON.stringify(p));
  assert.deepEqual(p.someDoBanco, [{ fase: "F1", nomes: [{ nome: "drop view public.nova", perguntaNaPublicacao: false }] }]);
  r.autorizar("p-fedcba9876543210", p.listaNaPergunta);
  assert.deepEqual(lerMarcas(r.dir, "HEAD", CICLO).findLast((m) => m.tipo === "autorizada").some, ["drop view public.nova"]);
  assert.notEqual(r.proximo().acao, "perguntar");
});

/** O registro de verdade do comando (dublê do banco), com a resposta `D1a` do operador provada no transcript. */
function registroComResposta() {
  const sessao = "zz-test-reabertura";
  const b = registroBancoDuble(pecasDuble().pecas);
  const pasta = pastaTemporaria("nomes-reabertura-");
  const transcript = path.join(pasta, `${sessao}.jsonl`);
  writeFileSync(transcript, "");
  const falas = [];
  const pergunta = (contexto, extra = {}) => ({
    sessao,
    ciclo: CICLO,
    ...extra,
    pergunta: {
      numero: 1,
      assunto: "autorizar o ciclo",
      papel: "operador",
      has_patient_data: false,
      ponteiro: "autorizar-ciclo:F1",
      itens: [{ titulo: "conduzir o ciclo", contexto, opcoes: [{ texto: SIM, pro: "anda", contra: "gasta" }, { texto: "não, espera", pro: "poupa", contra: "para" }], recomendada: "a", motivo: "plano revisado", coordenadas: COORDENADAS_DE_TESTE }],
    },
  });
  return {
    b,
    abrir: (contexto, carimbo, extra) => abrir(pergunta(contexto, extra), { registro: b.registro, carimbo, env: {} }),
    async responder(pergunta_id, quando) {
      const uuid = `u-${falas.length}`;
      falas.push({ uuid, sessionId: sessao, type: "user", origin: { kind: "human" }, timestamp: quando, message: { content: "D1a" } });
      const comum = { pergunta_id, sessao, ciclo: CICLO, carimbo: quando };
      b.linhas.push({ ...comum, evento: "resposta", resposta_literal: "D1a", escolha: "a", origem_resposta: "agente" }, { ...comum, evento: "autoria", origem_resposta: "digitado", prova: `transcript:${transcript}#${uuid}` });
    },
    perguntas: { perguntaDoAutorizar: (id) => perguntaDoAutorizar(id, { eventos: b.linhas, achar: (s) => (s === sessao ? transcript : null), lerEntradas: () => falas }) },
  };
}

test("reabrir com outra lista não aproveita a primeira: o sim só grava os nomes do bloco respondido", async (t) => {
  const r = novoRepo(t, INICIAL);
  const reg = registroComResposta();
  const lista = r.proximo().listaNaPergunta;
  const curta = "Some do banco — F1: `drop table public.velha`";
  const primeira = await reg.abrir(lista, "2026-12-30T10:00:00.000Z");
  // Reabrir calado com outra lista recusa, citando a que existe.
  await assert.rejects(reg.abrir(curta, "2026-12-30T11:00:00.000Z"), (e) => /^conteudo-diferente/.test(e.message) && e.message.includes(primeira.pergunta_id));
  const segunda = await reg.abrir(curta, "2026-12-30T11:00:00.000Z", { supersedes: primeira.pergunta_id });
  assert.notEqual(segunda.pergunta_id, primeira.pergunta_id);
  await reg.responder(segunda.pergunta_id, "2026-12-30T11:05:00.000Z");
  assert.throws(() => r.autorizarCom(segunda.pergunta_id, reg.perguntas), /não mostra o que some do banco: retype column public\.t\.c · drop column public\.t\.x/);
  assert.equal(lerMarcas(r.dir, "HEAD", CICLO).filter((m) => m.tipo === "autorizada").length, 0);
  // Na outra ordem (a lista completa supera a curta), o sim grava os nomes que o operador viu.
  const outro = registroComResposta();
  const parcial = await outro.abrir(curta, "2026-12-30T10:00:00.000Z");
  const inteira = await outro.abrir(lista, "2026-12-30T12:00:00.000Z", { supersedes: parcial.pergunta_id });
  await outro.responder(inteira.pergunta_id, "2026-12-30T12:05:00.000Z");
  r.autorizarCom(inteira.pergunta_id, outro.perguntas);
  assert.deepEqual(lerMarcas(r.dir, "HEAD", CICLO).find((m) => m.tipo === "autorizada").some, ["drop table public.velha", "retype column public.t.c", "drop column public.t.x"]);
});

test("com o registro fora do ar, a reabertura com outra lista já nasce com outro id, e a redação nova da mesma lista mantém o id e a resposta", async () => {
  const reg = registroComResposta();
  const primeira = await reg.abrir("Some do banco — F1: `drop table public.velha`, `drop view public.v`", "2026-12-30T10:00:00.000Z");
  await reg.responder(primeira.pergunta_id, "2026-12-30T10:05:00.000Z");
  const redigida = await reg.abrir("Vão embora na `F1`: `drop view public.v` e `drop table public.velha`", "2026-12-30T10:10:00.000Z");
  assert.equal(redigida.pergunta_id, primeira.pergunta_id);
  assert.equal(reg.perguntas.perguntaDoAutorizar(redigida.pergunta_id).origem, "digitado");
  const fora = registroComResposta();
  fora.b.fora = true;
  const a = await fora.abrir("Some do banco — F1: `drop table public.velha`", "2026-12-30T10:00:00.000Z");
  const b = await fora.abrir("Some do banco — F1: `drop table public.outra`", "2026-12-30T11:00:00.000Z", { supersedes: a.pergunta_id });
  assert.notEqual(b.pergunta_id, a.pergunta_id);
});

test("a pergunta que mostra o que some não aceita id dado à mão", async () => {
  const reg = registroComResposta();
  const entrada = { sessao: "zz-test-reabertura", ciclo: CICLO, pergunta: { id: PERGUNTA, numero: 1, assunto: "x", papel: "operador", has_patient_data: false, itens: [{ titulo: "t", contexto: "`drop table public.velha`", opcoes: [{ texto: "s", pro: "a", contra: "b" }, { texto: "n", pro: "a", contra: "b" }], recomendada: "a", motivo: "m", coordenadas: COORDENADAS_DE_TESTE }] } };
  await assert.rejects(abrir(entrada, { registro: reg.b.registro, env: {} }), /id-dado-com-nomes/);
  // Sem nomes, o id dado também não alcança a abertura que os tem, nem fora do ponteiro do autorizar.
  const { b } = reg;
  const comNomes = await reg.abrir("`drop table public.velha`", "2026-12-30T10:00:00.000Z");
  const semNomes = structuredClone(entrada);
  semNomes.pergunta.id = comNomes.pergunta_id;
  semNomes.pergunta.itens[0].contexto = "nada some do banco";
  await assert.rejects(abrir(semNomes, { registro: b.registro, env: {} }), /conteudo-diferente/);
  await assert.rejects(abrir({ ...semNomes, ciclo: "OUTRO-1" }, { registro: b.registro, env: {} }), /conteudo-diferente/);
  // Registro fora do ar: a abertura daquele id não se lê, e o id dado recusa.
  const fora = registroComResposta();
  fora.b.fora = true;
  await assert.rejects(abrir(semNomes, { registro: fora.b.registro, env: {} }), /id-dado-sem-registro/);
  assert.equal(fora.b.fila.length, 0);
  semNomes.pergunta.ponteiro = "autorizar-ciclo:F1";
  await assert.rejects(abrir(semNomes, { registro: b.registro, env: {} }), /id-dado-com-nomes/);
  b.linhas.length = 0;
  assert.equal(reg.b.linhas.length, 0);
});

test("a pergunta gravada antes da regra mantém o id com a mesma lista, e com outra (ou nenhuma) não se reaproveita", async () => {
  const reg = registroComResposta();
  const nomes = "Some do banco — F1: `drop table public.velha`";
  const nova = await reg.abrir(nomes, "2026-12-30T10:00:00.000Z");
  // A abertura como o código de antes a gravava: o id e o conteúdo sem os nomes.
  const [ab] = reg.b.linhas;
  ab.conteudo = conteudoDaPergunta(ab.itens, { comNomes: false });
  ab.pergunta_id = idDaPergunta({ sessao: ab.sessao, numero: 1, assunto: ab.assunto, conteudo: ab.conteudo });
  assert.notEqual(ab.pergunta_id, nova.pergunta_id);
  const antigo = ab.pergunta_id;
  // Ainda sem resposta, superá-la com outra lista (ou nenhuma) abre outra, em vez de devolver a antiga.
  assert.notEqual((await reg.abrir("nada some", "2026-12-30T10:01:00.000Z", { supersedes: antigo })).pergunta_id, antigo);
  reg.b.linhas.length = 1;
  await reg.responder(antigo, "2026-12-30T10:05:00.000Z");
  assert.equal((await reg.abrir(nomes, "2026-12-30T11:00:00.000Z")).pergunta_id, antigo);
  for (const outra of ["nada some do banco", "Some do banco — F1: `drop table public.outra`"]) {
    await assert.rejects(reg.abrir(outra, "2026-12-30T11:00:00.000Z"), /conteudo-diferente/, outra);
    assert.notEqual((await reg.abrir(outra, "2026-12-30T11:00:00.000Z", { supersedes: antigo })).pergunta_id, antigo, outra);
  }
});
