/**
 * resumo-da-filha.test.mjs — o resumo dos eventos da filha é curto e traz nonce e caminho
 * (VEGA-41 T13, AC-VEGA41-3).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";
import { resumir } from "../resumo-da-filha.mjs";

const NONCE = "73824bb63f19e80c";
const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "resumo-da-filha.mjs");
const CORPO = "CORPO-SECRETO ".repeat(200);

const sintetica = (n = 100) => {
  const data = [];
  for (let i = 0; i < n - 1; i++) {
    data.push({ created_at: `2026-12-17T10:${String(i % 60).padStart(2, "0")}:00Z`, assistant: { message: { role: "assistant", content: [{ type: "text", text: CORPO }] } } });
  }
  data.push({ created_at: "2026-12-17T12:00:00Z", result: { result: `T13-OK abcdef12 ${NONCE}\n${CORPO}` } });
  return { ccr: { data } };
};

test("resumo de 100 eventos cabe no teto e traz nonce e caminho", () => {
  const dir = pastaTemporaria("resumo-da-filha");
  const arquivo = path.join(dir, "eventos.json");
  writeFileSync(arquivo, JSON.stringify(sintetica(100)));
  const saida = execFileSync("node", [SCRIPT, "--arquivo", arquivo], { encoding: "utf8" });
  assert.ok(saida.length <= 600, `resumo com ${saida.length} caracteres`);
  assert.ok(!saida.includes("CORPO-SECRETO"), "o corpo das mensagens não entra");
  const r = JSON.parse(saida);
  assert.equal(r.ultimo_result.nonce, NONCE);
  assert.equal(r.ultimo_result.aviso, "OK");
  assert.equal(r.arquivo, path.resolve(arquivo));
  assert.deepEqual(r.por_tipo, { assistant: 99, result: 1 });
  assert.equal(r.total, 100);
  assert.equal(r.ultima_pergunta_aberta, null);
});

test("pergunta aberta: o último result é a pergunta, só a primeira linha", () => {
  const linha = `T13-FALHA pergunta classe:tecnica trabalho:parado ${NONCE}`;
  const r = resumir([{ result: { result: `${linha}\nqual das duas?` } }], "/x");
  assert.equal(r.ultima_pergunta_aberta, linha);
});

test("pergunta já seguida de OK não conta como aberta", () => {
  const r = resumir(
    [
      { created_at: "2026-12-17T10:00:00Z", result: { result: `T13-FALHA pergunta classe:tecnica ${NONCE}` } },
      { created_at: "2026-12-17T11:00:00Z", result: { result: `T13-OK abcdef12 ${NONCE}` } },
    ],
    "/x",
  );
  assert.equal(r.ultima_pergunta_aberta, null);
  assert.equal(r.ultimo_result.aviso, "OK");
});

test("arquivo ilegível sai com 1", () => {
  const dir = pastaTemporaria("resumo-da-filha");
  const arquivo = path.join(dir, "lixo.txt");
  writeFileSync(arquivo, "não é json");
  assert.throws(() => execFileSync("node", [SCRIPT, "--arquivo", arquivo], { stdio: "pipe" }), (e) => e.status === 1);
});
