/**
 * medir-paradas.test.mjs — as paradas por task conduzida saem do registro, contra a linha de base
 * (VEGA-39 T24, AC-VEGA39-8). Registro e log de fixture, contagem conhecida: nenhuma biblioteca da
 * Sistoli, o leitor do registro chega por parâmetro.
 */
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { LINHA_DE_BASE, MOTIVOS_DE_JULGAMENTO, MOTIVOS_DE_PROTOCOLO, formatar, instante, medir, medirParadas, medirPorEspecie, motivosDoPonteiro, naturezaDe, parsear, percentil, principal, tituloNormalizado } from "../medir-paradas.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const CICLO = "TESTE-1-medida";

const abertura = (id, ponteiro, carimbo, extra = {}) => ({ evento: "abertura", pergunta_id: id, ciclo: CICLO, ponteiro, carimbo, itens: [{ numero: 1, opcoes: [{ letra: "a", texto: "x" }, { letra: "b", texto: "y" }] }], ...extra });
const comProEContra = { itens: [{ numero: 1, opcoes: [{ letra: "a", texto: "x", pro: "p", contra: "c" }, { letra: "b", texto: "y", pro: "p", contra: "c" }] }] };

const linhaDeTask = (task, quando) => ({ v: 1, linha: "evento", acao: "task-aberta", quando, objetos: [{ id: `ciclo:${CICLO}`, tipo: "ciclo" }, { id: `task:${CICLO}/${task}`, tipo: "task" }], atributos: {} });
const linhaDePergunta = (quando) => ({ v: 1, linha: "evento", acao: "pergunta", quando, objetos: [{ id: `ciclo:${CICLO}`, tipo: "ciclo" }], atributos: { motivo: "conflito", destinatario: "operador" } });

function pastaDeLog(linhas, ciclo = CICLO) {
  const dir = pastaTemporaria("medir-paradas-");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${ciclo}.jsonl`), linhas.map((l) => JSON.stringify(l)).join("\n") + "\n");
  return dir;
}

// 4 tasks no log, janela inteira; 5 paradas: 2 protocolo, 2 julgamento (1 com pró e contra), 1 desconhecida.
const ABERTURAS = [
  abertura("p1", "conducao:conflito:d-1", "2026-12-01T10:00:00.000Z"),
  abertura("p2", "conducao:marcador-invalido:d-2", "2026-12-02T10:00:00.000Z"),
  abertura("p3", "conducao:pergunta-da-filha:d-3", "2026-12-03T10:00:00.000Z", comProEContra),
  abertura("p4", "autorizar-ciclo:F2", "2026-12-04T10:00:00.000Z"),
  abertura("p5", "conducao:motivo-que-ninguem-conhece:d-5", "2026-12-05T10:00:00.000Z"),
  abertura("p6", null, "2026-12-05T11:00:00.000Z"), // pergunta comum: não é parada
  abertura("p7", "replano:abcdef12", "2026-12-05T12:00:00.000Z"), // ponteiro de outra coisa: não é parada
];
const LINHAS = [
  linhaDeTask("T1", "2026-12-01T09:00:00.000Z"),
  linhaDeTask("T2", "2026-12-02T09:00:00.000Z"),
  linhaDeTask("T3", "2026-12-03T09:00:00.000Z"),
  linhaDeTask("T3", "2026-12-03T09:30:00.000Z"), // a mesma task duas vezes conta uma
  linhaDeTask("T4", "2026-12-04T09:00:00.000Z"),
  linhaDePergunta("2026-12-01T10:00:00.000Z"),
];

test("fixture de contagem conhecida devolve o número", () => {
  const r = medirParadas({ aberturas: ABERTURAS, logs: [{ ciclo: CICLO, linhas: LINHAS }] });
  assert.equal(r.tasks_conduzidas, 4);
  assert.equal(r.paradas, 5);
  assert.deepEqual(r.por_natureza, { protocolo: 2, julgamento: 2, "nao-classificado": 1 });
  assert.equal(r.paradas_por_task, 5 / 4);
  assert.equal(r.protocolo_por_task, 2 / 4);
  assert.equal(r.julgamento_com_pro_e_contra, 1);
  assert.equal(r.julgamento_sem_pro_e_contra, 1);
  assert.equal(r.paradas_no_log, 1);
  assert.equal(r.contra_a_base, "acima");
  assert.equal(r.por_motivo.conflito, 1);
  assert.equal(r.por_motivo["autorizar-ciclo"], 1);
});

test("a janela é [desde, ate) em UTC e entra na saída", () => {
  const r = medirParadas({ aberturas: ABERTURAS, logs: [{ ciclo: CICLO, linhas: LINHAS }], desde: instante("2026-12-02", "x"), ate: instante("2026-12-04", "x") });
  assert.equal(r.tasks_conduzidas, 2); // T2 e T3
  assert.equal(r.paradas, 2); // p2 e p3; p4 é de 04/12 00:00 em diante... p4 às 10h fica fora
  assert.deepEqual(r.janela_utc, { desde: "2026-12-02T00:00:00.000Z", ate: "2026-12-04T00:00:00.000Z" });
});

test("abertura repetida da mesma pergunta conta uma", () => {
  const r = medirParadas({ aberturas: [...ABERTURAS, ABERTURAS[0]], logs: [{ ciclo: CICLO, linhas: LINHAS }] });
  assert.equal(r.paradas, 5);
});

test("registro vazio sai erro, nunca zero", () => {
  assert.throws(() => medirParadas({ aberturas: [], logs: [{ ciclo: CICLO, linhas: LINHAS }] }), /sem nenhuma abertura/);
});

test("janela sem task conduzida sai erro, nunca zero por task", () => {
  assert.throws(() => medirParadas({ aberturas: ABERTURAS, logs: [{ ciclo: CICLO, linhas: LINHAS }], desde: instante("2027-01-01", "x") }), /nenhuma task conduzida/);
});

test("medir lê o registro por ciclo; sem_registro e leitura que falha saem erro", async () => {
  const pasta = pastaDeLog(LINHAS);
  const pedidos = [];
  const r = await medir({ pasta, lerEventos: async (c) => (pedidos.push(c), { eventos: ABERTURAS }) });
  assert.deepEqual(pedidos, [CICLO]);
  assert.equal(r.paradas, 5);
  await assert.rejects(medir({ pasta, lerEventos: async () => ({ eventos: [], sem_registro: true, motivo: "fora do ar" }) }), /fora do ar/);
  await assert.rejects(
    medir({
      pasta,
      lerEventos: async () => {
        throw new Error("verbo caiu");
      },
    }),
    /ilegível.*verbo caiu/,
  );
  await assert.rejects(medir({ pasta, lerEventos: async () => ({ eventos: [] }) }), /sem nenhuma abertura/);
});

test("pasta de log ausente ou sem ciclo sai erro", async () => {
  await assert.rejects(medir({ pasta: "/nao/existe/mesmo", lerEventos: async () => ({ eventos: ABERTURAS }) }), /ausente/);
  const vazia = pastaTemporaria("medir-paradas-vazia-");
  await assert.rejects(medir({ pasta: vazia, lerEventos: async () => ({ eventos: ABERTURAS }) }), /nenhum ciclo/);
});

test("motivos do ponteiro e natureza", () => {
  assert.deepEqual(motivosDoPonteiro("conducao:conflito:d-1"), ["conflito"]);
  assert.deepEqual(motivosDoPonteiro("conducao:conflito.sem-saida:d-1"), ["conflito", "sem-saida"]);
  assert.deepEqual(motivosDoPonteiro("autorizar-ciclo:F3"), ["autorizar-ciclo"]);
  assert.equal(motivosDoPonteiro("replano:abcdef12"), null);
  assert.equal(motivosDoPonteiro(null), null);
  assert.equal(naturezaDe(["conflito", "pergunta-da-filha"]), "protocolo"); // basta um de protocolo
  assert.equal(naturezaDe(["plano-mudou", "task-sensivel"]), "julgamento");
  assert.equal(naturezaDe(["plano-mudou", "desconhecido"]), "nao-classificado");
  assert.equal(MOTIVOS_DE_JULGAMENTO.filter((m) => MOTIVOS_DE_PROTOCOLO.includes(m)).length, 0, "motivo em dois lados");
});

test("a linha de base são 29 paradas em 567 tasks", () => {
  assert.equal(LINHA_DE_BASE.paradas, 29);
  assert.equal(LINHA_DE_BASE.tasks, 567);
});

test("parsear e principal: uso, saída de texto e JSON, erro com exit 1", async () => {
  assert.ok(parsear(["--desde"]).erro);
  assert.ok(parsear(["--x"]).erro);
  assert.deepEqual(parsear(["--ciclo", "a", "--ciclo", "b"]).opcoes.ciclos, ["a", "b"]);
  const pasta = pastaDeLog(LINHAS);
  const saida = () => {
    const b = { t: "", write(x) { this.t += x; } };
    return b;
  };
  const so = saida();
  const se = saida();
  const lerEventos = async () => ({ eventos: ABERTURAS });
  assert.equal(await principal(["--pasta", pasta, "--ciclo", CICLO, "--json"], { stdout: so, stderr: se, lerEventos }), 0);
  assert.equal(JSON.parse(so.t).paradas, 5);
  const so2 = saida();
  assert.equal(await principal(["--pasta", pasta], { stdout: so2, stderr: se, lerEventos }), 0);
  assert.match(so2.t, /protocolo_por_task: 0\.5000 \(base 0\.0511/);
  assert.match(formatar(JSON.parse(so.t)), /tasks_conduzidas: 4/);
  assert.equal(await principal(["--pasta", pasta], { stdout: saida(), stderr: se, lerEventos: async () => ({ eventos: [] }) }), 1);
  assert.match(se.t, /sem nenhuma abertura/);
  assert.equal(await principal(["--nada"], { stdout: saida(), stderr: se }), 2);
  assert.equal(await principal(["--desde", "ontem", "--pasta", pasta], { stdout: saida(), stderr: se, lerEventos }), 1);
});

test("registro truncado do ciclo sai erro e nunca conta menos", async () => {
  const pasta = pastaDeLog(LINHAS);
  await assert.rejects(medir({ pasta, lerEventos: async () => ({ eventos: ABERTURAS, truncado: true }) }), /truncado/);
  // sem a marca, a mesma leitura mede normalmente
  assert.equal((await medir({ pasta, lerEventos: async () => ({ eventos: ABERTURAS, truncado: false }) })).paradas, 5);
});

test("lido sem eventos em formato de lista sai erro", async () => {
  const pasta = pastaDeLog(LINHAS);
  await assert.rejects(medir({ pasta, lerEventos: async () => ({}) }), /sem lista de eventos/);
  await assert.rejects(medir({ pasta, lerEventos: async () => ({ eventos: null }) }), /sem lista de eventos/);
  await assert.rejects(medir({ pasta, lerEventos: async () => ({ eventos: { a: 1 } }) }), /sem lista de eventos/);
});

const aberta = (id, titulo, carimbo, extra = {}) => ({ evento: "abertura", pergunta_id: id, ciclo: CICLO, ponteiro: "conducao:pergunta-da-filha:x", carimbo, titulo, has_patient_data: false, itens: [{ numero: 1, opcoes: [{ letra: "a" }, { letra: "b" }], recomendada: "a" }], ...extra });
const resposta = (id, carimbo, escolha, extra = {}) => ({ evento: "resposta", pergunta_id: id, ciclo: CICLO, carimbo, escolha, alternativa_livre: null, ...extra });

test("por especie devolve a taxa da recomendada seguida", () => {
  const eventos = [
    aberta("q1", "Aplicar o sim D12?", "2026-12-01T10:00:00.000Z"),
    resposta("q1", "2026-12-01T10:05:00.000Z", "a"),
    aberta("q2", "Aplicar o sim D40?", "2026-12-02T10:00:00.000Z"), // mesma espécie: número normalizado
    resposta("q2", "2026-12-02T11:00:00.000Z", "b"),
    aberta("q3", "Aplicar o sim D41?", "2026-12-03T10:00:00.000Z"),
    resposta("q3", "2026-12-03T10:20:00.000Z", "a"),
    aberta("q4", "Outra espécie", "2026-12-04T10:00:00.000Z", { ponteiro: null }),
    resposta("q4", "2026-12-04T10:10:00.000Z", "a"),
    aberta("q5", "Com paciente", "2026-12-04T10:00:00.000Z", { has_patient_data: true }),
    aberta("q6", "Dois itens", "2026-12-04T10:00:00.000Z", { itens: [{ numero: 1, recomendada: "a" }, { numero: 2, recomendada: "a" }] }),
    resposta("q6", "2026-12-04T10:30:00.000Z", "a"),
  ];
  const r = medirPorEspecie({ eventos });
  assert.equal(r.fora_por_dado_de_paciente, 1);
  const filha = r.especies.find((e) => e.tipo === "conducao");
  assert.equal(filha.item_unico_com_recomendada, 3);
  assert.equal(filha.recomendada_seguida, 2);
  assert.equal(filha.taxa_recomendada_seguida, 2 / 3);
  assert.equal(r.especies.filter((e) => e.tipo === "conducao" && e.perguntas === 3).length, 1);
  assert.equal(r.total.item_unico_com_recomendada, 4);
  assert.equal(r.total.recomendada_seguida, 3);
  assert.doesNotMatch(JSON.stringify(r), /Aplicar|Outra espécie/, "texto de pergunta nunca sai");
});

test("por especie separa o tempo em lote do avulso e conta os avisos", () => {
  const eventos = [
    aberta("a", "t1", "2026-12-01T10:00:00.000Z"),
    resposta("a", "2026-12-01T12:00:10.000Z", "a"),
    aberta("b", "t2", "2026-12-01T10:30:00.000Z"),
    resposta("b", "2026-12-01T12:00:40.000Z", "a"), // mesmo minuto de `a`: lote
    aberta("c", "t3", "2026-12-02T10:00:00.000Z"),
    resposta("c", "2026-12-02T10:10:00.000Z", "a"), // avulsa
  ];
  const aviso = (quando, vezes) => ({ v: 1, linha: "evento", acao: "aviso-da-vigia", quando, atributos: { estado: "pergunta", vezes, dia: quando.slice(0, 10) }, objetos: [] });
  const r = medirPorEspecie({ eventos, logs: [{ ciclo: CICLO, linhas: [aviso("2026-12-01T10:00:00.000Z", 1), aviso("2026-12-01T14:00:00.000Z", 2), aviso("2026-12-02T10:00:00.000Z", 1)] }] });
  assert.equal(r.tempo_de_resposta_min.em_lote.n, 2);
  assert.equal(r.tempo_de_resposta_min.avulsas.n, 1);
  assert.equal(r.tempo_de_resposta_min.avulsas.p50, 10);
  assert.equal(r.avisos.total, 3);
  assert.equal(r.avisos.lembretes, 1);
  assert.equal(r.avisos.por_ciclo_e_dia.max, 2);
});

test("percentil e título normalizado", () => {
  assert.equal(percentil([], 0.5), null);
  assert.equal(percentil([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9), 9);
  assert.equal(tituloNormalizado("Aplicar o Sim D12 — é?"), tituloNormalizado("aplicar o sim D40 — e?"));
});

test("--por-especie entra no parsear e no principal", async () => {
  assert.equal(parsear(["--por-especie"]).opcoes.porEspecie, true);
  const pasta = pastaDeLog(LINHAS);
  const out = { t: "", write(x) { this.t += x; } };
  const lerEventos = async () => ({ eventos: [...ABERTURAS, aberta("q1", "x", "2026-12-01T10:00:00.000Z"), resposta("q1", "2026-12-01T10:05:00.000Z", "a")] });
  assert.equal(await principal(["--pasta", pasta, "--ciclo", CICLO, "--por-especie", "--json"], { stdout: out, stderr: out, lerEventos }), 0);
  assert.ok(JSON.parse(out.t).por_especie.especies.length >= 1);
});

const NOTA_DA_LINHA_DE_BASE = ".agents/ciclo/vega/closed/VEGA-42-passe-que-conserta/notes/linha-de-base-T2.md";

// Corpo exportado = repositório sem `.agents/ciclo/`: a nota é do repositório do ciclo e não viaja.
// Com `.agents/ciclo/` e sem a nota, a ausência é falha, nunca pulo.
function situacaoDaNota(raiz) {
  if (!existsSync(path.join(raiz, ".agents/ciclo"))) return "pula";
  return existsSync(path.join(raiz, NOTA_DA_LINHA_DE_BASE)) ? "existe" : "falta";
}

test("o teste da constante pula declarado no corpo exportado e reprova sem a nota no repositório do ciclo", () => {
  const exportado = pastaTemporaria("medir-paradas-exportado-");
  mkdirSync(exportado, { recursive: true });
  assert.equal(situacaoDaNota(exportado), "pula");
  const ciclo = pastaTemporaria("medir-paradas-ciclo-");
  mkdirSync(path.join(ciclo, ".agents/ciclo"), { recursive: true });
  assert.equal(situacaoDaNota(ciclo), "falta");
  mkdirSync(path.dirname(path.join(ciclo, NOTA_DA_LINHA_DE_BASE)), { recursive: true });
  writeFileSync(path.join(ciclo, NOTA_DA_LINHA_DE_BASE), "x");
  assert.equal(situacaoDaNota(ciclo), "existe");
});

test("constante nova cita a medida de origem", (t) => {
  const raiz = path.resolve(import.meta.dirname, "../../../../../..");
  if (situacaoDaNota(raiz) === "pula") {
    t.skip("corpo exportado: a nota da linha de base é do repositório do ciclo");
    return;
  }
  const nota = path.join(raiz, NOTA_DA_LINHA_DE_BASE);
  assert.ok(existsSync(nota), "a nota da linha de base existe");
  const texto = readFileSync(nota, "utf8");
  const blocos = texto.split(/^### /m).slice(1);
  assert.ok(blocos.length >= 5, "um bloco por valor");
  for (const b of blocos) {
    assert.match(b, /Origem:.*(\d{2}\/\d{2}\/\d{4}|\d{4}-\d{2}-\d{2})/, `bloco sem Origem e data: ${b.split("\n")[0]}`);
    assert.match(b, /Regra:/, `bloco sem a regra do percentil: ${b.split("\n")[0]}`);
  }
});

// Os testes acima injetam a leitura e não passam pelos imports do registro: este roda o arquivo como
// processo, pelo caminho que o passe usa, contra um projeto de mentira.
function projetoDeMentira(aberturas) {
  const raiz = pastaTemporaria("medir-paradas-projeto-");
  mkdirSync(path.join(raiz, ".vega"), { recursive: true });
  const exemplo = JSON.parse(readFileSync(path.join(import.meta.dirname, "../../../exemplo/.vega/declaracao.json"), "utf8"));
  exemplo.conducao.codigo = "mentira.mjs";
  writeFileSync(path.join(raiz, ".vega", "declaracao.json"), JSON.stringify(exemplo));
  const modulo = (rel) => JSON.stringify(pathToFileURL(path.join(import.meta.dirname, rel)).href);
  writeFileSync(
    path.join(raiz, ".vega", "mentira.mjs"),
    [
      `export { default } from ${modulo("../adaptadores/superpowers.mjs")};`,
      `import { pecasDuble } from ${modulo("../../pergunta/__tests__/dubles.mjs")};`,
      `export function pecasDaPergunta() {`,
      `  return { ...pecasDuble().pecas, lerEventosDoGit: () => ({ eventos: ${JSON.stringify(aberturas)}, descartadas: [] }) };`,
      `}`,
    ].join("\n"),
  );
  return raiz;
}

test("o medidor rodado como comando termina e mede", () => {
  const comando = path.join(import.meta.dirname, "../medir-paradas.mjs");
  const r = spawnSync(process.execPath, [comando, "--repo", projetoDeMentira(ABERTURAS), "--pasta", pastaDeLog(LINHAS), "--json"], { encoding: "utf8", timeout: 60_000 });
  assert.equal(r.status, 0, r.stderr);
  const medida = JSON.parse(r.stdout);
  assert.equal(medida.tasks_conduzidas, 4);
  assert.equal(medida.paradas, 5);
});
