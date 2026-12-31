"use strict";
// operaria-alcance-guard — o raio de uma sessão sobre as OUTRAS sessões é ela mesma e o pai
// (ruling 3a do operador, 13/10/2026, no desenho do loop condutor → operária).
//
// POR QUE EXISTE. A operária de um loop nasce por `create_session`, faz uma task, avisa o condutor
// por `send_message` e se arquiva por `archive_session`. Sem permissão prévia ela para esperando
// humano a cada volta (teste 2, 13/10/2026: BLOCKED em `archive_session`); com permissão sem trava,
// qualquer sessão arquiva qualquer outra e escreve para qualquer uma. Este hook decide as duas
// ferramentas SEMPRE: `allow` dentro do raio, `deny` fora — NUNCA `ask`. Hotfix
// vega-alcance-sem-ask (ruling do operador 13/11/2026: "é pra ter a menor quantidade de ask
// possível, pois me trava muito"): o `ask` de antes virava um clique do operador em cada desvio
// da condução (a condutora que mandou `priority`, a operária que respondeu ao pai pelo id), e em
// sessão sem humano deixaria a sessão BLOCKED. A recusa (`deny`) não chama ninguém: o motivo volta
// ao agente dizendo a forma que passa, e ele refaz ou segue. Se nem a decisão consegue ser escrita
// (escrita no stdout falha), o hook sai 2, que bloqueia a chamada.
//
// DENTRO DO RAIO (`allow`). O raio de `archive_session` e `send_message` depende de quem chama,
// lido pelo pedido de nascimento (`lerSessao` de `lib/sessao-operaria.js`, pelo `transcript_path`
// do payload; desde [[decisions/filha-herdeira-da-maestra]] a filha roda como o mesmo usuário, e o
// usuário do SO não a separa):
//   - Sessão PROVADA não operária (`estado: "comum"` — a maestra, uma sessão do operador): arquiva
//     QUALQUER sessão (`archive_session` com exatamente a chave `session_id`, string) e escreve
//     para QUALQUER sessão (`send_message` com as chaves `session_id` e `message`, as duas string,
//     e opcionalmente `priority` — `now`, `next` ou `later`, dica de fila do destino, que não muda
//     o alvo; hotfix vega-alcance-sem-ask). Ruling F4.8b do operador (23/10/2026, ATRM-51): os arquivamentos que ele pedia à
//     maestra paravam em clique; arquivar volta (`unarchive_session`), e o atrito fica só onde o
//     estrago não volta. Absorve o arquivamento da ação `arquivar` emitida pelo `proximo`
//     (D-VEGA22-25), que só valia para sessão comum.
//   - Operária (`estado: "operaria"`) e sessão que não se prova (`estado: "ilegivel"`: transcript
//     ausente, ilegível ou acima do teto — a dúvida não libera) ficam no raio estreito:
//     - `archive_session` com exatamente a chave `session_id`, e ela é o da PRÓPRIA sessão. O id
//       sai da raiz do projeto que o harness passa ao hook em `CLAUDE_PROJECT_DIR` — a worktree
//       que o app dá à sessão, `.claude/worktrees/bridge-cse_<X>` ⇔ `session_<X>`, casada no FIM
//       do caminho. Nunca do `cwd` do payload: o `cwd` segue `cd` (cofre-agente-guard R7), e uma
//       sessão que entrasse na worktree de outra viraria a outra (achado da revisão de
//       167fb951). Sem a variável, ou com raiz fora desse formato, o hook não sabe quem é ⇒ `deny`.
//     - `send_message` com as chaves `session_id` e `message` (e `priority`, como acima), em que o
//       alvo é `"@parent"` (o alias que a ferramenta resolve para quem criou a sessão) ou o id de
//       uma sessão que JÁ ESCREVEU para esta: o harness grava cada mensagem recebida no transcript
//       como `queue-operation` cujo conteúdo abre com `<cross-session-message from-session="<id>">`
//       e convida a responder por esse id (`remetentesProvados`). Responder a quem escreveu não
//       alarga o raio a terceiros (hotfix vega-alcance-sem-ask: a operária da T47 do ATRM-55
//       respondeu à nota da condutora pelo id e parou num clique).
//   Nos dois raios a lista é de chaves PERMITIDAS, não proibidas: campo novo de roteamento que a
//   ferramenta ganhe cai em `deny` sem precisar de manutenção aqui.
//   - `Bash` com exatamente `git push origin <sha>:refs/conducao-aviso/<ciclo>/T<k>/<n>` (aspas
//     simples ou duplas em volta do refspec, nada antes nem depois), em sessão PROVADA operária
//     cujo pedido de nascimento cita `refs/conducao/<ciclo>/T<k>/<n>` com o mesmo ciclo, task e
//     tentativa: o aviso da filha à maestra (P22 do ATRM-51, contrato da operária passo 6). O
//     `<sha>` é hexadecimal puro, então não cabe `+` (força) nem `HEAD`; o git do servidor recusa
//     o que não for fast-forward do aviso anterior. Aviso de OUTRA tentativa por operária ⇒ `deny`.
//     Qualquer outro comando, ou a mesma forma em sessão que não é operária (ou ilegível), ⇒ o
//     hook não decide nada (sai 0 sem saída) e vale o fluxo normal de permissão: este ramo só
//     LIBERA, nunca vira pedágio de todo `Bash`.
//   - Exceção ao "só libera" (hotfix conducao-paradas-evitaveis, LABS-24 D43): `Bash` que ESCREVE
//     em `refs/conducao-local/…` (git fetch/update-ref/push/branch/tag/symbolic-ref/replace num
//     mesmo trecho do comando, entre `&&`, `||`, `;`, `|` e quebra de linha) ⇒ `deny`, em qualquer
//     sessão. Essas referências são o marcador que só os scripts da condução gravam (pelo git do
//     Node, que não passa por aqui); a condutora que buscou a tentativa do origin por cima da local
//     apagou o marcador e o `trazer` parou em `marcador-invalido`. Para ver a tentativa:
//     `conducao.mjs arquivos-da-tentativa T<k> --tentativa <n>`. Ler (`rev-parse`, `log`, `show`) passa.
//   - `PowerShell` (a outra ferramenta de shell do Windows) passa pelos mesmos dois juízos do `Bash`,
//     com a escrita de arquivo na grafia dele (`Remove-Item`, `Set-Content`, `.git\refs\…`). Não vê:
//     nome da referência montado em pedaços, `Start-Process git` com outro parâmetro de valor antes da
//     lista de argumentos, `-EncodedCommand` e script em arquivo.
// Todo o resto ⇒ `deny` com a forma que passa no motivo, inclusive ferramenta que não é nenhuma
// das três (matcher alargado por engano) e entrada vazia ou ilegível.
//
// O QUE ESTE HOOK NÃO COBRE. O CONTEÚDO da mensagem é livre: quem recebe trata mensagem de outra
// sessão como dado, nunca como instrução — sem o clique de antes, a maestra que obedecesse a
// mensagem de uma operária arquivaria ou escreveria a qualquer sessão (resíduo aceito no F4.8b).
// Nem a adulteração deliberada: a operária roda como o mesmo usuário e pode reescrever o próprio
// transcript até ser lida como `comum`; quem chega a isso já tem o mesmo usuário (e o `sudo`) da
// maestra, alcance maior que o que este hook guarda (revisão de segurança do F4.8b).
//
// Sem mode-file de propósito, como o publicacao-gate: desligar = tirar o wiring do settings.json.

const path = require("node:path");
const { lerSessao } = require(
  path.join(__dirname, "lib", "sessao-operaria.js"),
);

const ARQUIVAR = "mcp__claude-code-remote__archive_session";
const MENSAGEM = "mcp__claude-code-remote__send_message";
const CHAVES_DA_MENSAGEM = new Set(["session_id", "message", "priority"]);
const PRIORIDADES = new Set(["now", "next", "later"]);
const REMETENTE_RE = /^<cross-session-message from-session="(session_[A-Za-z0-9]+)">/;
const TETO_REMETENTES = 8 * 1024 * 1024;

/**
 * Ids das sessões que já escreveram para esta, lidos do transcript: só linha `queue-operation`, ou
 * `user` com `isMeta: true` (as duas formas em que o harness grava a mensagem recebida; texto
 * digitado ou colado na sessão é `user` sem `isMeta` e não prova nada), cujo conteúdo string ABRE
 * com o cabeçalho do harness — citação no meio de um texto não conta, e `tool_result` (conteúdo
 * em lista) também não. Transcript maior que o teto: lê só os últimos `teto` bytes, descartando a
 * primeira linha, que pode ter vindo cortada. Ausente ou ilegível ⇒ conjunto vazio (a dúvida não
 * libera).
 */
function remetentesProvados(caminho, { teto = TETO_REMETENTES } = {}) {
  const fs = require("node:fs");
  const ids = new Set();
  if (typeof caminho !== "string" || !caminho) return ids;
  let texto;
  let fd;
  try {
    const tamanho = fs.statSync(caminho).size;
    if (tamanho <= teto) {
      texto = fs.readFileSync(caminho, "utf8");
    } else {
      fd = fs.openSync(caminho, "r");
      const buf = Buffer.alloc(teto);
      const n = fs.readSync(fd, buf, 0, teto, tamanho - teto);
      const cru = buf.subarray(0, n).toString("utf8");
      texto = cru.slice(cru.indexOf("\n") + 1);
    }
  } catch {
    return ids;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // fechar é auxiliar
      }
    }
  }
  for (const linha of texto.split("\n")) {
    if (!linha.includes("cross-session-message")) continue;
    let o;
    try {
      o = JSON.parse(linha);
    } catch {
      continue;
    }
    const conteudo =
      o && o.type === "queue-operation"
        ? o.content
        : o && o.type === "user" && o.isMeta === true && o.message
          ? o.message.content
          : undefined;
    const m = typeof conteudo === "string" ? REMETENTE_RE.exec(conteudo) : null;
    if (m) ids.add(m[1]);
  }
  return ids;
}

function propriaSessao(raizDoProjeto) {
  // Raiz absoluta (POSIX ou drive Windows), uma linha só; o id é casado no fim do caminho.
  if (
    typeof raizDoProjeto !== "string" ||
    /[\r\n]/.test(raizDoProjeto) ||
    !/^(?:\/|[A-Za-z]:[\\/])/.test(raizDoProjeto)
  ) {
    return null;
  }
  const m =
    /[\\/]\.claude[\\/]worktrees[\\/]bridge-cse_([A-Za-z0-9]+)[\\/]?$/.exec(
      typeof raizDoProjeto === "string" ? raizDoProjeto : "",
    );
  return m ? `session_${m[1]}` : null;
}

function recusa(reason) {
  return { decisao: "deny", reason: `Alcance da operária (recusado, sem pedir ao operador): ${reason}` };
}

const PUSH_DE_AVISO_RE =
  /^[ \t]*git[ \t]+push[ \t]+origin[ \t]+(['"]?)([0-9a-f]{7,40}):refs\/conducao-aviso\/([A-Za-z0-9._-]+)\/(T\d{1,3})\/([1-9]\d*)\1[ \t]*$/;

// O subcomando logo depois do `git` (e das opções globais, como `-C <dir>`): `--grep=push` ou um
// arquivo `branch.ts` não fazem um `git log`/`git diff` gravar.
const ESCRITA_DE_REF_RE =
  /\bgit(?:\s+(?:-[Cc]|--(?:git-dir|work-tree|namespace|exec-path))\s+(?:"[^"]*"|'[^']*'|\S+)|\s+--?[A-Za-z][\w-]*(?:=\S+)?)*\s+(?:fetch|update-ref|push|branch|tag|symbolic-ref|replace|pack-refs)\b/;
// Escrita de arquivo sob `.git/…refs/conducao-local` (ou no `packed-refs`) por ferramenta de shell.
const ESCRITA_DE_ARQUIVO_RE = /(?:^|[\s;&|(])(?:rm|mv|cp|tee|truncate|sed\s+-i)\b|>/;

/**
 * O comando escreve em `refs/conducao-local`: cita a referência (com ou sem a barra) e, no comando
 * INTEIRO, roda git que grava ref ou escreve arquivo em `.git/`. Olhar o comando inteiro fecha a
 * variável (`L=refs/…; git update-ref $L`) e o `--stdin`; o preço é recusar a leitura que divide o
 * comando com um `git fetch` alheio — fail-closed, e a mensagem diz a forma que passa.
 */
function escreveNaRefLocal(comando) {
  const c = String(comando);
  // Sem o `refs/`: `sed -i '/conducao-local/d' .git/packed-refs` cita só o nome.
  if (!c.includes("conducao-local")) return false;
  // O verbo se procura fora dos nomes de ref: um ciclo chamado `…-push-…` não faz um `git log` gravar.
  // `git fetch [origin]` sem refspec só grava em refs/remotes: não conta.
  const semRefs = c
    .replace(/\bgit\s+fetch(?:\s+-(?:q|-quiet|-prune|p))*(?:\s+origin)?(?=\s*(?:\d?>|[;&|\n]|$))/g, " ")
    .replace(/\S*refs\/\S*/g, " ");
  return ESCRITA_DE_REF_RE.test(semRefs) || (/\.git\//.test(c) && ESCRITA_DE_ARQUIVO_RE.test(semRefs));
}

// Cmdlet, apelido ou método do .NET que grava, move ou apaga arquivo, além do que o Bash já conta.
const ESCRITA_DE_ARQUIVO_PS_RE =
  /(?:^|[\s;&|(])(?:Remove-Item|ri|del|erase|rd|rmdir|Move-Item|mi|move|Copy-Item|cpi|copy|Rename-Item|rni|ren|New-Item|ni|Set-Content|sc|Add-Content|ac|Clear-Content|clc|Out-File|Tee-Object)(?=[\s;|&)]|$)|::(?:Write|Append|Delete|Move|Copy|Create|Replace)\w*\s*\(|\.(?:Delete|MoveTo|CopyTo|Create\w*)\s*\(/i;

/** O mesmo juízo de `escreveNaRefLocal` sobre o comando da ferramenta PowerShell. */
function escreveNaRefLocalPowerShell(comando) {
  const c = String(comando)
    .replace(/`\r?\n/g, " ")
    .replace(/`(.)/g, "$1")
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C-\u201E]/g, '"')
    .replace(/\\/g, "/")
    .replace(/\$\{([^{}]*)\}/g, "$$$1")
    .replace(/[{}]/g, ";")
    .replace(/>/g, "> ")
    .replace(/\bgit(?:\.exe)?["']?(?=\s)/gi, "git");
  if (!/conducao-local/i.test(c)) return false;
  if (/\.git(?![\w-])/i.test(c) && ESCRITA_DE_ARQUIVO_PS_RE.test(c)) return true;
  // `git -C (Get-Location) update-ref …`: o parêntese é um argumento só, e o miolo se lê à parte. A
  // lista do `Start-Process git -ArgumentList` fica no lugar.
  let texto = c.replace(/(\s-Arg\w*\s+)@?\(([^()]*)\)/gi, "$1$2");
  for (let m; (m = /[$@]?\(([^()]*)\)/.exec(texto)); )
    texto = texto.replace(m[0], () => "$SUB") + `\n${m[1]}`;
  // A segunda leitura, sem aspa nem vírgula, vê o verbo citado (`'update-ref','refs/…'`).
  return (
    escreveNaRefLocal(texto) ||
    escreveNaRefLocal(texto.replace(/["']/g, "").replace(/,/g, " "))
  );
}

/**
 * `Bash`: `deny` para escrita em `refs/conducao-local/…` (qualquer sessão); `allow` só para o push do
 * aviso da própria tentativa; `null` = não decide.
 */
function decidirBash(input, args) {
  if (typeof args.command === "string" && (input.tool_name === "PowerShell" ? escreveNaRefLocalPowerShell : escreveNaRefLocal)(args.command))
    return {
      decisao: "deny",
      reason:
        "Referência local da condução (recusado, sem pedir ao operador): refs/conducao-local/… é o marcador que só os scripts da condução gravam; sobrescrever apaga a abertura da tentativa e o trazer para em marcador-invalido. Para ver o que a tentativa mudou: `node <plugin>/scripts/conducao/conducao.mjs arquivos-da-tentativa T<k> --tentativa <n> --repo <árvore> --ciclo <id>` (só lê). Para buscar a tentativa do origin, use outro destino (refs/remotes/… ou FETCH_HEAD).",
    };
  const m =
    typeof args.command === "string"
      ? PUSH_DE_AVISO_RE.exec(args.command)
      : null;
  if (!m) return null;
  const [, , , ciclo, task, n] = m;
  const sessao = lerSessao(input.transcript_path);
  if (sessao.estado !== "operaria") return null;
  if (
    sessao.ciclo === ciclo &&
    sessao.task === task &&
    sessao.tentativa === Number(n)
  ) {
    return {
      decisao: "allow",
      reason: `Alcance da operária: aviso de ${task}/${n} de ${ciclo} à maestra (refs/conducao-aviso).`,
    };
  }
  return recusa(
    `push de aviso para ${ciclo}/${task}/${n}, mas esta operária é de ${sessao.ciclo ?? "?"}/${sessao.task}/${sessao.tentativa ?? "?"}. Refaça só se a task pediu, com a referência da própria tentativa.`,
  );
}

function decidir(input, env = process.env) {
  const tool = input && typeof input === "object" ? input.tool_name : undefined;
  const args =
    input && input.tool_input && typeof input.tool_input === "object"
      ? input.tool_input
      : {};
  if (tool === "Bash" || tool === "PowerShell") return decidirBash(input, args);
  // Forma exata de cada ferramenta: só as chaves permitidas, com o tipo certo e alvo não vazio.
  const alvoValido =
    typeof args.session_id === "string" && args.session_id.trim() !== "";
  const soId = Object.keys(args).length === 1 && alvoValido;
  const outras = Object.keys(args).filter((k) => !CHAVES_DA_MENSAGEM.has(k));
  const prioridadeValida =
    args.priority === undefined || PRIORIDADES.has(args.priority);
  const mensagemSimples =
    outras.length === 0 &&
    alvoValido &&
    typeof args.message === "string" &&
    prioridadeValida;
  if ((tool === ARQUIVAR && soId) || (tool === MENSAGEM && mensagemSimples)) {
    // Ruling F4.8b: só leitura positiva de sessão comum ganha o raio largo; operária e ilegível
    // caem no raio estreito abaixo.
    if (lerSessao(input.transcript_path).estado === "comum") {
      return {
        decisao: "allow",
        reason:
          tool === ARQUIVAR
            ? `Alcance da sessão: arquivar ${args.session_id} por sessão que não é operária (volta por unarchive_session).`
            : `Alcance da sessão: mensagem para ${args.session_id} de sessão que não é operária.`,
      };
    }
  }
  if (tool === ARQUIVAR) {
    if (!soId) {
      return recusa(
        "archive_session passa só com a chave session_id (string não vazia); a chamada tem outra forma.",
      );
    }
    const eu = propriaSessao(env.CLAUDE_PROJECT_DIR);
    if (!eu) {
      return recusa(
        "não sei o id desta sessão (CLAUDE_PROJECT_DIR fora de .claude/worktrees/bridge-cse_*). Arquivar outra sessão fica com a maestra.",
      );
    }
    if (soId && args.session_id === eu) {
      return {
        decisao: "allow",
        reason: `Alcance da operária: ${eu} arquiva a si mesma.`,
      };
    }
    return recusa(
      `arquivar ${String(args.session_id || "(sem id)")} não é arquivar a si mesma (${eu}), e a chamada tem forma fora do raio ou vem de sessão operária ou não provada comum. Quem arquiva a operária é a maestra, depois de decidir a tentativa.`,
    );
  }
  if (tool === MENSAGEM) {
    if (mensagemSimples && args.session_id === "@parent") {
      return {
        decisao: "allow",
        reason: "Alcance da operária: mensagem para @parent.",
      };
    }
    if (
      mensagemSimples &&
      remetentesProvados(input.transcript_path).has(args.session_id)
    ) {
      return {
        decisao: "allow",
        reason: `Alcance da operária: resposta a ${args.session_id}, que escreveu para esta sessão.`,
      };
    }
    return recusa(
      `mensagem para ${String(args.session_id || "(sem alvo)")}${outras.length ? ` com ${outras.join(", ")}` : ""}${prioridadeValida ? "" : " (priority fora de now/next/later)"} — passa só com session_id, message (texto) e, se quiser, priority; operária, ou sessão não provada comum, só para "@parent" ou para quem já escreveu a ela. Para avisar o pai, use "@parent".`,
    );
  }
  return recusa(
    `ferramenta ${String(tool || "(sem nome)")} chegou a este hook, que só decide archive_session, send_message e o push de aviso por Bash ou PowerShell; a chamada foi recusada aqui (matcher alargado por engano?).`,
  );
}

/** Modo do guarda (`operaria-alcance-guard-mode`); sem leitura, `shadow`. */
function modoDoErroInterno(env = process.env) {
  try {
    const { lerModoDoGuarda } = require(path.join(__dirname, "lib", "modo-do-guarda.js"));
    const raiz = env.CLAUDE_PROJECT_DIR || process.cwd();
    return lerModoDoGuarda("operaria-alcance-guard", raiz, env).valor;
  } catch {
    return "shadow";
  }
}

/** A linha `erro-interno` no log do guarda; o log é auxiliar. */
function gravarErroInterno(modo, e, env = process.env) {
  try {
    const fs = require("node:fs");
    const os = require("node:os");
    const pasta =
      env.ALTAIR_CONDUCAO_LOG_DIR ||
      path.join(env.XDG_STATE_HOME || path.join(os.homedir(), ".local", "state"), "altair", "conducao");
    fs.mkdirSync(pasta, { recursive: true });
    fs.appendFileSync(
      path.join(pasta, "operaria-alcance-guard.log"),
      JSON.stringify({ ts: new Date().toISOString(), acao: "erro-interno", modo, err: String((e && e.message) || e).slice(0, 300) }) + "\n",
    );
  } catch {
    /* log é auxiliar */
  }
}

if (require.main === module) {
  let raw = "";
  process.stdin.on("data", (c) => (raw += c));
  process.stdin.on("end", () => {
    let d;
    let entrada;
    let legivel = true;
    try {
      entrada = JSON.parse(raw);
    } catch {
      legivel = false;
      d = recusa("entrada do hook ilegível; chamada recusada.");
    }
    if (legivel && (entrada === null || typeof entrada !== "object")) {
      legivel = false;
      d = recusa("entrada do hook ilegível; chamada recusada.");
    }
    if (legivel) {
      try {
        d = decidir(entrada);
      } catch (e) {
        // D29a (D-VEGA43-25): este guarda recusa no erro interno em qualquer modo; o modo só vai na linha do log.
        gravarErroInterno(modoDoErroInterno(), e);
        process.stderr.write("operaria-alcance-guard: erro interno; ferramenta recusada.\n");
        process.exit(2);
      }
    }
    if (d === null) process.exit(0); // comando de shell fora do aviso: não decide, vale o fluxo normal
    try {
      require("node:fs").writeSync(
        1,
        JSON.stringify({
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: d.decisao,
            permissionDecisionReason: d.reason,
          },
        }) + "\n",
      );
    } catch {
      process.exit(2); // sem decisão escrita, bloquear é o único fail-closed que resta
    }
    process.exit(0);
  });
}

module.exports = { decidir, propriaSessao, remetentesProvados };
