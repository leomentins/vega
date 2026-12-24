/**
 * andar.test.mjs — o verbo `andar` (VEGA-43 T5, D-VEGA43-2, AC-VEGA43-1).
 * Pura: o `proximo` e a execução do passo são de fixture, com um log de ações e um plano mínimo.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { CLASSE_DA_ACAO, VERBO_DO_PASSO, andar, chamadasDoLote, classeDaAcao } from "../andar.mjs";
import { hostClaude } from "../hosts/claude.mjs";
import { hostDeDestino } from "../hosts/escolha.mjs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { comSessoesDeFora, destinoDoAndar, registroDoLog, responderAFilha, simProvadoDaTask } from "../conducao.mjs";
import { erradosDoAdaptador } from "../hosts/porta.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

/** Um `proximo` de fixture: devolve as ações da fila, uma por chamada. */
const fila = (acoes) => {
  let i = 0;
  return () => acoes[Math.min(i++, acoes.length - 1)];
};
const passo = (acao, n, extra = {}) => ({ acao, nonce: `n${n}`, fase: "F1", ...extra });

test("o andar emenda os passos sem decisão e para na ação de julgamento", () => {
  const rodados = [];
  const r = andar({
    proximo: fila([passo("herdar-autorizacao", 1), passo("empurrar-ramo", 2), passo("encerrar-sessao", 3), passo("perguntar", 4, { motivo: "plano-mudou" })]),
    executar: (a) => {
      rodados.push(a.acao);
      return { acao: a.acao, ok: true };
    },
  });
  assert.deepEqual(rodados, ["herdar-autorizacao", "empurrar-ramo", "encerrar-sessao"]);
  assert.equal(r.parou, "julgamento");
  assert.equal(r.ultima.acao, "perguntar");
  assert.equal(r.passos.length, 3);
});

test("uma ação de lote devolve as chamadas do host e para", () => {
  const rodados = [];
  const r = andar({
    proximo: fila([passo("empurrar-ramo", 1), passo("abrir", 2, { tarefas: [{ task: "T1", partida: "a" }, { task: "T2", partida: "b" }] }), passo("perguntar", 3)]),
    executar: (a) => (rodados.push(a.acao), { acao: a.acao }),
  });
  assert.deepEqual(rodados, ["empurrar-ramo"]);
  assert.equal(r.parou, "lote");
  assert.equal(r.chamadas.length, 2);
  assert.ok(r.chamadas.every((c) => c.ferramenta === "create_session"));
});

test("uma ação fora da tabela volta ao agente como julgamento", () => {
  assert.equal(classeDaAcao("acao-inventada"), "julgamento");
  const r = andar({ proximo: fila([passo("acao-inventada", 1)]), executar: () => assert.fail("não roda o que a tabela não conhece") });
  assert.equal(r.parou, "julgamento");
  assert.equal(r.passos.length, 0);
});

test("passo da tabela sem verbo próprio volta ao agente, sem rodar", () => {
  const r = andar({ proximo: fila([passo("trazer", 1, { task: "T1" })]), executar: () => assert.fail("o trazer tem parte do agente") });
  assert.equal(r.parou, "julgamento");
  assert.equal(r.motivo, "passo-com-parte-do-agente");
});

test("passo que falha para com o passo e o motivo", () => {
  const r = andar({ proximo: fila([passo("empurrar-ramo", 1), passo("encerrar-sessao", 2)]), executar: (a) => (a.acao === "empurrar-ramo" ? { erro: "push-recusado: sem rede" } : { acao: "ok" }) });
  assert.equal(r.parou, "passo-falhou");
  assert.equal(r.ultima.acao, "empurrar-ramo");
  assert.match(r.motivo, /push-recusado/);
});

test("o mesmo nonce depois de rodado para sem avanço, e a espera para na espera", () => {
  const r = andar({ proximo: fila([passo("empurrar-ramo", 1)]), executar: () => ({ acao: "ok" }) });
  assert.equal(r.parou, "sem-avanco");
  assert.equal(andar({ proximo: fila([passo("esperar", 1)]), executar: () => assert.fail() }).parou, "espera");
});

test("a tabela cobre as 27 ações da nota de passos e todo passo executável é da classe passo", () => {
  assert.equal(Object.keys(CLASSE_DA_ACAO).length, 27);
  for (const k of Object.keys(VERBO_DO_PASSO)) assert.equal(CLASSE_DA_ACAO[k], "passo", k);
  assert.deepEqual(chamadasDoLote(passo("arquivar", 1, { sessao: "s1" })).map((c) => c.ferramenta), ["archive_session"]);
});

test("o andar abre no host de destino da task e passa pasta, modelo e esforço", () => {
  const pedidos = [];
  const falso = { nome: "falso", naoDa: [], abrir: (p) => (pedidos.push(p), { ferramenta: "falso abrir", id: `id-${p.nonce}` }), acompanhar: () => ({}), avisar: () => ({}), encerrar: () => ({}) };
  const declaracao = { tipo: { mecanico: "falso" } };
  const tipoDe = { T1: "mecanico", T2: "julgamento", T3: "mecanico" };
  const tarefa = (task, n, extra = {}) => ({ task, nonce: `t${n}`, modelo: `m${n}`, esforco: "high", ...extra });
  const lote = passo("abrir", 1, { tarefas: [tarefa("T1", 1), tarefa("T2", 2), tarefa("T3", 3)] });
  const gravados = [];
  const r = andar({
    proximo: fila([lote]),
    executar: () => assert.fail("o lote não é passo"),
    registro: { feito: () => false, falhas: () => 0, emitido: () => false, gravar: (...a) => gravados.push(a) },
    hosts: { falso },
    hostDaTarefa: (t) => hostDeDestino("X-1", tipoDe[t.task], { hosts: declaracao, registro: { claude: hostClaude, falso } }),
    abrirNoDestino: (t) => {
      if (t.task === "T3") throw new Error("sem pasta");
      return { pedido: `partida ${t.task}`, pasta: `/arvores/${t.task}` };
    },
  });
  assert.equal(r.parou, "lote");
  assert.deepEqual(pedidos, [{ acao: "abrir", nonce: "t1", pedido: "partida T1", pasta: "/arvores/T1", modelo: "m1", esforco: "high" }]);
  assert.deepEqual(r.chamadas.map((c) => [c.ferramenta, c.feita ?? false]), [["falso abrir", true], ["create_session", false]]);
  // Sem declaração para o tipo, a chamada é a de hoje.
  assert.deepEqual(r.chamadas[1], { ferramenta: "create_session", acao: "abrir", nonce: "n1", argumento: lote.tarefas[1] });
  assert.deepEqual(r.falhas, [{ falhou: true, task: "T3", host: "falso", motivo: "sem pasta" }]);
  assert.equal(gravados[0][1], "emitido");
});

// ── T49: o host indisponível, ocupado, sem publicação, a condutora do app, a adoção e a pergunta ─────

const CICLO = "TESTE-1-app";

/** Um adaptador "app" de fixture: um agente por vez, sem publicação, adota. */
function appDeFixture(extra = {}) {
  const abertos = [];
  return {
    abertos,
    nome: "app",
    naoDa: [],
    semPublicacao: true,
    adota: true,
    antesDeAbrir: ({ nonce }) => (abertos.some((p) => p.nonce !== nonce) ? { estado: "ocupado", motivo: "há operária aberta" } : { estado: "livre" }),
    abrir: (p) => (abertos.push(p), { ferramenta: "app abrir", id: `s-${p.nonce}` }),
    acompanhar: () => ({ leitura: "vivo" }),
    avisar: () => ({}),
    encerrar: () => ({ mortos: [1] }),
    ...extra,
  };
}

const registroDeFixture = () => {
  const gravados = [];
  return { gravados, feito: () => false, falhas: () => 0, emitido: () => false, gravar: (...a) => gravados.push(a) };
};

const tarefaDoApp = (n) => ({ task: `T${n}`, tentativa: 1, nonce: `t${n}`, modelo: "m", esforco: "high" });

/** O `andar` com um lote de fixture: todas as tasks com destino no app, salvo o que a opção disser. */
function rodarLote(tarefas, app, opcoes = {}) {
  const registro = registroDeFixture();
  const preparadas = [];
  const r = andar({
    proximo: fila([passo("abrir", 1, { tarefas })]),
    executar: () => assert.fail("o lote não é passo"),
    registro,
    hosts: { app },
    hostDaTarefa: () => "app",
    abrirNoDestino: (t) => (preparadas.push(t.task), { pedido: `partida ${t.task}`, pasta: `/arvores/${t.task}`, desfazer: () => assert.fail("nada a desfazer") }),
    instanciaDaTask: () => ({ publicacao: [], simProprio: null }),
    ...opcoes,
  });
  return { r, registro, preparadas };
}

test("o host indisponível não grava falha nem emitido", () => {
  const app = appDeFixture({ antesDeAbrir: () => ({ estado: "indisponivel", motivo: "o PC está com a tela bloqueada" }) });
  const { r, registro, preparadas } = rodarLote([tarefaDoApp(1)], app);
  assert.equal(r.parou, "host-indisponivel");
  assert.match(r.motivo, /tela bloqueada/);
  assert.deepEqual([registro.gravados, preparadas, app.abertos, r.falhas], [[], [], [], undefined]);
  // A pergunta do host (a cota) para com ela, também sem abrir.
  const cota = appDeFixture({ antesDeAbrir: () => ({ estado: "perguntar", motivo: "cota", pergunta: { motivo: "cota-curta" } }) });
  const p = rodarLote([tarefaDoApp(1)], cota);
  assert.deepEqual([p.r.parou, p.r.pergunta, p.registro.gravados], ["host-pergunta", { motivo: "cota-curta" }, []]);
  // Opcional de tipo errado é adaptador inválido; sem os opcionais (Claude) segue igual.
  assert.match(erradosDoAdaptador({ ...appDeFixture(), adota: "sim" }).join(), /adota/);
  assert.deepEqual(erradosDoAdaptador(hostClaude), []);
});

test("a task de publicação é recusada pelo destino antes de abrir a primeira do lote", () => {
  const app = appDeFixture({ antesDeAbrir: undefined });
  const ordem = [];
  const { r, preparadas } = rodarLote([tarefaDoApp(1), tarefaDoApp(2)], app, {
    instanciaDaTask: (t) => (ordem.push([t.task, app.abertos.length]), { publicacao: t.task === "T2" ? ["db push"] : [], simProprio: null }),
  });
  assert.deepEqual(ordem, [["T1", 0], ["T2", 0]]);
  assert.deepEqual(preparadas, ["T1"]);
  assert.equal(r.falhas.length, 1);
  assert.match(r.falhas[0].motivo, /T2 publica \(db push\) e o host app não abre publicação/);
  assert.ok(r.chamadas.every((c) => c.ferramenta !== "create_session"), "nunca cai calada no Claude");
  // Plano que não se lê recusa.
  const ilegivel = rodarLote([tarefaDoApp(1)], appDeFixture(), { instanciaDaTask: () => { throw new Error("plano torto"); } });
  assert.deepEqual([ilegivel.preparadas, ilegivel.registro.gravados], [[], []]);
  assert.match(ilegivel.r.falhas[0].motivo, /plano torto/);
});

test("a segunda task do host ocupado espera sem falhar", () => {
  const app = appDeFixture();
  const { r, preparadas, registro } = rodarLote([tarefaDoApp(1), tarefaDoApp(2)], app);
  assert.deepEqual([r.parou, preparadas, r.falhas], ["lote", ["T1"], undefined]);
  assert.deepEqual(r.adiadas.map((c) => [c.task, c.motivo]), [["T2", "há operária aberta"]]);
  assert.equal(registro.gravados[0][1], "emitido");
  // No `andar` seguinte, com o host ainda ocupado, nada sai e o lote não vira `emitido`.
  const depois = rodarLote([tarefaDoApp(2)], app);
  assert.deepEqual([depois.r.parou, depois.r.chamadas, depois.r.falhas, depois.registro.gravados], ["host-ocupado", [], undefined, []]);
});

test("a condutora do app abre a operária e a herdeira pelo adaptador", () => {
  const app = appDeFixture();
  const base = { condutora: app, pastaDaCondutora: "/arvores/ciclo" };
  const operaria = rodarLote([tarefaDoApp(1)], app, base);
  assert.equal(operaria.r.chamadas[0].feita, true);

  for (const acao of ["criar-condutora", "passar"]) {
    const antes = app.abertos.length;
    const r = andar({ proximo: fila([passo(acao, acao, { texto: `Conduzir — ${acao}`, modelo: "mx", esforco: "high" })]), executar: () => assert.fail(), hosts: { app }, ...base });
    assert.equal(r.parou, "lote", acao);
    assert.deepEqual(app.abertos.slice(antes), [{ acao, nonce: `n${acao}`, pedido: `Conduzir — ${acao}`, pasta: "/arvores/ciclo", modelo: "mx", esforco: "high" }]);
    assert.equal(r.chamadas[0].ferramenta, "app abrir");
  }

  const noClaude = rodarLote([tarefaDoApp(1), tarefaDoApp(2)], appDeFixture(), { ...base, hostDaTarefa: (t) => (t.task === "T2" ? "claude" : "app") });
  assert.equal(noClaude.r.parou, "destino-sem-ferramenta");
  assert.match(noClaude.r.motivo, /T2 tem destino no claude/);
  assert.deepEqual([noClaude.preparadas, noClaude.registro.gravados], [[], []]);
});

test("a task que pede sim próprio só abre no app com o sim provado noutro", () => {
  const instanciaDaTask = () => ({ publicacao: [], simProprio: "caminho-clinico" });
  const sem = rodarLote([tarefaDoApp(1)], appDeFixture(), { instanciaDaTask });
  assert.deepEqual(sem.preparadas, []);
  assert.match(sem.r.falhas[0].motivo, /sim provado noutro app/);
  const com = rodarLote([tarefaDoApp(1)], appDeFixture(), { instanciaDaTask, simProvado: () => true });
  assert.deepEqual(com.preparadas, ["T1"]);

  // A prova: a pergunta `task-sensivel` deste ciclo, que nomeia a task, respondida "sim" por origem humana.
  const id = "p-0123456789abcdef";
  const registro = (troca = {}, ab = {}) => ({
    perguntaDoAutorizar: () => ({
      origem: "digitado",
      escolhas: [{ letra: "a" }],
      abertura: { pergunta_id: id, ciclo: CICLO, ponteiro: "conducao:task-sensivel:x", itens: [{ titulo: "T1 toca laudo", opcoes: [{ letra: "a", texto: "sim" }, { letra: "b", texto: "não" }] }], ...ab },
      ...troca,
    }),
  });
  const provado = (perguntas, task = "T1", aprovacoes = [{ task, pergunta: id }]) => simProvadoDaTask({ ciclo: CICLO, task, aprovacoes, perguntas });
  assert.equal(provado(registro()), true);
  assert.equal(provado(registro({ origem: "relatado" })), false);
  assert.equal(provado(registro({ escolhas: [{ letra: "b" }] })), false);
  assert.equal(provado(registro({}, { ciclo: "OUTRO" })), false);
  assert.equal(provado(registro({}, { ponteiro: "autorizar-ciclo:F1" })), false);
  assert.equal(provado(registro(), "T2"), false);
  assert.equal(provado(registro(), "T1", [{ task: "T1", nonce: "n" }]), false);
  assert.equal(provado(null), false);
});

/** Repositório real com origin, log e cache próprios. */
function ambiente(t) {
  const raiz = pastaTemporaria("andar-app-");
  const [origem, repo] = [path.join(raiz, "origin.git"), path.join(raiz, "repo")];
  execFileSync("git", ["init", "-q", "--bare", origem]);
  execFileSync("git", ["init", "-q", "-b", "ciclo-teste", repo]);
  const g = (...a) => execFileSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", ...a], { encoding: "utf8" }).trim();
  g("commit", "-q", "--allow-empty", "-m", "base");
  g("remote", "add", "origin", origem);
  const cacheAntes = process.env.XDG_CACHE_HOME;
  process.env.XDG_CACHE_HOME = path.join(raiz, "cache");
  t.after(() => {
    if (cacheAntes === undefined) delete process.env.XDG_CACHE_HOME;
    else process.env.XDG_CACHE_HOME = cacheAntes;
  });
  const decl = { pastaDoLog: path.join(raiz, "log") };
  const registro = registroDoLog({ ciclo: CICLO, decl });
  return { repo, g, registro, decl };
}

test("a tentativa já aberta no app é adotada em vez de recusada", (t) => {
  const a = ambiente(t);
  const marcador = a.g("rev-parse", "HEAD");
  const falhas = [];
  const git = {
    abrir: ({ task, tentativa, nonce }) => ({ acao: "aberta", ciclo: CICLO, task, tentativa, nonce, marcador, partida: "partida", jaAberta: true }),
    registrarFalha: (f) => (falhas.push(f), { acao: "falha-registrada", ciclo: CICLO }),
  };
  const rodar = (app, nonce) => {
    const registroDeHosts = { claude: hostClaude, app };
    const destino = destinoDoAndar({ repo: a.repo, ciclo: CICLO, decl: a.decl, registro: a.registro, git, env: {}, registroDeHosts });
    return andar({ proximo: fila([passo("abrir", nonce, { tarefas: [tarefaDoApp(1)] })]), executar: () => assert.fail(), registro: a.registro, hosts: registroDeHosts, ...destino, hostDaTarefa: () => "app", instanciaDaTask: () => ({ publicacao: [], simProprio: null }) });
  };
  a.registro.gravarAbertura({ task: "T1", tentativa: 1, nonce: "t1", host: "app", sessao: "s-t1" });

  // Host sem `adota` recusa como sempre.
  const recusado = rodar(appDeFixture({ adota: undefined }), "r");
  assert.match(recusado.falhas[0].motivo, /já estava aberta/);
  // Adoção que não dá não vira falha da tentativa.
  const fora = rodar(appDeFixture({ abrir: () => { throw new Error("PC fora"); } }), "f");
  assert.match(fora.falhas[0].motivo, /PC fora/);
  assert.deepEqual(falhas, []);
  const app = appDeFixture();
  const r = rodar(app, "a");
  assert.equal(r.falhas, undefined);
  assert.deepEqual([r.chamadas[0].id, app.abertos.length], ["s-t1", 1]);
});

test("a pergunta respondida à operária de fora não volta no proximo, e a nova volta", (t) => {
  const a = ambiente(t);
  const linha = "T1-FALHA pergunta classe:tecnica trabalho:parado t1";
  let pai = a.g("rev-parse", "HEAD");
  const avisar = () => {
    pai = a.g("commit-tree", "HEAD^{tree}", "-p", pai, "-m", linha, "-m", `ordem ${pai}`);
    a.g("push", "-q", "origin", `${pai}:refs/conducao-aviso/${CICLO}/T1/1`);
  };
  const enviadas = [];
  let quebra = true;
  const app = appDeFixture({
    avisar: (p) => {
      if (quebra) throw new Error("app fechado");
      enviadas.push(p);
      return {};
    },
  });
  a.registro.gravarAbertura({ task: "T1", tentativa: 1, nonce: "t1", host: "app", sessao: "s-t1" });
  const avisoNaEntrada = () => comSessoesDeFora(a.repo, CICLO, { filhas: [] }, { registro: a.registro, hosts: { app } }).filhas[0].aviso;
  const responder = () => responderAFilha({ repo: a.repo, ciclo: CICLO, task: "T1", tentativa: 1, texto: "siga pela opção a", registro: a.registro, hosts: { app } });

  avisar();
  assert.equal(avisoNaEntrada(), linha);
  assert.throws(responder, /app fechado/);
  assert.equal(avisoNaEntrada(), linha, "envio que falha não grava nada");
  quebra = false;
  assert.equal(responder().acao, "filha-respondida");
  assert.deepEqual(enviadas, [{ acao: "pergunta-da-filha", nonce: "t1", id: "s-t1", mensagem: "siga pela opção a" }]);
  assert.equal(avisoNaEntrada(), undefined);
  // O aviso que quem conduz ainda declara na entrada também sai.
  const declarada = comSessoesDeFora(a.repo, CICLO, { filhas: [{ sessao: "s-t1", task: "T1", aviso: linha }] }, { registro: a.registro, hosts: { app } });
  assert.equal(declarada.filhas[0].aviso, undefined);
  // Aviso novo, mesmo com a linha igual, volta a entrar.
  avisar();
  assert.equal(avisoNaEntrada(), linha);
});
