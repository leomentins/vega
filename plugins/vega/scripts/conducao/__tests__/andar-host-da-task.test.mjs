/**
 * andar-host-da-task.test.mjs — o `andar` cutuca e arquiva a task pelo adaptador do host em que ela abriu,
 * e a abertura que falha num host de fora não deixa pasta nem tentativa presa (VEGA-43 T45).
 * O registro é o real (`registroDoLog`); o adaptador do Orca é de fixture; o git das árvores é real.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { andar, chamadasDoLote } from "../andar.mjs";
import { lerAdaptador } from "../adaptador.mjs";
import { comSessoesDeFora, destinoDoAndar, proximo, registroDoLog } from "../conducao.mjs";
import { regraVigia } from "../regras.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const CICLO = "TESTE-1-andar";

/** Repositório real (a árvore da tentativa é um worktree dele), log e cache próprios. */
function ambiente(t) {
  const raiz = pastaTemporaria("andar-host-");
  const repo = path.join(raiz, "repo");
  mkdirSync(repo);
  const g = (...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8" }).trim();
  g("init", "-q", "-b", "ciclo-teste");
  g("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "base");
  const cacheAntes = process.env.XDG_CACHE_HOME;
  process.env.XDG_CACHE_HOME = path.join(raiz, "cache");
  t.after(() => {
    if (cacheAntes === undefined) delete process.env.XDG_CACHE_HOME;
    else process.env.XDG_CACHE_HOME = cacheAntes;
  });
  const decl = { pastaDoLog: path.join(raiz, "log"), pastaDaPergunta: path.join(raiz, "perguntas"), hosts: { ciclo: { [CICLO]: "orca" } } };
  const marcador = g("rev-parse", "HEAD");
  const falhas = [];
  const abertas = new Set();
  /** O `gitConducao` de fixture: a segunda abertura da mesma tentativa sai `jaAberta`, como o de verdade. */
  const git = {
    abrir: ({ task, tentativa, nonce }) => {
      const chave = `${task}/${tentativa}`;
      const jaAberta = abertas.has(chave);
      abertas.add(chave);
      return { acao: "aberta", ciclo: CICLO, task, tentativa, nonce, marcador, partida: `partida ${task}`, ...(jaAberta ? { jaAberta } : {}) };
    },
    registrarFalha: (f) => (falhas.push(f), { acao: "falha-registrada", ciclo: CICLO, task: f.task, tentativa: f.tentativa, coberta: f.coberta }),
  };
  const registro = registroDoLog({ ciclo: CICLO, decl });
  const pastaDe = (task, tentativa) => path.join(raiz, "cache", "vega-operarias", `${CICLO}-${task}-${tentativa}-${marcador.slice(0, 8)}`);
  const rodar = (acao, orca, gitDoTeste = git) =>
    andar({
      proximo: () => acao,
      executar: () => assert.fail("o lote não é passo"),
      registro,
      hosts: { orca },
      ...destinoDoAndar({ repo, ciclo: CICLO, decl, registro, git: gitDoTeste }),
    });
  return { repo, g, decl, git, registro, falhas, pastaDe, rodar };
}

function orcaDeFixture(extra = {}) {
  const recebidos = [];
  return {
    recebidos,
    nome: "orca",
    naoDa: [],
    abrir: (p) => (recebidos.push(["abrir", p]), { ferramenta: "orca abrir", id: `orca_session_id:s-${p.nonce}` }),
    acompanhar: () => ({}),
    avisar: (p) => (recebidos.push(["avisar", p]), { ferramenta: "orca avisar", id: p.id }),
    encerrar: (p) => (recebidos.push(["encerrar", p]), { ferramenta: "orca encerrar", id: p.id, mortos: [1], aviso: "a árvore ficou de pé: suja" }),
    ...extra,
  };
}

const loteDeAbrir = (nonce, tentativa = 1) => ({ acao: "abrir", nonce, tarefas: [{ task: "T1", tentativa, nonce: `t${tentativa}`, modelo: "m", esforco: "high" }] });
const cutucar = (nonce, extra = {}) => ({ acao: "cutucar", nonce, task: "T1", tentativa: 1, sessao: "s-t1", mensagem: "retome", ...extra });
const arquivar = (nonce, extra = {}) => ({ acao: "arquivar", nonce, task: "T1", tentativa: 1, sessao: "s-t1", ...extra });
const quebra = (mensagem) => () => {
  throw new Error(mensagem);
};

test("cutucar e arquivar de task do Orca saem pelo adaptador do Orca e a abertura que falha não prende a tentativa", (t) => {
  const a = ambiente(t);
  const ruim = orcaDeFixture({ abrir: quebra("esforço inválido") });

  // A abertura falha: a pasta criada sai, a tentativa ganha a falha e o lote não vira `emitido`.
  const r1 = a.rodar(loteDeAbrir("lote1"), ruim);
  assert.equal(r1.falhas[0].motivo, "esforço inválido");
  assert.equal(existsSync(a.pastaDe("T1", 1)), false);
  assert.equal(a.registro.emitido("lote1"), false);
  assert.deepEqual([a.falhas[0].tentativa, a.falhas[0].coberta], [1, "ambiente"]);

  // Segundo `andar`, mesmo nonce de lote: roda de novo, com a tentativa que o `proximo` reabre.
  const bom = orcaDeFixture();
  const r2 = a.rodar(loteDeAbrir("lote1", 2), bom);
  assert.equal(r2.jaEmitido, undefined);
  assert.equal(r2.falhas, undefined);
  assert.equal(r2.chamadas[0].feita, true);
  assert.equal(a.registro.emitido("lote1"), true);

  const c = a.rodar(cutucar("n-cutucar", { tentativa: 2, sessao: "s-t2" }), bom);
  const e = a.rodar(arquivar("n-arquivar", { tentativa: 2, sessao: "s-t2" }), bom);
  assert.deepEqual(bom.recebidos.slice(1), [
    ["avisar", { acao: "cutucar", nonce: "n-cutucar", id: "s-t2", mensagem: "retome" }],
    ["encerrar", { acao: "arquivar", nonce: "n-arquivar", id: "s-t2" }],
  ]);
  assert.deepEqual([c.chamadas[0].feita, e.chamadas[0].feita, e.chamadas[0].aviso], [true, true, "a árvore ficou de pé: suja"]);
});

test("sem a marca de falha gravada, o segundo andar reabre a mesma tentativa em vez de tentativa-ja-aberta", (t) => {
  const a = ambiente(t);
  const semMarca = { ...a.git, registrarFalha: quebra("push recusado") };
  const r1 = a.rodar(loteDeAbrir("lote1"), orcaDeFixture({ abrir: quebra("sem servidor") }), semMarca);
  assert.match(r1.falhas[0].motivo, /sem servidor · a falha da tentativa não foi gravada \(push recusado\)/);
  const r2 = a.rodar(loteDeAbrir("lote1"), orcaDeFixture(), semMarca);
  assert.equal(r2.falhas, undefined);
  assert.equal(r2.chamadas[0].feita, true);
});

test("com a marca de falha gravada, o lote velho não relança a tentativa morta", (t) => {
  const a = ambiente(t);
  a.rodar(loteDeAbrir("lote1"), orcaDeFixture({ abrir: quebra("x") }));
  const bom = orcaDeFixture();
  const r = a.rodar(loteDeAbrir("lote1"), bom);
  assert.match(r.falhas[0].motivo, /já tem a falha gravada/);
  assert.equal(bom.recebidos.length, 0);
});

test("a pasta que já existia fica quando a abertura falha", (t) => {
  const a = ambiente(t);
  const pasta = a.pastaDe("T1", 1);
  mkdirSync(pasta, { recursive: true });
  a.rodar(loteDeAbrir("lote1"), orcaDeFixture({ abrir: quebra("x") }));
  assert.equal(existsSync(pasta), true);
});

test("a pasta que o host já removeu não derruba o andar, e o erro original fica", (t) => {
  const a = ambiente(t);
  const r = a.rodar(loteDeAbrir("lote1"), orcaDeFixture({
    abrir: ({ pasta }) => {
      a.g("worktree", "remove", pasta);
      throw new Error("sem auto");
    },
  }));
  assert.match(r.falhas[0].motivo, /^sem auto$/);
  assert.equal(a.falhas.length, 1);
});

test("a pasta com processo vivo fica, e o motivo diz", { skip: !existsSync("/proc/self/cwd") }, (t) => {
  const a = ambiente(t);
  let filho;
  t.after(() => filho?.kill("SIGKILL"));
  const r = a.rodar(loteDeAbrir("lote1"), orcaDeFixture({
    abrir: ({ pasta }) => {
      filho = spawn("sleep", ["30"], { cwd: pasta, stdio: "ignore" });
      throw new Error("sem auto");
    },
  }));
  assert.match(r.falhas[0].motivo, /sem auto · a pasta .* há processo vivo nela/);
  assert.equal(existsSync(a.pastaDe("T1", 1)), true);
});

test("a remoção que o git recusa aparece no motivo junto do erro original", (t) => {
  const a = ambiente(t);
  const r = a.rodar(loteDeAbrir("lote1"), orcaDeFixture({
    abrir: ({ pasta }) => {
      writeFileSync(path.join(pasta, "sobra.txt"), "x");
      throw new Error("sem auto");
    },
  }));
  assert.match(r.falhas[0].motivo, /sem auto · a pasta .* ficou de pé: /);
});

test("host gravado desconhecido e encerrar que falha ou não alcança entram em falhas, sem o padrão calado", (t) => {
  const a = ambiente(t);
  a.registro.gravarAbertura({ task: "T1", tentativa: 1, nonce: "t1", host: "sumido", sessao: "s-t1" });
  const desconhecido = a.rodar(arquivar("n1"), orcaDeFixture());
  assert.deepEqual(desconhecido.chamadas, []);
  assert.match(desconhecido.falhas[0].motivo, /sumido gravado na abertura não tem adaptador/);

  a.registro.gravarAbertura({ task: "T2", tentativa: 1, nonce: "t2", host: "orca", sessao: "s-t2" });
  const t2 = { task: "T2", sessao: "s-t2" };
  const lanca = a.rodar(arquivar("n2", t2), orcaDeFixture({ encerrar: quebra("processo vivo") }));
  const vazio = a.rodar(arquivar("n3", t2), orcaDeFixture({ encerrar: () => ({ mortos: [] }) }));
  assert.equal(lanca.falhas[0].motivo, "processo vivo");
  assert.match(vazio.falhas[0].motivo, /não alcançou a sessão s-t2/);
  assert.equal(a.registro.emitido("n3"), false);
});

test("ação sem task e sessão aberta sem host de fora ficam no padrão", (t) => {
  const a = ambiente(t);
  const orca = orcaDeFixture();
  const anterior = a.rodar({ acao: "arquivar-anterior", nonce: "n1", sessao: "s0" }, orca);
  const claude = a.rodar(arquivar("n2", { task: "T9", sessao: "s9" }), orca);
  assert.deepEqual([anterior.chamadas[0].ferramenta, claude.chamadas[0].ferramenta], ["archive_session", "archive_session"]);
  assert.equal(orca.recebidos.length, 0);
});

// ── T58: a sessão aberta fora do host da lista ──────────────────────────────

const PLANO = `.agents/ciclo/teste/${CICLO}/canonico.md`;
const BLOCO = [
  "---", `cycle: ${CICLO}`, "opened: 2026-10-15", "---", "", "### 1.5 Modo de Execução", "", "**Largura do ciclo:** 2", "",
  "## 3. Tasks", "", "### F1 — fase F1 (**Modelo:** opus)", "",
  "#### T1 — tarefa T1", "", "- **Objetivo:** tarefa T1", "- **satisfies:** [AC-TESTE1-1]", "- **Inputs:** `README.md`",
  "- **Outputs:** `src/t1.mjs` (create)", "- **Estação:** servidor", "- **Independente:** sim", "- **Steps:** faz",
  "- **Verificação:** `echo T1`.", "- **Esperado:** exit 0.", "- **Falha-se:** exit 1.", `- **Commit:** \`${CICLO}-F1/T1 — tarefa T1\``, "",
  "## 4. Pronto", "",
].join("\n");
const ABERTA = 1_800_000_000;

/** Ciclo autorizado com a T1 em voo, o log próprio e o `origin` com (ou sem) o aviso da operária. */
function cicloEmVoo(t) {
  const raiz = pastaTemporaria("andar-fora-");
  const repo = path.join(raiz, "repo");
  const origin = path.join(raiz, "origin.git");
  mkdirSync(path.join(repo, path.dirname(PLANO)), { recursive: true });
  const logAntes = process.env.ALTAIR_CONDUCAO_LOG_DIR;
  process.env.ALTAIR_CONDUCAO_LOG_DIR = path.join(raiz, "log");
  t.after(() => {
    if (logAntes === undefined) delete process.env.ALTAIR_CONDUCAO_LOG_DIR;
    else process.env.ALTAIR_CONDUCAO_LOG_DIR = logAntes;
  });
  const d = `@${ABERTA} +0000`;
  const env = { ...process.env, GIT_COMMITTER_DATE: d, GIT_AUTHOR_DATE: d };
  const g = (...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", env }).trim();
  execFileSync("git", ["init", "-q", "--bare", origin]);
  g("init", "-q", "-b", "ciclo-teste");
  for (const [k, v] of [["core.hooksPath", "/dev/null"], ["user.name", "t"], ["user.email", "t@t"], ["commit.gpgsign", "false"]]) g("config", k, v);
  g("remote", "add", "origin", origin);
  writeFileSync(path.join(repo, PLANO), BLOCO);
  g("add", PLANO);
  g("commit", "-q", "-m", "plano");
  g("commit", "-q", "--allow-empty", "-m", "Conducao: F1 autorizada", "-m", "sim", "-m", `Conducao-Plano: ${g("rev-parse", `HEAD:${PLANO}`)}`);
  const marcador = g("commit-tree", g("rev-parse", "HEAD^{tree}"), "-p", g("rev-parse", "HEAD"), "-m", "Conducao: abrir T1 tentativa 1 nonce n1");
  g("update-ref", `refs/conducao-local/${CICLO}/T1/1`, marcador);
  const registro = registroDoLog({ ciclo: CICLO, decl: lerAdaptador(repo) });
  const avisar = (linha) => {
    const sha = g("commit-tree", g("rev-parse", "HEAD^{tree}"), "-p", g("rev-parse", "HEAD"), "-m", linha);
    g("push", "-q", "origin", `${sha}:refs/conducao-aviso/${CICLO}/T1/1`);
  };
  const aberta = () => registro.gravarAbertura({ task: "T1", tentativa: 1, nonce: "n1", host: "orca", sessao: "s-orca" });
  const passo = (orca, filhas = []) =>
    proximo({ repo, ciclo: CICLO, entrada: { agora: new Date((ABERTA + 300) * 1000).toISOString(), filhas }, registroDeHosts: { orca } });
  return { repo, g, registro, avisar, aberta, passo };
}

const orcaQueLe = (leitura, extra = {}) => orcaDeFixture({ acompanhar: () => ({ leitura }), ...extra });

test("a task aberta fora do host da lista não vira operária que não nasceu", (t) => {
  const a = cicloEmVoo(t);
  a.aberta();
  const r = a.passo(orcaQueLe("vivo"));
  assert.notEqual(r.acao, "reentregar", JSON.stringify(r));
  assert.equal(r.acao, "esperar", JSON.stringify(r));
});

test("o aviso da referência da sessão de fora entra e a task é trazida", (t) => {
  const a = cicloEmVoo(t);
  a.aberta();
  a.avisar("T1-OK 0123abcd n1");
  const r = a.passo(orcaQueLe("vivo", { acompanhar: quebra("com aviso não se lê o estado") }));
  assert.deepEqual([r.acao, r.task, r.sessao], ["trazer", "T1", "s-orca"], JSON.stringify(r));
});

test("a sessão de fora esperando clique pergunta na hora", (t) => {
  const a = cicloEmVoo(t);
  a.aberta();
  const r = a.passo(orcaQueLe("esperando"));
  assert.deepEqual([r.acao, r.motivo, r.sessao], ["perguntar", "filha-esperando-clique", "s-orca"], JSON.stringify(r));
});

test("o estado ilegível pergunta com host e sessão, sem falha a gravar", (t) => {
  const a = cicloEmVoo(t);
  a.aberta();
  for (const orca of [orcaQueLe("ilegivel"), orcaQueLe(undefined), orcaQueLe("outro"), orcaQueLe("vivo", { acompanhar: quebra("sem servidor") })]) {
    const r = a.passo(orca);
    assert.deepEqual([r.acao, r.motivo, r.host, r.sessao, r.registrarFalha], ["perguntar", "estado-ilegivel", "orca", "s-orca", undefined], JSON.stringify(r));
  }
});

test("a intenção sem sessão vira pergunta, nunca reentregar", (t) => {
  const a = cicloEmVoo(t);
  a.registro.gravarIntencao({ task: "T1", tentativa: 1, nonce: "n1", host: "orca" });
  const r = a.passo(orcaQueLe("vivo"));
  assert.deepEqual([r.acao, r.motivo, r.host, r.registro, r.registrarFalha], ["perguntar", "abertura-sem-sessao", "orca", "intencao", undefined], JSON.stringify(r));
});

test("sem registro nenhum a task do host padrão segue reentregando", (t) => {
  const a = cicloEmVoo(t);
  assert.equal(a.passo(orcaQueLe("vivo")).acao, "reentregar");
});

test("a sessão morta é encerrada antes de reabrir, e o encerrar que falha sobe", (t) => {
  const a = cicloEmVoo(t);
  a.aberta();
  const r = a.passo(orcaQueLe("morto"));
  assert.equal(r.acao, "abrir", JSON.stringify(r));
  assert.deepEqual(r.tarefas[0].falhaAnterior, { tentativa: 1, coberta: "ambiente", motivo: "filha-morta" });

  const rodar = (orca) => chamadasDoLote(r, undefined, { hosts: { orca }, sessaoAberta: a.registro.sessaoAberta, aoEncerrar: a.registro.gravarEncerrada });
  const preso = rodar(orcaDeFixture({ encerrar: quebra("processo vivo") }));
  assert.deepEqual([preso.length, preso[0].falhou], [1, true]);
  assert.match(preso[0].motivo, /s-orca não se encerrou.*processo vivo/);

  const bom = orcaDeFixture({ encerrar: (p) => ({ ferramenta: "orca encerrar", id: p.id, mortos: [] }) });
  assert.equal(rodar(bom)[0].falhou, undefined);
  assert.equal(a.registro.sessaoAberta({ task: "T1", antesDe: 2 }), null);
  // Já encerrada, a morta continua reabrindo, sem virar `filha-sumiu`.
  assert.equal(a.passo(orcaQueLe("vivo")).acao, "abrir");
});

test("o encerramento gravado deixa a sessão arquivada e não repete o arquivar", (t) => {
  const a = cicloEmVoo(t);
  a.aberta();
  a.avisar("T1-OK 0123abcd n1");
  const orca = orcaQueLe("vivo");
  chamadasDoLote({ acao: "arquivar", nonce: "n-arq", task: "T1", tentativa: 1, sessao: "s-orca" }, undefined, { hosts: { orca }, hostDaAbertura: a.registro.hostDaAbertura, aoEncerrar: a.registro.gravarEncerrada });
  assert.deepEqual(a.registro.sessoesDeFora().map((s) => s.encerrada), ["arquivada"]);
  const entrada = comSessoesDeFora(a.repo, CICLO, { filhas: [] }, { registro: a.registro, hosts: { orca } });
  assert.deepEqual(entrada.filhas.map((f) => [f.sessao, f.estado, f.aviso]), [["s-orca", "ARCHIVED", "T1-OK 0123abcd n1"]]);
});

test("sem a intenção gravada a sessão não se abre", (t) => {
  const a = ambiente(t);
  const orca = orcaDeFixture();
  const registro = { ...a.registro, gravarIntencao: quebra("log cheio") };
  const r = andar({ proximo: () => loteDeAbrir("lote1"), executar: () => assert.fail("o lote não é passo"), registro, hosts: { orca }, ...destinoDoAndar({ repo: a.repo, ciclo: CICLO, decl: a.decl, registro, git: a.git }) });
  assert.match(r.falhas[0].motivo, /log cheio/);
  assert.equal(orca.recebidos.length, 0);
});

test("task de host declarado fora do padrão sem registro de abertura nem de falha pergunta", () => {
  const vigiar = (hosts, registro = new Map()) =>
    regraVigia({
      ciclo: CICLO, hosts, aberturas: registro, fase: { id: "F1" }, autorizadas: new Set(["F1"]), reabrir: new Map(),
      tasks: [{ id: "T1", prazoMin: 60 }], voo: [{ t: { id: "T1", prazoMin: 60 }, r: { tentativa: 1, nonce: "n1", abertaEm: 1000 } }],
      filhas: [], agora: 1100, reinicioEm: null, feita: () => false, lerAviso: () => null, epoch: Number,
      estado: { falhas: new Map(), emVoo: new Map([["T1", {}]]), maxTent: new Map() },
      acao: (acao, alvo, tentativa, campos) => ({ acao, ...campos }),
    });
  const doOrca = { ciclo: { [CICLO]: "orca" } };
  const r = vigiar(doOrca);
  assert.deepEqual([r.acao, r.motivo, r.host, r.registro], ["perguntar", "abertura-sem-sessao", "orca", "nenhum"]);
  assert.equal(vigiar(doOrca, new Map([["T1/1", { estado: "falhou", host: "orca" }]])).acao, "reentregar");
  assert.equal(vigiar(null).acao, "reentregar");
});

test("reabrir sem falha na ação também encerra a sessão anterior, e o aviso do adaptador não se perde", (t) => {
  const a = cicloEmVoo(t);
  a.aberta();
  const orca = orcaDeFixture({ encerrar: () => ({ mortos: [], aviso: "a árvore ficou de pé" }) });
  const lote = { acao: "abrir", nonce: "l2", tarefas: [{ task: "T1", tentativa: 2, nonce: "n2" }] };
  const [c] = chamadasDoLote(lote, undefined, { hosts: { orca }, sessaoAberta: a.registro.sessaoAberta, aoEncerrar: a.registro.gravarEncerrada });
  assert.equal(c.avisoDoEncerrar, "a árvore ficou de pé");
  assert.deepEqual(a.registro.sessoesDeFora().map((s) => s.encerrada), ["arquivada"]);
});

test("a sessão que o desfazer não matou vai ao log e a tentativa não ganha falha", (t) => {
  const a = ambiente(t);
  const orca = orcaDeFixture({
    abrir: () => {
      throw Object.assign(new Error("sem auto"), { sessaoViva: "orca_session_id:s-viva" });
    },
  });
  const r = a.rodar(loteDeAbrir("lote1"), orca);
  assert.equal(r.falhas[0].motivo, "sem auto");
  assert.equal(a.falhas.length, 0);
  assert.deepEqual(a.registro.sessoesDeFora().map((s) => [s.sessao, s.encerrada]), [["s-viva", null]]);
});

test("o aviso que o host acabou de levar ao origin entra na filha, e o já respondido vira fim sem aviso", (t) => {
  const a = cicloEmVoo(t);
  a.aberta();
  const linha = "T1-FALHA pergunta classe:tecnica trabalho:parado n1";
  const ler = (respondidos) =>
    comSessoesDeFora(a.repo, CICLO, { filhas: [] }, { registro: { ...a.registro, avisosRespondidos: () => respondidos }, hosts: { orca: orcaDeFixture({ acompanhar: () => ({ leitura: "vivo", aviso: { sha: "abc", linha } }) }) } }).filhas[0];
  assert.deepEqual([ler([]).aviso, ler([]).leitura], [linha, undefined]);
  const respondida = ler([{ task: "T1", tentativa: 1, sha: "abc" }]);
  assert.deepEqual([respondida.aviso, respondida.leitura], [undefined, "ilegivel"]);
});

test("o archived declarado fica, e a sessão no log sem a lista filhas não reentrega", (t) => {
  const a = cicloEmVoo(t);
  a.aberta();
  const entrada = comSessoesDeFora(a.repo, CICLO, { filhas: [{ sessao: "s-orca", estado: "archived" }] }, { registro: a.registro, hosts: { orca: orcaQueLe("vivo") } });
  assert.equal(entrada.filhas[0].estado, "ARCHIVED");
  const r = a.passo(orcaQueLe("vivo"), undefined);
  assert.equal(r.acao, "esperar");
  const sem = proximo({ repo: a.repo, ciclo: CICLO, entrada: { agora: new Date((ABERTA + 300) * 1000).toISOString() }, registroDeHosts: { orca: orcaQueLe("vivo") } });
  assert.deepEqual([sem.acao, sem.motivo, sem.registro], ["perguntar", "abertura-sem-sessao", "sessao"]);
});
