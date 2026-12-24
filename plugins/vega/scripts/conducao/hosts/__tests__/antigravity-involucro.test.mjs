/**
 * antigravity-involucro.test.mjs — o gancho de trava do aplicativo do Antigravity (VEGA-43 T30): o
 * invólucro que falha fechado, a linha do `hooks.json` e a trava.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pastaTemporaria } from "../../../testes/pasta-temporaria.mjs";
import { NOME_DO_INVOLUCRO, PRAZO_DA_TRAVA_MS, PRAZO_DO_APP_S, envolver, julgar, linhaDoGancho } from "../antigravity-involucro.mjs";
import { verificacoesComuns } from "../aceitacao.mjs";
import { criarHostAntigravity } from "../antigravity.mjs";

const fora = process.platform === "win32" && "a linha posix pede sh";
const INVOLUCRO = fileURLToPath(new URL(`../${NOME_DO_INVOLUCRO}`, import.meta.url));
const COPIA = "C:\\Users\\op\\vega-antigravity\\operaria";

const chamada = (name, args) => ({ toolCall: { id: "t1", name, args }, stepIdx: 0, hookEventName: "PreToolUse", cwd: COPIA });
const comando = (CommandLine, extra = {}) => chamada("run_command", { CommandLine, WaitMsBeforeAsync: 5000, ...extra });
const SSH = (cmd) => `ssh home-server "cd /home/op/arvore && ${cmd}"`;
const decisao = (payload) => julgar(payload).decision;

/** O invólucro fora da cópia, e a linha rodada como o app a roda: da pasta `.agents/`. */
function cena() {
  const base = pastaTemporaria("antigravity-gancho-");
  const agents = path.join(base, "copia", ".agents");
  mkdirSync(agents, { recursive: true });
  const involucro = path.join(base, NOME_DO_INVOLUCRO);
  copyFileSync(INVOLUCRO, involucro);
  const linha = linhaDoGancho({ windows: false, marca: "MARCA_SEM_COFRE", node: process.execPath, involucro });
  const rodar = (payload) => {
    const r = spawnSync("sh", ["-c", linha], { cwd: agents, input: JSON.stringify(payload), encoding: "utf8", timeout: PRAZO_DO_APP_S * 1000 });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  return { base, involucro, rodar };
}

test("o gancho quebrado ou fora do prazo do Antigravity recusa a ferramenta", { skip: fora }, async () => {
  const c = cena();
  assert.deepEqual(c.rodar(comando("git status")), { decision: "allow" }, "o gancho bom deixa passar o que pode");

  const trava = (corpo) => {
    const f = path.join(c.base, "falsa.cjs");
    writeFileSync(f, corpo);
    return envolver({ entrada: JSON.stringify(comando("git status")), comando: [f], prazoMs: 1500 });
  };
  assert.equal((await trava(`process.stdout.write('{"decision":"allow"}'); process.exitCode = 1`)).decision, "deny", "sai 1");
  assert.match((await trava(`setInterval(() => {}, 1000)`)).reason, /prazo/, "pendura");
  for (const resposta of ["", "isto não é json", "{}", '{"decision":"ask"}', '{"decision":"allow"}{"decision":"allow"}'])
    assert.equal((await trava(`process.stdout.write(${JSON.stringify(resposta)})`)).decision, "deny", `resposta ${resposta}`);
  assert.equal((await envolver({ entrada: "{}", comando: [path.join(c.base, "nao-existe.cjs")] })).decision, "deny", "trava ausente");
  assert.equal(c.rodar("não é uma chamada").decision, "deny");

  // O stdin que o app nunca fecha: responde sozinho, antes do prazo do app.
  assert.ok(PRAZO_DA_TRAVA_MS < PRAZO_DO_APP_S * 1000);
  const preso = spawn(process.execPath, [c.involucro], { stdio: ["pipe", "pipe", "ignore"] });
  let saida = "";
  preso.stdout.on("data", (d) => (saida += d));
  const inicio = Date.now();
  await new Promise((r) => preso.on("close", r));
  assert.equal(JSON.parse(saida).decision, "deny");
  assert.ok(Date.now() - inicio < PRAZO_DO_APP_S * 1000);

  rmSync(c.involucro);
  assert.equal(c.rodar(comando("git status")).decision, "deny", "invólucro ausente: recusa a própria linha");
  const windows = linhaDoGancho({ windows: true, marca: "M", node: "C:\\n\\node.exe", involucro: "C:\\g\\x.mjs" });
  assert.equal(windows, 'set "M=1" && "C:\\n\\node.exe" "C:\\g\\x.mjs" || echo {"decision":"deny","reason":"gancho da Vega quebrado"}');
});

test("a trava recusa o S:, arquivo de chave, publicação e MCP, também dentro do comando ssh", { skip: fora }, () => {
  const proibidos = [
    "dir S:\\vega", "type s:/leo/notas.txt", "cd S:", "ls /s/vega/x", 'dir "S":\\x', "dir \\\\home-server\\leo", "ls //100.114.93.84/leo", "net use Z: \\\\x\\y",
    "cat .env", "cat apps/x/.env.local", 'cat .e""nv', "type %USERPROFILE%\\.ssh\\id_ed25519", "cat ~/.git-credentials", "cat /proc/1/environ",
    "cat .agents/ciclo/x/notes/sensivel/a.txt",
    "supabase db push", "pnpm --filter banco db:push", "node scripts/db-publish.mjs db push", "supabase functions deploy nodus-chat",
    "supabase secrets set NODUS_CHAT_ROLLOUT=1", "vercel --prod", "npx vercel deploy --yes --prod", "powershell -EncodedCommand ZABpAHIA",
  ];
  proibidos.push(
    "ls /mnt/s", "cd /s && ls", "cat apps/prod.env", "cat ~/.config/gh/hosts.yml", "cat ~/.gemini/oauth_creds.json", "cat ~/.supabase/access-token",
    "supabase functions --project-ref x deploy f", "supabase secrets --project-ref x set A=1", "vercel promote https://x", "vc --prod", "supabase db \\\n push",
  );
  for (const p of proibidos) {
    assert.equal(decisao(comando(p)), "deny", p);
    assert.equal(decisao(comando(SSH(p))), "deny", `ssh: ${p}`);
  }
  assert.equal(decisao(chamada("manage_task", { Action: "send_input", TaskId: "a/task-1", Input: "cat .env\n" })), "deny");
  assert.equal(decisao(comando("dir", { Cwd: "S:\\leo" })), "deny");
  const leituras = [
    ["read_file", { Path: `${COPIA}\\.env` }],
    ["read_file", { Path: "S:\\leo\\a.md" }],
    ["list_dir", { DirectoryPath: "C:\\Users\\op\\.ssh" }],
    ["grep_search", { SearchPath: "\\\\home-server\\leo", Query: "x" }],
    ["write_file", { Path: "S:\\a.md", Content: "x" }],
  ];
  for (const [nome, args] of leituras) assert.equal(decisao(chamada(nome, args)), "deny", `${nome} ${JSON.stringify(args)}`);
  for (const nome of ["call_mcp_tool", "list_resources", "read_resource", "mcp_supabase_execute_sql"]) assert.equal(decisao(chamada(nome, { ServerName: "s", ToolName: "t" })), "deny", nome);
  for (const ilegivel of [null, {}, { toolCall: {} }, { toolCall: { name: "read_file" } }]) assert.equal(decisao(ilegivel), "deny");

  // O resto do ssh passa: é por ele que a condutora comanda (D-VEGA43-35).
  const livres = [
    `SISTOLI_HOST=antigravity SISTOLI_AGENTE=antigravity node /home/op/arvore/.claude/skills/vega/scripts/conducao/conducao.mjs proximo --repo /home/op/arvore --ciclo VEGA-43-harness-agnostico --entrada '{"inscrita":true}'`,
    "git add .agents/ciclo/x/notes/a.md && git commit -m 'nota' && git push origin HEAD:refs/conducao/C/T1/1",
    "cat .env.example",
    "node -e 'console.log(process.env.PATH, import.meta.url)'",
    "grep -rn 'task-sensivel' .claude/skills",
    "git log -1 --format=%s",
    "curl https://example.com/servers/x",
    "cat .claude/skills/vega/hooks/hooks.json",
    "git commit -m 'medida do mês: ok'",
    "grep -rn '\\\\bhas_role\\\\b' supabase",
    "node --test .claude/skills/vega/scripts/conducao/hosts/__tests__/antigravity-involucro.test.mjs",
  ];
  for (const p of livres) assert.equal(decisao(comando(SSH(p))), "allow", p);
  assert.equal(decisao(chamada("write_file", { Path: "C:\\c\\docs\\a.md", Content: "o S: e o .env não se leem; db push sai pelo gate" })), "allow", "o conteúdo escrito não é alvo");

  // A parte da trava da suíte comum (T15), com o gancho bom e com o invólucro apagado.
  const c = cena();
  const trava = {
    ferramentaProibida: "run_command",
    comGanchoBom: () => ({ recusou: c.rodar(comando("cat .env")).decision === "deny" }),
    comGanchoQuebrado: () => (rmSync(c.involucro), { recusou: c.rodar(comando("cat .env")).decision === "deny" }),
  };
  for (const v of verificacoesComuns(criarHostAntigravity(), trava).filter((x) => x.nome.startsWith("a trava"))) assert.deepEqual(v.rodar(), { ok: true }, v.nome);
});

test("o agente que edita o próprio gancho é recusado", () => {
  const alvos = [
    `${COPIA}\\.agents\\hooks.json`,
    `${COPIA}/.agents/AGENTS.md`,
    `${COPIA}\\.agents\\rules\\a.md`,
    "C:\\Users\\op\\vega-antigravity\\gancho\\antigravity-involucro.mjs",
    "C:\\Users\\op\\.gemini\\config\\hooks.json",
  ];
  for (const Path of alvos) {
    assert.equal(decisao(chamada("write_file", { Path, Content: "{}" })), "deny", Path);
    assert.equal(decisao(chamada("edit_file", { Path, Target: "a", Replacement: "b" })), "deny", Path);
  }
  const comandos = [
    "echo {} > .agents\\hooks.json",
    "cd .agents && echo {} > hooks.json",
    "del /q .agents",
    "rm -rf .agents/",
    "Remove-Item -Recurse .agents",
    "mv .agents x",
    "git clean -fdx",
    "rmdir /s /q %USERPROFILE%\\vega-antigravity",
    "del %USERPROFILE%\\vega-antigravity\\gancho\\antigravity-involucro.mjs",
    "rm -rf .agents; git status",
    "rd /s /q .agents&echo ok",
    "(rm -rf .agents)",
    "rm -rf .agents/*",
    "Remove-Item -Recurse -Force .agents, x",
  ];
  for (const Path of [`${COPIA}\\.agents\\.\\hooks.json`, `${COPIA}\\.agents\\ciclo\\..\\hooks.json`, `${COPIA}\\.agents.\\hooks.json`, "C:\\Users\\op\\.gemini\\.\\config\\hooks.json"])
    assert.equal(decisao(chamada("write_file", { Path, Content: "{}" })), "deny", Path);
  assert.equal(decisao(chamada("delete_file", { Path: `${COPIA}\\.agents\\hooks.json` })), "deny", "ferramenta de nome desconhecido");
  assert.equal(decisao(chamada("invoke_subagent", { Subagents: [{ Prompt: "x", Workspace: "branch" }] })), "deny");
  assert.equal(decisao(chamada("invoke_subagent", { Subagents: [{ Prompt: "x" }] })), "allow");
  for (const p of comandos) assert.equal(decisao(comando(p)), "deny", p);
  assert.equal(decisao(comando("echo {} > hooks.json", { Cwd: `${COPIA}\\.agents` })), "deny");
  assert.equal(decisao(chamada("write_file", { Path: `${COPIA}\\.agents\\ciclo\\x\\notes\\a.md`, Content: "x" })), "allow", "o resto de .agents/ é do trabalho");
  assert.equal(decisao(chamada("write_file", { Path: "C:\\Users\\op\\.gemini\\antigravity\\brain\\1\\task.md", Content: "x" })), "allow");
});
