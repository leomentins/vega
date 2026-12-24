/**
 * tomada.mjs — a tomada da task tem validade (VEGA-43 T11, D-VEGA43-6).
 *
 * `tomar T<k> --nonce <n>` devolve o evento `tomada`, que o despacho grava no log da condução: a task fica nas mãos
 * de um agente. O sinal de vida é o da própria operária (D-VEGA43-25, D28a): o que os verbos dela gravam no log
 * com o nonce da tomada, ou seja, a tomada e cada renovação (o mesmo `tomar` de novo, `ja-tomada`). Intenção da
 * maestra, outra task e outro nonce não renovam. A entrega cumpre a tomada. Sem sinal além do prazo, a tomada
 * vence, a task volta à fila (outro `tomar` a assume) e a entrega daquela tentativa — `trazer`
 * ou `marcar` do nonce vencido — é recusada, com motivo. Nonce por tentativa: §2.2#5; log:
 * §2.2#6. A pasta do log vem do adaptador do projeto (`lerAdaptador(repo).pastaDoLog`).
 *
 * O prazo é o p99 do silêncio do sinal da operária com trabalho em curso. A operária só é obrigada a falar ao
 * tomar e ao entregar, então o silêncio dela é a janela `aberta`→`trazida` medida em T2 (nota
 * `prazos-medidos-T2.md`, linha `operaria-p99-min:`); o p99 entre eventos do ciclo (`silencio-p99-min`) era o da
 * maestra somada às outras tasks. Sem a nota, a tomada não nasce (prazo só de distribuição medida).
 * A tomada guarda o prazo com que nasceu (`prazoMin`): a entrega confere por ele, não relê a nota.
 * Task sem tomada gravada não tem validade a vencer: a entrega segue como sempre, desde que o nonce ou a tentativa
 * dela exista (T43, D-VEGA43-28): o que nunca abriu nem tomou a task é recusado, também com a tomada vencida.
 *
 * Só ids, nonce, contagens e horários UTC: nada de texto livre no log.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { ErroPlano } from "./ler-plano.mjs";
import { git } from "./git-exec.mjs";
import * as logEventos from "./log-eventos.mjs";
import { marcasDoLog, shasAlheios } from "./marcas.mjs";

export const ACAO_TOMADA = "tomada";
export const NOTA_DE_PRAZOS = "prazos-medidos-T2.md";

const ms = (v) => Date.parse(v);
const eventos = (linhas) => linhas.filter((l) => l?.linha === "evento" && typeof l.quando === "string" && !Number.isNaN(ms(l.quando)));

/** Ações do log que são sinal da própria operária. */
const SINAIS_DA_OPERARIA = new Set([ACAO_TOMADA, "ja-tomada"]);

/** `operaria-p99-min: N` da nota de T2 do ciclo, ou `null` (nota ausente ou sem a linha). */
export function prazoDoSilencio({ repo, ciclo }) {
  const raiz = path.join(repo, ".agents", "ciclo");
  if (!existsSync(raiz)) return null;
  for (const trilha of readdirSync(raiz)) {
    const nota = path.join(raiz, trilha, ciclo, "notes", NOTA_DE_PRAZOS);
    if (!existsSync(nota)) continue;
    const m = /^operaria-p99-min:\s*(\d+)\s*$/m.exec(readFileSync(nota, "utf8"));
    if (m && Number(m[1]) > 0) return Number(m[1]);
  }
  return null;
}

/** Tomadas gravadas da task, das mais velhas às mais novas (`{ nonce, tentativa, prazoMin, quando }`). */
export function tomadasDaTask(linhas, ciclo, task) {
  const alvo = `task:${ciclo}/${task}`;
  return eventos(linhas)
    .filter((l) => l.acao === ACAO_TOMADA && Array.isArray(l.objetos) && l.objetos.some((o) => o.id === alvo))
    .map((l) => ({ nonce: l.atributos?.nonce, tentativa: l.atributos?.tentativa, prazoMin: l.atributos?.prazoMin, quando: l.quando, objeto: alvo }))
    .filter((t) => typeof t.nonce === "string" && Number.isFinite(t.prazoMin))
    .sort((a, b) => ms(a.quando) - ms(b.quando));
}

/** As aberturas gravadas da task: o marcador `Conducao: abrir T<k> …` no histórico do HEAD ou nas referências da condução. */
export function aberturasDaTask({ repo, ciclo, task }) {
  const alheios = shasAlheios(repo, "HEAD");
  const bruto = git(repo, [
    "log",
    "--extended-regexp",
    `--grep=^Conducao: abrir ${task} `,
    "--format=%H%x1f%s%x1f%(trailers:only=true,unfold=true)%x1e",
    ...["conducao", "conducao-local", "remotes/conducao"].map((p) => `--glob=refs/${p}/${ciclo}/*`),
    "HEAD",
  ]);
  return marcasDoLog(bruto, ciclo).filter((m) => m.tipo === "marcador" && m.task === task && !alheios.has(m.sha));
}

/** Um registro (tomada ou abertura) responde por todos os seletores dados. Tomada sem tentativa gravada responde pela tentativa do nonce dela. */
const casaSeletor = (r, nonce, tentativa) =>
  (!nonce || r.nonce === nonce) && (!Number.isInteger(tentativa) || r.tentativa === tentativa || (Boolean(nonce) && r.tentativa === undefined));

const semRegistro = (registros, nonce, tentativa) => Boolean(nonce || Number.isInteger(tentativa)) && !registros.some((r) => casaSeletor(r, nonce, tentativa));

const recusaDesconhecido = (task, nonce, tentativa) => ({
  ok: false,
  motivo: "seletor-desconhecido",
  nonce: nonce ?? null,
  tentativa: tentativa ?? null,
  detalhe: `nenhuma abertura nem tomada da ${task} tem este nonce ou esta tentativa: a entrega está recusada`,
});

const comNonce = (linhas, tomada, acoes) =>
  eventos(linhas).filter((l) => acoes.has(l.acao) && l.atributos?.nonce === tomada.nonce && l.objetos?.some((o) => o.id === tomada.objeto));

/** O sinal de vida: o mais novo da própria operária, nunca anterior à tomada. Devolve o instante em ms. */
export function sinalDeVida(linhas, tomada) {
  return Math.max(ms(tomada.quando), ...comNonce(linhas, tomada, SINAIS_DA_OPERARIA).map((l) => ms(l.quando)));
}

/** `{ vencida, entregue, sinal, silencioMin }`: vence quando o silêncio passa do prazo da própria tomada; entregue não vence. */
export function situacaoDaTomada(linhas, tomada, agora) {
  const sinal = sinalDeVida(linhas, tomada);
  const silencioMin = Math.max(0, Math.floor((ms(agora) - sinal) / 60000));
  const entregue = comNonce(linhas, tomada, new Set(["entrega"])).length > 0;
  return { vencida: !entregue && silencioMin > tomada.prazoMin, entregue, sinal: new Date(sinal).toISOString(), silencioMin };
}

/**
 * Confere uma entrega. `nonce` ou `tentativa` escolhem a tomada (a tomada sem tentativa gravada responde por
 * qualquer uma); sem nenhum, vale a mais nova. `{ ok: true }` sem tomada, ou com a tomada escolhida viva e a mais
 * nova da task. Seletor que não casa com tomada nenhuma só passa se a mais nova já venceu ou foi entregue, e, com
 * `aberturas` dadas, se casar com uma delas (quem não usa `tomar` e foi aberto pela condução segue entregando).
 */
export function conferirEntrega({ linhas, ciclo, task, nonce, tentativa, agora, aberturas }) {
  const todas = tomadasDaTask(linhas, ciclo, task);
  const desconhecido = aberturas !== undefined && semRegistro([...todas, ...aberturas], nonce, tentativa);
  const semTomada = () => (desconhecido ? recusaDesconhecido(task, nonce, tentativa) : { ok: true, semTomada: true });
  if (!todas.length) return semTomada();
  const atual = todas.at(-1);
  const alvo = nonce
    ? todas.filter((t) => t.nonce === nonce).at(-1)
    : Number.isInteger(tentativa)
      ? (todas.filter((t) => t.tentativa === tentativa).at(-1) ?? (atual.tentativa === undefined ? atual : undefined))
      : atual;
  if (!alvo) {
    const s = situacaoDaTomada(linhas, atual, agora);
    if (s.vencida || s.entregue) return semTomada();
    return { ok: false, motivo: "nonce-nao-tomado", nonce: nonce ?? null, tentativa: tentativa ?? null, detalhe: `a ${task} está tomada por outra tentativa e esta nunca a tomou: a entrega está recusada` };
  }
  if (atual.nonce !== alvo.nonce)
    return { ok: false, motivo: "tomada-substituida", nonce: alvo.nonce, tentativa: alvo.tentativa ?? null, detalhe: `a ${task} foi tomada de novo depois da tentativa ${alvo.tentativa ?? "?"}: a entrega dela está recusada` };
  const s = situacaoDaTomada(linhas, alvo, agora);
  if (s.vencida)
    return { ok: false, motivo: "tomada-vencida", nonce: alvo.nonce, tentativa: alvo.tentativa ?? null, prazoMin: alvo.prazoMin, silencioMin: s.silencioMin, detalhe: `a tomada da ${task} está sem sinal de vida há ${s.silencioMin} min (prazo ${alvo.prazoMin}): a task voltou à fila e a entrega atrasada está recusada` };
  // Entregue: a tomada escolhida por falta de tentativa gravada não vale por um seletor que nunca existiu.
  if (s.entregue && desconhecido) return recusaDesconhecido(task, nonce, tentativa);
  return { ok: true, nonce: alvo.nonce, silencioMin: s.silencioMin };
}

function linhasDoLog(decl, ciclo) {
  return logEventos.lerLog(logEventos.arquivoDoLog(ciclo, decl.pastaDoLog));
}

/**
 * Recusa (ErroPlano) o seletor que nunca abriu nem tomou a task, sem olhar a validade: vale antes do `entregar`,
 * cuja repetição (`ja-entregue`) não pode ser barrada por tomada vencida ou substituída.
 */
export function exigirSeletorGravado({ repo, decl, ciclo, task, nonce, tentativa }) {
  const registros = [...tomadasDaTask(linhasDoLog(decl, ciclo), ciclo, task), ...aberturasDaTask({ repo, ciclo, task })];
  if (!semRegistro(registros, nonce, tentativa)) return;
  const r = recusaDesconhecido(task, nonce, tentativa);
  throw new ErroPlano(r.motivo, r.detalhe);
}

/**
 * Recusa (ErroPlano) a entrega de tomada vencida ou substituída. Com `repo`, recusa também o seletor que nunca
 * abriu nem tomou a task.
 */
export function exigirTomadaViva({ repo, decl, ciclo, task, nonce, tentativa, agora = new Date().toISOString() }) {
  const aberturas = repo === undefined ? undefined : aberturasDaTask({ repo, ciclo, task });
  const r = conferirEntrega({ linhas: linhasDoLog(decl, ciclo), ciclo, task, nonce, tentativa, agora, aberturas });
  if (!r.ok) throw new ErroPlano(r.motivo, r.detalhe);
  return r;
}

/**
 * O verbo `tomar`: grava a tomada de `task` com `nonce`. A task com tomada viva de outro nonce não se
 * toma; a vencida, a entregue (ou sem tomada) volta à fila e se toma. O mesmo nonce de novo é `ja-tomada`, a
 * renovação da operária; vencida ou substituída, o nonce dela não volta.
 */
export function tomar({ repo, decl, ciclo, task, nonce, tentativa, agora = new Date().toISOString(), prazoMin = prazoDoSilencio({ repo, ciclo }) }) {
  if (!/^[0-9a-f]{16}$/.test(nonce ?? "")) throw new ErroPlano("uso", "tomar exige --nonce <16 hex> (o nonce da tentativa)");
  const linhas = linhasDoLog(decl, ciclo);
  const todas = tomadasDaTask(linhas, ciclo, task);
  const atual = todas.at(-1);
  const situacao = atual ? situacaoDaTomada(linhas, atual, agora) : null;
  if (atual?.nonce === nonce) {
    if (situacao.vencida) throw new ErroPlano("tomada-vencida", `a tomada da ${task} venceu (${situacao.silencioMin} min sem sinal, prazo ${atual.prazoMin}): abrir outra tentativa, com outro nonce`);
    // `instante` faz de cada renovação um evento novo no log (a chave é o conteúdo).
    return { acao: "ja-tomada", ciclo, task, nonce, tentativa: atual.tentativa ?? null, prazoMin: atual.prazoMin, instante: agora };
  }
  if (todas.some((t) => t.nonce === nonce)) throw new ErroPlano("tomada-substituida", `a ${task} foi tomada de novo depois deste nonce: ele não a retoma`);
  if (Number.isInteger(tentativa) && todas.some((t) => t.tentativa === tentativa))
    throw new ErroPlano("tentativa-ja-tomada", `a tentativa ${tentativa} da ${task} já foi tomada por outro nonce: outra tomada leva o número da tentativa nova`);
  if (situacao && !situacao.vencida && !situacao.entregue)
    throw new ErroPlano("tomada-em-curso", `a ${task} está tomada pela tentativa ${atual.tentativa ?? "?"} e ainda tem sinal de vida: só se toma de novo depois do prazo (${atual.prazoMin} min)`);
  if (!prazoMin) throw new ErroPlano("prazo-nao-medido", `sem a linha operaria-p99-min na nota ${NOTA_DE_PRAZOS} do ciclo: a tomada só nasce com prazo medido`);
  const saida = { acao: ACAO_TOMADA, ciclo, task, nonce, prazoMin, ...(Number.isInteger(tentativa) ? { tentativa } : {}), };
  return saida; // quem grava no log é o despacho dos verbos de git (procedência `registrado`)
}
