#!/usr/bin/env node
// Extrai, das conversas do Claude Code, as decisões de Leo diante de blocos de decisão do agente.
// Determinístico, sem dependências. Hotfix coleta-decisoes-do-operador (28/10/2026).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

import { ErroDestino, escaparRegex, eventosDeLinha, gravarEventosNoGit, lerDestino, raizDoProjeto, raizPrincipal, varrerPhi } from "./destino.mjs";

// Uso: node extrair-conversas.mjs --raiz <pasta projects do Claude Code> --saida <pasta de saida> [--projeto <regex>] [--repo <arvore>]
// Saida: <saida>/resumo.json e, para cada conversa, o destino que o `.vega/` do projeto dela diz
// (HN-29 T27, `destino.mjs`): `banco` (ou declaracao ausente, com aviso) vai para
// <saida>/decisoes.jsonl (contrato de `estado.mjs decisao gravar`); `git` vai para o arquivo de
// decisoes do projeto, com o PHI-gate de CPF/CNS na escrita — desde o VEGA-19 T13, em eventos
// (`abertura` e, se houve, `resposta`), um arquivo por sessao na pasta do `decisoes.arquivo`
// (`gravarEventosNoGit`): o item pendente de uma rodada recebe a resposta na seguinte.
// Declaracao ilegivel ou destino desconhecido: exit 2, nada escrito. O projeto da conversa e a raiz git do `cwd` dela; pasta que
// sumiu cai no `--repo` (padrao: esta arvore). Conversa de QUALQUER arvore do projeto do `--repo`
// (a principal ou uma worktree, viva ou nao) grava na arvore do `--repo`: um arquivo so, que quem
// roda leva ao ramo principal pela arvore dele. So conversa de outro projeto (`--projeto` largo)
// grava na arvore dela.
// O decisoes.jsonl pode conter fala de sessao clinica: fica fora do repositorio (o PHI-gate do verbo filtra CPF/CNS).
function arg(nome, padrao) {
  const i = process.argv.indexOf(nome);
  if (i < 0) return padrao;
  const v = process.argv[i + 1];
  if (!v || v.startsWith("--")) {
    console.error(`${nome} exige valor`);
    process.exit(1);
  }
  return v;
}
const RAIZ = path.resolve(arg("--raiz", path.join(process.env.HOME ?? "", ".claude", "projects")));
// --saida obrigatoria: o default "." escreveria fala de sessao dentro do repositorio.
if (!process.argv.includes("--saida")) {
  console.error("--saida <pasta fora do repositorio> e obrigatoria");
  process.exit(1);
}
const SAIDA = path.resolve(arg("--saida", "."));
const REPO = path.resolve(arg("--repo", path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..")));
// So pastas de projeto cujo nome casa: as conversas do projeto desta raiz (o nome da arvore
// principal), nao as da vida inteira. `--projeto ".*"` le tudo.
const PROJETO = new RegExp(arg("--projeto", escaparRegex(path.basename(raizPrincipal(REPO)))), "i");

// Destino por projeto, lido uma vez por raiz. Ilegivel/desconhecido: recusa antes de escrever.
const destinos = new Map();
const avisados = new Set();
function destinoDe(raiz) {
  if (!destinos.has(raiz)) {
    try {
      destinos.set(raiz, lerDestino(raiz));
    } catch (e) {
      if (!(e instanceof ErroDestino)) throw e;
      console.error(`recusado: ${e.message}`);
      process.exit(2);
    }
  }
  const d = destinos.get(raiz);
  if (d.ausente && !avisados.has(raiz)) {
    avisados.add(raiz);
    console.error(`aviso: ${raiz} sem ${path.join(".vega", "declaracao.json")} — decisoes vao para ${path.join(SAIDA, "decisoes.jsonl")} (destino banco, o de hoje)`);
  }
  return d;
}
// O layout das worktrees de ciclo (`worktrees_de_ciclo`) vem da declaracao desta raiz. Sem ele,
// o ciclo nao se infere do ramo nem da pasta (so do texto, se algum prefixo aparecer).
// A arvore do `--repo` e a raiz git dele: o padrao (tres pastas acima deste arquivo) cai DENTRO do
// projeto quando o corpo mora em `plugins/vega/coletor/`, e a declaracao esta na raiz.
const ARVORE = raizDoProjeto(REPO) ?? REPO;
const WORKTREES = destinoDe(ARVORE).worktrees;
// A arvore onde a conversa grava. Com uma worktree por sessao, a raiz git do `cwd` e a worktree
// DAQUELA sessao: gravar nela espalha um arquivo de decisoes por worktree viva, inclusive na de
// sessao em andamento, e ninguem junta (medido no hub, 16/11/2026). Mesmo projeto = mesma arvore
// principal (o `.git` comum).
// `raizPrincipal` de `destino.mjs` devolve a propria pasta quando o git falha, e ai worktree com o
// `.git` orfao (ou git recusando a pasta) pareceria outro projeto e voltaria a gravar em si mesma.
// Aqui a falha le o arquivo `.git` da worktree; sem ele e `null`, decide-se pelo caminho (pasta
// dentro da arvore principal do `--repo`) e o resumo conta.
function principalOuNulo(pasta) {
  try {
    const comum = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: pasta, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    // `path.resolve` nos dois ramos: no Windows o git devolve barra normal, e a comparacao e de texto.
    return path.resolve(path.basename(comum) === ".git" ? path.dirname(comum) : pasta);
  } catch {
    // O git nao respondeu. Worktree diz de quem e no proprio arquivo `.git`
    // (`gitdir: <principal>/.git/worktrees/<nome>`), mesmo com o registro ja apagado.
    try {
      const m = fs.readFileSync(path.join(pasta, ".git"), "utf8").match(/^gitdir:\s*(.+?)[\\/]\.git[\\/]worktrees[\\/]/);
      return m ? path.resolve(pasta, m[1]) : null;
    } catch {
      return null;
    }
  }
}
const dentroDe = (pasta, raiz) => pasta === raiz || pasta.startsWith(raiz + path.sep);
const PRINCIPAL_DO_REPO = principalOuNulo(ARVORE);
const mesmoProjeto = new Map();
let principalIndeterminada = 0;
function arvoreDeGravacao(doCwd) {
  if (!doCwd || doCwd === ARVORE) return ARVORE;
  if (!mesmoProjeto.has(doCwd)) {
    const principal = principalOuNulo(doCwd);
    if (principal === null || PRINCIPAL_DO_REPO === null) {
      principalIndeterminada++;
      mesmoProjeto.set(doCwd, dentroDe(doCwd, PRINCIPAL_DO_REPO ?? ARVORE));
    } else mesmoProjeto.set(doCwd, principal === PRINCIPAL_DO_REPO);
  }
  return mesmoProjeto.get(doCwd) ? ARVORE : doCwd;
}
if (!WORKTREES) console.error(`aviso: ${ARVORE} nao declara worktrees_de_ciclo — ciclo nao se infere do ramo nem da pasta`);
fs.mkdirSync(SAIDA, { recursive: true });

// ---------- leitura ----------
function listarSessoes() {
  const out = [];
  for (const d of fs.readdirSync(RAIZ).sort()) {
    if (!PROJETO.test(d)) continue;
    const dd = path.join(RAIZ, d);
    let st;
    try { st = fs.statSync(dd); } catch { continue; }
    if (!st.isDirectory()) continue;
    for (const f of fs.readdirSync(dd).sort()) if (f.endsWith(".jsonl")) out.push(path.join(dd, f));
  }
  return out;
}

function lerLinhas(arq) {
  const objs = [];
  for (const l of fs.readFileSync(arq, "utf8").split("\n")) {
    if (!l) continue;
    try { objs.push(JSON.parse(l)); } catch { /* linha truncada */ }
  }
  return objs;
}

// O que o sistema injeta junto da mensagem (lembrete, comando, colagem) nao e fala de ninguem.
const INJETADO = /<(system-reminder|command-[a-z]+|local-command-[a-z]+|pasted_content)\b[^>]*>[\s\S]*?<\/\1>/g;
const textoDe = (c) =>
  (typeof c === "string" ? c : Array.isArray(c) ? c.filter((b) => b?.type === "text").map((b) => b.text).join("\n") : "")
    .replace(INJETADO, "")
    .trim();
const temToolResult = (c) => Array.isArray(c) && c.some((b) => b?.type === "tool_result");

function ehHumano(o) {
  if (o.type !== "user" || o.isSidechain || o.isMeta) return false;
  if (o.origin?.kind !== "human") return false;
  const c = o.message?.content;
  if (temToolResult(c)) return false;
  const t = textoDe(c).trim();
  if (!t) return false;
  if (/^<(command-|local-command|cross-session|task-notification|other-session|agent-message)/.test(t)) return false;
  if (/^(Base directory for this skill|This session is being continued|Another Claude session sent)/.test(t)) return false;
  if (/^\[Request interrupted/.test(t)) return false;
  return true;
}

// ---------- pré-passe: sessões criadas por outra sessão ----------
const sessoes = listarSessoes();
const idsSemente = new Set();
const prefixosCiclo = new Set();
const reRamoBruto = WORKTREES && new RegExp(`"gitBranch":"${escaparRegex(WORKTREES.ramo)}([A-Z]{2,6})-\\d+`, "g");
const rePastaBruta = WORKTREES && new RegExp(`${escaparRegex(WORKTREES.pasta)}\\/([A-Z]{2,6})-\\d+-[a-z]`, "g");
const reRamo = WORKTREES && new RegExp(`^${escaparRegex(WORKTREES.ramo)}(.+)$`);
const rePasta = WORKTREES && new RegExp(`${escaparRegex(WORKTREES.pasta)}\\/([A-Z]{2,6}-\\d+[^/]*)`);
for (const arq of sessoes) {
  const raw = fs.readFileSync(arq, "utf8");
  for (const m of raw.matchAll(/session_([A-Za-z0-9]{20,})\\?",\\?"title[\s\S]{0,600}?claude_code_mcp_seed/g)) idsSemente.add(m[1]);
  if (!WORKTREES) continue;
  for (const m of raw.matchAll(reRamoBruto)) prefixosCiclo.add(m[1]);
  for (const m of raw.matchAll(rePastaBruta)) prefixosCiclo.add(m[1]);
}
const reCicloTexto = prefixosCiclo.size
  ? new RegExp(`(?<![\\w-])((?:${[...prefixosCiclo].join("|")})-\\d{1,3}(?:-[a-z][a-z0-9]*(?:-[a-z0-9]+)*)?)(?![\\w])`)
  : null;

// ---------- parse do bloco ----------
// Fecho de 16/11/2026 ("Diz D3 e a letra, ou texto livre, para eu seguir.") ou o antigo
// ("Diz 3 e eu toco."), que segue lido: a coleta rele conversas passadas.
const RE_FECHO = /Diz\s.{0,120}?e eu toco|Diz\s+D?\d+.{0,120}?para eu seguir/i;
// Cabeçalho de divergência: o velho (`Decisão de operador — divergência`, conversa antiga) e os três do mandato
// (`Decisão de engenharia`, `Decisão societária`, `Decisão clínico-regulatória`, e os plurais; VEGA-19 T38).
const RE_CABECALHO = /^\s*(?:#+\s*)?\*\*\s*(?:Decis(?:ão|ões)\b|\d+\s+decis)|Decis(?:ão|ões) (?:de operador|de engenharia|societárias?|clínico-regulatórias?)\s*—\s*divergência|^\s*\*\*\s*Decisão/i;
const RE_ITEM = /^\s*(?:\*\*)?\s*((?:D-[A-Z0-9]+-\d+)|(?:[A-Z]{1,2}\d+(?:\.\d+)*)|(?:\d+(?:\.\d+)*))[.)](?:\*\*)?\s+(.+?)\s*$/;
// Item do `/brainstorm` de consumidor ate 15/11/2026: `**D12 — titulo em comportamento**`, a linha
// inteira em negrito, travessao no lugar do ponto. So com D e inteiro: negrito qualquer com
// travessao e prosa.
const RE_ITEM_TRAVESSAO = /^\s*\*\*\s*(D\d+)\s+[—–]\s+(.+?)\s*\*\*\s*$/;
const RE_OPCAO = /^\s*(?:[-*•]\s*)?\(([a-z])\)\s*(.*)$/;
// Cabecalho (`| Opcao | Pro | Contra |`) e separador da tabela de opcoes: nao sao contexto. Outra
// linha de tabela sem letra (tabela de dados no contexto) segue como contexto.
const RE_CABECALHO_TABELA = /^\s*\|\s*Op[çc][ãa]o\s*\||^\s*\|(?:\s*:?-{2,}:?\s*\|)+\s*$/i;

// Opcao numa linha da tabela Opcao | Pro | Contra (16/11/2026). Copia de `opcaoDeTabela` em
// `estado/lib/bloco-de-decisao.mjs`: este extrator viaja sozinho na vitrine e nao importa de la.
function opcaoDeTabela(linha) {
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
// Chave escondida do item (contrato `decisao/output-format`): `<!-- decisao D3 = <ciclo>/<fase>/<task>/<codigo> · origem <papel> -->`.
// Copia da forma de `chavesTipadas` em `estado/lib/bloco-de-decisao.mjs` (este extrator viaja sozinho).
// Aceita tambem a forma escapada (`&lt;!-- … --&gt;`), que chega quando o bloco passa por mensagem
// entre sessoes. Regra: chave de quatro posicoes com origem do vocabulario vence a deducao do ciclo;
// `-` na posicao do ciclo cai na deducao; chave fora da forma nao vence nada e e contada no resumo.
// Desde o hotfix vega-bloco-com-coordenadas (21/12/2026) a chave leva tambem as quatro coordenadas,
// em segmentos depois da origem (`· estrago <g/e> · etapa <g/e> · quem <g/e> · toca <g/e>`); copia de
// `segmentosDaChave`. Elas vao cruas a linha (`coordenadas`); quem confere o genero e deriva mandato e
// dominio e o registro (`normalizarDecisao`), que grava `sem_coordenada` na que nao confere.
const RE_CHAVE = /<!--\s*decis(?:ão|ao)\s+D?(\d{1,4})\s*=\s*([^·\s][^·]*?)\s*((?:·[^·]*?)*)\s*-->/gi;
const ORIGENS = Object.freeze(["maestra", "condutora", "filha", "neta", "hotfix", "docs", "shaping", "planejamento", "fechamento", "avulsa"]);
const SEGMENTOS_DE_COORDENADA = Object.freeze({ estrago: "estrago", etapa: "etapa", quem: "quem_decide", toca: "o_que_toca" });
function segmentosDaChave(resto) {
  let origem = null;
  const coordenadas = {};
  for (const cru of String(resto ?? "").split("·")) {
    const m = cru.trim().match(/^([a-z_]{2,20})\s+(\S{1,130})$/i);
    const nome = m ? m[1].toLowerCase() : null;
    if (nome === "origem" && /^[A-Za-z][\w-]{0,39}$/.test(m[2])) origem = m[2].toLowerCase();
    else if (nome && Object.hasOwn(SEGMENTOS_DE_COORDENADA, nome)) coordenadas[SEGMENTOS_DE_COORDENADA[nome]] = m[2];
  }
  return { origem, coordenadas: Object.keys(coordenadas).length ? coordenadas : null };
}
const desescaparComentario = (t) => t.replace(/&lt;!--/g, "<!--").replace(/--&gt;/g, "-->");
function chavesDoTexto(texto) {
  const out = new Map();
  for (const m of desescaparComentario(texto).matchAll(RE_CHAVE)) {
    const chave = m[2].trim().slice(0, 200);
    if (!chave) continue;
    const { origem, coordenadas } = segmentosDaChave(m[3]);
    const seg = chave.split("/");
    const fixa = seg.length === 4 && seg.every((x) => x.trim() !== "") && ORIGENS.includes(origem ?? "");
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

/** As coordenadas da chave do item na forma do registro (`[{ numero, … }]`), so com as quatro escritas. */
function coordenadasDaLinha(it) {
  const c = it.chave_tipada?.coordenadas;
  const quatro = ["estrago", "etapa", "quem_decide", "o_que_toca"];
  if (!c || !quatro.every((k) => typeof c[k] === "string")) return c ? { sem_coordenada: true } : {};
  return { coordenadas: [{ numero: Number(it.chave_tipada.visivel), ...Object.fromEntries(quatro.map((k) => [k, c[k]])) }] };
}

const RE_RECO = /^\s*(?:[-*]\s*)?(?:→|->)\s*(?:\*\*)?\s*(?:(?:A|O)\s+[a-zà-ú]+\s+)?Recomend[oa]\b(.*)$/i;

function limpaMd(s) {
  return s.replace(/^\*\*|\*\*$/g, "").replace(/^\*\*(.*)\*\*$/, "$1").trim();
}

function parseReco(resto) {
  // resto após "Recomendo": " (a) — motivo" | " (a): motivo" | " a e c, porque..."
  const m = resto.match(/^\s*(?:\*\*)?\s*\(?([a-z])\)?((?:\s*(?:\+|e|,|\/)\s*\(?[a-z]\)?(?![a-zà-ú]))*)(?:\*\*)?\s*(.*)$/s);
  if (!m) return { letra: null, motivo: resto.trim() || null };
  let letras = m[1] + (m[2] || "").replace(/[^a-z]|(?<=\s)e(?=\s)/g, "");
  letras = [...new Set((m[1] + (m[2] || "").replace(/\be\b/g, "").replace(/[^a-z]/g, "")).split(""))].sort().join("");
  const motivo = m[3].replace(/^[\s.]*[—–:-]+\s*/, "").replace(/^[.,;]\s*/, "").trim();
  return { letra: letras, motivo: motivo || null };
}

function parseBloco(texto) {
  // A chave se le do texto cru; o parse le o texto sem comentario HTML (cru ou escapado, de uma ou
  // varias linhas), com as quebras preservadas para os indices das duas leituras casarem. O
  // comentario nao atravessa outro `<!--`: um marcador solto no contexto (sessao que discute o
  // formato da chave) apagaria tudo ate o `-->` da chave, fecho incluso, e o bloco sumiria.
  const cru = texto.split("\n");
  const linhas = desescaparComentario(texto).replace(/<!--(?:(?!<!--)[\s\S])*?-->/g, (c) => c.replace(/[^\n]/g, "")).split("\n");
  let fim = -1;
  for (let i = linhas.length - 1; i >= 0; i--) if (RE_FECHO.test(linhas[i])) { fim = i; break; }
  if (fim < 0) return null;
  let ini = -1;
  for (let i = 0; i <= fim; i++) if (RE_CABECALHO.test(linhas[i])) { ini = i; break; }
  const cabecalho = ini >= 0 ? limpaMd(linhas[ini]) : null;
  const corpo = linhas.slice(ini >= 0 ? ini + 1 : 0, fim + 1);
  const itens = [];
  let cur = null;
  let ultimaOpcao = null;
  const fecha = () => { if (cur) itens.push(cur); cur = null; ultimaOpcao = null; };
  for (const ln of corpo) {
    const mi = ln.match(RE_ITEM) ?? ln.match(RE_ITEM_TRAVESSAO);
    const ot = opcaoDeTabela(ln);
    if (ot) {
      if (!cur) cur = { item: null, titulo: cabecalho || "", dominio: null, ctx: [], opcoes: [], recomendada: null, motivo: null };
      cur.opcoes.push(ot);
      ultimaOpcao = null;
      continue;
    }
    if (RE_CABECALHO_TABELA.test(ln)) continue;
    if (mi && !RE_OPCAO.test(ln)) {
      fecha();
      let titulo = limpaMd(mi[2]);
      let dominio = null;
      const md = titulo.match(/^\[([^\]]{2,40})\]\s*(.*)$/);
      if (md) { dominio = md[1]; titulo = limpaMd(md[2]); }
      const mf = !md && titulo.match(/^(.*?)\s*`?\[([^\]]{2,40})\]`?\s*$/);
      if (mf) dominio = mf[2]; // tag no fim fica também no título (verbatim)
      cur = { item: mi[1], titulo, dominio, ctx: [], opcoes: [], recomendada: null, motivo: null };
      continue;
    }
    if (RE_FECHO.test(ln)) { continue; }
    const mo = ln.match(RE_OPCAO);
    if (mo) {
      if (!cur) cur = { item: null, titulo: cabecalho || "", dominio: null, ctx: [], opcoes: [], recomendada: null, motivo: null };
      ultimaOpcao = { letra: mo[1], texto: mo[2].trim() };
      cur.opcoes.push(ultimaOpcao);
      continue;
    }
    const mr = ln.match(RE_RECO);
    if (mr) {
      if (!cur) continue;
      const r = parseReco(mr[1]);
      cur.recomendada = r.letra;
      cur.motivo = r.motivo;
      ultimaOpcao = null;
      continue;
    }
    if (!cur) continue;
    if (ultimaOpcao && /^\s{2,}\S/.test(ln)) { ultimaOpcao.texto += "\n" + ln.trim(); continue; }
    if (cur.opcoes.length === 0 && cur.recomendada === null) cur.ctx.push(ln);
  }
  fecha();
  // só itens com menu ou recomendação contam (corta lista numerada de contexto)
  const filtrados = itens.filter((it) => it.opcoes.length > 0 || it.recomendada !== null);
  // item repetido no mesmo bloco: fica a última ocorrência
  const ultimoIdx = new Map();
  filtrados.forEach((it, i) => ultimoIdx.set(it.item ?? `#${i}`, i));
  const validos = filtrados.filter((it, i) => ultimoIdx.get(it.item ?? `#${i}`) === i);
  // A chave fica no fim do bloco, depois do fecho: le do cabecalho ao fim do texto. So item de
  // numero inteiro (`D3`, `3`) leva chave; `13.1`/`F0.2` sao a forma antiga.
  const chaves = chavesDoTexto(cru.slice(ini >= 0 ? ini : 0).join("\n"));
  for (const it of validos) {
    if (it.item === null) it.item = "sem-numero";
    const vis = /^D?\d+$/.test(it.item) ? String(Number(it.item.replace(/^D/, ""))) : null;
    it.chave_tipada = (vis !== null && chaves.get(vis)) || null;
    const ctx = it.ctx.join("\n").trim();
    it.contexto = ctx ? ctx.slice(0, 1000) : null;
    delete it.ctx;
  }
  return { cabecalho, itens: validos, linhaFecho: linhas[fim] };
}

// ---------- parse da resposta ----------
// "a", "e" ou "o" solto antes de palavra, na mesma linha, e prosa ("a maior parte…"), nao letra.
// Segue letra antes de conectivo que nao abre frase ("a porque…", "a sim") e antes de outra letra
// de opcao que nao e palavra ("a c", "a e c"). "e a gente…" e "a mesma coisa…" sao prosa.
const ARTIGO = "[aeo][ \\t]+(?!(?:porque|pq|pois|mas|sim)(?![\\wà-ú]))(?!(?:e[ \\t]+)?[b-df-np-z](?![\\wà-ú]))[\\wà-ú]";
const RE_ARTIGO_NO_INICIO = new RegExp(`^${ARTIGO}`, "i");
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const RE_ACEITE = /^\s*(ok|okay|sim|s|vai|pode|manda|segue|aprovo|aprovado|perfeito|fechado|beleza|bora|isso|concordo|de acordo|pode seguir|segue assim|todas?|todos?)(\s+(as\s+)?recomenda\w*)?\s*[.!]*\s*$/i;

function parseResposta(resp, itens) {
  // itens: [{item, opcoes, recomendada}] -> Map item -> {escolha, livre, comentario, conf}
  const res = new Map();
  const R = resp;
  const achados = [];
  const ids = new Set(itens.map((i) => i.item));
  for (const it of itens) {
    if (it.item === "sem-numero") continue;
    const letrasValidas = it.opcoes.length ? it.opcoes.map((o) => o.letra).join("") : "abcdef";
    // alias: Leo abrevia "F3.2"/"13.2" para "2" — só se nenhum outro item pendente tem esse id
    const alias = /\./.test(it.item) ? it.item.split(".").pop() : null;
    const formas = [it.item];
    if (alias && !ids.has(alias) && !itens.some((o) => o !== it && o.item.split(".").pop() === alias)) formas.push(alias);
    // Item `D48` aceita "48a" sem o D (decisao 2a de 16/11/2026): mesma decisao, confianca alta.
    const semD = /^D\d+$/.test(it.item) ? it.item.slice(1) : null;
    if (semD && !ids.has(semD)) formas.push(semD);
    for (const forma of formas) {
      // Segunda letra: colada, depois de `+`, ou depois de virgula/espaco — menos o artigo
      // (`ARTIGO`): "2b, a maior parte…" e (b), nunca (ab).
      const re = new RegExp(
        `(?<![\\w.#/@-])${escRe(forma)}\\s*[-:.)=]?\\s*\\(?([${letrasValidas}](?:[${letrasValidas}]|\\s*\\+\\s*[${letrasValidas}]|(?:\\s*,\\s*|\\s+)(?!${ARTIGO})[${letrasValidas}])*)\\)?(?![a-zà-úA-Z0-9])`,
        "gi",
      );
      const m = R.match(re);
      if (m) {
        const idx = R.search(re);
        achados.push({ it, ini: idx, fim: idx + m[0].length, escolha: [...new Set(m[0].slice(forma.length).toLowerCase().replace(/[^a-z]/g, "").split(""))].sort().join(""), alias: forma !== it.item && forma !== semD });
        break;
      }
    }
  }
  achados.sort((a, b) => a.ini - b.ini);
  // descarta sobreposições
  const ok = [];
  for (const a of achados) if (!ok.length || a.ini >= ok[ok.length - 1].fim) ok.push(a);
  for (let k = 0; k < ok.length; k++) {
    const a = ok[k];
    const prox = k + 1 < ok.length ? ok[k + 1].ini : R.length;
    const com = R.slice(a.fim, prox).replace(/^[\s,;/|·-]+|[\s,;/|·-]+$/g, "").trim();
    res.set(a.it.item, { escolha: a.escolha, livre: false, comentario: com || null, conf: a.alias ? "media" : "alta", via: a.alias ? "item-abreviado+letra" : "item+letra" });
  }
  // itens citados sem letra (ex.: "7 que tal ...")
  for (const it of itens) {
    if (res.has(it.item) || it.item === "sem-numero") continue;
    const re = new RegExp(`(?:^|[\\s,;/|])${escRe(it.item)}(?:\\s*[-:.)]\\s*|\\s+)(?=\\S)`, "i");
    const m = R.match(re);
    if (m && (/\./.test(it.item) || /^[A-Z]/.test(it.item) || m.index === 0 || ok.length > 0)) {
      const ini = m.index + m[0].length;
      const depois = ok.filter((a) => a.ini >= ini).map((a) => a.ini);
      const fimSeg = depois.length ? Math.min(...depois) : R.length;
      const com = R.slice(ini, fimSeg).trim();
      res.set(it.item, { escolha: null, livre: true, comentario: com || null, conf: "media", via: "item-sem-letra" });
    }
  }
  if (res.size > 0) return res;

  // sem nenhum item citado
  const trim = R.trim();
  const unico = itens.length === 1;
  const mLetra = trim.match(/^\(?([a-f])\)?(?:\s*[,.;:!—–-]\s*|\s+|$)([\s\S]*)$/i);
  // "a base deve ser…" e prosa, nao a opcao (a): "a", "e" ou "o" sem parentese, seguido de palavra
  // na mesma linha. "a", "a.", "(a) porque…" e "a" sozinho na primeira linha seguem sendo letra.
  const artigo = RE_ARTIGO_NO_INICIO.test(trim);
  if (mLetra && !artigo && (unico ? (itens[0].opcoes.length === 0 || itens[0].opcoes.some((o) => o.letra === mLetra[1].toLowerCase())) : false)) {
    const resto = mLetra[2].trim();
    res.set(itens[0].item, { escolha: mLetra[1].toLowerCase(), livre: false, comentario: resto || null, conf: resto ? "media" : "alta", via: "letra-solta" });
    return res;
  }
  if (mLetra && !unico && /^\(?[a-f]\)?\s*[.!]?$/i.test(trim)) {
    for (const it of itens) res.set(it.item, { escolha: null, livre: null, comentario: null, conf: "baixa", via: "letra-solta-multi" });
    return res;
  }
  if (RE_ACEITE.test(trim)) {
    for (const it of itens)
      res.set(it.item, { escolha: it.recomendada, livre: false, comentario: null, conf: "media", via: "aceite-generico" });
    return res;
  }
  // "sim uai, continua" / "pode, mas ..." — aceite curto com comentário, sem pergunta
  const mAc = trim.match(/^(ok|okay|sim|pode|vai|manda|segue|aprovo|aprovado|bora|beleza|fechado|perfeito|concordo)\b[\s,.!;:—-]*([\s\S]*)$/i);
  if (mAc && trim.length <= 80 && !/\?/.test(trim)) {
    for (const it of itens)
      res.set(it.item, { escolha: it.recomendada, livre: false, comentario: mAc[2].trim() || null, conf: unico ? "media" : "baixa", via: "aceite-com-comentario" });
    return res;
  }
  // prosa
  const pergunta = /\?\s*$/.test(trim) || /^(o que|por que|porque|quanto|como|qual|quais|quem|onde|quando)\b/i.test(trim);
  for (const it of itens)
    res.set(it.item, { escolha: null, livre: true, comentario: trim.slice(0, 2000), conf: pergunta || !unico ? "baixa" : "media", via: pergunta ? "prosa-pergunta" : "prosa" });
  return res;
}

// ---------- ciclo / papel ----------
function inferirCiclo(o, texto) {
  let m;
  if (WORKTREES) {
    m = (o.gitBranch || "").match(reRamo);
    if (m) return m[1];
    m = (o.cwd || "").match(rePasta);
    if (m) return m[1];
  }
  if (reCicloTexto) {
    m = texto.match(reCicloTexto);
    if (m) return m[1];
  }
  return null;
}

// A chave escondida preenchida vence a deducao; `-` cai na deducao; fora da forma, conta e cai.
// A contagem (`chaves_malformadas`, `ciclo_pela_chave`) sobe so na linha emitida, depois dos filtros.
function cicloDoItem(it, deduzido) {
  const ct = it.chave_tipada;
  if (!ct || ct.forma !== "fixa" || ct.ciclo === null) return deduzido;
  return ct.ciclo;
}

// ---------- principal ----------
const resumo = {
  sessoes_lidas: 0,
  sessoes_filhas_puladas_ou_baixa: 0,
  blocos_achados: 0,
  blocos_sem_item_valido: 0,
  itens_emitidos: 0,
  itens_com_resposta_pareada: 0,
  itens_com_escolha: 0,
  descartadas_phi: 0,
  por_confianca: { alta: 0, media: 0, baixa: 0 },
  por_via: {},
  exemplos_pareamento_ambiguo: [],
};
resumo.prefixos_de_ciclo = [...prefixosCiclo].sort();
const saida = [];
const paraGit = new Map(); // arquivo de decisoes do projeto -> linhas
const chavesEmitidas = new Set();

for (const arq of sessoes) {
  const vistosUuid = new Set();
  const objs = lerLinhas(arq).filter((o) => {
    if (o.isSidechain || (o.type !== "user" && o.type !== "assistant")) return false;
    if (o.uuid) { if (vistosUuid.has(o.uuid)) return false; vistosUuid.add(o.uuid); }
    return true;
  });
  if (!objs.length) continue;
  resumo.sessoes_lidas++;
  const doCwd = raizDoProjeto(objs.find((o) => o.cwd)?.cwd);
  if (!doCwd) resumo.sessoes_sem_raiz_no_cwd = (resumo.sessoes_sem_raiz_no_cwd || 0) + 1; // destino do --repo
  const arvore = arvoreDeGravacao(doCwd);
  // Conversa de outra arvore do projeto: o destino e o da declaracao da arvore do `--repo`.
  if (doCwd && arvore !== doCwd) resumo.sessoes_trazidas_a_arvore_do_repo = (resumo.sessoes_trazidas_a_arvore_do_repo || 0) + 1;
  const destino = destinoDe(arvore);
  const dirNome = path.basename(path.dirname(arq));
  const idDir = (dirNome.match(/bridge-cse-([A-Za-z0-9]+)$/) || [])[1];
  const primeiroUser = objs.find((o) => o.type === "user" && !temToolResult(o.message?.content) && !o.isMeta);
  const tPrim = primeiroUser ? textoDe(primeiroUser.message?.content) : "";
  const filha =
    (idDir && idsSemente.has(idDir)) ||
    (primeiroUser && primeiroUser.origin?.kind === "task-notification") ||
    /^(#+\s*brief\b|##\s*contrato da operária)/i.test(tPrim.trim()) ||
    /\bnonce\s*`?[0-9a-f]{16}/.test(tPrim.slice(0, 600));
  if (filha) resumo.sessoes_filhas_puladas_ou_baixa++;
  const ehMaestra = objs.some(
    (o) => o.type === "assistant" && Array.isArray(o.message?.content) && o.message.content.some((b) => b?.type === "tool_use" && /create_session/.test(b.name || "")),
  );
  const papel = filha ? "filha" : ehMaestra ? "maestra" : "sessao";

  // agrupa mensagens de assistant por message.id
  const eventos = []; // {tipo:'bloco', ...} | {tipo:'humano', o} | {tipo:'texto-assistente'}
  const vistos = new Map();
  for (const o of objs) {
    if (o.type === "assistant") {
      const mid = o.message?.id || o.uuid;
      const t = textoDe(o.message?.content);
      let ev = vistos.get(mid);
      if (!ev) { ev = { tipo: "assistente", textos: [], o, uuidFecho: null, tsFecho: null }; vistos.set(mid, ev); eventos.push(ev); }
      if (t && !ev.textos.includes(t)) {
        ev.textos.push(t);
        if (RE_FECHO.test(t)) { ev.uuidFecho = o.uuid; ev.tsFecho = o.timestamp; ev.oFecho = o; }
      }
    } else if (ehHumano(o)) {
      eventos.push({ tipo: "humano", o });
    }
  }

  let pendentes = []; // blocos aguardando resposta
  let textoDepois = false;
  const ORDEM = { alta: 2, media: 1, baixa: 0 };
  const emitir = (bl, resp, teto = null) => {
    const itensAlvo = bl.itens;
    const parse = resp ? parseResposta(textoDe(resp.o.message.content), itensAlvo) : null;
    for (const it of itensAlvo) {
      const fonte = `sessao:${bl.sessao}#${bl.uuid}`;
      const p = parse ? parse.get(it.item) : null;
      let conf = p ? p.conf : "baixa";
      if (resp && bl.textoDepois && conf === "alta") conf = "media";
      if (resp && bl.multiPendente && p && p.via !== "item+letra" && p.via !== "item-abreviado+letra") conf = "baixa";
      if (teto && ORDEM[conf] > ORDEM[teto]) conf = teto;
      if (filha) conf = "baixa";
      const respLit = resp ? textoDe(resp.o.message.content).slice(0, 2000) : null;
      const escolha = p ? p.escolha : null;
      const linha = {
        origem: "conversa",
        fonte,
        chave: crypto.createHash("sha256").update(fonte + "|" + it.item).digest("hex"),
        sessao: bl.sessao,
        ciclo: cicloDoItem(it, bl.ciclo),
        perguntado_em: bl.ts,
        respondido_em: resp ? resp.o.timestamp : null,
        item: it.item,
        titulo: it.titulo,
        contexto: it.contexto,
        opcoes: it.opcoes,
        recomendada: it.recomendada,
        resposta_literal: respLit,
        escolha: escolha || null,
        alternativa_livre: p ? p.livre : null,
        comentario: p ? p.comentario : null,
        seguiu_recomendacao: escolha && it.recomendada ? escolha === it.recomendada : null,
        motivo_recomendacao: it.motivo,
        recomendado_por: `${bl.modelo || "?"} · ${papel}`,
        dominio: it.dominio,
        confianca: conf,
        ...(it.chave_tipada ? { chave_tipada: it.chave_tipada } : {}),
        ...coordenadasDaLinha(it),
      };
      const textoTodo = [linha.titulo, linha.contexto, linha.resposta_literal, linha.comentario, linha.motivo_recomendacao, linha.ciclo, linha.chave_tipada?.chave, ...linha.opcoes.map((x) => x.texto)].join("\n");
      let hits;
      try { hits = varrerPhi(textoTodo); } catch { hits = [1]; }
      if (hits.length) { resumo.descartadas_phi++; continue; }
      if (chavesEmitidas.has(linha.chave)) { resumo.duplicadas_por_chave = (resumo.duplicadas_por_chave || 0) + 1; continue; }
      chavesEmitidas.add(linha.chave);
      if (it.chave_tipada?.forma === "livre") resumo.chaves_malformadas = (resumo.chaves_malformadas || 0) + 1;
      else if (it.chave_tipada?.ciclo) resumo.ciclo_pela_chave = (resumo.ciclo_pela_chave || 0) + 1;
      if (destino.destino === "git") {
        if (!paraGit.has(destino.arquivo)) paraGit.set(destino.arquivo, []);
        paraGit.get(destino.arquivo).push(...eventosDeLinha(linha));
      } else saida.push(linha);
      resumo.itens_emitidos++;
      resumo.por_confianca[conf]++;
      if (resp && p) resumo.itens_com_resposta_pareada++;
      if (linha.escolha) resumo.itens_com_escolha++;
      const via = p ? p.via : resp ? "nao-citado" : "sem-resposta";
      resumo.por_via[via] = (resumo.por_via[via] || 0) + 1;
      if (resp && (conf === "baixa" || via === "aceite-generico" || via === "item-sem-letra") && resumo.exemplos_pareamento_ambiguo.length < 5 && !filha &&
          !resumo.exemplos_pareamento_ambiguo.some((e) => e.motivo.startsWith(via))) {
        resumo.exemplos_pareamento_ambiguo.push({ fonte, item: it.item, motivo: `${via}${bl.multiPendente ? " · vários blocos pendentes" : ""}${bl.textoDepois ? " · agente falou depois do bloco" : ""}`, resposta: respLit.slice(0, 160) });
      }
    }
  };

  for (const ev of eventos) {
    if (ev.tipo === "assistente") {
      if (!ev.textos.length) continue;
      const texto = ev.textos.join("\n");
      if (ev.uuidFecho) {
        const bl = parseBloco(texto);
        if (bl) {
          resumo.blocos_achados++;
          if (!bl.itens.length) { resumo.blocos_sem_item_valido++; continue; }
          const reg = {
            sessao: ev.o.sessionId,
            uuid: ev.uuidFecho,
            ts: ev.tsFecho,
            modelo: ev.o.message?.model || null,
            ciclo: inferirCiclo(ev.oFecho || ev.o, texto),
            itens: bl.itens,
            textoDepois: false,
            multiPendente: false,
          };
          // item repetido em bloco anterior pendente: o novo vence; o velho perde o item
          const novos = new Set(reg.itens.map((i) => i.item));
          for (const p of pendentes) {
            const fora = p.itens.filter((i) => novos.has(i.item));
            if (fora.length) { emitir({ ...p, itens: fora }, p.reserva || null, p.reserva ? "baixa" : null); p.itens = p.itens.filter((i) => !novos.has(i.item)); }
          }
          pendentes = pendentes.filter((p) => p.itens.length);
          pendentes.push(reg);
          continue;
        }
      }
      for (const p of pendentes) p.textoDepois = true;
    } else if (ev.tipo === "humano") {
      if (!pendentes.length) continue;
      if (filha && ev.o.origin?.kind !== "human") continue;
      const texto = textoDe(ev.o.message.content);
      const multi = pendentes.length > 1;
      const maisNovo = pendentes[pendentes.length - 1];
      const restam = [];
      for (const p of pendentes) {
        const parse = parseResposta(texto, p.itens);
        const vias = [...parse.values()].map((v) => v.via);
        const explicito = vias.some((v) => v === "item+letra" || v === "item-abreviado+letra");
        if (explicito) {
          p.multiPendente = multi;
          emitir(p, ev, p.tentativas > 0 ? "media" : null);
        } else if (p === maisNovo) {
          const soPergunta = vias.length > 0 && vias.every((v) => v === "prosa-pergunta");
          if (soPergunta && (p.tentativas || 0) < 3) {
            // Leo perguntou antes de decidir: o bloco segue aberto; a 1ª resposta vira reserva
            p.reserva ??= ev;
            p.tentativas = (p.tentativas || 0) + 1;
            restam.push(p);
          } else {
            emitir(p, ev, p.tentativas > 0 ? "media" : null);
          }
        } else {
          // bloco mais velho, sem citação explícita: resposta genérica vai para o mais novo
          p.multiPendente = true;
          emitir(p, p.reserva || ev, "baixa");
        }
      }
      pendentes = restam;
    }
  }
  for (const p of pendentes) emitir(p, p.reserva || null, p.reserva ? "baixa" : null);
}

fs.writeFileSync(path.join(SAIDA, "decisoes.jsonl"), saida.map((l) => JSON.stringify(l)).join("\n") + (saida.length ? "\n" : ""));
// Destino git: o PHI-gate da escrita varre cada folha da linha (o filtro de cima so varre o texto).
resumo.destino_git = [];
let falhou = false;
for (const [arquivo, linhas] of paraGit) {
  try {
    const r = gravarEventosNoGit({ arquivo, eventos: linhas });
    resumo.descartadas_phi += r.descartadas_phi;
    resumo.destino_git.push({ arquivo, ...r });
  } catch (e) {
    falhou = true;
    resumo.parcial = true;
    resumo.destino_git.push({ arquivo, erro: e.code ?? e.message });
    console.error(`falha ao gravar ${arquivo}: ${e.code ?? e.message}`);
  }
}
if (principalIndeterminada) {
  resumo.arvores_com_principal_indeterminada = principalIndeterminada;
  console.error(`aviso: ${principalIndeterminada} arvore(s) em que o git nao disse a arvore principal — decidido pelo caminho (dentro de ${PRINCIPAL_DO_REPO ?? ARVORE} = mesmo projeto)`);
}
if (resumo.chaves_malformadas) console.error(`aviso: ${resumo.chaves_malformadas} chave(s) escondida(s) fora da forma <ciclo>/<fase>/<task>/<codigo> · origem <${ORIGENS.join("|")}> — ciclo pela deducao`);
fs.writeFileSync(path.join(SAIDA, "resumo.json"), JSON.stringify(resumo, null, 2) + "\n");
console.log(JSON.stringify(resumo, null, 2));
if (falhou) process.exitCode = 1;
