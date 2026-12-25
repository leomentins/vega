/**
 * linha.test.mjs — a linha por despacho (VEGA-40 T12, AC-VEGA40-5, AC-VEGA40-7).
 *
 * Forma da linha (lista fechada, sem `prompt` nem `description`), destino padrão, destino do
 * adaptador, o guard com destino que lança ou demora (mesma decisão), a linha `[modelo]` herdada
 * trocada e o `servido` achando a linha pelo nonce da ação.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CHAVES, TIMEOUT_DO_DESTINO_MS, arquivoPadrao, destinoPadrao, gravarSincrono, jeitoDaEstacao, montarLinha } from "../linha.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const VEGA = path.resolve(AQUI, "..", "..", "..");
const GUARD = path.join(VEGA, "hooks", "despacho-guard.js");
const CONDUCAO = path.join(VEGA, "scripts", "conducao", "conducao.mjs");
const PROJETO_DE_TESTE = path.join(VEGA, "scripts", "conducao", "__tests__", "fixtures", "projeto-de-teste");
const SENTINELA = "FRASE-SENTINELA-DO-PEDIDO-7731";
const COORD =
  "Coordenadas: estrago=desfaz_no_git/ramo_do_ciclo · etapa=execucao/task · quem_decide=engenharia/operador_da_sessao · o_que_toca=harness";
const ESCADA = {
  claude: {
    mecanico: { model: "haiku", effort: ["low", "medium", "high"] },
    parecer: { model: "sonnet", effort: ["low", "medium", "high"] },
    critico: { model: "opus", effort: ["low", "medium", "high", "xhigh", "max"] },
    inherit: { model: "inherit" },
  },
};
// Quem prova o prazo é o modo `lento`, com o prazo real; o resto não pode depender da carga da máquina.
process.env.VEGA_LINHA_PRAZO_MS = "60000";
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

/** O repositório de teste, com um adaptador cujo destino grava em `LINHA_ARQ` e obedece a `LINHA_MODO`. */
function repoDeTeste() {
  const raiz = pastaTemporaria("linha-repo-");
  cpSync(PROJETO_DE_TESTE, raiz, { recursive: true });
  mkdirSync(path.join(raiz, ".claude", "agents"), { recursive: true });
  writeFileSync(path.join(raiz, ".claude", "agents", "code-reviewer.md"), "---\nname: code-reviewer\nmodel: sonnet\n---\n");
  appendFileSync(
    path.join(raiz, ".altair", "canonico.mjs"),
    `
import * as __fs from "node:fs";
export const despachoDoProjeto = {
  hostDaConducao: "claude",
  tipoPorClasse: {},
  escadaDoHost: (host) => (${JSON.stringify(ESCADA)})[host],
  async destinoDaLinha(l) {
    const m = process.env.LINHA_MODO;
    if (m === "lanca") throw new Error("destino quebrado");
    if (m === "lento") await new Promise((r) => setTimeout(r, 60000));
    __fs.appendFileSync(process.env.LINHA_ARQ, JSON.stringify(l) + "\\n");
  },
  acharDespacho(n) {
    try {
      const l = __fs.readFileSync(process.env.LINHA_ARQ, "utf8").split("\\n").filter(Boolean).map((x) => JSON.parse(x)).find((x) => x.tipo === "pedido" && x.nonce === n);
      return l ? l.despacho_id : null;
    } catch {
      return null;
    }
  },
};
`,
  );
  return raiz;
}
const RAIZ = repoDeTeste();
process.on("exit", () => rmSync(RAIZ, { recursive: true, force: true }));

const lerLinhas = (arq) =>
  existsSync(arq) ? readFileSync(arq, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];

/** As linhas que o destino perdeu e o guard guardou no arquivo local. */
const lerGuardadas = (pasta) => (existsSync(pasta) ? readdirSync(pasta).flatMap((f) => lerLinhas(path.join(pasta, f))) : []);

/** O guard como hook, num processo, com o destino do adaptador de teste no modo dado. */
function rodarGuard(toolInput, modo) {
  const dir = pastaTemporaria("linha-g-");
  const arq = path.join(dir, "destino.jsonl");
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ tool_name: "Agent", tool_input: toolInput }),
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: RAIZ, ALTAIR_CONDUCAO_LOG_DIR: dir, XDG_STATE_HOME: path.join(dir, "xdg"), LINHA_ARQ: arq, LINHA_MODO: modo ?? "", SISTOLI_HOST: "claude", ...(modo === "lento" ? { VEGA_LINHA_PRAZO_MS: "" } : {}) },
  });
  const log = path.join(dir, "despacho-guard.log");
  return { r, arq, dir, ms: Date.now() - t0, log: lerLinhas(log), linhas: lerLinhas(arq), guardadas: lerGuardadas(path.join(dir, "xdg", "vega", "despachos")) };
}

const PEDIDO = {
  subagent_type: "general-purpose",
  model: "sonnet",
  effort: "medium",
  description: `d ${SENTINELA}`,
  prompt: `faça isto ${SENTINELA}\n${COORD}\nnonce da ação aaaa1111aaaa1111`,
};
const decisao = (r) => ({ code: r.status, stdout: r.stdout.replace(new RegExp(UUID, "g"), "<id>") });

test("forma da linha: só as chaves da lista, sem prompt nem description, coordenadas conferidas", () => {
  const linha = montarLinha({
    prompt: SENTINELA,
    description: SENTINELA,
    extra: SENTINELA,
    despacho_id: "6f1c2d3e-0000-4000-8000-000000000001",
    nonce: "aaaa1111aaaa1111",
    host: "claude",
    "gen_ai.request.model": "sonnet",
    "gen_ai.request.reasoning.level": "medium",
    coordenadas: { estrago: "desfaz_no_git/ramo_do_ciclo", etapa: "execucao/task", quem_decide: "engenharia/operador_da_sessao", o_que_toca: "harness" },
  });
  assert.deepEqual(Object.keys(linha), [...CHAVES]);
  assert.equal(JSON.stringify(linha).includes(SENTINELA), false);
  assert.equal(linha.tipo, "pedido");
  assert.equal(linha["gen_ai.usage.reasoning_tokens"], null);
  assert.equal(linha.coordenadas.estrago, "desfaz_no_git/ramo_do_ciclo");
  const ruim = montarLinha({ coordenadas: { estrago: SENTINELA, etapa: "x", quem_decide: "y", o_que_toca: "z" }, nonce: SENTINELA, despacho_id: SENTINELA });
  assert.equal(ruim.coordenadas, null);
  // campo a campo: o errado sai sozinho, e a espécie desconhecida vale pelo gênero
  const parcial = montarLinha({ coordenadas: { estrago: "desfaz_no_git/ramo_hotfix", etapa: SENTINELA, o_que_toca: "harness" } });
  assert.deepEqual(parcial.coordenadas, { estrago: "desfaz_no_git", o_que_toca: "harness" });
  assert.equal(ruim.nonce, null);
  assert.equal(ruim.despacho_id, null);
  assert.equal(JSON.stringify(ruim).includes(SENTINELA), false);
});

test("destino padrão: JSONL em $XDG_STATE_HOME/vega/despachos/<projeto>.jsonl, com ~/.local/state sem XDG", () => {
  const dir = pastaTemporaria("linha-xdg-");
  try {
    const destino = destinoPadrao({ projeto: "meu-projeto", env: { XDG_STATE_HOME: dir } });
    assert.equal(destino.arquivo, path.join(dir, "vega", "despachos", "meu-projeto.jsonl"));
    const linha = montarLinha({ despacho_id: "6f1c2d3e-0000-4000-8000-000000000002", nonce: "bbbb2222bbbb2222", host: "claude" });
    destino.gravar(linha);
    assert.deepEqual(lerLinhas(destino.arquivo), [linha]);
    assert.equal(destino.acharDespacho("bbbb2222bbbb2222"), linha.despacho_id);
    assert.equal(destino.acharDespacho("cccc3333cccc3333"), null);
    assert.equal(arquivoPadrao({ projeto: "p", env: {} }), path.join(os.homedir(), ".local", "state", "vega", "despachos", "p.jsonl"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("o destino do adaptador recebe a linha montada", () => {
  const dir = pastaTemporaria("linha-dest-");
  try {
    const arq = path.join(dir, "d.jsonl");
    const r = gravarSincrono({ despacho_id: "6f1c2d3e-0000-4000-8000-000000000003", host: "claude", prompt: SENTINELA }, { raiz: RAIZ, env: { ...process.env, LINHA_ARQ: arq } });
    assert.equal(r.ok, true);
    const [l] = lerLinhas(arq);
    assert.equal(l.despacho_id, "6f1c2d3e-0000-4000-8000-000000000003");
    assert.equal(l.host, "claude");
    assert.equal(JSON.stringify(l).includes(SENTINELA), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("guard: destino que lança ou demora sai com a mesma decisão; a linha-perdida não leva o pedido", () => {
  const normal = rodarGuard(PEDIDO, "");
  const lanca = rodarGuard(PEDIDO, "lanca");
  const lento = rodarGuard(PEDIDO, "lento");
  try {
    assert.equal(normal.r.status, 0, normal.r.stderr);
    assert.equal(normal.linhas.length, 1);
    assert.equal(normal.linhas[0].nonce, "aaaa1111aaaa1111");
    assert.equal(normal.linhas[0].quem_despachou, "Agent");
    assert.equal(normal.linhas[0]["gen_ai.request.model"], "sonnet");
    assert.equal(normal.linhas[0]["gen_ai.request.reasoning.level"], "medium");
    assert.equal(JSON.stringify(normal.linhas).includes(SENTINELA), false);
    assert.deepEqual(decisao(lanca.r), decisao(normal.r));
    assert.deepEqual(decisao(lento.r), decisao(normal.r));
    const perdida = (x) => x.log.filter((e) => e.acao === "linha-perdida");
    assert.equal(perdida(normal).length, 0);
    assert.equal(normal.guardadas.length, 0, "linha gravada não se duplica no arquivo local");
    assert.equal(perdida(lanca).length, 1);
    assert.equal(perdida(lanca)[0].motivo, "exit");
    assert.equal(perdida(lento).length, 1);
    assert.equal(perdida(lento)[0].motivo, "timeout");
    for (const x of [lanca, lento]) {
      assert.deepEqual(Object.keys(perdida(x)[0]).sort(), ["acao", "despacho_id", "motivo", "ts"]);
      assert.equal(JSON.stringify(x.log).includes(SENTINELA), false);
      // a linha perdida fica no arquivo local, inteira e sem o texto do pedido
      assert.equal(x.guardadas.length, 1);
      assert.equal(x.guardadas[0].despacho_id, perdida(x)[0].despacho_id);
      assert.equal(x.guardadas[0].nonce, "aaaa1111aaaa1111");
      assert.equal(x.guardadas[0].coordenadas.o_que_toca, "harness");
      assert.equal(JSON.stringify(x.guardadas).includes(SENTINELA), false);
    }
    // O destino dorme 60 s: a folga até 30 s é da máquina carregada, nunca da espera.
    assert.ok(lento.ms < 30000, `o guard esperou o destino lento: ${lento.ms} ms`);
  } finally {
    for (const x of [normal, lanca, lento]) rmSync(x.dir, { recursive: true, force: true });
  }
});

test("o prazo do destino no guard cabe com folga no timeout de 5 s do hook, e é o mesmo do linha.mjs", () => {
  const doGuard = Number(/^const PRAZO_DO_DESTINO_MS = (\d+);$/m.exec(readFileSync(GUARD, "utf8"))?.[1]);
  assert.equal(doGuard, TIMEOUT_DO_DESTINO_MS);
  assert.ok(doGuard <= 3000, `prazo de ${doGuard} ms: o hook morreria antes de gravar a linha-perdida`);
});

test("guard: prompt com uma linha [modelo] antiga não é reescrito; o despacho_id novo vai a quem despacha", () => {
  const velho = "11111111-1111-4111-8111-111111111111";
  const { model: _m, ...semModelo } = PEDIDO; // a nota com o id só sai quando o modelo não foi escrito
  const x = rodarGuard({ ...semModelo, subagent_type: "code-reviewer", prompt: `${PEDIDO.prompt}\n\n---\n[modelo] Você nasce em \`opus\` — tier antigo. Despacho \`${velho}\`.` }, "");
  try {
    assert.equal(x.r.status, 0, x.r.stderr);
    const o = JSON.parse(x.r.stdout).hookSpecificOutput;
    assert.equal(o.updatedInput, undefined, "nunca reescreve a entrada");
    const id = x.linhas[0].despacho_id;
    assert.match(id, UUID);
    assert.notEqual(id, velho);
    assert.ok(o.additionalContext.includes(`Despacho \`${id}\``));
    assert.equal(o.additionalContext.includes(velho), false);
  } finally {
    rmSync(x.dir, { recursive: true, force: true });
  }
});

test("servido com o nonce de uma ação acha a linha dela e a completa; sem linha, avisa linha-perdida e sai 0", () => {
  const dir = pastaTemporaria("linha-servido-");
  try {
    const arq = path.join(dir, "d.jsonl");
    const env = { ...process.env, ALTAIR_CONDUCAO_LOG_DIR: dir, LINHA_ARQ: arq, LINHA_MODO: "" };
    const id = "6f1c2d3e-0000-4000-8000-000000000004";
    assert.equal(gravarSincrono({ despacho_id: id, nonce: "bbbb2222bbbb2222", host: "claude" }, { raiz: RAIZ, env }).ok, true);
    const servido = (nonce) =>
      spawnSync(process.execPath, [CONDUCAO, "servido", "--ciclo", "TESTE-1-linha", "--quando", "2026-12-16T10:00:00.000Z", "--repo", RAIZ, "--sessao", "session_01X", "--nonce", nonce, "--modelo", "claude-sonnet-5-5", "--esforco", "medium"], { encoding: "utf8", env });
    const ok = servido("bbbb2222bbbb2222");
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(JSON.parse(ok.stdout).avisoLinha, undefined);
    const completa = lerLinhas(arq).find((l) => l.tipo === "servido");
    assert.equal(completa.despacho_id, id);
    assert.equal(completa["gen_ai.response.model"], "claude-sonnet-5-5");
    const sem = servido("dddd4444dddd4444");
    assert.equal(sem.status, 0, sem.stderr);
    assert.match(JSON.parse(sem.stdout).avisoLinha, /^linha-perdida/);
    assert.equal(lerLinhas(arq).filter((l) => l.tipo === "servido").length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a classe do projeto (`harness/C5`) passa com as espécies do adaptador; sem elas a linha guarda o gênero", () => {
  const coordenadas = { estrago: "desfaz_no_git/ramo_do_ciclo", etapa: "execucao/task", quem_decide: "engenharia/operador_da_sessao", o_que_toca: "harness/C5" };
  const especies = { o_que_toca: { harness: ["C5"] } };
  assert.deepEqual(montarLinha({ coordenadas }).coordenadas, { ...coordenadas, o_que_toca: "harness" });
  assert.deepEqual(montarLinha({ coordenadas }, { especies }).coordenadas, coordenadas);
});

test("jeito: aceito na lista, fora dela vira nulo, e a declaração da estação só diz orquestrado ou a_mao", () => {
  for (const j of ["conduzido", "orquestrado", "a_mao"]) assert.equal(montarLinha({ jeito: j }).jeito, j);
  assert.equal(montarLinha({ jeito: "qualquer" }).jeito, null);
  assert.equal(montarLinha({}).jeito, null);
  const dir = pastaTemporaria("zz-test-vega41-");
  try {
    const decl = path.join(dir, "jeito");
    assert.equal(jeitoDaEstacao({ jeitoPath: decl }), null, "sem declaração");
    for (const [escrito, esperado] of [["a_mao\n", "a_mao"], ["orquestrado", "orquestrado"], ["conduzido", null], ["lixo", null]]) {
      writeFileSync(decl, escrito);
      assert.equal(jeitoDaEstacao({ jeitoPath: decl }), esperado, escrito);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
