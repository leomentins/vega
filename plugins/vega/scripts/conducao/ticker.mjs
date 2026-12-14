/**
 * ticker.mjs — o ticker do ciclo para nome de sessão (padrão do operador,
 * 28/11/2026): o id do ciclo sem o slug (`LABS-24-porta-e-handoff` → `LABS-24`).
 * Id que não casa a forma `<SIGLA>-<n>[-slug]` volta inteiro.
 */
export function tickerDoCiclo(ciclo) {
  const id = String(ciclo ?? "");
  return /^([A-Za-z][A-Za-z0-9]*-\d+)(?:-|$)/.exec(id)?.[1] ?? id;
}
