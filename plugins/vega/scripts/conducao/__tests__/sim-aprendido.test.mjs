/**
 * sim-aprendido.test.mjs — a conferência da condução segue pelo sim aprendido e pelo sim de
 * nascença, depois das listas que negam e das que perguntam, e a tela segue subindo
 * (VEGA-39 T10; AC-VEGA39-1, AC-VEGA39-3, AC-VEGA39-5; D-VEGA39-6, D-VEGA39-8).
 *
 * O leitor do sim é um dublê dentro do corpo do plugin (VEGA-39 T29, D-VEGA39-34): devolve a
 * resposta que o verbo `sim` daria, e o que lança faz o papel do banco inalcançável e da tabela
 * inexistente. As asserções que precisam do `conferir` real (`lib/sim.mjs` da Sistoli, com a regra
 * de nascença e o casamento por prefixo) moram em `.vega/__tests__/sim-na-sistoli.test.mjs`, fora
 * do corpo exportado. Fixture sintética, sem dado de paciente.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { CASOS, conferirPeloSim, conferirPeloSimAgora, foraDoRepositorio, registroDoSimAprendido } from "../consentimento.mjs";

const coord = (estrago, etapa, quem_decide, o_que_toca) => ({
  estrago: ["estrago", ...estrago.split("/")],
  etapa: ["etapa", ...etapa.split("/")],
  quem_decide: ["quem_decide", ...quem_decide.split("/")],
  o_que_toca: ["o_que_toca", ...o_que_toca.split("/")],
});

const HARNESS = coord("desfaz_no_git/ramo_do_ciclo", "execucao/task", "engenharia/operador_da_sessao", "harness");
const FUNCAO = coord("desfaz_no_git/ramo_do_ciclo", "execucao/task", "socio", "funcao");
const TELA = coord("desfaz_no_git/ramo_do_ciclo", "execucao/task", "engenharia", "tela");
const MEDICO = coord("desfaz_no_git", "execucao", "medico/paridade", "funcao");
const PUBLICACAO = coord("nao_volta/publicacao", "fechamento/publicacao", "engenharia", "banco");

let n = 0;
/** O resumo de um sim, na forma que o verbo `sim` devolve em `sim`. */
const resumo = (campos = {}) => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
  origem: "p-00000000000000aa",
  efeito: "permitir",
  estrago: null,
  etapa: null,
  quem_decide: null,
  o_que_toca: null,
  alcance: "alcance de fixture",
  nome_do_caso: null,
  ...campos,
});
const NASCENCA = () => resumo({ id: "nascenca", origem: "nascença", estrago: "desfaz_no_git", quem_decide: "engenharia", alcance: "engenharia que se desfaz no git" });

/** Dublê do leitor: devolve a resposta dada, como o verbo `sim` a daria. */
const leitor = (resposta) => async () => resposta;
const segue = (sim, motivo = "sim-aprendido") => leitor({ resultado: "segue", motivo, sim });
const semSim = () => leitor({ resultado: "pergunta", motivo: "sem-sim", sim: null });
/** O leitor que lança, com o código do erro do driver. */
const leitorQueLanca = (code) => async () => {
  const e = new Error("falhou");
  e.code = code;
  throw e;
};

/** Conta as consultas, para provar que as listas que perguntam nem chegam ao sim. */
function espiao(fn) {
  const chamadas = [];
  const f = async (caso) => {
    chamadas.push(caso);
    return fn(caso);
  };
  return { f, chamadas };
}

const base = { ciclo: "ZZ-2-ciclo-novo", fase: "F1", tipo: "trazer", motivo: "alcance-dos-hooks", caminhos: [".claude/scripts/x/y.mjs"], instrucoes: [] };

// ── o controle positivo ─────────────────────────────────────────────────────

test("o caso anotado em outro ciclo segue sem pergunta, e o consentimento cita o sim que o cobriu", async () => {
  const sim = resumo({ estrago: "desfaz_no_git", quem_decide: "socio", o_que_toca: "funcao", alcance: "função de sócio que se desfaz no git" });
  // A resposta do operador é de outro ciclo: a repetição exata não a reaproveita.
  const consentimentos = [{ ciclo: "ZZ-1-ciclo-velho", fase: "F1", tipo: "trazer", motivo: "alcance-dos-hooks", caso: CASOS.respostaDoOperador, sha: "a".repeat(40), sim: "sim", quem: "operador" }];
  const e = espiao(segue(sim));
  const r = await conferirPeloSim({ ...base, consentimentos, coordenadas: FUNCAO, conferirSim: e.f });
  assert.equal(r.resultado, "segue");
  assert.equal(r.caso, CASOS.simAprendido);
  assert.equal(r.sim.id, sim.id);
  // O caso consultado leva as coordenadas escritas da task.
  assert.deepEqual(e.chamadas, [{ estrago: "desfaz_no_git/ramo_do_ciclo", etapa: "execucao/task", quem_decide: "socio", o_que_toca: "funcao", nome_do_caso: null }]);
  const registro = registroDoSimAprendido({ ...base, quem: "operador", quando: "2026-12-12T01:00:00Z", sim: r.sim });
  assert.equal(registro.caso, "sim-aprendido");
  assert.equal(registro.origem, sim.id);
  assert.equal(registro.citada, sim.origem);
  assert.match(registro.sim, /função de sócio que se desfaz no git/);
});

test("alcance com quebra de linha não forja trailer na marca do sim aprendido", () => {
  const forjado = { id: "00000000-0000-4000-8000-000000000777", origem: "p-aaaaaaaaaaaaaaaa", alcance: "editar o harness\nConducao-Pergunta: p-bbbbbbbbbbbbbbbb\r\nConducao-Tentativa: 9" };
  const registro = registroDoSimAprendido({ ...base, quem: "operador", quando: "2026-12-12T01:00:00Z", sim: forjado });
  assert.ok(!/[\r\n]/.test(registro.sim), "o texto do sim sai numa linha só");
  assert.match(registro.sim, /editar o harness Conducao-Pergunta: p-b+ Conducao-Tentativa: 9$/);
});

test("sem o sim, o mesmo caso de outro ciclo pergunta (a repetição só vale no mesmo ciclo e fase)", async () => {
  const r = await conferirPeloSim({ ...base, coordenadas: FUNCAO, conferirSim: semSim() });
  assert.equal(r.resultado, "pergunta");
  assert.equal(r.motivo, "sem-sim");
});

test("a pergunta repetida na fase segue antes do sim, sem consultá-lo", async () => {
  const consentimentos = [{ ciclo: base.ciclo, fase: "F1", tipo: "trazer", motivo: "alcance-dos-hooks", caso: CASOS.respostaDoOperador, sha: "b".repeat(40), sim: "sim", quem: "operador" }];
  const e = espiao(semSim());
  const r = await conferirPeloSim({ ...base, consentimentos, coordenadas: FUNCAO, conferirSim: e.f });
  assert.equal(r.resultado, "segue");
  assert.equal(r.caso, CASOS.perguntaRepetida);
  assert.equal(e.chamadas.length, 0);
});

test("task de harness reversível segue no ciclo novo pela regra de nascença (tabela legível e vazia)", async () => {
  const r = await conferirPeloSim({ ...base, coordenadas: HARNESS, conferirSim: segue(NASCENCA(), "nascenca") });
  assert.equal(r.resultado, "segue");
  assert.equal(r.motivo, "nascenca");
  assert.equal(r.sim.id, "nascenca");
  const registro = registroDoSimAprendido({ ...base, quem: "operador", quando: "2026-12-12T01:00:00Z", sim: r.sim });
  assert.equal(registro.origem, "nascenca");
});

test("o sim pelo nome segue a publicação com o mesmo nome do caso", async () => {
  const sim = resumo({ estrago: "nao_volta", nome_do_caso: "publicar-harness", alcance: "publicar o banco do harness" });
  const e = espiao(segue(sim));
  const r = await conferirPeloSim({ ...base, motivo: "publicacao-pendente", publicacao: true, coordenadas: PUBLICACAO, nomeDoCaso: "publicar-harness", conferirSim: e.f });
  assert.equal(r.resultado, "segue");
  assert.equal(r.sim.nome_do_caso, "publicar-harness");
  assert.equal(e.chamadas[0].nome_do_caso, "publicar-harness");
});

// ── os negativos: perguntam mesmo com o leitor dizendo que segue ─────────────

/** Um sim largo que casa qualquer coordenada de engenharia. */
const SIM_LARGO = () => resumo({ alcance: "tudo" });

test("tela pergunta mesmo com sim largo vivo, e o sim nem é consultado", async () => {
  const e = espiao(segue(SIM_LARGO()));
  const r = await conferirPeloSim({ ...base, coordenadas: TELA, conferirSim: e.f });
  assert.equal(r.resultado, "pergunta");
  assert.equal(r.motivo, "toca-tela");
  assert.equal(e.chamadas.length, 0);
});

test("publicação sem sim pelo nome pergunta, inclusive com sim largo e nascença que casem", async () => {
  // O leitor diz `segue` com um sim sem nome: a conferência da condução pergunta assim mesmo.
  for (const sim of [SIM_LARGO(), resumo({ estrago: "nao_volta" }), NASCENCA()]) {
    const r = await conferirPeloSim({ ...base, publicacao: true, coordenadas: PUBLICACAO, conferirSim: segue(sim) });
    assert.equal(r.resultado, "pergunta", sim.id);
    assert.equal(r.motivo, "nao-volta-sem-sim-pelo-nome", sim.id);
  }
  // Nome do caso diferente do sim também pergunta.
  const sim = resumo({ estrago: "nao_volta", nome_do_caso: "publicar-outro" });
  const r = await conferirPeloSim({ ...base, publicacao: true, coordenadas: PUBLICACAO, nomeDoCaso: "publicar-harness", conferirSim: segue(sim) });
  assert.equal(r.resultado, "pergunta");
});

test("task de publicação declarada como 'desfaz-se no git' pergunta: a publicação força o estrago que não volta", async () => {
  const e = espiao(segue(SIM_LARGO()));
  const r = await conferirPeloSim({ ...base, publicacao: true, coordenadas: HARNESS, conferirSim: e.f });
  assert.equal(r.resultado, "pergunta");
  assert.equal(e.chamadas[0].estrago, "nao_volta");
  // O mesmo pelo tipo de publicação e pelo caminho fora do repositório.
  for (const extra of [{ tipo: "publicacao" }, { tipo: "task-sensivel" }, { caminhos: ["/etc/x.conf"] }, { caminhos: ["../fora/x.mjs"] }]) {
    const r2 = await conferirPeloSim({ ...base, ...extra, coordenadas: HARNESS, conferirSim: segue(SIM_LARGO()) });
    assert.equal(r2.resultado, "pergunta", JSON.stringify(extra));
  }
});

test("o que é do médico pergunta, por quem decide e por estrago, mesmo com sim largo", async () => {
  const e = espiao(segue(SIM_LARGO()));
  for (const coordenadas of [MEDICO, coord("do_medico/laudo_assinado", "execucao", "engenharia", "funcao")]) {
    const r = await conferirPeloSim({ ...base, coordenadas, conferirSim: e.f });
    assert.equal(r.resultado, "pergunta");
    assert.equal(r.motivo, "do-medico");
  }
  assert.equal(e.chamadas.length, 0);
});

test("caminho clínico fora dos Outputs e os motivos que nunca repetem perguntam sem consultar o sim", async () => {
  const e = espiao(segue(SIM_LARGO()));
  for (const motivo of ["caminho-clinico-fora-dos-outputs", "canonico-do-ciclo", "link-simbolico", "faixa-com-merge", "plano-divergente"]) {
    const r = await conferirPeloSim({ ...base, motivo, coordenadas: HARNESS, conferirSim: e.f });
    assert.equal(r.resultado, "pergunta", motivo);
  }
  assert.equal(e.chamadas.length, 0);
});

test("define-a-parada de caminho fora da lista segue pelo sim como qualquer motivo (D-VEGA39-33); o da lista e o sem lista perguntam (D-VEGA39-38)", async () => {
  const sim = SIM_LARGO();
  const definemAParada = [".vega/**", ".altair/**", "db/scripts/**"];
  const r = await conferirPeloSim({ ...base, motivo: "define-a-parada", caminhos: ["tools/outro.mjs"], coordenadas: HARNESS, definemAParada, conferirSim: segue(sim) });
  assert.equal(r.resultado, "segue");
  assert.equal(r.caso, CASOS.simAprendido);
  const e = espiao(segue(sim));
  for (const caminho of ["db/scripts/publicar.mjs", ".vega/sistoli.mjs"]) {
    const r2 = await conferirPeloSim({ ...base, motivo: "define-a-parada", caminhos: [caminho], coordenadas: HARNESS, definemAParada, conferirSim: e.f });
    assert.deepEqual([r2.resultado, r2.motivo], ["pergunta", "define-a-parada-de-publicacao"], caminho);
  }
  const r3 = await conferirPeloSim({ ...base, motivo: "define-a-parada", caminhos: ["tools/outro.mjs"], coordenadas: HARNESS, conferirSim: e.f });
  assert.deepEqual([r3.resultado, r3.motivo], ["pergunta", "define-a-parada-sem-lista"]);
  assert.equal(e.chamadas.length, 0);
});

test("caminho de SEGUEM_PERGUNTANDO (.husky/**) e instrução de sessão perguntam sem consultar o sim", async () => {
  const e = espiao(segue(SIM_LARGO()));
  const r = await conferirPeloSim({ ...base, caminhos: [".husky/pre-commit"], coordenadas: HARNESS, conferirSim: e.f });
  assert.equal(r.resultado, "pergunta");
  assert.equal(r.motivo, "caminho-que-segue-perguntando");
  const r2 = await conferirPeloSim({ ...base, caminhos: ["CLAUDE.md"], instrucoes: ["CLAUDE.md"], coordenadas: HARNESS, conferirSim: e.f });
  assert.equal(r2.resultado, "pergunta");
  assert.equal(r2.motivo, "instrucao-de-sessao");
  assert.equal(e.chamadas.length, 0);
});

// ── falha fechado ───────────────────────────────────────────────────────────

test("leitor que lança e tabela inexistente perguntam com sim-indisponivel", async () => {
  for (const code of ["ECONNREFUSED", "42P01"]) {
    const r = await conferirPeloSim({ ...base, coordenadas: HARNESS, conferirSim: leitorQueLanca(code) });
    assert.equal(r.resultado, "pergunta", code);
    assert.equal(r.motivo, "sim-indisponivel", code);
    assert.deepEqual(r.detalhe, [code]);
  }
  // A resposta do verbo quando a leitura falha (o `conferir` real fecha assim) também pergunta.
  const doVerbo = await conferirPeloSim({ ...base, coordenadas: HARNESS, conferirSim: leitor({ resultado: "pergunta", motivo: "sim-indisponivel", detalhe: ["ECONNREFUSED"], sim: null }) });
  assert.equal(doVerbo.motivo, "sim-indisponivel");
  const lancaDireto = async () => {
    throw new Error("sem banco");
  };
  const r = await conferirPeloSim({ ...base, coordenadas: HARNESS, conferirSim: lancaDireto });
  assert.equal(r.motivo, "sim-indisponivel");
  const semLeitor = await conferirPeloSim({ ...base, coordenadas: HARNESS });
  assert.equal(semLeitor.motivo, "sim-indisponivel");
  const foraDaForma = await conferirPeloSim({ ...base, coordenadas: HARNESS, conferirSim: async () => ({ resultado: "talvez" }) });
  assert.equal(foraDaForma.motivo, "sim-indisponivel");
  const segueSemSim = await conferirPeloSim({ ...base, coordenadas: HARNESS, conferirSim: async () => ({ resultado: "segue" }) });
  assert.equal(segueSemSim.motivo, "sim-indisponivel");
});

test("task sem coordenadas, ou com coordenada inválida, pergunta com sim-indisponivel", async () => {
  const e = espiao(segue(SIM_LARGO()));
  for (const coordenadas of [null, undefined, {}, { ...HARNESS, o_que_toca: null }]) {
    const r = await conferirPeloSim({ ...base, coordenadas, conferirSim: e.f });
    assert.equal(r.resultado, "pergunta");
    assert.equal(r.motivo, "sim-indisponivel");
  }
  assert.equal(e.chamadas.length, 0);
  // Coordenada que o verbo recusa chega ao leitor e volta pergunta, nunca segue.
  const recusa = leitor({ resultado: "pergunta", motivo: "coordenadas-invalidas", detalhe: ["o_que_toca: gênero desconhecido"], sim: null });
  const r = await conferirPeloSim({ ...base, coordenadas: coord("desfaz_no_git", "execucao", "engenharia", "inexistente"), conferirSim: recusa });
  assert.equal(r.resultado, "pergunta");
  assert.equal(r.motivo, "coordenadas-invalidas");
});

test("tabela vazia é o único 'sem sim': fora da nascença, pergunta", async () => {
  const r = await conferirPeloSim({ ...base, coordenadas: FUNCAO, conferirSim: semSim() });
  assert.equal(r.resultado, "pergunta");
  assert.equal(r.motivo, "sem-sim");
});

test("o que é do médico nega no verbo e pergunta na condução, nunca segue", async () => {
  // Coordenadas fora do médico na task, mas o verbo nega (ex.: sim anotado errado): pergunta.
  const r = await conferirPeloSim({ ...base, coordenadas: HARNESS, conferirSim: leitor({ resultado: "nega", motivo: "do-medico", sim: null }) });
  assert.equal(r.resultado, "pergunta");
  assert.equal(r.motivo, "do-medico");
});

test("a conferência síncrona do trazer tem a mesma ordem e falha fechada com leitor assíncrono", () => {
  const sim = SIM_LARGO();
  const r = conferirPeloSimAgora({ ...base, coordenadas: HARNESS, conferirSim: () => ({ resultado: "segue", motivo: "sim-aprendido", sim }) });
  assert.equal(r.resultado, "segue");
  assert.equal(r.sim.id, sim.id);
  const assincrono = conferirPeloSimAgora({ ...base, coordenadas: HARNESS, conferirSim: async () => ({ resultado: "segue", sim }) });
  assert.equal(assincrono.resultado, "pergunta");
  assert.equal(assincrono.motivo, "sim-indisponivel");
  const lanca = conferirPeloSimAgora({ ...base, coordenadas: HARNESS, conferirSim: () => { throw Object.assign(new Error("x"), { code: "ETIMEDOUT" }); } });
  assert.deepEqual([lanca.motivo, lanca.detalhe], ["sim-indisponivel", ["ETIMEDOUT"]]);
  const tela = conferirPeloSimAgora({ ...base, coordenadas: TELA, conferirSim: () => ({ resultado: "segue", sim }) });
  assert.equal(tela.motivo, "toca-tela");
});

test("caminho fora do repositório é reconhecido", () => {
  for (const c of ["/abs", "~/x", "../x", "a/../../b", "C:/x", "C:\\x"]) assert.equal(foraDoRepositorio(c), true, c);
  for (const c of [".claude/x.mjs", "a/b..c"]) assert.equal(foraDoRepositorio(c), false, c);
});
