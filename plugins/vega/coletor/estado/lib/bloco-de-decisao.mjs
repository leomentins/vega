#!/usr/bin/env node
// .claude/scripts/estado/lib/bloco-de-decisao.mjs
// Hotfix coleta-decisoes-do-operador (28/10/2026) — le um bloco de decisao no formato de
// [[decisions/leo-gate-output-format]] e pareia com a resposta do operador. Puro: sem banco, sem
// arquivo, sem import: vai com o extrator de conversas para o plugin (`.vega/lista-corpo.txt`). Quem usa: o
// hook `decisao-do-operador.mjs` (ao vivo) e `decisoes/extrair-conversas.mjs` (a chave e a tabela de opcoes).
//
// O QUE ELE RECONHECE: o ULTIMO bloco do texto — cabecalho `**Decisao/Decisoes de <papel> — …**`
// (ou as formas antigas `**N decisoes …**`), itens `D3.` (ou os antigos `3.` / `13.1.` / `F0.2.`),
// opcoes `- (a) …` ou linha de tabela `| (a) … | pro | contra |`, `→ Recomendo (a) — motivo` e o
// fecho `Diz D3 e a letra, ou texto livre, para eu seguir.` (ou o antigo `Diz … e eu toco.`, que
// segue lido: a coleta rele conversas passadas). Sem fecho, nao ha bloco: o fecho e a marca de que
// o agente parou esperando o operador. Formato novo: ruling de Leo 16/11/2026 (hotfix
// vega-fecho-do-bloco, decisoes 1a-4a).
//
// O QUE ELE NAO FAZ: nao adivinha. Resposta sem letra valida para um item deixa `escolha` nula;
// resposta sem nenhuma letra valida para item nenhum e prosa — `alternativa_livre: true` em todos.
//
// ── WIRING (script-created-without-invoker) ──
//   1. `.claude/hooks/decisao-do-operador.mjs` — PRODUCAO.
//   2. `.claude/scripts/estado/__tests__/decisao.test.mjs` — teste.

const CABECALHO = /^\s*\*\*(?:Decis(?:ão|ao|ões|oes) (?:d[eo] [^*]+|(?:societ[áa]ri[ao]s?|cl[íi]nico-regulat[óo]ri[ao]s?)(?: [^*]*)?)|\d+ decis(?:ões|oes|ão|ao)[^*]*)\*\*\s*$/im;
/** Resposta que e pergunta de volta, nao decisao. Unica fonte: `lib/metricas.mjs` importa daqui. */
export const RE_PERGUNTA = /\?\s*$|^\s*(o que|por que|porque|quanto|qual|quais|quem|onde|quando)\b/i;
/** Fecho do bloco: o de 16/11/2026 (`Diz D3 e a letra, ou texto livre, para eu seguir.`) ou o antigo (`Diz 3 e eu toco.`). Unica fonte: o hook importa daqui. */
export const FECHO = /Diz\s+[^\n]*?\s+e eu toco\.?|Diz\s+D?\d+[^\n]*?\s+para eu seguir\.?/i;
const ITEM = /^\s*((?:F|D)?\d+(?:\.\d+)?)\.\s+(.+?)\s*$/;
const OPCAO = /^\s*[-*]\s*\(([a-z])\)\s*(.+?)\s*$/;
// Cabecalho (`| Opcao | Pro | Contra |`) e separador (`|---|---|`) da tabela de opcoes: nao sao
// contexto. Outra linha de tabela sem letra (tabela de dados no contexto) segue como contexto.
const CABECALHO_DE_TABELA = /^\s*\|\s*Op[çc][ãa]o\s*\||^\s*\|(?:\s*:?-{2,}:?\s*\|)+\s*$/i;

/**
 * Opcao numa linha da tabela Opcao | Pro | Contra (16/11/2026): letra no comeco da primeira celula,
 * em negrito ou nao; letra sozinha na celula desloca o texto para a seguinte; `\|` e barra literal.
 * Devolve `null` se a linha nao e de tabela ou a primeira celula nao abre com `(x)`.
 */
export function opcaoDeTabela(linha) {
  if (!/^\s*\|/.test(linha)) return null;
  const celulas = linha
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|\s*$/, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, "|"));
  const m = celulas[0].match(/^\*{0,2}\(([a-z])\)\*{0,2}\s*(.*)$/);
  if (!m) return null;
  let texto = m[2].trim();
  let resto = celulas.slice(1);
  if (!texto && resto.length) [texto, ...resto] = resto;
  const [pro, contra] = resto;
  return { letra: m[1], texto, ...(pro ? { pro } : {}), ...(contra ? { contra } : {}) };
}
const RECOMENDO = /^\s*→\s*Recomendo\s*\(?([a-z]{1,6})\)?\s*(?:[—–-]\s*)?(.*?)\s*$/i;
const DECIDE = /^\s*_Decide:_\s*(.+?)\s*$/;
const DOMINIO = /\[([^\]]{2,40})\]|^\s*\(([^)]{2,40})\)/;

// Chave tipada escondida (ruling de Leo, item 19, 29/10/2026: "19-a"): o numero visivel e um
// inteiro sem prefixo (do ciclo em sessao de ciclo desde 13/11/2026, `decisao reservar`; da
// sessao fora dele), e a chave vai num comentario HTML no fim do bloco —
// `<!-- decisao 19 = VEGA-29/F4/T29/57 · origem condutora -->`. Sem comentario, nada muda.
// Limites: so vale comentario DEPOIS do cabecalho do bloco (antes dele, a chave fica nula) e so
// item de numero inteiro — `13.1`/`F0.2` sao a forma antiga e nao levam chave.
// Desde o hotfix vega-bloco-com-coordenadas (21/12/2026, decisao 3b do operador) a chave leva tambem
// as quatro coordenadas do VEGA-39, em segmentos depois da origem:
// `<!-- decisao D3 = <ciclo>/<fase>/<task>/<codigo> · origem <papel> · estrago <g/e> · etapa <g/e> · quem <g/e> · toca <g/e> -->`.
// O grupo 3 pega os segmentos `· <nome> <valor>` (um ou mais); a leitura de cada um e de `segmentosDaChave`.
const CHAVE_TIPADA = /<!--\s*decis(?:ão|ao)\s+D?(\d{1,4})\s*=\s*([^·\s][^·]*?)\s*((?:·[^·]*?)*)\s*-->/gi;

/** Segmento da chave -> nome da coordenada (`quem` e `toca` sao os nomes curtos do comentario). */
export const SEGMENTOS_DE_COORDENADA = Object.freeze({ estrago: "estrago", etapa: "etapa", quem: "quem_decide", toca: "o_que_toca" });
const SEGMENTO = /^([a-z_]{2,20})\s+(\S{1,130})$/i;

/**
 * Os segmentos depois da chave (`· origem X · estrago Y · …`): `{ origem, coordenadas, desconhecidos }`.
 * `coordenadas` traz so as escritas (cruas, sem conferir vocabulario), nos nomes de `coordenadas.mjs`;
 * `null` se nenhuma veio. Segmento fora da forma ou de nome desconhecido entra em `desconhecidos`.
 */
export function segmentosDaChave(resto) {
  let origem = null;
  const coordenadas = {};
  const desconhecidos = [];
  for (const cru of String(resto ?? "").split("·")) {
    const seg = cru.trim();
    if (!seg) continue;
    const m = seg.match(SEGMENTO);
    const nome = m ? m[1].toLowerCase() : null;
    if (nome === "origem" && /^[A-Za-z][\w-]{0,39}$/.test(m[2])) origem = m[2].toLowerCase();
    else if (nome && Object.hasOwn(SEGMENTOS_DE_COORDENADA, nome)) coordenadas[SEGMENTOS_DE_COORDENADA[nome]] = m[2];
    else desconhecidos.push(seg.slice(0, 60));
  }
  return { origem, coordenadas: Object.keys(coordenadas).length ? coordenadas : null, desconhecidos };
}

// Formato final (contrato `decisions/output-format`, proposta #586): `<ciclo>/<fase>/<task>/<codigo>`,
// quatro posicoes fixas com `-` na vazia; `origem` de vocabulario fechado. Chave fora da forma e
// origem fora do vocabulario ainda gravam (a chave crua), marcadas `forma: "livre"` — nao se perdem.
export const ORIGENS_DA_CHAVE = Object.freeze(["maestra", "condutora", "filha", "neta", "hotfix", "docs", "shaping", "planejamento", "fechamento", "avulsa"]);

/** O comentario chega escapado (`&lt;!-- … --&gt;`) quando o bloco passa por mensagem entre sessoes. */
export const desescaparComentario = (texto) => String(texto ?? "").replace(/&lt;!--/g, "<!--").replace(/--&gt;/g, "-->");

/**
 * Chaves tipadas de um texto: `Map<visivel, { visivel, chave, origem, forma, ciclo?, fase?, task?, codigo?, coordenadas? }>`
 * (a ultima vence). `visivel` sem zero a esquerda: `D03` e o item 3. Pelo item, `chaveDoItem`.
 */
export function chavesTipadas(texto) {
  const out = new Map();
  for (const m of desescaparComentario(texto).matchAll(CHAVE_TIPADA)) {
    const chave = m[2].trim().slice(0, 200);
    if (!chave) continue;
    const { origem, coordenadas } = segmentosDaChave(m[3]);
    const seg = chave.split("/");
    const fixa = seg.length === 4 && seg.every((x) => x.trim() !== "") && ORIGENS_DA_CHAVE.includes(origem ?? "");
    const vazio = (x) => (x.trim() === "-" ? null : x.trim());
    const visivel = String(Number(m[1]));
    out.set(visivel, {
      visivel,
      chave,
      origem,
      forma: fixa ? "fixa" : "livre",
      ...(fixa ? { ciclo: vazio(seg[0]), fase: vazio(seg[1]), task: vazio(seg[2]), codigo: vazio(seg[3]) } : {}),
      ...(coordenadas ? { coordenadas } : {}),
    });
  }
  return out;
}

/** A chave de um item (`D3`, `D03`, `3`); item da forma antiga (`13.1`, `F0.2`) nao leva chave: `null`. */
export function chaveDoItem(chaves, item) {
  const m = /^D?(\d+)$/.exec(String(item ?? ""));
  return (m && chaves.get(String(Number(m[1])))) || null;
}

// ── mandato e dominio derivados das coordenadas (hotfix vega-bloco-com-coordenadas) ──────────
// Puro e sem import (o hook roda em arvore copiada sem o modulo das coordenadas): so o genero de
// cada coordenada, o primeiro nivel do caminho `genero/especie`. Quem confere o vocabulario e
// `conferirCoordenadas` (`.claude/skills/vega/scripts/coordenadas/coordenadas.mjs`).

/** Genero de `quem_decide` -> mandato da §Escalation (`dev-discipline.md`). */
export const MANDATO_DO_GENERO = Object.freeze({ engenharia: "engenharia", socio: "societario", medico: "clinico-regulatorio" });

const generoDe = (v) => (typeof v === "string" && v.trim() ? v.trim().split("/")[0] : null);
const especieDe = (v) => (typeof v === "string" ? (v.trim().split("/")[1] ?? null) : null);

/**
 * O mandato e a alcada que `quem_decide` diz: `{ mandato, alcada }`, ou `null` se o genero nao e um
 * dos tres. A alcada so existe na especie `alcada_de_arquitetura` (titular: o da alcada).
 */
export function mandatoDasCoordenadas(coordenadas) {
  const g = generoDe(coordenadas?.quem_decide);
  const mandato = g && Object.hasOwn(MANDATO_DO_GENERO, g) ? MANDATO_DO_GENERO[g] : null;
  if (!mandato) return null;
  return { mandato, alcada: especieDe(coordenadas.quem_decide) === "alcada_de_arquitetura" ? "arquitetura" : null };
}

/** Mandato do cabecalho visivel (`**Decisao de engenharia — …**`, `societaria`, `clinico-regulatoria`); `null` se ele nao diz. */
export function mandatoDoCabecalho(cabecalho) {
  const s = String(cabecalho ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (/^decis(?:ao|oes)\s+clinico-regulatori/.test(s)) return "clinico-regulatorio";
  if (/^decis(?:ao|oes)\s+societari/.test(s)) return "societario";
  if (/^decis(?:ao|oes)\s+de\s+engenharia/.test(s)) return "engenharia";
  return null;
}

/**
 * O dominio (um dos `DOMINIOS` de `lib/metricas.mjs`, sem vocabulario novo) derivado das coordenadas;
 * `null` se faltam `quem_decide` e `o_que_toca`. Ordem: o mandato que nao e engenharia decide
 * (`medico` ou estrago `do_medico` => regulatorio; `socio` => financeiro, a linha societaria da
 * §Escalation); depois a materia (`toca`): harness, tela => ui-ux, prosa => processo; banco e funcao
 * => arquitetura na alcada de arquitetura, produto fora dela.
 */
export function dominioDasCoordenadas(coordenadas) {
  if (!coordenadas || typeof coordenadas !== "object") return null;
  const quem = generoDe(coordenadas.quem_decide);
  const toca = generoDe(coordenadas.o_que_toca);
  if (quem === "medico" || generoDe(coordenadas.estrago) === "do_medico") return "regulatorio";
  if (quem === "socio") return "financeiro";
  if (toca === "harness") return "harness";
  if (toca === "tela") return "ui-ux";
  if (toca === "prosa") return "processo";
  if (toca === "banco" || toca === "funcao") return especieDe(coordenadas.quem_decide) === "alcada_de_arquitetura" ? "arquitetura" : "produto";
  return null;
}

/**
 * Extrai o ultimo bloco de decisao de um texto do agente. Devolve `null` se nao ha fecho ou item.
 * `{ cabecalho, itens: [{ item, titulo, contexto, opcoes: [{letra, texto}], recomendada, motivo_recomendacao, dominio }] }`
 */
export function extrairBloco(texto) {
  if (typeof texto !== "string" || !FECHO.test(texto)) return null;
  const linhas = desescaparComentario(texto).split(/\r?\n/);
  let fim = -1;
  for (let i = linhas.length - 1; i >= 0; i--) {
    if (FECHO.test(linhas[i])) {
      fim = i;
      break;
    }
  }
  let ini = -1;
  for (let i = fim; i >= 0; i--) {
    if (CABECALHO.test(linhas[i])) {
      ini = i;
      break;
    }
  }
  if (ini < 0) return null;
  const cabecalho = linhas[ini].trim().replace(/^\*\*|\*\*$/g, "");
  const itens = [];
  let atual = null;
  for (const linha of linhas.slice(ini + 1, fim)) {
    const mi = linha.match(ITEM);
    if (mi && !OPCAO.test(linha)) {
      atual = { item: mi[1], titulo: mi[2], contexto: [], opcoes: [], recomendada: null, motivo_recomendacao: null, dominio: null };
      const md = mi[2].match(DOMINIO);
      if (md) atual.dominio = (md[1] ?? md[2]).trim();
      itens.push(atual);
      continue;
    }
    if (!atual) continue;
    const mo = linha.match(OPCAO);
    if (mo) {
      atual.opcoes.push({ letra: mo[1], texto: mo[2] });
      continue;
    }
    const ot = opcaoDeTabela(linha);
    if (ot) {
      atual.opcoes.push(ot);
      continue;
    }
    if (CABECALHO_DE_TABELA.test(linha)) continue;
    const mr = linha.match(RECOMENDO);
    if (mr) {
      atual.recomendada = mr[1].toLowerCase();
      atual.motivo_recomendacao = mr[2] || null;
      continue;
    }
    if (DECIDE.test(linha)) continue;
    // Comentario HTML (a chave tipada) nunca vira contexto, inteiro ou no meio da linha.
    const semComentario = linha.replace(/<!--[\s\S]*?-->/g, "").trim();
    if (semComentario !== "") atual.contexto.push(semComentario);
  }
  if (itens.length === 0) return null;
  // O comentario fica no fim do bloco, depois do fecho: le do cabecalho ao fim do texto.
  const chaves = chavesTipadas(linhas.slice(ini).join("\n"));
  return {
    cabecalho,
    itens: itens.map((i) => ({
      ...i,
      contexto: i.contexto.length ? i.contexto.join("\n") : null,
      chave_tipada: chaveDoItem(chaves, i.item),
    })),
  };
}

function escapar(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Padrao do numero do item na resposta: `D48` casa `D48` e `48`, e `D03` casa `3`; o resto, literal. */
function formaDoItem(item) {
  return /^D\d+$/.test(item) ? `D?0*${Number(item.slice(1))}` : escapar(item);
}

/**
 * Pareia a resposta do operador com os itens do bloco. Devolve um array paralelo a `itens`:
 * `{ escolha, alternativa_livre, comentario }`.
 */
export function parearResposta(itens, resposta) {
  const texto = String(resposta ?? "");
  const achados = [];
  for (const it of itens) {
    const letras = it.opcoes.map((o) => o.letra).join("");
    if (!letras) continue;
    // Item `D48` aceita a resposta com ou sem o D ("D48a", "48a"): decisao 2a de 16/11/2026.
    const re = new RegExp(`(?<![\\w.])${formaDoItem(it.item)}\\s*[-–:)]?\\s*\\(?([${letras}]{1,${it.opcoes.length}})\\)?(?![\\w])`, "gi");
    let m;
    while ((m = re.exec(texto)) !== null) {
      achados.push({ item: it.item, letra: m[1].toLowerCase(), ini: m.index, fim: m.index + m[0].length });
      break;
    }
  }
  // Item unico respondido so com a letra ("a", "(b)", "b, mas …") — a letra sozinha ou seguida de
  // pontuacao; "a gente faz…" NAO e a opcao (a).
  if (achados.length === 0 && itens.length === 1 && itens[0].opcoes.length > 0) {
    const letras = itens[0].opcoes.map((o) => o.letra).join("");
    const m = texto.match(new RegExp(`^\\s*\\(?([${letras}])\\)?\\s*(?:$|[,.;:!/—–-])`, "i"));
    if (m) achados.push({ item: itens[0].item, letra: m[1].toLowerCase(), ini: m.index, fim: m.index + m[0].length });
  }
  achados.sort((a, b) => a.ini - b.ini);
  const limpo = texto.trim();
  if (achados.length === 0) {
    // Aceite: "1-2", "1-2-3", "13.1-13.2" (eco do fecho) ou "sim", "manda", "pode", "ok"…
    // Segue a recomendacao de cada item — inferencia, nao letra digitada: confianca media.
    // Por numero inteiro, nunca por substring: "13" nao ecoa o item 3 (review de cc92b03a).
    const numerosDoEco = new Set(limpo.split(/[\s,–-]+/).map((t) => t.replace(/^D/i, "")).filter(Boolean));
    const ecoDoFecho = itens.length > 1 && /^[\sFD\d.,–-]+$/i.test(limpo) && itens.every((it) => numerosDoEco.has(it.item.replace(/^D/, "")));
    if (ecoDoFecho || ACEITE.test(limpo)) {
      return itens.map((it) => ({
        escolha: it.recomendada ?? null,
        alternativa_livre: false,
        comentario: limpo || null,
        confianca: it.recomendada ? "media" : "baixa",
      }));
    }
    // Prosa sem letra e alternativa livre (o operador respondeu fora do menu), como no extrator de
    // conversas; pergunta de volta nao decide nada e fica nula. A letra continua sem adivinhacao.
    // Ate 04/11/2026 toda prosa ficava nula aqui, contra o cabecalho deste arquivo, e a taxa de
    // concordancia ao vivo saia inflada (`lib/metricas.mjs` corrige o legado na leitura).
    const pergunta = RE_PERGUNTA.test(limpo);
    return itens.map(() => ({ escolha: null, alternativa_livre: limpo && !pergunta ? true : null, comentario: limpo || null, confianca: "baixa" }));
  }
  return itens.map((it) => {
    const k = achados.findIndex((a) => a.item === it.item);
    if (k < 0) return { escolha: null, alternativa_livre: null, comentario: null, confianca: "baixa" };
    const a = achados[k];
    const prox = achados[k + 1]?.ini ?? texto.length;
    const comentario = texto.slice(a.fim, prox).replace(/^[\s,;/|]+|[\s,;/|]+$/g, "");
    return { escolha: a.letra, alternativa_livre: false, comentario: comentario || null, confianca: "alta" };
  });
}

const ACEITE = /^(sim|s|ok|okay|pode|manda|faz|vai|bora|segue|toca|isso|perfeito|concordo|de acordo|fechado|beleza|go|yes|👍)\b[\s!.,]*(?:(?:uai|pode|manda|segue|continua|vai|toca)[\s!.,]*){0,2}$/i;
