// .claude/skills/vega/scripts/pergunta/prova.mjs
// VEGA-19 T33 (AC-VEGA19-7; D-VEGA19-45, D-VEGA19-57) — o leitor de prova do plugin: reconfere a
// `autoria` de uma resposta contra o transcript da sessão da abertura e devolve a origem efetiva.
//
// O contrato é o de `origemEfetiva`/`conferirProva`/`perguntaDoAutorizar` da lib da Sistoli
// (`.claude/scripts/estado/lib/pergunta.mjs`), sem importá-la: o corpo do plugin não puxa
// biblioteca de projeto nenhum (fronteira do plugin, D-VEGA19-37). Quem usa é o registro de
// perguntas do destino `git` do embutido `superpowers` (`consentimentoDoProjeto`), para o
// `autorizar-ciclo --pergunta` conferir a pergunta citada também em projeto sem código próprio de
// adaptador. As três formas de prova:
//   - `transcript:<caminho>#<uuid>` — a entrada `uuid` do transcript é mensagem humana, da sessão da
//     abertura, com carimbo posterior a ela e as escolhas no texto;
//   - `get_event:<sessão do hub>#<uuid>` — a entrada `uuid` é o resultado de um `get_event` sobre o
//     recibo da `autoria`, e o evento devolvido confere;
//   - `entre-sessoes:<sessão de origem>#<uuid>` — a entrada `uuid` é mensagem entre sessões daquela
//     origem, de remetente aceito, posterior à abertura e com as escolhas no texto.
// `autoria` sem prova, com prova que não resolve ou só com origem `agente` não sobe a origem: a
// resposta fica `agente`, e o núcleo recusa o sim (`origem-sem-prova`).
//
// Paridade: `__tests__/prova.test.mjs` roda os mesmos casos contra esta porta e, na fonte, contra
// a lib da Sistoli; divergência de veredito reprova.
import { blocosDoRepasse, ehSimSolto, escolhasCitadas, escolhasDoEco, escolhasDoTexto, trechosLivres } from "./escolhas.mjs";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

/** Força das origens, da mais forte (D-VEGA19-27; a mesma ordem da lib da Sistoli). */
export const FORCA_DAS_ORIGENS = Object.freeze(["digitado", "digitado-no-hub-conferido", "repasse-hub"]);
/** As origens que provam a resposta: `repasse-hub` nao prova. */
const ORIGENS_QUE_PROVAM = Object.freeze(["digitado", "digitado-no-hub-conferido"]);

/**
 * Quem prova a resposta em cada host (D-VEGA43-16, VEGA-43 T13). A fábrica só acredita na resposta
 * que o adaptador do app prova; o que o host não prova não conta como a primeira resposta.
 * - `claude`: o transcript da sessão (`conferirProva`, abaixo);
 * - `orca`: a marca `typedBy` do banco do Orca (D9a de 22/12; T23, `lerDigitadaNoOrca` abaixo, com o
 *   limite escrito lá: programa que dirija a tela ainda passa por pessoa);
 * - `antigravity`: sozinho não prova (o `agy` marca tudo `USER_EXPLICIT`, §2.2#18).
 * Host que a tabela não nomeia não prova.
 */
export const PROVA_DO_HOST = Object.freeze({
  claude: Object.freeze({ prova: true, por: "transcript" }),
  orca: Object.freeze({ prova: true, por: "typedBy" }),
  antigravity: Object.freeze({ prova: false, por: null }),
});

/** O host prova a resposta digitada nele? (host ausente = o Claude, o único que as linhas antigas conhecem.) */
export function hostProva(host = "claude") {
  return Object.hasOwn(PROVA_DO_HOST, host ?? "claude") && PROVA_DO_HOST[host ?? "claude"].prova === true;
}

/** Como o host prova (`transcript`, `typedBy`) ou `null` quando não há prova. */
export function quemProva(host = "claude") {
  return hostProva(host) ? PROVA_DO_HOST[host ?? "claude"].por : null;
}

/**
 * O que a falta de prova faz com a task: a publicação e a task sensível (`classificar` de
 * `ler-plano.mjs`: classe `sensivel`) param; a comum segue. Host que prova nunca para.
 * @returns {"segue"|"para"}
 */
export function efeitoSemProva({ host = "claude", classe = "comum", publicacao = false } = {}) {
  if (hostProva(host)) return "segue";
  return publicacao === true || classe === "sensivel" ? "para" : "segue";
}

/**
 * A prova do Orca (VEGA-43 T23, D-VEGA43-16). O Orca grava cada mensagem em
 * `agent-session-domain.db` (`journal_items.payload_json`), e a marca `body.typedBy` diz por onde
 * ela entrou (lido no pacote do Orca 1.4.319, `cma`): `host` = digitada na tela do próprio Orca;
 * `agent` = mandada por comando (`orca agent send`); `device` = aparelho pareado. Só `host` prova.
 *
 * LIMITE (D9a de 22/12, aceito pelo operador): a marca é posta pelo próprio app. Programa que dirija
 * a tela do Orca ganha `host` e passa por pessoa, e o banco é arquivo local gravável por quem tiver o
 * mesmo usuário (o gancho `orca-banco-guard.mjs` recusa o agente; não recusa outro processo).
 * Publicação e task sensível seguem exigindo app que prove; a prova forte é do VEGA-25.
 */
export const NOME_DO_BANCO_DO_ORCA = "agent-session-domain.db";

/** A pasta de dados do Orca, a mesma regra do próprio Orca (`ORCA_USER_DATA_PATH` manda). */
export function pastaDoOrca({ env = process.env, home = homedir(), plataforma = process.platform } = {}) {
  if (env.ORCA_USER_DATA_PATH) return env.ORCA_USER_DATA_PATH;
  if (plataforma === "darwin") return path.join(home, "Library", "Application Support", "orca");
  if (plataforma === "win32") return path.join(env.APPDATA?.trim() || path.join(home, "AppData", "Roaming"), "orca");
  return path.join(env.XDG_CONFIG_HOME?.trim() ? env.XDG_CONFIG_HOME : path.join(home, ".config"), "orca");
}

/**
 * As pastas do Orca desta máquina: a do ambiente, a padrão do sistema e o perfil fixo do adaptador da
 * fábrica (`conducao/hosts/orca.mjs`, que sobe o servidor com essa `ORCA_USER_DATA_PATH`). Quem lê a
 * prova não herda o ambiente daquele servidor, por isso o perfil entra pelo caminho. O gancho
 * `orca-banco-guard.mjs` repete a regra sem importar este arquivo, e o teste dele compara as duas.
 * Quem escolhe o ambiente do processo leitor escolhe a primeira pasta: mesmo limite da marca.
 */
export function pastasDoOrca({ env = process.env, home = homedir(), plataforma = process.platform } = {}) {
  const padrao = pastaDoOrca({ env: { ...env, ORCA_USER_DATA_PATH: undefined }, home, plataforma });
  const perfil = path.join(env.HOME || env.USERPROFILE || home, ".local", "share", "sistoli", "orca-perfil");
  return [...new Set([env.ORCA_USER_DATA_PATH, padrao, perfil].filter(Boolean))];
}

/** Os bancos do Orca que existem nesta máquina (um por pasta de `pastasDoOrca`). */
export function acharBancosDoOrca(opcoes) {
  return pastasDoOrca(opcoes)
    .map((pasta) => path.join(pasta, NOME_DO_BANCO_DO_ORCA))
    .filter((banco) => existsSync(banco));
}

/** O que a prova `typedBy:<banco>#<id>` chama de `<id>`: o `item_id` sem o prefixo `orca:`. */
const PREFIXO_DO_ITEM = "orca:";

/**
 * A mensagem `item` do banco do Orca, só se foi digitada na tela: `{ sessoes, texto, quando }`, ou
 * `null`. `sessoes` = os ids do app nativo (o do Claude) que a sessão do Orca já teve. Leitura só.
 * Banco ilegível, esquema outro ou Node sem `node:sqlite` ⇒ `null` (fail-closed).
 */
export function lerDigitadaNoOrca(banco, item) {
  const sqlite = process.getBuiltinModule?.("node:sqlite");
  if (!sqlite) return null;
  let db;
  try {
    db = new sqlite.DatabaseSync(banco, { readOnly: true, timeout: 2000 });
    const linhas = db
      .prepare(
        "SELECT i.payload_json AS item, r.record_json AS sessao FROM journal_items i JOIN agent_session_records r ON r.session_id = i.session_id " +
          "WHERE i.item_id IN (?, ?) AND i.kind = 'message' AND i.message_role = 'user' AND i.hidden = 0",
      )
      .all(`${PREFIXO_DO_ITEM}${item}`, item);
    if (linhas.length !== 1) return null;
    const payload = JSON.parse(linhas[0].item);
    const corpo = payload?.body;
    // A mesma regra do Orca para "mensagem de pessoa": sem remetente, origem, pedinte ou automação.
    if (corpo?.kind !== "message" || corpo.role !== "user" || corpo.typedBy?.by !== "host") return null;
    if (corpo.from || corpo.origin !== undefined || corpo.asker || corpo.memorySource || corpo.automationRun) return null;
    const texto = (Array.isArray(corpo.blocks) ? corpo.blocks : [])
      .filter((b) => b?.type === "text")
      .map((b) => b.text ?? "")
      .join("\n")
      .replace(SEM_TAGS_DO_SISTEMA, "")
      .trim();
    if (!texto || !Number.isFinite(payload.observedAt)) return null;
    const cadeia = JSON.parse(linhas[0].sessao)?.providerHandleChain;
    const sessoes = (Array.isArray(cadeia) ? cadeia : []).map((l) => l?.handle?.nativeId ?? l?.handle?.sessionId ?? l?.handle?.threadId).filter((s) => typeof s === "string");
    return { sessoes, texto, quando: payload.observedAt };
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

/** Os `item` (sem o prefixo) das mensagens digitadas na tela de `sessao`, neste banco. Leitura só; `null` = não li o banco. */
function itensDigitadosDe(banco, sessao) {
  const sqlite = process.getBuiltinModule?.("node:sqlite");
  if (!sqlite) return null;
  let db;
  try {
    db = new sqlite.DatabaseSync(banco, { readOnly: true, timeout: 2000 });
    const itens = db.prepare(
      "SELECT i.item_id AS id FROM journal_items i JOIN agent_session_records r ON r.session_id = i.session_id " +
        "WHERE instr(r.record_json, ?) > 0 AND i.kind = 'message' AND i.message_role = 'user' AND i.hidden = 0",
    );
    return itens.all(sessao).map((l) => String(l.id).replace(PREFIXO_DO_ITEM, "")).filter((id) => ITEM_DA_PROVA.test(id));
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

const ITEM_DA_PROVA = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * A mensagem `m` do banco chegou a ESTA sessão? A conversa do Orca passa por várias sessões nativas
 * (`/clear`, resume), e o que se digitou numa não responde a pergunta de outra: o transcript dela tem
 * de trazer o mesmo texto, depois de digitado (folga de relógio a da leitura do resultado salvo).
 */
export function entregueNaSessao(entradas, sessao, m) {
  return (entradas ?? []).some((e) => {
    if (e?.sessionId !== sessao || !(Date.parse(e.timestamp ?? "") >= m.quando - FOLGA_DO_RESULTADO_SALVO_MS)) return false;
    if (e.type === "user") return textoHumanoDe(e) === m.texto;
    return e.type === "attachment" && e.attachment?.type === "queued_command" && textoDoAnexo(e.attachment).replace(SEM_TAGS_DO_SISTEMA, "").trim() === m.texto;
  });
}

/** A sessão foi aberta pelo Orca? (o adaptador `conducao/hosts/orca.mjs` põe as duas no ambiente.) */
export const ehSessaoDoOrca = (env = process.env) => env.SISTOLI_HOST === "orca" || env.SISTOLI_AGENTE === "orca";

/**
 * O transcript com o que o operador digitou na tela do Orca (VEGA-43 T44, D-VEGA43-29). O Orca
 * entrega a mensagem ao Claude como `sdk`, sem a marca de pessoa: cada item do banco que passa por
 * `lerDigitadaNoOrca` e é desta `sessao` entra como mensagem humana, na ordem do carimbo, com a
 * prova em `provaDoOrca`. Fora de sessão do Orca, ou sem item, devolve `entradas` como veio.
 * Só o pareador de autoria lê o resultado; quem reconfere é `conferirProva`, direto no banco.
 */
export function comDigitadasNoOrca(entradas, { sessao, env = process.env, avisar = () => {} } = {}) {
  if (!ehSessaoDoOrca(env) || typeof sessao !== "string" || !ITEM_DA_PROVA.test(sessao)) return entradas;
  const digitadas = [];
  const bancos = acharBancosDoOrca({ env });
  if (bancos.length === 0) avisar("banco do Orca nao achado");
  for (const banco of bancos) {
    const itens = itensDigitadosDe(banco, sessao);
    if (itens === null) avisar("banco do Orca ilegivel (ocupado, esquema outro ou Node sem node:sqlite)");
    for (const item of itens ?? []) {
      const m = lerDigitadaNoOrca(banco, item);
      if (m?.sessoes.includes(sessao) && entregueNaSessao(entradas, sessao, m)) digitadas.push({ ...m, item, banco });
    }
  }
  if (digitadas.length === 0) return entradas;
  digitadas.sort((a, b) => a.quando - b.quando);
  const out = [];
  let k = 0;
  let onde = {};
  const virtual = (d) => ({
    type: "user",
    uuid: d.item,
    sessionId: sessao,
    timestamp: new Date(d.quando).toISOString(),
    origin: { kind: "human" },
    message: { content: d.texto },
    provaDoOrca: `typedBy:${d.banco}#${d.item}`,
    ...onde,
  });
  for (const e of entradas) {
    const t = Date.parse(e?.timestamp ?? "");
    while (k < digitadas.length && digitadas[k].quando < t) out.push(virtual(digitadas[k++]));
    if (e?.cwd || e?.gitBranch) onde = { cwd: e.cwd, gitBranch: e.gitBranch };
    out.push(e);
  }
  while (k < digitadas.length) out.push(virtual(digitadas[k++]));
  return out;
}

const CROSS_SESSION = /^\s*<cross-session-message from-session="([^"]+)">\s*([\s\S]*?)\s*(?:<\/cross-session-message>\s*)?$/;
const RECIBO = /^\s*(?:[-*•>]\s*)?Recibo:\s*([A-Za-z0-9_-]{1,128})\s+([A-Za-z0-9_-]{1,128})\s*$/m;
const SEM_TAGS_DO_SISTEMA = /<(system-reminder|command-[a-z]+|local-command-[a-z]+|pasted_content)\b[^>]*>[\s\S]*?<\/\1>/g;

/**
 * O anexo `queued_command` que o operador digitou com o turno andando: a plataforma grava so o
 * anexo, sem a entrada `user` (hotfix vega-digitado-na-fila, 29/11/2026; o "35: A" da D35 do SEC-2
 * ficou sem autoria). Vale so com as DUAS marcas que a plataforma poe nele (`origin.kind: human` e
 * `humanTurn: true`, campos da entrada, fora do texto), sem `isMeta`/`isSynthetic` em camada
 * nenhuma, sem `fromAnotherSession` e sem envelope de outra sessao, de subagente ou de notificacao
 * no texto. Medido em 29/11/2026 nos transcripts do servidor: 194 anexos humanos, todos com as duas
 * marcas e nenhum com envelope; os de outra sessao, de subagente e de notificacao vem sem origem ou
 * com `peer`/`task-notification`, nunca com as marcas. Exportado para teste.
 */
const ENVELOPE_DE_FORA = /<(?:cross-session-message|agent-message|task-notification|other-session)\b/;
export function ehAnexoDigitado(e) {
  const a = e?.attachment;
  if (e?.type !== "attachment" || a?.type !== "queued_command") return false;
  if (a.origin?.kind !== "human" || a.humanTurn !== true || a.fromAnotherSession === true) return false;
  if ([e, a].some((x) => x?.isMeta === true || x?.isSynthetic === true)) return false;
  if (e.origin?.kind != null && e.origin.kind !== "human") return false;
  return !ENVELOPE_DE_FORA.test(textoDoAnexo(a));
}

/** Texto do `prompt` de um anexo: a string, ou os blocos `text` (imagem e o resto ficam fora). */
function textoDoAnexo(a) {
  const p = a?.prompt;
  return typeof p === "string" ? p : Array.isArray(p) ? p.filter((b) => b?.type === "text").map((b) => b.text ?? "").join("\n") : "";
}

/** Texto dos blocos `text` de uma entrada (sem `tool_result`), sem o que o sistema injeta; no anexo digitado, o `prompt`. */
export function textoHumanoDe(entrada) {
  if (ehAnexoDigitado(entrada)) return textoDoAnexo(entrada.attachment).replace(SEM_TAGS_DO_SISTEMA, "").trim();
  const c = entrada?.message?.content;
  const bruto = typeof c === "string" ? c : Array.isArray(c) ? c.filter((b) => b?.type === "text").map((b) => b.text ?? "").join("\n") : "";
  return bruto.replace(SEM_TAGS_DO_SISTEMA, "").trim();
}

/**
 * Mensagem digitada pelo operador: `user`, `origin.kind` humano, sem `isMeta`, com texto. Vale
 * tambem a que chega no meio do turno junto de um resultado de ferramenta (heranca do coletor,
 * item 8): o texto e o dos blocos `text`, o `tool_result` fica de fora. E o anexo digitado com o
 * turno andando (`ehAnexoDigitado`), com texto.
 */
export function ehMensagemHumana(e) {
  if (ehAnexoDigitado(e)) return textoHumanoDe(e) !== "";
  return e?.type === "user" && e?.origin?.kind === "human" && !e.isMeta && !e.isSynthetic && textoHumanoDe(e) !== "";
}

/**
 * O texto bruto que carrega a mensagem entre sessoes de uma entrada do transcript, ou `null`. Duas
 * formas: a entrada `user` (repasse que chega fora de turno) e o `attachment` `queued_command` (repasse
 * que chega no meio de um turno: a plataforma grava so o anexo, sem a entrada `user`). Hotfix
 * vega-repasse-na-fila (29/11/2026, D40 do SEC-2): so a primeira era lida, e o repasse da maestra no
 * meio do turno da condutora ficava sem autoria. O anexo vale pelo envelope, como a entrada `user`:
 * `fromAnotherSession` so sai a partir da 2.1.331 (189 repasses antigos sem ele, medidos na revisao).
 * O anexo marcado humano (`origin.kind: human` ou `humanTurn`, o operador digitando com o turno
 * andando) nunca e mensagem entre sessoes, nem com o envelope colado no texto.
 */
function textoDoTransporte(e) {
  if (e?.type === "attachment") {
    const a = e.attachment;
    if (a?.type !== "queued_command" || a.origin?.kind === "human" || a.humanTurn === true || e.origin?.kind === "human") return null;
    const p = a.prompt;
    return typeof p === "string" ? p : Array.isArray(p) ? p.filter((b) => b?.type === "text").map((b) => b.text ?? "").join("\n") : null;
  }
  if (e?.type !== "user") return null;
  const c = e.message?.content;
  return typeof c === "string" ? c : Array.isArray(c) ? c.filter((b) => b?.type === "text").map((b) => b.text ?? "").join("\n") : "";
}

/** Mensagem entre sessoes: `{ de, texto }` ou `null`. */
export function mensagemEntreSessoes(e) {
  const bruto = textoDoTransporte(e);
  if (bruto === null) return null;
  const m = CROSS_SESSION.exec(bruto);
  return m ? { de: m[1], texto: semPreambuloDaPlataforma(m[2]) } : null;
}

/**
 * O texto da mensagem sem o preambulo que a plataforma poe antes dele ("The following was sent by
 * another Claude Code session…" e "To reply, call the send_message tool…"; a mesma regra de
 * `decisao-da-maestra.mjs`). Hotfix vega-repasse-livre-com-recibo (29/11/2026): com o preambulo, a
 * 1a linha nao vazia nunca era o `RESPOSTA <p-…>` do repasse livre, e a resposta ficava
 * `sem-autoria`. So tira linhas: nada do texto de quem mandou se reescreve.
 */
const LINHA_DO_PREAMBULO = /^\s*(?:The following was sent by another Claude Code session|To reply, call the send_message tool)/;
export function semPreambuloDaPlataforma(texto) {
  // So o prefixo contiguo (linhas do preambulo e brancas do comeco): a linha do corpo que por acaso
  // comece igual fica.
  const s = String(texto ?? "");
  const linhas = s.split("\n");
  let i = 0;
  let viu = false;
  while (i < linhas.length && (LINHA_DO_PREAMBULO.test(linhas[i]) || linhas[i].trim() === "")) {
    if (LINHA_DO_PREAMBULO.test(linhas[i])) viu = true;
    i++;
  }
  return viu ? linhas.slice(i).join("\n") : s;
}

/** A mensagem entre sessoes, um `{ de, texto }` por bloco de recibo (`blocosDoRepasse`); `[]` fora dela. Paridade com a lib. */
export function mensagensPorRecibo(e) {
  const msg = mensagemEntreSessoes(e);
  return msg ? blocosDoRepasse(msg.texto).map((texto) => ({ de: msg.de, texto })) : [];
}

/** A linha `Recibo: <sessao do hub> <evento>` do repasse: `{ sessao, evento }` ou `null`. */
export function reciboDoTexto(texto) {
  const m = RECIBO.exec(String(texto ?? ""));
  return m ? { sessao: m[1], evento: m[2] } : null;
}

/**
 * As escolhas que a resposta do operador declara: a regra ancorada de `escolhas.mjs` (hotfix
 * vega-escolha-nao-e-citacao, 24/11/2026) — `D6a`, `6a`, `6 - a` e a linha `Decisão 6: a`, no
 * começo da linha ou na sequência que começa nele; a letra citada num texto livre não vale.
 * `{ escolhas, conflito, livres }`. A leitura solta, para o texto que cita decisões (mensagem entre
 * sessões), é `escolhasCitadas`.
 */
export { escolhasCitadas, escolhasDoTexto, LIVRE_NUMERADO } from "./escolhas.mjs";

/** Desde quando a prova de linha nova le so a regra ancorada (VEGA-38 T74); paridade com a lib. */
export const PROVA_ANCORADA_DESDE = "2026-12-29T00:00:00.000Z";
export const soAncoradaEm = (carimbo) => Date.parse(carimbo ?? "") >= Date.parse(PROVA_ANCORADA_DESDE);

/**
 * O texto traz cada escolha (numero e letra do item, ou `sim`)? Escolha vazia nunca casa. Com
 * `itemUnico` (a abertura tem um item so), vale tambem a letra sozinha no inicio do texto (`b`,
 * `(b), mas …`) — a letra unica do bloco de um item (AC-VEGA19-2). A conferência le solto
 * (`escolhasCitadas`, unida à ancorada): a prova confere que as escolhas ja derivadas estao no texto, nao as deriva —
 * e a prova e relida a cada leitura, entao apertar aqui rebaixaria a origem de respostas antigas.
 */
export function textoCasaEscolhas(texto, escolhas, { itemUnico = false, soAncorada = false } = {}) {
  if (!Array.isArray(escolhas) || escolhas.length === 0) return false;
  // A uniao das duas leituras: a solta (a citacao segue provando) e a ancorada (as formas que so ela
  // le, `4 - a`, `16-a, mas`, que o `responder` ja grava como escolha).
  const achadas = [...(soAncorada ? [] : escolhasCitadas(texto).escolhas), ...escolhasDoTexto(texto).escolhas];
  const livres = trechosLivres(texto).filter((t) => !t.antes);
  if (itemUnico && achadas.length === 0 && escolhas.length === 1 && escolhas[0].letra !== "sim") {
    const m = /^\s*\(?([a-z])\)?\s*(?:$|[,.;:!—–-])/i.exec(String(texto ?? ""));
    return Boolean(m) && m[1].toLowerCase() === escolhas[0].letra;
  }
  return escolhas.every((e) => {
    if (e.letra === "sim" && e.numero == null) return soAncorada ? ehSimSolto(texto) : /(?<![A-Za-z])sim(?![A-Za-z])/i.test(String(texto ?? ""));
    if (e.letra === "~") return livres.some((t) => t.numero === e.numero);
    return achadas.some((a) => a.numero === e.numero && a.letra === e.letra);
  });
}

/**
 * O resultado do `get_event` de uma entrada `user` com `tool_result`: `{ entrada, chamada, erro,
 * evento }`. `chamada` = `{ sessao, evento }` (a entrada da ferramenta); `evento` = o JSON devolvido,
 * ou `null` se ilegivel. `chamadas` mapeia `tool_use_id` → `{ sessao, evento }`.
 */
export function resultadoDoGetEvent(e, chamadas) {
  const c = e?.message?.content;
  if (e?.type !== "user" || !Array.isArray(c)) return null;
  for (const b of c) {
    if (b?.type !== "tool_result" || !chamadas.has(b.tool_use_id)) continue;
    const chamada = chamadas.get(b.tool_use_id);
    if (b.is_error === true) return { entrada: e, chamada, erro: true, evento: null };
    const texto = typeof b.content === "string" ? b.content : Array.isArray(b.content) ? b.content.filter((x) => x?.type === "text").map((x) => x.text ?? "").join("\n") : "";
    // Resultado acima do teto da ferramenta: o texto é o do arquivo que o harness salvou (`textoDoResultadoSalvo`).
    const salvo = textoDoResultadoSalvo(texto, e);
    return { entrada: e, chamada, erro: false, evento: eventoDoTextoDoGetEvent(salvo ?? texto) };
  }
  return null;
}

/**
 * O aviso que o Claude Code põe no lugar de um resultado acima do teto da ferramenta (hotfix
 * vega-recibo-com-imagens, 11/12/2026): o `get_event` de mensagem do operador com prints colados
 * traz as imagens em base64 e passa de 800 mil caracteres; o resultado vai para um arquivo da
 * sessão e o `tool_result` só diz onde. Caso real: ATRM-60, pergunta p-bef96a48e2d40ba8.
 */
const RESULTADO_SALVO = /^Error: result \(([\d,]+) characters\b[^)]*\) exceeds maximum allowed tokens\. Output has been saved to (\/[^\n]*?\.txt)\.(?:\n|$)/;

/** Folga entre o arquivo salvo e a entrada do resultado no transcript (o arquivo nasce antes). */
const FOLGA_DO_RESULTADO_SALVO_MS = 5000;

/**
 * O texto que o resultado do `get_event` teria, quando o harness o salvou em arquivo, ou `null`
 * (fail-closed). A prova não afrouxa: o arquivo vale só se é o que o harness gravou para ESTA
 * sessão e ESTA chamada — na pasta `<projects>/<p>/<sessão>/tool-results/` ao lado do transcript
 * `<projects>/<p>/<sessão>.jsonl` da entrada, com nome de `get_event`, o mesmo número de
 * caracteres que o aviso declara e sem escrita depois da entrada do resultado. Tamanho e mtime são
 * sanidade (arquivo trocado por engano, outra chamada), não anti-falsificação: o arquivo tem a mesma
 * raiz de confiança do transcript `.jsonl` ao lado, que o agente também alcança. O conteúdo passa
 * pelo mesmo leitor do texto inline. Exportado para teste.
 */
export function textoDoResultadoSalvo(texto, entrada) {
  const m = RESULTADO_SALVO.exec(String(texto ?? ""));
  if (!m) return null;
  const sessao = entrada?.sessionId;
  if (typeof sessao !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(sessao)) return null;
  const arquivo = path.resolve(m[2]);
  const pastaDoResultado = path.dirname(arquivo);
  const pastaDaSessao = path.dirname(pastaDoResultado);
  const projeto = path.dirname(pastaDaSessao);
  if (path.basename(pastaDoResultado) !== "tool-results" || path.basename(pastaDaSessao) !== sessao) return null;
  if (path.basename(path.dirname(projeto)) !== "projects" || !existsSync(path.join(projeto, `${sessao}.jsonl`))) return null;
  if (!/(^|[-_])get_event-[A-Za-z0-9_-]+\.txt$/.test(path.basename(arquivo))) return null;
  const quando = Date.parse(entrada?.timestamp ?? "");
  if (!Number.isFinite(quando)) return null;
  let corpo;
  try {
    if (statSync(arquivo).mtimeMs > quando + FOLGA_DO_RESULTADO_SALVO_MS) return null;
    corpo = readFileSync(arquivo, "utf8");
  } catch {
    return null;
  }
  return corpo.length === Number(m[1].replace(/,/g, "")) ? corpo : null;
}

/** O embrulho de dado de outra sessao: `<other-session …>` + aviso + JSON + `</other-session…>`. */
const EMBRULHO_DE_OUTRA_SESSAO = /^\s*<other-session\b[^>]*>([\s\S]*)<\/other-session\b[^>]*>\s*$/;

function jsonOuNull(s) {
  try {
    const o = JSON.parse(s);
    return o && typeof o === "object" && !Array.isArray(o) ? o : null;
  } catch {
    return null;
  }
}

/**
 * O evento que o texto do resultado do `get_event` traz, ou `null` (fail-closed, D-VEGA19-50). Aceita
 * o JSON cru do evento e o resultado real da ferramenta: embrulhado como dado de outra sessao (o JSON
 * e o trecho do embrulho da primeira linha que abre `{` ao ultimo `}`) e com o evento em
 * `ccr.data[0]` — exatamente um. Embrulho sem fecho, JSON torto ou `data` com zero ou mais de um
 * evento ⇒ `null`. Exportado para teste.
 */
export function eventoDoTextoDoGetEvent(texto) {
  const s = String(texto ?? "");
  let o = jsonOuNull(s);
  if (!o) {
    const m = EMBRULHO_DE_OUTRA_SESSAO.exec(s);
    if (!m) return null;
    const corpo = m[1];
    const ini = corpo.search(/^\s*\{/m);
    const fim = corpo.lastIndexOf("}");
    if (ini < 0 || fim < ini) return null;
    o = jsonOuNull(corpo.slice(ini, fim + 1));
    if (!o) return null;
  }
  if (o.ccr !== undefined) {
    const data = o.ccr?.data;
    if (!Array.isArray(data) || data.length !== 1) return null;
    const [ev] = data;
    return ev && typeof ev === "object" && !Array.isArray(ev) ? ev : null;
  }
  return o;
}

/**
 * A camada do evento do hub traz `inbound_origin` (ou `inboundOrigin`) não vazio: o evento entrou por
 * um canal que não é a pessoa digitando (hotfix recibo-ignora-wake-sintetico, 17/12/2026). Medido nas
 * 308 saídas de `list_events`/`get_event` salvas no servidor: `github_webhook` (o wake, SEM
 * `isSynthetic`), `mcp_send_message`, `trigger_fire` e `mcp_create_session`; nenhuma mensagem digitada
 * traz o campo. Qualquer valor recusa (fail-closed: canal novo não vira operador). Paridade com a lib.
 */
function temOrigemDeEntrada(x) {
  const o = x?.inbound_origin ?? x?.inboundOrigin;
  return o != null && String(o).trim() !== "";
}

/** A mensagem do evento do hub na forma do `get_event` real: `user.internal_anthropic_catchall`. */
const catchallDoHub = (ev) => ev?.user?.internal_anthropic_catchall ?? null;
const mensagemDoHub = (ev) => catchallDoHub(ev)?.message ?? null;

/** As chamadas de `get_event` das entradas: `Map(tool_use_id → { sessao, evento })`. */
export function chamadasDeGetEvent(entradas) {
  const m = new Map();
  for (const e of entradas) {
    if (e?.type !== "assistant" || !Array.isArray(e.message?.content)) continue;
    for (const b of e.message.content) {
      if (b?.type === "tool_use" && /(^|__)get_event$/.test(b.name ?? "")) m.set(b.id, { sessao: b.input?.session_id ?? null, evento: b.input?.event_uuid ?? null });
    }
  }
  return m;
}

/** Texto de um evento devolvido pelo `get_event` (`content` texto ou blocos). */
function textoDoEventoDoHub(ev) {
  const c = ev?.content ?? ev?.message?.content ?? mensagemDoHub(ev)?.content;
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.filter((b) => b?.type === "text").map((b) => b.text ?? "").join("\n");
  return "";
}

/**
 * O evento do hub confere? `user`, sem `isSynthetic`, texto com as escolhas, recebido depois da
 * abertura. Devolve `null` (confere) ou o motivo curto. Le o evento cru e a forma do `get_event`
 * real (`user.internal_anthropic_catchall.message`, D-VEGA19-50); a marca de sintetico em qualquer
 * das camadas reprova.
 */
export function eventoDoHubConfere(ev, { escolhas, abertaEm, livre = null, itens = null, soAncorada = false }) {
  if (!ev) return "nao-confere";
  const catchall = catchallDoHub(ev);
  const msg = mensagemDoHub(ev);
  // Na forma real, o papel e o da mensagem (`user` e a chave do lado, nao o papel).
  const papel = msg ? msg.role : (ev.role ?? ev.type ?? ev.message?.role);
  if (papel !== "user") return "nao-confere";
  const sintetico = [ev, ev.user, ev.message, catchall, msg].some((x) => x?.isSynthetic === true || x?.is_synthetic === true);
  if (sintetico) return "nao-confere";
  // O evento que chegou por `send_message` ou de outra sessao nunca e o operador digitando, nem que
  // o papel seja `user` e nao venha marcado sintetico (hotfix vega-pareador-no-plugin, 25/11/2026):
  // `isMeta` em qualquer camada, `origin.kind` presente e nao humano, ou o embrulho de mensagem entre
  // sessoes em qualquer ponto do texto. Paridade com a outra porta.
  const camadas = [ev, ev.user, ev.message, catchall, msg];
  if (camadas.some((x) => x?.isMeta === true || x?.is_meta === true)) return "nao-confere";
  if (camadas.some((x) => x?.origin?.kind != null && x.origin.kind !== "human")) return "nao-confere";
  // O wake do GitHub (e toda entrada que não é pessoa digitando) chega sem `isSynthetic`, só com
  // `inbound_origin` (hotfix recibo-ignora-wake-sintetico, 17/12/2026). Paridade com a outra porta.
  if (camadas.some(temOrigemDeEntrada)) return "nao-confere";
  if (/<(?:cross-session-message|agent-message|wake)\b/.test(textoDoEventoDoHub(ev))) return "nao-confere";
  const quando = Date.parse(ev.created_at ?? ev.timestamp ?? catchall?.created_at ?? catchall?.timestamp ?? msg?.created_at ?? "");
  if (!Number.isFinite(quando) || !(quando > Date.parse(abertaEm))) return "nao-confere";
  // Texto livre do operador no hub (hotfix resposta-livre-maestra, 24/11/2026): `livre === true`,
  // texto sem numero nem letra de item; `livre` string, o literal gravado. Paridade com a lib.
  if ((!Array.isArray(escolhas) || escolhas.length === 0) && livre !== null) {
    const texto = textoDoEventoDoHub(ev);
    return ehTextoLivre(texto, itens) && (livre === true || textoLivreCasa(texto, livre)) ? null : "nao-confere";
  }
  return textoCasaEscolhas(textoDoEventoDoHub(ev), escolhas, { soAncorada }) ? null : "nao-confere";
}

/** O literal que o `responder` grava no lugar do texto livre de pergunta com dado de paciente (D-VEGA19-12). */
export const LITERAL_LIVRE_RETIDO = "(texto livre retido: pergunta com dado de paciente)";

/** O texto prova a alternativa livre de literal `livre` (sem numero e letra; espacos e caixa nao contam). Paridade com a lib. */
export function textoLivreCasa(texto, livre) {
  const t = String(texto ?? "");
  if (escolhasDoTexto(t).escolhas.length > 0 || livre === LITERAL_LIVRE_RETIDO) return false;
  const norm = (x) => String(x ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  if (!norm(t)) return false;
  return norm(t) === norm(livre);
}

/** O texto e alternativa livre: tem conteudo, sem numero e letra de item, e nao e a letra sozinha. Paridade com a lib. */
export function ehTextoLivre(texto, itens = null) {
  const t = String(texto ?? "").trim();
  if (!t || escolhasDoTexto(t).escolhas.length > 0) return false;
  // Pergunta de volta nao e resposta; numero de item sem letra (`3`, `D3`, `3-texto`) e do item, nao livre.
  if (/\?/.test(t)) return false;
  if (/^\(?D?\d{1,4}(?![0-9])/i.test(t)) {
    // O número do item da própria pergunta seguido de texto ("71: publicar agora") é texto livre dele.
    const proprios = numerosDosItens(itens);
    const livres = trechosLivres(t);
    return proprios !== null && livres.length > 0 && livres.every((l) => proprios.has(l.numero) && !l.antes);
  }
  return !/^\(?[a-z]\)?\s*(?:$|[,.;:!—–-])/i.test(t);
}
/** A 1a linha do repasse livre: `RESPOSTA <p-…>`, nada mais nela. */
const CABECALHO_DA_RESPOSTA_LIVRE = /^\s*RESPOSTA\s+(p-[0-9a-f]{16})\s*$/;

/** A linha do `Recibo:` (a forma de `RECIBO`, com ou sem marcador de lista). */
const LINHA_DO_RECIBO = /^\s*(?:[-*•>]\s*)?Recibo:\s*[A-Za-z0-9_-]{1,128}\s+[A-Za-z0-9_-]{1,128}\s*$/;

/**
 * Os numeros de item de uma abertura (`itens[].numero`), ou `null` sem item numerado: sem eles a
 * checagem do repasse livre nao filtra e segue estrita. Exportado.
 */
export function numerosDosItens(itens) {
  const ns = (Array.isArray(itens) ? itens : []).map((it) => it?.numero).filter((n) => Number.isInteger(n));
  return ns.length > 0 ? new Set(ns) : null;
}

/**
 * A pergunta que o repasse nomeia na 1a linha nao vazia, sem escolha DELA no texto; ou `null`.
 * Hotfix vega-repasse-livre-com-recibo (29/11/2026, p-a881ddc750e88d7d): o repasse livre da maestra
 * nunca casava, porque a leitura solta achava escolha no uuid do `Recibo:` (`…-9511-472a-af4e-…`)
 * e na prosa que cita outra decisao ("ruling 2b do NEXS-20"); sem autoria, o operador respondeu tres
 * vezes. A linha do recibo nao entra na leitura, e com `itensDe` (`pid → itens` da abertura) so a
 * escolha de um item da propria pergunta faz o repasse deixar de ser livre. Sem os itens, estrita.
 * A prova segue sendo o `get_event` do evento humano conferido: isto so diz qual pergunta o repasse
 * nomeia. Exportado.
 */
export function perguntaDoRepasseLivre(texto, { itensDe = null } = {}) {
  const s = String(texto ?? "");
  const primeira = s.split("\n").find((l) => l.trim() !== "") ?? "";
  const m = CABECALHO_DA_RESPOSTA_LIVRE.exec(primeira);
  if (!m) return null;
  const semRecibo = s
    .split("\n")
    .filter((l) => !LINHA_DO_RECIBO.test(l))
    .join("\n");
  const numeros = typeof itensDe === "function" ? numerosDosItens(itensDe(m[1])) : null;
  const citadas = escolhasCitadas(semRecibo).escolhas;
  const daPergunta = numeros ? citadas.filter((e) => numeros.has(e.numero)) : citadas;
  return daPergunta.length > 0 ? null : m[1];
}

/**
 * O recibo `<sessao> <evento>` esta amarrado a `pergunta_id` no transcript: algum repasse livre
 * (`RESPOSTA <p-…>` com esse `Recibo:`) nomeia esta pergunta, e nenhum nomeia outra com o mesmo
 * recibo. Um evento e recibo de uma pergunta so (hotfix resposta-livre-maestra). Exportado.
 */
export function reciboAmarrado(entradas, { pergunta_id, recibo, itens = null }) {
  const alvo = String(recibo ?? "").trim().split(/\s+/).join(" ");
  if (!alvo) return false;
  const donas = new Set();
  for (const msg of (entradas ?? []).flatMap(mensagensPorRecibo)) {
    const r = reciboDoTexto(msg.texto);
    if (!r || `${r.sessao} ${r.evento}` !== alvo) continue;
    // A propria pergunta conta so pelo repasse livre (sem escolha de item dela); outra pergunta que
    // o repasse com o mesmo recibo nomeie, em qualquer forma, ja tira a amarra (fail-closed).
    const nomeada = CABECALHO_DA_RESPOSTA_LIVRE.exec(String(msg.texto ?? "").split("\n").find((l) => l.trim() !== "") ?? "")?.[1] ?? null;
    if (!nomeada) continue;
    if (nomeada !== pergunta_id) donas.add(nomeada);
    else if (perguntaDoRepasseLivre(msg.texto, { itensDe: () => itens })) donas.add(nomeada);
  }
  return donas.size === 1 && donas.has(pergunta_id);
}


/** Le um transcript inteiro como entradas (linha torta pula). `null` se nao existe. */
export function lerTranscript(arquivo) {
  let texto;
  try {
    texto = readFileSync(arquivo, "utf8");
  } catch {
    return null;
  }
  const out = [];
  for (const l of texto.split("\n")) {
    if (!l.trim()) continue;
    try {
      out.push(JSON.parse(l));
    } catch {
      /* linha torta */
    }
  }
  return out;
}

/**
 * O transcript de uma sessao, pelas pastas de projeto do Claude Code (`$CLAUDE_CONFIG_DIR` e as
 * `~/.claude*`): `<config>/projects/<qualquer>/<sessao>.jsonl`. `null` se nenhum.
 */
export function acharTranscript(sessao, { env = process.env, home = homedir() } = {}) {
  if (typeof sessao !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(sessao)) return null;
  const configs = new Set();
  if (env.CLAUDE_CONFIG_DIR) configs.add(env.CLAUDE_CONFIG_DIR);
  try {
    for (const n of readdirSync(home)) if (/^\.claude(-[A-Za-z0-9_-]+)?$/.test(n)) configs.add(path.join(home, n));
  } catch {
    /* sem home legivel */
  }
  for (const c of configs) {
    let projetos;
    try {
      projetos = readdirSync(path.join(c, "projects"));
    } catch {
      continue;
    }
    for (const p of projetos) {
      const alvo = path.join(c, "projects", p, `${sessao}.jsonl`);
      if (existsSync(alvo)) return alvo;
    }
  }
  return null;
}

/** As escolhas que a prova tem de trazer: as da resposta, ou `sim` no consentimento. */
export function escolhasDaResposta(resposta) {
  if (!resposta) return [];
  if (Array.isArray(resposta.escolhas) && resposta.escolhas.length > 0) {
    return resposta.escolhas
      .filter((e) => e && typeof e === "object" && e.letra != null)
      .map((e) => ({ numero: e.numero == null ? null : Number(e.numero), letra: String(e.letra).toLowerCase() }));
  }
  const literal = String(resposta.resposta_literal ?? "").trim();
  const eco = escolhasDoEco(literal);
  if (eco.length > 0) return eco;
  if (/^sim\b/i.test(literal)) return [{ numero: null, letra: "sim" }];
  const lidas = escolhasDoTexto(literal).escolhas;
  if (lidas.length > 0) return lidas;
  // Resposta de letra unica (`escolha`) num item so: o numero vem do `item` (`D6`).
  const n = /^D(\d{1,4})$/.exec(String(resposta.item ?? ""));
  return n && resposta.escolha ? [{ numero: Number(n[1]), letra: String(resposta.escolha).toLowerCase() }] : [];
}

// Só o caminho do banco do Orca leva espaço (`Application Support`, nome de usuário do Windows).
const PROVA_LIDA = /^(transcript|get_event|entre-sessoes|typedBy):((?<=^typedBy:)[^#\r\n]{1,400}|[^\s#]{1,400})#([A-Za-z0-9_-]{1,128})$/;

/**
 * O id de sessao da nuvem — `session_…` da sessao remota, `cse_…` da ponte do app. Nunca e o nome
 * de um transcript local: a prova nao se acha por ele (hotfix pergunta-nao-pede-resposta-duas-vezes,
 * 20/11/2026). O `comando.mjs abrir` recusa a mesma forma. Paridade com a lib da Sistoli.
 */
export const SESSAO_DE_NUVEM = /^(?:session|cse)_/;

/**
 * A sessao cujo transcript reconfere a prova: `{ sessao, daAutoria }` ou `null`. E a da abertura.
 * Aberta com id de nuvem, e a da `autoria` (o gancho grava a sessao do transcript em que pareou a
 * resposta), e a prova pede mais (`daAutoria`): o bloco da pergunta, com a marca dela, saiu nesse
 * transcript antes da mensagem. So a resposta digitada depois de ver o bloco conta (D-VEGA19-27).
 */
function sessaoDaProva(autoria, abertura) {
  if (!SESSAO_DE_NUVEM.test(abertura.sessao)) return { sessao: abertura.sessao, daAutoria: false };
  const s = autoria?.sessao;
  return typeof s === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(s) && !SESSAO_DE_NUVEM.test(s) ? { sessao: s, daAutoria: true } : null;
}

/**
 * A segunda ancora, a do repasse em 3 niveis (hotfix pareador-pergunta-de-operaria, 04/12/2026): a
 * pergunta que a operaria abriu, conferida no transcript da condutora (a sessao da `autoria`), so
 * pela forma `get_event:` e com o repasse amarrado (`repasseDaMaestraAmarrado`). Paridade com a lib
 * da Sistoli.
 */
function ancoraDoRepasse(autoria, forma, primeira) {
  if (forma !== "get_event") return null;
  const s = autoria?.sessao;
  if (typeof s !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(s) || SESSAO_DE_NUVEM.test(s) || s === primeira?.sessao) return null;
  return { sessao: s, daAutoria: false, peloRepasse: true };
}

/** A 1a linha nao vazia do texto casa `re`? Devolve o grupo 1 ou `null`. */
const primeiraLinha = (texto, re) => re.exec(String(texto ?? "").split("\n").find((l) => l.trim() !== "") ?? "")?.[1] ?? null;
const CABECALHO_DA_PERGUNTA_LEVADA = /^\s*PERGUNTA\s+(p-[0-9a-f]{16})\b/;
const CABECALHO_DO_REPASSE = /^\s*RESPOSTA\s+(p-[0-9a-f]{16})\b/;

/**
 * O repasse da maestra amarra o recibo a pergunta no transcript da `sessao` (a condutora)? Esta
 * sessao levou o bloco a sessao do recibo (`send_message`, 1a linha `PERGUNTA <p-…>`, sem erro), a
 * sessao do recibo respondeu (`RESPOSTA <p-…>` com este `Recibo:`, depois do `PERGUNTA`), e nenhuma
 * mensagem com o mesmo recibo nomeia outra pergunta — tudo depois da abertura e ate `ate`.
 * Devolve a hora (ms) do `PERGUNTA` levado, ou `false`. Paridade com a lib da Sistoli. Exportado para teste.
 */
export function repasseDaMaestraAmarrado(entradas, { sessao, pergunta_id, recibo, abertaEm, ate, numerado = false }) {
  const alvo = String(recibo ?? "").trim().split(/\s+/);
  if (alvo.length !== 2 || !/^p-[0-9a-f]{16}$/.test(pergunta_id ?? "") || !Number.isFinite(abertaEm) || !Number.isFinite(ate)) return false;
  const [hub, evento] = alvo;
  // O recibo nunca e a propria sessao: a condutora nao se manda o repasse.
  if (hub === sessao) return false;
  const quando = (x) => Date.parse(x?.timestamp ?? "");
  const nesta = (x) => x?.sessionId === sessao && quando(x) > abertaEm && quando(x) <= ate;
  const ok = new Set();
  for (const x of entradas ?? []) {
    if (x?.type !== "user" || !Array.isArray(x.message?.content)) continue;
    for (const b of x.message.content) if (b?.type === "tool_result" && b.is_error !== true && typeof b.tool_use_id === "string") ok.add(b.tool_use_id);
  }
  let levada = Infinity;
  for (const x of entradas ?? []) {
    if (x?.type !== "assistant" || !nesta(x) || !Array.isArray(x.message?.content)) continue;
    for (const b of x.message.content) {
      if (b?.type !== "tool_use" || !/(^|__)send_message$/.test(b.name ?? "") || !ok.has(b.id)) continue;
      if (b.input?.session_id === hub && primeiraLinha(b.input?.message, CABECALHO_DA_PERGUNTA_LEVADA) === pergunta_id) levada = Math.min(levada, quando(x));
    }
  }
  if (!Number.isFinite(levada)) return false;
  let respondida = false;
  for (const [x, msg] of (entradas ?? []).flatMap((x) => mensagensPorRecibo(x).map((m) => [x, m]))) {
    const r = reciboDoTexto(msg.texto);
    if (!r || r.sessao !== hub || r.evento !== evento) continue;
    const nomeada = primeiraLinha(msg.texto, CABECALHO_DO_REPASSE);
    // Um evento com escolhas numeradas (`27a 28a`) e recibo de cada pergunta que ele nomeia pelo
    // numero (VEGA-39 T19, D-VEGA39-29): cada uma confere so os seus numeros no texto do evento. Sem
    // numero (texto livre, letra sozinha), um evento segue recibo de uma pergunta so.
    if (nomeada && nomeada !== pergunta_id && !numerado) return false;
    if (nomeada === pergunta_id && msg.de === hub && nesta(x) && quando(x) >= levada) respondida = true;
  }
  // A hora do `PERGUNTA` levado: o evento do recibo tem de ser posterior a ela (o operador so
  // responde a pergunta que a maestra recebeu), nao so a abertura.
  return respondida ? levada : false;
}

/** Texto bruto de uma entrada, com o de `tool_result` (a saida do `comando.mjs abrir`). */
function textoBrutoDe(e) {
  const c = e?.message?.content;
  if (typeof c === "string") return c;
  if (!Array.isArray(c)) return "";
  const partes = [];
  for (const b of c) {
    if (b?.type === "text") partes.push(b.text ?? "");
    else if (b?.type === "tool_result") {
      if (typeof b.content === "string") partes.push(b.content);
      else if (Array.isArray(b.content)) for (const x of b.content) if (x?.type === "text") partes.push(x.text ?? "");
    }
  }
  return partes.join("\n");
}

/** A marca do bloco de `pergunta_id` saiu numa entrada da `sessao` ate `ate` (ms)? Id torto ⇒ nao. */
function blocoMostradoAntes(entradas, { sessao, pergunta_id, ate }) {
  if (!/^p-[0-9a-f]{16}$/.test(pergunta_id ?? "") || !Number.isFinite(ate)) return false;
  const marca = new RegExp(`<!--\\s*pergunta\\s+${pergunta_id}(?:\\s*·\\s*sem registro)?\\s*-->`);
  return entradas.some((x) => x?.sessionId === sessao && Date.parse(x?.timestamp ?? "") <= ate && marca.test(textoBrutoDe(x)));
}

/**
 * O conserto que o agente faz sozinho, sem pedir nada ao operador, quando a resposta citada pelo
 * `autorizar-ciclo` nao tem prova de origem humana: o nucleo o acrescenta a recusa
 * `origem-sem-prova`. `null` com origem humana ou sem resposta. Paridade com a lib da Sistoli.
 */
export function consertoDaOrigem({ abertura, motivo }) {
  if (motivo !== "sem-autoria" && motivo !== "prova-nao-resolve") return null;
  const id = abertura?.pergunta_id ?? "a pergunta";
  if (SESSAO_DE_NUVEM.test(abertura?.sessao ?? ""))
    return `conserto sem o operador: ${id} foi aberta com id de nuvem, e a prova se le pelo transcript da sessao que mostrou o bloco; nessa sessao, procure a resposta digitada depois do bloco, com o numero e a letra: achou, rode o autorizar de novo no turno seguinte, sem pedir a resposta outra vez (reabrir no mesmo ciclo com o mesmo conteudo e o mesmo destinatario devolve o mesmo id); nao achou, a pergunta segue aberta`;
  if (motivo === "sem-autoria")
    return `conserto sem o operador: procure no transcript a resposta digitada depois do bloco de ${id}, com o numero e a letra; achou, rode o autorizar de novo no turno seguinte (o gancho grava a autoria no fim do turno); so sem ela a pergunta segue aberta`;
  return `conserto sem o operador: a autoria de ${id} nao se reconfere no transcript da sessao da abertura; rode o autorizar nesta maquina, onde esse transcript existe`;
}

/**
 * Reconfere uma prova contra a pergunta. Devolve `null` (resolve) ou o motivo curto. A regra e a
 * mesma do gancho que a gravou e a que a T16 usa:
 *   - `transcript:<caminho>#<uuid>` — a entrada `uuid` do transcript e mensagem humana, da sessao da
 *     abertura, com carimbo posterior a ela e as escolhas no texto;
 *   - `get_event:<sessao do hub>#<uuid>` — no transcript da sessao da abertura, a entrada `uuid` e o
 *     resultado de um `get_event` sobre o recibo da linha (sessao e evento), e o evento devolvido
 *     confere (`eventoDoHubConfere`);
 *   - `entre-sessoes:<sessao de origem>#<uuid>` — no transcript da sessao da abertura, a entrada
 *     `uuid` e mensagem entre sessoes daquela origem, de remetente aceito (a do recibo ou hub
 *     declarado), posterior a abertura e com as escolhas no texto;
 *   - `typedBy:<banco do Orca>#<item>` — o item de um banco do Orca desta maquina e mensagem digitada
 *     na tela (`typedBy.by: host`), de uma sessao do Orca que carrega a sessao da abertura,
 *     posterior a ela e com as escolhas no texto (`lerDigitadaNoOrca`).
 */
export function conferirProva(autoria, { abertura, escolhas, livre = null, lerEntradas = lerTranscript, achar = acharTranscript, sessoesDeHub = [] }) {
  const m = PROVA_LIDA.exec(String(autoria?.prova ?? ""));
  if (!m || !abertura?.carimbo || !abertura?.sessao) return "prova-nao-resolve";
  const forma = m[1];
  // As tres formas leem o transcript DA SESSAO DA ABERTURA, achado pela pasta do Claude Code; na
  // `transcript:` o caminho gravado tem de ser esse mesmo — arquivo fabricado em outro lugar nao prova.
  // Abertura gravada com id de nuvem: a sessao e a da autoria, com o bloco exigido (`sessaoDaProva`).
  const ancora = sessaoDaProva(autoria, abertura);
  const naPrimeira = ancora ? conferirNaAncora(ancora, { autoria, abertura, escolhas, livre, lerEntradas, achar, sessoesDeHub }) : "prova-nao-resolve";
  if (naPrimeira === null) return null;
  // 3 niveis: a pergunta da operaria, conferida no transcript da condutora (`ancoraDoRepasse`).
  const doRepasse = ancoraDoRepasse(autoria, forma, ancora);
  return doRepasse ? conferirNaAncora(doRepasse, { autoria, abertura, escolhas, livre, lerEntradas, achar, sessoesDeHub }) : naPrimeira;
}

/**
 * `a` e `b` são o mesmo arquivo? Decide pela identidade (`dev` e `ino`), não pelo texto do caminho:
 * link simbólico no meio, ou montagem, dá dois caminhos ao mesmo arquivo (VEGA-38 T61). Lado que não
 * resolve ⇒ `false`.
 */
export function mesmoArquivo(a, b) {
  try {
    const x = statSync(a, { bigint: true });
    const y = statSync(b, { bigint: true });
    return x.dev === y.dev && x.ino === y.ino;
  } catch {
    return false;
  }
}

/** A prova relida no transcript de uma ancora (`sessaoDaProva` ou `ancoraDoRepasse`): `null` ou o motivo. */
function conferirNaAncora(ancora, { autoria, abertura, escolhas, livre, lerEntradas, achar, sessoesDeHub }) {
  const [, forma, onde, uuid] = PROVA_LIDA.exec(String(autoria.prova));
  const abertaEm = Date.parse(abertura.carimbo);
  const itemUnico = Array.isArray(abertura.itens) && abertura.itens.length === 1;
  const soAncorada = soAncoradaEm(autoria.carimbo);
  const depois = (e) => Date.parse(e?.timestamp ?? "") > abertaEm;
  const semEscolha = !Array.isArray(escolhas) || escolhas.length === 0;
  if (forma === "typedBy") {
    // Só os bancos que o Orca desta máquina usa: arquivo fabricado em outro lugar não prova.
    const banco = acharBancosDoOrca().find((b) => mesmoArquivo(onde, b));
    if (!banco) return "prova-nao-resolve";
    const m = lerDigitadaNoOrca(banco, uuid);
    if (!m || !m.sessoes.includes(ancora.sessao) || !(m.quando > abertaEm)) return "prova-nao-resolve";
    const transcript = achar(ancora.sessao);
    const vistas = transcript ? lerEntradas(transcript) : null;
    if (!entregueNaSessao(vistas, ancora.sessao, m)) return "prova-nao-resolve";
    if (ancora.daAutoria) {
      if (!blocoMostradoAntes(vistas, { sessao: ancora.sessao, pergunta_id: abertura.pergunta_id, ate: m.quando })) return "prova-nao-resolve";
    }
    if (semEscolha && livre !== null) return textoLivreCasa(m.texto, livre) ? null : "prova-nao-resolve";
    return textoCasaEscolhas(m.texto, escolhas, { itemUnico, soAncorada }) ? null : "prova-nao-resolve";
  }
  const arquivo = achar(ancora.sessao);
  if (!arquivo || (forma === "transcript" && !mesmoArquivo(onde, arquivo))) return "prova-nao-resolve";
  const entradas = lerEntradas(arquivo);
  if (!entradas) return "prova-nao-resolve";
  const e = entradas.find((x) => x?.uuid === uuid);
  if (!e || e.sessionId !== ancora.sessao) return "prova-nao-resolve";
  if (ancora.daAutoria && !blocoMostradoAntes(entradas, { sessao: ancora.sessao, pergunta_id: abertura.pergunta_id, ate: Date.parse(e.timestamp ?? "") })) return "prova-nao-resolve";
  if (forma === "transcript") {
    if (semEscolha && livre !== null) return ehMensagemHumana(e) && depois(e) && textoLivreCasa(textoHumanoDe(e), livre) ? null : "prova-nao-resolve";
    return ehMensagemHumana(e) && depois(e) && textoCasaEscolhas(textoHumanoDe(e), escolhas, { itemUnico, soAncorada }) ? null : "prova-nao-resolve";
  }
  if (forma === "entre-sessoes") {
    const msg = mensagemEntreSessoes(e);
    if (!msg || msg.de !== onde || !depois(e)) return "prova-nao-resolve";
    const recibo = reciboDoTexto(msg.texto);
    const aceito = sessoesDeHub.includes(msg.de) || (recibo && recibo.sessao === msg.de);
    // Linha nova: só a leitura ancorada, sem o cabeçalho `RESPOSTA <p-…>` na frente da escolha.
    const lido = soAncorada ? msg.texto.replace(/^[ \t]*RESPOSTA[ \t]+p-[0-9a-f]{16}\b[ \t]*[:—–-]?[ \t]*/gm, "") : msg.texto;
    return aceito && textoCasaEscolhas(lido, escolhas, { soAncorada }) ? null : "prova-nao-resolve";
  }
  // get_event
  const recibo = typeof autoria.recibo === "string" ? autoria.recibo.trim().split(/\s+/) : [];
  if (recibo.length !== 2 || recibo[0] !== onde) return "prova-nao-resolve";
  const r = resultadoDoGetEvent(e, chamadasDeGetEvent(entradas));
  if (!r || r.erro || r.chamada.sessao !== recibo[0] || r.chamada.evento !== recibo[1]) return "prova-nao-resolve";
  const numerado = !semEscolha && escolhas.every((x) => Number.isInteger(x?.numero));
  const levada = ancora.peloRepasse ? repasseDaMaestraAmarrado(entradas, { sessao: ancora.sessao, pergunta_id: abertura.pergunta_id, recibo: autoria.recibo, abertaEm, ate: Date.parse(e.timestamp ?? ""), numerado }) : null;
  if (levada === false) return "prova-nao-resolve";
  // Pelo repasse, o evento do recibo e posterior ao `PERGUNTA` levado a maestra, nao so a abertura.
  const desdeEm = levada === null ? abertura.carimbo : new Date(levada).toISOString();
  // O texto livre nao se amarra a pergunta pelo conteudo: amarra-se pelo repasse que a nomeia.
  if (semEscolha && livre !== null && !reciboAmarrado(entradas, { pergunta_id: abertura.pergunta_id, recibo: autoria.recibo, itens: abertura.itens })) return "prova-nao-resolve";
  return eventoDoHubConfere(r.evento, { escolhas, abertaEm: desdeEm, livre: semEscolha ? livre : null, itens: abertura.itens, soAncorada }) === null ? null : "prova-nao-resolve";
}

/**
 * A origem efetiva da resposta de `pergunta_id`, o unico caminho de leitura da origem. Junta os
 * eventos da pergunta, tenta as `autoria` da mais forte para a mais fraca e devolve
 * `{ origem, quem, mandato, em_nome_de, recibo, prova, motivo, autorias }` (D-VEGA19-54, T41;
 * acompanhado pela T47, D-VEGA19-59): `origem` (como chegou) e a da primeira que resolve, com quem
 * respondeu, o mandato, em nome de quem e o recibo dela (o que falta nela vem da `resposta`);
 * nenhuma resolve ⇒ `agente`, `quem` nulo, com `motivo` `prova-nao-resolve` (havia autoria) ou
 * `sem-autoria`. Sem resposta, tudo `null`. `em_nome_de` so passa adiante o que a autoria grava —
 * hoje nada, ate a T42 trazer a matriz de titulares. `padrao-da-fabrica` (T27) nao passa por aqui:
 * nao e resposta do operador.
 */
export function origemEfetiva(pergunta_id, { eventos, lerEntradas = lerTranscript, achar = acharTranscript, sessoesDeHub = [] } = {}) {
  const daPergunta = (eventos ?? []).filter((e) => e?.pergunta_id === pergunta_id);
  const abertura = daPergunta.find((e) => e.evento === "abertura") ?? null;
  const resposta = daPergunta.find((e) => e.evento === "resposta") ?? null;
  const autorias = daPergunta.filter((e) => e.evento === "autoria" && FORCA_DAS_ORIGENS.includes(e.origem_resposta));
  const nulos = { quem: null, mandato: null, em_nome_de: null, recibo: null };
  if (!resposta) return { origem: null, ...nulos, prova: null, motivo: "sem-resposta", autorias: autorias.length };
  // Sem autoria que resolva, ninguem e dado como quem respondeu; mandato e recibo seguem os da resposta.
  const doAgente = (motivo) => ({ origem: "agente", ...nulos, mandato: resposta.mandato ?? null, recibo: resposta.recibo ?? null, prova: null, motivo, autorias: autorias.length });
  if (autorias.length === 0) return doAgente("sem-autoria");
  const escolhas = escolhasDaPergunta(resposta, abertura);
  // A alternativa livre gravada pelo `responder` (sem escolha) prova pelo texto do operador.
  const livre = escolhas.length === 0 && resposta.alternativa_livre === true ? String(resposta.resposta_literal ?? "") : null;
  const ordenadas = [...autorias].sort((a, b) => FORCA_DAS_ORIGENS.indexOf(a.origem_resposta) - FORCA_DAS_ORIGENS.indexOf(b.origem_resposta));
  const daAutoria = (a, extra = {}) => ({
    origem: a.origem_resposta,
    quem: a.quem ?? null,
    mandato: a.mandato ?? resposta.mandato ?? null,
    em_nome_de: a.em_nome_de ?? null,
    recibo: a.recibo ?? resposta.recibo ?? null,
    prova: a.prova,
    motivo: null,
    autorias: autorias.length,
    ...extra,
  });
  const resolve = (lista) => lista.find((a) => conferirProva(a, { abertura, escolhas, livre, lerEntradas, achar, sessoesDeHub }) === null);
  // As respostas provadas que trazem escolhas proprias (o pareador as grava junto da autoria).
  const conferidas = ordenadas
    .filter((a) => ORIGENS_QUE_PROVAM.includes(a.origem_resposta))
    .flatMap((a) => {
      const proprias = escolhasDaAutoria(a, abertura);
      if (proprias.length === 0 || mesmasEscolhas(proprias, escolhas)) return [];
      return conferirProva(a, { abertura, escolhas: proprias, livre: null, lerEntradas, achar, sessoesDeHub }) === null ? [{ a, proprias }] : [];
    });
  // A parcial soma: o item que a resposta nao tem vem da provada que chegou depois (VEGA-38 T74).
  const somadas = (base) => {
    const out = [...base];
    for (const { proprias } of conferidas) for (const e of proprias) if (!out.some((x) => x.numero === e.numero)) out.push(e);
    return out;
  };
  // A prova do operador vence a gravada sem prova: origens que provam, depois a resposta provada, e
  // so entao o `repasse-hub`, que nao prova.
  const direta = resolve(ordenadas.filter((a) => ORIGENS_QUE_PROVAM.includes(a.origem_resposta)));
  if (direta) {
    const todas = somadas(escolhas);
    // A gravada provada não é trocada: os itens que a provada soma vão à parte.
    return daAutoria(direta, todas.length > escolhas.length ? { escolhas_somadas: todas } : {});
  }
  // A gravada nao se prova: a provada que chega depois a substitui na leitura (VEGA-39 T19).
  if (conferidas.length > 0) return daAutoria(conferidas[0].a, { escolhas: somadas([]), substituida: true });
  const repassada = resolve(ordenadas.filter((a) => !ORIGENS_QUE_PROVAM.includes(a.origem_resposta)));
  if (repassada) return daAutoria(repassada);
  return doAgente("prova-nao-resolve");
}

/**
 * As escolhas da resposta gravada que são desta pergunta (VEGA-39 T19): o literal de um evento que
 * responde várias perguntas (`82a \nD91-…-D105 (a)`) traz números de outra; só os itens da abertura
 * contam. Abertura sem item numerado: as escolhas como estão. Exportado.
 */
export function escolhasDaPergunta(resposta, abertura) {
  const todas = escolhasDaResposta(resposta);
  const numeros = numerosDosItens(abertura?.itens);
  return numeros ? todas.filter((e) => e.numero == null || numeros.has(e.numero)) : todas;
}

/** As escolhas que a `autoria` grava (pareador do plugin), só as dos itens e opções da abertura. */
export function escolhasDaAutoria(autoria, abertura) {
  const opcoes = new Map((Array.isArray(abertura?.itens) ? abertura.itens : []).map((it) => [it?.numero, new Set((it?.opcoes ?? []).map((o) => String(o?.letra ?? "").toLowerCase()))]));
  const lidas = (Array.isArray(autoria?.escolhas) ? autoria.escolhas : [])
    .filter((e) => e && Number.isInteger(e.numero) && typeof e.letra === "string")
    .map((e) => ({ numero: e.numero, letra: e.letra.toLowerCase() }));
  return lidas.every((e) => opcoes.get(e.numero)?.has(e.letra)) ? lidas : [];
}

function mesmasEscolhas(a, b) {
  const chave = (xs) => [...new Set((xs ?? []).map((x) => `${x.numero ?? ""}${x.letra}`))].sort().join(" ");
  return chave(a) === chave(b);
}

/**
 * As escolhas que o texto do operador dá a UMA pergunta (`itens` da abertura: número e letras):
 * a leitura ancorada (`escolhasDoTexto`, com a faixa `D91-…-D105 (a)`), só os números da pergunta e
 * as letras que o item tem. A letra sozinha (`a`) não vale: o evento do hub não diz a que pergunta
 * responde (a regra de `eventoDoHubConfere`). É o que o repasse da maestra sem letra
 * (`RESPOSTA <p-…>` + `Recibo:`) pareia, lendo o evento que o `get_event` devolveu (VEGA-39 T19): o
 * texto é o do operador, nunca o do repasse. Exportado.
 */
export function escolhasDoTextoParaItens(texto, itens) {
  const letras = new Map((Array.isArray(itens) ? itens : []).filter((it) => Number.isInteger(it?.numero)).map((it) => [it.numero, new Set((it.letras ?? (it.opcoes ?? []).map((o) => o?.letra)).map((l) => String(l ?? "").toLowerCase()))]));
  if (letras.size === 0) return [];
  const lidas = escolhasDoTexto(texto);
  if (lidas.conflito.some((n) => letras.has(n))) return [];
  return lidas.escolhas.filter((e) => letras.get(e.numero)?.has(e.letra));
}

/** O texto da mensagem de um evento do hub (o de `get_event` e o de `list_events`). Exportado. */
export { textoDoEventoDoHub };

/**
 * Os eventos da saída do `list_events` (VEGA-39 T19, verbo `recibo`): o JSON cru, ou embrulhado como
 * dado de outra sessão, com os eventos em `ccr.data` (ou `data`). Ilegível ⇒ `null` (fail-closed).
 */
export function eventosDoTextoDoListEvents(texto) {
  const s = String(texto ?? "");
  let o = jsonOuNull(s);
  if (!o) {
    const m = EMBRULHO_DE_OUTRA_SESSAO.exec(s);
    if (!m) return null;
    const ini = m[1].search(/^\s*\{/m);
    const fim = m[1].lastIndexOf("}");
    if (ini < 0 || fim < ini) return null;
    o = jsonOuNull(m[1].slice(ini, fim + 1));
    if (!o) return null;
  }
  const data = o.ccr !== undefined ? o.ccr?.data : o.data;
  return Array.isArray(data) ? data.filter((e) => e && typeof e === "object" && !Array.isArray(e)) : null;
}

/**
 * A última mensagem digitada pelo operador entre os eventos do hub: `{ evento, texto, criado_em }`
 * ou `null`. Vale a regra de `eventoDoHubConfere` (papel `user`, sem marca de sintético nem de meta,
 * origem humana ou ausente, sem `inbound_origin`, sem embrulho de outra sessão nem `<wake`) e texto que não é só resultado de
 * ferramenta; a mais nova por `created_at`. `evento` é o uuid que vai ao `Recibo:`.
 */
export function ultimaMensagemDoOperador(eventos) {
  let melhor = null;
  for (const ev of eventos ?? []) {
    const catchall = catchallDoHub(ev);
    const msg = mensagemDoHub(ev);
    if ((msg ? msg.role : (ev.role ?? ev.type)) !== "user") continue;
    const camadas = [ev, ev.user, ev.message, catchall, msg];
    if (camadas.some((x) => x?.isSynthetic === true || x?.is_synthetic === true || x?.isMeta === true || x?.is_meta === true)) continue;
    if (camadas.some((x) => x?.origin?.kind != null && x.origin.kind !== "human")) continue;
    if (camadas.some(temOrigemDeEntrada)) continue;
    const texto = textoDoEventoDoHub(ev).trim();
    if (!texto || /<(?:cross-session-message|agent-message|task-notification|other-session|wake)\b/.test(texto)) continue;
    const uuid = ev.user?.uuid ?? ev.uuid ?? null;
    if (typeof uuid !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(uuid)) continue;
    const criado_em = ev.created_at ?? catchall?.timestamp ?? ev.timestamp ?? null;
    const quando = Date.parse(criado_em ?? "");
    if (!Number.isFinite(quando)) continue;
    if (!melhor || quando >= melhor.quando) melhor = { evento: uuid, texto, criado_em, quando };
  }
  return melhor ? { evento: melhor.evento, texto: melhor.texto, criado_em: melhor.criado_em } : null;
}

/**
 * A pergunta que o `autorizar-ciclo --pergunta` cita, lida para o nucleo da conducao conferir
 * (D-VEGA19-41, D-VEGA19-44): a origem efetiva da resposta, a ABERTURA (ciclo, ponteiro e itens
 * com as opcoes) e as escolhas da resposta. Quem confere ciclo, fase, opcao e texto e o nucleo
 * (`exigirPerguntaDoAutorizar`); aqui so se le. Sem abertura, `abertura` sai `null`.
 */
export function perguntaDoAutorizar(pergunta_id, { eventos, lerEntradas = lerTranscript, achar = acharTranscript, sessoesDeHub = [] } = {}) {
  const daPergunta = (eventos ?? []).filter((e) => e?.pergunta_id === pergunta_id);
  const ab = daPergunta.find((e) => e.evento === "abertura") ?? null;
  const resposta = daPergunta.find((e) => e.evento === "resposta") ?? null;
  const o = origemEfetiva(pergunta_id, { eventos, lerEntradas, achar, sessoesDeHub });
  return {
    origem: o.origem,
    motivo: o.motivo,
    conserto: consertoDaOrigem({ abertura: ab, motivo: o.motivo }),
    abertura: ab ? { evento: "abertura", pergunta_id, ciclo: ab.ciclo ?? null, ponteiro: ab.ponteiro ?? null, itens: ab.itens ?? [], recomendada: ab.recomendada ?? null, carimbo: ab.carimbo ?? null } : null,
    // A resposta provada que substituiu a gravada sem prova (T19) dá as escolhas dela.
    // Sem substituição, as escolhas gravadas inteiras: a de item que a pergunta não tem chega ao
    // núcleo, que a recusa (`exigirPerguntaDoAutorizar`).
    escolhas: Array.isArray(o.escolhas) ? o.escolhas : (o.escolhas_somadas ?? escolhasDaResposta(resposta)),
  };
}
