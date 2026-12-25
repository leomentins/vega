/**
 * etapa.test.mjs — o pedido de nascimento de uma etapa do planejamento
 * (hotfix conducao-pedido-da-etapa, 23/11/2026).
 *
 * O verbo `etapa` devolve o pedido curto, em palavras, que o `create_session`
 * aceita (nunca abre com `/`), o `modelo` do tier da etapa na declaração e o
 * contrato de retorno (`<ETAPA> <saída> <sha8>` e `PERGUNTA <p-…>` com o
 * `comando.mjs abrir`). As etapas vêm do código do adaptador do projeto de
 * teste (`etapasDoPlanejamento`); a forma delas é conferida por `validarCodigo`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validarCodigo } from "../adaptador.mjs";
import { coordenadasDaEtapa, pedidoDaEtapa } from "../etapa.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, "fixtures", "projeto-de-teste");
const SCRIPT = path.resolve(AQUI, "..", "conducao.mjs");

/** Uma árvore git de mentira no ramo pedido (a árvore do ciclo que quem conduz adotou). */
const ARVORES = new Map();
function arvoreNoRamo(ramo) {
  if (!ARVORES.has(ramo)) {
    const d = pastaTemporaria("etapa-arvore-");
    const g = (...a) => execFileSync("git", ["-C", d, ...a], { stdio: "pipe" });
    g("init", "-q", "-b", ramo);
    g("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "base");
    ARVORES.set(ramo, d);
  }
  return ARVORES.get(ramo);
}

function rodar(...args) {
  const ciclo = args[args.indexOf("--ciclo") + 1];
  const comArvore = args.includes("--ciclo") && !args.includes("--arvore") ? [...args, "--arvore", arvoreNoRamo(`ciclo-${ciclo}`)] : args;
  const r = spawnSync(process.execPath, [SCRIPT, "etapa", ...comArvore, "--repo", RAIZ], { encoding: "utf8" });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json: r.status === 0 ? JSON.parse(r.stdout) : null };
}

test("etapa: pedido em palavras, sem abrir com barra, com o contrato de retorno", () => {
  const r = rodar("revisar-esboco", "--ciclo", "TESTE-9-algo");
  assert.equal(r.status, 0, r.stderr);
  const o = r.json;
  assert.equal(o.acao, "criar-etapa");
  assert.equal(o.etapa, "revisar-esboco");
  assert.doesNotMatch(o.pedido, /^\s*\//);
  assert.match(o.pedido.split("\n")[0], /^Rode o \/revisar-esboco do TESTE-9-algo\.$/);
  assert.match(o.pedido, /`REVISAR-ESBOCO <saída> <sha8>`/);
  assert.match(o.pedido, /`PERGUNTA <p-…>`/);
  assert.match(o.pedido, /comando\.mjs abrir/);
  assert.match(o.pedido, /Não se arquive/);
  assert.match(o.pedido, /Recibo:.*get_event.*responder --recibo/);
  assert.equal(o.contrato.linha, "REVISAR-ESBOCO <saída> <sha8>");
  assert.equal(o.contrato.saida, "PRONTO");
  assert.match(o.contrato.comandoDaPergunta, /^node \S*scripts\/pergunta\/comando\.mjs abrir$/);
  assert.equal(o.rodada, undefined);
  assert.equal(o.ramo, "ciclo-TESTE-9-algo");
  assert.equal(o.empurra, false);
  assert.ok(o.pedido.includes(`Árvore do ciclo: \`${o.arvore}\``), o.pedido);
  assert.match(o.pedido, /Commite no ramo e não empurre/);
  assert.doesNotMatch(o.pedido, /push -u origin/);
});

test("etapa que empurra: o pedido manda empurrar o ramo e abrir a proposta em rascunho", () => {
  const o = rodar("revisar-plano", "--ciclo", "C").json;
  assert.equal(o.empurra, true);
  assert.equal(o.contrato.empurra, true);
  assert.match(o.pedido, /push -u origin ciclo-C/);
  assert.match(o.pedido, /gh pr create --draft --head ciclo-C/);
  assert.doesNotMatch(o.pedido, /não empurre/);
});

test("etapa: árvore fora do ramo do ciclo recusa", () => {
  const r = rodar("revisar-esboco", "--ciclo", "C", "--arvore", arvoreNoRamo("main"));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /arvore-sem-ramo-do-ciclo/);
});

test("etapa: árvore que o git não lê recusa com o erro real, não como fora do ramo", () => {
  const r = rodar("revisar-esboco", "--ciclo", "C", "--arvore", pastaTemporaria("etapa-sem-git-"));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /arvore-ilegivel/);
  assert.doesNotMatch(r.stderr, /arvore-sem-ramo-do-ciclo/);
});

test("etapa sem id (o primeiro argumento é flag) recusa nomeando as etapas", () => {
  const r = rodar("--ciclo", "C");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /etapa exige uma de revisar-esboco/);
});

test("etapa: modelo é o do tier na declaração; inherit sai null", () => {
  assert.equal(rodar("revisar-esboco", "--ciclo", "C").json.modelo, "modelo-forte");
  const herda = rodar("escrever-plano", "--ciclo", "C").json;
  assert.equal(herda.tier, "inherit");
  assert.equal(herda.modelo, null);
  assert.equal(herda.aviso, undefined);
});

test("etapa em rodadas: default 1, nomeia a rodada, recusa acima do teto", () => {
  const um = rodar("revisar-plano", "--ciclo", "C").json;
  assert.equal(um.rodada, 1);
  assert.equal(um.teto, 2);
  assert.equal(um.modelo, "modelo-medio");
  assert.match(um.pedido.split("\n")[0], /^Rode o \/revisar-plano do C, rodada 1 de 2\.$/);
  assert.equal(um.nome, "C · plano · revisar-plano");
  assert.equal(rodar("revisar-plano", "--ciclo", "C", "--rodada", "2").json.nome, "C · plano · revisar-plano · r2");
  const acima = rodar("revisar-plano", "--ciclo", "C", "--rodada", "3");
  assert.equal(acima.status, 1);
  assert.match(acima.stderr, /teto-da-etapa/);
  const torta = rodar("revisar-plano", "--ciclo", "C", "--rodada", "x");
  assert.equal(torta.status, 1);
});

test("etapa: recusa etapa desconhecida, --rodada sem rodadas e falta de --ciclo", () => {
  const nada = rodar("outra", "--ciclo", "C");
  assert.equal(nada.status, 1);
  assert.match(nada.stderr, /revisar-esboco \| escrever-plano \| revisar-plano/);
  assert.equal(rodar("revisar-esboco", "--ciclo", "C", "--rodada", "2").status, 1);
  const semCiclo = spawnSync(process.execPath, [SCRIPT, "etapa", "revisar-esboco", "--repo", RAIZ], { encoding: "utf8" });
  assert.equal(semCiclo.status, 2);
});

test("etapa: sem o campo, a lista é vazia; sem id de etapa, recusa", () => {
  const base = {
    plano: { raiz: "p", casa: () => false, ler: () => ({}), brief: () => [] },
    publicacao: [],
    caminhosProtegidos: [],
    telasProtegidasDosSteps: [],
    foraDasTelasDosSteps: [],
    carimbo: null,
    ci: null,
  };
  assert.deepEqual([...validarCodigo(base).etapasDoPlanejamento], []);
  assert.throws(() => pedidoDaEtapa({ repo: RAIZ, ciclo: "C", etapa: undefined, arvore: arvoreNoRamo("ciclo-C"), ramo: "ciclo-C" }), /etapa exige uma de/);
});

test("validarCodigo: forma das etapas", () => {
  const base = {
    plano: { raiz: "p", casa: () => false, ler: () => ({}), brief: () => [] },
    publicacao: [],
    caminhosProtegidos: [],
    telasProtegidasDosSteps: [],
    foraDasTelasDosSteps: [],
    carimbo: null,
    ci: null,
  };
  const boa = { id: "a", comando: "/a", tier: "critico", saida: "OK" };
  assert.equal(validarCodigo({ ...base, etapasDoPlanejamento: [boa, { ...boa, id: "b", rodadas: 3 }] }).etapasDoPlanejamento[1].rodadas, 3);
  for (const torta of [
    { ...boa, comando: "a" },
    { ...boa, tier: "forte" },
    { ...boa, saida: "com espaço" },
    { ...boa, rodadas: 0 },
    { ...boa, extra: 1 },
  ])
    assert.throws(() => validarCodigo({ ...base, etapasDoPlanejamento: [torta] }), /etapasDoPlanejamento/);
  assert.throws(() => validarCodigo({ ...base, etapasDoPlanejamento: [boa, boa] }), /repetido/);
  assert.throws(() => validarCodigo({ ...base, etapasDoPlanejamento: [{ ...boa, empurra: "sim" }] }), /empurra/);
  assert.throws(
    () => validarCodigo({ ...base, etapasDoPlanejamento: [{ ...boa, empurra: true }, { ...boa, id: "b", empurra: true }] }),
    /só uma etapa empurra/,
  );
});

// Hotfix etapa-coordenadas-e-esforco (17/12/2026): o pedido leva a linha `Coordenadas:` e a saída o `effort` da régua de despacho.
const ESCADA = ["low", "medium", "high"];
const DESPACHO = {
  hostDaConducao: "h1",
  especies: {},
  tipoPorClasse: {},
  escadaDoHost: () => ({ mecanico: { model: "m-barato", effort: ESCADA }, parecer: { model: "m-medio", effort: ESCADA }, critico: { model: "m-forte", effort: ESCADA } }),
};

test("etapa: o pedido traz a linha Coordenadas, no fim, sem tirar a marca do guard de repasse", () => {
  const o = rodar("revisar-esboco", "--ciclo", "TESTE-9-algo").json;
  const linhas = o.pedido.split("\n");
  assert.ok(linhas.some((l) => /^Coordenadas: estrago=desfaz_no_git\/ramo_do_ciclo · etapa=planejamento\/write_plan · quem_decide=engenharia\/operador_da_sessao · o_que_toca=harness$/.test(l)), o.pedido);
  assert.match(o.pedido, /^Rode o \S+ do \S+\.\n\nContrato de retorno \(a sessão que te criou é @parent; fale com ela por send_message\):\n/);
});

test("etapa: as coordenadas seguem o comando (esboço, plano, revisão do plano)", () => {
  assert.equal(coordenadasDaEtapa("/draft-review").etapa, "desenho/esboco");
  assert.equal(coordenadasDaEtapa("/write-plan").etapa, "planejamento/write_plan");
  assert.equal(coordenadasDaEtapa("/plan-review").etapa, "planejamento/plan_review");
});

test("etapa: o effort vem da régua de despacho, nunca inventado", () => {
  const arvore = arvoreNoRamo("ciclo-C");
  const critico = pedidoDaEtapa({ repo: RAIZ, ciclo: "C", etapa: "revisar-esboco", arvore, ramo: "ciclo-C", despacho: DESPACHO });
  assert.ok(ESCADA.includes(critico.effort), String(critico.effort));
  const parecer = pedidoDaEtapa({ repo: RAIZ, ciclo: "C", etapa: "revisar-plano", rodada: 1, arvore, ramo: "ciclo-C", despacho: DESPACHO });
  assert.ok(ESCADA.includes(parecer.effort));
  const herda = pedidoDaEtapa({ repo: RAIZ, ciclo: "C", etapa: "escrever-plano", arvore, ramo: "ciclo-C", despacho: DESPACHO });
  assert.equal(herda.effort, null);
  const sem = pedidoDaEtapa({ repo: RAIZ, ciclo: "C", etapa: "revisar-esboco", arvore, ramo: "ciclo-C", despacho: null });
  assert.equal(sem.effort, null);
  assert.match(sem.avisoDoDespacho, /despachoDoProjeto/);
});

test("etapa que empurra: o pedido manda carimbar antes do push; a que não empurra, não", () => {
  const empurra = rodar("revisar-plano", "--ciclo", "TESTE-9-algo").json;
  assert.match(empurra.pedido, /Antes de empurrar, carimbe o último commit que não seja só prosa/);
  assert.match(empurra.pedido, /nunca à mão/);
  const nao = rodar("revisar-esboco", "--ciclo", "TESTE-9-algo").json;
  assert.doesNotMatch(nao.pedido, /carimbe/);
});

test("etapa com contexto: vai no fim do pedido, e o porteiro segue reconhecendo a etapa", async () => {
  const arquivo = path.join(pastaTemporaria("etapa-contexto-"), "contexto.md");
  writeFileSync(arquivo, "\nO operador escolheu a 2a.\nA revisão anterior deixou dois avisos.\n");
  const sem = rodar("revisar-plano", "--ciclo", "C").json.pedido;
  const com = rodar("revisar-plano", "--ciclo", "C", "--contexto-arquivo", arquivo).json.pedido;
  assert.equal(com, `${sem}\n\nContexto de quem te criou (não muda o contrato acima):\nO operador escolheu a 2a.\nA revisão anterior deixou dois avisos.`);
  const { papelDaConducao } = await import("../../../hooks/despacho-guard.js");
  assert.equal(papelDaConducao(com), "etapa");
  // Contraprova: contexto antes do contrato faria a etapa passar por sessão avulsa.
  assert.notEqual(papelDaConducao(`O operador escolheu a 2a.\n\n${sem}`), "etapa");
});

test("etapa: contexto vazio, ausente ou sem caminho recusa, nunca nasce calada sem ele", () => {
  const vazio = path.join(pastaTemporaria("etapa-contexto-"), "vazio.md");
  writeFileSync(vazio, " \n");
  for (const [args, erro] of [
    [["--contexto-arquivo", vazio], /contexto-vazio/],
    [["--contexto-arquivo", `${vazio}.nao-existe`], /contexto-ilegivel/],
    [["--contexto-arquivo"], /exige o caminho/],
    [[`--contexto-arquivo=${vazio}`], /a forma é --contexto-arquivo/],
    [["--contexto", vazio], /a forma é --contexto-arquivo/],
  ]) {
    const r = rodar("revisar-esboco", "--ciclo", "C", ...args);
    assert.equal(r.status, 1);
    assert.match(r.stderr, erro);
  }
});
