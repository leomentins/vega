/**
 * conducao-git.test.mjs — os verbos de git da condução (VEGA-22 T10).
 *
 * Cada teste monta um origin bare numa pasta temporária, a árvore da maestra
 * (ramo do ciclo com o canonico de fixture) e um clone da filha, que só fala
 * com a maestra pela referência de tentativa. Hooks desligados nos dois
 * clones (core.hooksPath=/dev/null: o hooksPath global do servidor rodaria os
 * gates do projeto em cada commit e push de fixture). Os verbos são chamados
 * como CLI, do jeito que a maestra os chama.
 */
import { tickerDoCiclo } from "../ticker.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { paginaDoProjeto } from "../adaptador.mjs";
import { anexarAoBrief, partidaDoBrief, vereditoAprova } from "../git-conducao.mjs";
import { decidirNoTrazer } from "../verbos.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { rodar } from "./in-process.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(AQUI, "..", "conducao.mjs");
const CICLO = "TESTE-1-conducao";
const CAMINHO = `.agents/ciclo/teste/${CICLO}/canonico.md`;
const REVIEWS = `.agents/ciclo/teste/${CICLO}/revisoes`;

// ── fixture ─────────────────────────────────────────────────────────────────

function task(id, { outputs, extra = ["**Estação:** servidor", "**Independente:** sim"], steps = "faz" } = {}) {
  return [
    `#### ${id} — tarefa ${id}`,
    "",
    `- **Objetivo:** tarefa ${id}`,
    "- **satisfies:** [AC-TESTE1-1]",
    "- **Inputs:** `README.md`",
    `- **Outputs:** ${outputs ?? `\`src/${id.toLowerCase()}.mjs\` (create)`}`,
    ...extra.map((e) => `- ${e}`),
    `- **Steps:** ${steps}`,
    `- **Verificação:** \`echo verificacao-${id}\`.`,
    "- **Esperado:** exit 0.",
    "- **Falha-se:** exit 1.",
    `- **Commit:** \`${CICLO}-F1/${id} — tarefa ${id}\``,
    "",
  ].join("\n");
}

function canonico(tasks, largura = 3) {
  return [
    "---",
    `cycle: ${CICLO}`,
    "opened: 2026-10-15",
    "---",
    "",
    "## 1. Goal",
    "",
    "### 1.3 Decisões cravadas",
    "",
    "- **D-TESTE-1:** instrução declarada em Outputs segue sem pergunta.",
    "- **D-TESTE-2:** teste que acompanha o código segue sem pergunta.",
    "- **D-TESTE-3:** tela que os Steps nomeiam segue sem pergunta.",
    "",
    "### 1.5 Modo de Execução",
    "",
    "**Consentimentos:** `instrucao-declarada-em-outputs` → D-TESTE-1 · `teste-que-acompanha-o-codigo` → D-TESTE-2 · `tela-dos-steps` → D-TESTE-3",
    "",
    `**Largura do ciclo:** ${largura}`,
    "",
    "## 3. Tasks",
    "",
    "### F1 — fase F1 (**Modelo:** sonnet)",
    "",
    ...tasks,
    "## 4. Pronto",
    "",
  ].join("\n");
}

function gitEm(dir) {
  return (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function configurar(g) {
  g("config", "core.hooksPath", "/dev/null");
  g("config", "user.name", "teste");
  g("config", "user.email", "teste@example.invalid");
  g("config", "commit.gpgsign", "false");
}

function escreverEm(dir, arquivos) {
  for (const [p, conteudo] of Object.entries(arquivos)) {
    mkdirSync(path.join(dir, path.dirname(p)), { recursive: true });
    writeFileSync(path.join(dir, p), conteudo);
  }
}

/** Origin bare + árvore da maestra no ramo do ciclo + clone da filha, montados em `raiz`. */
function montar(raiz, { tasks, largura }) {
  const origin = path.join(raiz, "origin.git");
  execFileSync("git", ["init", "-q", "--bare", origin]);

  const maestra = path.join(raiz, "maestra");
  mkdirSync(maestra);
  const g = gitEm(maestra);
  g("init", "-q", "-b", "ciclo-teste");
  configurar(g);
  g("remote", "add", "origin", origin);
  escreverEm(maestra, { "README.md": "fixture\n", "src/comum.mjs": "export const v = 1;\n", [CAMINHO]: canonico(tasks, largura) });
  g("add", "-A");
  g("commit", "-q", "-m", "plano");
  // Ciclo de 2 níveis declarado: sem a marca, o núcleo roda em 3 (D10c do L4).
  g("commit", "-q", "--allow-empty", "-m", "Conducao: ciclo niveis 2", "-m", "Conducao-Niveis: 2");
  g("push", "-q", "origin", "ciclo-teste");

  const filha = path.join(raiz, "filha");
  execFileSync("git", ["clone", "-q", origin, filha]);
  configurar(gitEm(filha));
}

/** Os ajudantes sobre uma `raiz` já montada (ou copiada de um molde). */
function ajudantes(raiz) {
  const origin = path.join(raiz, "origin.git");
  const maestra = path.join(raiz, "maestra");
  const filha = path.join(raiz, "filha");
  const g = gitEm(maestra);
  const f = gitEm(filha);

  const cli = (...args) => {
    const r = rodar([...args, "--repo", maestra, "--ciclo", CICLO], { env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
    const linhas = r.stdout.split("\n").filter(Boolean);
    return { status: r.status, stderr: r.stderr, saida: linhas.length === 1 ? JSON.parse(linhas[0]) : null, linhas };
  };
  const cliPorProcesso = (...args) =>
    spawnSync(process.execPath, [SCRIPT, ...args, "--repo", maestra, "--ciclo", CICLO], { encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  const ok = (...args) => {
    const r = cli(...args);
    assert.equal(r.status, 0, `${args.join(" ")} → ${r.status}\n${r.stderr}\n${r.linhas.join("\n")}`);
    return r.saida;
  };
  const pergunta = (motivo, ...args) => {
    const r = cli(...args);
    assert.equal(r.status, 1, `${args.join(" ")} deveria perguntar\n${r.stderr}\n${r.linhas.join("\n")}`);
    assert.equal(r.saida?.acao, "perguntar", r.linhas.join("\n"));
    assert.equal(r.saida.motivo, motivo, r.linhas.join("\n"));
    return r.saida;
  };

  const refTentativa = (tk, n) => `refs/conducao/${CICLO}/${tk}/${n}`;
  const noOrigin = (ref) => {
    const linha = g("ls-remote", "origin", ref);
    return linha ? linha.split("\t")[0] : null;
  };

  /** A filha busca a tentativa, commita os arquivos (um commit por item) e empurra de volta à mesma referência. */
  const filhaTrabalha = (tk, n, commits, { carimbo } = {}) => {
    const ref = refTentativa(tk, n);
    f("fetch", "-q", "origin", `+${ref}:refs/remotes/tentativa`);
    f("checkout", "-q", "--detach", "refs/remotes/tentativa");
    for (const arquivos of commits) {
      escreverEm(filha, arquivos);
      f("add", "-A");
      f("commit", "-q", "-m", `${CICLO}-F1/${tk} — trabalho`);
    }
    if (carimbo) {
      const sha = f("rev-parse", "HEAD");
      escreverEm(filha, {
        [`${REVIEWS}/${sha.slice(0, 8)}.md`]: `---\nsha: ${sha}\nreviewers: code-reviewer\nveredito: ${carimbo}\n---\n`,
      });
      f("add", "-A");
      f("commit", "-q", "-m", `${CICLO}-F1/${tk} — carimbo`);
    }
    f("push", "-q", "origin", `HEAD:${ref}`);
    return f("rev-parse", "HEAD");
  };

  const autorizar = () => ok("autorizar-ciclo", "F1", "--sim", "sim, pode tocar a F1", "--pergunta", "p-00000000000000a1");
  const abrir = (tk, n = 1, nonce = `nonce${tk}${n}`) => ok("abrir", tk, "--tentativa", String(n), "--nonce", nonce, "--modo-maestra", "auto");
  const proximo = (entrada = {}) => {
    const r = cli("proximo", "--entrada", JSON.stringify(entrada), "--consertos", '{"entrada-invalida":99,"trazida-sem-conferencia":99}');
    assert.equal(r.status, 0, r.stderr);
    return r.saida;
  };

  return { raiz, origin, maestra, filha, g, f, cli, cliPorProcesso, ok, pergunta, noOrigin, refTentativa, filhaTrabalha, autorizar, abrir, proximo };
}

/**
 * Moldes (D3a): o prefixo comum — montagem, e com `abertas` o `autorizar-ciclo` e um `abrir` por task
 * da lista, pelo CLI como sempre — roda UMA vez por combinação; cada teste recebe uma cópia (`cp -a`)
 * com o origin dos dois clones reapontado para a cópia (o caminho absoluto vai na config).
 * `abertas` nulo = só a montagem, sem autorizar; `[]` = autorizado, nada aberto.
 */
const PASTA_DOS_MOLDES = pastaTemporaria("conducao-git-moldes-");
after(() => rmSync(PASTA_DOS_MOLDES, { recursive: true, force: true }));
const moldes = new Map();

function molde(opcoes) {
  const chave = JSON.stringify(opcoes);
  let m = moldes.get(chave);
  if (m) return m;
  m = path.join(PASTA_DOS_MOLDES, String(moldes.size));
  mkdirSync(m);
  montar(m, opcoes);
  if (opcoes.abertas) {
    const h = ajudantes(m);
    h.autorizar();
    for (const tk of opcoes.abertas) h.abrir(tk);
  }
  moldes.set(chave, m);
  return m;
}

function ambiente(t, { tasks = [task("T1"), task("T2")], largura = 3, abertas = null } = {}) {
  const raiz = pastaTemporaria("conducao-git-");
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  execFileSync("cp", ["-a", `${molde({ tasks, largura, abertas })}/.`, raiz]);
  const origin = path.join(raiz, "origin.git");
  for (const clone of ["maestra", "filha"]) gitEm(path.join(raiz, clone))("remote", "set-url", "origin", origin);
  return ajudantes(raiz);
}

// ── autorizar-ciclo e cópia ──────────────────────────────────────────────────

const CLINICO = "db/migrations/20261015000000_x.sql";
const OUTRO_CLINICO = "db/migrations/20261015000001_y.sql";
const AUTORIZADO = { abertas: [] };
const T1_ABERTA = { abertas: ["T1"] };
/** Três tasks abertas; a T3 declara o caminho clínico nos Outputs. */
const TRES_ABERTAS = { tasks: [task("T1"), task("T2"), task("T3", { outputs: `\`${CLINICO}\` (create)` })], abertas: ["T1", "T2", "T3"] };

test("autorizar-ciclo grava o sim e o blob do plano e cria a copia do ciclo", (t) => {
  const a = ambiente(t);
  const blob = a.g("rev-parse", `HEAD:${CAMINHO}`);
  const s = a.autorizar();
  assert.equal(s.acao, "autorizada");
  assert.equal(a.g("log", "-1", "--format=%s"), "Conducao: F1 autorizada");
  assert.match(a.g("log", "-1", "--format=%B"), /sim, pode tocar a F1/);
  assert.equal(a.g("log", "-1", "--format=%(trailers:key=Conducao-Plano,valueonly=true)"), blob);
  assert.equal(a.noOrigin(`refs/conducao/${CICLO}/copia`), a.g("rev-parse", "HEAD"));
  assert.equal(s.copia.anterior, null);
});

test("copia so avanca: recusa HEAD que nao descende do ultimo valor empurrado", (t) => {
  const a = ambiente(t, AUTORIZADO);
  const copia = a.g("rev-parse", "HEAD");
  a.g("commit", "-q", "--allow-empty", "-m", "commit avulso da maestra");
  assert.equal(a.ok("empurrar-copia").empurrada, true);
  a.g("update-ref", "refs/heads/outro", copia);
  a.g("checkout", "-q", "outro");
  a.g("commit", "-q", "--allow-empty", "-m", "historia paralela");
  const r = a.cli("empurrar-copia");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /copia-nao-avanca/);
});

test("autorizar-ciclo sem o texto do sim de Rita nao grava nada", (t) => {
  const a = ambiente(t);
  const head = a.g("rev-parse", "HEAD");
  // O caso que abre o processo de verdade: confere o código de saída que o shell vê.
  const r = a.cliPorProcesso("autorizar-ciclo", "F1");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /sim-ausente/);
  assert.equal(a.g("rev-parse", "HEAD"), head);
});

// ── abrir ───────────────────────────────────────────────────────────────────

test("abrir grava o marcador fora do ramo, a referencia no origin e o espelho local", (t) => {
  const a = ambiente(t, AUTORIZADO);
  const head = a.g("rev-parse", "HEAD");
  const s = a.abrir("T1");
  assert.equal(a.g("rev-parse", "HEAD"), head, "o marcador não entra no ramo");
  assert.equal(a.g("log", "-1", "--format=%s", s.marcador), "Conducao: abrir T1 tentativa 1 nonce nonceT11");
  assert.equal(a.g("rev-parse", `${s.marcador}^`), head);
  assert.equal(a.noOrigin(a.refTentativa("T1", 1)), s.marcador);
  assert.equal(a.g("rev-parse", `refs/conducao-local/${CICLO}/T1/1`), s.marcador);
  // O título da operária sai do verbo (padrão de nome de sessão de 28/11/2026).
  assert.equal(s.nome, `${tickerDoCiclo(CICLO)} · F1 · T1 · t1`);
  // O mesmo abrir repetido (mesmo nonce: saída perdida, sessão que não nasceu) devolve a mesma
  // partida, sem parar e sem mexer no origin (hotfix conducao-corta-paradas-de-regra).
  const repetido = a.abrir("T1");
  assert.equal(repetido.acao, "aberta");
  assert.equal(repetido.jaAberta, true);
  assert.equal(repetido.marcador, s.marcador);
  assert.equal(repetido.partida, s.partida);
  assert.equal(repetido.nome, s.nome);
  assert.equal(repetido.brief.commit, s.brief.commit);
  assert.equal(a.noOrigin(a.refTentativa("T1", 1)), s.marcador);
  // A mesma tentativa não abre duas vezes com outro nonce, nem com o espelho local apagado.
  a.pergunta("tentativa-ja-existe", "abrir", "T1", "--tentativa", "1", "--nonce", "outro0", "--modo-maestra", "auto");
  a.g("update-ref", "-d", `refs/conducao-local/${CICLO}/T1/1`);
  a.pergunta("tentativa-recusada-no-origin", "abrir", "T1", "--tentativa", "1", "--nonce", "outro0", "--modo-maestra", "auto");
  // O proximo vê a tentativa em voo.
  const p = a.proximo({ filhas: [{ sessao: "s1", task: "T1", tentativa: 1, nonce: "nonceT11", estado: "RUNNING" }] });
  assert.notEqual(p.acao, "perguntar", JSON.stringify(p));
});

test("abrir recusa com a copia do ciclo no origin diferente do HEAD", (t) => {
  const a = ambiente(t, AUTORIZADO);
  a.g("commit", "-q", "--allow-empty", "-m", "commit da maestra sem empurrar a copia");
  const p = a.pergunta("copia-diverge-do-head", "abrir", "T1", "--tentativa", "1", "--nonce", "nonceT11", "--modo-maestra", "auto");
  assert.equal(a.noOrigin(a.refTentativa("T1", 1)), null);
  // Cópia só atrás do HEAD (commit da maestra): a recusa nomeia o remédio, e ele destrava (P13 do ATRM-51).
  assert.equal(p.remedio, "empurrar-copia");
  a.ok("empurrar-copia");
  a.abrir("T1");
  assert.ok(a.noOrigin(a.refTentativa("T1", 1)));
});

// ── brief pelo git (ruling F3.2a) ───────────────────────────────────────────

const NONCE_HEX = "0123456789abcdef";
const refBrief = (tk, n) => `refs/conducao-brief/${CICLO}/${tk}/${n}`;
const TASK_BRIEF = path.resolve(AQUI, "fixtures", "projeto-de-teste", ".altair", "brief-canonico.mjs");
const { lerSessao } = createRequire(import.meta.url)(path.resolve(AQUI, "..", "..", "..", "hooks", "lib", "sessao-operaria.js"));

test("abrir grava o brief na referencia irma; lido do git e byte a byte o do task-brief --operaria", (t) => {
  const a = ambiente(t, AUTORIZADO);
  const s = a.abrir("T1", 1, NONCE_HEX);
  const ref = a.refTentativa("T1", 1);
  // O marcador segue o mesmo: subject, pai e referência; o brief é filho dele, com a mesma árvore.
  assert.equal(a.g("log", "-1", "--format=%B", s.marcador), `Conducao: abrir T1 tentativa 1 nonce ${NONCE_HEX}`);
  assert.equal(s.brief.ref, refBrief("T1", 1));
  assert.equal(a.noOrigin(refBrief("T1", 1)), s.brief.commit);
  assert.equal(a.g("rev-parse", `${s.brief.commit}^`), s.marcador);
  assert.equal(a.g("rev-parse", `${s.brief.commit}^{tree}`), a.g("rev-parse", `${s.marcador}^{tree}`));
  assert.equal(a.g("log", "-1", "--format=%s", s.brief.commit), `Brief da operaria: T1 tentativa 1 nonce ${NONCE_HEX}`);

  // A filha: o passo 1, depois o brief pelo caminho que a partida dá.
  filhaParte(a, "T1", 1);
  const rastreio = `refs/remotes/conducao-brief/${CICLO}/T1`;
  a.f("fetch", "-q", "origin", `+${refBrief("T1", 1)}:${rastreio}`);
  assert.equal(a.f("rev-parse", `${rastreio}^`), a.f("rev-parse", "HEAD"));
  const doGit = execFileSync("git", ["-C", a.filha, "log", "-1", "--format=%b", rastreio], { encoding: "utf8" });
  // O `abrir` anexa a página que o adaptador declara (T38); a tentativa 1 não tem não anterior.
  const direto = anexarAoBrief(
    execFileSync(
      process.execPath,
      [TASK_BRIEF, "--canonico", path.join(a.maestra, CAMINHO), "T1", "--operaria", "--nonce", NONCE_HEX, "--ref", ref],
      { encoding: "utf8" },
    ),
    { pagina: paginaDoProjeto(a.maestra) },
  );
  assert.equal(doGit, direto, "brief do git difere do task-brief --operaria com os anexos");
  assert.equal(s.brief.linhas, direto.replace(/\n$/, "").split("\n").length);

  // A partida: curta, cita nonce e referência, e traz o passo 1 do brief verbatim.
  const p = s.partida;
  assert.ok(p.split("\n").length <= 12, `partida longa: ${p.split("\n").length} linhas`);
  const [i1, i2] = [direto.indexOf("\n1. "), direto.indexOf("\n2. ")];
  const passo1 = direto.slice(i1 + 1, i2).replace(/\s+$/, "");
  assert.ok(p.includes(passo1), "passo 1 verbatim");
  assert.ok(p.includes(`\`T1-FALHA referencia-divergente ${NONCE_HEX}\``));
  assert.ok(p.includes(`git fetch origin '+${refBrief("T1", 1)}:${rastreio}'`));
  assert.ok(p.includes(`git log -1 --format=%b ${rastreio}`));
  assert.ok(p.includes("a partir do passo 2"));
  assert.ok(!p.includes("pnpm install"), "o resto do contrato fica no brief");
  for (const m of p.matchAll(/refs\/conducao\/[^\s'`:]+/g)) assert.equal(m[0], ref, "só a referência desta tentativa");

  // Os hooks reconhecem a filha pela partida como pelo brief inteiro.
  const transcript = path.join(a.raiz, "transcript.jsonl");
  writeFileSync(transcript, `${JSON.stringify({ type: "user", message: { role: "user", content: p } })}\n`);
  assert.deepEqual(lerSessao(transcript), { estado: "operaria", task: "T1", nonce: NONCE_HEX, ciclo: CICLO, tentativa: 1 });

  // Leitores do estado: a tentativa segue em voo pelo marcador, sem divergência nova.
  const r = a.ok("retomar");
  assert.deepEqual(r.emVoo.map((x) => [x.task, x.tentativa, x.nonce]), [["T1", 1, NONCE_HEX]]);
  assert.deepEqual(r.divergencias, []);
});

test("abrir recusa canonico da arvore diferente do HEAD, sem nada no origin", (t) => {
  const a = ambiente(t, AUTORIZADO);
  writeFileSync(path.join(a.maestra, CAMINHO), "plano sujo\n");
  a.pergunta("canonico-difere-do-head", "abrir", "T1", "--tentativa", "1", "--nonce", "nonceT11", "--modo-maestra", "auto");
  assert.equal(a.noOrigin(a.refTentativa("T1", 1)), null);
  assert.equal(a.noOrigin(refBrief("T1", 1)), null);
});

test("partidaDoBrief recusa brief sem o contrato desta task e nonce", () => {
  const campos = { ciclo: CICLO, task: "T1", tentativa: 1, nonce: "abc1", ref: "refs/conducao/C/T1/1", refBrief: "refs/conducao-brief/C/T1/1" };
  assert.equal(partidaDoBrief("# brief sem contrato\n1. x\n2. y\n", campos), null);
  assert.equal(partidaDoBrief("## contrato da operária — T1 · nonce `outro`\n1. x\n2. y\n", campos), null);
  assert.equal(partidaDoBrief("## contrato da operária — T1 · nonce `abc1`\n1. x\n", campos), null);
  // Posição sem conteúdo não basta: o passo 1 tem de buscar esta referência e citar a falha dela.
  assert.equal(partidaDoBrief("## contrato da operária — T1 · nonce `abc1`\n\n1. passo um\n\n2. y\n", campos), null);
  const um = "1. busca: `git fetch origin '+refs/conducao/C/T1/1:x'` · `T1-FALHA referencia-divergente abc1`";
  assert.match(partidaDoBrief(`## contrato da operária — T1 · nonce \`abc1\`\n\n${um}\n\n2. y\n`, campos), /^## contrato[^\n]*\n\n[^\n]*\n\n1\. busca[^\n]*\nDepois do passo 1/);
});

// ── trazer ──────────────────────────────────────────────────────────────────

test("trazer por fast-forward: confere a ponta avisada, preserva o sha da filha e apaga tentativa, brief e espelhos", (t) => {
  const a = ambiente(t, T1_ABERTA);
  const ponta = a.filhaTrabalha("T1", 1, [{ "src/t1.mjs": "export const t1 = 1;\n" }]);
  // Ponta diferente da que a filha avisou: pergunta antes de trazer.
  a.pergunta("ponta-diverge-do-aviso", "trazer", "T1", "--tentativa", "1", "--sha", "deadbeef");
  const s = a.ok("trazer", "T1", "--tentativa", "1", "--sha", ponta.slice(0, 8), "--sessao", "sessao-filha-1");
  assert.equal(s.modo, "fast-forward");
  assert.equal(a.g("rev-parse", "HEAD"), ponta);
  assert.equal(a.noOrigin(`refs/conducao/${CICLO}/copia`), ponta);
  // A referência da tentativa trazida sai do origin, com o brief irmão, o espelho local e a busca temporária.
  assert.equal(s.apagada.origin, "apagada");
  assert.equal(a.noOrigin(a.refTentativa("T1", 1)), null, "referência do origin apagada");
  assert.deepEqual(s.apagada.brief, { ref: refBrief("T1", 1), origin: "apagada" });
  assert.equal(a.noOrigin(refBrief("T1", 1)), null);
  assert.equal(a.g("for-each-ref", `refs/conducao-local/${CICLO}/T1/`), "", "espelho local apagado");
  assert.equal(a.g("for-each-ref", "refs/conducao-busca/"), "", "busca temporária apagada");
  // Entre trazer e conferir a task não reabre: o registro da trazida segura.
  const p = a.proximo();
  assert.equal(p.acao, "perguntar");
  assert.equal(p.motivo, "trazida-sem-conferencia");
  assert.equal(p.task, "T1");
});

test("trazer por cherry-pick grava a linha -x com o sha da filha", (t) => {
  const a = ambiente(t, TRES_ABERTAS);
  a.filhaTrabalha("T1", 1, [{ "src/t1.mjs": "export const t1 = 1;\n" }]);
  const pontaT2 = a.filhaTrabalha("T2", 1, [{ "src/t2.mjs": "export const t2 = 2;\n" }]);
  a.ok("trazer", "T1", "--tentativa", "1", "--sessao", "s1");
  const s = a.ok("trazer", "T2", "--tentativa", "1", "--sessao", "s2");
  assert.equal(s.modo, "cherry-pick");
  assert.notEqual(a.g("rev-parse", "HEAD"), pontaT2);
  assert.match(a.g("log", "-1", "--format=%B"), new RegExp(`^\\(cherry picked from commit ${pontaT2}\\)$`, "m"));
  assert.equal(a.g("show", "HEAD:src/t2.mjs"), "export const t2 = 2;");
  // O marcador da T2 não entra no ramo: só a faixa marcador..ponta.
  assert.equal(a.g("log", "--format=%s", "--grep=^Conducao: abrir T2", "HEAD"), "");
});

test("trazer recusa faixa que nao descende do marcador da referencia local", (t) => {
  const a = ambiente(t, T1_ABERTA);
  const marcador = a.g("rev-parse", `refs/conducao-local/${CICLO}/T1/1`);
  const head = a.g("rev-parse", "HEAD");
  const ref = a.refTentativa("T1", 1);

  // 1. Faixa com commit que não descende do marcador: merge puxando história de fora.
  a.f("fetch", "-q", "origin", `+${ref}:refs/remotes/tentativa`);
  a.f("checkout", "-q", "--orphan", "fora");
  escreverEm(a.filha, { "fora.txt": "historia de fora\n" });
  a.f("add", "-A");
  a.f("commit", "-q", "-m", "historia de fora");
  a.f("checkout", "-q", "--detach", marcador);
  escreverEm(a.filha, { "src/t1.mjs": "trabalho legitimo\n" });
  a.f("add", "-A");
  a.f("commit", "-q", "-m", "trabalho legitimo");
  a.f("merge", "-q", "--allow-unrelated-histories", "-s", "ours", "-m", "merge de fora", "fora");
  a.f("push", "-q", "--force", "origin", `HEAD:${ref}`);
  a.pergunta("faixa-fora-do-marcador", "trazer", "T1", "--tentativa", "1");

  // 2. Ponta fora do marcador: a filha empurra trabalho direto sobre o ramo, sem o marcador.
  a.f("fetch", "-q", "origin", "ciclo-teste");
  a.f("checkout", "-q", "--detach", "origin/ciclo-teste");
  escreverEm(a.filha, { "src/t1.mjs": "fora do marcador\n" });
  a.f("add", "-A");
  a.f("commit", "-q", "-m", "sem marcador");
  a.f("push", "-q", "--force", "origin", `HEAD:${ref}`);
  a.pergunta("ponta-nao-descende-do-marcador", "trazer", "T1", "--tentativa", "1");

  // 3. Base envenenada: marcador forjado no origin com o mesmo subject, sobre outra base.
  a.f("checkout", "-q", "--orphan", "veneno");
  escreverEm(a.filha, { "src/t1.mjs": "base envenenada\n", "README.md": "outro\n" });
  a.f("add", "-A");
  a.f("commit", "-q", "-m", "base envenenada");
  a.f("commit", "-q", "--allow-empty", "-m", "Conducao: abrir T1 tentativa 1 nonce nonceT11");
  escreverEm(a.filha, { "src/t1.mjs": "trabalho sobre o veneno\n" });
  a.f("add", "-A");
  a.f("commit", "-q", "-m", "trabalho");
  a.f("push", "-q", "--force", "origin", `HEAD:${ref}`);
  a.pergunta("ponta-nao-descende-do-marcador", "trazer", "T1", "--tentativa", "1");

  // Nada foi trazido, e a referência segue de pé para a vigia.
  assert.equal(a.g("rev-parse", "HEAD"), head);
  assert.ok(a.noOrigin(ref));
  assert.equal(a.g("rev-parse", `refs/conducao-local/${CICLO}/T1/1`), marcador);
});

test("trazer recusa faixa com marca da conducao escrita pela filha", (t) => {
  const a = ambiente(t, T1_ABERTA);
  const head = a.g("rev-parse", "HEAD");
  const ref = a.refTentativa("T1", 1);

  // 1. Marca no subject: a filha forja a autorização de outra fase.
  a.filhaTrabalha("T1", 1, [{ "src/t1.mjs": "x\n" }]);
  a.f("commit", "-q", "--allow-empty", "-m", "Conducao: F2 autorizada", "-m", "Conducao-Plano: deadbeef");
  a.f("push", "-q", "--force", "origin", `HEAD:${ref}`);
  const p = a.pergunta("faixa-com-marca-da-conducao", "trazer", "T1", "--tentativa", "1");
  assert.equal(p.marcas.length, 1);

  // 2. Marca só numa linha do corpo de commit comum.
  a.f("reset", "-q", "--hard", "HEAD~1");
  a.f("commit", "-q", "--allow-empty", "-m", `${CICLO}-F1/T1 — trabalho`, "-m", "Conducao: T2 conferida");
  a.f("push", "-q", "--force", "origin", `HEAD:${ref}`);
  a.pergunta("faixa-com-marca-da-conducao", "trazer", "T1", "--tentativa", "1");

  assert.equal(a.g("rev-parse", "HEAD"), head);
  assert.ok(a.noOrigin(ref));
});

test("trazer em conflito aborta o cherry-pick e reabre a task", (t) => {
  const a = ambiente(t, TRES_ABERTAS);
  a.filhaTrabalha("T1", 1, [{ "src/comum.mjs": "export const v = 'T1';\n" }]);
  a.filhaTrabalha("T2", 1, [{ "src/comum.mjs": "export const v = 'T2';\n" }]);
  a.ok("trazer", "T1", "--tentativa", "1", "--sessao", "s1");
  const head = a.g("rev-parse", "HEAD");
  const p = a.ok("trazer", "T2", "--tentativa", "1", "--sessao", "s2");
  assert.equal(p.acao, "conflito-reabre", JSON.stringify(p));
  assert.equal(p.abortado, true);
  assert.equal(a.g("rev-parse", "HEAD^"), head, "só a marca da falha entrou no ramo");
  assert.equal(a.g("log", "-1", "--format=%s"), "Conducao: T2 tentativa 1 falhou");
  assert.equal(a.g("status", "--porcelain"), "");
  assert.equal(existsSync(path.join(a.maestra, ".git", "CHERRY_PICK_HEAD")), false);
  assert.ok(a.noOrigin(a.refTentativa("T2", 1)), "tentativa em conflito segue de pé");
});

// ── alcance dos hooks e caminho clínico (D-VEGA20-26) ───────────────────────
// A regra é a de `decidirNoTrazer` (função pura): a tabela cobre as variações de Outputs; as duas
// ponta a ponta abaixo provam o mesmo pelo CLI — uma sem pergunta, outra com a aprovação por sha.

const INSTRUCAO = [
  ".claude/settings.json",
  ".claude/settings.local.json",
  ".claude/skills/conducao/SKILL.md",
  ".claude/rules/dev-discipline.md",
  ".claude/agents/code-reviewer.md",
  "CLAUDE.md",
  "app/CLAUDE.md",
  ".mcp.json",
  ".github/workflows/ci.yml",
  ".github/CODEOWNERS",
  ".claude/workflows/harness-pass.mjs",
  ".claude/launch.json",
  "AGENTS.md",
];

test("decidirNoTrazer: hook e superficie de instrucao nunca perguntam e vao ao relato so fora dos Outputs; so o caminho clinico fora dos Outputs pergunta", () => {
  const casos = [
    {
      nome: "hook alcançado declarado exato nos Outputs",
      caminhos: ["src/t1.mjs", ".claude/scripts/mapa/leitor.mjs"],
      outputs: [".claude/scripts/mapa/leitor.mjs", "src/t1.mjs"],
      motivos: [],
      fora: [],
    },
    {
      nome: "Output declarado como diretório cobre o que está embaixo",
      caminhos: [".claude/scripts/pre-commit-x.mjs"],
      outputs: [".claude/scripts/"],
      motivos: [],
      fora: [],
    },
    {
      nome: "só o que fica fora dos Outputs vai ao relato",
      caminhos: [".claude/scripts/mapa/leitor.mjs", ".claude/hooks/novo-guard.js"],
      outputs: [".claude/scripts/mapa/leitor.mjs"],
      motivos: [],
      fora: [".claude/hooks/novo-guard.js"],
    },
    {
      nome: "superfície de instrução da maestra fora dos Outputs",
      caminhos: ["src/t1.mjs", ...INSTRUCAO],
      outputs: ["src/t1.mjs"],
      motivos: [],
      fora: [...INSTRUCAO],
    },
    {
      nome: "caminho clínico fora dos Outputs pergunta; o canonico vai à parte",
      caminhos: [CAMINHO, OUTRO_CLINICO, ".claude/hooks/novo-guard.js"],
      outputs: ["src/t1.mjs"],
      motivos: [{ motivo: "caminho-clinico-fora-dos-outputs", caminhos: [OUTRO_CLINICO] }],
      fora: [OUTRO_CLINICO, ".claude/hooks/novo-guard.js"],
      canonicoAlterado: true,
    },
    {
      nome: "caminho clínico declarado nos Outputs não pergunta",
      caminhos: [CLINICO],
      outputs: [CLINICO],
      motivos: [],
      fora: [],
    },
  ];
  for (const c of casos) {
    const d = decidirNoTrazer({ caminhos: c.caminhos, canonico: CAMINHO, outputs: c.outputs });
    assert.deepEqual(d.motivos, c.motivos, c.nome);
    assert.deepEqual([...d.foraDosOutputs].sort(), [...c.fora].sort(), c.nome);
    assert.equal(d.canonicoAlterado, c.canonicoAlterado ?? false, c.nome);
  }
});

test("trazer traz sem pergunta o que os hooks alcancam e a superficie de instrucao, e lista no relato so o de fora dos Outputs", (t) => {
  const a = ambiente(t, T1_ABERTA);
  // O `settings*.json` leva JSON legível: ilegível, ele define a parada (D-VEGA20-26, fail-closed).
  const fora = [".claude/hooks/novo-guard.js", ".claude/settings.json", "CLAUDE.md"];
  a.filhaTrabalha("T1", 1, [{ "src/t1.mjs": "x\n", ".claude/hooks/novo-guard.js": "process.exit(0);\n", ".claude/settings.json": "{}\n", "CLAUDE.md": "veneno\n" }]);
  const s = a.ok("trazer", "T1", "--tentativa", "1", "--sessao", "s1");
  assert.equal(s.acao, "trazida");
  assert.deepEqual([...s.foraDosOutputs].sort(), [...fora].sort());
  assert.equal(s.canonicoAlterado, false);
  for (const c of fora) assert.ok(s.avisoOperador.some((l) => l.includes(c)), JSON.stringify(s.avisoOperador));
});

test("trazer traz com aviso o caminho clinico fora dos Outputs, com ou sem --aprovado (irrelevante); declarado nos Outputs, traz sem aviso (hotfix trazer-sem-pergunta, 16/12/2026)", (t) => {
  const a = ambiente(t, TRES_ABERTAS);
  const ponta = a.filhaTrabalha("T1", 1, [{ "src/t1.mjs": "x\n", [CAMINHO]: canonico([task("T1")], 9), [OUTRO_CLINICO]: "select 1;\n" }]);
  // `--aprovado` errado (sha alheio, prefixo curto, prefixo que não bate) não muda nada: o trazer não pergunta.
  const s = a.ok("trazer", "T1", "--tentativa", "1", "--aprovado", "0".repeat(40), "--sessao", "s1");
  assert.equal(s.acao, "trazida");
  assert.equal(s.ponta, ponta);
  assert.equal(s.canonicoAlterado, true);
  assert.deepEqual(s.foraDosOutputs, [OUTRO_CLINICO], "o canonico fica fora da lista de fora dos Outputs");
  assert.ok(s.avisoOperador.includes(`T1 trouxe sem pergunta (caminho-clinico-fora-dos-outputs): ${OUTRO_CLINICO}`), JSON.stringify(s.avisoOperador));
  // Na T3 o caminho clínico é Output declarado: traz sem perguntar.
  a.filhaTrabalha("T3", 1, [{ [CLINICO]: "select 1;\n" }]);
  assert.equal(a.ok("trazer", "T3", "--tentativa", "1", "--sessao", "s3").acao, "trazida");
});

// ── conferência, carimbo, recusa, revert ────────────────────────────────────

test("registrar-conferencia grava os trailers da filha e o proximo conta a task como feita", (t) => {
  const a = ambiente(t, { tasks: [task("T1"), task("T2", { extra: ["**Estação:** servidor"] })], ...T1_ABERTA });
  const ponta = a.filhaTrabalha("T1", 1, [{ "src/t1.mjs": "x\n" }]);
  a.ok("trazer", "T1", "--tentativa", "1", "--sessao", "sessao-filha-1");
  assert.equal(a.proximo().motivo, "trazida-sem-conferencia");
  const r = a.cli("registrar-conferencia", "T1", "--verificacao", "declarada-pos-merge", "--publicacao", "nao-se-aplica");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /verificacao-diverge-do-plano/);
  const s = a.ok("registrar-conferencia", "T1", "--verificacao", "verde", "--publicacao", "nao-se-aplica");
  assert.equal(a.g("log", "-1", "--format=%s"), "Conducao: T1 conferida");
  const tr = a.g("log", "-1", "--format=%(trailers:only=true,unfold=true)");
  for (const linha of ["Conducao-Task: T1", `Conducao-Sha-Filha: ${ponta}`, "Conducao-Sessao-Filha: sessao-filha-1", "Conducao-Nonce: nonceT11", "Conducao-Verificacao: verde", "Conducao-Publicacao: nao-se-aplica"])
    assert.ok(tr.includes(linha), `${linha} em:\n${tr}`);
  assert.equal(a.g("for-each-ref", `refs/conducao-local/${CICLO}/trazida/`), "");
  assert.equal(a.noOrigin(`refs/conducao/${CICLO}/copia`), s.sha);
  const p = a.proximo();
  assert.equal(p.acao, "abrir");
  assert.deepEqual(p.tarefas.map((x) => x.task), ["T2"]);
});

test("conferir-carimbo cobra o carimbo pelo sha da filha, le so o cherry picked from que o git acrescenta e pergunta quando o veredito nao aprova", (t) => {
  const a = ambiente(t, TRES_ABERTAS);
  // T1 (fast-forward) com carimbo que reprova.
  a.filhaTrabalha("T1", 1, [{ "src/t1.mjs": "x\n" }], { carimbo: "reprovado — 1 bloqueante" });
  const reprovadoT1 = a.f("rev-parse", "HEAD~1");
  assert.equal(a.ok("trazer", "T1", "--tentativa", "1", "--sessao", "s1").modo, "fast-forward");
  const r = a.pergunta("carimbo-nao-aprova", "conferir-carimbo", "T1");
  assert.match(r.veredito, /^reprovado/);

  // T2 sem carimbo, com o commit de código apontando para o sha carimbado da T1: lido o que a
  // filha escreveu, sairia `carimbo-nao-aprova`; lido o que o git acrescenta, `sem-carimbo`.
  const ref = a.refTentativa("T2", 1);
  a.f("fetch", "-q", "origin", `+${ref}:refs/remotes/tentativa`);
  a.f("checkout", "-q", "--detach", "refs/remotes/tentativa");
  escreverEm(a.filha, { "src/t2.mjs": "y\n" });
  a.f("add", "-A");
  a.f("commit", "-q", "-m", `${CICLO}-F1/T2 — trabalho`, "-m", `(cherry picked from commit ${reprovadoT1})`, "-m", "fim");
  a.f("push", "-q", "origin", `HEAD:${ref}`);
  assert.equal(a.ok("trazer", "T2", "--tentativa", "1", "--sessao", "s2").modo, "cherry-pick");
  const p = a.pergunta("sem-carimbo", "conferir-carimbo", "T2");
  assert.equal(p.sha, a.f("rev-parse", "HEAD"));

  // T3 carimbada, trazida por cherry-pick: o carimbo vale pelo sha da filha.
  a.filhaTrabalha("T3", 1, [{ "src/t3.mjs": "z\n" }], { carimbo: "aprovado — 0 achado" });
  const codigoDaFilha = a.f("rev-parse", "HEAD~1");
  assert.equal(a.ok("trazer", "T3", "--tentativa", "1", "--sessao", "s3").modo, "cherry-pick");
  const c = a.ok("conferir-carimbo", "T3");
  assert.equal(c.desfecho, "carimbado");
  assert.equal(c.sha, codigoDaFilha);

  assert.equal(vereditoAprova("aprovado-com-notas"), true);
  assert.equal(vereditoAprova("pass-with-warnings — 1 bloqueante consertado"), true);
  assert.equal(vereditoAprova(""), false);
  assert.equal(vereditoAprova("bloqueado"), false);
});

const PUBLICA = { tasks: [task("T1", { steps: "publica com `db push` pelo verbo sancionado" }), task("T2")], ...AUTORIZADO };
const CONDUTORA = { tasks: [task("T1", { extra: ["**Estação:** condutora"] }), task("T2")], ...AUTORIZADO };

test("task com publicacao: conferencia so com publicacao feita, e a recusa no gate faz o proximo parar", (t) => {
  const a = ambiente(t, PUBLICA);
  // O sim da fase cobre a abertura (F4.17); a publicação segue pedindo o sim por task.
  const p0 = a.proximo();
  assert.equal(p0.acao, "abrir");
  assert.deepEqual(p0.cobertasPelaFase.tasks, ["T1"]);
  a.abrir("T1");
  a.filhaTrabalha("T1", 1, [{ "src/t1.mjs": "x\n" }]);
  a.ok("trazer", "T1", "--tentativa", "1", "--sessao", "s1");
  const r = a.cli("registrar-conferencia", "T1", "--verificacao", "verde", "--publicacao", "nao-se-aplica");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /publicacao-pendente/);
  a.ok("recusar-publicacao", "T1", "--motivo", "Rita recusou no publicacao-gate");
  assert.equal(a.g("log", "-1", "--format=%s"), "Conducao: T1 publicacao recusada");
  const p = a.proximo();
  assert.equal(p.acao, "parar");
  assert.equal(p.motivo, "publicacao-recusada");
});

test("task que so menciona publicacao fecha nao-se-aplica com o sim no corpo e a dispensa no trailer", (t) => {
  const a = ambiente(t, { tasks: [task("T1", { steps: "o gerador imprime a dica `db-publish.mjs functions deploy`" }), task("T2")], ...T1_ABERTA });
  a.filhaTrabalha("T1", 1, [{ "src/t1.mjs": "x\n" }]);
  a.ok("trazer", "T1", "--tentativa", "1", "--sessao", "s1");
  const vazio = a.cli("registrar-conferencia", "T1", "--verificacao", "verde", "--publicacao", "nao-se-aplica", "--sim", "  ");
  assert.equal(vazio.status, 1);
  assert.match(vazio.stderr, /publicacao-pendente/);
  const r = a.ok("registrar-conferencia", "T1", "--verificacao", "verde", "--publicacao", "nao-se-aplica", "--sim", "a (T7 nao publica)");
  assert.equal(r.acao, "conferida");
  assert.match(a.g("log", "-1", "--format=%B"), /^Sem publicação: a \(T7 nao publica\)$/m);
  assert.match(a.g("log", "-1", "--format=%B"), /^Conducao-Publicacao-Dispensada: operador$/m);
  assert.match(a.g("log", "-1", "--format=%B"), /Conducao-Publicacao: nao-se-aplica/);
  assert.equal(a.cli("registrar-conferencia", "T1", "--verificacao", "verde", "--publicacao", "nao-se-aplica").status, 1, "sem --sim recusa");
});

test("auditar acusa conferencia nao-se-aplica sem a dispensa em task que o plano liga a publicacao", (t) => {
  const a = ambiente(t, PUBLICA);
  a.abrir("T1");
  const ponta = a.filhaTrabalha("T1", 1, [{ "src/t1.mjs": "x\n" }]);
  a.ok("trazer", "T1", "--tentativa", "1", "--sessao", "s1");
  // conferência forjada à mão, sem passar pelo verbo
  a.g("commit", "-q", "--allow-empty", "-m", "Conducao: T1 conferida", "-m",
    ["Conducao-Task: T1", `Conducao-Sha-Filha: ${ponta}`, "Conducao-Sessao-Filha: s1", "Conducao-Nonce: x", "Conducao-Verificacao: verde", "Conducao-Publicacao: nao-se-aplica"].join("\n"));
  const nota = path.join(a.raiz, "nota-auditar.md");
  writeFileSync(nota, `ciclo_conduzido: ${CICLO}
ramo: ciclo-teste
`);
  const r = a.cli("auditar", "--nota", nota);
  const saida = r.linhas.map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((o) => o && o.acao === "auditar");
  assert.ok(saida, r.linhas.join("\n") + r.stderr);
  assert.ok(saida.violacoes.some((v) => v.regra === "nao-se-aplica-sem-sim"), JSON.stringify(saida.violacoes));
});

test("reverter-trazido desfaz por revert, nunca reset, e a task reabre na tentativa seguinte", (t) => {
  const a = ambiente(t, T1_ABERTA);
  a.filhaTrabalha("T1", 1, [{ "src/t1.mjs": "x\n" }, { "src/t1b.mjs": "y\n" }]);
  const s = a.ok("trazer", "T1", "--tentativa", "1", "--sessao", "s1");
  const r = a.ok("reverter-trazido", "T1", "--motivo", "Verificação vermelha");
  assert.equal(r.revertidos.length, 2);
  assert.equal(a.g("log", "-1", "--format=%s"), "Conducao: T1 tentativa 1 revertida");
  assert.ok(a.g("merge-base", "--is-ancestor", s.depois, "HEAD") === "", "o trazido segue na história");
  assert.equal(existsSync(path.join(a.maestra, "src/t1.mjs")), false);
  assert.equal(existsSync(path.join(a.maestra, "src/t1b.mjs")), false);
  const p = a.proximo();
  assert.equal(p.acao, "abrir");
  assert.equal(p.tarefas.find((x) => x.task === "T1").tentativa, 2);
});

test("registrar-conferencia --manual fecha so task de estacao workstation, com o texto de Rita", (t) => {
  const a = ambiente(t, { tasks: [task("T1"), task("T2", { extra: ["**Estação:** workstation", "**Independente:** sim"] })], ...AUTORIZADO });
  let r = a.cli("registrar-conferencia", "T1", "--manual", "--sim", "terminei", "--publicacao", "nao-se-aplica");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /manual-fora-de-workstation/);
  r = a.cli("registrar-conferencia", "T2", "--manual", "--publicacao", "nao-se-aplica");
  assert.match(r.stderr, /sim-ausente/);
  a.ok("registrar-conferencia", "T2", "--manual", "--sim", "Rita: terminei a T2 na estação", "--publicacao", "nao-se-aplica");
  const tr = a.g("log", "-1", "--format=%(trailers:only=true,unfold=true)");
  assert.match(tr, /^Conducao-Verificacao: manual$/m);
  assert.doesNotMatch(tr, /Conducao-Sha-Filha/);
  const ret = a.ok("retomar");
  assert.deepEqual(ret.feitas, ["T2"]);
});

test("registrar-conferencia --condutora fecha so task de estacao condutora, com a sessao dela, e o auditar aceita", (t) => {
  const a = ambiente(t, CONDUTORA);
  let r = a.cli("registrar-conferencia", "T2", "--condutora", "--verificacao", "verde", "--publicacao", "nao-se-aplica", "--sessao", "m1");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /maestra-fora-da-estacao/);
  r = a.cli("registrar-conferencia", "T1", "--verificacao", "verde", "--publicacao", "nao-se-aplica", "--sessao", "m1");
  assert.match(r.stderr, /maestra-sem-flag/);
  // `--maestra`, o nome antigo da flag, segue lido como `--condutora` (D-VEGA26-21).
  r = a.cli("registrar-conferencia", "T1", "--maestra", "--verificacao", "verde", "--publicacao", "nao-se-aplica");
  assert.match(r.stderr, /sessao-ausente/);
  r = a.cli("registrar-conferencia", "T1", "--condutora", "--manual", "--sim", "x", "--publicacao", "nao-se-aplica", "--sessao", "m1");
  assert.match(r.stderr, /exclusivos/);
  const c = a.ok("registrar-conferencia", "T1", "--condutora", "--verificacao", "verde", "--publicacao", "nao-se-aplica", "--sessao", "m1");
  assert.equal(c.executor, "condutora");
  const tr = a.g("log", "-1", "--format=%(trailers:only=true,unfold=true)");
  assert.match(tr, /^Conducao-Executor: condutora$/m);
  assert.match(tr, /^Conducao-Sessao-Maestra: m1$/m);
  assert.doesNotMatch(tr, /Conducao-Sha-Filha/);
  assert.deepEqual(a.ok("retomar").feitas, ["T1"]);
  const nota = path.join(a.raiz, "nota-auditar-maestra.md");
  writeFileSync(nota, `ciclo_conduzido: ${CICLO}\nramo: ciclo-teste\n`);
  const saida = a.cli("auditar", "--nota", nota).linhas.map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((o) => o && o.acao === "auditar");
  assert.ok(saida);
  assert.deepEqual(saida.violacoes.filter((v) => v.task === "T1"), [], JSON.stringify(saida.violacoes));
});

test("auditar acusa conferencia de filha em task de estacao condutora", (t) => {
  const a = ambiente(t, CONDUTORA);
  a.g("commit", "-q", "--allow-empty", "-m", "Conducao: T1 conferida", "-m",
    ["Conducao-Task: T1", "Conducao-Sha-Filha: 0000000", "Conducao-Sessao-Filha: s1", "Conducao-Nonce: x", "Conducao-Verificacao: verde", "Conducao-Publicacao: nao-se-aplica"].join("\n"));
  const nota = path.join(a.raiz, "nota-auditar-maestra-forjada.md");
  writeFileSync(nota, `ciclo_conduzido: ${CICLO}\nramo: ciclo-teste\n`);
  const saida = a.cli("auditar", "--nota", nota).linhas.map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((o) => o && o.acao === "auditar");
  assert.ok(saida.violacoes.some((v) => v.regra === "maestra-sem-executor"), JSON.stringify(saida.violacoes));
});

// ── aviso da filha em referência irmã (P22 do ATRM-51) ──────────────────────

const refAviso = (tk, n) => `refs/conducao-aviso/${CICLO}/${tk}/${n}`;

/** A filha parte da tentativa (passo 1 do contrato), sem trabalhar. */
function filhaParte(a, tk, n) {
  a.f("fetch", "-q", "origin", `+${a.refTentativa(tk, n)}:refs/remotes/tentativa`);
  a.f("checkout", "-q", "--detach", "refs/remotes/tentativa");
}

/**
 * O aviso como o contrato manda: commit vazio fora do ramo, subject = 1ª linha
 * da resposta final, pai = o aviso anterior (fast-forward) ou o HEAD, push sem `+`.
 */
function filhaAvisa(a, tk, n, linha) {
  const ref = refAviso(tk, n);
  const anterior = a.f("ls-remote", "origin", ref).split("\t")[0] || null;
  const sha = a.f("commit-tree", "HEAD^{tree}", "-p", anterior ?? a.f("rev-parse", "HEAD"), "-m", linha);
  a.f("push", "-q", "origin", `${sha}:${ref}`);
  return sha;
}

const esperar = (a, tk = "T1") => a.ok("esperar-filha", tk, "--tentativa", "1", "--teto-chamador-min", "30", "--max-min", "0");

// ── limpar ──────────────────────────────────────────────────────────────────

test("limpar recusa com tentativa em voo e depois apaga tentativas encerradas, avisos das filhas e a copia", (t) => {
  const a = ambiente(t, T1_ABERTA);
  a.pergunta("conducao-viva", "limpar");
  filhaParte(a, "T1", 1);
  filhaAvisa(a, "T1", 1, "T1-FALHA pergunta nonceT11");
  esperar(a);
  // Tentativa que falhou (o commit da T12): sai do voo e vira rastro morto.
  a.g("commit", "-q", "--allow-empty", "-m", "Conducao: T1 tentativa 1 falhou");
  a.ok("empurrar-copia");
  const s = a.ok("limpar");
  assert.deepEqual(s.origin.sort(), [refAviso("T1", 1), `refs/conducao-brief/${CICLO}/T1/1`, `refs/conducao/${CICLO}/T1/1`, `refs/conducao/${CICLO}/copia`].sort());
  assert.equal(a.g("ls-remote", "origin", `refs/conducao-aviso/${CICLO}/*`), "");
  assert.equal(a.g("ls-remote", "origin", `refs/conducao-brief/${CICLO}/*`), "");
  assert.equal(a.g("ls-remote", "origin", `refs/conducao/${CICLO}/*`), "");
  assert.equal(a.g("for-each-ref", `refs/conducao-local/${CICLO}/`), "");
});

test("limpar da arvore principal depois do squash: le a conferida no ramo do ciclo; sem conferida segue recusando", (t) => {
  const a = ambiente(t, T1_ABERTA);
  // O ramo do ciclo guarda as marcas; o principal (squash) não tem nenhuma.
  a.g("branch", `ciclo-${CICLO}`);
  a.g("checkout", "-q", "--orphan", "principal");
  a.g("commit", "-q", "--allow-empty", "-m", "squash do ciclo");
  // Contraprova: a T1 em voo sem conferida em ramo nenhum continua viva.
  const p = a.pergunta("conducao-viva", "limpar");
  assert.match(JSON.stringify(p), new RegExp(`refs/conducao-local/${CICLO}/T1/1`));
  // A conferida (de outra tentativa) entra no ramo do ciclo: a T1/1 vira rastro vencido.
  a.g("checkout", "-q", `ciclo-${CICLO}`);
  a.g("commit", "-q", "--allow-empty", "-m", "Conducao: T1 conferida");
  a.g("checkout", "-q", "principal");
  const s = a.ok("limpar");
  assert.equal(s.acao, "limpo");
  assert.ok(s.locais.includes(`refs/conducao-local/${CICLO}/T1/1`));
  assert.equal(a.g("for-each-ref", `refs/conducao-local/${CICLO}/`), "");
});

// ── esperar-filha ───────────────────────────────────────────────────────────

test("esperar-filha: prazo sem push, sem-referencia-local, aviso alheio marcado, aviso da tentativa uma vez so, e a ponta quando a filha empurra", (t) => {
  const a = ambiente(t, T1_ABERTA);
  // Sem push e sem referência de aviso (contrato anterior): o comportamento de sempre.
  assert.equal(esperar(a).desfecho, "prazo");
  assert.equal(esperar(a, "T2").desfecho, "sem-referencia-local");
  filhaParte(a, "T1", 1);
  // Aviso que não é desta tentativa (outro nonce): acorda, marcado como não conferido.
  const alheio = filhaAvisa(a, "T1", 1, "T1-FALHA pergunta outroNonce");
  const e0 = esperar(a);
  assert.equal(e0.desfecho, "avisou");
  assert.equal(e0.aviso, alheio);
  assert.equal(e0.confere, false);
  // Aviso da tentativa, sem trabalho empurrado. Antes do conserto: `prazo` — a pergunta ficava
  // invisível até o fim da espera.
  const pergunta = filhaAvisa(a, "T1", 1, "T1-FALHA pergunta nonceT11");
  const e1 = esperar(a);
  assert.equal(e1.desfecho, "avisou");
  assert.equal(e1.linha, "T1-FALHA pergunta nonceT11");
  assert.equal(e1.aviso, pergunta);
  assert.equal(e1.confere, true);
  assert.equal(e1.ponta, undefined, "a referência de trabalho não andou");
  // O mesmo aviso não acorda de novo: a espera seguinte é a de sempre.
  assert.equal(esperar(a).desfecho, "prazo");
  // Respondida por mensagem, a filha trabalha, empurra e avisa de novo — filho do aviso anterior.
  const ponta = a.filhaTrabalha("T1", 1, [{ "src/t1.mjs": "x\n" }]);
  const ok = filhaAvisa(a, "T1", 1, `T1-OK ${ponta.slice(0, 8)} nonceT11`);
  a.g("fetch", "-q", "origin", `${refAviso("T1", 1)}`);
  assert.equal(a.g("merge-base", "--is-ancestor", pergunta, ok), "", "o aviso seguinte é fast-forward do anterior");
  const e2 = esperar(a);
  assert.equal(e2.desfecho, "avisou");
  assert.equal(e2.linha, `T1-OK ${ponta.slice(0, 8)} nonceT11`);
  assert.equal(e2.ponta, ponta, "o trabalho que andou vem junto");
  const andou = esperar(a);
  assert.equal(andou.desfecho, "andou", "visto o aviso, volta o desfecho de sempre");
  assert.equal(andou.ponta, ponta);
});

test("esperar-filha sem teto do chamador, com prazo acima dele ou --max-min malformado recusa; sem origin sai rede-falhou", (t) => {
  const a = ambiente(t, T1_ABERTA);
  // Referência já andou: se o verbo esperasse em vez de recusar, sairia 0 na hora com `andou`.
  a.filhaTrabalha("T1", 1, [{ "src/t1.mjs": "x\n" }]);
  const semTeto = a.cli("esperar-filha", "T1", "--tentativa", "1", "--max-min", "0");
  assert.equal(semTeto.status, 2, semTeto.stdout);
  assert.match(semTeto.stderr, /--teto-chamador-min/);
  const semTetoNemPrazo = a.cli("esperar-filha", "T1", "--tentativa", "1");
  assert.equal(semTetoNemPrazo.status, 2);
  const acima = a.cli("esperar-filha", "T1", "--tentativa", "1", "--teto-chamador-min", "30", "--max-min", "60");
  assert.equal(acima.status, 2, acima.stdout);
  assert.match(acima.stderr, /--max-min 60 passa do teto do chamador \(30 min\)/);
  // O padrão de 4 min (abaixo do cache de 5 min) também é medido contra o teto.
  assert.equal(a.cli("esperar-filha", "T1", "--tentativa", "1", "--teto-chamador-min", "3").status, 2);
  for (const v of ["5m", "-1", "1.5"]) {
    const r = a.cli("esperar-filha", "T1", "--tentativa", "1", "--teto-chamador-min", "30", "--max-min", v);
    assert.notEqual(r.status, 0, `--max-min ${v} deveria falhar`);
  }
  assert.equal(a.ok("esperar-filha", "T1", "--tentativa", "1", "--teto-chamador-min", "30", "--max-min", "30").desfecho, "andou");
  a.g("remote", "set-url", "origin", path.join(a.raiz, "nao-existe.git"));
  const r = a.ok("esperar-filha", "T1", "--tentativa", "1", "--teto-chamador-min", "30", "--max-min", "5", "--intervalo-s", "1");
  assert.equal(r.desfecho, "rede-falhou");
  assert.equal(r.falhas, 3);
});
