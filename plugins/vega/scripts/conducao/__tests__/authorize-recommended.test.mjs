// destino: porta sempre
// authorize-recommended.test.mjs — VEGA-38 T74: na pergunta `autorizar-ciclo`, so a opcao
// recomendada autoriza.
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { test } from "node:test";

import { exigirPerguntaDoAutorizar } from "../consentimento.mjs";
import { textoDoSimDaAdocao } from "../git-conducao.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

/** Um repo mínimo e a conferência da pergunta de `itens`, respondida com `letra`. */
function conferencia(t, itens) {
  const repo = pastaTemporaria("authorize-recommended-");
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...a) => execFileSync("git", a, { cwd: repo, stdio: "pipe" });
  git("init", "-q");
  git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "base");
  const abertura = { pergunta_id: "p-00000000000000a1", ciclo: "X-1", ponteiro: "autorizar-ciclo:F1", itens };
  return (letra, sim) =>
    exigirPerguntaDoAutorizar({
      repo,
      perguntas: { perguntaDoAutorizar: () => ({ origem: "digitado", motivo: null, abertura, escolhas: [{ numero: 1, letra }] }) },
      pergunta_id: "p-00000000000000a1",
      ciclo: "X-1",
      fase: "F1",
      sim,
    });
}

const recusa = (e) => e.codigo === "resposta-nao-autoriza";

test("opção não recomendada não autoriza o ciclo", (t) => {
  const conferir = conferencia(t, [{ numero: 1, recomendada: "a", opcoes: [{ letra: "a", texto: "sim, toca o ciclo" }, { letra: "b", texto: "toca sem publicar" }] }]);
  assert.equal(conferir("a", "sim, toca o ciclo"), "digitado");
  assert.throws(() => conferir("b", "toca sem publicar"), recusa);
});

test("a adoção, que nasce sem recomendada, autoriza; a opção de não adotar não", (t) => {
  const sim = textoDoSimDaAdocao([{ task: "T1" }, { task: "T3" }], "T4");
  const nao = "não adotar agora: dizer a lista certa em texto livre";
  const opcoes = [{ letra: "a", texto: sim }, { letra: "b", texto: nao }];
  const conferir = conferencia(t, [{ numero: 1, opcoes }]);
  assert.equal(conferir("a", sim), "digitado");
  assert.throws(() => conferir("b", nao), recusa);
  assert.throws(() => conferir("b", sim), recusa);
  // O texto da adoção não salva a abertura que recomenda outra opção.
  assert.throws(() => conferencia(t, [{ numero: 1, recomendada: "b", opcoes }])("a", sim), recusa);
});

test("pergunta comum sem recomendada não autoriza o ciclo", (t) => {
  for (const texto of ["sim, toca o ciclo", "adotar T1–T3 como feitas à mão e retomar o laço na T4, e publicar"]) {
    const conferir = conferencia(t, [{ numero: 1, opcoes: [{ letra: "a", texto }, { letra: "b", texto: "não, espera" }] }]);
    assert.throws(() => conferir("a", texto), recusa, texto);
  }
});
