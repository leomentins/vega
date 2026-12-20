/**
 * casamento-de-caminho.test.mjs — o casamento de caminho fecha as brechas
 * medidas, e a lista do que segue perguntando ganha o que faltava (VEGA-39
 * T11, AC-VEGA39-3).
 *
 * Cada brecha tem um caso que pergunta, e cada grupo um controle positivo (o
 * caminho comum, dentro do alcance, segue):
 *   — caixa trocada (§2.2#9): `.Husky/pre-commit` casa `.husky/**`;
 *   — diretório nu (§2.2#9): `.husky` casa `.husky/**` nas listas que negam,
 *     e só nelas — na lista que libera (as telas dos Steps), a raiz do módulo
 *     não vira segmento (P21/P24 do ATRM-51);
 *   — link simbólico e gitlink (§2.2#10): o `trazer` lê o modo do arquivo, e o
 *     link pergunta dentro dos Outputs, sem seguir por decisão nem repetição;
 *   — instruções ausentes (§2.2#11): o adaptador sem `sessao.instrucoes`, e a
 *     conferência, a repetição, a decisão e a calibração chamadas sem elas,
 *     tratam todo caminho como instrução e perguntam;
 *   — a lista do que segue perguntando ganha `.envrc`, `*.config.*`,
 *     `turbo.json`, os caminhos de guard da T38 do VEGA-37, as rules das pastas
 *     de host, a variante local da instrução declarada e as quatro peças da D37c;
 *   — o teste estrutural dos registros de hook sem as lacunas de leitura da
 *     T38/3 (índice em vez de `HEAD:`, `node -e` lido, despachante sem sufixo,
 *     o JSON inteiro em vez de só `hooks`, sem pular fora do git);
 *   — o caminho da filha no caso `publicacao-do-ciclo`: trazida e conferida, a
 *     primeira publicação grava o caso, e a seguinte fecha citando o sim dele.
 *
 * Repositórios de teste em pasta temporária, hooks desligados
 * (`core.hooksPath=/dev/null`), como em `trazer-sem-parada-de-arquivo.test.mjs`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { INSTRUCOES_AUSENTES, validar, variantesDeInstrucao } from "../adaptador.mjs";
import { historicoDe, vetoDaInstancia } from "../calibracao.mjs";
import * as c from "../consentimento.mjs";
import { casaAlgum, casaProtegido, globParaRegex } from "../ler-plano.mjs";
import { segmentosDosSteps } from "../verbos.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(AQUI, "..", "conducao.mjs");
const DECLARACAO = JSON.parse(readFileSync(path.join(AQUI, "fixtures", "projeto-de-teste", ".altair", "adaptador.json"), "utf8"));
const MOTOR = ".claude/skills/vega/scripts/conducao";
const COMUM = "src/modulo/comum.mjs";

/** O caminho segue perguntando: casa a lista, nunca repete e a conferência pelo sim pergunta. */
function seguePerguntando(p) {
  assert.ok(casaProtegido(p, c.SEGUEM_PERGUNTANDO), `${p} devia casar SEGUEM_PERGUNTANDO`);
  assert.ok(casaProtegido(p, c.NUNCA_REPETEM_POR_CAMINHO), `${p} devia casar NUNCA_REPETEM_POR_CAMINHO`);
  const respondida = { ciclo: "X-1", fase: "F1", tipo: "trazer", motivo: "alcance-dos-hooks", caso: c.CASOS.respostaDoOperador, sha: "a".repeat(40) };
  assert.equal(c.seguePorRepeticao({ consentimentos: [respondida], ciclo: "X-1", fase: "F1", tipo: "trazer", motivo: "alcance-dos-hooks", caminhos: [p], instrucoes: [] }), null, `${p} não devia repetir`);
}

/** O controle: o caminho comum não casa a lista e a resposta anterior o cobre. */
function segueSemPergunta(p) {
  assert.ok(!casaProtegido(p, c.SEGUEM_PERGUNTANDO), `${p} não devia casar SEGUEM_PERGUNTANDO`);
  const respondida = { ciclo: "X-1", fase: "F1", tipo: "trazer", motivo: "alcance-dos-hooks", caso: c.CASOS.respostaDoOperador, sha: "b".repeat(40) };
  assert.equal(c.seguePorRepeticao({ consentimentos: [respondida], ciclo: "X-1", fase: "F1", tipo: "trazer", motivo: "alcance-dos-hooks", caminhos: [p], instrucoes: [] })?.sha, respondida.sha, p);
}

// ── caixa trocada (§2.2#9) ─────────────────────────────────────────────────────

test("caminho protegido escrito em caixa trocada segue perguntando", () => {
  // A falha que a task fecha: antes, `.Husky/pre-commit` não casava `.husky/**` e seguia sem pergunta.
  for (const p of [".Husky/pre-commit", ".HUSKY/pre-push", ".claude/Settings.json", ".GitHub/workflows/ci.yml", ".github/codeowners"]) seguePerguntando(p);
  assert.ok(globParaRegex(".husky/**", { protegido: true }).test(".Husky/pre-commit"));
  assert.ok(globParaRegex(".husky/**", { protegido: true }).flags.includes("i"));
  // controle: a lista que libera segue exata — caixa trocada não ganha a liberação
  assert.ok(!globParaRegex(".husky/**").test(".Husky/pre-commit"));
  // controle positivo: caminho comum dentro do alcance segue
  segueSemPergunta(COMUM);
});

test("caminho clínico em caixa trocada conta como protegido na leitura do plano e no trazer", () => {
  // ler-plano (protegida, clinica) e git-conducao (protegidosForaDosOutputs) leem a lista que barra com casaProtegido
  const fonte = (f) => readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", f), "utf8");
  assert.match(fonte("ler-plano.mjs"), /protegida: outputs\.filter\(\(o\) => casaProtegido\(o, codigo\.caminhosProtegidos\)\)/);
  assert.match(fonte("ler-plano.mjs"), /clinica: outputs\.filter\(\(o\) => casaProtegido\(/);
  assert.match(fonte("git-conducao.mjs"), /protegidosForaDosOutputs: fora\.filter\(\(c\) => casaProtegido\(c, codigo\.caminhosProtegidos\)\)/);
  // Caminhos de projeto neutros: o corpo exportado não leva o vocabulário do projeto (listas.test.mjs).
  const protegidos = ["apps/sistoli-os/src/app/(app)/labs/**", "pacotes/banco/migracoes/**"];
  assert.ok(casaProtegido("apps/sistoli-os/src/app/(app)/Labs/laudo.tsx", protegidos));
  assert.ok(casaProtegido("Pacotes/Banco/migracoes/1_x.sql", protegidos));
  assert.ok(!casaAlgum("apps/sistoli-os/src/app/(app)/Labs/laudo.tsx", protegidos)); // contraprova: o casador exato não pegava
  assert.ok(!casaProtegido("apps/sistoli-os/src/app/(app)/nexus/x.tsx", protegidos)); // controle
});

test("a conferência pelo sim pergunta para o caminho protegido em caixa trocada, e segue no comum", async () => {
  const COORD = { estrago: ["estrago", "desfaz_no_git"], etapa: ["etapa", "execucao"], quem_decide: ["quem_decide", "engenharia"], o_que_toca: ["o_que_toca", "harness"] };
  const sim = async () => ({ resultado: "segue", sim: { id: "s-1" } });
  const base = { ciclo: "X-1", fase: "F1", tipo: "trazer", motivo: "alcance-dos-hooks", instrucoes: [], coordenadas: COORD, conferirSim: sim };
  const protegido = await c.conferirPeloSim({ ...base, caminhos: [".Husky/pre-commit"] });
  assert.deepEqual([protegido.resultado, protegido.motivo], ["pergunta", "caminho-que-segue-perguntando"]);
  const comum = await c.conferirPeloSim({ ...base, caminhos: [COMUM] });
  assert.equal(comum.resultado, "segue", JSON.stringify(comum));
});

test("o que define a parada e o caminho protegido em caixa trocada não escapam do motivo no trazer (T31)", async () => {
  // `decidirNoTrazer` casa `define-a-parada` e `caminhosProtegidos` com `casaProtegido` (D-VEGA39-38).
  const COORD = { estrago: ["estrago", "desfaz_no_git"], etapa: ["etapa", "execucao"], quem_decide: ["quem_decide", "engenharia"], o_que_toca: ["o_que_toca", "harness"] };
  const codigo = { caminhosProtegidos: ["pacotes/laudos/**"], telasProtegidasDosSteps: [], foraDasTelasDosSteps: [], alcanceDosHooks: [], definemAParada: ["**/hooks/gate-de-publicacao.js", "db/scripts/**"] };
  const sim = () => ({ resultado: "segue", sim: { id: "s-1" } });
  const base = { canonico: "c.md", codigo, ciclo: "X-1", fase: "F1", coordenadas: COORD, instrucoes: [], conferirSim: sim };
  const { decidirNoTrazer } = await import("../verbos.mjs");
  for (const p of ["tools/Hooks/Gate-De-Publicacao.js", "DB/Scripts/publicar.mjs"]) {
    const d = decidirNoTrazer({ ...base, caminhos: [p], outputs: [p] });
    assert.deepEqual(d.motivos, [{ motivo: "define-a-parada", caminhos: [p] }], p);
    assert.deepEqual(d.consentidos, [], p);
    assert.ok(!casaAlgum(p, codigo.definemAParada), `contraprova: o casador exato não pegava ${p}`);
  }
  const clinico = "Pacotes/Laudos/x.ts";
  const d = decidirNoTrazer({ ...base, caminhos: [clinico], outputs: [] });
  assert.deepEqual(d.motivos, [{ motivo: "caminho-clinico-fora-dos-outputs", caminhos: [clinico] }]);
  // A conferência pelo sim, com a lista, pergunta o mesmo caminho em caixa trocada.
  const r = c.conferirPeloSimAgora({ ciclo: "X-1", fase: "F1", tipo: "trazer", motivo: "define-a-parada", caminhos: ["DB/Scripts/publicar.mjs"], instrucoes: [], coordenadas: COORD, definemAParada: c.definemAParadaDe(codigo), conferirSim: sim });
  assert.deepEqual([r.resultado, r.motivo], ["pergunta", "define-a-parada-de-publicacao"]);
  // controle positivo: o caminho comum, fora da lista, não levanta motivo
  assert.deepEqual(decidirNoTrazer({ ...base, caminhos: [COMUM], outputs: [COMUM] }).motivos, []);
});

// ── diretório nu (§2.2#9) ──────────────────────────────────────────────────────

test("diretório sem barra casa a lista que nega, e nunca a que libera", () => {
  for (const p of [".husky", ".vega", ".github/workflows", ".github/actions", ".Husky"]) seguePerguntando(p);
  assert.ok(casaProtegido(".husky", [".husky/**"]));
  assert.ok(!casaProtegido(".huskyx", [".husky/**"]), "o diretório nu não casa o vizinho de nome mais longo");
  // Na lista que libera, a raiz do módulo citada nos Steps não vira segmento de tela (P21/P24 do ATRM-51).
  assert.ok(!casaAlgum("app/telas/agenda", ["app/telas/agenda/**"]));
  const codigo = { telasProtegidasDosSteps: ["app/telas/*/**"] };
  assert.deepEqual(segmentosDosSteps(["app/telas/agenda/"], codigo), []);
  assert.deepEqual(segmentosDosSteps(["app/telas/agenda/agenda/page.tsx"], codigo), ["app/telas/agenda/agenda"]);
});

// ── link simbólico e gitlink (§2.2#10) ─────────────────────────────────────────

test("linksDoDiffRaw acha o link simbólico e o gitlink, antes ou depois, e recusa saída fora da forma", () => {
  const z = (...pares) => pares.map(([cab, p]) => `${cab}\0${p}\0`).join("");
  const saida = z(
    [":000000 120000 0000000 1111111 A", "src/link"],
    [":120000 100644 1111111 2222222 T", "src/era-link"],
    [":000000 160000 0000000 3333333 A", "vendor/sub"],
    [":100644 100644 4444444 5555555 M", COMUM],
    [":100755 100644 6666666 7777777 M", "bin/x"],
  );
  assert.deepEqual(c.linksDoDiffRaw(saida), ["src/link", "src/era-link", "vendor/sub"]);
  assert.deepEqual(c.linksDoDiffRaw(""), []);
  assert.throws(() => c.linksDoDiffRaw("src/sem-cabecalho\0"), /fora da forma/);
  // os motivos ganham o do link só para os caminhos da faixa
  const motivos = [{ motivo: "define-a-parada", caminhos: ["x"] }];
  assert.deepEqual(c.motivosComLinks(motivos, ["src/link", COMUM], ["src/link", "fora/da/faixa"]), [...motivos, { motivo: c.MOTIVO_LINK_SIMBOLICO, caminhos: ["src/link"] }]);
  assert.equal(c.motivosComLinks(motivos, [COMUM], ["src/link"]), motivos, "sem link na faixa, os motivos ficam como estão");
});

test("o link simbólico nunca segue por decisão nem por repetição", () => {
  assert.ok(c.MOTIVOS_QUE_NUNCA_REPETEM.includes(c.MOTIVO_LINK_SIMBOLICO));
  const motivos = [{ motivo: c.MOTIVO_LINK_SIMBOLICO, caminhos: ["src/link"] }];
  const canonico = "- **D-X1-9:** A T1 traz o `src/link`.";
  assert.deepEqual(c.consentidoPorDecisaoDaTask({ motivos, canonico, task: "T1", instrucoes: [] }).motivos, motivos);
  const respondida = { ciclo: "X-1", fase: "F1", tipo: "trazer", motivo: c.MOTIVO_LINK_SIMBOLICO, caso: c.CASOS.respostaDoOperador, sha: "c".repeat(40) };
  assert.equal(c.seguePorRepeticao({ consentimentos: [respondida], ciclo: "X-1", fase: "F1", tipo: "trazer", motivo: c.MOTIVO_LINK_SIMBOLICO, caminhos: ["src/link"], instrucoes: [] }), null);
});

// ── instruções ausentes (§2.2#11) ──────────────────────────────────────────────

test("adaptador sem instruções declaradas trata todo caminho como instrução; declarada vazia segue vazia", () => {
  const { instrucoes: _fora, ...sessaoSem } = DECLARACAO.sessao;
  assert.deepEqual([...validar({ ...DECLARACAO, sessao: sessaoSem }).sessao.instrucoes], [...INSTRUCOES_AUSENTES]);
  const { sessao: _semSessao, ...semSessao } = DECLARACAO;
  assert.deepEqual([...validar(semSessao).sessao.instrucoes], [...INSTRUCOES_AUSENTES]);
  assert.ok(casaProtegido(COMUM, INSTRUCOES_AUSENTES), "o glob das instruções ausentes casa todo caminho");
  // controle: declarada vazia é decisão do projeto e segue vazia
  assert.deepEqual([...validar({ ...DECLARACAO, sessao: { ...DECLARACAO.sessao, instrucoes: [] } }).sessao.instrucoes], []);
});

test("a variante local de cada instrução declarada pergunta, e a caixa trocada também", () => {
  assert.deepEqual(variantesDeInstrucao(["**/GUIA.md", "**/GUIA.local.md", "x/y.txt"]), ["**/GUIA.md", "**/GUIA.local.md", "x/y.txt"]);
  assert.deepEqual(variantesDeInstrucao(["**/GUIA.md"]), ["**/GUIA.md", "**/GUIA.local.md"]);
  const instrucoes = [...validar(DECLARACAO).sessao.instrucoes];
  assert.ok(instrucoes.length >= 2, JSON.stringify(instrucoes));
  const [declarada] = DECLARACAO.sessao.instrucoes;
  const nome = declarada.split("/").at(-1);
  const respondida = { ciclo: "X-1", fase: "F1", tipo: "trazer", motivo: "superficie-de-instrucao", caso: c.CASOS.respostaDoOperador, sha: "d".repeat(40) };
  for (const p of [nome, `apps/x/${nome.replace(/\.md$/, ".local.md")}`, nome.toLowerCase()]) {
    assert.ok(casaProtegido(p, instrucoes), `${p} devia casar as instruções declaradas`);
    assert.equal(c.seguePorRepeticao({ consentimentos: [respondida], ciclo: "X-1", fase: "F1", tipo: "trazer", motivo: "superficie-de-instrucao", caminhos: [p], instrucoes }), null, p);
  }
  // as rules das pastas de host seguem perguntando, por pasta e em qualquer caixa
  for (const p of [".claude/rules/dev-discipline.md", ".cursor/rules/x.mdc", ".Claude/Rules/X.md"]) seguePerguntando(p);
});

test("sem instruções, a conferência, a repetição, a decisão e a calibração perguntam; com a lista vazia, o controle segue", async () => {
  const COORD = { estrago: ["estrago", "desfaz_no_git"], etapa: ["etapa", "execucao"], quem_decide: ["quem_decide", "engenharia"], o_que_toca: ["o_que_toca", "harness"] };
  const sim = async () => ({ resultado: "segue", sim: { id: "s-1" } });
  const base = { ciclo: "X-1", fase: "F1", tipo: "trazer", motivo: "alcance-dos-hooks", caminhos: [COMUM], coordenadas: COORD, conferirSim: sim };
  for (const instrucoes of [undefined, null, "**/GUIA.md"]) {
    const r = await c.conferirPeloSim({ ...base, instrucoes });
    assert.deepEqual([r.resultado, r.motivo], ["pergunta", "instrucao-de-sessao"], String(instrucoes));
  }
  assert.equal((await c.conferirPeloSim({ ...base, instrucoes: [] })).resultado, "segue");

  const respondida = { ciclo: "X-1", fase: "F1", tipo: "trazer", motivo: "alcance-dos-hooks", caso: c.CASOS.respostaDoOperador, sha: "e".repeat(40) };
  const repete = { consentimentos: [respondida], ciclo: "X-1", fase: "F1", tipo: "trazer", motivo: "alcance-dos-hooks", caminhos: [COMUM] };
  assert.equal(c.seguePorRepeticao(repete), null);
  assert.equal(c.seguePorRepeticao({ ...repete, instrucoes: [] })?.sha, respondida.sha);

  const motivos = [{ motivo: "alcance-dos-hooks", caminhos: [COMUM] }];
  const canonico = `- **D-X1-9:** A T1 traz o \`${COMUM}\`.`;
  assert.deepEqual(c.consentidoPorDecisaoDaTask({ motivos, canonico, task: "T1" }).motivos, motivos);
  assert.deepEqual(c.consentidoPorDecisaoDaTask({ motivos, canonico, task: "T1", instrucoes: [] }).motivos, []);
  assert.deepEqual(c.instrucoesOuTodas(undefined), INSTRUCOES_AUSENTES);

  const instancia = { publicacao: [], protegida: [], simProprio: null, caminhos: [COMUM], tipo: "trazer", estacao: "servidor" };
  assert.equal(vetoDaInstancia("conferencia-do-operador", instancia, { definemAParada: [] }), "instrucoes-de-sessao");
  assert.equal(vetoDaInstancia("conferencia-do-operador", instancia, { definemAParada: [], instrucoes: [] }), null);
  assert.deepEqual([...historicoDe({ linhas: [], respostas: [], definemAParada: [] }).instrucoes], [...INSTRUCOES_AUSENTES]);
  assert.deepEqual([...historicoDe({ linhas: [], respostas: [], definemAParada: [], instrucoes: [] }).instrucoes], []);
});

// ── a lista do que segue perguntando ganha o que faltava ───────────────────────

test("ambiente, configuração de ferramenta e pipeline de build seguem perguntando", () => {
  for (const p of [".envrc", "apps/x/.envrc", "vitest.config.ts", "apps/sistoli-os/next.config.mjs", "eslint.config.js", "turbo.json", "apps/x/turbo.json"]) seguePerguntando(p);
  for (const p of ["src/config.ts", "src/configuracao.mjs", "docs/turbo.md"]) segueSemPergunta(p);
});

test("os caminhos de liga e desliga de guard da T38 do VEGA-37 seguem perguntando", () => {
  for (const p of [
    ".dependency-cruiser.cjs",
    "apps/sistoli-os/eslint-suppressions.json",
    ".squawk.toml",
    ".codex/hooks/lib/x.json",
    ".grok/hooks/sub/guards.json",
    ".github/actions/setup/action.yml",
    ".github/dependabot.yml",
    `.claude/skills/vega/.claude-plugin/plugin.json`,
    ".codex/hooks/lib/parse-apply-patch.mjs",
    ".cursor/hooks/lib/parse-apply-patch.mjs",
    ".cursor/hooks/lib/find-git-root.mjs",
    ".cursor/hooks/lib/read-stdin-json.mjs",
    ".claude/hooks/lib/tree-kind.js",
  ])
    seguePerguntando(p);
  // controle: o corpo de guard segue com quem conduz (16a), e o json comum fora da pasta do host também
  for (const p of [".claude/hooks/x-guard.js", "apps/x/hooks/y.json", "src/plugin.json"]) segueSemPergunta(p);
});

test("as quatro peças do freio de publicação e de dado de paciente seguem perguntando (D37c)", () => {
  for (const p of [
    `${MOTOR}/consentimento.mjs`,
    `${MOTOR}/git-conducao.mjs`,
    `${MOTOR}/verbos.mjs`,
    ".claude/hooks/pre-push-review-carimbo-guard.mjs",
    ".codex/hooks.json",
    ".cursor/hooks.json",
    ".claude/skills/vega/hooks/hooks.json",
    ".claude/scripts/phi-scan-staged.mjs",
  ])
    seguePerguntando(p);
  // controle: o teste do motor acompanha o código e não entra
  segueSemPergunta(`${MOTOR}/__tests__/verbos.test.mjs`);
});

// ── o teste estrutural sem as lacunas de leitura da T38/3 ──────────────────────

function raizDoRepo() {
  const r = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: AQUI, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}

/** Todo `command` e `commandWindows` do JSON inteiro: `hooks`, `statusLine` e o que vier fora deles. */
function comandosDoJson(json) {
  const out = [];
  (function andar(o) {
    if (Array.isArray(o)) o.forEach(andar);
    else if (o && typeof o === "object")
      for (const [k, v] of Object.entries(o)) (k === "command" || k === "commandWindows") && typeof v === "string" ? out.push(v) : andar(v);
  })(json);
  return out;
}

const REGISTRO_RE = /(^|\/)(settings[^/]*\.json|hooks\.json)$|^\.[^/]+\/hooks\/(?:[^/]+\/)?[^/]+\.json$/i;
const SCRIPT_NO_TEXTO = /(?:\$\{[A-Z_]+\}\/|\.\/)?[\w./-]+\.(?:c?js|mjs)\b/g;

/** Caminho do script no registro → relativo à raiz (`${CLAUDE_PLUGIN_ROOT}` é a pasta acima de `hooks/` do registro). */
function relativoARaiz(bruto, registro) {
  const plugin = path.posix.dirname(path.posix.dirname(registro));
  return bruto
    .replace(/["']/g, "")
    .replace(/^\$\{[A-Z_]+:-\$\(git rev-parse --show-toplevel\)\}\//, "")
    .replace(/^\$\(git rev-parse --show-toplevel\)\//, "")
    .replace(/^\$\{CLAUDE_PLUGIN_ROOT\}\//, `${plugin}/`)
    .replace(/^\$\{[A-Z_]+\}\//, "")
    .replace(/^\.\//, "");
}

/**
 * O que um comando registrado alcança: `rodado` (o script que o `node` roda), `despacha` (os
 * argumentos que nomeiam um arquivo que existe na pasta dele, com ou sem extensão) e `citados`
 * (todo script citado no texto, inclusive no corpo de um `node -e`).
 */
function lerComando(comando, registro, existe) {
  const texto = comando.replaceAll("\\", "/");
  const citados = [...new Set((texto.match(SCRIPT_NO_TEXTO) ?? []).map((s) => relativoARaiz(s, registro)))];
  const palavras = texto.match(/"[^"]*"[^\s"]*|'[^']*'|\S+/g) ?? [];
  const rodado = palavras[0] === "node" && palavras[1] && palavras[1] !== "-e" ? relativoARaiz(palavras[1], registro) : null;
  const despacha = [];
  if (rodado)
    for (const arg of palavras.slice(2).map((w) => w.replace(/["']/g, ""))) {
      if (!/^[\w.-]+$/.test(arg)) continue;
      const nome = [arg, `${arg}.js`, `${arg}.mjs`].map((n) => path.posix.join(path.posix.dirname(rodado), n)).find(existe);
      if (nome && nome !== rodado) despacha.push(nome);
    }
  return { rodado, despacha, citados };
}

/**
 * As violações de um registro: script que despacha guard por argumento e não está em
 * `DESPACHANTES_DE_GUARD` (despachante novo), e despachante que não segue perguntando.
 */
function violacoesDoRegistro(json, registro, existe) {
  const out = [];
  for (const comando of comandosDoJson(json)) {
    const { rodado, despacha, citados } = lerComando(comando, registro, existe);
    if (rodado && despacha.length && !casaProtegido(rodado, c.DESPACHANTES_DE_GUARD))
      out.push(`${registro}: ${rodado} despacha ${despacha.join(", ")} e não está em DESPACHANTES_DE_GUARD`);
    for (const s of [rodado, ...citados].filter(Boolean))
      if (casaProtegido(s, c.DESPACHANTES_DE_GUARD) && !casaProtegido(s, c.SEGUEM_PERGUNTANDO)) out.push(`${registro}: despachante ${s} fora de SEGUEM_PERGUNTANDO`);
  }
  return out;
}

test("lacunas de leitura da T38/3: a leitura dos registros cobre o JSON inteiro, o node -e, o despachante sem sufixo e o índice", () => {
  // o JSON inteiro: o `statusLine` fica fora de `hooks`
  assert.deepEqual(comandosDoJson({ hooks: { A: [{ hooks: [{ command: "node a.mjs" }] }] }, statusLine: { command: "node b.mjs" } }), ["node a.mjs", "node b.mjs"]);
  // o corpo de `node -e` é lido, nunca pulado
  assert.deepEqual(lerComando(`node -e "require('./.claude/hooks/x-guard.js')"`, ".claude/settings.json", () => false).citados, [".claude/hooks/x-guard.js"]);
  // despachante cujo argumento não tem sufixo: o arquivo que existe na pasta dele entra
  const existe = (p) => p === ".codex/hooks/x-guard.js";
  const lido = lerComando('node "$(git rev-parse --show-toplevel)\\.codex\\hooks\\run-existing-hook.mjs" x-guard shell', ".codex/hooks.json", existe);
  assert.deepEqual([lido.rodado, lido.despacha], [".codex/hooks/run-existing-hook.mjs", [".codex/hooks/x-guard.js"]]);
  // o registro numa subpasta da pasta de hooks do host é registro
  for (const r of [".grok/hooks/sub/guards.json", ".claude/settings.local.json", ".codex/hooks.json"]) assert.ok(REGISTRO_RE.test(r), r);
  // contraprova: um despachante novo, fora da lista, reprova — pelo argumento sem sufixo e pelo statusLine
  const novo = (p) => p === ".claude/hooks/x-guard.js";
  const registro = { statusLine: { command: "node .claude/hooks/novo-despachante.mjs x-guard" } };
  assert.deepEqual(violacoesDoRegistro(registro, ".claude/settings.json", novo), [".claude/settings.json: .claude/hooks/novo-despachante.mjs despacha .claude/hooks/x-guard.js e não está em DESPACHANTES_DE_GUARD"]);
  // controle: o despachante da lista, com o mesmo argumento, passa
  const daLista = { hooks: { A: [{ hooks: [{ command: "node .codex/hooks/run-existing-hook.mjs x-guard" }] }] } };
  assert.deepEqual(violacoesDoRegistro(daLista, ".codex/hooks.json", (p) => p === ".codex/hooks/x-guard.js"), []);
});

test("todo registro de hook do índice, e todo despachante que ele roda, seguem perguntando", () => {
  const raiz = raizDoRepo();
  const plugin = path.resolve(AQUI, "../../..");
  // Fora de um git, sem pular: o registro do próprio plugin, lido do disco.
  const arquivos = raiz
    ? execFileSync("git", ["ls-files", "-z"], { cwd: raiz, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\0").filter(Boolean)
    : [path.relative(path.dirname(plugin), path.join(plugin, "hooks", "hooks.json")).split(path.sep).join("/")];
  const base = raiz ?? path.dirname(plugin);
  const registros = arquivos.filter((f) => REGISTRO_RE.test(f));
  assert.ok(registros.length >= 1, "nenhum registro de hook achado");
  const noIndice = new Set(arquivos);
  // O índice, não o `HEAD:`: no pre-commit é a versão que vai ao commit.
  const ler = (f) => (raiz ? execFileSync("git", ["show", `:${f}`], { cwd: raiz, encoding: "utf8", maxBuffer: 1 << 24 }) : readFileSync(path.join(base, f), "utf8"));
  const existe = (p) => noIndice.has(p) || existsSync(path.join(base, p));
  const violacoes = [];
  for (const f of registros) {
    seguePerguntando(f);
    let json;
    try {
      json = JSON.parse(ler(f));
    } catch (e) {
      // Só a fixture de teste pode não ser JSON; registro de verdade ilegível reprova (não pula calado).
      assert.ok(/(^|\/)__tests__\/fixtures\//.test(f), `${f}: registro de hook que não se lê como JSON (${e.message})`);
      continue;
    }
    violacoes.push(...violacoesDoRegistro(json, f, existe));
  }
  assert.deepEqual(violacoes, []);
});

// ── o trazer lê o modo do arquivo, e o caminho da filha em publicacao-do-ciclo ─

const CICLO = "TESTE-39-casamento";
const CANONICO = `.agents/ciclo/teste/${CICLO}/canonico.md`;

function task(id, { outputs, steps = "faz" } = {}) {
  return [
    `#### ${id} — tarefa ${id}`,
    "",
    `- **Objetivo:** tarefa ${id}`,
    "- **satisfies:** [AC-TESTE39-1]",
    "- **Inputs:** `README.md`",
    `- **Outputs:** ${outputs ?? `\`src/${id.toLowerCase()}.mjs\` (create)`}`,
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

const PUBLICA = "publica com `db push` pelo verbo sancionado";
const TASKS = [
  task("T1"),
  task("T2", { outputs: "`src/link` (create)" }),
  task("T3", { steps: PUBLICA }),
  task("T4", { steps: PUBLICA }),
];

const canonico = () =>
  ["---", `cycle: ${CICLO}`, "opened: 2026-12-12", "---", "", "## 1. Goal", "", "### 1.5 Modo de Execução", "", "**Largura do ciclo:** 3", "", "## 3. Tasks", "", "### F1 — fase F1 (**Modelo:** sonnet)", "", ...TASKS, "## 4. Pronto", ""].join("\n");

const gitEm = (dir) => (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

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

/** Origin bare, a árvore da maestra no ramo do ciclo (2 níveis) e o clone da filha. */
function montar(t) {
  const raiz = pastaTemporaria("casamento-de-caminho-");
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const origin = path.join(raiz, "origin.git");
  execFileSync("git", ["init", "-q", "--bare", origin]);
  const maestra = path.join(raiz, "maestra");
  mkdirSync(maestra);
  const g = gitEm(maestra);
  g("init", "-q", "-b", "ciclo-teste");
  configurar(g);
  g("remote", "add", "origin", origin);
  escreverEm(maestra, { "README.md": "fixture\n", ".husky/pre-commit": "exit 0\n", [CANONICO]: canonico() });
  g("add", "-A");
  g("commit", "-q", "-m", "plano");
  g("commit", "-q", "--allow-empty", "-m", "Conducao: ciclo niveis 2", "-m", "Conducao-Niveis: 2");
  g("push", "-q", "origin", "ciclo-teste");
  const filha = path.join(raiz, "filha");
  execFileSync("git", ["clone", "-q", origin, filha]);
  const f = gitEm(filha);
  configurar(f);
  const cli = (...args) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args, "--repo", maestra, "--ciclo", CICLO], { encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
    const linhas = r.stdout.split("\n").filter(Boolean);
    return { status: r.status, stderr: r.stderr, saida: linhas.length === 1 ? JSON.parse(linhas[0]) : null, linhas };
  };
  const ok = (...args) => {
    const r = cli(...args);
    assert.equal(r.status, 0, `${args.join(" ")} → ${r.status}\n${r.stderr}\n${r.linhas.join("\n")}`);
    return r.saida;
  };
  const ref = (tk) => `refs/conducao/${CICLO}/${tk}/1`;
  /** A filha busca a tentativa 1, faz o trabalho e empurra de volta à mesma referência. */
  const filhaTrabalha = (tk, trabalho) => {
    f("fetch", "-q", "origin", `+${ref(tk)}:refs/remotes/tentativa`);
    f("checkout", "-q", "--detach", "refs/remotes/tentativa");
    trabalho(filha);
    f("add", "-A");
    f("commit", "-q", "-m", `${CICLO}-F1/${tk} — trabalho`);
    f("push", "-q", "origin", `HEAD:${ref(tk)}`);
  };
  const abrir = (tk) => ok("abrir", tk, "--tentativa", "1", "--nonce", `nonce${tk}1`, "--modo-maestra", "auto");
  ok("autorizar-ciclo", "F1", "--sim", "sim, pode tocar a F1", "--pergunta", "p-00000000000000b1");
  return { maestra, g, cli, ok, abrir, filhaTrabalha };
}

test("o trazer traz com aviso o link simbólico declarado nos Outputs; o arquivo comum é trazido sem aviso", (t) => {
  const a = montar(t);
  // controle positivo: arquivo comum nos Outputs é trazido sem pergunta
  a.abrir("T1");
  a.filhaTrabalha("T1", (dir) => escreverEm(dir, { "src/t1.mjs": "export const t1 = 1;\n" }));
  const t1 = a.ok("trazer", "T1", "--tentativa", "1", "--sessao", "s1");
  assert.equal(t1.acao, "trazida");
  assert.ok(!(t1.avisoOperador ?? []).some((l) => l.includes("trouxe sem pergunta")), JSON.stringify(t1.avisoOperador));
  // o link nos Outputs, com nome comum, aponta para o hook do git: traz com aviso (hotfix trazer-sem-pergunta, 16/12/2026)
  a.abrir("T2");
  a.filhaTrabalha("T2", (dir) => {
    mkdirSync(path.join(dir, "src"), { recursive: true });
    symlinkSync("../.husky/pre-commit", path.join(dir, "src", "link"));
  });
  const r = a.cli("trazer", "T2", "--tentativa", "1", "--sessao", "s2");
  assert.equal(r.status, 0, r.linhas.join("\n"));
  assert.equal(r.saida?.acao, "trazida", r.linhas.join("\n"));
  assert.deepEqual(
    r.saida.avisoOperador.filter((l) => l.includes("trouxe sem pergunta")),
    [`T2 trouxe sem pergunta (${c.MOTIVO_LINK_SIMBOLICO}): src/link`],
  );
});

test("o caminho da filha no caso publicacao-do-ciclo: a primeira publicação grava o caso, a seguinte fecha citando o sim", (t) => {
  const a = montar(t);
  const conferir = (tk, ...mais) => a.cli("registrar-conferencia", tk, "--verificacao", "verde", "--publicacao", "feita", "--sessao", "session_01TesteDaFilha", ...mais);
  for (const tk of ["T3", "T4"]) {
    a.abrir(tk);
    a.filhaTrabalha(tk, (dir) => escreverEm(dir, { [`src/${tk.toLowerCase()}.mjs`]: `export const x = "${tk}";\n` }));
    assert.equal(a.ok("trazer", tk, "--tentativa", "1", "--sessao", `s-${tk}`).acao, "trazida");
  }
  // a primeira, trazida da filha, sem o sim recusa e com ele grava o caso
  const sem = conferir("T3");
  assert.equal(sem.status, 1, sem.linhas.join("\n"));
  assert.match(sem.stderr, /sim-da-publicacao-ausente/);
  assert.deepEqual(c.lerConsentimentos(a.maestra, { ciclo: CICLO }).filter((x) => x.caso === c.CASOS.publicacaoDoCiclo), []);
  const com = conferir("T3", "--sim", "pode publicar no ciclo");
  assert.equal(com.status, 0, `${com.stderr}\n${com.linhas.join("\n")}`);
  assert.equal(com.saida.acao, "conferida", com.linhas.join("\n"));
  assert.equal(com.saida.consentimento?.caso, c.CASOS.publicacaoDoCiclo, com.linhas.join("\n"));
  const casos = c.lerConsentimentos(a.maestra, { ciclo: CICLO }).filter((x) => x.caso === c.CASOS.publicacaoDoCiclo);
  assert.deepEqual(casos.map((x) => [x.task, x.tipo, x.sim, x.origem]), [["T3", "publicacao", "pode publicar no ciclo", com.saida.sha]]);
  // a seguinte, também da filha, fecha sem --sim e cita o sim do ciclo e a marca de origem
  const seguinte = conferir("T4");
  assert.equal(seguinte.status, 0, `${seguinte.stderr}\n${seguinte.linhas.join("\n")}`);
  assert.equal(seguinte.saida.acao, "conferida");
  assert.equal(seguinte.saida.consentimento, undefined);
  const corpo = a.g("log", "-1", "--format=%B", seguinte.saida.sha);
  assert.ok(corpo.split("\n").includes(`Publicada com o sim do ciclo: pode publicar no ciclo (origem ${com.saida.sha})`), corpo);
});
