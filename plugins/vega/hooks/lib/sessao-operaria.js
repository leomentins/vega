"use strict";
// sessao-operaria — esta sessão é a operária de uma task conduzida? Uma regra só, para os
// hooks que precisam separar a filha da maestra (`operaria-stop-guard`, `conducao-nonce-guard`,
// `operaria-alcance-guard`).
//
// POR QUE NÃO PELO USUÁRIO. Antes a filha rodava com um usuário do SO próprio, numa ponte só
// dela, e o usuário do SO bastava. Desde [[decisions/filha-herdeira-da-maestra]] ela nasce no
// ambiente de quem a cria — mesmo usuário, mesmos hooks, mesma pasta de log —, e o que a
// distingue é o NASCIMENTO: o `prompt` do `create_session` é a partida da condução (`conducao.mjs
// abrir`; o brief inteiro, nos scripts antigos), e as duas abrem
// com o cabeçalho do contrato (`contrato da operária — T<k> · nonce \`<x>\``, composto por
// `task-brief.mjs --operaria`).
//
// A REGRA. Vale só a PRIMEIRA mensagem de usuário com texto do transcript — o pedido com que a
// sessão nasceu. Ficam de fora, antes dela: `isMeta`, `isCompactSummary`, `isSidechain` e o eco de
// comando local (`<command-…>`, `<local-command-…>`, que o `/clear` grava antes do pedido).
// Cabeçalho do contrato em mensagem posterior NÃO faz operária: o resumo de compactação da
// maestra, ou um brief que o operador cole na conversa, citam o cabeçalho e a maestra não vira filha.
//
// CUSTO. O `Stop` corre a cada resposta de toda sessão: a leitura para na primeira mensagem de
// usuário, em blocos, com teto de bytes.
//
// TRÊS RESPOSTAS, NUNCA DUAS (`lerSessao`). "Não é operária" só sai de uma leitura POSITIVA:
// transcript lido até o pedido (ou até o fim) sem o contrato ⇒ `{ estado: "comum" }`. Caminho
// ausente, arquivo que não abre ou não se lê, e teto de bytes atingido antes do pedido ⇒
// `{ estado: "ilegivel", motivo }` — quem chama decide o lado seguro (o `alcance-guard` pergunta,
// o `stop-guard` grava `erro`), nunca o lê como sessão comum. `contratoDaSessao` é o atalho de
// quem só quer o contrato e trata a dúvida como "não é operária" (o `nonce-guard`, em que isso
// é o lado que julga).

const fs = require("node:fs");
const { StringDecoder } = require("node:string_decoder");
const os = require("node:os");
const path = require("node:path");

const CONTRATO_RE =
  /contrato da operária — (T\d{1,3}) · nonce `([0-9a-f]{16})`/;
const BLOCO = 64 * 1024;
const TETO_BYTES = 8 * 1024 * 1024;
const ECO_DE_COMANDO = /^\s*<(?:command-|local-command-)/;

function textosDe(conteudo) {
  if (typeof conteudo === "string") return [conteudo];
  if (!Array.isArray(conteudo)) return [];
  return conteudo
    .filter((p) => p && p.type === "text" && typeof p.text === "string")
    .map((p) => p.text);
}

/**
 * Uma linha do JSONL: `undefined` quando ela não decide (não é pedido de usuário), ou o texto do
 * pedido (string, possivelmente sem contrato) quando é a mensagem que decide.
 */
function pedidoDaLinha(linha) {
  if (!linha) return undefined;
  let o;
  try {
    o = JSON.parse(linha);
  } catch {
    return undefined;
  }
  if (!o || o.type !== "user" || !o.message) return undefined;
  if (o.isMeta || o.isCompactSummary || o.isSidechain) return undefined;
  const textos = textosDe(o.message.content).filter((t) => t.trim());
  if (!textos.length) return undefined; // só tool_result: não é pedido
  if (textos.every((t) => ECO_DE_COMANDO.test(t))) return undefined;
  return textos.join("\n");
}

function contratoDoPedido(pedido) {
  const m = CONTRATO_RE.exec(pedido);
  return m ? { task: m[1], nonce: m[2] } : null;
}

/** Sobre o texto inteiro do transcript: `{ task, nonce }` ou `null`. */
function contratoDoTranscript(texto) {
  for (const l of String(texto).split("\n")) {
    const p = pedidoDaLinha(l);
    if (p !== undefined) return contratoDoPedido(p);
  }
  return null;
}

// A referência da tentativa que o contrato manda empurrar (`refs/conducao/<ciclo>/T<k>/<n>`) dá o
// ciclo e a tentativa da operária, que o `operaria-alcance-guard` usa para liberar só o push do
// aviso DELA (P22 do ATRM-51). Ausente no pedido, ou mais de uma referência distinta da mesma
// task (pedido que cita tentativa anterior) ⇒ os dois campos não vêm: a dúvida não libera.
const REF_DA_TENTATIVA_RE =
  /refs\/conducao\/([A-Za-z0-9._-]+)\/(T\d{1,3})\/(\d+)/g;

function tentativaDoPedido(pedido, task) {
  const refs = new Set(
    [...String(pedido).matchAll(REF_DA_TENTATIVA_RE)]
      .filter((x) => x[2] === task)
      .map((x) => `${x[1]}\u0000${x[3]}`),
  );
  if (refs.size !== 1) return {};
  const [ciclo, n] = [...refs][0].split("\u0000");
  return { ciclo, tentativa: Number(n) };
}

const decidido = (contrato, pedido = "") =>
  contrato
    ? {
        estado: "operaria",
        ...contrato,
        ...tentativaDoPedido(pedido, contrato.task),
      }
    : { estado: "comum" };
const ilegivel = (motivo) => ({ estado: "ilegivel", motivo });

/**
 * O pedido de nascimento, lendo só até ele: `{ estado: "lido", pedido }` (`pedido` = `null` quando o
 * transcript acaba sem pedido) ou `{ estado: "ilegivel", motivo: "sem-caminho" | "transcript-ilegivel" | "teto" }`.
 * Quem quer outro papel que não o da operária (o sensor de janela reconhece a condutora pela
 * partida dela, `papelDoPedido`) lê por aqui. `teto` (bytes) é ponto de troca para a suíte.
 */
function lerPedido(caminho, { teto = TETO_BYTES } = {}) {
  if (typeof caminho !== "string" || !caminho) return ilegivel("sem-caminho");
  let fd;
  try {
    fd = fs.openSync(caminho, "r");
  } catch {
    return ilegivel("transcript-ilegivel");
  }
  const lido = (p) => ({ estado: "lido", pedido: p === undefined ? null : p });
  try {
    const buf = Buffer.alloc(BLOCO);
    // O decoder guarda o caractere multibyte cortado na borda do bloco.
    const dec = new StringDecoder("utf8");
    let resto = "";
    let lidos = 0;
    for (;;) {
      if (lidos >= teto) return ilegivel("teto");
      const n = fs.readSync(fd, buf, 0, BLOCO, null);
      if (n <= 0) return lido(pedidoDaLinha(resto + dec.end()));
      lidos += n;
      resto += dec.write(buf.subarray(0, n));
      const linhas = resto.split("\n");
      resto = linhas.pop();
      for (const l of linhas) {
        const p = pedidoDaLinha(l);
        if (p !== undefined) return lido(p);
      }
    }
  } catch {
    return ilegivel("transcript-ilegivel");
  } finally {
    try {
      fs.closeSync(fd);
    } catch {
      // fechar é auxiliar
    }
  }
}

/**
 * Pelo caminho do transcript, lendo só até o primeiro pedido:
 * `{ estado: "operaria", task, nonce[, ciclo, tentativa] }` · `{ estado: "comum" }` (leitura positiva, sem contrato) ·
 * `{ estado: "ilegivel", motivo: "sem-caminho" | "transcript-ilegivel" | "teto" }`.
 * `teto` (bytes) é ponto de troca para a suíte.
 */
function lerSessao(caminho, opcoes) {
  const r = lerPedido(caminho, opcoes);
  if (r.estado !== "lido") return r;
  return r.pedido === null ? decidido(null) : decidido(contratoDoPedido(r.pedido), r.pedido);
}

// PAPEL DE NASCIMENTO NOS DOIS MODOS (VEGA-37 T11, D-VEGA37-21). A condutora de fase nasce do
// `textoDaProximaSessao` (`Conduzir <ciclo> — F<n>, pela skill …conducao/SKILL.md`), o mesmo texto
// no modelo de três papéis (a maestra a criava) e no de dois (a condutora que fecha a fase cria a
// seguinte). A condutora de fechamento nasce do `textoDoFechamento`, cuja segunda linha é
// `Ciclo conduzido (worktree: …)` nos dois modos — antes a sessão de fechamento da maestra, agora a
// condutora `fechamento`. A maestra não tem pedido próprio: o sensor de janela a reconhece pelo
// comando que ela roda.
const CONDUTORA_RE = /^\s*Conduzir \S+ — F\d{1,2}, pela skill \S*(?:conduct|conducao)\/SKILL\.md/;
const FECHAMENTO_RE = /^[^\n]*\S[^\n]*\nCiclo conduzido \(worktree: /;

/** Papel pelo pedido de nascimento (texto ou `null`): `operaria` · `condutora` · `comum`. */
function papelDoPedido(pedido) {
  if (typeof pedido !== "string") return "comum";
  if (CONTRATO_RE.test(pedido)) return "operaria";
  if (CONDUTORA_RE.test(pedido) || FECHAMENTO_RE.test(pedido)) return "condutora";
  return "comum";
}

/**
 * Atalho: `{ task, nonce }` só com leitura positiva de operária; `null` em sessão comum E na
 * dúvida. Quem precisa separar "comum" de "não li" usa `lerSessao`.
 */
function contratoDaSessao(caminho, opcoes) {
  const r = lerSessao(caminho, opcoes);
  return r.estado === "operaria" ? { task: r.task, nonce: r.nonce } : null;
}

// PELO ID DA SESSÃO (hotfix vega-sessao-da-marca). O `corrigir-sessao` da condução prova que uma
// sessão é a operária de uma task pelo transcript dela, que sobrevive à limpeza da árvore
// arquivada. A pasta de projeto de cada sessão da ponte é o caminho da árvore codificado, que
// termina em `-bridge-cse-<X>` (a árvore `.claude/worktrees/bridge-cse_<X>`, da sessão `session_<X>`).

/** A pasta dos transcripts desta estação: `<CLAUDE_CONFIG_DIR ou ~/.claude>/projects`. */
function pastaDosTranscripts(env = process.env) {
  return path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "projects");
}

/**
 * Os contratos de operária com que a sessão `sessao` (`session_<X>` ou `cse_<X>`) nasceu, pelo
 * `lerSessao` de cada transcript da pasta de projeto dela: `{ contratos, naoLi }`. `contratos` são
 * `{ estado: "operaria", task, nonce, ciclo?, tentativa?, arquivo }`, todos (quem chama escolhe o que
 * casa); `naoLi` diz, sem conteúdo, o que não se leu (a pasta, uma pasta de projeto, um transcript
 * ilegível): "não li" nunca sai como "não nasceu da task".
 */
function contratosPeloIdDaSessao(sessao, { pasta = pastaDosTranscripts() } = {}) {
  const contratos = [];
  const naoLi = [];
  const m = /^(?:session|cse)_([A-Za-z0-9]{8,64})$/.exec(typeof sessao === "string" ? sessao : "");
  if (!m) return { contratos, naoLi: [`id fora da forma session_<X>/cse_<X>: ${String(sessao).slice(0, 80)}`] };
  if (typeof pasta !== "string" || !pasta) return { contratos, naoLi: ["pasta dos transcripts não declarada"] };
  let dirs;
  try {
    dirs = fs.readdirSync(pasta, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name.endsWith(`-bridge-cse-${m[1]}`));
  } catch (e) {
    return { contratos, naoLi: [`a pasta dos transcripts ${pasta} (${e.code ?? e.message})`] };
  }
  for (const d of dirs) {
    let arquivos;
    try {
      arquivos = fs.readdirSync(path.join(pasta, d.name)).filter((n) => n.endsWith(".jsonl"));
    } catch (e) {
      naoLi.push(`a pasta de projeto ${d.name} (${e.code ?? e.message})`);
      continue;
    }
    for (const n of arquivos) {
      const arquivo = path.join(pasta, d.name, n);
      const r = lerSessao(arquivo);
      if (r.estado === "operaria") contratos.push({ ...r, arquivo });
      else if (r.estado === "ilegivel") naoLi.push(`o transcript ${n} (${r.motivo})`);
    }
  }
  return { contratos, naoLi };
}

module.exports = {
  CONTRATO_RE,
  CONDUTORA_RE,
  FECHAMENTO_RE,
  lerPedido,
  papelDoPedido,
  contratoDoTranscript,
  contratoDaSessao,
  lerSessao,
  pastaDosTranscripts,
  contratosPeloIdDaSessao,
};
