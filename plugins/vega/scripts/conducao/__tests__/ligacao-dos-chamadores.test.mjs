/**
 * ligacao-dos-chamadores.test.mjs — o que T6, T8 e T9 entregaram tem chamador de produção no laço da
 * condução (VEGA-42 T25; AC-VEGA42-1, AC-VEGA42-2, AC-VEGA42-8; D-VEGA42-8, D-VEGA42-13).
 *
 * Três ligações: a decisão registrada da maestra (`comDecisaoDaMaestra`, no `proximo`), o conflito do `trazer`
 * (`decidirConflitoDoTrazer`: reabre a task ou pergunta; o conflito já respondido saiu com a T35) e a conta de consertos por espécie (`consertosDaFase`, do log
 * da condução, para o `proximo` e o `trazer`). Fixture sintética, sem dado de paciente; o repositório é um git
 * vazio, como em `aposentadoria.test.mjs`.
 *
 * Ponto 14 da T6 (a calibração de parada vale também quando a decisão vem do operador): medido, a decisão do
 * operador já entra no histórico (`calibracao.mjs:168-176`, toda parada respondida no registro de respostas
 * conta), e só o que o laço respondeu sozinho fica fora (`calibracao.mjs:160-161`, evento `aposentada` ou
 * pergunta de origem `aposentadoria`). O último teste do arquivo o prova; `calibracao.mjs` não muda.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { historicoDe } from "../calibracao.mjs";
import { ACAO_DO_CONSERTO, comDecisaoDaMaestra, consertosDaFase, eventosDeConserto, proximo } from "../conducao.mjs";
import { decidirConflitoDoTrazer } from "../git-conducao.mjs";
import * as pergunta from "../pergunta.mjs";
import { consertoDeProtocolo } from "../regras.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const CICLO = "TESTE-25-ligacao";
const MOTIVO = "conferencia-do-operador";
const REPO = (() => {
  const d = pastaTemporaria("ligacao-dos-chamadores-");
  execFileSync("git", ["init", "-q"], { cwd: d, stdio: "ignore" });
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@local", "-c", "core.hooksPath=/dev/null", "commit", "-q", "--allow-empty", "-m", "vazio"], { cwd: d, stdio: "ignore" });
  process.on("exit", () => rmSync(d, { recursive: true, force: true }));
  return d;
})();

const parada = (motivo = MOTIVO) =>
  pergunta.perguntar({ acao: "perguntar", nonce: "0123456789abcdef", ciclo: CICLO, head: "a".repeat(40), motivo, fase: "F1", task: "T1", tentativa: 1, opcoes: [{ id: "sim" }, { id: "nao" }] });
const plano = (t = {}) => ({ tasks: [{ id: "T1", outputs: ["src/t1.mjs"], publicacao: [], protegida: [], simProprio: null, estacao: "servidor", ...t }] });
const linha = (campos = {}) => ({
  origem: "maestra",
  fonte: "sessao:s1#e1/b1",
  ciclo: CICLO,
  item: "D5",
  titulo: MOTIVO,
  escolha: "a",
  confianca: "alta",
  maestra: { tipo: "ruling-citada", decisao: "letra", rulings: ['Ruling de Leo (D5): "a"'] },
  ...campos,
});
const evento = (acao, atributos, quando, chave) => ({ v: 1, linha: "evento", procedencia: "intencao", acao, objetos: [], atributos, chave, quando });
const CODIGO = { caminhosProtegidos: ["app/telas/**"], caminhosQuePerguntam: [] };
const noConflito = (extra = {}) => decidirConflitoDoTrazer({ arquivos: ["b.mjs", "a.mjs"], abortado: true, codigo: CODIGO, falhasDaTask: 0, ...extra });

test("o laco chama a decisao da maestra, o conflito respondido e a conta de consertos", () => {
  // 1. A decisão da maestra responde a parada pelo caminho da aposentadoria, só depois dos vetos.
  const a = comDecisaoDaMaestra(parada(), { repo: REPO, ciclo: CICLO, plano: plano(), decisoes: [linha()] });
  assert.equal(a.acao, "aposentada");
  assert.equal(a.por, "decisao-da-maestra");
  assert.equal(a.resposta, "a");
  assert.equal(a.opcao.id, "sim");
  assert.match(a.relato, /decisão da maestra/);
  const lazy = comDecisaoDaMaestra(parada(), { repo: REPO, ciclo: CICLO, plano: plano(), decisoes: () => [linha()] });
  assert.equal(lazy.acao, "aposentada", "a leitura pode ser preguiçosa: a função só roda depois dos vetos");
  const p = parada();
  assert.equal(comDecisaoDaMaestra(p, { repo: REPO, ciclo: CICLO, plano: plano({ publicacao: ["db push"] }), decisoes: () => assert.fail("publicação nunca lê a maestra") }), p);

  // 2. O conflito do trazer fora de caminho clínico reabre a task, dentro do teto de falhas.
  assert.equal(noConflito().reabre, true, "conflito fora de caminho clínico reabre");

  // 3. A conta de consertos sai do log da condução, por espécie, sem contar duas vezes a mesma chave.
  const t0 = "2026-12-19T10:00:00.000Z";
  const log = [
    evento("esperar", { motivo: "refazer-entrada", nonce: "n1" }, t0, "c1"),
    evento("esperar", { motivo: "refazer-entrada", nonce: "n1" }, t0, "c1"),
    evento("esperar", { motivo: "aguardando-conferencia", nonce: "n2" }, t0, "c2"),
    evento(ACAO_DO_CONSERTO, { motivo: "posse-alheia", vezes: 2 }, t0, "c3"),
    evento(ACAO_DO_CONSERTO, { motivo: "marcador-invalido", vezes: 1 }, t0, "c4"),
    evento("esperar", { motivo: "refazer-entrada", nonce: "n0" }, "2026-12-18T10:00:00.000Z", "c0"),
    evento("perguntar", { motivo: "refazer-entrada" }, t0, "c5"),
  ];
  const conta = consertosDaFase({ ciclo: CICLO, linhas: log, desde: "2026-12-19T00:00:00.000Z" });
  assert.deepEqual(conta, { "entrada-invalida": 1, "trazida-sem-conferencia": 1, "posse-alheia": 2, "marcador-invalido": 1 });
  assert.equal(consertoDeProtocolo({ especie: "entrada-invalida", contas: conta }).n, 2, "o próximo conserto é o segundo");

  // 4. O trazer deixa os eventos que alimentam a conta.
  const evs = eventosDeConserto({ acao: "trazida", ciclo: CICLO, task: "T1", tentativa: 1, nonce: "0123456789abcdef", consertoDeMarcador: { n: 1, teto: 3 }, consertoDePosse: { n: 2 } });
  assert.deepEqual(evs.map((e) => [e.acao, e.motivo, e.vezes]), [[ACAO_DO_CONSERTO, "marcador-invalido", 1], [ACAO_DO_CONSERTO, "posse-alheia", 2]]);
  assert.deepEqual(eventosDeConserto({ acao: "conflito-reabre", ciclo: CICLO, task: "T1", tentativa: 1 }), [], "o conflito reabre a task como falha: não conta como conserto");

  // 5. Os três têm chamador de produção: o laço (`proximo`, `trazer`, o `main` dos verbos) os chama, não só o teste.
  const fonte = (f) => readFileSync(path.join(AQUI, "..", f), "utf8");
  assert.match(fonte("conducao.mjs"), /comDecisaoDaMaestra\(comNiveis,/);
  assert.match(fonte("conducao.mjs"), /consertos: consertosDoVerbo\(resto, \{ repo, ciclo \}\)/);
  assert.match(fonte("git-conducao.mjs"), /decidirConflitoDoTrazer\(\{ arquivos, abortado: ab\.status === 0, codigo, falhasDaTask, naoMedido: cp\.conflitoNaoMedido === true \}\)/);
});

test("decisao da maestra de outra pergunta nao responde pela ligacao", () => {
  const p = parada();
  const com = (decisoes, planoDaTask) => comDecisaoDaMaestra(p, { repo: REPO, ciclo: CICLO, plano: planoDaTask ?? plano(), decisoes });
  assert.equal(com([linha({ titulo: "Outra pergunta" })]), p);
  assert.equal(com([linha({ ciclo: "OUTRO-1-ciclo" })]), p);
  assert.equal(com([linha({ maestra: { tipo: "propria", decisao: "letra", rulings: [] } })]), p);
  assert.equal(com([linha({ confianca: "baixa" })]), p);
  assert.equal(com([linha({ escolha: "c" })]), p, "letra que não é opção da parada segue parando");
  assert.equal(com([]), p);
  assert.equal(comDecisaoDaMaestra(p, { repo: REPO, ciclo: CICLO, plano: plano(), decisoes: null }), p, "sem leitura nenhuma, a parada segue");
});

test("conflito em caminho clinico segue perguntando pela ligacao", () => {
  assert.equal(noConflito({ arquivos: ["app/telas/a.tsx", "b.mjs"] }).reabre, false);
  assert.match(noConflito({ arquivos: ["app/telas/a.tsx", "b.mjs"] }).porque, /clínico/);
  assert.equal(noConflito({ arquivos: [] }).reabre, false);
  assert.equal(noConflito({ abortado: false }).reabre, false);
  // A parada de caminho clínico também veta a decisão da maestra (herda a calibração).
  const p = parada();
  assert.equal(comDecisaoDaMaestra(p, { repo: REPO, ciclo: CICLO, plano: plano({ outputs: ["app/telas/a.tsx"], protegida: ["app/telas/a.tsx"], simProprio: "caminho-clinico" }), decisoes: [linha()] }), p);
});

test("sem a conta da fase o conserto pergunta como antes", () => {
  assert.equal(consertoDeProtocolo({ especie: "entrada-invalida", contas: null }).conserta, false);
  // Log que não se lê ⇒ sem conta; arquivo de log ausente ⇒ conta zerada (nada foi consertado ainda).
  assert.equal(consertosDaFase({ ciclo: CICLO, linhas: [], desde: "nao-e-data" }), null);
  assert.deepEqual(consertosDaFase({ ciclo: CICLO, linhas: [] }), {});
  assert.equal(consertosDaFase({ ciclo: "ciclo/com/barra", pastaDoLog: AQUI }), null);
  // O `proximo` pelo ponto que a conta alimenta: a entrada que não se lê.
  const base = { repo: REPO, ciclo: CICLO, entradaErro: "--entrada: JSON ilegível" };
  assert.equal(proximo({ ...base, consertos: null }).acao, "perguntar");
  assert.equal(proximo({ ...base, consertos: null }).motivo, "entrada-invalida");
  const esperando = proximo({ ...base, consertos: {} });
  assert.equal(esperando.acao, "esperar");
  assert.equal(esperando.motivo, "refazer-entrada");
  assert.equal(proximo({ ...base, consertos: { "entrada-invalida": esperando.conserto.teto } }).acao, "perguntar");
});

test("a decisao do operador entra no historico da calibracao e a que o laco respondeu sozinho fica fora", () => {
  const t = (n) => `2026-12-19T10:0${n}:00.000Z`;
  const pergunta_ = (decisao, n) => evento("pergunta", { motivo: MOTIVO, decisao }, t(n), `p${n}`);
  const linhas = [
    pergunta_("d-0000000000000001", 1),
    pergunta_("d-0000000000000002", 2),
    pergunta_("d-0000000000000003", 3),
    evento("aposentada", { motivo: MOTIVO, decisao: "d-0000000000000002" }, t(4), "a1"),
  ];
  const respostas = ["d-0000000000000001", "d-0000000000000002", "d-0000000000000003"].map((decisao, i) => ({ decisao, resposta: "a", quando: t(i + 1) }));
  const h = historicoDe({ linhas, respostas, instrucoes: [], definemAParada: [] });
  // A do operador (1 e 3, no registro de respostas) entra; a que o laço respondeu (2, evento `aposentada`) fica fora.
  assert.deepEqual(h.porMotivo.get(MOTIVO).entradas.map((e) => e.decisao), ["d-0000000000000001", "d-0000000000000003"]);
});
