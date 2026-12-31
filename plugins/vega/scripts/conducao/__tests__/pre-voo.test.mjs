/**
 * pre-voo.test.mjs — o pré-voo da condução (VEGA-29 T30, D-VEGA29-15, AC-VEGA29-12).
 *
 * A CLI do host e o `systemctl` são executáveis falsos num tmp, à frente do PATH:
 * nada depende da máquina. Cada conferência tem o seu caso de falha (sai
 * `perguntar pre-voo` com o que falhou e o remédio, exit 1, e nada se grava no
 * repositório), o caminho todo verde sai `ok`, e o aviso de tier avisa só a
 * tarefa de julgamento em `mecanico`. Por último, o núcleo não nomeia modelo
 * nem fornecedor.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { validar } from "../adaptador.mjs";
import { pedeJulgamento, ponteComRestart, preVoo as preVooDireto } from "../pre-voo.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { rodar } from "./in-process.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const NUCLEO = path.resolve(AQUI, "..");
const CLI = path.join(NUCLEO, "conducao.mjs");
const DECLARACAO = JSON.parse(readFileSync(path.join(AQUI, "fixtures", "projeto-de-teste", ".altair", "adaptador.json"), "utf8"));
const { cli: [BINARIO], variavelDoTrafego: VARIAVEL, ponte: { unidade: UNIDADE } } = DECLARACAO.sessao;
const CICLO = "TESTE-1-tier";

const tmps = [];
function tmp(prefixo) {
  const d = pastaTemporaria(prefixo);
  tmps.push(d);
  return d;
}
after(() => tmps.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** Instalação de projeto ligada, com `projectPath` relativo à raiz do projeto de mentira. */
const LISTA_VERDE = [{ id: "vega@marketplace-de-teste", scope: "project", enabled: true, projectPath: "." }];

/** Tarefa no formato público: anotações e um passo. */
function tarefa(n, { sensivel = "não", marcas = null, tier = null } = {}) {
  return [
    `### Tarefa ${n}: tarefa ${n}`,
    "",
    "**Estação:** servidor",
    "**Publicação:** não",
    `**Sensível:** ${sensivel}`,
    ...(marcas ? [`**Marcas:** ${marcas}`] : []),
    ...(tier ? [`**Tier:** ${tier}`] : []),
    `**Verificação:** \`test -f src/t${n}.mjs\``,
    `**Commit:** ${CICLO}-F1/T${n} — tarefa ${n}`,
    "",
    "**Arquivos:**",
    `- Criar: \`src/t${n}.mjs\``,
    "",
    "- [ ] **Passo 1: escrever**",
    "",
  ].join("\n");
}

/** O plano de julgamento: comum, sensível, conferência do operador, review-gate e fechamento. */
function plano({ tierDaFase = null, tiers = {} } = {}) {
  const t = (n, extra) => tarefa(n, { ...extra, tier: tiers[n] ?? null });
  return [
    `# ${CICLO}`,
    "",
    "**Fase:** F1",
    ...(tierDaFase ? [`**Tier:** ${tierDaFase}`] : []),
    "**Largura do ciclo:** 1",
    "",
    t(1),
    t(2, { sensivel: "sim" }),
    t(3, { marcas: "conferencia-do-operador" }),
    t(4, { marcas: "review-gate" }),
    t(5),
    t(6, { marcas: "fechamento-de-fase" }),
  ].join("\n");
}

/**
 * Projeto de mentira: declaração do projeto de teste (com o leitor público, para
 * o plano), PATH com os falsos, e o plano commitado. `host` e `systemctl` dizem o
 * que os falsos respondem; `settings` são os arquivos de configuração do projeto.
 */
function projeto({ lista = LISTA_VERDE, listaStatus = 0, restart = "always", loadState = "loaded", settings = {}, sem = [], declaracao = {}, declCompleta = null, texto = plano(), comBinario = true } = {}) {
  const repo = tmp("pre-voo-repo-");
  const bin = tmp("pre-voo-bin-");
  const decl = declCompleta ?? { ...DECLARACAO, codigo: "superpowers", ...declaracao };
  mkdirSync(path.join(repo, ".altair"));
  writeFileSync(path.join(repo, ".altair", "adaptador.json"), JSON.stringify(decl));
  for (const [rel, json] of Object.entries(settings)) {
    mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    writeFileSync(path.join(repo, rel), typeof json === "string" ? json : JSON.stringify(json));
  }
  mkdirSync(path.join(repo, "docs", "planos"), { recursive: true });
  writeFileSync(path.join(repo, "docs", "planos", `${CICLO}.md`), texto);
  const g = (...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8" }).trim();
  g("init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"], ["core.hooksPath", "/dev/null"]]) g("config", k, v);
  g("add", "-A");
  g("commit", "-q", "-m", "projeto");
  if (comBinario) {
    writeFileSync(path.join(bin, "lista.json"), typeof lista === "string" ? lista : JSON.stringify(lista));
    writeFileSync(path.join(bin, BINARIO), `#!/bin/sh\ncat "$(dirname "$0")/lista.json"\nexit ${listaStatus}\n`);
    chmodSync(path.join(bin, BINARIO), 0o755);
  }
  writeFileSync(path.join(bin, "systemctl.txt"), `Restart=${restart}\nLoadState=${loadState}\n`);
  writeFileSync(path.join(bin, "systemctl"), `#!/bin/sh\ncat "$(dirname "$0")/systemctl.txt"\n`);
  chmodSync(path.join(bin, "systemctl"), 0o755);
  const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` };
  delete env[VARIAVEL];
  for (const k of sem) delete env[k];
  return { repo, bin, g, env };
}

function preVoo(p, { ciclo = null, env = {} } = {}) {
  const args = [CLI, "pre-voo", "--repo", p.repo, ...(ciclo ? ["--ciclo", ciclo] : [])];
  const r = rodar(args.slice(1), { env: { ...p.env, ...env } });
  const linhas = r.stdout.split("\n").filter(Boolean);
  assert.equal(linhas.length, 1, `uma linha JSON: ${r.stdout}\n${r.stderr}`);
  return { status: r.status, saida: JSON.parse(linhas[0]), stderr: r.stderr };
}

/** Falhou só `conferencia`, com encontrado e remédio, exit 1, e nada se gravou no repositório. */
function falhouSo(p, r, conferencia, encontrado) {
  assert.equal(r.status, 1, r.stderr);
  assert.equal(r.saida.acao, "perguntar");
  assert.equal(r.saida.motivo, "pre-voo");
  assert.deepEqual(r.saida.falhas.map((f) => f.conferencia), [conferencia], JSON.stringify(r.saida.falhas));
  const [f] = r.saida.falhas;
  assert.match(f.encontrado, encontrado);
  assert.ok(f.remedio && f.remedio.trim(), "falha sem remédio");
  // Nenhuma filha: nenhum commit, nenhuma referência da condução.
  assert.equal(p.g("rev-list", "--count", "HEAD"), "1");
  assert.equal(p.g("for-each-ref", "--format=%(refname)"), "refs/heads/main");
}

describe("pré-voo: uma falha por conferência", () => {
  test("tudo verde: ok, as quatro conferências e nenhum aviso", () => {
    const p = projeto();
    const r = preVoo(p);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.saida.acao, "pre-voo");
    assert.equal(r.saida.ok, true);
    assert.deepEqual(r.saida.conferencias.map((c) => [c.conferencia, c.estado]), [
      ["plugin-carregado", "ok"],
      ["instalacao-unica", "ok"],
      ["ponte-com-restart", "ok"],
      ["trafego-ligado", "ok"],
    ]);
    assert.deepEqual(r.saida.avisos, []);
  });

  test("plugin ausente da lista do host: pergunta, com o remédio", () => {
    const p = projeto({ lista: [{ id: "outro@marketplace-de-teste", scope: "user", enabled: true }] });
    falhouSo(p, preVoo(p), "plugin-carregado", /vega fora da lista/);
  });

  test("o plugin da condução é o vega: a instalação com o nome antigo não o prova (decisão 16a)", () => {
    const p = projeto({ lista: [{ id: "altair@altair", scope: "project", enabled: true, projectPath: "." }] });
    falhouSo(p, preVoo(p), "plugin-carregado", /vega fora da lista/);
  });

  test("plugin instalado e desligado também não está carregado", () => {
    const p = projeto({ lista: [{ id: "vega@marketplace-de-teste", scope: "project", enabled: false, projectPath: "." }] });
    falhouSo(p, preVoo(p), "plugin-carregado", /instalado e desligado/);
  });

  test("CLI do host ausente: falha com remédio, nunca exceção crua", () => {
    const p = projeto({ comBinario: false });
    const r = preVoo(p);
    falhouSo(p, r, "plugin-carregado", new RegExp(`comando ausente: ${BINARIO}`));
    assert.doesNotMatch(r.stderr, /\n\s+at /);
  });

  test("CLI do host que sai com erro ou não devolve JSON: falha", () => {
    const p = projeto({ listaStatus: 3 });
    falhouSo(p, preVoo(p), "plugin-carregado", /saiu 3/);
    const q = projeto({ lista: "isto não é JSON" });
    falhouSo(q, preVoo(q), "plugin-carregado", /não devolveu JSON/);
  });

  test("instalação dupla na lista do host: pergunta", () => {
    const p = projeto({ lista: [...LISTA_VERDE, { id: "vega@outro-marketplace", scope: "user", enabled: true }] });
    falhouSo(p, preVoo(p), "instalacao-unica", /2 instalações de vega \(project, user\)/);
  });

  test("instalação de OUTRO projeto na lista do host não conta como dupla (nem desligada, nem ligada)", () => {
    for (const enabled of [false, true]) {
      const outro = { id: "vega@marketplace-de-teste", scope: "project", enabled, projectPath: tmp("pre-voo-outro-") };
      const p = projeto({ lista: [outro, ...LISTA_VERDE] });
      const r = preVoo(p);
      assert.equal(r.status, 0, JSON.stringify(r.saida));
      assert.equal(r.saida.conferencias.find((c) => c.conferencia === "instalacao-unica").estado, "ok");
    }
  });

  test("instalação só de outro projeto não carrega o plugin aqui", () => {
    const p = projeto({ lista: [{ id: "vega@marketplace-de-teste", scope: "project", enabled: true, projectPath: tmp("pre-voo-outro-") }] });
    falhouSo(p, preVoo(p), "plugin-carregado", /vega fora da lista/);
  });

  test("sem como provar que é de outro projeto, a entrada conta: git mudo ou projectPath que não resolve", () => {
    const outro = { id: "vega@outro-marketplace", scope: "project", enabled: true, projectPath: tmp("pre-voo-outro-") };
    const p = projeto({ lista: [...LISTA_VERDE, outro] });
    assert.equal(preVoo(p).status, 0);
    writeFileSync(path.join(p.bin, "git"), "#!/bin/sh\nexit 128\n");
    chmodSync(path.join(p.bin, "git"), 0o755);
    falhouSo(p, preVoo(p), "instalacao-unica", /2 instalações de vega .*1 sem prova de serem deste projeto: o git não disse a árvore principal/);
    const q = projeto({ lista: [...LISTA_VERDE, { ...outro, projectPath: path.join(tmp("pre-voo-sumiu-"), "nao-existe") }] });
    falhouSo(q, preVoo(q), "instalacao-unica", /2 instalações de vega .*não resolve/);
  });

  test("instalação que não deu para provar deste projeto não carrega o plugin aqui: git mudo ou projectPath que não resolve", () => {
    const outro = { id: "vega@marketplace-de-teste", scope: "project", enabled: true, projectPath: tmp("pre-voo-outro-") };
    const p = projeto({ lista: [outro] });
    writeFileSync(path.join(p.bin, "git"), "#!/bin/sh\nexit 128\n");
    chmodSync(path.join(p.bin, "git"), 0o755);
    falhouSo(p, preVoo(p), "plugin-carregado", /ligado só em instalação que não deu para provar deste projeto: o git não disse a árvore principal/);
    const q = projeto({ lista: [{ ...outro, projectPath: path.join(tmp("pre-voo-sumiu-"), "nao-existe") }] });
    falhouSo(q, preVoo(q), "plugin-carregado", /ligado só em instalação que não deu para provar deste projeto: projectPath .* não resolve/);
    const m = projeto({ lista: [{ ...outro, projectPath: 42 }] });
    falhouSo(m, preVoo(m), "plugin-carregado", /projectPath inválido \(42\)/);
  });

  test("projectPath relativo resolve contra a raiz do projeto, não contra o cwd do processo", () => {
    const p = projeto();
    writeFileSync(path.join(p.bin, "lista.json"), JSON.stringify([...LISTA_VERDE, { id: "vega@outro-marketplace", scope: "project", enabled: true, projectPath: "." }]));
    falhouSo(p, preVoo(p), "instalacao-unica", /2 instalações de vega/);
  });

  test("contraprova: instalação de projeto com projectPath deste projeto conta, inclusive vista de uma worktree", () => {
    const p = projeto();
    const deste = { id: "vega@outro-marketplace", scope: "project", enabled: true, projectPath: p.repo };
    writeFileSync(path.join(p.bin, "lista.json"), JSON.stringify([...LISTA_VERDE, deste]));
    falhouSo(p, preVoo(p), "instalacao-unica", /2 instalações de vega/);
    const wt = path.join(tmp("pre-voo-wt-"), "arvore");
    p.g("worktree", "add", "-q", "-b", "outra", wt);
    const r = preVoo({ ...p, repo: wt });
    assert.equal(r.status, 1, r.stderr);
    assert.deepEqual(r.saida.falhas.map((f) => f.conferencia), ["instalacao-unica"]);
    assert.match(r.saida.falhas[0].encontrado, /2 instalações de vega/);
  });

  test("instalação dupla pelo settings do projeto, que registra um hook do plugin à mão: pergunta", () => {
    const [rel] = DECLARACAO.sessao.settings;
    const settings = { [rel]: { hooks: { PreToolUse: [{ matcher: "", hooks: [{ type: "command", command: "node /x/plugins/vega/hooks/conducao-nonce-guard.js" }] }] } } };
    const p = projeto({ settings });
    falhouSo(p, preVoo(p), "instalacao-unica", new RegExp(`${rel.replace(/\./g, "\\.")} registra hook do plugin: .*conducao-nonce-guard\\.js`));
  });

  const GUARD_DE_ALCANCE = 'node "${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel)}"/.claude/skills/vega/hooks/operaria-alcance-guard.js';
  const comComandos = (...comandos) => {
    const [rel] = DECLARACAO.sessao.settings;
    return projeto({ settings: { [rel]: { hooks: { PreToolUse: [{ matcher: "", hooks: comandos.map((command) => ({ type: "command", command })) }] } } } });
  };

  test("o guard de alcance registrado nos settings do projeto passa no pré-voo", () => {
    const p = comComandos(GUARD_DE_ALCANCE);
    const r = preVoo(p);
    assert.equal(r.status, 0, r.stderr);
  });

  test("outro gancho do plugin ao lado do guard de alcance segue recusado", () => {
    const variacao = `${GUARD_DE_ALCANCE} || true`;
    const outro = "node /x/plugins/vega/hooks/conducao-nonce-guard.js";
    const p = comComandos(GUARD_DE_ALCANCE, variacao, outro);
    const r = preVoo(p);
    falhouSo(p, r, "instalacao-unica", /registra hook do plugin: /);
    const citado = r.saida.falhas[0].encontrado.split("registra hook do plugin: ")[1].split(" — ")[0];
    assert.deepEqual(citado.split(" · "), [variacao, outro]);
  });

  test("contraprova: settings com hook que não é do plugin não acusa", () => {
    const [rel] = DECLARACAO.sessao.settings;
    const settings = { [rel]: { hooks: { Stop: [{ hooks: [{ type: "command", command: "node .host/hooks/outro-guard.js" }] }] } } };
    const p = projeto({ settings });
    assert.equal(preVoo(p).status, 0);
  });

  test("ponte com Restart=no: pergunta", () => {
    const p = projeto({ restart: "no" });
    falhouSo(p, preVoo(p), "ponte-com-restart", new RegExp(`${UNIDADE.replace(/\./g, "\\.")} com Restart=no`));
  });

  test("ponte cuja unidade não existe: pergunta", () => {
    const p = projeto({ loadState: "not-found" });
    falhouSo(p, preVoo(p), "ponte-com-restart", /não existe/);
  });

  test("ponte sem unidade declarada: aviso nao-declarada, sem falhar", () => {
    const { ponte, ...sessao } = DECLARACAO.sessao;
    void ponte;
    const p = projeto({ declaracao: { sessao } });
    const r = preVoo(p);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.saida.conferencias.find((c) => c.conferencia === "ponte-com-restart").estado, "nao-declarada");
    assert.deepEqual(r.saida.avisos.map((a) => [a.tipo, a.conferencia]), [["nao-declarada", "ponte-com-restart"]]);
  });

  test("ponte no Windows: não se aplica, e nada se executa", () => {
    const p = projeto();
    const r = preVooDireto({ repo: p.repo, env: { ...p.env, PATH: "" }, plataforma: "win32" });
    const ponte = r.conferencias.find((c) => c.conferencia === "ponte-com-restart");
    assert.equal(ponte.estado, "nao-se-aplica");
    assert.match(ponte.encontrado, new RegExp(UNIDADE.replace(/\./g, "\\.")));
    assert.ok(!(r.falhas ?? []).some((f) => f.conferencia === "ponte-com-restart"));
  });

  test("contraprova: fora do Windows, systemctl ausente segue falha", () => {
    for (const plataforma of ["linux", "darwin"]) {
      const c = ponteComRestart(DECLARACAO, { env: { PATH: "" }, prazoMs: 5000, plataforma });
      assert.equal(c.estado, "falha", plataforma);
      assert.match(c.encontrado, /comando ausente: systemctl/);
    }
  });

  test("Windows sem unidade declarada: segue nao-declarada", () => {
    assert.equal(ponteComRestart({ sessao: {} }, { env: {}, prazoMs: 5000, plataforma: "win32" }).estado, "nao-declarada");
  });

  test("tráfego não essencial desligado no ambiente do processo: pergunta", () => {
    const p = projeto();
    falhouSo(p, preVoo(p, { env: { [VARIAVEL]: "1" } }), "trafego-ligado", /no ambiente do processo/);
  });

  test("tráfego não essencial desligado no env do settings do projeto: pergunta", () => {
    const rel = DECLARACAO.sessao.settings[1];
    const p = projeto({ settings: { [rel]: { env: { [VARIAVEL]: "1" } } } });
    falhouSo(p, preVoo(p), "trafego-ligado", new RegExp(`no env de ${rel.replace(/\./g, "\\.")}`));
  });

  test("declaração v4, sem o contrato do host: as conferências que dependem dele falham dizendo o campo", () => {
    const { tiers, ...semTiers } = DECLARACAO;
    void tiers;
    const p = projeto({ declCompleta: { ...semTiers, codigo: "superpowers", versao: 4, sessao: { modosSemClique: ["auto"] } } });
    const r = preVoo(p);
    assert.equal(r.status, 1);
    assert.deepEqual(r.saida.falhas.map((f) => f.encontrado), ["sessao.cli não declarado", "sessao.settings não declarado", "sessao.variavelDoTrafego não declarado"]);
    assert.ok(r.saida.falhas.every((f) => /declarar sessao\./.test(f.remedio)));
  });
});

/**
 * Fora da raiz do projeto (VEGA-37 T50, D-VEGA37-55, achado 3 da T28): a lista do
 * host é da máquina e não traz o plugin; o que prova que ele chegou à sessão é o
 * argv do processo da sessão. O host falso é o `node` por um link no PATH (o
 * executável da sessão é o binário de `sessao.cli[0]`), a lista sai por `-e`, e a
 * "sessão" é um processo desse binário que roda o pré-voo como filho, com ou sem
 * a raiz do plugin no argv.
 */
describe("pré-voo: plugin que chegou à sessão fora da raiz do projeto (T50)", () => {
  const RAIZ_DO_PLUGIN = path.resolve(NUCLEO, "..", "..");
  const SEM_VEGA = [{ id: "outro@marketplace-de-teste", scope: "user", enabled: true }];

  function naSessao({ comPlugin }) {
    const cli = [BINARIO, "-e", `process.stdout.write(${JSON.stringify(JSON.stringify(SEM_VEGA))})`];
    const p = projeto({ comBinario: false, declaracao: { sessao: { ...DECLARACAO.sessao, cli } } });
    symlinkSync(process.execPath, path.join(p.bin, BINARIO));
    const filho = `const r=require("node:child_process").spawnSync(process.execPath,${JSON.stringify([CLI, "pre-voo", "--repo", p.repo])},{encoding:"utf8"});process.stdout.write(r.stdout);process.stderr.write(r.stderr);process.exit(r.status??9)`;
    const argv = ["-e", filho, "--", ...(comPlugin ? ["--plugin-dir", RAIZ_DO_PLUGIN] : ["--sem-plugin"])];
    const r = spawnSync(path.join(p.bin, BINARIO), argv, { encoding: "utf8", env: p.env, cwd: p.repo });
    const linhas = r.stdout.split("\n").filter(Boolean);
    assert.equal(linhas.length, 1, `uma linha JSON: ${r.stdout}\n${r.stderr}`);
    return { p, r: { status: r.status, saida: JSON.parse(linhas[0]), stderr: r.stderr } };
  }

  test("plugin que chegou à sessão fora da raiz do projeto passa no pré-voo", { skip: process.platform !== "linux" && "sem /proc" }, () => {
    const { r } = naSessao({ comPlugin: true });
    assert.equal(r.status, 0, JSON.stringify(r.saida));
    const c = r.saida.conferencias.find((x) => x.conferencia === "plugin-carregado");
    assert.equal(c.estado, "ok");
    assert.match(c.encontrado, /chegou à sessão do host/);
  });

  test("fora da raiz sem o plugin na sessão o pré-voo segue reprovando", { skip: process.platform !== "linux" && "sem /proc" }, () => {
    const { p, r } = naSessao({ comPlugin: false });
    falhouSo(p, r, "plugin-carregado", /vega fora da lista/);
    const [f] = r.saida.falhas;
    assert.match(f.remedio, /fora da raiz do projeto, passar a pasta do plugin/);
    assert.match(f.remedio, /não recebeu/);
  });
});

describe("pré-voo: de quem é a entrada (débito prevoo-sem-projectpath, ruling 22-a)", () => {
  test("entrada de projeto sem projectPath e fora da árvore não conta como deste projeto: não prova o plugin e conta como dupla", () => {
    const solta = { id: "vega@marketplace-de-teste", scope: "project", enabled: true, installPath: tmp("pre-voo-cache-") };
    const p = projeto({ lista: [solta] });
    falhouSo(p, preVoo(p), "plugin-carregado", /ligado só em instalação que não deu para provar deste projeto: entrada de escopo project sem projectPath e fora da árvore do projeto/);
    const q = projeto({ lista: [{ id: "vega@marketplace-de-teste", scope: "project", enabled: true }] });
    falhouSo(q, preVoo(q), "plugin-carregado", /sem projectPath e fora da árvore do projeto/);
    const r = projeto({ lista: [...LISTA_VERDE, solta] });
    falhouSo(r, preVoo(r), "instalacao-unica", /2 instalações de vega .*1 sem prova de serem deste projeto: entrada de escopo project sem projectPath/);
  });

  test("contraprova: sem projectPath com installPath dentro da árvore (a pasta de skills do projeto) conta como deste", () => {
    const p = projeto();
    const pasta = path.join(p.repo, ".host", "skills", "vega");
    mkdirSync(pasta, { recursive: true });
    writeFileSync(path.join(p.bin, "lista.json"), JSON.stringify([{ id: "vega@skills-dir", scope: "project", enabled: true, installPath: pasta }]));
    const r = preVoo(p);
    assert.equal(r.status, 0, JSON.stringify(r.saida));
    assert.equal(r.saida.conferencias.find((c) => c.conferencia === "plugin-carregado").estado, "ok");
  });

  test("a instalação de outro projeto descartada sai citada no encontrado", () => {
    const vizinho = tmp("pre-voo-vizinho-");
    const outro = { id: "vega@marketplace-de-teste", scope: "project", enabled: true, projectPath: vizinho };
    const p = projeto({ lista: [outro, ...LISTA_VERDE] });
    const r = preVoo(p);
    assert.equal(r.status, 0, JSON.stringify(r.saida));
    for (const c of ["plugin-carregado", "instalacao-unica"]) {
      const { encontrado } = r.saida.conferencias.find((x) => x.conferencia === c);
      assert.ok(encontrado.includes(`descartada(s) por ser(em) de outro projeto: ${vizinho}`), `${c}: ${encontrado}`);
    }
    const q = projeto({ lista: [outro] });
    falhouSo(q, preVoo(q), "plugin-carregado", /vega fora da lista .*descartada\(s\) por ser\(em\) de outro projeto/);
  });

  test("em submódulo, a árvore principal é a do submódulo, inclusive vista de uma worktree dele", () => {
    const p = projeto();
    const sup = tmp("pre-voo-super-");
    const gs = (...a) => execFileSync("git", ["-C", sup, ...a], { encoding: "utf8" }).trim();
    gs("init", "-q", "-b", "main");
    for (const [k, v] of [["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"], ["core.hooksPath", "/dev/null"]]) gs("config", k, v);
    gs("-c", "protocol.file.allow=always", "submodule", "add", "-q", p.repo, "sub");
    const sub = path.join(sup, "sub");
    const wt = path.join(tmp("pre-voo-subwt-"), "arvore");
    execFileSync("git", ["-C", sub, "worktree", "add", "-q", "-b", "outra", wt]);
    writeFileSync(path.join(p.bin, "lista.json"), JSON.stringify([{ id: "vega@marketplace-de-teste", scope: "project", enabled: true, projectPath: sub }]));
    const r = preVoo({ ...p, repo: wt });
    assert.equal(r.status, 0, JSON.stringify(r.saida));
    assert.equal(r.saida.conferencias.find((c) => c.conferencia === "plugin-carregado").estado, "ok");
  });
});

describe("pré-voo: aviso de tier", () => {
  test("julgamento em mecanico avisa com o modelo declarado; comum em mecanico e inherit não avisam", () => {
    const p = projeto({ texto: plano({ tiers: { 1: "mecanico", 2: "mecanico", 3: "mecanico", 4: "mecanico", 5: "inherit", 6: "inherit" } }) });
    const r = preVoo(p, { ciclo: CICLO });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.saida.ok, true, "o aviso não para");
    assert.deepEqual(r.saida.avisos, [
      { tipo: "tier", task: "T2", tier: "mecanico", modelo: DECLARACAO.tiers.mecanico },
      { tipo: "tier", task: "T3", tier: "mecanico", modelo: DECLARACAO.tiers.mecanico },
      { tipo: "tier", task: "T4", tier: "mecanico", modelo: DECLARACAO.tiers.mecanico },
    ]);
  });

  test("sem Tier declarado vale inherit: nenhum aviso", () => {
    const p = projeto();
    assert.deepEqual(preVoo(p, { ciclo: CICLO }).saida.avisos, []);
  });

  test("o tier da fase vale para a tarefa sem o seu; o da tarefa vence o da fase", () => {
    const p = projeto({ texto: plano({ tierDaFase: "mecanico", tiers: { 2: "critico" } }) });
    const r = preVoo(p, { ciclo: CICLO });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.saida.avisos.map((a) => a.task), ["T3", "T4", "T6"]);
  });

  test("sem modelo no mapa, o aviso sai com modelo null", () => {
    const p = projeto({ texto: plano({ tiers: { 2: "mecanico" } }), declaracao: { tiers: {} } });
    assert.deepEqual(preVoo(p, { ciclo: CICLO }).saida.avisos, [{ tipo: "tier", task: "T2", tier: "mecanico", modelo: null }]);
  });

  test("tier fora do vocabulário não vira inherit calado: o plano sai ilegível no aviso", () => {
    const p = projeto({ texto: plano({ tiers: { 2: "baratinho" } }) });
    const r = preVoo(p, { ciclo: CICLO });
    assert.equal(r.status, 0);
    assert.deepEqual(r.saida.avisos.map((a) => [a.tipo, a.motivo]), [["plano-ilegivel", "declaracao-invalida"]]);
    assert.match(r.saida.avisos[0].detalhe, /T2 Tier: baratinho/);
  });

  test("tier junto de uma falha: a pergunta leva os avisos", () => {
    const p = projeto({ restart: "no", texto: plano({ tiers: { 4: "mecanico" } }) });
    const r = preVoo(p, { ciclo: CICLO });
    assert.equal(r.status, 1);
    assert.deepEqual(r.saida.avisos.map((a) => a.task), ["T4"]);
  });

  test("pedeJulgamento: fechamento, review-gate, conferência do operador e sensível; comum não", () => {
    const comum = { marcas: [], classe: "comum", fechamento: false };
    assert.equal(pedeJulgamento(comum), false);
    assert.equal(pedeJulgamento({ ...comum, fechamento: true }), true);
    assert.equal(pedeJulgamento({ ...comum, marcas: ["review-gate"] }), true);
    assert.equal(pedeJulgamento({ ...comum, marcas: ["conferencia-do-operador"] }), true);
    assert.equal(pedeJulgamento({ ...comum, marcas: ["gate-de-ux"] }, [{ marca: "gate-de-ux" }]), true);
    assert.equal(pedeJulgamento({ ...comum, classe: "sensivel" }), true);
  });
});

describe("declaração v5: tiers e contrato do host", () => {
  const { tiers, sessao, ...resto } = DECLARACAO;
  const v4 = { ...resto, versao: 4, sessao: { modosSemClique: sessao.modosSemClique } };

  test("a v4 segue aceita, sem os campos novos", () => {
    const lida = validar(v4);
    assert.equal(lida.versao, 4);
    assert.deepEqual(lida.tiers, {});
    assert.equal(lida.sessao.cli, null);
  });

  test("os campos novos são só da v5", () => {
    assert.throws(() => validar({ ...v4, tiers }), /tiers: só na versao 5/);
    assert.throws(() => validar({ ...v4, sessao: { ...v4.sessao, cli: sessao.cli } }), /sessao\.cli: só na versao 5/);
  });

  test("recusa tier fora do vocabulário, modelo vazio, argv vazio, variável que não é nome e settings fora da raiz", () => {
    const v5 = { ...DECLARACAO };
    assert.throws(() => validar({ ...v5, tiers: { barato: "x" } }), /campo desconhecido barato/);
    assert.throws(() => validar({ ...v5, tiers: { mecanico: " " } }), /tiers\.mecanico/);
    assert.throws(() => validar({ ...v5, sessao: { ...sessao, cli: [] } }), /sessao\.cli/);
    assert.throws(() => validar({ ...v5, sessao: { ...sessao, variavelDoTrafego: "A B" } }), /sessao\.variavelDoTrafego/);
    assert.throws(() => validar({ ...v5, sessao: { ...sessao, settings: ["../fora.json"] } }), /fora da raiz/);
  });
});

// ── o núcleo não nomeia modelo nem fornecedor (AC-VEGA29-12) ───────────────────
const NOMES = /anthropic|openai|claude|opus|sonnet|haiku|gpt-|gemini|grok|cursor|codex/i;

function codigoDoNucleo() {
  const deDir = (dir) => readdirSync(dir).filter((f) => f.endsWith(".mjs")).map((f) => path.join(dir, f));
  return [...deDir(NUCLEO), ...deDir(path.join(NUCLEO, "adaptadores"))];
}

test("o código do núcleo não cita nome de modelo nem de fornecedor, nem em comentário nem em string", () => {
  const arquivos = codigoDoNucleo();
  assert.ok(arquivos.length >= 10, `núcleo lido pela metade: ${arquivos.length} arquivos`);
  const achados = [];
  for (const arquivo of arquivos)
    readFileSync(arquivo, "utf8")
      .split("\n")
      .forEach((linha, i) => {
        if (NOMES.test(linha)) achados.push(`${path.relative(NUCLEO, arquivo)}:${i + 1}: ${linha.trim()}`);
      });
  assert.deepEqual(achados, []);
});

test("contraprova: o detector acha nome de modelo e de fornecedor, inclusive colado em identificador", () => {
  for (const sujo of ["modelo: 'Sonnet'", "// fornecedor OpenAI", "const doPush = 1", "gpt-x", "pasta .Claude/", "x-codex", "Gemini", "grok", "cursor"])
    assert.ok(NOMES.test(sujo), sujo);
  assert.equal(NOMES.test("const dePush = runs; tier mecanico, parecer, critico, inherit"), false);
});
