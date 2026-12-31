#!/usr/bin/env node
/**
 * range-scan.mjs — varre commit por commit o que vai subir a `refs/conducao*` (VEGA-38 T21).
 *
 * Em cada commit: a mensagem, o nome de todo arquivo que entrou ou mudou e o conteúdo dele. Merge
 * entra, comparado com cada pai: arquivo idêntico ao de um dos pais não se relê (o pai já está no
 * origin ou é varrido na mesma faixa), e só se acusa a linha que não está em nenhum dos pais.
 * Dado de paciente: na mensagem e no nome em qualquer pasta, e no conteúdo no território do
 * `phi-scan-staged.mjs`. Segredo: em tudo, com o marcador de fixture do gate de commit.
 * As fontes de detecção se acham pelo lugar deste arquivo: na árvore do projeto, em `scripts/` ao
 * lado do plugin; no plugin exportado, em `coletor/lib/`, sem o gate de território — ali o dado se
 * julga em todo arquivo de texto, e imagem em `.agents/` ou `.serena/memories/` é recusada.
 *
 * Saída: só `caminho:linha  tipo`; achado no nome ou na mensagem sai como `<commit>  tipo`, nunca o
 * texto. Exit 0 limpo · 2 achado · 3 não rodou (commit ilegível, fonte ausente ou erro). Só usa o Node
 * e as duas fontes de detecção: quem chama o copia de um commit antigo com elas, e roda a cópia.
 *
 * Uso: node range-scan.mjs --repo <dir> --tip <sha>... [--have <sha>...] [--only-have] [--no-secrets]
 * Sem `--only-have`, o que o origin já tem em ramo (`refs/remotes/origin`) também fica de fora.
 * `--no-secrets` julga só o dado de paciente (o item `dado-de-paciente` do portão do CI: segredo é de outro item).
 */
import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = (...candidates) => candidates.map((c) => new URL(c, import.meta.url)).find((u) => existsSync(u));
const detectors = source("../../../../scripts/lib/varredura-phi-segredo.mjs", "../../coletor/lib/varredura-phi-segredo.mjs");
if (!detectors) throw new Error("range-scan: a varredura de dado e segredo não está onde o plugin a procura");
const { scanContent, scanSegredo } = await import(detectors.href);
const gate = source("../../../../scripts/phi-scan-staged.mjs");
// Sem gate de território (plugin exportado), todo arquivo de texto é território. Imagem não se lê: nas
// pastas em que o gate de commit a recusa, recusa-se aqui também, para não subir calada.
const unreadImage = (file) => /^\.(agents|serena\/memories)\//i.test(file) && /\.(png|jpe?g|gif|webp|bmp|tiff?|pdf)$/i.test(file);
const { inPhiTerritory, judgeFile } = gate
  ? await import(gate.href)
  : { inPhiTerritory: () => true, judgeFile: (file, read) => (unreadImage(file) ? [{ line: 0, kind: "PHI-IMAGE-BINARY" }] : scanContent(read().toString("utf8"))) };

// A recusa de imagem ou PDF (e a da captura do antes) diz também o motivo e a saída (VEGA-38 T58).
const REDO = "refazer o commit (apagar no seguinte não basta)";
function wayOut(file, kind) {
  if (kind.startsWith("CAPTURA-")) return ` — a captura do antes só sobe em WebP dentro do teto; saída: regerar a foto e ${REDO}`;
  const image = kind === "PHI-IMAGE-BINARY" || /\.(png|jpe?g|gif|webp|bmp|tiff?|pdf)$/i.test(file);
  return image ? ` — imagem e PDF a varredura não lê, por isso não sobem daqui; saída: ${REDO}, sem o arquivo, e guardá-lo fora do git` : "";
}

const FIXTURE_MARKER = "SECRETS-SCAN" + "-FIXTURE"; // concat p/ não se auto-flagrar, como no gate de commit

/** Os segredos do texto, sem as linhas com o marcador de fixture. */
function secretsIn(text) {
  const lines = text.split("\n");
  return scanSegredo(text).filter((h) => !lines[h.line - 1].includes(FIXTURE_MARKER));
}

function git(repo, args) {
  return execFileSync("git", ["-C", repo, "-c", "core.quotePath=false", ...args], { maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
}

// O id de rodada do GitHub Actions tem 11 dígitos, e perto de 1% passa no dígito verificador de CPF. Medido em
// 30/12/2026: 4 ids citados em mensagem desde 01/10 davam CPF válido, os 4 rodadas de verdade, e a saída seria
// reescrever histórico já empurrado. Na mensagem do commit, e só nela, o número colado à marca de rodada não se
// julga. As marcas são as que as mensagens usam. Risco aceito: um CPF escrito logo depois de uma
// delas passa, inclusive depois de `CI` de cédula de identidade.
const RUN_ID = /(?<=(?:^|[^\p{L}\p{N}_])(?:(?:runs?|rodadas?|ci)(?::|:?[ \n])|actions\/runs\/))\d{11}(?!\d)/giu;
const withoutRunIds = (message) => message.replace(RUN_ID, "#".repeat(11));

/** `path → { oid, mode, from }` dos arquivos do commit contra um pai (ou contra o vazio). */
function changed(repo, parent, commit) {
  const args = ["diff-tree", "-r", "-z", "--no-renames", "--no-commit-id", "--full-index", ...(parent ? [parent, commit] : ["--root", commit])];
  const parts = git(repo, args).toString("utf8").split("\0");
  const files = new Map();
  const removed = new Map();
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [, mode, from, oid, status] = /^:\d+ (\d+) ([0-9a-f]+) ([0-9a-f]+) (\w)/.exec(parts[i]) ?? [];
    if (!status) throw new Error("diff-tree ilegível");
    if (status === "D") removed.set(from, parts[i + 1]);
    else files.set(parts[i + 1], { oid, mode, from });
  }
  return { files, removed };
}

const blob = (repo, oid) => git(repo, ["cat-file", "blob", oid]);

/** As linhas de cada versão do arquivo nos pais (vazio para o que o pai não tem). */
function parentLines(repo, olds) {
  const seen = new Set();
  for (const oid of olds) {
    if (!oid || /^0+$/.test(oid)) continue;
    for (const l of blob(repo, oid).toString("utf8").split("\n")) seen.add(l);
  }
  return seen;
}

function scanCommit(repo, commit, out, secrets) {
  const secretHits = (text) => (secrets ? secretsIn(text) : []);
  const short = commit.slice(0, 8);
  const [parentList, ...rest] = git(repo, ["log", "-1", "--format=%P%x00%B", commit]).toString("utf8").split("\0");
  const message = rest.join("\0");
  for (const h of [...scanContent(withoutRunIds(message)), ...secretHits(message)]) out.add(`${short}  mensagem: ${h.kind}`);
  const parents = parentList.split(" ").filter(Boolean);
  const diffs = (parents.length ? parents : [null]).map((p) => changed(repo, p, commit));
  // Só o que difere de todos os pais entrou neste commit.
  for (const [file, { oid, mode }] of diffs[0].files) {
    if (!diffs.every((d) => d.files.has(file))) continue;
    const nameHits = [...scanContent(file), ...secretHits(file)];
    for (const h of nameHits) out.add(`${short}  nome de arquivo: ${h.kind}`);
    // Submódulo não tem blob; renomeado sem mudar já estava no histórico.
    if (mode === "160000") continue;
    const movedFrom = diffs.map((d) => d.removed.get(oid)).find(Boolean);
    const where = (line) => (nameHits.length ? `${short}  arquivo com nome recusado (blob ${oid.slice(0, 8)})${line ? `, linha ${line}` : ""}` : `${file.replace(/\p{Cc}/gu, "?")}:${line}`); // quebra de linha no nome não vira comando no log do CI
    let buf;
    const read = () => (buf ??= blob(repo, oid));
    let lines = null;
    const isNew = (line) => {
      if (!line) return true;
      lines ??= { mine: read().toString("utf8").split("\n"), old: parentLines(repo, diffs.map((d) => d.files.get(file).from)) };
      return !lines.old.has(lines.mine[line - 1]);
    };
    let hits = inPhiTerritory(file) ? judgeFile(file, read) : [];
    if (secrets) read();
    // Como o gate de commit, só o byte nulo faz o arquivo não ser texto: um byte latin-1 não esconde o segredo.
    if (secrets && !buf.includes(0)) hits.push(...secretsIn(buf.toString("utf8")));
    // Movido sem mudar já foi varrido onde estava; só conta o que o lugar novo acrescenta (a recusa pelo
    // caminho, ou o conteúdo que entra no território vindo de fora dele).
    if (movedFrom && (!inPhiTerritory(file) || inPhiTerritory(movedFrom))) hits = hits.filter((h) => h.line === 0);
    for (const h of hits) if (isNew(h.line)) out.add(`${where(h.line)}  ${h.kind}${h.line === 0 ? wayOut(file, h.kind) : ""}`);
  }
}

/** Os achados dos commits de `tips` que `have` e o origin não têm, do mais antigo ao mais novo. */
export function scanRange({ repo, tips, have = [], remotes = true, secrets = true }) {
  // Só commit: o `rev-list` de um blob ou árvore não lista nada, e nada varrido passaria por limpo.
  for (const tip of tips) if (git(repo, ["cat-file", "-t", tip]).toString("utf8").trim() !== "commit") throw new Error("ponta que não é commit");
  const exists = have.filter((h) => {
    try {
      git(repo, ["cat-file", "-e", `${h}^{commit}`]);
      return true;
    } catch {
      return false;
    }
  });
  const commits = git(repo, ["rev-list", "--reverse", "--topo-order", ...tips, "--not", ...(remotes ? ["--remotes=origin"] : []), ...exists])
    .toString("utf8")
    .split("\n")
    .filter(Boolean);
  const out = new Set();
  for (const c of commits) scanCommit(repo, c, out, secrets);
  return [...out];
}

const isEntry = (() => {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return true;
  }
})();

if (isEntry) {
  try {
    const argv = process.argv.slice(2);
    const all = (name) => argv.flatMap((a, i) => (a === name && argv[i + 1] ? [argv[i + 1]] : []));
    const tips = all("--tip");
    if (!tips.length) throw new Error("sem --tip");
    const hits = scanRange({ repo: all("--repo")[0] ?? process.cwd(), tips, have: all("--have"), remotes: !argv.includes("--only-have"), secrets: !argv.includes("--no-secrets") });
    for (const h of hits) process.stdout.write(`${h}\n`);
    process.exit(hits.length ? 2 : 0);
  } catch (e) {
    // Só a primeira linha do erro, sem o conteúdo de arquivo nenhum.
    process.stderr.write(`range-scan: não rodou: ${String(e?.message ?? e).split("\n")[0]}\n`);
    process.exit(3);
  }
}
