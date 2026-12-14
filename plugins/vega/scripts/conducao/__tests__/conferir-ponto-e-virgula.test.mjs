/**
 * T22 (VEGA-39, AC-VEGA39-7): o `conferir` lê a Verificação do plano e acusa
 * `binario-ausente` para o primeiro executável de cada segmento. `;` é
 * separador de comandos, e o que não é comando (palavra-chave, texto de crase,
 * comentário, continuação de linha) nunca sai como binário ausente.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { executaveisDaVerificacao as exe } from "../verbos.mjs";
import { executaveisDaVerificacao as pelaConducao } from "../conducao.mjs";

test("a conducao reexporta o mesmo leitor do verbos", () => {
  assert.equal(pelaConducao, exe);
});

test("`;` fora de aspas separa comandos e if/then/fi nunca são binário", () => {
  assert.deepEqual(exe("node a.mjs; if test -f x; then node b.mjs; fi"), ["node"]);
  assert.deepEqual(exe("if true;then node b;fi"), ["node"]);
  assert.deepEqual(exe("node a.mjs;\nif true; then\n node b\nfi"), ["node"]);
  assert.deepEqual(exe("if grep -q a b; then node x.mjs; else zz9-ausente; fi"), ["grep", "node", "zz9-ausente"]);
  assert.deepEqual(exe("node a;fi"), ["node"]);
});

test("`;` dentro de aspas não separa", () => {
  assert.deepEqual(exe("echo 'a;b' && node x"), ["node"]);
  assert.deepEqual(exe('node -e "if(1){a();}else{b();}"'), ["node"]);
  assert.deepEqual(exe("node -e 'a;b'; node c"), ["node"]);
  assert.deepEqual(exe('echo "if; then" ; node x'), ["node"]);
});

test("`;` dentro de crase não separa, e o `fi` dela não vira binário", () => {
  assert.deepEqual(exe("X=`if true; then echo a; fi`; node z"), ["node"]);
  assert.deepEqual(exe("test `node a; echo x` = y"), []);
});

test("comentário vai até o fim da linha e não é comando", () => {
  assert.deepEqual(exe("node a.mjs # if x; then y"), ["node"]);
  assert.deepEqual(exe("# so comentario; node fantasma\nnode b"), ["node"]);
  // `#` no meio de palavra não é comentário.
  assert.deepEqual(exe("node a.mjs#frag; zz9-ausente"), ["node", "zz9-ausente"]);
});

test("barra antes de quebra de linha continua o segmento", () => {
  assert.deepEqual(exe("node a.mjs; \\\n if true; then node b; fi"), ["node"]);
  assert.deepEqual(exe("node \\\n --test a.mjs"), ["node"]);
});
