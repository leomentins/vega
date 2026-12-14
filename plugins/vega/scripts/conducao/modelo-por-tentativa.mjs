/**
 * modelo-por-tentativa.mjs — tasks × tentativas × modelo, lido do log da condução (hotfix log-com-modelo).
 *
 * Uso: node modelo-por-tentativa.mjs <arquivo.jsonl>... [--json]
 * Cada arquivo é o log de um ciclo. Por modelo (o da PRIMEIRA tentativa da task): quantas tasks
 * fecharam na primeira tentativa, quantas precisaram de segunda ou mais, quantas ainda não fecharam.
 * Log sem o campo `modelos` (anterior ao hotfix) conta sob `desconhecido`. Só leitura.
 */
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { lerLog } from "./log-eventos.mjs";

export const DESCONHECIDO = "desconhecido";

/** `T3:<modelo>+T5:<modelo>` → Map(task → modelo). */
function lerModelos(texto) {
  const m = new Map();
  for (const par of String(texto ?? "").split("+")) {
    const i = par.indexOf(":");
    if (i > 0) m.set(par.slice(0, i), par.slice(i + 1));
  }
  return m;
}

/** Linhas de UM ciclo → `{ tasks: [{ task, tentativas, modelo, fechou }], porModelo }`. */
export function medirCiclo(linhas) {
  const tasks = new Map(); // task → { tentativas: Map(n → modelo) , fechou }
  const da = (t) => {
    if (!tasks.has(t)) tasks.set(t, { tentativas: new Map(), fechou: false });
    return tasks.get(t);
  };
  for (const l of linhas) {
    if (l.linha !== "evento") continue;
    const ids = (l.objetos ?? []).map((o) => o.id);
    if (l.procedencia === "intencao" && l.acao === "abrir") {
      const modelos = lerModelos(l.atributos?.modelos);
      for (const id of ids) {
        const m = /^tentativa:[^/]+\/(T\d+)\/(\d+)$/.exec(id);
        if (m) da(m[1]).tentativas.set(Number(m[2]), modelos.get(m[1]) ?? DESCONHECIDO);
      }
    } else if (l.procedencia === "registrado" && l.acao === "conferida") {
      for (const id of ids) {
        const m = /^task:[^/]+\/(T\d+)$/.exec(id);
        if (m) da(m[1]).fechou = true;
      }
    }
  }
  const lista = [...tasks].map(([task, t]) => {
    const ns = [...t.tentativas.keys()].sort((a, b) => a - b);
    return { task, tentativas: ns.length ? ns[ns.length - 1] : 0, modelo: ns.length ? t.tentativas.get(ns[0]) : DESCONHECIDO, fechou: t.fechou };
  });
  return { tasks: lista, porModelo: agrupar(lista) };
}

function agrupar(lista) {
  const por = {};
  for (const t of lista) {
    const g = (por[t.modelo] ??= { tasks: 0, primeiraTentativa: 0, duasOuMais: 0, abertas: 0 });
    g.tasks++;
    if (!t.fechou) g.abertas++;
    else if (t.tentativas === 1) g.primeiraTentativa++;
    else if (t.tentativas === 0) g.semAbertura = (g.semAbertura ?? 0) + 1;
    else g.duasOuMais++;
  }
  return por;
}

/** Soma de vários ciclos. */
export function medir(arquivos) {
  const ciclos = arquivos.map((arquivo) => ({ arquivo, ...medirCiclo(lerLog(arquivo)) }));
  return { ciclos: ciclos.map(({ arquivo, porModelo }) => ({ arquivo, porModelo })), total: agrupar(ciclos.flatMap((c) => c.tasks)) };
}

export function texto(r) {
  const linha = (nome, g) => `${nome}: ${g.tasks} tasks · ${g.primeiraTentativa} na 1ª tentativa · ${g.duasOuMais} em 2 ou mais · ${g.abertas} abertas`;
  const out = [];
  for (const c of r.ciclos) {
    out.push(c.arquivo);
    for (const [m, g] of Object.entries(c.porModelo)) out.push(`  ${linha(m, g)}`);
  }
  out.push("total");
  for (const [m, g] of Object.entries(r.total)) out.push(`  ${linha(m, g)}`);
  return out.join("\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  const arquivos = args.filter((a) => a !== "--json");
  if (!arquivos.length) {
    process.stderr.write("uso: modelo-por-tentativa.mjs <log.jsonl>... [--json]\n");
    process.exit(2);
  }
  const r = medir(arquivos);
  process.stdout.write(json ? `${JSON.stringify(r)}\n` : `${texto(r)}\n`);
}
