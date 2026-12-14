/**
 * registros-por-host.test.mjs — cada host declara os seus registros de hook no
 * adaptador, e o teste estrutural lê dessa declaração (VEGA-39 T12,
 * AC-VEGA39-3; débito `consentimento-registros-declarados-por-host-pos-mescla`).
 *
 * O que a suíte prova:
 *   — o adaptador aceita `registrosDeHook` (`[{ host, globs }]`) e recusa a
 *     forma errada; ausente vale `[]`;
 *   — a declaração da Sistoli traz o host Claude e casa os mesmos arquivos que a
 *     lista que morava dentro do teste estrutural (a regex antiga, nas amostras);
 *   — o teste estrutural, lendo só da declaração, acusa o registro real que a
 *     declaração deixa de cobrir, e passa com a declaração completa.
 *
 * "Registro real" = arquivo versionado que é JSON e tem a chave `hooks` com
 * objeto: o critério é o conteúdo, não o nome, para a declaração não se provar
 * contra si mesma. Sem host novo: a tarefa só muda de onde a lista é lida.
 *
 * As asserções que leem a declaração da Sistoli e os registros reais do repositório moram em
 * `.vega/__tests__/registros-de-hook-na-sistoli.test.mjs` (VEGA-39 T29, como a T27 e a
 * D-VEGA39-34): num repositório limpo o corpo exportado não leva o adaptador da Sistoli.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ErroAdaptador, registrosDoModulo } from "../adaptador.mjs";

// ── o adaptador aceita e confere a lista ──────────────────────────────────────

test("o adaptador aceita registrosDeHook por host e congela", () => {
  const v = registrosDoModulo([{ host: "claude", globs: ["**/settings*.json"] }, { host: "outro", globs: ["x/hooks.json"] }], "t");
  assert.deepEqual(v.map((h) => h.host), ["claude", "outro"]);
  assert.ok(Object.isFrozen(v) && Object.isFrozen(v[0]) && Object.isFrozen(v[0].globs));
});

test("registrosDeHook ausente vale a lista vazia", () => {
  assert.deepEqual(registrosDoModulo(undefined, "t"), []);
});

test("a forma errada recusa: não-lista, host repetido, sem glob, campo estranho", () => {
  const recusa = (registrosDeHook, esperado) => assert.throws(() => registrosDoModulo(registrosDeHook, "t"), (e) => e instanceof ErroAdaptador && esperado.test(e.message));
  recusa("**/settings.json", /esperada lista/);
  recusa([{ host: "claude", globs: ["a.json"] }, { host: "claude", globs: ["b.json"] }], /duas vezes/);
  recusa([{ host: "claude", globs: [] }], /ao menos um glob/);
  recusa([{ host: "", globs: ["a.json"] }], /host: esperado texto/);
  recusa([{ host: "claude", globs: ["a.json"], extra: 1 }], /extra/);
});
