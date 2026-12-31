"use strict";
// FONTE UNICA (HN-38 T15, 09/09/2026): este arquivo e o hook, sem espelho nem copia.
// Quem o alcanca e o motor da arvore (`hooks-do-motor.mjs
// --executar git-guard.js`).
// PreToolUse guard: comandos git destrutivos via Bash/PowerShell tool.
// Bloqueia o conjunto catastrófico (perda IRRECUPERÁVEL de trabalho ou histórico)
// e libera o resto — merge, cherry-pick, checkout/switch de branch, worktree add
// passam direto (fricção desnecessária no loop se bloqueados por padrão).
//
// Modo: <raiz>/.claude/state/git-guard-mode (default HARD).
//   hard: exit 2 + stderr explicativo · soft: log-only · off: silente.
// Escape one-shot: adicionar substring do comando em <raiz>/.claude/state/git-guard-allow
// (uma linha = uma execução autorizada; o hook consome a linha). Linha vazia e linha
// iniciada por `#` são ignoradas — o arquivo carrega o próprio cabeçalho de formato.
// `<raiz>` e o `git rev-parse --show-toplevel` do cwd, o MESMO para o modo e para o
// one-shot (VEGA-26 T34): subpasta da arvore le o estado da arvore, nunca o da subpasta.
// Se ele falhar, nao ha one-shot e o modo e `hard`.
// `off` e `soft` valem SO para a sessao (VEGA-26 T49, D-VEGA26-32): no tier subagent o modo
// e `hard` qualquer que seja o arquivo, e o subagent nao grava `*-mode` nem `*-allow` por
// Bash (`escritaDeEstadoPeloSubagent`, antes do early-exit sem `git`) nem por payload de escrita
// de arquivo (`escritaDeArquivoPeloSubagent`, Write/Edit/MultiEdit/NotebookEdit e Serena). Este
// motor e o dono unico das duas (VEGA-20 T9), e tambem da regra do indice compartilhado
// (`indiceCompartilhado`, portada do `shared-index-guard.js`).
//
// DESCARTE (`reset --hard`, `clean -f`, `checkout -- <path>`, `restore`, `rm -f`, `branch -f`):
// na sessao, vale so na arvore compartilhada. Ver `DESCARTE` e `descarteNaArvorePropria`.
// Sempre passa: git read-only (log/show/diff/status), commit, push não-force.
//
// TIER SUBAGENT: contexto subagent é detectável pelo campo `agent_id`/`agent_type`
// no input do hook. Subagent tem superfície git MENOR que a sessão principal:
// permitido add/commit + read-only (log/show/diff/status e `stash list|show`); TUDO
// que muda HEAD/branch/histórico (reset qualquer forma, checkout, switch, merge,
// rebase, cherry-pick, push, worktree, branch -d/-D/-m) E TUDO que engaveta árvore
// de trabalho (stash em qualquer forma que não seja list|show) bloqueia com
// instrução de reportar ao controller. O escape one-shot NÃO vale no tier subagent:
// o subagent tem Bash e escreveria a própria autorização.
//
// stash foi REVOGADO do tier subagent (era permitido push|apply|list): commit-isolado
// é padrão da sessão MAIN sobre trabalho próprio, nunca de um subagent sobre trabalho
// de terceiro — sem poder criar a entry, `apply` só alcança a de outrem. A metade
// destrutiva (pop/drop/clear) já era coberta pela lista global.
//
// Residuais conhecidos (aceitos — threat model é agente confuso, não adversário):
//   (a) comando git envelopado em string quoted COM espaço (`pwsh -c "git reset
//       --hard"`) escapa do scan porque literais quoted multi-palavra são removidos
//       p/ não falso-positivar em commit messages (quoted de palavra única, como
//       `git 'stash'`, é normalizado e NÃO escapa);
//   (b) detecção de subagent é fail-open: se o harness que invoca o hook omitir
//       `agent_id`/`agent_type`, o tier subagent degrada silenciosamente para a
//       lista global (o conjunto catastrófico continua coberto);
//   (c) o scan é textual, não execução: prosa que contenha os tokens `git stash`
//       soltos (`echo git stash >> notas`) bloqueia. Falso-positivo fail-closed,
//       resolvível pelo escape one-shot na sessão main;
//   (d) alias JÁ GRAVADO no ~/.gitconfig (`st = stash`) é invisível ao scan — `git st`
//       lê como subcomando `st`. Detectar exigiria rodar `git config --get` a cada
//       invocação; o que dá p/ pegar é a GRAVAÇÃO do alias, bloqueada no tier subagent;
//   (e) [RESOLVIDO em 2026-08-18] as 9 regras do tier subagent casavam o verbo em
//       QUALQUER posição, então navegação read-only (`git log --grep=...push`,
//       `git log -- .../read-reuse-reset.js`, `git merge-base`) bloqueava e era
//       rotulada com um verbo não digitado. Migradas para leitura por posição de
//       subcomando, como stash e restore já haviam feito.
//
// Input (stdin JSON): { tool_name: "Bash"|"PowerShell", tool_input: { command }, cwd,
//   session_id?, agent_id?, agent_type? (presentes só em contexto subagent) } — ou, no ramo de
//   escrita, { tool_name: Write|Edit|MultiEdit|NotebookEdit|mcp__serena__<escrita>, tool_input:
//   { file_path?, notebook_path?, path?, relative_path? }, ... }.
// NUNCA crash. Fallback: exit 0 para a sessão; payload ilegível ou erro do ramo de escrita
// fecham (exit 2) para subagent.
//
// 2026-08-23 (0.1.4): `branch -D` numa branch ciclo-* cuja tree já está no histórico de main
// libera automático (branchDeleteContentPreserved, definida perto de restoreDiscardsWorktree)
// — motivado por medição do log real (git branch -D era o único padrão deste hook com volume
// repetido de escape manual). Sessão main apenas; fail-closed em qualquer erro do verificador.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

// TIER PRINCIPAL POR POSICAO DE SUBCOMANDO (HN-38 T15, 09/09/2026 -- fecha
// AE-MH-GITGUARD-TIER-MAIN-AINDA-FROUXO). Ate aqui estas regras eram regex de PREFIXO
// FROUXO (`\bgit\b[^\n;|&]*\breset\b[^\n;|&]*--hard`): bastava `git` e o verbo cairem no
// MESMO SEGMENTO, em qualquer posicao e com qualquer coisa entre eles. O tier subagent
// migrou para posicao de subcomando em 18/08/2026 e este ficou para tras; o residual (c)
// do cabecalho -- "prosa que contenha os tokens bloqueia" -- ganhou caso concreto medido:
// um `cat >> arquivo.md` cujo CONTEUDO citava o verbo e a flag na mesma linha foi negado,
// e a doc teve de ser escrita por outro caminho.
//
// `mainSub` exige que o verbo seja o SUBCOMANDO de fato -- primeiro token nao-opcao depois
// de um token que E o executavel git (`git`, `git.exe`, `/usr/bin/git`) -- e que a flag
// destrutiva esteja nos ARGUMENTOS daquele subcomando. Deixam de casar: `git-guard`,
// `regit`, "use git para dar reset --hard", `node scripts/reset.mjs --hard`.
//
// RESIDUAL DECLARADO, para nao virar promessa maior que o fato: heredoc CRU
// (`cat > f <<FIM` / `git reset --hard` / `FIM`) ainda tokeniza como comando -- o hook nao
// parseia shell e nunca vai parsear. O que sai do falso-positivo e a citacao inline e o
// texto quoted, que `normalizeTokens` colapsa.
//
// UMA superficie ALARGA, e vai declarada: `git clean --force` (forma longa) passava, porque
// a regex antiga so casava cluster curto (`\s-[a-z]*f`). Comando irrecuperavel que escapava
// por grafia nao e superficie a preservar.
const mainSub = (name, argPred) => (cmd) =>
  gitInvocations(cmd).some(({ sub, args }) => sub === name && argPred(args));

// flag longa por nome EXATO -- `--force` nao casa `--force-with-lease`.
const hasLong = (args, ...names) => args.some((a) => names.includes(a));
// cluster curto contendo a letra: `-f`, `-fd`, `-xdf`. Nunca casa forma longa.
const hasShort = (args, letter) =>
  args.some((a) => /^-[a-zA-Z]+$/.test(a) && a.slice(1).includes(letter));
const forced = (args) => hasLong(args, "--force") || hasShort(args, "f");

// DESCARTE marca a regra que so vale na arvore COMPARTILHADA (`.git` diretorio), onde o trabalho
// nao commitado pode ser de outra sessao. Na worktree linkada ele e da propria sessao: as
// recusas de sessao principal medidas de 17 a 24/12/2026 foram todas la, nenhuma na compartilhada.
// `branch -f/-M` mexe em ref comum e entra mesmo assim: o git ja recusa ramo aberto noutra arvore.
// O subagent segue no tier dele: a arvore onde ele roda e de quem o despachou.
const DESCARTE = true;

const BLOCKED = [
  [
    mainSub("reset", (args) => hasLong(args, "--hard", "--merge", "--keep")),
    "git reset --hard/--merge/--keep",
    DESCARTE,
  ],
  // `--force-with-lease` liberado na sessão MAIN por ruling de Leo (26/08/2026):
  // custo de pedir autorização one-shot toda vez > risco, dado que ele sempre aprova e o
  // resto do harness (review, gates) já cobre a consequência de um push malfeito. Escopo
  // é SÓ a sessão main — `--force` bare e `-f` seguem bloqueados (sem o safety-check de
  // lease), e `subagentSub("push")` abaixo bloqueia QUALQUER push de subagent, forçado
  // ou não, sem exceção — não tocado por este ruling. `hasLong` preserva o recorte por
  // construcao: `--force-with-lease` e `--force-if-includes` nao sao `--force`.
  [mainSub("push", forced), "git push --force"],
  [mainSub("clean", forced), "git clean -f", DESCARTE],
  // `git branch -D` liberado na sessão MAIN por ruling de Leo (26/08/2026), mesmo
  // rationale do push acima. A trava de SUBAGENT (`subagentBranchFlag`, linha ~406) é
  // camada estrutural separada — nasceu do incidente HN-10 (subagent apagando branch
  // sozinho) e o próprio design da linha de allow-file a torna impossível de contornar
  // por autoautorização (linha "queimada mesmo quando recusada"). NÃO tocada aqui.
  [() => false, "git branch -D (liberado na sessão main — ver ruling acima)"],
  // A pilha de stash e de todas as arvores: barra `clear` e o `pop`/`drop` que tira o topo sem
  // dizer qual. Com a entrada nomeada passa (o `drop` imprime o sha, e `stash apply <sha>` a traz).
  [
    mainSub("stash", ([verbo, ...resto]) => {
      const v = (verbo || "").toLowerCase();
      if (v === "clear") return true;
      return (v === "pop" || v === "drop") && !resto.some((a) => /^(?:stash@|\d+$|\$(?!null\b))/.test(a));
    }),
    "git stash clear, ou pop/drop sem dizer a entrada",
  ],
  // checkout/switch para troca de branch são LIVRES (sem overguard); bloqueiam só
  // as formas que DESCARTAM mudanças locais.
  [
    mainSub(
      "checkout",
      (args) => args.includes("--") || args.includes(".") || forced(args),
    ),
    "git checkout com descarte de mudanças locais (-- <path> / . / -f)",
    DESCARTE,
  ],
  [
    mainSub(
      "switch",
      (args) => hasLong(args, "--discard-changes") || forced(args),
    ),
    "git switch com descarte de mudanças locais",
    DESCARTE,
  ],
  // precisa de exceção read-only, que prefixo frouxo não expressava — `restore --staged`
  // é inofensivo, `restore .` é irrecuperável. Ja nasceu por posicao de subcomando.
  [restoreDiscardsWorktree, "git restore com descarte da árvore de trabalho", DESCARTE],
  // Vieram do `git-destructive-gaps-guard` (G4 e G5) em 24/12/2026.
  [
    mainSub("rm", (args) => forced(args) || (hasLong(args, "--cached") && (hasShort(args, "r") || hasShort(args, "R")))),
    "git rm -f / git rm -r --cached",
    DESCARTE,
  ],
  [
    mainSub("branch", (args) => (forced(args) || hasShort(args, "M")) && !hasLong(args, "--delete") && !hasShort(args, "d") && !hasShort(args, "D")),
    "git branch -f/-M",
    DESCARTE,
  ],
  // LIBERADOS (não-destrutivos): git merge, git cherry-pick, git worktree add cru.
  // Passam direto — só a remoção forçada de worktree é destrutiva o bastante p/ bloquear. Fica por
  // último: a árvore limpa libera o comando, e só pode liberar o que as de cima já deixaram.
  [
    mainSub(
      "worktree",
      (args) => (args[0] || "").toLowerCase() === "remove" && forced(args),
    ),
    "git worktree remove --force",
  ],
];

// --- leitura por POSIÇÃO DE SUBCOMANDO (usada só pelas regras que precisam de exceção
// read-only; as regras de prefixo frouxo abaixo seguem intactas). Um prefixo frouxo
// (`[^\n;|&]*stash`) não serve aqui: o argumento `stash@{0}` de `stash show -p stash@{0}`
// re-casa por backtracking e derruba a exceção.

// `git`, `git.exe`, `/usr/bin/git` — o sufixo de executável não pode virar escape.
const GIT_TOKEN = /^(?:.*[/\\])?git(?:\.exe)?$/i;
// opções ANTES do subcomando que consomem o token seguinte como VALOR — sem isto,
// `git --work-tree /tmp/x stash` esconde o subcomando atrás do valor da opção.
const VALUE_OPTS = new Set([
  "-c",
  "-C",
  "--work-tree",
  "--git-dir",
  "--namespace",
  "--exec-path",
  "--config-env",
  "--super-prefix",
  "--attr-source",
]);
// subcomando que não é palavra (`git $(echo stash)`) é ILEGÍVEL, não inofensivo.
const OPAQUE_SUB = /[^a-z0-9-]/i;

// quoted multi-palavra vira placeholder (pode ser prosa de commit message); quoted de
// palavra única perde só as aspas — `git 'stash'` é `git stash`, não um token opaco.
function normalizeTokens(cmd) {
  return cmd
    .replace(/'([^']*)'/g, (_m, g) => (/\s/.test(g) ? '""' : g))
    .replace(/"((?:[^"\\]|\\.)*)"/g, (_m, g) => (/\s/.test(g) ? '""' : g));
}

function gitSubcommands(cmd) {
  const out = [];
  for (const seg of normalizeTokens(cmd).split(/[\n;|&]+/)) {
    const toks = seg.trim().split(/\s+/).filter(Boolean);
    for (let i = 0; i < toks.length; i++) {
      if (!GIT_TOKEN.test(toks[i])) continue;
      let j = i + 1;
      while (j < toks.length && toks[j].startsWith("-")) {
        if (VALUE_OPTS.has(toks[j])) j++;
        j++;
      }
      if (j < toks.length)
        out.push({ sub: toks[j].toLowerCase(), args: toks.slice(j + 1) });
      i = j;
    }
  }
  return out;
}

// --- INVOCACAO x MENCAO (tier PRINCIPAL apenas; o subagent segue com `gitSubcommands`) ---
//
// `gitSubcommands` responde "o token git aparece em algum lugar deste segmento, seguido de
// um subcomando?". Isso basta no tier subagent, onde falso-positivo custa uma linha de
// report ao controller. No tier principal custa a sessao do operador: o caso medido em
// AE-MH-GITGUARD-TIER-MAIN-AINDA-FROUXO e uma DOC sendo escrita com um `cat >> arquivo.md`
// cujo texto dizia o verbo e a flag -- "Nunca rodar git reset --hard" tem `git` seguido de
// `reset` seguido de `--hard`, e nao e comando nenhum.
//
// `gitInvocations` acrescenta UMA pergunta: o token git esta em POSICAO DE COMANDO? Comeco
// de segmento, ou depois so de coisas que nao consomem a posicao -- atribuicao de ambiente
// (`VAR=x git ...`), um envelope (`sudo`, `env`, `time`, `xargs`, `find -exec`) ou as
// opcoes dele. Qualquer outra palavra antes derruba a posicao, e o que vem depois e MENCAO.
//
// Segmentacao mais larga que a de `gitSubcommands`, de proposito: `$(`, crase e chaves
// ABREM comando novo, entao `$(git reset --hard)` continua sendo invocacao -- sem isso a
// pergunta de posicao viraria escape.
//
// O que isto NAO promete: heredoc cujo CONTEUDO comeca por `git`. `cat > f <<FIM` seguido
// de uma linha `git reset --hard` e, token a token, indistinguivel do comando -- separar os
// dois exige parsear shell, e este hook nao parseia. Residual declarado, nao coberto.
const ABRE_COMANDO = /[\n;|&]+|\$\(|`|\{|\}|\(|\)/;
const ENVELOPES = new Set([
  "sudo",
  "doas",
  "env",
  "time",
  "nohup",
  "command",
  "exec",
  "xargs",
  "-exec",
  "-execdir",
  "then",
  "else",
  "do",
]);
const ATRIBUICAO = /^[A-Za-z_][A-Za-z0-9_]*=/;

function gitInvocations(cmd) {
  const out = [];
  for (const seg of normalizeTokens(cmd).split(ABRE_COMANDO)) {
    if (!seg) continue;
    const toks = seg.trim().split(/\s+/).filter(Boolean);
    let atCmd = true;
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i];
      if (atCmd && GIT_TOKEN.test(t)) {
        let j = i + 1;
        while (j < toks.length && toks[j].startsWith("-")) {
          if (VALUE_OPTS.has(toks[j])) j++;
          j++;
        }
        if (j < toks.length)
          out.push({ sub: toks[j].toLowerCase(), args: toks.slice(j + 1) });
        i = j;
        atCmd = false;
        continue;
      }
      if (ENVELOPES.has(t)) atCmd = true;
      else if (atCmd && (ATRIBUICAO.test(t) || t.startsWith("-"))) continue;
      else atCmd = false;
    }
  }
  return out;
}

// stash em posição de subcomando, exceto as formas read-only (`list`/`show`) — que são
// justamente como o subagent INSPECIONA e REPORTA a necessidade ao controller.
// O subcomando de stash é SEMPRE o primeiro argumento (git exige): procurar o primeiro
// token não-opção varre fundo demais e deixa passar `git stash -m list`, `git stash --
// list` e `git stash -u -- show`, que engavetam a árvore igual.
function subagentStash(cmd) {
  return gitSubcommands(cmd).some(({ sub, args }) => {
    if (sub !== "stash") return false;
    const first = (args[0] || "").toLowerCase();
    return first !== "list" && first !== "show";
  });
}

// subcomando ilegível: não dá para julgar, então não passa.
function subagentOpaque(cmd) {
  return gitSubcommands(cmd).some(({ sub }) => OPAQUE_SUB.test(sub));
}

// `git -c alias.z=stash z` — o subcomando real vira `z`. ANCORADO em `-c`/`--config-env`
// de propósito: sem a âncora, `git commit -m "doc: alias.z=stash"` (esta própria linha)
// bloquearia o subagent numa superfície permitida, e o escape one-shot não vale no tier.
// Casa no cmd CRU porque o valor do alias pode vir quoted (`-c alias.z="!git stash"`).
const ALIAS_TO_BLOCKED =
  /(?:\s-c\b|--config-env)\s+['"]?alias\.[\w.-]+\s*=\s*['"]?\s*!?\s*['"]?\s*(?:git\s+)?(?:stash|reset|restore|checkout|switch|merge|rebase|cherry-pick|push|worktree|clean)\b/i;
const subagentAlias = (cmd) => ALIAS_TO_BLOCKED.test(cmd);

// gravar o alias no config é a versão persistente do mesmo escape.
function subagentConfigAlias(cmd) {
  return gitSubcommands(cmd).some(
    ({ sub, args }) => sub === "config" && args.some((a) => /^alias\./i.test(a)),
  );
}

// `git restore <path>` descarta a árvore SEM reflog — é o sinônimo moderno exato de
// `git checkout -- <path>`, que já era bloqueado, e faltava nas duas listas. `--staged`
// sozinho mexe só no index (não destrutivo); `--worktree`, ou a ausência de modo, toca
// o arquivo em disco.
function restoreDiscardsWorktree(cmd) {
  return gitSubcommands(cmd).some(({ sub, args }) => {
    if (sub !== "restore") return false;
    const staged = args.includes("--staged") || args.includes("-S");
    const worktree = args.includes("--worktree") || args.includes("-W");
    return worktree || !staged;
  });
}

// A exceção fina de "branch -D com conteúdo preservado em main" (0.1.4, medida contra 526
// eventos reais e endurecida por review adversarial em 23/08) morreu em 26/08/2026: o
// ruling de Leo tornou `branch -D` incondicional na sessão main (ver BLOCKED acima), então
// provar preservação por tree deixou de ter chamador. O código (isForceDeleteArgs,
// branchForceDelete, branchContentIsInMain, branchDeleteContentPreserved, gitOut, o hash
// EMPTY_TREE) e a análise que o sustentava — inclusive o achado central de que casar por
// ASSUNTO de commit era fabricável e liberava 11 de 11 branches reais — ficam recuperáveis
// no histórico do git (`git log -p -- .claude/hooks/git-guard.js`), não repetidos aqui. A
// mesma lógica NUNCA cobria o tier subagent (recusa de cara se `isSubagent`) — essa camada
// segue exatamente como estava, ver `subagentBranchFlag` abaixo.

// `git worktree remove --force` mira a arvore de OUTRO: passa so quando o git prova que ela esta
// limpa ou que o diretorio sumiu. Sessao principal apenas; qualquer erro do verificador barra.
const { execFileSync: _efs } = require("child_process");

function gitProbe(args, cwd, timeout = 4000) {
  return _efs("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout,
    windowsHide: true,
  });
}

const ARVORE_DO_MOTOR = path.resolve(__dirname, "..", "..", "..", "..");

function raizDoProjeto() {
  return process.env.CLAUDE_PROJECT_DIR || ARVORE_DO_MOTOR;
}

function normPath(p) {
  return String(p)
    .replace(/\\/g, "/")
    .replace(/^"|"$/g, "")
    .replace(/^'|'$/g, "")
    .replace(/^\.\//, "")
    .replace(/\/+$/, "");
}

// O MESMO diretorio chega em tres grafias nesta maquina -- `/d/tmp/x` (MSYS, o que o tool
// Bash produz), `D:/tmp/x` (o que `git worktree list` devolve) e `D:\tmp\x`. Comparar sem
// canonicalizar faz o verificador dizer "nao e worktree registrada" para uma que e, e o
// bloqueio vira permanente por diferenca de grafia. Medido na primeira sonda deste patch.
// Token de REDIRECIONAMENTO nao e path. `2>&1`, `>saida.txt`, `&>log` sobrevivem ao filtro
// de `-` e entravam na lista de alvos: o verificador procurava uma worktree chamada `2>&1`,
// nao achava, e bloqueava. Efeito medido: o comando limpo passava e o MESMO comando com
// `2>&1 | tail -3` bloqueava -- a forma que qualquer um digita de verdade.
function isRedirect(tok) {
  return /^\d*[<>&]/.test(tok) || /[<>]/.test(tok);
}

function canonDir(p) {
  let v = normPath(p);
  const msys = v.match(/^\/([a-zA-Z])\/(.*)$/);
  if (msys) v = msys[1] + ":/" + msys[2];
  return v.toLowerCase().replace(/\/+$/, "");
}

// `worktree remove --force`: preservado quando a arvore alvo NAO tem mudanca pendente --
// o `--force` so e necessario por untracked/submodulo, e o que sai e um checkout.
// Diretorio ausente (registro orfao) tambem qualifica: nao ha conteudo para perder.
function worktreeRemoveClean(cmd, cwd) {
  const alvos = [];
  for (const { sub, args } of gitSubcommands(cmd)) {
    if (sub !== "worktree") continue;
    if (!args.includes("remove")) continue;
    const p = args.filter(
      (a) => !a.startsWith("-") && a !== "remove" && !isRedirect(a),
    );
    if (!p.length) return null;
    alvos.push(...p.map(normPath));
  }
  if (!alvos.length) return null;
  // Chave de comparacao (canonDir, lowercased) so serve p/ casar grafia entre `alvo`
  // (o que o comando digitou) e o que `git worktree list` devolve -- NUNCA p/ tocar
  // filesystem/git. Path real de cada worktree (case original) vem do proprio git:
  // e o unico que `fs.existsSync`/`git -C` podem confiar em FS case-sensitive (Linux
  // CI). Usar a chave minuscula ali fazia `existsSync` falhar toda vez que o path
  // tivesse maiuscula (mkdtemp gera; medido 5/5) -- "orfao" por engano, sempre
  // liberando o remove mesmo com arvore suja. Medido: 6 runs de CI vermelhas seguidas.
  let vivasPorChave;
  try {
    vivasPorChave = new Map(
      gitProbe(["worktree", "list", "--porcelain"], cwd)
        .split("\n")
        .filter((l) => l.startsWith("worktree "))
        .map((l) => l.slice(9))
        .map((p) => [canonDir(p), p]),
    );
  } catch {
    return null;
  }
  const motivos = [];
  for (const alvo of alvos) {
    const registrado = vivasPorChave.get(canonDir(alvo));
    if (registrado === undefined) return null; // nao e worktree registrada
    // registro orfao (diretorio sumiu) qualifica -- nao ha conteudo para perder. Mas
    // SO isso: `git -C` que falha por outro motivo (permissao, grafia, repo corrompido)
    // volta a bloquear. A primeira versao deste bloco tratava QUALQUER excecao como
    // "orfao" e liberava -- fail-OPEN, o defeito exato que este guard existe p/ nao ter.
    if (!fs.existsSync(registrado)) {
      motivos.push(alvo + " (diretorio ausente -- registro orfao)");
      continue;
    }
    let sujo;
    try {
      sujo = gitProbe(["-C", registrado, "status", "--porcelain"], cwd).trim();
    } catch {
      return null;
    }
    if (sujo) return null; // tem mudanca pendente: NAO e conteudo preservado
    motivos.push(alvo + " (arvore limpa)");
  }
  return motivos.length ? motivos.join(" . ") : null;
}

function raizDaArvore(cwd) {
  try {
    const r = gitProbe(["rev-parse", "--show-toplevel"], cwd).trim();
    return r ? path.resolve(r) : null;
  } catch {
    return null;
  }
}

// Tier subagent — bloqueia tudo que muda HEAD/branch/histórico ou engaveta a árvore.
// Superfície permitida ao subagent: add/commit + read-only. Regexes com \b para não
// falso-positivar em `--merges`/`--branches` (sufixo quebra o word boundary).
// Entradas com função recebem o comando CRU e fazem a própria normalização.
// verbo em POSIÇÃO DE SUBCOMANDO — o caminho que `stash` e `restore` já faziam, agora
// estendido às 9 regras que casavam o verbo em qualquer ponto do segmento. A forma frouxa
// (`/\bgit\b[^\n;|&]*\breset\b/`) negava NAVEGAÇÃO comum e rotulava o bloqueio com um verbo
// que o agente não digitou: `git log -- .claude/hooks/read-reuse-reset.js` saía como "git
// reset (qualquer forma)", e `git merge-base --is-ancestor` como "git merge" (o hífen fecha
// o word boundary). Medido em `.claude/state/git-guard.log` (391 linhas, 45 dias): 28 de 349
// bloqueios (8,0%) tinham subcomando read-only. Por que passa de ruído: falha FECHADO
// exatamente sobre os comandos de VERIFICAR estado, empurrando a concluir sem conferir
// (§Não Especular), e o contorno medido (glob `rese[t].mjs`) ensina a driblar o guard.
// Débitos AE-HNHF-GITGUARD-VERBO-EM-PATHSPEC (média) e AE-HN31-F1-LOW-8 (baixa).
// A superfície BLOQUEADA não muda: quem digita o verbo continua barrado (probes abaixo).
const subagentSub = (name) => (cmd) =>
  gitSubcommands(cmd).some(({ sub }) => sub === name);

// `-d/-D/-m/-M` em posição de ARGUMENTO de `git branch`, em QUALQUER grafia. As formas
// longas (`--delete`, `--move`, `--force`) e os clusters (`-fD`, `-Df`) estavam fora e
// registradas como débito por um fix anterior de falso-positivo — "alargar a lista dentro
// de um fix é mudança de escopo". Débito fechado em 23/08/2026: o review adversarial
// mostrou que essas mesmas grafias escapavam TAMBÉM da lista global, então o buraco não
// era de escopo do tier, era do reconhecedor.
// 05/11/2026 (VEGA-26 T35, D-VEGA26-30): a classe ganhou `f` — `git branch -f main abc` move o
// ref sem conferir e saía 0 no subagent. Era a G5s do `git-destructive-gaps-guard`, que a matriz
// da T33 fundiu aqui (S13) com as três formas (`-f`, `--force`, `-M`).
const subagentBranchFlag = (cmd) =>
  gitSubcommands(cmd).some(
    ({ sub, args }) =>
      sub === "branch" &&
      args.some(
        (a) =>
          /^-[a-zA-Z]*[dDmMf][a-zA-Z]*$/.test(a) ||
          /^--(delete|move|force)$/.test(a),
      ),
  );

const SUBAGENT_BLOCKED = [
  [
    subagentStash,
    "git stash (`stash list|show` read-only seguem liberados)",
  ],
  [subagentAlias, "git alias apontando para operação bloqueada"],
  [subagentConfigAlias, "git config de alias (escape persistente)"],
  [subagentOpaque, "subcomando git ilegível (substituição de comando)"],
  [subagentSub("reset"), "git reset (qualquer forma)"],
  [subagentSub("checkout"), "git checkout"],
  [subagentSub("switch"), "git switch"],
  [subagentSub("merge"), "git merge"],
  [subagentSub("rebase"), "git rebase"],
  [subagentSub("cherry-pick"), "git cherry-pick"],
  [subagentSub("push"), "git push"],
  [
    (cmd) => gitSubcommands(cmd).some(({ sub, args }) => sub === "worktree" && args[0] !== "list"),
    "git worktree (`worktree list` passa)",
  ],
  // G1s fundida do `git-destructive-gaps-guard` (VEGA-26 T35, D-VEGA26-30): o subagent não mexe
  // no índice nem na árvore compartilhada, nem `restore --staged`. A G9 do BLOCKED cobre só o
  // descarte da árvore, e na sessão `--staged` sozinho segue livre.
  [subagentSub("restore"), "git restore (qualquer forma)"],
  [subagentBranchFlag, "git branch -d/-D/-m/-f"],
];

// ESCRITA DE MODO E ALLOW PELO SUBAGENT (VEGA-26 T49, D-VEGA26-32). O modo de um guard e o
// `*-allow` que a sessao consome sao do operador. Conta so a escrita DIRETA num arquivo
// `*-mode`/`*-allow`: redirecao, comando que grava, move ou apaga, e a chamada de escrita de
// node/python. Ate 24/12/2026 a regra lia o shell inteiro e barrava o que nao provasse ser
// leitura: 495 recusas em 7 dias, em 331 subagentes, nenhuma escrita de estado entre elas.
// Residual aceito (agente confuso, nao adversario): nome montado por curinga, variavel ou pedacos.
const NOME_DE_ESTADO = "(?<![^\\s'\"`=/(+:>|])(?!-)[^\\s'\"`;|&<>()]*-(?:mode|allow)(?![\\w.*-])";
const GRAVA_ESTADO = new RegExp(
  [
    ">\\|?\\s*[\"']?" + NOME_DE_ESTADO,
    "(?:^|[\\s;|&(])(?:tee|cp|mv|rm|ln|touch|truncate|install|(?:Set|Add)-Content|Out-File|sed\\s+(?:-\\S+\\s+)*-i\\S*)\\s[^\\n;|&<>]*?" + NOME_DE_ESTADO,
    "(?:(?:write|append)File|rm|unlink|rename|copyFile)(?:Sync)?\\([^;\\n]*?" + NOME_DE_ESTADO,
    "Path\\([^;\\n]*?" + NOME_DE_ESTADO + "[\"'][^;\\n]*?\\.write_",
    "open\\([^;\\n]*?" + NOME_DE_ESTADO + "[\"'][^;\\n]*?,\\s*[\"'][wax]",
  ].join("|"),
  "i",
);
const escritaDeEstadoPeloSubagent = (cmd) => GRAVA_ESTADO.test(cmd);
const ARQUIVO_DE_ESTADO = /-(mode|allow)$/i;

// remove literais quoted — `git commit -m "remove git reset --hard do doc"` não dispara.
function stripQuoted(cmd) {
  return cmd.replace(/'[^']*'/g, "''").replace(/"(?:[^"\\]|\\.)*"/g, '""');
}

function readMode(cwd) {
  try {
    const p = path.join(cwd, ".claude", "state", "git-guard-mode");
    if (fs.existsSync(p)) {
      const s = fs.readFileSync(p, "utf8").trim().toLowerCase();
      if (s === "hard" || s === "soft" || s === "off") return s;
    }
  } catch {}
  return "hard";
}

// separado do consumo para que uma autorização VÁLIDA porém RECUSADA (tier subagent)
// ainda apareça no log — tentativa de auto-autorização é sinal, não silêncio.
function findAllow(cwd, cmd) {
  try {
    const p = path.join(cwd, ".claude", "state", "git-guard-allow");
    if (!fs.existsSync(p)) return null;
    // `#` é comentário (0.1.4). Sem isto o arquivo não consegue se documentar: TODA linha
    // não-vazia é candidata a substring de autorização, então um cabeçalho explicando o
    // formato seria ele próprio um padrão armado. Comentário nunca é consumido, então
    // também não vira resíduo — que é a doença medida deste arquivo (14 linhas, 0 consumidas).
    const line = fs
      .readFileSync(p, "utf8")
      .split("\n")
      .find((l) => {
        const t = l.trim();
        return t.length > 0 && !t.startsWith("#") && cmd.includes(t);
      });
    return line === undefined ? null : { p, line: line.trim() };
  } catch {
    return null;
  }
}

// mkdir é atômico em todo FS relevante — serve de mutex entre invocações concorrentes do
// hook. Sem isto, "uma linha = uma execução" é falso: duas invocações paralelas leem o
// mesmo arquivo e as duas saem com exit 0 (medido: 2 em 10 rodadas).
function withAllowLock(p, fn) {
  const lock = p + ".lock";
  const sleep = () => {
    try {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    } catch {}
  };
  for (let i = 0; i < 20; i++) {
    try {
      fs.mkdirSync(lock);
    } catch {
      // lock órfão (crash entre mkdir e rmdir) não pode travar o escape p/ sempre.
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > 5000) fs.rmdirSync(lock);
      } catch {}
      sleep();
      continue;
    }
    try {
      return fn();
    } finally {
      try {
        fs.rmdirSync(lock);
      } catch {}
    }
  }
  return false; // não conseguiu o lock → fail-closed (bloqueia)
}

// relê DENTRO do lock: quem achou a linha pode não ser quem a consome.
function consumeAllow(allow) {
  return withAllowLock(allow.p, () => {
    try {
      const lines = fs.readFileSync(allow.p, "utf8").split("\n");
      const idx = lines.findIndex((l) => l.trim() === allow.line);
      if (idx === -1) return false;
      lines.splice(idx, 1);
      fs.writeFileSync(allow.p, lines.join("\n"));
      return true;
    } catch {
      return false;
    }
  });
}

// APAGAR RAMO REMOTO PASSA na sessao, entao a linha de liberacao gravada para ele nunca chegava ao
// consumo la embaixo e ficava pendurada. Aqui ela se gasta quando o comando roda; recusa nenhuma
// muda. So a linha que fala do proprio push: a de outro comando da mesma chamada fica.
const isRemoteDelete = ({ sub, args }) =>
  sub === "push" &&
  (hasLong(args, "--delete") || hasShort(args, "d") || args.some((a) => /^\+?:./.test(a)));

// Linha generica (`git push`) pode ser de um push forcado: so se gasta a que fala em apagar.
const MENTIONS_REMOTE_DELETE = /(?:^|\s)(?:--delete\b|-[a-zA-Z]*d[a-zA-Z]*(?=\s|$)|["']?\+?:\S)/;

function burnRemoteDeleteAllow(root, cmd) {
  if (!root || !gitInvocations(cmd).some(isRemoteDelete)) return;
  const p = path.join(root, ".claude", "state", "git-guard-allow");
  let lines;
  try {
    if (!fs.existsSync(p)) return;
    lines = fs.readFileSync(p, "utf8").split("\n").map((l) => l.trim());
  } catch (e) {
    logEvent(root, { ts: new Date().toISOString(), action: "allow-read-failed", err: String(e), cmd });
    return;
  }
  const candidates = lines.filter(
    (l) => l && !l.startsWith("#") && cmd.includes(l) && MENTIONS_REMOTE_DELETE.test(l),
  );
  for (const part of normalizeTokens(cmd).split(ABRE_COMANDO)) {
    if (!gitInvocations(part).some(isRemoteDelete)) continue;
    const segment = part.trim();
    // `ciclo-A` tambem cabe em `ciclo-A-2`: vence a linha mais longa contida no push, e so na falta
    // dela a que contem o push (a que autorizou a chamada inteira).
    const longest = (test) =>
      candidates.filter((l) => test(normalizeTokens(l))).sort((a, b) => b.length - a.length)[0];
    const line = longest((l) => segment.includes(l)) ?? longest((l) => l.includes(segment));
    if (line === undefined) continue;
    candidates.splice(candidates.indexOf(line), 1);
    logEvent(root, {
      ts: new Date().toISOString(),
      action: consumeAllow({ p, line }) ? "allow-spent-remote-delete" : "allow-consume-failed",
      op: "git push --delete",
      tier: "global",
      line,
      cmd,
    });
  }
}

function logEvent(cwd, payload) {
  try {
    const dir = path.join(cwd, ".claude", "state");
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(
      path.join(dir, "git-guard.log"),
      JSON.stringify(payload) + "\n",
    );
  } catch (e) {
    // em mode=soft o log é a ÚNICA saída do guard: engolir a falha aqui deixa o guard
    // 100% inerte E 100% silencioso.
    try {
      process.stderr.write("git-guard: falha ao gravar log — " + String(e) + "\n");
    } catch {}
  }
}

// --- ESCRITA DE ARQUIVO PELO SUBAGENT (VEGA-20 T9, D8b do operador) ---
//
// O motor e o dono unico da trava de escrita de estado pelo subagent, nos dois caminhos (Bash,
// acima, e payload de escrita de
// arquivo, aqui). Subagent nao grava `*-mode` nem `*-allow`, em qualquer raiz, com o alvo
// resolvido por `realpath` (link e `..`). Payload de subagent sem nenhum campo de path, JSON
// ilegivel ou erro interno saem 2 (fail-closed). Sessao passa sempre. Sem modo e sem allow
// proprios: o guard que protege o modo nao pode ter modo.
const FERRAMENTAS_DE_ESCRITA = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
const SERENA_DE_ESCRITA =
  /^mcp__serena__(?:create_text_file|replace_content|replace_symbol_body|insert_after_symbol|insert_before_symbol|rename_symbol|safe_delete_symbol)$/;
const CAMPOS_DE_ALVO = ["file_path", "notebook_path", "path", "relative_path"];
const SUBAGENT_NO_TEXTO = /"agent_(id|type)"/;

function ehFerramentaDeEscrita(nome) {
  return FERRAMENTAS_DE_ESCRITA.has(nome) || SERENA_DE_ESCRITA.test(String(nome || ""));
}

// realpath do ancestral mais proximo que existe + o resto do caminho; o proprio arquivo, se
// existir (link para o state), tambem e resolvido.
function resolverAlvo(alvo, cwd) {
  const abs = path.resolve(cwd || process.cwd(), alvo);
  try {
    return fs.realpathSync(abs);
  } catch {}
  const resto = [];
  let dir = abs;
  for (let i = 0; i < 200; i++) {
    const pai = path.dirname(dir);
    resto.unshift(path.basename(dir));
    dir = pai;
    try {
      return path.join(fs.realpathSync(dir), ...resto);
    } catch {}
    if (pai === path.dirname(pai)) break;
  }
  return abs;
}

function alvoEhArquivoDeEstado(alvo, cwd) {
  return [path.basename(String(alvo)), path.basename(resolverAlvo(String(alvo), cwd))].some((n) =>
    ARQUIVO_DE_ESTADO.test(n),
  );
}

/** `null` = passa; string = motivo do bloqueio. Lanca so em erro interno (quem chama fecha). */
function escritaDeArquivoPeloSubagent(input) {
  const ti = (input && input.tool_input) || {};
  const alvos = CAMPOS_DE_ALVO.map((c) => ti[c]).filter((v) => typeof v === "string" && v.length > 0);
  if (!alvos.length) return "payload sem file_path/notebook_path/path/relative_path (o guard fecha).";
  const cwd = input.cwd || process.cwd();
  const hit = alvos.find((a) => alvoEhArquivoDeEstado(a, cwd));
  return hit ? "escrita em arquivo de modo/allow de guard: " + hit : null;
}

function bloquearEscritaDeArquivo(cwd, motivo, input) {
  logEvent(cwd, {
    ts: new Date().toISOString(),
    action: "blocked",
    op: "escrita de arquivo de modo/allow pelo subagent",
    tier: "subagent",
    tool: input && input.tool_name,
    agent_type: input && input.agent_type,
    motivo,
  });
  process.stderr.write(
    [
      "GIT-GUARD block — TIER SUBAGENT: " + motivo,
      "Arquivo de modo (`*-mode`) e de liberação (`*-allow`) de guard é da sessão principal:",
      "`off`/`soft` e o one-shot valem só para ela.",
      "NÃO tente alternativa nem workaround — PARE e retorne ao controller.",
    ].join("\n") + "\n",
  );
  process.exit(2);
}

// --- INDICE COMPARTILHADO (VEGA-20 T9, D8b do operador) ---
//
// A regra inteira do `shared-index-guard.js` passa ao motor: na ARVORE PRINCIPAL (`.git`
// diretorio) o indice e de N sessoes, e toda escrita de historico carrega pathspec explicito.
//   R1 `git add` varredor (`.`, `-A`/`-u` sem pathspec, `:/`, `*`)
//   R2 `git commit -a` / `-am`
//   R3 `git commit` bare com indice alheio (staged fora do OWNED da sessao)
//   R4 `git stash push` sem pathspec
// OWNED: todo `git add` escopado grava o pathspec na sessao (`.claude/state/session-index/<id>`),
// em qualquer tier e antes de qualquer saida que ainda tenha arvore resolvida. Worktree linkada
// (`.git` arquivo) e arvore indeterminada saem sem julgar, com log.
// Modo: no subagent `hard`, qualquer que seja o arquivo; na sessao, o PROPRIO mode-file
// `.claude/state/shared-index-guard-mode` (hoje `off`, ruling 2a de 21/10/2026; ausencia = `soft`),
// nunca o `git-guard-mode`. Allow: so `shared-index-guard-allow`, nunca `git-guard-allow`
// (double-CONSUME e o bug de fc51500c); no subagent a linha casada e QUEIMADA e o bloqueio segue.
// Fail-open, mas nunca mudo: erro do ramo loga e segue para o resto do motor.
// Corte declarado do porte: a linha de "estado de divida em jogo" da mensagem do guard antigo lia o
// cache do banco do harness por modulo do projeto; o motor nao importa script do projeto
// (D-VEGA26-15), e a mensagem daqui manda ao verbo em vez de inventar a contagem.
const SIG_MODO_PADRAO = "soft";
const SIG_PROFUNDIDADE = 40;
const SIG_OPCOES_DE_COMMIT_COM_VALOR = new Set([
  "-m",
  "--message",
  "-F",
  "--file",
  "-c",
  "--reedit-message",
  "-C",
  "--reuse-message",
  "-t",
  "--template",
  "--author",
  "--date",
  "--fixup",
  "--squash",
  "--cleanup",
  "-S",
  "--gpg-sign",
  "--trailer",
]);
const SIG_VARREDOR = new Set([".", "./", ":/", "*", ":/*", "..", "../"]);
const SIG_LITERAL = "\u0001";

function sigDirDoLog() {
  return process.env.SHARED_INDEX_GUARD_LOG_DIR || path.join(raizDoProjeto(), ".claude", "state");
}

function sigLog(root, payload) {
  try {
    const dir = sigDirDoLog();
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(
      path.join(dir, "shared-index-guard.log"),
      JSON.stringify({ ts: new Date().toISOString(), repo: root || process.cwd(), ...payload }) + "\n",
    );
    return true;
  } catch {
    return false;
  }
}

function sigModo(root) {
  try {
    const p = path.join(root, ".claude", "state", "shared-index-guard-mode");
    if (fs.existsSync(p)) {
      const s = fs.readFileSync(p, "utf8").trim().toLowerCase();
      if (s === "hard" || s === "soft" || s === "off") return s;
      sigLog(root, { action: "mode-file-invalid", value: s, using: SIG_MODO_PADRAO });
    }
  } catch (e) {
    sigLog(root, { action: "mode-read-error", err: String(e), using: SIG_MODO_PADRAO });
  }
  return SIG_MODO_PADRAO;
}

// Arvore principal = `.git` DIRETORIO; worktree linkada = `.git` ARQUIVO; `null` = indeterminado.
function sigArvore(inicio) {
  let dir;
  try {
    dir = path.resolve(inicio);
  } catch (e) {
    return { isMain: null, root: null, reason: "resolve-error:" + String(e) };
  }
  for (let i = 0; i < SIG_PROFUNDIDADE; i++) {
    try {
      const dotgit = path.join(dir, ".git");
      if (fs.existsSync(dotgit)) {
        const isDir = fs.statSync(dotgit).isDirectory();
        return { isMain: isDir, root: dir, reason: isDir ? "git-dir" : "gitfile" };
      }
    } catch (e) {
      return { isMain: null, root: null, reason: "stat-error:" + String(e) };
    }
    const pai = path.dirname(dir);
    if (pai === dir) return { isMain: null, root: null, reason: "no-repo" };
    dir = pai;
  }
  return { isMain: null, root: null, reason: "depth-cap" };
}

// Literal quoted vira UM token (nao some): apaga-lo fundiria `-m "x" a.md` com `-m msg`.
// Literal sem espaco mantem o conteudo: `git add "."` segue varredor.
function sigSemAspas(cmd) {
  const repl = (inner) => (inner === "" || /\s/.test(inner) ? SIG_LITERAL : inner);
  return cmd
    .replace(/'([^']*)'/g, (_m, g1) => repl(g1))
    .replace(/"((?:[^"\\]|\\.)*)"/g, (_m, g1) => repl(g1));
}

// grafia MSYS (`/d/sistoli`) no win32; fora dele `/d/x` e caminho absoluto legitimo.
function sigCanonSpec(spec) {
  const s = String(spec);
  if (process.platform !== "win32") return s;
  const v = s.replace(/\\/g, "/");
  const msys = /^\/([a-zA-Z])(?:\/(.*))?$/.exec(v);
  return msys ? msys[1] + ":/" + (msys[2] || "") : v;
}

// `~`, `$HOME` e variavel de valor literal da mesma chamada; atribuida duas vezes, fica como esta.
function expansor(texto) {
  const vars = new Map([["HOME", os.homedir()]]);
  const expandir = (t) =>
    t.replace(/\$(?:\{(\w+)\}|(\w+))/g, (m, a, b) => vars.get(a || b) ?? m).replace(/(^|\s)~(?=\/|\s|$)/g, "$1" + os.homedir());
  for (const [, nome, valor] of texto.matchAll(/(?:^|[\s;&|(])([A-Za-z_]\w*)=([^\s;&|()]*)/g))
    vars.set(nome, vars.has(nome) ? undefined : expandir(valor));
  return expandir;
}

// Todo descarte do comando roda numa worktree linkada? Segue o `cd` de cada trecho (e do
// subshell), o `git -C` e a variavel de valor literal da mesma chamada. Diretorio que nao se le
// daqui (`$(...)`, variavel de laco) conta como compartilhado, e a regra vale.
function descarteNaArvorePropria(cmd, cwd) {
  if (/--(?:git-dir|work-tree)(?:=|\s+[^\s;|&)-])|\bGIT_(?:DIR|WORK_TREE)=|\b(?:pushd|chdir|sl|(?:Set|Push)-Location)\b/i.test(cmd))
    return false;
  const texto = sigSemAspas(cmd);
  const expandir = expansor(texto);
  const pilha = [];
  let dir = cwd;
  const ir = (alvo) => {
    const t = expandir(alvo);
    return dir === null || /^-|[$`*?%{\u0001]/.test(t) ? null : path.resolve(dir, sigCanonSpec(t));
  };
  let descartes = 0;
  for (const trecho of texto.split(/([()]|[\n;|&]+)/)) {
    if (trecho === "(") pilha.push(dir);
    else if (trecho === ")") dir = pilha.length ? pilha.pop() : dir;
    const cd = /^\s*(?:(?:then|do|else|if|while|until|!|\{|command|builtin)\s+)*cd(?:\s+(\S+))?(?=\s|$)/.exec(trecho);
    if (cd) dir = ir(cd[1] || "~");
    if (!BLOCKED.some(([m, , descarte]) => descarte && m(trecho))) continue;
    descartes++;
    const c = /[\s/\\]git(?:\.exe)?\s(?:.*?\s)?-C\s+(\S+)/i.exec(" " + trecho);
    const onde = c ? ir(c[1]) : dir;
    if (onde === null || sigArvore(onde).isMain !== false) return false;
  }
  return descartes > 0;
}

// REPOSITORIO TEMPORARIO DO PROPRIO SUBAGENT (26/12/2026, hotfix vega-travas-com-prova). O reviewer
// que monta um repo em `mktemp -d` para reproduzir um caso era barrado em `checkout`, `reset` e
// `add .` nele: nada ali e de outra sessao. Passa so quando TODO git que o tier barraria roda, com
// certeza, numa pasta de `mktemp -d` (desta chamada, ou o `/tmp/tmp.XXXXXXXXXX` de uma anterior).
// Na duvida a regra vale: `cd` que pode falhar mantem a pasta anterior como possivel; heredoc,
// laco, funcao, `eval`, `sh -c`, `xargs` e link nao se leem daqui. Fora da lista, `push` (o remoto
// do clone e o de verdade), `worktree` (mexe no repo de origem), alias e subcomando ilegivel.
// Modelo sem `-t` nem `/tmp/` nasce na pasta corrente, dentro da arvore: nao e temporario.
const MKTEMP = /\$\(\s*mktemp\s+-d(?:\s+(?:-t\s+|\/tmp\/)[\w.-]*X{3,}[\w.-]*)?\s*\)/g;
// O `.git` de uma worktree e um arquivo que aponta para o repositorio de verdade: copiar a arvore para
// o temporario leva o apontador junto, e o git de la mexe aqui. Idem `core.worktree` e afins.
const LEVA_O_REPO =
  /\b(?:rsync|mv|tar|cpio|install|unzip)\b|\bcp\b[^;|&\n]*\s(?:-\w*[aRrd]\w*|--(?:recursive|archive)\b)|(?:^|[\s\/"'=])\.(?:git(?![\w.-])|\w*[*?[])|\bdotglob\b|\bgitdir\b|core\.worktree|--separate-git-dir|\bTMPDIR\b/;
// Variavel que pode ficar vazia ou trocar de valor fora da leitura do `expansor`.
const VARIAVEL_INCERTA = /\b(?:unset|read|declare|typeset|local|mapfile|readarray)\b|\w\+=|\bprintf\s+-v\b/;
const TEMP_DA_CHAMADA = "/tmp/.mktemp-da-chamada-";
const TEMP_DA_CHAMADA_EXATO = /^\/tmp\/\.mktemp-da-chamada-\d+$/;
const TEMP_ANTERIOR = /^\/tmp\/tmp\.[A-Za-z0-9]{10}(?=\/|$)/;
const LIVRE_NO_TEMPORARIO = new Set([
  "reset",
  "checkout",
  "switch",
  "merge",
  "rebase",
  "cherry-pick",
  "restore",
  "stash",
  "branch",
  "clean",
  "add",
  "commit",
  "rm",
]);
const MEXE_NO_INDICE = new Set(["add", "commit", "rm", "mv"]);
const SO_ATRIBUI = /^\s*(?:export\s+)?(?:[A-Za-z_]\w*=\S*\s*)+$/;
const NUNCA_FALHA = /^\s*(?:(?:export\s+)?[A-Za-z_]\w*=\S*\s*)+$|^\s*(?:echo|printf|:)(?:\s|$)|^\s*$/;

function ehTemporario(dir) {
  if (dir.startsWith(TEMP_DA_CHAMADA)) return true;
  const base = TEMP_ANTERIOR.exec(dir);
  if (!base) return false;
  try {
    if (fs.realpathSync(dir) !== dir) return false;
  } catch {
    return false;
  }
  const arvore = sigArvore(dir);
  return arvore.isMain !== false && (arvore.root === null || arvore.root.startsWith(base[0]));
}

function soNoRepositorioTemporario(cmd, cwd) {
  if (process.platform === "win32" || !/mktemp|\/tmp\/tmp\./.test(cmd)) return false;
  if (/<<|\beval\b|\bxargs\b|\bln\b|\b(?:ba|da|z)?sh\s+(?:-\S+\s+)*-\w*c\b|--(?:git-dir|work-tree)\b|\bGIT_(?:DIR|WORK_TREE|INDEX_FILE)=|\b(?:pushd|popd|chdir)\b/.test(cmd))
    return false;
  if (LEVA_O_REPO.test(cmd) || VARIAVEL_INCERTA.test(cmd)) return false;
  if (process.env.TMPDIR && !/^\/(?:var\/)?tmp(?:\/|$)/.test(process.env.TMPDIR)) return false;
  let n = 0;
  const texto = sigSemAspas(cmd.replace(MKTEMP, () => TEMP_DA_CHAMADA + n++))
    .replace(/(^|[\s;])#[^\n]*/g, "$1")
    .replace(/\d*>&\d*|&>/g, " > ");
  if (/(?:^|[\n;|&(])\s*(?:if|then|else|for|while|until|do|case|function|\{|\})(?=\s|$)|\w\s*\(\s*\)/.test(texto)) return false;
  const expandir = expansor(texto);
  const pilha = [];
  let dirs = new Set([path.resolve(cwd)]);
  let seFalhar = new Set();
  let operacoes = 0;
  const partes = texto.split(/(&&|\|\||[;\n|&()])/);
  for (let i = 0; i < partes.length; i += 2) {
    const sep = i ? partes[i - 1] : ";";
    const depois = partes[i + 1] || ";";
    const trecho = partes[i];
    if (sep === "(") {
      // `$(...)` e subshell herdam a pasta, e o `cd` de dentro nao sai
      pilha.push([dirs, seFalhar]);
      dirs = new Set(dirs);
      seFalhar = new Set();
    } else if (sep === ")") {
      if (!pilha.length) return false;
      [dirs, seFalhar] = pilha.pop();
      for (const d of dirs) seFalhar.add(d);
    } else if (sep !== "&&") {
      dirs = new Set([...dirs, ...seFalhar]);
      seFalhar = new Set();
    }
    // Atribuicao: sozinha no trecho, fora de subshell, pipe e `||`, e antes do primeiro uso.
    for (const [, nome] of trecho.matchAll(/(?:^|\s)([A-Za-z_]\w*)=/g)) {
      if (!SO_ATRIBUI.test(trecho)) continue;
      const usada = new RegExp("\\$\\{?" + nome + "\\b").test(partes.slice(0, i + 1).join(""));
      if (pilha.length || usada || /^(?:&&|\|\|?|&)$/.test(sep) || /^(?:\||&)$/.test(depois)) return false;
    }
    const cd = /^\s*(?:builtin\s+)?cd(?:\s+([^\s>]+))?\s*(?:>\s*\S+\s*)?$/.exec(trecho);
    if (/(?:^|\s)cd(?=\s|$)/.test(trecho) && !cd) return false;
    if (cd) {
      if (/^(?:\|\|?|&)$/.test(sep) || /^(?:\||&)$/.test(depois)) return false;
      const alvo = expandir(cd[1] || "~");
      if (/^-|[$`*?%{\u0001]/.test(alvo)) return false;
      const novos = new Set();
      for (const d of dirs) {
        const novo = path.resolve(d, alvo);
        novos.add(novo);
        if (!TEMP_DA_CHAMADA_EXATO.test(novo) && !fs.existsSync(novo)) seFalhar.add(d);
      }
      dirs = novos;
      continue;
    }
    const barrado = [...SUBAGENT_BLOCKED, ...BLOCKED].some(([m]) => (typeof m === "function" ? m(trecho) : m.test(stripQuoted(trecho))));
    if (barrado || sigAnalisar(trecho).hit) {
      const subs = gitSubcommands(trecho);
      if (!subs.length || subs.some(({ sub }) => !LIVRE_NO_TEMPORARIO.has(sub))) return false;
      operacoes++;
      const comC = [...trecho.matchAll(/\s-C\s+(\S+)/g)];
      if (comC.length > 1) return false;
      const alvo = comC.length ? expandir(comC[0][1]) : ".";
      if (/[$`*?%{\u0001]/.test(alvo)) return false;
      if (![...dirs].every((d) => ehTemporario(path.resolve(d, alvo)))) return false;
    } else if (gitSubcommands(trecho).some(({ sub }) => MEXE_NO_INDICE.has(sub))) {
      // nao e barrado, mas fora do temporario passa pela conta de posse do indice compartilhado
      const alvo = expandir((/\s-C\s+(\S+)/.exec(trecho) || [])[1] || ".");
      if (![...dirs].every((d) => ehTemporario(path.resolve(d, alvo)))) return false;
    }
    if (!NUNCA_FALHA.test(trecho)) for (const d of dirs) seFalhar.add(d);
  }
  return operacoes > 0;
}

const sigDecodeTarget = (t) =>
  t.replace(/[\uE000-\uE07F]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xe000));

// ultimo redirecionador explicito vence (`git -C` > `cd`), senao cwd.
function sigDirEfetivo(scan, cwd) {
  let dir = cwd;
  const re = /(?:^|[;|&]\s*)cd\s+([^\s;|&]+)|\bgit\b[^\n;|&]*?\s-C\s+([^\s;|&]+)/g;
  let m;
  while ((m = re.exec(scan)) !== null) {
    const alvo = m[1] || m[2];
    if (alvo && alvo !== "-") {
      try {
        dir = path.resolve(cwd, sigCanonSpec(sigDecodeTarget(alvo.replace(/^["']|["']$/g, ""))));
      } catch {}
    }
  }
  return dir;
}

// Alvo citado de `cd`/`git -C` lido por inteiro: `sigSemAspas` apaga o literal com espaco, e
// `git -C "<arvore com espaco>" add .` ficava no cwd. O espaco viaja numa faixa privada do Unicode
// ate o `path.resolve`. Leitura A MAIS (par de `quotedTargetDir`, em `.claude/hooks/lib/shell-path.js`).
// A janela de 4096 e o PATH_MAX do Linux: comando longo com muitas aspas nao vira custo quadratico.
const SIG_REDIRECT_TARGET = /(?:^|[\s;|&])(?:cd|-C)\s+[^\s;|&"']*$/;
function sigQuotedTargetDir(cmd, cwd) {
  const repl = (_m, single, double, offset, whole) => {
    const inner = single ?? double;
    if (inner !== "" && SIG_REDIRECT_TARGET.test(whole.slice(Math.max(0, offset - 4096), offset)))
      return inner.replace(/[ \t\r\n;|&]/g, (c) => String.fromCharCode(0xe000 + c.charCodeAt(0)));
    return inner === "" || /\s/.test(inner) ? SIG_LITERAL : inner;
  };
  // Uma passada so: apostrofo dentro de aspas duplas (`"don't"`) nao abre literal.
  const text = cmd.replace(/'([^']*)'|"((?:[^"\\]|\\.)*)"/g, repl);
  return sigDirEfetivo(text, cwd);
}

const sigTokens = (resto) => (resto || "").trim().split(/\s+/).filter(Boolean);
const sigNaoExpandido = (t) => /[$`]/.test(String(t || ""));

function sigDepoisDoShell(brutos, resto) {
  if (/\$\(|`/.test(String(resto || ""))) return { paths: [], unexpanded: ["$(…)"] };
  return { paths: brutos.filter((p) => !sigNaoExpandido(p)), unexpanded: brutos.filter(sigNaoExpandido) };
}

function sigSeparar(tokens, comValor) {
  const flags = [];
  const paths = [];
  let fim = false;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (fim) {
      paths.push(t);
      continue;
    }
    if (t === "--") {
      fim = true;
      continue;
    }
    if (t.startsWith("-")) {
      flags.push(t);
      const base = t.includes("=") ? t.slice(0, t.indexOf("=")) : t;
      if (comValor && comValor.has(base) && !t.includes("=")) i++;
      continue;
    }
    paths.push(t);
  }
  return { flags, paths };
}

function sigSegmento(seg) {
  const m = /\bgit\b[^\n;|&]*?\b(add|commit|stash)(?![-\w])([^\n]*)$/.exec(seg);
  if (!m) return null;
  const verbo = m[1];
  const resto = m[2] || "";
  const tokens = sigTokens(resto);

  if (verbo === "add") {
    const { flags, paths: brutos } = sigSeparar(tokens, null);
    const { paths, unexpanded } = sigDepoisDoShell(brutos, resto);
    const interativo = flags.some((f) => /^(-i|-p|--interactive|--patch)$/.test(f));
    const varredor = paths.find((p) => SIG_VARREDOR.has(p));
    if (paths.length === 0 || varredor) {
      return {
        rule: "R1",
        op: "git add " + (varredor || flags.join(" ") || "").trim(),
        detail: varredor
          ? "pathspec varredor `" + varredor + "`"
          : unexpanded.length
            ? "só argumento não-expandido (`" + unexpanded[0] + "`) — se vier vazio, estagia tudo"
            : interativo
              ? "modo interativo sem pathspec"
              : "sem pathspec — estagia tudo que casar",
      };
    }
    return { rule: "OWN", op: "git add", paths };
  }

  if (verbo === "commit") {
    const { flags, paths: brutos } = sigSeparar(tokens, SIG_OPCOES_DE_COMMIT_COM_VALOR);
    const { paths, unexpanded } = sigDepoisDoShell(brutos, resto);
    const todos = flags.find((f) => f === "--all" || /^-[a-z]*a[a-z]*$/.test(f));
    if (todos)
      return {
        rule: "R2",
        op: "git commit " + todos,
        detail: "ignora o índice e commita TODO arquivo tracked modificado",
      };
    if (paths.length > 0) return null;
    return {
      rule: "R3",
      op: "git commit",
      detail: unexpanded.length
        ? "pathspec só em argumento não-expandido (`" + unexpanded[0] + "`) — vazio ⇒ commit bare do índice inteiro"
        : "commit bare (usa o índice inteiro)",
    };
  }

  const sub = tokens.find((t) => !t.startsWith("-"));
  if (sub && !/^(push|save)$/.test(sub)) return null;
  const { paths: brutos } = sigSeparar(tokens.filter((t) => t !== "push" && t !== "save"), null);
  const { paths, unexpanded } = sigDepoisDoShell(brutos, resto);
  if (paths.length > 0) return null;
  return {
    rule: "R4",
    op: "git stash" + (sub ? " " + sub : ""),
    detail: unexpanded.length
      ? "pathspec só em argumento não-expandido (`" + unexpanded[0] + "`) — vazio ⇒ leva o WIP de TODAS as janelas"
      : "sem pathspec — leva o WIP de TODAS as janelas junto",
  };
}

function sigAnalisar(scan) {
  const owned = [];
  for (const seg of scan.split(/[;|&\n]+/)) {
    const hit = sigSegmento(seg);
    if (!hit) continue;
    if (hit.rule === "OWN") {
      owned.push(...hit.paths);
      continue;
    }
    return { hit, owned };
  }
  return { hit: null, owned };
}

function sigRelativo(spec, base, root) {
  try {
    if (!spec || spec.includes(SIG_LITERAL)) return null;
    if (/^:/.test(spec) || /[*?[\]]/.test(spec)) return null;
    const rel = path.relative(root, path.resolve(base, spec.replace(/^["']|["']$/g, "")));
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
    return rel.split(path.sep).join("/").replace(/\/+$/, "");
  } catch {
    return null;
  }
}

const sigCoberto = (staged, lista) => lista.some((o) => staged === o || staged.startsWith(o + "/"));

function sigArquivoDoDono(root, sessao) {
  const safe = String(sessao || "").replace(/[^A-Za-z0-9._-]/g, "");
  if (!safe || safe === "." || safe === "..") return null;
  return path.join(root, ".claude", "state", "session-index", safe);
}

function sigLerDono(root, sessao) {
  const p = sigArquivoDoDono(root, sessao);
  if (!p) return null;
  try {
    if (!fs.existsSync(p)) return null;
    const linhas = fs.readFileSync(p, "utf8").split("\n").map((l) => l.trim()).filter(Boolean);
    return linhas.length ? linhas : null;
  } catch (e) {
    sigLog(root, { action: "owned-read-error", err: String(e), file: p });
    return null;
  }
}

function sigGravarDono(root, sessao, entradas) {
  const p = sigArquivoDoDono(root, sessao);
  if (!p || !entradas.length) return;
  try {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.appendFileSync(p, entradas.join("\n") + "\n");
  } catch (e) {
    sigLog(root, { action: "owned-write-error", err: String(e) });
  }
}

function sigStaged(root) {
  return execFileSync("git", ["-C", root, "diff", "--cached", "--name-only", "-z"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  })
    .split("\0")
    .filter(Boolean);
}

// Escrita atomica (tmp+rename). Arquivo PROPRIO: nunca o `git-guard-allow`.
function sigConsumirAllow(root, cmd) {
  const p = path.join(root, ".claude", "state", "shared-index-guard-allow");
  try {
    if (!fs.existsSync(p)) return false;
    const linhas = fs.readFileSync(p, "utf8").split("\n");
    const idx = linhas.findIndex((l) => l.trim().length > 0 && cmd.includes(l.trim()));
    if (idx === -1) return false;
    linhas.splice(idx, 1);
    const tmp = p + ".tmp" + process.pid;
    fs.writeFileSync(tmp, linhas.join("\n"));
    fs.renameSync(tmp, p);
    return true;
  } catch (e) {
    sigLog(root, { action: "allow-consume-error", err: String(e), cmd });
    return false;
  }
}

function sigMensagem(hit, root, alheio) {
  const conserto =
    hit.rule === "R3"
      ? [
          "Arquivos no índice que NÃO são desta sessão:",
          ...alheio.slice(0, 12).map((f) => "  • " + f),
          alheio.length > 12 ? "  … +" + (alheio.length - 12) : null,
          ...(alheio.some((s) => String(s).startsWith(".agents/archive/estado/"))
            ? ["  ⚠ o índice alheio toca .agents/archive/estado/ — o estado vive no banco, não nesse arquivo"]
            : []),
          "",
          "Faça assim:",
          "  • commit escopado (ignora o índice alheio, é a forma correta):",
          "      git commit -m '<msg>' -- <seus paths>",
          "  • ou tire o alheio do índice (não descarta o trabalho dele):",
          "      git restore --staged -- <path alheio>",
        ].filter((l) => l !== null)
      : [
          "Faça assim:",
          "  • estagie só os seus:   git add -- <path>...",
          "  • commit escopado:      git commit -m '<msg>' -- <path>...",
          "  • guardar WIP próprio:  git stash push -- <path>...",
        ];
  return [
    "GIT-GUARD block (índice compartilhado) — na árvore compartilhada o índice não é seu:",
    "  operação: " + hit.op,
    "  motivo:   " + (hit.detail || ""),
    "  árvore:   " + root,
    "",
    "Várias sessões dividem esta árvore E o mesmo índice. Estagiar/commitar sem escopo",
    "arrasta o trabalho em voo das outras sessões para dentro do seu commit.",
    "",
    ...conserto,
    "",
    "Subagent: NÃO contorne — pare e reporte ao controller.",
    "Autorização do operador (one-shot):",
    "  echo '<substring do comando>' >> .claude/state/shared-index-guard-allow",
  ].join("\n");
}

/**
 * Julga o indice compartilhado. Devolve `{ bloqueia: true, msg }` ou `null` (segue para o resto
 * do motor). Efeitos: grava OWNED, log, consome/queima allow, aviso `soft` no stderr. Erro
 * interno loga e devolve `null` (fail-open, como o guard de origem).
 */
function indiceCompartilhado(input, cmd, isSubagent) {
  let raizDoLog = null;
  try {
    const cwd = input.cwd || process.cwd();
    const scan = sigSemAspas(cmd);
    const { hit, owned } = sigAnalisar(scan);
    // basta uma leitura cair na principal para a regra valer
    const dirs = [sigDirEfetivo(scan, cwd), sigQuotedTargetDir(cmd, cwd)];
    const dir = dirs.find((d) => sigArvore(d).isMain === true) ?? dirs[0];
    const arvore = sigArvore(dir);
    raizDoLog = arvore.root || cwd;
    const modo = isSubagent ? "hard" : sigModo(raizDoLog);
    if (modo === "off") return null;

    if (owned.length && arvore.root) {
      const norm = owned.map((p) => sigRelativo(p, dir, arvore.root)).filter(Boolean);
      if (norm.length) sigGravarDono(arvore.root, input.session_id, norm);
      if (norm.length !== owned.length)
        sigLog(arvore.root, {
          action: "owned-partial",
          reason: "pathspec não normalizável (glob/magic)",
          raw: owned,
          cmd,
        });
    }

    if (arvore.isMain !== true) {
      if (hit)
        sigLog(raizDoLog, {
          action: arvore.isMain === false ? "skipped-worktree" : "skipped-undetermined",
          reason: arvore.reason,
          dir,
          rule: hit.rule,
          op: hit.op,
          cmd,
        });
      return null;
    }
    if (!hit) return null;

    let alheio = [];
    if (hit.rule === "R3") {
      const dono = sigLerDono(arvore.root, input.session_id);
      if (!dono) {
        sigLog(arvore.root, {
          action: "skipped-no-ownership",
          reason: "sessão sem OWNED gravado (estagiou por fora do tool?) — fail-open",
          op: hit.op,
          cmd,
        });
        return null;
      }
      if (dono.includes("*")) {
        sigLog(arvore.root, { action: "skipped-unresolvable", op: hit.op, cmd });
        return null;
      }
      let staged;
      try {
        staged = sigStaged(arvore.root);
      } catch (e) {
        sigLog(arvore.root, { action: "skipped-git-error", err: String(e), op: hit.op, cmd });
        return null;
      }
      alheio = staged.filter((s) => !sigCoberto(s, dono));
      if (!alheio.length) return null;
    }

    let nota = null;
    if (isSubagent) {
      if (sigConsumirAllow(arvore.root, cmd)) nota = "allow-burned-subagent";
    } else if (sigConsumirAllow(arvore.root, cmd)) {
      sigLog(arvore.root, { action: "allowed-one-shot", rule: hit.rule, op: hit.op, cmd });
      return null;
    }

    const gravou = sigLog(arvore.root, {
      action: modo === "hard" ? "blocked" : "logged",
      rule: hit.rule,
      op: hit.op,
      foreign: alheio,
      agent_type: input.agent_type,
      ...(nota ? { allow: nota } : {}),
      cmd,
    });
    if (modo === "soft") {
      process.stderr.write(
        "SHARED-INDEX [soft] " +
          hit.rule +
          " " +
          hit.op +
          (alheio.length ? " — índice alheio: " + alheio.join(", ") : "") +
          (gravou ? "" : " (falha ao gravar o log)") +
          "\n",
      );
      return null;
    }
    let msg = sigMensagem(hit, arvore.root, alheio);
    if (nota)
      msg +=
        "\n\nAVISO: havia uma linha de autorização casando este comando — foi QUEIMADA e o\n" +
        "comando segue bloqueado. Autorização é consumida pela sessão principal.";
    return { bloqueia: true, msg };
  } catch (e) {
    sigLog(raizDoLog || process.cwd(), {
      action: "unexpected-error",
      err: String(e),
      stack: e && e.stack ? String(e.stack).split("\n").slice(0, 3) : undefined,
    });
    return null;
  }
}

let raw = "";
// sem encoding explícito um chunk pode partir um caractere UTF-8 no meio: o comando
// chega corrompido e tanto o scan quanto o log passam a mentir.
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => (raw += c));
process.stdin.on("error", () => {
  // sem payload nao ha como saber o tier: fecha so se o pedaco lido ja disser subagent
  process.exit(SUBAGENT_NO_TEXTO.test(raw) ? 2 : 0);
});
process.stdin.on("end", () => {
  let input;
  try {
    input = JSON.parse(raw || "{}");
  } catch {
    // payload ilegivel de subagent fecha (o caminho que libera e a escrita); o fallback aberto
    // vale so para a sessao
    if (SUBAGENT_NO_TEXTO.test(raw)) {
      try {
        process.stderr.write("git-guard: payload ilegível de subagent — o guard fecha.\n");
      } catch {}
      process.exit(2);
    }
    try {
      process.stderr.write(
        "git-guard: stdin ilegível — comando liberado por fallback.\n",
      );
    } catch {}
    process.exit(0);
  }
  // ESCRITA DE ARQUIVO (T9, D8b): ANTES do retorno de `tool_name` fora de Bash/PowerShell, senao a
  // entrada no matcher de escrita e no-op calado. Erro fecha para o subagent.
  let ehEscrita = false;
  try {
    ehEscrita = Boolean(input) && ehFerramentaDeEscrita(input.tool_name);
  } catch {
    if (SUBAGENT_NO_TEXTO.test(raw)) process.exit(2);
  }
  if (ehEscrita) {
    let subagentDeEscrita = false;
    try {
      subagentDeEscrita = Boolean(input.agent_id || input.agent_type);
      if (!subagentDeEscrita) process.exit(0);
      const motivo = escritaDeArquivoPeloSubagent(input);
      if (motivo) bloquearEscritaDeArquivo(input.cwd || process.cwd(), motivo, input);
      process.exit(0);
    } catch (e) {
      if (subagentDeEscrita || SUBAGENT_NO_TEXTO.test(raw)) {
        try {
          process.stderr.write(
            "GIT-GUARD block — TIER SUBAGENT: erro interno do guard de escrita (fecha para subagent): " +
              String(e) +
              "\n",
          );
        } catch {}
        process.exit(2);
      }
      try {
        logEvent(input.cwd || process.cwd(), {
          ts: new Date().toISOString(),
          action: "guard-error",
          op: "escrita de arquivo",
          err: String((e && e.stack) || e),
        });
      } catch {}
      process.exit(0);
    }
  }
  try {
    if (input.tool_name !== "Bash" && input.tool_name !== "PowerShell")
      process.exit(0);
    const cmd = (input.tool_input && input.tool_input.command) || "";
    if (typeof cmd !== "string") process.exit(0);

    const isSubagent = Boolean(input.agent_id || input.agent_type);
    // ANTES do early-exit sem `git` (T49): `echo off > .claude/state/x-mode` nao tem `git`.
    if (isSubagent && escritaDeEstadoPeloSubagent(cmd)) {
      logEvent(input.cwd || process.cwd(), {
        ts: new Date().toISOString(),
        action: "blocked",
        op: "escrita de modo/allow pelo subagent",
        tier: "subagent",
        agent_type: input.agent_type,
        cmd,
      });
      process.stderr.write(
        "GIT-GUARD block — TIER SUBAGENT: o comando grava arquivo de modo ou de liberação de guard\n" +
          "(`*-mode`, `*-allow`), que são da sessão principal. Tire essa escrita e siga a tarefa;\n" +
          "ler esses arquivos e rodar qualquer outro script passa.\n",
      );
      process.exit(2);
    }
    if (!cmd.includes("git")) process.exit(0);

    // repositorio de `mktemp -d` que o proprio subagent montou: nao ha trabalho de ninguem ali
    if (isSubagent && soNoRepositorioTemporario(cmd, input.cwd || process.cwd())) {
      logEvent(input.cwd || process.cwd(), {
        ts: new Date().toISOString(),
        action: "auto-allowed-repo-temporario",
        tier: "subagent",
        agent_type: input.agent_type,
        cmd,
      });
      process.exit(0);
    }

    // INDICE COMPARTILHADO (T9, D8b): modo e allow proprios, julgado antes do modo do git-guard
    // (o `off` deste nao desliga aquele, nem o contrario).
    const indice = indiceCompartilhado(input, cmd, isSubagent);
    if (indice && indice.bloqueia) {
      process.stderr.write(indice.msg + "\n");
      process.exit(2);
    }

    const cwdDoComando = input.cwd || process.cwd();
    // modo, one-shot e log saem da MESMA raiz (T34). Sem raiz: modo hard e sem one-shot; o
    // log, sem lugar melhor, vai para o cwd, como antes.
    const raiz = raizDaArvore(cwdDoComando);
    const cwd = raiz || cwdDoComando;
    // `off` e `soft` sao da sessao (T49): no subagent o modo vale `hard`, qualquer que seja o arquivo.
    const mode = isSubagent ? "hard" : raiz ? readMode(raiz) : "hard";
    if (mode === "off") process.exit(0);

    const scan = stripQuoted(cmd);
    // regex casa no scan (quoted removido); função recebe o comando cru e normaliza sozinha.
    const match = ([m]) => (typeof m === "function" ? m(cmd) : m.test(scan));
    let hit = null;
    let tier = "global";
    if (isSubagent) {
      // subagent-first: superset mais restritivo vence — log/mensagem com tier correto.
      hit = SUBAGENT_BLOCKED.find(match);
      if (hit) tier = "subagent";
      else hit = BLOCKED.find(match);
    } else {
      const naPropria = descarteNaArvorePropria(cmd, cwdDoComando);
      hit = BLOCKED.find((regra) => !(naPropria && regra[2]) && match(regra));
    }
    if (!hit) {
      if (!isSubagent) burnRemoteDeleteAllow(raiz, cmd);
      process.exit(0);
    }

    // antes do one-shot, para nao queimar uma linha de allow num comando que passaria sozinho
    if (!isSubagent && hit[1].startsWith("git worktree remove")) {
      let motivo = null;
      try {
        const texto = sigSemAspas(cmd);
        motivo = worktreeRemoveClean(expansor(texto)(texto), cwdDoComando);
      } catch {}
      if (motivo) {
        logEvent(cwd, {
          ts: new Date().toISOString(),
          action: "auto-allowed-content-preserved",
          op: hit[1],
          tier,
          motivo,
          cmd,
        });
        burnRemoteDeleteAllow(raiz, cmd);
        process.exit(0);
      }
    }

    // escape one-shot é da SESSÃO MAIN. Subagent tem Bash: se pudesse consumir a linha,
    // escreveria a própria autorização e o tier viraria decoração.
    // A linha casada é QUEIMADA mesmo quando recusada: deixá-la viva armaria uma
    // autorização que a sessão main consumiria depois, sem quem a escreveu saber.
    let allowNote;
    const allow = raiz ? findAllow(raiz, cmd) : null;
    if (allow) {
      const burned = consumeAllow(allow);
      if (!burned) allowNote = "allow-consume-failed";
      else if (isSubagent) allowNote = "allow-burned-subagent";
      else {
        logEvent(cwd, {
          ts: new Date().toISOString(),
          action: "allowed-one-shot",
          op: hit[1],
          tier,
          cmd,
        });
        // a mesma chamada pode apagar ramo remoto com a linha dele, alem da que acabou de se gastar
        if (!MENTIONS_REMOTE_DELETE.test(allow.line)) burnRemoteDeleteAllow(raiz, cmd);
        process.exit(0);
      }
    }

    logEvent(cwd, {
      ts: new Date().toISOString(),
      action: mode === "hard" ? "blocked" : "logged",
      op: hit[1],
      tier,
      agent_type: input.agent_type,
      allow: allowNote,
      cmd,
    });
    if (mode === "soft") process.exit(0);

    const msg =
      tier === "subagent"
        ? [
            "GIT-GUARD block — TIER SUBAGENT (contexto subagent detectado):",
            "  operação: " + hit[1],
            "",
            "Subagents não mudam HEAD/branch/histórico nem engavetam a árvore de trabalho",
            "(o working tree pode ser do controller, não seu).",
            "Superfície permitida: git add/commit + read-only (log/show/diff/status, stash list|show).",
            "O escape one-shot NÃO vale aqui — autorização é da sessão principal.",
            "NÃO tente alternativa nem workaround — PARE e retorne ao controller",
            "relatando a necessidade como BLOCKED (o controller executa se couber).",
          ]
        : [
            "GIT-GUARD block (camada ENFORCED para comandos git destrutivos):",
            "  operação: " + hit[1],
            "",
            "Comandos git destrutivos exigem autorização explícita do humano.",
            "Subagents: NUNCA executar — retorne ao controller relatando a necessidade.",
            ...(raiz
              ? [
                  "Autorização one-shot, em DOIS comandos separados — primeiro grave a linha,",
                  "depois rode o comando (no mesmo comando não vale: o hook lê o arquivo antes):",
                  "  echo '<substring do comando>' >> " +
                    path.join(raiz, ".claude", "state", "git-guard-allow"),
                ]
              : [
                  "Sem autorização one-shot: `git rev-parse --show-toplevel` falhou no cwd,",
                  "então não há raiz de onde ler a liberação (e o modo é hard).",
                ]),
            "git read-only (log/show/diff/status) passa direto.",
          ];
    if (allowNote === "allow-consume-failed")
      msg.push(
        "",
        "AVISO: havia autorização one-shot casando este comando, mas não foi possível",
        "consumi-la (.claude/state gravável?). Bloqueado para não quebrar o uso único.",
      );
    if (allowNote === "allow-burned-subagent")
      msg.push(
        "",
        "AVISO: havia uma linha de autorização casando este comando — foi QUEIMADA e o",
        "comando segue bloqueado. Autorização é consumida pela sessão principal.",
      );
    process.stderr.write(msg.join("\n") + "\n");
    process.exit(2);
  } catch (e) {
    // o fallback é ABERTO por contrato (bug do guard não pode travar o loop), mas nunca
    // SILENCIOSO: sem isto, um TypeError no tokenizador desliga TODAS as regras — a lista
    // catastrófica inclusive — com exit 0 e zero rastro.
    try {
      logEvent((input && input.cwd) || process.cwd(), {
        ts: new Date().toISOString(),
        action: "guard-error",
        err: String((e && e.stack) || e),
      });
      process.stderr.write(
        "git-guard: erro interno — comando liberado por fallback. " + String(e) + "\n",
      );
    } catch {}
    process.exit(0);
  }
});
