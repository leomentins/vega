// Hotfix conducao-arvore-pronta (17/12/2026), três defeitos achados conduzindo o NEXS-33:
// a árvore da herdeira sem gate de commit, a lane do substrato fora da árvore nova, e o
// contexto velho do get_session depois do autocompact da maestra.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { adotarDaHerdeira, noPath, passoDeAdotarDaHerdeira, textoDaHerdeira } from "../conducao.mjs";
import { contextoDaLinha, contextoDoArquivo, contextoNaPasta } from "../contexto-local.mjs";
import { CONFERENCIAS_DA_HERDEIRA, arvorePronta, projetoComVerboDeArvore } from "../pre-voo.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const COM_DEPENDENCIA = JSON.stringify({ devDependencies: { turbo: "2.0.0" } });
const TRAZER = { ramo: "ciclo-X-1-aba", passagem: "a".repeat(40), tentativa: 1, nonce: "0".repeat(16) };

test("o texto da herdeira manda adotar a árvore logo depois do trazer-ramo, antes do passar-posse", () => {
  for (const niveis of [2, 3]) {
    const texto = textoDaHerdeira({ ciclo: "X-1", fase: "F2", sessao: "s", nota: null, trazer: TRAZER, niveis, adotar: { slug: "aba", lane: true, migracao: false } });
    const linhas = texto.split("\n");
    const passo1 = linhas.find((l) => l.startsWith("1. "));
    assert.match(passo1, /trazer-ramo .*Logo depois, na mesma <árvore>.*arvore\.mjs adotar --ciclo X-1 --slug aba --lane — /);
    assert.ok(texto.indexOf("arvore.mjs adotar") < texto.indexOf("passar-posse"), "o adotar vem antes do passar-posse");
    assert.ok(texto.indexOf("arvore.mjs adotar") < texto.indexOf("pre-voo"), "o adotar vem antes do pré-voo");
  }
  // Sem a peça (ciclo sem ramo, projeto consumidor): o texto segue como antes, sem o verbo.
  assert.doesNotMatch(textoDaHerdeira({ ciclo: "X-1", fase: "F2", sessao: "s", nota: null, trazer: TRAZER }), /arvore\.mjs adotar/);
});

test("o passo de adotar da herdeira lê as reservas quando a árvore anterior não as gravou", () => {
  assert.match(passoDeAdotarDaHerdeira("X-1", { conferirReservas: true }), /estado\.mjs lane ler --eixo migration e --eixo substrato/);
  assert.match(passoDeAdotarDaHerdeira("X-1", { migracao: true }), /adotar --ciclo X-1 --migracao —/);
  assert.doesNotMatch(passoDeAdotarDaHerdeira("X-1", { lane: true }), /lane ler/);
});

function repoGit(t) {
  const dir = pastaTemporaria("arvore-pronta-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = path.join(dir, "arvore");
  const hooks = path.join(dir, "hooks");
  mkdirSync(hooks, { recursive: true });
  execFileSync("git", ["init", "-q", repo]);
  execFileSync("git", ["-C", repo, "config", "core.hooksPath", hooks]);
  return { repo, hooks };
}

test("pré-voo da herdeira: arvore-pronta acusa a árvore sem gate de commit ou sem dependências, com o conserto", (t) => {
  assert.ok(CONFERENCIAS_DA_HERDEIRA.includes("arvore-pronta"));
  const { repo, hooks } = repoGit(t);
  writeFileSync(path.join(repo, "package.json"), COM_DEPENDENCIA);
  let c = arvorePronta(repo, "X-1");
  assert.equal(c.estado, "falha");
  assert.match(c.encontrado, /sem pre-commit/);
  assert.match(c.encontrado, /sem node_modules/);
  assert.match(c.remedio, /arvore\.mjs adotar --ciclo X-1/);
  writeFileSync(path.join(hooks, "pre-commit"), "#!/bin/sh\n");
  c = arvorePronta(repo, "X-1");
  assert.equal(c.estado, "falha", "com o hook e sem node_modules ainda falha (o caso do NEXS-33)");
  assert.doesNotMatch(c.encontrado, /pre-commit/);
  mkdirSync(path.join(repo, "node_modules"));
  assert.equal(arvorePronta(repo, "X-1").estado, "ok");
});

test("pré-voo da herdeira: projeto sem package.json não cobra node_modules", (t) => {
  const { repo, hooks } = repoGit(t);
  writeFileSync(path.join(hooks, "pre-commit"), "#!/bin/sh\n");
  assert.equal(arvorePronta(repo, "X-1").estado, "ok");
});

const resposta = (input, cacheLido = 0) => JSON.stringify({ type: "assistant", message: { model: "m", usage: { input_tokens: input, cache_read_input_tokens: cacheLido, cache_creation_input_tokens: 0 } } });
const fronteira = (pos) => JSON.stringify({ type: "system", subtype: "compact_boundary", compactMetadata: { preTokens: 467785, postTokens: pos } });

test("contexto local: a última resposta do transcript, e a fronteira de compactação sem resposta depois", (t) => {
  const dir = pastaTemporaria("contexto-local-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const id = "f7b816f6-096f-5597-a3ac-474d998bafdf";
  const pasta = path.join(dir, "-projeto");
  mkdirSync(pasta);
  const arquivo = path.join(pasta, `${id}.jsonl`);
  // Antes da compactação: o número alto (o que o get_session seguiu dando).
  writeFileSync(arquivo, [resposta(1000, 465610), JSON.stringify({ type: "user", message: { content: "x" } })].join("\n") + "\n");
  assert.equal(contextoDoArquivo(arquivo).usados, 466610);
  // Compactou e ainda não respondeu: vale o postTokens da fronteira.
  writeFileSync(arquivo, [resposta(1000, 465610), fronteira(22415)].join("\n") + "\n");
  assert.deepEqual(contextoDoArquivo(arquivo), { usados: 22415, origem: "compactacao" });
  // Respondeu depois: vale a resposta nova.
  writeFileSync(arquivo, [resposta(1000, 465610), fronteira(22415), resposta(5000, 160989)].join("\n") + "\n");
  // O modelo da resposta sai junto: o adaptador casa a janela dele (hotfix maestra-autocompact).
  assert.deepEqual(contextoNaPasta({ id, raiz: dir }), { usados: 165989, origem: "resposta", modelo: "m", arquivo });
  // Sem id, id fora da forma, sem raiz, ou sessão sem arquivo: null, e o verbo fica com o --contexto.
  assert.equal(contextoNaPasta({ id: undefined, raiz: dir }), null);
  assert.equal(contextoNaPasta({ id: "../x", raiz: dir }), null);
  assert.equal(contextoNaPasta({ id, raiz: "" }), null);
  assert.equal(contextoNaPasta({ id: "00000000-0000-0000-0000-000000000000", raiz: dir }), null);
});

test("contexto local: resposta sintética e de subagente não contam", () => {
  assert.equal(contextoDaLinha(JSON.stringify({ type: "assistant", isSidechain: true, message: { usage: { input_tokens: 9 } } })), null);
  assert.equal(contextoDaLinha(JSON.stringify({ type: "assistant", message: { model: "<synthetic>", usage: { input_tokens: 9 } } })), null);
  assert.equal(contextoDaLinha("{quebrada"), null);
});

test("pré-voo da herdeira: projeto sem verbo de árvore (o consumidor) não cobra a árvore pronta", (t) => {
  const { repo } = repoGit(t);
  writeFileSync(path.join(repo, "package.json"), COM_DEPENDENCIA);
  assert.equal(arvorePronta(repo, "X-1", { declaraArvore: false }).estado, "ok");
  assert.equal(arvorePronta(repo, "X-1", { declaraArvore: true }).estado, "falha", "contraprova: com o verbo, a mesma árvore falha");
});

test("contexto local: o mesmo id em duas pastas fica com o transcript escrito por último", (t) => {
  const dir = pastaTemporaria("contexto-local-dois-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const id = "f7b816f6-096f-5597-a3ac-474d998bafdf";
  const velho = path.join(dir, "-a", `${id}.jsonl`);
  const novo = path.join(dir, "-b", `${id}.jsonl`);
  mkdirSync(path.dirname(velho));
  mkdirSync(path.dirname(novo));
  writeFileSync(velho, resposta(466610) + "\n");
  writeFileSync(novo, resposta(165989) + "\n");
  utimesSync(velho, new Date(1000), new Date(1000));
  assert.equal(contextoNaPasta({ id, raiz: dir }).usados, 165989);
  utimesSync(novo, new Date(500), new Date(500));
  assert.equal(contextoNaPasta({ id, raiz: dir }).usados, 466610, "contraprova: invertido o mtime, vence o outro");
});

// Hotfix vega-arvore-pronta-consumidor (21/12/2026): o hub declara `posse` (o leitor dele) e não tem
// verbo de árvore; toda herdeira dele saía `arvore-pronta` em falha, com `arvore.mjs adotar` de remédio.
function declarar(repo, extra) {
  mkdirSync(path.join(repo, ".vega"), { recursive: true });
  const d = { esquema: 1, papel: "consumidor", versao: { corpo: "0.1.18" }, decisoes: { destino: "git", arquivo: ".vega/decisoes.jsonl" }, posse: { comando: ["node", "scripts/posse.mjs", "ler"] }, ...extra };
  writeFileSync(path.join(repo, ".vega", "declaracao.json"), JSON.stringify(d));
}

test("pré-voo da herdeira: projeto com posse e sem worktrees_de_ciclo (o hub) não cobra árvore pronta nem manda adotar", (t) => {
  const { repo } = repoGit(t);
  writeFileSync(path.join(repo, "package.json"), COM_DEPENDENCIA);
  declarar(repo, {});
  assert.equal(projetoComVerboDeArvore(repo), false);
  const c = arvorePronta(repo, "X-1");
  assert.equal(c.estado, "ok", c.encontrado);
  assert.equal(adotarDaHerdeira(repo, "X-1", "ciclo-X-1-aba"), null, "o texto da herdeira não manda arvore.mjs adotar");
});

test("pré-voo da herdeira: projeto que declara worktrees_de_ciclo (a Sistoli) segue cobrando a árvore pronta", (t) => {
  const { repo } = repoGit(t);
  writeFileSync(path.join(repo, "package.json"), COM_DEPENDENCIA);
  declarar(repo, { papel: "fonte", decisoes: { destino: "banco" }, versao: undefined, worktrees_de_ciclo: { ramo: "ciclo-", pasta: "x-worktrees" } });
  assert.equal(projetoComVerboDeArvore(repo), true);
  const c = arvorePronta(repo, "X-1");
  assert.equal(c.estado, "falha");
  assert.match(c.remedio, /arvore\.mjs adotar/);
});

test("pré-voo da herdeira: package.json sem dependência (só scripts) não cobra node_modules; com dependência, cobra", (t) => {
  const { repo, hooks } = repoGit(t);
  writeFileSync(path.join(hooks, "pre-commit"), "#!/bin/sh\n");
  writeFileSync(path.join(repo, "package.json"), JSON.stringify({ name: "hub", private: true, scripts: { test: "node --test" } }));
  assert.equal(arvorePronta(repo, "X-1").estado, "ok");
  writeFileSync(path.join(repo, "package.json"), JSON.stringify({ name: "hub", dependencies: {}, devDependencies: {} }));
  assert.equal(arvorePronta(repo, "X-1").estado, "ok", "listas vazias não pedem node_modules");
  writeFileSync(path.join(repo, "package.json"), COM_DEPENDENCIA);
  assert.match(arvorePronta(repo, "X-1").encontrado, /sem node_modules/, "contraprova: com dependência, cobra");
  writeFileSync(path.join(repo, "package.json"), "{quebrado");
  assert.match(arvorePronta(repo, "X-1").encontrado, /sem node_modules/, "ilegível: na dúvida, cobra");
});

test("conferir: executável da Verificação escrito com ~ se procura no home", (t) => {
  const home = pastaTemporaria("home-til-");
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const bin = path.join(home, ".local", "venv", "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, "python"), "#!/bin/sh\n");
  chmodSync(path.join(bin, "python"), 0o755);
  assert.equal(noPath("~/.local/venv/bin/python", "/nao/existe", "", home), true);
  assert.equal(noPath("~/.local/venv/bin/ausente", "/nao/existe", "", home), false, "contraprova: ausente segue ausente");
});
