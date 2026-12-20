/**
 * sim-da-repeticao.test.mjs — a recomendada seguida na mesma espécie, no limiar medido, abre a
 * pergunta de confirmação do alcance e, respondida, nasce sim aprendido com origem `repeticao`,
 * listável e revogável (VEGA-42 T4; AC-VEGA42-1, AC-VEGA42-9; D-VEGA42-1, -8, -9, -10).
 *
 * O registro de perguntas e o banco do sim são em memória (como em `estado/__tests__/sim.test.mjs`);
 * o verbo `sim` é o real (`lib/sim.mjs`). Fixture sintética, sem dado de paciente.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import {
  CASOS,
  LIMIAR_DA_REPETICAO,
  MOTIVOS_QUE_NUNCA_REPETEM,
  PREFIXO_DO_NOME_DA_REPETICAO,
  TIPOS_QUE_NUNCA_REPETEM,
  anotarSimDaRepeticao,
  conferirPeloSim,
  decidirRepeticao,
  nomeDaRepeticao,
  pedidoDeConfirmacaoDaRepeticao,
  seguidasDaEspecie,
} from "../consentimento.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const MOTIVO_SEM_SIM = "corpo exportado: o sim.mjs é do estado do repositório da fábrica";
const RAIZ_DO_REPOSITORIO = path.resolve(import.meta.dirname, "../../../../../..");

/** O `sim.mjs` é do estado da fábrica e o corpo exportado não o leva: lê-o só quando o arquivo existe na raiz dada. */
export async function carregarSim(raiz) {
  const arquivo = path.join(raiz, ".claude/scripts/estado/lib/sim.mjs");
  return existsSync(arquivo) ? import(pathToFileURL(arquivo).href) : null;
}

const SIM = await carregarSim(RAIZ_DO_REPOSITORIO);
// A fábrica se detecta pela pasta do estado (`.claude/scripts/estado/`), não pelo próprio `sim.mjs`: onde ela existe, o
// `sim.mjs` é obrigatório, e movê-lo reprova em vez de pular em silêncio (VEGA-42 T27, D-VEGA42-17). O pulo declarado
// fica só para o corpo exportado, que não leva a pasta do estado.
const FABRICA = existsSync(path.join(RAIZ_DO_REPOSITORIO, ".claude/scripts/estado"));
function pularSemSim(t) {
  if (SIM) return false;
  assert.equal(FABRICA, false, "a fábrica foi detectada (existe .claude/scripts/estado/) e o sim.mjs não carregou: a suíte não pula");
  t.skip(MOTIVO_SEM_SIM);
  return true;
}
const { anotar, conferir, listar, nascidoDe, ponteiroDaConfirmacao, revogar, simsDoModoAutomatico } = SIM ?? {};

const ESPECIES = { o_que_toca: { harness: ["C5", "C8", "C9", "C10", "C11"], funcao: ["C3"] } };
const OPERADOR = { handle: "leomentins", gate_proprio: ["escopo-arquitetura"] };
const coord = (estrago, etapa, quem_decide, o_que_toca) => ({
  estrago: ["estrago", ...estrago.split("/")],
  etapa: ["etapa", ...etapa.split("/")],
  quem_decide: ["quem_decide", ...quem_decide.split("/")],
  o_que_toca: ["o_que_toca", ...o_que_toca.split("/")],
});
// Decisão de sócio sobre função: a regra de nascença (engenharia que se desfaz no git) não a cobre, só o sim da repetição.
const HARNESS = coord("desfaz_no_git/ramo_do_ciclo", "execucao/task", "socio", "funcao/C3");

const TITULO = "A faixa traz arquivo de teste fora dos Outputs da task";
const ESPECIE = { tipo: "trazer", motivo: "trazer-exige-aprovacao", titulo: TITULO };
const BASE = { ciclo: "ZZ-1-ciclo", fase: "F1", ...ESPECIE, caminhos: [".claude/scripts/x/y.mjs"], instrucoes: [] };

/** Uma resposta do registro: item único, seguiu a recomendada, origem humana, sem dado de paciente. */
const resposta = (campos = {}) => ({
  ciclo: "ZZ-1-ciclo",
  fase: "F1",
  ...ESPECIE,
  item_unico: true,
  seguiu_recomendada: true,
  has_patient_data: false,
  origem_efetiva: "digitado",
  ...campos,
});
const seguidas = (n, campos = {}) => Array.from({ length: n }, () => resposta(campos));

let contador = 0;
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function repoEmMemoria() {
  const linhas = [];
  let n = 100;
  return {
    linhas,
    ler: async () => linhas.map((l) => ({ ...l })),
    inserir: async (l) => {
      const r = { id: uuid(++n), created_at: new Date(Date.UTC(2026, 11, 19, 0, 0, n)).toISOString(), revogado_em: null, frase_revogacao: null, revogado_por: null, ...l };
      linhas.push(r);
      return { ...r };
    },
    revogar: async ({ id, frase_revogacao, revogado_por }) => {
      const r = linhas.find((x) => x.id === id && x.revogado_em === null);
      Object.assign(r, { revogado_em: new Date().toISOString(), frase_revogacao, revogado_por });
      return { ...r };
    },
  };
}

/** O registro de perguntas: abre a pergunta do pedido e a responde com a letra e a origem dadas. */
function registro() {
  const eventos = [];
  const origens = new Map();
  return {
    lerEventos: async (id) => eventos.filter((e) => e.pergunta_id === id),
    origemFn: (id) => origens.get(id) ?? { origem: null, motivo: "sem-resposta", escolhas: [] },
    abrir(pedido, { letra = "a", origem = "digitado" } = {}) {
      const id = `p-${(++contador).toString(16).padStart(16, "0")}`;
      eventos.push({
        evento: "abertura",
        pergunta_id: id,
        titulo: pedido.pergunta.titulo,
        ponteiro: pedido.ponteiro,
        has_patient_data: pedido.pergunta.has_patient_data,
        itens: pedido.pergunta.itens,
      });
      eventos.push({ evento: "resposta", pergunta_id: id, escolha: letra });
      origens.set(id, { origem, escolhas: [{ numero: 1, letra }] });
      return id;
    },
  };
}

function ambiente() {
  const repo = repoEmMemoria();
  const reg = registro();
  const deps = { repo, operador: OPERADOR, lerEventos: reg.lerEventos, origemFn: reg.origemFn, especies: ESPECIES };
  return { repo, reg, deps };
}

const decisaoDoLimiar = () => decidirRepeticao({ ...BASE, respostas: seguidas(LIMIAR_DA_REPETICAO) });
const pedidoDe = (decisao) => pedidoDeConfirmacaoDaRepeticao({ decisao, tipo: ESPECIE.tipo, motivo: ESPECIE.motivo, coordenadas: HARNESS, ponteiroDaConfirmacao });

// ── o controle positivo ─────────────────────────────────────────────────────

test("a recomendada seguida no limiar medido nasce sim com origem repeticao", async (t) => {
  if (pularSemSim(t)) return;
  const amb = ambiente();
  const decisao = decisaoDoLimiar();
  assert.equal(decisao.abrir, true);
  assert.equal(decisao.nome_do_caso, nomeDaRepeticao(ESPECIE));
  assert.ok(decisao.nome_do_caso.startsWith(PREFIXO_DO_NOME_DA_REPETICAO));

  const pedido = pedidoDe(decisao);
  assert.equal(pedido.pergunta.has_patient_data, false);
  assert.equal(pedido.pergunta.itens.length, 1);
  assert.ok(!pedido.pergunta.titulo.includes("arquivo de teste"), "o título da pergunta de origem nunca vai ao texto da confirmação");

  const id = amb.reg.abrir(pedido);
  const linha = await anotarSimDaRepeticao({ pedido, pergunta_id: id, anotar, deps: amb.deps });
  assert.equal(linha.pergunta_origem, id);
  assert.equal(linha.nome_do_caso, decisao.nome_do_caso);
  assert.equal(linha.efeito, "permitir");
  assert.equal(nascidoDe(linha), "repeticao");

  // A conferência da condução responde pelo sim, na mesma espécie.
  const consultar = (caso) => conferir(caso, { repo: amb.repo, especies: ESPECIES, lerEventos: amb.deps.lerEventos, origemFn: amb.deps.origemFn });
  const r = await conferirPeloSim({ ...BASE, consentimentos: [], coordenadas: HARNESS, tituloDaEspecie: TITULO, conferirSim: consultar });
  assert.equal(r.resultado, "segue");
  assert.equal(r.caso, CASOS.simAprendido);
  assert.equal(r.sim.id, linha.id);
  // Outra espécie (outro título) segue perguntando.
  const outra = await conferirPeloSim({ ...BASE, consentimentos: [], coordenadas: HARNESS, tituloDaEspecie: "Outro assunto de pergunta", conferirSim: consultar });
  assert.equal(outra.resultado, "pergunta");
});

test("sim da repeticao entra na lista e sai pela revogacao", async (t) => {
  if (pularSemSim(t)) return;
  const amb = ambiente();
  const decisao = decisaoDoLimiar();
  const pedido = pedidoDe(decisao);
  const linha = await anotarSimDaRepeticao({ pedido, pergunta_id: amb.reg.abrir(pedido), anotar, deps: amb.deps });

  const viva = await listar({}, { repo: amb.repo });
  const naLista = viva.find((l) => l.id === linha.id);
  assert.ok(naLista, "o sim da repetição aparece no sim listar");
  assert.equal(naLista.nascido_de, "repeticao");
  assert.equal(naLista.origem, linha.pergunta_origem);

  await revogar({ id: linha.id, frase: "voltou a perguntar" }, amb.deps);
  assert.ok(!(await listar({}, { repo: amb.repo })).some((l) => l.id === linha.id), "revogado sai da lista viva");
  const r = await conferirPeloSim({ ...BASE, consentimentos: [], coordenadas: HARNESS, tituloDaEspecie: TITULO, conferirSim: (caso) => conferir(caso, { repo: amb.repo, especies: ESPECIES, lerEventos: amb.deps.lerEventos, origemFn: amb.deps.origemFn }) });
  assert.equal(r.resultado, "pergunta", "revogado, a espécie volta a perguntar");
});

test("sim da repeticao nao entra na projecao do autoMode", async (t) => {
  if (pularSemSim(t)) return;
  const amb = ambiente();
  const pedido = pedidoDe(decisaoDoLimiar());
  await anotarSimDaRepeticao({ pedido, pergunta_id: amb.reg.abrir(pedido), anotar, deps: amb.deps });
  const projetados = simsDoModoAutomatico(await amb.repo.ler(), { especies: ESPECIES });
  assert.ok(!projetados.some((l) => String(l.nome_do_caso ?? "").startsWith(PREFIXO_DO_NOME_DA_REPETICAO)), "o sim da repetição vale só no consentimento da condução");
});

// ── o limiar ────────────────────────────────────────────────────────────────

test("abaixo do limiar a especie segue perguntando", () => {
  const d = decidirRepeticao({ ...BASE, respostas: seguidas(LIMIAR_DA_REPETICAO - 1) });
  assert.equal(d.abrir, false);
  assert.equal(d.motivo, "abaixo-do-limiar");
  // A resposta que não seguiu a recomendada, ou de outra espécie ou ciclo, não conta.
  const mistas = [...seguidas(LIMIAR_DA_REPETICAO - 1), resposta({ seguiu_recomendada: false }), resposta({ titulo: "Outro assunto" }), resposta({ ciclo: "ZZ-9-outro" }), resposta({ item_unico: false })];
  assert.equal(decidirRepeticao({ ...BASE, respostas: mistas }).abrir, false);
});

test("resposta com origem agente ou repasse-hub nao conta para o limiar", () => {
  for (const origem_efetiva of ["agente", "repasse-hub", null, "padrao-da-fabrica"]) {
    const s = seguidasDaEspecie({ ...BASE, respostas: seguidas(LIMIAR_DA_REPETICAO + 1, { origem_efetiva }) });
    assert.deepEqual(s, { no_ciclo: 0, na_fase: 0 }, `origem ${origem_efetiva}`);
    assert.equal(decidirRepeticao({ ...BASE, respostas: seguidas(LIMIAR_DA_REPETICAO + 1, { origem_efetiva }) }).abrir, false);
  }
  assert.equal(seguidasDaEspecie({ ...BASE, respostas: seguidas(2, { origem_efetiva: "digitado-no-hub-conferido" }) }).no_ciclo, 2);
});

test("especie com pergunta marcada com paciente nao nasce sim", () => {
  for (const has_patient_data of [true, null, undefined]) {
    const d = decidirRepeticao({ ...BASE, respostas: seguidas(LIMIAR_DA_REPETICAO + 1, { has_patient_data }) });
    assert.equal(d.abrir, false, `has_patient_data ${has_patient_data}`);
  }
});

test("a contagem separa a fase do ciclo", () => {
  const respostas = [resposta({ fase: "F0" }), resposta({ fase: "F1" })];
  assert.deepEqual(seguidasDaEspecie({ ...BASE, respostas }), { no_ciclo: 2, na_fase: 1 });
  assert.equal(decidirRepeticao({ ...BASE, respostas }).abrir, true);
});

// ── o que nunca repete (D-VEGA42-8) ─────────────────────────────────────────

test("tipo que nunca repete nao nasce sim da repeticao", () => {
  for (const tipo of TIPOS_QUE_NUNCA_REPETEM) {
    const d = decidirRepeticao({ ...BASE, tipo, respostas: seguidas(LIMIAR_DA_REPETICAO + 1, { tipo }) });
    assert.equal(d.abrir, false, tipo);
    assert.equal(d.motivo, "tipo-que-nunca-repete");
  }
  assert.equal(decidirRepeticao({ ...BASE, motivo: "publicar-no-banco", respostas: seguidas(3, { motivo: "publicar-no-banco" }) }).abrir, false);
});

test("sub-motivo caminho clinico nunca nasce sim da repeticao", () => {
  for (const m of MOTIVOS_QUE_NUNCA_REPETEM) {
    for (const motivo of [m, `trazer-exige-aprovacao.${m}`, `${m}.trazer-exige-aprovacao`]) {
      const d = decidirRepeticao({ ...BASE, motivo, respostas: seguidas(LIMIAR_DA_REPETICAO + 1, { motivo }) });
      assert.equal(d.abrir, false, motivo);
      assert.equal(d.motivo, "motivo-que-nunca-repete");
    }
  }
  const integridade = decidirRepeticao({ ...BASE, motivo: "faixa-com-merge", respostas: seguidas(3, { motivo: "faixa-com-merge" }) });
  assert.equal(integridade.abrir, false);
});

test("sim da repeticao nunca cobre caso que nao volta", async (t) => {
  if (pularSemSim(t)) return;
  const amb = ambiente();
  const pedido = pedidoDe(decisaoDoLimiar());
  await anotarSimDaRepeticao({ pedido, pergunta_id: amb.reg.abrir(pedido), anotar, deps: amb.deps });
  const consultar = (caso) => conferir(caso, { repo: amb.repo, especies: ESPECIES, lerEventos: amb.deps.lerEventos, origemFn: amb.deps.origemFn });
  // Caminho fora do repositório: o nome da espécie nem vai ao caso, e o sim da repetição não cobre.
  const fora = await conferirPeloSim({ ...BASE, caminhos: ["/etc/algo"], consentimentos: [], coordenadas: HARNESS, tituloDaEspecie: TITULO, conferirSim: consultar });
  assert.equal(fora.resultado, "pergunta");
  // Publicação: idem.
  const publica = await conferirPeloSim({ ...BASE, publicacao: true, consentimentos: [], coordenadas: HARNESS, tituloDaEspecie: TITULO, conferirSim: consultar });
  assert.equal(publica.resultado, "pergunta");
  // E o caso que não volta não leva o nome da repetição ao verbo.
  let visto = null;
  await conferirPeloSim({ ...BASE, publicacao: true, consentimentos: [], coordenadas: HARNESS, tituloDaEspecie: TITULO, conferirSim: async (caso) => ((visto = caso), { resultado: "pergunta", motivo: "x", sim: null }) });
  assert.equal(visto.nome_do_caso, null);
  assert.equal(visto.estrago, "nao_volta");
});

// ── a constante ─────────────────────────────────────────────────────────────

test("constante nova cita a medida de origem", () => {
  const fonte = readFileSync(path.resolve(import.meta.dirname, "../consentimento.mjs"), "utf8");
  const i = fonte.indexOf("export const LIMIAR_DA_REPETICAO");
  assert.ok(i > 0, "a constante existe");
  const comentario = fonte.slice(Math.max(0, i - 700), i);
  assert.match(comentario, /Origem:.*(\d{2}\/\d{2}\/\d{4})/, "o comentário da constante cita a fonte e a data");
  assert.match(comentario, /Muda quando:/);
  // No repositório do ciclo a nota da linha de base dá o mesmo valor.
  const nota = path.resolve(import.meta.dirname, "../../../../../../.agents/ciclo/vega/closed/VEGA-42-passe-que-conserta/notes/linha-de-base-T2.md");
  if (existsSync(nota)) {
    const bloco = readFileSync(nota, "utf8").split(/^### /m).find((b) => b.startsWith("Limiar de repetição do sim aprendido"));
    assert.ok(bloco, "a nota tem o bloco do limiar");
    assert.match(bloco, new RegExp(`Valor: \\*\\*${LIMIAR_DA_REPETICAO}\\*\\*`));
  }
});

// ── o corpo exportado ───────────────────────────────────────────────────────

test("o teste do sim da repeticao pula declarado no corpo exportado e roda no repositorio da fabrica", async () => {
  const corpo = pastaTemporaria("sim-da-repeticao-corpo-");
  assert.equal(await carregarSim(corpo), null, "sem o sim.mjs na raiz, não há módulo e a suíte pula");

  const fabrica = pastaTemporaria("sim-da-repeticao-fabrica-");
  mkdirSync(path.join(fabrica, ".claude/scripts/estado/lib"), { recursive: true });
  writeFileSync(path.join(fabrica, ".claude/scripts/estado/lib/sim.mjs"), "export const marca = 'fabrica';\n");
  assert.equal((await carregarSim(fabrica)).marca, "fabrica", "com o sim.mjs na raiz, o módulo é lido");

  // No repositório onde este teste roda: fábrica detectada (pasta do estado) exige o sim.mjs; o corpo exportado não o tem.
  // A detecção não olha o `sim.mjs`, e por isso a asserção deixa de ser tautológica.
  assert.equal(SIM !== null, FABRICA);
});
