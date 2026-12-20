/**
 * motivo-da-recusa-no-brief.test.mjs — a tentativa seguinte a uma recusa leva o motivo, e a task no teto
 * de falhas passada à condutora tem saída (D-VEGA42-2, T9 do VEGA-42; AC-VEGA42-2).
 *
 * NOMES DE TESTE SÃO CONTRATO: conferidos por `assert-test-names.mjs --file/--name`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { contextoDoProximo, nonce, proximo } from "../conducao.mjs";
import { anexarAoBrief, motivoDaRecusa } from "../git-conducao.mjs";
import { regraVigia } from "../regras.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(AQUI, "..", "conducao.mjs");
const CICLO = "TESTE-1-recusa";
const CAMINHO = `.agents/ciclo/teste/${CICLO}/canonico.md`;
const MOTIVO = "verificacao vermelha: o teste nomeado nao rodou; faltou exportar a funcao";

const gitEm = (dir) => (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const task = (id) =>
  [
    `#### ${id} — tarefa ${id}`,
    "",
    `- **Objetivo:** tarefa ${id}`,
    "- **satisfies:** [AC-TESTE1-1]",
    "- **Inputs:** `README.md`",
    `- **Outputs:** \`src/${id.toLowerCase()}.mjs\` (create)`,
    "- **Estação:** servidor",
    "- **Independente:** sim",
    "- **Steps:** faz",
    `- **Verificação:** \`echo ${id}\`.`,
    "- **Esperado:** exit 0.",
    "- **Falha-se:** exit 1.",
    `- **Commit:** \`${CICLO}-F1/${id} — tarefa ${id}\``,
    "",
  ].join("\n");

const canonico = () =>
  ["---", `cycle: ${CICLO}`, "opened: 2026-12-19", "---", "", "## 1. Goal", "", "### 1.5 Modo de Execução", "", "**Largura do ciclo:** 1", "", "## 3. Tasks", "", "### F1 — fase F1 (**Modelo:** sonnet)", "", task("T1"), "## 4. Pronto", ""].join("\n");

function ambiente(t) {
  const raiz = pastaTemporaria("motivo-da-recusa-");
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const origin = path.join(raiz, "origin.git");
  execFileSync("git", ["init", "-q", "--bare", origin]);
  const maestra = path.join(raiz, "maestra");
  mkdirSync(maestra);
  const g = gitEm(maestra);
  g("init", "-q", "-b", "ciclo-teste");
  for (const [k, v] of [["core.hooksPath", "/dev/null"], ["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"]]) g("config", k, v);
  g("remote", "add", "origin", origin);
  mkdirSync(path.join(maestra, path.dirname(CAMINHO)), { recursive: true });
  writeFileSync(path.join(maestra, "README.md"), "fixture\n");
  writeFileSync(path.join(maestra, CAMINHO), canonico());
  g("add", "-A");
  g("commit", "-q", "-m", "plano");
  g("commit", "-q", "--allow-empty", "-m", "Conducao: ciclo niveis 2", "-m", "Conducao-Niveis: 2");
  g("push", "-q", "origin", "ciclo-teste", "ciclo-teste:main");
  const verbo = (...args) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args, "--repo", maestra, "--ciclo", CICLO], { encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
    assert.equal(r.status, 0, `${args.join(" ")} → ${r.status}\n${r.stderr}\n${r.stdout}`);
    return JSON.parse(r.stdout.split("\n").filter(Boolean).at(-1));
  };
  verbo("autorizar-ciclo", "F1", "--sim", "sim, pode tocar a F1", "--pergunta", "p-00000000000000a1");
  return { maestra, g, verbo };
}

const briefDe = (a, tentativa) => {
  const ref = `refs/conducao-brief/${CICLO}/T1/${tentativa}`;
  a.g("fetch", "-q", "origin", `+${ref}:refs/remotes/teste-brief`);
  return a.g("log", "-1", "--format=%b", "refs/remotes/teste-brief");
};

test("brief da tentativa seguinte traz o motivo da recusa", (t) => {
  const a = ambiente(t);
  a.verbo("abrir", "T1", "--tentativa", "1", "--nonce", "nonceT11", "--modo-maestra", "auto");
  assert.doesNotMatch(briefDe(a, 1), /o motivo da recusa na tentativa anterior/);
  a.verbo("registrar-falha", "T1", "--tentativa", "1", "--coberta", "nao", "--motivo", MOTIVO);
  a.verbo("abrir", "T1", "--tentativa", "2", "--nonce", "nonceT12", "--modo-maestra", "auto");
  const brief = briefDe(a, 2);
  assert.match(brief, /## o motivo da recusa na tentativa anterior/);
  assert.ok(brief.includes(MOTIVO), "o motivo vai verbatim");
  assert.deepEqual(motivoDaRecusa(a.maestra, "T1", 2, CICLO), { fim: "falhou", tentativa: 1, motivo: MOTIVO });
  assert.equal(motivoDaRecusa(a.maestra, "T1", 1, CICLO), null, "primeira tentativa não tem recusa");
});

test("falha sem motivo gravado não inventa seção no brief", () => {
  const brief = "# brief\n";
  assert.equal(anexarAoBrief(brief, { recusa: null }), brief);
  const com = anexarAoBrief(brief, { recusa: { fim: "falhou", tentativa: 1, motivo: "a ``` b" } });
  assert.match(com, /````\na ``` b\n````/, "a cerca é mais longa que as crases do motivo");
});

// ── teto de falhas passado à condutora ───────────────────────────────────────

const HEAD = "d".repeat(40);
const BLOB = "b".repeat(40);
const acao = (tipo, alvo, tentativa, campos) => ({ acao: tipo, nonce: nonce(CICLO, alvo, tentativa, HEAD), ciclo: CICLO, head: HEAD, plano: BLOB, ...campos });
const planoDe = (estacao) => {
  const t = { id: "T1", fase: "F1", deps: [], outputs: ["a/T1.mjs"], estacao, fechamento: false, publicacao: [], protegida: [], classe: "comum", prazoMin: 120, posMerge: false, coordenadas: null };
  return { largura: 1, fases: [{ id: "F1", modelo: "m", tasks: ["T1"] }], porId: new Map([["T1", t]]) };
};
const estado = (falhas, falhasAmbiente = 0) => ({
  feitas: new Set(),
  recusadas: new Set(),
  emVoo: new Map(),
  falhas: new Map([["T1", falhas]]),
  falhasAmbiente: new Map([["T1", falhasAmbiente]]),
  maxTent: new Map([["T1", Math.max(falhas, 1)]]),
  trazidas: new Map(),
  decididos: new Set(),
  revertidasSemFalha: new Map(),
});
const ctxDe = (estacao, falhas, falhasAmbiente) =>
  contextoDoProximo(
    { ciclo: CICLO, head: HEAD, plano: planoDe(estacao), planoBlob: BLOB, planoHead: null, planoHeadBlob: null, diffPlano: null, autorizacoes: [{ tipo: "autorizada", sha: "a".repeat(40), fase: "F1", plano: BLOB, herdada: null }], estado: estado(falhas, falhasAmbiente), entrada: {}, encerradas: new Set() },
    acao,
  );

test("task no teto passada a condutora sai do laco de teto-de-falhas", () => {
  assert.equal(regraVigia(ctxDe("servidor", 3)).motivo, "teto-de-falhas", "no servidor o teto segue valendo");
  assert.equal(regraVigia(ctxDe("condutora", 3)), null, "passada à condutora, a vigia não pergunta o teto");
  assert.equal(regraVigia(ctxDe("servidor", 0, 99)).motivo, "teto-de-falhas-ambiente");
  assert.equal(regraVigia(ctxDe("condutora", 0, 99)), null, "o teto de ambiente também sai do laço");
});

// ── entrada-invalida: saída de agente conserta, pessoa pergunta ──────────────

test("entrada invalida de agente entra no teto de conserto e a de pessoa pergunta", (t) => {
  const a = ambiente(t);
  const ruim = { filha: [] };
  const conserta = proximo({ repo: a.maestra, ciclo: CICLO, entrada: ruim, consertos: {} });
  assert.equal(conserta.acao, "esperar");
  assert.equal(conserta.motivo, "refazer-entrada");
  assert.equal(conserta.conserto.n, 1);
  const teto = proximo({ repo: a.maestra, ciclo: CICLO, entrada: ruim, consertos: { "entrada-invalida": conserta.conserto.teto } });
  assert.equal(teto.acao, "perguntar");
  assert.equal(teto.motivo, "entrada-invalida");
  const semConta = proximo({ repo: a.maestra, ciclo: CICLO, entrada: ruim });
  assert.equal(semConta.motivo, "entrada-invalida", "sem a conta da fase pergunta como antes");
  const pessoa = proximo({ repo: a.maestra, ciclo: CICLO, entrada: ruim, consertos: {}, origemDaEntrada: "pessoa" });
  assert.equal(pessoa.motivo, "entrada-invalida", "dado de pessoa segue perguntando");
});
