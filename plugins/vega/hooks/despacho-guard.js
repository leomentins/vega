"use strict";
// despacho-guard — PreToolUse do corpo da fábrica (VEGA-40 T4, AC-VEGA40-1, AC-VEGA40-7). Recusa o
// despacho sem modelo ou sem esforço escritos, e a recusa diz o par que a regra do corpo daria
// (`../scripts/despacho/regra.mjs`, `regraDoDespacho`). Ferramentas: `Agent` (e o nome antigo
// `Task`) e `mcp__claude-code-remote__create_session`.
// nasceu: VEGA-40 T4 — a decisão do `despacho-tier-guard` da Sistoli (decisões 15a/16a/17a/18a do
// operador, 13/11/2026) sobe ao corpo e ganha o esforço (D-VEGA40-4).
// sai quando: o host recusar sozinho o despacho sem `model` e sem `effort`.
//
// MODELO (a regra de hoje, sem mudança). O modelo sai da CLASSE DA TAREFA, nunca de quem despacha:
//   - `model` explícito passa sempre, em qualquer direção;
//   - tipo de agente com `model:` próprio no perfil (`<raiz>/.claude/agents/`) passa;
//   - tipo SEM perfil que herda (general-purpose, Explore, Plan, claude) e `create_session` sem
//     `model` recusam em qualquer sessão;
//   - perfil com `model: inherit` e `fork` passam com quem despacha no `critico` ou abaixo, e
//     recusam acima dele.
//
// ESFORÇO (novo). `create_session` e `Agent` sem `effort` recusam com motivo `sem-esforco`; o
// `fork` fica fora (roda no esforço de quem despacha e ignora `effort`). No host cujo
// `modelo_por_host.<host>.<tier>.effort` é `null` para o modelo pedido (o nível vai no slug do
// modelo), o guard cobra só `model`. O host vem de `SISTOLI_HOST` (padrão `claude`),
// pela `hostAtual` de `conducao/hosts/escolha.mjs`; fora do registro dela, recusa em hard.
//
// REPASSE (VEGA-40 T19, D-VEGA40-10). `create_session` cujo prompt não traz a cláusula de repasse
// (`CLAUSULA_DE_REPASSE`: a filha manda à mãe, por `send_message` para `@parent`, toda decisão ou
// pergunta ao operador que subir, além de pô-la no `result`) sai com motivo `sem-repasse`, no MESMO
// modo do `sem-esforco`; o aviso traz a cláusula a colar e lembra a mãe de ler o `result` da filha
// (`list_events`, `kinds: ["result"]`) antes de responder. Isento: o texto da condução (operária,
// condutora, fechamento, maestra, etapa), pela marca medida de cada um (`MARCAS_DA_CONDUCAO`), que já
// leva o contrato de aviso. `Agent` fica fora: o subagente devolve ao chamador no mesmo turno.
//
// A ENTRADA NÃO SE REESCREVE (hotfix `despacho-sem-updatedinput`, 19/12/2026). O guard nunca devolve
// `updatedInput`: o modelo em que o despachado nasce e o `despacho_id` vão a quem despacha, por
// `additionalContext` (`linhaDeNascimento`), junto dos avisos. Antes o guard colava a linha no fim do
// prompt, e no modo automático o despacho reescrito era barrado.
//
// O PAR DA REGRA. A recusa diz o par `{ model, effort }` que `regraDoDespacho` daria, pelo papel
// (`create_session` = executor, `Agent` = subagente), pelas coordenadas da linha `Coordenadas:` do
// prompt e pela tentativa escrita no prompt. Sem coordenadas ou sem adaptador, diz por que não
// calcula e dá a régua classe → tier → modelo.
//
// ADAPTADOR. A declaração do projeto (`.vega/declaracao.json`, lida por `adaptador.mjs`) dá a
// pasta do modo (`guardas.pastaDoModo`) e a pasta do log; o código do adaptador dá
// `despachoDoProjeto` (escada por host e tipo por classe). Declaração própria ausente ou
// ilegível = `adaptador-ausente`: o modelo usa o modo que a casca passou ou, sem casca, o de
// `lib/modo-do-guarda.js` (`shadow`); o esforço fica em `advisory`; a linha vai ao log.
//
// MODOS. Do modelo: `hard` recusa (exit 2) · `off` cala · outro valor (`soft`, `shadow`) loga
// `recusaria` e sai 0. Do esforço (vale para `sem-esforco` e `sem-repasse`): `hard` recusa · `off`
// cala · `advisory` (padrão) avisa por `additionalContext` e sai 0; com os dois motivos, o aviso
// traz os dois. O `off` do MODELO desliga o hook inteiro, esforço e repasse inclusive (o desligar
// da casca, `INSTALL-despacho-tier-guard.md`). Das coordenadas: `off` cala · outro valor avisa. A casca da
// Sistoli (`.claude/hooks/despacho-tier-guard.js`) passa os três e o arquivo do log.
//
// FALHA ABERTA só em erro interno, stdin ilegível, tipo desconhecido e modelo de quem despacha
// ilegível nos casos que dependem dele. Nunca crash. Este módulo é CJS e a regra é ESM: a regra
// e o adaptador entram por `import()` preguiçoso, dentro de try.

const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const NOME = "despacho-guard";
const FERRAMENTA_AGENT = "Agent";
const FERRAMENTA_SESSAO = "mcp__claude-code-remote__create_session";
const HOST_PADRAO = "claude";

/**
 * Tipos embutidos sem perfil que HERDAM o modelo de quem despacha (medido em 13/11/2026 sobre
 * 1.820 transcripts de subagente). Embutido com modelo próprio (`web-fetch`) fica fora: tipo
 * sem perfil fora desta lista vira TIPO_DESCONHECIDO e passa com log. `generalPurpose` e
 * `explore` são os embutidos do `Task` do Cursor (`.cursor/agents.md`), que também herdam: fora
 * da lista, o guard os liberava calado com o modelo em hard (revisão do fechamento da F1, VEGA-40).
 */
const EMBUTIDOS_QUE_HERDAM = new Set([
  "general-purpose",
  "Explore",
  "Plan",
  "claude",
  "generalPurpose",
  "explore",
]);
const TIPO_DESCONHECIDO = "<tipo-desconhecido>";
/** Sem tipo (vira general-purpose) ou embutido que herda: nada declara o modelo. */
const SEM_PERFIL = "<sem-perfil>";
/** `Task` é o nome antigo da ferramenta `Agent`; o matcher cobre os dois. */
const normalizar = (f) => (f === "Task" ? FERRAMENTA_AGENT : f);

/** Escada de custo das famílias do Claude. Família fora daqui = indeterminado. */
const ESCADA = { haiku: 1, sonnet: 2, opus: 3, fable: 4 };
const TIERS_PADRAO = { mecanico: "haiku", parecer: "sonnet", critico: "opus" };
const TIERS_REAIS = ["mecanico", "parecer", "critico"];
const BLOCOS = [256 * 1024, 1024 * 1024, 4 * 1024 * 1024];
const MARCA = "[despacho] O despachado nasce em";

function familia(modelo) {
  if (typeof modelo !== "string") return null;
  const m = modelo.toLowerCase();
  for (const f of Object.keys(ESCADA)) if (m.includes(f)) return f;
  return null;
}

const ehInherit = (v) =>
  typeof v === "string" && v.trim().toLowerCase() === "inherit";

const texto = (v) => typeof v === "string" && v.trim() !== "";

/**
 * Decisão pura do MODELO. Entrada: ferramenta, input, modelo de quem despacha (string|null),
 * modelo do perfil do tipo (string · null = perfil sem `model:` · "inherit" · SEM_PERFIL ·
 * TIPO_DESCONHECIDO), modelo `critico` do host.
 * Saída: `{ acao: "passa"|"recusa"|"indeterminado", motivo }`.
 */
function decidir({
  ferramenta: bruta,
  input,
  sessaoModelo,
  frontmatterModelo,
  criticoModelo,
}) {
  const ferramenta = normalizar(bruta);
  if (ferramenta !== FERRAMENTA_AGENT && ferramenta !== FERRAMENTA_SESSAO)
    return { acao: "passa", motivo: "fora-do-escopo" };
  const inp = input && typeof input === "object" ? input : {};
  // `model: "inherit"` escrito é omissão com outro nome, não escolha de modelo
  const explicito = texto(inp.model) && !ehInherit(inp.model);
  const fork = ferramenta === FERRAMENTA_AGENT && inp.subagent_type === "fork";
  const fs_ = familia(sessaoModelo);
  const fc = familia(criticoModelo) || TIERS_PADRAO.critico;
  const ateCritico = () => ESCADA[fs_] <= ESCADA[fc];

  // fork roda sempre no modelo da sessão e ignora `model`: herança por natureza
  if (fork) {
    if (!fs_)
      return { acao: "indeterminado", motivo: "modelo-da-sessao-ilegivel" };
    if (explicito)
      return familia(inp.model) === fs_
        ? { acao: "passa", motivo: "fork-declarado" }
        : { acao: "recusa", motivo: "fork-ignora-model" };
    return ateCritico()
      ? { acao: "passa", motivo: "fork-ate-critico" }
      : { acao: "recusa", motivo: "fork-acima-do-critico" };
  }

  if (explicito) return { acao: "passa", motivo: "model-explicito" };
  if (ferramenta === FERRAMENTA_SESSAO)
    return { acao: "recusa", motivo: "sessao-sem-model" };

  // Agent sem `model`: o perfil do tipo decide
  if (frontmatterModelo === SEM_PERFIL)
    return { acao: "recusa", motivo: "tipo-sem-perfil-sem-model" };
  if (frontmatterModelo === TIPO_DESCONHECIDO)
    return { acao: "indeterminado", motivo: "tipo-sem-modelo-conhecido" };
  if (texto(frontmatterModelo) && !ehInherit(frontmatterModelo))
    return { acao: "passa", motivo: "frontmatter-model" };

  // perfil que herda (`model: inherit` ou sem `model:`): herança declarada pelo perfil
  if (!fs_)
    return { acao: "indeterminado", motivo: "modelo-da-sessao-ilegivel" };
  return ateCritico()
    ? { acao: "passa", motivo: "perfil-inherit-ate-critico" }
    : { acao: "recusa", motivo: "perfil-inherit-acima-do-critico" };
}

/**
 * O nível de esforço da célula está escrito no próprio slug do modelo (`cursor-grok-4.6-medium`,
 * `…-xhigh-fast`)? Aí o modelo já o fixa e o host não tem onde declarar outro: não se cobra.
 */
function esforcoNoSlug(c) {
  if (!texto(c.model) || !texto(c.effort)) return false;
  const nivel = c.effort.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|-)${nivel}(-|$)`).test(c.model.trim());
}

/** A célula pede `effort` no despacho: tem esforço e ele não vem fixo no slug. */
function celulaCobraEsforco(c) {
  return c.effort !== null && c.effort !== undefined && !esforcoNoSlug(c);
}

/**
 * O host cobra `effort` para este despacho? `false` quando a célula do modelo pedido no mapa do
 * host tem `effort: null` ou traz o nível no slug; sem modelo pedido, ou modelo fora do mapa,
 * cobra se alguma célula real do host pede esforço. Sem mapa (adaptador ausente), cobra.
 */
function hostCobraEsforco(mapa, modelo) {
  if (!mapa || typeof mapa !== "object") return true;
  const celulas = TIERS_REAIS.map((t) => mapa[t]).filter(
    (c) => c && typeof c === "object",
  );
  if (!celulas.length) return true;
  if (texto(modelo) && !ehInherit(modelo)) {
    const m = modelo.trim();
    const fm = familia(m);
    const casa = celulas.find(
      (c) =>
        c.model === m || (fm !== null && familia(c.model) === fm),
    );
    if (casa) return celulaCobraEsforco(casa);
  }
  return celulas.some(celulaCobraEsforco);
}

/**
 * Decisão pura do ESFORÇO. Saída: `{ acao: "passa"|"recusa", motivo }`. `fork` fica fora: roda no
 * esforço de quem despacha e ignora `effort`.
 */
function decidirEsforco({ ferramenta: bruta, input, mapa }) {
  const ferramenta = normalizar(bruta);
  if (ferramenta !== FERRAMENTA_AGENT && ferramenta !== FERRAMENTA_SESSAO)
    return { acao: "passa", motivo: "fora-do-escopo" };
  const inp = input && typeof input === "object" ? input : {};
  if (ferramenta === FERRAMENTA_AGENT && inp.subagent_type === "fork")
    return { acao: "passa", motivo: "fork-sem-esforco-proprio" };
  if (texto(inp.effort)) return { acao: "passa", motivo: "effort-explicito" };
  if (!hostCobraEsforco(mapa, inp.model))
    return { acao: "passa", motivo: "host-sem-esforco-no-modelo" };
  return { acao: "recusa", motivo: "sem-esforco" };
}

/**
 * REPASSE (VEGA-40 T19, D-VEGA40-10). A cláusula que a sessão filha de uma sessão avulsa leva no
 * prompt: sem ela, a filha sobe a decisão só no próprio `result`, e a mãe responde ao operador sem
 * a ler. O guard a cobra só no `create_session` (o `Agent` devolve ao chamador no mesmo turno).
 */
const CLAUSULA_DE_REPASSE =
  "[repasse] Toda decisão ou pergunta ao operador que subir nesta sessão vai também à sessão que te criou: " +
  '`send_message` com `session_id` = `"@parent"` e o bloco verbatim, além de ficar no teu `result`; ' +
  "depois de mandar, pare e espere a resposta por mensagem.";

/**
 * As marcas dos textos com que a condução cria sessão, medidas no `conducao.mjs` e nos módulos
 * dele (T19). Cada texto já leva o contrato de aviso à mãe, e por isso fica isento do repasse.
 * Mudou a abertura de um desses textos ⇒ a marca daqui muda junto (o teste gera cada texto
 * pela função real e falha se a marca deixar de casar). Toda marca casa a ABERTURA do prompt (sem
 * a flag `m`): a mesma linha citada no meio de um prompt avulso não isenta.
 */
const MARCAS_DA_CONDUCAO = Object.freeze([
  // partida da operária: `partidaDoBrief` (git-conducao.mjs), a primeira linha do contrato
  { papel: "operaria", re: /^## contrato da operária — T\d{1,3} · nonce `[0-9a-f]{16}`/ },
  // condutora de fase, a primeira (adota o ramo), a de planejamento e a herdeira de condutora:
  // `textoDaProximaSessao` e `textoDaHerdeira` (conducao.mjs)
  { papel: "condutora", re: /^Conduzir \S+ — [^\n]*pela skill \S*\/skills\/conducao\/SKILL\.md/ },
  // condutora de fechamento: `textoDoFechamento` (conducao.mjs), com ou sem o fechamento do projeto
  { papel: "fechamento", re: /^(?:Rode o \S+ do \S+\.|feche o ciclo \S+ numa sessão limpa)\nCiclo conduzido \(worktree: [^\n]*\); archive_session da / },
  // maestra e herdeira de maestra: `textoDaMaestra` (niveis.mjs), o único texto com que uma
  // maestra nasce por `create_session` (a primeira, o operador abre)
  { papel: "maestra", re: /^Maestra de \S+ \(condução em 3 níveis\), / },
  // etapa do planejamento: `etapa.mjs`, a abertura e o contrato de retorno a @parent
  { papel: "etapa", re: /^Rode o \S+ do \S+(?:, rodada \d+ de \d+)?\.\n\nContrato de retorno \(a sessão que te criou é @parent; fale com ela por send_message\):\n/ },
]);

const semEspacos = (s) => s.replace(/\s+/g, " ").trim();

/** O papel da condução cujo texto o prompt é, ou `null`. */
function papelDaConducao(prompt) {
  if (typeof prompt !== "string") return null;
  const aberto = prompt.replace(/^\s+/, "");
  const m = MARCAS_DA_CONDUCAO.find((x) => x.re.test(aberto));
  return m ? m.papel : null;
}

/**
 * Decisão pura do REPASSE. Saída: `{ acao: "passa"|"recusa", motivo }`. Só `create_session`:
 * prompt com a cláusula (espaços normalizados) ou com a marca de um texto da condução passa.
 */
function decidirRepasse({ ferramenta: bruta, input }) {
  const ferramenta = normalizar(bruta);
  if (ferramenta !== FERRAMENTA_SESSAO)
    return { acao: "passa", motivo: "fora-do-escopo" };
  const inp = input && typeof input === "object" ? input : {};
  const p = typeof inp.prompt === "string" ? inp.prompt : "";
  if (semEspacos(p).includes(semEspacos(CLAUSULA_DE_REPASSE)))
    return { acao: "passa", motivo: "clausula-no-prompt" };
  const papel = papelDaConducao(p);
  if (papel) return { acao: "passa", motivo: `texto-da-conducao:${papel}` };
  return { acao: "recusa", motivo: "sem-repasse" };
}

/** Texto do repasse que falta: recusa (`hard`) ou aviso (`advisory`). */
function mensagemDeRepasse({ recusa }) {
  return (
    `DESPACHO-REPASSE ${recusa ? "recusa" : "aviso (não recusa nesta rodada)"} — sem-repasse: o prompt da sessão nova ` +
    "não traz a cláusula de repasse (AC-VEGA40-1, D-VEGA40-10). Sem ela, a filha sobe a decisão só no próprio `result` " +
    "e ninguém avisa o operador. Cole no prompt, verbatim:\n" +
    `  ${CLAUSULA_DE_REPASSE}\n` +
    "E você, a mãe: antes de responder ao operador sobre o que a filha fez, leia o `result` dela " +
    '(`list_events` com `kinds: ["result"]`) e traga a ele toda decisão que ela subiu.'
  );
}

/** Tier de despacho do modelo no host claude: mecanico · parecer · critico · acima do critico. */
function tierDoModelo(modelo, tiers = TIERS_PADRAO) {
  const f = familia(modelo);
  if (!f) return null;
  for (const t of TIERS_REAIS) if (familia(tiers[t]) === f) return t;
  const fc = familia(tiers.critico) || TIERS_PADRAO.critico;
  return ESCADA[f] > ESCADA[fc] ? "acima do critico" : null;
}

/** Tier de executor de `.agents/decisao/executor-tier-policy.md` (Fable · Opus · Sonnet/Haiku). */
function executorDoModelo(modelo) {
  const f = familia(modelo);
  if (f === "fable") return "Fable";
  if (f === "opus") return "Opus";
  if (f === "sonnet" || f === "haiku") return "Sonnet/Haiku";
  return null;
}

/** As poucas linhas classe → tier → modelo que a recusa leva (resumo de `tiers.regua`). */
function resumoDeTier(tiers = TIERS_PADRAO) {
  const acima = Object.keys(ESCADA).filter(
    (f) => ESCADA[f] > ESCADA[familia(tiers.critico) || TIERS_PADRAO.critico],
  );
  return [
    `  mecanico = ${tiers.mecanico}: retorno é enum ou formato fixo; não julga estado externo`,
    `  parecer  = ${tiers.parecer}: lê e devolve, e escreve o que é mecânico (código pequeno, lote, texto não normativo)`,
    `  critico  = ${tiers.critico}: os 4 gatilhos (DROP/RLS, auth, PHI/repasse, prosa normativa), julgamento sobre estado externo, decisão`,
    `  acima do critico (${acima.join(", ") || "nenhum"}): só declarado, com o motivo dito na mensagem do disparo`,
  ].join("\n");
}

/** A linha do par da regra, ou a razão de não o calcular. */
function linhaDoPar(par) {
  if (!par) return "";
  if (par.erro)
    return `\nPar da regra do corpo (regraDoDespacho): não calculado — ${par.erro}.`;
  return (
    `\nPar da regra do corpo (regraDoDespacho, papel ${par.papel}): ` +
    `model=${par.modelo} · effort=${par.esforco === null ? "(o host não oferece; só model)" : par.esforco}` +
    ` — ${par.motivo}.`
  );
}

/** O aviso da pergunta da troca de modelo que a regra devolveu: o número, as coordenadas e o comando que a abre. */
function avisoDaPerguntaDeModelo(p) {
  const coord = Object.entries(p.coordenadas || {})
    .map(([k, v]) => `${k}=${v}`)
    .join(" ");
  return (
    `[troca-de-modelo] ${p.texto} ` +
    `Abra a pergunta ao operador pelo \`pergunta/comando.mjs abrir\`, com as coordenadas ${coord}; ` +
    `o despacho segue com o par da regra.`
  );
}

function mensagem(d, { ferramenta, sessaoModelo, tipo, tiers, par }) {
  const alvo =
    ferramenta === FERRAMENTA_SESSAO
      ? "a sessão nova"
      : `o subagente (${tipo || "general-purpose"})`;
  const herdaria = sessaoModelo || "o modelo de quem despacha";
  let porque;
  if (d.motivo === "fork-ignora-model")
    porque = `${alvo} é fork: ignora \`model\` e roda sempre em ${herdaria}. Para outro modelo, use um tipo de agente com \`model\`; para ficar neste, declare \`model\` igual ao da sessão.`;
  else if (
    d.motivo === "fork-acima-do-critico" ||
    d.motivo === "perfil-inherit-acima-do-critico"
  )
    porque = `${alvo} herdaria ${herdaria}, acima do critico, por omissão. Declare o modelo do critico, ou outro tier com o motivo dito na mensagem do disparo.`;
  else
    porque = `${alvo} nasceria sem modelo declarado (herdaria ${herdaria}). Declare \`model\` pela classe da tarefa.`;
  return (
    `DESPACHO-TIER-GUARD recusa — ${porque}\n` +
    `Classe → tier → modelo no host claude (régua única: tiers.regua em .claude/state/host-parity-baseline.json · /matriz-canonica §Eixo de tier):\n` +
    resumoDeTier(tiers) +
    "\nEscrever não sobe a critico sozinho; trabalho misto com parte mecânica maior se divide (D19a)." +
    "\nSubir ou descer declarado vale sempre; o que não vale é modelo por omissão." +
    linhaDoPar(par)
  );
}

/** Texto do esforço que falta: recusa (`hard`) ou aviso (`advisory`). */
function mensagemDeEsforco({ ferramenta, tipo, par, recusa }) {
  const alvo =
    ferramenta === FERRAMENTA_SESSAO
      ? "a sessão nova"
      : `o subagente (${tipo || "general-purpose"})`;
  return (
    `DESPACHO-ESFORCO ${recusa ? "recusa" : "aviso (não recusa nesta rodada)"} — ${alvo} ` +
    "nasceria sem `effort` declarado (herdaria o esforço de quem despacha). Declare `effort` junto de `model`, " +
    "pelo papel, pelas coordenadas e pela tentativa (AC-VEGA40-1)." +
    linhaDoPar(par)
  );
}

/** Modelo em que o despachado nasce, quando se sabe. */
function modeloDeNascimento({
  ferramenta: bruta,
  input,
  sessaoModelo,
  frontmatterModelo,
}) {
  const ferramenta = normalizar(bruta);
  const inp = input && typeof input === "object" ? input : {};
  const fork = ferramenta === FERRAMENTA_AGENT && inp.subagent_type === "fork";
  if (fork) return sessaoModelo || null;
  if (texto(inp.model) && !ehInherit(inp.model)) return inp.model.trim();
  if (ferramenta !== FERRAMENTA_AGENT) return null;
  if (
    typeof frontmatterModelo === "string" &&
    frontmatterModelo !== SEM_PERFIL &&
    frontmatterModelo !== TIPO_DESCONHECIDO &&
    frontmatterModelo.trim() &&
    !ehInherit(frontmatterModelo)
  )
    return frontmatterModelo;
  if (
    frontmatterModelo === null ||
    ehInherit(frontmatterModelo) ||
    frontmatterModelo === SEM_PERFIL
  )
    return sessaoModelo || null;
  return null;
}

/**
 * A nota a QUEM DESPACHA sobre o modelo em que o despachado nasce, por `additionalContext`; `null`
 * se não se sabe o modelo. O guard nunca reescreve a entrada (`updatedInput`): no modo automático a
 * entrada reescrita volta ao classificador como pedido novo e o despacho é barrado ou pede de novo
 * (medido em 19/12/2026, três sessões). Quem quer que o despachado saiba o modelo ou o id escreve no
 * prompt; a ligação pedido → servido é pelo `nonce`, no log do despacho, nunca pelo texto.
 */
function linhaDeNascimento(modelo, tiers = TIERS_PADRAO, despachoId = null) {
  const tier = tierDoModelo(modelo, tiers);
  const exec = executorDoModelo(modelo);
  if (!tier || !exec) return null;
  return (
    `${MARCA} \`${modelo}\` — tier de despacho \`${tier}\` (host claude) · tier de executor ` +
    `${exec} em \`.agents/decisao/executor-tier-policy.md\`.` +
    (despachoId ? ` Despacho \`${despachoId}\`.` : "") +
    " O prompt segue como foi escrito (o guard não o reescreve)."
  );
}

/**
 * A linha das coordenadas no prompt: `Coordenadas:` no começo de uma linha, com ou sem marcador
 * de lista e negrito, seguida de algum valor.
 */
const COORDENADAS_RE =
  /^[ \t]*(?:[-*][ \t]+)?(?:\*\*)?Coordenadas:(?:\*\*)?[ \t]*(\S.*)$/m;

function temCoordenadas(input) {
  const p = input && typeof input === "object" ? input.prompt : null;
  return typeof p === "string" && COORDENADAS_RE.test(p);
}

/** As coordenadas escritas no prompt, `{ estrago: "…", … }`, ou `null` sem a linha. */
function coordenadasDoPrompt(input) {
  const p = input && typeof input === "object" ? input.prompt : null;
  if (typeof p !== "string") return null;
  const m = COORDENADAS_RE.exec(p);
  if (!m) return null;
  const saida = {};
  for (const parte of m[1].split("·")) {
    const kv = /^\s*([a-z_]+)\s*=\s*(\S+)\s*$/.exec(parte.replace(/`/g, ""));
    if (kv) saida[kv[1]] = kv[2];
  }
  return Object.keys(saida).length ? saida : null;
}

/** A tentativa escrita no prompt da sessão (`tentativa 2`); 1 quando não há. */
function tentativaDoPrompt(input) {
  const p = input && typeof input === "object" ? input.prompt : null;
  const m = typeof p === "string" ? /\btentativa\s+([1-3])\b/i.exec(p) : null;
  return m ? Number(m[1]) : 1;
}

/** Aviso do despacho sem a linha das coordenadas; `null` fora do escopo ou com a linha. */
function avisoDeCoordenadas({ ferramenta: bruta, input }) {
  const ferramenta = normalizar(bruta);
  if (ferramenta !== FERRAMENTA_AGENT && ferramenta !== FERRAMENTA_SESSAO)
    return null;
  if (temCoordenadas(input)) return null;
  const alvo =
    ferramenta === FERRAMENTA_SESSAO ? "a sessão nova" : "o subagente";
  return (
    `DESPACHO-COORDENADAS aviso (não recusa) — o prompt para ${alvo} não traz a linha \`Coordenadas:\` ` +
    "(AC-VEGA39-2). O despacho passou. No próximo, escreva no prompt: " +
    "`Coordenadas: estrago=<gênero/espécie> · etapa=<…> · quem_decide=<…> · o_que_toca=<…>` " +
    "(níveis em `.claude/skills/vega/scripts/coordenadas/coordenadas.mjs`; numa task de plano, as do bullet `**Coordenadas:**` dela)."
  );
}

// ── leitura (impura) ──────────────────────────────────────────────────────────────────────────

function modeloDaLinha(linha, aceitaSidechain) {
  if (
    !linha ||
    linha.indexOf('"assistant"') < 0 ||
    linha.indexOf('"model"') < 0
  )
    return null;
  let o;
  try {
    o = JSON.parse(linha);
  } catch {
    return null;
  }
  if (!o || o.type !== "assistant" || !o.message) return null;
  if (o.isSidechain && !aceitaSidechain) return null;
  const m = o.message.model;
  if (typeof m !== "string" || m === "<synthetic>") return null;
  return m;
}

/** Último `message.model` de assistente no arquivo, de trás para frente; `null` se não há. */
function ultimoModelo(caminho, aceitaSidechain) {
  let fd;
  try {
    fd = fs.openSync(caminho, "r");
  } catch {
    return null;
  }
  try {
    const bytes = fs.fstatSync(fd).size;
    for (const bloco of BLOCOS) {
      const tam = Math.min(bloco, bytes);
      const buf = Buffer.alloc(tam);
      fs.readSync(fd, buf, 0, tam, bytes - tam);
      const linhas = buf.toString("utf8").split("\n");
      if (tam < bytes) linhas.shift();
      for (let i = linhas.length - 1; i >= 0; i--) {
        const m = modeloDaLinha(linhas[i], aceitaSidechain);
        if (m) return m;
      }
      if (tam >= bytes) break;
    }
    return null;
  } catch {
    return null;
  } finally {
    try {
      fs.closeSync(fd);
    } catch {
      /* auxiliar */
    }
  }
}

/** Modelo de quem despacha: o do subagente quando há `agent_id`, senão o da sessão. */
function modeloDeQuemDespacha(stdin) {
  const tp = stdin && stdin.transcript_path;
  if (typeof tp !== "string" || !tp)
    return { modelo: null, fonte: "sem-transcript" };
  const aid = stdin.agent_id;
  if (typeof aid === "string" && aid) {
    if (!/^[A-Za-z0-9_-]+$/.test(aid))
      return { modelo: null, fonte: "agent-id-invalido" };
    const sub = path.join(
      path.dirname(tp),
      path.basename(tp, ".jsonl"),
      "subagents",
      `agent-${aid}.jsonl`,
    );
    return {
      modelo: ultimoModelo(sub, true),
      fonte: "subagente",
      caminho: sub,
    };
  }
  return { modelo: ultimoModelo(tp, false), fonte: "sessao", caminho: tp };
}

/**
 * `model:` do perfil do tipo em `dirAgentes`: string do frontmatter; `null` = perfil sem `model:`;
 * SEM_PERFIL = sem tipo ou embutido que herda; TIPO_DESCONHECIDO = sem perfil aqui e fora de
 * EMBUTIDOS_QUE_HERDAM.
 */
function modeloDoFrontmatter(tipo, dirAgentes) {
  if (tipo === null || tipo === undefined || tipo === "") return SEM_PERFIL;
  if (typeof tipo !== "string") return TIPO_DESCONHECIDO;
  if (EMBUTIDOS_QUE_HERDAM.has(tipo)) return SEM_PERFIL;
  if (!/^[A-Za-z0-9_-]+$/.test(tipo)) return TIPO_DESCONHECIDO;
  if (!dirAgentes) return TIPO_DESCONHECIDO;
  let txt;
  try {
    txt = fs.readFileSync(path.join(dirAgentes, `${tipo}.md`), "utf8");
  } catch {
    return TIPO_DESCONHECIDO;
  }
  return modeloDoTexto(txt);
}

/** `model:` do frontmatter de um perfil; `null` sem frontmatter ou sem valor na MESMA linha. */
function modeloDoTexto(txt) {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(txt);
  if (!fm) return null;
  // `[ \t]*`, nunca `\s*`: `model:` vazio não pode capturar o token da linha seguinte
  const linha = /^model:[ \t]*["']?([^"'\s#]+)/m.exec(fm[1]);
  return linha ? linha[1] : null;
}

/** Os modelos dos tiers do host claude tirados do mapa do adaptador; `null` se ilegível. */
function tiersDoMapa(mapa) {
  if (!mapa || typeof mapa !== "object") return null;
  const t = {};
  for (const k of TIERS_REAIS) t[k] = mapa[k] && mapa[k].model;
  return TIERS_REAIS.every((k) => familia(t[k])) ? t : null;
}

/** Pasta-base sem o núcleo: só para o log quando a declaração não se lê. */
function pastaBase(env) {
  if (env.ALTAIR_CONDUCAO_LOG_DIR) return env.ALTAIR_CONDUCAO_LOG_DIR;
  return path.join(
    env.XDG_STATE_HOME || path.join(os.homedir(), ".local", "state"),
    "altair",
    "conducao",
  );
}

const PASTA_DO_NUCLEO = path.join(__dirname, "..", "scripts");

/**
 * O adaptador do projeto em `raiz`: `{ ok, pastaDoLog, despacho, especies, erro }`. Declaração do
 * núcleo (o repo não tem a sua) conta como ausente: a página e a escada dela são de outro projeto.
 */
async function lerProjeto(raiz, env) {
  try {
    const ad = await import(
      path.join(PASTA_DO_NUCLEO, "conducao", "adaptador.mjs")
    );
    const decl = ad.lerAdaptador(raiz, { env });
    if (decl.origem !== "repo")
      return { ok: false, erro: "o repositório não tem declaração própria" };
    let despacho = null;
    if (typeof decl.codigo === "string" && decl.codigo.endsWith(".mjs")) {
      const arq = path.join(raiz, ad.pastaDoAdaptador(raiz), decl.codigo);
      const mod = await import(arq);
      despacho = mod.despachoDoProjeto || null;
    }
    return { ok: true, pastaDoLog: decl.pastaDoLog, despacho, erro: null };
  } catch (e) {
    return { ok: false, erro: String((e && e.message) || e).slice(0, 300) };
  }
}

/** O par da regra do corpo para o despacho; `{ erro }` quando não se calcula. */
async function parDaRegra({ ferramenta, input, host, despacho }) {
  if (!despacho || typeof despacho.escadaDoHost !== "function")
    return { erro: "sem o adaptador do projeto (despachoDoProjeto)" };
  const coordenadas = coordenadasDoPrompt(input);
  if (!coordenadas || !coordenadas.estrago)
    return {
      erro: "o prompt não traz a linha `Coordenadas:` com o estrago",
    };
  const papel = ferramenta === FERRAMENTA_SESSAO ? "executor" : "subagente";
  try {
    const { regraDoDespacho } = await import(
      path.join(PASTA_DO_NUCLEO, "despacho", "regra.mjs")
    );
    const r = regraDoDespacho({
      papel,
      coordenadas,
      tentativa: papel === "executor" ? tentativaDoPrompt(input) : 1,
      host,
      adaptador: despacho,
    });
    return { papel, ...r };
  } catch (e) {
    return { erro: String((e && e.message) || e).slice(0, 300) };
  }
}

/** Modo de um guard pelo adaptador (`lib/modo-do-guarda.js`); `null` se a lib não carrega. */
function modoDoAdaptador(nome, raiz, env) {
  try {
    const { lerModoDoGuarda } = require(
      path.join(__dirname, "lib", "modo-do-guarda.js"),
    );
    return lerModoDoGuarda(nome, raiz, env);
  } catch {
    return null;
  }
}

/** Os três modos: os que a casca passou, senão os do adaptador, senão os padrões. */
function resolverModos(recebidos, raiz, env, adaptadorOk) {
  const r = recebidos || {};
  const lido = (nome) =>
    adaptadorOk ? modoDoAdaptador(nome, raiz, env) : null;
  let modelo = r.modelo;
  if (!modelo) {
    const m = lido("despacho-tier-guard");
    modelo = (m && m.valor) || "shadow";
  }
  let esforco = r.esforco;
  if (!esforco) {
    const m = lido("despacho-esforco");
    esforco = m && m.lido !== "sem-campo" && m.lido !== "ausente" ? m.valor : "advisory";
  }
  esforco = esforco === "hard" || esforco === "off" ? esforco : "advisory";
  let coordenadas = r.coordenadas;
  if (!coordenadas) {
    const m = lido("despacho-coordenadas");
    coordenadas = m && m.valor === "off" ? "off" : "advisory";
  }
  return { modelo, esforco, coordenadas };
}

function gravar(arquivo, evento) {
  try {
    fs.mkdirSync(path.dirname(arquivo), { recursive: true });
    fs.appendFileSync(
      arquivo,
      JSON.stringify({ ts: new Date().toISOString(), ...evento }) + "\n",
    );
  } catch {
    /* log é auxiliar */
  }
}

/**
 * Corre o guard sobre o payload cru. Devolve `{ code, stdout, stderr }`.
 * opcoes: `env` · `raiz` (do projeto; padrão `CLAUDE_PROJECT_DIR` ou cwd) · `modos`
 * (`{ modelo, esforco, coordenadas }`, da casca) · `arquivoDoLog` · `tiers` (da casca).
 */
async function executar(bruto, opcoes = {}) {
  const env = opcoes.env || process.env;
  const raiz = path.resolve(
    opcoes.raiz || env.CLAUDE_PROJECT_DIR || process.cwd(),
  );
  const saida = { code: 0, stdout: "", stderr: "" };
  let stdin;
  try {
    stdin = JSON.parse(bruto);
  } catch (e) {
    gravar(
      opcoes.arquivoDoLog || path.join(pastaBase(env), `${NOME}.log`),
      { acao: "stdin-ilegivel", err: String(e) },
    );
    return saida;
  }
  const ferramenta = normalizar(stdin && stdin.tool_name);
  if (ferramenta !== FERRAMENTA_AGENT && ferramenta !== FERRAMENTA_SESSAO)
    return saida;
  // a casca desligou: nada a ler nem a logar
  if (opcoes.modos && opcoes.modos.modelo === "off") return saida;

  const projeto = await lerProjeto(raiz, env);
  const arquivoDoLog =
    opcoes.arquivoDoLog ||
    path.join(projeto.ok ? projeto.pastaDoLog : pastaBase(env), `${NOME}.log`);
  const log = (evento) => gravar(arquivoDoLog, evento);
  if (!projeto.ok)
    log({
      acao: "adaptador-ausente",
      raiz: path.basename(raiz),
      erro: projeto.erro,
    });
  const modos = resolverModos(opcoes.modos, raiz, env, projeto.ok);
  if (modos.modelo === "off") return saida;

  // Onde este processo roda (VEGA-43 T16): só escolhe a escada de modelo; para onde a task abre é da declaração.
  let host = texto(env.SISTOLI_HOST) ? env.SISTOLI_HOST.trim() : HOST_PADRAO;
  try {
    const { hostAtual } = await import(path.join(PASTA_DO_NUCLEO, "conducao", "hosts", "escolha.mjs"));
    host = hostAtual(env);
  } catch (e) {
    const doHost = e && e.codigo === "host-fora-do-registro";
    const bloqueia = doHost && modos.modelo === "hard";
    log(
      doHost
        ? { acao: bloqueia ? "recusou" : "recusaria", motivo: e.codigo, modo: modos.modelo, ferramenta, host }
        : { acao: "escolha-ilegivel", erro: String((e && e.message) || e).slice(0, 300) },
    );
    if (bloqueia) {
      saida.code = 2;
      saida.stderr = `${NOME}: ${e.message}\n`;
      return saida;
    }
  }
  let mapa = null;
  if (projeto.despacho && typeof projeto.despacho.escadaDoHost === "function")
    try {
      mapa = projeto.despacho.escadaDoHost(host);
    } catch (e) {
      mapa = null;
      log({ acao: "escada-ilegivel", host, erro: String((e && e.message) || e).slice(0, 300) });
    }
  let mapaClaude = mapa;
  if (host !== HOST_PADRAO && projeto.despacho)
    try {
      mapaClaude = projeto.despacho.escadaDoHost(HOST_PADRAO);
    } catch (e) {
      mapaClaude = null;
      log({ acao: "escada-ilegivel", host: HOST_PADRAO, erro: String((e && e.message) || e).slice(0, 300) });
    }
  const tiersDoAdaptador = tiersDoMapa(mapaClaude);
  const tiers = opcoes.tiers || tiersDoAdaptador || { ...TIERS_PADRAO };
  const tiersOk = Boolean(opcoes.tiers || tiersDoAdaptador);

  const input = (stdin && stdin.tool_input) || {};
  const tipo =
    typeof input.subagent_type === "string" ? input.subagent_type : null;
  const { modelo: sessaoModelo, fonte, caminho } = modeloDeQuemDespacha(stdin);
  const frontmatterModelo =
    ferramenta === FERRAMENTA_AGENT
      ? modeloDoFrontmatter(tipo, path.join(raiz, ".claude", "agents"))
      : null;
  const d = decidir({
    ferramenta,
    input,
    sessaoModelo,
    frontmatterModelo,
    criticoModelo: tiers.critico,
  });
  const e = decidirEsforco({ ferramenta, input, mapa });
  const recusaModelo = d.acao === "recusa";
  const recusaEsforco = e.acao === "recusa" && modos.esforco !== "off";
  const par =
    recusaModelo || recusaEsforco
      ? await parDaRegra({ ferramenta, input, host, despacho: projeto.despacho })
      : null;

  const registro = {
    acao: d.acao,
    motivo: d.motivo,
    modo: modos.modelo,
    ferramenta,
    tipo,
    host,
    sessao_modelo: sessaoModelo,
    fonte,
    ...(d.acao === "indeterminado" && caminho ? { caminho } : {}),
    critico: tiers.critico,
    ...(tiersOk ? {} : { tiers_fonte: "padrao" }),
  };
  const r = { ferramenta, sessaoModelo, tipo, tiers, par };
  const erros = [];
  if (recusaModelo) {
    const bloqueia = modos.modelo === "hard";
    log({ ...registro, acao: bloqueia ? "recusou" : "recusaria" });
    if (bloqueia) erros.push(mensagem(d, r));
  } else if (d.acao === "indeterminado" || !tiersOk) log(registro);

  let avisoEsforco = null;
  if (recusaEsforco) {
    const bloqueia = modos.esforco === "hard";
    log({
      acao: bloqueia ? "recusou" : "avisou",
      motivo: e.motivo,
      modo: modos.esforco,
      ferramenta,
      tipo,
      host,
      ...(par && !par.erro
        ? { par_modelo: par.modelo, par_esforco: par.esforco }
        : {}),
    });
    const msg = mensagemDeEsforco({
      ferramenta,
      tipo,
      par: recusaModelo && erros.length ? null : par,
      recusa: bloqueia,
    });
    if (bloqueia) erros.push(msg);
    else avisoEsforco = msg;
  }

  // o repasse divide o modo do esforço (D-VEGA40-10): mesmo `advisory`, mesmo `hard`, mesmo `off`
  const rp = decidirRepasse({ ferramenta, input });
  let avisoRepasse = null;
  // a isenção pela marca vai ao log: é o denominador que mostra marca que isenta demais
  if (rp.motivo.startsWith("texto-da-conducao:") && modos.esforco !== "off")
    log({ acao: "isentou", motivo: rp.motivo, modo: modos.esforco, ferramenta, host });
  if (rp.acao === "recusa" && modos.esforco !== "off") {
    const bloqueia = modos.esforco === "hard";
    log({
      acao: bloqueia ? "recusou" : "avisou",
      motivo: rp.motivo,
      modo: modos.esforco,
      ferramenta,
      host,
    });
    const msg = mensagemDeRepasse({ recusa: bloqueia });
    if (bloqueia) erros.push(msg);
    else avisoRepasse = msg;
  }
  if (erros.length) {
    saida.code = 2;
    saida.stderr = erros.join("\n\n") + "\n";
    return saida;
  }

  // passou: quem despacha lê, no próprio contexto, o modelo em que o despachado nasce e o id do
  // despacho; a entrada segue intocada (sem `updatedInput`, ver `linhaDeNascimento`)
  const nasce = modeloDeNascimento({
    ferramenta,
    input,
    sessaoModelo,
    frontmatterModelo,
  });
  const despachoId = crypto.randomUUID();
  const notaDeNascimento = linhaDeNascimento(nasce, tiers, despachoId);
  const avisoCoord =
    modos.coordenadas === "off"
      ? null
      : avisoDeCoordenadas({ ferramenta, input });
  if (avisoCoord)
    log({
      acao: "avisou",
      motivo: "sem-coordenadas",
      modo: "advisory",
      ferramenta,
      tipo,
    });
  // A pergunta da troca de modelo (calibração no topo do esforço, D-VEGA40-14) não se perde no despacho:
  // o guard a avisa a quem despacha, que a abre pelo `pergunta/comando.mjs abrir`. Só avisa; nunca recusa.
  let avisoModelo = null;
  if (modos.esforco !== "off") {
    const doPar =
      par ??
      (projeto.ok && projeto.despacho
        ? await parDaRegra({ ferramenta, input, host, despacho: projeto.despacho })
        : null);
    if (doPar && doPar.pergunta) {
      avisoModelo = avisoDaPerguntaDeModelo(doPar.pergunta);
      log({
        acao: "avisou",
        motivo: "pergunta-de-troca-de-modelo",
        modo: "advisory",
        ferramenta,
        tipo,
        host,
      });
    }
  }
  const contexto = [
    avisoEsforco,
    avisoRepasse,
    avisoCoord,
    avisoModelo,
    notaDeNascimento,
  ]
    .filter(Boolean)
    .join("\n\n");
  if (contexto)
    saida.stdout = JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        additionalContext: contexto,
      },
    });
  // a linha do despacho (D-VEGA40-7): só chaves da lista fechada de `linha.mjs`, nunca `prompt` nem
  // `description`; quem a grava é o `rodarComoHook`, depois do stdout e antes do exit
  saida.linha = {
    tipo: "pedido",
    despacho_id: despachoId,
    nonce: nonceDoInput(input),
    host,
    quem_despachou: ferramenta,
    tipo_de_agente: tipo,
    coordenadas: coordenadasDoPrompt(input),
    "gen_ai.request.model":
      texto(input.model) && !ehInherit(input.model) ? input.model.trim() : null,
    "gen_ai.request.reasoning.level": texto(input.effort)
      ? input.effort.trim()
      : null,
    tentativa:
      ferramenta === FERRAMENTA_SESSAO ? tentativaDoPrompt(input) : null,
  };
  saida.raiz = raiz;
  saida.arquivoDoLog = arquivoDoLog;
  return saida;
}

/**
 * O token de 16 hex da ação (`nonce()` da condução) nos campos de texto do input; `null` sem ele. Vale
 * primeiro a forma marcada (`nonce \`<16 hex>\``, a do contrato da operária): um SHA curto ou outro
 * hex citado antes dela ligaria o servido à linha de outro despacho. Sem a marca, o primeiro token
 * solto, a mesma leitura do `conducao-nonce-guard`.
 */
function nonceDoInput(input) {
  const textos = [];
  const andar = (v, fundo) => {
    if (typeof v === "string") textos.push(v);
    else if (fundo < 4 && v && typeof v === "object")
      for (const x of Object.values(v)) andar(x, fundo + 1);
  };
  andar(input, 0);
  for (const t of textos) {
    const m = /\bnonce `([0-9a-f]{16})`/.exec(t);
    if (m) return m[1];
  }
  for (const t of textos) {
    const m = /\b[0-9a-f]{16}\b/.exec(t);
    if (m) return m[0];
  }
  return null;
}

const LINHA_DO_DESPACHO = path.join(
  __dirname,
  "..",
  "scripts",
  "despacho",
  "linha.mjs",
);
const PRAZO_DO_DESTINO_MS = 1500;

/**
 * Grava a linha pelo `linha.mjs --stdin`, síncrono e com prazo: o hook sai logo depois, e um
 * `import()` morreria no `exit`. Falha ou demora do destino vira `linha-perdida` no log (só o
 * `despacho_id` e o motivo, nunca o stderr nem a linha) e nunca muda o código de saída.
 */
function gravarLinhaDoDespacho(linha, raiz, env, arquivoDoLog) {
  try {
    execFileSync(process.execPath, [LINHA_DO_DESPACHO, "--stdin"], {
      input: JSON.stringify({ op: "gravar", raiz, linha }),
      // A env é da suíte (ver `linha.mjs`): estica o prazo com a máquina de teste cheia.
      timeout: Number(env?.VEGA_LINHA_PRAZO_MS) || PRAZO_DO_DESTINO_MS,
      env,
      stdio: ["pipe", "ignore", "ignore"],
    });
  } catch (e) {
    const motivo =
      e && e.code === "ETIMEDOUT"
        ? "timeout"
        : e && typeof e.status === "number"
          ? "exit"
          : "throw";
    gravar(arquivoDoLog, {
      acao: "linha-perdida",
      despacho_id: linha.despacho_id,
      motivo,
    });
  }
}

/** Modo do guarda para o erro interno: o da casca ou o do adaptador (`despacho-tier-guard`); sem leitura, `shadow`. */
function modoDoErroInterno(opcoes, env) {
  try {
    if (opcoes.modos && opcoes.modos.modelo) return opcoes.modos.modelo;
    const raiz = path.resolve(opcoes.raiz || env.CLAUDE_PROJECT_DIR || process.cwd());
    const m = modoDoAdaptador("despacho-tier-guard", raiz, env);
    return (m && m.valor) || "shadow";
  } catch {
    return "shadow";
  }
}

/** Lê o stdin, roda `executar` e sai com o código dele. Erro interno: `exit 2` em hard, `exit 0` com log nos demais. */
function rodarComoHook(opcoes = {}) {
  let bruto = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => (bruto += c));
  process.stdin.on("error", () => process.exit(0));
  process.stdin.on("end", () => {
    executar(bruto, opcoes)
      .then((s) => {
        if (s.stderr) process.stderr.write(s.stderr);
        // writeSync: no Windows o pipe do stdout é assíncrono e o exit cortaria o JSON
        if (s.stdout) fs.writeSync(1, s.stdout);
        if (s.linha) {
          const env = opcoes.env || process.env;
          gravarLinhaDoDespacho(
            s.linha,
            s.raiz,
            env,
            s.arquivoDoLog,
          );
        }
        process.exit(s.code);
      })
      .catch((e) => {
        const env = opcoes.env || process.env;
        // D-VEGA43-21: guarda de trava em `hard` recusa no erro interno; em soft e shadow passa, com a linha
        const modo = modoDoErroInterno(opcoes, env);
        gravar(
          opcoes.arquivoDoLog || path.join(pastaBase(env), `${NOME}.log`),
          { acao: "erro-interno", modo, err: String(e) },
        );
        if (modo === "hard")
          process.stderr.write(`${NOME}: erro interno com o guarda em hard; ferramenta recusada.\n`);
        process.exit(modo === "hard" ? 2 : 0);
      });
  });
}

module.exports = {
  decidir,
  nonceDoInput,
  decidirEsforco,
  decidirRepasse,
  papelDaConducao,
  mensagemDeRepasse,
  CLAUSULA_DE_REPASSE,
  MARCAS_DA_CONDUCAO,
  hostCobraEsforco,
  familia,
  tierDoModelo,
  executorDoModelo,
  resumoDeTier,
  modeloDeNascimento,
  linhaDeNascimento,
  modeloDoFrontmatter,
  modeloDoTexto,
  ultimoModelo,
  modeloDeQuemDespacha,
  mensagem,
  mensagemDeEsforco,
  temCoordenadas,
  coordenadasDoPrompt,
  tentativaDoPrompt,
  avisoDeCoordenadas,
  parDaRegra,
  executar,
  rodarComoHook,
  TIPO_DESCONHECIDO,
  SEM_PERFIL,
  MARCA,
  TIERS_PADRAO,
};

if (require.main === module) rodarComoHook();
