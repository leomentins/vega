/**
 * porta.mjs — a porta de quatro verbos entre a condução e o host (VEGA-43 T14, D-VEGA43-8).
 *
 * Quatro verbos: `abrir` (pedido, pasta, modelo, esforço), `acompanhar` (estado, id), `avisar` e
 * `encerrar`. Cada adaptador de host implementa os quatro e declara em `naoDa` o que NÃO consegue dar
 * à entrada do `proximo`. Três opcionais, lidos do adaptador pelo `andar` (T49, D-VEGA43-32): `antesDeAbrir`
 * (`{ estado: "livre"|"indisponivel"|"ocupado"|"perguntar", motivo?, pergunta? }`, sem abrir nada),
 * `semPublicacao` (não abre task que publica) e `adota` (o `abrir` da mesma tentativa retoma a sessão).
 * `proposta` e `aprovacoes` vêm do `gh`, iguais em todo host, e não entram
 * na declaração. Não confundir com `adaptador.mjs`, que é o adaptador do projeto.
 */

export const VERBOS_DA_PORTA = Object.freeze(["abrir", "acompanhar", "avisar", "encerrar"]);

/** Os campos da entrada do `proximo` que o host fornece; o que o adaptador não der vai em `naoDa`. */
export const CAMPOS_DO_HOST = Object.freeze(["statusBucket", "linhagem", "maestra", "sessaoMaestra", "inscrita"]);

/** Os opcionais da porta e o tipo de cada um; ausente é o comportamento de sempre. */
export const OPCIONAIS_DA_PORTA = Object.freeze({ antesDeAbrir: "function", semPublicacao: "boolean", adota: "boolean" });

/** Erros de forma do adaptador; lista vazia = adaptador válido. */
export function erradosDoAdaptador(adaptador) {
  const erros = [];
  if (!adaptador || typeof adaptador !== "object") return ["o adaptador de host não é um objeto"];
  if (typeof adaptador.nome !== "string" || !adaptador.nome) erros.push("falta `nome`");
  for (const v of VERBOS_DA_PORTA) if (typeof adaptador[v] !== "function") erros.push(`falta o verbo \`${v}\``);
  for (const [k, tipo] of Object.entries(OPCIONAIS_DA_PORTA)) if (adaptador[k] !== undefined && typeof adaptador[k] !== tipo) erros.push(`\`${k}\` tem de ser ${tipo}`);
  if (!Array.isArray(adaptador.naoDa)) erros.push("falta `naoDa` (lista, vazia se o host dá tudo)");
  else for (const c of adaptador.naoDa) if (!CAMPOS_DO_HOST.includes(c)) erros.push(`\`naoDa\` cita campo fora da porta: ${c}`);
  return erros;
}

/** Devolve o adaptador se ele cumpre a porta; senão lança com todos os motivos. */
export function exigirAdaptador(adaptador) {
  const erros = erradosDoAdaptador(adaptador);
  if (erros.length) throw new Error(`adaptador de host inválido: ${erros.join("; ")}`);
  return adaptador;
}

/** Os campos do host que o adaptador dá à entrada do `proximo`. */
export function camposQueDa(adaptador) {
  return CAMPOS_DO_HOST.filter((c) => !adaptador.naoDa.includes(c));
}

/**
 * Confere a entrada do `proximo` contra a declaração: campo que o adaptador disse não dar e que
 * mesmo assim veio é `indevido` (o host não o conhece; quem o pôs inventou).
 */
export function conferirEntrada(adaptador, entrada) {
  const indevidos = adaptador.naoDa.filter((c) => entrada && entrada[c] !== undefined);
  return { ok: indevidos.length === 0, indevidos };
}
