/**
 * saber-da-maestra.test.mjs — o que a maestra sabe fora da sessão (VEGA-43 T18, AC-VEGA43-13).
 *
 * Origin bare em pasta temporária, a árvore de quem conduz no ramo do ciclo e um clone à parte
 * para a herdeira, que só tem o git. Hooks desligados nos repos de teste.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ErroPlano } from "../ler-plano.mjs";
import { gravarSaber } from "../saber-da-maestra.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "conducao.mjs");
const CICLO = "TESTE-1-conducao";
const PASTA = `.agents/ciclo/teste/${CICLO}`;
const ARQUIVO = `${PASTA}/notes/saber-da-maestra.md`;

function ambiente(t) {
  const raiz = pastaTemporaria("saber-da-maestra-");
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const origin = path.join(raiz, "origin.git");
  execFileSync("git", ["init", "-q", "--bare", origin]);
  const arvore = (nome) => {
    const dir = path.join(raiz, nome);
    const g = (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    mkdirSync(dir);
    g("init", "-q", "-b", "ciclo-teste");
    for (const [k, v] of [["core.hooksPath", "/dev/null"], ["user.name", "teste"], ["user.email", "teste@example.invalid"], ["commit.gpgsign", "false"]])
      g("config", k, v);
    g("remote", "add", "origin", origin);
    const saber = (...args) => spawnSync(process.execPath, [SCRIPT, "saber", ...args, "--repo", dir, "--ciclo", CICLO], { encoding: "utf8" });
    const ok = (...args) => {
      const r = saber(...args);
      assert.equal(r.status, 0, r.stderr);
      return JSON.parse(r.stdout.trim());
    };
    return { dir, g, saber, ok };
  };
  const maestra = arvore("maestra");
  mkdirSync(path.join(maestra.dir, PASTA), { recursive: true });
  writeFileSync(path.join(maestra.dir, PASTA, "canonico.md"), `---\ncycle: ${CICLO}\n---\n`);
  maestra.g("add", PASTA);
  maestra.g("commit", "-q", "-m", "plano");
  maestra.g("push", "-q", "origin", "ciclo-teste");
  return { maestra, arvore };
}

test("a herdeira lê o que a maestra sabia sem a sessão dela", (t) => {
  const { maestra, arvore } = ambiente(t);
  assert.deepEqual(maestra.ok("ler").saber, [], "sem nada gravado, a leitura vem vazia");

  const gravado = maestra.ok("gravar", "--texto", "T7 espera a T5:\nD3 decidiu a opção a");
  assert.equal(gravado.acao, "saber-gravado");
  assert.equal(gravado.arquivo, ARQUIVO);
  maestra.ok("gravar", "--texto", "PR 12 só mescla depois do CI");

  // A herdeira é outro clone: não tem a árvore nem a sessão da maestra, só o origin.
  const herdeira = arvore("herdeira");
  herdeira.g("fetch", "-q", "origin", `refs/conducao/${CICLO}/copia`);
  const lido = herdeira.ok("ler", "--ref", "FETCH_HEAD");
  assert.deepEqual(lido.saber.map((e) => e.texto), ["T7 espera a T5: D3 decidiu a opção a", "PR 12 só mescla depois do CI"]);
});

test("gravar commita só o arquivo, não repete entrada e recusa índice sujo", (t) => {
  const { maestra } = ambiente(t);
  maestra.ok("gravar", "--texto", "T1 conferida");
  assert.equal(maestra.g("log", "-1", "--format=%s"), "Conducao: saber gravado");
  assert.equal(maestra.g("show", "--name-only", "--format=", "HEAD"), ARQUIVO);
  assert.match(readFileSync(path.join(maestra.dir, ARQUIVO), "utf8"), /^---\nid: ciclo\/TESTE-1-conducao\/notes\/saber-da-maestra\n/);

  const head = maestra.g("rev-parse", "HEAD");
  assert.equal(maestra.ok("gravar", "--texto", "T1 conferida").acao, "saber-ja-gravado");
  assert.equal(maestra.g("rev-parse", "HEAD"), head);

  writeFileSync(path.join(maestra.dir, "outro.txt"), "x\n");
  maestra.g("add", "outro.txt");
  const r = maestra.saber("gravar", "--texto", "T2 conferida");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /indice-sujo/);
  assert.equal(maestra.g("rev-parse", "HEAD"), head);
});

test("texto que o gate de PHI recusa, ou vazio, não se grava", (t) => {
  const { maestra } = ambiente(t);
  const head = maestra.g("rev-parse", "HEAD");
  const pecas = { phi: () => ({ recusar: true, mensagem: "parece dado de paciente" }) };
  assert.throws(
    () => gravarSaber({ repo: maestra.dir, ciclo: CICLO, texto: "qualquer", pecas }),
    (e) => e instanceof ErroPlano && e.codigo === "saber-com-phi",
  );
  const r = maestra.saber("gravar", "--texto", "  ");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /uso/);
  assert.equal(maestra.g("rev-parse", "HEAD"), head);
});
