// regra.test.mjs — a regra de despacho do corpo (VEGA-40 T2; AC-VEGA40-1, AC-VEGA40-2, AC-VEGA40-3).
// Adaptador falso: a regra é do corpo e não depende da Sistoli.
import { test } from "node:test";
import assert from "node:assert/strict";
import { regraDoDespacho, escadaDaCelula } from "../regra.mjs";

const ESCADA = ["low", "medium", "high", "xhigh", "max"];
const MAPAS = {
  claude: {
    mecanico: { model: "haiku", effort: ESCADA },
    parecer: { model: "sonnet", effort: ESCADA },
    critico: { model: "opus", effort: ESCADA },
    inherit: { model: "inherit", effort: null },
  },
  fixo: {
    mecanico: { model: "m-barato", effort: null, effort_fonte: "slug sem nível" },
    parecer: { model: "m-medio", effort: "medium" },
    critico: { model: "m-forte", effort: "high" },
  },
  curto: {
    mecanico: { model: "c1", effort: ["low", "medium"] },
    parecer: { model: "c2", effort: ["low", "medium"] },
    critico: { model: "c3", effort: ["medium", "high"] },
  },
};
const adaptador = {
  // C8 é espécie sem tipo: a contraprova de "classe sem tipo de trabalho" (T3, revisão da F0).
  especies: { o_que_toca: { harness: ["C5", "C8", "C9"], prosa: ["C7"], tela: ["C4"] } },
  tipoPorClasse: { C5: "mecanico", C7: "julgamento", C9: "mecanico_com_brief_longo", C4: "execucao_de_plano_revisado" },
  escadaDoHost: (host) => MAPAS[host],
};
const coord = (estrago, o_que_toca = "harness") => ({ estrago, etapa: "execucao/task", quem_decide: "engenharia/operador_da_sessao", o_que_toca });
const par = (r) => [r.tier, r.modelo, r.esforco];

// papel × estrago × tentativa → [tier, modelo, esforço] no host claude, sem classe (tipo do papel).
const TABELA = [
  ["executor", "desfaz_no_git/ramo_do_ciclo", 1, ["parecer", "sonnet", "medium"]],
  ["executor", "desfaz_no_git/ramo_do_ciclo", 2, ["parecer", "sonnet", "high"]],
  ["executor", "desfaz_no_git/ramo_do_ciclo", 3, ["critico", "opus", "medium"]],
  ["executor", "desfaz_no_git", 1, ["parecer", "sonnet", "medium"]],
  ["executor", "nao_volta/publicacao", 1, ["critico", "opus", "medium"]],
  ["executor", "nao_volta/publicacao", 2, ["critico", "opus", "high"]],
  ["executor", "nao_volta/publicacao", 3, ["critico", "opus", "xhigh"]],
  ["executor", "do_medico/laudo_assinado", 1, ["critico", "opus", "medium"]],
  ["executor", "do_medico/laudo_assinado", 2, ["critico", "opus", "high"]],
  ["executor", "do_medico/laudo_assinado", 3, ["critico", "opus", "xhigh"]],
  ["subagente", "desfaz_no_git/arquivo_local", 1, ["parecer", "sonnet", "medium"]],
  ["subagente", "nao_volta/banco_de_producao", 1, ["critico", "opus", "medium"]],
  ["subagente", "desfaz_no_git/arquivo_local", 2, ["parecer", "sonnet", "medium"]],
  ["estagio", "desfaz_no_git/arquivo_local", 1, ["parecer", "sonnet", "medium"]],
  ["estagio", "do_medico/caminho_clinico", 1, ["critico", "opus", "medium"]],
];

for (const [papel, estrago, tentativa, esperado] of TABELA) {
  test(`${papel} · ${estrago} · tentativa ${tentativa} → ${esperado.join("/")}`, () => {
    const r = regraDoDespacho({ papel, coordenadas: coord(estrago), tentativa, host: "claude", adaptador });
    assert.deepEqual(par(r), esperado);
    assert.ok(r.motivo.length > 0);
  });
}

test("maestra nasce em opus com esforço baixo", () => {
  const r = regraDoDespacho({ papel: "maestra", host: "claude", adaptador });
  assert.deepEqual(par(r), ["critico", "opus", "low"]);
  const herdeira = regraDoDespacho({ papel: "maestra", host: "claude", adaptador, pai: { modelo: "sonnet" } });
  assert.deepEqual(par(herdeira), par(r));
});

test("condutora nasce em opus com esforço baixo", () => {
  assert.deepEqual(par(regraDoDespacho({ papel: "condutora", host: "claude", adaptador })), ["critico", "opus", "low"]);
});

test("condutora com a fase falhada sobe um degrau de esforço no mesmo modelo", () => {
  assert.deepEqual(par(regraDoDespacho({ papel: "condutora", host: "claude", adaptador, faseFalhou: true })), ["critico", "opus", "medium"]);
});

test("executor segue a faixa de hoje", () => {
  const r = (estrago) => par(regraDoDespacho({ papel: "executor", coordenadas: coord(estrago), host: "claude", adaptador }));
  assert.deepEqual(r("desfaz_no_git"), ["parecer", "sonnet", "medium"]);
  assert.deepEqual(r("nao_volta/publicacao"), ["critico", "opus", "medium"]);
});

test("a etapa do planejamento nasce no parecer ou no critico, em medium", () => {
  assert.deepEqual(par(regraDoDespacho({ papel: "etapa", host: "claude", adaptador })), ["parecer", "sonnet", "medium"]);
  assert.deepEqual(par(regraDoDespacho({ papel: "etapa", host: "claude", adaptador, faseFalhou: true })), ["critico", "opus", "medium"]);
});

test("o mesmo par para dois pais em modelos diferentes", () => {
  const base = { papel: "executor", coordenadas: coord("desfaz_no_git/ramo_do_ciclo", "harness/C5"), tentativa: 2, host: "claude", adaptador };
  const sobOpus = regraDoDespacho({ ...base, pai: { modelo: "opus" }, modeloDoPai: "opus" });
  const sobHaiku = regraDoDespacho({ ...base, pai: { modelo: "haiku" }, modeloDoPai: "haiku" });
  assert.deepEqual(sobOpus, sobHaiku);
  assert.deepEqual(par(sobOpus), ["parecer", "sonnet", "medium"]);
});

test("o tipo de trabalho da classe dá o esforço de partida", () => {
  const r = (toca, extra = {}) => par(regraDoDespacho({ papel: "executor", coordenadas: coord("desfaz_no_git", toca), host: "claude", adaptador, ...extra }));
  assert.deepEqual(r("harness/C5"), ["parecer", "sonnet", "low"]);
  assert.deepEqual(r("harness/C9"), ["parecer", "sonnet", "medium"]);
  assert.deepEqual(r("prosa/C7"), ["parecer", "sonnet", "high"]);
  assert.deepEqual(r("tela/C4"), ["parecer", "sonnet", "medium"]);
  assert.deepEqual(r("harness/C5", { tipo: "julgamento" }), ["parecer", "sonnet", "high"], "o tipo declarado vence o da classe");
});

test("a escada do host manda: nível fixo não sobe, nulo sai nulo com a razão, topo é teto", () => {
  const fixo = (tentativa, estrago = "desfaz_no_git") => regraDoDespacho({ papel: "executor", coordenadas: coord(estrago), tentativa, host: "fixo", adaptador });
  assert.deepEqual(par(fixo(1)), ["parecer", "m-medio", "medium"]);
  assert.deepEqual(par(fixo(2)), ["parecer", "m-medio", "medium"]);
  assert.match(fixo(2).motivo, /no topo/);
  assert.deepEqual(par(fixo(3)), ["critico", "m-forte", "high"]);
  const mec = regraDoDespacho({ papel: "executor", coordenadas: coord("desfaz_no_git", "harness/C5"), host: "fixo", adaptador, tipo: "mecanico" });
  assert.deepEqual(par(mec), ["parecer", "m-medio", "medium"], "partida low fora da escada fixa: o primeiro nível acima");
  const curto = regraDoDespacho({ papel: "executor", coordenadas: coord("nao_volta/publicacao"), tentativa: 3, host: "curto", adaptador });
  assert.deepEqual(par(curto), ["critico", "c3", "high"]);
  const nulo = { ...adaptador, escadaDoHost: () => ({ parecer: { model: "x", effort: null, effort_fonte: "slug sem nível" } }) };
  const r = regraDoDespacho({ papel: "executor", coordenadas: coord("desfaz_no_git"), host: "h", adaptador: nulo });
  assert.equal(r.esforco, null);
  assert.match(r.motivo, /slug sem nível/);
});

// D-VEGA40-12: host cujo mapa não nomeia modelo (o Codex) — o modelo sai nulo e a 3ª tentativa sobe
// só o esforço, sem trocar de tier. Contraprova: mapa com um tier nomeado e outro nulo segue recusado.
test("host que escolhe o modelo: modelo nulo e a terceira sobe só o esforço", () => {
  const conta = {
    mecanico: { model: null, model_fonte: "conta", effort: null, effort_fonte: "sem medição" },
    parecer: { model: null, model_fonte: "conta", effort: ["low", "medium", "high", "xhigh"] },
    critico: { model: null, model_fonte: "conta", effort: "high" },
  };
  const ad = { ...adaptador, escadaDoHost: () => conta };
  const exec = (tentativa, estrago = "desfaz_no_git") => regraDoDespacho({ papel: "executor", coordenadas: coord(estrago), tentativa, host: "conta", adaptador: ad });
  assert.deepEqual(par(exec(1)), ["parecer", null, "medium"]);
  assert.match(exec(1).motivo, /o modelo fica com o host conta/);
  assert.deepEqual(par(exec(2)), ["parecer", null, "high"]);
  assert.deepEqual(par(exec(3)), ["parecer", null, "xhigh"], "a terceira não sobe de tier: dois degraus de esforço");
  assert.match(exec(3).motivo, /sobe só o esforço/);
  assert.deepEqual(par(exec(3, "nao_volta/publicacao")), ["critico", null, "high"]);
  const misto = { ...adaptador, escadaDoHost: () => ({ ...conta, parecer: { model: "m", effort: "medium" } }) };
  assert.throws(() => regraDoDespacho({ papel: "maestra", host: "misto", adaptador: misto }), /sem modelo para o tier critico/);
  // Mapa com model nulo em todos os tiers mas sem a declaração (chave perdida): quebrado, não "da conta".
  for (const t of ["mecanico", "parecer", "critico"]) {
    const semDeclarar = { ...adaptador, escadaDoHost: () => ({ ...conta, [t]: { ...conta[t], model_fonte: undefined } }) };
    assert.throws(() => regraDoDespacho({ papel: "maestra", host: "quebrado", adaptador: semDeclarar }), /sem modelo para o tier critico/, `sem model_fonte em ${t}`);
  }
});

test("recusa entrada que a regra não decide", () => {
  assert.throws(() => regraDoDespacho({ papel: "operaria", host: "claude", adaptador }), /papel inexistente/);
  assert.throws(() => regraDoDespacho({ papel: "executor", host: "claude", adaptador }), /sem a coordenada estrago/);
  assert.throws(() => regraDoDespacho({ papel: "executor", coordenadas: coord("desfaz_no_git"), tentativa: 4, host: "claude", adaptador }), /terceira falha/);
  assert.throws(() => regraDoDespacho({ papel: "executor", coordenadas: coord("desfaz_no_git"), tentativa: 0, host: "claude", adaptador }), /tentativa inválida/);
  assert.throws(() => regraDoDespacho({ papel: "maestra", host: "sem", adaptador }), /sem modelo para o tier critico/);
  assert.throws(() => regraDoDespacho({ papel: "maestra", host: "claude", adaptador, tipo: "palpite" }), /tipo de trabalho inexistente/);
});

// T3 (revisão da F0): coordenada ou classe que a régua não conhece lança; nunca cai no tier
// ou no esforço mais barato com motivo de decisão legítima.
test("estrago, classe e tipo fora da régua lançam em vez de cair no parecer", () => {
  const exec = (coordenadas, extra = {}) => () => regraDoDespacho({ papel: "executor", coordenadas, host: "claude", adaptador, ...extra });
  assert.throws(exec(coord("nao-volta/publicacao")), /gênero inexistente "nao-volta"/);
  assert.throws(exec(coord("Nao_volta")), /gênero inexistente/);
  assert.throws(exec(coord("nao_volta/laudo_inventado")), /espécie "laudo_inventado" fora do gênero nao_volta/);
  assert.throws(exec(coord("desfaz_no_git", "harness/c5")), /espécie "c5" fora do gênero harness/);
  assert.throws(exec(coord("desfaz_no_git", "harness/C8")), /classe "C8" sem tipo de trabalho/);
  assert.doesNotThrow(exec(coord("desfaz_no_git", "harness/C8"), { tipo: "mecanico" }), "o tipo declarado dispensa o da classe");
  const torto = { ...adaptador, tipoPorClasse: { ...adaptador.tipoPorClasse, C5: "julgamneto" } };
  assert.throws(() => regraDoDespacho({ papel: "executor", coordenadas: coord("desfaz_no_git", "harness/C5"), host: "claude", adaptador: torto }), /tipo de trabalho inexistente "julgamneto" \(da classe C5\)/);
});

test("escadaDaCelula lê lista, texto e nulo", () => {
  assert.deepEqual(escadaDaCelula({ effort: ESCADA }), ESCADA);
  assert.deepEqual(escadaDaCelula({ effort: "high" }), ["high"]);
  assert.deepEqual(escadaDaCelula({ effort: null }), []);
  assert.deepEqual(escadaDaCelula(undefined), []);
});
