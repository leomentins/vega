/**
 * publicacao-declarada.test.mjs — a task que só cita o verbo de publicação e
 * declara `**Publicação:** não` não publica (VEGA-20 T40, AC-VEGA20-20).
 *
 * Leitor do plano, pelo código do adaptador deste repositório: com `não` a
 * task sai `comum` e conferível com `--publicacao nao-se-aplica` sem `--sim`;
 * sem a linha, ou com `sim`, segue sensível e parando em `publicacao-pendente`;
 * com `não` e caminho protegido nos Outputs segue sensível (em `.vega/__tests__/`).
 *
 * Os casos que dependem dos caminhos da Sistoli e do `plan-check` dela
 * (caminho protegido nos Outputs, o verbo sem a linha, migration e função de
 * borda com `não`, o canonico do VEGA-20 aceito) moram em
 * `.vega/__tests__/conducao-na-sistoli.test.mjs` (VEGA-20 T46), fora do corpo exportado.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { codigoDoAdaptador } from "../adaptador.mjs";
import { ErroPlano, lerPlano } from "../ler-plano.mjs";
import { politicaDaConferencia } from "../verbos.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(AQUI, "..", "..", "..", "..", "..", "..");
const CODIGO = codigoDoAdaptador(REPO);
const CICLO = "TESTE-40-publicacao";

function task({ steps = "roda `db push` depois da conferência", publicacao, outputs = "`src/t1.mjs` (create)" } = {}) {
  return [
    "#### T1 — tarefa T1",
    "",
    "- **Objetivo:** tarefa T1",
    "- **satisfies:** [AC-TESTE40-1]",
    "- **Inputs:** `README.md`",
    `- **Outputs:** ${outputs}`,
    "- **Estação:** servidor",
    ...(publicacao === undefined ? [] : [`- **Publicação:** ${publicacao}`]),
    `- **Steps:** ${steps}`,
    "- **Verificação:** `echo ok`.",
    "- **Esperado:** exit 0.",
    "- **Falha-se:** exit 1.",
    `- **Commit:** \`${CICLO}-F1/T1 — tarefa T1\``,
    "",
  ].join("\n");
}

function canonico(opcoes) {
  return [
    "---",
    `cycle: ${CICLO}`,
    "opened: 2026-11-21",
    "---",
    "",
    "## 1. Goal",
    "",
    "### 1.5 Modo de Execução",
    "",
    "**Largura do ciclo:** 1",
    "",
    "## 3. Tasks",
    "",
    "### F1 — fase F1 (**Modelo:** sonnet)",
    "",
    task(opcoes),
    "## 4. Pronto",
    "",
  ].join("\n");
}

const lerT1 = (opcoes) => lerPlano(canonico(opcoes), CODIGO).porId.get("T1");
const conferir = (t, extra = {}) =>
  politicaDaConferencia({ task: "T1", t, verificacao: "verde", publicacao: "nao-se-aplica", sessao: "s1", approval: () => null, ...extra });
const recusa = (fn) => {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof ErroPlano, String(e));
    return e.codigo;
  }
  return null;
};

test("o verbo citado com `**Publicação:** não` sai comum e conferível sem --sim", () => {
  const t = lerT1({ publicacao: "não — só cita o verbo" });
  assert.deepEqual(t.publicacao, []);
  assert.equal(t.classe, "comum");
  assert.equal(t.simProprio, null);
  assert.doesNotThrow(() => conferir(t));
});

test("o verbo citado sem a linha segue sensível e parando em publicacao-pendente", () => {
  const t = lerT1({});
  assert.ok(t.publicacao.includes("db push"));
  assert.equal(t.classe, "sensivel");
  assert.equal(recusa(() => conferir(t)), "publicacao-pendente");
});

test("o verbo citado com `**Publicação:** sim` segue sensível e parando", () => {
  const t = lerT1({ publicacao: "sim — aditiva" });
  assert.ok(t.publicacao.length > 0);
  assert.equal(t.classe, "sensivel");
  assert.equal(recusa(() => conferir(t)), "publicacao-pendente");
});

// Hotfix conducao-paradas-evitaveis (LABS-24, D36/D38): a linha `**Publicação:**` que põe o push no
// Pós-merge do `/close-cycle` diz que a task não publica na condução; a conferência fecha
// `nao-se-aplica` sem o sim do operador, com o motivo lido do plano. A que publica "nesta task" segue parando.
test("publicação declarada no Pós-merge do fechamento fecha nao-se-aplica sem --sim, com o motivo do plano", () => {
  const linha = "sim, altera a função de finalizar; o push sai no Pós-merge do `/close-cycle`, depois do `vercel --prod`";
  const t = lerT1({ publicacao: linha, steps: "faz o código" });
  assert.ok(t.publicacao.length > 0, "o verbo segue citado: a classe não muda");
  assert.equal(t.classe, "sensivel");
  assert.equal(t.publicacaoNoFechamento, linha);
  const r = conferir(t);
  assert.match(JSON.stringify(r), /o plano a põe no fechamento/);
});

test("`esta task não publica` no fim da linha também põe a publicação no fechamento", () => {
  const t = lerT1({ publicacao: "sim, aditiva — o mapa sobe com a nodus-chat (`functions deploy`) no Pós-merge do /close-cycle; esta task não publica", steps: "faz o código" });
  assert.ok(t.publicacaoNoFechamento);
  assert.doesNotThrow(() => conferir(t));
});

test("publicação `nesta task` segue parando em publicacao-pendente, mesmo citando o fechamento", () => {
  const t = lerT1({ publicacao: "sim, aditiva — sobe por `db push` nesta task, antes do Pós-merge do `/close-cycle`" });
  assert.equal(t.publicacaoNoFechamento, null);
  assert.equal(recusa(() => conferir(t)), "publicacao-pendente");
});

test("publicação no fechamento não aceita `feita` sem o sim (a publicação, se houver, segue com o sim)", () => {
  const t = lerT1({ publicacao: "sim; o `functions deploy` sai no Pós-merge do `/close-cycle`", steps: "faz o código" });
  assert.equal(recusa(() => conferir(t, { publicacao: "feita" })), "sim-da-publicacao-ausente");
});

// Revisão do hotfix: a linha só põe a publicação no fechamento na forma afirmativa, e qualquer sinal
// de publicação dentro da task (nesta/nessa task ou tarefa, agora, na T<k>, antes do Pós-merge, não
// espera, pela condutora) veta. Verbo de publicação nos Steps também veta: a linha não dispensa os Steps.
test("frases que publicam dentro da task não valem como publicação do fechamento", () => {
  for (const publicacao of [
    "sim, sobe por `db push` nessa task, antes do Pós-merge do `/close-cycle`",
    "sim, publica nesta tarefa; o resto no Pós-merge do /close-cycle",
    "sim: `db push` já na T16; a nodus-chat no Pós-merge do /close-cycle",
    "sim, sobe agora — não espera o Pós-merge do /close-cycle",
    "sobe agora; o rollback fica no Pós-merge do /close-cycle",
    "sim; esta task não publica o mapa, mas faz db push da migration",
    "sim, o push sai pela condutora, no Pós-merge do /close-cycle",
  ]) {
    const t = lerT1({ publicacao, steps: "faz o código" });
    assert.equal(t.publicacaoNoFechamento, null, publicacao);
  }
});

test("verbo de publicação nos Steps vence a linha que põe a publicação no fechamento", () => {
  const t = lerT1({ publicacao: "sim; o push sai no Pós-merge do `/close-cycle`", steps: "roda `db push` depois da conferência" });
  assert.equal(t.publicacaoNoFechamento, null);
  assert.equal(recusa(() => conferir(t)), "publicacao-pendente");
});

// Re-revisão: verbo de publicação fora da oração que põe a publicação no fechamento veta, salvo
// quando ela retoma o verbo pelo nome ("o push sai…", "o deploy sai…"), a forma do LABS-24.
test("verbo fora da oração do fechamento veta; a oração que retoma o verbo pelo nome dispensa", () => {
  for (const publicacao of [
    "sim, `db push` da migration na task; a função sai no Pós-merge do /close-cycle",
    "esta task publica a migration; a nodus-chat sobe no Pós-merge do /close-cycle",
    "sim, `db push` da migration; a função sai no Pós-merge do /close-cycle",
    "sim, `db push` da migration; esta task não publica",
  ])
    assert.equal(lerT1({ publicacao, steps: "faz o código" }).publicacaoNoFechamento, null, publicacao);
  const linha = "sim, `functions deploy x` (a função passa a aceitar o pronto); o deploy sai no Pós-merge do `/close-cycle`, depois do `vercel --prod`";
  assert.equal(lerT1({ publicacao: linha, steps: "faz o código" }).publicacaoNoFechamento, linha);
});
