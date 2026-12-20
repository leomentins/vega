/**
 * posse-no-fechamento.test.mjs — a condutora de fechamento herda a posse pelo
 * caminho da passagem (hotfix posse-no-fechamento, tropeço 52 do VEGA-41).
 *
 * O `fechar-ciclo` cria a condutora de fechamento numa sessão limpa, sem a
 * ordem da troca: não havia `passar` nem `passar-posse`, e a posse ficava com a
 * árvore da condutora da última fase, que a limpeza removia depois do
 * arquivamento. No Step 10 do `/close-cycle` a cerca recusava o push, o
 * `lane liberar` dizia "não é dono", e só o `--forcar` destravava.
 *
 * O conserto: a marca `Conducao-Encerrada: ciclo` leva o par da posse da dona
 * (`Conducao-Lock`, `Conducao-Epoca`), como a nota do `passar`; o verbo
 * `posse-do-fechamento` o lê; e o texto da sessão de fechamento manda tomar a
 * posse com ele (`passar-posse`) antes de arquivar a anterior.
 *
 * NOMES DE TESTE SAO CONTRATO: conferidos por `assert-test-names.mjs --file/--name`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { trocarLeitorDaPosse } from "../git-conducao.mjs";
import { encerrarSessao, posseDoFechamento, textoDoFechamento } from "../conducao.mjs";
import { ErroPlano } from "../ler-plano.mjs";
import { lerMarcas } from "../marcas.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const { FECHAMENTO_RE, papelDoPedido } = createRequire(import.meta.url)("../../../hooks/lib/sessao-operaria.js");
const SCRIPT = path.resolve(AQUI, "..", "conducao.mjs");
const CICLO = "TESTE-52-posse-no-fechamento";
const DONA = Object.freeze({ estado: "dona", ciclo: CICLO, lock_id: "11111111-2222-3333-4444-555555555555", epoca: 3, epoca_gravada: 3 });

function ambiente(t) {
  const raiz = pastaTemporaria("posse-fechamento-");
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const origin = path.join(raiz, "origin.git");
  execFileSync("git", ["init", "-q", "--bare", origin]);
  const arvore = path.join(raiz, "arvore");
  mkdirSync(arvore);
  const g = (...a) => execFileSync("git", ["-C", arvore, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  g("init", "-q", "-b", "ciclo-teste");
  for (const [k, v] of [["core.hooksPath", "/dev/null"], ["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"]]) g("config", k, v);
  g("remote", "add", "origin", origin);
  writeFileSync(path.join(arvore, "README.md"), "fixture\n");
  g("add", "-A");
  g("commit", "-q", "-m", "base");
  g("push", "-q", "origin", "ciclo-teste");
  return { arvore, g };
}

function comPosse(t, posse) {
  const antes = trocarLeitorDaPosse(() => posse);
  t.after(() => trocarLeitorDaPosse(antes));
}

function recusa(fn, codigo) {
  assert.throws(fn, (e) => e instanceof ErroPlano && e.codigo === codigo, `esperada recusa ${codigo}`);
}

test("a marca do ciclo leva o par da posse da dona, e o posse-do-fechamento o devolve", (t) => {
  const a = ambiente(t);
  comPosse(t, DONA);
  const r = encerrarSessao({ repo: a.arvore, ciclo: CICLO, fase: "ciclo", nonce: "abcd1234" });
  const marca = lerMarcas(a.arvore, "HEAD", CICLO).find((m) => m.tipo === "encerrada" && m.fase === "ciclo");
  assert.equal(marca.sha, r.sha);
  assert.equal(marca.lock, DONA.lock_id);
  assert.equal(marca.epoca, "3");
  const p = posseDoFechamento({ repo: a.arvore, ciclo: CICLO });
  assert.deepEqual(
    { acao: p.acao, lock_id: p.lock_id, epoca: p.epoca, sha: p.sha },
    { acao: "posse-do-fechamento", lock_id: DONA.lock_id, epoca: 3, sha: r.sha },
  );
});

test("a marca de fase não leva o par, e o posse-do-fechamento sem a marca do ciclo recusa", (t) => {
  const a = ambiente(t);
  comPosse(t, DONA);
  encerrarSessao({ repo: a.arvore, ciclo: CICLO, fase: "F1", nonce: "abcd1235" });
  const f1 = lerMarcas(a.arvore, "HEAD", CICLO).find((m) => m.tipo === "encerrada" && m.fase === "F1");
  assert.equal(f1.lock, null);
  recusa(() => posseDoFechamento({ repo: a.arvore, ciclo: CICLO }), "sem-marca-do-ciclo");
});

test("marca do ciclo sem posse (ciclo sem lane) recusa com o remédio", (t) => {
  const a = ambiente(t);
  comPosse(t, { estado: "sem-posse" });
  encerrarSessao({ repo: a.arvore, ciclo: CICLO, fase: "ciclo", nonce: "abcd1236" });
  assert.throws(
    () => posseDoFechamento({ repo: a.arvore, ciclo: CICLO }),
    (e) => e instanceof ErroPlano && e.codigo === "marca-sem-posse" && /--dona-morta/.test(e.message),
  );
});

test("a CLI posse-do-fechamento imprime o par numa linha JSON", (t) => {
  const a = ambiente(t);
  // Commit à mão, com os trailers que o encerrar-sessao grava: a CLI lê a posse da declaração, e a fixture não declara.
  a.g("commit", "-q", "--allow-empty", "-m", "Conducao: ciclo sessao encerrada", "-m", `Conducao-Encerrada: ciclo\nConducao-Nonce: abcd1237\nConducao-Lock: ${DONA.lock_id}\nConducao-Epoca: 3`);
  const r = spawnSync(process.execPath, [SCRIPT, "posse-do-fechamento", "--repo", a.arvore, "--ciclo", CICLO], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const saida = JSON.parse(r.stdout.trim().split("\n").at(-1));
  assert.equal(saida.lock_id, DONA.lock_id);
  assert.equal(saida.epoca, 3);
});

test("o texto do fechamento manda tomar a posse antes de arquivar a anterior", () => {
  for (const fechamento of ["/close-cycle", null]) {
    const texto = textoDoFechamento({ ciclo: CICLO, repo: "/arv/f3", sessao: "session_f3", conduzidas: ["F1"], exigirEncerramentos: ["F1", "ciclo"], anterior: "condutora anterior", fechamento });
    const linhas = texto.split("\n");
    const posse = linhas.find((l) => l.includes(`posse-do-fechamento --repo /arv/f3 --ciclo ${CICLO}`) && l.includes("passar-posse"));
    assert.ok(posse, `sem a linha da posse:\n${texto}`);
    assert.match(posse, /^Posse antes do archive_session: /);
    // A segunda linha segue `Ciclo conduzido (worktree: …)`: é por ela que o hook reconhece a condutora.
    assert.match(linhas[1], /^Ciclo conduzido \(worktree: \/arv\/f3\); archive_session da condutora anterior session_f3/);
    assert.match(texto, FECHAMENTO_RE);
    assert.equal(papelDoPedido(texto), "condutora");
    assert.match(posse, /Diferente de 0 ⇒ parar sem arquivar/);
  }
});
