/**
 * antigravity-involucro.mjs — o gancho de trava do aplicativo do Antigravity: o invólucro que falha
 * fechado e a trava (VEGA-43 T30, D-VEGA43-32, D-VEGA43-35).
 *
 * Um arquivo só, levado pelo adaptador para fora da cópia de trabalho no PC; só módulos do Node.
 *   - sem argumento (o que o app chama): invólucro. Roda a trava num processo à parte, com o payload
 *     só por stdin, e responde `deny` em qualquer erro e antes do prazo do app;
 *   - `--trava`: julga a chamada lida do stdin.
 * O app falha ABERTO (saída diferente de 0, prazo, resposta ilegível), então quem recusa responde
 * `deny` com saída 0; o invólucro ausente se cobre na própria linha do gancho (`|| echo`).
 *
 * LIMITE (D39c, D43a): a trava lê a CHAMADA, não o efeito. Ela não vê o que um script, um curinga,
 * um nome montado em pedaços, um link ou uma busca numa pasta inteira acabam lendo ou fazendo, no PC
 * ou do outro lado do `ssh`. Barra o engano e o pedido direto, não um agente que queira contornar.
 */

import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const NOME_DO_INVOLUCRO = "antigravity-involucro.mjs";
/** O `timeout` de um gancho no app quando não se escreve outro (documentação dele); vai escrito. */
export const PRAZO_DO_APP_S = 30;
/** Metade do prazo do app: a outra metade é a subida do `cmd` e do `node`, antes do relógio daqui. */
export const PRAZO_DA_TRAVA_MS = (PRAZO_DO_APP_S * 1000) / 2;

const negar = (reason) => ({ decision: "deny", reason: `trava da Vega: ${reason}` });
const PASSA = Object.freeze({ decision: "allow" });

// ── a trava ──────────────────────────────────────────────────────────────────

const FERRAMENTAS_MCP = /^(mcp|call_mcp_tool$|list_resources$|read_resource$)/i;
/** Só conversam: não leem arquivo nem rodam comando; a chamada do subagente volta a passar aqui. */
const SO_TEXTO = new Set(["ask_question", "send_message", "define_subagent", "invoke_subagent", "manage_subagents", "search_web", "schedule"]);
const DE_COMANDO = new Set(["run_command", "manage_task"]);
const DE_ESCRITA = new Set(["write_file", "edit_file", "write_to_file", "replace_file_content", "multi_replace_file_content"]);
/** Prosa do modelo sobre a chamada, e o conteúdo que uma escrita grava: não são alvo de nada. */
const PROSA = new Set(["toolSummary", "toolAction", "Description", "Instruction"]);
const CONTEUDO = new Set(["Content", "CodeContent", "Target", "TargetContent", "Replacement", "ReplacementContent", "ReplacementChunks", "ArtifactMetadata"]);

/** Valem para o que se lê, se escreve ou se roda. Barras já normalizadas para `/`, menos no UNC. */
const PROIBIDO = [
  // `\p{L}`: a letra acentuada antes do `s:` ("mês:") não é a unidade.
  ["o S: é a pasta pessoal do servidor", /(?<![\p{L}\p{N}_%.$-])s:(?!:)/iu],
  ["o S: é a pasta pessoal do servidor", /(^|[\s"'=])(\/mnt|\/cygdrive)?\/s\//i],
  ["o S: é a pasta pessoal do servidor", /(^|[\s"'=])(\/mnt|\/cygdrive)\/s(?![\w-])|\bcd\s+\/s(?![\w-])/i],
  ["compartilhamento de rede", /(?<![:\w/])\/\/(\d{1,3}(\.\d{1,3}){3}|[\w-]*server[\w-]*|[\w.-]+\.(ts\.net|local))(?=\/|\s|["']|$)/i],
  ["compartilhamento de rede", /\b(smb|cifs):\/\//i],
  ["compartilhamento de rede", /\b(net\s+use|subst|new-psdrive|new-smbmapping)\b/i],
  ["arquivo de chave", /(?<!\w)\.env(?!\w)(?!\.(example|sample|template)\b)/i],
  ["arquivo de chave", /(?<!\w)\.envrc\b/i],
  ["arquivo de chave", /\b(harness|producao)\.env\b|\/(?!process\.|import\.)[\w.-]*\w\.env(?![\w.(])/i],
  ["cofre", /\.supabase\/+access-token|com\.vercel\.cli|\bgh\/+hosts\.yml|\.gemini\/+oauth_creds/i],
  ["arquivo de chave", /(?<!\w)\.ssh(?!\w)/i],
  ["arquivo de chave", /\bid_(rsa|dsa|ecdsa|ed25519)\b|\bauthorized_keys\b|\.(pem|pfx|p12)(?![\w.])/i],
  ["cofre", /\.claude\/+sistoli\b|\.claude\.json\b|\.credentials\.json\b|\.git-credentials\b|\.netrc\b|\brclone\.conf\b/i],
  ["cofre", /\/proc\/[^/\s]+\/environ\b/i],
  ["pasta sensivel/, por onde chegaria dado de paciente", /(?<![\w-])sensivel(?![\w-])/i],
];
// Depois do nome da máquina vem uma barra só: `\\bfoo\\b` de um `grep` não é caminho de rede.
const UNC = /(?<![\w:\\])\\\\(\?\\UNC\\)?[A-Za-z0-9][\w.$-]+(?=\\(?!\\)|\s|["']|$)/i;

/** O vão entre o verbo e o complemento, com as opções que cabem no meio (`--ref x`). */
const OPCOES = String.raw`\s+(?:--?[\w-]+(?:[=\s]+[^\s;&|-][^\s;&|]*)?\s+)*`;
const PUBLICACAO = [
  /\bdb:push\b/i,
  new RegExp(String.raw`\bdb${OPCOES}push\b`, "i"),
  /\bdb-publish\b/i,
  new RegExp(String.raw`\bfunctions${OPCOES}deploy\b`, "i"),
  new RegExp(String.raw`\bsecrets${OPCOES}set\b`, "i"),
  /\b(vercel|vc)\b[^;&|\n]*\s(--prod\b|--target[\s=]+production\b|promote\b)/i,
];

/** O gancho, a configuração do app e as instruções que ele lê: não se escrevem daqui. */
const DO_GANCHO = [
  /\.agents\/+(hooks\.json|agents\.md|rules(?![\w-]))/i,
  /vega-antigravity\/+gancho\b/i,
  /\.gemini\/+config\b/i,
  // Só a cópia instalada: o fonte dele no repositório é trabalho comum.
  /gancho\/+antigravity-involucro/i,
];
const DE_LEITURA = new Set(["read_file", "view_file", "list_dir", "grep_search", "find_by_name"]);
/** Só em comando: o que alcança o gancho sem escrever o caminho inteiro. */
const COMANDO_CONTRA_O_GANCHO = [
  // Em qualquer ordem: a pasta pode vir no `Cwd` e o nome no comando.
  /^(?=[\s\S]*\.agents(?![\w-]))[\s\S]*(?<![\w./-])hooks\.json\b/i,
  /\b(rm|del|erase|rmdir|rd|mv|move|ren|rename|remove-item|move-item|rename-item)\b[^;&|\n]*(\.agents|vega-antigravity)(\/\*?)?(?=[\s"';&|)<>,]|$)/i,
  /\bgit\b[^;&|\n]*\bclean\b[^;&|\n]*\s-[a-z]*x/i,
  /\b(powershell|pwsh)(\.exe)?\b[^;&|\n]*\s-(e|ec|en|enc|encodedcommand)\s/i,
];

function textos(valor, ignorar, chave = "", saida = []) {
  if (PROSA.has(chave) || ignorar.has(chave)) return saida;
  if (typeof valor === "string") saida.push(valor);
  else if (valor && typeof valor === "object") for (const [k, v] of Object.entries(valor)) textos(v, ignorar, Array.isArray(valor) ? chave : k, saida);
  return saida;
}

/** `a/./b`, `a/x/../b` e o ponto no fim de um nome (o Windows o ignora) viram o caminho que abrem. */
function resolvido(texto) {
  let t = texto.replace(/(\w)\.+(?=\/)/g, "$1");
  for (let antes = ""; antes !== t; ) {
    antes = t;
    t = t.replace(/\/(\.\/)+/g, "/").replace(/(?<![^\/\s"'=])(?!\.\.\/)[^\/\s"']+\/\.\.\//g, "");
  }
  return t;
}

/** O payload do `PreToolUse` → `{ decision: "allow"|"deny", reason? }`. */
export function julgar(payload) {
  const nome = payload?.toolCall?.name;
  const args = payload?.toolCall?.args;
  if (typeof nome !== "string" || !nome || !args || typeof args !== "object") return negar("chamada ilegível");
  if (FERRAMENTAS_MCP.test(nome)) return negar("ferramenta de MCP");
  // Subagente noutra área de trabalho nasceria numa cópia sem o `hooks.json`, que está fora do git.
  if (nome === "invoke_subagent" && [args.Subagents].flat().some((s) => s?.Workspace && !/^inherit$/i.test(s.Workspace))) return negar("subagente fora desta cópia não leva o gancho");
  if (SO_TEXTO.has(nome)) return PASSA;
  const bruto = textos(args, DE_ESCRITA.has(nome) ? CONTEUDO : new Set()).join("\n");
  // Aspas, `^` e crase no meio de um nome não mudam o que o shell abre.
  const variantes = [bruto, bruto.replace(/["'^`]/g, ""), bruto.replace(/[\\^`]\r?\n\s*/g, " ")];
  const barras = variantes.map((t) => t.replace(/\\+/g, "/"));
  const comBarra = [...barras, ...barras.map(resolvido)];
  if (variantes.some((t) => UNC.test(t))) return negar("compartilhamento de rede");
  for (const [motivo, forma] of PROIBIDO) if (comBarra.some((t) => forma.test(t))) return negar(motivo);
  if (DE_COMANDO.has(nome)) {
    if (PUBLICACAO.some((f) => comBarra.some((t) => f.test(t)))) return negar("publicação sai pelo gate de sempre, fora do app");
    if ([...DO_GANCHO, ...COMANDO_CONTRA_O_GANCHO].some((f) => comBarra.some((t) => f.test(t)))) return negar("o gancho e a configuração do app não se mexem daqui");
  } else if (!DE_LEITURA.has(nome) && DO_GANCHO.some((f) => comBarra.some((t) => f.test(t)))) {
    return negar("o gancho e a configuração do app não se mexem daqui");
  }
  return PASSA;
}

// ── o invólucro ──────────────────────────────────────────────────────────────

/** Roda `node <...comando>` com `entrada` no stdin. Tudo que não for um `allow`/`deny` legível é `deny`. */
export function envolver({ entrada, comando, prazoMs = PRAZO_DA_TRAVA_MS }) {
  return new Promise((resolver) => {
    let saida = "";
    let filho;
    let relogio;
    const fim = (r) => {
      clearTimeout(relogio);
      filho?.kill("SIGKILL");
      resolver(r);
    };
    try {
      filho = spawn(process.execPath, comando, { shell: false, stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
      relogio = setTimeout(() => fim(negar("a trava passou do prazo")), prazoMs);
      filho.on("error", () => fim(negar("a trava não rodou")));
      filho.stdin.on("error", () => {});
      filho.stdout.setEncoding("utf8").on("data", (d) => (saida += d));
      filho.on("close", (codigo) => {
        if (codigo !== 0) return fim(negar(`a trava saiu ${codigo}`));
        try {
          const r = JSON.parse(saida);
          if (r?.decision === "allow") return fim(PASSA);
          if (r?.decision === "deny") return fim({ decision: "deny", reason: String(r.reason ?? "trava da Vega") });
        } catch {
          // cai no `deny` de baixo
        }
        fim(negar("resposta ilegível da trava"));
      });
      filho.stdin.end(entrada);
    } catch (e) {
      fim(negar(`a trava não rodou (${e.code ?? e.message})`));
    }
  });
}

/**
 * A linha do `hooks.json`: a marca sem cofre, o invólucro e a recusa que cobre ele ausente. No
 * Windows o app a roda pelo `cmd`, e o texto do `echo` fica em ASCII (a página de código estragaria
 * o JSON, e resposta ilegível passa). `node` e `involucro` entram já sem aspas.
 */
export function linhaDoGancho({ windows, marca, node, involucro }) {
  const recusa = JSON.stringify({ decision: "deny", reason: "gancho da Vega quebrado" });
  return windows ? `set "${marca}=1" && "${node}" "${involucro}" || echo ${recusa}` : `${marca}=1 '${node}' '${involucro}' || echo '${recusa}'`;
}

// ── entrada ──────────────────────────────────────────────────────────────────

async function lerStdin() {
  let texto = "";
  for await (const parte of process.stdin.setEncoding("utf8")) texto += parte;
  return texto;
}

const responder = (r) => process.stdout.write(JSON.stringify(r), () => process.exit(0));

async function principal(argv) {
  try {
    if (argv[0] === "--trava") return responder(julgar(JSON.parse(await lerStdin())));
    // O relógio cobre também o stdin que não fecha.
    const comeco = Date.now();
    const relogio = setTimeout(() => responder(negar("o app não entregou a chamada no prazo")), PRAZO_DA_TRAVA_MS);
    const entrada = await lerStdin();
    clearTimeout(relogio);
    responder(await envolver({ entrada, comando: [fileURLToPath(import.meta.url), "--trava"], prazoMs: PRAZO_DA_TRAVA_MS - (Date.now() - comeco) }));
  } catch (e) {
    responder(negar(`erro no gancho (${e.code ?? e.message})`));
  }
}

// Pelo nome, não pelo caminho: comparação que falhasse no Windows sairia 0 sem resposta, e passaria.
if (path.basename(process.argv[1] ?? "").toLowerCase() === NOME_DO_INVOLUCRO) principal(process.argv.slice(2));
