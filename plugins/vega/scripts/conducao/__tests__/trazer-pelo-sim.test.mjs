/**
 * trazer-pelo-sim.test.mjs — o `trazer` consulta o sim aprendido para o motivo que a pergunta
 * repetida não dispensou, com as exclusões da T10, e `define-a-parada` entra nessa conferência como
 * qualquer motivo (VEGA-39 T29; AC-VEGA39-1, AC-VEGA39-3; D-VEGA39-32, D-VEGA39-33, D-VEGA39-34),
 * salvo o do que define a parada, que pergunta sempre (VEGA-39 T31, D-VEGA39-38).
 *
 * Puro: `decidirNoTrazer` com um leitor do sim dublê (síncrono, como o que o adaptador entrega),
 * `registrosDoTrazer` para o consentimento que cita o sim, e `motivosComLinks` para o link
 * simbólico, que o `trazer` soma depois. O leitor real da Sistoli, pelo adaptador, mora em
 * `.vega/__tests__/sim-na-sistoli.test.mjs`. Fixture sintética, sem dado de paciente.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { CASOS, EXPORT_DO_SIM, conferirPeloSimAgora, definemAParadaDe, motivosComLinks, registrosDoTrazer } from "../consentimento.mjs";
import { casaAlgum } from "../ler-plano.mjs";
import { decidirNoTrazer } from "../verbos.mjs";

const CODIGO = {
  caminhosProtegidos: ["app/laudos/**"],
  telasProtegidasDosSteps: ["app/laudos/**"],
  foraDasTelasDosSteps: [],
  alcanceDosHooks: [],
  definemAParada: ["**/hooks/gate-de-publicacao.js", "db/scripts/**"],
};
const CANONICO = ".agents/ciclo/vega/ZZ-1/canonico.md";
const alcance = (caminhos, globs) => caminhos.filter((x) => casaAlgum(x, globs));

const coord = (estrago, etapa, quem_decide, o_que_toca) => ({
  estrago: ["estrago", ...estrago.split("/")],
  etapa: ["etapa", ...etapa.split("/")],
  quem_decide: ["quem_decide", ...quem_decide.split("/")],
  o_que_toca: ["o_que_toca", ...o_que_toca.split("/")],
});
const HARNESS = coord("desfaz_no_git/ramo_do_ciclo", "execucao/task", "engenharia", "harness");

const SIM = Object.freeze({
  id: "00000000-0000-4000-8000-000000000029",
  origem: "p-0000000000000029",
  efeito: "permitir",
  estrago: "desfaz_no_git",
  etapa: null,
  quem_decide: "engenharia",
  o_que_toca: "harness",
  alcance: "harness de engenharia que se desfaz no git",
  nome_do_caso: null,
});

/** Leitor dublê, síncrono, que conta as consultas. */
function leitor(resposta) {
  const chamadas = [];
  const f = (caso) => {
    chamadas.push(caso);
    if (resposta instanceof Error) throw resposta;
    return resposta;
  };
  return { f, chamadas };
}
const SEGUE = () => leitor({ resultado: "segue", motivo: "sim-aprendido", sim: SIM });

const GATE = "tools/hooks/gate-de-publicacao.js";
const base = { canonico: CANONICO, alcance, codigo: CODIGO, ciclo: "ZZ-1", fase: "F2", coordenadas: HARNESS, instrucoes: [] };
const trazer = (caminhos, outputs, extra = {}) => decidirNoTrazer({ ...base, caminhos, outputs, ...extra });

// A lista efetiva do que define a parada (motor + adaptador), como o `trazer` a entrega à conferência.
const DEFINEM = definemAParadaDe(CODIGO);
const FORA_DA_LISTA = "tools/outro.mjs";
const conferir = (extra = {}) =>
  conferirPeloSimAgora({ ciclo: "ZZ-1", fase: "F2", tipo: "trazer", motivo: "define-a-parada", caminhos: [FORA_DA_LISTA], instrucoes: [], coordenadas: HARNESS, definemAParada: DEFINEM, ...extra });

test("define-a-parada de caminho fora da lista segue pelo sim vivo que casa as coordenadas e grava o consentimento citando o sim", () => {
  const l = SEGUE();
  const r = conferir({ conferirSim: l.f });
  assert.equal(r.resultado, "segue");
  assert.equal(r.caso, CASOS.simAprendido);
  assert.deepEqual(r.sim, SIM);
  assert.deepEqual(l.chamadas, [{ estrago: "desfaz_no_git/ramo_do_ciclo", etapa: "execucao/task", quem_decide: "engenharia", o_que_toca: "harness", nome_do_caso: null }]);
  const consentidos = [{ caso: CASOS.simAprendido, motivo: "define-a-parada", caminhos: [FORA_DA_LISTA], sim: r.sim }];
  const { registros, voltam } = registrosDoTrazer({ consentidos, canonico: "", ciclo: "ZZ-1", fase: "F2", task: "T29", tentativa: 1, quem: "operador", quando: "2026-12-12T12:00:00Z" });
  assert.deepEqual(voltam, []);
  assert.equal(registros.length, 1);
  const [{ registro, gate }] = registros;
  assert.equal(registro.caso, "sim-aprendido");
  assert.equal(registro.origem, SIM.id);
  assert.equal(registro.citada, SIM.origem);
  assert.equal(registro.tipo, "trazer");
  assert.equal(registro.motivo, "define-a-parada");
  assert.match(registro.sim, new RegExp(`${SIM.id}: ${SIM.alcance}`));
  // O gate do caso aceita só o texto que o próprio registro escreveu.
  assert.deepEqual(gate({ corpo: registro.sim }), { recusar: false });
  assert.equal(gate({ corpo: "outro texto" }).recusar, true);
});

test("define-a-parada de caminho fora da lista segue pela pergunta repetida na fase, antes do sim e sem consultá-lo", () => {
  const respondida = { ciclo: "ZZ-1", fase: "F2", tipo: "trazer", motivo: "define-a-parada", caso: CASOS.respostaDoOperador, sha: "c".repeat(40), sim: "sim, pode trazer", quem: "operador" };
  const l = SEGUE();
  const r = conferir({ consentimentos: [respondida], conferirSim: l.f });
  assert.equal(r.resultado, "segue");
  assert.equal(r.caso, CASOS.perguntaRepetida);
  assert.equal(r.origem.sha, respondida.sha);
  assert.equal(l.chamadas.length, 0);
  // Em outra fase a repetição não vale: sem sim, pergunta.
  const outra = conferir({ consentimentos: [{ ...respondida, fase: "F1" }], conferirSim: leitor({ resultado: "pergunta", motivo: "sem-sim", sim: null }).f });
  assert.equal(outra.resultado, "pergunta");
});

// ── D-VEGA39-38: o que define a parada de publicação pergunta sempre ─────────

const NASCENCA = Object.freeze({ ...SIM, id: "nascenca", origem: "nascenca", alcance: "regra de nascença" });
const PELO_NOME = Object.freeze({ ...SIM, id: "00000000-0000-4000-8000-000000000031", estrago: "nao_volta", nome_do_caso: "trazer o gate" });

test("define-a-parada do que define a parada pergunta mesmo com pergunta repetida, nascença, sim largo e sim pelo nome que casem", () => {
  const respondida = { ciclo: "ZZ-1", fase: "F2", tipo: "trazer", motivo: "define-a-parada", caso: CASOS.respostaDoOperador, sha: "e".repeat(40), sim: "sim, pode trazer", quem: "operador" };
  const casos = [
    ["pergunta repetida", { consentimentos: [respondida] }, SEGUE()],
    ["nascença", {}, leitor({ resultado: "segue", motivo: "nascenca", sim: NASCENCA })],
    ["sim largo", {}, SEGUE()],
    ["sim pelo nome", { nomeDoCaso: "trazer o gate" }, leitor({ resultado: "segue", motivo: "sim-aprendido", sim: PELO_NOME })],
  ];
  for (const caminho of [GATE, "db/scripts/publicar.mjs"]) {
    for (const [nome, extra, l] of casos) {
      const d = trazer([caminho], [caminho], { ...extra, conferirSim: l.f });
      assert.deepEqual(d.motivos, [{ motivo: "define-a-parada", caminhos: [caminho] }], `${caminho} · ${nome}`);
      assert.deepEqual(d.consentidos, [], `${caminho} · ${nome}`);
      const r = conferirPeloSimAgora({ ciclo: "ZZ-1", fase: "F2", tipo: "trazer", motivo: "define-a-parada", caminhos: [caminho], instrucoes: [], coordenadas: HARNESS, definemAParada: DEFINEM, ...extra, conferirSim: l.f });
      assert.deepEqual([r.resultado, r.motivo], ["pergunta", "define-a-parada-de-publicacao"], `${caminho} · ${nome}`);
    }
    for (const [, , l] of casos) assert.equal(l.chamadas.length, 0, "o sim nem é consultado");
  }
});

test("o caminho que define a parada com a caixa trocada pergunta igual", () => {
  const trocado = "Tools/Hooks/Gate-De-Publicacao.JS";
  const l = SEGUE();
  const d = trazer([trocado], [trocado], { conferirSim: l.f });
  assert.deepEqual(d.motivos, [{ motivo: "define-a-parada", caminhos: [trocado] }]);
  assert.deepEqual(d.consentidos, []);
  assert.equal(l.chamadas.length, 0);
});

test("define-a-parada com a lista ausente ou ilegível pergunta (falha fechada), sem consultar o sim", () => {
  for (const definemAParada of [undefined, null, [], [""], [1], "db/scripts/**"]) {
    const l = SEGUE();
    const r = conferir({ definemAParada, conferirSim: l.f });
    assert.deepEqual([r.resultado, r.motivo], ["pergunta", "define-a-parada-sem-lista"], JSON.stringify(definemAParada));
    assert.equal(l.chamadas.length, 0);
  }
  // Os outros motivos não dependem da lista.
  const r = conferirPeloSimAgora({ ciclo: "ZZ-1", fase: "F2", tipo: "trazer", motivo: "outro-motivo", caminhos: [FORA_DA_LISTA], instrucoes: [], coordenadas: HARNESS, conferirSim: SEGUE().f });
  assert.equal(r.resultado, "segue");
});

test("caminho clínico fora dos Outputs pergunta mesmo com sim vivo, e o sim nem é consultado", () => {
  const l = SEGUE();
  const d = trazer(["app/laudos/x.ts"], [], { conferirSim: l.f });
  assert.deepEqual(d.motivos, [{ motivo: "caminho-clinico-fora-dos-outputs", caminhos: ["app/laudos/x.ts"] }]);
  assert.deepEqual(d.consentidos, []);
  assert.equal(l.chamadas.length, 0);
});

test("o canonico do ciclo nunca vira consentimento, e o motivo canonico-do-ciclo pergunta na conferência", () => {
  const l = SEGUE();
  const d = trazer([CANONICO], [], { conferirSim: l.f });
  assert.deepEqual([d.motivos, d.consentidos, d.canonicoAlterado], [[], [], true]);
  const r = conferirPeloSimAgora({ ciclo: "ZZ-1", fase: "F2", tipo: "trazer", motivo: "canonico-do-ciclo", caminhos: [CANONICO], instrucoes: [], coordenadas: HARNESS, conferirSim: l.f });
  assert.equal(r.resultado, "pergunta");
  assert.equal(l.chamadas.length, 0);
});

test("link simbólico pergunta depois do sim: o trazer o soma aos motivos que ficaram", () => {
  const d = trazer([GATE], [GATE], { conferirSim: SEGUE().f });
  const motivos = motivosComLinks(d.motivos, [GATE], [GATE]);
  assert.deepEqual(motivos, [{ motivo: "define-a-parada", caminhos: [GATE] }, { motivo: "link-simbolico", caminhos: [GATE] }]);
  const fora = motivosComLinks([], [FORA_DA_LISTA], [FORA_DA_LISTA]);
  assert.deepEqual(fora, [{ motivo: "link-simbolico", caminhos: [FORA_DA_LISTA] }]);
  const r = conferirPeloSimAgora({ ciclo: "ZZ-1", fase: "F2", tipo: "trazer", motivo: "link-simbolico", caminhos: [GATE], instrucoes: [], coordenadas: HARNESS, conferirSim: SEGUE().f });
  assert.equal(r.resultado, "pergunta");
});

test("caminho de SEGUEM_PERGUNTANDO (.husky/**, .vega/**) pergunta define-a-parada mesmo com sim vivo", () => {
  for (const p of [".vega/projeto.mjs", ".altair/x.json"]) {
    const l = SEGUE();
    const d = trazer([p], [p], { conferirSim: l.f });
    assert.deepEqual(d.motivos, [{ motivo: "define-a-parada", caminhos: [p] }], p);
    assert.equal(l.chamadas.length, 0, p);
  }
  // `.husky/**` com motivo que o adaptador põe na parada: segue perguntando pelo caminho.
  const husky = { ...CODIGO, definemAParada: [...CODIGO.definemAParada, ".husky/**"] };
  const l = SEGUE();
  const d = trazer([".husky/pre-commit"], [".husky/pre-commit"], { codigo: husky, conferirSim: l.f });
  assert.deepEqual(d.motivos, [{ motivo: "define-a-parada", caminhos: [".husky/pre-commit"] }]);
  assert.equal(l.chamadas.length, 0);
});

test("tela e o que é do médico perguntam mesmo com sim vivo", () => {
  for (const coordenadas of [coord("desfaz_no_git", "execucao", "engenharia", "tela"), coord("desfaz_no_git", "execucao", "medico/paridade", "funcao"), coord("do_medico/laudo_assinado", "execucao", "engenharia", "funcao")]) {
    const l = SEGUE();
    const d = trazer([GATE], [GATE], { coordenadas, conferirSim: l.f });
    assert.deepEqual(d.motivos, [{ motivo: "define-a-parada", caminhos: [GATE] }], JSON.stringify(coordenadas));
    assert.equal(l.chamadas.length, 0);
  }
});

test("publicação sem sim pelo nome pergunta, mesmo com sim largo que o leitor diz cobrir", () => {
  const l = SEGUE();
  const d = trazer([GATE], [GATE], { publicacao: true, conferirSim: l.f });
  assert.deepEqual(d.motivos, [{ motivo: "define-a-parada", caminhos: [GATE] }]);
  const r = conferir({ publicacao: true, conferirSim: l.f });
  assert.deepEqual([r.resultado, r.motivo], ["pergunta", "nao-volta-sem-sim-pelo-nome"]);
  assert.equal(l.chamadas[0].estrago, "nao_volta", "a publicação força o estrago que não volta");
});

test("leitor ausente, que lança, assíncrono ou fora da forma pergunta (falha fechada)", () => {
  const casos = [
    ["ausente", null],
    ["lança", leitor(Object.assign(new Error("sem banco"), { code: "ECONNREFUSED" })).f],
    ["assíncrono", async () => ({ resultado: "segue", sim: SIM })],
    ["fora da forma", () => ({ resultado: "talvez" })],
    ["segue sem o sim", () => ({ resultado: "segue" })],
  ];
  for (const [nome, conferirSim] of casos) {
    const d = trazer([GATE], [GATE], { conferirSim });
    assert.deepEqual(d.motivos, [{ motivo: "define-a-parada", caminhos: [GATE] }], nome);
    assert.deepEqual(d.consentidos, [], nome);
  }
  // Sem coordenadas na task, também pergunta.
  const semCoord = trazer([GATE], [GATE], { coordenadas: null, conferirSim: SEGUE().f });
  assert.deepEqual(semCoord.motivos, [{ motivo: "define-a-parada", caminhos: [GATE] }]);
});

test("adaptador sem a lista do que define a parada: a faixa inteira pergunta, nem a repetição nem o sim a dispensam", () => {
  const semLista = { ...CODIGO, definemAParada: undefined };
  const respondida = { ciclo: "ZZ-1", fase: "F2", tipo: "trazer", motivo: "define-a-parada", caso: CASOS.respostaDoOperador, sha: "d".repeat(40), sim: "sim", quem: "operador" };
  const l = SEGUE();
  const d = trazer(["src/x.mjs"], ["src/x.mjs"], { codigo: semLista, consentimentos: [respondida], conferirSim: l.f });
  assert.deepEqual(d.motivos, [{ motivo: "define-a-parada", caminhos: ["src/x.mjs"] }]);
  assert.deepEqual(d.consentidos, []);
  assert.equal(l.chamadas.length, 0);
});

test("sem fase o trazer não consulta o sim; o consentimento sem o sim volta a perguntar", () => {
  const l = SEGUE();
  const d = trazer([GATE], [GATE], { fase: null, conferirSim: l.f });
  assert.deepEqual(d.motivos, [{ motivo: "define-a-parada", caminhos: [GATE] }]);
  assert.equal(l.chamadas.length, 0);
  // O `regravar-consentimentos` não relê o sim: o caso volta, nunca grava sem citar o sim.
  const { registros, voltam } = registrosDoTrazer({ consentidos: [{ caso: CASOS.simAprendido, motivo: "define-a-parada", caminhos: [GATE], sim: null }], canonico: "", ciclo: "ZZ-1", fase: "F2", task: "T29", quem: "operador", quando: "2026-12-12T12:00:00Z" });
  assert.deepEqual([registros, voltam], [[], [{ motivo: "define-a-parada", caminhos: [GATE] }]]);
});

test("o leitor do sim chega pelo adaptador por export nomeada", () => {
  assert.equal(EXPORT_DO_SIM, "simDoProjeto");
});
