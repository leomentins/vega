/**
 * id-de-pergunta-fora-da-varredura.test.mjs — o id da pergunta (`p-<16 hex>`) não conta como CPF/CNS
 * na varredura do registro (hotfix vega-id-de-pergunta-fora-da-varredura-de-cpf, 14/12/2026).
 *
 * Antes: as duas gravações do registro (`gravarEventosNoRegistro` do adaptador embutido e
 * `gravarNoRegistro` do pareador) varriam toda folha da linha com as formas de CPF/CNS, inclusive o
 * `pergunta_id` e o `ponteiro` que cita outra pergunta. O id do consentimento é o sha256 de um caso
 * que leva o sha do commit de origem, então muda a cada execução; quando os 16 hex trazem 11 dígitos
 * seguidos (`p-09977201673ffec4`, medido no run 49404854296 da main e reproduzido 1 em 25 aqui), a
 * gravação lançava "forma de CPF/CNS" e o herdar recusava. Agora a folha que é, inteira, o id (ou
 * `<prefixo>:<id>`) fica fora da varredura; folha com mais alguma coisa segue varrida inteira, e CPF
 * colado no id ou em texto livre segue recusado.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import * as c from "../consentimento.mjs";
import { gravarEventosNoRegistro, lerEventosDoRegistro } from "../adaptadores/superpowers.mjs";
import { gravarNoRegistro, eventosDaPasta } from "../../pergunta/pareador.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

// Os 16 hex com 11 dígitos seguidos: o id que reprovou a main, e um com a forma de CNS (15 dígitos).
const ID_COM_FORMA_DE_CPF = "p-09977201673ffec4";
const ID_COM_FORMA_DE_CNS = "p-898001160073035f";
const CASO = { ciclo: "EXEMPLO-1-despedida", fase: "F1", caso: "instrucao-declarada-em-outputs", quando: "2026-11-18T10:00:00.000Z", sim: "sim" };
const CPF = ["123", "456", "789"].join(".") + "-09";
const CPF_NU = ["123", "456", "789", "09"].join("");

function comPasta(prefixo, corpo) {
  const pasta = pastaTemporaria(prefixo);
  try {
    corpo(pasta);
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
}

test("os ids de teste são pergunta_id válidos e casam a forma de CPF/CNS (a pré-condição do defeito)", () => {
  for (const id of [ID_COM_FORMA_DE_CPF, ID_COM_FORMA_DE_CNS]) assert.match(id, c.PERGUNTA_ID_RE);
  assert.match(ID_COM_FORMA_DE_CPF, /(?<![\d.])\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?!\d)/);
  assert.match(ID_COM_FORMA_DE_CNS, /(?<!\d)\d{3}[ .]?\d{4}[ .]?\d{4}[ .]?\d{4}(?!\d)/);
});

test("adaptador embutido: id e ponteiro com forma de CPF/CNS gravam; CPF no texto segue recusado", () =>
  comPasta("registro-id-cpf-", (pasta) => {
    for (const [i, id] of [ID_COM_FORMA_DE_CPF, ID_COM_FORMA_DE_CNS].entries()) {
      const caso = { ...CASO, fase: `F${i + 1}` };
      const eventos = c.eventosDoConsentimento(caso, { pergunta_id: id, origem_resposta: "agente", ponteiro: id });
      assert.deepEqual(gravarEventosNoRegistro(pasta, eventos), { gravados: 2, ja_existiam: 0, enfileirados: 0 }, id);
    }
    // Re-plano sozinho: a citada vai no ponteiro, depois do prefixo do consentimento.
    const replano = { ...CASO, fase: "F3", caso: c.CASOS.replanoSozinho };
    const citando = c.eventosDoConsentimento(replano, { pergunta_id: c.perguntaDoConsentimento(replano), origem_resposta: "agente", ponteiro: ID_COM_FORMA_DE_CPF });
    assert.ok(citando[0].ponteiro.endsWith(ID_COM_FORMA_DE_CPF), citando[0].ponteiro);
    assert.deepEqual(gravarEventosNoRegistro(pasta, citando), { gravados: 2, ja_existiam: 0, enfileirados: 0 });
    // O CPF em texto livre, mesmo colado num id válido ou com cara de id curto, segue recusado.
    // Id no meio de texto livre não sai da varredura: a folha inteira é varrida.
    for (const sim of [`paciente ${CPF}`, `${ID_COM_FORMA_DE_CPF} ${CPF}`, `p-${CPF_NU}`, `p-${CPF_NU}aa`, `ver p-${CPF_NU}abcde`, `p-aaaaaaaaaaaaa${CPF.slice(0, 3)}${CPF.slice(3)}`]) {
      const caso = { ...CASO, fase: "F9", sim };
      const ev = c.eventosDoConsentimento(caso, { pergunta_id: ID_COM_FORMA_DE_CPF, origem_resposta: "agente", ponteiro: ID_COM_FORMA_DE_CPF });
      assert.throws(() => gravarEventosNoRegistro(pasta, ev), /forma de CPF\/CNS/, sim);
    }
    assert.equal(lerEventosDoRegistro(pasta).eventos.length, 6, "nada gravado com o CPF");
  }));

test("pareador: resposta e autoria com id de forma de CPF/CNS gravam; CPF no texto segue recusado", () =>
  comPasta("pareador-id-cpf-", (pasta) => {
    const carimbo = "2026-11-18T10:05:00.000Z";
    const eventos = [ID_COM_FORMA_DE_CPF, ID_COM_FORMA_DE_CNS].flatMap((id) => [
      { evento: "resposta", pergunta_id: id, sessao: "s1", carimbo, resposta_literal: "a", escolha: "a", origem_resposta: "digitado" },
      { evento: "autoria", pergunta_id: id, sessao: "s1", carimbo, origem_resposta: "digitado", prova: "transcript:/tmp/x.jsonl#u-1" },
    ]);
    assert.deepEqual(gravarNoRegistro(pasta, eventos), { gravados: 4, ja_existiam: 0 });
    for (const literal of [CPF, `${ID_COM_FORMA_DE_CPF} ${CPF}`, `p-${CPF_NU}`, `ver p-${CPF_NU}abcde`, `#u-${ID_COM_FORMA_DE_CPF}`]) {
      const ev = { evento: "resposta", pergunta_id: ID_COM_FORMA_DE_CPF, sessao: "s2", carimbo, resposta_literal: literal, escolha: "a", origem_resposta: "digitado" };
      assert.throws(() => gravarNoRegistro(pasta, [ev]), /forma de CPF\/CNS/, literal);
    }
    assert.equal(eventosDaPasta(pasta).length, 4, "nada gravado com o CPF");
  }));
