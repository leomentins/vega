/**
 * sessao-da-marca.test.mjs — a marca de conferência nunca grava a sessão de quem conduz, e a
 * gravada errada se corrige (hotfix vega-sessao-da-marca, 19/12/2026).
 *
 * O caso real (F4 do NEXS-32): a condutora rodou `registrar-conferencia T21 … --sessao <ela
 * mesma>`, com a operária real já arquivada. O verbo aceitou; desde então o `proximo` só emitia o
 * `arquivar` da própria condutora (`foraDaEntrada: true`, `faltando: [<a condutora>]`), e refazer
 * a conferência saía `sem-trazida`. Nenhum verbo corrigia a sessão de uma marca gravada.
 *
 * A fixture põe as árvores onde a ponte as põe: a condutora em `.claude/worktrees/bridge-cse_COND1`
 * (no ramo do ciclo) e a operária em `.claude/worktrees/bridge-cse_OPER1` (worktree do mesmo
 * repositório, em HEAD solto, como o app a cria). Hooks desligados (core.hooksPath=/dev/null).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { decididasComSessaoDasMarcas, marcasDoLog } from "../marcas.mjs";
import { sessoesDeQuemConduz } from "../git-conducao.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { rodar } from "./in-process.mjs";
import { doMolde } from "./molde.mjs";

const CICLO = "TESTE-1-conducao";
const CAMINHO = `.agents/ciclo/teste/${CICLO}/canonico.md`;
const CONDUTORA = "session_COND0000000001";
const OPERARIA = "session_OPER0000000001";
/** Nonce da tentativa 1 da T1: 16 hex, a forma que o contrato da operária cita. */
const NONCE_T1 = "0d37baec6bdf88f0";

function task(id) {
  return [
    `#### ${id} — tarefa ${id}`,
    "",
    `- **Objetivo:** tarefa ${id}`,
    "- **satisfies:** [AC-TESTE1-1]",
    "- **Inputs:** `README.md`",
    `- **Outputs:** \`src/${id.toLowerCase()}.mjs\` (create)`,
    "- **Estação:** servidor",
    "- **Independente:** sim",
    "- **Steps:** faz",
    `- **Verificação:** \`echo verificacao-${id}\`.`,
    "- **Esperado:** exit 0.",
    "- **Falha-se:** exit 1.",
    `- **Commit:** \`${CICLO}-F1/${id} — tarefa ${id}\``,
    "",
  ].join("\n");
}

const CANONICO = [
  "---",
  `cycle: ${CICLO}`,
  "opened: 2026-12-19",
  "---",
  "",
  "## 1. Goal",
  "",
  "### 1.5 Modo de Execução",
  "",
  "**Largura do ciclo:** 1",
  "",
  "## 3. Tasks",
  "",
  "### F1 — fase F1 (**Modelo:** sonnet)",
  "",
  task("T1"),
  task("T2"),
  "## 4. Pronto",
  "",
].join("\n");

const gitEm = (dir) => (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/**
 * Origin bare, a árvore da condutora no ramo do ciclo e a T1 aberta (o `abrir` pela CLI). Com
 * `operaria`, a operária trabalha a tentativa na árvore dela e empurra a ponta, e a condutora a traz.
 */
function novoRepo(t, { operaria = true } = {}) {
  const raiz = pastaTemporaria("conducao-sessao-da-marca-");
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const arvores = path.join(raiz, "sistoli", ".claude", "worktrees");
  // A pasta de config da estação, isolada: os transcripts de teste moram nela, nunca nos da máquina.
  const config = path.join(raiz, "config");
  mkdirSync(path.join(config, "projects"), { recursive: true });
  const dir = path.join(arvores, `bridge-cse_${CONDUTORA.slice("session_".length)}`);
  const arvoreRel = path.relative(raiz, dir);
  const vazioEm = (g) => (...linhas) => g("commit", "-q", "--allow-empty", ...linhas.flatMap((l) => ["-m", l]));
  doMolde(raiz, "sessao-da-marca", (pasta) => {
    const bare = path.join(pasta, "origin.git");
    execFileSync("git", ["init", "-q", "--bare", bare]);
    const arvore = path.join(pasta, arvoreRel);
    mkdirSync(arvore, { recursive: true });
    const g = gitEm(arvore);
    const vazio = vazioEm(g);
    g("init", "-q", "-b", "ciclo-teste");
    for (const [k, v] of [["core.hooksPath", "/dev/null"], ["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"]])
      g("config", k, v);
    g("remote", "add", "origin", bare);
    mkdirSync(path.join(arvore, path.dirname(CAMINHO)), { recursive: true });
    writeFileSync(path.join(arvore, CAMINHO), CANONICO);
    writeFileSync(path.join(arvore, "README.md"), "fixture\n");
    g("add", "-A");
    g("commit", "-q", "-m", "plano");
    vazio("Conducao: F1 autorizada", "sim do operador, no turno dele", `Conducao-Plano: ${g("rev-parse", `HEAD:${CAMINHO}`)}`);
    g("push", "-q", "origin", "ciclo-teste");
  }, [arvoreRel]);
  const g = gitEm(dir);
  const vazio = vazioEm(g);
  const cli = (verbo, ...args) => {
    const r = rodar([verbo, ...args, "--repo", dir, "--ciclo", CICLO], { env: { ...process.env, GIT_TERMINAL_PROMPT: "0", CLAUDE_CONFIG_DIR: config } });
    const linhas = r.stdout.split("\n").filter(Boolean);
    return { status: r.status, stderr: r.stderr, saida: linhas.length ? JSON.parse(linhas.at(-1)) : null };
  };
  const ok = (verbo, ...args) => {
    const r = cli(verbo, ...args);
    assert.equal(r.status, 0, `${verbo} ${args.join(" ")} → ${r.status}\n${r.stderr}\n${JSON.stringify(r.saida)}`);
    return r.saida;
  };
  const recusa = (codigo, verbo, ...args) => {
    const r = cli(verbo, ...args);
    assert.notEqual(r.status, 0, `${verbo} ${args.join(" ")} deveria recusar`);
    assert.match(r.stderr, new RegExp(codigo), r.stderr);
    return r;
  };
  const proximo = (entrada) => ok("proximo", "--entrada", JSON.stringify(entrada));
  ok("empurrar-copia");
  // O HEAD do ciclo no `abrir`: o pai do marcador, que toda operária da época tem no reflog.
  const baseDoAbrir = g("rev-parse", "HEAD");
  ok("abrir", "T1", "--tentativa", "1", "--nonce", NONCE_T1, "--modo-maestra", "auto");
  let ponta = null;
  const daOperaria = path.join(arvores, `bridge-cse_${OPERARIA.slice("session_".length)}`);
  if (operaria) {
    // A operária nasce em HEAD solto, no marcador da tentativa, e empurra a ponta à referência dela.
    g("worktree", "add", "-q", "--detach", daOperaria, `refs/conducao-local/${CICLO}/T1/1`);
    const f = gitEm(daOperaria);
    mkdirSync(path.join(daOperaria, "src"), { recursive: true });
    writeFileSync(path.join(daOperaria, "src", "t1.mjs"), "export const t1 = 1;\n");
    f("add", "-A");
    f("commit", "-q", "-m", `${CICLO}-F1/T1 — tarefa T1`);
    ponta = f("rev-parse", "HEAD");
    f("push", "-q", "origin", `HEAD:refs/conducao/${CICLO}/T1/1`);
    // O ramo andou depois do `abrir` (uma nota da condutora): o trazer é por cherry-pick, como na T21.
    vazio("nota da condutora");
    ok("empurrar-copia");
    ok("trazer", "T1", "--tentativa", "1");
  }
  /** O transcript de nascimento de `sessao`, na pasta de projeto da árvore dela, com `pedido` como primeira mensagem. */
  const transcript = (sessao, pedido) => {
    const pasta = path.join(config, "projects", `-x-sistoli--claude-worktrees-bridge-cse-${sessao.slice("session_".length)}`);
    mkdirSync(pasta, { recursive: true });
    const linha = { type: "user", message: { role: "user", content: [{ type: "text", text: pedido }] } };
    writeFileSync(path.join(pasta, "nascimento.jsonl"), `${JSON.stringify(linha)}\n`);
  };
  return { dir, g, vazio, cli, ok, recusa, proximo, ponta, daOperaria, arvores, transcript, config, baseDoAbrir };
}

/** O estado que o verbo antigo deixou: a conferência com a sessão da condutora, e o registro trazida apagado. */
function conferidaComACondutora(r) {
  r.vazio(
    "Conducao: T1 conferida",
    [`Conducao-Task: T1`, `Conducao-Sha-Filha: ${r.ponta}`, `Conducao-Sessao-Filha: ${CONDUTORA}`, `Conducao-Nonce: ${NONCE_T1}`, "Conducao-Verificacao: verde", "Conducao-Publicacao: nao-se-aplica"].join("\n"),
  );
  for (const ref of r.g("for-each-ref", "--format=%(refname)", `refs/conducao-local/${CICLO}/trazida/`).split("\n").filter(Boolean)) r.g("update-ref", "-d", ref);
}

test("registrar-conferencia recusa --sessao igual à da condutora (a árvore do ciclo), e nada grava", (t) => {
  const r = novoRepo(t);
  const antes = r.g("rev-parse", "HEAD");
  const s = r.recusa("sessao-da-condutora", "registrar-conferencia", "T1", "--verificacao", "verde", "--publicacao", "nao-se-aplica", "--sessao", CONDUTORA);
  assert.match(s.stderr, /corrigir-sessao/, "o remédio vai na recusa");
  assert.equal(r.g("rev-parse", "HEAD"), antes);
  assert.notEqual(r.g("for-each-ref", `refs/conducao-local/${CICLO}/trazida/`), "", "o registro trazida fica");
  // Contraprova: com a sessão da operária, grava.
  const c = r.ok("registrar-conferencia", "T1", "--verificacao", "verde", "--publicacao", "nao-se-aplica", "--sessao", OPERARIA);
  assert.equal(c.acao, "conferida");
  assert.match(r.g("log", "-1", "--format=%(trailers:only=true,unfold=true)"), new RegExp(`Conducao-Sessao-Filha: ${OPERARIA}`));
});

test("a sessão da condutora que veio do trazer também recusa", (t) => {
  const r = novoRepo(t, { operaria: false });
  const daOperaria = r.daOperaria;
  r.g("worktree", "add", "-q", "--detach", daOperaria, `refs/conducao-local/${CICLO}/T1/1`);
  const f = gitEm(daOperaria);
  mkdirSync(path.join(daOperaria, "src"), { recursive: true });
  writeFileSync(path.join(daOperaria, "src", "t1.mjs"), "x\n");
  f("add", "-A");
  f("commit", "-q", "-m", `${CICLO}-F1/T1 — tarefa T1`);
  f("push", "-q", "origin", `HEAD:refs/conducao/${CICLO}/T1/1`);
  r.ok("trazer", "T1", "--tentativa", "1", "--sessao", CONDUTORA);
  r.recusa("sessao-da-condutora", "registrar-conferencia", "T1", "--verificacao", "verde", "--publicacao", "nao-se-aplica");
});

test("o caso da T21: marca com a condutora ⇒ o laço segue com aviso, sem arquivar dela mesma; corrigir-sessao ⇒ arquivar da operária, e arquivada o laço segue", (t) => {
  const r = novoRepo(t);
  conferidaComACondutora(r);
  // Hotfix condutora-nao-se-arquiva: a árvore do ciclo é a da condutora (pasta da ponte), e a
  // rede nunca arquiva quem conduz; antes, o `proximo` emitia só o `arquivar` dela mesma.
  const preso = r.proximo({ filhas: [], tetoPonte: 4 });
  assert.notEqual(preso.acao, "arquivar", JSON.stringify(preso));
  assert.match(preso.avisoQuemConduz ?? "", new RegExp(`corrigir-sessao T1 --de ${CONDUTORA}`), JSON.stringify(preso));
  // Refazer a conferência não serve: o registro trazida já se foi.
  r.recusa("sem-trazida", "registrar-conferencia", "T1", "--verificacao", "verde", "--publicacao", "nao-se-aplica", "--sessao", OPERARIA);

  const c = r.ok("corrigir-sessao", "T1", "--de", CONDUTORA, "--para", OPERARIA);
  assert.equal(c.acao, "sessao-corrigida", JSON.stringify(c));
  assert.equal(c.prova, "arvore");
  assert.equal(r.g("log", "-1", "--format=%s"), "Conducao: T1 sessao corrigida");
  const tr = r.g("log", "-1", "--format=%(trailers:only=true,unfold=true)");
  for (const linha of ["Conducao-Task: T1", `Conducao-Sessao-De: ${CONDUTORA}`, `Conducao-Sessao-Para: ${OPERARIA}`, "Conducao-Prova: arvore"])
    assert.ok(tr.includes(linha), `${linha} em:\n${tr}`);
  // O histórico não muda: a conferência segue com a sessão que gravou.
  assert.match(r.g("log", "-1", "--format=%(trailers:only=true,unfold=true)", "HEAD~1"), new RegExp(`Conducao-Sessao-Filha: ${CONDUTORA}`));

  const agora = r.proximo({ filhas: [], tetoPonte: 4 });
  assert.equal(agora.acao, "arquivar", JSON.stringify(agora));
  assert.equal(agora.sessao, OPERARIA);
  assert.deepEqual(agora.faltando, [OPERARIA]);
  assert.notEqual(agora.nonce, preso.nonce);
  const segue = r.proximo({ filhas: [{ sessao: OPERARIA, estado: "SESSION_STATUS_ARCHIVED" }], tetoPonte: 4 });
  assert.notEqual(segue.acao, "arquivar", JSON.stringify(segue));
  assert.equal(segue.acao, "abrir", JSON.stringify(segue));
  assert.deepEqual(segue.tarefas.map((x) => x.task), ["T2"]);
  // O auditar segue lendo a conferência (a correção é outra marca, que ele não cobra).
  const aud = r.cli("auditar", "--ref", "HEAD");
  assert.ok(Array.isArray(aud.saida?.violacoes), `${aud.stderr}${JSON.stringify(aud.saida)}`);
  assert.deepEqual(aud.saida.violacoes.filter((v) => v.task === "T1"), [], JSON.stringify(aud.saida.violacoes));
});

test("corrigir-sessao recusa: --para de quem conduz, --para que o repositório não conhece, --de que não é a gravada", (t) => {
  const r = novoRepo(t);
  conferidaComACondutora(r);
  const antes = r.g("rev-parse", "HEAD");
  r.recusa("sessao-da-condutora", "corrigir-sessao", "T1", "--de", "session_QUALQUER", "--para", CONDUTORA);
  r.recusa("sessao-desconhecida", "corrigir-sessao", "T1", "--de", CONDUTORA, "--para", "session_NINGUEM");
  r.recusa("sessao-nao-gravada", "corrigir-sessao", "T1", "--de", "session_OUTRA", "--para", OPERARIA);
  r.recusa("sessao-nao-gravada", "corrigir-sessao", "T2", "--de", CONDUTORA, "--para", OPERARIA);
  r.recusa("uso", "corrigir-sessao", "T1", "--de", CONDUTORA);
  r.recusa("uso", "corrigir-sessao", "T1", "--de", OPERARIA, "--para", OPERARIA);
  assert.equal(r.g("rev-parse", "HEAD"), antes, "recusa não grava");
  // Uma vez corrigida, a gravada vigente é a da operária: repetir a correção não muda nada.
  r.ok("corrigir-sessao", "T1", "--de", CONDUTORA, "--para", OPERARIA);
  r.recusa("sessao-nao-gravada", "corrigir-sessao", "T1", "--de", CONDUTORA, "--para", OPERARIA);
});

test("árvore de outra sessão que passou pela ponta, mas no ramo (não solta), não prova a operária", (t) => {
  const r = novoRepo(t);
  conferidaComACondutora(r);
  const outra = path.join(r.arvores, "bridge-cse_OUTRA00000001");
  r.g("worktree", "add", "-q", "-b", "outro-ramo", outra, r.ponta);
  r.recusa("sessao-desconhecida", "corrigir-sessao", "T1", "--de", CONDUTORA, "--para", "session_OUTRA00000001");
  // A árvore solta de uma sessão que nunca passou por ponta da T1 também não prova.
  const alheia = path.join(r.arvores, "bridge-cse_ALHEIA0000001");
  r.g("worktree", "add", "-q", "--detach", alheia, "HEAD~2");
  r.recusa("sessao-desconhecida", "corrigir-sessao", "T1", "--de", CONDUTORA, "--para", "session_ALHEIA0000001");
});

test("decididasComSessaoDasMarcas: a correção troca a sessão só na task dela e só a vigente", () => {
  const reg = (sha, subject, tr) => `${sha}\x1f${subject}\x1f${tr}\x1e`;
  const bruto = [
    reg("a1", "Conducao: T1 conferida", "Conducao-Task: T1\nConducao-Sessao-Filha: s-cond\nConducao-Nonce: n1"),
    reg("a2", "Conducao: T2 conferida", "Conducao-Task: T2\nConducao-Sessao-Filha: s-T2\nConducao-Nonce: n2"),
    // Correção de outra task: não toca a T1.
    reg("a3", "Conducao: T2 sessao corrigida", "Conducao-Task: T2\nConducao-Sessao-De: s-cond\nConducao-Sessao-Para: s-x"),
    // Trailer de task divergente: a marca não vale.
    reg("a4", "Conducao: T1 sessao corrigida", "Conducao-Task: T2\nConducao-Sessao-De: s-cond\nConducao-Sessao-Para: s-y"),
    reg("a5", "Conducao: T1 sessao corrigida", "Conducao-Task: T1\nConducao-Sessao-De: s-cond\nConducao-Sessao-Para: s-T1"),
  ].join("");
  const marcas = marcasDoLog(bruto);
  assert.deepEqual(marcas.filter((m) => m.tipo === "corrigida").map((m) => m.sha), ["a3", "a5"]);
  const d = decididasComSessaoDasMarcas(marcas);
  assert.deepEqual(d.map((x) => [x.sessao, x.task, x.nonce]), [["s-T2", "T2", "n2"], ["s-T1", "T1", "n1"]]);
  assert.equal(d.find((x) => x.task === "T1").corrigida, "a5");
});

test("sessoesDeQuemConduz: a árvore do ciclo, a de onde roda e as condutoras das marcas", () => {
  const marcas = [{ tipo: "conferida", task: "T3", trailers: { "Conducao-Sessao-Maestra": "session_M2" } }, { tipo: "conferida", task: "T4", trailers: { "Conducao-Sessao-Filha": "session_F" } }];
  const s = sessoesDeQuemConduz("/x/sistoli/.claude/worktrees/bridge-cse_ABC12345", "C", { cwd: "/y/.claude/worktrees/bridge-cse_DEF45678/sub", marcas });
  assert.deepEqual([...s].sort(), ["cse_ABC12345", "cse_DEF45678", "cse_M2", "session_ABC12345", "session_DEF45678", "session_M2"]);
  assert.deepEqual([...sessoesDeQuemConduz("/x/outra", "C", { cwd: "/tmp", marcas: [] })], []);
});

/** A partida com que a operária nasce: o cabeçalho do contrato e a referência da tentativa. */
const partida = (task, nonce, n = 1) =>
  [`## contrato da operária — ${task} · nonce \`${nonce}\``, "", `Partida de ${task} do ciclo \`${CICLO}\`, tentativa ${n}, presa a \`refs/conducao/${CICLO}/${task}/${n}\`.`].join("\n");

test("árvore da operária já limpa: o transcript dela prova (o caso real da T21)", (t) => {
  const r = novoRepo(t);
  conferidaComACondutora(r);
  r.g("worktree", "remove", "--force", r.daOperaria);
  r.recusa("sessao-desconhecida", "corrigir-sessao", "T1", "--de", CONDUTORA, "--para", OPERARIA);
  r.transcript(OPERARIA, partida("T1", NONCE_T1));
  const c = r.ok("corrigir-sessao", "T1", "--de", CONDUTORA, "--para", OPERARIA);
  assert.equal(c.prova, "transcript", JSON.stringify(c));
  assert.match(r.g("log", "-1", "--format=%b"), /nasceu da partida de T1 tentativa 1, nonce 0d37baec6bdf88f0/);
  const p = r.proximo({ filhas: [], tetoPonte: 4 });
  assert.equal(p.acao, "arquivar", JSON.stringify(p));
  assert.equal(p.sessao, OPERARIA);
});

test("transcript que não é da task, do ciclo ou do nonce não prova", (t) => {
  const r = novoRepo(t);
  conferidaComACondutora(r);
  r.g("worktree", "remove", "--force", r.daOperaria);
  for (const pedido of [
    partida("T2", NONCE_T1),
    partida("T1", "ffffffffffffffff"),
    partida("T1", NONCE_T1).replace(`ciclo \`${CICLO}\``, "ciclo `OUTRO-1-ciclo`").replace(`refs/conducao/${CICLO}/`, "refs/conducao/OUTRO-1-ciclo/"),
    "Conduzir o ciclo, por favor (sessão comum, sem contrato)",
  ]) {
    r.transcript(OPERARIA, pedido);
    r.recusa("sessao-desconhecida", "corrigir-sessao", "T1", "--de", CONDUTORA, "--para", OPERARIA);
  }
});

test("o pai do marcador (o HEAD do ciclo no abrir) não prova: outra árvore solta que passou por ele é recusada", (t) => {
  const r = novoRepo(t);
  conferidaComACondutora(r);
  const outra = path.join(r.arvores, "bridge-cse_OUTRA00000002");
  r.g("worktree", "add", "-q", "--detach", outra, r.baseDoAbrir);
  r.recusa("sessao-desconhecida", "corrigir-sessao", "T1", "--de", CONDUTORA, "--para", "session_OUTRA00000002");
});

test("a operária de outra tentativa da mesma task não prova a desta marca", (t) => {
  const r = novoRepo(t);
  conferidaComACondutora(r);
  r.g("worktree", "remove", "--force", r.daOperaria);
  // Nasceu da T1, deste ciclo, mas da tentativa 2 (outro nonce): não é quem a marca devia ter gravado.
  r.transcript(OPERARIA, partida("T1", "aaaaaaaaaaaaaaaa", 2));
  r.recusa("sessao-desconhecida", "corrigir-sessao", "T1", "--de", CONDUTORA, "--para", OPERARIA);
});

test("o id cse_<X> da condutora recusa como o session_<X>", (t) => {
  const r = novoRepo(t);
  const cse = CONDUTORA.replace(/^session_/, "cse_");
  r.recusa("sessao-da-condutora", "registrar-conferencia", "T1", "--verificacao", "verde", "--publicacao", "nao-se-aplica", "--sessao", cse);
  conferidaComACondutora(r);
  r.recusa("sessao-da-condutora", "corrigir-sessao", "T1", "--de", CONDUTORA, "--para", cse);
});

test("transcript que não se lê sai dito na recusa, nunca como \"não nasceu da task\"", (t) => {
  const r = novoRepo(t);
  conferidaComACondutora(r);
  r.g("worktree", "remove", "--force", r.daOperaria);
  rmSync(path.join(r.config, "projects"), { recursive: true, force: true });
  const s = r.recusa("sessao-desconhecida", "corrigir-sessao", "T1", "--de", CONDUTORA, "--para", OPERARIA);
  assert.match(s.stderr, /não li: a pasta dos transcripts .*ENOENT/, s.stderr);
});
