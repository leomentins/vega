/**
 * entrega.mjs — a entrega por verbo de qualquer agente (VEGA-43 T12, D-VEGA43-7, D-VEGA43-11, AC-VEGA43-9).
 *
 * `entregar T<k> --desfecho OK|FALHA --nonce <n>` é o aviso da operária (`T<k>-OK <sha8> <nonce>` ou
 * `T<k>-FALHA <motivo> <nonce>`) dado por verbo, para o host que não responde por texto. A conferência é a
 * mesma da operária que responde por texto: o aviso passa pelo `lerAviso` da condução e a tomada tem de estar viva
 * (`exigirTomadaViva`, T11). Sai UMA vez por tentativa, também na falha: a segunda entrega do mesmo nonce
 * devolve `ja-entregue` com o desfecho gravado e não muda nada. O nonce (com a tentativa) liga o despacho à
 * task; o custo dela entra pela tabela única de preço, por host e modelo (`custoDaTask`), com o host e o
 * modelo da marca `marcada` (T10) quando a entrega não os diz. Host sem preço entrega do mesmo jeito, com o
 * motivo no custo. Só ids, nonce, sha, host, modelo e contagens: nada de texto livre no log.
 */
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { HOST_PADRAO, REGISTRO_DE_HOSTS } from "./hosts/escolha.mjs";
import { ErroPlano } from "./ler-plano.mjs";
import * as logEventos from "./log-eventos.mjs";
import { exigirTomadaViva, tomadasDaTask } from "./tomada.mjs";

export const ACAO_ENTREGA = "entrega";
export const DESFECHOS = Object.freeze(["OK", "FALHA"]);

const TASK_RE = /^T\d{1,3}$/;
const NONCE_RE = /^[0-9a-f]{16}$/;
const SHA_RE = /^[0-9a-f]{7,40}$/;
const HOST_RE = /^[a-z0-9._-]{1,40}$/;
const MOTIVO_RE = /^[A-Za-z0-9._:/+@-]{1,80}$/;
const CAMPOS_DE_TOKENS = Object.freeze(["input", "output", "cacheRead", "cacheWrite"]);

/** A tabela única de preço mora no projeto, não no plugin (o pacote da Vega não importa de fora dele). */
export const TABELA_DE_PRECO = path.join(REGISTRO_DE_HOSTS[HOST_PADRAO].pastaDeConfig, "scripts", "agentic-parsing", "model-pricing.mjs");

/** O `custoDaTask` da tabela do projeto em `repo`, ou `null` se o projeto não a tem (o custo sai com `tabela-ausente`). */
export function custoDoProjeto(repo) {
  const arquivo = path.join(repo, TABELA_DE_PRECO);
  if (!existsSync(arquivo)) return null;
  const mod = createRequire(import.meta.url)(arquivo);
  return typeof mod.custoDaTask === "function" ? mod.custoDaTask : null;
}

/** Entregas gravadas da task, das mais velhas às mais novas (`{ nonce, tentativa, desfecho }`). */
export function entregasDaTask(linhas, ciclo, task) {
  const alvo = `task:${ciclo}/${task}`;
  return linhas
    .filter((l) => l?.linha === "evento" && l.acao === ACAO_ENTREGA && Array.isArray(l.objetos) && l.objetos.some((o) => o.id === alvo))
    .map((l) => ({ nonce: l.atributos?.nonce, tentativa: l.atributos?.tentativa, desfecho: l.atributos?.desfecho, motivo: l.atributos?.motivo, sha: l.atributos?.sha }))
    .filter((e) => typeof e.nonce === "string");
}

/** Tokens da entrega: só inteiros não negativos nos campos que a tabela de preço conhece. */
export function tokensDaEntrega(tokens) {
  const out = {};
  for (const [k, v] of Object.entries(tokens ?? {})) {
    if (!CAMPOS_DE_TOKENS.includes(k)) throw new ErroPlano("uso", `entregar: contagem de tokens desconhecida: ${k}`);
    if (!Number.isInteger(v) || v < 0) throw new ErroPlano("uso", `entregar: ${k} deve ser inteiro não negativo`);
    out[k] = v;
  }
  return out;
}

/**
 * O verbo `entregar`. `lerAviso` é o do `conducao.mjs` (injetado: ele importa este arquivo); `custoDaTask`, o da tabela do projeto (`custoDoProjeto`). `marcas` são as
 * marcas do ciclo, para o host e o modelo da `marcada` quando `host`/`modelo` não vêm. Quem grava no log é o
 * despacho dos verbos de git (procedência `registrado`), como no `tomar`.
 */
export function entregar({ decl, ciclo, task, nonce, tentativa, desfecho, motivo, sha, host, modelo, tokens, marcas = [], lerAviso, custoDaTask = null, agora = new Date().toISOString() }) {
  if (!TASK_RE.test(task ?? "")) throw new ErroPlano("uso", `entregar exige T<k> (veio ${JSON.stringify(task ?? null)})`);
  if (!NONCE_RE.test(nonce ?? "")) throw new ErroPlano("uso", "entregar exige --nonce <16 hex> (o nonce da tentativa)");
  if (!DESFECHOS.includes(desfecho)) throw new ErroPlano("uso", "entregar exige --desfecho OK|FALHA");
  const arg = desfecho === "OK" ? sha : motivo;
  if (desfecho === "OK" && !SHA_RE.test(arg ?? "")) throw new ErroPlano("uso", "entregar OK exige --sha <sha8> (o commit empurrado)");
  if (desfecho === "FALHA" && !MOTIVO_RE.test(arg ?? "")) throw new ErroPlano("uso", "entregar FALHA exige --motivo <token curto, sem espaço>");

  // A mesma conferência do aviso da operária: o texto que ela escreveria tem de ser legível pela condução.
  const aviso = lerAviso(`${task}-${desfecho} ${arg} ${nonce}`);
  if (!aviso || aviso.task !== task || aviso.nonce !== nonce || aviso.tipo !== desfecho)
    throw new ErroPlano("aviso-ilegivel", `a entrega ${task}-${desfecho} ${nonce} não tem a forma do aviso da operária`);

  // Uma vez só: o mesmo nonce entregue de novo devolve o que foi gravado e não grava nada.
  const linhas = logEventos.lerLog(logEventos.arquivoDoLog(ciclo, decl.pastaDoLog));
  const anterior = entregasDaTask(linhas, ciclo, task).findLast((e) => e.nonce === nonce);
  if (anterior) return { acao: "ja-entregue", ciclo, task, nonce, tentativa: anterior.tentativa ?? null, desfecho: anterior.desfecho };

  // A tomada tem de estar viva e ser a mais nova (T11): tentativa vencida ou substituída é recusada com motivo.
  exigirTomadaViva({ decl, ciclo, task, nonce, agora });
  const tomadas = tomadasDaTask(linhas, ciclo, task);
  const daTomada = tomadas.findLast((t) => t.nonce === nonce);
  // Quem entrega por verbo toma por verbo: task com tomada gravada não aceita nonce nunca tomado, nem depois de vencer.
  if (tomadas.length && !daTomada) throw new ErroPlano("nonce-nao-tomado", `a ${task} tem tomada gravada e este nonce nunca a tomou: a entrega está recusada`);
  const idDaTentativa = Number.isInteger(tentativa) ? tentativa : (daTomada?.tentativa ?? null);

  const marca = marcas.findLast((m) => m.tipo === "marcada" && m.task === task);
  const hostDaEntrega = String(host || marca?.host || "").trim().toLowerCase();
  const modeloDaEntrega = String(modelo || marca?.modelo || "").trim();
  // O host vai para o log como token: forma que o log descartaria é erro de uso, não perda calada.
  if (hostDaEntrega && !HOST_RE.test(hostDaEntrega)) throw new ErroPlano("uso", "entregar: --host deve ser um token curto, sem espaço");
  const contagem = tokensDaEntrega(tokens);
  const { custoUsd, semPreco, motivo: semMotivo } = Object.keys(contagem).length
    ? !custoDaTask
      ? { custoUsd: null, semPreco: true, motivo: "tabela-ausente" }
      : hostDaEntrega
      ? custoDaTask({ host: hostDaEntrega, model: modeloDaEntrega, tokens: contagem })
      : { custoUsd: null, semPreco: true, motivo: "host-ausente" }
    : { custoUsd: null, semPreco: true, motivo: "sem-tokens" };

  return {
    acao: ACAO_ENTREGA,
    ciclo,
    task,
    nonce,
    ...(idDaTentativa !== null ? { tentativa: idDaTentativa } : {}),
    desfecho,
    ...(desfecho === "OK" ? { sha: arg } : { motivo: arg }),
    ...(modeloDaEntrega ? { modelo: modeloDaEntrega } : {}),
    host: hostDaEntrega || null,
    custo: semPreco ? { custoUsd: null, semPreco: true, motivo: semMotivo } : { custoUsd, tokens: contagem },
  };
}
