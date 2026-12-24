/**
 * niveis.test.mjs — a condução em 2 ou 3 níveis (hotfix vega-conducao-niveis).
 *
 * Nível 1, puro: a conta da cadeia de sessões (o `lineage` do `get_session`), a
 * recomendação da pergunta dos níveis, o `criar-condutora` que vira
 * `pedir-herdeira` em 3 níveis (o da passagem e o `criar` do `fechar-ciclo`), o
 * teto da linhagem em 2 níveis, e a decisão da maestra (criar, passar a si mesma,
 * última maestra, teto).
 *
 * Nível 2, git de verdade numa pasta temporária (origin bare, hooks desligados,
 * leitor da posse trocado por `sem-posse`): a marca `niveis` e a leitura dela, a
 * pergunta dos níveis antes de começar, e o pedido de herdeira ida e volta pelo
 * origin, idempotente no mesmo nonce.
 */
import { tickerDoCiclo } from "../ticker.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { BOTOES } from "../botoes.mjs";
import { escolhaDaHerdeira, lerNiveis, maestra, nonce, proximo, textoDaHerdeira } from "../conducao.mjs";
import { gravarAtendido, gravarPedido, lerAtendido, lerCompactou, lerPedido, lerRegistroDaMaestra, marcarCompactou, registrarNiveis, trocarLeitorDaPosse } from "../git-conducao.mjs";
import { lerMarcas, niveisDasMarcas } from "../marcas.mjs";
import {
  comNiveis,
  condutorasEmDoisNiveis,
  decidirMaestra,
  maestrasEmTresNiveis,
  parDeInteiros,
  opcoesDaHerdeira,
  PONTEIRO_DA_HERDEIRA,
} from "../niveis.mjs";
import { foiConstruida, perguntar } from "../pergunta.mjs";
import { regraPassagem } from "../regras.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const CICLO = "TESTE-90-niveis";
const RAMO = "ciclo-teste";
const HEAD = "h".repeat(40);
const RAIZ = "/plugin";

// ── nível 1: a conta da cadeia ───────────────────────────────────────────────

test("a cadeia: 2 níveis gasta um elo por passagem, 3 níveis só por passagem de maestra", () => {
  // Limite 8 medido em 20/11/2026. Sessão do operador em 0.
  assert.equal(condutorasEmDoisNiveis({ depth: 0, limit: 8 }), 8);
  // A condutora da maestra-mãe nasce em 1: a mesma conta de 2 níveis a partir de 1.
  assert.equal(condutorasEmDoisNiveis({ depth: 1, limit: 8 }), 7);
  assert.equal(condutorasEmDoisNiveis({ depth: 0, limit: 8, propria: false }), 7);
  // Maestra em m serve se a operária couber: m+2 ≤ 8 ⇒ m ∈ 0..6, 7 maestras, 6 passagens.
  assert.equal(maestrasEmTresNiveis({ depth: 0, limit: 8 }), 7);
  assert.equal(maestrasEmTresNiveis({ depth: 6, limit: 8 }), 1);
  assert.equal(maestrasEmTresNiveis({ depth: 7, limit: 8 }), 0);
  assert.deepEqual(parDeInteiros("1/8"), [1, 8]);
  assert.equal(parDeInteiros("1/x"), null);
});


// ── nível 1: o criar-condutora em 3 níveis e em 2 ───────────────────────────

const PLANO = { fases: [{ id: "F1", modelo: "opus", tasks: [] }, { id: "F2", modelo: "sonnet", tasks: [] }] };
const MARCA = Object.freeze({ tipo: "passagem", sha: "a".repeat(40), fase: "F1", epoca: "1", lock: "lock", ramo: RAMO, nota: "n.md" });

function criarDaPassagem(entrada = {}) {
  const fabrica = (tipo, alvo, tentativa, campos) => ({ acao: tipo, nonce: nonce(CICLO, alvo, tentativa, MARCA.sha), ciclo: CICLO, head: MARCA.sha, ...campos });
  return regraPassagem({
    ciclo: CICLO,
    acao: fabrica,
    nonce,
    plano: PLANO,
    encerradas: new Set(["F1"]),
    entrada,
    temCi: true,
    agora: 0,
    epoch: (v) => v,
    estadoDaFilha: (e) => e,
    prazoConfirmacaoMin: BOTOES.prazoConfirmacaoPassagemMin,
    textoDaHerdeira,
    passagem: { aberta: MARCA, ultima: MARCA, posse: { estado: "dona", epoca: 1 }, anexado: false, falhas: new Map(), noMeio: new Map(), confirmadas: new Set() },
  });
}

test("3 níveis: o criar-condutora da passagem vira pedir-herdeira com o mesmo nonce", () => {
  const entrada = { sessaoMaestra: "session_condutora", maestra: "session_maestra" };
  const criar = criarDaPassagem(entrada);
  assert.equal(criar.acao, "criar-condutora");
  const pedir = comNiveis(criar, { niveis: 3, entrada, perguntar });
  assert.equal(pedir.acao, "pedir-herdeira");
  // O trazer-ramo da herdeira confere este nonce: ele não muda.
  assert.equal(pedir.nonce, criar.nonce);
  assert.equal(pedir.trazer.nonce, criar.trazer.nonce);
  assert.deepEqual([pedir.tipo, pedir.maestra, pedir.de, pedir.fase], ["herdeira", "session_maestra", "session_condutora", "F2"]);
  assert.equal(pedir.mensagem, `PASSAR F2 ${criar.nonce}`);
  assert.match(pedir.comando, new RegExp(`^pedir-herdeira --nonce ${criar.nonce} --entrada`));
  // 2 níveis: passa como veio.
  assert.deepEqual(comNiveis(criar, { niveis: 2, entrada, perguntar }), criar);
});

test("3 níveis sem a maestra na entrada: a pergunta maestra-ausente, sem pedido", () => {
  const criar = criarDaPassagem({ sessaoMaestra: "session_condutora" });
  const p = comNiveis(criar, { niveis: 3, entrada: { sessaoMaestra: "session_condutora" }, perguntar });
  assert.equal(p.acao, "perguntar");
  assert.equal(p.motivo, "maestra-ausente");
});

test("3 níveis: o criar do fechar-ciclo vira pedido de fechamento", () => {
  const fechar = {
    acao: "fechar-ciclo",
    nonce: "1".repeat(16),
    ciclo: CICLO,
    head: HEAD,
    fase: "ciclo",
    criar: { acao: "criar-condutora", nonce: "2".repeat(16), ciclo: CICLO, head: HEAD, fase: "fechamento", nome: `${CICLO} · fechamento`, modelo: null, sessaoLimpa: true, texto: "x" },
  };
  const r = comNiveis(fechar, { niveis: 3, entrada: { maestra: "session_maestra" }, perguntar });
  assert.equal(r.acao, "fechar-ciclo");
  assert.equal(r.criar.acao, "pedir-herdeira");
  assert.equal(r.criar.tipo, "fechamento");
  assert.equal(r.criar.mensagem, `PASSAR fechamento ${"2".repeat(16)}`);
});

test("2 níveis com a linhagem: a herdeira que não abriria operária vira teto-de-linhagem", () => {
  const criar = criarDaPassagem({});
  const ok = comNiveis(criar, { niveis: 2, entrada: { linhagem: { depth: 5, limit: 8 } }, perguntar });
  assert.equal(ok.acao, "criar-condutora");
  assert.deepEqual([ok.linhagem.herdeiraEm, ok.linhagem.passagensDepois], [6, 1]);
  const ultima = comNiveis(criar, { niveis: 2, entrada: { linhagem: { depth: 6, limit: 8 } }, perguntar });
  assert.equal(ultima.acao, "criar-condutora");
  assert.equal(ultima.linhagem.passagensDepois, 0);
  const teto = comNiveis(criar, { niveis: 2, entrada: { linhagem: { depth: 7, limit: 8 } }, perguntar });
  assert.equal(teto.acao, "perguntar");
  assert.equal(teto.motivo, "teto-de-linhagem");
});

// ── nível 1: a maestra ───────────────────────────────────────────────────────

const PEDIDO = { tipo: "herdeira", fase: "F2", nome: `${CICLO} · F2`, modelo: "sonnet", texto: "Conduzir…", de: "session_condutora" };
const maestraCom = (extra) => decidirMaestra({ ciclo: CICLO, sessao: "session_maestra", criar: PEDIDO, nonce: "3".repeat(16), raiz: RAIZ, perguntar: (o) => perguntar({ head: HEAD, ...o }), ...extra });

test("maestra: cria a condutora pedida e responde à pedinte", () => {
  const r = maestraCom({ linhagem: { depth: 0, limit: 8 }, contexto: { usados: 100_000, max: 1_000_000 } });
  assert.equal(r.acao, "criar-condutora");
  assert.deepEqual([r.nome, r.modelo, r.fase], [PEDIDO.nome, "sonnet", "F2"]);
  assert.deepEqual(r.responder, { para: "session_condutora", mensagem: `HERDEIRA <sessão criada> ${"3".repeat(16)} session_maestra` });
  assert.equal(r.atender, `maestra-atendeu --ciclo ${CICLO} --nonce ${"3".repeat(16)} --sessao-criada <sessão criada>`);
  assert.match(r.texto, /a maestra deste ciclo é session_maestra/);
  assert.deepEqual([r.linhagem.condutoraEm, r.linhagem.operariaEm, r.linhagem.passagensDeMaestraRestantes], [1, 2, 6]);
});

test("maestra: passada do corte com cadeia livre, pergunta a herdeira ao operador; com o sim, passa o comando (D13a)", () => {
  const corte = { linhagem: { depth: 2, limit: 8 }, contexto: { usados: 400_000, max: 1_000_000 }, ordinal: 3, registro: [{ sessao: "session_c1", fase: "F1" }] };
  const p = maestraCom(corte);
  assert.equal(p.acao, "perguntar");
  assert.equal(p.motivo, "herdeira-da-maestra");
  assert.deepEqual(p.opcoes.map((o) => o.id), ["a", "b", "c", "d", "e"]);
  // Compactar e limpar vêm antes da herdeira (ruling do operador, 10/12/2026), e compactar é a recomendada.
  assert.match(p.opcoes[0].texto, /\/compact/);
  assert.match(p.opcoes[1].texto, /\/clear/);
  assert.match(p.opcoes[2].texto, /maestra 4 /);
  assert.equal(p.recomendada, "a");
  assert.match(p.recomendacao, /conserva o id/);
  assert.equal(maestraCom({ ...corte, herdeira: { pergunta: "p-0000000000000001", escolha: null, aviso: "registro fora" } }).motivo, "herdeira-da-maestra");
  const nao = maestraCom({ ...corte, herdeira: { pergunta: "p-0000000000000001", escolha: "nao" } });
  assert.equal(nao.acao, "criar-condutora");
  assert.match(nao.aviso, /disse não/);
  const sempre = maestraCom({ ...corte, herdeira: { pergunta: "p-00000000000000aa", escolha: "sempre" } });
  assert.match(sempre.texto, /--herdeira p-00000000000000aa/);
  const r = maestraCom({ ...corte, herdeira: { pergunta: "p-0000000000000001", escolha: "sim" } });
  assert.doesNotMatch(r.texto, /--herdeira/);
  assert.equal(r.acao, "passar-maestra");
  assert.equal(r.nome, `${tickerDoCiclo(CICLO)} · maestra · h4`);
  assert.match(r.texto, new RegExp(`--ordinal 4 --nonce ${"3".repeat(16)} --anterior session_maestra`));
  assert.match(r.texto, /archive_session da maestra anterior session_maestra/);
  assert.match(r.texto, /session_c1/);
});

test("maestra: passada do corte sem lugar para outra maestra, segue como a última", () => {
  const r = maestraCom({ linhagem: { depth: 6, limit: 8 }, contexto: { usados: 450_000, max: 1_000_000 } });
  assert.equal(r.acao, "criar-condutora");
  assert.equal(r.ultimaMaestra, true);
  assert.match(r.aviso, /não comporta outra maestra/);
  // A última maestra não tem herdeira: o aviso oferece compactar ou limpar, com a retomada.
  assert.match(r.aviso, /\/compact/);
  assert.match(r.retomada, /maestra-retomar --ciclo TESTE-90-niveis/);
});

test("maestra: compactar ou limpar cria a condutora pedida e entrega a retomada; a mesma resposta não compacta duas vezes", () => {
  const corte = { linhagem: { depth: 2, limit: 8 }, contexto: { usados: 410_000, max: 1_000_000 }, ordinal: 3 };
  const c = maestraCom({ ...corte, herdeira: { pergunta: "p-00000000000000c1", escolha: "compactar" } });
  assert.equal(c.acao, "criar-condutora");
  assert.equal(c.responder.para, "session_condutora");
  assert.equal(c.compactar.comando, "/compact");
  assert.match(c.compactar.retomada, /a mesma sessão session_maestra depois do \/compact/);
  assert.match(c.compactar.retomada, /maestra-retomar --ciclo TESTE-90-niveis/);
  assert.match(c.compactar.retomada, /comando\.mjs ler --abertas/);
  assert.match(c.compactar.retomada, /--ordinal 3 --compactou/);
  assert.match(c.compactar.retomada, /não se inscrever de novo/);
  const l = maestraCom({ ...corte, herdeira: { pergunta: "p-00000000000000c2", escolha: "limpar" } });
  assert.equal(l.compactar.comando, "/clear");
  // A pergunta já usada (gasta, a marca no origin) não compacta de novo: pergunta outra vez.
  const de_novo = maestraCom({ ...corte, compactou: true, gasta: true, herdeira: { pergunta: "p-00000000000000c1", escolha: "compactar" } });
  assert.equal(de_novo.motivo, "herdeira-da-maestra");
  // Uma pergunta nova respondida (a) depois de uma compactação compacta de novo: a opção não morre.
  assert.equal(maestraCom({ ...corte, compactou: true, herdeira: { pergunta: "p-00000000000000c4", escolha: "compactar" } }).compactar.comando, "/compact");
  // Abaixo do corte, a resposta de compactar não pede comando nenhum.
  assert.equal(maestraCom({ ...corte, contexto: { usados: 100_000, max: 1_000_000 }, herdeira: { escolha: "compactar" } }).compactar, undefined);
});

test("maestra: já compactada neste ciclo, ou no teto da janela, a recomendação passa à herdeira", () => {
  const corte = { linhagem: { depth: 2, limit: 8 }, contexto: { usados: 410_000, max: 1_000_000 }, ordinal: 3 };
  const ja = maestraCom({ ...corte, compactou: true });
  assert.equal(ja.recomendada, "c");
  assert.match(ja.recomendacao, /já compactou/);
  const teto = maestraCom({ ...corte, contexto: { usados: 500_000, max: 1_000_000 } });
  assert.equal(teto.recomendada, "c");
  assert.match(teto.recomendacao, /teto/);
  // A herdeira segue escolhível depois de compactar: sim passa o comando.
  assert.equal(maestraCom({ ...corte, compactou: true, herdeira: { pergunta: "p-00000000000000c3", escolha: "sim" } }).acao, "passar-maestra");
});

test("maestra: no teto da cadeia, e sem linhagem, pergunta", () => {
  assert.equal(maestraCom({ linhagem: { depth: 7, limit: 8 }, contexto: { usados: 1, max: 10 } }).motivo, "teto-de-linhagem");
  assert.equal(maestraCom({ linhagem: null, contexto: null }).motivo, "linhagem-ausente");
});

test("maestra: a primeira condutora nunca dispara a passagem da maestra", () => {
  const r = decidirMaestra({ ciclo: CICLO, sessao: "s", criar: { ...PEDIDO, primeira: true, tipo: "primeira", de: undefined }, nonce: "4".repeat(16), linhagem: { depth: 0, limit: 8 }, contexto: { usados: 900, max: 1000 }, raiz: RAIZ, perguntar });
  assert.equal(r.acao, "criar-condutora");
  assert.equal(r.responder, null);
});

// ── nível 2: git ─────────────────────────────────────────────────────────────

function task(id, fase) {
  return [
    `#### ${id} — tarefa ${id}`,
    "",
    `- **Objetivo:** tarefa ${id}`,
    "- **satisfies:** [AC-TESTE90-1]",
    "- **Inputs:** `README.md`",
    `- **Outputs:** \`src/${id.toLowerCase()}.mjs\` (create)`,
    "- **Estação:** servidor",
    "- **Independente:** sim",
    "- **Steps:** faz",
    `- **Verificação:** \`echo verificacao-${id}\`.`,
    "- **Esperado:** exit 0.",
    "- **Falha-se:** exit 1.",
    `- **Commit:** \`${CICLO}-${fase}/${id} — tarefa ${id}\``,
    "",
  ].join("\n");
}

const CANONICO = [
  "---",
  `cycle: ${CICLO}`,
  "opened: 2026-11-20",
  "---",
  "",
  "## 3. Tasks",
  "",
  "### F1 — fase um (**Modelo:** opus)",
  "",
  task("T1", "F1"),
  "### F2 — fase dois (**Modelo:** sonnet)",
  "",
  task("T2", "F2"),
  "## 4. Pronto",
  "",
].join("\n");

function novoRepo(t) {
  const dir = pastaTemporaria("niveis-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const origin = path.join(dir, "origin.git");
  const repo = path.join(dir, "arvore");
  const g = (cwd, ...a) => execFileSync("git", ["-C", cwd, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  execFileSync("git", ["init", "-q", "--bare", origin]);
  execFileSync("git", ["init", "-q", "-b", RAMO, repo]);
  for (const [k, v] of [["core.hooksPath", "/dev/null"], ["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"]]) g(repo, "config", k, v);
  g(repo, "remote", "add", "origin", origin);
  const caminho = path.join(repo, `.agents/ciclo/teste/${CICLO}`);
  mkdirSync(caminho, { recursive: true });
  writeFileSync(path.join(caminho, "canonico.md"), CANONICO);
  g(repo, "add", "-A");
  g(repo, "commit", "-q", "-m", "base");
  g(repo, "push", "-q", "origin", RAMO);
  const antes = trocarLeitorDaPosse(() => ({ estado: "sem-posse" }));
  t.after(() => trocarLeitorDaPosse(antes));
  return { repo, g: (...a) => g(repo, ...a) };
}

test("a marca niveis: sem ela e sem autorização, 3 (padrão, D10c do L4); gravada, vale a última", (t) => {
  const { repo } = novoRepo(t);
  assert.deepEqual(niveisDasMarcas(lerMarcas(repo)), { niveis: 3, origem: "padrao", sha: null });
  const r = registrarNiveis({ repo, ciclo: CICLO, niveis: 3, sim: "três níveis, ciclo longo" });
  assert.equal(r.niveis, 3);
  assert.deepEqual([niveisDasMarcas(lerMarcas(repo)).niveis, niveisDasMarcas(lerMarcas(repo)).origem], [3, "marca"]);
  registrarNiveis({ repo, ciclo: CICLO, niveis: 2, sim: "volta a dois" });
  assert.equal(niveisDasMarcas(lerMarcas(repo)).niveis, 2);
  assert.throws(() => registrarNiveis({ repo, ciclo: CICLO, niveis: 4, sim: "x" }), /2 ou 3/);
  assert.throws(() => registrarNiveis({ repo, ciclo: CICLO, niveis: 3, sim: "  " }), /--sim/);
});

test("ciclo já autorizado sem a marca roda em 2 níveis (legado), sem perguntar", () => {
  assert.deepEqual(niveisDasMarcas([{ tipo: "autorizada", sha: "x", fase: "F1" }]), { niveis: 2, origem: "legado", sha: null });
});

test("lerNiveis: nunca pergunta; sem marca, 3 (padrão); a marca antiga ainda vale", (t) => {
  const { repo } = novoRepo(t);
  assert.deepEqual(lerNiveis({ repo, ciclo: CICLO, linhagem: "0/8" }), { acao: "niveis", ciclo: CICLO, niveis: 3, origem: "padrao", sha: null });
  registrarNiveis({ repo, ciclo: CICLO, niveis: 2, sim: "dois" });
  assert.deepEqual([lerNiveis({ repo, ciclo: CICLO }).niveis, lerNiveis({ repo, ciclo: CICLO }).origem], [2, "marca"]);
});

test("o pedido de herdeira vai e volta pelo origin, preso ao HEAD, idempotente no mesmo nonce", (t) => {
  const { repo, g } = novoRepo(t);
  const n = "5".repeat(16);
  const pedido = { acao: "pedir-herdeira", tipo: "herdeira", fase: "F2", nome: `${CICLO} · F2`, modelo: "sonnet", texto: "Conduzir…", de: "session_condutora", mensagem: "não viaja" };
  const r = gravarPedido({ repo, ciclo: CICLO, nonce: n, pedido });
  assert.equal(r.acao, "pedido-gravado");
  assert.equal(r.base, g("rev-parse", "HEAD"));
  const lido = lerPedido({ repo, ciclo: CICLO, nonce: n });
  assert.equal(lido.acao, "pedido");
  assert.equal(lido.base, r.base);
  assert.deepEqual([lido.pedido.texto, lido.pedido.modelo, lido.pedido.de, lido.pedido.mensagem], ["Conduzir…", "sonnet", "session_condutora", undefined]);
  // A busca local não fica.
  assert.equal(g("for-each-ref", "refs/conducao-busca/"), "");
  // O mesmo pedido de novo: repetição inofensiva.
  assert.equal(gravarPedido({ repo, ciclo: CICLO, nonce: n, pedido }).acao, "ja-pedido");
  // Outro pedido com o mesmo nonce: gate.
  assert.equal(gravarPedido({ repo, ciclo: CICLO, nonce: n, pedido: { ...pedido, texto: "outro" } }).motivo, "pedido-recusado-no-origin");
  // Nonce sem pedido.
  assert.equal(lerPedido({ repo, ciclo: CICLO, nonce: "6".repeat(16) }).motivo, "pedido-ausente");
});

// ── os casos que a revisão do hotfix levantou ────────────────────────────────

test("3 níveis sem o id da condutora no pedido: pedinte-ausente, porque a maestra não teria a quem responder", () => {
  const criar = criarDaPassagem({});
  const p = comNiveis(criar, { niveis: 3, entrada: { maestra: "session_maestra" }, perguntar });
  assert.equal(p.motivo, "pedinte-ausente");
  // O de fechamento não responde a ninguém: segue sem o id.
  const fechar = { acao: "fechar-ciclo", nonce: "1".repeat(16), ciclo: CICLO, head: HEAD, criar: { acao: "criar-condutora", nonce: "2".repeat(16), ciclo: CICLO, head: HEAD, fase: "fechamento", sessaoLimpa: true, texto: "x" } };
  assert.equal(comNiveis(fechar, { niveis: 3, entrada: { maestra: "m" }, perguntar }).criar.acao, "pedir-herdeira");
});

test("2 níveis: o teto da linhagem vale também no criar do fechar-ciclo", () => {
  const fechar = { acao: "fechar-ciclo", nonce: "1".repeat(16), ciclo: CICLO, head: HEAD, criar: { acao: "criar-condutora", nonce: "2".repeat(16), ciclo: CICLO, head: HEAD, fase: "fechamento", sessaoLimpa: true, texto: "x" } };
  assert.equal(comNiveis(fechar, { niveis: 2, entrada: { linhagem: { depth: 7, limit: 8 } }, perguntar }).motivo, "teto-de-linhagem");
});

test("maestra: contexto ilegível pergunta, e a borda depth+3 = limit ainda passa", () => {
  assert.equal(maestraCom({ linhagem: { depth: 0, limit: 8 }, contexto: null }).motivo, "contexto-ausente");
  assert.equal(maestraCom({ linhagem: { depth: 5, limit: 8 }, contexto: { usados: 400_000, max: 1_000_000 }, herdeira: { escolha: "sim" } }).acao, "passar-maestra");
  assert.equal(maestraCom({ linhagem: { depth: 6, limit: 8 }, contexto: { usados: 400_000, max: 1_000_000 } }).ultimaMaestra, true);
});

test("maestra: pedido sem pedinte pergunta; pedido já atendido só responde de novo, sem outra condutora", () => {
  assert.equal(maestraCom({ criar: { ...PEDIDO, de: undefined }, linhagem: { depth: 0, limit: 8 }, contexto: { usados: 1, max: 10 } }).motivo, "pedido-sem-pedinte");
  const r = maestraCom({ linhagem: { depth: 0, limit: 8 }, contexto: { usados: 1, max: 10 }, atendido: { sessao: "session_criada" } });
  assert.equal(r.acao, "responder-de-novo");
  assert.deepEqual(r.responder, { para: "session_condutora", mensagem: `HERDEIRA session_criada ${"3".repeat(16)} session_maestra` });
});

test("proximo: sem a marca, com ou sem a linhagem, não pergunta os níveis: segue para a autorização", (t) => {
  const { repo } = novoRepo(t);
  assert.equal(proximo({ repo, ciclo: CICLO, entrada: { linhagem: { depth: 0, limit: 8 } } }).motivo, "autorizar-ciclo");
  assert.equal(proximo({ repo, ciclo: CICLO, entrada: {} }).motivo, "autorizar-ciclo");
});

test("o verbo maestra: só em 3 níveis; a primeira condutora pela fase do ramo; o pedido atendido não cria outra", (t) => {
  const { repo, g } = novoRepo(t);
  // A maestra acha o ramo pelo nome do ciclo, sem árvore.
  assert.throws(() => maestra({ repo, ciclo: CICLO, sessao: "s", linhagem: "0/8", contexto: "1/10" }), (e) => e.codigo === "ramo-do-ciclo-ausente");
  g("branch", "-m", `ciclo-${CICLO}`);
  const args = { repo, ciclo: CICLO, sessao: "session_maestra", linhagem: "0/8", contexto: "1/1000000" };
  // Sem marca vale 3; a marca antiga de 2 ainda tira a maestra.
  registrarNiveis({ repo, ciclo: CICLO, niveis: 2, sim: "dois" });
  assert.equal(maestra(args).motivo, "niveis-nao-tres");
  registrarNiveis({ repo, ciclo: CICLO, niveis: 3, sim: "três" });
  const primeira = maestra(args);
  assert.equal(primeira.acao, "criar-condutora");
  assert.deepEqual([primeira.fase, primeira.nome, primeira.modelo, primeira.responder, primeira.atender], ["F1", `${tickerDoCiclo(CICLO)} · F1`, "opus", null, null]);
  assert.match(primeira.texto, /Conduzir TESTE-90-niveis — F1/);
  assert.throws(() => maestra({ ...args, ordinal: Number.NaN }), /--ordinal/);
  // O pedido de uma herdeira, gravado pela condutora, atendido uma vez.
  const n = "7".repeat(16);
  gravarPedido({ repo, ciclo: CICLO, nonce: n, pedido: PEDIDO });
  const criar = maestra({ ...args, nonce: n });
  assert.equal(criar.acao, "criar-condutora");
  assert.equal(lerAtendido({ repo, ciclo: CICLO, nonce: n }), null);
  assert.equal(gravarAtendido({ repo, ciclo: CICLO, nonce: n, sessao: "session_criada" }).acao, "atendido");
  assert.equal(gravarAtendido({ repo, ciclo: CICLO, nonce: n, sessao: "session_criada" }).acao, "ja-atendido");
  assert.equal(gravarAtendido({ repo, ciclo: CICLO, nonce: n, sessao: "session_outra" }).motivo, "atendido-por-outra");
  assert.throws(() => gravarAtendido({ repo, ciclo: CICLO, nonce: n, sessao: "<sessão criada>" }), /--sessao-criada/);
  assert.equal(maestra({ ...args, nonce: n }).acao, "responder-de-novo");
  assert.equal(maestra({ ...args, nonce: "8".repeat(16) }).motivo, "pedido-ausente");
  // Reservado e não atendido (a maestra caiu entre o create_session e o maestra-atendeu): gate, nunca outra.
  const m = "a".repeat(16);
  gravarPedido({ repo, ciclo: CICLO, nonce: m, pedido: PEDIDO });
  const reservada = maestra({ ...args, nonce: m });
  assert.equal(reservada.acao, "criar-condutora");
  assert.equal(reservada.reserva, `refs/conducao-brief/${CICLO}/reserva/${m}`);
  assert.equal(maestra({ ...args, nonce: m }).motivo, "pedido-em-atendimento");
  gravarAtendido({ repo, ciclo: CICLO, nonce: m, sessao: "session_achada" });
  assert.equal(maestra({ ...args, nonce: m }).acao, "responder-de-novo");
});

test("maestra-retomar: do origin, as condutoras atendidas e os pedidos pendentes, sem a conversa", (t) => {
  const { repo, g } = novoRepo(t);
  g("branch", "-m", `ciclo-${CICLO}`);
  assert.deepEqual(lerRegistroDaMaestra({ repo, ciclo: CICLO }), { acao: "registro-da-maestra", ciclo: CICLO, condutoras: [], pendentes: [] });
  const [n1, n2] = ["b".repeat(16), "c".repeat(16)];
  gravarPedido({ repo, ciclo: CICLO, nonce: n1, pedido: PEDIDO });
  gravarAtendido({ repo, ciclo: CICLO, nonce: n1, sessao: "session_f2" });
  gravarPedido({ repo, ciclo: CICLO, nonce: n2, pedido: { ...PEDIDO, fase: "F3", de: "session_f2" } });
  const r = lerRegistroDaMaestra({ repo, ciclo: CICLO });
  assert.deepEqual(r.condutoras, [{ sessao: "session_f2", fase: "F2", nonce: n1 }]);
  assert.deepEqual(r.pendentes, [{ nonce: n2, fase: "F3", de: "session_f2", reservado: false }]);
  // Atendimento sem pedido entra marcado, nunca some.
  const n3 = "e".repeat(16);
  gravarPedido({ repo, ciclo: CICLO, nonce: n3, pedido: PEDIDO });
  gravarAtendido({ repo, ciclo: CICLO, nonce: n3, sessao: "session_orfa" });
  g("push", "-q", "origin", "--delete", `refs/conducao-brief/${CICLO}/pedido/${n3}`);
  assert.deepEqual(lerRegistroDaMaestra({ repo, ciclo: CICLO }).condutoras.find((c) => c.nonce === n3), { sessao: "session_orfa", fase: null, nonce: n3, ilegivel: "atendido-sem-pedido" });
  // A marca da compactação: por sessão e pergunta, fora do registro das condutoras.
  assert.deepEqual(lerCompactou({ repo, ciclo: CICLO, sessao: "session_maestra" }), []);
  const base = g("rev-parse", "HEAD").trim();
  assert.equal(marcarCompactou({ repo, ciclo: CICLO, sessao: "session_maestra", pergunta: "p-00000000000000c1", base }).marcada, true);
  assert.deepEqual(lerCompactou({ repo, ciclo: CICLO, sessao: "session_maestra" }), ["p-00000000000000c1"]);
  assert.deepEqual(lerCompactou({ repo, ciclo: CICLO, sessao: "session_outra" }), []);
  assert.equal(lerRegistroDaMaestra({ repo, ciclo: CICLO }).ignoradas, undefined);
  // Outro ciclo não entra.
  gravarPedido({ repo, ciclo: "OUTRO-1-x", nonce: "d".repeat(16), pedido: PEDIDO });
  assert.equal(lerRegistroDaMaestra({ repo, ciclo: CICLO }).pendentes.length, 1);
  g("remote", "set-url", "origin", "/caminho/que/nao/existe.git");
  assert.throws(() => lerRegistroDaMaestra({ repo, ciclo: CICLO }), (e) => e.codigo === "pedido-inalcancavel");
});

test("o verbo maestra: a resposta de compactar grava a marca no origin, e a mesma pergunta não compacta de novo", (t) => {
  const { repo, g } = novoRepo(t);
  g("branch", "-m", `ciclo-${CICLO}`);
  registrarNiveis({ repo, ciclo: CICLO, niveis: 3, sim: "três" });
  const P = "p-00000000000000f1";
  const opcoes = opcoesDaHerdeira(1).map((o) => ({ letra: o.id, texto: o.texto }));
  const lerPergunta = () => ({ origem: "digitado", abertura: { pergunta_id: P, ciclo: CICLO, ponteiro: PONTEIRO_DA_HERDEIRA, itens: [{ numero: 1, opcoes }] }, escolhas: [{ numero: 1, letra: "a" }] });
  const args = { repo, ciclo: CICLO, sessao: "session_maestra", linhagem: "0/8", contexto: "410000/1000000", herdeira: P, lerPergunta };
  const [n1, n2] = ["1".repeat(16), "2".repeat(16)];
  gravarPedido({ repo, ciclo: CICLO, nonce: n1, pedido: PEDIDO });
  const c = maestra({ ...args, nonce: n1 });
  assert.equal(c.acao, "criar-condutora");
  assert.equal(c.compactar.comando, "/compact");
  assert.deepEqual(lerCompactou({ repo, ciclo: CICLO, sessao: "session_maestra" }), [P]);
  // O pedido seguinte com a mesma --herdeira, sem --compactou: pergunta de novo, e já recomenda a herdeira.
  gravarPedido({ repo, ciclo: CICLO, nonce: n2, pedido: PEDIDO });
  const p = maestra({ ...args, nonce: n2 });
  assert.equal(p.motivo, "herdeira-da-maestra");
  assert.equal(p.recomendada, "c");
});

test("origin inalcançável não se lê como pedido ausente", (t) => {
  const { repo, g } = novoRepo(t);
  g("remote", "set-url", "origin", "/caminho/que/nao/existe.git");
  assert.equal(lerPedido({ repo, ciclo: CICLO, nonce: "9".repeat(16) }).motivo, "pedido-inalcancavel");
  assert.throws(() => lerAtendido({ repo, ciclo: CICLO, nonce: "9".repeat(16) }), (e) => e.codigo === "pedido-inalcancavel");
});

test("escolhaDaHerdeira: só o sim lido no registro passa; fora do ar, sem prova ou de outra passagem, pergunta de novo (D17b)", () => {
  const P = "p-00000000000000b1";
  const opcoes = (ordinal) => opcoesDaHerdeira(ordinal).map((o) => ({ letra: o.id, texto: o.texto }));
  const ab = (o = opcoes(3), extra = {}) => ({ pergunta_id: P, ciclo: CICLO, ponteiro: PONTEIRO_DA_HERDEIRA, itens: [{ numero: 1, opcoes: o }], ...extra });
  const ler = (r) => () => r;
  const com = (r, ordinal = 3) => escolhaDaHerdeira({ repo: RAIZ, ciclo: CICLO, pergunta_id: P, ordinal, ler: ler(r) });
  const humana = { origem: "digitado", abertura: ab() };
  assert.equal(com({ ...humana, escolhas: [{ numero: 1, letra: "a" }] }).escolha, "compactar");
  assert.equal(com({ ...humana, escolhas: [{ numero: 1, letra: "b" }] }).escolha, "limpar");
  assert.equal(com({ ...humana, escolhas: [{ numero: 1, letra: "c" }] }).escolha, "sim");
  assert.equal(com({ ...humana, escolhas: [{ numero: 1, letra: "c" }] }, 4).escolha, null);
  assert.equal(com({ ...humana, escolhas: [{ numero: 1, letra: "d" }] }, 9).escolha, "sempre");
  assert.equal(com({ ...humana, escolhas: [{ numero: 1, letra: "e" }] }).escolha, "nao");
  // Outra pergunta do ciclo respondida "b" (o "não, espera" de um autorizar) nunca vira "não pergunte mais".
  const autorizar = ab([{ letra: "a", texto: "sim, pode tocar" }, { letra: "b", texto: "não, espera" }], { ponteiro: "autorizar-ciclo:F1" });
  assert.equal(com({ origem: "digitado", abertura: autorizar, escolhas: [{ numero: 1, letra: "b" }] }).escolha, null);
  // Sem ponteiro, sem ciclo, sem abertura, com dois itens, ou o texto do b trocado: pergunta de novo.
  assert.equal(com({ ...humana, abertura: ab(opcoes(3), { ponteiro: null }), escolhas: [{ numero: 1, letra: "b" }] }).escolha, null);
  assert.equal(com({ ...humana, abertura: ab(opcoes(3), { ciclo: null }), escolhas: [{ numero: 1, letra: "b" }] }).escolha, null);
  assert.equal(com({ ...humana, abertura: null, escolhas: [{ numero: 1, letra: "b" }] }).escolha, null);
  assert.equal(com({ ...humana, abertura: { ...ab(), itens: [{ numero: 1, opcoes: opcoes(3) }, { numero: 2, opcoes: opcoes(3) }] }, escolhas: [{ numero: 1, letra: "b" }] }).escolha, null);
  assert.equal(com({ ...humana, abertura: ab(opcoes(3).map((o) => (o.letra === "b" ? { ...o, texto: "não" } : o))), escolhas: [{ numero: 1, letra: "b" }] }).escolha, null);
  assert.equal(com({ ...humana, escolhas: [{ numero: 1, letra: "a" }, { numero: 1, letra: "c" }] }).escolha, null);
  assert.equal(com({ sem_registro: true }).escolha, null);
  assert.match(com({ sem_registro: true }).aviso, /fora do ar/);
  assert.equal(com({ ...humana, origem: "agente", escolhas: [{ letra: "b" }] }).escolha, null);
  assert.equal(com({ ...humana, abertura: { ...ab(), ciclo: "OUTRO-1" }, escolhas: [{ letra: "b" }] }).escolha, null);
  assert.equal(escolhaDaHerdeira({ repo: RAIZ, ciclo: CICLO, pergunta_id: P, ordinal: 3, ler: () => { throw new Error("caiu"); } }).escolha, null);
  assert.equal(escolhaDaHerdeira({ repo: RAIZ, ciclo: CICLO, pergunta_id: "x", ordinal: 3, ler: ler(humana) }).escolha, null);
});

// Hotfix conducao-arvore-pronta (17/12/2026): depois do autocompact o context_usage do get_session
// atrasa (466.610/500.000 lidos contra 165.989 no transcript, maestra do NEXS-33), e o verbo abria a
// pergunta da herdeira sem motivo. O transcript local, quando legível, vence o --contexto nos usados.
test("o verbo maestra: o contexto do transcript local vence o get_session velho depois da compactação", (t) => {
  const { repo, g } = novoRepo(t);
  g("branch", "-m", `ciclo-${CICLO}`);
  registrarNiveis({ repo, ciclo: CICLO, niveis: 3, sim: "três" });
  const n = "6".repeat(16);
  gravarPedido({ repo, ciclo: CICLO, nonce: n, pedido: PEDIDO });
  const args = { repo, ciclo: CICLO, sessao: "session_maestra", linhagem: "2/8", contexto: "466610/500000", nonce: n };
  // Contraprova: sem leitura local, o número velho passa do corte e pergunta.
  const velho = maestra({ ...args, lerContextoLocal: () => null });
  assert.equal(velho.motivo, "herdeira-da-maestra");
  assert.deepEqual(velho.contextoLido, { informado: 466610, transcript: null, fonte: "get_session" });
  const lido = maestra({ ...args, lerContextoLocal: () => ({ usados: 165989, origem: "resposta" }) });
  assert.equal(lido.acao, "criar-condutora");
  assert.deepEqual(lido.contextoLido, { informado: 466610, transcript: 165989, origem: "resposta", fonte: "transcript" });
});

test("o verbo maestra: leitor do transcript que falha não some calado; fica o --contexto", (t) => {
  const { repo, g } = novoRepo(t);
  g("branch", "-m", `ciclo-${CICLO}`);
  registrarNiveis({ repo, ciclo: CICLO, niveis: 3, sim: "três" });
  const n = "5".repeat(16);
  gravarPedido({ repo, ciclo: CICLO, nonce: n, pedido: PEDIDO });
  const r = maestra({ repo, ciclo: CICLO, sessao: "session_maestra", linhagem: "2/8", contexto: "466610/500000", nonce: n, lerContextoLocal: () => ({ erro: "quebrou" }) });
  assert.equal(r.motivo, "herdeira-da-maestra");
  assert.deepEqual(r.contextoLido, { informado: 466610, transcript: null, fonte: "get_session", erroDoTranscript: "quebrou" });
});

// Hotfix maestra-autocompact (17/12/2026): com autocompact em 500k o get_session dá max 500k, e o
// corte de 0,4 caía em 200k — a maestra perguntava a herdeira no meio do experimento do operador.
const EXPERIMENTO = Object.freeze({ teto: 500_000, valeAte: "2026-12-22T21:03:00Z" });
const ANTES_DO_PASSE = Date.parse("2026-12-17T15:00:00Z");
const DEPOIS_DO_PASSE = Date.parse("2026-12-22T21:04:00Z");

test("maestra: com o experimento de autocompact em vigor, abaixo do teto dele não pergunta a herdeira", () => {
  const base = { linhagem: { depth: 2, limit: 8 }, contexto: { usados: 251_000, max: 500_000 } };
  // Contraprova: sem o experimento, 251k de 500k passa do corte e pergunta.
  assert.equal(maestraCom(base).motivo, "herdeira-da-maestra");
  const r = maestraCom({ ...base, autocompact: EXPERIMENTO, agora: ANTES_DO_PASSE });
  assert.equal(r.acao, "criar-condutora");
  assert.equal(r.aviso, undefined);
  assert.equal(r.compactar, undefined);
  assert.deepEqual([r.experimentoAutocompact.usados, r.experimentoAutocompact.corte, r.experimentoAutocompact.teto], [251_000, 200_000, 500_000]);
  // Abaixo do corte de hoje nem o campo do log sai.
  assert.equal(maestraCom({ ...base, contexto: { usados: 150_000, max: 500_000 }, autocompact: EXPERIMENTO, agora: ANTES_DO_PASSE }).experimentoAutocompact, undefined);
});

test("maestra: no teto do autocompact a pergunta volta e recomenda a herdeira; vencido o prazo, volta a régua", () => {
  const noTeto = maestraCom({ linhagem: { depth: 2, limit: 8 }, contexto: { usados: 500_000, max: 1_000_000 }, autocompact: EXPERIMENTO, agora: ANTES_DO_PASSE });
  assert.equal(noTeto.motivo, "herdeira-da-maestra");
  assert.equal(noTeto.recomendada, "c");
  assert.match(noTeto.recomendacao, /autocompact/);
  const vencido = maestraCom({ linhagem: { depth: 2, limit: 8 }, contexto: { usados: 420_000, max: 1_000_000 }, autocompact: EXPERIMENTO, agora: DEPOIS_DO_PASSE });
  assert.equal(vencido.motivo, "herdeira-da-maestra");
  assert.equal(vencido.recomendada, "a");
  // Registro fora da forma não vale como experimento.
  assert.equal(maestraCom({ linhagem: { depth: 2, limit: 8 }, contexto: { usados: 420_000, max: 1_000_000 }, autocompact: { teto: "500k", valeAte: "x" }, agora: ANTES_DO_PASSE }).motivo, "herdeira-da-maestra");
});

test("o verbo maestra: a janela do modelo vence o max do get_session, e o experimento chega pelo adaptador", (t) => {
  const { repo, g } = novoRepo(t);
  g("branch", "-m", `ciclo-${CICLO}`);
  registrarNiveis({ repo, ciclo: CICLO, niveis: 3, sim: "três" });
  const n = "4".repeat(16);
  gravarPedido({ repo, ciclo: CICLO, nonce: n, pedido: PEDIDO });
  const args = { repo, ciclo: CICLO, sessao: "session_maestra", linhagem: "2/8", contexto: "251000/500000", nonce: n, agora: ANTES_DO_PASSE };
  // Contraprova: sem a janela, 251k do transcript sobre os 500k do get_session pergunta.
  assert.equal(maestra({ ...args, lerContextoLocal: () => ({ usados: 251_000, origem: "resposta" }) }).motivo, "herdeira-da-maestra");
  const comJanela = maestra({ ...args, lerContextoLocal: () => ({ usados: 251_000, origem: "resposta", janela: 1_000_000 }) });
  assert.equal(comJanela.acao, "criar-condutora");
  assert.deepEqual(comJanela.contextoLido, { informado: 251_000, transcript: 251_000, origem: "resposta", fonte: "transcript", janela: 1_000_000, maxInformado: 500_000 });
});

test("o verbo maestra: o experimento lido do adaptador segura a pergunta acima do corte da janela", (t) => {
  const { repo, g } = novoRepo(t);
  g("branch", "-m", `ciclo-${CICLO}`);
  registrarNiveis({ repo, ciclo: CICLO, niveis: 3, sim: "três" });
  const n = "7".repeat(16);
  gravarPedido({ repo, ciclo: CICLO, nonce: n, pedido: PEDIDO });
  const r = maestra({ repo, ciclo: CICLO, sessao: "session_maestra", linhagem: "2/8", contexto: "430000/500000", nonce: n, agora: ANTES_DO_PASSE, lerContextoLocal: () => ({ usados: 430_000, origem: "resposta", janela: 1_000_000, autocompact: EXPERIMENTO }) });
  assert.equal(r.acao, "criar-condutora");
  assert.equal(r.experimentoAutocompact.teto, 500_000);
});

test("maestra: numa janela menor que o teto do autocompact, o teto cai à janela e a pergunta volta nela", () => {
  const r = maestraCom({ linhagem: { depth: 2, limit: 8 }, contexto: { usados: 200_000, max: 200_000 }, autocompact: EXPERIMENTO, agora: ANTES_DO_PASSE });
  assert.equal(r.motivo, "herdeira-da-maestra");
  assert.equal(maestraCom({ linhagem: { depth: 2, limit: 8 }, contexto: { usados: 150_000, max: 200_000 }, autocompact: EXPERIMENTO, agora: ANTES_DO_PASSE }).acao, "criar-condutora");
});

// Hotfix vega-autocompact-sem-prazo (23/12/2026, D33e do ATRM-71): o prazo venceu e a pergunta voltou.
// Sem `valeAte` (ausente ou nulo) o registro vale sem prazo.
test("maestra: autocompact sem prazo segura a pergunta em qualquer data; no teto ela volta", () => {
  const MUITO_DEPOIS = Date.parse("2030-01-01T00:00:00Z");
  const base = { linhagem: { depth: 2, limit: 8 }, agora: MUITO_DEPOIS };
  for (const autocompact of [{ teto: 500_000 }, { teto: 500_000, valeAte: null }]) {
    const r = maestraCom({ ...base, contexto: { usados: 499_999, max: 1_000_000 }, autocompact });
    assert.equal(r.acao, "criar-condutora");
    assert.equal(r.aviso, undefined);
    assert.equal(r.experimentoAutocompact.valeAte, null);
    // Contraprova: no teto a compactação não resolveu, e a pergunta volta recomendando a herdeira.
    const noTeto = maestraCom({ ...base, contexto: { usados: 500_000, max: 1_000_000 }, autocompact });
    assert.equal(noTeto.motivo, "herdeira-da-maestra");
    assert.equal(noTeto.recomendada, "c");
  }
  // Prazo escrito e ilegível não vira "sem prazo".
  assert.equal(maestraCom({ ...base, contexto: { usados: 420_000, max: 1_000_000 }, autocompact: { teto: 500_000, valeAte: "x" } }).motivo, "herdeira-da-maestra");
});

test("o verbo maestra: a pergunta com o contexto lido segue construída (o log de eventos a grava)", (t) => {
  const { repo, g } = novoRepo(t);
  g("branch", "-m", `ciclo-${CICLO}`);
  registrarNiveis({ repo, ciclo: CICLO, niveis: 3, sim: "três" });
  const n = "8".repeat(16);
  gravarPedido({ repo, ciclo: CICLO, nonce: n, pedido: PEDIDO });
  const r = maestra({ repo, ciclo: CICLO, sessao: "session_maestra", linhagem: "2/8", contexto: "466610/500000", nonce: n, lerContextoLocal: () => null });
  assert.equal(r.motivo, "herdeira-da-maestra");
  assert.ok(r.contextoLido);
  assert.ok(foiConstruida(r));
});
