/**
 * yes-mark-proof.test.mjs — a marca do sim anotada à mão só libera publicação quando a pergunta que
 * ela cita se confere no registro; as marcas de antes seguem pela lista fechada (VEGA-38 T73,
 * D-VEGA38-63).
 *
 * destino: porta sempre — guarda o que libera publicação em produção.
 *
 * Repo git em pasta temporária, hooks desligados; o registro de perguntas é o dublê do projeto de
 * teste, ou o código de adaptador que o próprio repo declara.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { PROJETO_DE_TESTE } from "../adaptador.mjs";
import { nonce } from "../conducao.mjs";
import { publicacaoAutorizada } from "../consentimento.mjs";
import { LEGACY_YES_MARKS } from "../legacy-yes-marks.mjs";
import { coberturaDasPublicacoes } from "../maestra-loop.mjs";
import { lerPlanoNoCommit } from "../ler-plano.mjs";

const CYCLE = "TESTE-73-prova";
const PLAN = `.agents/ciclo/teste/${CYCLE}/canonico.md`;
const SIM = "sim, pode conduzir o ciclo";
const ID = "p-00000000000000c1";
const OTHER_ID = "p-00000000000000c2";

const planText = [
  "---",
  `cycle: ${CYCLE}`,
  "opened: 2026-12-01",
  "---",
  "",
  "## 1. Goal",
  "",
  "**Largura do ciclo:** 1",
  "",
  "## 3. Tasks",
  "",
  "### F1 — fase F1 (**Modelo:** sonnet)",
  "",
  "#### T1 — tarefa T1",
  "",
  "- **Objetivo:** tarefa T1",
  "- **satisfies:** [AC-TESTE73-1]",
  "- **Inputs:** `README.md`",
  "- **Outputs:** `apps/loja/src/a.ts` (create)",
  "- **Estação:** condutora",
  "- **Independente:** sim",
  "- **Publicação:** sim, aditiva: `db push`",
  "- **Steps:** faz",
  "- **Verificação:** `true`.",
  "- **Esperado:** exit 0.",
  "- **Falha-se:** exit 1.",
  `- **Commit:** \`${CYCLE}-F1/T1 — tarefa T1\``,
  "",
  "## 4. Pronto",
  "",
].join("\n");

/** Repo com o plano; `registry`: `"ok"` (o dublê), `"agente"`, `"repasse-hub"` ou `"fora"`. */
function world(t, registry = "ok", option = { texto: SIM, recomendada: "a" }) {
  const repo = pastaTemporaria("yes-mark-proof-");
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const g = (args, env = {}) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...env } }).trim();
  g(["init", "-q", "-b", "ciclo-teste"]);
  for (const [k, v] of [["core.hooksPath", "/dev/null"], ["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"]]) g(["config", k, v]);
  mkdirSync(path.join(repo, path.dirname(PLAN)), { recursive: true });
  writeFileSync(path.join(repo, PLAN), planText);
  g(["add", PLAN]);
  g(["commit", "-q", "-m", "plano"]);
  const blob = g(["rev-parse", `HEAD:${PLAN}`]);
  /** Marca do sim escrita à mão; devolve o sha. */
  const yes = ({ id = null, cycle = true, env = {}, sim = SIM } = {}) => {
    const trailers = [`Conducao-Plano: ${blob}`, ...(cycle ? ["Conducao-Ciclo: sim"] : []), ...(id ? [`Conducao-Pergunta: ${id}`] : [])];
    g(["commit", "-q", "--allow-empty", "-m", "Conducao: F1 autorizada", "-m", sim, "-m", trailers.join("\n")], env);
    return g(["rev-parse", "HEAD"]);
  };
  /** Marca com linhas soltas num parágrafo do corpo, fora do bloco final de trailers. */
  const forged = ({ body, trailers }) => {
    g(["commit", "-q", "--allow-empty", "-m", "Conducao: F1 autorizada", "-m", SIM, ...(body ? ["-m", body] : []), "-m", [`Conducao-Plano: ${blob}`, ...trailers].join("\n")]);
    return g(["rev-parse", "HEAD"]);
  };
  const covered = (legacy) => {
    const map = coberturaDasPublicacoes(repo, CYCLE, legacy ? { legacy } : {});
    return { yes: publicacaoAutorizada(map, lerPlanoNoCommit(repo, "HEAD", CYCLE).plano.porId.get("T1")), unreadable: map.ilegiveis };
  };
  if (registry !== "ok") {
    const answer = registry === "fora" ? { origem: "digitado", sem_registro: true } : { origem: registry };
    const opening = { ciclo: CYCLE, ponteiro: "autorizar-ciclo:F1", itens: [{ numero: 1, opcoes: [{ letra: "a", texto: option.texto }], recomendada: option.recomendada }] };
    // O adaptador do próprio repo: o do projeto de teste, com o registro trocado.
    const declaration = JSON.parse(readFileSync(path.join(PROJETO_DE_TESTE, ".altair", "adaptador.json"), "utf8"));
    const code = pathToFileURL(path.join(PROJETO_DE_TESTE, ".altair", "canonico.mjs")).href;
    mkdirSync(path.join(repo, ".altair"), { recursive: true });
    writeFileSync(path.join(repo, ".altair", "adaptador.json"), JSON.stringify({ ...declaration, codigo: "registro.mjs" }));
    writeFileSync(
      path.join(repo, ".altair", "registro.mjs"),
      `export { default } from ${JSON.stringify(code)};\nexport function consentimentoDoProjeto() { return { perguntas: { perguntaDoAutorizar: (id) => ({ ...${JSON.stringify(answer)}, abertura: { ...${JSON.stringify(opening)}, pergunta_id: id }, escolhas: [{ numero: 1, letra: "a" }] }) } }; }\n`,
    );
  }
  return { yes, forged, covered };
}

test("marca nova sem pergunta não libera publicação", (t) => {
  for (const cycle of [true, false]) {
    const w = world(t);
    const sha = w.yes({ cycle });
    const r = w.covered();
    assert.equal(r.yes, null);
    assert.deepEqual(r.unreadable, [`${sha.slice(0, 8)} (sem pergunta citada)`]);
  }
});

test("a opção da adoção prova o sim mesmo sem recomendada", (t) => {
  const texto = "adotar T1–T2 como feitas à mão e retomar o laço na T3";
  const w = world(t, "digitado", { texto, recomendada: undefined });
  w.yes({ id: ID, sim: texto });
  assert.deepEqual(w.covered().unreadable, []);
});

test("a opção escolhida que não é a recomendada, ou é um não, não prova o sim", (t) => {
  for (const [texto, recomendada] of [[SIM, "b"], [SIM, undefined], ["não autorizo, parar o ciclo", "a"]]) {
    const w = world(t, "digitado", { texto, recomendada });
    w.yes({ id: ID, sim: texto });
    const r = w.covered();
    assert.equal(r.yes, null, `${texto} / ${recomendada}`);
    assert.match(r.unreadable.join(), /resposta-nao-autoriza/);
  }
});

test("marca nova com pergunta que não se confere não libera", (t) => {
  for (const [registry, reason] of [["agente", "origem-sem-prova"], ["repasse-hub", "repasse-hub, sem prova"]]) {
    const w = world(t, registry);
    const sha = w.yes({ id: ID });
    const r = w.covered();
    assert.equal(r.yes, null, registry);
    assert.deepEqual(r.unreadable, [`${sha.slice(0, 8)} (${reason})`]);
  }
  // A mesma pergunta em duas marcas: nenhuma das duas se confere.
  const reused = world(t);
  reused.yes({ id: ID });
  reused.yes({ id: ID });
  assert.equal(reused.covered().yes, null);
  // Herança escrita fora do bloco final: a marca não se prova pelo sim de outra.
  const borrowed = world(t);
  const genuine = borrowed.yes({ id: ID, cycle: false });
  const copy = borrowed.forged({ body: `Conducao-Herdada: ${genuine}\nConducao-Pergunta: ${ID}`, trailers: ["Conducao-Ciclo: sim"] });
  assert.deepEqual(borrowed.covered().unreadable, [`${copy.slice(0, 8)} (herança fora do bloco de trailers)`]);
  // A linha de parada recuada não abre a porta das perguntas de outra coisa.
  const stop = world(t);
  const indented = stop.forged({ trailers: ["Conducao-Ciclo: sim", `Conducao-Pergunta: ${ID}`, "  Conducao-Pergunta-Parada: sim"] });
  const refused = stop.covered();
  assert.equal(refused.yes, null);
  assert.deepEqual(refused.unreadable, [`${indented.slice(0, 8)} (parada fora do bloco de trailers)`]);
});

test("marca nova com pergunta provada libera", (t) => {
  for (const cycle of [true, false]) {
    const w = world(t);
    const sha = w.yes({ id: ID, cycle });
    const r = w.covered();
    assert.equal(r.yes?.origem, sha);
    assert.deepEqual(r.unreadable, []);
  }
});

test("marca da lista fechada segue valendo", (t) => {
  const w = world(t, "fora");
  const sha = w.yes();
  const r = w.covered(new Set([sha]));
  assert.equal(r.yes?.origem, sha);
  assert.deepEqual(r.unreadable, []);
});

test("data antiga no commit não põe a marca na lista", (t) => {
  const w = world(t);
  const old = "2026-11-01T12:00:00Z";
  w.yes({ env: { GIT_COMMITTER_DATE: old, GIT_AUTHOR_DATE: old } });
  assert.equal(w.covered().yes, null);
});

test("registro fora do ar não libera marca nova", (t) => {
  const w = world(t, "fora");
  const sha = w.yes({ id: ID });
  const r = w.covered();
  assert.equal(r.yes, null);
  assert.deepEqual(r.unreadable, [`${sha.slice(0, 8)} (registro-fora)`]);
});

test("sim do ciclo novo sem prova zera os anteriores", (t) => {
  const w = world(t);
  const listed = w.yes();
  const legacy = new Set([listed]);
  assert.equal(w.covered(legacy).yes?.origem, listed);
  w.yes();
  assert.equal(w.covered(legacy).yes, null);
  // Falha fechada que se desfaz com um sim provado.
  const proven = w.yes({ id: OTHER_ID });
  assert.equal(w.covered(legacy).yes?.origem, proven);
  // O sim de fase sem prova não acrescenta nem derruba.
  w.yes({ cycle: false });
  assert.equal(w.covered(legacy).yes?.origem, proven);
});

test("a lista fechada não cresce", () => {
  assert.equal(LEGACY_YES_MARKS.size, 165);
  const all = [...LEGACY_YES_MARKS].sort();
  assert.ok(all.every((sha) => /^[0-9a-f]{40}$/.test(sha)));
  // O resumo do conteúdo: trocar um sha por outro também reprova.
  assert.equal(createHash("sha256").update(all.join("\n")).digest("hex"), "df492fa853f81b1f3c34d77c5d1ba0fdbd6908b3d5ef4f72fea528eb9d8ec5b0");
});

test("o nonce da condução nunca sai com 11 dígitos seguidos, que a varredura lê como CPF", () => {
  for (let i = 0; i < 60_000; i++) assert.doesNotMatch(nonce("C", "T1", 1, String(i)), /\d{11}/);
});
