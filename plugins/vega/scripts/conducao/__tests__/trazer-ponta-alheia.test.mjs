/**
 * trazer-ponta-alheia.test.mjs — o `trazer` aceita a faixa que traz a ponta de outro ramo nomeada no
 * plano da task; desde o hotfix trazer-sem-pergunta (16/12/2026) o plano basta, sem `--aprovado` (D48a do ATRM-61, hotfix
 * conducao-trazer-ponta-de-outro-ciclo, 11/12/2026). Caso medido: a T39 do ATRM-61 mescla a ponta
 * `2e3ed6c6` do ramo do ATRM-60, e a faixa traz 129 marcas da condução do ATRM-60, que o ATRM-61 não
 * pode ler como suas.
 *
 *   aceito     plano nomeia a ponta ⇒ trazida por fast-forward, marca `ponta alheia`
 *              no ramo, e a leitura de marcas e de consentimentos descarta o que só vem da ponta
 *   recusa     ponta não nomeada no plano, mesmo com `--aprovado` ⇒ `faixa-fora-do-marcador`
 *   recusa     commit de um terceiro ramo junto da ponta nomeada ⇒ `faixa-fora-do-marcador`
 *
 * Mesma montagem do conducao-consertos-git.test.mjs: origin bare, árvore da condutora no ramo do
 * ciclo, clone da filha; hooks desligados (core.hooksPath=/dev/null).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { lerMarcas, ultimaAutorizacao } from "../marcas.mjs";
import { lerConsentimentos } from "../consentimento.mjs";
import { passadaAnterior } from "../git-conducao.mjs";
import { rodar } from "./in-process.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(AQUI, "..", "conducao.mjs");
const CICLO = "TESTE-1-conducao";
const CAMINHO = `.agents/ciclo/teste/${CICLO}/canonico.md`;

function task(id, { steps = "faz" } = {}) {
  return [
    `#### ${id} — tarefa ${id}`,
    "",
    `- **Objetivo:** tarefa ${id}`,
    "- **satisfies:** [AC-TESTE1-1]",
    "- **Inputs:** `README.md`",
    `- **Outputs:** \`src/${id.toLowerCase()}.mjs\` (create)`,
    "- **Estação:** servidor",
    "- **Independente:** sim",
    `- **Steps:** ${steps}`,
    `- **Verificação:** \`echo verificacao-${id}\`.`,
    "- **Esperado:** exit 0.",
    "- **Falha-se:** exit 1.",
    `- **Commit:** \`${CICLO}-F1/${id} — tarefa ${id}\``,
    "",
  ].join("\n");
}

function canonico(tasks) {
  return [
    "---",
    `cycle: ${CICLO}`,
    "opened: 2026-12-11",
    "---",
    "",
    "## 1. Goal",
    "",
    "### 1.5 Modo de Execução",
    "",
    "**Largura do ciclo:** 3",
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

const gitEm = (dir) => (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function configurar(g) {
  for (const [k, v] of [["core.hooksPath", "/dev/null"], ["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"]])
    g("config", k, v);
}

function escreverEm(dir, arquivos) {
  for (const [p, conteudo] of Object.entries(arquivos)) {
    mkdirSync(path.join(dir, path.dirname(p)), { recursive: true });
    writeFileSync(path.join(dir, p), conteudo);
  }
}

/**
 * O ramo do ciclo e, no origin, um ramo de outro ciclo (`alheio`) com marcas da condução dele:
 * `F2 autorizada`, `T2 conferida` e um consentimento da F1. `steps(ponta)` dá os Steps da T1 do
 * plano, que a condutora commita antes de autorizar.
 */
function ambiente(t, { steps }) {
  const raiz = pastaTemporaria("trazer-ponta-alheia-");
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const origin = path.join(raiz, "origin.git");
  execFileSync("git", ["init", "-q", "--bare", origin]);
  const condutora = path.join(raiz, "condutora");
  mkdirSync(condutora);
  const g = gitEm(condutora);
  g("init", "-q", "-b", "ciclo-teste");
  configurar(g);
  g("remote", "add", "origin", origin);
  escreverEm(condutora, { "README.md": "fixture\n", [CAMINHO]: canonico([task("T1"), task("T2")]) });
  g("add", "-A");
  g("commit", "-q", "-m", "plano");
  g("commit", "-q", "--allow-empty", "-m", "Conducao: ciclo niveis 2", "-m", "Conducao-Niveis: 2");
  g("push", "-q", "origin", "ciclo-teste", "ciclo-teste:main");
  const filha = path.join(raiz, "filha");
  execFileSync("git", ["clone", "-q", origin, filha]);
  const f = gitEm(filha);
  configurar(f);

  // O ramo do outro ciclo, nascido do main, com marcas da condução dele.
  const novoRamo = (nome, arquivo) => {
    f("checkout", "-q", "-b", nome, "origin/main");
    escreverEm(filha, { [arquivo]: `${nome}\n` });
    f("add", "-A");
    f("commit", "-q", "-m", `OUTRO-1-F1/T1 — trabalho do ${nome}`);
    f("commit", "-q", "--allow-empty", "-m", "Conducao: F1 consentimento teste-que-acompanha-o-codigo", "-m", "Conducao-Caso: teste-que-acompanha-o-codigo");
    f("commit", "-q", "--allow-empty", "-m", "Conducao: T2 conferida");
    f("commit", "-q", "--allow-empty", "-m", "Conducao: T1 tentativa 1 rodada", "-m", "Conducao-Rodada: maquina");
    f("commit", "-q", "--allow-empty", "-m", "Conducao: F2 autorizada", "-m", `Conducao-Plano: ${"e".repeat(40)}`);
    f("push", "-q", "origin", nome);
    return f("rev-parse", "HEAD");
  };
  const alheia = novoRamo("alheio", "alheio.txt");

  // A condutora commita o plano que nomeia a ponta, e só então autoriza.
  escreverEm(condutora, { [CAMINHO]: canonico([task("T1", { steps: steps(alheia) }), task("T2")]) });
  g("add", "-A");
  g("commit", "-q", "-m", "plano nomeia a ponta");
  g("push", "-q", "origin", "ciclo-teste");

  const cli = (...args) => {
    const r = rodar([...args, "--repo", condutora, "--ciclo", CICLO], {
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    const linhas = r.stdout.split("\n").filter(Boolean);
    return { status: r.status, stderr: r.stderr, saida: linhas.length === 1 ? JSON.parse(linhas[0]) : null, linhas };
  };
  const ok = (...args) => {
    const r = cli(...args);
    assert.equal(r.status, 0, `${args.join(" ")} → ${r.status}\n${r.stderr}\n${r.linhas.join("\n")}`);
    return r.saida;
  };
  const perguntaCom = (rodador) => (motivo, ...args) => {
    const r = rodador(...args);
    assert.equal(r.status, 1, `${args.join(" ")} deveria perguntar\n${r.stderr}\n${r.linhas.join("\n")}`);
    assert.equal(r.saida?.acao, "perguntar", r.linhas.join("\n"));
    assert.equal(r.saida.motivo, motivo, r.linhas.join("\n"));
    return r.saida;
  };
  ok("autorizar-ciclo", "F1", "--sim", "sim, pode tocar a F1", "--pergunta", "p-00000000000000a1");
  ok("abrir", "T1", "--tentativa", "1", "--nonce", "nonceT11", "--modo-maestra", "auto");

  // A filha parte do marcador, faz a task e mescla a ponta alheia (e o que mais o teste pedir).
  const filhaTrabalha = (...mesclar) => {
    f("fetch", "-q", "origin", `+refs/conducao/${CICLO}/T1/1:refs/remotes/tentativa`);
    f("checkout", "-q", "--detach", "refs/remotes/tentativa");
    escreverEm(filha, { "src/t1.mjs": "1\n" });
    f("add", "-A");
    f("commit", "-q", "-m", `${CICLO}-F1/T1 — trabalho`);
    for (const m of mesclar) f("merge", "-q", "--no-ff", "--no-edit", m);
    f("push", "-q", "origin", `HEAD:refs/conducao/${CICLO}/T1/1`);
    return f("rev-parse", "HEAD");
  };
  const cliPorProcesso = (...args) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args, "--repo", condutora, "--ciclo", CICLO], { encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
    return { status: r.status, stderr: r.stderr, linhas: r.stdout.split("\n").filter(Boolean), saida: JSON.parse(r.stdout) };
  };
  const pergunta = perguntaCom(cli);
  return { condutora, g, f, cli, ok, pergunta, perguntaPorProcesso: perguntaCom(cliPorProcesso), alheia, novoRamo, filhaTrabalha };
}

const nomeia = (ponta) => `\`git merge ${ponta.slice(0, 8)}\` (a ponta liberada do outro ramo)`;

test("D48a: com a ponta nomeada no plano, trazida por fast-forward; as marcas da ponta não contam", (t) => {
  const a = ambiente(t, { steps: nomeia });
  const ponta = a.filhaTrabalha(a.alheia);
  // O plano basta: sem --aprovado, sem pergunta.
  const s = a.ok("trazer", "T1", "--tentativa", "1", "--sessao", "s1");
  assert.equal(s.acao, "trazida");
  assert.equal(s.modo, "fast-forward");
  // O que só veio da ponta alheia não entra no relato de fora dos Outputs.
  assert.ok(!s.foraDosOutputs.includes("alheio.txt"), JSON.stringify(s.foraDosOutputs));
  // A marca da ponta alheia fica logo acima da ponta da tentativa.
  assert.equal(a.g("rev-parse", "HEAD^"), ponta);
  assert.equal(a.g("log", "-1", "--format=%s"), "Conducao: T1 tentativa 1 ponta alheia");
  assert.match(a.g("log", "-1", "--format=%b"), /nomeada no plano da task \(tentativa [0-9a-f]{8}\)/);
  assert.equal(a.g("log", "-1", "--format=%(trailers:key=Conducao-Ponta-Alheia,valueonly)").trim(), a.alheia);
  // A leitura do ciclo não vê a F2 autorizada, a T2 conferida nem o consentimento do outro ramo.
  const marcas = lerMarcas(a.condutora, "HEAD", CICLO);
  assert.equal(ultimaAutorizacao(marcas).fase, "F1");
  assert.equal(marcas.filter((m) => m.tipo === "conferida").length, 0);
  assert.ok(marcas.some((m) => m.tipo === "alheia" && m.ponta === a.alheia));
  // O que a ponta tem em comum com o ciclo (ancestral do marcador) segue lido: a marca de níveis
  // nasceu antes do ramo alheio, e um `^<ponta>` cru a apagaria.
  assert.ok(marcas.some((m) => m.tipo === "niveis"), JSON.stringify(marcas.map((m) => m.tipo)));
  assert.equal(lerConsentimentos(a.condutora, { ciclo: CICLO }).filter((c) => c.caso === "teste-que-acompanha-o-codigo").length, 0);
  // Os leitores de uma marca só (a passada de máquina da tentativa anterior) também não a veem.
  assert.equal(passadaAnterior(a.condutora, "T1", 2, CICLO), null);
  // Contraprova: sem a exclusão, o histórico traz as marcas do outro ramo.
  assert.equal(ultimaAutorizacao(lerMarcas(a.condutora, a.alheia, CICLO)).fase, "F2");
});

test("D48a contraprova: ponta não nomeada no plano segue recusada, mesmo com --aprovado", (t) => {
  const a = ambiente(t, { steps: () => "faz, sem ponta de outro ramo" });
  const ponta = a.filhaTrabalha(a.alheia);
  // O caso que abre o processo de verdade: confere o código de saída que o shell vê.
  a.perguntaPorProcesso("faixa-fora-do-marcador", "trazer", "T1", "--tentativa", "1", "--aprovado", ponta);
});

test("D48a contraprova: commit de um terceiro ramo junto da ponta nomeada segue recusado", (t) => {
  const a = ambiente(t, { steps: nomeia });
  const terceiro = a.novoRamo("terceiro", "terceiro.txt");
  const ponta = a.filhaTrabalha(a.alheia, terceiro);
  const p = a.pergunta("faixa-fora-do-marcador", "trazer", "T1", "--tentativa", "1", "--aprovado", ponta);
  assert.ok(p.fora.includes(terceiro), JSON.stringify(p.fora));
});

test("D48a contraprova: token citado que resolve por nome de ref (tag), e não pelo sha, não vale", (t) => {
  const a = ambiente(t, { steps: () => "`git merge abcdef1` (a ponta liberada do outro ramo)" });
  const terceiro = a.novoRamo("terceiro", "terceiro.txt");
  a.g("fetch", "-q", "origin", "terceiro");
  a.g("tag", "abcdef1", terceiro);
  const ponta = a.filhaTrabalha(terceiro);
  a.pergunta("faixa-fora-do-marcador", "trazer", "T1", "--tentativa", "1", "--aprovado", ponta);
});
