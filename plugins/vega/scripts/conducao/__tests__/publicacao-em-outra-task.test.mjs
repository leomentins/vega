/**
 * publicacao-em-outra-task.test.mjs — a linha `**Publicação:**` que põe a publicação em OUTRA task
 * do plano e fecha com "esta task não publica" não é publicação da task (hotfix
 * conducao-paradas-fabricadas, ATRM-60 D37: a T14 citava a m08c da T29 e o `vercel --prod`, e a
 * conferência parava em `publicacao-pendente`). A conferência fecha `nao-se-aplica` sem o sim, com
 * o motivo lido do plano; o que publica dentro da task segue parando.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { codigoDoAdaptador } from "../adaptador.mjs";
import { ErroPlano, lerPlano, publicaNaConducao, publicacaoEmOutraTask } from "../ler-plano.mjs";
import { MOTIVO_DE_OUTRA_TASK, MOTIVO_DO_FECHAMENTO, motivoDaDispensaPeloPlano, politicaDaConferencia } from "../verbos.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(AQUI, "..", "..", "..", "..", "..", "..");
const CODIGO = codigoDoAdaptador(REPO);
const CICLO = "TESTE-41-publicacao";

function task(id, { steps = "faz o código", publicacao } = {}) {
  return [
    `#### ${id} — tarefa ${id}`,
    "",
    `- **Objetivo:** tarefa ${id}`,
    "- **satisfies:** [AC-TESTE41-1]",
    "- **Inputs:** `README.md`",
    `- **Outputs:** \`src/${id.toLowerCase()}.mjs\` (create)`,
    "- **Estação:** servidor",
    "- **Independente:** sim",
    ...(publicacao === undefined ? [] : [`- **Publicação:** ${publicacao}`]),
    `- **Steps:** ${steps}`,
    "- **Verificação:** `echo ok`.",
    "- **Esperado:** exit 0.",
    "- **Falha-se:** exit 1.",
    `- **Commit:** \`${CICLO}-F1/${id} — tarefa ${id}\``,
    "",
  ].join("\n");
}

function canonico(t1, t2 = { publicacao: "sim, aditiva — sobe por `db push` nesta task" }) {
  return [
    "---",
    `cycle: ${CICLO}`,
    "opened: 2026-12-10",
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
    task("T1", t1),
    task("T2", t2),
    task("T3", { publicacao: "sim, aditiva — sobe por `db push` nesta task" }),
    task("T4", { publicacao: "não" }),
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

// A forma da T14 do ATRM-60 (canonico do ramo, 09/12/2026), com os números das tasks deste plano.
const LINHA_DA_T14 =
  "sim, aditiva — a m08 e a m08b sobem na T2 (valores de tipo, trilha, CHECK estendida e guardas que aceitam os tipos novos, que ninguém tem ainda); a mudança do tipo dos cadastros é a m08c, escrita na T3 e publicada no Pós-merge depois do `vercel --prod` (D-ATRM60-24); esta task não publica";

test("D37: a publicação de outra task citada na linha fecha nao-se-aplica sem --sim, com o motivo do plano", () => {
  const t = lerT1({ publicacao: LINHA_DA_T14 });
  assert.ok(t.publicacao.includes("vercel --prod"), "o verbo segue citado: a classe não muda");
  assert.equal(t.classe, "sensivel");
  assert.equal(t.publicacaoNoFechamento, null, "não é o caso do fechamento: o veto `na T<k>` o derruba");
  assert.equal(t.publicacaoEmOutraTask, LINHA_DA_T14);
  assert.equal(publicaNaConducao(t), false);
  const r = conferir(t);
  assert.match(JSON.stringify(r), /o plano a põe em outra task/);
  assert.equal(motivoDaDispensaPeloPlano(t), `${MOTIVO_DE_OUTRA_TASK}${LINHA_DA_T14}`);
});

test("a publicação em outra task não aceita `feita` sem o sim", () => {
  const t = lerT1({ publicacao: LINHA_DA_T14 });
  assert.equal(recusa(() => conferir(t, { publicacao: "feita" })), "sim-da-publicacao-ausente");
});

test("o fechamento segue com a linha dele (forma já gravada nos ramos vivos)", () => {
  const linha = "sim, aditiva — o mapa sobe com a nodus-chat (`functions deploy`) no Pós-merge do /close-cycle; esta task não publica";
  const t = lerT1({ publicacao: linha });
  assert.equal(t.publicacaoNoFechamento, linha);
  assert.equal(motivoDaDispensaPeloPlano(t), `${MOTIVO_DO_FECHAMENTO}${linha}`);
});

test("recusas que continuam: o que publica dentro da task, ou cita a si, ou task fora do plano, segue parando", () => {
  for (const publicacao of [
    // sem "esta task não publica" no fim
    "sim, aditiva — a m08 sobe na T2 por `db push`",
    // a própria task
    "sim, aditiva — `db push` na T1; esta task não publica",
    // task que não existe no plano
    "sim, aditiva — sobe por `db push` na T9; esta task não publica",
    // oração com verbo que não aponta outra task nem o Pós-merge
    "sim, `db push` da migration; a m08 sobe na T2; esta task não publica",
    // sinal de publicação dentro da task
    "sim, sobe por `db push` agora, depois na T2; esta task não publica",
    "sim, `db push` nesta task e o resto na T2; esta task não publica",
    // a fase, não a task
    "sim, `db push` na F1 junto com a T2; esta task não publica",
    // revisão do hotfix: a oração cita a outra task, mas a publicação fica em volta desta
    "o `db push` desta migration sai depois da T2; esta task não publica",
    "`db push` na T2, e o `functions deploy` da EF logo depois do commit desta, T2 conferindo; esta task não publica",
    "o `db push` da m09 sai no pós-merge da fase, junto com a T2; esta task não publica",
    "o `db push` sai antes da T2; esta task não publica",
    // a oração com o verbo não põe a publicação NA outra task
    "a T2 revisa; o `db push` sai em seguida; esta task não publica",
    // id com sufixo, fora do plano
    "sim, `db push` na T2a; esta task não publica",
    // a única task citada não publica nada: publicação sem dono
    "sim, `db push` na T4; esta task não publica",
    // a regex derivada segue vetando o resto do `PUBLICA_NA_TASK`
    "sim, `db push` hoje e na T2; esta task não publica",
    "sim, `db push` durante a conferência, na T2; esta task não publica",
    "sim, `db push` pela condutora na T2; esta task não publica",
    // revisão do hotfix: o segundo verbo não pega carona no `na T<k>` do primeiro
    "o `db push` sobe na T2, e o `functions deploy` da EF sai em seguida; esta task não publica",
    "o `db push` sobe na T2 e o `functions deploy` sai logo após o push; esta task não publica",
  ]) {
    const t = lerT1({ publicacao });
    assert.equal(t.publicacaoEmOutraTask, null, publicacao);
    assert.equal(publicaNaConducao(t), true, publicacao);
    assert.equal(recusa(() => conferir(t)), "publicacao-pendente", publicacao);
  }
});

test("verbo de publicação nos Steps vence a linha que põe a publicação em outra task", () => {
  const t = lerT1({ publicacao: LINHA_DA_T14, steps: "roda `vercel --prod` depois da conferência" });
  assert.equal(t.publicacaoEmOutraTask, null);
  assert.equal(recusa(() => conferir(t)), "publicacao-pendente");
});

test("publicacaoEmOutraTask puro: sem id ou sem ids do plano, null", () => {
  assert.equal(publicacaoEmOutraTask(LINHA_DA_T14, ["vercel --prod"], null, ["T1", "T2", "T3"]), null);
  assert.equal(publicacaoEmOutraTask(LINHA_DA_T14, ["vercel --prod"], "T1", []), null);
  assert.equal(publicacaoEmOutraTask(LINHA_DA_T14, ["vercel --prod"], "T1", ["T1", "T2", "T3"]), LINHA_DA_T14);
});

test("duas tasks que empurram a publicação uma para a outra: as duas seguem parando (publicação sem dono)", () => {
  const p = lerPlano(
    canonico({ publicacao: "sim, `db push` na T2; esta task não publica" }, { publicacao: "sim, `db push` na T1; esta task não publica" }),
    CODIGO,
  );
  for (const id of ["T1", "T2"]) {
    assert.equal(p.porId.get(id).publicacaoEmOutraTask, null, id);
    assert.equal(publicaNaConducao(p.porId.get(id)), true, id);
  }
});
