/**
 * antigravity-cota.test.mjs — a cota contra o consumo medido por task (VEGA-43 T31). A leitura na tela
 * e o caminho pelo adaptador ficam em `antigravity.test.mjs`, que tem o PC e a página falsos.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pastaTemporaria } from "../../../testes/pasta-temporaria.mjs";
import { criarPergunta } from "../../../pergunta/forma.mjs";
import { andar } from "../../andar.mjs";
import { VERBO_DA_PERGUNTA_DE_MODELO } from "../../regras.mjs";
import { amostraDoPasso, amostrasDoLog, consumoDaNota, consumoPorTask, NOTAS_DA_MEDIDA, VERBO_DA_PERGUNTA, decidirPelaCota, gravarPasso, lerPercentual } from "../antigravity-cota.mjs";

const PASSO = Object.freeze({ ciclo: "C-1", task: "T7", tentativa: 1, nonce: "0123456789abcdef" });

test("a cota que não cobre a task seguinte pergunta ao operador se troca de host", () => {
  const r = decidirPelaCota({ restante: 20, consumo: 23, task: "T7" });
  assert.equal(r.estado, "perguntar");
  assert.match(r.motivo, /restam 20 .* gasta 23/);
  assert.match(r.pergunta.entrada.pergunta.itens[0].titulo, /Trocar de host/);
  assert.deepEqual(r.pergunta.falta, ["pergunta.numero"]);
  assert.equal(VERBO_DA_PERGUNTA, VERBO_DA_PERGUNTA_DE_MODELO, "o mesmo verbo da condução");
  const feita = criarPergunta({ ...r.pergunta.entrada.pergunta, numero: 1, sessao: "s-1" });
  assert.equal(feita.itens.length, 1, "a forma aceita a pergunta");
  assert.deepEqual(decidirPelaCota({ restante: 23, consumo: 23, task: "T7" }), { estado: "livre" });

  const parada = andar({
    proximo: () => ({ acao: "abrir", nonce: "n-1", tarefas: [{ task: "T7", nonce: PASSO.nonce, host: "antigravity" }] }),
    executar: () => ({}),
    host: { nome: "claude" },
    hosts: { antigravity: { nome: "antigravity", antesDeAbrir: () => r } },
    abrirNoDestino: () => assert.fail("não abre"),
  });
  assert.equal(parada.parou, "host-pergunta");
  assert.equal(parada.pergunta, r.pergunta);
});

test("cota ilegível, fora de 0 a 100 ou consumo zero nunca deixam a task seguinte abrir calada", () => {
  for (const texto of [undefined, "", "sem número", "140% remaining", "-5% remaining", "80% and 101%"]) assert.equal(lerPercentual(texto), null, String(texto));
  assert.equal(lerPercentual("5-hour: 90% · Weekly: 39,5%"), 39.5);
  for (const restante of [null, undefined, -1, 101, NaN]) assert.equal(decidirPelaCota({ restante, consumo: 1, task: "T7" }).estado, "perguntar", String(restante));
  for (const consumo of [0, null, undefined, NaN]) assert.equal(decidirPelaCota({ restante: 90, consumo, task: "T7" }).estado, "perguntar", String(consumo));
  assert.equal(amostraDoPasso(62, 62), 1, "menos de 1 ponto conta como 1");
  assert.equal(amostraDoPasso(10, 90), null, "a semana virou");
  assert.equal(amostraDoPasso(null, 3), null);
  assert.equal(decidirPelaCota({ restante: 0, consumo: amostraDoPasso(0, 0), task: "T7" }).estado, "perguntar");
});

test("o consumo por task sai da nota da medida e se corrige por cada passo gravado no log", () => {
  const pasta = pastaTemporaria("cota-");
  const nota = path.join(pasta, "nota.md");
  writeFileSync(nota, "consumo-por-task: 23\n");
  assert.equal(consumoDaNota(nota), 23);
  assert.equal(consumoDaNota(path.join(pasta, "nao-ha.md")), null);
  assert.equal(consumoDaNota([path.join(pasta, "nao-ha.md"), nota]), 23, "o ciclo arquivado muda o caminho");
  // A nota da T28 é do ciclo: no corpo exportado ela não existe.
  if (NOTAS_DA_MEDIDA.some((n) => existsSync(n))) assert.ok(consumoDaNota() >= 1, "a nota da T28 se lê");
  assert.equal(consumoPorTask({}), null);
  const log = path.join(pasta, "log");
  assert.deepEqual(amostrasDoLog(log), []);
  gravarPasso(log, { ...PASSO, antes: 90, depois: 81 });
  gravarPasso(log, { ...PASSO, tentativa: 2, nonce: "fedcba9876543210", antes: 5, depois: 100 });
  gravarPasso(log, { ...PASSO, ciclo: "C-2", antes: 50, depois: 50 });
  assert.deepEqual(amostrasDoLog(log).sort(), [1, 9]);
  assert.equal(consumoPorTask({ inicial: 23, amostras: amostrasDoLog(log) }), 9);
});
