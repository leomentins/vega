/**
 * O contexto da sessão que chama, lido no transcript local dela (hotfix conducao-arvore-pronta,
 * 17/12/2026).
 *
 * Por quê: o `context_usage` do `get_session` atrasa depois de uma compactação. Medido na maestra
 * do NEXS-33: a sessão compactou sozinha às 01:28 UTC (467.785 → 22.415 tokens), e o
 * `get_session` seguiu dando 466.610/500.000 enquanto o painel do app dava 158k; o verbo
 * `maestra --contexto` leu o número velho e abriu a pergunta `herdeira-da-maestra` sem motivo.
 * Depois do turno seguinte o `get_session` voltou a bater com o transcript (165.989 nos dois).
 * O transcript é o que o sensor de janela já lê (`references/janela.md` §O sensor): o uso da
 * última resposta do modelo, entrada + cache lido + cache criado.
 *
 * Onde: o núcleo não nomeia host. A função `contextoDaSessao()` do código do adaptador diz o id
 * da sessão e a raiz dos transcripts do host, e chama `contextoNaPasta`: o transcript é
 * `<raiz>/<pasta do projeto>/<id>.jsonl`. Sem a função, sem o id, sem o arquivo, ou ilegível ⇒
 * `null`, e o verbo fica com o número do `--contexto`. Uma `compact_boundary` depois da última
 * resposta (compactou e ainda não respondeu) dá o `postTokens` dela.
 */
import { closeSync, fstatSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import path from "node:path";

const BLOCO = 4 * 1024 * 1024;
const ID_DA_SESSAO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function contextoDoUso(u) {
  if (!u || typeof u !== "object") return null;
  const n = (x) => (Number.isFinite(x) ? x : 0);
  let criacao = n(u.cache_creation_input_tokens);
  if (!criacao && u.cache_creation && typeof u.cache_creation === "object") criacao = Object.values(u.cache_creation).reduce((s, v) => s + (Number(v) || 0), 0);
  const total = n(u.input_tokens) + n(u.cache_read_input_tokens) + criacao;
  return total > 0 ? total : null;
}

/** Uma linha do transcript: `{ usados, origem, modelo? }` (resposta com uso, ou fronteira de compactação), ou `null`. */
export function contextoDaLinha(linha) {
  if (!linha || (linha.indexOf('"usage"') < 0 && linha.indexOf("compact_boundary") < 0)) return null;
  let o;
  try {
    o = JSON.parse(linha);
  } catch {
    return null;
  }
  if (o?.type === "system" && o.subtype === "compact_boundary") {
    const pos = o.compactMetadata?.postTokens;
    return Number.isSafeInteger(pos) && pos > 0 ? { usados: pos, origem: "compactacao" } : null;
  }
  if (o?.type !== "assistant" || o.isSidechain || !o.message || o.message.model === "<synthetic>") return null;
  const usados = contextoDoUso(o.message.usage);
  if (usados === null) return null;
  // O modelo da resposta diz o tamanho da janela (o adaptador o casa com a configuração dele).
  return typeof o.message.model === "string" && o.message.model ? { usados, origem: "resposta", modelo: o.message.model } : { usados, origem: "resposta" };
}

/** O último contexto do arquivo, lido do fim (só o bloco final): `{ usados, origem }` ou `null`. */
export function contextoDoArquivo(arquivo) {
  let fd;
  try {
    fd = openSync(arquivo, "r");
  } catch {
    return null;
  }
  try {
    const bytes = fstatSync(fd).size;
    const tam = Math.min(BLOCO, bytes);
    const buf = Buffer.alloc(tam);
    readSync(fd, buf, 0, tam, bytes - tam);
    const linhas = buf.toString("utf8").split("\n");
    if (tam < bytes) linhas.shift();
    for (let i = linhas.length - 1; i >= 0; i--) {
      const c = contextoDaLinha(linhas[i]);
      if (c) return c;
    }
    return null;
  } catch {
    return null;
  } finally {
    try {
      closeSync(fd);
    } catch {
      // fechar é auxiliar
    }
  }
}

/**
 * O contexto da sessão `id` pelo transcript local: `{ usados, origem, arquivo }` ou `null`.
 * `raiz` é a pasta dos projetos do host, com uma pasta por projeto.
 */
export function contextoNaPasta({ id, raiz }) {
  if (!ID_DA_SESSAO.test(id ?? "") || typeof raiz !== "string" || !raiz) return null;
  const base = raiz;
  let pastas;
  try {
    pastas = readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch {
    return null;
  }
  // O mesmo id em duas pastas (sessão retomada noutra árvore): vale o transcript escrito por último.
  const candidatos = [];
  for (const d of pastas) {
    const arquivo = path.join(base, d.name, `${id}.jsonl`);
    try {
      candidatos.push({ arquivo, mtime: statSync(arquivo).mtimeMs });
    } catch {
      // sem o arquivo nesta pasta
    }
  }
  candidatos.sort((a, b) => b.mtime - a.mtime);
  for (const { arquivo } of candidatos) {
    const c = contextoDoArquivo(arquivo);
    if (c) return { ...c, arquivo };
  }
  return null;
}
