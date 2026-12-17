#!/usr/bin/env node
/**
 * resumo-da-filha.mjs — resumo curto da saída do `list_events` de uma filha (VEGA-41 T13, AC-VEGA41-3).
 *
 * A maestra não lê a listagem inteira: a ferramenta já a salvou num arquivo, e este script devolve
 * em poucas linhas o que a decisão pede — o último `result` (primeira linha e nonce), a contagem
 * de eventos por tipo, a última pergunta aberta e o caminho do arquivo. Nunca o corpo das mensagens
 * (só a primeira linha do `result`, que é o aviso; a pergunta vai como a linha do aviso, sem as
 * seguintes). O rastro inteiro fica no arquivo.
 *
 * Uso: `node resumo-da-filha.mjs --arquivo <saída do list_events>`. Saída: JSON de uma linha.
 * Arquivo ilegível ⇒ exit 1.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { eventosDoTextoDoListEvents } from "../pergunta/prova.mjs";

const TIPOS = ["result", "assistant", "user", "system", "control_request", "control_response", "stream_event", "tool_progress", "tool_use_summary", "rate_limit_event", "env_manager_log", "keep_alive"];
const AVISO = /^(T\d+)-(OK|PASSADA|FALHA)\b/;
const TETO_LINHA = 200;

const tipoDe = (ev) => {
  if (typeof ev.kind === "string") return ev.kind;
  if (typeof ev.type === "string" && ev.type !== "event") return ev.type;
  return TIPOS.find((t) => ev[t] !== undefined && ev[t] !== null) ?? "other";
};

const textoDe = (ev) => {
  const r = ev.result ?? ev.data?.result ?? ev;
  if (typeof r === "string") return r;
  if (typeof r?.result === "string") return r.result;
  const c = r?.content ?? r?.message?.content;
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.filter((b) => b?.type === "text").map((b) => b.text ?? "").join("\n");
  return "";
};

const primeiraLinha = (t) => (String(t).split("\n").find((l) => l.trim() !== "") ?? "").trim().slice(0, TETO_LINHA);

/** Resumo de uma lista de eventos já lida; nunca o corpo das mensagens. */
export function resumir(eventos, arquivo) {
  const por_tipo = {};
  let ultimoResult = null;
  let pergunta = null;
  for (const ev of eventos) {
    const tipo = tipoDe(ev);
    por_tipo[tipo] = (por_tipo[tipo] ?? 0) + 1;
    if (tipo !== "result") continue;
    const linha = primeiraLinha(textoDe(ev));
    const quando = Date.parse(ev.created_at ?? ev.timestamp ?? "");
    if (!ultimoResult || (Number.isFinite(quando) && quando >= (ultimoResult.quando ?? -Infinity)) || !Number.isFinite(ultimoResult.quando)) {
      ultimoResult = { linha, quando: Number.isFinite(quando) ? quando : null };
    }
    if (/^T\d+-FALHA pergunta\b/.test(linha)) pergunta = linha;
  }
  const m = ultimoResult ? AVISO.exec(ultimoResult.linha) : null;
  const nonce = ultimoResult ? (/\b([0-9a-f]{16})\b/.exec(ultimoResult.linha)?.[1] ?? null) : null;
  return {
    arquivo,
    total: eventos.length,
    por_tipo,
    ultimo_result: ultimoResult ? { linha: ultimoResult.linha, aviso: m ? m[2] : null, nonce } : null,
    ultima_pergunta_aberta: pergunta && ultimoResult?.linha === pergunta ? pergunta : null,
  };
}

export function resumirArquivo(arquivo) {
  const eventos = eventosDoTextoDoListEvents(readFileSync(arquivo, "utf8"));
  if (!eventos) throw new Error(`arquivo ilegível como saída de list_events: ${arquivo}`);
  return resumir(eventos, path.resolve(arquivo));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const i = process.argv.indexOf("--arquivo");
  const arquivo = i > 0 ? process.argv[i + 1] : null;
  if (!arquivo) {
    console.error("uso: resumo-da-filha.mjs --arquivo <saída do list_events>");
    process.exit(2);
  }
  try {
    console.log(JSON.stringify(resumirArquivo(arquivo)));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
