/**
 * fechamento-na-propria-arvore.test.mjs — a condutora de fechamento audita e
 * limpa pela árvore dela, nunca pela da condutora anterior (hotfix
 * fechamento-audita-a-propria-arvore, sequência do tropeço 52 do VEGA-41).
 *
 * Desde o #1116 a condutora de fechamento toma a posse antes de arquivar a
 * anterior. A árvore da anterior, arquivada, sai do disco pela limpeza de hora
 * em hora (`limpar-worktrees-filhas.sh`) antes do Step 10.0, e a cerca só
 * aceita o push do ramo do ciclo vindo da dona. O texto que cria a condutora
 * de fechamento mandava o `auditar` e o `limpar` (e o caminho dos verbos) para
 * a árvore da anterior, e nunca trazia o ramo do ciclo para a árvore da sessão.
 *
 * O conserto: depois da posse e antes do arquivamento, a anterior solta o ramo
 * (`switch --detach`) e a sessão de fechamento o abre na árvore dela; o
 * `auditar` e o `limpar` rodam com `--repo <árvore>`, pelos verbos da árvore dela.
 *
 * NOMES DE TESTE SAO CONTRATO: conferidos por `assert-test-names.mjs --file/--name`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { createRequire } from "node:module";
import { raizDoPluginNaArvore, textoDoFechamento } from "../conducao.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const { FECHAMENTO_RE, papelDoPedido } = createRequire(import.meta.url)("../../../hooks/lib/sessao-operaria.js");
const CICLO = "TESTE-53-fechamento-na-propria-arvore";
const ANTERIOR = "/arv/f3";
const BASE = { ciclo: CICLO, repo: ANTERIOR, sessao: "session_f3", conduzidas: ["F1"], exigirEncerramentos: ["F1", "ciclo"], anterior: "condutora anterior", adotar: null };
const VERBOS = `node ${raizDoPluginNaArvore("<árvore>")}/scripts/conducao/conducao.mjs`;

for (const fechamento of ["/close-cycle", null]) {
  const rotulo = fechamento ?? "neutro";

  test(`o auditar e o limpar rodam pela árvore da sessão de fechamento (${rotulo})`, () => {
    const texto = textoDoFechamento({ ...BASE, ramo: `ciclo-${CICLO}`, fechamento });
    const linhas = texto.split("\n");
    const auditar = linhas.find((l) => l.includes(" auditar "));
    const limpar = linhas.find((l) => l.includes(" limpar "));
    assert.ok(auditar && limpar, `sem auditar ou limpar:\n${texto}`);
    for (const l of [auditar, limpar]) {
      assert.ok(l.includes(`${VERBOS} `), `verbos fora da árvore da sessão: ${l}`);
      assert.ok(l.includes("--repo <árvore> "), `--repo fora da árvore da sessão: ${l}`);
      assert.ok(!l.includes(ANTERIOR), `aponta a árvore da anterior: ${l}`);
    }
    assert.ok(auditar.includes(`--ciclo ${CICLO} --ref HEAD --exigir-fases F1 --exigir-encerramentos F1,ciclo`));
  });

  test(`o ramo do ciclo vem para a árvore da sessão depois da posse e antes do arquivamento (${rotulo})`, () => {
    const texto = textoDoFechamento({ ...BASE, ramo: `ciclo-${CICLO}`, fechamento });
    const linhas = texto.split("\n");
    const iPosse = linhas.findIndex((l) => l.startsWith("Posse antes do archive_session: "));
    const iRamo = linhas.findIndex((l) => l.startsWith("Ramo nesta árvore, depois da posse e antes do archive_session: "));
    const iAuditar = linhas.findIndex((l) => l.includes(" auditar "));
    assert.ok(iPosse > 0 && iRamo > iPosse && iAuditar > iRamo, `ordem posse → ramo → auditar:\n${texto}`);
    const ramo = linhas[iRamo];
    assert.ok(ramo.includes(`git -C ${ANTERIOR} switch --detach`), `a anterior não solta o ramo: ${ramo}`);
    assert.ok(ramo.includes(`git switch ciclo-${CICLO}`), `a sessão não abre o ramo: ${ramo}`);
    assert.ok(ramo.indexOf(`git -C ${ANTERIOR} status`) < ramo.indexOf("switch --detach"), `a anterior suja não para: ${ramo}`);
    assert.match(ramo, /Recusa ⇒ parar sem arquivar; a posse já passou: retomar deste passo, sem repetir a posse\./);
    // A segunda linha segue `Ciclo conduzido (worktree: …)`: é por ela que o hook reconhece a condutora.
    assert.match(linhas[1], /^Ciclo conduzido \(worktree: \/arv\/f3\); archive_session da condutora anterior session_f3 .*depois da posse e do ramo/);
    assert.match(texto, FECHAMENTO_RE);
    assert.equal(papelDoPedido(texto), "condutora");
  });
}

test("com o adotar do projeto, é o adotar que abre o ramo na árvore da sessão, sem git switch à mão", () => {
  const texto = textoDoFechamento({ ...BASE, ramo: `ciclo-${CICLO}`, adotar: { slug: "fechamento-na-propria-arvore", lane: true, migracao: false }, fechamento: "/close-cycle" });
  const ramo = texto.split("\n").find((l) => l.startsWith("Ramo nesta árvore"));
  assert.ok(ramo.includes(`arvore.mjs adotar --ciclo ${CICLO} --slug fechamento-na-propria-arvore --lane`), ramo);
  assert.ok(ramo.includes(`git -C ${ANTERIOR} switch --detach`), ramo);
  assert.ok(!ramo.includes("git switch ciclo-"), ramo);
});

test("sem o ramo lido, o texto manda parar e perguntar antes de arquivar", () => {
  const texto = textoDoFechamento({ ...BASE, ramo: null, fechamento: "/close-cycle" });
  const ramo = texto.split("\n").find((l) => l.startsWith("Ramo nesta árvore"));
  assert.match(ramo, /o ramo do ciclo não se leu ao gerar este texto ⇒ parar sem arquivar e perguntar ao operador/);
  assert.ok(!ramo.includes("switch"), ramo);
});

test("num repositório de verdade, o ramo do ciclo sai das referências sem ser passado", (t) => {
  const raiz = pastaTemporaria("fechamento-propria-");
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const g = (...a) => execFileSync("git", ["-C", raiz, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  g("init", "-q", "-b", `ciclo-${CICLO}`);
  for (const [k, v] of [["core.hooksPath", "/dev/null"], ["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"]]) g("config", k, v);
  g("commit", "-q", "--allow-empty", "-m", "base");
  const texto = textoDoFechamento({ ...BASE, repo: raiz, adotar: null, fechamento: "/close-cycle" });
  assert.ok(texto.includes(`git -C ${raiz} switch --detach (a anterior solta o ciclo-${CICLO})`), texto);
  assert.ok(texto.includes(`git switch ciclo-${CICLO}.`), texto);
});
