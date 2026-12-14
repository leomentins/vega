/**
 * VEGA-39 T5 — a task de plano declara as coordenadas; a leitura do plano as devolve
 * conferidas pelo módulo da T3, e o `plan-check` cobra o bullet de plano aberto depois do corte.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { lerPlano } from "../ler-plano.mjs";
import { codigoDoNucleo } from "../adaptador.mjs";

// Só imports de dentro do corpo (VEGA-39 T27): o adaptador real da Sistoli e o `plan-check` moram em
// `.vega/__tests__/coordenadas-na-sistoli.test.mjs`. Aqui, o código do núcleo com espécie sintética.
const real = { ...codigoDoNucleo(), especies: { o_que_toca: { harness: ["C5"] } } };
const COORD = "estrago=desfaz_no_git/ramo_do_ciclo · etapa=execucao/task · quem_decide=engenharia · o_que_toca=harness/C5";

function canonico({ opened, coordenadas }) {
  return [
    "---",
    "cycle: TESTE-1-coordenadas",
    `opened: ${opened}`,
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
    "### F1 — fase (**Modelo:** sonnet)",
    "",
    "#### T1 — tarefa",
    "",
    "- **Objetivo:** tarefa",
    "- **satisfies:** [AC-TESTE1-1]",
    "- **Inputs:** `README.md`",
    "- **Outputs:** `src/t1.mjs` (create)",
    "- **Estação:** servidor",
    "- **Tier:** parecer",
    ...(coordenadas ? [`- **Coordenadas:** ${coordenadas}`] : []),
    "- **Steps:** faz",
    "- **Verificação:** `echo ok`.",
    "- **Esperado:** exit 0.",
    "- **Falha-se:** exit 1.",
    "- **Commit:** `TESTE-1-coordenadas-F1/T1 — tarefa`",
    "",
  ].join("\n");
}

test("plano com o bullet devolve as coordenadas da task, conferidas pelo módulo", () => {
  const plano = lerPlano(canonico({ opened: "2026-12-11", coordenadas: COORD }), real);
  const t = plano.tasks.find((x) => x.id === "T1");
  assert.deepEqual(t.coordenadas, {
    estrago: ["estrago", "desfaz_no_git", "ramo_do_ciclo"],
    etapa: ["etapa", "execucao", "task"],
    quem_decide: ["quem_decide", "engenharia"],
    o_que_toca: ["o_que_toca", "harness", "C5"],
  });
  assert.equal(plano.invalidas.filter((i) => i.campo === "Coordenadas").length, 0);
});

test("coordenada que o módulo recusa sai em `invalidas`, e a task fica sem coordenadas", () => {
  const plano = lerPlano(canonico({ opened: "2026-12-11", coordenadas: COORD.replace("harness/C5", "harness/C99") }), real);
  assert.equal(plano.tasks.find((x) => x.id === "T1").coordenadas, null);
  assert.ok(plano.invalidas.some((i) => i.campo === "Coordenadas" && i.task === "T1"));
});

test("plano sem o bullet lê a task sem coordenadas", () => {
  assert.equal(lerPlano(canonico({ opened: "2026-12-10" }), real).tasks[0].coordenadas, null);
});
