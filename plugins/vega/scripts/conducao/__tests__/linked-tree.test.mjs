// Hotfix vega-paradas-windows (30/12/2026): a condução parava no Windows ao ligar as dependências na
// árvore temporária (EPERM do link simbólico) e ao procurar programa pelo nome sem extensão.
// destino: portão rápido — checagem de segundos, com git numa pasta temporária.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { noPath } from "../conducao.mjs";
import { ligarDependencias } from "../git-conducao.mjs";
import { linkEntry, removeLinkedTree } from "../linked-tree.mjs";
import { binarioNoPath, directCommand, rodar } from "../pre-voo.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const CONDUCAO = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

function mundo(t) {
  const raiz = pastaTemporaria("arvore-ligada-");
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const repo = path.join(raiz, "repo");
  mkdirSync(repo);
  const g = (...a) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.hooksPath=/dev/null", ...a], { encoding: "utf8" });
  g("init", "-q");
  writeFileSync(path.join(repo, ".gitignore"), "node_modules\n");
  writeFileSync(path.join(repo, "package.json"), "{}");
  g("add", ".");
  g("commit", "-qm", "a");
  const pacote = path.join(repo, "node_modules", "pkg");
  mkdirSync(pacote, { recursive: true });
  writeFileSync(path.join(pacote, "index.js"), "1");
  writeFileSync(path.join(repo, "node_modules", ".modules.yaml"), "m");
  const folder = path.join(raiz, "tmp");
  const dir = path.join(folder, "arvore");
  mkdirSync(folder);
  g("worktree", "add", "-q", "--detach", dir);
  return { raiz, repo, pacote, folder, dir, g };
}

test("no Windows: pasta vira junction de caminho absoluto e arquivo vira cópia", (t) => {
  const { raiz, repo, pacote } = mundo(t);
  const pedidos = [];
  const ligar = (...a) => pedidos.push(a);
  linkEntry(pacote, path.join(raiz, "p"), { plataforma: "win32", ligar });
  assert.deepEqual(pedidos, [[path.resolve(pacote), path.join(raiz, "p"), "junction"]]);
  linkEntry(path.join(repo, "node_modules", ".modules.yaml"), path.join(raiz, "m"), { plataforma: "win32", ligar });
  assert.equal(pedidos.length, 1, "arquivo não passa pelo link");
  assert.ok(lstatSync(path.join(raiz, "m")).isFile());
  // Contraprova: fora do Windows os dois seguem link simbólico, sem tipo.
  linkEntry(path.join(repo, "package.json"), path.join(raiz, "j"), { plataforma: "linux", ligar });
  assert.deepEqual(pedidos.at(-1), [path.join(repo, "package.json"), path.join(raiz, "j")]);
});

test("ligarDependencias no Windows: a pasta se lê pelo atalho e o arquivo solto é cópia", (t) => {
  const { repo, dir } = mundo(t);
  assert.deepEqual(ligarDependencias(repo, dir, { plataforma: "win32" }), {});
  assert.ok(lstatSync(path.join(dir, "node_modules", "pkg")).isSymbolicLink());
  assert.equal(readFileSync(path.join(dir, "node_modules", "pkg", "index.js"), "utf8"), "1");
  assert.ok(lstatSync(path.join(dir, "node_modules", ".modules.yaml")).isFile());
});

test("tirar a árvore ligada: a pasta já saiu quando o git roda, e a dependência de verdade fica", (t) => {
  const { repo, pacote, folder, dir, g } = mundo(t);
  ligarDependencias(repo, dir);
  const vistos = [];
  removeLinkedTree(repo, dir, {
    folder,
    git: (_, args) => {
      vistos.push([args[1], existsSync(folder)]);
      g(...args);
    },
  });
  assert.deepEqual(vistos, [["remove", false], ["prune", false]], "o git do Windows atravessaria a junction ainda de pé");
  assert.equal(readFileSync(path.join(pacote, "index.js"), "utf8"), "1");
  assert.equal(g("worktree", "list", "--porcelain").match(/^worktree /gm).length, 1, "o registro saiu");
});

test("nenhum script da condução força a remoção de árvore pelo git fora de linked-tree.mjs", () => {
  const forca = /"worktree",\s*"remove",\s*"--force"/;
  const comForca = readdirSync(CONDUCAO).filter((f) => f.endsWith(".mjs") && forca.test(readFileSync(path.join(CONDUCAO, f), "utf8")));
  assert.deepEqual(comForca, ["linked-tree.mjs"]);
});

test("no Windows o conferir e o pré-voo acham o programa pela extensão de executável", (t) => {
  const { raiz } = mundo(t);
  const bin = path.join(raiz, "bin");
  mkdirSync(bin);
  for (const f of ["ferramenta.exe", "atalho.cmd", "duplo", "duplo.cmd", "nota.txt"]) {
    writeFileSync(path.join(bin, f), "");
    chmodSync(path.join(bin, f), 0o755);
  }
  const acha = (nome, plataforma) => noPath(nome, raiz, bin, raiz, plataforma);
  assert.equal(acha("ferramenta", "win32"), true);
  assert.equal(acha("atalho", "win32"), true);
  assert.equal(acha("bin/atalho", "win32"), true, "caminho relativo ao repositório");
  assert.equal(acha("~/bin/ferramenta", "win32"), true, "no home");
  assert.equal(acha("nota", "win32"), false, "extensão que não é de programa");
  assert.equal(acha("ausente", "win32"), false);
  assert.equal(acha("ferramenta", "linux"), false, "contraprova: fora do Windows só o nome exato");
  assert.equal(binarioNoPath("atalho", { PATH: bin }, "win32"), realpathSync(path.join(bin, "atalho.cmd")));
  assert.equal(binarioNoPath("atalho", { PATH: bin }, "linux"), null);
  // O npm grava o script sh `duplo` ao lado do `duplo.cmd`: no Windows vale o atalho.
  assert.equal(binarioNoPath("duplo", { PATH: bin }, "win32"), realpathSync(path.join(bin, "duplo.cmd")));
});

test("programa do npm no Windows: roda o arquivo que o atalho .cmd chama, sem shell", (t) => {
  const { raiz } = mundo(t);
  const bin = path.join(raiz, "npm");
  mkdirSync(path.join(bin, "node_modules", "p"), { recursive: true });
  const alvo = (f) => path.join(bin, "node_modules", "p", f);
  writeFileSync(alvo("p.exe"), "");
  writeFileSync(alvo("p.mjs"), "console.log(JSON.stringify(process.argv.slice(2)))");
  writeFileSync(path.join(bin, "binario.cmd"), '@ECHO off\r\n"%dp0%\\node_modules\\p\\p.exe"   %*\r\n');
  writeFileSync(path.join(bin, "script.cmd"), 'IF EXIST "%dp0%\\node.exe" (\r\n)\r\nendLocal & "%_prog%"  "%dp0%\\node_modules\\p\\p.mjs" %*\r\n');
  writeFileSync(path.join(bin, "estranho.cmd"), "@echo oi\r\n");
  const env = { ...process.env, PATH: bin };
  const direto = (nome, plataforma = "win32") => directCommand([nome, "a b"], { env, plataforma });
  assert.deepEqual(direto("binario"), { argv: [alvo("p.exe"), "a b"] });
  assert.deepEqual(direto("script"), { argv: [process.execPath, alvo("p.mjs"), "a b"] });
  assert.deepEqual(direto("ausente"), { argv: ["ausente", "a b"] });
  assert.deepEqual(direto("binario", "linux"), { argv: ["binario", "a b"] }, "contraprova: fora do Windows nada muda");
  // O argumento chega inteiro, com espaço e com o que um shell interpretaria.
  assert.equal(rodar(["script", "a b", "&x"], { env, plataforma: "win32" }).stdout.trim(), '["a b","&x"]');
  const estranho = rodar(["estranho"], { env, plataforma: "win32" });
  assert.equal(estranho.ausente, undefined, "está instalado: o remédio não é instalar");
  assert.match(estranho.encontrado, /instalado como .*estranho\.cmd/);
  assert.equal(rodar(["ausente"], { env, plataforma: "win32" }).ausente, true);
});
