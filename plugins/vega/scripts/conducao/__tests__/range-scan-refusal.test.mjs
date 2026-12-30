// VEGA-38 T58 — a recusa de imagem ou PDF no range-scan diz arquivo, motivo e saída.
// destino: porta sempre
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { scanRange } from "../range-scan.mjs";

test("a recusa de imagem ou PDF diz arquivo, motivo e saída", (t) => {
  const repo = pastaTemporaria("range-scan-refusal-");
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-C", repo, "-c", "core.hooksPath=/dev/null", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "-q");
  git("config", "user.email", "t@t.invalid");
  git("config", "user.name", "t");
  // Nome com CPF sintético, montado aqui para este arquivo não se acusar.
  const cpf = ["111.444", "777-35"].join(".");
  mkdirSync(path.join(repo, ".agents"));
  writeFileSync(path.join(repo, ".agents", "laudo.pdf"), "a\n");
  writeFileSync(path.join(repo, ".agents", `foto-${cpf}.png`), "b\n");
  git("add", "-A");
  git("commit", "-q", "-m", "imagens");
  const short = git("rev-parse", "HEAD").slice(0, 8);

  const hits = scanRange({ repo, tips: [git("rev-parse", "HEAD")], remotes: false });

  const byFile = hits.find((h) => h.startsWith(".agents/laudo.pdf:0"));
  assert.ok(byFile, hits.join("\n"));
  assert.match(byFile, /PHI-IMAGE-BINARY — imagem e PDF a varredura não lê.*saída: refazer o commit.*sem o arquivo/);
  const byName = hits.find((h) => h.startsWith(`${short}  arquivo com nome recusado (blob `) && h.includes("PHI-IMAGE-BINARY"));
  assert.ok(byName, hits.join("\n"));
  assert.match(byName, /saída: /);
  assert.ok(!hits.some((h) => h.includes(cpf) || h.includes("foto-")), "o nome recusado nunca sai");
});
