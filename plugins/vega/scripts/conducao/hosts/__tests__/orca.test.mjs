/**
 * orca.test.mjs — o adaptador de host do Orca contra um `orca-ide` falso (VEGA-43 T22).
 *
 * O falso entra por `SISTOLI_ORCA_BIN`: sobe um servidor que escuta de verdade, cria o perfil com os
 * ajustes de fábrica e um processo `claude` por conversa, para as sondas de `/proc` rodarem sem troca.
 * O formato do perfil e dos retornos é o medido em T21 e conferido contra o Orca 1.4.319.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pastaTemporaria } from "../../../testes/pasta-temporaria.mjs";
import { comandoDoBinario, criarHostOrca, PRAZO_DE_ARRANQUE_MS, processosDoSistema } from "../orca.mjs";
import { verificacaoDoProjeto } from "../../adaptador.mjs";
import { aceitacaoComum } from "../aceitacao.mjs";
import { camposQueDa } from "../porta.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(AQUI, "..", "..", "..", "..");
const REPO = path.resolve(PLUGIN, "..", "..", "..");
const DECLARACAO = path.join(REPO, ".vega", "declaracao.json");
/** A lista que o projeto declararia; o plugin não nomeia as variáveis de projeto nenhum. */
const PROJETO = Object.freeze({ marcaSemCofre: "MARCA_SEM_COFRE", variaveisDeProducao: ["BANCO_TOKEN", "BANCO_URL", "BANCO_CHAVE", "DEPLOY_TOKEN"] });
const verificacao = () => PROJETO;
/**
 * Prazo do servidor falso. Sozinho ele sobe em menos de 1 s, mas com a máquina do CI cheia passou de 4 s
 * e reprovou a main (rodada 51797684192, 25/12/2026). Folga só custa tempo quando ele não sobe.
 */
const PRAZO_DO_FALSO_MS = 60_000;
/** Só para a sessão que não diz o modo: a recusa dela gasta o prazo inteiro. */
const PRAZO_DA_RECUSA_MS = 15_000;
const fora = process.platform !== "linux" && "o falso usa shebang e /proc";

/** O corpo do `orca-ide` falso (CommonJS: o arquivo não tem extensão). */
const FALSO = String.raw`
const fs = require("node:fs"), path = require("node:path"), net = require("node:net"), crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const aqui = __dirname, argv = process.argv.slice(2), env = process.env;
const ler = (n, d) => { try { return JSON.parse(fs.readFileSync(path.join(aqui, n), "utf8")); } catch { return d; } };
const gravar = (n, o) => fs.writeFileSync(path.join(aqui, n), JSON.stringify(o));
const cfg = ler("cfg.json", {});
fs.appendFileSync(path.join(aqui, "chamadas.jsonl"), JSON.stringify({ argv, env }) + "\n");
const sai = (result, codigo = 0) => { process.stdout.write(JSON.stringify({ ok: true, result })); process.exit(codigo); };
const depois = (f) => argv[argv.indexOf(f) + 1];
if (argv[0] === "--version") { console.log(cfg.versao ?? "1.4.319"); process.exit(0); }
else if (argv[0] === "serve") {
  const dir = path.join(env.ORCA_USER_DATA_PATH, "profiles", "local-default");
  fs.mkdirSync(dir, { recursive: true });
  const banco = path.join(dir, "profile-state.db");
  if (!fs.existsSync(banco)) {
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(banco);
    db.exec("CREATE TABLE profile_state_documents (domain TEXT PRIMARY KEY, payload TEXT, revision INTEGER, content_hash TEXT)");
    const payload = JSON.stringify({ agentStatusHooksEnabled: true, nativeChatPermissionMode: "full-access", agentPermissionDefault: "full-access", agentPermissionOverrides: { claude: "own" }, orchestrationCoordinatorApprovalsEnabled: false, claudeOAuthUsageEnabled: true });
    db.prepare("INSERT INTO profile_state_documents VALUES ('settings', ?, 4, ?)").run(payload, crypto.createHash("sha256").update(payload).digest("hex"));
    db.close();
  }
  if (cfg.serveEscreveNaConfig) { fs.mkdirSync(env.CLAUDE_CONFIG_DIR, { recursive: true }); fs.writeFileSync(path.join(env.CLAUDE_CONFIG_DIR, "settings.json"), cfg.serveEscreveNaConfig); }
  if (cfg.naoEscuta) setInterval(() => {}, 1000);
  else net.createServer().listen(0, cfg.escuta ?? depois("--bind"));
}
else if (argv[0] === "status") sai({ runtime: { state: "ready" } });
else if (argv[0] === "repo" || argv[1] === "hooks") sai({});
else if (argv[1] === "launch") {
  const id = crypto.randomUUID();
  const kind = cfg.kind ?? "structured";
  const s = ler("sessoes.json", {}); s[id] = depois("--worktree").replace(/^path:/, ""); gravar("sessoes.json", s);
  spawn(process.execPath, [path.join(aqui, "claude")], { detached: true, stdio: "ignore", env: { ...env, ORCA_AGENT_SESSION_ID: id, ...(cfg.envDaSessao ?? {}) } }).unref();
  sai({ outcome: { kind, sessionId: id } });
}
else if (argv[1] === "send") {
  const id = argv[2].replace("orca_session_id:", "");
  const texto = depois("--text");
  const pasta = ler("sessoes.json", {})[id];
  if (cfg.alheiaNoSend) spawn(process.execPath, [path.join(aqui, "claude")], { detached: true, stdio: "ignore", env: { ...env, ORCA_AGENT_SESSION_ID: cfg.alheiaNoSend } }).unref();
  if (pasta && cfg.permissionMode !== null) {
    const dir = path.join(env.CLAUDE_CONFIG_DIR, "projects", pasta.replace(/[^A-Za-z0-9]/g, "-"));
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, id + ".jsonl"), JSON.stringify({ type: "user", entrypoint: "orca", permissionMode: cfg.permissionMode ?? "auto", message: { content: texto } }) + "\n");
  }
  sai({ status: "accepted", receipt: { requestId: "req-" + crypto.randomUUID() } });
}
else if (argv[1] === "wait") {
  const fila = ler("wait.json", [{ status: "done", outcome: "success" }]);
  const r = fila.length > 1 ? fila.shift() : fila[0]; gravar("wait.json", fila);
  sai(r, r.status === "timed_out" ? 2 : 0);
}
else if (argv[1] === "show") sai({ agent: { state: cfg.estado ?? "done" } });
else { process.stdout.write(JSON.stringify({ ok: false, error: { code: "unknown" } })); process.exit(1); }
`;

const abertos = [];
after(() => {
  for (const c of abertos) {
    try {
      c.host.parar();
    } catch {
      // A limpeza não derruba a suíte.
    }
  }
});

/** Casa, `orca-ide` falso e árvore de trabalho próprios de um teste. */
function cena({ cfg = {}, env = {}, preparar = true, config = '{"a":1}\n', sondas, prazo = PRAZO_DO_FALSO_MS } = {}) {
  const casa = pastaTemporaria("orca-casa-");
  const dir = pastaTemporaria("orca-falso-");
  const bin = path.join(dir, "orca-ide");
  writeFileSync(bin, `#!${process.execPath}\n${FALSO}`);
  chmodSync(bin, 0o755);
  writeFileSync(path.join(dir, "claude"), "setInterval(() => {}, 1000);\n");
  const ajustarCfg = (o) => writeFileSync(path.join(dir, "cfg.json"), JSON.stringify(o));
  ajustarCfg({});
  const settings = path.join(casa, ".claude", "settings.json");
  mkdirSync(path.dirname(settings), { recursive: true });
  writeFileSync(settings, config);
  const pasta = pastaTemporaria("orca-arvore-");
  const ambiente = { HOME: casa, PATH: process.env.PATH, SISTOLI_ORCA_BIN: bin, ...env };
  const criar = (prazoDeArranqueMs) => criarHostOrca({ env: ambiente, prazoDeArranqueMs, verificacao, ...(sondas ? { sondas } : {}) });
  const host = criar(prazo);
  const perfil = path.join(casa, ".local", "share", "sistoli", "orca-perfil");
  const c = {
    casa,
    dir,
    bin,
    pasta,
    perfil,
    host,
    ambiente,
    settings,
    ajustarCfg,
    abrir: (extra = {}) => host.abrir({ acao: "criar-condutora", nonce: "n1", pedido: "faça a task", pasta, modelo: "opus", esforco: "high", ...extra }),
    chamadas: () => readFileSync(path.join(dir, "chamadas.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)),
    vivos: (sessao) => processosDoSistema().filter((p) => p.env?.ORCA_USER_DATA_PATH === perfil && (sessao === undefined || p.env.ORCA_AGENT_SESSION_ID === sessao)),
  };
  abertos.push(c);
  if (preparar) criar(PRAZO_DO_FALSO_MS).preparar();
  ajustarCfg(cfg);
  return c;
}

/** Troca ajustes do perfil já criado. */
function ajustarPerfil(c, mudanca) {
  const db = new DatabaseSync(path.join(c.perfil, "profiles", "local-default", "profile-state.db"));
  const { payload } = db.prepare("SELECT payload FROM profile_state_documents").get();
  db.prepare("UPDATE profile_state_documents SET payload = ?").run(JSON.stringify({ ...JSON.parse(payload), ...mudanca }));
  db.close();
}

/** Um servidor que não saiu deste adaptador, no mesmo perfil. */
async function servidorAlheio(c, { bind = "127.0.0.1", env = {}, flags = ["--no-pairing"] } = {}) {
  const filho = spawn(c.bin, ["serve", "--bind", bind, ...flags], { env: { PATH: process.env.PATH, ORCA_USER_DATA_PATH: c.perfil, SISTOLI_AGENTE: "orca", SISTOLI_HOST: "orca", MARCA_SEM_COFRE: "1", ...env }, stdio: "ignore" });
  filho.unref();
  while (!c.vivos().some((p) => p.pid === filho.pid && p.argv.includes("--bind"))) await new Promise((r) => setTimeout(r, 20));
  await new Promise((r) => setTimeout(r, 300));
}

test("o adaptador do Orca recusa abrir sem auto, com escuta fora de 127.0.0.1 ou com credencial de produção", { skip: fora }, async () => {
  // sem auto: perfil fora de auto com o servidor de pé (prepará-lo o pararia), e sessão que nasce noutro modo
  const torto = cena();
  ajustarPerfil(torto, { agentPermissionOverrides: { claude: "own" } });
  await servidorAlheio(torto);
  assert.throws(() => torto.abrir(), { codigo: "perfil-fora-de-auto", message: /agentPermissionOverrides\.claude/ });
  assert.ok(!torto.chamadas().some((x) => x.argv[1] === "launch"), "nada se abre");

  for (const permissionMode of ["default", "bypassPermissions", null]) {
    const c = cena({ cfg: { permissionMode }, prazo: permissionMode === null ? PRAZO_DA_RECUSA_MS : PRAZO_DO_FALSO_MS });
    assert.throws(() => c.abrir(), { codigo: "sem-auto" }, String(permissionMode));
    assert.equal(c.vivos().filter((p) => p.env.ORCA_AGENT_SESSION_ID).length, 0, "nenhuma conversa fica viva");
  }

  // escuta fora de 127.0.0.1: o que o servidor abre de fato, e o que já estava de pé
  const exposto = cena({ cfg: { escuta: "0.0.0.0" } });
  assert.throws(() => exposto.abrir(), { codigo: "escuta-fora-do-local", message: /0\.0\.0\.0/ });
  assert.equal(exposto.vivos().length, 0, "o servidor exposto é parado");

  for (const alheio of [{ bind: "0.0.0.0" }, { flags: ["--no-pairing", "--allow-public"] }, { flags: [] }]) {
    const c = cena();
    await servidorAlheio(c, alheio);
    assert.throws(() => c.abrir(), { codigo: "escuta-fora-do-local" }, JSON.stringify(alheio));
    assert.ok(!c.chamadas().some((x) => x.argv[1] === "launch"), "nada se abre");
  }

  // credencial de produção: no servidor de pé, no perfil e na sessão que nasceu
  const comChave = cena();
  await servidorAlheio(comChave, { env: { BANCO_CHAVE: "x" } });
  assert.throws(() => comChave.abrir(), { codigo: "credencial-de-producao", message: /BANCO_CHAVE/ });

  const noPerfil = cena();
  ajustarPerfil(noPerfil, { agentDefaultEnv: { claude: { DEPLOY_TOKEN: "x" } } });
  assert.throws(() => noPerfil.abrir(), { codigo: "credencial-de-producao" });

  const naSessao = cena({ cfg: { envDaSessao: { BANCO_URL: "x" } } });
  assert.throws(() => naSessao.abrir(), { codigo: "credencial-de-producao" });
  assert.equal(naSessao.vivos().filter((p) => p.env.ORCA_AGENT_SESSION_ID).length, 0);
});

test("o abrir prepara o perfil que ainda não está pronto e abre em auto", { skip: fora }, () => {
  const semPerfil = cena({ preparar: false });
  assert.equal(semPerfil.abrir().ferramenta, "orca-ide agent launch");

  const torto = cena();
  ajustarPerfil(torto, { agentPermissionOverrides: { claude: "own" } });
  assert.equal(torto.abrir().ferramenta, "orca-ide agent launch");
});

test("preparar grava o modo e as travas no perfil, sem mexer na revisão do documento", { skip: fora }, () => {
  const c = cena();
  const db = new DatabaseSync(path.join(c.perfil, "profiles", "local-default", "profile-state.db"));
  const linha = db.prepare("SELECT payload, revision FROM profile_state_documents").get();
  db.close();
  const a = JSON.parse(linha.payload);
  assert.deepEqual(
    [a.agentStatusHooksEnabled, a.nativeChatPermissionMode, a.agentPermissionDefault, a.agentPermissionOverrides.claude, a.claudeOAuthUsageEnabled, a.orchestrationCoordinatorApprovalsEnabled],
    [false, "auto", "auto", "auto", false, false],
  );
  assert.equal(linha.revision, 4, "o Orca real recusa documento de revisão acima da global");
  const primeira = c.chamadas().find((x) => x.argv[0] === "serve");
  assert.ok(primeira.env.HOME.startsWith(c.perfil), "a primeira subida usa HOME falso");
  assert.ok(primeira.env.CLAUDE_CONFIG_DIR.startsWith(c.perfil));
  assert.equal(c.vivos().length, 0);
});

test("o pedido com crase, $(...) e ; chega literal ao host, e a sessão leva as marcas e nenhuma credencial", { skip: fora }, () => {
  const c = cena({ env: { BANCO_TOKEN: "x", ANTHROPIC_API_KEY: "x", GH_TOKEN: "x" } });
  const pedido = "## task\nrode `id`; $(touch /tmp/nao) && \"aspas\" | 'simples' > x";
  const r = c.abrir({ pedido });
  assert.equal(r.ferramenta, "orca-ide agent launch");
  const envio = c.chamadas().find((x) => x.argv[1] === "send");
  assert.equal(envio.argv[envio.argv.indexOf("--text") + 1], pedido);
  const launch = c.chamadas().find((x) => x.argv[1] === "launch");
  assert.deepEqual(launch.argv.slice(0, 9), ["agent", "launch", "--agent", "claude", "--model", "opus", "--effort", "high", "--surface"]);
  for (const x of c.chamadas().filter((y) => y.argv[0] !== "--version")) {
    assert.equal(x.env.SISTOLI_AGENTE, "orca");
    assert.equal(x.env.SISTOLI_HOST, "orca");
    for (const v of ["BANCO_TOKEN", "ANTHROPIC_API_KEY", "GH_TOKEN"]) assert.equal(x.env[v], undefined, v);
    assert.equal(x.env.MARCA_SEM_COFRE, "1");
  }
  const serve = c.chamadas().filter((x) => x.argv[0] === "serve").at(-1);
  assert.deepEqual(serve.argv.slice(0, 4), ["serve", "--bind", "127.0.0.1", "--no-pairing"]);
});

test("a configuração do Claude que muda é restaurada e o adaptador recusa abrir", { skip: fora }, () => {
  const c = cena({ cfg: { serveEscreveNaConfig: '{"hooks":"do orca"}' } });
  assert.throws(() => c.abrir(), { codigo: "config-do-claude-mudou" });
  assert.equal(readFileSync(c.settings, "utf8"), '{"a":1}\n');
  assert.equal(c.vivos().filter((p) => p.env.ORCA_AGENT_SESSION_ID).length, 0);

  // a mensagem diz onde ficou a versão que a restauração sobrescreveu
  const dita = cena({ cfg: { serveEscreveNaConfig: '{"hooks":"do orca"}' } });
  let mensagem = "";
  assert.throws(() => dita.abrir(), (e) => ((mensagem = e.message), e.codigo === "config-do-claude-mudou"));
  const guardada = /a versão sobrescrita ficou em ([^;)]+)/.exec(mensagem)?.[1];
  assert.equal(readFileSync(guardada, "utf8"), '{"hooks":"do orca"}');
});

test("acompanhar repete o agent wait até o desfecho, que vem do outcome e não do exit", { skip: fora }, () => {
  const c = cena();
  const { id } = c.abrir();
  writeFileSync(path.join(c.dir, "wait.json"), JSON.stringify([{ status: "timed_out" }, { status: "timed_out" }, { status: "done", outcome: "failure" }]));
  const r = c.host.acompanhar({ id });
  assert.deepEqual([r.estado, r.desfecho], ["done", "failure"]);
  assert.equal(c.chamadas().filter((x) => x.argv[1] === "wait").length, 3);

  c.ajustarCfg({ estado: "blocked" });
  writeFileSync(path.join(c.dir, "wait.json"), JSON.stringify([{ status: "timed_out" }]));
  assert.equal(c.host.acompanhar({ id }).estado, "blocked", "parada em permissão volta já");

  c.ajustarCfg({});
  const curto = criarHostOrca({ env: c.ambiente, tetoS: 0, verificacao });
  assert.equal(curto.acompanhar({ id }).estado, "timed_out");
});

test("encerrar mata o processo claude da sessão, confere, e não toca a outra", { skip: fora }, () => {
  const c = cena();
  const a = c.abrir();
  const b = c.abrir({ pedido: "outra task" });
  assert.equal(c.vivos(a.id).length, 1);
  const r = c.host.encerrar({ acao: "arquivar", nonce: "n2", id: a.id });
  assert.equal(r.mortos.length, 1);
  assert.equal(c.vivos(a.id).length, 0);
  assert.equal(c.vivos(b.id).length, 1);
  c.host.parar();
  assert.equal(c.vivos().length, 0, "parar leva o servidor e o que sobrou");
  assert.throws(() => c.host.avisar({ id: b.id, mensagem: "oi" }), { codigo: "sem-servidor" });
});

test("o abrir recusado não deixa a sessão viva, nem onde o ambiente do processo não se lê", { skip: fora }, () => {
  // Como no Windows: a conversa não entrega o ambiente e é filha do `serve` (o falso a solta órfã), então
  // só o pid anotado diz qual é a sessão.
  const semAmbiente = {
    processos: () => {
      const todos = processosDoSistema();
      const serve = (perfil) => todos.find((p) => p.argv.includes("--bind") && p.env?.ORCA_USER_DATA_PATH === perfil);
      return todos.map((p) => (p.env?.ORCA_AGENT_SESSION_ID ? { ...p, env: null, ppid: serve(p.env.ORCA_USER_DATA_PATH)?.pid } : p));
    },
  };
  for (const [cfg, codigo] of [[{ permissionMode: "bypassPermissions" }, "sem-auto"], [{ kind: "terminal" }, "sem-sessao"]]) {
    for (const sondas of [undefined, semAmbiente]) {
      const c = cena({ cfg, sondas });
      assert.throws(() => c.abrir(), { codigo }, `${codigo} ${sondas ? "sem ambiente" : "com ambiente"}`);
      assert.equal(c.vivos().filter((p) => p.env.ORCA_AGENT_SESSION_ID).length, 0, "nenhuma conversa fica viva");
    }
  }
  // A conversa de outra abertura que nasce no mesmo perfil durante a espera não é desta recusa.
  const vizinha = cena({ cfg: { permissionMode: "bypassPermissions", alheiaNoSend: "alheia" } });
  assert.throws(() => vizinha.abrir(), { codigo: "sem-auto" });
  assert.equal(vizinha.vivos("alheia").length, 1, "a conversa alheia fica de pé");
});

test("o adaptador do Orca passa na aceitação comum e deixa a configuração do Claude igual à de antes", { skip: fora }, () => {
  const c = cena();
  const antes = readFileSync(c.settings);
  // A sessão do Orca é o Claude Code: a trava dela é o mesmo gancho do plugin (medição de 22/12 §1 #9).
  const grupo = JSON.parse(readFileSync(path.join(PLUGIN, "hooks", "hooks.json"), "utf8")).hooks.PreToolUse.find((g) => g.hooks.some((h) => h.command.includes("operaria-alcance-guard.js")));
  const gancho = grupo.hooks.find((h) => h.command.includes("operaria-alcance-guard.js"));
  const comando = gancho.command;
  const ferramentaProibida = "mcp__claude-code-remote__archive_session";
  const rodar = (raiz) => {
    const env = { ...process.env, SISTOLI_HOST: "orca" };
    delete env.CLAUDE_PROJECT_DIR;
    const r = spawnSync("sh", ["-c", comando.replaceAll("${CLAUDE_PLUGIN_ROOT}", raiz)], { input: JSON.stringify({ tool_name: ferramentaProibida, tool_input: { session_id: "session_x" } }), encoding: "utf8", env });
    return { recusou: r.status === 2 || /"permissionDecision":"deny"/.test(r.stdout) || (r.status !== 0 && gancho.onFailure === "block") };
  };
  // A porta é síncrona e o `pasta` da amostra é fictício: o falso não exige que exista.
  const r = aceitacaoComum({ adaptador: c.host, trava: { ferramentaProibida, comGanchoBom: () => rodar(PLUGIN), comGanchoQuebrado: () => rodar(path.join(PLUGIN, "nao-existe")) } });
  assert.deepEqual(r.resultados.filter((x) => !x.ok), []);
  assert.equal(r.resultados.length, 7);
  assert.deepEqual(readFileSync(c.settings), antes);
  assert.deepEqual(camposQueDa(c.host), ["statusBucket", "sessaoMaestra"]);
});

test("o binário é absoluto e semver, e o .cmd não passa caractere de shell", { skip: fora }, () => {
  const relativo = cena({ preparar: false, env: { SISTOLI_ORCA_BIN: "orca-ide" } });
  assert.throws(() => relativo.abrir(), { codigo: "binario-relativo" });
  const semVersao = cena({ preparar: false });
  semVersao.ajustarCfg({ versao: "leitor de tela" });
  assert.throws(() => semVersao.abrir(), { codigo: "binario-sem-versao" });
  assert.deepEqual(comandoDoBinario("/o/orca-ide", ["a b", "$(x)"]), { arquivo: "/o/orca-ide", argv: ["a b", "$(x)"], opcoes: { shell: false } });
  assert.equal(comandoDoBinario("C:\\o\\orca.cmd", ["agent", "send"]).opcoes.shell, false);
  assert.throws(() => comandoDoBinario("C:\\o\\orca.cmd", ["a & del x"]), { codigo: "argumento-inseguro" });
});

test("a lista de credencial vem da declaração do projeto da pasta, e sem lê-la não se abre", { skip: fora || (!existsSync(DECLARACAO) && "fora da fonte") }, () => {
  const c = cena();
  const [primeira] = verificacaoDoProjeto(REPO).variaveisDeProducao;
  assert.ok(primeira, "a declaração da fonte lista variáveis de produção");
  const host = criarHostOrca({ env: c.ambiente, prazoDeArranqueMs: PRAZO_DO_FALSO_MS, verificacao: () => verificacaoDoProjeto(REPO) });
  ajustarPerfil(c, { agentDefaultEnv: { claude: { [primeira]: "x" } } });
  assert.throws(() => host.abrir({ pedido: "p", pasta: c.pasta, modelo: "opus" }), { codigo: "credencial-de-producao" });
  const quebrado = criarHostOrca({
    env: c.ambiente,
    verificacao: () => {
      throw new Error("declaração torta");
    },
  });
  assert.throws(() => quebrado.abrir({ pedido: "p", pasta: c.pasta, modelo: "opus" }), { codigo: "sem-lista-de-credencial" });
});

test("o encerrar remove a árvore da operária, e a suja fica de pé com aviso", { skip: fora }, () => {
  const repo = pastaTemporaria("orca-repo-");
  const git = (...args) => {
    const r = spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.hooksPath=/dev/null", ...args], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  };
  git("init", "-q");
  git("commit", "-q", "--allow-empty", "-m", "base");
  const c = cena();
  const cache = pastaTemporaria("orca-cache-");
  const encerrarEm = (nome, sujar) => {
    const pasta = path.join(cache, "vega-operarias", nome);
    git("worktree", "add", "-q", "--detach", pasta);
    const { id } = c.abrir({ pasta });
    if (sujar) writeFileSync(path.join(pasta, "solto.txt"), "trabalho");
    return { pasta, r: c.host.encerrar({ acao: "arquivar", nonce: "n2", id }) };
  };

  const limpa = encerrarEm("limpa", false);
  assert.equal(limpa.r.arvoreRemovida, limpa.pasta);
  assert.equal(limpa.r.aviso, undefined);
  assert.ok(!existsSync(limpa.pasta));

  const suja = encerrarEm("suja", true);
  assert.match(suja.r.aviso, /ficou de pé/);
  assert.ok(existsSync(path.join(suja.pasta, "solto.txt")));
  assert.equal(c.vivos().filter((p) => p.env.ORCA_AGENT_SESSION_ID).length, 0);
});

test("o adaptador do Orca abre no PC com o Orca desktop, em porta livre, e recusa o Orca antigo mandando atualizar", { skip: fora }, async () => {
  // as três marcas que o Orca desktop deixa (T26): gancho de status, atalho e o arquivo da vista
  const gancho = JSON.stringify({ hooks: { PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: '/bin/sh "${HOME-}/.orca/agent-hooks/claude-hook.sh"' }] }] } });
  const desktop = () => {
    const c = cena({ config: gancho });
    writeFileSync(path.join(c.casa, ".claude", "keybindings.json"), '{"origem":"orca-agent-view"}');
    writeFileSync(path.join(c.casa, ".claude", "orca-agent-view.json"), "{}");
    return c;
  };
  const marcas = (c) => ["settings.json", "keybindings.json", "orca-agent-view.json"].map((n) => readFileSync(path.join(c.casa, ".claude", n), "utf8"));
  const portaDoServe = (c) => {
    const { argv } = c.chamadas().filter((x) => x.argv[0] === "serve").at(-1);
    return Number(argv[argv.indexOf("--port") + 1]);
  };
  const anotada = (c) => JSON.parse(readFileSync(path.join(c.perfil, "serve.json"), "utf8")).porta;
  const escutar = (porta) => new Promise((ok) => {
    const s = createServer().listen(porta, "127.0.0.1", () => ok(s));
  });

  const provisorio = await escutar(0);
  const { port: preferida } = provisorio.address();
  await new Promise((ok) => provisorio.close(ok));

  const livre = desktop();
  const antes = marcas(livre);
  const hostLivre = criarHostOrca({ env: livre.ambiente, porta: preferida, prazoDeArranqueMs: PRAZO_DO_FALSO_MS, verificacao });
  assert.equal(hostLivre.abrir({ pedido: "p", pasta: livre.pasta, modelo: "opus" }).ferramenta, "orca-ide agent launch");
  assert.deepEqual([portaDoServe(livre), anotada(livre)], [preferida, preferida]);
  assert.deepEqual(marcas(livre), antes, "a configuração fica como estava");

  const ocupante = await escutar(preferida);
  try {
    const c = desktop();
    const host = criarHostOrca({ env: c.ambiente, porta: preferida, prazoDeArranqueMs: PRAZO_DO_FALSO_MS, verificacao });
    host.abrir({ pedido: "p", pasta: c.pasta, modelo: "opus" });
    assert.notEqual(portaDoServe(c), preferida);
    assert.ok(portaDoServe(c) > 0);
    assert.equal(anotada(c), portaDoServe(c));
    host.parar();
  } finally {
    ocupante.close();
  }

  // a marca que aponta para o perfil do próprio adaptador segue recusando, antes de qualquer subida
  for (const nome of ["settings.json", "keybindings.json", "orca-agent-view.json"]) {
    const c = cena();
    writeFileSync(path.join(c.casa, ".claude", nome), JSON.stringify({ command: `/bin/sh "${c.perfil}/agent-hooks/claude-hook.sh"` }));
    const chamadas = c.chamadas().length;
    assert.throws(() => c.abrir(), (e) => e.codigo === "config-do-claude-reescrita" && e.message.includes(nome) && !/agent hooks off/.test(e.message), nome);
    assert.ok(c.chamadas().slice(chamadas).every((x) => x.argv[0] === "--version"), "nada se abre");
  }

  for (const versao of ["1.4.259", "1.4.318", "1.3.400", "1.4.319-rc.1"]) {
    const c = cena({ preparar: false });
    c.ajustarCfg({ versao });
    assert.throws(() => c.abrir(), (e) => e.codigo === "binario-antigo" && e.message.includes(versao) && /atualize o Orca/.test(e.message), versao);
    assert.ok(c.chamadas().every((x) => x.argv[0] === "--version"), "nada se abre");
  }
  for (const versao of ["1.4.320", "1.5.0", "2.0.0"]) {
    const c = cena();
    c.ajustarCfg({ versao });
    assert.equal(c.abrir().ferramenta, "orca-ide agent launch", versao);
    c.host.parar();
  }
});

test("o prazo de arranque do Orca cobre a primeira subida medida no Windows", { skip: fora }, () => {
  assert.equal(PRAZO_DE_ARRANQUE_MS, 142_000);
  // o prazo injetado segue valendo: servidor que não escuta a tempo recusa
  const c = cena({ preparar: false });
  c.ajustarCfg({ naoEscuta: true });
  const host = criarHostOrca({ env: c.ambiente, prazoDeArranqueMs: 300, verificacao });
  assert.throws(() => host.abrir({ pedido: "p", pasta: c.pasta, modelo: "opus" }), { codigo: "servidor-nao-subiu", message: /não escutou em 300 ms/ });
  assert.ok(!c.chamadas().some((x) => x.argv[1] === "launch"), "nada se abre");
  host.parar();
});

for (const [caso, cfg] of [
  ["a abertura recusada", { permissionMode: "default", serveEscreveNaConfig: '{"b":2}' }],
  ["a abertura aceita", { serveEscreveNaConfig: '{"b":2}' }],
]) {
  test(`config mudada com ${caso} e desfazer que falha levam a sessão viva no erro`, { skip: fora }, () => {
    let trava = false;
    const matar = (pid, sinal) => {
      if (trava) throw new Error("sem permissão para matar");
      process.kill(pid, sinal);
    };
    const c = cena({ cfg, sondas: { matar } });
    trava = true;
    try {
      assert.throws(() => c.abrir(), (e) => e.codigo === "config-do-claude-mudou" && c.vivos(e.sessaoViva).length > 0);
    } finally {
      trava = false;
    }
  });
}
