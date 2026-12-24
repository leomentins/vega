/**
 * antigravity.mjs — o adaptador de host do aplicativo do Antigravity (VEGA-43 T29, D-VEGA43-17,
 * D-VEGA43-19, D-VEGA43-32, D-VEGA43-35).
 *
 * O adaptador roda no servidor e o app no PC do operador. Três caminhos, e só eles:
 *   - `ssh <pc> node -`: o `agenteDoPc` e o pedido vão pelo stdin, nunca numa string de shell;
 *   - túnel `ssh -L` para a porta de depuração, que só escuta em `127.0.0.1`, e o
 *     `antigravity-tela.mjs` dirige a tela por ele;
 *   - git: a cópia do PC tem como `origin` o repositório do servidor, lê o marcador da ref da
 *     tentativa e empurra para ela; o adaptador confere que descende do marcador e a leva ao origin.
 *
 * Opcionais da porta, lidos pelo `andar` (T49): `antesDeAbrir()` devolve
 * `{ estado: "livre"|"indisponivel"|"ocupado"|"perguntar", motivo?, pergunta? }` sem abrir conversa nem
 * enviar nada; `semPublicacao` e `adota` são verdadeiros.
 *
 * Cota (T31, `antigravity-cota.mjs`): para a operária, o `antesDeAbrir` lê o que resta da semana, com o
 * app fechado abrindo-o só para isso, e o `encerrar` lê de novo, do passo que terminou bem: é o verbo
 * que a condução roda, vem depois do número atrasado da tela e cobre as rodadas pedidas por `avisar`.
 *
 * Limites declarados:
 *   - o app abre por um PowerShell que tira do ambiente dele as variáveis de produção declaradas e
 *     as de `SEMPRE_FORA`, sem tocar nas do PC; no Windows o ambiente de outro processo não se lê,
 *     então a prova são os nomes do ambiente que esse PowerShell entregou, presos ao pid e à hora de
 *     início do app. O agente do app ainda lê as variáveis do PC no registro do Windows (D51c);
 *   - a porta de depuração não tem senha enquanto aberta: ela se fecha com o app, no `encerrar`;
 *   - `CANCELED` ou `ERROR` em qualquer passo depois do envio dá rodada falha, menos o `ERROR` da
 *     ferramenta que o gancho recusou: o agente segue, e o desfecho é o do que vier depois;
 *   - a trava (T30, `antigravity-involucro.mjs`) lê a chamada, não o efeito (D39c, D43a); o
 *     adaptador a leva para fora da cópia, escreve o `.agents/hooks.json` dela, fora do git, e não
 *     abre com `.agents/AGENTS.md` ou `.agents/rules/` na cópia;
 *   - o formato do transcrito e da tela é interno do app (medido na 2.43.0).
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { lerAdaptador, verificacaoDoProjeto } from "../adaptador.mjs";
import { NOTAS_DA_MEDIDA, amostrasDoLog, consumoDaNota, consumoPorTask, decidirPelaCota, gravarPasso, lerPercentual } from "./antigravity-cota.mjs";
import { NOME_DO_INVOLUCRO, PRAZO_DO_APP_S, linhaDoGancho } from "./antigravity-involucro.mjs";
import { PRAZO_DO_ELEMENTO_MS } from "./antigravity-tela.mjs";
import { exigirAdaptador } from "./porta.mjs";
import { TETO_DA_ESPERA_S } from "./orca.mjs";

export const ENDERECO_DE_ESCUTA = "127.0.0.1";
export const PORTA_PADRAO = 19411;
export const MODO = "Auto";
/** Fora do ambiente do app além das variáveis de produção que o projeto declara (D-VEGA43-50). */
export const SEMPRE_FORA = Object.freeze(["ANTHROPIC_API_KEY", "SUPABASE_MCP_TOKEN", "TURBO_TOKEN", "GITHUB_PERSONAL_ACCESS_TOKEN"]);
const PASSO_DA_ESPERA_MS = 15_000;
const PRAZO_DO_SSH_MS = 120_000;
/** O primeiro clone levou 71 s na T28; o dobro, e folga para a rede. */
const PRAZO_DA_COPIA_MS = 300_000;
const PRAZO_DA_TELA_MS = 90_000;
const TELA = fileURLToPath(new URL("./antigravity-tela.mjs", import.meta.url));
const INVOLUCRO = fileURLToPath(new URL(`./${NOME_DO_INVOLUCRO}`, import.meta.url));
const REF_DA_TENTATIVA = /refs\/conducao\/([A-Za-z0-9._-]+)\/(T\d+)\/(\d+)/;
const ID_DA_CONVERSA = /^[0-9a-f-]{8,64}$/;

export class ErroAntigravity extends Error {
  constructor(codigo, mensagem) {
    super(mensagem);
    this.name = "ErroAntigravity";
    this.codigo = codigo;
  }
}
const recusar = (codigo, mensagem) => {
  throw new ErroAntigravity(codigo, `adaptador do Antigravity: ${mensagem}`);
};
const dormir = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// ── o lado do PC ─────────────────────────────────────────────────────────────

/**
 * Roda no PC, pelo `node` de lá. Vai inteiro pelo stdin (`Function#toString`), então não pode citar
 * nada de fora dele. Escreve uma linha JSON.
 */
function agenteDoPc(pedido) {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const { spawnSync } = require("node:child_process");
  const casa = os.homedir();
  const sair = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
  const falhar = (codigo, motivo) => {
    const e = new Error(motivo);
    e.codigo = codigo;
    throw e;
  };
  const powershell = (op, corpo) => {
    const script = `# op:${op}\n$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue'\n${corpo}`;
    const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], { encoding: "utf8", timeout: 60000 });
    if (r.status !== 0) falhar("pc-ilegivel", `powershell (${op}) falhou: ${String(r.stderr || (r.error && r.error.message) || "").slice(0, 200)}`);
    return r.stdout.trim();
  };
  const git = (args, onde) => {
    const r = spawnSync("git", ["-c", "core.longpaths=true", ...(onde ? ["-C", onde] : []), ...args], { encoding: "utf8", timeout: 280000, maxBuffer: 32 * 1024 * 1024 });
    return { ok: r.status === 0, saida: String(r.stdout || "").trim(), erro: String(r.stderr || (r.error && r.error.message) || "").trim().slice(0, 300) };
  };
  const exigirGit = (args, onde) => {
    const r = git(args, onde);
    if (!r.ok) falhar("copia", `git ${args[0]} falhou na cópia do PC: ${r.erro}`);
    return r.saida;
  };
  const porta = Number(pedido.porta);
  const estado = () =>
    JSON.parse(
      powershell(
        "estado",
        `$p=@(Get-Process Antigravity,language_server* -ErrorAction SilentlyContinue)
# Os auxiliares de plugin (sidecar) são o mesmo executável e ficam de pé depois do app: não são o app.
$aux=@(Get-CimInstance Win32_Process -Filter "Name='Antigravity.exe'"|Where-Object {$_.CommandLine -match 'sidecar_sdk'}|ForEach-Object {$_.ProcessId})
$app=@($p|Where-Object {$_.ProcessName -eq 'Antigravity' -and $aux -notcontains $_.Id})
$ids=@($p.Id)
$l=@(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue|Where-Object {$ids -contains $_.OwningProcess -or $_.LocalPort -eq ${porta}}|ForEach-Object {@{endereco=$_.LocalAddress;porta=$_.LocalPort}})
$v=@([Environment]::GetEnvironmentVariables('User').Keys)+@([Environment]::GetEnvironmentVariables('Machine').Keys)
$a=$null
$m=Join-Path $env:USERPROFILE 'vega-antigravity\\app-limpo.json'
if(Test-Path $m){$j=Get-Content -Raw $m|ConvertFrom-Json
$p1=Get-Process -Id $j.pid -ErrorAction SilentlyContinue
$dono=@(Get-NetTCPConnection -State Listen -LocalPort ${porta} -ErrorAction SilentlyContinue|Where-Object OwningProcess -eq $j.pid)
if($p1 -and $dono.Count -and "$($p1.StartTime.ToFileTimeUtc())" -eq $j.inicio){$a=@($j.nomes)}}
@{processos=$app.Count;escutas=$l;sessao=[bool](Get-Process explorer -ErrorAction SilentlyContinue);bloqueada=[bool](Get-Process LogonUI -ErrorAction SilentlyContinue);variaveis=$v;ambiente=$a}|ConvertTo-Json -Compress -Depth 4`,
      ),
    );
  const pastaDoCerebro = () => path.join(casa, ".gemini", "antigravity", "brain");
  const transcrito = (id) => path.join(pastaDoCerebro(), id, ".system_generated", "logs", "transcript_full.jsonl");
  const lerTranscrito = (id) => {
    try {
      return fs.readFileSync(transcrito(id), "utf8");
    } catch (e) {
      if (e.code === "ENOENT") return null;
      throw e;
    }
  };
  const pastaDaCopia = () => path.join(casa, "vega-antigravity", pedido.papel);

  const operacoes = {
    estado,
    abrirApp() {
      const nomes = pedido.limpar.filter((n) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(n));
      // Quem abre o app é este PowerShell: o que sai do ambiente dele não chega ao app, e as variáveis
      // do PC ficam como estão.
      const lancador = `$ErrorActionPreference='Stop'
${nomes.map((n) => `[Environment]::SetEnvironmentVariable('${n}',$null,'Process')`).join("\n")}
$p=Start-Process (Join-Path $env:LOCALAPPDATA 'Programs\\Antigravity\\Antigravity.exe') -ArgumentList '--remote-debugging-port=${porta}','--remote-debugging-address=127.0.0.1' -WindowStyle Minimized -PassThru
$n=@([Environment]::GetEnvironmentVariables('Process').Keys)
@{pid=$p.Id;inicio="$($p.StartTime.ToFileTimeUtc())";nomes=$n}|ConvertTo-Json -Compress|Set-Content -Encoding UTF8 (Join-Path $env:USERPROFILE 'vega-antigravity\\app-limpo.json')`;
      powershell(
        "abrirApp",
        `$d=Join-Path $env:USERPROFILE 'vega-antigravity';New-Item -ItemType Directory -Force $d|Out-Null
Remove-Item (Join-Path $d 'app-limpo.json') -ErrorAction SilentlyContinue
$a=New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand ${Buffer.from(lancador, "utf16le").toString("base64")}'
$u=New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive
Register-ScheduledTask -TaskName vega-antigravity -Action $a -Principal $u -Force|Out-Null
Start-ScheduledTask vega-antigravity
1..40|ForEach-Object {if(!(Get-NetTCPConnection -State Listen -LocalPort ${porta} -ErrorAction SilentlyContinue)){Start-Sleep 1}}
Unregister-ScheduledTask vega-antigravity -Confirm:$false`,
      );
      return estado();
    },
    fecharApp() {
      // Só o que este adaptador abriu (a porta na linha de comando). O adaptador já pediu o fim pela
      // porta; o que não saiu em 15 s é encerrado com os filhos. Sem nada a fechar, sai 0.
      powershell(
        "fecharApp",
        `$x=@(Get-CimInstance Win32_Process -Filter "Name='Antigravity.exe'"|Where-Object {$_.CommandLine -match 'remote-debugging-port=${porta}(\\D|$)'})
1..15|ForEach-Object {if($x|Where-Object {Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue}){Start-Sleep 1}}
$ErrorActionPreference='Continue'
$x|Where-Object {Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue}|ForEach-Object {taskkill.exe /PID $_.ProcessId /T /F|Out-Null}
# O auxiliar que nasceu do app aberto por este adaptador sai junto.
$m=Join-Path $env:USERPROFILE 'vega-antigravity\\app-limpo.json'
if(Test-Path $m){$de=[long](Get-Content -Raw $m|ConvertFrom-Json).inicio
Get-CimInstance Win32_Process -Filter "Name='Antigravity.exe'"|Where-Object {$_.CommandLine -match 'sidecar_sdk' -and $_.CreationDate.ToFileTimeUtc() -ge $de}|ForEach-Object {taskkill.exe /PID $_.ProcessId /T /F|Out-Null}}
exit 0`,
      );
      return estado();
    },
    copia() {
      const dir = pastaDaCopia();
      if (!fs.existsSync(path.join(dir, ".git"))) {
        fs.mkdirSync(path.dirname(dir), { recursive: true });
        exigirGit(["clone", "--config", "core.longpaths=true", "--config", "core.autocrlf=false", pedido.url, dir]);
      } else exigirGit(["remote", "set-url", "origin", pedido.url], dir);
      if (exigirGit(["status", "--porcelain"], dir)) falhar("copia-suja", `a cópia ${dir} tem mudança não commitada: não mexo nela`);
      for (const ref of pedido.refs) exigirGit(["fetch", "origin", `+${ref}:${ref}`], dir);
      exigirGit(["checkout", "--detach", pedido.commit], dir);
      if (exigirGit(["rev-parse", "HEAD"], dir) !== pedido.commit) falhar("copia", "a cópia não ficou no commit pedido");
      if (exigirGit(["status", "--porcelain"], dir)) falhar("copia-suja", `a cópia ${dir} não ficou limpa no commit`);
      const achados = [];
      const varrer = (d) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          if (e.name === ".git" || e.name === "node_modules") continue;
          const alvo = path.join(d, e.name);
          if (e.name === "sensivel" || (/^\.env(\..+)?$/i.test(e.name) && !/\.(example|sample|template)$/i.test(e.name))) achados.push(path.relative(dir, alvo));
          else if (e.isDirectory()) varrer(alvo);
        }
      };
      varrer(dir);
      if (achados.length) falhar("copia-com-segredo", `a cópia do PC traz ${achados.slice(0, 5).join(", ")}: não abro`);
      const instrucoes = [".agents/AGENTS.md", ".agents/rules"].filter((p) => fs.existsSync(path.join(dir, p)));
      if (instrucoes.length) falhar("copia-com-instrucao", `a cópia do PC traz ${instrucoes.join(", ")}, que o app leria como instrução: não abro`);
      // A trava mora fora da cópia; dentro fica só o arquivo que o app lê, fora do git.
      const gancho = path.join(casa, "vega-antigravity", "gancho", pedido.gancho.nome);
      const gravar = (alvo, corpo) => {
        fs.mkdirSync(path.dirname(alvo), { recursive: true });
        fs.writeFileSync(`${alvo}.${process.pid}`, corpo);
        fs.renameSync(`${alvo}.${process.pid}`, alvo);
      };
      gravar(gancho, pedido.gancho.corpo);
      const linha = pedido.gancho.linhas[process.platform === "win32" ? "windows" : "posix"].replace("{node}", () => process.execPath).replace("{involucro}", () => gancho);
      const excluidos = path.join(dir, ".git", "info", "exclude");
      const antes = fs.existsSync(excluidos) ? fs.readFileSync(excluidos, "utf8") : "";
      if (!antes.split(/\r?\n/).includes("/.agents/hooks.json")) gravar(excluidos, `${antes}${antes && !antes.endsWith("\n") ? "\n" : ""}/.agents/hooks.json\n`);
      const comando = { type: "command", command: linha, timeout: pedido.gancho.prazoS };
      gravar(path.join(dir, ".agents", "hooks.json"), JSON.stringify({ "vega-trava": { PreToolUse: [{ matcher: "*", hooks: [comando] }] } }));
      if (exigirGit(["status", "--porcelain"], dir)) falhar("copia-suja", `o gancho sujou a cópia ${dir}: o .agents/hooks.json é versionado?`);
      // A linha se roda como o app a roda: gravada e muda, ele deixaria tudo passar. O `allow` só
      // sai da trava de pé; o `echo` de reserva responde `deny`.
      const sonda = spawnSync(linha, { shell: true, cwd: path.join(dir, ".agents"), input: JSON.stringify({ toolCall: { name: "run_command", args: { CommandLine: "git status" } } }), encoding: "utf8", timeout: pedido.gancho.prazoS * 1000 });
      if (String(sonda.stdout).trim() !== '{"decision":"allow"}') falhar("gancho-mudo", `a linha do gancho não respondeu como devia: ${String(sonda.stdout || sonda.stderr || (sonda.error && sonda.error.message)).slice(0, 200)}`);
      const nome = `vega-${pedido.papel}`;
      const uri = `file:///${dir.replace(/\\/g, "/").replace(/^\//, "").split("/").map((p) => encodeURIComponent(p)).join("/")}`;
      const projetos = path.join(casa, ".gemini", "config", "projects");
      fs.mkdirSync(projetos, { recursive: true });
      fs.writeFileSync(
        path.join(projetos, `${pedido.projetoId}.json`),
        JSON.stringify({ id: pedido.projetoId, name: nome, projectResources: { resources: [{ gitFolder: { folderUri: uri, defaultBranch: "main" } }] }, settings: {}, isWorkspaceOnly: false }),
      );
      return { pasta: dir, projeto: nome };
    },
    empurrar() {
      const dir = pastaDaCopia();
      const head = exigirGit(["rev-parse", "HEAD"], dir);
      const r = git(["push", "origin", `HEAD:${pedido.ref}`], dir);
      return { head, empurrado: r.ok, erro: r.ok ? "" : r.erro };
    },
    transcrito() {
      const texto = lerTranscrito(pedido.id);
      return { texto, processos: pedido.comEstado === false ? null : estado().processos };
    },
    /** A conversa cujo primeiro pedido traz o nonce: o envio que caiu antes de o id ser anotado. */
    procurar() {
      let ids = [];
      try {
        ids = fs.readdirSync(pastaDoCerebro());
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
      return { id: ids.find((id) => (lerTranscrito(id) || "").split("\n").some((l) => l.includes('"USER_INPUT"') && l.includes(pedido.nonce))) || null };
    },
  };

  try {
    sair({ ok: true, ...operacoes[pedido.operacao]() });
  } catch (e) {
    sair({ ok: false, codigo: e.codigo || "pc", motivo: String(e.message).slice(0, 300) });
  }
}

// ── o transcrito ─────────────────────────────────────────────────────────────

/** Como o app grava no `error` do passo a ferramenta que o gancho recusou (medido na T32). */
const RECUSA_DO_GANCHO = "tool call denied by pre-tool hook:";
const TAREFA = /task id:\s*([0-9a-f-]+\/task-\d+)/i;

/**
 * O desfecho do que veio depois do último envio (`linhasAntes` = as linhas que já existiam).
 * `{ estado: "ausente"|"rodando"|"done", desfecho?, motivo?, chamadas }`. A última linha sem `\n`
 * está sendo escrita e não conta; linha inteira que não é JSON é `ilegivel`, nunca sucesso.
 */
export function lerDesfecho(texto, linhasAntes = 0) {
  if (texto === null || texto === undefined) return { estado: "ausente", desfecho: "failure", motivo: "transcrito-ausente", chamadas: [] };
  const inteiras = texto.split("\n").slice(0, -1).filter((l) => l.trim());
  const passos = [];
  for (const l of inteiras.slice(linhasAntes)) {
    try {
      passos.push(JSON.parse(l));
    } catch {
      return { estado: "done", desfecho: "failure", motivo: "transcrito-ilegivel", chamadas: [] };
    }
  }
  const chamadas = passos
    .filter((p) => p.type === "PLANNER_RESPONSE" && Number.isInteger(p.input_tokens))
    .map((p) => ({ modelo: p.model ?? null, tokens: { input: p.input_tokens, output: p.output_tokens ?? 0, cacheRead: p.cache_read_tokens ?? 0 } }));
  const falha = passos.find((p) => p.status === "CANCELED" || (p.status === "ERROR" && !String(p.error ?? "").startsWith(RECUSA_DO_GANCHO)));
  if (falha) return { estado: "done", desfecho: "failure", motivo: falha.status === "CANCELED" ? "cancelada" : "erro", chamadas };
  if (!passos.some((p) => p.type === "USER_INPUT")) return { estado: "rodando", chamadas };
  const emFundo = [];
  for (const p of passos) {
    const tarefa = p.status === "RUNNING" && TAREFA.exec(p.content ?? "")?.[1];
    if (tarefa) emFundo.push(tarefa);
    else if (p.type === "SYSTEM_MESSAGE") {
      // O aviso que nomeia a tarefa a encerra; o que não nomeia nenhuma, encerra a mais antiga.
      const citadas = emFundo.filter((t) => String(p.content ?? "").includes(t.split("/")[1]));
      for (const t of citadas.length ? citadas : emFundo.slice(0, 1)) emFundo.splice(emFundo.indexOf(t), 1);
    }
  }
  const ultimo = passos.at(-1);
  const fim = ultimo.type === "PLANNER_RESPONSE" && ultimo.status === "DONE" && !ultimo.tool_calls?.length && !emFundo.length;
  return fim ? { estado: "done", desfecho: "success", chamadas } : { estado: "rodando", chamadas };
}

const somar = (chamadas) => {
  const total = { input: 0, output: 0, cacheRead: 0 };
  for (const c of chamadas) for (const k of Object.keys(total)) total[k] += c.tokens[k];
  return total;
};

/** Cada comando `node …/conducao.mjs <verbo> [--flag [valor]]` do texto, para rodar no servidor por ssh. */
const COMANDO = /node (\S+\/scripts\/conducao\/conducao\.mjs) ([a-z][a-z-]*)((?: (?:T\d+|--(?:herdeira|ensaio)|--[a-z-]+ (?:'[^']*'|<[^>]*>|[^\s'"<>→·;,()]+)))*)/g;

export function pedidoDaCondutora(texto, { servidor, arvore }) {
  const noServidor = (t) => t.replaceAll("<árvore>", arvore);
  const corpo = texto.replace(COMANDO, (_, script, verbo, args) => `ssh ${servidor} "cd ${arvore} && SISTOLI_HOST=antigravity SISTOLI_AGENTE=antigravity node ${noServidor(script)} ${verbo}${noServidor(args)}"`);
  return [
    `Você é a condutora e está no aplicativo do Antigravity, no PC do operador. Os verbos rodam no servidor, pelo ssh escrito em cada um, sempre fora do sandbox (BypassSandbox: true). <árvore> é ${arvore}, no servidor; arquivo se lê na sua pasta de trabalho, a cópia.`,
    corpo,
  ].join("\n");
}

// ── o adaptador ──────────────────────────────────────────────────────────────

/**
 * @param {{ env?: object, porta?: number, tetoS?: number, passoMs?: number, prazoDoElementoMs?: number, verificacao?: (pasta: string) => object, pastaDoLog?: (pasta?: string) => string, notaDaMedida?: string | string[] }} [opcoes]
 *   `env`: `SISTOLI_ANTIGRAVITY_PC` (apelido ssh do PC), `SISTOLI_ANTIGRAVITY_SERVIDOR` (como o PC
 *   chama o servidor; vazio = caminho local), `SISTOLI_ANTIGRAVITY_SSH` (o binário do ssh).
 */
export function criarHostAntigravity({ env = process.env, porta = PORTA_PADRAO, tetoS = TETO_DA_ESPERA_S, passoMs = PASSO_DA_ESPERA_MS, prazoDoElementoMs, verificacao = verificacaoDoProjeto, pastaDoLog = (pasta) => lerAdaptador(pasta, { env }).pastaDoLog, notaDaMedida = NOTAS_DA_MEDIDA } = {}) {
  /** Por nonce, o que restava quando a cota cobriu: o `andar` pergunta duas vezes antes de abrir. */
  const leituras = new Map();
  const pc = () => env.SISTOLI_ANTIGRAVITY_PC || "workstation";
  const servidor = () => env.SISTOLI_ANTIGRAVITY_SERVIDOR ?? "home-server";
  const sshBin = () => env.SISTOLI_ANTIGRAVITY_SSH || "ssh";
  const casaDoEstado = () => path.join(env.HOME || os.homedir(), ".local", "share", "sistoli", "antigravity");

  // ── estado local ──

  const lerEstado = () => {
    try {
      return JSON.parse(readFileSync(path.join(casaDoEstado(), "conversas.json"), "utf8"));
    } catch (e) {
      if (e.code === "ENOENT") return { conversas: [] };
      recusar("estado-ilegivel", `não li o registro das conversas, então não sei o que está vivo: ${e.message.slice(0, 200)}`);
    }
  };
  function gravarEstado(estado) {
    mkdirSync(casaDoEstado(), { recursive: true, mode: 0o700 });
    const arquivo = path.join(casaDoEstado(), "conversas.json");
    writeFileSync(`${arquivo}.${process.pid}`, JSON.stringify(estado), { mode: 0o600 });
    renameSync(`${arquivo}.${process.pid}`, arquivo);
  }
  const anotar = (nonce, dados) => {
    const e = lerEstado();
    const i = e.conversas.findIndex((c) => c.nonce === nonce);
    if (dados === null) e.conversas = e.conversas.filter((c) => c.nonce !== nonce);
    else if (i < 0) e.conversas.push({ nonce, ...dados });
    else e.conversas[i] = { ...e.conversas[i], ...dados };
    gravarEstado(e);
  };
  /** As que ainda são de alguém; a `aCancelar` foi encerrada com o app fechado e só espera ele reabrir. */
  const conversasEmUso = () => lerEstado().conversas.filter((c) => !c.aCancelar);
  const conversaDe = (id) => lerEstado().conversas.find((c) => c.id === id) ?? recusar("conversa-desconhecida", `a conversa ${id} não está no registro deste adaptador`);

  // ── processos ──

  function rodar(arquivo, args, { entrada, prazo = PRAZO_DO_SSH_MS, cwd } = {}) {
    return spawnSync(arquivo, args, { input: entrada, encoding: "utf8", timeout: prazo, maxBuffer: 64 * 1024 * 1024, shell: false, env, cwd });
  }

  function lerResposta(r, oQue, codigo) {
    let j;
    try {
      j = JSON.parse(r.stdout.trim().split("\n").at(-1));
    } catch {
      recusar(codigo, `${oQue} não respondeu (exit ${r.status}): ${String(r.stderr || r.error?.message || "").trim().slice(-200)}`);
    }
    if (!j.ok) recusar(j.codigo, j.motivo);
    return j;
  }

  function noPc(operacao, dados = {}, { prazo } = {}) {
    const programa = `(${agenteDoPc})(${JSON.stringify({ ...dados, operacao, porta })});\n`;
    const r = rodar(sshBin(), ["-o", "BatchMode=yes", "-o", "ConnectTimeout=15", pc(), "node", "-"], { entrada: programa, prazo });
    if (r.status !== 0) recusar("pc-fora-do-ar", `o ssh para ${pc()} saiu ${r.status}: ${String(r.stderr || r.error?.message || "").trim().slice(-200)}`);
    return lerResposta(r, `o PC (${operacao})`, "pc-ilegivel");
  }

  const soquete = () => path.join(casaDoEstado(), "tunel.sock");
  function abrirTunel() {
    mkdirSync(casaDoEstado(), { recursive: true, mode: 0o700 });
    if (rodar(sshBin(), ["-S", soquete(), "-O", "check", pc()]).status === 0) return;
    const r = spawnSync(sshBin(), ["-f", "-N", "-M", "-S", soquete(), "-o", "BatchMode=yes", "-o", "ExitOnForwardFailure=yes", "-L", `${ENDERECO_DE_ESCUTA}:${porta}:${ENDERECO_DE_ESCUTA}:${porta}`, pc()], { stdio: "ignore", timeout: PRAZO_DO_SSH_MS, env });
    if (r.status !== 0) recusar("sem-tunel", `o túnel para a porta ${porta} do ${pc()} não abriu`);
  }
  const fecharTunel = () => rodar(sshBin(), ["-S", soquete(), "-O", "exit", pc()]);

  function tela(operacao, args) {
    const r = rodar(process.execPath, [TELA], { entrada: JSON.stringify({ porta, operacao, args, ...(prazoDoElementoMs ? { prazoMs: prazoDoElementoMs } : {}) }), prazo: PRAZO_DA_TELA_MS });
    return lerResposta(r, `a tela (${operacao})`, "tela-muda");
  }

  function git(pasta, args, { podeFalhar = false } = {}) {
    const r = rodar("git", ["-C", pasta, ...args]);
    if (r.status !== 0 && !podeFalhar) recusar("git", `git ${args[0]} falhou: ${String(r.stderr || r.error?.message || "").trim().slice(0, 200)}`);
    return { ok: r.status === 0, saida: String(r.stdout ?? "").trim() };
  }

  // ── sondas do PC ──

  /** Por que o host não serve agora, ou `null`. O que não se recusa aqui se recusa no `abrir`. */
  function porQueNaoServe(e) {
    if (!e.sessao) return ["sem-sessao-do-windows", "o PC está sem sessão do Windows aberta"];
    if (e.bloqueada) return ["tela-bloqueada", "a tela do PC está bloqueada"];
    if (e.processos > 0 && !e.escutas.some((x) => x.porta === porta)) return ["app-sem-porta", `o app está aberto sem a porta de depuração ${porta}`];
    return null;
  }

  /** Os nomes que não podem estar no ambiente do app. */
  function proibidasDe(pasta) {
    try {
      return [...new Set([...verificacao(pasta).variaveisDeProducao, ...SEMPRE_FORA])];
    } catch (erro) {
      recusar("sem-lista-de-credencial", `não li a declaração do projeto, então não sei o que é credencial de produção: ${String(erro.message).slice(0, 200)}`);
    }
  }

  function conferirApp(e, pasta) {
    const proibidas = new Set(proibidasDe(pasta).map((v) => v.toUpperCase()));
    const entre = (nomes) => [nomes].flat().filter((v) => proibidas.has(String(v).toUpperCase()));
    // App fechado não recebeu nada ainda: o `abrirApp` é quem limpa.
    if (e.processos) {
      const doPc = entre(e.variaveis);
      if (!e.ambiente && doPc.length) recusar("credencial-de-producao", `o app está aberto sem ter sido aberto limpo por este adaptador, e o PC tem ${doPc.join(", ")}: não abro`);
      const recebidas = e.ambiente ? entre(e.ambiente) : [];
      if (recebidas.length) recusar("credencial-de-producao", `a limpeza falhou, o app recebeu ${recebidas.join(", ")}: não abro`);
    }
    const fora = e.escutas.filter((x) => x.endereco !== ENDERECO_DE_ESCUTA);
    if (fora.length) recusar("escuta-fora-do-local", `o app escuta fora de ${ENDERECO_DE_ESCUTA}: ${fora.map((x) => `${x.endereco}:${x.porta}`).join(", ")}`);
  }

  // ── a cota ──

  /** O que resta da semana, ou `null` quando a tela não diz ou não deu para atualizar o número. */
  function lerCota() {
    try {
      const { texto, atualizado } = tela("cota");
      return atualizado ? lerPercentual(texto) : null;
    } catch (e) {
      if (!(e instanceof ErroAntigravity)) throw e;
      return null;
    }
  }

  /** `null` também quando o log ou a declaração não se leem: sem saber as amostras, pergunta. */
  function consumoMedido() {
    try {
      return consumoPorTask({ inicial: consumoDaNota(notaDaMedida), amostras: amostrasDoLog(pastaDoLog()) });
    } catch {
      return null;
    }
  }

  /** A cota cobre a task? Abre o app se preciso, e o fecha se ninguém mais o usa, também quando falha. */
  function conferirCota({ task, nonce }) {
    if (leituras.has(nonce)) return { estado: "livre" };
    let restante = null;
    try {
      try {
        garantirApp();
        restante = lerCota();
      } finally {
        fecharSeSozinho();
      }
    } catch (e) {
      if (!(e instanceof ErroAntigravity)) throw e;
      return { estado: "indisponivel", motivo: e.message };
    }
    const r = decidirPelaCota({ restante, consumo: consumoMedido(), task });
    if (r.estado === "livre") leituras.set(nonce, restante);
    return r;
  }

  /**
   * A leitura de depois, com o app aberto: só o passo que terminou bem vira amostra (o cancelado ou
   * o que nem rodou gastaria "1 ponto"). A falha dela é aviso, nunca impede o encerrar.
   */
  function medirPasso(c) {
    // `passoMedido`: o encerrar que falhou depois daqui se repete, e o passo conta uma vez.
    if (c.papel !== "operaria" || !c.id || typeof c.antes !== "number" || c.passoMedido) return {};
    try {
      if (lerDesfecho(noPc("transcrito", { id: c.id, comEstado: false }).texto, c.linhasAntes).desfecho !== "success") return {};
      const depois = lerCota();
      if (depois === null) return { avisoDaCota: "a cota não se leu depois do passo: ele não vira amostra de consumo" };
      gravarPasso(pastaDoLog(c.pasta), { ...c, antes: c.antes, depois });
      anotar(c.nonce, { passoMedido: true });
      return {};
    } catch (e) {
      return { avisoDaCota: `o passo não foi medido: ${String(e.message).slice(0, 200)}` };
    }
  }

  /**
   * `nonce`: o da tentativa que se quer abrir; a conversa dela não a deixa ocupada (vai ser adotada).
   * `task`: só a operária traz; a cota barra a task seguinte, não a condutora.
   */
  function antesDeAbrir({ task, nonce } = {}) {
    try {
      const motivo = porQueNaoServe(noPc("estado"));
      if (motivo) return { estado: "indisponivel", motivo: motivo[1] };
    } catch (e) {
      if (!(e instanceof ErroAntigravity)) throw e;
      return { estado: "indisponivel", motivo: e.message };
    }
    const conversas = conversasEmUso();
    const viva = conversas.find((c) => c.papel === "operaria" && c.nonce !== nonce);
    if (viva) return { estado: "ocupado", motivo: `a operária da ${viva.task} está aberta no app` };
    // Só a conversa que existe é adotada; a intenção sem id que não chegou ao app passa pela cota.
    const anotada = conversas.find((c) => c.nonce === nonce);
    if (!task || anotada?.id) return { estado: "livre" };
    if (anotada) {
      try {
        if (noPc("procurar", { nonce }).id) return { estado: "livre" };
      } catch (e) {
        if (!(e instanceof ErroAntigravity)) throw e;
        return { estado: "indisponivel", motivo: e.message };
      }
    }
    return conferirCota({ task, nonce });
  }

  /** O app de pé, com a porta, conferido; fechado, se abre. */
  function garantirApp(pasta) {
    let e = noPc("estado");
    const motivo = porQueNaoServe(e);
    if (motivo) recusar(motivo[0], motivo[1]);
    conferirApp(e, pasta);
    if (!e.processos) {
      e = noPc("abrirApp", { limpar: proibidasDe(pasta) });
      if (!e.processos || !e.escutas.some((x) => x.porta === porta)) recusar("app-nao-abriu", `o app não abriu com a porta ${porta}`);
      try {
        conferirApp(e, pasta);
      } catch (erro) {
        try {
          fecharApp();
        } catch (d) {
          erro.message += ` · o app não fechou: ${d.message}`;
        }
        throw erro;
      }
    }
    try {
      abrirTunel();
      cancelarPendentes();
    } catch (erro) {
      try {
        fecharSeSozinho();
      } catch (d) {
        erro.message += ` · o app não fechou: ${d.message}`;
      }
      throw erro;
    }
  }

  /** O app que reabre retoma sozinho o que caiu com ele: a conversa já encerrada se cancela antes de qualquer outro uso. */
  function cancelarPendentes() {
    for (const c of lerEstado().conversas.filter((x) => x.aCancelar)) {
      soltar({ ...c, id: c.id ?? noPc("procurar", { nonce: c.nonce }).id });
      anotar(c.nonce, null);
    }
  }

  /** Encerra o app que este adaptador abriu (pela porta; o resto é o PC quem encerra) e o túnel. */
  function fecharApp() {
    if (noPc("estado").escutas.some((x) => x.porta === porta)) {
      try {
        abrirTunel();
        tela("fechar");
      } catch (e) {
        if (!(e instanceof ErroAntigravity)) throw e;
      }
    }
    fecharTunel();
    noPc("fecharApp");
  }

  /** Fecha o app e o túnel quando nenhuma conversa sobra no registro. */
  function fecharSeSozinho() {
    if (conversasEmUso().length) return false;
    fecharApp();
    return true;
  }

  // ── os quatro verbos ──

  const linhasDe = (id) => {
    const { texto } = noPc("transcrito", { id, comEstado: false });
    return texto ? texto.split("\n").slice(0, -1).filter((l) => l.trim()).length : 0;
  };

  function enviar(args) {
    if (typeof args.texto !== "string" || !args.texto.trim()) recusar("mensagem-vazia", "mensagem vazia");
    return tela("enviar", { modo: MODO, ...args });
  }

  /**
   * Para a conversa com prova: o botão clicado, ou o transcrito que diz que a rodada acabou. Botão ausente
   * sozinho não prova nada (a tela pode não ter desenhado); sem prova no prazo, recusa.
   */
  function parar(c) {
    const limite = Date.now() + (prazoDoElementoMs ?? PRAZO_DO_ELEMENTO_MS);
    for (;;) {
      if (tela("cancelar", { id: c.id }).rodava) return;
      const d = lerDesfecho(noPc("transcrito", { id: c.id, comEstado: false }).texto, c.linhasAntes);
      if (d.estado === "done" && d.motivo !== "transcrito-ilegivel") return;
      if (Date.now() >= limite) recusar("nao-cancelou", `a conversa ${c.id} não provou que parou (nem o botão de cancelar nem o fim no transcrito): conferir no app`);
      dormir(Math.min(passoMs, 1000));
    }
  }

  /** Cancela se rodando e arquiva; o arquivar que falha é aviso, o cancelar que falha recusa. */
  function soltar(c) {
    if (!c.id) return {};
    parar(c);
    try {
      tela("arquivar", { id: c.id });
      return {};
    } catch (e) {
      return { aviso: `a conversa ${c.id} ficou sem arquivar: ${e.message}` };
    }
  }

  /** O que o `abrir` precisa da pasta do servidor: o commit, as refs da tentativa e o repositório. */
  function origemDe(pasta, pedido, operaria) {
    const comum = git(pasta, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).saida;
    const commit = git(pasta, ["rev-parse", "HEAD"]).saida;
    const url = servidor() ? `${servidor()}:${comum}` : comum;
    if (!operaria) {
      const ref = `refs/vega-antigravity/condutora/${commit.slice(0, 12)}`;
      git(pasta, ["update-ref", ref, commit]);
      return { url, commit, refs: [ref] };
    }
    const m = REF_DA_TENTATIVA.exec(pedido);
    if (!m) recusar("pedido-sem-ref", "o pedido da operária não traz a referência da tentativa (refs/conducao/<ciclo>/T<k>/<n>)");
    const [ref, ciclo, task, tentativa] = m;
    git(pasta, ["update-ref", ref, commit]);
    const refs = [ref];
    const brief = ref.replace("refs/conducao/", "refs/conducao-brief/");
    if (git(pasta, ["fetch", "origin", `+${brief}:${brief}`], { podeFalhar: true }).ok) refs.push(brief);
    return { url, commit, refs, ref, ciclo, task, tentativa: Number(tentativa) };
  }

  function abrir({ acao, nonce, pedido, pasta, modelo }) {
    if (typeof pasta !== "string" || !path.isAbsolute(pasta)) recusar("pasta-relativa", `pasta tem de ser absoluta, veio ${JSON.stringify(pasta)}`);
    if (typeof modelo !== "string" || !/^[A-Za-z0-9][A-Za-z0-9 ._()-]*$/.test(modelo)) recusar("modelo-invalido", `modelo inválido: ${JSON.stringify(modelo)}`);
    if (typeof pedido !== "string" || !pedido.trim()) recusar("mensagem-vazia", "pedido vazio");
    if (typeof nonce !== "string" || !nonce) recusar("sem-nonce", "abrir sem nonce");
    const papel = acao === "criar-condutora" || acao === "passar" ? "condutora" : "operaria";
    garantirApp(pasta);
    const feita = (id, extra = {}) => ({ ferramenta: "antigravity abrir", acao, nonce, id, pasta, modelo, ...extra });

    // Conversa da mesma tentativa se adota (o app reaberto a retoma sozinho).
    const anotada = lerEstado().conversas.find((c) => c.nonce === nonce);
    if (anotada) {
      const id = anotada.id ?? noPc("procurar", { nonce }).id;
      if (id) {
        anotar(nonce, { id });
        return feita(id, { adotada: true });
      }
    }
    try {
      return abrirNova({ nonce, pedido, pasta, modelo, papel, feita });
    } catch (e) {
      desfazer(nonce, e);
      throw e;
    }
  }

  /** O que o PC grava: a trava desta árvore e as duas formas da linha, que ele completa com os caminhos de lá. */
  function ganchoDe(pasta) {
    const partes = { marca: verificacao(pasta).marcaSemCofre, node: "{node}", involucro: "{involucro}" };
    return {
      nome: NOME_DO_INVOLUCRO,
      corpo: readFileSync(INVOLUCRO, "utf8"),
      prazoS: PRAZO_DO_APP_S,
      linhas: { windows: linhaDoGancho({ ...partes, windows: true }), posix: linhaDoGancho({ ...partes, windows: false }) },
    };
  }

  function abrirNova({ nonce, pedido, pasta, modelo, papel, feita }) {
    const origem = origemDe(pasta, pedido, papel === "operaria");
    // A de tentativa anterior se cancela antes do envio; a condutora fica até o `encerrar` dela.
    const avisos = [];
    if (papel === "operaria")
      for (const c of lerEstado().conversas.filter((x) => x.papel === "operaria" && x.nonce !== nonce)) {
        const r = soltar({ ...c, id: c.id ?? noPc("procurar", { nonce: c.nonce }).id });
        if (r.aviso) avisos.push(r.aviso);
        anotar(c.nonce, null);
      }
    const texto = papel === "condutora" ? pedidoDaCondutora(pedido, { servidor: servidor() || "home-server", arvore: pasta }) : pedido;
    const comNonce = texto.includes(nonce) ? texto : `${texto}\n\nnonce: ${nonce}`;
    const projetoId = createHash("sha256").update(`${pc()} ${papel}`).digest("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, "$1-$2-$3-$4-$5");
    const copia = noPc("copia", { papel, url: origem.url, refs: origem.refs, commit: origem.commit, projetoId, gancho: ganchoDe(pasta) }, { prazo: PRAZO_DA_COPIA_MS });
    tela("escolher", { projeto: copia.projeto, modelo, modo: MODO });
    // A intenção vai ao disco antes do envio: queda entre os dois se resolve pelo nonce no transcrito.
    anotar(nonce, { papel, ciclo: origem.ciclo ?? null, task: origem.task ?? null, tentativa: origem.tentativa ?? null, ref: origem.ref ?? null, commit: origem.commit, pasta, id: null, linhasAntes: 0, antes: leituras.get(nonce) ?? null });
    leituras.delete(nonce);
    const { id } = enviar({ texto: comNonce, projeto: copia.projeto, modelo });
    if (!ID_DA_CONVERSA.test(id)) recusar("sem-conversa", `o app devolveu um id que não é de conversa: ${JSON.stringify(id)}`);
    anotar(nonce, { id });
    return feita(id, avisos.length ? { aviso: avisos.join(" · ") } : {});
  }

  /**
   * Abertura que recusou não deixa intenção presa (o host ficaria `ocupado` para sempre). Se o envio
   * chegou a abrir conversa, ela é cancelada; sem o cancelar, o erro leva `sessaoViva`.
   */
  function desfazer(nonce, erro) {
    let id = null;
    try {
      const c = lerEstado().conversas.find((x) => x.nonce === nonce);
      if (c) {
        id = c.id ?? noPc("procurar", { nonce }).id;
        if (id) {
          anotar(nonce, { id });
          soltar({ ...c, id });
        }
        anotar(nonce, null);
      }
      fecharSeSozinho();
    } catch (d) {
      if (id) erro.sessaoViva = id;
      erro.message += ` · o desfazer falhou${id ? ` e a conversa ${id} pode estar viva` : ""}: ${d.message}`;
    }
  }

  /** O commit da operária chega à ref da tentativa no servidor, descendendo do marcador, e ao origin. */
  function trazer(c) {
    const { head, empurrado, erro } = noPc("empurrar", { papel: c.papel, ref: c.ref }, { prazo: PRAZO_DA_COPIA_MS });
    if (head === c.commit) return { desfecho: "failure", motivo: "sem-commit" };
    if (!empurrado) return { desfecho: "failure", motivo: "push-da-copia-recusado", detalhe: erro };
    const noServidor = git(c.pasta, ["rev-parse", c.ref]).saida;
    if (noServidor !== head || !git(c.pasta, ["merge-base", "--is-ancestor", c.commit, head], { podeFalhar: true }).ok) return { desfecho: "failure", motivo: "commit-nao-descende-do-marcador" };
    if (!git(c.pasta, ["push", "origin", `${head}:${c.ref}`], { podeFalhar: true }).ok) return { desfecho: "failure", motivo: "origin-recusou-a-ref" };
    return { desfecho: "success", sha: head.slice(0, 8) };
  }

  /**
   * O `origin` da cópia do PC é o repositório do servidor: o commit e o aviso da operária param nele, e quem
   * conduz lê o do GitHub. A rodada que terminou leva os dois, o commit antes; o `OK` cujo commit não chegou
   * não sai. Devolve `{ leitura, aviso?: { sha, linha }, motivo? }`: sem aviso, o fim não se lê como `vivo`.
   */
  function entregar(c, d) {
    const semFim = (motivo) => ({ leitura: "ilegivel", motivo });
    const ref = c.ref.replace("refs/conducao/", "refs/conducao-aviso/");
    const sha = git(c.pasta, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { podeFalhar: true }).saida;
    const entrega = trazer(c);
    if (!sha) return semFim(`a rodada terminou (${d.motivo ?? d.desfecho}) sem o aviso da operária`);
    const linha = git(c.pasta, ["log", "-1", "--format=%s", sha]).saida;
    if (entrega.desfecho !== "success" && !linha.startsWith(`${c.task}-FALHA `)) return semFim(`o aviso é ${linha}, e o commit não chegou: ${entrega.motivo}`);
    if (!git(c.pasta, ["push", "origin", `${sha}:${ref}`], { podeFalhar: true }).ok) return semFim("o origin recusou o aviso da operária");
    return { leitura: "vivo", aviso: { sha, linha } };
  }

  function acompanhar({ id, semEspera = false }) {
    if (!id) recusar("sem-id", "acompanhar sem id de sessão");
    const c = conversaDe(id);
    const base = { ferramenta: "antigravity acompanhar", id };
    const ler = () => {
      const { texto, processos } = noPc("transcrito", { id });
      const d = lerDesfecho(texto, c.linhasAntes);
      // App fechado no meio não é fim: o comando morreu junto.
      if (d.estado !== "done" && !processos) return { estado: "done", desfecho: "failure", motivo: "app-morto", chamadas: d.chamadas };
      return d;
    };
    if (semEspera) {
      let d;
      try {
        d = ler();
        if (d.estado === "done" && c.papel === "operaria" && !["app-morto", "cancelada", "transcrito-ilegivel"].includes(d.motivo)) return { ...base, estado: "done", ...entregar(c, d) };
      } catch (e) {
        if (!(e instanceof ErroAntigravity)) throw e;
        return { ...base, estado: "desconhecido", leitura: "ilegivel", motivo: e.message };
      }
      const leitura = d.motivo === "app-morto" || d.motivo === "cancelada" ? "morto" : d.motivo === "transcrito-ilegivel" || d.motivo === "transcrito-ausente" ? "ilegivel" : "vivo";
      return { ...base, estado: d.estado, leitura };
    }
    const limite = Date.now() + tetoS * 1000;
    let d = ler();
    // Logo depois do envio o transcrito ainda não existe: ausente só é desfecho no fim do teto.
    while ((d.estado === "rodando" || d.estado === "ausente") && Date.now() < limite) {
      dormir(passoMs);
      d = ler();
    }
    if (d.estado === "rodando") return { ...base, estado: "timed_out", chamadas: d.chamadas };
    const fim = d.desfecho === "success" && c.papel === "operaria" ? trazer(c) : { desfecho: d.desfecho, ...(d.motivo ? { motivo: d.motivo } : {}) };
    const modelo = d.chamadas.at(-1)?.modelo ?? null;
    return { ...base, estado: "done", ...fim, ...(modelo ? { modelo } : {}), host: "antigravity", tokens: somar(d.chamadas), chamadas: d.chamadas };
  }

  function avisar({ acao, nonce, id, mensagem }) {
    if (!id) recusar("sem-id", "avisar sem id de sessão");
    const c = conversaDe(id);
    garantirApp(c.pasta);
    const linhasAntes = linhasDe(id);
    enviar({ id, texto: mensagem });
    anotar(c.nonce, { linhasAntes });
    return { ferramenta: "antigravity avisar", acao, nonce, id };
  }

  function encerrar({ acao, nonce, id }) {
    if (!id) recusar("sem-id", "encerrar sem id de sessão");
    const c = lerEstado().conversas.find((x) => x.id === id);
    const base = { ferramenta: "antigravity encerrar", acao, nonce, id };
    // Fora do registro não há o que confirmar: `mortos` vazio, e o `andar` recusa.
    if (!c) return { ...base, mortos: [], aviso: `a conversa ${id} não está no registro deste adaptador` };
    const e = noPc("estado");
    let aviso = {};
    let cota = {};
    // Aberto, o fim se confirma pelo cancelar. Fechado, o comando morreu com o app, que o retoma ao reabrir:
    // a conversa fica anotada, e o próximo uso do app a cancela antes de tudo.
    if (e.processos) {
      abrirTunel();
      cota = medirPasso(c);
      aviso = soltar(c);
    } else if (c.papel === "operaria" && typeof c.antes === "number" && !c.passoMedido) {
      cota = { avisoDaCota: "o app estava fechado no encerrar: o passo não vira amostra de consumo" };
    }
    anotar(c.nonce, e.processos ? null : { aCancelar: true });
    const fechou = e.processos ? fecharSeSozinho() : (fecharTunel(), false);
    return { ...base, mortos: [id], ...(fechou ? { appFechado: true } : {}), ...aviso, ...cota };
  }

  return exigirAdaptador(
    Object.freeze({
      nome: "antigravity",
      naoDa: Object.freeze(["linhagem", "maestra", "inscrita"]),
      pastaDeConfig: ".agents",
      presente: (e) => e.SISTOLI_AGENTE === "antigravity",
      semPublicacao: true,
      adota: true,
      antesDeAbrir,
      abrir,
      acompanhar,
      avisar,
      encerrar,
    }),
  );
}

export const hostAntigravity = criarHostAntigravity();
