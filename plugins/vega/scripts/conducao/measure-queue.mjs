#!/usr/bin/env node
/**
 * measure-queue.mjs — a espera de cada task conduzida vira número (VEGA-38 T3, AC-VEGA38-3).
 *
 * `measure-queue.mjs --ciclo <id>... [--repo <dir>] [--pasta <log>] [--ref <rev>]` imprime um JSON
 * por ciclo com duas esperas, em minutos:
 *   - abrir:  de PRONTA (conferência da última dependência) até a abertura da primeira tentativa;
 *   - trazer: de ENTREGUE (o commit que a tentativa empurrou; sem ele, o último aviso dela no log)
 *             até a `trazida`, que no modo antigo já é a entrada no ramo.
 * Cada série traz mediana, p90, quantas saíram `sem medida` e a causa quando o log a tem
 * (`sem-vaga`, `arquivo-em-comum`, `outra-fase`, `pergunta-aberta`, `ordem-do-banco`). A espera com
 * a causa `ordem-do-banco` sai inteira na série `banco`, fora das duas: o critério a exclui.
 *
 * Hora que falta, ou fim antes do começo, sai `sem medida`, nunca zero. Task sem dependência não tem
 * hora de pronta. As horas vêm das marcas do git (ramo `ciclo-<id>`; sem ele, só o log) e do log da
 * condução. Ciclo sem nenhuma tentativa em nenhum dos dois é erro, não medida vazia.
 *
 * A fila da maestra (T26): `entregas` é cada espera da entrega (`entregue`; sem o evento, a
 * conferida) até a junção ou a recusa dela, com a linha e se a maestra juntou outra no meio
 * (`ocupada`). Sai somada em `fila` (a da ordem do banco, em `banco.fila`), à parte do `trazer`: o
 * que se compara com o antes é a soma das duas. `fasesJuntasMin` é por quantos minutos duas fases
 * tiveram task em curso ao mesmo tempo (tentativa sem fim não conta).
 *
 * `--desde <AAAA-MM-DD>` mede a fila de todo ciclo do log com evento de lá para cá, resumida.
 *
 * Medidor, não guard: só lê.
 *
 * ── WIRING (script-created-without-invoker) ──
 *   1. PRODUÇÃO — rodado à mão, por ciclo, e pelo detector `paradas-por-task` do passe (`--desde`).
 *      O motivo `ordem-do-banco` é o nome que o `esperar` da ordem do banco (T25) precisa gravar.
 *   2. `__tests__/measure-queue.test.mjs` — marcas e log de fixture, repositório git temporário.
 */
import { readdirSync, realpathSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { lerAdaptador } from "./adaptador.mjs";
import { git } from "./git-exec.mjs";
import { lerPlanoNoCommit } from "./ler-plano.mjs";
import { arquivoDoLog, lerLog } from "./log-eventos.mjs";
import { lerMarcas } from "./marcas.mjs";

export const UNMEASURED = "sem medida";
const DATABASE_CAUSE = "ordem-do-banco";

const toIso = (value) => {
  const t = Date.parse(value ?? "");
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};

/** Marcas do git com a hora do commit (`quando`) e, nas que nomeiam a ponta entregue, `entregueEm`. */
export function collectMarks(repo, ref, ciclo) {
  const dateOf = (sha) => {
    try {
      return toIso(git(repo, ["show", "-s", "--format=%cI", `${sha}^{commit}`]));
    } catch {
      // ponta que este clone não tem: a hora dela fica sem medida
      return null;
    }
  };
  return lerMarcas(repo, ref, ciclo).map((m) => {
    const tip = m.trailers?.["Conducao-Sha-Filha"];
    return { ...m, quando: dateOf(m.sha), ...(tip ? { entregueEm: dateOf(tip) } : {}) };
  });
}

/** Evento do log com a task, a fase e a tentativa que ele nomeia. */
function toEvent(line) {
  const part = (tipo, index) => line.objetos?.find((o) => o.tipo === tipo)?.id.split("/")[index] ?? null;
  return {
    acao: line.acao,
    quando: toIso(line.quando),
    atributos: line.atributos ?? {},
    task: part("task", 1),
    fase: part("fase", 1),
    tentativa: Number(part("tentativa", 2) ?? line.atributos?.tentativa) || null,
    // Toda tentativa que a linha nomeia: a abertura de uma leva traz várias.
    tentativas: (line.objetos ?? [])
      .filter((o) => o.tipo === "tentativa")
      .map((o) => ({ task: o.id.split("/")[1], tentativa: Number(o.id.split("/")[2]) })),
  };
}

const earliest = (times) => times.filter(Boolean).sort()[0] ?? null;
const latest = (times) => times.filter(Boolean).sort().at(-1) ?? null;

/** As causas que o log mostra entre `from` e `to` para a task. */
function causesBetween(events, task, from, to, phaseAuthorizedAt) {
  const found = new Set();
  if (phaseAuthorizedAt && phaseAuthorizedAt > from) found.add("outra-fase");
  for (const e of events) {
    if (!e.quando || e.quando < from || e.quando > to) continue;
    // Evento de outra task não conta; sem task, vale o da fase dela (ou o do ciclo).
    if (e.task ? e.task !== task.id : e.fase && e.fase !== task.fase) continue;
    const motive = e.atributos.motivo;
    if (e.acao === "esperar" && ["sem-vaga", "arquivo-em-comum", DATABASE_CAUSE].includes(motive)) found.add(motive);
    else if (/^pergunta(r|-da-filha|-respondida)?$/.test(e.acao)) found.add("pergunta-aberta");
  }
  return [...found].sort();
}

function wait(events, task, from, to, phaseAuthorizedAt = null) {
  if (!from || !to || to < from) return { min: UNMEASURED, causas: [] };
  return { min: (Date.parse(to) - Date.parse(from)) / 60000, causas: causesBetween(events, task, from, to, phaseAuthorizedAt) };
}

/** Mediana e p90 (posto mais próximo) de uma série; sem número nenhum, `sem medida`. */
function summarize(waits) {
  const values = waits.map((w) => w.min).filter((m) => typeof m === "number").sort((a, b) => a - b);
  const n = values.length;
  const causas = {};
  for (const w of waits) for (const c of w.causas) causas[c] = (causas[c] ?? 0) + 1;
  return {
    n,
    medianaMin: n ? (values[Math.floor((n - 1) / 2)] + values[Math.ceil((n - 1) / 2)]) / 2 : UNMEASURED,
    p90Min: n ? values[Math.ceil(0.9 * n) - 1] : UNMEASURED,
    semMedida: waits.length - n,
    causas,
  };
}

/** Cada entrega à maestra e o que a encerrou (junção ou recusa); sem fim, `sem medida`. */
function deliveries(tasks, marks, events) {
  const times = (taskId, tipo, acao) =>
    [...marks.filter((m) => m.tipo === tipo && m.task === taskId), ...events.filter((e) => e.acao === acao && e.task === taskId)]
      .map((x) => x.quando)
      .filter(Boolean)
      .sort();
  const all = tasks.map((task) => ({
    task,
    ends: [...times(task.id, "juntada", "juntada"), ...times(task.id, "devolvida", "juncao-recusada")].sort(),
  }));
  const out = [];
  for (const { task, ends } of all) {
    const starts = times(task.id, null, "entregue");
    // Junção sem o evento de entrega antes dela (log de outra máquina): vale a conferida.
    const conferred = times(task.id, "conferida", "conferida");
    for (const end of ends) {
      if (starts.some((t) => t <= end)) continue;
      const fallback = conferred.filter((t) => t <= end).at(-1);
      if (fallback) starts.push(fallback);
    }
    const seen = new Set();
    for (const from of starts.sort()) {
      const to = ends.find((t) => t >= from) ?? null;
      // A marca e o evento da mesma junção, ou duas entregas antes dela: uma espera só, a mais antiga.
      if (seen.has(to)) continue;
      seen.add(to);
      const ocupada = Boolean(to) && all.some((o) => o.task !== task && o.ends.some((t) => t > from && t < to));
      out.push({ task: task.id, linha: task.fase, ...wait(events, task, from, to), ocupada });
    }
  }
  return out;
}

/** A série da fila: a soma das esperas e, delas, as com a maestra ocupada. */
function queueSeries(waits) {
  const total = (list) => list.reduce((sum, w) => sum + (typeof w.min === "number" ? w.min : 0), 0);
  const busy = waits.filter((w) => w.ocupada);
  return { ...summarize(waits), totalMin: total(waits), ocupada: { n: busy.length, totalMin: total(busy) } };
}

/** Minutos em que duas fases ou mais tiveram tentativa em curso; sem intervalo fechado, `sem medida`. */
function phasesTogether(tasks, marks, events) {
  const phaseOf = new Map(tasks.map((t) => [t.id, t.fase]));
  const opened = [
    ...marks.filter((m) => m.tipo === "marcador"),
    ...events.filter((e) => e.acao === "aberta").flatMap((e) => e.tentativas.map((t) => ({ ...t, quando: e.quando }))),
  ];
  const closed = [
    ...marks.filter((m) => ["conferida", "falhou", "revertida"].includes(m.tipo)),
    ...events.filter((e) => ["trazida", "conferida", "falha-registrada", "revertida"].includes(e.acao)),
  ];
  const spans = new Map();
  for (const o of opened) {
    const key = `${o.task}/${o.tentativa}`;
    if (!o.quando || !phaseOf.has(o.task) || spans.get(key)?.from <= o.quando) continue;
    spans.set(key, { from: o.quando, task: o.task, tentativa: o.tentativa });
  }
  const points = [];
  for (const s of spans.values()) {
    const to = earliest(
      closed
        .filter((c) => c.task === s.task && (!c.tentativa || Number(c.tentativa) === s.tentativa) && c.quando >= s.from)
        .map((c) => c.quando),
    );
    if (to) points.push([s.from, phaseOf.get(s.task), 1], [to, phaseOf.get(s.task), -1]);
  }
  if (!points.length) return UNMEASURED;
  points.sort((a, b) => a[0].localeCompare(b[0]));
  const running = new Map();
  let total = 0;
  let previous = null;
  for (const [at, phase, delta] of points) {
    if ([...running.values()].filter((n) => n > 0).length > 1) total += (Date.parse(at) - Date.parse(previous)) / 60000;
    running.set(phase, (running.get(phase) ?? 0) + delta);
    previous = at;
  }
  return total;
}

/**
 * Puro. `tasks` = `[{ id, fase, deps }]` do plano; `marks` = `collectMarks`; `lines` = linhas do log
 * do ciclo. Em `tasks` só entra a task que teve tentativa (marcador, abertura ou trazida).
 */
export function measureQueue({ ciclo, tasks, marks = [], lines = [] }) {
  const events = lines.filter((l) => l.linha === "evento").map(toEvent);
  const marksOf = (tipo, key, value) => marks.filter((m) => m.tipo === tipo && m[key] === value);
  const eventsOf = (acao, taskId) => events.filter((e) => e.acao === acao && e.task === taskId);
  const conferredAt = (taskId, limit) => {
    const times = [...marksOf("conferida", "task", taskId), ...eventsOf("conferida", taskId)].map((x) => x.quando);
    // A conferida vigente na abertura: task desfeita e refeita vale a última antes dela.
    return latest(times.filter((t) => t && (!limit || t <= limit)));
  };

  const measured = [];
  for (const task of tasks) {
    const openedAt = earliest([...marksOf("marcador", "task", task.id), ...eventsOf("aberta", task.id)].map((x) => x.quando));
    const brought = eventsOf("trazida", task.id).sort((a, b) => String(a.quando).localeCompare(String(b.quando))).at(-1);
    if (!openedAt && !brought) continue;

    const depTimes = task.deps.map((d) => conferredAt(d, openedAt));
    const readyAt = depTimes.length && depTimes.every(Boolean) ? latest(depTimes) : null;
    const phaseAt = earliest([
      ...marksOf("autorizada", "fase", task.fase).map((m) => m.quando),
      ...events.filter((e) => e.acao === "autorizada" && e.fase === task.fase).map((e) => e.quando),
    ]);

    let deliveredAt = null;
    if (brought) {
      const nonce = brought.atributos.nonce;
      deliveredAt =
        marks.find((m) => m.task === task.id && m.entregueEm && nonce && m.trailers?.["Conducao-Nonce"] === nonce)?.entregueEm ??
        latest(
          events
            .filter((e) => ["aviso", "aviso-recebido"].includes(e.acao) && e.task === task.id && e.tentativa === brought.tentativa)
            .map((e) => e.quando)
            .filter((t) => t && t <= brought.quando),
        );
    }
    measured.push({
      task: task.id,
      fase: task.fase,
      abrir: wait(events, task, readyAt, openedAt, phaseAt),
      trazer: wait(events, task, deliveredAt, brought?.quando ?? null),
    });
  }

  const byDatabase = (w) => w.causas.includes(DATABASE_CAUSE);
  const series = (key, pick) => summarize(measured.map((t) => t[key]).filter(pick));
  const entregas = deliveries(tasks, marks, events);
  return {
    ciclo,
    abrir: series("abrir", (w) => !byDatabase(w)),
    trazer: series("trazer", (w) => !byDatabase(w)),
    fila: queueSeries(entregas.filter((w) => !byDatabase(w))),
    fasesJuntasMin: phasesTogether(tasks, marks, events),
    banco: { abrir: series("abrir", byDatabase), trazer: series("trazer", byDatabase), fila: queueSeries(entregas.filter(byDatabase)) },
    tasks: measured,
    entregas,
  };
}

/** O ramo do ciclo: o local quando contém o do origin (o push é de fim de fase); senão, o do origin. Divergentes: lança. */
export function branchOf(repo, ciclo) {
  const succeeds = (args) => {
    try {
      git(repo, args);
      return true;
    } catch {
      // ramo que não existe (ciclo mesclado ou sem ramo), ou que não contém o outro
      return false;
    }
  };
  const [remote, local] = [`origin/ciclo-${ciclo}`, `ciclo-${ciclo}`];
  const exists = (ref) => succeeds(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  if (!exists(remote)) return exists(local) ? local : null;
  if (!exists(local)) return remote;
  if (succeeds(["merge-base", "--is-ancestor", remote, local])) return local;
  if (succeeds(["merge-base", "--is-ancestor", local, remote])) return remote;
  throw new Error(`${local} e ${remote} divergem: diga qual medir com --ref`);
}

/** Lê git, plano e log de um ciclo e mede. Lança quando não há o que medir. */
export function measureCycle({ repo, ciclo, pasta, ref = null }) {
  const branch = ref ?? branchOf(repo, ciclo);
  // Sem ramo do ciclo não se leem marcas: o histórico do HEAD mistura tasks de outros ciclos.
  const marks = branch ? collectMarks(repo, branch, ciclo) : [];
  const lines = lerLog(arquivoDoLog(ciclo, pasta));
  const { plano } = lerPlanoNoCommit(repo, branch ?? "HEAD", ciclo);
  const out = measureQueue({ ciclo, tasks: plano.tasks, marks, lines });
  if (!out.tasks.length && !out.entregas.length) throw new Error(`${ciclo}: nenhuma tentativa nas marcas nem no log`);
  // De onde saiu a medida: série curta por ramo atrasado ou ausente se vê aqui.
  return { ref: branch, marcas: marks.length, ...out };
}

/** As tasks que o log nomeia com a fase, sem dependências. */
function tasksInLog(lines) {
  const found = new Map();
  for (const e of lines.filter((l) => l.linha === "evento").map(toEvent)) if (e.task && e.fase) found.set(e.task, e.fase);
  return [...found].map(([id, fase]) => ({ id, fase, deps: [] }));
}

/**
 * A segunda leitura do detector `paradas-por-task`: a fila de cada ciclo do log com evento desde
 * `since` (data UTC). Sem o plano (ciclo fechado saiu do HEAD), a fila sai só do log, que nomeia a
 * task e a fase, e o motivo vai em `soDoLog`.
 */
export function measureSince({ repo, pasta, since }) {
  const ciclos = readdirSync(pasta)
    .filter((f) => f.endsWith(".jsonl"))
    .map((f) => f.slice(0, -".jsonl".length))
    .filter((c) => lerLog(arquivoDoLog(c, pasta)).some((l) => l.linha === "evento" && l.quando >= since))
    .sort();
  return ciclos.map((ciclo) => {
    let out;
    let soDoLog = null;
    try {
      out = measureCycle({ repo, ciclo, pasta });
    } catch (e) {
      soDoLog = e.message;
      const lines = lerLog(arquivoDoLog(ciclo, pasta));
      out = measureQueue({ ciclo, tasks: tasksInLog(lines), lines });
    }
    const { fila, banco, fasesJuntasMin } = out;
    return { ciclo, fila, banco: banco.fila, fasesJuntasMin, ...(soDoLog ? { soDoLog } : {}) };
  });
}

function main(args) {
  const values = (name) => args.flatMap((a, i) => (a === name && args[i + 1] ? [args[i + 1]] : []));
  const ciclos = values("--ciclo");
  const since = values("--desde")[0];
  if (!ciclos.length && !since) throw new Error("uso: measure-queue.mjs --ciclo <id>... | --desde <AAAA-MM-DD> [--repo <dir>] [--pasta <log>] [--ref <rev>]");
  const repo = path.resolve(values("--repo")[0] ?? process.cwd());
  const pasta = values("--pasta")[0] ?? lerAdaptador(repo).pastaDoLog;
  if (!ciclos.length) return measureSince({ repo, pasta, since });
  return ciclos.map((ciclo) => measureCycle({ repo, ciclo, pasta, ref: values("--ref")[0] ?? null }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    console.log(JSON.stringify(main(process.argv.slice(2)), null, 2));
  } catch (e) {
    console.error(`measure-queue: ${e.message}`);
    process.exitCode = 1;
  }
}
