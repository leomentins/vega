/**
 * aviso-so-verdadeiro.test.mjs — o celular só recebe pergunta que segue esperando o operador dele
 * (hotfix vega-aviso-so-verdadeiro, 23/12/2026). Fixtures sintéticas, sem banco nem rede.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { BOTOES } from "../botoes.mjs";
import * as logEventos from "../log-eventos.mjs";
import * as vigia from "../vigia.mjs";
import { cabecalhoAscii, checarTodos, cicloFantasma, duracaoLegivel, montarAvisoAgrupado, montarAvisoDePergunta, operadorFalouDepois } from "../vigia-de-fora.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const T0 = Date.parse("2026-12-22T12:00:00.000Z");
const em = (min) => new Date(T0 + min * 60_000).toISOString();
const P = "p-aaaaaaaaaaaaaaaa";
const DEPOIS = BOTOES.carenciaPerguntaMin + 1;
const pastaTmp = (t) => {
  const p = pastaTemporaria("aviso-verdadeiro-");
  t.after(() => rmSync(p, { recursive: true, force: true }));
  return p;
};
const canal = (t) => {
  const cfg = pastaTmp(t);
  const arquivoModo = path.join(cfg, "modo");
  const arquivoTopico = path.join(cfg, "topico");
  writeFileSync(arquivoModo, "ligado\n");
  writeFileSync(arquivoTopico, "topico-de-teste\n");
  const enviados = [];
  const limpos = [];
  return { arquivoModo, arquivoTopico, enviados, limpos, enviar: async (a) => (enviados.push(a), { ok: true, motivo: null }), limpar: async (a) => (limpos.push(a.sequencia), { ok: true, motivo: null }) };
};
const base = { repo: "/repo", dono: "ana", encerrado: () => false, falou: async () => false, respondidasDe: async () => new Set() };
const aberta = (extra = {}) => ({ pergunta_id: P, ciclo: null, aberta_em: em(0), sessao: "s-1", dono: "ana", ...extra });

test("pergunta de ciclo encerrado, de outro operador ou já vista na conversa não avisa; a viva avisa", async (t) => {
  const casos = [
    [{ ciclo: "TESTE-7" }, { encerrado: (_r, c) => c === "TESTE-7" }, "ciclo-encerrado"],
    [{ dono: "bia", papel: "operador" }, {}, "de-outro-operador"],
    [{ dono: "bia", papel: "arquitetura" }, {}, null],
    [{ dono: "bia" }, {}, null],
    [{}, { falou: async () => true }, "operador-ja-esteve-na-sessao"],
    [{ ciclo: "TESTE-8" }, {}, null],
  ];
  for (const [pergunta, troca, motivo] of casos) {
    const c = canal(t);
    const r = await checarTodos({ ...base, pastaDoLog: pastaTmp(t), agora: em(DEPOIS), ...c, abertasDe: async () => [aberta(pergunta)], ...troca });
    assert.deepEqual(r.mortas, motivo ? [{ pergunta_id: P, motivo }] : []);
    assert.equal(c.enviados.length, motivo ? 0 : 1, String(motivo));
  }
});

test("o id curto do registro casa o ciclo encerrado que tem log com o slug", async (t) => {
  const pasta = pastaTmp(t);
  const c = canal(t);
  logEventos.registrar(vigia.sinalDeVida({ ciclo: "TESTE-7-com-slug", estado: "ci", intervaloMin: 33, agora: em(0) }), { procedencia: "observado", quando: em(0), pasta });
  const r = await checarTodos({ ...base, pastaDoLog: pasta, agora: em(DEPOIS), ...c, encerrado: (_r, x) => x === "TESTE-7-com-slug", abertasDe: async () => [aberta({ ciclo: "TESTE-7" }), aberta({ pergunta_id: "p-bbbbbbbbbbbbbbbb", ciclo: "TESTE-70" })] });
  assert.deepEqual(r.mortas, [{ pergunta_id: P, motivo: "ciclo-encerrado" }]);
  assert.equal(c.enviados.length, 1, "TESTE-70 não é TESTE-7");
});

test("a pergunta avisada que deixa de esperar some do celular uma vez; com o registro fora do ar nada se limpa", async (t) => {
  const pasta = pastaTmp(t);
  const c = canal(t);
  const passar = (min, abertasDe, troca = {}) => checarTodos({ ...base, pastaDoLog: pasta, agora: em(min), ...c, abertasDe, ...troca });
  await passar(DEPOIS, async () => [aberta()]);
  assert.equal(c.enviados.length, 1);
  await passar(DEPOIS + 5, async () => {
    throw new Error("banco fora");
  });
  assert.equal(c.limpos.length, 0);
  const r = await passar(DEPOIS + 10, async () => [aberta()], { falou: async () => true });
  assert.deepEqual(r.limpos, [P]);
  assert.deepEqual(c.limpos, [c.enviados[0].sequencia], "limpa a mesma sequência do aviso");
  await passar(DEPOIS + 15, async () => []);
  assert.equal(c.limpos.length, 1);
  // avisada de novo depois da limpeza (vigia antiga rodando ao lado): limpa de novo
  logEventos.registrar({ acao: vigia.ACAO_AVISO, ciclo: P, estado: "pergunta", ref: P, vezes: 2 }, { procedencia: "observado", quando: em(DEPOIS + 20), pasta: vigia.pastaDaVigia(pasta) });
  await passar(DEPOIS + 25, async () => []);
  await passar(DEPOIS + 30, async () => []);
  assert.equal(c.limpos.length, 2);
});

test("o aviso de grupo só sai do celular quando a última pergunta dele morre", async (t) => {
  const pasta = pastaTmp(t);
  const c = canal(t);
  const Q = "p-bbbbbbbbbbbbbbbb";
  const passar = (min, ...ids) => checarTodos({ ...base, pastaDoLog: pasta, agora: em(min), ...c, abertasDe: async () => ids.map((pergunta_id) => aberta({ pergunta_id })) });
  await passar(DEPOIS, P, Q);
  assert.equal(c.enviados.length, 1, "um aviso para as duas");
  assert.deepEqual((await passar(DEPOIS + 5, Q)).limpos, []);
  assert.equal(c.limpos.length, 0, "a primeira morreu, a segunda ainda precisa do aviso");
  await passar(DEPOIS + 10);
  assert.ok(c.limpos.length >= 1 && c.limpos.every((q) => q === c.enviados[0].sequencia));
});

test("pergunta avisada cujo ciclo ganha log segue viva: o aviso dela não sai do celular", async (t) => {
  const pasta = pastaTmp(t);
  const c = canal(t);
  const abertasDe = async () => [aberta({ ciclo: "TESTE-9-novo" })];
  await checarTodos({ ...base, pastaDoLog: pasta, agora: em(DEPOIS), ...c, abertasDe });
  logEventos.registrar(vigia.sinalDeVida({ ciclo: "TESTE-9-novo", estado: "livre", intervaloMin: 26, agora: em(DEPOIS + 1) }), { procedencia: "observado", quando: em(DEPOIS + 1), pasta });
  await checarTodos({ ...base, pastaDoLog: pasta, agora: em(DEPOIS + 5), ...c, abertasDe });
  assert.equal(c.limpos.length, 0);
});

test("membro de grupo que passou ao log do ciclo, ou que trocou de identidade, ainda segura o aviso do grupo", async (t) => {
  const NOVO = "TESTE-9-novo";
  const Q = "p-bbbbbbbbbbbbbbbb";
  {
    const pasta = pastaTmp(t);
    const c = canal(t);
    const passar = (min, ...abertas) => checarTodos({ ...base, pastaDoLog: pasta, agora: em(min), ...c, abertasDe: async () => abertas });
    const doCiclo = aberta({ pergunta_id: Q, ciclo: NOVO });
    await passar(DEPOIS, aberta(), doCiclo);
    logEventos.registrar(vigia.sinalDeVida({ ciclo: NOVO, estado: "livre", intervaloMin: 26, agora: em(DEPOIS + 1) }), { procedencia: "observado", quando: em(DEPOIS + 1), pasta });
    await passar(DEPOIS + 5, doCiclo);
    assert.equal(c.enviados.length, 1);
    assert.equal(c.limpos.length, 0, "o ciclo ganhou log e a pergunta dele segue no grupo");
  }
  {
    const pasta = pastaTmp(t);
    const c = canal(t);
    const passar = (min, ...abertas) => checarTodos({ ...base, pastaDoLog: pasta, agora: em(min), ...c, abertasDe: async () => abertas });
    logEventos.registrar({ acao: "perguntar", ciclo: NOVO, motivo: "ci-vermelho" }, { procedencia: "intencao", quando: em(0), pasta });
    await passar(DEPOIS, aberta());
    logEventos.registrar({ acao: "pergunta", ciclo: NOVO, motivo: "ci-vermelho", decisao: "d-1111111111111111", destinatario: "operador", textoSha256: "a".repeat(64) }, { procedencia: "intencao", quando: em(DEPOIS + 1), pasta });
    await passar(DEPOIS + 5);
    assert.equal(c.enviados.length, 1);
    assert.equal(c.limpos.length, 0, "a identidade mudou, a pergunta é a mesma");
  }
});

test("pergunta que a condução deixou para trás sai do celular; com pendência no registro, ou sem leitura inteira dele, fica", async (t) => {
  const CV = "TESTE-9-novo";
  const D1 = "d-1111111111111111";
  const casos = [
    [{ abertasDe: async () => [] }, false, 1],
    [{ abertasDe: async () => [aberta({ ciclo: CV })] }, false, 0],
    [{ abertasDe: async () => [aberta({ ciclo: "TESTE-9" })], falou: async () => true }, false, 0],
    [{ abertasDe: async () => { throw new Error("banco fora"); } }, false, 0],
    [{ abertasDe: async () => [], registroInteiro: false }, false, 0],
    [{ abertasDe: async () => [aberta({ ciclo: CV })] }, true, 1],
  ];
  for (const [registro, fechou, limpos] of casos) {
    const pasta = pastaTmp(t);
    const c = canal(t);
    const passar = (min, troca = {}) => checarTodos({ ...base, pastaDoLog: pasta, agora: em(min), ...c, registroInteiro: true, ...registro, ...troca });
    logEventos.registrar({ acao: "pergunta", ciclo: CV, motivo: "ci-vermelho", decisao: D1, destinatario: "operador", textoSha256: "a".repeat(64) }, { procedencia: "intencao", quando: em(0), pasta });
    await passar(DEPOIS);
    await passar(DEPOIS + 5);
    assert.equal(c.enviados.length, 1);
    assert.equal(c.limpos.length, 0, "enquanto é a pergunta atual, fica");
    logEventos.registrar(vigia.sinalDeVida({ ciclo: CV, estado: "livre", intervaloMin: 26, agora: em(DEPOIS + 10) }), { procedencia: "observado", quando: em(DEPOIS + 10), pasta });
    const troca = fechou ? { encerrado: () => true } : {};
    await passar(DEPOIS + 15, troca);
    await passar(DEPOIS + 20, troca);
    assert.equal(c.limpos.length, limpos);
  }
});

test("pergunta autorizada sem sinal de vida explícito: a condução abriu a task seguinte, e o aviso sai", async (t) => {
  const pasta = pastaTmp(t);
  const c = canal(t);
  const CV = "TESTE-9-novo";
  const g = (saida, min) => logEventos.registrar({ ciclo: CV, fase: "F1", ...saida }, { procedencia: "intencao", quando: em(min), pasta });
  const passar = (min) => checarTodos({ ...base, pastaDoLog: pasta, agora: em(min), ...c, abertasDe: async () => [], registroInteiro: true });
  g({ acao: "perguntar", motivo: "plano-mudou" }, 0);
  g({ acao: "pergunta", motivo: "plano-mudou", decisao: "d-1111111111111111", destinatario: "operador", textoSha256: "a".repeat(64) }, 0);
  await passar(DEPOIS);
  await passar(DEPOIS + 5);
  assert.deepEqual([c.enviados.length, c.limpos.length], [1, 0]);
  g({ acao: "abrir", task: "T4", tentativa: 1 }, DEPOIS + 10);
  await passar(DEPOIS + 15);
  assert.deepEqual(c.limpos, [c.enviados[0].sequencia]);
});

test("respondida com a condução já adiante sai mesmo com outra pergunta do ciclo aberta no registro; sem resposta, fica", async (t) => {
  const CV = "TESTE-9-novo";
  const D1 = "d-1111111111111111";
  for (const respondida of [true, false]) {
    const pasta = pastaTmp(t);
    const c = canal(t);
    const g = (saida, min) => logEventos.registrar({ ciclo: CV, fase: "F1", ...saida }, { procedencia: "intencao", quando: em(min), pasta });
    const passar = (min, ids = []) => checarTodos({ ...base, pastaDoLog: pasta, agora: em(min), ...c, abertasDe: async () => [aberta({ ciclo: CV })], respondidasDe: async () => new Set(ids) });
    g({ acao: "pergunta", motivo: "plano-mudou", decisao: D1, destinatario: "operador", textoSha256: "a".repeat(64) }, 0);
    await passar(DEPOIS);
    g({ acao: "abrir", task: "T4", tentativa: 1 }, DEPOIS + 10);
    await passar(DEPOIS + 15, respondida ? [D1] : []);
    assert.deepEqual([c.enviados.length, c.limpos.length], [1, respondida ? 1 : 0]);
  }
});

test("filtro que quebra numa pergunta não a cala, não derruba as outras e deixa o motivo no log", async (t) => {
  const pasta = pastaTmp(t);
  const c = canal(t);
  const r = await checarTodos({ ...base, pastaDoLog: pasta, agora: em(DEPOIS), ...c, abertasDe: async () => [aberta(), aberta({ pergunta_id: "p-bbbbbbbbbbbbbbbb" })], falou: async (a) => { if (a.pergunta_id === P) throw Object.assign(new Error("x"), { code: "EACCES" }); return false; } });
  assert.equal(r.motivoRegistro, undefined);
  assert.equal(r.ciclos.filter((x) => x.enviado).length, 2);
  const doLog = logEventos.lerLog(logEventos.arquivoDoLog(P, vigia.pastaDaVigia(pasta)));
  assert.ok(doLog.some((l) => l.atributos?.motivo === "filtro-EACCES"));
});

test("fala do operador na sessão conta só depois da abertura, e só a digitada", async (t) => {
  const arquivo = path.join(pastaTmp(t), "s.jsonl");
  const humana = (min, texto) => ({ type: "user", origin: { kind: "human" }, timestamp: em(min), message: { content: texto } });
  const outra = (min) => ({ type: "user", isMeta: true, origin: { kind: "peer" }, timestamp: em(min), message: { content: "human" } });
  const falou = (linhas) => {
    writeFileSync(arquivo, linhas.map((l) => JSON.stringify(l)).join("\n") + "\n{torta human\n");
    return operadorFalouDepois({ sessao: "s", aberta_em: em(0) }, { achar: () => arquivo });
  };
  assert.equal(await falou([humana(-5, "abre"), outra(5)]), false);
  assert.equal(await falou([humana(-5, "abre"), outra(5), humana(9, "3a")]), true);
  assert.equal(await operadorFalouDepois({ sessao: "s", aberta_em: em(0) }, { achar: () => null }), false, "sem transcript, o aviso segue");
});

test("log só de pergunta, sem ramo nem plano no git, é ciclo que não existe", (t) => {
  const raiz = pastaTmp(t);
  const g = (...a) => execFileSync("git", ["-C", raiz, ...a], { encoding: "utf8" });
  g("init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "t"], ["user.email", "t@t"], ["core.hooksPath", "/dev/null"]]) g("config", k, v);
  mkdirSync(path.join(raiz, ".agents/ciclo/teste/TESTE-2-com-plano"), { recursive: true });
  writeFileSync(path.join(raiz, ".agents/ciclo/teste/TESTE-2-com-plano/esboco.md"), "x\n");
  g("add", "-A");
  g("commit", "-q", "-m", "raiz");
  g("branch", "ciclo-TESTE-3-com-ramo");
  const pergunta = [{ linha: "evento", acao: "perguntar" }, { linha: "evento", acao: "pergunta" }, { linha: "evento", acao: "aviso-da-vigia" }];
  assert.equal(cicloFantasma(raiz, "X-1-a", pergunta), false, "sem principal do origin não há o que provar");
  g("update-ref", "refs/remotes/origin/main", "HEAD");
  assert.equal(cicloFantasma(raiz, "X-1-a", pergunta), true);
  assert.equal(cicloFantasma(raiz, "X-1-a", [...pergunta, { linha: "evento", acao: "abrir" }]), false, "condução que andou é ciclo");
  assert.equal(cicloFantasma(raiz, "TESTE-2-com-plano", pergunta), false);
  assert.equal(cicloFantasma(raiz, "TESTE-2", pergunta), false, "o id curto do ciclo que tem plano com slug");
  assert.equal(cicloFantasma(raiz, "TESTE-3-com-ramo", pergunta), false);
  assert.equal(cicloFantasma("/repo-que-nao-existe", "X-1-a", pergunta), false);
});

test("o texto do aviso se lê de relance: duração na unidade certa, sem id opaco e com acento", () => {
  assert.deepEqual([12, 59, 60, 379, 2879, 2880, 6696].map(duracaoLegivel), ["12 min", "59 min", "1 h", "6 h", "47 h", "2 dias", "4 dias"]);
  const a = montarAvisoDePergunta({ ciclo: P, silencioMin: 6696, vezes: 2 });
  assert.deepEqual([a.titulo, a.corpo], ["Pergunta aberta: sessão avulsa", "Espera a sua resposta há 4 dias. Lembrete."]);
  assert.doesNotMatch(montarAvisoAgrupado({ itens: [{ ciclo: P }, { ciclo: "TESTE-1-x", task: "T2" }] }).corpo, /p-[0-9a-f]{16}/);
  const h = cabecalhoAscii("Condução parada: X");
  assert.match(h, /^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/);
  assert.equal(Buffer.from(h.slice(10, -2), "base64").toString("utf8"), "Condução parada: X");
  assert.equal(cabecalhoAscii("Pergunta aberta: X"), "Pergunta aberta: X");
});
