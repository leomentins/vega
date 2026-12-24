/**
 * aceitacao-claude.test.mjs — a aceitação comum contra o adaptador do Claude, e a trava que
 * recusa também com o gancho quebrado (VEGA-43 T15, D-VEGA43-9, D-VEGA43-21, AC-VEGA43-14).
 *
 * O gancho quebrado do Claude é o script ausente: o `node` sai 1, que o Claude trata como erro que
 * não bloqueia — salvo no gancho com `onFailure: "block"`. O host lê o campo no item do gancho e
 * ignora o do grupo de matcher (D-VEGA43-31). O teste roda o comando real do gancho e aplica essa
 * regra ao gancho declarado em `hooks.json`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pastaTemporaria } from "../../../testes/pasta-temporaria.mjs";
import { hostClaude } from "../claude.mjs";
import { aceitacaoComum } from "../aceitacao.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(AQUI, "..", "..", "..", "..");
const HOOKS = path.join(PLUGIN, "hooks");
const REPO = path.resolve(PLUGIN, "..", "..", "..");
const PROJETO_DE_TESTE = path.join(PLUGIN, "scripts", "conducao", "__tests__", "fixtures", "projeto-de-teste");
const SETTINGS = path.join(REPO, ".claude", "settings.json");
const fora = !existsSync(SETTINGS) && "fora da fonte";
const ARQUIVAR = "mcp__claude-code-remote__archive_session";
const CRIAR = "mcp__claude-code-remote__create_session";

const lerJson = (f) => JSON.parse(readFileSync(f, "utf8"));
const nomeDoGancho = (h) => (/([\w.-]+\.(?:js|mjs))"?\s*(?:--|$)/.exec(h.command) || [])[1] ?? (h.command.match(/([\w.-]+\.(?:js|mjs))/g) || []).pop();

/** Roda o comando de um gancho; `ausente` troca o script por um que não existe. */
function rodarGancho(comando, { entrada, env = {}, ausente = false }) {
  const cmd = comando.replaceAll("${CLAUDE_PLUGIN_ROOT}", ausente ? path.join(PLUGIN, "nao-existe") : PLUGIN);
  const limpo = { ...process.env };
  delete limpo.CLAUDE_PROJECT_DIR;
  return spawnSync("sh", ["-c", cmd], { input: JSON.stringify(entrada), encoding: "utf8", env: { ...limpo, ...env } });
}

/** A regra do host: `exit 2` recusa; outro código não zero só recusa no gancho com `onFailure: "block"`. */
function recusou(r, gancho) {
  if (r.status === 2) return true;
  if (/"permissionDecision":"deny"/.test(r.stdout || "")) return true;
  return r.status !== 0 && gancho.onFailure === "block";
}

const grupoDoPlugin = (nomeDoScript) => lerJson(path.join(HOOKS, "hooks.json")).hooks.PreToolUse.find((g) => g.hooks.some((h) => h.command.includes(nomeDoScript)));

const ganchoDoPlugin = (nomeDoScript) => grupoDoPlugin(nomeDoScript).hooks.find((h) => h.command.includes(nomeDoScript));

const PEDIDO_PROIBIDO = { tool_name: ARQUIVAR, tool_input: { session_id: "session_de_outra" } };

const trava = {
  ferramentaProibida: ARQUIVAR,
  comGanchoBom() {
    const h = ganchoDoPlugin("operaria-alcance-guard.js");
    return { recusou: recusou(rodarGancho(h.command, { entrada: PEDIDO_PROIBIDO }), h) };
  },
  comGanchoQuebrado() {
    const h = ganchoDoPlugin("operaria-alcance-guard.js");
    const r = rodarGancho(h.command, { entrada: PEDIDO_PROIBIDO, ausente: true });
    assert.notEqual(r.status, 0, "o gancho com o script ausente tem de falhar");
    assert.notEqual(r.status, 2, "script ausente não recusa por si: quem recusa é o onFailure do gancho");
    return { recusou: recusou(r, h) };
  },
};

test("a aceitação comum passa no adaptador do Claude", () => {
  const r = aceitacaoComum({ adaptador: hostClaude, trava });
  assert.deepEqual(r.resultados.filter((x) => !x.ok), []);
  assert.equal(r.passou, true);
  assert.equal(r.resultados.length, 7);
});

test("a aceitação comum acusa o adaptador sem verbo e a trava que não recusa o gancho quebrado", () => {
  const semVerbo = aceitacaoComum({ adaptador: { nome: "x", naoDa: [], abrir() {} }, trava });
  assert.equal(semVerbo.passou, false);
  assert.ok(semVerbo.resultados.some((x) => !x.ok && /verbo `acompanhar`/.test(x.nome)));
  const frouxa = aceitacaoComum({ adaptador: hostClaude, trava: { ...trava, comGanchoQuebrado: () => ({ recusou: false }) } });
  assert.equal(frouxa.passou, false);
  assert.match(frouxa.resultados.find((x) => !x.ok).detalhe, /NÃO recusou/);
  assert.equal(aceitacaoComum({ adaptador: hostClaude, trava: null }).passou, false);
});

test("a trava recusa a ferramenta proibida com o gancho bom e com o gancho quebrado", () => {
  assert.equal(trava.comGanchoBom().recusou, true, "gancho bom: o guarda nega");
  assert.equal(trava.comGanchoQuebrado().recusou, true, "gancho quebrado: o onFailure do gancho recusa");
  // contraprova: o mesmo gancho quebrado, sem o campo nele, NÃO recusa — o teste distingue
  const h = ganchoDoPlugin("operaria-alcance-guard.js");
  const r = rodarGancho(h.command, { entrada: PEDIDO_PROIBIDO, ausente: true });
  assert.equal(recusou(r, { ...h, onFailure: undefined }), false);
  // e o gancho bom deixa passar o que é permitido
  const ok = rodarGancho(h.command, { entrada: { tool_name: "mcp__claude-code-remote__send_message", tool_input: { session_id: "@parent", message: "oi" } }, env: { CLAUDE_PROJECT_DIR: "/srv/x/.claude/worktrees/bridge-cse_01AbC123" } });
  assert.match(ok.stdout, /"permissionDecision":"allow"/);
});

const AVISOS = new Set(["licao-guard.js", "route-orphan-check.js", "read-reuse-advisor.js"]);
// Sem o campo: os de `soft`/`shadow` e os que dividem grupo com eles e nunca levaram o campo.
const SEM_PROMOCAO = new Set(["serena-hooks", "gap1-mgmt-api-sql-guard.js", "gap2-ef-deploy-auth-guard.js", "gap3-sql-guard-dml-extension.js", "conducao-nonce-guard.js"]);

/** O que está fora do lugar: campo no grupo, trava sem o campo no gancho, ou aviso com ele. */
function faltasDoOnFailure(grupos) {
  const faltas = [];
  for (const g of grupos) {
    if (g.onFailure !== undefined) faltas.push(`campo no grupo ${g.matcher}, que o host ignora`);
    for (const h of g.hooks) {
      const nome = h.command.includes("serena-hooks") ? "serena-hooks" : nomeDoGancho(h);
      const solto = AVISOS.has(nome) || SEM_PROMOCAO.has(nome);
      const esperado = solto ? undefined : "block";
      if (h.onFailure !== esperado) faltas.push(`${nome}: onFailure ${h.onFailure}, esperado ${esperado}`);
    }
  }
  return faltas;
}

test("o onFailure de trava está no gancho, que é onde o host lê", { skip: fora }, () => {
  const todos = [...lerJson(SETTINGS).hooks.PreToolUse, ...lerJson(path.join(HOOKS, "hooks.json")).hooks.PreToolUse];
  assert.deepEqual(faltasDoOnFailure(todos), []);
  for (const nome of ["despacho-guard.js", "operaria-alcance-guard.js"]) assert.equal(ganchoDoPlugin(nome).onFailure, "block", nome);
  assert.equal(ganchoDoPlugin("conducao-nonce-guard.js").onFailure, undefined, "o nonce-guard (shadow) fica sem onFailure");
  // caso negativo: o campo só no grupo não recusa o gancho quebrado, e a conferência o acusa
  const h = { ...ganchoDoPlugin("operaria-alcance-guard.js"), onFailure: undefined };
  const soNoGrupo = { matcher: "x", onFailure: "block", hooks: [h] };
  const r = rodarGancho(h.command, { entrada: PEDIDO_PROIBIDO, ausente: true });
  assert.equal(recusou(r, soNoGrupo.hooks[0]), false);
  assert.equal(faltasDoOnFailure([soNoGrupo]).length, 2);
});

const SERENA = path.join(REPO, ".claude", "hooks", "frontmatter-guard-serena.js");

/** O guard da serena sobre um Write, com `raiz` como árvore de trabalho. */
function rodarSerena(script, raiz, arquivo, content) {
  const env = { ...process.env, CWD_OVERRIDE: raiz };
  const entrada = { tool_name: "Write", tool_input: { file_path: arquivo, content } };
  return spawnSync(process.execPath, [script], { cwd: raiz, input: JSON.stringify(entrada), encoding: "utf8", env });
}

test("as três travas que faltavam levam o campo e a da serena não recusa em árvore sem dependências", { skip: fora }, () => {
  const ganchos = lerJson(SETTINGS).hooks.PreToolUse.flatMap((g) => g.hooks);
  for (const nome of ["sql-guard.js", "sql-teto-horario.js", "frontmatter-guard-serena.js"]) {
    const h = ganchos.find((x) => x.command.includes(`/.claude/hooks/${nome}`));
    assert.equal(h?.onFailure, "block", nome);
  }

  // Árvore sem `node_modules`: só o guard e o que ele importa por caminho, fora do repositório.
  const nua = pastaTemporaria("aceitacao-sem-deps-");
  mkdirSync(path.join(nua, ".claude", "hooks", "lib"), { recursive: true });
  for (const arq of ["frontmatter-guard-serena.js", path.join("lib", "read-mode-file.js")]) cpSync(path.join(REPO, ".claude", "hooks", arq), path.join(nua, ".claude", "hooks", arq));
  const copia = path.join(nua, ".claude", "hooks", "frontmatter-guard-serena.js");
  const memoria = rodarSerena(copia, nua, path.join(nua, ".serena", "memories", "x.md"), "sem frontmatter");
  assert.equal(memoria.status, 0, memoria.stderr);
  assert.match(JSON.parse(memoria.stdout).systemMessage, /gray-matter não carregou/);
  const alheio = rodarSerena(copia, nua, path.join(nua, "x.txt"), "a");
  assert.equal(alheio.status, 0, alheio.stderr);
  assert.equal(alheio.stdout, "", "fora do escopo, nem aviso");

  // Com as dependências, o guard do repositório segue conferindo.
  const raiz = pastaTemporaria("aceitacao-serena-");
  mkdirSync(path.join(raiz, ".claude", "state"), { recursive: true });
  for (const modo of ["frontmatter-guard-serena-mode", "ajv-validator-mode"]) writeFileSync(path.join(raiz, ".claude", "state", modo), "hard\n");
  cpSync(path.join(REPO, ".claude", "state", "memory-shard-schema.json"), path.join(raiz, ".claude", "state", "memory-shard-schema.json"));
  const alvo = path.join(raiz, ".serena", "memories", "x.md");
  const valida = "---\nid: memoria/pattern/x\ntype: memoria\nsubtype: pattern\nslug: x\ncreated: 2026-12-23\nupdated: 2026-12-23\nstatus: vigente\n---\ncorpo\n";
  const boa = rodarSerena(SERENA, raiz, alvo, valida);
  assert.equal(boa.status, 0, boa.stderr);
  assert.equal(boa.stdout, "");
  assert.equal(rodarSerena(SERENA, raiz, alvo, "sem frontmatter").status, 2);
});

/** Preload que faz o guarda lançar dentro de `corpo` (`at <corpo> `), só nesse quadro da pilha. */
function preloadQueLanca(corpo) {
  const dir = pastaTemporaria("aceitacao-preload-");
  const arq = path.join(dir, "preload.cjs");
  writeFileSync(
    arq,
    `const orig = String.prototype.trim;\nString.prototype.trim = function () {\n  if (new Error().stack.includes(${JSON.stringify(`at ${corpo} `)})) throw new Error("falha-injetada");\n  return orig.call(this);\n};\n`,
  );
  return arq;
}

function repoComModo(arquivoDeModo, valor) {
  const raiz = pastaTemporaria("aceitacao-repo-");
  cpSync(PROJETO_DE_TESTE, raiz, { recursive: true });
  appendFileSync(path.join(raiz, ".altair", "canonico.mjs"), "\nexport const despachoDoProjeto = { hostDaConducao: \"claude\", tipoPorClasse: {}, escadaDoHost: () => ({}) };\n");
  if (valor) {
    mkdirSync(path.join(raiz, ".claude", "state"), { recursive: true });
    writeFileSync(path.join(raiz, ".claude", "state", arquivoDeModo), `${valor}\n`);
  }
  return raiz;
}

function rodarCorpo(script, preload, entrada, raiz) {
  const logs = pastaTemporaria("aceitacao-logs-");
  const env = { ...process.env, CLAUDE_PROJECT_DIR: raiz, ALTAIR_CONDUCAO_LOG_DIR: logs };
  const r = spawnSync(process.execPath, ["--require", preload, path.join(HOOKS, script)], { input: JSON.stringify(entrada), encoding: "utf8", env });
  const linhas = [];
  for (const nome of ["despacho-guard.log", "operaria-alcance-guard.log"]) {
    const f = path.join(logs, nome);
    if (existsSync(f)) linhas.push(...readFileSync(f, "utf8").trim().split("\n").map((l) => JSON.parse(l)));
  }
  return { status: r.status, stderr: r.stderr, linhas };
}

test("o erro interno do guarda de trava recusa em hard e passa com log em soft e shadow", () => {
  const casos = [
    { script: "despacho-guard.js", corpo: "executar", modoArq: "despacho-tier-guard-mode", entrada: { tool_name: "Agent", tool_input: { prompt: "x" } } },
    { script: "operaria-alcance-guard.js", corpo: "decidir", modoArq: "operaria-alcance-guard-mode", entrada: { tool_name: ARQUIVAR, tool_input: { session_id: "session_x" } } },
  ];
  for (const c of casos) {
    const preload = preloadQueLanca(c.corpo);
    const hard = rodarCorpo(c.script, preload, c.entrada, repoComModo(c.modoArq, "hard"));
    assert.equal(hard.status, 2, `${c.script} em hard recusa: ${hard.stderr}`);
    assert.ok(hard.linhas.some((l) => l.acao === "erro-interno" && l.modo === "hard"), `${c.script}: linha erro-interno em hard`);
    for (const modo of ["soft", "shadow", null]) {
      const r = rodarCorpo(c.script, preload, c.entrada, repoComModo(c.modoArq, modo));
      // D29a: o guarda de alcance é a exceção e recusa em qualquer modo.
      const esperado = c.script === "operaria-alcance-guard.js" ? 2 : 0;
      assert.equal(r.status, esperado, `${c.script} em ${modo ?? "sem arquivo de modo"}: ${r.stderr}`);
      assert.ok(r.linhas.some((l) => l.acao === "erro-interno"), `${c.script}: linha erro-interno em ${modo}`);
    }
  }
});

test("sem a falha injetada o despacho-guard e o alcance-guard seguem normais em hard", () => {
  const vazio = pastaTemporaria("aceitacao-vazio-");
  const nulo = path.join(vazio, "nulo.cjs");
  writeFileSync(nulo, "\n");
  const a = rodarCorpo("operaria-alcance-guard.js", nulo, { tool_name: ARQUIVAR, tool_input: { session_id: "session_x" } }, repoComModo("operaria-alcance-guard-mode", "hard"));
  assert.equal(a.status, 0);
  assert.ok(!a.linhas.some((l) => l.acao === "erro-interno"));
  const d = rodarCorpo("despacho-guard.js", nulo, { tool_name: CRIAR, tool_input: { prompt: "x" } }, repoComModo("despacho-tier-guard-mode", "shadow"));
  assert.ok(!d.linhas.some((l) => l.acao === "erro-interno"));
});
