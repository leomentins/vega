/**
 * marcas.mjs — dono único da gramática das marcas da condução no git (VEGA-29 T5).
 *
 * Uma marca é um commit cujo SUBJECT inteiro casa uma regex de `RE`; o corpo
 * não conta (o `--grep` do git só filtra candidatos). Daqui leem o
 * `conducao.mjs`, o `git-conducao.mjs` e os hooks `operaria-stop-guard.js` e
 * `conducao-nonce-guard.js`. A tabela pública é `contrato-atual.md` §Marcas
 * pelo subject e §Trailers lidos, conferida por `contrato-atual.test.mjs`.
 *
 * Uma leitura só: `lerMarcas` (ordem cronológica, `--reverse --topo-order`);
 * a autorização vigente é a última `autorizada` dessa lista.
 */
import { createHash } from "node:crypto";
import { git } from "./git-exec.mjs";

export const RE = {
  autorizada: /^Conducao: (F\d{1,2}) autorizada$/,
  conferida: /^Conducao: (T\d{1,3}) conferida$/,
  falhou: /^Conducao: (T\d{1,3}) tentativa (\d+) falhou$/,
  revertida: /^Conducao: (T\d{1,3}) tentativa (\d+) revertida$/,
  rodada: /^Conducao: (T\d{1,3}) tentativa (\d+) rodada$/,
  carimbo: /^Conducao: (T\d{1,3}) tentativa (\d+) carimbo$/,
  recusada: /^Conducao: (T\d{1,3}) publicacao recusada$/,
  marcador: /^Conducao: abrir (T\d{1,3}) tentativa (\d+) nonce (\S+)$/,
  encerrada: /^Conducao: (F\d{1,2}|ciclo) sessao encerrada$/,
  passagem: /^Conducao: (F\d{1,2}) em passagem$/,
  confirmada: /^Conducao: (F\d{1,2}) passagem confirmada$/,
  desistida: /^Conducao: (F\d{1,2}) passagem desistida$/,
  niveis: /^Conducao: ciclo niveis ([23])$/,
  aposentada: /^Conducao: (T\d{1,3}) aposentada ([a-z0-9][a-z0-9-]{0,63})$/,
  alheia: /^Conducao: (T\d{1,3}) tentativa (\d+) ponta alheia$/,
  corrigida: /^Conducao: (T\d{1,3}) sessao corrigida$/,
  marcada: /^Conducao: (T\d{1,3}) marcada$/,
  desfeita: /^Conducao: (T\d{1,3}) tentativa (\d+) desfeita$/,
  devolvida: /^Conducao: (T\d{1,3}) tentativa (\d+) juncao recusada$/,
  juntada: /^Conducao: (T\d{1,3}) juntada$/,
  dependencia: /^Conducao: (T\d{1,3}) dependencia$/,
};

/** Os trailers da marca `marcada` (VEGA-43 T10, D-VEGA43-4): o host e o modelo que fizeram a task, cada um no seu. */
export const TRAILER_HOST = "Conducao-Host";
export const TRAILER_MODELO = "Conducao-Modelo";

/** Nonce de ação da maestra: 16 hex, a saída de `nonce()` em `conducao.mjs`. Global: use com `matchAll`. */
export const NONCE_RE = /\b[0-9a-f]{16}\b/g;

/** Trailers `Chave: valor` de um bloco; com chave repetida, o primeiro vence. */
export function trailers(bloco) {
  const out = {};
  for (const l of bloco.split("\n")) {
    const m = /^([A-Za-z0-9-]+):\s*(.*)$/.exec(l.trim());
    if (m && !(m[1] in out)) out[m[1]] = m[2];
  }
  return out;
}

/** `subject` é o marcador da tentativa de `task` com `nonce` (qualquer tentativa). */
export function ehMarcadorDe(subject, task, nonce) {
  const m = RE.marcador.exec(subject ?? "");
  return !!m && m[1] === task && m[3] === nonce;
}

/**
 * Marcas de uma saída de `git log --format=%H%x1f%s%x1f%(trailers:only=true,unfold=true)%x1e`,
 * na ordem da saída. Sem git: o teste de tabela entra por aqui.
 */
/**
 * O trailer que diz de que ciclo é a marca (hotfix vega-conducao-sem-ramo). Só o ciclo conduzido
 * sem ramo o grava: as marcas dele moram no ramo principal, junto com as de outros ciclos, e a
 * leitura de um ciclo descarta a marca de outro. Marca sem o trailer vale para quem a lê, como antes.
 */
export const TRAILER_DO_CICLO = "Conducao-Ciclo-Id";

/**
 * Os trailers da marca `Conducao: T<k> sessao corrigida` (hotfix vega-sessao-da-marca, 19/12/2026):
 * a sessão gravada (`de`) numa marca da task e a da operária real (`para`). O histórico não se
 * reescreve; a leitura das filhas decididas (`decididasComSessaoDasMarcas`) troca uma pela outra.
 */
export const TRAILER_SESSAO_DE = "Conducao-Sessao-De";
export const TRAILER_SESSAO_PARA = "Conducao-Sessao-Para";

/** `Conducao-Some`: lista JSON de nomes; fora da forma, nenhum (o sim não cobre nome que não se lê). */
function nomesDaMarca(trailer) {
  try {
    const list = JSON.parse(trailer ?? "[]");
    return Array.isArray(list) && list.every((n) => typeof n === "string") ? list : [];
  } catch {
    return [];
  }
}

export function marcasDoLog(bruto, ciclo = null) {
  const marcas = [];
  for (const reg of bruto.split("\x1e")) {
    const [sha, subject, bloco = ""] = reg.replace(/^\n/, "").split("\x1f");
    if (!sha || !subject) continue;
    const tr = trailers(bloco);
    // Marca de outro ciclo (o trailer diz qual): nunca é deste. Sem `ciclo` pedido, a leitura é a de antes.
    const deQual = tr["Conducao-Ciclo-Id"];
    if (ciclo !== null && deQual !== undefined && deQual !== ciclo) continue;
    let m;
    if ((m = RE.autorizada.exec(subject)))
      marcas.push({
        tipo: "autorizada",
        sha,
        fase: m[1],
        plano: tr["Conducao-Plano"] ?? null,
        // Autorização herdada por re-plano de ruling (F4.17): aponta a marca com o sim do operador.
        herdada: tr["Conducao-Herdada"] ?? null,
        // `autorizar-ciclo`: o sim do operador vale para as fases seguintes (ruling de 27/10/2026).
        ciclo: tr["Conducao-Ciclo"] === "sim",
        // Quem gravou a herança (`herdar-autorizacao`): `ciclo` | `replano`. No modelo de três papéis
        // era a maestra que a gravava; a marca é a mesma, e a condutora a lê igual (VEGA-37 T11).
        origem: tr["Conducao-Origem"] ?? null,
        // Os commits do re-plano que a herança cobriu (`Conducao-Replano`, shas separados por espaço):
        // o plano coberto pelo sim do ciclo avança pela herança cujo re-plano cita decisão registrada (VEGA-39 T14).
        // Um sha fora da forma esvazia a lista: o re-plano que não se lê inteiro não avança nada.
        // `**Some do banco:**` que a pergunta do sim mostrou (VEGA-38 T30), e a pergunta: o gate os lê (T31).
        some: nomesDaMarca(tr["Conducao-Some"]),
        pergunta: tr["Conducao-Pergunta"] ?? null,
        replanos: ((l) => (l.every((s) => /^[0-9a-f]{40}$/.test(s)) ? l : []))((tr["Conducao-Replano"] ?? "").split(/\s+/).filter(Boolean)),
      });
    else if ((m = RE.conferida.exec(subject))) marcas.push({ tipo: "conferida", sha, task: m[1], trailers: tr });
    else if ((m = RE.falhou.exec(subject)))
      marcas.push({
        tipo: "falhou",
        sha,
        task: m[1],
        tentativa: Number(m[2]),
        // Não conta no teto: queda coberta por reinício (T12), falha de ambiente (P7 do ATRM-51)
        // ou tentativa encerrada por pergunta da filha respondida com re-plano (ATRM-54 F4).
        coberta:
          tr["coberta-por-reinicio"] === "sim" || tr["Conducao-Falha-Ambiente"] === "sim" || tr["Conducao-Falha-Pergunta"] === "sim",
        ambiente: tr["Conducao-Falha-Ambiente"] === "sim",
        pergunta: tr["Conducao-Falha-Pergunta"] === "sim",
        // Reaberta depois da espera da filha (hotfix vega-janela-quase-cheia): `coberta-por-reinicio: sim`
        // não conta no teto, e este trailer conta as esperas, que a vigia limita a uma por task.
        espera: tr["Conducao-Falha-Espera"] === "sim",
        trailers: tr,
      });
    else if ((m = RE.revertida.exec(subject))) marcas.push({ tipo: "revertida", sha, task: m[1], tentativa: Number(m[2]), trailers: tr });
    // Pelo subject, como `falhou`: só a maestra escreve marca (o `trazer` recusa faixa com marca).
    else if ((m = RE.rodada.exec(subject)))
      marcas.push({ tipo: "rodada", sha, task: m[1], tentativa: Number(m[2]), rodada: tr["Conducao-Rodada"], trailers: tr });
    // Tentativa que só trouxe carimbo (`--rodada carimbo`): encerra como a rodada, sem contar como uma.
    else if ((m = RE.carimbo.exec(subject))) marcas.push({ tipo: "carimbo", sha, task: m[1], tentativa: Number(m[2]), trailers: tr });
    else if ((m = RE.recusada.exec(subject))) marcas.push({ tipo: "recusada", sha, task: m[1] });
    else if ((m = RE.marcador.exec(subject))) marcas.push({ tipo: "marcador", sha, task: m[1], tentativa: Number(m[2]), nonce: m[3] });
    else if ((m = RE.encerrada.exec(subject)) && tr["Conducao-Encerrada"] === m[1])
      // Na marca do ciclo, o par da posse da dona (hotfix posse-no-fechamento): a condutora de fechamento o usa no `passar-posse`.
      marcas.push({ tipo: "encerrada", sha, fase: m[1], nonce: tr["Conducao-Nonce"] ?? null, depois: tr["Conducao-Depois"] ?? null, lock: tr["Conducao-Lock"] ?? null, epoca: tr["Conducao-Epoca"] ?? null });
    // Passagem (VEGA-37 T15): só vale com o trailer `Conducao-Passagem` igual à fase do subject.
    else if ((m = RE.passagem.exec(subject)) && tr["Conducao-Passagem"] === m[1])
      marcas.push({ tipo: "passagem", sha, fase: m[1], nota: tr["Conducao-Nota"] ?? null, epoca: tr["Conducao-Epoca"] ?? null, lock: tr["Conducao-Lock"] ?? null, ponta: tr["Conducao-Ponta"] ?? null, ramo: tr["Conducao-Ramo"] ?? null });
    // Confirmada (VEGA-37 T16): o sha da passagem que confirma, a época nova e a árvore da anterior que ficou suja.
    else if ((m = RE.confirmada.exec(subject)) && tr["Conducao-Passagem"] === m[1])
      marcas.push({ tipo: "confirmada", sha, fase: m[1], confirma: tr["Conducao-Confirma"] ?? null, epoca: tr["Conducao-Epoca"] ?? null, arvoreSuja: tr["Conducao-Arvore-Suja"] ?? null });
    else if ((m = RE.desistida.exec(subject)) && tr["Conducao-Passagem"] === m[1])
      marcas.push({ tipo: "desistida", sha, fase: m[1], desistida: tr["Conducao-Desistida"] ?? null });
    // Níveis da condução (2 ou 3): só vale com o trailer `Conducao-Niveis` igual ao número do subject.
    else if ((m = RE.niveis.exec(subject)) && tr["Conducao-Niveis"] === m[1])
      marcas.push({ tipo: "niveis", sha, niveis: Number(m[1]) });
    // Aposentadoria da parada (VEGA-20 T19): só vale com o trailer `Conducao-Aposentada` igual ao motivo do subject.
    else if ((m = RE.aposentada.exec(subject)) && tr["Conducao-Aposentada"] === m[2])
      marcas.push({
        tipo: "aposentada",
        sha,
        task: m[1],
        motivo: m[2],
        nonce: tr["Conducao-Nonce"] ?? null,
        resposta: tr["Conducao-Resposta"] ?? null,
        iguais: /^\d+$/.test(tr["Conducao-Iguais"] ?? "") ? Number(tr["Conducao-Iguais"]) : null,
        tentativa: /^\d+$/.test(tr["Conducao-Tentativa"] ?? "") ? Number(tr["Conducao-Tentativa"]) : null,
      });
    // Ponta de outro ramo trazida (D48a do ATRM-61): só vale com o trailer `Conducao-Ponta-Alheia`.
    else if ((m = RE.alheia.exec(subject)) && /^[0-9a-f]{40}$/.test(tr["Conducao-Ponta-Alheia"] ?? ""))
      marcas.push({ tipo: "alheia", sha, task: m[1], tentativa: Number(m[2]), ponta: tr["Conducao-Ponta-Alheia"] });
    // Sessão da marca corrigida (hotfix vega-sessao-da-marca): só vale com `Conducao-Task` igual à task
    // do subject e as duas sessões, diferentes entre si.
    else if (
      (m = RE.corrigida.exec(subject)) &&
      tr["Conducao-Task"] === m[1] &&
      tr["Conducao-Sessao-De"] &&
      tr["Conducao-Sessao-Para"] &&
      tr["Conducao-Sessao-De"] !== tr["Conducao-Sessao-Para"]
    )
      marcas.push({ tipo: "corrigida", sha, task: m[1], de: tr["Conducao-Sessao-De"], para: tr["Conducao-Sessao-Para"], corrige: tr["Conducao-Corrige"] ?? null, trailers: tr });
    // Marca por verbo (VEGA-43 T10): só vale com `Conducao-Task` igual à task do subject e host e modelo gravados.
    else if ((m = RE.marcada.exec(subject)) && tr["Conducao-Task"] === m[1] && tr["Conducao-Host"] && tr["Conducao-Modelo"])
      marcas.push({ tipo: "marcada", sha, task: m[1], host: tr["Conducao-Host"], modelo: tr["Conducao-Modelo"] });
    // As marcas da junção (VEGA-38 T22): só valem com `Conducao-Task` igual à task do subject.
    else if ((m = RE.desfeita.exec(subject)) && tr["Conducao-Task"] === m[1])
      marcas.push({ tipo: "desfeita", sha, task: m[1], tentativa: Number(m[2]), trailers: tr });
    else if ((m = RE.devolvida.exec(subject)) && tr["Conducao-Task"] === m[1])
      marcas.push({ tipo: "devolvida", sha, task: m[1], tentativa: Number(m[2]), chave: tr["Conducao-Motivo-Chave"] ?? null, trailers: tr });
    else if ((m = RE.juntada.exec(subject)) && tr["Conducao-Task"] === m[1])
      marcas.push({ tipo: "juntada", sha, task: m[1], trailers: tr });
    else if ((m = RE.dependencia.exec(subject)) && tr["Conducao-Task"] === m[1] && /^T\d{1,3}$/.test(tr["Conducao-Origem-Da-Dependencia"] ?? ""))
      marcas.push({ tipo: "dependencia", sha, task: m[1], origem: tr["Conducao-Origem-Da-Dependencia"], arquivo: tr["Conducao-Arquivo"] ?? null });
  }
  return marcas;
}

/**
 * Marcas da condução no histórico de `ref`, em ordem cronológica. Commit com o
 * subject de uma task NUNCA é prova de "feita" (§2.2#24): uma task tem vários
 * commits, e feita é só o commit de conferência da maestra.
 */
export function lerMarcas(repo, ref = "HEAD", ciclo = null) {
  const alheios = shasAlheios(repo, ref);
  const antes = marcasAntesDaTroca(repo, ciclo);
  const passadas = marcasAntesDaTroca(repo, ciclo, { semVolta: true });
  return marcasDoLog(
    git(repo, [
      "log",
      "--reverse",
      "--topo-order",
      "--extended-regexp",
      "--grep=^Conducao: ",
      "--format=%H%x1f%s%x1f%(trailers:only=true,unfold=true)%x1e",
      ref,
    ]),
    ciclo,
  )
    .filter((m) => !alheios.has(m.sha))
    .map((m) => (antes.has(m.sha) ? { ...m, antesDaTroca: true, ...(passadas.has(m.sha) ? { passadaPelaTroca: true } : {}) } : m));
}

/**
 * O marco da troca de condutora (hotfix vega-troca-de-conta-operarias): uma ref local por posse
 * assumida, no HEAD do `assumir`. A marca ancestral de um marco foi gravada pela condutora de antes
 * (`antesDaTroca`), talvez de outra conta, onde a operária dela não é alcançável. Ref local, e não
 * marca no ramo: o `assumir` não escreve no ramo, e o espelho não a leva.
 *
 * Quem assume é sessão nova, que é o que a passagem à herdeira garante: o encerramento e a passagem
 * aberta que o marco alcança contam como passados (`passadaPelaTroca`, lido por `resumoDaPassagem` e
 * `passagemAberta`; hotfix vega-troca-de-comando, NEXS-26, 25/12/2026: sem isso a condutora que
 * assumiu na fronteira recebia o `passar` da fase encerrada e pedia uma segunda condutora). Exceção:
 * a posse que volta à árvore de onde saiu (`volta`) é da mesma sessão, e o marco dela, com o sufixo
 * `-volta`, só esconde as operárias. O marco é local do clone: noutro clone sem ele, a condução pede
 * a passagem, o lado seguro.
 */
const prefixoDaTroca = (ciclo) => `refs/estacao-local/${ciclo}/troca/`;
const SUFIXO_DA_VOLTA = "-volta";

/**
 * Grava o marco no HEAD de `repo`: `true`, ou `false` quando a posse já tem o dela. Só cria, nunca
 * anda: o `assumir` repetido pela mesma dona esconderia as operárias que ela mesma abriu. A `posse`
 * (o `lock_id`) entra só pelo hash, porque é o nonce da cerca. `volta`: a posse voltou à árvore que
 * já a teve neste ciclo.
 */
export function gravarTroca(repo, ciclo, posse, { volta = false } = {}) {
  const ref = `${prefixoDaTroca(ciclo)}${createHash("sha256").update(String(posse)).digest("hex").slice(0, 16)}`;
  if (git(repo, ["for-each-ref", "--format=%(refname)", ref, `${ref}${SUFIXO_DA_VOLTA}`])) return false;
  git(repo, ["update-ref", "-m", "assumir: marco da troca", volta ? `${ref}${SUFIXO_DA_VOLTA}` : ref, "HEAD", ""]);
  return true;
}

/** Os shas das marcas da condução alcançadas por algum marco da troca do ciclo (`Set`; vazio sem marco); `semVolta` ignora os da volta. */
function marcasAntesDaTroca(repo, ciclo, { semVolta = false } = {}) {
  if (!ciclo) return new Set();
  const fora = semVolta ? [`--exclude=${prefixoDaTroca(ciclo)}*${SUFIXO_DA_VOLTA}`] : [];
  return new Set(git(repo, ["rev-list", "--extended-regexp", "--grep=^Conducao: ", ...fora, `--glob=${prefixoDaTroca(ciclo)}*`]).split("\n").filter(Boolean));
}

/**
 * Ponta de outro ramo trazida pelo `trazer` (D48a do ATRM-61, 11/12/2026): o plano da task nomeia a
 * ponta, o operador aprova a faixa com `--aprovado`, e o `trazer` grava no ramo a marca
 * `Conducao: T<k> tentativa <n> ponta alheia` com este trailer e o `Conducao-Marcador` da tentativa.
 * O que só vem da ponta (`ponta ^marcador`: as marcas da condução do outro ciclo, inclusive) deixa
 * de ser lido como histórico deste: cada leitor de marca descarta os shas de `shasAlheios`. O que a
 * ponta tem em comum com o ciclo (ancestral do marcador) segue lido.
 */
export const TRAILER_PONTA_ALHEIA = "Conducao-Ponta-Alheia";

/**
 * Os pares `{ ponta, marcador }` de uma saída do `git log` de `shasAlheios`: só subject de marca
 * `alheia` com os dois trailers de 40 hex.
 */
export function pontasAlheiasDoLog(bruto) {
  const out = [];
  for (const reg of String(bruto ?? "").split("\x1e")) {
    const [subject = "", ponta = "", marcador = ""] = reg.replace(/^\n+/, "").split("\x1f").map((s) => s.trim());
    if (RE.alheia.test(subject) && /^[0-9a-f]{40}$/.test(ponta) && /^[0-9a-f]{40}$/.test(marcador)) out.push({ ponta, marcador });
  }
  return out;
}

/**
 * Os commits que só vêm de ponta alheia trazida ao histórico de `ref` (`Set` de shas; vazio sem
 * ponta alheia). A marca `alheia` só conta na linha principal do ramo (`--first-parent`): é lá que
 * o `trazer` a grava, e uma marca forjada que viesse de dentro da própria ponta não esconde nada.
 * `rodar(args)` devolve a saída do git (por padrão, o `git` da condução em `repo`, que lança na falha).
 */
export function shasAlheios(repo, ref = "HEAD", rodar = (args) => git(repo, args)) {
  const bruto = rodar([
    "log",
    "--first-parent",
    "-F",
    `--grep=${TRAILER_PONTA_ALHEIA}: `,
    `--format=%s%x1f%(trailers:key=${TRAILER_PONTA_ALHEIA},valueonly)%x1f%(trailers:key=Conducao-Marcador,valueonly)%x1e`,
    ref,
  ]);
  const out = new Set();
  for (const { ponta, marcador } of pontasAlheiasDoLog(bruto))
    for (const c of String(rodar(["rev-list", ponta, `^${marcador}`])).split("\n")) if (c.trim()) out.add(c.trim());
  return out;
}

/**
 * As marcas do `satisfies` de uma task (`(fechamento-de-fase)`, `(conferencia-do-operador)`…, o
 * campo `marcas` do plano lido) trocadas entre duas versões dela: `{ de, para }` (ordenadas) quando
 * o conjunto mudou, senão null. Task que nasce ou some não é troca de marca (é outra mudança). A
 * reautorização compara as marcas antes e depois: marca trocada por re-plano muda o que a conferência
 * exige, e o sim que viu o plano antigo não a cobre (VEGA-39 T14; débito
 * `reautorizacao-da-conducao-nao-compara-as-marcas-do-satisfies`, T52 do L4).
 */
export function marcasDoSatisfiesTrocadas(a, b) {
  if (!a || !b) return null;
  const de = [...new Set(a.marcas ?? [])].sort();
  const para = [...new Set(b.marcas ?? [])].sort();
  return JSON.stringify(de) === JSON.stringify(para) ? null : { de, para };
}

/**
 * A filha cuja tentativa o git já decidiu, pela sessão que a marca grava (`Conducao-Sessao-Filha`:
 * conferida, rodada, carimbo), uma por sessão, a da última marca. A rede de arquivamento lê daqui,
 * e não só da entrada montada por quem conduz (hotfix conducao-filha-conferida-arquivada: a
 * condutora da F1 do ATRM-40 passou `filhas: []` e saiu da fase com as quatro operárias vivas).
 *
 * A marca `corrigida` (hotfix vega-sessao-da-marca) troca a sessão gravada da task pela da
 * operária real, na ordem do histórico: a condutora da F4 do NEXS-32 gravou a própria sessão na
 * conferência da T21, e o `arquivar` passou a mirar ela mesma. Correção cuja `de` não é a sessão
 * vigente daquela task não muda nada.
 */
export function decididasComSessaoDasMarcas(marcas) {
  const porSessao = new Map();
  for (const m of marcas) {
    if (m.tipo === "corrigida") {
      const atual = porSessao.get(m.de);
      if (!atual || atual.task !== m.task) continue;
      porSessao.delete(m.de);
      porSessao.delete(m.para);
      porSessao.set(m.para, { ...atual, sessao: m.para, corrigida: m.sha });
      continue;
    }
    if (m.tipo !== "conferida" && m.tipo !== "rodada" && m.tipo !== "carimbo") continue;
    const sessao = m.trailers?.["Conducao-Sessao-Filha"];
    const n = m.trailers?.["Conducao-Nonce"];
    if (!sessao || sessao === "-" || !n) continue;
    // Sessão com marca de antes da troca é da condutora de antes, mesmo conferida depois.
    const antesDaTroca = m.antesDaTroca || porSessao.get(sessao)?.antesDaTroca;
    porSessao.delete(sessao);
    porSessao.set(sessao, { sessao, task: m.task, tentativa: m.tentativa ?? null, nonce: n, marca: m.tipo, sha: m.sha, ponta: m.trailers?.["Conducao-Sha-Filha"] ?? null, ...(antesDaTroca ? { antesDaTroca: true } : {}) });
  }
  return [...porSessao.values()];
}

/** As tasks feitas em `marcas`: `Map task → marca conferida`, em que vale a última entre `conferida` e `desfeita`. */
export function activeConferred(marcas) {
  const out = new Map();
  for (const m of marcas) {
    if (m.tipo === "conferida") {
      out.delete(m.task);
      out.set(m.task, m);
    } else if (m.tipo === "desfeita") out.delete(m.task);
  }
  return out;
}

/**
 * As tasks que a junção recusou duas vezes seguidas pelo mesmo motivo e ainda sem a resposta do
 * operador (a falha `recusada` que as reabre): `[{ task, tentativa }]` (VEGA-38 T22).
 */
export function heldByRepeatedRefusal(marcas) {
  const last = new Map();
  const held = new Map();
  for (const m of marcas) {
    if (m.tipo === "devolvida") {
      if (last.get(m.task) === m.chave) held.set(m.task, m.tentativa);
      last.set(m.task, m.chave);
    } else if (m.tipo === "juntada") {
      last.delete(m.task);
      held.delete(m.task);
    } else if (m.tipo === "falhou" && m.trailers?.["Conducao-Falha-Recusada"] === "sim") held.delete(m.task);
  }
  return [...held].map(([task, tentativa]) => ({ task, tentativa, motivo: "juncao-repetida" }));
}

/** A autorização vigente: a última `autorizada` de `marcas` (de `lerMarcas`), ou `null`. No modo novo, a da fase. */
export function ultimaAutorizacao(marcas, fase = null) {
  const a = marcas.findLast((m) => m.tipo === "autorizada" && (fase === null || m.fase === fase));
  return a ? { tipo: "autorizada", sha: a.sha, fase: a.fase, plano: a.plano || null } : null;
}

/**
 * Em quantos níveis o ciclo roda, pelas marcas. A última `Conducao: ciclo niveis <n>` vale (marca
 * antiga, lida como sempre); sem ela, ciclo já autorizado roda em 2 (`legado`: conduzido em 2 antes
 * da escolha existir, e não muda de arranjo no meio); sem nada, 3 (`padrao`). Desde a D10c do L4
 * (p-2fe3674c014f0735, 23/11/2026) a condução é sempre em 3 níveis: nenhum verbo pergunta nem exige
 * a marca.
 */
export function niveisDasMarcas(marcas) {
  const m = marcas.findLast((x) => x.tipo === "niveis");
  if (m) return { niveis: m.niveis, origem: "marca", sha: m.sha };
  if (marcas.some((x) => x.tipo === "autorizada")) return { niveis: 2, origem: "legado", sha: null };
  return { niveis: 3, origem: "padrao", sha: null };
}
