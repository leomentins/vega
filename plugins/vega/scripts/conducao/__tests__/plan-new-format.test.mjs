/**
 * plan-new-format.test.mjs — a condução lê o `plan.md`, o campo que ocupa mais de uma linha e
 * decide a publicação pelo campo (VEGA-38 T11).
 *
 * Lê o leitor de plano, o código do adaptador e os planos vivos do repositório da fonte; na cópia
 * instalada do corpo, onde nada disso existe, os testes saem como pulados.
 *
 * destino: portão rápido
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { PUBLICACAO_DECLARADA, caminhoDoCanonico, lerPlano } from "../ler-plano.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, "..", "..", "..", "..", "..", "..");
const ADAPTADOR = path.join(RAIZ, ".vega", "sistoli.mjs");
const PARSE = path.join(RAIZ, ".claude", "scripts", "planning-pipeline", "plan-parse.mjs");
const EXEMPLO = path.join(RAIZ, ".claude", "scripts", "__tests__", "fixtures", "cycle-new-format");
const skip = [ADAPTADOR, PARSE, EXEMPLO].every((p) => existsSync(p)) ? false : "fora do repositório da fonte";

const codigo = skip ? null : (await import(pathToFileURL(ADAPTADOR).href)).default;
const leitor = skip ? null : await import(pathToFileURL(PARSE).href);

const ID = "EXMP-1-formato-novo";
const PASTA = `.agents/ciclo/exmp/${ID}`;

async function repoComExemplo() {
  const { pastaTemporaria } = await import(pathToFileURL(path.join(RAIZ, ".claude", "scripts", "testes", "pasta-temporaria.mjs")).href);
  const d = pastaTemporaria("plano-novo-");
  const g = (...a) => execFileSync("git", ["-C", d, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe" });
  g("init", "-q", "-b", `ciclo-${ID}`);
  mkdirSync(path.join(d, PASTA), { recursive: true });
  for (const n of ["plan.md", "spec.md"]) copyFileSync(path.join(EXEMPLO, n), path.join(d, PASTA, n));
  const commit = () => {
    g("add", "-A");
    g("commit", "-q", "-m", "plano");
  };
  commit();
  return { d, commit };
}

/** Plano de uma fase com as tasks dadas como corpo de bullets. */
const planoDe = (...tasks) =>
  ["---", "cycle: C", "---", "", "## 3. Tasks", "", "### F0 — Fase (**Modelo:** sonnet)", "", ...tasks.flatMap((corpo, i) => [`#### T${i + 1} — task ${i + 1}`, "", corpo, ""]), "## 4. Fim"].join("\n");

test("o plano novo é lido com fases, tasks e dependências", { skip }, async () => {
  const { d, commit } = await repoComExemplo();
  const caminho = caminhoDoCanonico(d, "HEAD", ID, codigo);
  assert.equal(caminho, `${PASTA}/plan.md`);
  const plano = lerPlano(execFileSync("git", ["-C", d, "show", `HEAD:${caminho}`], { encoding: "utf8" }), codigo);
  assert.deepEqual(plano.fases.map((f) => [f.id, f.tasks]), [["F0", ["T1"]], ["F1", ["T2"]]]);
  assert.deepEqual(plano.porId.get("T2").deps, ["T1"]);
  assert.deepEqual(plano.porId.get("T1").outputs, ["src/filtro.mjs", "src/filtro.test.mjs"]);
  // Com `canonico.md` na pasta, vale o antigo: o `plan.md` ao lado não é o plano.
  writeFileSync(path.join(d, PASTA, "canonico.md"), planoDe("- **Objetivo:** antigo."));
  commit();
  assert.equal(caminhoDoCanonico(d, "HEAD", ID, codigo), `${PASTA}/canonico.md`);
  assert.ok(codigo.plano.arquivado(`.agents/ciclo/exmp/closed/${ID}/plan.md`, ID));
  assert.ok(!codigo.plano.casa(`.agents/ciclo/exmp/closed/${ID}/plan.md`, ID));
});

test("o campo de três linhas é lido inteiro", { skip }, () => {
  const plano = lerPlano(
    planoDe(
      [
        "- **Outputs:** `a.mjs` (create) ·",
        "  `b.mjs` (modify) ·",
        "  `c.mjs` (modify)",
        "- **Steps:** primeiro `um.mjs`,",
        "  - **depois** `dois.mjs`,",
        "",
        "```",
        "# comentário dentro de cerca não é título: `tres.mjs`",
        "```",
        "",
        "> nota citada depois de linha em branco: `fora.mjs`",
        "- **Commit:** `C-F0/T1 — um assunto",
        "  quebrado em duas`",
        "---",
        "`depois-do-traco.mjs`",
      ].join("\n"),
    ),
    codigo,
  );
  const t = plano.porId.get("T1");
  assert.deepEqual(t.outputs, ["a.mjs", "b.mjs", "c.mjs"]);
  assert.deepEqual(t.passos, ["um.mjs", "dois.mjs", "tres.mjs"]);
  assert.equal(t.commit, "`C-F0/T1 — um assunto quebrado em duas`");
  // Os rótulos inline da Verificação seguem valendo quando caem na linha de baixo.
  const b = leitor.collectTaskBullets(["- **Verificação:** `node x.mjs`.", "  → **Esperado:** exit 0.", "  **Falha-se:** exit 1."]);
  assert.equal(b.get("Esperado"), "exit 0.");
  assert.equal(b.get("Falha-se"), "exit 1.");
});

test("citar o verbo de publicação não faz a task publicar", { skip }, () => {
  const plano = lerPlano(
    planoDe(
      "- **Publicação:** não\n- **Steps:** não rodar\n  `db push` nem `vercel --prod`.",
      "- **Publicação:** sim, a função sobe nesta task\n- **Steps:** publicar.",
      "- **Steps:** depois,\n  rodar o db push.",
    ),
    codigo,
  );
  assert.deepEqual(plano.porId.get("T1").publicacao, []);
  assert.deepEqual(plano.porId.get("T2").publicacao, [PUBLICACAO_DECLARADA]);
  assert.deepEqual(plano.porId.get("T3").publicacao, ["db push"]);
});

// ── a leitura nova contra a anterior ─────────────────────────────────────────

/**
 * Marca posta na frente do `sim` para a regra da publicação ler como antes da T11: sem começar por
 * `sim`, o campo não decide, e valem os verbos do texto. O resto do leitor não muda com ela.
 */
const ANTES = "(antes) ";

/** O código do adaptador lendo como antes da T11: cada campo só até o fim da linha. */
function codigoAnterior() {
  return {
    ...codigo,
    plano: {
      ...codigo.plano,
      ler(texto) {
        const lido = codigo.plano.ler(texto);
        const parsed = leitor.parseHeadings(texto);
        const { phases, tasks } = leitor.parseTasks(parsed, { soPrimeiraLinha: true });
        for (const t of tasks) {
          const p = t.bullets.get("Publicação");
          if (/^\s*sim\b/i.test(p ?? "")) t.bullets.set("Publicação", ANTES + p);
        }
        return { ...lido, fases: phases, tasks };
      },
    },
  };
}

const contem = (maior, menor) => menor.every((x) => maior.includes(x));
/** O que a leitura da publicação arrasta consigo na task. */
const DA_PUBLICACAO = ["publicacao", "publicacaoNoFechamento", "publicacaoEmOutraTask", "simProprio", "classe"];
const DO_RESTO = {
  passos: (antes, depois) => contem(depois, antes),
  pontas: (antes, depois) => contem(depois, antes),
  commit: (antes, depois) => depois !== null && depois.startsWith(antes ?? ""),
};

/**
 * Compara as duas leituras de um plano: `{ aceitas, reprovadas }`. Só passam a publicação que o
 * campo desmente no texto (a regra anterior era o texto, salvo `não`) e o resto de Steps ou Commit.
 */
function compararLeituras(texto) {
  const antes = lerPlano(texto, codigoAnterior());
  const depois = lerPlano(texto, codigo);
  const declaradas = new Map(codigo.plano.ler(texto).tasks.map((t) => [t.id, t.bullets.get("Publicação")]));
  const aceitas = [];
  const reprovadas = [];
  assert.deepEqual(depois.tasks.map((t) => t.id), antes.tasks.map((t) => t.id));
  for (const nova of depois.tasks) {
    const velha = antes.porId.get(nova.id);
    const valor = (t, k) => JSON.stringify(t[k])?.replace(ANTES, "");
    const difere = (k) => valor(velha, k) !== valor(nova, k);
    const desmentida = difere("publicacao") && /^\s*(sim|n[ãa]o)\b/i.test(declaradas.get(nova.id) ?? "");
    for (const k of Object.keys(nova).filter(difere)) {
      const ok = (desmentida && DA_PUBLICACAO.includes(k)) || Boolean(DO_RESTO[k]?.(velha[k], nova[k]));
      (ok ? aceitas : reprovadas).push(`${nova.id} ${k}: ${valor(velha, k)} → ${valor(nova, k)}`);
    }
  }
  return { aceitas, reprovadas };
}

/** Os `canonico.md` de ciclo vivo da árvore. */
function canonicosVivos() {
  const base = path.join(RAIZ, ".agents", "ciclo");
  const pastas = (d) => readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name !== "closed").map((e) => path.join(d, e.name));
  return pastas(base).flatMap(pastas).map((d) => path.join(d, "canonico.md")).filter((f) => existsSync(f));
}

test("o plano de ciclo vivo só muda nas duas diferenças declaradas", { skip }, (t) => {
  // Contraprova: o resto de Steps passa e é impresso; Inputs cortado antes reprova.
  const resto = compararLeituras(planoDe("- **Steps:** um `a.mjs`\n  e `b.mjs`."));
  assert.deepEqual(resto.reprovadas, []);
  assert.equal(resto.aceitas.length, 1);
  const inputs = compararLeituras(planoDe("- **Objetivo:** a.", "- **Objetivo:** b.", "- **Inputs:** `x`\n  e T1.\n- **Independente:** sim"));
  assert.ok(inputs.reprovadas.some((l) => l.startsWith("T3 deps:")), inputs.reprovadas.join("\n"));

  for (const f of canonicosVivos()) {
    const nome = path.relative(RAIZ, f);
    const { aceitas, reprovadas } = compararLeituras(readFileSync(f, "utf8"));
    for (const linha of aceitas) t.diagnostic(`${nome}: ${linha}`);
    assert.deepEqual(reprovadas, [], nome);
  }
});
