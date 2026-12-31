/**
 * conducao-consertos-proximo.test.mjs — consertos da condução depois do
 * ATRM-52 (hotfix conducao-consertos-pos-atrm52, ruling 1-a de Rita, 28/10/2026),
 * na parte que o `proximo` e o `conferir` decidem:
 *
 *   P16  estado da filha na entrada sensível a caixa
 *   C24  `conferir` lê palavra-chave de shell como binário (`binario-ausente`)
 *   C24  merge de origin/main derruba a herança da autorização; task nova comum
 *        conta como mudança de classe
 *   —    `autorizar-ciclo`: o sim de Rita vale para todas as fases do ciclo, salvo os gates
 *
 * Hooks desligados no repo de teste (core.hooksPath=/dev/null); origin bare em
 * pasta temporária, porque os verbos de autorização empurram a cópia do ciclo.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { executaveisDaVerificacao } from "../conducao.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { rodar } from "./in-process.mjs";
import { doMolde } from "./molde.mjs";

const CICLO = "TESTE-1-conducao";
const CAMINHO = `.agents/ciclo/teste/${CICLO}/canonico.md`;
const RULING = `${CICLO}-F1/D-TESTE1-7 — re-plano de T3: depende da T1`;

function task(id, { inputs = "`README.md`", steps = "faz", fase = "F1" } = {}) {
  return [
    `#### ${id} — tarefa ${id}`,
    "",
    `- **Objetivo:** tarefa ${id}`,
    "- **satisfies:** [AC-TESTE1-1]",
    `- **Inputs:** ${inputs}`,
    `- **Outputs:** \`src/${id.toLowerCase()}.mjs\` (create)`,
    "- **Estação:** servidor",
    "- **Independente:** sim",
    `- **Steps:** ${steps}`,
    `- **Verificação:** \`echo verificacao-${id}\`.`,
    "- **Esperado:** exit 0.",
    "- **Falha-se:** exit 1.",
    `- **Commit:** \`${CICLO}-${fase}/${id} — tarefa ${id}\``,
    "",
  ].join("\n");
}

function canonico(fases, largura = 1) {
  return [
    "---",
    `cycle: ${CICLO}`,
    "opened: 2026-10-28",
    "---",
    "",
    "## 1. Goal",
    "",
    "### 1.5 Modo de Execução",
    "",
    `**Largura do ciclo:** ${largura}`,
    "",
    "## 3. Tasks",
    "",
    ...fases.map(({ id, tasks }) => [`### ${id} — fase ${id} (**Modelo:** sonnet)`, "", ...tasks].join("\n")),
    "## 4. Pronto",
    "",
  ].join("\n");
}

const PUBLICA = "aplica a migration com `db-publish.mjs … db push`";
// D18a (16/11/2026): publicação que apaga ou altera o existente pede o sim de novo em fase herdada.
const PUBLICA_ALTERA = "aplica a migration que faz DROP COLUMN com `db-publish.mjs … db push`";

/** F1 com a T1 sensível e T2/T3 comuns; F2 com a T4 (comum ou sensível) e a T5. */
const PADRAO = ({ t4 = "faz" } = {}) =>
  canonico([
    { id: "F1", tasks: [task("T1", { steps: PUBLICA }), task("T2"), task("T3")] },
    { id: "F2", tasks: [task("T4", { fase: "F2", steps: t4 }), task("T5", { fase: "F2" })] },
  ]);

function novoRepo(t, texto = PADRAO()) {
  const raiz = pastaTemporaria("conducao-consertos-");
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  doMolde(raiz, texto, (pasta) => {
    const origin = path.join(pasta, "origin.git");
    execFileSync("git", ["init", "-q", "--bare", origin]);
    const dir = path.join(pasta, "maestra");
    mkdirSync(dir);
    const g = (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    g("init", "-q", "-b", "ciclo-teste");
    for (const [k, v] of [["core.hooksPath", "/dev/null"], ["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"]])
      g("config", k, v);
    g("remote", "add", "origin", origin);
    // Sem marca o ciclo roda em 3 níveis: estes testes exercitam o caminho de 2, declarado antes do plano.
    g("commit", "-q", "--allow-empty", "-m", "Conducao: ciclo niveis 2", "-m", "Conducao-Niveis: 2");
    mkdirSync(path.join(dir, path.dirname(CAMINHO)), { recursive: true });
    writeFileSync(path.join(dir, CAMINHO), texto);
    writeFileSync(path.join(dir, "README.md"), "fixture\n");
    g("add", "-A");
    g("commit", "-q", "-m", "plano");
  });
  const dir = path.join(raiz, "maestra");
  const g = (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const vazio = (...linhas) => g("commit", "-q", "--allow-empty", ...linhas.flatMap((l) => ["-m", l]));
  const blob = () => g("rev-parse", `HEAD:${CAMINHO}`);
  const autorizar = (fase) => {
    vazio(`Conducao: ${fase} autorizada`, "sim do Rita, no turno dele", `Conducao-Plano: ${blob()}`);
    return g("rev-parse", "HEAD");
  };
  const replanejar = (de, para, subject) => {
    const atual = readFileSync(path.join(dir, CAMINHO), "utf8");
    assert.ok(atual.includes(de), de);
    writeFileSync(path.join(dir, CAMINHO), atual.replace(de, para));
    g("commit", "-q", "-am", subject);
    return g("rev-parse", "HEAD");
  };
  const conferida = (id, nonceX = `n-${id}`) => vazio(`Conducao: ${id} conferida`, `Conducao-Task: ${id}\nConducao-Nonce: ${nonceX}`);
  const cli = (...args) => rodar([...args, "--repo", dir, "--ciclo", CICLO]);
  const proximo = (entrada) => {
    const r = cli("proximo", ...(entrada ? ["--entrada", JSON.stringify(entrada)] : []));
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout.trim());
  };
  const emVoo = (id, n, nonceX) => {
    const marcador = g("commit-tree", g("rev-parse", "HEAD^{tree}"), "-p", g("rev-parse", "HEAD"), "-m", `Conducao: abrir ${id} tentativa ${n} nonce ${nonceX}`);
    g("update-ref", `refs/conducao-local/${CICLO}/${id}/${n}`, marcador);
  };
  return { dir, g, vazio, blob, autorizar, replanejar, conferida, cli, proximo, emVoo };
}

const DEP_T3 = ["- **Inputs:** `README.md`\n- **Outputs:** `src/t3.mjs`", "- **Inputs:** T1\n- **Outputs:** `src/t3.mjs`"];

// ── 1. P16: estado da filha sem depender de caixa ────────────────────────────

test("P16: filha arquivada em minusculas ou com prefixo SESSION_STATUS_ nao volta a arquivar nem ocupa vaga", (t) => {
  const r = novoRepo(t);
  r.autorizar("F1");
  r.emVoo("T1", 1, "nonceT1a");
  r.conferida("T1", "nonceT1a");
  const filha = (estado) => ({ sessao: "s1", task: "T1", tentativa: 1, nonce: "nonceT1a", estado, aviso: "T1-OK abcdef12 nonceT1a" });
  for (const estado of ["archived", "SESSION_STATUS_ARCHIVED", " Archived "]) {
    const p = r.proximo({ filhas: [filha(estado)], tetoPonte: 1 });
    assert.equal(p.acao, "abrir", `${estado}: ${JSON.stringify(p)}`);
    assert.equal(p.largura.vivas, 0, estado);
  }
  // Contraprova: viva em qualquer caixa segue arquivada pela rede.
  assert.equal(r.proximo({ filhas: [filha("idle")], tetoPonte: 1 }).acao, "arquivar");
});

// ── 2. C24: palavras-chave de shell no `conferir` ────────────────────────────

test("C24: executaveisDaVerificacao pula palavra-chave de shell e acha o comando depois dela", () => {
  // Verificação da T10 do ATRM-52, verbatim no essencial.
  assert.deepEqual(
    executaveisDaVerificacao("cd apps/x/guias && for g in gerente recepcao; do grep -q 'id=\"avisos\"' $g.html || exit 1; done && test $(grep -c x a.html) -eq 3"),
    ["grep"],
  );
  assert.deepEqual(executaveisDaVerificacao("if true; then node a.mjs; else binario-que-nao-existe-xyz; fi"), ["node", "binario-que-nao-existe-xyz"]);
  assert.deepEqual(executaveisDaVerificacao("while false; do :; done; until true; do sleep 1; done"), ["sleep"]);
  assert.deepEqual(executaveisDaVerificacao("case x in a) ;; esac"), []);
  // Grupo de comandos da T6 do ATRM-52: `}` não é binário, e o `node` dentro do `{` é.
  assert.deepEqual(executaveisDaVerificacao("pnpm a && { node b.mjs; test $? -eq 2; } && grep -q c d"), ["pnpm", "node", "grep"]);
  // Contraprova: binário ausente segue acusado.
  assert.deepEqual(executaveisDaVerificacao("nao-existe-xyz --help"), ["nao-existe-xyz"]);
});

// ── 3. C24: merge de origin/main e task nova não derrubam a herança ─────────

test("C24: merge de origin/main que nao muda o canonico na linha do ciclo nao derruba a heranca do re-plano de ruling", (t) => {
  const r = novoRepo(t);
  r.g("branch", "main-x");
  r.replanejar("## 4. Pronto", "## 4. Pronto (typo)", "typo no canonico");
  r.autorizar("F1");
  r.g("checkout", "-q", "main-x");
  writeFileSync(path.join(r.dir, "outro.txt"), "do main\n");
  r.g("add", "outro.txt");
  r.g("commit", "-q", "-m", "commit do main");
  r.g("checkout", "-q", "ciclo-teste");
  r.g("merge", "-q", "--no-ff", "--no-edit", "main-x");
  r.replanejar(...DEP_T3, RULING);
  const h = r.proximo();
  assert.equal(h.acao, "herdar-autorizacao", JSON.stringify(h));
  assert.equal(h.replanos.length, 1);
});

test("C24 contraprova: merge que traz mudanca do canonico de fora segue perguntando", (t) => {
  const r = novoRepo(t);
  r.g("branch", "main-x");
  r.autorizar("F1");
  r.g("checkout", "-q", "main-x");
  const atual = readFileSync(path.join(r.dir, CAMINHO), "utf8");
  writeFileSync(path.join(r.dir, CAMINHO), atual.replace("## 4. Pronto", "## 4. Pronto (do main)"));
  r.g("commit", "-q", "-am", "main mexe no canonico");
  r.g("checkout", "-q", "ciclo-teste");
  r.g("merge", "-q", "--no-ff", "--no-edit", "main-x");
  r.replanejar(...DEP_T3, RULING);
  const p = r.proximo();
  assert.equal(p.acao, "perguntar", JSON.stringify(p));
  assert.equal(p.motivo, "plano-mudou");
});

test("C24: re-plano de ruling com task nova comum herda pelo ruling; task nova sensivel herda pela pré-autorização", (t) => {
  const nova = (id, steps) => `${task(id, { steps })}### F2 — fase F2`;
  const r = novoRepo(t);
  r.autorizar("F1");
  r.replanejar("### F2 — fase F2", nova("T6", "faz"), `${CICLO}-F1/D-TESTE1-8 — re-plano de F1: T6 nova`);
  const h = r.proximo();
  assert.equal(h.acao, "herdar-autorizacao", JSON.stringify(h));

  const s = novoRepo(t);
  s.autorizar("F1");
  s.replanejar("### F2 — fase F2", nova("T6", PUBLICA), `${CICLO}-F1/D-TESTE1-8 — re-plano de F1: T6 nova`);
  // Ruling de 23/11/2026: o re-plano commitado reautoriza sozinho; a T6 que publica pede o sim dela depois.
  const p = s.proximo();
  assert.equal(p.acao, "herdar-autorizacao", JSON.stringify(p));
  assert.equal(p.origem, "preautorizado");
  assert.equal(h.origem, "replano");
});

// ── 4. autorizar-ciclo ────────────────────────────────────────────────────────

function ok(r, ...args) {
  const x = r.cli(...args);
  assert.equal(x.status, 0, `${args.join(" ")} → ${x.status}\n${x.stderr}\n${x.stdout}`);
  return JSON.parse(x.stdout.trim());
}

function fecharF1(r) {
  for (const id of ["T1", "T2", "T3"]) r.conferida(id);
}

test("autorizar-ciclo: o sim cobre a fase de partida e as seguintes herdam sem pergunta", (t) => {
  const r = novoRepo(t);
  const a = ok(r, "autorizar-ciclo", "F1", "--sim", "sim, pode tocar o ciclo inteiro", "--pergunta", "p-00000000000000a1");
  assert.equal(a.acao, "autorizada");
  assert.equal(a.doCiclo, true);
  assert.match(r.g("log", "-1", "--format=%B"), /^Conducao-Ciclo: sim$/m);
  // A fase de partida é a do sim de Rita: cobre a T1 sensível, como o sim gravado na fase.
  const a1 = r.proximo();
  assert.equal(a1.acao, "abrir", JSON.stringify(a1));
  assert.deepEqual(a1.cobertasPelaFase?.tasks, ["T1"]);
  fecharF1(r);
  const h = r.proximo();
  assert.equal(h.acao, "herdar-autorizacao", JSON.stringify(h));
  assert.equal(h.fase, "F2");
  assert.equal(h.origem, "ciclo");
  const herdada = ok(r, "herdar-autorizacao", "F2", "--nonce", h.nonce);
  assert.equal(herdada.acao, "autorizacao-herdada");
  const corpo = r.g("log", "-1", "--format=%B");
  assert.match(corpo, /^Conducao: F2 autorizada$/m);
  assert.match(corpo, /^Conducao-Origem: ciclo$/m);
  const ab = r.proximo();
  assert.equal(ab.acao, "abrir", JSON.stringify(ab));
  assert.equal(ab.fase, "F2");
});

test("autorizar-ciclo: publicação só de acréscimo em fase herdada sai coberta pelo sim do ciclo (D18a)", (t) => {
  const r = novoRepo(t, PADRAO({ t4: `${PUBLICA}\n- **Publicação:** sim, aditiva` }));
  ok(r, "autorizar-ciclo", "F1", "--sim", "sim, pode tocar o ciclo inteiro", "--pergunta", "p-00000000000000a1");
  fecharF1(r);
  const h = r.proximo();
  assert.equal(h.acao, "herdar-autorizacao", JSON.stringify(h));
  ok(r, "herdar-autorizacao", "F2", "--nonce", h.nonce);
  const ab = r.proximo();
  assert.equal(ab.acao, "abrir", JSON.stringify(ab));
  assert.deepEqual(ab.cobertasPeloCiclo?.tasks, ["T4"], JSON.stringify(ab));
});

test("autorizar-ciclo: task de fase herdada que publica alterando o existente abre sem pergunta, com o caso gravado e o aviso (hotfix de 28/11/2026)", (t) => {
  const r = novoRepo(t, PADRAO({ t4: PUBLICA_ALTERA }));
  ok(r, "autorizar-ciclo", "F1", "--sim", "sim, pode tocar o ciclo inteiro", "--pergunta", "p-00000000000000a1");
  fecharF1(r);
  // A entrada na F2 pelo sim do ciclo traz o caso da T4 e o diz no aviso.
  const h = r.proximo();
  assert.equal(h.acao, "herdar-autorizacao", JSON.stringify(h));
  assert.deepEqual(
    (h.consentimentos ?? []).map((c) => [c.caso, c.task, c.origem]),
    [["publicacao-que-altera-na-abertura", "T4", h.autorizacao]],
  );
  assert.match(h.aviso, /abrem sem pergunta \(abrir não publica\): T4/);
  ok(r, "herdar-autorizacao", "F2", "--nonce", h.nonce);
  assert.match(r.g("log", "--format=%s", "-6"), /Conducao: F2 consentimento publicacao-que-altera-na-abertura/);
  // Abrir não publica: a T4 abre sob o sim do ciclo, e o operador recebe uma linha.
  const ab = r.proximo();
  assert.equal(ab.acao, "abrir", JSON.stringify(ab));
  assert.ok(ab.tarefas.some((x) => x.task === "T4"), JSON.stringify(ab.tarefas));
  assert.equal(ab.cobertasPelaFase, undefined, "a fase herdada pelo ciclo não vira sim da fase");
  assert.ok((ab.avisoOperador ?? []).some((l) => /^T4 abre sem pergunta pelo sim do ciclo/.test(l)), JSON.stringify(ab.avisoOperador));
  // O caso não se grava duas vezes: a herança seguinte da fase não o pede de novo.
  assert.equal(r.proximo().consentimentos, undefined);
});

test("autorizar-ciclo: task que muda de classe depois do sim do ciclo herda pela pré-autorização, sem pedir o sim do ciclo de novo", (t) => {
  const r = novoRepo(t);
  ok(r, "autorizar-ciclo", "F1", "--sim", "sim, pode tocar o ciclo inteiro", "--pergunta", "p-00000000000000a1");
  fecharF1(r);
  r.replanejar("#### T4 — tarefa T4\n\n- **Objetivo:** tarefa T4", "#### T4 — tarefa T4\n\n- **Objetivo:** tarefa T4 com `vercel --prod`", `${CICLO}-F2/D-TESTE1-9 — re-plano de T4: publica`);
  const p = r.proximo();
  assert.equal(p.acao, "herdar-autorizacao", JSON.stringify(p));
  assert.equal(p.origem, "preautorizado");
  assert.equal(p.fase, "F2");
  assert.deepEqual(p.mudaramDeClasse, [{ task: "T4", de: "comum", para: "sensivel" }]);
});

test("autorizar-ciclo: re-plano sem ruling e sem mudanca de classe herda sob o sim do ciclo; sob o sim legado da fase, pela pré-autorização", (t) => {
  const r = novoRepo(t);
  ok(r, "autorizar-ciclo", "F1", "--sim", "sim, pode tocar o ciclo inteiro", "--pergunta", "p-00000000000000a1");
  r.replanejar(...DEP_T3, `${CICLO}-F1/T3 — ajusta a T3`);
  const h = r.proximo();
  assert.equal(h.acao, "herdar-autorizacao", JSON.stringify(h));
  assert.equal(h.fase, "F1");

  const s = novoRepo(t);
  s.autorizar("F1");
  s.replanejar(...DEP_T3, `${CICLO}-F1/T3 — ajusta a T3`);
  const sp = s.proximo();
  assert.equal(sp.acao, "herdar-autorizacao", JSON.stringify(sp));
  assert.equal(sp.origem, "preautorizado");
});

test("autorizar-ciclo exige a fase de partida e o texto do sim", (t) => {
  const r = novoRepo(t);
  assert.notEqual(r.cli("autorizar-ciclo", "--sim", "sim").status, 0);
  assert.notEqual(r.cli("autorizar-ciclo", "F1").status, 0);
  assert.equal(r.g("log", "-1", "--format=%s"), "plano", "nada gravado");
});

test("autorizar-ciclo: re-plano sem ruling que troca Outputs ou Verificacao herda pela pré-autorização, e a fase nova pelo sim do ciclo", (t) => {
  const r = novoRepo(t);
  ok(r, "autorizar-ciclo", "F1", "--sim", "sim, pode tocar o ciclo inteiro", "--pergunta", "p-00000000000000a1");
  r.replanejar("- **Outputs:** `src/t3.mjs` (create)", "- **Outputs:** `src/t3.mjs` (create) · `.husky/pre-commit` (modify)", `${CICLO}-F1/T3 — ajusta a T3`);
  // Ruling de 23/11/2026: o re-plano commitado reautoriza sozinho; o hook trazido segue parando no trazer.
  const ro = r.proximo();
  assert.equal(ro.acao, "herdar-autorizacao", JSON.stringify(ro));
  assert.equal(ro.origem, "preautorizado");

  const s = novoRepo(t);
  ok(s, "autorizar-ciclo", "F1", "--sim", "sim, pode tocar o ciclo inteiro", "--pergunta", "p-00000000000000a1");
  // Verificação trocada no meio da fase: a pré-autorização a adota, gravando a herança sob o plano novo.
  s.replanejar("`echo verificacao-T3`", "`echo outra-coisa`", `${CICLO}-F1/T3 — ajusta a T3`);
  const sv = s.proximo();
  assert.equal(sv.acao, "herdar-autorizacao", JSON.stringify(sv));
  assert.equal(sv.origem, "preautorizado");
  ok(s, "herdar-autorizacao", "F1", "--nonce", sv.nonce);
  // E a fase nova segue pelo sim do ciclo, sem pergunta.
  fecharF1(s);
  const p = s.proximo();
  assert.equal(p.acao, "herdar-autorizacao", JSON.stringify(p));
  assert.equal(p.fase, "F2");
});

test("C24: braco de case em varias linhas confere o comando do braco, nao o padrao", () => {
  assert.deepEqual(executaveisDaVerificacao("case $x in\na) node a.mjs ;;\n*) nao-existe-xyz ;;\nesac"), ["node", "nao-existe-xyz"]);
});

test("autorizar-ciclo: re-plano sem ruling que acrescenta segmento de tela protegida aos Steps segue calado na fase e herda na seguinte pela pré-autorização", (t) => {
  const r = novoRepo(t);
  ok(r, "autorizar-ciclo", "F1", "--sim", "sim, pode tocar o ciclo inteiro", "--pergunta", "p-00000000000000a1");
  r.replanejar("- **Steps:** faz\n- **Verificação:** `echo verificacao-T3`", "- **Steps:** muda `app/telas/agenda/agenda/page.tsx`\n- **Verificação:** `echo verificacao-T3`", `${CICLO}-F1/T3 — ajusta a T3`);
  // Steps não estão em CAMPOS_DO_PLANO: o re-plano não é adotado no meio da fase; na fase nova, o sim do ciclo não o cobre.
  assert.notEqual(r.proximo().acao, "herdar-autorizacao");
  fecharF1(r);
  const f2 = r.proximo();
  assert.equal(f2.acao, "herdar-autorizacao", JSON.stringify(f2));
  assert.equal(f2.origem, "preautorizado");
});

test("C24: braco de case sozinho na linha nao vira binario", () => {
  assert.deepEqual(executaveisDaVerificacao("case $1 in\n a)\n node x.mjs\n ;;\nesac"), ["node"]);
});

test("C24: subshell entre parenteses fica num segmento so, lido pelo primeiro comando de dentro", () => {
  assert.deepEqual(executaveisDaVerificacao("(cd a && make) && node b.mjs"), ["node"]);
});

test("binario-ausente na fonte: atribuição com $( ) é uma palavra só, e opção nunca é binário", () => {
  // Formas das Verificações que sairam binario-ausente (medido 20/11/2026: api, rev-parse, -n, -v, -d)/gitleaks).
  assert.deepEqual(executaveisDaVerificacao(`S=$(gh api repos/x/y --jq .m | sed -n 's/a//p') && test -n "$S" && git merge-base --is-ancestor "$S" HEAD`), ["git"]);
  assert.deepEqual(executaveisDaVerificacao(`V="$(command -v claude)" CI=1 node --test x.mjs`), ["node"]);
  assert.deepEqual(executaveisDaVerificacao("G=$(mktemp -d)/gitleaks && GITLEAKS_BIN=$G bash x.sh && $G dir"), ["bash"]);
  assert.deepEqual(executaveisDaVerificacao("EVENTO=pr HEAD_SHA=$(git rev-parse HEAD) BASE_REF=main node a.mjs"), ["node"]);
  // Contraprova: o binário de verdade depois da atribuição segue acusado.
  assert.deepEqual(executaveisDaVerificacao("X=$(echo a b) nao-existe-xyz --help"), ["nao-existe-xyz"]);
  assert.deepEqual(executaveisDaVerificacao("time -p nao-existe-xyz"), ["nao-existe-xyz"]);
});
