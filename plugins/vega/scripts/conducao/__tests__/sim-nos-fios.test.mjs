/**
 * sim-nos-fios.test.mjs — o sim chega às paradas sem fio e a decisão da maestra responde a pergunta
 * igual da condução (VEGA-42 T6; AC-VEGA42-1, AC-VEGA42-8; D-VEGA42-1, D-VEGA42-8).
 *
 * Funções puras, leitor do sim injetado em memória. Fixture sintética, sem dado de paciente.
 */
import assert from "node:assert/strict";
import test from "node:test";

import {
  CASOS,
  PREFIXO_DO_NOME_DA_REPETICAO,
  PREFIXO_DO_NOME_DA_TASK_SENSIVEL,
  conferirDecisaoDaMaestra,
  conferirSimDaTaskSensivel,
} from "../consentimento.mjs";
import { comSimDaTaskSensivel } from "../conducao.mjs";

const coord = (estrago, etapa, quem_decide, o_que_toca) => ({
  estrago: ["estrago", ...estrago.split("/")],
  etapa: ["etapa", ...etapa.split("/")],
  quem_decide: ["quem_decide", ...quem_decide.split("/")],
  o_que_toca: ["o_que_toca", ...o_que_toca.split("/")],
});
const HARNESS = coord("desfaz_no_git/ramo_do_ciclo", "execucao/task", "engenharia/operador_da_sessao", "harness");
const DEFINEM = [".claude/hooks/**"];
const BASE = { ciclo: "ZZ-1-ciclo", fase: "F1", coordenadas: HARNESS, caminhos: [".claude/scripts/x/y.mjs"], instrucoes: [], definemAParada: DEFINEM };

const simPeloNome = (nome, extra = {}) => ({ resultado: "segue", motivo: "sim-aprendido", sim: { id: "sim-1", nome_do_caso: nome, alcance: "a", ...extra } });

test("sim do operador pelo nome da task cobre a task-sensivel", () => {
  const r = conferirSimDaTaskSensivel({ ...BASE, task: "T6", conferirSim: () => simPeloNome(`${PREFIXO_DO_NOME_DA_TASK_SENSIVEL}T6`) });
  assert.equal(r.resultado, "segue");
  assert.equal(r.caso, CASOS.simAprendido);
});

test("sim da repeticao nunca cobre task-sensivel", () => {
  // O sim da repetição leva o nome `repeticao:<hash>`; o da regra de nascença, o id `nascenca`.
  const daRepeticao = conferirSimDaTaskSensivel({ ...BASE, task: "T6", conferirSim: () => simPeloNome(`${PREFIXO_DO_NOME_DA_REPETICAO}abc123def456`) });
  assert.equal(daRepeticao.resultado, "pergunta");
  const nascenca = conferirSimDaTaskSensivel({ ...BASE, task: "T6", conferirSim: () => simPeloNome(`${PREFIXO_DO_NOME_DA_TASK_SENSIVEL}T6`, { id: "nascenca" }) });
  assert.equal(nascenca.resultado, "pergunta");
  // A pergunta repetida na fase (tipo que nunca repete) também não a cobre.
  const repetida = conferirSimDaTaskSensivel({
    ...BASE,
    task: "T6",
    consentimentos: [{ ciclo: "ZZ-1-ciclo", fase: "F1", tipo: "task-sensivel", motivo: "task-sensivel", caso: CASOS.perguntaRepetida }],
    conferirSim: () => ({ resultado: "pergunta", motivo: "sem-sim" }),
  });
  assert.equal(repetida.resultado, "pergunta");
});

test("task-sensivel de caminho que segue perguntando ou publicacao segue perguntando mesmo com sim pelo nome", () => {
  const sim = () => simPeloNome(`${PREFIXO_DO_NOME_DA_TASK_SENSIVEL}T6`);
  assert.equal(conferirSimDaTaskSensivel({ ...BASE, task: "T6", caminhos: [".claude/settings.json"], conferirSim: sim }).resultado, "pergunta");
  assert.equal(conferirSimDaTaskSensivel({ ...BASE, task: "T6", publicacao: true, conferirSim: sim }).resultado, "pergunta");
  assert.equal(conferirSimDaTaskSensivel({ ...BASE, task: "T6", conferirSim: null }).resultado, "pergunta");
});

test("a decisao da maestra vira aprovacao so quando todas as tasks listadas tem sim do operador", () => {
  const plano = { porId: new Map([["T6", { id: "T6", coordenadas: HARNESS, protegida: [], publicacao: [] }], ["T7", { id: "T7", coordenadas: HARNESS, protegida: [], publicacao: [] }]]) };
  const decidida = { acao: "perguntar", motivo: "task-sensivel", fase: "F1", nonce: "n1", tasks: [{ task: "T6" }, { task: "T7" }] };
  const so6 = (c) => (c.nome_do_caso === `${PREFIXO_DO_NOME_DA_TASK_SENSIVEL}T6` ? simPeloNome(c.nome_do_caso) : { resultado: "pergunta", motivo: "sem-sim" });
  const base = { plano, ciclo: "ZZ-1-ciclo", consentimentos: [], instrucoes: [], repo: null };
  assert.equal(comSimDaTaskSensivel(decidida, { ...base, conferirSim: so6 }, () => assert.fail("não redecide")), decidida);
  const todas = (c) => simPeloNome(c.nome_do_caso);
  let recebidas = null;
  comSimDaTaskSensivel(decidida, { ...base, conferirSim: todas, entrada: { aprovacoes: [] } }, (p) => (recebidas = p));
  assert.deepEqual(recebidas.entrada.aprovacoes.map((a) => a.task), ["T6", "T7"]);
  assert.equal(recebidas.conferirSim, null);
  // Sem leitor, ou em outra parada, nada muda.
  assert.equal(comSimDaTaskSensivel(decidida, base, () => assert.fail("sem leitor")), decidida);
  const outra = { ...decidida, motivo: "trazer-exige-aprovacao" };
  assert.equal(comSimDaTaskSensivel(outra, { ...base, conferirSim: todas }, () => assert.fail("outra parada")), outra);
});

// ── a decisão da maestra ────────────────────────────────────────────────────

const TITULO = "Abrir a task sem pergunta pelo sim do ciclo";
const linha = (campos = {}) => ({
  origem: "maestra",
  fonte: "sessao:s1#e1/b1",
  ciclo: "ZZ-1-ciclo",
  item: "D5",
  titulo: TITULO,
  escolha: "a",
  confianca: "alta",
  maestra: { tipo: "ruling-citada", decisao: "letra", rulings: ['Ruling de Leo (D5): "a"'] },
  ...campos,
});
const MAESTRA = { ...BASE, tipo: "trazer", motivo: "trazer-exige-aprovacao", titulo: TITULO };

test("decisao registrada na maestra responde a pergunta igual da conducao", () => {
  const r = conferirDecisaoDaMaestra({ ...MAESTRA, decisoes: [linha()] });
  assert.equal(r.resultado, "segue");
  assert.equal(r.motivo, "decisao-da-maestra");
  assert.equal(r.decisao.escolha, "a");
  // Título diferente, ciclo de outro, ou sem decisão: pergunta.
  assert.equal(conferirDecisaoDaMaestra({ ...MAESTRA, titulo: "Outra pergunta", decisoes: [linha()] }).resultado, "pergunta");
  assert.equal(conferirDecisaoDaMaestra({ ...MAESTRA, decisoes: [linha({ ciclo: "OUTRO-1-ciclo" })] }).resultado, "pergunta");
  assert.equal(conferirDecisaoDaMaestra({ ...MAESTRA, decisoes: [] }).resultado, "pergunta");
});

test("decisao propria da maestra nao responde pergunta do operador", () => {
  const propria = linha({ maestra: { tipo: "propria", decisao: "letra", rulings: [] } });
  assert.equal(conferirDecisaoDaMaestra({ ...MAESTRA, decisoes: [propria] }).resultado, "pergunta");
  const baixa = linha({ confianca: "baixa" });
  assert.equal(conferirDecisaoDaMaestra({ ...MAESTRA, decisoes: [baixa] }).resultado, "pergunta");
  const semRuling = linha({ maestra: { tipo: "ruling-citada", decisao: "letra", rulings: [] } });
  assert.equal(conferirDecisaoDaMaestra({ ...MAESTRA, decisoes: [semRuling] }).resultado, "pergunta");
  const doOperador = linha({ origem: "ao-vivo" });
  assert.equal(conferirDecisaoDaMaestra({ ...MAESTRA, decisoes: [doOperador] }).resultado, "pergunta");
});

test("decisao da maestra nunca responde link-simbolico nem caminho clinico", () => {
  const decisoes = [linha()];
  // Caminho que segue perguntando (`.claude/settings.json`), link simbólico para fora do repositório e instrução de sessão.
  assert.equal(conferirDecisaoDaMaestra({ ...MAESTRA, caminhos: [".claude/settings.json"], decisoes }).resultado, "pergunta");
  assert.equal(conferirDecisaoDaMaestra({ ...MAESTRA, caminhos: ["/etc/passwd"], decisoes }).resultado, "pergunta");
  assert.equal(conferirDecisaoDaMaestra({ ...MAESTRA, caminhos: ["../fora/x.mjs"], decisoes }).resultado, "pergunta");
  assert.equal(conferirDecisaoDaMaestra({ ...MAESTRA, caminhos: ["CLAUDE.md"], instrucoes: ["CLAUDE.md"], decisoes }).resultado, "pergunta");
  // Integridade, o que nunca repete, publicação e o que define a parada.
  assert.equal(conferirDecisaoDaMaestra({ ...MAESTRA, motivo: "caminho-clinico-fora-dos-outputs", decisoes }).resultado, "pergunta");
  assert.equal(conferirDecisaoDaMaestra({ ...MAESTRA, tipo: "publicacao", decisoes }).resultado, "pergunta");
  assert.equal(conferirDecisaoDaMaestra({ ...MAESTRA, motivo: "define-a-parada", caminhos: [".claude/hooks/x.js"], decisoes }).resultado, "pergunta");
  assert.equal(conferirDecisaoDaMaestra({ ...MAESTRA, publicacao: true, decisoes }).resultado, "pergunta");
  // E a leitura da maestra nem roda: decisões que lançariam ao serem lidas nunca são tocadas.
  const armadilha = new Proxy([], { get: () => assert.fail("a maestra foi lida sobre um veto") });
  assert.equal(conferirDecisaoDaMaestra({ ...MAESTRA, caminhos: ["/etc/passwd"], decisoes: armadilha }).resultado, "pergunta");
});

// ── o conflito ───────────────────────────────────────────────────────────────

