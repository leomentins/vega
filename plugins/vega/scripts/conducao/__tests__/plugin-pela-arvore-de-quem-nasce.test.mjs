// Hotfix plugin-pela-arvore-de-quem-nasce (17/12/2026): o texto que uma sessão NOVA executa aponta
// o plugin pela árvore dela, nunca pelo caminho absoluto da árvore de quem a cria (a da maestra é de
// sessão e não segue a main: o conducao.mjs dela rejeita o adaptador novo do ramo adotado).
// Independe do layout: o corpo exportado instala o plugin noutro lugar de um repositório limpo.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { raizDoPluginNaArvore, relativoDoPlugin, textoDaHerdeira, textoDaProximaSessao, textoDoFechamento } from "../conducao.mjs";
import { textoDaMaestra } from "../niveis.mjs";

const TRAZER = { ramo: "ciclo-X-1", passagem: "a".repeat(40), tentativa: 1, nonce: "0".repeat(16) };
const AQUI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const REL = relativoDoPlugin();
// Plugin fora de um repositório: o texto cai no absoluto, que é o comportamento de antes.
const NO_REPO = REL !== null;
const naArvore = (arvore) => raizDoPluginNaArvore(arvore);

test("a raiz do plugin vista da árvore da sessão é <árvore>/<relativo>", () => {
  assert.equal(naArvore("<árvore>"), NO_REPO ? `<árvore>/${REL}` : AQUI);
  if (NO_REPO) assert.ok(!REL.startsWith("/") && !REL.startsWith(".."), `relativo ${REL}`);
});

test("a herdeira executa o plugin da árvore dela, em 2 e 3 níveis", { skip: !NO_REPO }, () => {
  const raiz = naArvore("<árvore>");
  for (const niveis of [2, 3]) {
    const t = textoDaHerdeira({ ciclo: "X-1", fase: "F2", sessao: "s", nota: null, trazer: TRAZER, niveis });
    assert.ok(!t.includes(AQUI), "sem o caminho absoluto de quem cria");
    assert.ok(t.includes(`node ${raiz}/scripts/conducao/conducao.mjs trazer-ramo`));
    assert.ok(t.includes(`pela skill ${raiz}/skills/conducao/SKILL.md`));
  }
});

test("a condutora nova e o fechamento apontam o plugin pela árvore da sessão", { skip: !NO_REPO }, () => {
  const adotada = textoDaProximaSessao({ ciclo: "X-1", fase: "F1", repo: "/maestra/arvore", sessao: "s", adotar: { slug: "x", lane: false, migracao: false } });
  assert.ok(!adotada.includes(AQUI));
  assert.ok(adotada.includes(`pela skill ${naArvore("<árvore>")}/skills/conducao/SKILL.md`));
  const conduzida = textoDaProximaSessao({ ciclo: "X-1", fase: "F1", repo: "/arv/do/ciclo", sessao: "s" });
  assert.ok(conduzida.includes(`node ${naArvore("/arv/do/ciclo")}/scripts/conducao/conducao.mjs`));
  const fecha = textoDoFechamento({ ciclo: "X-1", repo: "/arv/do/ciclo", sessao: "s", conduzidas: ["F1"], exigirEncerramentos: ["F1"], fechamento: "/close-cycle" });
  assert.ok(!fecha.includes(AQUI));
  // A auditoria roda pela árvore da sessão de fechamento, que traz o ramo (hotfix fechamento-audita-a-propria-arvore).
  assert.ok(fecha.includes(`${naArvore("<árvore>")}/scripts/conducao/conducao.mjs auditar --repo <árvore>`));
});

test("a herdeira da maestra usa o plugin da árvore dela", () => {
  const t = textoDaMaestra({ ciclo: "X-1", anterior: "m", ordinal: 2, nonce: "0123456789abcdef", raiz: "/maestra/plugin", raizNaArvore: "<árvore>/plugin" });
  assert.ok(!t.includes("/maestra/plugin"));
  assert.ok(t.includes("node <árvore>/plugin/scripts/conducao/conducao.mjs maestra"));
});
