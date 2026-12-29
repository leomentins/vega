"use strict";
// .claude/hooks/immutable-sections-guard.js
//
// LOCAL-IS-LIVE, POR RULING (D-HN38-12, 09/09/2026). Este guard NAO foi colapsado no motor
// junto com os outros tres do nucleo: ele fica no GATE DE COMMIT, e nao no canal dos hosts.
// Mover para o canal trocaria um gate host-agnostico por construcao (o `.husky/pre-commit`
// roda igual nos quatro) por um gate de ferramenta — ponto de enforcement diferente, nao
// consolidacao. O homonimo que `harness-core` embarca continua REGISTRADO, nao apagado: ele
// e a generalizacao config-driven deste, e nenhum host o alcanca (o `hooks.json` do plugin
// deixou de registrar hook nenhum na T15 — os hooks do motor rodam da arvore, por
// `.claude/skills/vega/motor/hooks-do-motor.mjs`, desde a HN-29 T8).
//
// O QUE MUDOU NA T15 (fecha AE-HN20-IMMUTABLE-GUARD-HARDCODE-PERSISTS): o caminho do
// documento protegido saiu do codigo. Desde a HN-29 T12 ele vem da declaracao do projeto a
// fabrica, `.vega/declaracao.json` (`immutable_docs`), lida pelo leitor dela
// (`.claude/skills/vega/scripts/vega/declaracao.mjs`). So o CAMINHO saiu — as secoes
// travadas seguem declaradas no frontmatter do proprio documento, que e onde a decisao
// mora. Declaracao ausente, ilegivel ou sem a chave = fail-loud, nunca pass silencioso:
// este gate protege secao imutavel de blueprint, e desligar por omissao seria o silencio
// indistinguivel de verde (`dev-discipline.md` §Veredito de CI; D-HN29-5a).
//
// Pre-commit guard: parse immutable_sections from frontmatter of each declared doc,
// scan staged diff for changes inside listed sections, exit 1 if intersect.
//
// WIRED em .husky/pre-commit pós-HN-7 F7 — gate runtime das immutable_sections
// declaradas em F4 Step 5.3.2. Override só com `git commit --no-verify` + aprovação
// Leo explícita (ver CLAUDE.md §O que NUNCA Fazer).
//
// Strategy (VEGA-45 T9): compara duas versoes do documento, a de `HEAD` e a staged
// (`git show HEAD:<doc>` e `git show :<doc>`), cada uma com o seu mapa de secoes. A lista das
// travadas vem de `HEAD`. Reprova: documento ausente do indice; item tirado de
// `immutable_sections`; texto de secao travada (do titulo ao proximo do mesmo nivel ou acima)
// diferente; e linha removida (no mapa de HEAD) ou acrescentada (no mapa staged) dentro dela,
// que pega a secao mudada de lugar. O arquivo do disco nao entra: um mapa feito do texto ja
// editado desliza quando o mesmo commit corta linha acima da secao.

const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

// --- caminho do documento protegido: DECLARACAO, nao codigo (D-HN38-12 / HN-29 T12) ---
// Fail-loud nas formas de "declaracao que nao declara nada": ausente, ilegivel, forma
// errada, sem a chave. Chave ausente sai do leitor como lista vazia, e lista vazia aqui
// reprova: o guard existe porque ESTE repo tem secao imutavel de blueprint, e sair 0 por
// omissao seria apagar o gate calado.
const ROOT = process.env.CLAUDE_PROJECT_DIR || process.cwd();

function morre(msg) {
  console.error(`immutable-sections-guard: ${msg}`);
  process.exit(1);
}

// O leitor mora em lugar diferente conforme onde o guard mora (HN-29 T46): na fonte, o guard
// fica em `.claude/hooks/` e o leitor em `.claude/skills/vega/scripts/vega/`; no plugin
// exportado, a `lista-corpo.txt` poe o guard em `plugins/vega/motor/` e o leitor em
// `plugins/vega/scripts/vega/`. Carrega o primeiro que existe; nenhum = fail-loud.
const READER_PATHS = [
  path.join(__dirname, "../skills/vega/scripts/vega/declaracao.mjs"),
  path.join(__dirname, "../scripts/vega/declaracao.mjs"),
];

let declaracao;
let arquivoDaDeclaracao;
try {
  const reader = READER_PATHS.find((p) => fs.existsSync(p));
  if (!reader)
    morre(
      `leitor da declaracao nao encontrado em nenhum dos dois lugares: ${READER_PATHS.join(" · ")}.`,
    );
  const { lerDeclaracao } = require(reader);
  ({ declaracao, arquivo: arquivoDaDeclaracao } = lerDeclaracao(ROOT));
} catch (e) {
  morre(`${e.message} — nao ha o que proteger declarado.`);
}

const IMMUTABLE_DOCS = declaracao.immutable_docs;
if (IMMUTABLE_DOCS.length === 0)
  morre(`\`immutable_docs\` ausente ou vazio em ${arquivoDaDeclaracao}.`);

/**
 * Texto do objeto, ou `null` quando ele nao existe na arvore (ou nao ha `HEAD`). Objeto que a
 * arvore lista e o git nao entrega e erro, nunca "documento novo".
 */
function blob(rev, doc) {
  if (
    rev === "HEAD" &&
    git(["rev-parse", "--verify", "-q", "HEAD"]).status === 1
  )
    return null;
  const list =
    rev === "HEAD"
      ? ["ls-tree", "--name-only", "HEAD", "--", doc]
      : ["ls-files", "--", doc];
  if (gitOut(list).trim() === "") return null;
  return gitOut(["show", `${rev}:${doc}`]).replace(/\r\n/g, "\n");
}

function git(args) {
  return spawnSync("git", args, { encoding: "utf8", maxBuffer: 1 << 26 });
}

function gitOut(args) {
  const r = git(args);
  if (r.status !== 0)
    morre(
      `git ${args.join(" ")} falhou: ${String(r.stderr || r.error).trim()}`,
    );
  return r.stdout;
}

/** `immutable_sections` do frontmatter (lista em bloco ou `[a, b]`); `null` sem frontmatter. */
function lockedList(text) {
  const fm = text.match(/^---\n([\s\S]*?)\n---\n/);
  if (!fm) return null;
  const lines = fm[1].split("\n");
  const start = lines.findIndex((l) => /^immutable_sections\s*:/.test(l));
  if (start < 0) return [];
  // O bloco vai ate a proxima chave na coluna 0: linha vazia e comentario no meio nao o encerram.
  const rest = lines.slice(start + 1);
  const next = rest.findIndex((l) => /^[^\s#-]/.test(l));
  const block = (next < 0 ? rest : rest.slice(0, next)).filter(
    (l) => !/^\s*(#|$)/.test(l),
  );
  const value = lines[start].replace(/^immutable_sections\s*:/, "").trim();
  const clean = (v) => v.trim().replace(/^['"]|['"]$/g, "");
  // Forma que este leitor nao le seria "nada travado": recusa.
  const unreadable = () =>
    morre("`immutable_sections` numa forma que o guard nao le — refusing.");
  const inline = value.match(/^\[(.*)\]$/);
  if (inline && block.length === 0)
    return inline[1].split(",").map(clean).filter(Boolean);
  if (value !== "" || block.length === 0) unreadable();
  return block.map((l) => clean(l.match(/^\s*-\s+(.*)$/)?.[1] ?? unreadable()));
}

/** As ancoras da lista; item sem ancora, ou ancora sem titulo no texto, e trava que nada trava. */
function anchorsOf(sections, text, doc) {
  const anchors = sections.map((s) => {
    const anchor = s.match(/^§?([A-Z](?:\.[0-9A-Z]+)*)(?=[\s:]|$)/)?.[1];
    if (!anchor)
      morre(
        `${doc}: item "${s}" de immutable_sections sem ancora de secao — refusing.`,
      );
    return anchor;
  });
  const titles = headings(text.split("\n")).map((h) => h?.anchor);
  for (const a of anchors)
    if (!titles.some((t) => t === a || t?.startsWith(`${a}.`)))
      morre(
        `${doc}: §${a} esta em immutable_sections e nenhum titulo do documento a abre — refusing.`,
      );
  return anchors;
}

// Titulo de secao: `### §A.3 ...`, `### M.1 — ...`, `## PARTE H — ...`. Qualquer outro titulo
// (`## DIVERGÊNCIAS ABERTAS`) nao tem ancora, mas encerra a secao do mesmo nivel ou abaixo.
const HEADING = /^(#{1,6})[ \t]+(.*)$/;
const ANCHOR = /^(?:PARTE[ \t]+)?§?([A-Z](?:\.[0-9A-Z]+)*)(?=[ \t.:]|$)/;

/** Para cada linha que e titulo (fora de cerca de codigo), o nivel e a ancora; o resto, `null`. */
function headings(lines) {
  let fence = null; // a cerca aberta: so fecha a mesma marca, com o mesmo tamanho ou mais, sozinha
  return lines.map((line) => {
    const [, mark, info] = line.match(/^\s*(`{3,}|~{3,})(.*)$/) ?? [];
    if (mark) {
      if (!fence) fence = mark;
      else if (
        mark[0] === fence[0] &&
        mark.length >= fence.length &&
        info.trim() === ""
      )
        fence = null;
    }
    const h = fence ? null : line.match(HEADING);
    return h ? { depth: h[1].length, anchor: h[2].match(ANCHOR)?.[1] } : null;
  });
}

/** Para cada linha, a ancora travada em que ela cai (ou `null`). Indice 0 = linha 1. */
function lockedMap(text, anchors) {
  const lines = text.split("\n");
  let current = null;
  let depth = 0;
  const map = headings(lines).map((h) => {
    if (h) {
      if (current && h.depth <= depth) current = null;
      const { anchor } = h;
      if (
        !current &&
        anchor &&
        anchors.some((a) => anchor === a || anchor.startsWith(`${a}.`))
      ) {
        current = anchor;
        depth = h.depth;
      }
    }
    return current;
  });
  return { lines, map };
}

/** O texto de cada secao travada; a linha em branco do fim nao conta. */
function sectionTexts({ lines, map }) {
  const out = new Map();
  map.forEach(
    (anchor, i) =>
      anchor && out.set(anchor, `${out.get(anchor) ?? ""}${lines[i]}\n`),
  );
  for (const [anchor, text] of out) out.set(anchor, text.trimEnd());
  return out;
}

/** Violacoes de UM documento protegido. `[]` = nada a acusar neste doc. */
function conferirDoc(doc) {
  const staged = blob("", doc);
  if (staged === null)
    morre(
      `${doc}: documento declarado em immutable_docs ausente do indice — refusing.`,
    );
  const head = blob("HEAD", doc);
  if (head === staged) return []; // intocado
  if (head === null) {
    const list = lockedList(staged) ?? [];
    anchorsOf(list, staged, doc); // documento novo: a lista dele ja nasce valendo
    return [];
  }

  const sections = lockedList(head);
  if (sections === null)
    morre(`${doc}: frontmatter ausente em HEAD — refusing.`);
  const stagedSections = lockedList(staged) ?? [];
  anchorsOf(stagedSections, staged, doc); // item novo que nao trava nada nao entra
  if (sections.length === 0) return []; // No locked sections declared — pass
  const anchors = anchorsOf(sections, head, doc);

  const violations = [];
  for (const s of sections)
    if (!stagedSections.includes(s))
      violations.push({
        section: s,
        line: "item tirado de immutable_sections",
      });

  const before = lockedMap(head, anchors);
  const after = lockedMap(staged, anchors);
  const textBefore = sectionTexts(before);
  const textAfter = sectionTexts(after);
  for (const anchor of new Set([...textBefore.keys(), ...textAfter.keys()]))
    if (textBefore.get(anchor) !== textAfter.get(anchor))
      violations.push({
        section: `§${anchor}`,
        line: "o texto da secao mudou",
      });

  const diff = gitOut([
    "diff",
    "--cached",
    "-U0",
    "--no-color",
    "--no-ext-diff",
    "--",
    doc,
  ]);
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  for (const line of diff.split("\n")) {
    const hunk = line.match(/^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      inHunk = true;
      continue;
    }
    if (!inHunk || line.slice(1).trim() === "") {
      // Linha em branco: conta a posicao, nao acusa (o texto da secao ja foi comparado).
      if (inHunk && line.startsWith("-")) oldLine++;
      else if (inHunk && line.startsWith("+")) newLine++;
      continue;
    }
    if (line.startsWith("+")) {
      const anchor = after.map[newLine - 1];
      if (anchor)
        violations.push({
          section: `§${anchor}`,
          line: `+${line.slice(1, 100)} (linha staged ${newLine})`,
        });
      newLine++;
    } else if (line.startsWith("-")) {
      const anchor = before.map[oldLine - 1];
      if (anchor)
        violations.push({
          section: `§${anchor}`,
          line: `-${line.slice(1, 100)} (linha de HEAD ${oldLine})`,
        });
      oldLine++;
    }
  }

  return violations.map((v) => ({ ...v, doc, sections }));
}

// Documento que a declaracao de `HEAD` protege nao sai da lista no commit que o muda.
const DECLARATION = ".vega/declaracao.json";
const declaredAtHead =
  JSON.parse(blob("HEAD", DECLARATION) ?? "{}").immutable_docs ?? [];
const dropped = declaredAtHead.filter((doc) => !IMMUTABLE_DOCS.includes(doc));
if (dropped.length > 0)
  morre(
    `${dropped.join(", ")}: estava em immutable_docs de HEAD e saiu de ${arquivoDaDeclaracao} — refusing.`,
  );

const todas = IMMUTABLE_DOCS.flatMap((doc) => conferirDoc(doc));

if (todas.length > 0) {
  console.error(
    "immutable-sections-guard: BLOCKED — diff touches immutable sections:",
  );
  for (const v of todas.slice(0, 5)) {
    console.error(`  ${v.doc} ${v.section}: ${v.line}`);
  }
  const travadas = [...new Set(todas.flatMap((v) => v.sections))];
  console.error(
    `Total violations: ${todas.length}. Locked sections: ${travadas.join(", ")}.`,
  );
  console.error(
    "Override (Leo only): git commit --no-verify (REQUIRES explicit approval — see CLAUDE.md §O que NUNCA Fazer).",
  );
  process.exit(1);
}
process.exit(0);
