/**
 * publicacao-pela-maestra.test.mjs — em 3 níveis a publicação é da maestra
 * (hotfix publicacao-pela-maestra; regra do operador de 09/12/2026, "maestra
 * que publica, você já sabia disso", e D15a do brainstorm do VEGA-38).
 *
 * `niveis.comPublicacaoPelaMaestra`: sobre o `trazer` e o `fazer-condutora` de
 * task que publica na condução, em 3 níveis, a ação leva
 * `publicacaoPelaMaestra` endereçada à maestra da entrada (a condutora manda
 * `PUBLICAR`, a maestra publica e responde `PUBLICADA`); em 2 níveis a ação
 * sai intacta. O fio pelo `proximo` está em `conducao-proximo.test.mjs`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { comPublicacaoPelaMaestra, linhaDaMaestra } from "../niveis.mjs";

const MAESTRA = "session_maestra";
const perguntar = (p) => ({ ...p, perguntado: true });

function trazer(extra = {}) {
  return { acao: "trazer", nonce: "abcdef0123456789", ciclo: "X-1", head: "h", fase: "F2", task: "T7", tentativa: 1, publicacao: ["db push"], simParaPublicar: false, ...extra };
}

test("em 2 niveis a acao de task que publica sai intacta: a condutora publica", () => {
  const a = trazer();
  assert.equal(comPublicacaoPelaMaestra(a, { niveis: 2, entrada: { maestra: MAESTRA }, publicaNaConducao: true, perguntar }), a);
  const f = { ...trazer(), acao: "fazer-condutora" };
  assert.equal(comPublicacaoPelaMaestra(f, { niveis: 2, entrada: {}, publicaNaConducao: true, perguntar }), f);
});

test("em 3 niveis o trazer de task que publica endereca a publicacao a maestra", () => {
  const a = comPublicacaoPelaMaestra(trazer(), { niveis: 3, entrada: { maestra: ` ${MAESTRA} ` }, publicaNaConducao: true, perguntar });
  assert.equal(a.acao, "trazer", "o trazer segue: a condutora traz, verifica e confere o carimbo");
  assert.equal(a.publicador, "maestra");
  assert.equal(a.publicacaoPelaMaestra.para, MAESTRA);
  assert.equal(a.publicacaoPelaMaestra.mensagem, "PUBLICAR T7 abcdef0123456789 <sha8 da ponta empurrada>");
  assert.match(a.publicacaoPelaMaestra.resposta, /^PUBLICADA T7 abcdef0123456789 /);
  assert.ok(a.publicacaoPelaMaestra.corpo.some((l) => l.startsWith("Migrations:")), "a condutora entrega a lista de migrations");
  assert.ok(a.publicacaoPelaMaestra.corpo.some((l) => l === "Sim: do ciclo"), "sem simParaPublicar, o sim do ciclo cobre");
  assert.ok(a.publicacaoPelaMaestra.passos.some((p) => /recusa do gate volta à condutora/.test(p)));
  assert.match(a.depois, /nunca publicar nesta sessão/);
});

test("em 3 niveis o fazer-condutora que publica tambem vai a maestra, e a fora do plano leva a pergunta do sim", () => {
  const a = comPublicacaoPelaMaestra({ ...trazer({ simParaPublicar: true }), acao: "fazer-condutora" }, { niveis: 3, entrada: { maestra: MAESTRA }, publicaNaConducao: true, perguntar });
  assert.equal(a.acao, "fazer-condutora");
  assert.equal(a.publicador, "maestra");
  assert.ok(a.publicacaoPelaMaestra.corpo.some((l) => /^Sim: <p-…/.test(l)));
  assert.ok(a.publicacaoPelaMaestra.passos.some((p) => /PERGUNTA <p-…>/.test(p) && /nunca publica nesta sessão/.test(p)));
});

test("em 3 niveis sem maestra na entrada a task que publica pergunta maestra-ausente", () => {
  const p = comPublicacaoPelaMaestra(trazer(), { niveis: 3, entrada: {}, publicaNaConducao: true, perguntar });
  assert.equal(p.acao, "perguntar");
  assert.equal(p.motivo, "maestra-ausente");
  assert.equal(p.task, "T7");
  assert.equal(p.perguntado, true, "a pergunta sai por perguntar, como as outras do arranjo");
  assert.equal(p.tentativa, 1, "a tentativa segue, para a instância da parada ler a certa");
});

test("em 3 niveis o PUBLICAR do trazer leva o nonce da tentativa, estavel entre proximos", () => {
  const a = comPublicacaoPelaMaestra(trazer({ nonceTentativa: "1111222233334444" }), { niveis: 3, entrada: { maestra: MAESTRA }, publicaNaConducao: true, perguntar });
  assert.equal(a.publicacaoPelaMaestra.mensagem, "PUBLICAR T7 1111222233334444 <sha8 da ponta empurrada>");
  assert.equal(a.nonce, "abcdef0123456789", "o nonce da ação não muda");
});

test("em 3 niveis task que nao publica na conducao, passada de maquina e outras acoes saem intactas", () => {
  const a = trazer();
  assert.equal(comPublicacaoPelaMaestra(a, { niveis: 3, entrada: { maestra: MAESTRA }, publicaNaConducao: false, perguntar }), a, "publicação do fechamento ou task sem publicação");
  const passada = trazer({ passadaDeMaquina: true });
  assert.equal(comPublicacaoPelaMaestra(passada, { niveis: 3, entrada: { maestra: MAESTRA }, publicaNaConducao: true, perguntar }), passada);
  const abrir = { acao: "abrir", nonce: "n" };
  assert.equal(comPublicacaoPelaMaestra(abrir, { niveis: 3, entrada: { maestra: MAESTRA }, publicaNaConducao: true, perguntar }), abrir);
});

test("a linha dos 3 niveis no prompt da condutora diz que a publicacao e da maestra", () => {
  const linha = linhaDaMaestra(MAESTRA);
  assert.match(linha, /A publicação é da maestra/);
  assert.match(linha, /nunca db push nem vercel --prod nesta sessão/);
  assert.match(linha, /PUBLICADA/);
});
