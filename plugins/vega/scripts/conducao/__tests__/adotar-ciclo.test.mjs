/**
 * adotar-ciclo.test.mjs — hotfix vega-adota-ciclo-manual (D91a do NEXS-32, 18/12/2026).
 *
 * O laço sabe o que já foi feito só pelas marcas `Conducao:` que ele mesmo grava. Um ciclo tocado
 * à mão (o NEXS-32, executado fora do laço até a T16) não tinha marca nenhuma, e a maestra criava
 * a condutora da F0: a condução recomeçaria pela T1. O verbo `adotar-ciclo` lê os commits das
 * tasks no subject delas, pergunta ao operador a lista, e só com o sim grava a autorização (o sim
 * do ciclo que já valia) e a conferência de cada task adotada. Depois, `maestra` e `proximo`
 * apontam para a primeira task sem conferência.
 *
 * Repos git temporários com hooks desligados (core.hooksPath=/dev/null), sem declaração `.vega`
 * (projeto sem leitor de posse: sem cerca), o verbo chamado como CLI.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { auditar, maestra, proximo } from "../conducao.mjs";
import { adotarCiclo, conferirListaDeAdocao, lerListaDeAdocao, ordemDoPlano, propostaDeAdocao } from "../git-conducao.mjs";
import { lerMarcas } from "../marcas.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(AQUI, "..", "conducao.mjs");
const CICLO = "TESTE-1-conducao";
const RAMO = `ciclo-${CICLO}`;
const CAMINHO = `.agents/ciclo/teste/${CICLO}/canonico.md`;

function task(id, fase, extra = []) {
  return [
    `#### ${id} — tarefa ${id}`,
    "",
    `- **Objetivo:** tarefa ${id}`,
    "- **satisfies:** [AC-TESTE1-1]",
    "- **Inputs:** `README.md`",
    `- **Outputs:** \`src/${id.toLowerCase()}.mjs\` (create)`,
    "- **Estação:** servidor",
    "- **Independente:** sim",
    ...extra,
    "- **Steps:** faz",
    `- **Verificação:** \`echo verificacao-${id}\`.`,
    "- **Esperado:** exit 0.",
    "- **Falha-se:** exit 1.",
    `- **Commit:** \`${CICLO}-${fase}/${id} — tarefa ${id}\``,
    "",
  ].join("\n");
}

const CANONICO = [
  "---",
  `cycle: ${CICLO}`,
  "opened: 2026-10-15",
  "---",
  "",
  "## 1. Goal",
  "",
  "## 3. Tasks",
  "",
  "### F1 — fase um (**Modelo:** sonnet)",
  "",
  task("T1", "F1"),
  task("T2", "F1"),
  "### F2 — fase dois (**Modelo:** sonnet)",
  "",
  task("T3", "F2"),
  task("T4", "F2"),
  "## 4. Pronto",
  "",
].join("\n");

/** Ramo do ciclo com o plano e as tasks feitas à mão: T1 (dois commits), T2 e T3, sem marca. */
function cicloAMao(t, { tasks = ["T1", "T1", "T2", "T3"] } = {}) {
  const dir = pastaTemporaria("adotar-ciclo-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const g = (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  g("init", "-q", "-b", RAMO);
  g("config", "core.hooksPath", "/dev/null");
  g("config", "user.name", "teste");
  g("config", "user.email", "teste@example.invalid");
  g("config", "commit.gpgsign", "false");
  mkdirSync(path.join(dir, path.dirname(CAMINHO)), { recursive: true });
  writeFileSync(path.join(dir, CAMINHO), CANONICO);
  writeFileSync(path.join(dir, "README.md"), "fixture\n");
  g("add", "-A");
  g("commit", "-q", "-m", "plano");
  const fase = { T1: "F1", T2: "F1", T3: "F2", T4: "F2" };
  const ultimo = {};
  tasks.forEach((id, i) => {
    mkdirSync(path.join(dir, "src"), { recursive: true });
    writeFileSync(path.join(dir, "src", `${id.toLowerCase()}.mjs`), `export const v = ${i};\n`);
    g("add", "-A");
    g("commit", "-q", "-m", `${CICLO}-${fase[id]}/${id} — passo ${i} da ${id}`);
    ultimo[id] = g("rev-parse", "HEAD");
  });
  // A cópia da condução sobe ao origin (`comCopia`): um bare local, com o ramo já empurrado.
  const origin = pastaTemporaria("adotar-ciclo-origin-");
  t.after(() => rmSync(origin, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", "--bare", origin]);
  g("remote", "add", "origin", origin);
  g("push", "-q", "origin", RAMO);
  return { dir, g, ultimo, lista: (ids) => ids.map((id) => `${id}=${ultimo[id].slice(0, 8)}`).join(",") };
}

function cli(dir, ...args) {
  const r = spawnSync(process.execPath, [SCRIPT, "adotar-ciclo", ...args, "--repo", dir, "--ciclo", CICLO], { encoding: "utf8" });
  const linhas = r.stdout.split("\n").filter(Boolean);
  return { status: r.status, stderr: r.stderr, saida: linhas.length === 1 ? JSON.parse(linhas[0]) : null };
}

const PLANO = {
  fases: [
    { id: "F1", tasks: ["T1", "T2"] },
    { id: "F2", tasks: ["T3", "T4"] },
  ],
  porId: new Map(
    ["T1:F1", "T2:F1", "T3:F2", "T4:F2"].map((x) => {
      const [id, fase] = x.split(":");
      return [id, { id, fase, marcas: [], rodadas: false, commit: null }];
    }),
  ),
};
const sub = (id, fase, n) => `${CICLO}-${fase}/${id} — passo ${n}`;

test("a proposta segue o plano enquanto cada task tem commit, com o sha do último commit dela", () => {
  // do mais novo ao mais velho, como o git log
  const commits = [
    { sha: "e".repeat(40), subject: sub("T4", "F2", 5) },
    { sha: "c".repeat(40), subject: sub("T2", "F1", 3) },
    { sha: "b".repeat(40), subject: sub("T1", "F1", 2) },
    { sha: "a".repeat(40), subject: sub("T1", "F1", 1) },
  ];
  const p = propostaDeAdocao({ plano: PLANO, ciclo: CICLO, commits });
  assert.deepEqual(p.tasks.map((t) => [t.task, t.sha[0], t.commits]), [["T1", "b", 2], ["T2", "c", 1]]);
  assert.deepEqual(p.parada, { task: "T3", fase: "F2", porque: "sem-commit" });
  assert.deepEqual(p.depois, ["T4"], "T4 tem commit, mas a adoção não pula a T3");
});

test("task de conferência do operador ou de rodadas para a proposta", () => {
  const plano = { ...PLANO, porId: new Map([...PLANO.porId].map(([id, t]) => [id, id === "T2" ? { ...t, rodadas: true } : t])) };
  const commits = [
    { sha: "c".repeat(40), subject: sub("T2", "F1", 2) },
    { sha: "a".repeat(40), subject: sub("T1", "F1", 1) },
  ];
  const p = propostaDeAdocao({ plano, ciclo: CICLO, commits });
  assert.deepEqual(p.tasks.map((t) => t.task), ["T1"]);
  assert.equal(p.parada.porque, "conferencia-do-operador");
});

test("a lista do operador se lê T<k>=<sha> e recusa forma torta e task repetida", () => {
  assert.deepEqual(lerListaDeAdocao("T1=abcdef12,T2=1234567"), [{ task: "T1", sha: "abcdef12" }, { task: "T2", sha: "1234567" }]);
  assert.throws(() => lerListaDeAdocao("T1:abc"), { codigo: "uso" });
  assert.throws(() => lerListaDeAdocao(""), { codigo: "uso" });
  assert.throws(() => lerListaDeAdocao("T1=abcdef12,T1=abcdef12"), { codigo: "adotar-task-repetida" });
});

test("a conferência da lista recusa ordem trocada, task pulada, sha que não é o último e lista sem task a conduzir", () => {
  const ordem = ordemDoPlano(PLANO);
  const proposta = {
    tasks: [
      { task: "T1", fase: "F1", sha: "b".repeat(40), subject: "s1" },
      { task: "T2", fase: "F1", sha: "c".repeat(40), subject: "s2" },
    ],
    parada: { task: "T3", fase: "F2", porque: "sem-commit" },
    depois: [],
  };
  const resolver = (s) => ({ bbbbbbbb: "b".repeat(40), cccccccc: "c".repeat(40), aaaaaaaa: "a".repeat(40) })[s] ?? null;
  const ok = conferirListaDeAdocao({ lista: lerListaDeAdocao("T1=bbbbbbbb,T2=cccccccc"), proposta, ordem, resolver });
  assert.deepEqual([ok.proxima, ok.fase, ok.adotadas.length], ["T3", "F2", 2]);
  const parcial = conferirListaDeAdocao({ lista: lerListaDeAdocao("T1=bbbbbbbb"), proposta, ordem, resolver });
  assert.deepEqual([parcial.proxima, parcial.fase], ["T2", "F1"], "o operador pode adotar só o começo");
  const recusa = (lista, codigo) => assert.throws(() => conferirListaDeAdocao({ lista: lerListaDeAdocao(lista), proposta, ordem, resolver }), { codigo });
  recusa("T2=cccccccc", "adotar-fora-de-ordem");
  recusa("T1=bbbbbbbb,T3=cccccccc", "adotar-fora-de-ordem");
  recusa("T1=aaaaaaaa", "adotar-sha-nao-e-o-ultimo");
  recusa("T1=bbbbbbbb,T2=cccccccc,T3=cccccccc", "adotar-task-sem-commit");
  recusa("T1=bbbbbbbb,T2=cccccccc,T3=cccccccc,T4=cccccccc", "adotar-sem-task-a-conduzir");
});


// ── o sim registrado (a mesma régua do autorizar-ciclo) ─────────────────────

const PERGUNTA = "p-00000000000000a1";
const MAESTRA = "session_maestra01";
const simDe = (ultima, proxima) => `adotar T1–${ultima} como feitas à mão e retomar o laço na ${proxima}`;

/**
 * As peças do consentimento com um registro de perguntas de teste: a pergunta `PERGUNTA` aberta
 * neste ciclo com ponteiro `autorizar-ciclo:<fase>`, um item, a opção "a" com `sim`, respondida
 * com `escolha` por `origem` (a resposta na sessão da maestra, conferida, por padrão).
 */
function pecasDeTeste({ fase = "F2", sim, escolha = "a", origem = "digitado-no-hub-conferido", ciclo = CICLO } = {}) {
  const abertura = {
    pergunta_id: PERGUNTA,
    ciclo,
    ponteiro: `autorizar-ciclo:${fase}`,
    carimbo: "2026-12-18T10:00:00.000Z",
    itens: [{ numero: 1, opcoes: [{ letra: "a", texto: sim }, { letra: "b", texto: "não adotar agora: dizer a lista certa em texto livre" }] }],
  };
  return {
    phi: () => ({ recusar: false }),
    falha: null,
    perguntas: {
      perguntaDoAutorizar: () => ({ origem, abertura, escolhas: [{ numero: 1, letra: escolha }] }),
      origemEfetiva: () => ({ origem, recibo: `${MAESTRA} evento-1` }),
    },
  };
}

function adotar(r, ids, { sim = simDe(ids.at(-1), `T${ids.length + 1}`), pecas = pecasDeTeste({ sim }), pergunta = PERGUNTA, maestra: m = MAESTRA } = {}) {
  return adotarCiclo({ repo: r.dir, ciclo: CICLO, tasks: r.lista(ids), sim, pergunta, maestra: m, pecas });
}

test("sem --tasks o verbo só pergunta: a lista com título e sha, a opção que adota e o comando; nada grava", (t) => {
  const r = cicloAMao(t);
  const antes = r.g("rev-parse", "HEAD");
  const { status, saida } = cli(r.dir);
  assert.equal(status, 1, "pergunta de verbo de git sai 1");
  assert.equal(saida.acao, "perguntar");
  assert.equal(saida.motivo, "adotar-ciclo");
  assert.deepEqual(saida.tasks.map((x) => [x.task, x.sha, x.titulo]), [["T1", r.ultimo.T1, "tarefa T1"], ["T2", r.ultimo.T2, "tarefa T2"], ["T3", r.ultimo.T3, "tarefa T3"]]);
  assert.deepEqual([saida.proxima, saida.fase], ["T4", "F2"]);
  assert.equal(saida.ponteiro, "autorizar-ciclo:F2", "a pergunta registrada é a do sim do ciclo da fase da próxima task");
  assert.deepEqual(saida.opcoes.map((o) => [o.letra, o.texto]).slice(0, 1), [["a", simDe("T3", "T4")]]);
  assert.equal(saida.comando, `adotar-ciclo --tasks ${r.lista(["T1", "T2", "T3"])} --sim ${JSON.stringify(simDe("T3", "T4"))} --pergunta <p-…> --maestra <id da maestra>`);
  assert.equal(r.g("rev-parse", "HEAD"), antes);
});

test("com o plano inteiro com commit, a última task fica para o laço e o texto da opção diz isso", (t) => {
  const r = cicloAMao(t, { tasks: ["T1", "T2", "T3", "T4"] });
  const { saida } = cli(r.dir);
  assert.deepEqual(saida.tasks.map((x) => x.task), ["T1", "T2", "T3"]);
  assert.equal(saida.proxima, "T4");
  assert.equal(saida.opcoes[0].texto, simDe("T3", "T4"), "a faixa da opção é a do comando, nunca a T4");
  assert.ok(saida.avisoOperador.some((a) => a.startsWith("T4 também tem commit")));
});

test("--ensaio confere a lista e mostra o texto da opção e o que a maestra leria, sem gravar", (t) => {
  const r = cicloAMao(t);
  const antes = r.g("rev-parse", "HEAD");
  const { status, saida } = cli(r.dir, "--tasks", r.lista(["T1", "T2"]), "--ensaio");
  assert.equal(status, 0);
  assert.equal(saida.acao, "ensaio");
  assert.deepEqual([saida.fase, saida.proxima, saida.sim], ["F2", "T3", simDe("T2", "T3")]);
  assert.deepEqual(saida.grava, ["Conducao: ciclo niveis 3", "Conducao: T1 conferida", "Conducao: T2 conferida", "Conducao: F2 autorizada"]);
  assert.deepEqual([saida.maestra.fase, saida.maestra.situacao], ["F2", "fase-aberta"]);
  assert.equal(r.g("rev-parse", "HEAD"), antes, "ensaio não grava");
  assert.equal(lerMarcas(r.dir, "HEAD", CICLO).length, 0);
});

test("tocado à mão até o meio de uma fase: o proximo pergunta a adoção e a maestra cria a condutora dessa fase", (t) => {
  const r = cicloAMao(t);
  const p = proximo({ repo: r.dir, ciclo: CICLO, entrada: {} });
  assert.equal(p.motivo, "adotar-ciclo", "o sim da F2 sugerida deixaria a T3, já feita, para o laço abrir de novo");
  assert.equal(p.proxima, "T4");
  const m = maestra({ repo: r.dir, ciclo: CICLO, sessao: "s-teste", linhagem: "0/8", contexto: "1000/500000", lerContextoLocal: () => null });
  assert.equal(m.acao, "criar-condutora");
  assert.equal(m.fase ?? m.criar?.fase, "F2", "nunca a F1: a condução recomeçaria pela T1");
  assert.match(m.texto ?? m.criar?.texto ?? "", /adotar-ciclo --repo <árvore> --ciclo TESTE-1-conducao → o ciclo andou fora do laço \(T1–T3 com commit/);
});

test("tocado à mão até a fronteira de uma fase: segue o caminho antigo, com a maestra já na fase certa", (t) => {
  const r = cicloAMao(t, { tasks: ["T1", "T2"] });
  const p = proximo({ repo: r.dir, ciclo: CICLO, entrada: {} });
  assert.deepEqual([p.motivo, p.fase, p.sugestao], ["autorizar-ciclo", "F2", true], "o sim da F2 deixa a F1 fora da condução");
  const m = maestra({ repo: r.dir, ciclo: CICLO, sessao: "s-teste", linhagem: "0/8", contexto: "1000/500000", lerContextoLocal: () => null });
  assert.equal(m.fase ?? m.criar?.fase, "F2", "a maestra lia sem-marca e criava a condutora da F1");
  assert.doesNotMatch(m.texto ?? m.criar?.texto ?? "", /adotar-ciclo/);
  assert.match(m.texto ?? m.criar?.texto ?? "", /perguntar autorizar-ciclo F2/);
});

test("com a pergunta registrada, grava as conferências e por último o sim do ciclo; proximo e maestra seguem na primeira task sem conferência", (t) => {
  const r = cicloAMao(t);
  const saida = adotar(r, ["T1", "T2"]);
  assert.equal(saida.acao, "adotado", JSON.stringify(saida));
  const marcas = lerMarcas(r.dir, "HEAD", CICLO);
  assert.deepEqual(marcas.map((m) => m.tipo), ["niveis", "conferida", "conferida", "autorizada"]);
  const aut = marcas[3];
  assert.deepEqual([aut.fase, aut.ciclo], ["F2", true], "o sim do ciclo, na fase da próxima task");
  const corpo = r.g("log", "-1", "--format=%B", aut.sha);
  assert.equal(corpo.split("\n")[2], simDe("T2", "T3"));
  assert.match(corpo, new RegExp(`Conducao-Pergunta: ${PERGUNTA}`), "a herança relê a pergunta pela marca");
  assert.deepEqual(marcas.slice(1, 3).map((m) => [m.task, m.trailers["Conducao-Adotada"], m.trailers["Conducao-Verificacao"]]), [
    ["T1", r.ultimo.T1, "adotada"],
    ["T2", r.ultimo.T2, "adotada"],
  ]);

  const p = proximo({ repo: r.dir, ciclo: CICLO, entrada: { agora: "2026-12-18T12:00:00Z", filhas: [], tetoPonte: 4 } });
  assert.equal(p.acao, "abrir", JSON.stringify(p));
  assert.ok(JSON.stringify(p).includes('"T3"'), "a próxima é a T3, a primeira sem conferência");
  assert.ok(!JSON.stringify(p.tarefas ?? p).includes('"task":"T1"'));

  const m = maestra({ repo: r.dir, ciclo: CICLO, sessao: "s-teste", linhagem: "0/8", contexto: "1000/500000", lerContextoLocal: () => null });
  assert.equal(m.fase ?? m.criar?.fase, "F2");
  assert.doesNotMatch(m.texto ?? m.criar?.texto ?? "", /adotar-ciclo/, "adotado, o texto volta ao laço comum");
});

test("a task adotada da fase autorizada passa no auditar sem os trailers da filha; a marca forjada não", (t) => {
  const r = cicloAMao(t);
  // Adota T1–T3: a F2 fica autorizada com a T3 adotada dentro dela.
  adotar(r, ["T1", "T2", "T3"]);
  const a = auditar({ repo: r.dir, ciclo: CICLO, ref: "HEAD" });
  assert.deepEqual(a.conduzidas, ["F2"]);
  assert.deepEqual(a.violacoes, [{ task: "T4", fase: "F2", regra: "sem-conferencia" }]);
  // Uma conferência da T4 com o trailer da adoção apontando um commit de outra task: sem prova.
  r.g("commit", "-q", "--allow-empty", "-m", "Conducao: T4 conferida", "-m", `Conducao-Task: T4\nConducao-Adotada: ${r.ultimo.T3}\nConducao-Verificacao: adotada\nConducao-Publicacao: adotada`);
  const b = auditar({ repo: r.dir, ciclo: CICLO, ref: "HEAD" });
  assert.ok(b.violacoes.some((v) => v.task === "T4" && v.regra === "adotada-sem-prova"), JSON.stringify(b.violacoes));
});

test("no meio do laço, a conferência com o trailer da adoção não vale como adotada, mesmo apontando o commit certo", (t) => {
  const r = cicloAMao(t);
  adotar(r, ["T1", "T2"]);
  // A T3 tem commit de verdade; a marca escrita à mão depois da autorização não é adoção.
  r.g("commit", "-q", "--allow-empty", "-m", "Conducao: T3 conferida", "-m", `Conducao-Task: T3\nConducao-Adotada: ${r.ultimo.T3}\nConducao-Verificacao: adotada\nConducao-Publicacao: adotada`);
  const a = auditar({ repo: r.dir, ciclo: CICLO, ref: "HEAD" });
  assert.ok(a.violacoes.some((v) => v.task === "T3" && v.regra === "adotada-sem-prova"), JSON.stringify(a.violacoes));
});

test("o sim sem prova não grava nada: texto livre, sem pergunta, outra letra, resposta do agente, sem a maestra", (t) => {
  const r = cicloAMao(t);
  const sim = simDe("T2", "T3");
  const recusa = (codigo, opcoes) => assert.throws(() => adotar(r, ["T1", "T2"], opcoes), { codigo });
  recusa("sim-de-outra-lista", { sim: "ok", pecas: pecasDeTeste({ sim: "ok" }) });
  recusa("pergunta-ausente", { pergunta: null });
  recusa("resposta-nao-autoriza", { pecas: pecasDeTeste({ sim, escolha: "b" }) });
  recusa("origem-sem-prova", { pecas: pecasDeTeste({ sim, origem: "agente" }) });
  recusa("pergunta-de-outra-fase", { pecas: pecasDeTeste({ sim, fase: "F1" }) });
  recusa("maestra-ausente", { maestra: null });
  assert.equal(lerMarcas(r.dir, "HEAD", CICLO).length, 0, "nenhuma recusa deixa marca");
  // Pela CLI, sem --pergunta: a mesma recusa.
  const sem = cli(r.dir, "--tasks", r.lista(["T1", "T2"]), "--sim", sim);
  assert.notEqual(sem.status, 0);
  assert.match(sem.stderr + JSON.stringify(sem.saida ?? {}), /pergunta-ausente/);
});

test("adoção interrompida antes da autorização retoma; adotada inteira, recusa adotar de novo", (t) => {
  const r = cicloAMao(t);
  const parcial = (sha) =>
    r.g("commit", "-q", "--allow-empty", "-m", "Conducao: T1 conferida", "-m", `Conducao-Task: T1\nConducao-Adotada: ${sha}\nConducao-Verificacao: adotada\nConducao-Publicacao: adotada`);
  // A T1 já adotada: a escrita parou antes da T2 e da autorização.
  parcial(r.ultimo.T1);
  assert.equal(proximo({ repo: r.dir, ciclo: CICLO, entrada: {} }).motivo, "adotar-ciclo", "a adoção pela metade segue pedindo a adoção");
  const saida = adotar(r, ["T1", "T2"]);
  assert.equal(saida.acao, "adotado", JSON.stringify(saida));
  assert.deepEqual(saida.retomadas, ["T1"]);
  assert.deepEqual(saida.conferidas.map((c) => c.task), ["T2"], "a T1 já adotada não se grava de novo");
  assert.throws(() => adotar(r, ["T1", "T2"]), { codigo: "adotar-ciclo-ja-conduzido" });
});

test("commit novo na task já adotada não trava a retomada: ela vale pelo sha da marca", (t) => {
  const r = cicloAMao(t);
  r.g("commit", "-q", "--allow-empty", "-m", "Conducao: T1 conferida", "-m", `Conducao-Task: T1\nConducao-Adotada: ${r.ultimo.T1}\nConducao-Verificacao: adotada\nConducao-Publicacao: adotada`);
  // Depois da marca, alguém commita de novo na T1: o último commit dela deixa de ser o da marca.
  r.g("commit", "-q", "--allow-empty", "-m", `${CICLO}-F1/T1 — ajuste depois da adoção`);
  const saida = adotar(r, ["T1", "T2"]);
  assert.equal(saida.acao, "adotado", JSON.stringify(saida));
  assert.deepEqual(saida.retomadas, ["T1"]);
});

test("a retomada recusa a conferência adotada que não bate com a lista", (t) => {
  const r = cicloAMao(t);
  r.g("commit", "-q", "--allow-empty", "-m", "Conducao: T1 conferida", "-m", `Conducao-Task: T1\nConducao-Adotada: ${r.ultimo.T2}\nConducao-Verificacao: adotada\nConducao-Publicacao: adotada`);
  assert.throws(() => adotar(r, ["T1", "T2"]), { codigo: "adotar-retomada-diverge" });
});
