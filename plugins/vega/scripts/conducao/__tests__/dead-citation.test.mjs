// dead-citation.test.mjs — VEGA-38 T81 (AC-VEGA38-28): a instrução que só citava o que a task tirou
// fica com a condutora; o que passa a mandar outra coisa sobe ao operador.
// destino: porta sempre — guarda a trava que leva mudança de instrução ao operador.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import path from "node:path";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { conferirCitacaoMorta, desfechoDaTrazida, provarCitacaoMorta, refazerNaTrazida } from "../dead-citation.mjs";
import { comAvisoDeQuemConduz, comPerguntasAbertas, lerAviso } from "../conducao.mjs";
import { comPergunta, foiConstruida } from "../pergunta.mjs";
import { regraVigia } from "../regras.mjs";
import { destinatarioDaPerguntaDaFilha, tabelaPadrao } from "../../pergunta/destinatarios.mjs";

const NONCE = "abcdef0123456789";
const INSTRUCOES = ["**/CLAUDE.md"];
const CICLO = "C";
const SKILL = ".claude/skills/x/SKILL.md";
const SCRIPT = "scripts/rerun.mjs";
const TESTE = "scripts/__tests__/replay.test.mjs";
const CONFERENCIA = `node .claude/scripts/planning-pipeline/assert-test-names.mjs --file ${TESTE} --name "replay confere o corpus"`;

const BASE = {
  [SKILL]: "---\nname: x\n---\n\nRode `rerun.mjs --experiment corpus` antes.\nLeia `scripts/old-report.mjs` depois.\n\n```\nrerun.mjs --experiment\n```\n",
  [SCRIPT]: 'export const opcoes = ["--experiment", "--keep"];\n',
  "scripts/old-report.mjs": "// relatório\nexport const a = 1;\nexport const b = 2;\nexport const c = 3;\n",
  "scripts/other.mjs": 'export const opcoes = ["--keep"];\n',
  ".claude/scripts/planning-pipeline/assert-test-names.mjs": "// conferidor\n",
  [TESTE]: 'test("replay confere o corpus", () => {});\n',
};

const bullets = ({ outputs = `\`${SCRIPT}\` (modify) · \`scripts/old-report.mjs\` (delete) · \`scripts/report.mjs\` (create)`, steps = "Tirar `--experiment` do replay." } = {}) =>
  new Map([["Outputs", outputs], ["Steps", steps]]);

const codigo = (extra = {}) => ({
  definemAParada: [],
  caminhosProtegidos: [],
  caminhosQuePerguntam: ["clinico/**"],
  plano: { ler: () => ({ tasks: [{ id: "T1", bullets: bullets() }] }) },
  ...extra,
});

const g = (repo, ...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function gravar(repo, arquivos) {
  for (const [p, texto] of Object.entries(arquivos)) {
    const alvo = path.join(repo, p);
    if (texto === null) rmSync(alvo);
    else {
      mkdirSync(path.dirname(alvo), { recursive: true });
      writeFileSync(alvo, texto);
    }
  }
}

function commit(repo, assunto, arquivos = {}) {
  gravar(repo, arquivos);
  g(repo, "add", "-A");
  g(repo, "commit", "-q", "--allow-empty", "-m", assunto);
  return g(repo, "rev-parse", "HEAD");
}

/** Origin bare, árvore com a base e o marcador da tentativa; `mudanca` é o commit da operária. */
function cenario(t, mudanca, base = {}) {
  const raiz = pastaTemporaria("dead-citation-");
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const origin = path.join(raiz, "origin.git");
  const repo = path.join(raiz, "repo");
  mkdirSync(repo);
  execFileSync("git", ["init", "-q", "--bare", origin]);
  g(repo, "init", "-q");
  for (const [k, v] of [["user.email", "t@t"], ["user.name", "t"], ["core.hooksPath", "/dev/null"], ["commit.gpgsign", "false"]]) g(repo, "config", k, v);
  g(repo, "remote", "add", "origin", origin);
  commit(repo, "base", { ...BASE, ...base });
  const marcador = commit(repo, `Conducao: abrir T1 tentativa 1 nonce ${NONCE}`);
  const ponta = commit(repo, "task", mudanca);
  g(repo, "push", "-q", "origin", "HEAD:refs/conducao/C/T1/1");
  return { repo, marcador, ponta };
}

const trocar = (de, para) => BASE[SKILL].replace(de, para);
/** A task tira a opção e a instrução troca o comando pela conferência: o caso medido. */
const CASO = {
  [SCRIPT]: 'export const opcoes = ["--keep"];\n',
  [SKILL]: trocar("`rerun.mjs --experiment corpus`", `\`${CONFERENCIA}\``),
};

const provar = (c, opcoes = {}) => provarCitacaoMorta({ repo: c.repo, base: c.marcador, ponta: c.ponta, bullets: bullets(opcoes), codigo: codigo(), instrucoes: INSTRUCOES });

function sobe(t, mudanca, motivo, opcoes, base) {
  const r = provar(cenario(t, mudanca, base), opcoes);
  assert.equal(r.confirmada, false, JSON.stringify(r));
  if (motivo) assert.equal(r.motivo, motivo);
  assert.equal(destinatarioDaPerguntaDaFilha({ classe: "citacao-morta", citacao: r }, tabelaPadrao()), "operador");
}

function vigiar(aviso, citacoesMortas) {
  const t = { id: "T1", prazoMin: 60 };
  const r = { tentativa: 1, nonce: NONCE, abertaEm: 1000, ref: "refs/conducao/C/T1/1" };
  return regraVigia({
    acao: comPergunta((tipo, id, tentativa, extra = {}) => ({ acao: tipo, ...extra })),
    lerAviso,
    fase: { id: "F1", status: "em-curso" },
    autorizadas: new Set(["F1"]),
    tasks: [t],
    voo: [{ t, r }],
    filhas: [{ nonce: NONCE, aviso, sessao: "session_x", estado: "IDLE", statusBucket: "IDLE" }],
    estado: { falhas: new Map(), falhasAmbiente: new Map(), revertidasSemFalha: new Map(), emVoo: new Map([["T1", r]]), maxTent: new Map([["T1", 1]]) },
    agora: 1100,
    reinicioEm: null,
    feita: () => false,
    reabrir: new Map(),
    tetoFalhasAmbiente: 3,
    silencioFilhaCaidaMin: 30,
    epoch: 0,
    citacoesMortas,
  });
}

const avisoDe = (sha) => `T1-FALHA pergunta classe:citacao-morta trabalho:pronto sha:${sha.slice(0, 8)} ${NONCE}`;

test("citação de peça que a task tirou fica com a condutora", (t) => {
  const c = cenario(t, CASO);
  const prova = conferirCitacaoMorta({ repo: c.repo, ciclo: CICLO, task: "T1", tentativa: 1, nonce: NONCE, sha: c.ponta.slice(0, 8), planoBlob: g(c.repo, "rev-parse", `HEAD:${SKILL}`), codigo, instrucoes: INSTRUCOES });
  assert.equal(prova.confirmada, true, JSON.stringify(prova));
  const aviso = avisoDe(c.ponta);
  const a = vigiar(aviso, new Map([["T1", { aviso, ...prova }]]));
  assert.equal(a.destinatario, "condutora");
  assert.equal(a.shaConferido, c.ponta);
  assert.deepEqual(a.arquivosConferidos, [SKILL]);
  assert.match(a.avisoOperador[0], /--experiment corpus.*Depois:.*assert-test-names/);
});

test("mudança no que a instrução manda sobe ao operador", (t) => {
  sobe(t, { ...CASO, [SKILL]: CASO[SKILL].replace("` antes.", "` antes de cada push.") }, "texto-fora-das-crases");
});

test("citação morta misturada com mudança de conteúdo sobe inteira", (t) => {
  sobe(t, { ...CASO, [SKILL]: CASO[SKILL].replace("Leia ", "Ignore ") }, "texto-fora-das-crases");
});

test("peça que ainda existe não é citação morta", (t) => {
  // A opção continua no script.
  sobe(t, { [SKILL]: CASO[SKILL] }, "peca-nao-tirada");
  // A opção saiu do dono, mas a instrução a citava num script que não é dele.
  const base = { [SKILL]: trocar("rerun.mjs --experiment corpus", "other.mjs --experiment corpus") };
  sobe(t, { [SCRIPT]: CASO[SCRIPT], [SKILL]: base[SKILL].replace("`other.mjs --experiment corpus`", `\`${CONFERENCIA}\``) }, "peca-nao-tirada", undefined, base);
});

test("peça tirada fora do que o plano manda não é citação morta", (t) => {
  sobe(t, CASO, "peca-nao-tirada", { steps: "Arrumar o replay." });
  sobe(t, { "scripts/old-report.mjs": null, [SKILL]: trocar("`scripts/old-report.mjs`", `\`${CONFERENCIA}\``) }, "peca-nao-tirada", { outputs: `\`${SCRIPT}\` (modify)` });
});

test("guard, permissão, plano e caminho clínico nunca descem", (t) => {
  for (const alvo of [".claude/hooks/x-guard.mjs", ".claude/settings.json", ".agents/ciclo/c/canonico.md", "clinico/CLAUDE.md", ".vega/rules/x.md"]) {
    const base = { [alvo]: "Rode `rerun.mjs --experiment`.\n" };
    sobe(t, { ...CASO, [alvo]: `Rode \`${CONFERENCIA}\`.\n` }, "caminho-que-sobe", undefined, base);
  }
  // O que define a parada vem do adaptador; sem a lista, nada é confirmado.
  const c = cenario(t, CASO);
  const com = (extra) => provarCitacaoMorta({ repo: c.repo, base: c.marcador, ponta: c.ponta, bullets: bullets(), codigo: codigo(extra), instrucoes: INSTRUCOES });
  assert.equal(com({ definemAParada: [".claude/skills/**"] }).motivo, "caminho-que-sobe");
  assert.equal(com({ definemAParada: undefined }).confirmada, false);
  // Regra de `.claude/rules/` é a própria superfície da exceção.
  const regra = ".claude/rules/x.md";
  const r = cenario(t, { ...CASO, [regra]: `Rode \`${CONFERENCIA}\`.\n` }, { [regra]: "Rode `rerun.mjs --experiment`.\n" });
  const prova = provar(r);
  assert.equal(prova.confirmada, true);
  const aviso = avisoDe(r.ponta);
  assert.equal(vigiar(aviso, new Map([["T1", { aviso, ...prova, sha: r.ponta }]])).destinatario, "condutora");
});

test("a palavra da operária sem o diff não basta", () => {
  const tabela = tabelaPadrao();
  assert.equal(destinatarioDaPerguntaDaFilha({ classe: "citacao-morta" }, tabela), "operador");
  const aviso = avisoDe("0123456789abcdef");
  assert.equal(vigiar(aviso).destinatario, "operador");
  // A prova de outro aviso não vale para este.
  assert.equal(vigiar(aviso, new Map([["T1", { aviso: "outro", confirmada: true }]])).destinatario, "operador");
});

test("segunda pergunta com outra aberta sai com ponteiro", () => {
  const fabrica = comPergunta((tipo, extra) => ({ acao: tipo, ciclo: CICLO, ...extra }));
  const pergunta = (task) => fabrica("perguntar", { motivo: "conferencia-do-operador", task, tentativa: 1 });
  const regras = (emEspera) => pergunta(emEspera.has("T1") ? "T2" : "T1");
  const d = comPerguntasAbertas(regras, [{ task: "T1", tentativa: 1, motivo: "conferencia-do-operador" }]);
  assert.equal(d.task, "T2");
  assert.equal(d.perguntasAbertas.length, 1);
  assert.equal(foiConstruida(d), true);
  const comAviso = comAvisoDeQuemConduz(pergunta("T3"), [{ marca: "conferida", task: "T1", sessao: "session_y" }]);
  assert.match(comAviso.avisoQuemConduz, /session_y/);
  assert.equal(foiConstruida(comAviso), true);
});

test("comando novo que não é conferência sobe", (t) => {
  sobe(t, { ...CASO, [SKILL]: trocar("`rerun.mjs --experiment corpus`", "`rm -rf corpus`") }, "trecho-novo-nao-reconhecido");
  sobe(t, { ...CASO, [SKILL]: CASO[SKILL].replace("replay confere o corpus", "teste que não existe") }, "teste-ausente");
});

test("linha só apagada sobe", (t) => {
  sobe(t, { ...CASO, [SKILL]: trocar("Rode `rerun.mjs --experiment corpus` antes.\n", "") }, "linha-apagada-ou-criada");
});

test("opção só retirada sobe", (t) => {
  sobe(t, { ...CASO, [SKILL]: trocar("rerun.mjs --experiment corpus", "rerun.mjs corpus") }, "trecho-novo-nao-reconhecido");
});

test("peça renomeada segue para o endereço novo e nada mais", (t) => {
  const mudanca = (novo) => ({
    "scripts/old-report.mjs": null,
    "scripts/report.mjs": BASE["scripts/old-report.mjs"],
    [SKILL]: trocar("scripts/old-report.mjs", novo),
  });
  assert.equal(provar(cenario(t, mudanca("scripts/report.mjs"))).confirmada, true);
  sobe(t, mudanca("scripts/report.mjs --force"), "trecho-novo-nao-reconhecido");
  sobe(t, mudanca("scripts/other.mjs"), "trecho-novo-nao-reconhecido");
});

test("commit depois da conferência refaz a prova", (t) => {
  const c = cenario(t, CASO);
  const planoBlob = g(c.repo, "rev-parse", `HEAD:${SKILL}`);
  const aviso = g(c.repo, "commit-tree", "HEAD^{tree}", "-p", c.ponta, "-m", avisoDe(c.ponta));
  g(c.repo, "push", "-q", "origin", `${aviso}:refs/conducao-aviso/C/T1/1`);
  const refazer = () => refazerNaTrazida({ repo: c.repo, ciclo: CICLO, task: "T1", tentativa: 1, planoBlob, codigo, instrucoes: INSTRUCOES });
  assert.deepEqual(refazer(), { sha: c.ponta, motivo: null, caminhos: [SKILL] }, "o sha provado passa");
  const depois = commit(c.repo, "mais", { [SKILL]: CASO[SKILL].replace("antes", "nunca") });
  g(c.repo, "push", "-q", "origin", "HEAD:refs/conducao/C/T1/1");
  assert.deepEqual(refazer(), { sha: depois, motivo: "texto-fora-das-crases", caminhos: [SKILL] });
  // O aviso velho já não confere: a ponta andou.
  assert.equal(conferirCitacaoMorta({ repo: c.repo, ciclo: CICLO, task: "T1", tentativa: 1, nonce: NONCE, sha: c.ponta.slice(0, 8), planoBlob, codigo }).confirmada, false);
});

test("comando encadeado ou bloco cercado sobe", (t) => {
  sobe(t, { ...CASO, [SKILL]: CASO[SKILL].replace("replay confere o corpus\"`", "replay confere o corpus\" && rm x`") }, "comando-encadeado");
  sobe(t, { ...CASO, [SKILL]: CASO[SKILL].replace("```\nrerun.mjs --experiment\n```", "```\nrerun.mjs\n```") }, "bloco-cercado-ou-frontmatter");
  sobe(t, { ...CASO, [SKILL]: CASO[SKILL].replace("name: x", "name: y") }, "bloco-cercado-ou-frontmatter");
});

test("arquivo com o modo mudado sobe", (t) => {
  const c = cenario(t, CASO);
  chmodSync(path.join(c.repo, SKILL), 0o755);
  g(c.repo, "update-index", "--chmod=+x", SKILL);
  const ponta = commit(c.repo, "modo");
  assert.equal(provar({ ...c, ponta }).motivo, "arquivo-criado-apagado-ou-de-outro-modo");
});

test("as brechas da revisão sobem", (t) => {
  // Comando alheio com a mesma palavra da peça tirada.
  const base = { [SKILL]: trocar("rerun.mjs --experiment corpus", "pnpm lint"), [SCRIPT]: 'export const tarefa = "lint";\n' };
  sobe(t, { [SCRIPT]: "export const tarefa = null;\n", [SKILL]: base[SKILL].replace("`pnpm lint`", `\`${CONFERENCIA}\``) }, "peca-nao-tirada", { steps: "Trocar a variável `lint`." }, base);
  // Outro conferidor, e teste que só existe em comentário.
  sobe(t, { ...CASO, [SKILL]: CASO[SKILL].replace("node .claude/", "node /tmp/x/.claude/") }, "trecho-novo-nao-reconhecido");
  sobe(t, CASO, "teste-ausente", undefined, { [TESTE]: '// test("replay confere o corpus", () => {});\n' });
  // Cerca com rótulo dentro do bloco não fecha, e a de item numerado abre.
  for (const bloco of ["```\n```js\nrerun.mjs --experiment\n```\n", "1. ```bash\nrerun.mjs --experiment\n```\n"]) {
    const b = { [SKILL]: bloco.replace("rerun.mjs --experiment", "Rode `rerun.mjs --experiment` já") };
    sobe(t, { ...CASO, [SKILL]: b[SKILL].replace("`rerun.mjs --experiment`", `\`${CONFERENCIA}\``) }, "bloco-cercado-ou-frontmatter", undefined, b);
  }
  // Arquivo citado em prosa na linha Outputs segue conferido.
  sobe(t, { ...CASO, [SKILL]: CASO[SKILL].replace("antes", "nunca") }, "texto-fora-das-crases", { outputs: `\`${SCRIPT}\` (modify), sem tocar \`${SKILL}\`` });
});

test("marcador repetido e trazida sem referência de aviso não confirmam", (t) => {
  const c = cenario(t, CASO);
  const planoBlob = g(c.repo, "rev-parse", `HEAD:${SKILL}`);
  const conferir = (sha) => conferirCitacaoMorta({ repo: c.repo, ciclo: CICLO, task: "T1", tentativa: 1, nonce: NONCE, sha: sha.slice(0, 8), planoBlob, codigo, instrucoes: INSTRUCOES });
  assert.equal(conferir(c.ponta).confirmada, true);
  const depois = commit(c.repo, "mais", { [SKILL]: CASO[SKILL].replace("antes", "nunca") });
  g(c.repo, "push", "-q", "origin", "HEAD:refs/conducao/C/T1/1");
  const falta = refazerNaTrazida({ repo: c.repo, ciclo: CICLO, task: "T1", tentativa: 1, planoBlob, codigo, instrucoes: INSTRUCOES });
  assert.equal(falta.sha, depois);
  commit(c.repo, `Conducao: abrir T1 tentativa 1 nonce ${NONCE}`);
  const forjada = commit(c.repo, "outra");
  g(c.repo, "push", "-q", "origin", "HEAD:refs/conducao/C/T1/1");
  assert.match(conferir(forjada).motivo, /marcador/);
});

test("commit posto antes do marcador não sai da conferência", (t) => {
  const c = cenario(t, CASO);
  const planoBlob = g(c.repo, "rev-parse", `HEAD:${SKILL}`);
  const base = g(c.repo, "rev-parse", `${c.marcador}^`);
  g(c.repo, "reset", "-q", "--hard", base);
  commit(c.repo, "por fora", { [SKILL]: BASE[SKILL].replace("antes", "nunca") });
  commit(c.repo, `Conducao: abrir T1 tentativa 1 nonce ${NONCE}`);
  const ponta = commit(c.repo, "task", { [SCRIPT]: CASO[SCRIPT], [SKILL]: BASE[SKILL].replace("antes", "nunca").replace("`rerun.mjs --experiment corpus`", `\`${CONFERENCIA}\``) });
  g(c.repo, "push", "-q", "-f", "origin", "HEAD:refs/conducao/C/T1/1");
  g(c.repo, "reset", "-q", "--hard", base);
  const r = conferirCitacaoMorta({ repo: c.repo, ciclo: CICLO, task: "T1", tentativa: 1, nonce: NONCE, sha: ponta.slice(0, 8), planoBlob, codigo, instrucoes: INSTRUCOES });
  assert.equal(r.confirmada, false, JSON.stringify(r));
});

test("palavra que ainda endereça algo não some na troca por conferência", (t) => {
  for (const alvo of ["scripts/other.mjs", "scripts", "scripts/*.mjs", "--x=scripts/other.mjs", "scripts/other.mjs:12", "scripts/other.mjs,", "scripts/{other,z}.mjs", "scripts/[o]ther.mjs", "../scripts/other.mjs", "scripts//other.mjs"]) {
    const base = { [SKILL]: trocar("`scripts/old-report.mjs`", `\`node --test ${alvo} scripts/old-report.mjs\``) };
    const mudanca = { "scripts/old-report.mjs": null, [SKILL]: base[SKILL].replace(`\`node --test ${alvo} scripts/old-report.mjs\``, `\`${CONFERENCIA}\``) };
    sobe(t, mudanca, "palavra-que-ainda-existe", undefined, base);
  }
});

const CARIMBO = ".agents/ciclo/x/c/notes/reviews/old-rule.md";

test("a pasta de carimbos não vale como destino", (t) => {
  const texto = "a\nb\nc\nd\ne\nf\n";
  const base = { "docs/old-rule.md": texto, [SKILL]: trocar("scripts/old-report.mjs", "docs/old-rule.md") };
  const outputs = `\`docs/old-rule.md\` (delete) · \`${CARIMBO}\` (create)`;
  const renome = { "docs/old-rule.md": null, [CARIMBO]: `${texto}extra\n`, [SKILL]: base[SKILL].replace("docs/old-rule.md", CARIMBO) };
  sobe(t, renome, "trecho-novo-nao-reconhecido", { outputs }, base);
  const emMd = CONFERENCIA.replace(TESTE, CARIMBO);
  sobe(t, { ...CASO, [CARIMBO]: 'test("replay confere o corpus")\n', [SKILL]: CASO[SKILL].replace(CONFERENCIA, emMd) }, "teste-ausente");
  // Destino de renome que o plano não declarou.
  const semDeclarar = { "scripts/old-report.mjs": null, "scripts/x.mjs": BASE["scripts/old-report.mjs"], [SKILL]: trocar("scripts/old-report.mjs", "scripts/x.mjs") };
  sobe(t, semDeclarar);
});

test("caminho que sobe sobe mesmo declarado nos Outputs", (t) => {
  const alvo = ".claude/settings.json";
  sobe(t, { ...CASO, [alvo]: "{}\n" }, "caminho-que-sobe", { outputs: `\`${SCRIPT}\` (modify) · \`${alvo}\` (modify)` }, { [alvo]: "[]\n" });
});

test("o --aprovado só vale para a ponta que seria trazida", () => {
  const refeita = { sha: "a".repeat(40), motivo: "texto-fora-das-crases" };
  const confere = (a, ponta) => ponta.startsWith(a);
  assert.equal(desfechoDaTrazida({ refeita, confere }).pergunta, true);
  assert.equal(desfechoDaTrazida({ refeita, aprovado: "bbbbbbb", confere }).pergunta, true);
  // Aprovado sem --sha fixa a ponta: o trazer não busca outra.
  assert.deepEqual(desfechoDaTrazida({ refeita, aprovado: "aaaaaaa", confere }), { pergunta: false, sha: refeita.sha });
  // Sem --sha, o trazer recebe o sha que a prova conferiu.
  assert.deepEqual(desfechoDaTrazida({ refeita: { ...refeita, motivo: null }, confere }), { pergunta: false, sha: refeita.sha });
});

test("aviso sem sha deixa registro, e a trazida refaz a prova sem a referência de aviso", (t) => {
  const c = cenario(t, { ...CASO, [SKILL]: CASO[SKILL].replace("antes", "nunca") });
  const planoBlob = g(c.repo, "rev-parse", `HEAD:${SKILL}`);
  const comum = { repo: c.repo, ciclo: CICLO, task: "T1", tentativa: 1, planoBlob, codigo, instrucoes: INSTRUCOES };
  assert.equal(conferirCitacaoMorta({ ...comum, nonce: NONCE, sha: undefined }).confirmada, false);
  assert.equal(refazerNaTrazida(comum).motivo, "texto-fora-das-crases");
});
