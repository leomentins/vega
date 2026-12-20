// despacho-guard — o guard de despacho do corpo da fábrica (VEGA-40 T4, AC-VEGA40-1, AC-VEGA40-7).
// Rodar: node --test .claude/skills/vega/hooks/__tests__/despacho-guard.test.mjs
//
// Contraprova em PAR: o mesmo despacho, mudando SÓ a presença de `model` ou de `effort`, recusa
// sem e passa com. Sem o par, "exit 2" não distingue guard que funciona de guard que recusa tudo.
// A decisão roda contra um adaptador de teste (o projeto de teste do corpo com um
// `despachoDoProjeto` de mentira, numa pasta temporária) e, sem adaptador, contra uma pasta vazia:
// ali o modelo cai no `shadow` do corpo e o esforço no `advisory`. A prova contra o adaptador real
// da Sistoli mora fora do corpo, na suíte da Sistoli do repositório (D-VEGA40-13).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { pastaTemporaria } from "../../scripts/testes/pasta-temporaria.mjs";

const require = createRequire(import.meta.url);
const HOOKS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CORPO = path.join(HOOKS, "despacho-guard.js");
const g = require(CORPO);
const PROJETO_DE_TESTE = path.join(HOOKS, "..", "scripts", "conducao", "__tests__", "fixtures", "projeto-de-teste");

const AGENT = "Agent";
const SESSAO = "mcp__claude-code-remote__create_session";
const OPUS = "claude-opus-5-5";
const COORD =
  "Coordenadas: estrago=desfaz_no_git/ramo_do_ciclo · etapa=execucao/task · quem_decide=engenharia/operador_da_sessao · o_que_toca=harness";

/** Os mapas tier → { model, effort } dos dois hosts de teste: o do Claude Code e o do Cursor (esforço no slug ou nulo). */
const ESCADA_DE_TESTE = {
  claude: {
    mecanico: { model: "haiku", effort: ["low", "medium", "high"] },
    parecer: { model: "sonnet", effort: ["low", "medium", "high"] },
    critico: { model: "opus", effort: ["low", "medium", "high", "xhigh", "max"] },
    inherit: { model: "inherit" },
  },
  cursor: {
    mecanico: { model: "composer-2.5", effort: null },
    parecer: { model: "cursor-grok-4.6-medium", effort: "medium" },
    critico: { model: "cursor-grok-4.6-xhigh-fast", effort: "high" },
    inherit: { model: "inherit" },
  },
};

/**
 * O repositório de teste: o projeto de teste do corpo copiado para uma pasta temporária, com a
 * export nomeada `despachoDoProjeto` anexada ao código do adaptador dele (o papel do adaptador real
 * de um projeto, sem nenhum arquivo de fora do corpo).
 */
function repoDeTeste(modoDoModelo, despachoProprio = null) {
  const raiz = pastaTemporaria("dg-repo-");
  cpSync(PROJETO_DE_TESTE, raiz, { recursive: true });
  appendFileSync(
    path.join(raiz, ".altair", "canonico.mjs"),
    despachoProprio ?? `\nexport const despachoDoProjeto = { hostDaConducao: "claude", tipoPorClasse: {}, escadaDoHost: (host) => (${JSON.stringify(ESCADA_DE_TESTE)})[host] };\n`,
  );
  mkdirSync(path.join(raiz, ".claude", "agents"), { recursive: true });
  writeFileSync(path.join(raiz, ".claude", "agents", "code-reviewer.md"), "---\nname: code-reviewer\nmodel: sonnet\n---\n\nPerfil de teste.\n");
  if (modoDoModelo) {
    mkdirSync(path.join(raiz, ".claude", "state"), { recursive: true });
    writeFileSync(path.join(raiz, ".claude", "state", "despacho-tier-guard-mode"), `${modoDoModelo}\n`);
  }
  return raiz;
}
const RAIZ = repoDeTeste();

function transcript(modelo) {
  const dir = pastaTemporaria("dg-");
  const tp = path.join(dir, "sessao.jsonl");
  writeFileSync(
    tp,
    JSON.stringify({ type: "assistant", isSidechain: false, message: { model: modelo, role: "assistant", content: [] } }) + "\n",
  );
  return { dir, tp };
}

/** O corpo em processo, com o adaptador de teste e os modos dados. */
async function decidirNoCorpo(stdin, modos = {}, env = {}) {
  const dir = pastaTemporaria("dg-log-");
  const log = path.join(dir, "g.log");
  const s = await g.executar(JSON.stringify(stdin), {
    env: { ...process.env, ...env },
    raiz: RAIZ,
    arquivoDoLog: log,
    modos: { modelo: "hard", esforco: "hard", coordenadas: "off", ...modos },
  });
  let linhas = [];
  try {
    linhas = readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    /* sem log */
  }
  rmSync(dir, { recursive: true, force: true });
  return { ...s, log: linhas };
}

test("recusa: create_session sem model, create_session sem effort, Agent sem perfil sem model, Agent sem effort", async () => {
  const { dir, tp } = transcript(OPUS);
  const casos = [
    [{ tool_name: SESSAO, tool_input: { prompt: `x\n${COORD}`, effort: "medium" } }, /a sessão nova nasceria sem modelo/],
    [{ tool_name: SESSAO, tool_input: { prompt: `x\n${COORD}`, model: "sonnet" } }, /DESPACHO-ESFORCO recusa/],
    [{ tool_name: AGENT, tool_input: { subagent_type: "general-purpose", prompt: `x\n${COORD}`, effort: "low" } }, /sem modelo declarado/],
    [{ tool_name: AGENT, tool_input: { subagent_type: "general-purpose", prompt: `x\n${COORD}`, model: "haiku" } }, /DESPACHO-ESFORCO recusa/],
    [{ tool_name: "Task", tool_input: { subagent_type: "code-reviewer", prompt: `x\n${COORD}` } }, /DESPACHO-ESFORCO recusa/],
  ];
  for (const [c, re] of casos) {
    const r = await decidirNoCorpo({ ...c, transcript_path: tp });
    assert.equal(r.code, 2, JSON.stringify(c));
    assert.match(r.stderr, re);
    // a recusa diz o par da regra do corpo
    assert.match(r.stderr, /Par da regra do corpo \(regraDoDespacho, papel (executor|subagente)\): model=sonnet · effort=medium/);
  }
  rmSync(dir, { recursive: true, force: true });
});

test("PAR: o mesmo despacho com model e effort escritos passa", async () => {
  const { dir, tp } = transcript(OPUS);
  for (const c of [
    { tool_name: SESSAO, tool_input: { prompt: `x\n${COORD}\n${g.CLAUSULA_DE_REPASSE}`, model: "sonnet", effort: "medium" } },
    { tool_name: AGENT, tool_input: { subagent_type: "general-purpose", prompt: `x\n${COORD}`, model: "haiku", effort: "low" } },
    { tool_name: AGENT, tool_input: { subagent_type: "code-reviewer", prompt: `x\n${COORD}`, effort: "high" } },
  ]) {
    const r = await decidirNoCorpo({ ...c, transcript_path: tp });
    assert.equal(r.code, 0, `${JSON.stringify(c)}: ${r.stderr}`);
    assert.equal(r.stderr, "");
    const o = JSON.parse(r.stdout).hookSpecificOutput;
    assert.equal(o.updatedInput, undefined, "nunca reescreve a entrada");
    assert.ok(o.additionalContext.includes(g.MARCA), "a nota de nascimento vai a quem despacha");
  }
  rmSync(dir, { recursive: true, force: true });
});

test("esforço em advisory avisa por additionalContext e sai 0; off cala", async () => {
  const { dir, tp } = transcript(OPUS);
  const stdin = { tool_name: SESSAO, transcript_path: tp, tool_input: { prompt: `x\n${COORD}`, model: "opus" } };
  const adv = await decidirNoCorpo(stdin, { esforco: "advisory" });
  assert.equal(adv.code, 0);
  const o = JSON.parse(adv.stdout).hookSpecificOutput;
  assert.match(o.additionalContext, /DESPACHO-ESFORCO aviso/);
  assert.match(o.additionalContext, /model=sonnet · effort=medium/);
  assert.equal(o.permissionDecision, undefined, "não mexe na permissão");
  assert.ok(adv.log.some((l) => l.acao === "avisou" && l.motivo === "sem-esforco"));
  const off = await decidirNoCorpo(stdin, { esforco: "off" });
  assert.equal(off.code, 0);
  {
    const ctx = JSON.parse(off.stdout).hookSpecificOutput.additionalContext;
    assert.doesNotMatch(ctx, /DESPACHO-/, "sem aviso");
    assert.ok(ctx.includes(g.MARCA), "só a nota de nascimento");
  }
  rmSync(dir, { recursive: true, force: true });
});

test("fork fica fora do esforço; host com effort null no modelo cobra só model", async () => {
  const { dir, tp } = transcript(OPUS);
  const fork = await decidirNoCorpo({ tool_name: AGENT, transcript_path: tp, tool_input: { subagent_type: "fork", prompt: "x" } });
  assert.equal(fork.code, 0, fork.stderr);
  // Cursor: o mecanico (composer-2.5) tem effort null no baseline; o critico traz o nível no slug
  const cursor = { SISTOLI_HOST: "cursor" };
  const semNivel = await decidirNoCorpo(
    { tool_name: SESSAO, transcript_path: tp, tool_input: { prompt: `x\n${g.CLAUSULA_DE_REPASSE}`, model: "composer-2.5" } },
    {},
    cursor,
  );
  assert.equal(semNivel.code, 0, semNivel.stderr);
  const comNivel = await decidirNoCorpo(
    { tool_name: SESSAO, transcript_path: tp, tool_input: { prompt: "x", model: "cursor-grok-4.6-xhigh-fast" } },
    {},
    cursor,
  );
  assert.equal(comNivel.code, 2, "a célula com nível ainda cobra effort");
  rmSync(dir, { recursive: true, force: true });
});

test("unidade: decidirEsforco e hostCobraEsforco", () => {
  const claude = { mecanico: { model: "haiku", effort: ["low"] }, parecer: { model: "sonnet", effort: ["low"] }, critico: { model: "opus", effort: ["low"] } };
  const misto = { mecanico: { model: "m0", effort: null }, parecer: { model: "m1", effort: "medium" }, critico: { model: "m2", effort: "high" } };
  const nulo = { mecanico: { model: "m0", effort: null }, parecer: { model: "m1", effort: null }, critico: { model: "m2", effort: null } };
  assert.equal(g.decidirEsforco({ ferramenta: SESSAO, input: { model: "opus" }, mapa: claude }).motivo, "sem-esforco");
  assert.equal(g.decidirEsforco({ ferramenta: SESSAO, input: { model: "opus", effort: "high" }, mapa: claude }).acao, "passa");
  assert.equal(g.decidirEsforco({ ferramenta: AGENT, input: { subagent_type: "fork" }, mapa: claude }).acao, "passa");
  assert.equal(g.decidirEsforco({ ferramenta: "Bash", input: {}, mapa: claude }).motivo, "fora-do-escopo");
  assert.equal(g.hostCobraEsforco(misto, "m0"), false);
  assert.equal(g.hostCobraEsforco(misto, "m1"), true);
  assert.equal(g.hostCobraEsforco(misto, "fora-do-mapa"), true);
  assert.equal(g.hostCobraEsforco(nulo, undefined), false);
  assert.equal(g.hostCobraEsforco(null, "opus"), true, "sem mapa cobra");
  assert.deepEqual(g.coordenadasDoPrompt({ prompt: `a\n- **${COORD}**` })?.estrago, "desfaz_no_git/ramo_do_ciclo");
  assert.equal(g.coordenadasDoPrompt({ prompt: "sem linha" }), null);
  assert.equal(g.tentativaDoPrompt({ prompt: "abrir T4 tentativa 2 nonce x" }), 2);
});

test("o par da regra: tentativa do prompt sobe o esforço do executor; sem coordenadas diz por quê", async () => {
  const mod = await import(path.join(RAIZ, ".altair", "canonico.mjs"));
  const despacho = mod.despachoDoProjeto;
  const p1 = await g.parDaRegra({ ferramenta: SESSAO, input: { prompt: COORD }, host: "claude", despacho });
  assert.deepEqual([p1.papel, p1.modelo, p1.esforco], ["executor", "sonnet", "medium"]);
  const p2 = await g.parDaRegra({ ferramenta: SESSAO, input: { prompt: `tentativa 2\n${COORD}` }, host: "claude", despacho });
  assert.equal(p2.esforco, "high");
  const sem = await g.parDaRegra({ ferramenta: AGENT, input: { prompt: "x" }, host: "claude", despacho });
  assert.match(sem.erro, /Coordenadas/);
  const semAdaptador = await g.parDaRegra({ ferramenta: AGENT, input: { prompt: COORD }, host: "claude", despacho: null });
  assert.match(semAdaptador.erro, /adaptador/);
});

test("corpo direto, sem adaptador nem arquivo de modo: sai 0 e loga adaptador-ausente", () => {
  const raiz = pastaTemporaria("dg-sem-adaptador-");
  const logs = pastaTemporaria("dg-logs-");
  const r = spawnSync(process.execPath, [CORPO], {
    input: JSON.stringify({ tool_name: SESSAO, tool_input: { prompt: "x" } }),
    encoding: "utf8",
    cwd: raiz,
    env: { ...process.env, CLAUDE_PROJECT_DIR: raiz, ALTAIR_CONDUCAO_LOG_DIR: logs },
  });
  assert.equal(r.status, 0, r.stderr);
  const arquivos = readdirSync(logs, { recursive: true }).filter((f) => String(f).endsWith("despacho-guard.log"));
  assert.equal(arquivos.length, 1, "o log nasce na pasta-base");
  const linhas = readFileSync(path.join(logs, arquivos[0]), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.ok(linhas.some((l) => l.acao === "adaptador-ausente"));
  // o modelo em shadow registra o que recusaria; o esforço segue em advisory
  assert.ok(linhas.some((l) => l.acao === "recusaria" && l.motivo === "sessao-sem-model"));
  assert.ok(linhas.some((l) => l.acao === "avisou" && l.motivo === "sem-esforco"));
  rmSync(raiz, { recursive: true, force: true });
  rmSync(logs, { recursive: true, force: true });
});

test("corpo direto no repositório de teste: lê o modo pelo adaptador (modelo hard) e recusa sem model", () => {
  const raiz = repoDeTeste("hard");
  const logs = pastaTemporaria("dg-logs-");
  const r = spawnSync(process.execPath, [CORPO], {
    input: JSON.stringify({ tool_name: SESSAO, tool_input: { prompt: `x\n${COORD}`, effort: "medium" } }),
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: raiz, ALTAIR_CONDUCAO_LOG_DIR: logs },
  });
  assert.equal(r.status, 2, r.stderr);
  const brando = repoDeTeste("shadow");
  const r2 = spawnSync(process.execPath, [CORPO], {
    input: JSON.stringify({ tool_name: SESSAO, tool_input: { prompt: `x\n${COORD}`, effort: "medium" } }),
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: brando, ALTAIR_CONDUCAO_LOG_DIR: logs },
  });
  assert.equal(r2.status, 0, r2.stderr);
  for (const d of [raiz, brando, logs]) rmSync(d, { recursive: true, force: true });
});

test("mutação: ignorar o effort escrito mata o PAR da passagem", () => {
  const fonte = readFileSync(CORPO, "utf8");
  const de = 'if (texto(inp.effort)) return { acao: "passa", motivo: "effort-explicito" };';
  assert.ok(fonte.includes(de), "a mutação não achou o que anular — o teste ficou cego");
  const dir = pastaTemporaria("dg-mutante-");
  const arq = path.join(dir, "despacho-guard.mutante.js");
  writeFileSync(arq, fonte.replace(de, ""));
  const m = require(arq);
  assert.equal(m.decidirEsforco({ ferramenta: SESSAO, input: { model: "opus", effort: "high" }, mapa: null }).acao, "recusa");
  rmSync(dir, { recursive: true, force: true });
});

// ── repasse (T19, D-VEGA40-10) ────────────────────────────────────────────────────────────────

const CONDUCAO = path.join(HOOKS, "..", "scripts", "conducao");
const SESSAO_OK = { model: "sonnet", effort: "medium" };

test("sem-repasse: create_session com modelo e esforço e sem a cláusula avisa em advisory e sai 0; com a cláusula passa calado", async () => {
  const { dir, tp } = transcript(OPUS);
  const sem = await decidirNoCorpo(
    { tool_name: SESSAO, transcript_path: tp, tool_input: { prompt: `x\n${COORD}`, ...SESSAO_OK } },
    { esforco: "advisory" },
  );
  assert.equal(sem.code, 0, sem.stderr);
  const o = JSON.parse(sem.stdout).hookSpecificOutput;
  assert.match(o.additionalContext, /DESPACHO-REPASSE aviso/);
  assert.match(o.additionalContext, /sem-repasse/);
  assert.ok(o.additionalContext.includes(g.CLAUSULA_DE_REPASSE), "traz a cláusula a colar");
  assert.match(o.additionalContext, /list_events/, "lembra a mãe de ler o result");
  assert.doesNotMatch(o.additionalContext, /DESPACHO-ESFORCO/);
  assert.ok(sem.log.some((l) => l.acao === "avisou" && l.motivo === "sem-repasse"));
  // PAR: o mesmo despacho com a cláusula (quebrada em outra linha) passa calado
  const comClausula = `x\n${COORD}\n${g.CLAUSULA_DE_REPASSE.replace(/ /g, (m, i) => (i % 40 === 0 ? "\n" : m))}`;
  const com = await decidirNoCorpo(
    { tool_name: SESSAO, transcript_path: tp, tool_input: { prompt: comClausula, ...SESSAO_OK } },
    { esforco: "advisory" },
  );
  assert.equal(com.code, 0, com.stderr);
  {
    const ctx = JSON.parse(com.stdout).hookSpecificOutput.additionalContext;
    assert.doesNotMatch(ctx, /DESPACHO-/, "sem aviso");
    assert.ok(ctx.includes(g.MARCA), "só a nota de nascimento");
  }
  assert.ok(!com.log.some((l) => l.motivo === "sem-repasse"));
  rmSync(dir, { recursive: true, force: true });
});

test("sem-repasse: sem effort e sem a cláusula, o aviso traz os dois motivos", async () => {
  const { dir, tp } = transcript(OPUS);
  const r = await decidirNoCorpo(
    { tool_name: SESSAO, transcript_path: tp, tool_input: { prompt: `x\n${COORD}`, model: "sonnet" } },
    { esforco: "advisory" },
  );
  assert.equal(r.code, 0, r.stderr);
  const ctx = JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
  assert.match(ctx, /DESPACHO-ESFORCO aviso/);
  assert.match(ctx, /DESPACHO-REPASSE aviso/);
  rmSync(dir, { recursive: true, force: true });
});

test("sem-repasse: SISTOLI_DESPACHO_ESFORCO_MODE=hard sai 2; off cala; Agent sem a cláusula passa", async () => {
  const { dir, tp } = transcript(OPUS);
  const stdin = { tool_name: SESSAO, transcript_path: tp, tool_input: { prompt: `x\n${COORD}`, ...SESSAO_OK } };
  // o env pela casca real está no teste seguinte; aqui, o modo hard que a casca passa
  const hard = await decidirNoCorpo(stdin, { esforco: "hard" });
  assert.equal(hard.code, 2);
  assert.ok(hard.log.some((l) => l.acao === "recusou" && l.motivo === "sem-repasse"));
  assert.match(hard.stderr, /DESPACHO-REPASSE recusa — sem-repasse/);
  const off = await decidirNoCorpo(stdin, { esforco: "off" });
  assert.equal(off.code, 0);
  {
    const ctx = JSON.parse(off.stdout).hookSpecificOutput.additionalContext;
    assert.doesNotMatch(ctx, /DESPACHO-/, "sem aviso");
    assert.ok(ctx.includes(g.MARCA), "só a nota de nascimento");
  }
  const agent = await decidirNoCorpo({
    tool_name: AGENT,
    transcript_path: tp,
    tool_input: { subagent_type: "general-purpose", prompt: `x\n${COORD}`, model: "haiku", effort: "low" },
  });
  assert.equal(agent.code, 0, agent.stderr);
  {
    const ctx = JSON.parse(agent.stdout).hookSpecificOutput.additionalContext;
    assert.doesNotMatch(ctx, /DESPACHO-/, "sem aviso");
    assert.ok(ctx.includes(g.MARCA), "só a nota de nascimento");
  }
  rmSync(dir, { recursive: true, force: true });
});

test("isenção: o texto de cada papel da condução, gerado pela função real, passa calado", async () => {
  const c = await import(path.join(CONDUCAO, "conducao.mjs"));
  const n = await import(path.join(CONDUCAO, "niveis.mjs"));
  const gc = await import(path.join(CONDUCAO, "git-conducao.mjs"));
  const ciclo = "X-1-teste";
  const nonce = "0123456789abcdef";
  const ref = `refs/conducao/${ciclo}/T3/1`;
  const brief = [
    `## contrato da operária — T3 · nonce \`${nonce}\``,
    "",
    "1. **Buscar.**",
    `   \`git fetch origin '+${ref}:refs/remotes/conducao/${ciclo}/T3'\` · diferente ⇒ \`T3-FALHA referencia-divergente ${nonce}\``,
    "2. **Instalar.**",
  ].join("\n");
  const textos = {
    operaria: gc.partidaDoBrief(brief, { ciclo, task: "T3", tentativa: 1, nonce, ref, refBrief: `refs/conducao-brief/${ciclo}/T3/1` }),
    condutora: c.textoDaProximaSessao({ ciclo, fase: "F2", repo: RAIZ }),
    "condutora-herdeira": c.textoDaHerdeira({ ciclo, fase: "F2", sessao: "s1", nota: "n", trazer: { ramo: "r", passagem: "p", tentativa: 1, nonce }, niveis: 3 }),
    "condutora-de-3-niveis": `${c.textoDaProximaSessao({ ciclo, fase: "F2", repo: RAIZ })}\n${n.linhaDaMaestra("m0")}`,
    fechamento: c.textoDoFechamento({ ciclo, repo: "/w", sessao: "s", conduzidas: ["F1"], exigirEncerramentos: ["F1"], fechamento: null }),
    "fechamento-do-projeto": c.textoDoFechamento({ ciclo, repo: "/w", sessao: "s", conduzidas: ["F1"], exigirEncerramentos: ["F1"], fechamento: "/close-cycle" }),
    maestra: n.textoDaMaestra({ ciclo, anterior: "m0", ordinal: 2, raiz: "/r" }),
  };
  // a etapa do planejamento precisa de árvore e ramo: a linha do contrato é lida da fonte
  const linhaDaEtapa = "Contrato de retorno (a sessão que te criou é @parent; fale com ela por send_message):";
  assert.ok(readFileSync(path.join(CONDUCAO, "etapa.mjs"), "utf8").includes(`"${linhaDaEtapa}"`), "a etapa mudou o contrato de retorno: medir a marca de novo");
  textos.etapa = `Rode o /write-plan do ${ciclo}.\n\n${linhaDaEtapa}\n- Ao terminar…`;
  const esperado = { operaria: "operaria", condutora: "condutora", "condutora-herdeira": "condutora", "condutora-de-3-niveis": "condutora", fechamento: "fechamento", "fechamento-do-projeto": "fechamento", maestra: "maestra", etapa: "etapa" };
  const { dir, tp } = transcript(OPUS);
  for (const [nome, prompt] of Object.entries(textos)) {
    assert.equal(typeof prompt, "string", `${nome}: a função não gerou texto`);
    assert.equal(g.papelDaConducao(prompt), esperado[nome], `${nome}: a marca não casa`);
    const r = await decidirNoCorpo({ tool_name: SESSAO, transcript_path: tp, tool_input: { prompt, ...SESSAO_OK } });
    assert.equal(r.code, 0, `${nome}: ${r.stderr}`);
    assert.ok(!r.log.some((l) => l.motivo === "sem-repasse"), `${nome}: avisou sem-repasse`);
    assert.ok(r.log.some((l) => l.acao === "isentou" && l.motivo === `texto-da-conducao:${esperado[nome]}`), `${nome}: a isenção não foi ao log`);
    // PAR: o mesmo texto citado depois de uma linha avulsa não é isento
    assert.equal(g.papelDaConducao(`Leia e me diga o que acha:\n${prompt}`), null, `${nome}: isenta no meio do prompt`);
  }
  // cada marca medida tem um caso
  assert.deepEqual([...new Set(Object.values(esperado))].sort(), g.MARCAS_DA_CONDUCAO.map((m) => m.papel).sort());
  // um texto qualquer que só cita a condução no meio não é isento
  assert.equal(g.papelDaConducao("faz isso e depois Conduzir X — F1 pela skill a/skills/conducao/SKILL.md"), null);
  rmSync(dir, { recursive: true, force: true });
});

test("mutação: anular a recusa do repasse mata o aviso sem-repasse", () => {
  const fonte = readFileSync(CORPO, "utf8");
  const de = 'return { acao: "recusa", motivo: "sem-repasse" };';
  assert.ok(fonte.includes(de), "a mutação não achou o que anular — o teste ficou cego");
  const dir = pastaTemporaria("dg-mutante-");
  const arq = path.join(dir, "despacho-guard.mutante.js");
  writeFileSync(arq, fonte.replace(de, 'return { acao: "passa", motivo: "mutante" };'));
  const m = require(arq);
  assert.equal(m.decidirRepasse({ ferramenta: SESSAO, input: { prompt: "x" } }).acao, "passa");
  assert.equal(g.decidirRepasse({ ferramenta: SESSAO, input: { prompt: "x" } }).motivo, "sem-repasse");
  rmSync(dir, { recursive: true, force: true });
});

test("o nonce da ação vale pela forma marcada, mesmo com outro hex de 16 citado antes (review da execução, T18)", () => {
  const marcado = "0123456789abcdef";
  const prompt = `confira o commit 1111222233334444 antes\n## contrato da operária — T3 · nonce \`${marcado}\``;
  assert.equal(g.nonceDoInput({ prompt }), marcado);
  assert.equal(g.nonceDoInput({ prompt: "abrir T4 tentativa 1 nonce 5555666677778888" }), "5555666677778888");
  assert.equal(g.nonceDoInput({ prompt: "sem token" }), null);
});

// ── a pergunta da troca de modelo não se perde no despacho (VEGA-40 T22, D-VEGA40-14) ──────────────

/** O repositório de teste com um adaptador que sabe a classe C5 e calibra: devolve a pergunta quando `comPergunta`. */
function repoComCalibracao(comPergunta) {
  const pergunta = {
    classe: "C5", host: "claude", modelo: "sonnet", esforco: "high",
    coordenadas: { estrago: "desfaz_no_git/ramo_do_ciclo", etapa: "execucao/task", quem_decide: "engenharia/operador_da_sessao", o_que_toca: "harness" },
    numero: { medidas: 4, falhas_na_primeira: 4, falhou_em: "C-1/T4" },
    texto: "A classe C5 falhou na primeira tentativa no topo do esforço (high) de sonnet no host claude: 4 falha(s) em 4 task(s) medida(s) com esse modelo. Trocar o modelo da classe?",
  };
  return repoDeTeste(
    undefined,
    `\nexport const despachoDoProjeto = { hostDaConducao: "claude", especies: { o_que_toca: { harness: ["C5"] } }, tipoPorClasse: { C5: "mecanico" },` +
      ` escadaDoHost: (host) => (${JSON.stringify(ESCADA_DE_TESTE)})[host],` +
      ` calibracao: () => ({ esforco: "high", motivo: "teste" ${comPergunta ? `, pergunta: ${JSON.stringify(pergunta)}` : ""} }) };\n`,
  );
}

test("T22: a pergunta da troca de modelo sobe no aviso do despacho, sem recusar; sem pergunta, nenhum aviso", async () => {
  const { dir, tp } = transcript(OPUS);
  const prompt = `x\n${COORD.replace("o_que_toca=harness", "o_que_toca=harness/C5")}\n${g.CLAUSULA_DE_REPASSE}`;
  const stdin = { tool_name: SESSAO, transcript_path: tp, tool_input: { prompt, model: "sonnet", effort: "high" } };
  for (const [comPergunta, espera] of [[true, true], [false, false]]) {
    const raiz = repoComCalibracao(comPergunta);
    const arquivoDoLog = path.join(raiz, "g.log");
    const s = await g.executar(JSON.stringify(stdin), { env: { ...process.env }, raiz, arquivoDoLog, modos: { modelo: "hard", esforco: "advisory", coordenadas: "off" } });
    assert.equal(s.code, 0, s.stderr);
    const contexto = s.stdout ? (JSON.parse(s.stdout).hookSpecificOutput.additionalContext ?? "") : "";
    assert.equal(/\[troca-de-modelo\]/.test(contexto), espera, contexto);
    if (espera) {
      assert.match(contexto, /A classe C5 falhou na primeira tentativa no topo do esforço/);
      assert.match(contexto, /pergunta\/comando\.mjs abrir/);
      assert.match(contexto, /estrago=desfaz_no_git\/ramo_do_ciclo/);
      const log = readFileSync(arquivoDoLog, "utf8");
      assert.match(log, /pergunta-de-troca-de-modelo/);
    }
    // esforço off: o guard nem consulta a regra, e nada sobe
    const off = await g.executar(JSON.stringify(stdin), { env: { ...process.env }, raiz, arquivoDoLog, modos: { modelo: "hard", esforco: "off", coordenadas: "off" } });
    assert.equal(/\[troca-de-modelo\]/.test(off.stdout ?? ""), false);
  }
  rmSync(dir, { recursive: true, force: true });
});
