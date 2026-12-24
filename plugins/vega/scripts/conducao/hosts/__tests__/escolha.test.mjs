import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { validar } from "../../adaptador.mjs";
import { andar } from "../../andar.mjs";
import { parDoDespacho } from "../../regras.mjs";
import { hostClaude } from "../claude.mjs";
import { HOST_PADRAO, REGISTRO_DE_HOSTS, hostAtual, hostDaCondutora, hostDeDestino, hostDoAmbiente, tipoDaTask } from "../escolha.mjs";

const CICLO = "X-1";
/** Registro de fixture: dois hosts com porta, para a precedência aparecer. */
const REGISTRO = { claude: hostClaude, orca: hostClaude, cursor: null };
const escada = (host) => Object.fromEntries(["mecanico", "parecer", "critico"].map((t) => [t, { model: `${host}-${t}`, effort: null }]));
const DESPACHO = { hostDaConducao: "claude", especies: { o_que_toca: { harness: ["C5", "C6"] } }, tipoPorClasse: { C5: "mecanico", C6: "julgamento" }, escadaDoHost: escada };
const COORDENADAS = { estrago: "desfaz_no_git/ramo_do_ciclo", o_que_toca: "harness/C5" };

const comAmbiente = (t, valor) => {
  const antes = process.env.SISTOLI_HOST;
  process.env.SISTOLI_HOST = valor;
  t.after(() => (antes === undefined ? delete process.env.SISTOLI_HOST : (process.env.SISTOLI_HOST = antes)));
};

test("a declaração do tipo de task vence a do ciclo e sem declaração abre no Claude", () => {
  const hosts = { ciclo: { [CICLO]: "orca" }, tipo: { mecanico: "claude" } };
  const opcoes = { hosts, registro: REGISTRO };
  assert.equal(hostDeDestino(CICLO, "mecanico", opcoes), "claude");
  assert.equal(hostDeDestino(CICLO, "julgamento", opcoes), "orca");
  assert.equal(hostDeDestino("OUTRO-1", "julgamento", opcoes), "claude");
  assert.equal(hostDeDestino(CICLO, "mecanico"), "claude");
});

test("o SISTOLI_HOST do ambiente não muda o host declarado para o tipo de task", (t) => {
  comAmbiente(t, "cursor");
  assert.equal(hostDeDestino(CICLO, "mecanico", { hosts: { tipo: { mecanico: "claude" } } }), "claude");
  assert.equal(hostDeDestino(CICLO, "mecanico"), "claude");
  const par = parDoDespacho({ despacho: DESPACHO, ciclo: CICLO, hosts: null }, { papel: "executor", coordenadas: COORDENADAS });
  assert.equal(par.modelo, "claude-parecer");
  assert.equal(hostAtual(), "cursor");
});

test("host fora do registro recusa com o motivo nas duas leituras, e o sem porta não se abre", () => {
  assert.throws(() => hostAtual({ SISTOLI_HOST: "emacs" }), { codigo: "host-fora-do-registro", message: /emacs.*SISTOLI_HOST/ });
  assert.throws(() => hostDeDestino(CICLO, null, { hosts: { ciclo: { [CICLO]: "emacs" } } }), { codigo: "host-fora-do-registro", message: /hosts\.ciclo\.X-1/ });
  assert.throws(() => hostDeDestino(CICLO, "mecanico", { hosts: { tipo: { mecanico: "cursor" } } }), { codigo: "host-sem-porta", message: /hosts\.tipo\.mecanico/ });
  assert.equal(hostAtual({}), HOST_PADRAO);
  assert.equal(hostAtual({ SISTOLI_HOST: " " }), HOST_PADRAO);
});

test("a regra de despacho lê o destino pelo tipo de trabalho da task, e a recusa chega a quem despacha", () => {
  assert.equal(tipoDaTask(COORDENADAS, DESPACHO), "mecanico");
  assert.equal(tipoDaTask({ ...COORDENADAS, o_que_toca: "harness" }, DESPACHO), "execucao_de_plano_revisado");
  assert.equal(tipoDaTask({ estrago: "x" }, DESPACHO), null);
  const ctx = { despacho: DESPACHO, ciclo: CICLO, hosts: { tipo: { mecanico: "cursor" } } };
  assert.throws(() => parDoDespacho(ctx, { papel: "executor", coordenadas: COORDENADAS }), { codigo: "host-sem-porta" });
  // A condutora não tem tipo de task: só a declaração do ciclo a alcança.
  assert.equal(parDoDespacho(ctx, { papel: "condutora" }).modelo, "claude-parecer");
});

test("a declaração confere a forma de hosts e os hosts do registro têm escada na Sistoli", () => {
  const AQUI = path.dirname(fileURLToPath(import.meta.url));
  const base = JSON.parse(readFileSync(path.join(AQUI, "..", "..", "__tests__", "fixtures", "projeto-de-teste", ".altair", "adaptador.json"), "utf8"));
  const hosts = { ciclo: { [CICLO]: "claude" }, tipo: { julgamento: "orca" } };
  assert.deepEqual(validar({ ...base, hosts }).hosts, hosts);
  assert.equal(validar(base).hosts, undefined);
  for (const [ruim, re] of [
    [[], /hosts: esperado objeto/],
    [{ task: {} }, /campo desconhecido task/],
    [{ tipo: { Mecanico: "claude" } }, /hosts\.tipo: chave desconhecida/],
    [{ ciclo: { [CICLO]: "Claude Code" } }, /esperado nome de host/],
    [{ ciclo: null }, /hosts\.ciclo: esperado objeto/],
  ])
    assert.throws(() => validar({ ...base, hosts: ruim }), re);
  assert.ok(Object.keys(REGISTRO_DE_HOSTS).includes(HOST_PADRAO));
});

test("o guard recusa em hard o SISTOLI_HOST fora do registro e deixa passar em shadow", () => {
  const raiz = spawnSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).stdout.trim();
  const guard = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "hooks", "despacho-guard.js");
  const rodar = (modo) =>
    spawnSync(process.execPath, ["-e", `require(${JSON.stringify(guard)}).executar(process.argv[1], { modos: { modelo: "${modo}", esforco: "off", coordenadas: "off" }, raiz: ${JSON.stringify(raiz)}, arquivoDoLog: require("node:os").devNull }).then((s) => { process.stdout.write(JSON.stringify([s.code, s.stderr])); })`, JSON.stringify({ tool_name: "Agent", tool_input: { prompt: "x", model: "opus" } })], { encoding: "utf8", env: { ...process.env, SISTOLI_HOST: "emacs" } });
  const [codigo, erro] = JSON.parse(rodar("hard").stdout);
  assert.equal(codigo, 2);
  assert.match(erro, /emacs.*fora do registro/);
  assert.equal(JSON.parse(rodar("shadow").stdout)[0], 0);
});

test("o host declarado para o ciclo não dá o modelo dele à condutora nem à maestra que abrem no Claude", () => {
  const ctx = { despacho: DESPACHO, ciclo: CICLO, hosts: { ciclo: { [CICLO]: "antigravity" } }, hostDaCondutora: hostDaCondutora({}) };
  const par = (papel, extra = {}) => parDoDespacho({ ...ctx, ...extra }, { papel, ...(papel === "executor" ? { coordenadas: COORDENADAS } : {}) });
  assert.deepEqual([par("executor").host, par("executor").modelo], ["antigravity", "antigravity-parecer"]);
  assert.deepEqual([par("condutora").host, par("condutora").modelo], [undefined, "claude-parecer"]);
  assert.deepEqual([par("maestra").host, par("maestra").modelo], [undefined, "claude-critico"]);
  // A condutora que roda dentro do app abre a herdeira por ele, com o modelo dele, com ou sem declaração.
  const noApp = { hostDaCondutora: hostDaCondutora({ SISTOLI_HOST: "antigravity" }), hosts: null };
  assert.deepEqual([par("condutora", noApp).host, par("condutora", noApp).modelo], ["antigravity", "antigravity-parecer"]);
  assert.equal(hostDaCondutora({ SISTOLI_HOST: "orca" }), null);
});

test("o orca está no registro e o operador o declara como destino", () => {
  assert.equal(REGISTRO_DE_HOSTS.orca.nome, "orca");
  assert.equal(hostDeDestino(CICLO, "mecanico", { hosts: { tipo: { mecanico: "orca" } } }), "orca");
  assert.equal(hostDeDestino(CICLO, null, { hosts: { ciclo: { [CICLO]: "orca" } } }), "orca");
  assert.equal(hostAtual({ SISTOLI_HOST: "orca" }), "orca");
  // A sessão do Orca leva também o sinal do Claude: o host dela é o Orca.
  assert.equal(hostDoAmbiente({ CLAUDECODE: "1", ORCA_AGENT_SESSION_ID: "s1" }), "orca");
  assert.equal(hostDoAmbiente({ CLAUDECODE: "1" }), "claude");
});

test("o antigravity está no registro e recusa task de publicação como destino", (t) => {
  const app = REGISTRO_DE_HOSTS.antigravity;
  assert.deepEqual([app.nome, app.semPublicacao, app.adota], ["antigravity", true, true]);
  assert.equal(hostDeDestino(CICLO, "mecanico", { hosts: { tipo: { mecanico: "antigravity" } } }), "antigravity");
  assert.equal(hostDeDestino(CICLO, null, { hosts: { ciclo: { [CICLO]: "antigravity" } } }), "antigravity");
  assert.equal(hostAtual({ SISTOLI_HOST: "antigravity" }), "antigravity");
  assert.equal(hostDoAmbiente({ SISTOLI_AGENTE: "antigravity" }), "antigravity");

  // Se a recusa falhar, o host é consultado: o ssh de mentira impede que o teste alcance um PC.
  const antes = process.env.SISTOLI_ANTIGRAVITY_SSH;
  process.env.SISTOLI_ANTIGRAVITY_SSH = "/nao/existe";
  t.after(() => (antes === undefined ? delete process.env.SISTOLI_ANTIGRAVITY_SSH : (process.env.SISTOLI_ANTIGRAVITY_SSH = antes)));
  const gravados = [];
  const rodar = (hosts, instancia) =>
    andar({
      proximo: () => ({ acao: "abrir", nonce: "n1", fase: "F1", tarefas: [{ task: "T1", tentativa: 1, nonce: "t1", modelo: "Gemini Helium High", esforco: "high" }] }),
      executar: () => assert.fail("o lote não é passo"),
      registro: { feito: () => false, falhas: () => 0, emitido: () => false, gravar: (...a) => gravados.push(a) },
      hostDaTarefa: () => hostDeDestino(CICLO, "mecanico", { hosts }),
      abrirNoDestino: () => assert.fail("task recusada não se prepara"),
      instanciaDaTask: () => instancia,
    });
  for (const hosts of [{ ciclo: { [CICLO]: "antigravity" } }, { tipo: { mecanico: "antigravity" } }]) {
    assert.match(rodar(hosts, { publicacao: ["db push"], simProprio: null }).falhas[0].motivo, /publica \(db push\) e o host antigravity não abre publicação/);
    assert.match(rodar(hosts, { publicacao: [], simProprio: "caminho-clinico" }).falhas[0].motivo, /sim provado noutro app/);
  }
});
