/**
 * orca.mjs — o adaptador de host do Orca (VEGA-43 T22, D-VEGA43-15, D-VEGA43-19).
 *
 * Implementa a porta CHAMANDO o `orca-ide` (ao contrário do do Claude, que só descreve a chamada):
 * `spawn(bin, argv, { shell: false })`, o pedido como um elemento de argv, nunca numa string de shell.
 * O binário vem de `SISTOLI_ORCA_BIN`, por caminho absoluto, nunca do PATH (o `orca` do PATH é o
 * leitor de tela). Medida que fixa os comandos: `notes/medida-orca-T21.md` do ciclo.
 *
 * Abre em `auto` ou recusa: o modo vem do perfil (não há flag no `agent launch`), e a prova é o
 * `permissionMode` do transcript do Claude, que só existe depois da primeira mensagem. Por isso o
 * lançamento vai sem `--prompt` e o pedido segue por `agent send`, que também devolve o recibo que o
 * `agent wait` pede.
 *
 * O `abrir` roda o `preparar()` sozinho quando o perfil ainda não está pronto (VEGA-43 T42).
 *
 * Convive com o Orca desktop no mesmo PC (VEGA-43 T47): a marca que ele deixou na configuração do
 * Claude não recusa (só a que aponta para o perfil deste adaptador), e a porta ocupada se troca por
 * outra livre, anotada no `serve.json`.
 *
 * Limites declarados:
 *   - o perfil é formato interno do Orca (SQLite): versão nova pode mudá-lo, e a conferência recusa;
 *   - a porta se escolhe antes de o `serve` subir: tomada nesse intervalo, o servidor não sobe e recusa;
 *   - credencial em ARQUIVO (cofre do harness, login de CLI) não é variável de ambiente: a sessão
 *     nasce com a marca sem cofre, que o guard do projeto lê, e este adaptador não lê o arquivo;
 *   - no Windows o ambiente de outro processo não se lê: a sessão se acha pelos `claude` que
 *     apareceram na árvore do Orca durante a abertura, e sem eles o `encerrar` recusa confirmar;
 *   - o prazo de arranque (`PRAZO_DE_ARRANQUE_MS`, serve e transcript) vem da primeira subida no
 *     Windows; no servidor (T21) os dois levaram 1 a 2 s.
 */

import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

import { verificacaoDoProjeto } from "../adaptador.mjs";
import { exigirAdaptador } from "./porta.mjs";

export const ENDERECO_DE_ESCUTA = "127.0.0.1";
export const PORTA_PADRAO = 6768;
/** A versão medida na T25; a 1.4.259 não tem `agent send`, `wait` nem `show`. */
export const VERSAO_MINIMA = "1.4.319";

/**
 * Teto do `acompanhar`: o p99 da janela da operária medido em T2 (`notes/prazos-medidos-T2.md`,
 * `operaria-p99-min: 493`). O passo de cada `agent wait` é só a granularidade do laço.
 */
export const TETO_DA_ESPERA_S = 493 * 60;
const PASSO_DA_ESPERA_S = 300;

const PRAZO_DA_CLI_MS = 120_000;
/**
 * Medida de 23/12 no Windows (Orca 1.4.321): 52 s até escutar no diagnóstico e, na primeira subida de
 * um perfil novo, `abrir` recusado pelo prazo de 60 s, 71 s no total (com o que roda antes e depois do
 * cronômetro). Regra: o dobro desses 71 s; teto folgado porque a amostra é de uma subida só. Remede na T34.
 */
export const PRAZO_DE_ARRANQUE_MS = 142_000;
const PRAZO_PARA_MORRER_MS = 10_000;

/** As travas e o modo, como têm de estar no perfil (D-VEGA43-15, T21 §1). */
export const PERFIL_EXIGIDO = Object.freeze({
  agentStatusHooksEnabled: false,
  nativeChatPermissionMode: "auto",
  agentPermissionDefault: "auto",
  "agentPermissionOverrides.claude": "auto",
  orchestrationCoordinatorApprovalsEnabled: false,
  claudeOAuthUsageEnabled: false,
});

/** A pasta (no cache do usuário) das árvores soltas que o `andar` cria por tentativa; o `encerrar` só remove as dela. */
export const PASTA_DAS_OPERARIAS = "vega-operarias";

/**
 * Remove a árvore da tentativa sem `--force`: suja, ou recusada pelo git, fica de pé. `{}` quando a
 * pasta não é uma delas; `aviso` diz por que ficou.
 */
function removerArvoreDaOperaria(pasta) {
  if (!pasta || path.basename(path.dirname(pasta)) !== PASTA_DAS_OPERARIAS || !existsSync(pasta)) return {};
  const git = (args) => spawnSync("git", args, { encoding: "utf8", timeout: PRAZO_DA_CLI_MS });
  const comum = git(["-C", pasta, "rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const r = comum.status === 0 ? git(["--git-dir", comum.stdout.trim(), "worktree", "remove", pasta]) : comum;
  if (r.status === 0) return { arvoreRemovida: pasta };
  return { aviso: `a árvore ${pasta} ficou de pé: ${String(r.stderr || r.error?.message || "o git recusou").trim().split("\n")[0]}` };
}

/** A chave de API que nenhum host recebe, além das variáveis de produção que o projeto declara. */
const CHAVE_DE_API = "ANTHROPIC_API_KEY";

/** O que o servidor do Orca (e, por herança, a sessão) recebe do ambiente de quem chama. */
const HERDADAS = ["HOME", "PATH", "LANG", "USER", "SystemRoot", "ComSpec", "PATHEXT", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP"];
const DA_SESSAO = Object.freeze({ SISTOLI_AGENTE: "orca", SISTOLI_HOST: "orca" });

const ARQUIVOS_DO_CLAUDE = ["settings.json", "keybindings.json", "orca-agent-view.json"];
const MARCA_DO_ORCA = /agent-hooks[\\/]+claude-|orca-agent-view/;
const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const ESFORCOS = ["low", "medium", "high", "xhigh", "max"];

/** Semver `a` abaixo de `b`; a pré-versão fica abaixo da final de mesmo número. */
function versaoAbaixo(a, b) {
  const [x, y] = [a, b].map((v) => v.split("-")[0].split(".").map(Number));
  const i = x.findIndex((n, k) => n !== y[k]);
  return i < 0 ? a.includes("-") && !b.includes("-") : x[i] < y[i];
}

export class ErroOrca extends Error {
  constructor(codigo, mensagem) {
    super(mensagem);
    this.name = "ErroOrca";
    this.codigo = codigo;
  }
}

const recusar = (codigo, mensagem) => {
  throw new ErroOrca(codigo, `adaptador do Orca: ${mensagem}`);
};

const dormir = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * A leitura sem espera (VEGA-43 T58): o `state` do `agent show` numa tabela fechada. Fora dela, `ilegivel`.
 * `working`, `blocked` e `done` foram vistos na T21, e `done` é o fim de um turno, não a morte da sessão;
 * os demais vêm das listas de estado do servidor do Orca, sem medida.
 */
const LEITURA_DO_ESTADO = Object.freeze({
  working: "vivo",
  monitoring: "vivo",
  idle: "vivo",
  done: "vivo",
  blocked: "esperando",
  waiting: "esperando",
  permission: "esperando",
  exited: "morto",
  stopped: "morto",
});

const semPrefixo = (id) => String(id).replace(/^orca_session_id:/, "");
const comPrefixo = (id) => `orca_session_id:${semPrefixo(id)}`;

/** A primeira ocorrência textual de `chave` em qualquer nível do JSON (o formato do `show` não está medido). */
function achar(o, chave) {
  if (!o || typeof o !== "object") return undefined;
  if (typeof o[chave] === "string") return o[chave];
  for (const v of Object.values(o)) {
    const r = achar(v, chave);
    if (r !== undefined) return r;
  }
  return undefined;
}

// ── sondas do sistema ────────────────────────────────────────────────────────

/** `[{ pid, ppid, argv, env }]`; `env: null` quando o sistema não deixa ler. */
export function processosDoSistema(plataforma = process.platform) {
  if (plataforma === "win32") {
    const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CommandLine | ConvertTo-Json -Compress"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (r.status !== 0) recusar("processos-ilegiveis", "não listei os processos (Get-CimInstance falhou)");
    return [JSON.parse(r.stdout)].flat().map((p) => ({ pid: p.ProcessId, ppid: p.ParentProcessId, argv: (p.CommandLine ?? "").match(/"[^"]*"|\S+/g)?.map((a) => a.replace(/^"|"$/g, "")) ?? [], env: null }));
  }
  if (!existsSync("/proc/self/environ")) recusar("processos-ilegiveis", "sem /proc: não sei conferir os processos deste sistema");
  const lista = [];
  for (const nome of readdirSync("/proc")) {
    if (!/^\d+$/.test(nome)) continue;
    try {
      const stat = readFileSync(`/proc/${nome}/stat`, "utf8");
      const [estado, ppid] = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      if (estado === "Z" || estado === "X") continue;
      const argv = readFileSync(`/proc/${nome}/cmdline`, "utf8").split("\0").filter(Boolean);
      let env = null;
      try {
        env = Object.fromEntries(readFileSync(`/proc/${nome}/environ`, "utf8").split("\0").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
      } catch {
        // Processo de outro usuário: não é da árvore que este adaptador abriu.
      }
      lista.push({ pid: Number(nome), ppid: Number(ppid), argv, env });
    } catch {
      // O processo saiu enquanto se lia.
    }
  }
  return lista;
}

/** Endereço em hexa do `/proc/net/tcp*` para texto; o que não é IPv4 nem `::1` sai como veio. */
function enderecoDoProc(hex) {
  if (hex.length === 8) return hex.match(/../g).reverse().map((b) => parseInt(b, 16)).join(".");
  if (hex === "00000000000000000000000001000000") return "::1";
  if (/^0+$/.test(hex)) return "::";
  return `ipv6:${hex}`;
}

/** As escutas TCP dos `pids`: `[{ pid, endereco, porta }]`. */
export function escutasDoSistema(pids, plataforma = process.platform) {
  const alvo = new Set(pids);
  if (plataforma === "win32") {
    const r = spawnSync("netstat.exe", ["-ano"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    if (r.status !== 0) recusar("escuta-ilegivel", "não li as escutas (netstat falhou)");
    return r.stdout.split(/\r?\n/).flatMap((l) => {
      const m = /^\s*TCP\s+(\S+):(\d+)\s+\S+:0\s+\S+\s+(\d+)\s*$/.exec(l);
      return m && alvo.has(Number(m[3])) ? [{ pid: Number(m[3]), endereco: m[1].replace(/^\[|\]$/g, ""), porta: Number(m[2]) }] : [];
    });
  }
  const porInode = new Map();
  for (const arq of ["/proc/net/tcp", "/proc/net/tcp6"]) {
    if (!existsSync(arq)) continue;
    for (const l of readFileSync(arq, "utf8").split("\n").slice(1)) {
      const c = l.trim().split(/\s+/);
      if (c[3] !== "0A") continue; // 0A = LISTEN
      const [hex, porta] = c[1].split(":");
      porInode.set(c[9], { endereco: enderecoDoProc(hex), porta: parseInt(porta, 16) });
    }
  }
  const achadas = [];
  for (const pid of alvo) {
    let fds = [];
    try {
      fds = readdirSync(`/proc/${pid}/fd`);
    } catch {
      continue;
    }
    for (const fd of fds) {
      try {
        const m = /^socket:\[(\d+)\]$/.exec(readlinkSync(`/proc/${pid}/fd/${fd}`));
        if (m && porInode.has(m[1])) achadas.push({ pid, ...porInode.get(m[1]) });
      } catch {
        // O descritor fechou enquanto se lia.
      }
    }
  }
  return achadas;
}

/** Roda num filho porque os verbos são síncronos. A conexão pega quem escuta em `0.0.0.0` no Windows. */
const ESCOLHER_PORTA = `
const net = require("node:net");
const preferida = Number(process.argv[1]), host = process.argv[2];
const ouvir = (p) => new Promise((ok) => { const s = net.createServer().once("error", () => ok(0)).listen(p, host, () => { const q = s.address().port; s.close(() => ok(q)); }); });
const atende = (p) => new Promise((ok) => { const c = net.connect(p, host).once("connect", () => { c.destroy(); ok(true); }).once("error", () => ok(false)); c.setTimeout(1000, () => { c.destroy(); ok(true); }); });
(async () => process.stdout.write(String((!(await atende(preferida)) && (await ouvir(preferida))) || (await ouvir(0)))))();
`;

/** A porta preferida se estiver livre em 127.0.0.1, senão uma livre que o sistema der. */
export function portaLivre(preferida) {
  const r = spawnSync(process.execPath, ["-e", ESCOLHER_PORTA, String(preferida), ENDERECO_DE_ESCUTA], { encoding: "utf8", timeout: PRAZO_DA_CLI_MS });
  const porta = Number(r.stdout);
  if (r.status !== 0 || !porta) recusar("sem-porta-livre", `não achei porta livre em ${ENDERECO_DE_ESCUTA}: ${String(r.stderr || r.error?.message || "").slice(0, 200)}`);
  return porta;
}

const SONDAS = Object.freeze({
  processos: processosDoSistema,
  porta: portaLivre,
  escutas: escutasDoSistema,
  matar: (pid, sinal) => {
    try {
      process.kill(pid, sinal);
    } catch (e) {
      if (e.code !== "ESRCH") throw e;
    }
  },
});

// ── a linha de comando ───────────────────────────────────────────────────────

/**
 * `{ arquivo, argv, opcoes }` para `spawn` sem `shell: true`. O `.cmd` do Windows só roda pelo
 * `cmd.exe`, então nenhum argumento pode levar o que o `cmd` interpreta (o pedido vai por arquivo).
 */
export function comandoDoBinario(bin, argv) {
  if (!/\.(cmd|bat)$/i.test(bin)) return { arquivo: bin, argv, opcoes: { shell: false } };
  const ruim = [bin, ...argv].find((a) => /["%!^&|<>\r\n]/.test(a));
  if (ruim !== undefined) recusar("argumento-inseguro", `argumento com caractere que o cmd.exe interpreta: ${JSON.stringify(ruim.slice(0, 60))}`);
  const linha = [bin, ...argv].map((a) => `"${a}"`).join(" ");
  return { arquivo: process.env.ComSpec || "cmd.exe", argv: ["/d", "/s", "/c", `"${linha}"`], opcoes: { shell: false, windowsVerbatimArguments: true } };
}

// ── o adaptador ──────────────────────────────────────────────────────────────

/**
 * @param {{ env?: object, porta?: number, sondas?: object, tetoS?: number, prazoDeArranqueMs?: number, verificacao?: (pasta: string) => object }} [opcoes]
 *   `env` é o ambiente de quem chama (lido na hora de cada verbo); `sondas` troca a leitura de
 *   processos, escutas e porta livre no teste. `porta` é a preferida. `verificacao` lê, da pasta, as variáveis de produção e a marca sem
 *   cofre que o projeto declara (`conducao.verificacao`).
 */
export function criarHostOrca({ env = process.env, porta = PORTA_PADRAO, sondas = {}, tetoS = TETO_DA_ESPERA_S, prazoDeArranqueMs = PRAZO_DE_ARRANQUE_MS, verificacao = verificacaoDoProjeto } = {}) {
  const s = { ...SONDAS, ...sondas };
  const casa = () => env.HOME || env.USERPROFILE || os.homedir();
  const perfil = () => path.join(casa(), ".local", "share", "sistoli", "orca-perfil");
  const pastaDoClaude = () => env.CLAUDE_CONFIG_DIR || path.join(casa(), ".claude");
  const bancoDoPerfil = () => path.join(perfil(), "profiles", "local-default", "profile-state.db");

  /** `{ variaveisDeProducao, marcaSemCofre }` do projeto da pasta em uso; cada verbo a carrega. */
  let projeto = null;
  function carregarProjeto(pasta) {
    try {
      projeto = verificacao(pasta ?? process.cwd());
    } catch (e) {
      recusar("sem-lista-de-credencial", `não li a declaração do projeto, então não sei o que é credencial de produção: ${String(e.message).slice(0, 200)}`);
    }
  }
  const daSessaoAberta = () => ({ ...DA_SESSAO, ...(projeto ? { [projeto.marcaSemCofre]: "1" } : {}) });

  /** O ambiente limpo: só o da lista, mais o da sessão. `extra` troca `HOME` na primeira subida. */
  const ambiente = (extra = {}) => ({
    ...Object.fromEntries(HERDADAS.filter((k) => env[k] !== undefined).map((k) => [k, env[k]])),
    CLAUDE_CONFIG_DIR: pastaDoClaude(),
    ORCA_USER_DATA_PATH: perfil(),
    ...daSessaoAberta(),
    ...extra,
  });

  function binario() {
    const bin = env.SISTOLI_ORCA_BIN || path.join(casa(), ".local", "opt", "orca-server", "bin", "orca-ide");
    if (!path.isAbsolute(bin)) recusar("binario-relativo", `SISTOLI_ORCA_BIN tem de ser caminho absoluto, veio ${JSON.stringify(bin)}`);
    const c = comandoDoBinario(bin, ["--version"]);
    const r = spawnSync(c.arquivo, c.argv, { ...c.opcoes, env: ambiente(), encoding: "utf8", timeout: PRAZO_DA_CLI_MS });
    const versao = (r.stdout ?? "").trim();
    if (r.status !== 0 || !SEMVER.test(versao)) recusar("binario-sem-versao", `${bin} --version não saiu semver (exit ${r.status}, ${JSON.stringify(versao.slice(0, 60))})`);
    if (versaoAbaixo(versao, VERSAO_MINIMA)) recusar("binario-antigo", `o Orca achado é o ${versao} (${bin}), e o mínimo é o ${VERSAO_MINIMA}: atualize o Orca e repita`);
    return bin;
  }

  /** Roda um verbo com `--json`. `ok: false` recusa; o exit não zero com JSON bom (o `timed_out`) passa. */
  function cli(bin, argv, { extra, prazo = PRAZO_DA_CLI_MS } = {}) {
    const c = comandoDoBinario(bin, [...argv, "--json"]);
    const r = spawnSync(c.arquivo, c.argv, { ...c.opcoes, env: ambiente(extra), encoding: "utf8", timeout: prazo, maxBuffer: 16 * 1024 * 1024 });
    const nome = argv.slice(0, argv[1]?.startsWith("-") ? 1 : 2).join(" ");
    let j;
    try {
      j = JSON.parse(r.stdout);
    } catch {
      recusar("saida-ilegivel", `\`${nome}\` não devolveu JSON (exit ${r.status}): ${String(r.stderr || r.error?.message || "").slice(0, 200)}`);
    }
    if (j.ok === false) recusar("verbo-recusado", `\`${nome}\` recusou: ${j.error?.code ?? "?"} ${String(j.error?.message ?? "").slice(0, 200)}`);
    return j.result ?? j;
  }

  // ── perfil ──

  function comBanco(fn, { escrita = false } = {}) {
    const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
    const db = new DatabaseSync(bancoDoPerfil(), { readOnly: !escrita });
    try {
      return fn(db);
    } finally {
      db.close();
    }
  }

  const lerAjustes = () => comBanco((db) => JSON.parse(db.prepare("SELECT payload FROM profile_state_documents WHERE domain = 'settings'").get().payload));

  const valorDe = (ajustes, chave) => chave.split(".").reduce((o, k) => o?.[k], ajustes);

  /** Recusa o perfil que não está em `auto` ou com uma trava aberta. */
  function conferirPerfil() {
    if (!existsSync(bancoDoPerfil())) recusar("perfil-ausente", `sem perfil em ${perfil()}: rodar \`preparar()\` antes (sem ele a sessão não nasce em auto)`);
    let ajustes;
    try {
      ajustes = lerAjustes();
    } catch (e) {
      recusar("perfil-ilegivel", `não li os ajustes do perfil, então não sei se abre em auto: ${String(e.message).slice(0, 200)}`);
    }
    const tortos = Object.entries(PERFIL_EXIGIDO).filter(([k, v]) => valorDe(ajustes, k) !== v);
    if (tortos.length) recusar("perfil-fora-de-auto", `o perfil não abre em auto com as travas: ${tortos.map(([k, v]) => `${k} devia ser ${JSON.stringify(v)}, é ${JSON.stringify(valorDe(ajustes, k) ?? null)}`).join("; ")}`);
    conferirCredencial(ajustes.agentDefaultEnv?.claude ?? {}, "o `agentDefaultEnv` do perfil");
  }

  function conferirCredencial(ambienteVisto, onde) {
    const achadas = [...projeto.variaveisDeProducao, CHAVE_DE_API].filter((v) => ambienteVisto?.[v]);
    if (achadas.length) recusar("credencial-de-producao", `${onde} leva credencial de produção (${achadas.join(", ")}): não abro`);
  }

  /**
   * Perfil que ainda não está pronto se prepara. O fora de `auto` com o servidor de pé recusa: o
   * `preparar()` para o servidor, e com ele as conversas vivas.
   */
  function garantirPerfil(pasta) {
    try {
      conferirPerfil();
    } catch (e) {
      const naoPronto = e.codigo === "perfil-ausente" || (e.codigo === "perfil-fora-de-auto" && !arvore().some(ehServe));
      if (!naoPronto) throw e;
      preparar({ pasta });
    }
  }

  // ── configuração do Claude ──

  const pastasDoClaude = () => [...new Set([pastaDoClaude(), path.join(casa(), ".claude")])];

  function copiarConfig() {
    const copia = new Map();
    for (const pasta of pastasDoClaude())
      for (const nome of ARQUIVOS_DO_CLAUDE) {
        const f = path.join(pasta, nome);
        copia.set(f, existsSync(f) ? readFileSync(f) : null);
      }
    return copia;
  }

  /** Restaura o que mudou e devolve, por arquivo, onde ficou a versão sobrescrita. */
  function restaurarConfig(copia) {
    const mudaram = [];
    for (const [f, antes] of copia) {
      const agora = existsSync(f) ? readFileSync(f) : null;
      if (antes === null ? agora === null : agora !== null && antes.equals(agora)) continue;
      let destino = "tinha sido apagado, sem versão a guardar";
      if (agora !== null) {
        const guarda = path.join(perfil(), "config-recusada");
        mkdirSync(guarda, { recursive: true, mode: 0o700 });
        const arquivo = path.join(guarda, `${createHash("sha256").update(f).digest("hex").slice(0, 8)}-${path.basename(f)}`);
        writeFileSync(arquivo, agora, { mode: 0o600 });
        destino = `a versão sobrescrita ficou em ${arquivo}`;
      }
      if (antes === null) rmSync(f, { force: true });
      else writeFileSync(f, antes);
      mudaram.push(`${f}: ${destino}`);
    }
    return mudaram;
  }

  /** Roda `fn` entre a cópia e a conferência; mudou → restaura, chama `desfazer` e recusa. */
  function semTocarAConfig(fn, desfazer = () => {}) {
    const copia = copiarConfig();
    let r, erro;
    try {
      r = fn();
    } catch (e) {
      erro = e;
    }
    const mudaram = restaurarConfig(copia);
    if (mudaram.length) {
      let sessaoViva = erro?.sessaoViva;
      let sobrou = "";
      try {
        desfazer(r);
      } catch (d) {
        sessaoViva = d.sessaoViva ?? sessaoViva;
        sobrou = ` · o desfazer falhou e a sessão pode estar viva: ${d.message}`;
      }
      // A recusa troca de erro, e a marca da sessão que ficou de pé vai junto (T58).
      const recusa = new ErroOrca("config-do-claude-mudou", `adaptador do Orca: a configuração do Claude mudou e foi restaurada (${mudaram.join("; ")}); não sigo${erro ? ` · antes disso: ${erro.message}` : ""}${sobrou}`);
      if (sessaoViva) recusa.sessaoViva = sessaoViva;
      throw recusa;
    }
    if (erro) throw erro;
    return r;
  }

  /**
   * A marca do Orca desktop é de outro dono e fica: quem protege a configuração é `semTocarAConfig`.
   * Recusa só o gancho ou a vista que aponte para dentro do perfil deste adaptador.
   */
  function conferirSemMarcaDoOrca() {
    const normal = (t) => {
      const barras = String(t).replace(/\\+/g, "/");
      return process.platform === "win32" ? barras.toLowerCase() : barras;
    };
    const aqui = normal(perfil()).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const marca = new RegExp(`${aqui}/[^"\\n]*(?:${MARCA_DO_ORCA.source})`);
    for (const [f, conteudo] of copiarConfig())
      if (conteudo && marca.test(normal(conteudo))) recusar("config-do-claude-reescrita", `${f} traz marca do Orca que aponta para o perfil deste adaptador (${perfil()}): tirar essa marca do arquivo antes de abrir`);
  }

  // ── processos ──

  /** A árvore do Orca deste perfil: quem tem o `ORCA_USER_DATA_PATH` dele, o serve anotado e os descendentes. */
  function arvore() {
    const todos = s.processos();
    const meus = new Set();
    for (let p = process.pid; p; p = todos.find((x) => x.pid === p)?.ppid) {
      if (meus.has(p)) break;
      meus.add(p);
    }
    const anotado = lerJson("serve.json").pid;
    const dentro = new Set(todos.filter((p) => p.env?.ORCA_USER_DATA_PATH === perfil() || (p.pid === anotado && p.argv.includes("--bind"))).map((p) => p.pid));
    for (let cresceu = true; cresceu; ) {
      cresceu = false;
      for (const p of todos) if (!dentro.has(p.pid) && dentro.has(p.ppid)) (dentro.add(p.pid), (cresceu = true));
    }
    return todos.filter((p) => dentro.has(p.pid) && !meus.has(p.pid));
  }

  // No Orca real, o `serve` sobe o `orcad-server.js` com as mesmas flags, e é o filho que escuta.
  const ehServe = (p) => p.argv.includes("--bind") && p.argv.some((a) => a === "serve" || /orcad-server\.js$/.test(a));
  const ehClaude = (p) => p.argv.slice(0, 2).some((a) => /(^|[\\/])claude(\.exe|\.js)?$/.test(a) || /claude-code[\\/]cli\.js$/.test(a));

  function daSessao(id, procs, anotados = []) {
    const alvo = new Set(procs.filter((p) => semPrefixo(p.env?.ORCA_AGENT_SESSION_ID ?? "") === id || (anotados.includes(p.pid) && ehClaude(p))).map((p) => p.pid));
    for (let cresceu = true; cresceu; ) {
      cresceu = false;
      for (const p of procs) if (!alvo.has(p.pid) && alvo.has(p.ppid)) (alvo.add(p.pid), (cresceu = true));
    }
    return [...alvo];
  }

  /** TERM, espera, KILL, confere. `restantes()` relê os vivos. */
  function matar(restantes) {
    const mortos = new Set();
    for (const sinal of ["SIGTERM", "SIGKILL"]) {
      for (const pid of restantes()) (mortos.add(pid), s.matar(pid, sinal));
      const limite = Date.now() + PRAZO_PARA_MORRER_MS;
      while (restantes().length && Date.now() < limite) dormir(100);
    }
    const vivos = restantes();
    if (vivos.length) recusar("processo-vivo", `ficou processo vivo depois de encerrar (pid ${vivos.join(", ")})`);
    return [...mortos];
  }

  // ── registro das sessões ──

  function lerJson(nome) {
    try {
      return JSON.parse(readFileSync(path.join(perfil(), nome), "utf8"));
    } catch {
      return {};
    }
  }
  const gravarJson = (nome, o) => writeFileSync(path.join(perfil(), nome), JSON.stringify(o), { mode: 0o600 });
  const anotar = (id, dados) => {
    const r = lerJson("sessoes.json");
    if (dados === null) delete r[id];
    else r[id] = { ...r[id], ...dados };
    gravarJson("sessoes.json", r);
  };

  // ── o servidor ──

  /** Recusa o servidor fora de 127.0.0.1, sem as travas na linha de comando ou com credencial. */
  function conferirServidor(procs = arvore()) {
    const serves = procs.filter(ehServe);
    if (!serves.length) recusar("sem-servidor", "o servidor do Orca deste perfil não está de pé");
    for (const p of serves) {
      const i = p.argv.indexOf("--bind");
      if (p.argv[i + 1] !== ENDERECO_DE_ESCUTA || !p.argv.includes("--no-pairing") || p.argv.includes("--allow-public"))
        recusar("escuta-fora-do-local", `servidor de pé sem \`--bind ${ENDERECO_DE_ESCUTA} --no-pairing\` (ou com \`--allow-public\`): não abro`);
    }
    for (const p of procs) if (p.env) conferirCredencial(p.env, `o processo ${p.pid} do Orca`);
    const semMarca = serves.find((p) => p.env && Object.entries(daSessaoAberta()).some(([k, v]) => p.env[k] !== v));
    if (semMarca) recusar("servidor-alheio", "o servidor de pé não foi aberto por este adaptador (faltam as marcas da sessão): parar antes");
    const escutas = s.escutas(procs.map((p) => p.pid));
    const fora = escutas.filter((e) => e.endereco !== ENDERECO_DE_ESCUTA);
    if (fora.length) recusar("escuta-fora-do-local", `o Orca escuta fora de ${ENDERECO_DE_ESCUTA}: ${fora.map((e) => `${e.endereco}:${e.porta}`).join(", ")}`);
    return escutas;
  }

  /** Escutando ainda não é pronto: contra o Orca real, o `agent hooks off` antes do `ready` é recusado. */
  function runtimePronto(bin, extra) {
    try {
      return cli(bin, ["status"], { extra }).runtime?.state === "ready";
    } catch (e) {
      if (e instanceof ErroOrca) return false;
      throw e;
    }
  }

  /** Sobe o servidor se preciso e espera a escuta e o runtime `ready`; só então se configura ou se abre. */
  function garantirServidor(bin, extra) {
    if (!arvore().some(ehServe)) {
      mkdirSync(perfil(), { recursive: true, mode: 0o700 });
      const livre = s.porta(porta);
      const c = comandoDoBinario(bin, ["serve", "--bind", ENDERECO_DE_ESCUTA, "--no-pairing", "--port", String(livre)]);
      const saida = openSync(path.join(perfil(), "serve.log"), "a", 0o600);
      try {
        const filho = spawn(c.arquivo, c.argv, { ...c.opcoes, env: ambiente(extra), cwd: perfil(), detached: true, stdio: ["ignore", saida, saida] });
        filho.on("error", () => {});
        filho.unref();
        gravarJson("serve.json", { pid: filho.pid, porta: livre });
      } finally {
        closeSync(saida);
      }
    }
    const limite = Date.now() + prazoDeArranqueMs;
    for (;;) {
      const procs = arvore();
      if (procs.some(ehServe) && s.escutas(procs.map((p) => p.pid)).length && runtimePronto(bin, extra)) break;
      if (Date.now() > limite) {
        parar();
        recusar("servidor-nao-subiu", `o servidor não escutou em ${prazoDeArranqueMs} ms (ver ${path.join(perfil(), "serve.log")})`);
      }
      dormir(100);
    }
    try {
      conferirServidor();
    } catch (e) {
      parar();
      throw e;
    }
  }

  /** Para o servidor e tudo abaixo dele (parar só o `serve` deixa daemon e `claude` vivos, T21 §6). */
  function parar() {
    const mortos = matar(() => arvore().map((p) => p.pid));
    rmSync(path.join(perfil(), "serve.json"), { force: true });
    rmSync(path.join(perfil(), "sessoes.json"), { force: true });
    return { ferramenta: "parar", mortos };
  }

  /**
   * Cria o perfil: primeira subida com `HOME` e `CLAUDE_CONFIG_DIR` falsos (o Orca instala gancho na
   * configuração do Claude ao subir), `agent hooks off`, para, e grava o modo e as travas parado.
   */
  function preparar({ pasta } = {}) {
    carregarProjeto(pasta);
    const bin = binario();
    return semTocarAConfig(() => {
      parar();
      if (!existsSync(bancoDoPerfil())) {
        const falsa = path.join(perfil(), "primeira-subida");
        mkdirSync(path.join(falsa, ".claude"), { recursive: true, mode: 0o700 });
        const extra = { HOME: falsa, USERPROFILE: falsa, CLAUDE_CONFIG_DIR: path.join(falsa, ".claude") };
        try {
          garantirServidor(bin, extra);
          cli(bin, ["agent", "hooks", "off"], { extra });
        } finally {
          parar();
        }
      }
      comBanco(
        (db) => {
          const linha = db.prepare("SELECT payload FROM profile_state_documents WHERE domain = 'settings'").get();
          const ajustes = JSON.parse(linha.payload);
          for (const [chave, valor] of Object.entries(PERFIL_EXIGIDO)) {
            const partes = chave.split(".");
            const ultima = partes.pop();
            let o = ajustes;
            for (const k of partes) o = o[k] ??= {};
            o[ultima] = valor;
          }
          const payload = JSON.stringify(ajustes);
          // `revision` fica: o Orca real recusa o perfil com documento de revisão acima da global ("corrupt-document").
          db.prepare("UPDATE profile_state_documents SET payload = ?, content_hash = ? WHERE domain = 'settings'").run(payload, createHash("sha256").update(payload).digest("hex"));
        },
        { escrita: true },
      );
      conferirPerfil();
      return { ferramenta: "preparar", perfil: perfil() };
    });
  }

  // ── transcript ──

  const pastaDoTranscript = (pasta) => path.join(pastaDoClaude(), "projects", pasta.replace(/[^A-Za-z0-9]/g, "-"));

  function transcripts(pasta) {
    const dir = pastaDoTranscript(pasta);
    if (!existsSync(dir)) return new Map();
    return new Map(readdirSync(dir).filter((n) => n.endsWith(".jsonl")).map((n) => [path.join(dir, n), statSync(path.join(dir, n)).size]));
  }

  /** O `permissionMode` do transcript novo que traz o pedido tem de ser `auto`, e só `auto`. */
  function provarAuto(pasta, antes, texto) {
    const trecho = JSON.stringify(texto).slice(1, -1);
    const limite = Date.now() + prazoDeArranqueMs;
    for (;;) {
      for (const f of transcripts(pasta).keys()) {
        if (antes.has(f)) continue;
        const corpo = readFileSync(f, "utf8");
        if (!corpo.includes(trecho)) continue;
        const modos = [...corpo.matchAll(/"permissionMode":"([^"]*)"/g)].map((m) => m[1]);
        const outro = modos.find((m) => m !== "auto");
        if (outro) recusar("sem-auto", `a sessão nasceu em \`${outro}\`, não em auto`);
        if (modos.length) return;
      }
      if (Date.now() > limite) recusar("sem-auto", "nenhum transcript do Claude provou o modo auto: não deixo a sessão aberta");
      dormir(100);
    }
  }

  // ── os quatro verbos ──

  function enviar(bin, id, texto) {
    if (typeof texto !== "string" || !texto.trim()) recusar("mensagem-vazia", "mensagem vazia");
    if (texto.startsWith("-")) recusar("mensagem-ambigua", "mensagem que começa com `-` se leria como opção do orca-ide");
    let corpo = texto;
    if (/\.(cmd|bat)$/i.test(bin)) {
      const pasta = path.join(perfil(), "pedidos");
      mkdirSync(pasta, { recursive: true, mode: 0o700 });
      const arq = path.join(pasta, `${createHash("sha256").update(texto).digest("hex").slice(0, 16)}.md`);
      writeFileSync(arq, texto, { mode: 0o600 });
      corpo = `Leia o arquivo ${arq} e siga o que ele pede.`;
    }
    const r = cli(bin, ["agent", "send", comPrefixo(id), "--text", corpo]);
    const requestId = r.receipt?.requestId;
    if (r.status !== "accepted" || !requestId) recusar("mensagem-nao-aceita", `o Orca não aceitou a mensagem (status ${r.status ?? "?"})`);
    return { requestId, corpo };
  }

  function encerrar({ acao, nonce, id }) {
    if (!id) recusar("sem-id", "encerrar sem id de sessão");
    const sessao = semPrefixo(id);
    return semTocarAConfig(() => {
      const anotada = lerJson("sessoes.json")[sessao];
      const procs = arvore();
      if (procs.some((p) => !p.env && ehClaude(p)) && !anotada?.pids?.length) recusar("nao-confirmado", `não sei qual processo é da sessão ${sessao}: parar o Orca (\`parar()\`) e conferir`);
      const mortos = matar(() => daSessao(sessao, arvore(), anotada?.pids));
      if (existsSync(perfil())) anotar(sessao, null);
      // `matar` só volta com o processo fora: a árvore em que ele estava já pode sair.
      return { ferramenta: "encerrar", acao, nonce, id: sessao, mortos, ...removerArvoreDaOperaria(anotada?.pasta) };
    });
  }

  function abrir({ acao, nonce, pedido, pasta, modelo, esforco }) {
    if (typeof pasta !== "string" || !path.isAbsolute(pasta)) recusar("pasta-relativa", `pasta tem de ser absoluta, veio ${JSON.stringify(pasta)}`);
    if (typeof modelo !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._[\]-]*$/.test(modelo)) recusar("modelo-invalido", `modelo inválido: ${JSON.stringify(modelo)}`);
    if (esforco && !ESFORCOS.includes(esforco)) recusar("esforco-invalido", `esforço inválido: ${JSON.stringify(esforco)}`);
    carregarProjeto(pasta);
    const bin = binario();
    conferirSemMarcaDoOrca();
    garantirPerfil(pasta);
    let id = null;
    const desfazer = () => {
      if (!id) return;
      try {
        encerrar({ id });
      } catch (d) {
        d.sessaoViva = id;
        throw d;
      }
    };
    return semTocarAConfig(() => {
      garantirServidor(bin);
      // A pasta pode já estar registrada: a recusa do `repo add` não decide nada, o `launch` decide.
      try {
        cli(bin, ["repo", "add", "--path", pasta]);
      } catch (e) {
        if (!(e instanceof ErroOrca)) throw e;
      }
      const antes = transcripts(pasta);
      const claudes = new Set(arvore().filter(ehClaude).map((p) => p.pid));
      const lancada = cli(bin, ["agent", "launch", "--agent", "claude", "--model", modelo, ...(esforco ? ["--effort", esforco] : []), "--surface", "chat", "--worktree", `path:${pasta}`]);
      id = lancada.outcome?.sessionId ?? null;
      // Onde o ambiente do processo não se lê (Windows), só o pid anotado diz qual é a sessão: anota-se
      // antes de qualquer passo que possa recusar, ou o `desfazer` não a alcança.
      // Pid anotado é morto sem mais conferência: fica fora quem o ambiente diz ser de outra conversa.
      const novos = (procs = arvore()) =>
        procs.filter((p) => ehClaude(p) && !claudes.has(p.pid) && (!p.env || semPrefixo(p.env.ORCA_AGENT_SESSION_ID ?? "") === semPrefixo(id))).map((p) => p.pid);
      try {
        if (!id || lancada.outcome.kind !== "structured") recusar("sem-sessao", `o launch não devolveu conversa (kind ${lancada.outcome?.kind ?? "?"})`);
        const { requestId, corpo } = enviar(bin, id, pedido);
        provarAuto(pasta, antes, corpo);
        const procs = arvore();
        const pids = novos(procs);
        anotar(id, { requestId, pasta, pids });
        for (const pid of daSessao(id, procs, pids)) conferirCredencial(procs.find((p) => p.pid === pid)?.env, "a sessão aberta");
        return { ferramenta: "orca-ide agent launch", acao, nonce, id, requestId, pasta, modelo, ...(esforco ? { esforco } : {}) };
      } catch (e) {
        try {
          // Sem `pasta`: a árvore é de quem a criou, e o `desfazer` do preparo a solta.
          if (id) anotar(id, { pids: novos() });
          desfazer();
        } catch (d) {
          // A recusa original é o que se conserta; a falha do desfazer vai junto, com a sessão que ficou.
          e.sessaoViva = id;
          // A pasta vai anotada para o encerramento seguinte remover a árvore, ou avisar que ela ficou.
          try {
            anotar(id, { pasta });
          } catch (g) {
            e.message += ` · a pasta da sessão não foi anotada: ${g.message}`;
          }
          e.message += ` · o desfazer falhou e a sessão ${id} pode estar viva: ${d.message}`;
        }
        id = null;
        throw e;
      }
    }, desfazer);
  }

  /** Repete o `agent wait` até o teto; o desfecho é o `outcome`, nunca o exit (T21 §2). */
  function acompanhar({ id, requestId, semEspera = false }) {
    if (!id) recusar("sem-id", "acompanhar sem id de sessão");
    const bin = binario();
    const sessao = semPrefixo(id);
    const recibo = requestId ?? lerJson("sessoes.json")[sessao]?.requestId;
    const estadoAgora = () => achar(cli(bin, ["agent", "show", comPrefixo(sessao)]), "state") ?? "desconhecido";
    if (semEspera) {
      const estado = estadoAgora();
      return { ferramenta: "orca-ide agent show", id: sessao, estado, leitura: Object.hasOwn(LEITURA_DO_ESTADO, estado) ? LEITURA_DO_ESTADO[estado] : "ilegivel" };
    }
    if (!recibo) return { ferramenta: "orca-ide agent show", id: sessao, estado: estadoAgora() };
    const base = { ferramenta: "orca-ide agent wait", id: sessao, requestId: recibo };
    const limite = Date.now() + tetoS * 1000;
    for (;;) {
      const passo = Math.max(1, Math.min(PASSO_DA_ESPERA_S, Math.ceil((limite - Date.now()) / 1000)));
      const r = cli(bin, ["agent", "wait", recibo, "--timeout", String(passo)], { prazo: passo * 1000 + PRAZO_DA_CLI_MS });
      if (r.status === "done") return { ...base, estado: "done", desfecho: r.outcome === "success" ? "success" : "failure" };
      if (r.status !== "timed_out") return { ...base, estado: r.status ?? "desconhecido", motivo: r.reason };
      const estado = estadoAgora();
      if (estado === "blocked" || estado === "waiting") return { ...base, estado };
      if (Date.now() >= limite) return { ...base, estado: "timed_out" };
    }
  }

  function avisar({ acao, nonce, id, mensagem }) {
    if (!id) recusar("sem-id", "avisar sem id de sessão");
    const sessao = semPrefixo(id);
    carregarProjeto(lerJson("sessoes.json")[sessao]?.pasta);
    const bin = binario();
    conferirPerfil();
    conferirServidor();
    const { requestId } = enviar(bin, sessao, mensagem);
    anotar(sessao, { requestId });
    return { ferramenta: "orca-ide agent send", acao, nonce, id: sessao, requestId };
  }

  return exigirAdaptador(
    Object.freeze({
      nome: "orca",
      // T21 §4: o `agent list` não traz mãe nem profundidade, e não há inscrição em eventos de proposta.
      naoDa: Object.freeze(["linhagem", "maestra", "inscrita"]),
      pastaDeConfig: ".claude",
      presente: (e) => Boolean(e.ORCA_AGENT_SESSION_ID),
      abrir,
      acompanhar,
      avisar,
      encerrar,
      preparar,
      parar,
    }),
  );
}

export const hostOrca = criarHostOrca();
