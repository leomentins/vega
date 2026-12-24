/**
 * antigravity-cota.mjs — a cota do aplicativo do Antigravity contra o consumo medido por task
 * (VEGA-43 T31, AC-VEGA43-17, D-VEGA43-17).
 *
 * Só as contas: quem lê a tela é o adaptador. A cota é o percentual que resta da semana; o consumo
 * por task é a mediana entre a amostra da T28 (lida da nota dela) e a diferença de cada passo, que o
 * adaptador grava no log da condução (`cota-do-passo`, `antes` e `depois`). Menos de 1 ponto conta
 * como 1; diferença negativa (a semana virou) se descarta. O que não se lê vira pergunta, nunca
 * "cabe". Nenhum número de plano mora aqui.
 */

import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as logEventos from "../log-eventos.mjs";

export const ACAO_DO_PASSO = "cota-do-passo";

/** O verbo de pergunta da condução (T13). Repetido daqui: importar `regras.mjs` fecha ciclo com o registro de hosts. */
export const VERBO_DA_PERGUNTA = "pergunta/comando.mjs abrir --arquivo - --origem maestra";

/** A nota da medida no aplicativo (T28), a primeira amostra de consumo por task: com o ciclo vivo e arquivado. */
export const NOTAS_DA_MEDIDA = Object.freeze(
  [
    "../../../../../../.agents/ciclo/vega/VEGA-43-harness-agnostico/notes/medida-app-T28.md",
    "../../../../../../.agents/ciclo/vega/closed/VEGA-43-harness-agnostico/notes/medida-app-T28.md",
  ].map((c) => fileURLToPath(new URL(c, import.meta.url))),
);

const emPercentual = (n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100;

/**
 * O que resta, pelo texto do painel de uso: o MENOR dos percentuais (o painel pode mostrar mais de um
 * limite, e o que acaba primeiro é o que barra). Sem percentual, ou com um fora de 0 a 100, `null`.
 */
export function lerPercentual(texto) {
  const lidos = [...String(texto ?? "").matchAll(/(-?\d+(?:[.,]\d+)?)\s*%/g)].map((m) => Number(m[1].replace(",", ".")));
  return lidos.length && lidos.every(emPercentual) ? Math.min(...lidos) : null;
}

/** `consumo-por-task:` da primeira nota que existe; nenhuma, ou sem a linha, `null`. */
export function consumoDaNota(arquivos = NOTAS_DA_MEDIDA) {
  for (const arquivo of [arquivos].flat()) {
    let texto;
    try {
      texto = readFileSync(arquivo, "utf8");
    } catch (e) {
      if (e.code === "ENOENT") continue;
      throw e;
    }
    const m = /^consumo-por-task:\s*(\d+(?:\.\d+)?)/m.exec(texto);
    return m ? Math.max(1, Number(m[1])) : null;
  }
  return null;
}

/** Os pontos que um passo gastou, ou `null` quando a diferença não serve de amostra. */
export function amostraDoPasso(antes, depois) {
  if (!emPercentual(antes) || !emPercentual(depois) || depois > antes) return null;
  return Math.max(1, antes - depois);
}

/** As amostras de todos os ciclos da pasta do log: a conta é a mesma entre eles. */
export function amostrasDoLog(pasta) {
  let arquivos;
  try {
    arquivos = readdirSync(pasta).filter((a) => a.endsWith(".jsonl"));
  } catch (e) {
    if (e.code === "ENOENT") return [];
    throw e;
  }
  return arquivos
    .flatMap((a) => logEventos.lerLog(path.join(pasta, a)))
    .filter((l) => l.linha === "evento" && l.acao === ACAO_DO_PASSO)
    .map((l) => amostraDoPasso(l.atributos?.antes, l.atributos?.depois))
    .filter((n) => n !== null);
}

export function gravarPasso(pasta, { ciclo, task, tentativa, nonce, antes, depois }) {
  logEventos.registrar({ acao: ACAO_DO_PASSO, ciclo, task, tentativa, nonce, antes, depois }, { procedencia: "observado", pasta });
}

/** A mediana das amostras, a da nota entre elas; sem nenhuma, `null`. */
export function consumoPorTask({ inicial = null, amostras = [] }) {
  const todas = [...(inicial === null ? [] : [inicial]), ...amostras].sort((a, b) => a - b);
  if (!todas.length) return null;
  const meio = todas.length >> 1;
  return todas.length % 2 ? todas[meio] : (todas[meio - 1] + todas[meio]) / 2;
}

/** `{ estado: "livre" }` só quando a cota lida cobre o consumo; o resto é `perguntar`, com a pergunta da troca de host. */
export function decidirPelaCota({ restante, consumo, task }) {
  const semConsumo = !(typeof consumo === "number" && consumo >= 1);
  if (emPercentual(restante) && !semConsumo && restante >= consumo) return { estado: "livre" };
  const motivo = !emPercentual(restante)
    ? "a cota do aplicativo não se leu"
    : semConsumo
      ? "não há consumo medido por task"
      : `restam ${restante} pontos da semana e uma task gasta ${consumo}`;
  return { estado: "perguntar", motivo, pergunta: perguntaDaTroca(task, motivo) };
}

/** A pergunta na forma que o `comando.mjs abrir` lê (T13); falta o `numero`, de quem a abre. */
function perguntaDaTroca(task, motivo) {
  return {
    verbo: VERBO_DA_PERGUNTA,
    falta: ["pergunta.numero"],
    entrada: {
      pergunta: {
        assunto: "cota-do-antigravity",
        papel: "operador",
        has_patient_data: false,
        itens: [
          {
            titulo: `Trocar de host para abrir a ${task}?`,
            contexto: `A ${task} não abre no Antigravity: ${motivo}.`,
            opcoes: [
              { texto: "trocar de host e seguir do mesmo ponto", pro: "o ciclo não para", contra: "o custo passa para o outro host" },
              { texto: "esperar a cota do Antigravity renovar", pro: "o custo fica na conta do aplicativo", contra: "o ciclo para até a semana virar" },
            ],
            recomendada: "a",
            motivo: "a task não abre sem cota que a cubra",
            coordenadas: { estrago: "desfaz_no_git/ramo_do_ciclo", etapa: "execucao/task", quem_decide: "engenharia/operador_da_sessao", o_que_toca: "harness" },
          },
        ],
      },
    },
  };
}
