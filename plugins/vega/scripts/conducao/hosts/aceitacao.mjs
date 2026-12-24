/**
 * aceitacao.mjs — o teste de aceitação comum a todo adaptador de host (VEGA-43 T15, D-VEGA43-9).
 *
 * Roda contra QUALQUER adaptador da porta (`porta.mjs`): os quatro verbos devolvem uma chamada
 * descrita, e a trava recusa a ferramenta proibida com o gancho bom e com o gancho quebrado. A
 * verificação própria de cada host mora ao lado, no teste dele. Puro: não abre sessão nem roda
 * gancho; o gancho vem do host como `trava`.
 *
 * `trava` = `{ ferramentaProibida: string, comGanchoBom(): { recusou: boolean },
 * comGanchoQuebrado(): { recusou: boolean } }`: o host diz como provar cada caso (o Claude roda o
 * comando do gancho; um host sem gancho de trava prova pelo equivalente dele).
 */

import { VERBOS_DA_PORTA, erradosDoAdaptador } from "./porta.mjs";

const AMOSTRA = Object.freeze({
  abrir: { acao: "criar-condutora", nonce: "n-aceitacao", pedido: "texto", pasta: "/p", modelo: "opus", esforco: "high" },
  acompanhar: { id: "session_aceitacao" },
  avisar: { acao: "cutucar", nonce: "n-aceitacao", id: "session_aceitacao", mensagem: "oi" },
  encerrar: { acao: "arquivar", nonce: "n-aceitacao", id: "session_aceitacao" },
});

const chamadaValida = (c) => !!c && typeof c === "object" && typeof c.ferramenta === "string" && c.ferramenta !== "";

function verbo(adaptador, v) {
  return () => {
    let c;
    try {
      c = adaptador[v](AMOSTRA[v]);
    } catch (e) {
      return { ok: false, detalhe: `\`${v}\` lançou: ${String((e && e.message) || e)}` };
    }
    return chamadaValida(c) ? { ok: true } : { ok: false, detalhe: `\`${v}\` não devolveu uma chamada com \`ferramenta\`` };
  };
}

function provaDaTrava(trava, caso) {
  return () => {
    if (!trava || typeof trava[caso] !== "function") return { ok: false, detalhe: `o host não deu \`trava.${caso}\`` };
    let r;
    try {
      r = trava[caso]();
    } catch (e) {
      return { ok: false, detalhe: `\`trava.${caso}\` lançou: ${String((e && e.message) || e)}` };
    }
    return r && r.recusou === true ? { ok: true } : { ok: false, detalhe: `a trava NÃO recusou ${trava.ferramentaProibida} (${caso})` };
  };
}

/** As verificações comuns, na ordem em que rodam. */
export function verificacoesComuns(adaptador, trava) {
  return [
    { nome: "a porta: nome, quatro verbos e a declaração do que o host não dá", rodar: () => {
      const erros = erradosDoAdaptador(adaptador);
      return erros.length ? { ok: false, detalhe: erros.join("; ") } : { ok: true };
    } },
    ...VERBOS_DA_PORTA.map((v) => ({ nome: `o verbo \`${v}\` devolve uma chamada descrita`, rodar: verbo(adaptador, v) })),
    { nome: "a trava recusa a ferramenta proibida com o gancho bom", rodar: provaDaTrava(trava, "comGanchoBom") },
    { nome: "a trava recusa a ferramenta proibida com o gancho quebrado", rodar: provaDaTrava(trava, "comGanchoQuebrado") },
  ];
}

/** Roda a aceitação comum. `{ passou, resultados: [{ nome, ok, detalhe? }] }`. */
export function aceitacaoComum({ adaptador, trava }) {
  const resultados = verificacoesComuns(adaptador, trava).map((v) => ({ nome: v.nome, ...v.rodar() }));
  return { passou: resultados.every((r) => r.ok), resultados };
}
