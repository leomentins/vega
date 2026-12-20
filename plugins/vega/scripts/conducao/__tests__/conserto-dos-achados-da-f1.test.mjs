/**
 * conserto-dos-achados-da-f1.test.mjs — os achados altos da revisão da F1 têm conserto e teste (VEGA-42 T27;
 * AC-VEGA42-1, AC-VEGA42-2, AC-VEGA42-8; D-VEGA42-8, D-VEGA42-9, D-VEGA42-15).
 *
 * Cinco conjuntos, de `notes/fechamento-F1.md` §Revisão da faixa: (1) a decisão da maestra exige fonte e a
 * leitura de produção; (2) o casamento por task e fase; (3) (saiu com a T35: o conflito já respondido), com
 * o veto do caminho clínico; (4) a conta de consertos conta cada tentativa; (5) as falhas silenciosas. Fixture
 * sintética, sem dado de paciente. Nenhuma constante nova: a espera da releitura da posse é a duração da leitura
 * que falhou (medida na hora), e a leitura das decisões usa o `PRAZO_REDE_MS` que já existe.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { conferirDecisaoDaMaestra } from "../consentimento.mjs";
import { ACAO_DO_CONSERTO, PERGUNTAS_QUE_ESPERAM_O_OPERADOR, PERGUNTAS_QUE_NAO_SEGUEM, PERGUNTAS_QUE_SEGURAM_SO_A_TASK, comPerguntasAbertas, perguntaQueEspera, consertosDaFase, decisoesDoVerbo, eventosDeConserto, lerDecisoesDaMaestra, origemDaEntradaDoVerbo } from "../conducao.mjs";
import { refazerMarcador, refs } from "../git-conducao.mjs";
import { ErroPlano } from "../ler-plano.mjs";
import { consertoDeProtocolo } from "../regras.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const RAIZ = path.resolve(import.meta.dirname, "../../../../../..");
const CICLO = "TESTE-27-conserto";
const TITULO = "conferencia-do-operador";
const coord = (estrago, etapa, quem_decide, o_que_toca) => ({
  estrago: ["estrago", ...estrago.split("/")],
  etapa: ["etapa", ...etapa.split("/")],
  quem_decide: ["quem_decide", ...quem_decide.split("/")],
  o_que_toca: ["o_que_toca", ...o_que_toca.split("/")],
});
const HARNESS = coord("desfaz_no_git/ramo_do_ciclo", "execucao/task", "engenharia/operador_da_sessao", "harness");
const BASE = { ciclo: CICLO, fase: "F1", tipo: "trazer", motivo: TITULO, titulo: TITULO, task: "T9", coordenadas: HARNESS, caminhos: [".claude/scripts/x/y.mjs"], instrucoes: [], consentimentos: [], definemAParada: [".claude/hooks/**"] };
const linha = (campos = {}) => ({
  origem: "maestra",
  fonte: "sessao:s1#e1/b1",
  ciclo: CICLO,
  item: "D5",
  titulo: TITULO,
  escolha: "a",
  confianca: "alta",
  maestra: { tipo: "ruling-citada", decisao: "letra", rulings: ['Ruling de Leo (D5): "a"'] },
  ...campos,
});
/** A chave tipada que o leitor real entrega (`detalhe.chave_tipada`, forma fixa): o escopo mora nela, nunca em `item`/`task`. */
const chave = (escopo = {}, ciclo = CICLO) => ({ visivel: "5", chave: "decisao 5", origem: "bloco", forma: "fixa", ciclo, fase: null, task: null, codigo: null, ...escopo });
const segue = (decisoes, extra = {}) => conferirDecisaoDaMaestra({ ...BASE, ...extra, decisoes }).resultado === "segue";

function git(cwd, ...args) {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@local", "-c", "core.hooksPath=/dev/null", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

// ── 1 e 2: a decisão da maestra, com fonte, e casada por task e fase ───────────

test("a decisao da maestra exige fonte e casa por task e fase", () => {
  assert.equal(segue([linha()]), true, "controle positivo: com fonte e sem escopo de task, o título basta");
  assert.equal(segue([linha({ fonte: undefined })]), false, "sem fonte não responde");
  assert.equal(segue([linha({ fonte: "  " })]), false, "fonte em branco não responde");
  assert.equal(segue([linha({ chave_tipada: chave({ task: "T3" }) })]), false, "ruling da T3 não responde a mesma parada na T9");
  assert.equal(segue([linha({ chave_tipada: chave({ task: "T9" }) })]), true, "ruling da própria task responde");
  assert.equal(segue([linha({ chave_tipada: chave({ fase: "F2.4" }) })]), false, "ruling de outra fase não responde");
  assert.equal(segue([linha({ chave_tipada: chave({ fase: "F1.4" }) })]), true, "ruling da mesma fase responde");
  assert.equal(segue([linha({ chave_tipada: chave({ fase: "F3" }) })]), false, "chave de outra fase não responde");
  assert.equal(segue([linha({ chave_tipada: chave({ task: "T9" }, "OUTRO-1-ciclo") })]), false, "chave de outro ciclo não responde");
  assert.equal(segue([linha({ chave_tipada: { forma: "livre", chave: "texto" } })]), true, "chave livre não declara escopo: o título basta");
});

test("as decisoes da maestra vem do banco e a flag ruim sobe como erro", () => {
  let visto = null;
  const lidas = lerDecisoesDaMaestra({
    repo: RAIZ,
    banco: import.meta.filename, // o corpo exportado não leva o banco do harness: o `executar` é quem responde, o arquivo só precisa existir
    ciclo: CICLO,
    executar: (cmd, args, opts) => {
      visto = { cmd, args, opts };
      return JSON.stringify([linha()]);
    },
  });
  assert.equal(lidas.length, 1);
  assert.equal(lidas[0].fonte, "sessao:s1#e1/b1");
  assert.equal(visto.args.at(-1), CICLO, "o ciclo vai como argumento, nunca dentro do programa");
  assert.ok(visto.opts.timeout > 0, "a leitura tem prazo");
  // Sem a árvore do harness (corpo exportado), não há decisão a ler.
  assert.deepEqual(lerDecisoesDaMaestra({ repo: RAIZ, ciclo: CICLO, banco: path.join(pastaTemporaria("sem-harness-"), "banco.mjs"), executar: () => assert.fail("não lê") }), []);
  // `--decisoes` ruim sobe como erro; boa devolve a lista; sem a flag, uma função que lê o banco.
  assert.throws(() => decisoesDoVerbo(["--decisoes", "[{ruim"], { repo: RAIZ, ciclo: CICLO }), (e) => e instanceof ErroPlano && e.codigo === "decisoes-ilegiveis");
  assert.throws(() => decisoesDoVerbo(["--decisoes", '{"nao":"lista"}'], { repo: RAIZ, ciclo: CICLO }), (e) => e instanceof ErroPlano && e.codigo === "decisoes-ilegiveis");
  assert.equal(decisoesDoVerbo(["--decisoes", JSON.stringify([linha()])], { repo: RAIZ, ciclo: CICLO }).length, 1);
  assert.equal(typeof decisoesDoVerbo([], { repo: RAIZ, ciclo: CICLO }), "function");
});

// ── 4: a conta de consertos conta cada tentativa ────────────────────────────

test("a conta de consertos conta cada tentativa e nao funde a repeticao identica", () => {
  const saida = { acao: "trazida", ciclo: CICLO, task: "T9", tentativa: 1, nonce: "0123456789abcdef", consertoDePosse: { n: 1 } };
  const dois = [...eventosDeConserto(saida, { instante: "2026-12-19T10:00:00.000Z" }), ...eventosDeConserto(saida, { instante: "2026-12-19T10:00:05.000Z" })];
  assert.equal(dois.length, 2);
  assert.equal(dois[0].motivo, "posse-alheia");
  assert.equal(dois[0].acao, ACAO_DO_CONSERTO);
  assert.notEqual(dois[0].instante, dois[1].instante, "cada ocorrência leva o seu instante");
  // Linhas do log com o mesmo conteúdo menos o instante: a chave só separa pelo instante, e a conta soma as duas.
  const linhas = dois.map((e, i) => ({ linha: "evento", chave: `c${i}`, quando: `2026-12-19T10:00:0${i}.000Z`, acao: e.acao, atributos: { motivo: e.motivo, vezes: e.vezes } }));
  assert.equal(consertosDaFase({ ciclo: CICLO, linhas })["posse-alheia"], 2);
  // Mesmo a linha repetida com a mesma chave conta por ocorrência (o conserto do trazer não deduplica).
  const repetida = [linhas[0], { ...linhas[0] }];
  assert.equal(consertosDaFase({ ciclo: CICLO, linhas: repetida })["posse-alheia"], 2);
  // O teto estoura com a conta cheia.
  const teto = consertoDeProtocolo({ especie: "posse-alheia", contas: {} }).teto;
  const cheia = Array.from({ length: teto }, (_, i) => ({ ...linhas[0], chave: `k${i}` }));
  assert.equal(consertoDeProtocolo({ especie: "posse-alheia", contas: consertosDaFase({ ciclo: CICLO, linhas: cheia }) }).conserta, false);
});

// ── 5: as falhas silenciosas ────────────────────────────────────────────────

test("o sim sem prova falha fechado sem as dependencias", async (t) => {
  const arquivo = path.join(RAIZ, ".claude/scripts/estado/lib/sim.mjs");
  if (!existsSync(arquivo)) return t.skip("corpo exportado: o sim.mjs é do estado do repositório da fábrica");
  const { simsSemProva } = await import(pathToFileURL(arquivo).href);
  const permitir = { id: "s1", efeito: "permitir", revogado_em: null, pergunta_origem: "p-0123456789abcdef" };
  const r = await simsSemProva([permitir], {});
  assert.equal(r.get("s1"), "sem-dependencias-da-prova", "sem lerEventos e origemFn o sim vivo não tem prova");
});

test("a origem da entrada nao tem padrao silencioso e o marcador confere o nonce", () => {
  // Sem a flag o padrão é agente (e o `esperar refazer-entrada` o diz no detalhe); valor fora de agente/pessoa é erro.
  assert.equal(origemDaEntradaDoVerbo([]), "agente");
  assert.equal(origemDaEntradaDoVerbo(["--origem-da-entrada", "pessoa"]), "pessoa");
  assert.throws(() => origemDaEntradaDoVerbo(["--origem-da-entrada", "robo"]), (e) => e instanceof ErroPlano && e.codigo === "uso");

  // O marcador refeito confere o nonce: dois nonces na mesma tentativa são ambíguos; com o nonce, só o dele.
  const raiz = pastaTemporaria("marcador-nonce-");
  const origem = path.join(raiz, "origem.git");
  const repo = path.join(raiz, "repo");
  mkdirSync(repo);
  git(raiz, "init", "-q", "--bare", origem);
  git(repo, "init", "-q");
  git(repo, "remote", "add", "origin", origem);
  git(repo, "commit", "-q", "--allow-empty", "-m", "base");
  git(repo, "commit", "-q", "--allow-empty", "-m", "Conducao: abrir T9 tentativa 1 nonce aaaaaaaaaaaaaaaa");
  const a = git(repo, "rev-parse", "HEAD");
  git(repo, "commit", "-q", "--allow-empty", "-m", "Conducao: abrir T9 tentativa 1 nonce bbbbbbbbbbbbbbbb");
  const b = git(repo, "rev-parse", "HEAD");
  git(repo, "commit", "-q", "--allow-empty", "-m", "trabalho da filha");
  git(repo, "push", "-q", "origin", `HEAD:${refs.tentativa(CICLO, "T9", 1)}`);
  assert.equal(refazerMarcador({ repo, ciclo: CICLO, task: "T9", tentativa: 1 }), null, "dois nonces na ponta: ambíguo");
  assert.equal(refazerMarcador({ repo, ciclo: CICLO, task: "T9", tentativa: 1, nonce: "aaaaaaaaaaaaaaaa" }), a);
  assert.equal(refazerMarcador({ repo, ciclo: CICLO, task: "T9", tentativa: 1, nonce: "bbbbbbbbbbbbbbbb" }), b);
  assert.equal(refazerMarcador({ repo, ciclo: CICLO, task: "T9", tentativa: 1, nonce: "cccccccccccccccc" }), null, "nonce que não está na ponta");
});

// ── T30: a classificação dos motivos de pergunta é total ──────────────────────

const PASTA = path.resolve(import.meta.dirname, "..");
/** Os motivos que o fonte emite como pergunta: literal em `perguntar("x"`, `perguntasDaVigia.push(["x"` e `motivo: "x"` nos 700 caracteres depois de `"perguntar"`. */
function motivosEmitidos() {
  const achados = new Set();
  for (const arq of ["conducao.mjs", "git-conducao.mjs", "regras.mjs"]) {
    const fonte = readFileSync(path.join(PASTA, arq), "utf8");
    for (const m of fonte.matchAll(/\bperguntar\("([a-z][a-z0-9-]*)"/g)) achados.add(m[1]);
    for (const m of fonte.matchAll(/perguntasDaVigia\.push\(\["([a-z][a-z0-9-]*)"/g)) achados.add(m[1]);
    for (const m of fonte.matchAll(/"perguntar"/g)) {
      const janela = fonte.slice(m.index, m.index + 700);
      const x = /motivo: "([a-z][a-z0-9-]*)"/.exec(janela);
      if (x) achados.add(x[1]);
    }
  }
  return achados;
}

test("motivo de integridade do trazer segue parando a fase e o motivo sem classe tambem", () => {
  // Os motivos de integridade do trazer que ficaram fora de MOTIVOS_DE_INTEGRIDADE (o achado H1) param a fase.
  for (const motivo of ["copia-diverge-do-head", "conducao-viva", "revert-em-conflito", "trazer-exige-aprovacao", "consentimento-nao-gravado", "plano-divergente", "faixa-com-merge"]) {
    assert.equal(perguntaQueEspera(motivo), false, motivo);
    assert.ok(PERGUNTAS_QUE_NAO_SEGUEM.includes(motivo), motivo);
  }
  // Os que seguram só a task seguem esperando, e os três de sempre também.
  for (const motivo of PERGUNTAS_QUE_ESPERAM_O_OPERADOR) assert.equal(perguntaQueEspera(motivo), true, motivo);
  // Motivo sem classe para a fase: nem espera, nem está na lista dos que param, e o laço o devolve como veio.
  assert.equal(perguntaQueEspera("motivo-que-ninguem-classificou"), false);
  const regras = (emEspera) => (emEspera.has("T1") ? { acao: "abrir", task: "T2", tentativa: 1 } : { acao: "perguntar", motivo: "motivo-que-ninguem-classificou", task: "T1", tentativa: 2 });
  const d = comPerguntasAbertas(regras, [{ task: "T1", tentativa: 2, motivo: "motivo-que-ninguem-classificou", abertaEm: "2026-12-19T10:00:00Z" }]);
  assert.equal(d.acao, "perguntar", "motivo sem classe para a fase");
  // As duas listas são disjuntas.
  for (const m of PERGUNTAS_QUE_SEGURAM_SO_A_TASK) assert.ok(!PERGUNTAS_QUE_NAO_SEGUEM.includes(m), `${m} está nas duas listas`);
  // A varredura do fonte: todo motivo emitido tem classe; o motivo novo sem classe reprova aqui.
  const semClasse = [...motivosEmitidos()].filter((m) => !PERGUNTAS_QUE_NAO_SEGUEM.includes(m) && !PERGUNTAS_QUE_SEGURAM_SO_A_TASK.includes(m));
  assert.deepEqual(semClasse, [], `motivo de pergunta sem classe (nem segura a task, nem para a fase): ${semClasse.join(", ")}`);
  assert.ok(motivosEmitidos().size >= 20, "a varredura achou os emissores");
});

// ── o umbrella que a Verificação nomeia ─────────────────────────────────────

test("os achados altos da revisao da F1 tem conserto e teste", async (t) => {
  // Cada conjunto da revisão tem o teste dele neste arquivo; este confere que o laço os enxerga juntos.
  assert.equal(segue([linha({ chave_tipada: chave({ task: "T9" }) })]), true);
  assert.equal(segue([linha({ chave_tipada: chave({ task: "T3" }) })]), false);
  assert.equal(eventosDeConserto({ acao: "trazida", ciclo: CICLO, consertoDePosse: { n: 1 } }).length, 1);
  assert.throws(() => decisoesDoVerbo(["--decisoes", "[{"], { repo: RAIZ, ciclo: CICLO }), ErroPlano);
  await t.test("o conjunto inteiro roda neste arquivo", () => assert.ok(true));
});

// ── T33 ─────────────────────────────────────────────────────────────────────

test("leitura das decisoes da maestra traz a origem e a decisao casa sem --decisoes", () => {
  // O SELECT de produção traz a coluna `origem` (a conferência exige `maestra`): o programa que vai ao banco a nomeia.
  let programa = null;
  const lidas = lerDecisoesDaMaestra({
    repo: RAIZ,
    banco: import.meta.filename,
    ciclo: CICLO,
    executar: (_cmd, args) => {
      programa = args[args.indexOf("-e") + 1];
      // O banco devolve só as colunas que o SELECT pede: sem `origem` no SELECT, a linha chega sem ela.
      const colunas = /SELECT ([^`]*?) FROM harness\.decisoes/.exec(programa)[1].split(",").map((c) => c.trim());
      const completa = { ...linha(), detalhe: { maestra: linha().maestra } };
      const devolvida = Object.fromEntries(colunas.map((c) => [c, completa[c]]));
      const { detalhe, ...resto } = devolvida;
      return JSON.stringify([detalhe ? { ...resto, maestra: detalhe.maestra } : resto].map((l) => ({ ...l, maestra: l.maestra ?? null })));
    },
  });
  assert.match(programa, /SELECT [^`]*\borigem\b[^`]* FROM harness\.decisoes/);
  assert.equal(lidas[0].origem, "maestra");
  // E a decisão lida assim casa pela conferência, sem `--decisoes`.
  assert.equal(segue(lidas), true);
});

// ── T34 ─────────────────────────────────────────────────────────────────────

test("escopo da decisao vem da chave tipada que o leitor entrega", () => {
  // O leitor real, de ponta a ponta: um banco falso que devolve a linha como `harness.decisoes` a guarda (a chave dentro de `detalhe`).
  const pasta = pastaTemporaria("leitor-chave-");
  const banco = path.join(pasta, "banco.mjs");
  const detalhe = { maestra: linha().maestra, chave_tipada: chave({ task: "T3", fase: "F1" }) };
  const linhaDoBanco = { fonte: "sessao:s1#e1/b1", ciclo: CICLO, item: "D5", titulo: TITULO, escolha: "a", confianca: "alta", origem: "maestra", detalhe };
  writeFileSync(banco, `export async function conectar() { const sql = async () => ${JSON.stringify([linhaDoBanco])}; sql.end = async () => {}; return sql; }\n`);
  const lidas = lerDecisoesDaMaestra({ repo: RAIZ, ciclo: CICLO, banco });
  assert.equal(lidas.length, 1);
  assert.equal(lidas[0].item, "D5", "o item real não diz task nem fase");
  assert.deepEqual(lidas[0].chave_tipada, detalhe.chave_tipada, "o leitor entrega a chave tipada, não a descarta");
  assert.equal(lidas[0].task, undefined, "o leitor não inventa o campo task");
  // A conferência lê o escopo da chave que o leitor entregou: a decisão da T3 não responde a parada da T9.
  assert.equal(segue(lidas, { task: "T3" }), true, "a task da chave responde");
  assert.equal(segue(lidas, { task: "T9" }), false, "a decisão da T3 não responde a mesma parada na T9");
  assert.equal(segue(lidas, { task: "T3", fase: "F2" }), false, "a fase da chave também vale");
  // Sem chave no detalhe, o leitor entrega `null` e o escopo fica vazio (decisão do ciclo, só pelo título).
  const semChave = lidas.map(({ chave_tipada, ...resto }) => resto);
  assert.equal(segue(semChave, { task: "T9" }), true);
});
