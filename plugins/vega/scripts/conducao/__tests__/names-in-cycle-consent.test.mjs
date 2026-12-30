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
  return { dir, escrever, proximo, autorizar };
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
