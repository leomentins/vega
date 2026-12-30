// VEGA-38 T41: a condução e a troca têm nome novo (`vega:conduct`, `vega:handoff`), e o nome antigo
// segue abrindo, porque pedidos já gravados em ciclo vivo citam os arquivos por caminho.
// destino: portão rápido
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";

import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { textoDaProximaSessao } from "../conducao.mjs";
import { contratoNoCommit } from "../git-conducao.mjs";

const AQUI = import.meta.dirname;
const PLUGIN = path.resolve(AQUI, "..", "..", "..");
const require = createRequire(import.meta.url);
const despacho = require(path.join(PLUGIN, "hooks", "despacho-guard.js"));

const skill = (...p) => path.join(PLUGIN, "skills", ...p);
const ler = (arquivo) => readFileSync(arquivo, "utf8");
const nomeDe = (arquivo) => /^---\nname: (\S+)$/m.exec(ler(arquivo))?.[1];
const refs = (pasta) => readdirSync(skill(pasta, "references")).filter((f) => f.endsWith(".md")).sort();

test("o pedido novo cita o caminho novo", () => {
  const pedido = textoDaProximaSessao({ ciclo: "HN-99-teste", fase: "F2", repo: path.resolve(PLUGIN, "..", "..", "..") });
  assert.match(pedido, /pela skill \S+\/skills\/conduct\/SKILL\.md/);
  assert.doesNotMatch(pedido, /skills\/conducao\//);
  assert.equal(despacho.papelDaConducao(pedido), "condutora");
  // O hook de janela é do projeto, fora do plugin: no plugin instalado não há o que conferir.
  const janela = path.resolve(PLUGIN, "..", "..", "hooks", "lib", "janela-de-contexto.js");
  if (existsSync(janela)) assert.equal(require(janela).papelDoPedido(pedido), "condutora");
});

test("o pedido antigo de ciclo vivo ainda abre", (t) => {
  const pedido = "Conduzir HN-99-teste — F2, pela skill /x/.claude/skills/vega/skills/conducao/SKILL.md (worktree conduzida: /w).";
  assert.equal(despacho.papelDaConducao(pedido), "condutora");
  assert.ok(existsSync(skill("conducao", "SKILL.md")));
  // O ramo aberto antes do nome novo só tem o contrato no caminho antigo, e o trazer ainda o lê.
  const dir = pastaTemporaria("skill-names-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...a) => execFileSync("git", a, { cwd: dir, encoding: "utf8" });
  const antigo = "plugin/skills/conducao/references/contrato.md";
  mkdirSync(path.join(dir, path.dirname(antigo)), { recursive: true });
  writeFileSync(path.join(dir, antigo), "contrato antigo\n");
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "base");
  assert.equal(contratoNoCommit(dir, "HEAD", antigo.replace("/conducao/", "/conduct/")).trim(), "contrato antigo");
});

test("as duas skills antigas mandam às novas", () => {
  for (const [antigo, novo] of [["conducao", "conduct"], ["troca", "handoff"]]) {
    assert.equal(nomeDe(skill(antigo, "SKILL.md")), antigo);
    assert.equal(nomeDe(skill(novo, "SKILL.md")), novo);
    assert.ok(ler(skill(antigo, "SKILL.md")).includes(`](../${novo}/SKILL.md)`), antigo);
  }
  assert.deepEqual(refs("conducao"), refs("conduct"));
  for (const f of refs("conducao")) {
    const linhas = ler(skill("conducao", "references", f)).trimEnd().split("\n");
    assert.equal(linhas.length, 1, f);
    assert.ok(linhas[0].includes(`](../../conduct/references/${f})`), f);
  }
});

test("todo link das referências resolve", () => {
  const arquivos = ["conducao", "conduct", "troca", "handoff"].flatMap((p) => [
    skill(p, "SKILL.md"),
    ...(existsSync(skill(p, "references")) ? refs(p).map((f) => skill(p, "references", f)) : []),
  ]);
  const quebrados = [];
  for (const arquivo of arquivos) {
    // Link dentro de crase é exemplo, não link.
    for (const [, alvo] of ler(arquivo).replace(/`[^`\n]*`(?!\])/g, "").matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^[a-z]+:|^#/.test(alvo)) continue;
      // No plugin instalado, o link para fora dele (texto do projeto) não tem o que resolver.
      const destino = path.resolve(path.dirname(arquivo), alvo.split("#")[0]);
      if (!destino.startsWith(PLUGIN)) continue;
      if (!existsSync(destino)) quebrados.push(`${path.relative(PLUGIN, arquivo)} → ${alvo}`);
    }
  }
  assert.deepEqual(quebrados, []);
});
