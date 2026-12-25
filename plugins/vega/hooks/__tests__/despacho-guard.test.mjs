// despacho-guard — o guard de despacho do corpo da fábrica (VEGA-40 T4, AC-VEGA40-1, AC-VEGA40-7).
// Rodar: node --test .claude/skills/vega/hooks/__tests__/despacho-guard.test.mjs
//
// Um caso por linha da tabela do porteiro (hotfix `vega-despachos-h2`, 25/12/2026): recusa duas coisas, avisa
// três e cala o resto. Contraprova em PAR: o mesmo despacho, mudando SÓ o campo julgado, muda a saída.
// A decisão roda contra um adaptador de teste (o projeto de teste do corpo com um
// `despachoDoProjeto` de mentira, numa pasta temporária) e, sem adaptador, contra uma pasta vazia:
// ali o modelo cai no `shadow` do corpo. A prova contra o adaptador real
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
  writeFileSync(path.join(raiz, ".claude", "agents", "revisor-inline.md"), "---\nname: revisor-inline\nmodel: opus\n---\n\nPerfil com piso.\n");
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
    modos: { modelo: "hard", coordenadas: "advisory", ...modos },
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

/** O que quem despacha lê (`additionalContext`); vazio quando o guard cala. */
const contexto = (r) => (r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : "");
const VOLTA = "avise @parent por send_message";

/** Roda cada caso contra o corpo, com quem despacha em Opus. */
async function casos(lista) {
  const { dir, tp } = transcript(OPUS);
  for (const [nome, tool_name, tool_input, confere] of lista) {
    const r = await decidirNoCorpo({ tool_name, transcript_path: tp, tool_input });
    if (r.stdout) {
      const o = JSON.parse(r.stdout).hookSpecificOutput;
      assert.equal(o.updatedInput, undefined, `${nome}: nunca reescreve a entrada`);
      assert.equal(o.permissionDecision, undefined, `${nome}: não mexe na permissão`);
    }
    confere(r, nome);
  }
  rmSync(dir, { recursive: true, force: true });
}
const recusa = (re) => (r, nome) => {
  assert.equal(r.code, 2, nome);
  assert.match(r.stderr, re, nome);
  assert.equal(r.log.filter((l) => l.acao === "recusou").length, 1, `${nome}: a recusa vai ao log`);
};
const cala = (r, nome) => {
  assert.equal(r.code, 0, `${nome}: ${r.stderr}`);
  assert.equal(r.stdout, "", nome);
  assert.equal(r.log.some((l) => l.acao === "avisou"), false, nome);
};
const avisa = (re, motivo) => (r, nome) => {
  assert.equal(r.code, 0, `${nome}: ${r.stderr}`);
  assert.match(contexto(r), re, nome);
  assert.deepEqual(r.log.filter((l) => l.acao === "avisou").map((l) => l.motivo), [motivo], `${nome}: um aviso só`);
};

test("linha 1: sessão ou tipo sem perfil, sem model, recusa e diz o par da regra; com model, passa", async () => {
  const par = /Par da regra do corpo \(regraDoDespacho, papel (executor|subagente)\): model=sonnet · effort=medium/;
  const prompt = `x ${VOLTA}\n${COORD}`;
  await casos([
    ["sessão sem model", SESSAO, { prompt }, recusa(/a sessão nova nasceria sem modelo/)],
    ["sessão sem model, o par", SESSAO, { prompt }, recusa(par)],
    ["general-purpose sem model", AGENT, { subagent_type: "general-purpose", prompt }, recusa(/sem modelo declarado/)],
    ["Task sem tipo, o par", "Task", { prompt }, recusa(par)],
    ["sessão com model", SESSAO, { prompt, model: "sonnet" }, cala],
    ["general-purpose com model", AGENT, { subagent_type: "general-purpose", prompt, model: "haiku" }, cala],
  ]);
});

test("linha 2: model abaixo do piso Opus do perfil recusa em uma linha; igual, acima ou perfil sem piso passam", async () => {
  await casos([
    ["revisor-inline em sonnet", AGENT, { subagent_type: "revisor-inline", prompt: "x", model: "sonnet" }, (r, n) => {
      recusa(/tem piso opus no perfil\. Refaça sem `model`\./)(r, n);
      assert.equal(r.stderr.trim().split("\n").length, 1);
      assert.equal(r.log[0].motivo, "abaixo-do-piso");
    }],
    ["revisor-inline em claude-haiku-5-5", AGENT, { subagent_type: "revisor-inline", prompt: "x", model: "claude-haiku-5-5" }, recusa(/piso opus/)],
    ["revisor-inline em opus", AGENT, { subagent_type: "revisor-inline", prompt: "x", model: "opus" }, cala],
    ["revisor-inline em fable", AGENT, { subagent_type: "revisor-inline", prompt: "x", model: "fable" }, cala],
    ["família desconhecida", AGENT, { subagent_type: "revisor-inline", prompt: "x", model: "composer-2.5" }, cala],
    ["code-reviewer (perfil sonnet) em haiku", AGENT, { subagent_type: "code-reviewer", prompt: "x", model: "haiku" }, cala],
  ]);
});

test("linha 3: gênero fora da lista avisa com os válidos; espécie desconhecida vale pelo gênero e cala", async () => {
  const sessao = (linha) => ({ prompt: `x ${VOLTA}\nCoordenadas: ${linha}`, model: "sonnet" });
  const invalida = (re) => avisa(re, "coordenada-invalida");
  await casos([
    ["gênero ruim na sessão", SESSAO, sessao("estrago=reversivel · o_que_toca=harness"), invalida(/estrago: gênero inexistente "reversivel" \(valem: desfaz_no_git, nao_volta, do_medico\)/)],
    ["gênero ruim no subagente", AGENT, { subagent_type: "general-purpose", ...sessao("estrago=desfaz_no_git · o_que_toca=repo") }, invalida(/o_que_toca: gênero inexistente "repo"/)],
    ["campo que falta", SESSAO, sessao("estrago=desfaz_no_git"), invalida(/o_que_toca: faltando o valor/)],
    ["dois campos, só o gênero", SESSAO, sessao("estrago=desfaz_no_git · o_que_toca=harness"), cala],
    ["separada por vírgula", SESSAO, sessao("estrago=desfaz_no_git, o_que_toca=harness"), cala],
    ["espécie inventada", SESSAO, sessao("estrago=desfaz_no_git/ramo_hotfix · o_que_toca=harness/hook"), cala],
    ["etapa ruim não se lê à mão", SESSAO, sessao("estrago=desfaz_no_git · etapa=xpto · o_que_toca=harness"), cala],
  ]);
});

test("linha 3: aviso que não se calcula vai ao log e não vira recusa", async () => {
  const raiz = repoDeTeste(undefined, `\nexport const despachoDoProjeto = { especies: { o_que_toca: { harness: 7 } }, tipoPorClasse: {}, escadaDoHost: (host) => (${JSON.stringify(ESCADA_DE_TESTE)})[host] };\n`);
  const arquivoDoLog = path.join(raiz, "g.log");
  const stdin = { tool_name: SESSAO, tool_input: { prompt: `x ${VOLTA}\nCoordenadas: estrago=desfaz_no_git · o_que_toca=harness`, model: "sonnet" } };
  const s = await g.executar(JSON.stringify(stdin), { env: { ...process.env }, raiz, arquivoDoLog, modos: { modelo: "hard", coordenadas: "advisory" } });
  assert.equal(s.code, 0, s.stderr);
  assert.match(readFileSync(arquivoDoLog, "utf8"), /coordenadas-ilegiveis/);
  rmSync(raiz, { recursive: true, force: true });
});

test("linha 4: sem a linha das coordenadas avisa só na sessão avulsa; o modo off cala", async () => {
  await casos([
    ["sessão avulsa", SESSAO, { prompt: `x ${VOLTA}`, model: "sonnet" }, avisa(/falta a linha `Coordenadas: estrago=<gênero> · o_que_toca=<gênero>`/, "sem-coordenadas")],
    ["subagente sem perfil", AGENT, { subagent_type: "general-purpose", prompt: "x", model: "sonnet" }, cala],
  ]);
  const { dir, tp } = transcript(OPUS);
  cala(await decidirNoCorpo({ tool_name: SESSAO, transcript_path: tp, tool_input: { prompt: `x ${VOLTA}`, model: "sonnet" } }, { coordenadas: "off" }), "off");
  rmSync(dir, { recursive: true, force: true });
});

test("linha 5: sessão avulsa que não cita @parent avisa; com ele, em qualquer frase, cala", async () => {
  await casos([
    ["sem @parent", SESSAO, { prompt: `x\n${COORD}`, model: "sonnet" }, avisa(/DESPACHO-REPASSE aviso .*`send_message` a `@parent`/, "sem-repasse")],
    ["sem prompt", SESSAO, { model: "sonnet" }, (r, n) => assert.match(contexto(r), /DESPACHO-REPASSE aviso/, n)],
    ["com @parent", SESSAO, { prompt: `x, e devolva a @parent\n${COORD}`, model: "sonnet" }, cala],
    ["subagente devolve no mesmo turno", AGENT, { subagent_type: "general-purpose", prompt: "x", model: "sonnet" }, cala],
  ]);
});

test("linha 6: sem effort cala, com o modo antigo pedido ou não", async () => {
  const { dir, tp } = transcript(OPUS);
  const stdin = { tool_name: SESSAO, transcript_path: tp, tool_input: { prompt: `x ${VOLTA}\n${COORD}`, model: "sonnet" } };
  cala(await decidirNoCorpo(stdin, { esforco: "hard" }), "sem effort, modo antigo em hard");
  cala(await decidirNoCorpo({ ...stdin, tool_input: { ...stdin.tool_input, effort: "high" } }), "com effort");
  rmSync(dir, { recursive: true, force: true });
});

test("linha 7: a nota de nascimento só sai quando o modelo não foi escrito", async () => {
  const nota = (re) => (r, n) => {
    assert.equal(r.code, 0, r.stderr);
    assert.ok(contexto(r).startsWith(g.MARCA), `${n}: só a nota`);
    assert.match(contexto(r), re, n);
  };
  await casos([
    ["perfil com model", AGENT, { subagent_type: "code-reviewer", prompt: "x" }, nota(/`sonnet`/)],
    ["perfil com piso", AGENT, { subagent_type: "revisor-inline", prompt: "x" }, nota(/`opus`/)],
    ["fork", AGENT, { subagent_type: "fork", prompt: "x" }, nota(/`claude-opus-5-5`/)],
    ["modelo escrito", AGENT, { subagent_type: "code-reviewer", prompt: "x", model: "opus" }, cala],
  ]);
});

test("unidade: a leitura da linha das coordenadas e da tentativa", () => {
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
  // à mão valem dois campos, e a espécie inventada vale pelo gênero
  const curta = await g.parDaRegra({ ferramenta: SESSAO, input: { prompt: "Coordenadas: estrago=nao_volta/xpto · o_que_toca=harness" }, host: "claude", despacho });
  assert.equal(curta.modelo, "opus");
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
  // o modelo em shadow registra o que recusaria; os avisos seguem
  assert.ok(linhas.some((l) => l.acao === "recusaria" && l.motivo === "sessao-sem-model"));
  assert.ok(linhas.some((l) => l.acao === "avisou" && l.motivo === "sem-repasse"));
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

test("corpo direto com o código do adaptador quebrado: o modo hard da declaração segue valendo", () => {
  const raiz = repoDeTeste("hard", "\nexport const quebrado = ;\n");
  const logs = pastaTemporaria("dg-logs-");
  const rodar = (tool_input) =>
    spawnSync(process.execPath, [CORPO], {
      input: JSON.stringify({ tool_name: SESSAO, tool_input }),
      encoding: "utf8",
      env: { ...process.env, CLAUDE_PROJECT_DIR: raiz, ALTAIR_CONDUCAO_LOG_DIR: logs, VEGA_LINHA_PRAZO_MS: "60000" },
    });
  const sem = rodar({ prompt: "x" });
  assert.equal(sem.status, 2, sem.stderr);
  assert.match(sem.stderr, /a sessão nova nasceria sem modelo/);
  const com = rodar({ prompt: "x", model: "sonnet" });
  assert.equal(com.status, 0, com.stderr);
  for (const d of [raiz, logs]) rmSync(d, { recursive: true, force: true });
});

test("mutação: anular o piso mata a recusa abaixo dele", () => {
  const fonte = readFileSync(CORPO, "utf8");
  const de = 'return { acao: "recusa", motivo: "abaixo-do-piso" };';
  assert.ok(fonte.includes(de), "a mutação não achou o que anular — o teste ficou cego");
  const dir = pastaTemporaria("dg-mutante-");
  const arq = path.join(dir, "despacho-guard.mutante.js");
  writeFileSync(arq, fonte.replace(de, ";"));
  const entrada = { ferramenta: AGENT, input: { subagent_type: "r", model: "sonnet" }, sessaoModelo: OPUS, frontmatterModelo: "opus", criticoModelo: "opus" };
  assert.equal(require(arq).decidir(entrada).acao, "passa");
  assert.equal(g.decidir(entrada).motivo, "abaixo-do-piso");
  rmSync(dir, { recursive: true, force: true });
});

// ── repasse (T19, D-VEGA40-10) ────────────────────────────────────────────────────────────────

const CONDUCAO = path.join(HOOKS, "..", "scripts", "conducao");
const SESSAO_OK = { model: "sonnet" };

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
    cala(r, nome);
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

test("mutação: anular o repasse mata o aviso sem-repasse", () => {
  const fonte = readFileSync(CORPO, "utf8");
  const de = 'return { acao: "avisa", motivo: "sem-repasse" };';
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
  const prompt = `x\n${COORD.replace("o_que_toca=harness", "o_que_toca=harness/C5")}\n${VOLTA}`;
  const stdin = { tool_name: SESSAO, transcript_path: tp, tool_input: { prompt, model: "sonnet" } };
  for (const [comPergunta, espera] of [[true, true], [false, false]]) {
    const raiz = repoComCalibracao(comPergunta);
    const arquivoDoLog = path.join(raiz, "g.log");
    const s = await g.executar(JSON.stringify(stdin), { env: { ...process.env }, raiz, arquivoDoLog, modos: { modelo: "hard", coordenadas: "off" } });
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
  }
  rmSync(dir, { recursive: true, force: true });
});
