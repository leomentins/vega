// .claude/skills/vega/scripts/pergunta/escolhas.mjs
// A regra única de "o que, num texto, é escolha de item" — peça do corpo da fábrica. Quem lê
// escolha importa daqui: o `responder` (`comando.mjs interpretarResposta`), o leitor de prova
// (`prova.mjs`), a lib da Sistoli (`.claude/scripts/estado/lib/pergunta.mjs`, que reexporta) e o
// pareador (`.claude/hooks/decisao-do-operador.mjs`). Antes eram três cópias da mesma regex solta.
//
// ESCOLHA × CITAÇÃO (hotfix vega-escolha-nao-e-citacao, 24/11/2026). A resposta do Leo à
// p-c78a7f8480020a2c foi "1a 2-precisa de uma solução mais inteligente que 2a": D1 = a e D2 em texto
// livre, recusando a (a). A leitura solta achava todo `Na` do texto e gravava D1a D2a — o contrário
// da resposta. A regra ancorada:
//   - uma letra só é escolha quando é o próprio token da resposta àquele item: no começo da linha
//     (depois de marcador de lista, se houver) ou numa sequência de tokens que começa nele —
//     `4a`, `D4a`, `4 - a`, `16-a, mas …`, `D1a D2b`, `1a, 2b e 3c`. A letra separada do número
//     só vale fechando a linha ou antes de pontuação: "16 a 23", "10-o que você…" e "4-a solução"
//     são texto. Antes da primeira sequência da linha cabe UMA palavra de abertura que não é
//     negação ("L4 D3a", "combo 10c 11b", "ok, 1a"): medido em 338 respostas gravadas até
//     24/11/2026, sem ela duas respostas reais perdiam as escolhas; "não quero 2b" e "gosto mais de
//     1c" seguem citação;
//   - o primeiro texto que não é token encerra a sequência: o resto da linha é comentário, e a
//     letra citada nele (`…mais inteligente que 4a`, `não quero a 2b`) não vale;
//   - `N-<texto>` (o número seguido de texto, sem letra solta logo depois) é o texto livre do item N
//     (`LIVRE_NUMERADO`, a mesma forma que o pareador usa desde a #814) e também encerra a linha;
//   - a linha `Decisão 6: a` segue valendo (`DECISAO_FIXA`).
// A leitura solta (`escolhasCitadas`) fica só para o texto que CITA decisões por definição — a
// mensagem entre sessões ("T3-OK … conforme D12a", "RESPOSTA p-… D1a"), onde o pareador precisa
// reconhecer o relato e o repasse. A resposta do operador (mensagem humana, literal do `responder`,
// resposta gravada, texto do evento do hub) se lê pela ancorada.

/** `Decisão 6: a` (ou `: sim`), no começo da linha (a leitura solta). */
export const DECISAO_FIXA = /^\s*(?:[-*•>]\s*)?(?:\*\*)?\s*Decis(?:ão|ao)\s+D?(\d{1,4})\s*:\s*\(?(sim|[a-z])\)?(?![A-Za-z])/gim;
/** A leitura solta: todo `6a`/`D6a` do texto, citado ou não. */
const TOKEN_SOLTO = /(?<![A-Za-z0-9])D?(\d{1,4})([a-z])(?![A-Za-z0-9])/gi;

/**
 * "2-dispara um subagent…", "10 aprofundar…": o número do item e o texto livre dele (nunca a letra
 * sozinha `2 a`). O grupo 2 diz o separador: explícito (`-`, `:`, `)`) ou só espaço ("2 coisas: …"
 * colide com a numeração corrida, então o pareador pede o sinal do agente). Ancorada no começo do
 * texto: a forma do pareador, que lê a mensagem inteira (a mesma da #814, sem o `D`).
 */
// Depois de `:`, o artigo seguido de palavra ("54: o ciclo…") é texto, não a letra.
const NUCLEO_LIVRE = String.raw`(\d{1,4})(\s*:\s*(?=[oaeé]\s+\p{L})|(?:\s*[-–—:)]\s*|\s+)(?!\(?[a-z]\)?(?:$|[\s,.;:!—–-])))(?=\p{L})`;
export const LIVRE_NUMERADO = new RegExp(String.raw`^\s*${NUCLEO_LIVRE}`, "iu");
const LIVRE_AQUI = new RegExp(NUCLEO_LIVRE, "iuy");

/**
 * O token de escolha num ponto exato da linha. Colado ao número (`4a`, `D4a`, `4(a)`): a letra não
 * pode vir colada a outra letra ou dígito (`4-precisa` não é `4p`). Separado por `-`, `:` ou `)`
 * (`4 - a`, `4: (a)`, `16-a, mas …`, `1-a 2-b`): a letra fecha a linha, vem antes de pontuação ou
 * de outro token. Separado só por espaço (`4 a`): fecha a linha ou vem antes de pontuação — "16 a
 * 23" é texto. "10-o que você…" e "4-a solução" são texto. Ponto (`1. A solução…`) não separa: é a
 * numeração de lista. A linha `Decisão 6: a` entra como token (`DECISAO_AQUI`).
 */
const TOKEN_AQUI =
  /D?(\d{1,4})(?:\(?([a-z])\)?(?:(?![\p{L}\p{N}])|(?<=[a-f])(?=\d{1,4}[a-f](?!\p{L})|\d\s*$))|\s*[-–—:)]\s*\(?([a-z])\)?(?=\s*$|\s*[,.;:!?/—–-]|\s+D?\d)|\s*\.\s*\(?([a-f])\)?(?=\s*$|\s*[,.;:!?/—–]|\s+\+?D?\d+[.]?[a-f](?!\p{L}))|\s+\(?([a-z])\)?(?=\s*$|\s*[,.;:!?/—–]))/iuy;
/** `Decisão 6: a` (ou `: sim`) num ponto exato da linha. */
const DECISAO_AQUI = /(?:\*\*)?\s*Decis(?:ão|ao)\s+D?(\d{1,4})\s*:\s*\(?(sim|[a-z])\)?(?![A-Za-z])/iuy;
/** Entre dois tokens da mesma sequência: espaço, vírgula, ponto, barra, `e`, ênfase de markdown. */
const ENTRE_TOKENS = /(?:[\s,;.:/+&|*_—–-]|\be\b)*/iuy;
/** Marcador de lista no começo da linha (com espaço depois: `- 1a`, `* 2b`, `> 3c`). */
const MARCADOR = /\s*(?:[-*•>]\s+)?[*_]*(?:\+\s*(?=D?\d))?/uy;
/**
 * Uma palavra de abertura antes da sequência ("L4", "combo", "ok,"), só na PRIMEIRA linha com texto:
 * a linha quebrada no meio de uma frase ("…mais inteligente\nque 2a") é continuação, não resposta.
 * Não começa por dígito (`2-texto` é texto livre do item, `1a` é token) e não é negação nem recusa.
 */
const ABERTURA =
  /(?!(?:se|caso|talvez|ou|ser[áa]|cogito|discordo|contra|descartaria|n[ãa]o|nem|sem|menos|exceto|salvo|nunca|jamais|fora|nada|tirando|tira|evit\p{L}*|descarto|descarta|desconsidera|recuso)(?![\p{L}\p{N}]))[^\s\d][^\s]*\s+/iuy;
const MAX_ABERTURA = 1;
/** `71.b` seguido de texto ("71.b mesmo?"): não escolhe, mas contradiz outra letra do item. Letra colada ao ponto: "1. A tela" é nota numerada. */
const PONTO_SOLTO = /D?(\d{1,4})\.\(?([a-f])(?![\p{L}\p{N}])/iuy;
const ALTERNATIVA_AQUI = /ou(?![\p{L}\p{N}])(?!\s+seja)/iuy;

function aqui(re, s, i) {
  re.lastIndex = i;
  return re.exec(s);
}

/**
 * A faixa com uma letra (VEGA-39 T19, defeito (c) do ATRM-60): `D91-D92-D93 (a)` e `D91-D92-…-D105 (a)`
 * dão a mesma letra a cada item. Dois números ou mais ligados por `-`/`,`, com `…` (ou `...`) entre
 * dois números valendo o intervalo inteiro, e a letra fechando a linha ou antes de pontuação, como a
 * letra separada do número (`16 a 23` segue texto: não há hífen entre os números). O intervalo cresce;
 * ao contrário, ou maior que `MAX_FAIXA` itens, não é faixa.
 */
const FAIXA_AQUI =
  /D?\d{1,4}(?:\s*[-–—,]\s*(?:(?:…|\.\.\.)\s*[-–—,]\s*)?D?\d{1,4})+\s*\(?([a-z])\)?(?=\s*$|\s*[,.;:!/—–])/iuy;
const MAX_FAIXA = 200;

function faixaAqui(linha, i) {
  const f = aqui(FAIXA_AQUI, linha, i);
  if (!f) return null;
  const letra = f[1].toLowerCase();
  const corpo = f[0].slice(0, f[0].length - f[0].match(/\s*\(?[a-z]\)?$/i)[0].length);
  const partes = [...corpo.matchAll(/(…|\.\.\.)|D?(\d{1,4})/gi)];
  const numeros = [];
  for (let k = 0; k < partes.length; k++) {
    if (partes[k][1]) {
      const de = numeros.at(-1);
      const ate = Number(partes[k + 1]?.[2]);
      if (de == null || !Number.isInteger(ate) || ate <= de + 1 || ate - de > MAX_FAIXA) return null;
      for (let n = de + 1; n < ate; n++) numeros.push(n);
      continue;
    }
    numeros.push(Number(partes[k][2]));
  }
  if (numeros.length < 2 || numeros.length > MAX_FAIXA || numeros.some((n, k) => k > 0 && n <= numeros[k - 1])) return null;
  return { pares: numeros.map((numero) => ({ numero, letra })), tamanho: f[0].length };
}

/** O token num ponto: `{ numero, letra, tamanho }` ou `null`. */
function tokenAqui(linha, i) {
  const t = aqui(TOKEN_AQUI, linha, i);
  // O token seguido de "?" é pergunta, não escolha (`duvida`).
  if (t) return { numero: Number(t[1]), letra: (t[2] ?? t[3] ?? t[4] ?? t[5]).toLowerCase(), tamanho: t[0].length, duvida: /^\s*\?/.test(linha.slice(i + t[0].length)) };
  const d = aqui(DECISAO_AQUI, linha, i);
  return d ? { numero: Number(d[1]), letra: d[2].toLowerCase(), tamanho: d[0].length, duvida: /^\)?\s*\?/.test(linha.slice(i + d[0].length)) } : null;
}

/**
 * A leitura ancorada de um texto: `{ tokens, livres }`, com posição absoluta.
 * `tokens` — `[{ numero, letra, ini, fim }]`, cada token de escolha na ordem do texto (repetidos e
 * conflitantes inclusos: quem lê decide; a linha `Decisão N: x` também); `livres` —
 * `[{ numero, ini, explicito }]`, o `N-<texto>` de cada linha (`explicito`: separador `-`, `:`, `)`).
 */
export function lerTokens(texto) {
  const s = String(texto ?? "");
  const tokens = [];
  const livres = [];
  const duvidas = [];
  let alternativa = false;
  let base = 0;
  let primeiraLinha = true;
  for (const linha of s.split("\n")) {
    let i = aqui(MARCADOR, linha, 0)?.[0].length ?? 0;
    // A abertura só vale na primeira linha com texto, e só se depois dela vem um token.
    for (let k = 0, j = i; primeiraLinha && k < MAX_ABERTURA && !faixaAqui(linha, i) && !tokenAqui(linha, i) && !aqui(LIVRE_AQUI, linha, i); k++) {
      const w = aqui(ABERTURA, linha, j);
      if (!w) break;
      j += w[0].length;
      if (faixaAqui(linha, j) || tokenAqui(linha, j)) i = j;
    }
    if (linha.trim()) primeiraLinha = false;
    const daLinha = tokens.length;
    for (let primeiro = true; i < linha.length; primeiro = false) {
      if (!primeiro) i += aqui(ENTRE_TOKENS, linha, i)?.[0].length ?? 0;
      // A faixa antes do token: `D91-D92 (a)` leria `D91-…` como texto livre do item 91.
      const f = faixaAqui(linha, i);
      if (f) {
        for (const { numero, letra } of f.pares) tokens.push({ numero, letra, ini: base + i, fim: base + i + f.tamanho });
        i += f.tamanho;
        continue;
      }
      const t = tokenAqui(linha, i);
      if (t) {
        (t.duvida ? duvidas : tokens).push({ numero: t.numero, letra: t.letra, ini: base + i, fim: base + i + t.tamanho });
        i += t.tamanho;
        // O "?" da dúvida não encerra a sequência: "1a? 1b" ainda se contradiz.
        if (t.duvida) i = linha.indexOf("?", i) + 1;
        continue;
      }
      // "1a ou 1b?": a alternativa na sequência diz que o item não foi decidido.
      if (tokens.length > daLinha && aqui(ALTERNATIVA_AQUI, linha, i)) {
        duvidas.push(...tokens.splice(daLinha));
        alternativa = true;
      }
      const p = aqui(PONTO_SOLTO, linha, i);
      if (p) duvidas.push({ numero: Number(p[1]), letra: p[2].toLowerCase(), ini: base + i, fim: base + i + p[0].length });
      const l = aqui(LIVRE_AQUI, linha, i);
      if (l) livres.push({ numero: Number(l[1]), ini: base + i, explicito: /[-–—:)]/.test(l[2]) });
      break;
    }
    base += linha.length + 1;
  }
  // "1a, 1b?": a pergunta não escolhe, mas outra letra do mesmo item volta a ser conflito.
  const contra = duvidas.filter((d) => tokens.some((t) => t.numero === d.numero && t.letra !== d.letra));
  if (contra.length > 0) tokens.push(...contra.map((d) => ({ ...d, duvida: true }))), tokens.sort((a, b) => a.ini - b.ini);
  return { tokens, livres, alternativa };
}

function juntar(pares) {
  const vistas = new Map();
  const conflito = new Set();
  for (const { numero, letra } of pares) {
    const ja = vistas.get(numero);
    if (ja && ja !== letra) conflito.add(numero);
    if (!ja) vistas.set(numero, letra);
  }
  return { escolhas: [...vistas].map(([numero, letra]) => ({ numero, letra })), conflito: [...conflito] };
}

/**
 * As escolhas que a resposta do operador declara, pela regra ancorada: `{ escolhas, conflito,
 * livres }`. Uma por número (a primeira); número com duas letras diferentes sai em `conflito`;
 * `livres` são os números com `N-<texto>` que não têm escolha.
 */
export function escolhasDoTexto(texto) {
  const { tokens, livres, alternativa } = lerTokens(texto);
  // A letra só perguntada vem por último: a escolha do item é a que foi dita.
  const r = juntar([...tokens].sort((a, b) => Number(Boolean(a.duvida)) - Number(Boolean(b.duvida))));
  const comEscolha = new Set(r.escolhas.map((e) => e.numero));
  return {
    ...r,
    alternativa,
    livres: [...new Set(livres.map((l) => l.numero))].filter((n) => !comEscolha.has(n)),
    livresExplicitos: [...new Set(livres.filter((l) => l.explicito).map((l) => l.numero))].filter((n) => !comEscolha.has(n)),
  };
}

/**
 * A leitura solta, para o texto que cita decisões (mensagem entre sessões): todo `6a`/`D6a` e a linha
 * `Decisão 6: a`. Nunca para a resposta do operador.
 */
export function escolhasCitadas(texto) {
  const s = String(texto ?? "");
  const pares = [];
  for (const m of s.matchAll(DECISAO_FIXA)) pares.push({ numero: Number(m[1]), letra: m[2].toLowerCase() });
  for (const m of s.matchAll(TOKEN_SOLTO)) pares.push({ numero: Number(m[1]), letra: m[2].toLowerCase() });
  return { ...juntar(pares), livres: [], livresExplicitos: [] };
}

// ── o que a resposta fecha, item a item (VEGA-38 T74) ───────────────────────────────────────────
//
// Uma função só diz os itens ainda abertos de uma pergunta (`situacaoDosItens`): a `resposta` gravada
// fecha os itens que ela cita (letra ou `N-<texto>`), as respostas provadas que chegam depois fecham
// os delas, e o resto segue aberto. Quem lê "respondida" passa por aqui.

/** O item respondido em texto livre, no literal ecoado: `D14~` (o texto fica no transcript da prova). */
export const LIVRE_ECOADO = "~";
/** As letras ecoadas de uma resposta provada: `D32a`, `D32a D33~`, ou o `sim` solto. Nunca o texto. */
export const LITERAL_ECOADO = /^(?:sim|D\d{1,4}(?:[a-z]|~)(?: D\d{1,4}(?:[a-z]|~))*)$/;

/** `[{ numero, letra }]` de um literal ecoado (`~` = texto livre; `sim` sem número); `[]` fora da forma. */
export function escolhasDoEco(literal) {
  const s = String(literal ?? "").trim();
  if (!LITERAL_ECOADO.test(s)) return [];
  if (s === "sim") return [{ numero: null, letra: "sim" }];
  return s.split(" ").map((t) => ({ numero: Number(t.slice(1, -1)), letra: t.slice(-1) }));
}

/** O literal ecoado das escolhas. */
export const ecoDasEscolhas = (escolhas) => (escolhas ?? []).map((e) => (e.numero == null ? e.letra : `D${e.numero}${e.letra}`)).join(" ");

/** Pergunta de volta, objeção ou pedido antes de decidir: não responde o item. */
const PEDE_ANTES =
  /\?|(?<![\p{L}])(?:discordo|n[ãa]o concordo|n[ãa]o entendi|n[ãa]o sei|(?:ainda )?n[ãa]o decidi|pensando|explica|explique|pesquis[ae]|fa[zç]a? uma pesquisa|antes de (?:decidir|responder)|me (?:mostra|mostre|explica))(?![\p{L}])/iu;
export const pedeRespostaAntes = (texto) => PEDE_ANTES.test(String(texto ?? ""));

/**
 * O texto de cada `N-<texto>`: `[{ numero, texto, explicito, antes }]`, do número até o próximo token
 * ou texto numerado, ou o fim da linha. `antes`: pergunta ou objeção (o item segue aberto).
 */
export function trechosLivres(texto) {
  const s = String(texto ?? "");
  const { tokens, livres } = lerTokens(s);
  const cortes = [...tokens.map((t) => t.ini), ...livres.map((l) => l.ini)];
  return livres.map((l) => {
    const linha = s.indexOf("\n", l.ini);
    const fim = Math.min(linha < 0 ? s.length : linha, ...cortes.filter((c) => c > l.ini));
    const trecho = s.slice(l.ini, fim).trim();
    return { numero: l.numero, texto: trecho, explicito: l.explicito, antes: pedeRespostaAntes(trecho) };
  });
}

/** A mensagem inteira é um "sim" solto (com ou sem pontuação e cortesia). */
export const ehSimSolto = (texto) => /^\s*sim(?:\s*,?\s*(?:pode|por favor|ok))?\s*[.!]*\s*$/i.test(String(texto ?? ""));

const SEGUIR_AS_RECOMENDADAS =
  /^(?:(?:ok|beleza|certo|pode)\s+)?(?:(?:segue|seguir|siga|sigo|vai|va|fica|ficam|aceito|aprovo|manda|todas)\s+)?(?:(?:com|nas?|pelas?)\s+)?(?:(?:as|a|todas\s+as)\s+)?(?:recomendadas?|recomendacoes|recomendacao)(?:\s+(?:todas|mesmo|entao))?$/;

/** A mensagem inteira e "recomendadas" ou "segue as recomendacoes" (caixa, acento e pontuacao a parte)? */
export function ehRecomendadas(texto) {
  const t = String(texto ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[.,;:!]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return t.length > 0 && t.length <= 60 && SEGUIR_AS_RECOMENDADAS.test(t);
}

/**
 * As escolhas que "recomendadas" vale: a recomendada de cada item que a tem como opção; o item sem
 * recomendada segue aberto. `null` sem nenhuma. `itens` na forma do pareador (`letras`) ou do
 * registro (`opcoes`).
 */
export function escolhasDasRecomendadas(itens) {
  const out = [];
  for (const it of Array.isArray(itens) ? itens : []) {
    const letras = Array.isArray(it?.letras) ? it.letras : (it?.opcoes ?? []).map((o) => o?.letra);
    const r = typeof it?.recomendada === "string" ? it.recomendada.toLowerCase() : null;
    if (Number.isInteger(it?.numero) && r && letras.includes(r)) out.push({ numero: it.numero, letra: r });
  }
  return out.length > 0 ? out : null;
}

/** "seguir recomendações" nunca autoriza: ponteiro de autorização de ciclo, de publicação ou de exportação. */
export const ponteiroQueNaoSegueRecomendada = (ponteiro) => /^(?:autorizar-ciclo|publica[a-z-]*|exportar|conducao):/i.test(String(ponteiro ?? ""));

/** A `autoria` que carrega resposta: origem que prova e letras ecoadas, na forma de prova da origem. */
export function ehEcoProvado(ev) {
  const forma = String(ev?.prova ?? "").split(":")[0];
  const casa =
    (ev?.origem_resposta === "digitado" && (forma === "transcript" || forma === "typedBy")) ||
    (ev?.origem_resposta === "digitado-no-hub-conferido" && forma === "get_event");
  return ev?.evento === "autoria" && casa && LITERAL_ECOADO.test(String(ev.resposta_literal ?? ""));
}

/** Os itens que o evento `resposta` responde: `Map(numero → letra | "~")`, ou `null` = a pergunta inteira. */
function itensDaResposta(resposta, numeros) {
  const out = new Map();
  const literal = String(resposta?.resposta_literal ?? "");
  const lidas = Array.isArray(resposta?.escolhas) && resposta.escolhas.length > 0 ? resposta.escolhas : null;
  const eco = escolhasDoEco(literal);
  for (const e of lidas ?? (eco.length > 0 ? eco : escolhasDoTexto(literal).escolhas)) {
    if (e?.numero != null && e.letra != null) out.set(Number(e.numero), String(e.letra).toLowerCase());
  }
  for (const t of trechosLivres(literal)) if (!t.antes && !out.has(t.numero)) out.set(t.numero, LIVRE_ECOADO);
  // Só os itens desta pergunta: o número de outra não diz o que esta fechou.
  const soAlheios = out.size > 0 && numeros.length > 1 && ![...out.keys()].some((n) => numeros.includes(n));
  if (numeros.length > 0) for (const n of [...out.keys()]) if (!numeros.includes(n)) out.delete(n);
  if (soAlheios) return out;
  const citaNumero = out.size > 0;
  // Sem número nenhum (letra única, "sim", texto corrido): a resposta é da pergunta inteira.
  if (!citaNumero) {
    // Resposta gravada só com o texto, e o texto é uma alternativa: nada foi decidido.
    if (!lidas && escolhasDoTexto(literal).alternativa) return new Map();
    if (numeros.length === 1 && resposta?.escolha) return new Map([[numeros[0], String(resposta.escolha).toLowerCase()]]);
    return null;
  }
  return out;
}

/**
 * A situação dos itens de UMA pergunta, pelos eventos dela: `{ numeros, respondidos, abertos,
 * fechada, respondida }`. `respondidos`: `Map(numero → letra | "~")`; `abertos`: os números sem
 * resposta; `fechada`: tem resposta e nenhum item aberto. Pergunta sem item numerado (ou restrita
 * sem itens): a primeira `resposta` fecha.
 */
export function situacaoDosItens(eventos, pergunta_id) {
  const daPergunta = (eventos ?? []).filter((e) => e?.pergunta_id === pergunta_id);
  const abertura = daPergunta.find((e) => e.evento === "abertura") ?? null;
  const resposta = daPergunta.find((e) => e.evento === "resposta") ?? null;
  const numeros = (Array.isArray(abertura?.itens) ? abertura.itens : []).map((it) => it?.numero).filter((n) => Number.isInteger(n));
  // A resposta provada: o eco no literal (lib da Sistoli) ou a `autoria` com `escolhas` (plugin).
  const provadas = daPergunta.filter(
    (e) => ehEcoProvado(e) || (e.evento === "autoria" && (e.origem_resposta === "digitado" || e.origem_resposta === "digitado-no-hub-conferido") && Array.isArray(e.escolhas)),
  );
  const respondidos = new Map();
  let inteira = false;
  if (resposta) {
    const dela = itensDaResposta(resposta, numeros);
    if (dela === null) inteira = true;
    else for (const [n, l] of dela) if (numeros.length === 0 || numeros.includes(n)) respondidos.set(n, l);
  }
  for (const a of provadas) {
    for (const e of ehEcoProvado(a) ? escolhasDoEco(a.resposta_literal) : a.escolhas) if (e.numero != null && numeros.includes(e.numero) && !respondidos.has(e.numero)) respondidos.set(e.numero, e.letra);
  }
  if (inteira) for (const n of numeros) if (!respondidos.has(n)) respondidos.set(n, LIVRE_ECOADO);
  const abertos = numeros.filter((n) => !respondidos.has(n));
  const respondida = resposta !== null;
  return { numeros, respondidos, abertos, respondida, fechada: respondida && (numeros.length === 0 || abertos.length === 0) };
}

/** Os `pergunta_id` sem item aberto (a lista de "respondidas" de quem só quer o conjunto). */
export function perguntasFechadas(eventos) {
  const porId = new Map();
  for (const e of eventos ?? []) {
    if (!e?.pergunta_id) continue;
    if (!porId.has(e.pergunta_id)) porId.set(e.pergunta_id, []);
    porId.get(e.pergunta_id).push(e);
  }
  return new Set([...porId].filter(([id, evs]) => situacaoDosItens(evs, id).fechada).map(([id]) => id));
}

// ── um recibo por bloco (VEGA-38 T74) ───────────────────────────────────────────────────────────

const LINHA_DE_RECIBO = /^\s*(?:[-*•>]\s*)?Recibo:\s*[A-Za-z0-9_-]{1,128}\s+[A-Za-z0-9_-]{1,128}\s*$/;
const LINHA_DE_RESPOSTA = /^\s*RESPOSTA\s+p-[0-9a-f]{16}\b/;

/**
 * A mensagem com vários blocos de recibo, um texto por bloco: cada letra só se confere contra o
 * evento do recibo dela. Com um recibo (ou nenhum) é a mensagem inteira. Com duas linhas
 * `RESPOSTA <p-…>` ou mais, o corte é antes de cada uma; senão, depois de cada `Recibo:` (o que
 * sobra no fim vai com o último).
 */
export function blocosDoRepasse(texto) {
  const s = String(texto ?? "");
  const linhas = s.split("\n");
  if (linhas.filter((l) => LINHA_DE_RECIBO.test(l)).length < 2) return [s];
  const porCabecalho = linhas.filter((l) => LINHA_DE_RESPOSTA.test(l)).length > 1;
  const blocos = [];
  let atual = [];
  for (const linha of linhas) {
    if (porCabecalho && LINHA_DE_RESPOSTA.test(linha) && atual.some((l) => LINHA_DE_RECIBO.test(l))) {
      blocos.push(atual.join("\n"));
      atual = [];
    }
    atual.push(linha);
    if (!porCabecalho && LINHA_DE_RECIBO.test(linha)) {
      blocos.push(atual.join("\n"));
      atual = [];
    }
  }
  if (atual.length > 0) {
    if (atual.some((l) => LINHA_DE_RECIBO.test(l)) || blocos.length === 0) blocos.push(atual.join("\n"));
    else blocos[blocos.length - 1] += `\n${atual.join("\n")}`;
  }
  return blocos;
}
