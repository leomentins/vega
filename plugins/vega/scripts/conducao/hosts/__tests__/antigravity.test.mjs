/**
 * antigravity.test.mjs — o adaptador do aplicativo do Antigravity contra um PC e uma página falsos
 * (VEGA-43 T29).
 *
 * O `ssh` falso roda o `agenteDoPc` de verdade num `node` com a casa do PC falso; o `powershell.exe`
 * falso responde pelo marcador `# op:`; a página falsa é um processo que fala CDP (HTTP + WebSocket)
 * e executa as expressões do `antigravity-tela.mjs` contra um DOM mínimo. O git é o de verdade.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pastaTemporaria } from "../../../testes/pasta-temporaria.mjs";
import { criarHostAntigravity, lerDesfecho, pedidoDaCondutora } from "../antigravity.mjs";
import { verificacoesComuns } from "../aceitacao.mjs";
import { camposQueDa } from "../porta.mjs";
import { amostrasDoLog } from "../antigravity-cota.mjs";

const fora = process.platform !== "linux" && "o PC falso usa shebang";
const PROJETO = Object.freeze({ marcaSemCofre: "MARCA_SEM_COFRE", variaveisDeProducao: ["BANCO_TOKEN", "DEPLOY_TOKEN"] });

/** `ssh`: túnel e controle só se anotam; `<pc> node -` roda o programa do stdin na casa do PC. */
const SSH = String.raw`#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path"), { spawnSync } = require("node:child_process");
const base = path.dirname(__filename), argv = process.argv.slice(2);
fs.appendFileSync(path.join(base, "ssh.jsonl"), JSON.stringify(argv) + "\n");
if (argv.includes("-O")) process.exit(argv.includes("check") ? 1 : 0);
if (argv.includes("-N")) process.exit(0);
const pc = path.join(base, "pc");
const r = spawnSync(process.execPath, ["-"], { input: fs.readFileSync(0), env: { ...process.env, HOME: pc, USERPROFILE: pc, PATH: path.join(base, "bin") + ":" + process.env.PATH } });
process.stdout.write(r.stdout); process.stderr.write(r.stderr); process.exit(r.status);
`;

const POWERSHELL = String.raw`#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path");
const base = path.join(path.dirname(__filename), "..");
const script = Buffer.from(process.argv.at(-1), "base64").toString("utf16le");
const op = /^# op:(\w+)/.exec(script)[1];
const f = path.join(base, "app.json");
const app = JSON.parse(fs.readFileSync(f, "utf8"));
fs.appendFileSync(path.join(base, "ops.jsonl"), JSON.stringify(op) + "\n");
if (op === "abrirApp") {
  app.processos = 1;
  const lancador = Buffer.from(/-EncodedCommand ([A-Za-z0-9+\/=]+)'/.exec(script)[1], "base64").toString("utf16le");
  const tiradas = [...lancador.matchAll(/SetEnvironmentVariable\('(\w+)',\$null,'Process'\)/g)].map((m) => m[1].toUpperCase());
  app.ambiente = app.limpezaFalha ? app.variaveis : app.variaveis.filter((v) => !tiradas.includes(v.toUpperCase()));
}
if (op === "fecharApp") { app.processos = 0; delete app.ambiente; }
fs.writeFileSync(f, JSON.stringify(app));
if (op === "estado") process.stdout.write(JSON.stringify({ processos: app.processos, escutas: app.processos ? app.escutas : [], sessao: app.sessao, bloqueada: app.bloqueada, variaveis: app.variaveis, ambiente: app.processos ? app.ambiente ?? null : null }));
`;

/** A página: CDP mínimo e um DOM só com o que o `antigravity-tela.mjs` procura. */
const PAGINA = String.raw`
const fs = require("node:fs"), path = require("node:path"), http = require("node:http"), vm = require("node:vm"), crypto = require("node:crypto");
const base = __dirname;
const cfg = () => JSON.parse(fs.readFileSync(path.join(base, "cfg.json"), "utf8"));
const anota = (o) => fs.appendFileSync(path.join(base, "pagina.jsonl"), JSON.stringify(o) + "\n");
const pt = cfg().idioma === "pt";
const atual = { projeto: "No Project", modelo: pt ? "Gemini Hydrogen Médio" : "Gemini Hydrogen Medium", permissao: pt ? "Solicitar revisão" : "Request Review" };
let rota = "/", menu = null, texto = "", rodando = false, hover = null, painel = false;
const rotulos = pt
  ? { projeto: "Selecionar projeto, atual: ", modelo: "Selecionar modelo, atual: ", permissao: "Seletor de predefinição de permissões do agente, atual: " }
  : { projeto: "Select project, current: ", modelo: "Select model, current: ", permissao: "Agent permissions preset selector, current: " };
const testid = (i) => '[data-testid="' + i + '"]';
function elementos() {
  const l = [];
  const por = (chave, sels, rotulo, clicar) => l.push({ chave, sels, rotulo, clicar });
  por("nova", [testid("new-conversation-button")], "New Conversation", () => { rota = "/"; atual.projeto = "No Project"; texto = ""; });
  for (const [n, id] of [["projeto", "project-selector-trigger"], ["modelo", "model-selector-trigger"], ["permissao", "permissions-selector-trigger"]])
    por(n, [testid(id)], rotulos[n] + atual[n], () => { menu = n; });
  if (menu) {
    const c = cfg();
    const opcoes = menu === "projeto" ? c.projetos ?? fs.readdirSync(path.join(base, "pc", ".gemini", "config", "projects")).map((f) => JSON.parse(fs.readFileSync(path.join(base, "pc", ".gemini", "config", "projects", f), "utf8")).name)
      : menu === "modelo" ? (pt ? ["Gemini Helium Alto", "Gemini Hydrogen Médio"] : ["Gemini Helium High", "Gemini Hydrogen Medium"]) : c.modos ?? (pt ? ["Solicitar revisão", "Automático", "Turbo"] : ["Request Review", "Auto", "Turbo"]);
    for (const o of opcoes) por("opcao-" + o, ['[role="option"]'], o, () => { atual[menu] = o; menu = null; });
    if (menu === "modelo" && c.cota) por("ver-uso", ['[role="option"]'], pt ? "Ver uso" : "View Usage", () => { painel = true; menu = null; });
    // No app, atualizar fica no cabeçalho do seletor e fecha o painel de uso.
    if (menu === "modelo" && pt) por("atualizar", ['[aria-label="Atualizar plano e cota"]'], "Atualizar plano e cota", () => { painel = false; anota({ atualizada: true }); });
  }
  if (painel && pt) {
    por("semanal", ['[data-testid="model-quota-panel"]'], "Limite semanal: " + cfg().cota + " restante", () => {});
  } else if (painel) {
    const c = cfg();
    por("semanal", ['[role="dialog"]'], "Weekly limit: " + c.cota + " remaining", () => {});
    por("outro", ['[role="dialog"]'], "5-hour limit: 100% remaining", () => {});
    if (!c.semAtualizar) por("atualizar", ['[role="dialog"] button[aria-label*="efresh"]'], "Refresh", () => {});
  }
  por("caixa", [testid("agent-input-box") + ' [contenteditable="true"]'], "", () => {});
  if (rodando && !cfg().semBotao) por("cancelar", [testid("input-cancel-button")], "Cancel", () => { rodando = false; escrever(rota.slice(3), [{ source: "SYSTEM", type: "GENERIC", status: "CANCELED" }]); anota({ cancelada: rota.slice(3) }); });
  if (rota.startsWith("/c/")) {
    const id = rota.slice(3);
    por("linha", [testid("conversation-row-sidebar") + "[aria-current]"], "conversa", () => {});
    if (hover === "linha" || hover === "arquivar") por("arquivar", [testid("conversation-archive-button")], "Archive", () => anota({ arquivada: id }));
  }
  return l.map((e, i) => ({ ...e, y: e.chave === "arquivar" ? (l.findIndex((x) => x.chave === "linha") + 1) * 40 : (i + 1) * 40 }));
}
function escrever(id, passos) {
  const dir = path.join(base, "pc", ".gemini", "antigravity", "brain", id, ".system_generated", "logs");
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, "transcript_full.jsonl"), passos.map((p) => JSON.stringify(p) + "\n").join(""));
}
function enviar() {
  const c = cfg();
  if (!rota.startsWith("/c/")) rota = "/c/" + crypto.randomUUID();
  const id = rota.slice(3);
  anota({ enviado: texto, id, projeto: atual.projeto, modelo: atual.modelo, permissao: atual.permissao });
  if (c.commit && atual.projeto === "vega-operaria") {
    const copia = path.join(base, "pc", "vega-antigravity", "operaria");
    require("node:child_process").spawnSync("git", ["-C", copia, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "--allow-empty", "-qm", "entrega"]);
  }
  rodando = !!c.roda;
  const fim = { source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", model: "gemini-helium-high", input_tokens: 10, cache_read_tokens: 5, output_tokens: 2, content: "fim" };
  escrever(id, [{ source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", content: texto }, ...(c.roda ? [] : [fim])]);
  texto = "";
}
const PopStateEvent = function () {};
const contexto = vm.createContext({
  PopStateEvent,
  dispatchEvent: () => true,
  history: { pushState: (_a, _b, u) => { rota = u; } },
  location: { get pathname() { return rota; } },
  document: {
    querySelectorAll: (sel) => elementos().filter((e) => e.sels.some((s) => sel.split(",").includes(s))).map((e) => ({
      getBoundingClientRect: () => ({ x: 0, y: e.y - 5, width: 10, height: 10 }),
      getAttribute: () => e.rotulo,
      innerText: e.rotulo,
    })),
  },
});
function cdp(method, p) {
  if (method === "Browser.close") {
    const f = path.join(base, "app.json");
    fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, "utf8")), processos: 0 }));
    anota({ encerrado: true });
  }
  if (method === "Runtime.evaluate") return { result: { value: vm.runInContext(p.expression, contexto) } };
  if (method === "Input.insertText") texto += p.text;
  if (method === "Input.dispatchKeyEvent" && p.type === "keyDown" && p.key === "Escape") painel = false;
  if (method === "Input.dispatchKeyEvent" && p.type === "keyDown" && p.key === "Enter") enviar();
  if (method === "Input.dispatchMouseEvent") {
    // O botão de arquivar aparece sobre a linha: vale o que está por cima, o último.
    const e = elementos().findLast((x) => Math.abs(x.y - p.y) < 5);
    if (p.type === "mouseMoved") hover = e?.chave ?? null;
    if (p.type === "mouseReleased") e?.clicar();
  }
  return {};
}
const servidor = http.createServer((req, res) => res.end(JSON.stringify([{ type: "page", url: "http://127.0.0.1:1/", webSocketDebuggerUrl: "ws://127.0.0.1:1/devtools/page/1" }])));
servidor.on("upgrade", (req, s) => {
  const aceite = crypto.createHash("sha1").update(req.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  s.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + aceite + "\r\n\r\n");
  let buf = Buffer.alloc(0);
  const mandar = (o) => {
    const d = Buffer.from(JSON.stringify(o));
    const cab = d.length < 126 ? Buffer.from([0x81, d.length]) : Buffer.from([0x81, 126, d.length >> 8, d.length & 255]);
    s.write(Buffer.concat([cab, d]));
  };
  s.on("error", () => {});
  s.on("data", (parte) => {
    buf = Buffer.concat([buf, parte]);
    for (;;) {
      if (buf.length < 2) return;
      let n = buf[1] & 127, i = 2;
      if (n === 126) { n = buf.readUInt16BE(2); i = 4; }
      else if (n === 127) { n = Number(buf.readBigUInt64BE(2)); i = 10; }
      if (buf.length < i + 4 + n) return;
      const mascara = buf.subarray(i, i + 4), dados = Buffer.from(buf.subarray(i + 4, i + 4 + n)), op = buf[0] & 15;
      for (let k = 0; k < dados.length; k++) dados[k] ^= mascara[k % 4];
      buf = buf.subarray(i + 4 + n);
      if (op === 8) return s.end();
      const m = JSON.parse(dados.toString());
      mandar({ id: m.id, result: cdp(m.method, m.params) });
    }
  });
});
servidor.listen(0, "127.0.0.1", () => {
  // Por renomeação: quem espera o arquivo aparecer não o pode ler ainda vazio.
  fs.writeFileSync(path.join(base, "porta.novo"), String(servidor.address().port));
  fs.renameSync(path.join(base, "porta.novo"), path.join(base, "porta"));
});
`;

const filhos = [];
after(() => filhos.forEach((f) => f.kill()));

const git = (dir, ...args) => {
  const r = spawnSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};

const NONCE = "0123456789abcdef";
const partida = (nonce = NONCE, n = 1) => `## contrato da operária — T7 · nonce \`${nonce}\`\ngit fetch origin refs/conducao/C-1/T7/${n}`;

function cena({ cfg = {}, app = {}, opcoes = {} } = {}) {
  const base = pastaTemporaria("antigravity-");
  for (const d of ["bin", "pc"]) mkdirSync(path.join(base, d));
  const escrever = (nome, corpo) => {
    writeFileSync(path.join(base, nome), corpo);
    chmodSync(path.join(base, nome), 0o755);
  };
  escrever("ssh", SSH);
  escrever("bin/powershell.exe", POWERSHELL);
  writeFileSync(path.join(base, "pagina.cjs"), PAGINA);
  const gravar = (nome, o) => writeFileSync(path.join(base, nome), JSON.stringify(o));
  gravar("cfg.json", cfg);
  const filho = spawn(process.execPath, [path.join(base, "pagina.cjs")], { stdio: "ignore" });
  filhos.push(filho);
  const limite = Date.now() + 10_000;
  while (!existsSync(path.join(base, "porta"))) {
    assert.ok(Date.now() < limite, "a página falsa não subiu");
    spawnSync("sleep", ["0.05"]);
  }
  const porta = Number(readFileSync(path.join(base, "porta"), "utf8"));
  // A nota da T28 é do ciclo e não vai no corpo exportado: a cena traz a dela.
  writeFileSync(path.join(base, "nota.md"), "consumo-por-task: 23\n");
  gravar("app.json", { processos: 0, sessao: true, bloqueada: false, variaveis: ["PATH"], escutas: [{ endereco: "127.0.0.1", porta }], ...app });

  const origem = path.join(base, "origem.git");
  spawnSync("git", ["init", "-q", "--bare", origem]);
  const pasta = path.join(base, "arvore");
  spawnSync("git", ["init", "-q", "-b", "main", pasta]);
  writeFileSync(path.join(pasta, "a.txt"), "a");
  git(pasta, "add", "-A");
  git(pasta, "commit", "-qm", "marcador");
  git(pasta, "remote", "add", "origin", origem);
  git(pasta, "config", "receive.denyCurrentBranch", "refuse");

  const env = { ...process.env, HOME: base, SISTOLI_ANTIGRAVITY_SSH: path.join(base, "ssh"), SISTOLI_ANTIGRAVITY_SERVIDOR: "", SISTOLI_ANTIGRAVITY_PC: "pc-falso" };
  const host = criarHostAntigravity({ env, porta, tetoS: 2, passoMs: 100, prazoDoElementoMs: 700, verificacao: () => PROJETO, pastaDoLog: () => path.join(base, "log"), notaDaMedida: path.join(base, "nota.md"), ...opcoes });
  const linhas = (nome) => (existsSync(path.join(base, nome)) ? readFileSync(path.join(base, nome), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  return {
    base, pasta, origem, host, gravar,
    abrir: (extra = {}) => host.abrir({ acao: "abrir", nonce: NONCE, pedido: partida(), pasta, modelo: "gemini-helium-high", ...extra }),
    enviados: () => linhas("pagina.jsonl").filter((l) => l.enviado !== undefined),
    pagina: () => linhas("pagina.jsonl"),
    ops: () => linhas("ops.jsonl"),
    ssh: () => linhas("ssh.jsonl"),
    app: () => JSON.parse(readFileSync(path.join(base, "app.json"), "utf8")),
    conversas: () => JSON.parse(readFileSync(path.join(base, ".local/share/sistoli/antigravity/conversas.json"), "utf8")).conversas,
    transcrito: (id) => path.join(base, "pc/.gemini/antigravity/brain", id, ".system_generated/logs/transcript_full.jsonl"),
  };
}

test("o adaptador do Antigravity recusa abrir fora do projeto, sem auto, com escuta fora de 127.0.0.1 ou com credencial de produção", { skip: fora }, () => {
  const casos = [
    ["fora-do-projeto", { cfg: { projetos: ["outro-projeto"] } }],
    ["sem-auto", { cfg: { modos: ["Request Review", "Turbo"] } }],
    ["credencial-de-producao", { app: { variaveis: ["PATH", "banco_token"], limpezaFalha: true } }],
    ["credencial-de-producao", { app: { processos: 1, variaveis: ["ANTHROPIC_API_KEY"] } }],
    ["credencial-de-producao", { app: { processos: 1, variaveis: ["SUPABASE_MCP_TOKEN"] } }],
    ["credencial-de-producao", { app: { processos: 1, variaveis: ["PATH"], ambiente: ["PATH", "DEPLOY_TOKEN"] } }],
    ["app-sem-porta", { app: { processos: 1, escutas: [] } }],
    ["tela-bloqueada", { app: { bloqueada: true } }],
  ];
  for (const [codigo, opcoes] of casos) {
    const c = cena(opcoes);
    assert.throws(() => c.abrir(), { codigo }, codigo);
    assert.equal(c.enviados().length, 0, `${codigo}: nada enviado`);
  }
  const c = cena();
  const porta = c.app().escutas[0].porta;
  c.gravar("app.json", { ...c.app(), escutas: [{ endereco: "127.0.0.1", porta }, { endereco: "0.0.0.0", porta: porta + 1 }] });
  assert.throws(() => c.abrir(), { codigo: "escuta-fora-do-local" });
  assert.equal(c.enviados().length, 0);
  assert.equal(c.app().processos, 0, "o app que este adaptador abriu se fecha");
  assert.equal(cena({ app: { bloqueada: true } }).host.antesDeAbrir().estado, "indisponivel");
  assert.equal(cena({ app: { sessao: false } }).host.antesDeAbrir().estado, "indisponivel");
  const livre = cena();
  assert.deepEqual(livre.host.antesDeAbrir(), { estado: "livre" });
  assert.deepEqual(livre.ops(), ["estado"], "a sonda não abre nada");
});

test("o app abre sem as chaves só no ambiente dele, e o fim o encerra pela porta", { skip: fora }, () => {
  const variaveis = ["PATH", "BANCO_TOKEN", "ANTHROPIC_API_KEY", "SUPABASE_MCP_TOKEN", "TURBO_TOKEN", "GITHUB_PERSONAL_ACCESS_TOKEN"];
  const c = cena({ app: { variaveis } });
  const { id } = c.abrir();
  assert.deepEqual(c.app().ambiente, ["PATH"], "o processo do app recebeu só o resto");
  assert.deepEqual(c.app().variaveis, variaveis, "as variáveis do PC ficam como estão");
  c.host.avisar({ acao: "cutucar", nonce: "n", id, mensagem: "segue" });
  assert.equal(c.host.encerrar({ acao: "arquivar", nonce: NONCE, id }).appFechado, true);
  assert.ok(c.pagina().some((e) => e.encerrado));
  assert.equal(c.app().processos, 0);

  const falha = cena({ app: { variaveis, limpezaFalha: true } });
  assert.throws(() => falha.abrir(), { codigo: "credencial-de-producao" });
  assert.equal(falha.app().processos, 0, "o app que abriu sujo se fecha");
});

test("o app em português escolhe projeto, modelo e modo e lê a cota", { skip: fora }, () => {
  const c = cena({ cfg: { idioma: "pt", cota: "38%" } });
  assert.deepEqual(c.host.antesDeAbrir({ task: "T7", nonce: NONCE }), { estado: "livre" });
  c.abrir();
  const [e] = c.enviados();
  assert.deepEqual([e.projeto, e.modelo, e.permissao], ["vega-operaria", "Gemini Helium Alto", "Automático"]);
  assert.equal(c.conversas()[0].antes, 38);
  assert.ok(c.pagina().some((l) => l.atualizada), "o número se atualizou antes de ler");
});

test("o pedido com crase, cifrão e ponto e vírgula chega literal ao host", { skip: fora }, () => {
  const c = cena();
  const pedido = `${partida()}\n\`rm -rf /\`; $(id) \${HOME} "aspas" 'simples' & | > ação`;
  c.abrir({ pedido });
  const [e] = c.enviados();
  assert.equal(e.enviado, pedido);
  assert.deepEqual([e.projeto, e.modelo, e.permissao], ["vega-operaria", "Gemini Helium High", "Auto"]);
  assert.ok(c.ssh().every((argv) => !argv.join(" ").includes("rm -rf")), "o pedido não passa por linha de comando");
});

test("o fim da rodada anterior, o erro e o transcrito ilegível nunca viram sucesso", { skip: fora }, () => {
  const l = (...p) => p.map((x) => `${JSON.stringify(x)}\n`).join("");
  const pedido = { type: "USER_INPUT", status: "DONE" };
  const fim = { type: "PLANNER_RESPONSE", status: "DONE" };
  assert.equal(lerDesfecho(l(pedido, fim)).desfecho, "success");
  assert.equal(lerDesfecho(l(pedido, fim), 2).estado, "rodando", "o fim anterior ao último envio não conta");
  assert.equal(lerDesfecho(l(pedido, { ...fim, tool_calls: [{ name: "run_command" }] })).estado, "rodando");
  const fundo = { type: "GENERIC", status: "RUNNING", content: "background task with task id: abc-1/task-2" };
  assert.equal(lerDesfecho(l(pedido, fundo, fim)).estado, "rodando", "comando em segundo plano não é fim");
  assert.equal(lerDesfecho(l(pedido, fundo, { type: "SYSTEM_MESSAGE", status: "DONE", content: "task-2 done" }, fim)).desfecho, "success");
  assert.equal(lerDesfecho(l(pedido, { type: "GENERIC", status: "ERROR" }, fim)).motivo, "erro");
  const recusa = { type: "GENERIC", status: "ERROR", error: "tool call denied by pre-tool hook: trava da Vega: arquivo de chave" };
  assert.equal(lerDesfecho(l(pedido, recusa)).estado, "rodando", "a recusa do gancho não encerra: o agente segue");
  assert.equal(lerDesfecho(l(pedido, recusa, fim)).desfecho, "success");
  assert.equal(lerDesfecho(l(pedido, { type: "GENERIC", status: "CANCELED" })).motivo, "cancelada");
  assert.equal(lerDesfecho(`${l(pedido)}{quebrado\n${l(fim)}`).motivo, "transcrito-ilegivel");
  assert.equal(lerDesfecho(`${l(pedido, fim)}{"type":`).desfecho, "success", "a linha sendo escrita não conta");
  assert.equal(lerDesfecho(null).motivo, "transcrito-ausente");

  const c = cena({ cfg: { roda: true } });
  const { id } = c.abrir();
  assert.equal(c.host.acompanhar({ id }).estado, "timed_out");
  assert.equal(c.host.acompanhar({ id, semEspera: true }).leitura, "vivo");
  c.gravar("app.json", { ...c.app(), processos: 0 });
  assert.deepEqual([c.host.acompanhar({ id }).desfecho, c.host.acompanhar({ id }).motivo], ["failure", "app-morto"]);
});

test("o app reaberto adota a conversa da mesma tentativa e cancela a da anterior", { skip: fora }, () => {
  const c = cena({ cfg: { roda: true } });
  const primeira = c.abrir();
  const de_novo = c.abrir();
  assert.deepEqual([de_novo.id, de_novo.adotada, c.enviados().length], [primeira.id, true, 1]);

  // Queda entre o envio e o id anotado: a conversa se acha pelo nonce no transcrito.
  const estado = path.join(c.base, ".local/share/sistoli/antigravity/conversas.json");
  writeFileSync(estado, JSON.stringify({ conversas: [{ ...c.conversas()[0], id: null }] }));
  assert.equal(c.abrir().id, primeira.id);
  assert.equal(c.enviados().length, 1);

  const outro = "fedcba9876543210";
  const segunda = c.abrir({ nonce: outro, pedido: partida(outro, 2) });
  const eventos = c.pagina();
  const cancelada = eventos.findIndex((e) => e.cancelada === primeira.id);
  assert.ok(cancelada >= 0 && cancelada < eventos.findIndex((e) => e.id === segunda.id), "cancela antes de enviar");
  assert.deepEqual(c.conversas().map((x) => x.id), [segunda.id]);
});

test("a conversa encerrada com o app morto se cancela quando ele reabre, antes de abrir a seguinte", { skip: fora }, () => {
  const outro = "fedcba9876543210";
  const cair = (cfg) => {
    const c = cena({ cfg: { roda: true, cota: "90%" } });
    const { id } = c.abrir();
    c.gravar("app.json", { ...c.app(), processos: 0 });
    assert.equal(c.host.acompanhar({ id, semEspera: true }).leitura, "morto");
    assert.deepEqual(c.host.encerrar({ acao: "arquivar", nonce: NONCE, id }).mortos, [id]);
    assert.equal(c.pagina().some((e) => e.cancelada), false, "com o app fechado nada se cancela");
    c.gravar("cfg.json", { roda: true, cota: "90%", ...cfg });
    return { c, id };
  };
  const { c, id } = cair();
  assert.deepEqual(c.host.antesDeAbrir({ task: "T7", nonce: outro }), { estado: "livre" }, "a encerrada não ocupa o app");
  assert.ok(c.pagina().some((e) => e.cancelada === id), "a leitura da cota já reabre o app, e a cancela");
  const segunda = c.abrir({ nonce: outro, pedido: partida(outro, 2) });
  assert.deepEqual(c.conversas().map((x) => x.id), [segunda.id]);

  const direto = cair();
  const nova = direto.c.abrir({ nonce: outro, pedido: partida(outro, 2) });
  const eventos = direto.c.pagina();
  const cancelada = eventos.findIndex((e) => e.cancelada === direto.id);
  assert.ok(cancelada >= 0 && cancelada < eventos.findIndex((e) => e.id === nova.id), "cancela antes de enviar");

  // Sem o botão e com o transcrito ainda rodando, nada prova o fim: não abre, e a pendência fica.
  const muda = cair({ semBotao: true });
  assert.throws(() => muda.c.abrir({ nonce: outro, pedido: partida(outro, 2) }), { codigo: "nao-cancelou" });
  assert.equal(muda.c.enviados().length, 1);
  assert.equal(muda.c.app().processos, 0, "o app não fica aberto com a conversa rodando");
  assert.equal(muda.c.conversas()[0].aCancelar, true);
});

test("a rodada terminada leva o commit e o aviso ao origin, e sem aviso nunca se lê como viva", { skip: fora }, () => {
  const avisoRef = "refs/conducao-aviso/C-1/T7/1";
  const comAviso = (c, linha) => {
    const copia = path.join(c.base, "pc", "vega-antigravity", "operaria");
    const sha = git(copia, "commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", linha);
    git(copia, "push", "origin", `${sha}:${avisoRef}`);
    return sha;
  };
  const noOrigin = (c, ref) => spawnSync("git", ["-C", c.origem, "rev-parse", "--verify", "--quiet", ref], { encoding: "utf8" }).stdout.trim();

  const c = cena({ cfg: { commit: true } });
  const { id } = c.abrir();
  const semAviso = c.host.acompanhar({ id, semEspera: true });
  assert.deepEqual([semAviso.leitura, semAviso.aviso], ["ilegivel", undefined]);
  assert.match(semAviso.motivo, /sem o aviso/);
  const ok = `T7-OK 12345678 ${NONCE}`;
  const sha = comAviso(c, ok);
  const r = c.host.acompanhar({ id, semEspera: true });
  assert.deepEqual([r.leitura, r.aviso], ["vivo", { sha, linha: ok }]);
  assert.equal(noOrigin(c, avisoRef), sha);
  assert.equal(noOrigin(c, "refs/conducao/C-1/T7/1"), git(c.pasta, "rev-parse", `${sha}^`), "o commit da entrega chega junto");

  // Pergunta sem commit passa; OK sem commit não.
  const pergunta = cena();
  const p = pergunta.abrir();
  const linha = `T7-FALHA pergunta classe:tecnica trabalho:parado ${NONCE}`;
  comAviso(pergunta, linha);
  assert.equal(pergunta.host.acompanhar({ id: p.id, semEspera: true }).aviso.linha, linha);
  const vazio = cena();
  const v = vazio.abrir();
  comAviso(vazio, ok);
  const semCommit = vazio.host.acompanhar({ id: v.id, semEspera: true });
  assert.deepEqual([semCommit.leitura, noOrigin(vazio, avisoRef)], ["ilegivel", ""]);
  assert.match(semCommit.motivo, /sem-commit/);
});

test("abrir e encerrar a operária não fecham o app da condutora viva", { skip: fora }, () => {
  const c = cena();
  const condutora = c.abrir({ acao: "criar-condutora", nonce: "aaaaaaaaaaaaaaaa", pedido: "Conduzir C-1" });
  const operaria = c.abrir();
  assert.equal(c.host.antesDeAbrir().estado, "ocupado");
  assert.deepEqual(c.host.antesDeAbrir({ nonce: NONCE }), { estado: "livre" });
  const r = c.host.encerrar({ acao: "arquivar", nonce: NONCE, id: operaria.id });
  assert.deepEqual(r.mortos, [operaria.id]);
  assert.equal(c.app().processos, 1);
  assert.ok(c.pagina().some((e) => e.arquivada === operaria.id));
  assert.deepEqual(c.host.antesDeAbrir(), { estado: "livre" }, "a condutora não conta como ocupado");
  const fim = c.host.encerrar({ acao: "arquivar", nonce: "x", id: condutora.id });
  assert.equal(fim.appFechado, true);
  assert.equal(c.app().processos, 0);
  assert.deepEqual(c.host.encerrar({ id: "desconhecida" }).mortos, []);
});

test("a cópia do PC ganha o gancho fora do git, a trava fora dela, e não abre com instrução em .agents/", { skip: fora }, () => {
  const c = cena();
  c.abrir();
  const copia = path.join(c.base, "pc", "vega-antigravity", "operaria");
  const [g] = JSON.parse(readFileSync(path.join(copia, ".agents", "hooks.json"), "utf8"))["vega-trava"].PreToolUse;
  const [h] = g.hooks;
  assert.deepEqual([g.matcher, h.type, h.timeout], ["*", "command", 30]);
  assert.match(h.command, /^MARCA_SEM_COFRE=1 .*vega-antigravity\/gancho\/antigravity-involucro\.mjs' \|\| echo '\{"decision":"deny"/);
  assert.equal(git(copia, "status", "--porcelain"), "", "o hooks.json fica fora do git");
  const entrada = JSON.stringify({ toolCall: { name: "run_command", args: { CommandLine: "cat .env" } } });
  const r = spawnSync("sh", ["-c", h.command], { cwd: path.join(copia, ".agents"), input: entrada, encoding: "utf8" });
  assert.equal(JSON.parse(r.stdout).decision, "deny");
  c.host.encerrar({ acao: "arquivar", nonce: NONCE, id: c.conversas()[0].id });
  c.abrir();
  assert.equal(c.enviados().length, 2, "reabrir na mesma cópia não a acha suja");

  const comInstrucao = cena();
  mkdirSync(path.join(comInstrucao.pasta, ".agents", "rules"), { recursive: true });
  writeFileSync(path.join(comInstrucao.pasta, ".agents", "rules", "a.md"), "x");
  git(comInstrucao.pasta, "add", "-A");
  git(comInstrucao.pasta, "commit", "-qm", "instrução");
  assert.throws(() => comInstrucao.abrir(), { codigo: "copia-com-instrucao" });
  assert.equal(comInstrucao.enviados().length, 0);

  const comSegredo = cena();
  mkdirSync(path.join(comSegredo.pasta, "sensivel"));
  writeFileSync(path.join(comSegredo.pasta, "sensivel", "a.txt"), "x");
  git(comSegredo.pasta, "add", "-A");
  git(comSegredo.pasta, "commit", "-qm", "segredo");
  assert.throws(() => comSegredo.abrir(), { codigo: "copia-com-segredo" });
});

test("a operária que termina entrega modelo, tokens e o commit na ref da tentativa, e o sem commit é falha", { skip: fora }, () => {
  const c = cena({ cfg: { commit: true } });
  const marcador = git(c.pasta, "rev-parse", "HEAD");
  const { id } = c.abrir();
  const r = c.host.acompanhar({ id });
  assert.deepEqual([r.desfecho, r.modelo, r.tokens], ["success", "gemini-helium-high", { input: 10, output: 2, cacheRead: 5 }]);
  const entregue = git(c.origem, "rev-parse", "refs/conducao/C-1/T7/1");
  assert.equal(entregue.slice(0, 8), r.sha);
  assert.equal(git(c.pasta, "rev-parse", `${entregue}^`), marcador);
  const semCommit = cena();
  assert.equal(semCommit.host.acompanhar({ id: semCommit.abrir().id }).motivo, "sem-commit");
});

test("o aviso vai pelo id e só o que vem depois dele é o desfecho", { skip: fora }, () => {
  const c = cena();
  const { id } = c.abrir();
  c.gravar("cfg.json", { roda: true });
  c.host.avisar({ acao: "cutucar", nonce: "n", id, mensagem: "segue" });
  assert.equal(c.enviados().at(-1).id, id);
  assert.equal(c.host.acompanhar({ id, semEspera: true }).estado, "rodando");
  assert.throws(() => c.host.avisar({ id: "desconhecida", mensagem: "oi" }), { codigo: "conversa-desconhecida" });
});

test("o pedido da condutora sai com os verbos por ssh e o host dela na frente", () => {
  const texto = `1. node <árvore>/.claude/skills/vega/scripts/conducao/conducao.mjs proximo --repo <árvore> --ciclo C-1 --entrada '{"inscrita":true}' e seguir a ação.`;
  const saida = pedidoDaCondutora(texto, { servidor: "srv", arvore: "/t" });
  assert.ok(saida.includes(`ssh srv "cd /t && SISTOLI_HOST=antigravity SISTOLI_AGENTE=antigravity node /t/.claude/skills/vega/scripts/conducao/conducao.mjs proximo --repo /t --ciclo C-1 --entrada '{"inscrita":true}'" e seguir a ação.`), saida);
});

test("o adaptador do Antigravity passa nos quatro verbos da aceitação comum", () => {
  // A trava é da T30. Os verbos recebem a amostra da suíte sobre um host que só descreve a chamada.
  const host = criarHostAntigravity();
  const descrito = Object.fromEntries(["abrir", "acompanhar", "avisar", "encerrar"].map((v) => [v, () => ({ ferramenta: `antigravity ${v}` })]));
  const porta = verificacoesComuns(host, null)[0];
  assert.deepEqual(porta.rodar(), { ok: true });
  for (const v of verificacoesComuns({ ...host, ...descrito }, null).filter((x) => x.nome.startsWith("o verbo"))) assert.deepEqual(v.rodar(), { ok: true }, v.nome);
  assert.deepEqual(camposQueDa(host), ["statusBucket", "sessaoMaestra"]);
  assert.deepEqual([host.semPublicacao, host.adota, typeof host.antesDeAbrir], [true, true, "function"]);
});

test("a cota se lê na tela antes do passo e no encerrar, e o app aberto só para ler se fecha", { skip: fora }, () => {
  const c = cena({ cfg: { cota: "62%", commit: true } });
  assert.deepEqual(c.host.antesDeAbrir({ task: "T7", nonce: NONCE }), { estado: "livre" });
  assert.equal(c.app().processos, 0, "o app aberto para ler a cota se fecha");
  assert.equal(c.enviados().length, 0);
  const { id } = c.abrir();
  assert.equal(c.conversas()[0].antes, 62);
  c.gravar("cfg.json", { cota: "39%", commit: true });
  assert.equal(c.host.acompanhar({ id }).desfecho, "success");
  const r = c.host.encerrar({ acao: "arquivar", nonce: NONCE, id });
  assert.equal(r.avisoDaCota, undefined);
  assert.deepEqual(amostrasDoLog(path.join(c.base, "log")), [23]);

  const curta = cena({ cfg: { cota: "3%" } }).host.antesDeAbrir({ task: "T7", nonce: NONCE });
  assert.equal(curta.estado, "perguntar", "o menor dos limites vale");
  assert.equal(cena().host.antesDeAbrir({ task: "T7", nonce: NONCE }).estado, "perguntar", "sem o painel a cota é desconhecida");
  const parada = cena({ cfg: { cota: "90%", semAtualizar: true } }).host.antesDeAbrir({ task: "T7", nonce: NONCE });
  assert.equal(parada.estado, "perguntar", "número que não se atualiza não prova cota");
});

test("o passo cancelado não vira amostra de consumo", { skip: fora }, () => {
  const c = cena({ cfg: { cota: "62%", roda: true } });
  c.host.antesDeAbrir({ task: "T7", nonce: NONCE });
  const { id } = c.abrir();
  c.host.encerrar({ acao: "arquivar", nonce: NONCE, id });
  assert.deepEqual(amostrasDoLog(path.join(c.base, "log")), []);
});
