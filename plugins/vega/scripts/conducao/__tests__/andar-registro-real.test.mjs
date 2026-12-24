/**
 * andar-registro-real.test.mjs — o `andar` do verbo real retoma pelo log (VEGA-43 T35, D-VEGA43-23).
 * O registro é o do verbo (`registroDoLog` sobre o log de eventos por nonce, numa pasta temporária):
 * sem fixture do registro, para a retomada valer fora dos testes puros.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { TETO_DE_FALHAS_POR_PASSO, VARIAVEL_ANDAR_EM_USO, andar } from "../andar.mjs";
import { calibrarComMarca, registroDoLog } from "../conducao.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const SEQUENCIA = [
  { acao: "herdar-autorizacao", nonce: "n1", fase: "F1" },
  { acao: "empurrar-ramo", nonce: "n2", fase: "F1" },
  { acao: "abrir", nonce: "n3", fase: "F1", tarefas: [{ task: "T1", partida: "a" }] },
];

const sobre = (pasta) => registroDoLog({ ciclo: "TESTE-1-andar", decl: { pastaDoLog: pasta } });
const novo = (prefixo) => sobre(pastaTemporaria(prefixo));
/** `proximo` derivado do log: a primeira ação da sequência ainda sem `feito`. */
const proximoDe = (registro) => () => SEQUENCIA.find((a) => !registro.feito(a.nonce)) ?? SEQUENCIA.at(-1);

test("o andar do verbo real retoma pelo log e não emite o lote duas vezes", () => {
  const pasta = pastaTemporaria("andar-real-");
  const registro = sobre(pasta);
  const rodados = [];
  const ok = (a) => (rodados.push(a.acao), { acao: a.acao });
  const r1 = andar({ proximo: proximoDe(registro), registro, executar: ok });
  assert.equal(r1.parou, "lote");
  assert.equal(r1.chamadas.length, 1);
  assert.deepEqual(rodados, ["herdar-autorizacao", "empurrar-ramo"]);
  // Segunda chamada (outro processo, mesmo log): o lote não sai de novo; o aviso manda conferir por `list_sessions`.
  const depois = sobre(pasta);
  const r2 = andar({ proximo: proximoDe(depois), registro: depois, executar: () => assert.fail("nada a rodar") });
  assert.equal(r2.parou, "lote");
  assert.deepEqual(r2.chamadas, []);
  assert.equal(r2.jaEmitido, true);
  assert.match(r2.motivo, /list_sessions/);
});

test("o passo que falha até o teto para, com o log como único registro", () => {
  const registro = novo("andar-teto-");
  let execucoes = 0;
  const executar = () => (execucoes++, { erro: "trava-de-git" });
  for (let i = 0; i < TETO_DE_FALHAS_POR_PASSO; i++) assert.equal(andar({ proximo: proximoDe(registro), registro, executar }).parou, "passo-falhou");
  assert.equal(execucoes, TETO_DE_FALHAS_POR_PASSO);
  assert.equal(registro.falhas("n1"), TETO_DE_FALHAS_POR_PASSO);
  const barrado = andar({ proximo: proximoDe(registro), registro, executar: () => assert.fail("passou do teto") });
  assert.equal(barrado.parou, "passo-falhou");
  assert.match(barrado.motivo, /já falhou 2 vezes/);
});

test("a exceção que não é ErroPlano deixa a marca de falha", () => {
  const registro = novo("andar-excecao-");
  assert.throws(() => andar({ proximo: proximoDe(registro), registro, executar: () => { throw new Error("queda"); } }), /queda/);
  assert.equal(registro.falhas("n1"), 1);
  assert.equal(registro.feito("n1"), false);
});

test("o filho da regravação recebe VEGA_ANDAR_EM_USO=1 e o ambiente volta ao que era", () => {
  const antes = process.env[VARIAVEL_ANDAR_EM_USO];
  delete process.env[VARIAVEL_ANDAR_EM_USO];
  try {
    let visto;
    const r = andar({
      calibrar: calibrarComMarca(() => ((visto = process.env[VARIAVEL_ANDAR_EM_USO]), { ok: true })),
      proximo: () => ({ acao: "perguntar", nonce: "n9" }),
      executar: () => ({}),
    });
    assert.equal(r.parou, "julgamento");
    assert.equal(visto, "1");
    assert.equal(process.env[VARIAVEL_ANDAR_EM_USO], undefined);
    assert.equal(calibrarComMarca(null), null);
  } finally {
    if (antes !== undefined) process.env[VARIAVEL_ANDAR_EM_USO] = antes;
  }
});
