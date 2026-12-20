// validar-antes-de-gravar.test.mjs — VEGA-42 T7 (AC-VEGA42-2, AC-VEGA42-5). Peça do corpo da fábrica:
// só os dublês de `dubles.mjs`. O verbo da pergunta valida antes de gravar: o `--ciclo` do `abrir`
// vai ao envelope; a resposta na forma que a `maestra.md` ensina é a que o pareador prova; o rótulo D
// é lido contra a pergunta citada, nunca contra o número solto de outra, mais nova.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { abrir, chaveDosFlags, principal, registroGit } from "../comando.mjs";
import { tabelaPadrao } from "../destinatarios.mjs";
import { aberturaDoRegistro, parearPorNumero } from "../pareador.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { COORDENADAS_DE_TESTE, pecasDuble } from "./dubles.mjs";

const C = "VEGA-42-passe-que-conserta";
const T0 = "2026-12-19T10:00:00.000Z";
const T1 = "2026-12-19T11:00:00.000Z";
const T2 = "2026-12-19T12:00:00.000Z";
const ITEM = (numero) => ({ titulo: `decisao ${numero}`, contexto: "contexto curto", opcoes: [{ texto: "re-planejar a task", pro: "ganho", contra: "custo" }, { texto: "parar a fase", pro: "ganho", contra: "custo" }], recomendada: "a", motivo: "motivo curto", coordenadas: COORDENADAS_DE_TESTE });
let n = 0;
const entradaDe = (numero, extra = {}) => ({
  sessao: `zz-test-validar-${++n}`,
  pergunta: { numero, assunto: "assunto", papel: "operador", has_patient_data: false, itens: [ITEM(numero)] },
  ...extra,
});

describe("abrir valida antes de gravar", () => {
  test("abrir com ciclo grava o ciclo no envelope da pergunta", async () => {
    const registro = registroGit({ arquivo: "decisoes/decisoes.jsonl", pecas: pecasDuble().pecas });
    // O caminho da linha de comando: `--ciclo` entra na chave da entrada (chaveDosFlags) e o `abrir` a lê.
    const entrada = chaveDosFlags(entradaDe(7), { ciclo: C });
    const r = await abrir(entrada, { registro, destinatarios: tabelaPadrao(), carimbo: T0 });
    const ab = (await registro.ler({ pergunta_id: r.pergunta_id })).eventos.find((e) => e.evento === "abertura");
    assert.equal(ab.ciclo, C);
  });

  test("abrir por linha de comando com --ciclo grava o ciclo no envelope", async () => {
    const dir = pastaTemporaria("validar-");
    mkdirSync(dir, { recursive: true });
    const arquivo = path.join(dir, "entrada.json");
    writeFileSync(arquivo, JSON.stringify(entradaDe(8, { sessao: "zz-test-validar-cli" })));
    const registro = registroGit({ arquivo: "decisoes/decisoes.jsonl", pecas: pecasDuble().pecas });
    const saida = [];
    const code = await principal(["abrir", "--arquivo", arquivo, "--ciclo", C, "--json", "--repo", dir], { registro, stdout: { write: (s) => saida.push(s) }, stderr: { write: (s) => saida.push(s) } });
    assert.equal(code, 0, saida.join(""));
    const { pergunta_id } = JSON.parse(saida.join(""));
    const ab = (await registro.ler({ pergunta_id })).eventos.find((e) => e.evento === "abertura");
    assert.equal(ab.ciclo, C);
  });
});

describe("a forma da resposta que a maestra.md ensina", () => {
  // `doRegistro: false`: o bloco saiu neste transcript (a marca), que é o caso da maestra e da condutora.
  const abertura = (pergunta_id, numero, carimbo, ciclo = C) =>
    aberturaDoRegistro({ evento: "abertura", pergunta_id, ciclo, carimbo, item: `D${numero}`, titulo: "t", papel: "operador", itens: [{ numero, titulo: "t", opcoes: [{ letra: "a" }, { letra: "b" }] }] }, { carimbo, doRegistro: false });
  const ID1 = "p-00000000000000a1";
  const ID2 = "p-00000000000000a2";
  const mapa = (...as) => new Map(as.map((a) => [a.pergunta_id, a]));

  test("resposta na forma da maestra e provada pelo pareador", () => {
    const aberturas = mapa(abertura(ID1, 6, T0));
    const texto = `RESPOSTA ${ID1}\nDecisão D6: a · operador\nRecibo: session_01Maestra 4f1c2d3e-0000-4000-8000-000000000001`;
    const pares = parearPorNumero(texto, aberturas, T1);
    assert.deepEqual([...pares], [[ID1, [{ numero: 6, letra: "a" }]]]);
  });

  test("rotulo D de decisao antiga nao responde a pergunta nova", () => {
    // D6 antiga (ID1) e D6 nova (ID2), do mesmo ciclo: o RESPOSTA nomeia a antiga.
    const aberturas = mapa(abertura(ID1, 6, T0), abertura(ID2, 6, T1));
    const texto = `RESPOSTA ${ID1}\nDecisão D6: a · operador\nRecibo: session_01Maestra 4f1c2d3e-0000-4000-8000-000000000001`;
    const pares = parearPorNumero(texto, aberturas, T2);
    assert.deepEqual([...pares], [[ID1, [{ numero: 6, letra: "a" }]]]);
    assert.equal(pares.has(ID2), false);
  });

  test("sem pergunta nomeada o rótulo segue indo à mais nova", () => {
    const aberturas = mapa(abertura(ID1, 6, T0), abertura(ID2, 6, T1));
    const pares = parearPorNumero("Decisão D6: a · operador", aberturas, T2);
    assert.deepEqual([...pares.keys()], [ID2]);
  });
});
