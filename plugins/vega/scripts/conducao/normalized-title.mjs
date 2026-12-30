/**
 * normalized-title.mjs — o título normalizado de uma pergunta, usado pelo medidor de paradas e pelo
 * consentimento. Módulo sem import: o medidor alcança o consentimento pelo comando da pergunta, e
 * enquanto o consentimento importava o medidor os imports davam a volta e o processo saía 13.
 */

/** Título sem acento, minúsculo, com número e id colapsados: a mesma espécie volta com outro número de decisão. */
export function tituloNormalizado(titulo) {
  return String(titulo ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\b[a-z]*\d[a-z0-9-]*\b/g, "#")
    .replace(/\s+/g, " ")
    .trim();
}
