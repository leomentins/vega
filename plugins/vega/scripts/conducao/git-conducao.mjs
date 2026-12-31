/**
 * git-conducao.mjs — os verbos de git da condução (VEGA-22 T10).
 *
 * A filha chega ao ciclo só por referência de tentativa, e só a maestra traz.
 * Todo verbo roda git na árvore da maestra (`--repo`), nunca na da filha; nada
 * de `reset`, `checkout --` ou `clean` sobre trabalho de filha — o que desfaz
 * trabalho trazido é `git revert`.
 *
 * Referências (§2.2#28: a do ciclo é irmã das de task, nunca prefixo delas):
 *   origin  refs/conducao/<ciclo>/T<k>/<n>        tentativa: nasce no marcador; a filha empurra por cima
 *   origin  refs/conducao/<ciclo>/copia           cópia do ramo do ciclo — só avança
 *   local   refs/conducao-local/<ciclo>/T<k>/<n>  o marcador que a maestra gravou: a única fonte do `trazer`
 *   local   refs/conducao-local/<ciclo>/copia     o último valor empurrado da cópia (o lease do próximo push)
 *   origin  refs/conducao-brief/<ciclo>/T<k>/<n>  brief da filha: commit filho do marcador (mesma árvore)
 *           cujo corpo é o brief inteiro do `task-brief.mjs --operaria` — o conteúdo chega à filha
 *           pelo git, e o prompt de nascimento é só a partida (`partidaDoBrief`). Irmã pelo mesmo
 *           motivo do aviso, e fora do ramo: o marcador e os leitores do estado não mudam
 *   origin  refs/conducao-aviso/<ciclo>/T<k>/<n>  aviso da filha: commit vazio cujo subject é a 1ª linha
 *           da resposta final; o seguinte é filho do anterior (P22 do ATRM-51). Irmã, nunca
 *           `…/T<k>/<n>/aviso`: uma referência não é arquivo e pasta ao mesmo tempo
 *   local   refs/conducao-local/<ciclo>/aviso/T<k>/<n>  o último aviso que a espera devolveu
 *   local   refs/conducao-local/<ciclo>/trazida/T<k>/<n>
 *           registro do que foi trazido (objeto de commit fora do ramo, com
 *           trailers): sustenta `conferir-carimbo`, `registrar-conferencia` e
 *           `reverter-trazido`, e impede o `proximo` de reabrir a task na
 *           janela entre trazer e conferir. Sai quando a conferência ou o
 *           revert é gravado.
 *
 * A referência do origin nunca é fonte: o `trazer` a busca só para conferir
 * que a faixa descende do marcador da referência local.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PRINCIPAL_PADRAO, codigoDoAdaptador, lerAdaptador, modoDoCiclo, nomeDoOperador, paginaDoProjeto, posseDoProjeto } from "./adaptador.mjs";
import { isNewMode, NEW_MODE_SUBJECT } from "./stop-scope.mjs";
import { publishBranchMark } from "./join.mjs";
import { linkEntry, removeLinkedTree } from "./linked-tree.mjs";
import { lineLocalRef, linePhase, lineRef, joinRef } from "./phase-line.mjs";
import { ErroGitPrazo, PRAZO_REDE_MS, ambienteDoRamo, git as rodar, tentarGit as tentar, verificacaoDoRamo } from "./git-exec.mjs";
import { ErroPlano, caminhoDoCanonico, casaAlgum, casaProtegido, lerPlanoCongelado, lerPlanoNoCommit, nameIsShown, namesNotShown, namesQuestionFields, publicaNaConducao } from "./ler-plano.mjs";
import { RE, TRAILER_DO_CICLO, TRAILER_PONTA_ALHEIA, TRAILER_SESSAO_DE, TRAILER_SESSAO_PARA, decididasComSessaoDasMarcas, lerMarcas, niveisDasMarcas, shasAlheios, trailers as lerTrailers, ultimaAutorizacao, activeConferred } from "./marcas.mjs";
import { sessaoDaArvore } from "../pergunta/chave-do-log.mjs";
import { createRequire } from "node:module";
import {
  CASOS,
  camposDoCarimbo,
  consertoDeMigrationDoCiclo,
  settingsMudaAParada,
  consentidoPorDecisaoDaTask,
  devolverAosMotivos,
  gravarConsentimento,
  gravarRegistrosDoTrazer,
  lerConsentimentos,
  leitorDoSim,
  linksDoDiffRaw,
  motivosComLinks,
  exigirPerguntaDoAutorizar,
  exigirRespostaDaMaestra,
  pecasDoConsentimento,
  registroDoConsentimento,
  PERGUNTA_ID_RE,
  TRAILER_DA_PERGUNTA,
  TRAILER_PERGUNTA_DA_PARADA,
  registrosDoTrazer,
  publicacaoAutorizada,
  chaveDaPublicacao,
  exigirPerguntaDaPublicacao,
  simDoCorpo,
} from "./consentimento.mjs";
import { perguntar as construirPergunta } from "./pergunta.mjs";
import { DEGRAUS_DA_ESCADA, consertoDeProtocolo, nomeDaOperaria } from "./regras.mjs";
import * as verbos from "./verbos.mjs";
import { saidasGeradas } from "../vega/declaracao.mjs";

/** Prazo do comando que regera uma saída gerada no `trazer` (HN-29 T23): `gen-types` e `next build` cabem. */
export const PRAZO_REGENERAR_MS = 900_000;

const { TASK_RE, SHA_PREFIXO_RE, exigir, perguntar, shaDoCherryPick } = verbos;

/** A regra de nascimento de operária dos guards (CommonJS), com a leitura do transcript pelo id da sessão. */
const sessaoOperaria = createRequire(import.meta.url)("../../hooks/lib/sessao-operaria.js");

// A política dos verbos mora em `verbos.mjs` (VEGA-29 T8); daqui saem só os
// nomes que o CLI e os testes já importavam deste módulo.
export { lerApproval, segmentosDosSteps, vereditoAprova } from "./verbos.mjs";

/**
 * O caminho do `contrato.md` da condução relativo à raiz do repositório que
 * contém este plugin (`skills/conduct/references/contrato.md` a partir da
 * raiz do plugin), ou null quando o plugin não mora num repositório git (plugin
 * instalado fora da fonte): aí o padrão da fábrica não se lê do HEAD e os três
 * casos perguntam (fail-closed, D-VEGA19-29).
 */
export function caminhoDoContrato() {
  const aqui = path.dirname(fileURLToPath(import.meta.url));
  const raiz = tentar(aqui, ["rev-parse", "--show-toplevel"]);
  if (raiz.status !== 0 || !raiz.saida) return null;
  const rel = path.relative(raiz.saida, path.resolve(aqui, "../../skills/conduct/references/contrato.md")).split(path.sep).join("/");
  return rel.startsWith("..") ? null : rel;
}

/** O TEXTO do `contrato.md` da condução no HEAD de `repo`, ou "" quando não se lê (o padrão da fábrica pergunta). */
export function contratoDoHead(repo, caminho = caminhoDoContrato()) {
  return contratoNoCommit(repo, "HEAD", caminho);
}

/** O TEXTO do `contrato.md` da condução no commit `rev`, ou "" quando não se lê. */
export function contratoNoCommit(repo, rev, caminho = caminhoDoContrato()) {
  if (!caminho) return "";
  let r = tentar(repo, ["show", `${rev}:${caminho}`]);
  // Ramo de ciclo aberto antes do nome novo da skill: o contrato ainda está no caminho antigo.
  // Só quando o novo não existe no commit; no depois, o antigo é ponteiro, sem o padrão da fábrica.
  if (r.status !== 0) r = tentar(repo, ["show", `${rev}:${caminho.replace("/skills/conduct/", "/skills/conducao/")}`]);
  return r.status === 0 ? r.saida : "";
}

function revOuNull(repo, ref) {
  const r = tentar(repo, ["rev-parse", "--verify", "-q", `${ref}^{commit}`]);
  return r.status === 0 && r.saida ? r.saida : null;
}

/** Os commits que só vêm de ponta alheia trazida ao HEAD (`marcas.shasAlheios`): marca deles não é deste ciclo. */
function alheiosDoHead(repo) {
  return shasAlheios(repo, "HEAD", (a) => rodar(repo, a));
}

/** `true` / `false` / `null` (objeto ausente — nunca lido como "não é ancestral"). */
function ancestral(repo, a, b) {
  const r = tentar(repo, ["merge-base", "--is-ancestor", a, b]);
  if (r.status === 0) return true;
  if (r.status === 1) return false;
  return null;
}

// ── nomes ────────────────────────────────────────────────────────────────────

const FASE_RE = /^F\d{1,2}$/;
const NONCE_RE = /^[0-9A-Za-z_-]{4,64}$/;

export const refs = {
  tentativa: (ciclo, task, n) => `refs/conducao/${ciclo}/${task}/${n}`,
  tentativaLocal: (ciclo, task, n) => `refs/conducao-local/${ciclo}/${task}/${n}`,
  copia: (ciclo) => `refs/conducao/${ciclo}/copia`,
  copiaLocal: (ciclo) => `refs/conducao-local/${ciclo}/copia`,
  trazida: (ciclo, task, n) => `refs/conducao-local/${ciclo}/trazida/${task}/${n}`,
  busca: (ciclo, task, n) => `refs/conducao-busca/${ciclo}/${task}/${n}`,
  brief: (ciclo, task, n) => `refs/conducao-brief/${ciclo}/${task}/${n}`,
  aviso: (ciclo, task, n) => `refs/conducao-aviso/${ciclo}/${task}/${n}`,
  avisoVisto: (ciclo, task, n) => `refs/conducao-local/${ciclo}/aviso/${task}/${n}`,
  buscaAviso: (ciclo, task, n) => `refs/conducao-busca/${ciclo}/aviso/${task}/${n}`,
  // O pedido de herdeira em 3 níveis: na árvore irmã do brief, que os guards de push já conhecem.
  pedido: (ciclo, nonce) => `refs/conducao-brief/${ciclo}/pedido/${nonce}`,
  buscaPedido: (ciclo, nonce) => `refs/conducao-busca/${ciclo}/pedido/${nonce}`,
  // O pedido atendido pela maestra: a sessão criada, para um PASSAR repetido não criar outra.
  atendido: (ciclo, nonce) => `refs/conducao-brief/${ciclo}/atendido/${nonce}`,
  buscaAtendido: (ciclo, nonce) => `refs/conducao-busca/${ciclo}/atendido/${nonce}`,
  // A reserva da maestra antes do create_session: um PASSAR repetido no meio vira pergunta, nunca outra condutora.
  reserva: (ciclo, nonce) => `refs/conducao-brief/${ciclo}/reserva/${nonce}`,
};

// ── varredura antes de subir a refs/conducao* (VEGA-38 T21) ──────────────────

/** As recusas do `trazer` que, no modo novo, são ponta que não descende da linha: voltam à filha. */
const OUTSIDE_THE_LINE = Object.freeze(["faixa-fora-do-marcador", "base-do-marcador-fora-do-ramo", "ponta-nao-descende-do-marcador", "faixa-com-merge"]);

/** A tentativa com achado já chegou ao origin por fora do gancho: a referência sai de lá no mesmo passo. */
function dropRefusedAttempt({ repo, base, ref, ponta, reason }) {
  // O lease poupa o reenvio já limpo feito entre a busca e a remoção.
  const dropped = tentar(repo, ["push", "--porcelain", `--force-with-lease=${ref}:${ponta}`, "origin", `:${ref}`], { rede: true });
  // O aviso da filha é filho da ponta dela: enquanto ele existir, o dado segue alcançável no origin.
  const notice = refs.aviso(base.ciclo, base.task, base.tentativa);
  const listed = tentar(repo, ["ls-remote", "origin", notice], { rede: true });
  const noticeGone = listed.status === 0 && (!String(listed.saida).trim() || tentar(repo, ["push", "--porcelain", "origin", `:${notice}`], { rede: true }).status === 0);
  tentar(repo, ["update-ref", "-d", refs.avisoVisto(base.ciclo, base.task, base.tentativa)]);
  const fate =
    dropped.status === 0
      ? "a referência foi apagada do origin"
      : `a referência NÃO se apagou (${String(dropped.erro).split("\n").at(-1)}): apagar ${ref} no origin à mão`;
  return {
    acao: "devolver-a-filha",
    ...base,
    motivo: "dado-na-tentativa",
    referenciaApagada: dropped.status === 0,
    avisoApagado: noticeGone,
    detalhe: `${reason}. O dado chegou ao origin por ${ref}; ${fate}${noticeGone ? "" : `; o aviso ${notice} NÃO se apagou: apagar no origin à mão`}. A filha refaz os commits sem o dado e envia de novo.`,
  };
}

// Os caminhos saem do lugar deste código na árvore: a raiz do projeto fica cinco pastas acima.
const HERE = path.dirname(fileURLToPath(import.meta.url));
const inTree = (relative) => path.relative(path.resolve(HERE, "../../../../.."), path.resolve(HERE, relative)).split(path.sep).join("/");
const SCANNER = inTree("range-scan.mjs");
const SCANNER_SOURCES = [SCANNER, inTree("../../../../scripts/phi-scan-staged.mjs"), inTree("../../../../scripts/lib/varredura-phi-segredo.mjs")];

/**
 * Varre os commits de `tips` antes de eles subirem (`range-scan.mjs`: dado de paciente e segredo,
 * commit por commit). O varredor é o da ponta de antes (`before`), para o que sobe não mudar quem o
 * varre; sem ele lá, o de `origin/main`; sem nenhum, o desta árvore. `have` são pontas que o origin
 * já tem, além das de `refs/remotes/origin`. Achado, commit ilegível ou varredor que não roda lança
 * `varredura-recusou`, com `caminho:linha` e o tipo, nunca o texto.
 */
export function scanBeforePush({ repo, tips, before = null, scannerFrom = before, have = [], onlyHave = false }) {
  const rev = [scannerFrom, "refs/remotes/origin/main"].find((r) => r && tentar(repo, ["cat-file", "-e", `${r}:${SCANNER}`]).status === 0);
  let dir = null;
  try {
    let script = fileURLToPath(new URL("./range-scan.mjs", import.meta.url));
    if (rev) {
      dir = mkdtempSync(path.join(tmpdir(), "conducao-varredor-"));
      for (const source of SCANNER_SOURCES) {
        mkdirSync(path.dirname(path.join(dir, source)), { recursive: true });
        writeFileSync(path.join(dir, source), rodar(repo, ["show", `${rev}:${source}`], { cru: true }));
      }
      script = path.join(dir, SCANNER);
    }
    process.stderr.write(`conducao: varredura antes do push com o range-scan ${rev ? `de ${rev.slice(0, 40)}` : "da árvore que roda o verbo"}\n`);
    const known = [before, ...have].filter(Boolean);
    const r = spawnSync(process.execPath, [script, "--repo", repo, ...tips.flatMap((t) => ["--tip", t]), ...known.flatMap((h) => ["--have", h]), ...(onlyHave ? ["--only-have"] : [])], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, env: ambienteDoRamo(repo) });
    if (r.status !== 0) {
      const found = String(r.stdout ?? "").trim().split("\n").filter(Boolean);
      const refusal = new ErroPlano(
        "varredura-recusou",
        r.status === 2
          ? `a varredura achou dado de paciente ou segredo, e nada subiu: ${found.slice(0, 20).join(" · ")}${found.length > 20 ? ` · e mais ${found.length - 20}` : ""} — tirar do histórico (refazer o commit), não apagar no seguinte`
          : `o range-scan não rodou (saída ${r.status ?? r.signal ?? "?"}), e nada subiu: ${String(r.stderr ?? r.error?.message ?? "").trim().split("\n").at(-1)}`,
      );
      // Só o achado apaga a referência que já chegou ao origin; varredor que não roda deixa tudo como está.
      refusal.found = r.status === 2;
      throw refusal;
    }
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
}

/** Onde a cópia desta árvore vive: a linha da fase, no modo novo; senão `copia`. */
function copyRefs(repo, ciclo) {
  const phase = isNewMode(repo, ciclo) ? linePhase(repo, ciclo) : null;
  if (phase) return { remote: lineRef(ciclo, phase), local: lineLocalRef(ciclo, phase) };
  // No modo novo, árvore sem fase não cai calada na cópia antiga.
  if (isNewMode(repo, ciclo)) throw new ErroPlano("linha-sem-fase", "esta árvore ainda não é a linha de fase nenhuma: rodar o proximo --fase F<n> nela antes de subir a cópia");
  return { remote: refs.copia(ciclo), local: refs.copiaLocal(ciclo) };
}

/** Modo novo, árvore sem fase com o ramo do ciclo aberto: é a da maestra. */
function holdsCycleBranch(repo, ciclo) {
  if (!isNewMode(repo, ciclo) || linePhase(repo, ciclo)) return false;
  return tentar(repo, ["symbolic-ref", "--short", "-q", "HEAD"]).saida === `ciclo-${ciclo}`;
}

export const copyRemoteRef = (repo, ciclo) => copyRefs(repo, ciclo).remote;

/** A autorização vigente desta árvore: no modo novo, a última da fase dela. */
function currentAuthorization(repo, ciclo, marks = lerMarcas(repo, "HEAD", ciclo)) {
  return ultimaAutorizacao(marks, isNewMode(repo, ciclo) ? linePhase(repo, ciclo) : null);
}

// ── commits vazios da condução ───────────────────────────────────────────────

/**
 * Commit vazio no ramo do ciclo: subject, corpo livre (o "sim" do operador, quando
 * houver) e trailers no último parágrafo — `%(trailers)` do `lerMarcas` só
 * acha trailer no parágrafo final.
 */
function commitVazio(repo, ciclo, subject, { corpo, trailers = {} } = {}) {
  exigirPosse({ repo, ciclo });
  const args = ["commit", "-q", "--allow-empty", "-m", subject];
  if (corpo && corpo.trim()) args.push("-m", corpo.trim());
  const linhas = Object.entries({ ...trailers, ...trailerDoCiclo(repo, ciclo) }).map(([k, v]) => `${k}: ${v}`);
  if (linhas.length) args.push("-m", linhas.join("\n"));
  rodar(repo, args);
  return rodar(repo, ["rev-parse", "HEAD"]);
}

/** A marca lida pelo subject (`git log --grep`) é de outro ciclo: o bloco de trailers (ou o corpo) diz outro `Conducao-Ciclo-Id`. */
export function deOutroCiclo(bloco, ciclo) {
  if (!ciclo) return false;
  const m = new RegExp(`^${TRAILER_DO_CICLO}:\\s*(\\S+)\\s*$`, "m").exec(String(bloco ?? ""));
  return m !== null && m[1] !== ciclo;
}

/**
 * O trailer de ciclo da marca (`Conducao-Ciclo-Id`), só no ciclo sem ramo: as marcas dele moram no
 * principal, ao lado das de outros ciclos, e cada leitura descarta as alheias. Fora do modo, nada.
 */
export function trailerDoCiclo(repo, ciclo) {
  return ciclo && modoDoCiclo(repo, ciclo).semRamo ? { [TRAILER_DO_CICLO]: ciclo } : {};
}

// ── cerca do par da posse (VEGA-37 T15, D-VEGA37-17) ─────────────────────────

/** O leitor da posse que a cerca usa; teste o troca por `trocarLeitorDaPosse`, nunca outro módulo. */
const posseNoRamo = (repo, ciclo = null) => posseDoProjeto(repo, { ciclo, rodar: (cmd, args, opcoes) => spawnSync(cmd, args, { ...opcoes, env: ambienteDoRamo(repo) }) });
let leitorDaPosse = posseNoRamo;

/** A posse como a cerca a lê (o leitor da declaração, ou o do teste): a ordem da troca decide por ela (VEGA-37 T16). */
export function lerPosseDaCerca(repo, ciclo = null) {
  return leitorDaPosse(repo, ciclo);
}

/** Troca o leitor da posse (teste) e devolve o anterior; `null` volta ao da declaração. */
export function trocarLeitorDaPosse(ler) {
  const antes = leitorDaPosse;
  leitorDaPosse = ler ?? posseNoRamo;
  return antes;
}

/** Esta árvore é a linha de uma condutora, no modo novo? Leitura que falha ⇒ não: vale a cerca da posse. */
export function isConductorLine(repo, ciclo) {
  try {
    return Boolean(repo && linePhase(repo, ciclo) && isNewMode(repo, ciclo));
  } catch {
    return false;
  }
}

/** O `isNewMode` sobre um commit que não é o HEAD (a maestra decide pelo ramo do ciclo, sem tê-lo aberto). */
export function isNewModeAt(repo, ciclo, ref) {
  const out = rodar(repo, ["log", "--fixed-strings", `--grep=${NEW_MODE_SUBJECT}`, "--format=%s%x1f%(trailers:key=Conducao-Ciclo-Id,valueonly,separator=%x2C)%x1e", ref]);
  return out.split("\x1e").some((record) => {
    const [subject, id = ""] = record.replace(/^\n/, "").split("\x1f");
    return subject === NEW_MODE_SUBJECT && (!id.trim() || id.trim() === ciclo);
  });
}

/** As recusas da cerca: a escrita não acontece, e o verbo sai ≠ 0 com o motivo no stderr. */
export const RECUSAS_DA_POSSE = Object.freeze(["posse-alheia", "posse-ilegivel", "posse-sem-epoca", "epoca-velha"]);

function epocaValida(v) {
  return Number.isSafeInteger(v) && v >= 1;
}

/**
 * A cerca do motor (D-VEGA37-17): todo verbo que grava marca no ramo ou empurra
 * a cópia lê a posse antes e recusa quando o par (`lock_id`, época) desta
 * sessão difere do par da posse — por igualdade, nunca por "menor", porque a
 * posse nova nascida por `reservar` recomeça em 1. O par da sessão é o que a
 * árvore gravou ao tomar a posse (o leitor já conferiu o `lock_id` dela contra
 * o do banco, e devolve a época gravada em `epoca_gravada`; sem a chave, a
 * época gravada é 1, como no leitor); `sessao` o dá explícito.
 *
 * Fail-closed: posse de outra árvore, leitura que falha (banco fora), dona sem
 * `lock_id` ou sem época, e par divergente lançam `ErroPlano` (exit ≠ 0, o
 * motivo no stderr). Passam: `sem-posse` (o ciclo não tem posse, D-VEGA26-18) e
 * projeto que não declara leitor (`null`), com o pulo na saída.
 */
export function exigirPosse({ repo, ciclo, posse = undefined, sessao = null }) {
  // Modo novo (VEGA-38 T23): a condutora grava na própria linha, de HEAD solto, e não pede posse.
  if (isConductorLine(repo, ciclo)) {
    if (tentar(repo, ["symbolic-ref", "-q", "HEAD"]).status === 0)
      throw new ErroPlano("linha-no-ramo", `a linha de ${ciclo} tem um ramo aberto: no modo novo o ramo é da maestra, e a condutora grava só de HEAD solto`);
    return { estado: "linha", pulo: "linha-da-fase" };
  }
  if (posse === undefined) posse = leitorDaPosse(repo, ciclo);
  if (posse === null) return { estado: null, pulo: "projeto-sem-leitor-de-posse" };
  if (posse.estado === "sem-posse") return { estado: "sem-posse" };
  if (posse.estado === "outra")
    throw new ErroPlano("posse-alheia", `esta árvore não é a dona da posse de ${ciclo} (${posse.motivo ?? "outra árvore"}) — a condução só grava da dona`);
  if (posse.estado !== "dona")
    throw new ErroPlano("posse-ilegivel", `a posse de ${ciclo} não se leu (${posse.motivo ?? posse.estado ?? "sem estado"}) — sem ela nada se grava`);
  if (typeof posse.lock_id !== "string" || !posse.lock_id || !epocaValida(posse.epoca))
    throw new ErroPlano("posse-sem-epoca", `a posse de ${ciclo} voltou sem o par (lock_id ${JSON.stringify(posse.lock_id ?? null)}, época ${JSON.stringify(posse.epoca ?? null)}) — sem ele a cerca não confere, e nada se grava`);
  const daSessao = sessao ?? { lock_id: posse.lock_id, epoca: Object.hasOwn(posse, "epoca_gravada") ? posse.epoca_gravada : 1 };
  if (daSessao.lock_id !== posse.lock_id || daSessao.epoca !== posse.epoca)
    throw new ErroPlano(
      "epoca-velha",
      `o par desta sessão (lock_id ${String(daSessao.lock_id).slice(0, 8)}, época ${daSessao.epoca}) difere do da posse de ${ciclo} (lock_id ${posse.lock_id.slice(0, 8)}, época ${posse.epoca}) — a posse passou: esta sessão não grava mais`,
    );
  return { estado: "dona", lock_id: posse.lock_id, epoca: posse.epoca };
}

/** Pausa síncrona de `ms` (o laço do trazer é síncrono). */
function esperarSincrono(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * `exigirPosse` com o conserto da `posse-alheia` transitória (D-VEGA42-2; débito
 * `conducao-trazer-posse-alheia-transitoria`): a leitura que dizia "outra árvore" e que, lida de novo, diz que
 * esta árvore é a dona era a corrida da troca de posse, não posse alheia. Relê dentro do teto da fase
 * (`consertos`, a conta por espécie; sem ela, recusa como antes) e só devolve a posse quando a releitura passa.
 * Qualquer outra recusa, e a `posse-alheia` que persiste, sobe igual: o teto estourado pergunta como hoje.
 * Devolve `{ ...posse, consertos: <n> }`, com `n` as releituras que fizeram falta.
 */
export function exigirPosseComConserto({ repo, ciclo, consertos = null, sessao = null }) {
  const antes = Number((consertos instanceof Map ? consertos.get("posse-alheia") : consertos?.["posse-alheia"]) ?? 0);
  let n = 0;
  for (;;) {
    const inicio = Date.now();
    try {
      return { ...exigirPosse({ repo, ciclo, sessao }), consertos: n };
    } catch (e) {
      if (!(e instanceof ErroPlano) || e.codigo !== "posse-alheia") throw e;
      if (!consertoDeProtocolo({ especie: "posse-alheia", contas: consertos == null ? null : { "posse-alheia": antes + n } }).conserta) throw e;
      n += 1;
      // Espera a duração da leitura que acabou de falhar (VEGA-42 T27, achado alto 5): a corrida da troca de posse
      // fecha no tempo de uma leitura, e reler de imediato lia a mesma troca. Sem número redondo: a espera é a medida.
      esperarSincrono(Math.max(1, Date.now() - inicio));
    }
  }
}

// ── estado "em passagem" (VEGA-37 T15) ───────────────────────────────────────

/**
 * A passagem aberta: a última marca `passagem` de `marcas` (de `lerMarcas`)
 * sem `confirmada` nem `desistida` depois dela, ou `null`. A que uma troca de
 * comando alcançou (`passadaPelaTroca`, marcas.mjs) está fechada: quem assumiu é a herdeira.
 * Em passagem, `abrir` e a publicação recusam (`exigirForaDaPassagem`).
 */
export function passagemAberta(marcas) {
  const ultima = marcas.findLast((m) => m.tipo === "passagem" || m.tipo === "confirmada" || m.tipo === "desistida");
  return ultima?.tipo === "passagem" && !ultima.passadaPelaTroca ? ultima : null;
}

function exigirForaDaPassagem(repo, oQue, ciclo = null) {
  const p = passagemAberta(lerMarcas(repo, "HEAD", ciclo));
  exigir(
    !p,
    "em-passagem",
    `a condução está em passagem desde ${p?.sha.slice(0, 8)} (${p?.fase}, nota ${p?.nota ?? "?"}): ${oQue} recusa até a herdeira confirmar ou a anterior desistir (desistir-da-passagem)`,
  );
}

// old-mode:start
/** Alvo da nota de passagem em tokens (4 caracteres por token): o 1–2 mil de D-VEGA37-10 contra a medição da T4. */
export const ALVO_NOTA_TOKENS = 2000;
export const CARACTERES_POR_TOKEN = 4;
/** As seções do molde, na ordem: objetivo e próximo passo nas pontas (`references/nota-de-passagem.md`). */
export const SECOES_DA_NOTA = Object.freeze(["Objetivo", "Estado", "Decisões da fase", "Tentado e descartado", "Ponteiros", "Próximo passo"]);

/** Recusa (`nota-fora-do-molde`) o corpo sem as seções `## ` do molde, na ordem, sem outra de nível 2 nem frontmatter. */
export function conferirMoldeDaNota(corpo) {
  exigir(typeof corpo === "string" && corpo.trim(), "nota-vazia", "a nota de passagem veio vazia");
  exigir(!/^---\s*$/m.test(corpo.split("\n")[0] ?? ""), "nota-fora-do-molde", "o corpo da nota não traz frontmatter: o passar o escreve (época, lock_id, ponta)");
  const achadas = [...corpo.matchAll(/^## (.+?)\s*$/gm)].map((m) => m[1]);
  exigir(
    JSON.stringify(achadas) === JSON.stringify(SECOES_DA_NOTA),
    "nota-fora-do-molde",
    `as seções da nota são ${JSON.stringify(achadas)}; o molde pede ${JSON.stringify(SECOES_DA_NOTA)}, nessa ordem`,
  );
  const tokens = Math.ceil(corpo.length / CARACTERES_POR_TOKEN);
  exigir(tokens <= ALVO_NOTA_TOKENS, "nota-acima-do-alvo", `a nota tem ~${tokens} tokens (${CARACTERES_POR_TOKEN} caracteres por token); o alvo é até ${ALVO_NOTA_TOKENS} — ponteiro no lugar do conteúdo`);
  return tokens;
}

/** O `id:` do frontmatter do canonico no HEAD, ou `null`. */
function idDoCanonico(repo, caminho) {
  const r = tentar(repo, ["show", `HEAD:${caminho}`]);
  const texto = r.status === 0 ? r.saida : "";
  const fm = /^---\n([\s\S]*?)\n---/.exec(texto);
  const m = fm && /^id:\s*(\S+)\s*$/m.exec(fm[1]);
  return m ? m[1] : null;
}

/**
 * `passar F<n> --nota <arquivo>`: grava a nota de passagem e põe a condutora em
 * passagem (VEGA-37 T15). Só em fronteira limpa — nenhuma tentativa em voo,
 * nenhuma trazida sem conferência, nenhuma filha viva (`vivas`, da entrada do
 * chamador): a régua com operária viva primeiro fecha as abertas. Lê a posse
 * pela cerca e grava o par dela na cabeça da nota, em
 * `<pasta do canonico>/notes/passagem-<fase>-<k>.md`, junto com a ponta do
 * ramo; a nota e a marca `Conducao: F<n> em passagem` saem num commit só, e a
 * cópia sobe. A posse NÃO muda aqui: muda uma vez, no `passar-posse` da herdeira.
 */
export function passar({ repo, ciclo, fase, corpo, emVoo = [], trazidas = [], vivas = [], posse = undefined }) {
  exigir(FASE_RE.test(fase ?? ""), "uso", `passar exige a fase F<n>, veio ${JSON.stringify(fase ?? null)}`);
  exigirForaDaPassagem(repo, "uma passagem nova", ciclo);
  const sujas = [
    ...emVoo.map((r) => `${r.task}/${r.tentativa} em voo`),
    ...trazidas.map((r) => `${r.task}/${r.tentativa} trazida sem conferência`),
    ...vivas.map((s) => `filha ${s} viva`),
  ];
  exigir(!sujas.length, "fronteira-suja", `passar só em fronteira limpa: ${sujas.join(", ")} — feche as abertas (traga e confira, ou registre a falha) e passe depois`);
  const tokens = conferirMoldeDaNota(corpo);
  exigir(tentar(repo, ["diff", "--cached", "--quiet"]).status === 0, "indice-sujo", "há mudança no índice: o commit da passagem leva só a nota");
  const par = exigirPosse({ repo, ciclo, posse });
  const ponta = rodar(repo, ["rev-parse", "HEAD"]);
  const canonico = caminhoDoCanonico(repo, "HEAD", ciclo);
  const pasta = path.posix.join(path.posix.dirname(canonico), "notes");
  const existentes = linhas(tentar(repo, ["ls-tree", "--name-only", "HEAD", `${pasta}/`]).saida);
  const re = new RegExp(`^passagem-${fase}-(\\d+)\\.md$`);
  const k = 1 + Math.max(0, ...existentes.map((p) => Number(re.exec(path.posix.basename(p))?.[1] ?? 0)));
  const nome = `passagem-${fase}-${k}`;
  const relativo = `${pasta}/${nome}.md`;
  const id = idDoCanonico(repo, canonico);
  const epoca = par.estado === "dona" ? String(par.epoca) : par.estado ?? "sem-leitor";
  const cabeca = [
    "---",
    ...(id ? [`id: ${id.split("/")[0]}/${ciclo}/notes/${nome}`] : []),
    "type: ciclo-nota",
    `cycle: ${ciclo}`,
    `phase: ${fase}`,
    `epoca: ${epoca}`,
    `lock_id: ${par.lock_id ?? "nenhum"}`,
    `ponta: ${ponta}`,
    `opened: ${new Date().toISOString().slice(0, 10)}`,
    "---",
    "",
    `# Passagem de ${fase} — ${ciclo}, época ${epoca}`,
    "",
    "",
  ].join("\n");
  const absoluto = path.join(repo, relativo);
  mkdirSync(path.dirname(absoluto), { recursive: true });
  writeFileSync(absoluto, `${cabeca}${corpo.replace(/\n*$/, "\n")}`);
  rodar(repo, ["add", "--", relativo]);
  // O ramo vai na marca (VEGA-37 T16): a anterior o desanexa depois, e a ordem da troca o lê dela.
  const ramo = tentar(repo, ["symbolic-ref", "--short", "-q", "HEAD"]).saida || null;
  const trailers = {
    "Conducao-Passagem": fase,
    "Conducao-Nota": relativo,
    "Conducao-Epoca": epoca,
    "Conducao-Ponta": ponta,
    ...(par.lock_id ? { "Conducao-Lock": par.lock_id } : {}),
    ...(ramo ? { "Conducao-Ramo": ramo } : {}),
    ...trailerDoCiclo(repo, ciclo),
  };
  rodar(repo, ["commit", "-q", "-m", `Conducao: ${fase} em passagem`, "-m", Object.entries(trailers).map(([c, v]) => `${c}: ${v}`).join("\n")]);
  const sha = rodar(repo, ["rev-parse", "HEAD"]);
  return comCopia(repo, ciclo, {
    acao: "em-passagem",
    ciclo,
    fase,
    sha,
    nota: relativo,
    tokens,
    epoca: par.estado === "dona" ? par.epoca : null,
    lock_id: par.lock_id ?? null,
    ponta,
    ...(par.pulo ? { pulos: [{ passo: "posse", motivo: par.pulo }] } : {}),
  });
}

/**
 * `desistir-da-passagem F<n> --motivo <texto>`: a anterior sai de "em passagem"
 * e segue dona (a posse nunca saiu dela; a cerca recusa se saiu). Marca
 * `Conducao: F<n> passagem desistida` com o sha da passagem desistida.
 */
export function desistirDaPassagem({ repo, ciclo, fase, motivo = null }) {
  exigir(FASE_RE.test(fase ?? ""), "uso", `desistir-da-passagem exige a fase F<n>, veio ${JSON.stringify(fase ?? null)}`);
  const p = passagemAberta(lerMarcas(repo, "HEAD", ciclo));
  exigir(p, "sem-passagem", "não há passagem aberta para desistir");
  exigir(p.fase === fase, "fase-da-passagem", `a passagem aberta é de ${p.fase}, não de ${fase}`);
  const sha = commitVazio(repo, ciclo, `Conducao: ${fase} passagem desistida`, { corpo: motivo, trailers: { "Conducao-Passagem": fase, "Conducao-Desistida": p.sha } });
  return comCopia(repo, ciclo, { acao: "passagem-desistida", ciclo, fase, sha, passagem: p.sha });
}

/**
 * `confirmar-passagem` (VEGA-37 T16): a herdeira, já dona com a época nova,
 * fecha a passagem aberta com `Conducao: F<n> passagem confirmada` — o sha da
 * passagem em `Conducao-Confirma`, a época da posse em `Conducao-Epoca` e,
 * com a árvore da anterior suja, o caminho dela em `Conducao-Arvore-Suja`
 * (o desmonte não acontece; o operador decide). A marca passa pela cerca da
 * posse, como toda marca; a cópia sobe.
 */
export function confirmarPassagem({ repo, ciclo, passagem, epoca, arvoreSuja = null }) {
  const p = passagemAberta(lerMarcas(repo, "HEAD", ciclo));
  exigir(p, "sem-passagem", "não há passagem aberta para confirmar");
  exigir(p.sha === passagem, "passagem-trocada", `a passagem aberta é ${p.sha.slice(0, 8)}, não ${String(passagem ?? "").slice(0, 8)}`);
  exigir(Number.isSafeInteger(epoca) && epoca > Number(p.epoca), "epoca-parada", `a época da posse (${epoca}) não subiu da época da nota (${p.epoca}): sem o passar-posse a herdeira não confirma`);
  const trailers = { "Conducao-Passagem": p.fase, "Conducao-Confirma": p.sha, "Conducao-Epoca": String(epoca), ...(arvoreSuja ? { "Conducao-Arvore-Suja": arvoreSuja } : {}) };
  const sha = commitVazio(repo, ciclo, `Conducao: ${p.fase} passagem confirmada`, { trailers });
  return comCopia(repo, ciclo, { acao: "passagem-confirmada", ciclo, fase: p.fase, sha, passagem: p.sha, epoca, ...(arvoreSuja ? { arvoreSuja, avisar: "operador" } : {}) });
}
// old-mode:end

// ── cópia do ciclo ───────────────────────────────────────────────────────────

/**
 * Empurra o HEAD para `refs/conducao/<ciclo>/copia`. Só avança: o HEAD tem de
 * descender do último valor empurrado (o espelho local), e o push leva
 * `--force-with-lease` com esse valor — ou vazio, no primeiro, e aí falha se
 * a referência já existe no origin.
 */
export function empurrarCopia({ repo, ciclo }) {
  exigirPosse({ repo, ciclo });
  // Modo novo, na árvore da maestra: a marca sobe na ponta juntada, que é o que as linhas leem.
  if (holdsCycleBranch(repo, ciclo)) return publishBranchMark({ repo, ciclo });
  const copia = empurrarSoACopia({ repo, ciclo });
  // Ciclo sem ramo (`semRamo`): depois da cópia, a marca vai ao principal do origin. A recusa do
  // principal não desfaz nem barra a cópia: sai em `principal` (com `levado: false`) e no aviso ao
  // operador; o próximo verbo tenta de novo. A mescla com o origin muda o HEAD: a cópia o segue.
  const modo = modoDoCiclo(repo, ciclo);
  if (!modo.semRamo) return copia;
  let principal;
  try {
    principal = levarAoPrincipal({ repo, ciclo, principal: modo.principal, ramoLocal: modo.ramo });
  } catch (e) {
    // A mescla presa (MERGE_HEAD) não vira aviso: o próximo commit de marca a fecharia calado.
    if (!(e instanceof ErroPlano) || e.codigo === "principal-mescla-presa") throw e;
    principal = { levado: false, porque: e.codigo, detalhe: e.message };
  }
  const depois = principal.mesclado ? empurrarSoACopia({ repo, ciclo }) : copia;
  return { ...depois, principal };
}

/** A linha ao operador quando o principal não subiu por motivo que pede olho (a trazida por conferir é o esperado). */
export function avisoDoPrincipal(principal) {
  if (!principal || principal.levado || principal.porque === "trazida-sem-conferencia") return null;
  return `o principal não subiu ao origin (${principal.porque}${principal.ramo ? `: árvore em ${principal.ramo}` : ""})${principal.detalhe ? ` — ${principal.detalhe}` : ""}; o que foi gravado fica, e o próximo verbo tenta de novo (ou empurrar-copia)`;
}

function empurrarSoACopia({ repo, ciclo }) {
  const head = rodar(repo, ["rev-parse", "HEAD"]);
  const { remote: ref, local } = copyRefs(repo, ciclo);
  const anterior = revOuNull(repo, local);
  if (anterior === head) return { copia: head, anterior, empurrada: false };
  if (anterior) {
    const anc = ancestral(repo, anterior, head);
    exigir(anc === true, "copia-nao-avanca", `HEAD ${head} não descende da cópia ${anterior} — a cópia só avança`);
  }
  scanBeforePush({ repo, tips: [head], before: anterior });
  const push = tentar(repo, ["push", "--porcelain", `--force-with-lease=${ref}:${anterior ?? ""}`, "origin", `${head}:${ref}`], { rede: true });
  if (push.status !== 0) {
    // C18b do VEGA-28: o `pre-push-proposta-guard` barra o push da cópia quando o
    // ramo já está no origin sem proposta. A ordem que funciona é push do ramo →
    // `gh pr create --draft` → `empurrar-copia`; a recusa diz esse passo.
    if (/\[proposta-guard\]/.test(push.erro)) {
      const ramo = tentar(repo, ["symbolic-ref", "--short", "-q", "HEAD"]).saida || "<ramo do ciclo>";
      throw new ErroPlano(
        "copia-sem-proposta",
        `o proposta-guard recusou o push da cópia: ${ramo} está no origin sem proposta aberta. Abra a proposta como rascunho (gh pr create --draft --fill --head ${ramo}) e rode empurrar-copia de novo — o que já foi gravado no ramo fica; só a cópia não subiu.`,
      );
    }
    throw new ErroPlano(
      "copia-push-falhou",
      `push da cópia ${ref} falhou: ${push.erro.split("\n").slice(-3).join(" | ")} — o que já foi gravado no ramo (HEAD ${head.slice(0, 8)}) fica; conserte e rode só empurrar-copia, sem repetir o verbo que gravou`,
    );
  }
  rodar(repo, ["update-ref", local, head, ...(anterior ? [anterior] : [])]);
  return { copia: head, anterior, empurrada: true };
}

/**
 * Ciclo sem ramo (`semRamo` da declaração; hotfix vega-conducao-sem-ramo): leva o HEAD ao
 * `principal` do origin, sem força (`push origin HEAD:<principal>`). Só da árvore que tem o ramo
 * local da condução aberto (`ramoLocal`, `conducao/<id>`; hotfix vega-sem-ramo-principal-preso: o
 * principal fica no clone principal, e nada aqui o abre nem o move); fora dela, ou com HEAD
 * destacado na passagem, não leva — a herdeira leva no próximo verbo — e só sem trazida por conferir
 * (a tentativa chega ao principal depois da conferência; quem empurra no meio já está lá).
 * Origin à frente ⇒ busca e mescla (nunca rebase: as marcas e as tentativas apontam os shas)
 * e tenta mais uma vez; mescla com conflito aborta e sai `principal-diverge`.
 */
/**
 * O remédio da árvore do modo antigo (no próprio principal) com as marcas dela: o ramo local nasce
 * deste HEAD, ou, já existindo (a maestra o cria na ponta do origin), traz este HEAD por mescla.
 */
function remedioDoPrincipal(repo, ramoLocal, principal) {
  const aqui = revOuNull(repo, "HEAD")?.slice(0, 12) ?? "HEAD";
  const passos = revOuNull(repo, `refs/heads/${ramoLocal}`)
    ? `git switch ${ramoLocal} e git merge --no-edit ${aqui} (traz as marcas gravadas no ${principal} daqui; conflito ⇒ o operador decide)`
    : `git switch --no-track -c ${ramoLocal} (nasce deste HEAD, com as marcas daqui)`;
  return `a condução sem ramo roda no ramo local ${ramoLocal}, não no ${principal}: ${passos}, depois empurrar-copia`;
}

export function levarAoPrincipal({ repo, ciclo, principal, ramoLocal = modoDoCiclo(repo, ciclo).ramo }) {
  const ramo = tentar(repo, ["symbolic-ref", "--short", "-q", "HEAD"]).saida;
  if (!ramoLocal || ramo !== ramoLocal)
    return ramo && ramo === principal
      ? // Árvore do modo antigo (0.1.15), no próprio principal: a marca não sobe daqui, e o aviso diz o remédio.
        { levado: false, porque: "arvore-no-principal", ramo, detalhe: remedioDoPrincipal(repo, ramoLocal, principal) }
      : { levado: false, porque: "fora-do-ramo-da-conducao", ramo: ramo || null };
  const pendentes = lerTrazidas(repo, ciclo);
  if (pendentes.length) return { levado: false, porque: "trazida-sem-conferencia", tasks: pendentes.map((r) => r.task) };
  const empurrar = (sha) => tentar(repo, ["push", "--porcelain", "origin", `${sha}:refs/heads/${principal}`], { rede: true });
  let sha = rodar(repo, ["rev-parse", "HEAD"]);
  let push = empurrar(sha);
  let mesclado = null;
  if (push.status !== 0) {
    const rastreio = `refs/remotes/origin/${principal}`;
    const f = tentar(repo, ["fetch", "--no-tags", "--quiet", "origin", `+refs/heads/${principal}:${rastreio}`], { rede: true });
    exigir(f.status === 0, "principal-push-recusado", `push de ${principal} recusado (${push.erro.split("\n").at(-1)}) e o fetch dele falhou: ${f.erro.split("\n").at(-1)} — nada foi forçado; rode empurrar-copia de novo`);
    const doOrigin = revOuNull(repo, rastreio);
    if (doOrigin && ancestral(repo, doOrigin, sha) !== true) {
      const m = tentar(repo, ["merge", "--no-edit", "--quiet", doOrigin]);
      if (m.status !== 0) {
        const ab = tentar(repo, ["merge", "--abort"]);
        // Abort que não limpou deixa MERGE_HEAD: o próximo commit de marca fecharia a mescla calado.
        if (revOuNull(repo, "MERGE_HEAD"))
          throw new ErroPlano("principal-mescla-presa", `a mescla do ${principal} do origin falhou e o abort não a desfez (${(ab.erro || "sem saída").split("\n").at(-1)}): MERGE_HEAD segue na árvore ${repo}. Ao operador: resolver à mão antes de qualquer verbo`);
        throw new ErroPlano(
          "principal-diverge",
          `o ${principal} do origin andou (${doOrigin.slice(0, 8)}) e não se mescla limpo no HEAD ${sha.slice(0, 8)}: ${m.erro.split("\n").slice(-2).join(" | ")} — a mescla foi abortada e nada foi empurrado; o que já foi gravado fica. Ao operador: mesclar à mão e rodar empurrar-copia`,
        );
      }
      mesclado = doOrigin;
      sha = rodar(repo, ["rev-parse", "HEAD"]);
    }
    push = empurrar(sha);
    exigir(push.status === 0, "principal-push-recusado", `push de ${principal} recusado: ${push.erro.split("\n").slice(-3).join(" | ")} — nada foi forçado; o que já foi gravado fica; rode empurrar-copia de novo`);
  }
  // O rastreio que não se atualiza não desfaz o push: sai declarado (o fechamento compararia com o velho).
  const rastreio = tentar(repo, ["update-ref", `refs/remotes/origin/${principal}`, sha]);
  return { levado: true, ramo: principal, sha, ...(mesclado ? { mesclado } : {}), ...(rastreio.status !== 0 ? { rastreio: false } : {}) };
}

/** O trailer que o verbo `juntar-main` grava no merge; o re-plano (`regras.mjs`) o lê para não contar a junção como re-plano. */
export const TRAILER_JUNTA_MAIN = "Conducao-Junta-Main";

/**
 * Junção com a main como passo da condução (VEGA-42 T13, AC-VEGA42-4): traz a `origin/main` ao ramo
 * do ciclo quando ela anda à frente, sem re-plano de task, e registra a trazida. O rerere liga SÓ
 * aqui (`git -c rerere.enabled=true`): antes, grava `rerere.enabled false` no config comum
 * (idempotente), porque o `rr-cache` que o primeiro conflito cria liga o rerere em toda árvore
 * (`git help config`). A resolução que o rerere reaplica é commitada pelo verbo e passa pela
 * conferência do `trazer` como qualquer merge de main (`mergesDoMainNoCiclo`).
 *
 * Conflito que o rerere não resolve: aborta (nada fica na árvore) e sai `juntar-main-conflito`.
 * `manual`: o operador mesclou à mão e autorizou (`autorizacao` = o texto dele); o verbo confere
 * que o HEAD é o merge da main e REGISTRA a trazida (débito
 * `harness-conducao-sem-verbo-para-merge-manual-autorizado`), sem tocar no git.
 */
export function juntarMain({ repo, ciclo, manual = false, autorizacao = null }) {
  const ramo = tentar(repo, ["symbolic-ref", "--short", "-q", "HEAD"]).saida;
  exigir(!!ramo, "ramo-destacado", "HEAD destacado: o juntar-main roda na árvore do ciclo, no ramo dele");
  exigir(!revOuNull(repo, "MERGE_HEAD"), "mescla-em-curso", `há uma mescla em curso em ${repo}: conclua ou aborte antes do juntar-main`);
  const desligar = tentar(repo, ["config", "--get", "rerere.enabled"]);
  if (desligar.saida !== "false") rodar(repo, ["config", "rerere.enabled", "false"]);
  const main = buscarMain(repo, ciclo);
  exigir(main.sha, "main-nao-buscado", `a main não foi buscada (${main.erro}) — nada foi mesclado; rode o juntar-main de novo com o origin ao alcance`);
  const head = rodar(repo, ["rev-parse", "HEAD"]);
  if (manual) {
    exigir(typeof autorizacao === "string" && autorizacao.trim(), "juntar-main-sem-autorizacao", "o merge manual se registra com --sim <o texto da autorização do operador>");
    const pais = rodar(repo, ["rev-list", "--parents", "-n", "1", head]).split(" ").slice(1);
    exigir(pais.length > 1 && pais.slice(1).every((p) => ancestral(repo, p, main.sha) === true), "juntar-main-nao-e-merge-da-main", `o HEAD ${head.slice(0, 8)} não é um merge cujo outro pai está na main (${main.sha.slice(0, 8)}): nada foi registrado`);
    return { acao: "main-juntada", ciclo, manual: true, sha: head, main: main.sha, autorizacao: autorizacao.trim() };
  }
  if (!verbos.mainAFrente({ doMain: main.sha, descende: () => ancestral(repo, main.sha, head) })) return { acao: "main-ja-no-ramo", ciclo, sha: head, main: main.sha };
  exigir(!rodar(repo, ["status", "--porcelain", "--untracked-files=no"]), "arvore-suja", `a árvore ${repo} tem mudança por commitar: o juntar-main não mescla por cima`);
  const m = tentar(repo, ["-c", "rerere.enabled=true", "-c", "rerere.autoupdate=true", "merge", "--no-ff", "--no-commit", "--quiet", main.sha]);
  // T32: o que o rerere resolveu é o que a mescla, sem ele, deixaria em conflito (`merge-tree --name-only -z`: só leitura,
  // sem tocar a árvore e sem depender do idioma do git); mescla limpa não tem arquivo a listar. Falha em medir: lista vazia.
  let resolvidosPeloRerere = [];
  if (m.status !== 0) {
    const mt = tentar(repo, ["merge-tree", "--write-tree", "--name-only", "-z", head, main.sha]);
    if (mt.status === 1) {
      const campos = mt.saida.split("\0").slice(1);
      const fim = campos.indexOf("");
      resolvidosPeloRerere = (fim < 0 ? campos : campos.slice(0, fim)).filter((f) => f && !/[\r\n]/.test(f));
    }
  }
  const diffDosConflitos = m.status === 0 ? null : tentar(repo, ["diff", "--name-only", "--diff-filter=U"]);
  // T33 (H3): o `diff` que falha não é "nada sem resolver": desfaz a mescla e pergunta.
  if (diffDosConflitos && diffDosConflitos.status !== 0) {
    tentar(repo, ["merge", "--abort"]);
    exigir(!revOuNull(repo, "MERGE_HEAD"), "principal-mescla-presa", `a mescla da main não foi desfeita: MERGE_HEAD segue em ${repo}. Ao operador: resolver à mão antes de qualquer verbo`);
    throw new ErroPlano("juntar-main-pergunta", "não consegui ler do git quais arquivos da mescla da main seguem em conflito (o diff falhou) — a mescla foi abortada e nada ficou na árvore. Ao operador: conferir e registrar com juntar-main --manual --sim <autorização>");
  }
  const naoResolvidos = diffDosConflitos ? diffDosConflitos.saida : "";
  if (m.status !== 0 && (naoResolvidos || !revOuNull(repo, "MERGE_HEAD"))) {
    tentar(repo, ["merge", "--abort"]);
    exigir(!revOuNull(repo, "MERGE_HEAD"), "principal-mescla-presa", `a mescla da main falhou e o abort não a desfez: MERGE_HEAD segue em ${repo}. Ao operador: resolver à mão antes de qualquer verbo`);
    throw new ErroPlano(
      "juntar-main-conflito",
      `a main (${main.sha.slice(0, 8)}) não se mescla limpa no HEAD ${head.slice(0, 8)}${naoResolvidos ? ` (conflito em ${naoResolvidos.split("\n").length} arquivo(s))` : `: ${m.erro.split("\n").at(-1)}`} — a mescla foi abortada e nada ficou na árvore. Ao operador: git -c rerere.enabled=true merge ${main.sha.slice(0, 8)}, resolver, git -c rerere.enabled=true commit, e registrar com juntar-main --manual --sim <autorização>`,
    );
  }
  // T31 (D-VEGA42-8): o merge que o rerere resolveu também passa pelos caminhos protegidos e clínicos antes do commit;
  // adaptador ausente ou ilegível pergunta. Pergunta = aborta a mescla (nada fica na árvore) e sai `juntar-main-pergunta`.
  let avisosDaConferencia = [];
  if (revOuNull(repo, "MERGE_HEAD")) {
    let protegidos = null;
    try {
      const codigo = codigoDoAdaptador(repo);
      protegidos = [...(codigo.caminhosProtegidos ?? []), ...(codigo.caminhosQuePerguntam ?? [])];
    } catch {
      protegidos = null;
    }
    const tocados = tentar(repo, ["diff", "--cached", "--name-only", "--no-renames", "-z", "HEAD"]);
    const arquivos = tocados.status === 0 ? tocados.saida.split("\0").filter(Boolean) : null;
    const toca = protegidos && arquivos ? arquivos.filter((c) => casaAlgum(c, protegidos)) : null;
    // T32 (D-VEGA42-4): a mesma conferência de qualquer trazida (`decidirNoTrazer`, a que o `trazer` aplica ao diff da faixa),
    // sem Outputs nem fase. Como no `trazer` (hotfix trazer-sem-pergunta), o que ela acha vira aviso ao operador, não pergunta; o que
    // pergunta aqui é a conferência que não roda (falha fechada) e o caminho protegido (T31).
    let motivos = null;
    if (protegidos && arquivos && !toca.length) {
      try {
        const canonico = caminhoDoCanonico(repo, "HEAD", ciclo);
        motivos = verbos.decidirNoTrazer({ caminhos: verbos.comCanonico({ cru: "", caminhos: arquivos, canonico }), canonico, outputs: [], codigo: codigoDoAdaptador(repo), ciclo, instrucoes: lerAdaptador(repo).sessao.instrucoes }).motivos;
      } catch {
        motivos = null;
      }
    }
    if (!protegidos || !arquivos || toca.length || !motivos) {
      tentar(repo, ["merge", "--abort"]);
      exigir(!revOuNull(repo, "MERGE_HEAD"), "principal-mescla-presa", `a mescla da main não foi desfeita: MERGE_HEAD segue em ${repo}. Ao operador: resolver à mão antes de qualquer verbo`);
      throw new ErroPlano(
        "juntar-main-pergunta",
        !protegidos
          ? "adaptador ausente ou ilegível: sem ele não há como saber se a mescla da main toca caminho clínico ou protegido — a mescla foi abortada. Ao operador: conferir e registrar com juntar-main --manual --sim <autorização>"
          : !arquivos
            ? "não consegui ler do git o que a mescla da main toca — a mescla foi abortada. Ao operador: conferir e registrar com juntar-main --manual --sim <autorização>"
            : toca.length
              ? `a mescla da main (${main.sha.slice(0, 8)}) toca caminho clínico ou protegido (${toca.length} arquivo(s): ${toca.slice(0, 5).join(", ")}) — a mescla foi abortada e nada ficou na árvore. Ao operador: mesclar à mão, conferir e registrar com juntar-main --manual --sim <autorização>`
              : "a conferência da trazida não rodou sobre a mescla da main (adaptador ou canonico ilegível) — a mescla foi abortada. Ao operador: conferir e registrar com juntar-main --manual --sim <autorização>",
      );
    }
    avisosDaConferencia = verbos.avisosDoTrazer({ task: "juntar-main", motivos });
  }
  // Sem mudança nova (main já contida por conteúdo) o --no-commit pode não deixar MERGE_HEAD: commita vazio só se há mescla.
  // T32: o commit diz quais arquivos o rerere resolveu (só os que a mescla de fato tocou), um por linha, antes do trailer.
  const listados = resolvidosPeloRerere;
  const corpo = listados.length ? `O rerere resolveu ${listados.length} arquivo(s) pela resolução gravada:\n${listados.map((f) => `- ${f}`).join("\n")}` : null;
  // T33 (H3): commit recusado (pre-commit) com a mescla aberta a desfaz antes de perguntar; `MERGE_HEAD` nunca fica aberto.
  const commit = tentar(repo, ["-c", "rerere.enabled=true", "commit", "-q", "-m", `Merge origin/main em ${ramo} (juntar-main)`, ...(corpo ? ["-m", corpo] : []), "-m", `${TRAILER_JUNTA_MAIN}: ${main.sha}`]);
  if (commit.status !== 0) {
    if (revOuNull(repo, "MERGE_HEAD")) tentar(repo, ["merge", "--abort"]);
    exigir(!revOuNull(repo, "MERGE_HEAD"), "principal-mescla-presa", `o commit da junção foi recusado e a mescla não foi desfeita: MERGE_HEAD segue em ${repo}. Ao operador: resolver à mão antes de qualquer verbo`);
    throw new ErroPlano("juntar-main-pergunta", `o commit da junção da main foi recusado (${(commit.erro || commit.saida || `saiu ${commit.status}`).split("\n").filter(Boolean).at(-1)}) — a mescla foi desfeita e nada ficou na árvore. Ao operador: conferir e registrar com juntar-main --manual --sim <autorização>`);
  }
  return { acao: "main-juntada", ciclo, manual: false, sha: rodar(repo, ["rev-parse", "HEAD"]), main: main.sha, anterior: head, ...(listados.length ? { resolvidosPeloRerere: listados } : {}), ...(avisosDaConferencia.length ? { avisoOperador: avisosDaConferencia } : {}) };
}

/**
 * Ciclo sem ramo (hotfix vega-sem-ramo-principal-preso): o ramo local da condução
 * (`conducao/<id>`) nasce na ponta do principal do origin, buscada agora, por `git branch`, sem
 * abrir nem mexer em árvore nenhuma. Nunca do principal local (commit local não empurrado subiria
 * com a primeira marca) nem de um rastreio que o fetch não renovou: sem a busca, não nasce
 * (`principal-nao-buscado`). Já existe ⇒ não é recriado; atrás do origin e aberto em árvore
 * nenhuma, avança por avanço rápido (o plano que entrou no principal chega à maestra); sem a
 * busca, fica como está e sai `buscado: false`. Fora do modo ⇒ null.
 */
export function garantirRamoDaConducao({ repo, ciclo }) {
  const modo = modoDoCiclo(repo, ciclo);
  if (!modo.semRamo) return null;
  const local = `refs/heads/${modo.ramo}`;
  const atual = revOuNull(repo, local);
  const rastreio = `refs/remotes/origin/${modo.principal}`;
  const f = tentar(repo, ["fetch", "--no-tags", "--quiet", "origin", `+refs/heads/${modo.principal}:${rastreio}`], { rede: true });
  const erroDaBusca = f.status === 0 ? null : (f.erro || `git fetch saiu ${f.status ?? "sem status (prazo de rede)"}`).split("\n").at(-1);
  if (atual && erroDaBusca) return { ramo: modo.ramo, criado: false, buscado: false, detalhe: erroDaBusca };
  exigir(!erroDaBusca, "principal-nao-buscado", `${ciclo} é conduzido sem ramo de ciclo, no ramo local ${modo.ramo} que nasce da ponta do ${modo.principal} do origin, e o fetch dela falhou (${erroDaBusca}): rode a maestra de novo com o origin ao alcance`);
  const base = revOuNull(repo, rastreio);
  exigir(base, "ramo-principal-ausente", `${ciclo} é conduzido sem ramo de ciclo, a partir do ${modo.principal}, e o origin não tem refs/heads/${modo.principal}`);
  if (!atual) {
    rodar(repo, ["branch", "--no-track", modo.ramo, base]);
    return { ramo: modo.ramo, criado: true, base };
  }
  if (atual !== base && ancestral(repo, atual, base) === true) {
    // Aberto numa árvore, quem avança é a condutora (a mescla do levarAoPrincipal): aqui só se declara.
    if (ramoAbertoEmArvore(repo, modo.ramo)) return { ramo: modo.ramo, criado: false, atras: { de: atual, origin: base } };
    rodar(repo, ["update-ref", local, base, atual]);
    return { ramo: modo.ramo, criado: false, avancado: { de: atual, para: base } };
  }
  return { ramo: modo.ramo, criado: false };
}

/** O ramo está aberto (anexado) em alguma árvore do repositório? Lista ilegível ⇒ `true` (não mexe). */
function ramoAbertoEmArvore(repo, ramo) {
  const r = tentar(repo, ["worktree", "list", "--porcelain"]);
  if (r.status !== 0) return true;
  return r.saida.split("\n").some((l) => l.trim() === `branch refs/heads/${ramo}`);
}

// ── ramo do ciclo (VEGA-37 T9) ───────────────────────────────────────────────

/**
 * A proposta aberta do ramo pelo `gh` (`gh pr view <ramo> --json number,state`),
 * ou `null` quando o `gh` falha ou não acha — quem chama recusa.
 */
export function propostaNoGh({ repo, ramo }) {
  const r = spawnSync("gh", ["pr", "view", ramo, "--json", "number,state"], { cwd: repo, encoding: "utf8", timeout: PRAZO_REDE_MS });
  if (r.error || r.status !== 0) return null;
  try {
    const p = JSON.parse(r.stdout);
    return Number.isInteger(p?.number) ? { number: p.number, state: p.state ?? null } : null;
  } catch {
    return null;
  }
}

/**
 * O resumo dos pulos que o log de eventos grava (`motivo`, token da allowlist de
 * `log-eventos.mjs`): `pulou:<passo>+<passo>`, ou `null` sem pulo. A lista inteira
 * (`pulos`, com o motivo de cada um) fica na saída do verbo.
 */
export function motivoDosPulos(pulos) {
  return Array.isArray(pulos) && pulos.length ? `pulou:${pulos.map((p) => p.passo).join("+")}` : null;
}

/**
 * A ponta do ramo no origin pela referência de rastreio (`refs/remotes/origin/<ramo>`), sem rede; `null` sem ela.
 * Ciclo sem ramo, na árvore do ramo local da condução: o ramo local nunca sobe como ramo, e a ponta
 * que conta é a do principal (`refs/remotes/origin/<principal>`, que o `levarAoPrincipal` atualiza).
 */
export function ramoNoOrigin(repo, ciclo = null) {
  if (tentar(repo, ["remote", "get-url", "origin"]).status !== 0) return null;
  const ramo = tentar(repo, ["symbolic-ref", "--short", "-q", "HEAD"]).saida;
  if (!ramo) return null;
  const modo = ciclo ? modoDoCiclo(repo, ciclo) : null;
  const destino = modo?.semRamo && ramo === modo.ramo ? modo.principal : ramo;
  return { nome: ramo, noOrigin: revOuNull(repo, `refs/remotes/origin/${destino}`), ...(destino !== ramo ? { principal: destino } : {}) };
}

/**
 * Empurra o ramo do ciclo para o origin no fechamento da fase (VEGA-37 T9,
 * §2.2#3): a condutora deixa de pedir o push a uma sessão acima. Só da árvore
 * dona da posse (`posse`, pelo `posse.comando` da declaração, §2.2#6 e D-VEGA37-26: `dona` ou
 * `sem-posse` passam; `outra` e `nao-li` recusam), só com o HEAD igual ao que
 * o `proximo` emitiu (`head`), só com a proposta aberta quando o projeto tem
 * proposta (`temProposta`), e nunca forçado — o origin à frente recusa.
 * Projeto sem o leitor de posse empurra sem a cerca; projeto sem proposta e
 * sem CI (`ci: false` na declaração) pula a inscrição e a leitura do CI. Todo
 * pulo sai em `pulos`, que o log de eventos grava.
 */
export function empurrarRamo({ repo, ciclo, head, posse = posseNoRamo(repo, ciclo), temProposta = lerAdaptador(repo).ci !== false, lerProposta = propostaNoGh }) {
  exigir(!isConductorLine(repo, ciclo), "condutora-nao-empurra-ramo", `esta árvore é uma linha de ${ciclo}: no modo novo o ramo é da maestra, e a condutora só sobe a própria linha`);
  const ramo = tentar(repo, ["symbolic-ref", "--short", "-q", "HEAD"]).saida;
  exigir(!!ramo, "ramo-destacado", "HEAD destacado: o empurrar-ramo roda na árvore do ciclo, no ramo dele");
  const atual = rodar(repo, ["rev-parse", "HEAD"]);
  exigir(typeof head === "string" && head.length >= 7 && atual.startsWith(head), "head-nao-conferido", `o HEAD ${atual.slice(0, 8)} não é o ${String(head ?? "(nenhum)").slice(0, 8)} que o proximo emitiu — rode o proximo de novo`);
  const pulos = [];
  if (posse === null) pulos.push({ passo: "posse", motivo: "projeto-sem-leitor-de-posse" });
  else if (posse.estado === "outra")
    throw new ErroPlano("posse-alheia", `esta árvore não é a dona da posse de ${ciclo} (${posse.motivo ?? "outra árvore"}) — o ramo só sobe da dona`);
  else if (posse.estado !== "dona" && posse.estado !== "sem-posse")
    throw new ErroPlano("posse-ilegivel", `a posse de ${ciclo} não se leu (${posse.motivo ?? posse.estado}) — sem ela o ramo não sobe`);
  let proposta = null;
  if (temProposta) {
    proposta = lerProposta({ repo, ramo });
    exigir(proposta?.state === "OPEN", "sem-proposta", `${ramo} sem proposta aberta (${proposta ? proposta.state : "nenhuma"}) — abra como rascunho (gh pr create --draft --fill --head ${ramo}) antes de empurrar`);
  } else pulos.push({ passo: "inscrever-na-proposta", motivo: "projeto-sem-proposta" }, { passo: "ci", motivo: "projeto-sem-ci" });
  // Ciclo sem ramo: o ramo local da condução sobe ao principal (HEAD:<principal>), nunca como ramo,
  // pelo mesmo caminho das marcas (origin à frente ⇒ busca, mescla e sobe de novo).
  const modo = modoDoCiclo(repo, ciclo);
  if (modo.semRamo && ramo === modo.ramo) {
    const levado = levarAoPrincipal({ repo, ciclo, principal: modo.principal, ramoLocal: modo.ramo });
    exigir(levado.levado, "ramo-push-recusado", `o ${modo.principal} não subiu (${levado.porque}${levado.detalhe ? `: ${levado.detalhe}` : ""}) — nada foi forçado; rode o proximo de novo`);
    return { acao: "ramo-empurrado", ciclo, ramo: modo.principal, sha: levado.sha, ...(levado.mesclado ? { mesclado: levado.mesclado } : {}), ...(levado.rastreio === false ? { rastreio: false } : {}), proposta: null, posse: posse?.estado ?? null, pulos, motivo: motivoDosPulos(pulos) };
  }
  const destino = ramo;
  const push = tentar(repo, ["push", "--porcelain", "origin", `${atual}:refs/heads/${destino}`], { rede: true });
  if (push.status !== 0)
    throw new ErroPlano("ramo-push-recusado", `push de ${destino} recusado: ${push.erro.split("\n").slice(-3).join(" | ")} — nada foi forçado; traga o origin para o ramo e rode o proximo de novo`);
  rodar(repo, ["update-ref", `refs/remotes/origin/${destino}`, atual]);
  return { acao: "ramo-empurrado", ciclo, ramo: destino, sha: atual, proposta: proposta?.number ?? null, posse: posse?.estado ?? null, pulos, motivo: motivoDosPulos(pulos) };
}

/** Recusas do `empurrarCopia` que deixam a escrita já feita no ramo de pé. */
const RECUSAS_DA_COPIA = new Set(["copia-push-falhou", "copia-sem-proposta", "varredura-recusou", "linha-sem-fase", "junta-nao-avanca", "junta-push-falhou", "juncao-ocupada", ...RECUSAS_DA_POSSE]);
export const DESFECHO_SEM_COPIA = "registrado-sem-copia";

/**
 * A saída do verbo com a cópia empurrada — ou, quando a marca já foi gravada
 * no ramo e só a cópia não subiu, o desfecho próprio da escrita parcial
 * (T17, 20-a): `acao: registrado-sem-copia`, `desfecho` = a ação que gravou,
 * o que gravou nos mesmos campos, e o remédio. Antes a recusa subia como
 * `ErroPlano` e o chamador recebia só stderr para algo que estava feito.
 */
export function comCopia(repo, ciclo, saida) {
  try {
    const copia = empurrarCopia({ repo, ciclo });
    const aviso = avisoDoPrincipal(copia.principal);
    const r = { ...saida, copia, ...(aviso ? { avisoOperador: [...(saida.avisoOperador ?? []), aviso] } : {}) };
    // A parada copiada volta pelo construtor: sem ele, sai sem ponteiro e o log recusa o evento tipado.
    return saida.acao === "perguntar" ? construirPergunta(r) : r;
  } catch (e) {
    if (!(e instanceof ErroPlano) || !RECUSAS_DA_COPIA.has(e.codigo)) throw e;
    return { ...saida, acao: DESFECHO_SEM_COPIA, desfecho: saida.acao, motivo: e.codigo, detalhe: e.message, remedio: "empurrar-copia", copia: null };
  }
}

function copiaNoOrigin(repo, ciclo) {
  const ref = copyRemoteRef(repo, ciclo);
  const linha = rodar(repo, ["ls-remote", "origin", ref], { rede: true });
  const [sha, nome] = linha.split("\t");
  return nome === ref ? sha : null;
}

// ── 0. autorizar-fase ────────────────────────────────────────────────────────

/**
 * `Conducao: F<n> autorizada`, com o texto do "sim" do operador no corpo e o blob
 * do canonico no HEAD em `Conducao-Plano` — o plano que a T6 congela. A
 * maestra só chama depois da resposta dele, num turno dele.
 */
export function autorizarFase({ repo, ciclo, fase, sim, doCiclo = false, pergunta = null, pecas = null, maestra = null }) {
  const verbo = doCiclo ? "autorizar-ciclo" : "autorizar-fase";
  exigir(FASE_RE.test(fase ?? ""), "uso", `${verbo} exige a fase F<n>, veio ${JSON.stringify(fase ?? null)}`);
  exigir(sim && sim.trim(), "sim-ausente", `${verbo} exige o texto do sim de ${nomeDoOperador(repo)} (--sim)`);
  // D-VEGA19-39: o sim do ciclo cita a pergunta registrada em que o operador o deu.
  if (doCiclo || pergunta !== null)
    exigir(PERGUNTA_ID_RE.test(pergunta ?? ""), "pergunta-ausente", `${verbo} exige --pergunta <p-…>, a pergunta registrada em que ${nomeDoOperador(repo)} deu o sim (D-VEGA19-39), veio ${JSON.stringify(pergunta ?? null)}`);
  // D-VEGA19-41/44: a pergunta citada prova o sim DESTE ciclo e DESTA fase — resposta humana, a
  // abertura do ciclo e da fase, a opção escolhida com o texto do --sim, e nunca usada antes. Sem
  // registro (adaptador que não carrega, export ausente, registro não declarado) recusa: falha de
  // carga nunca vira consentimento. D-VEGA19-57: vale igual sem código próprio de adaptador — o
  // embutido lê a pergunta do registro do destino `git`; sem registro nenhum, recusa.
  // D-VEGA19-48: o `--sim` entra aparado, no mesmo aparo do `simDoCorpo` com que a herança relê a
  // marca: a conferência de agora e a da herança comparam o mesmo texto.
  const simAparado = sim.trim();
  let aceitaParada = false;
  let daParada = false;
  if (pergunta) {
    const pc = pecas ?? pecasDoConsentimento(repo);
    const citacao = doCiclo ? replanoCitaAPergunta(repo, ciclo, fase, pergunta) : null;
    aceitaParada = citacao !== null;
    exigirPerguntaDoAutorizar({
      repo,
      perguntas: registroDoConsentimento(pc, pergunta),
      pergunta_id: pergunta,
      ciclo,
      fase,
      sim: simAparado,
      aceitaParada,
      paradaAbertaDesde: citacao?.desde ?? null,
      aoAceitarParada: () => (daParada = true),
    });
    // 3 níveis: o operador responde na sessão da maestra, e o repasse dela só vale com o recibo
    // conferido (`repasse-hub`, que fica de pé só com o texto da mensagem, recusa). Com a marca de
    // 3 níveis no ramo, `--maestra` é obrigatório: pular a conferência não cai na regra de 2 níveis.
    if (maestra === null) exigir(niveisDasMarcas(lerMarcas(repo, "HEAD", ciclo)).niveis !== 3, "maestra-ausente", `${verbo} em 3 níveis exige --maestra <a maestra da entrada>: a resposta tem de ser do operador nesta sessão ou na da maestra, com o recibo conferido`);
    else exigirRespostaDaMaestra({ perguntas: registroDoConsentimento(pc, pergunta), pergunta_id: pergunta, maestra });
  } else exigir(maestra === null, "uso", `${verbo}: --maestra só com --pergunta`);
  const { blob, plano } = lerPlanoNoCommit(repo, "HEAD", ciclo);
  exigir(plano.fases.some((f) => f.id === fase), "fase-ausente", `${fase} não está no plano ${blob}`);
  // VEGA-38 T30: o sim registrado só vale pelo que some do banco se a pergunta mostrou cada nome
  // ainda não mostrado; a marca guarda a lista (`Conducao-Some`), junto do `p-…`.
  const { names, hidden } = pergunta ? namesShownByQuestion({ repo, ciclo, fase, sim: simAparado, plano, pergunta, pecas }) : { names: [], hidden: [] };
  // Sim pela resposta de uma parada: a marca diz, para a herança reler a pergunta igual.
  const trailers = {
    "Conducao-Plano": blob,
    ...(doCiclo ? { "Conducao-Ciclo": "sim" } : {}),
    ...(pergunta ? { [TRAILER_DA_PERGUNTA]: pergunta } : {}),
    ...(daParada ? { [TRAILER_PERGUNTA_DA_PARADA]: "sim" } : {}),
    ...(names.length ? { "Conducao-Some": JSON.stringify(names) } : {}),
  };
  // Ciclo sem ramo: sem o `criar-ramo`, ninguém grava a marca de 3 níveis; sem ela, a primeira
  // autorização faria o ciclo ser lido como legado de 2. A marca vem antes, uma vez.
  if (modoDoCiclo(repo, ciclo).semRamo && !lerMarcas(repo, "HEAD", ciclo).some((m) => m.tipo === "niveis"))
    commitVazio(repo, ciclo, "Conducao: ciclo niveis 3", { corpo: "Ciclo sem ramo (semRamo): a condução é em 3 níveis.", trailers: { "Conducao-Niveis": "3" } });
  const sha = commitVazio(repo, ciclo, `Conducao: ${fase} autorizada`, { corpo: simAparado, trailers });
  return comCopia(repo, ciclo, { acao: "autorizada", ciclo, fase, sha, plano: blob, ...(doCiclo ? { doCiclo: true } : {}), ...(pergunta ? { pergunta } : {}), ...(names.length ? { someDoBanco: names } : {}), ...(hidden.length ? { naoMostrados: hidden } : {}) });
}

/** O que cabe no contexto de uma pergunta registrada (`pergunta/forma.mjs`). */
const QUESTION_CONTEXT_MAX = 600;

/**
 * Dos nomes de `**Some do banco:**` que nenhum sim mostrou ainda, os que a pergunta citada mostra
 * (`names`) e os que não (`hidden`). Faltar nome numa lista que cabia na pergunta ⇒
 * `nomes-nao-mostrados`, nada gravado. Lista maior que a pergunta comporta: o que ficou de fora não
 * é gravado, e pergunta na publicação.
 */
function namesShownByQuestion({ repo, ciclo, fase, sim, plano, pergunta, pecas }) {
  const shown = lerMarcas(repo, "HEAD", ciclo).flatMap((m) => (m.tipo === "autorizada" ? m.some : []));
  const pending = namesNotShown(plano, shown);
  if (!pending.length) return { names: [], hidden: [] };
  const registro = registroDoConsentimento(pecas ?? pecasDoConsentimento(repo), pergunta);
  const abertura = registro.perguntaDoAutorizar(pergunta, Object.freeze({ ciclo, fase, sim }))?.abertura;
  const names = pending.map((p) => p.nome).filter((n) => nameIsShown(abertura, sim, n));
  const hidden = pending.map((p) => p.nome).filter((n) => !names.includes(n));
  exigir(
    !hidden.length || namesQuestionFields(pending).listaNaPergunta.length > QUESTION_CONTEXT_MAX,
    "nomes-nao-mostrados",
    `a pergunta ${pergunta} não mostra o que some do banco: ${hidden.join(" · ")} — abrir a pergunta com cada nome entre crases no contexto (\`listaNaPergunta\` do proximo); nada gravado`,
  );
  return { names, hidden };
}

/**
 * O re-plano desta fase nasceu da resposta a `pergunta` (hotfix conducao-corta-paradas-de-regra):
 * `{ desde }` (epoch s da última autorização da fase) quando todo commit do canonico desde ela cita a
 * pergunta em `Replano-Pergunta`; senão null (fase nunca autorizada, git que falha, citação que falta).
 */
function replanoCitaAPergunta(repo, ciclo, fase, pergunta) {
  const ultima = lerMarcas(repo, "HEAD", ciclo).filter((m) => m.tipo === "autorizada" && m.fase === fase).at(-1);
  if (!ultima?.sha) return null;
  let caminho;
  try {
    caminho = caminhoDoCanonico(repo, "HEAD", ciclo);
  } catch {
    return null;
  }
  // A mesma prova da regra (`respostaQueReplanejou`): TODO commit da linha do ciclo que mexeu no
  // canonico desde a autorização cita esta pergunta, e há ao menos um.
  const r = tentar(repo, ["log", "--first-parent", "--format=%H%x1f%(trailers:key=Replano-Pergunta,valueonly=true,separator=%x2c)%x1e", `${ultima.sha}..HEAD`, "--", caminho]);
  if (r.status !== 0) return null;
  const commits = r.saida.split("\x1e").map((x) => x.trim()).filter(Boolean);
  if (!commits.length || !commits.every((c) => (c.split("\x1f")[1] ?? "").split(",").map((v) => v.trim()).includes(pergunta))) return null;
  // A hora da autorização: a pergunta da parada tem de ter sido aberta depois dela (dentro desta fase).
  const desde = Number(tentar(repo, ["log", "-1", "--format=%ct", ultima.sha]).saida);
  return Number.isFinite(desde) && desde > 0 ? { desde } : null;
}

/**
 * `autorizar-ciclo F<n> --sim <texto>` (ruling do operador, 27/10/2026: "esse sim
 * da condução pode ser expandido para o ciclo inteiro (a maestra recebe e
 * distribui), salvo os gates"). Grava a autorização da fase de partida, como
 * o `autorizar-fase`, com o trailer `Conducao-Ciclo: sim`: o `proximo` passa a
 * emitir `herdar-autorizacao` (origem `ciclo`) para cada fase seguinte e para
 * re-plano sem ruling, enquanto nenhuma task mudar de classe ou sensibilidade
 * em relação ao plano congelado aqui. Seguem pedindo: publicação por task,
 * task sensível de fase herdada (por nonce) e as perguntas da vigia.
 */
export function autorizarCiclo({ repo, ciclo, fase, sim, pergunta = null, pecas = null, maestra = null }) {
  return autorizarFase({ repo, ciclo, fase, sim, doCiclo: true, pergunta, pecas, maestra });
}

/**
 * `resposta-da-maestra --pergunta <p-…> --maestra <id>` (3 níveis, hotfix
 * vega-maestra-leva-pergunta): a condutora confere, antes de aplicar a
 * decisão pelo verbo que o motivo pede, que a resposta registrada é do
 * operador — nesta sessão, ou na da maestra da entrada, provada pelo recibo
 * conferido. Nada grava. Recusa ⇒ `ErroPlano` (o motivo de
 * `exigirRespostaDaMaestra`).
 */
export function respostaDaMaestra({ repo, ciclo = undefined, pergunta, maestra, pecas = null }) {
  exigir(PERGUNTA_ID_RE.test(pergunta ?? ""), "pergunta-ausente", `resposta-da-maestra exige --pergunta <p-…>, veio ${JSON.stringify(pergunta ?? null)}`);
  const pc = pecas ?? pecasDoConsentimento(repo);
  const r = exigirRespostaDaMaestra({ perguntas: registroDoConsentimento(pc, pergunta), pergunta_id: pergunta, maestra });
  return { acao: "aplicar", ...(ciclo !== undefined ? { ciclo } : {}), pergunta, maestra, origem: r.origem, recibo: r.recibo };
}

// ── níveis da condução e pedido de herdeira (hotfix vega-conducao-niveis) ────

/**
 * A referência no origin, sem depender do idioma do git: `ls-remote --exit-code` sai 0 quando
 * ela existe e 2 quando não; qualquer outra saída (rede, credencial, prazo) é origin inalcançável.
 */
function refNoOrigin(repo, ref) {
  const r = tentar(repo, ["ls-remote", "--exit-code", "origin", ref], { rede: true });
  if (r.status === 0) return { estado: "existe" };
  if (r.status === 2) return { estado: "ausente" };
  return { estado: "inalcancavel", erro: (r.erro || `git ls-remote saiu ${r.status ?? "sem status (prazo de rede)"}`).split("\n").slice(-2).join(" | ") };
}

/** Os níveis que a condução aceita: 2 (condutora → operária) ou 3 (maestra → condutora → operária). */
export const NIVEIS = Object.freeze([2, 3]);

/**
 * `niveis <2|3> --sim <texto>`: `Conducao: ciclo niveis <n>`, com o texto do
 * operador no corpo e `Conducao-Niveis` no trailer (a marca só vale com os
 * dois iguais). A última marca vence: trocar de nível no meio do ciclo é outra
 * marca, que vale na passagem seguinte. Só depois da resposta do operador, num
 * turno dele.
 */
export function registrarNiveis({ repo, ciclo, niveis, sim, pergunta = null }) {
  exigir(NIVEIS.includes(niveis), "uso", `niveis exige 2 ou 3, veio ${JSON.stringify(niveis ?? null)}`);
  exigir(sim && sim.trim(), "sim-ausente", `niveis exige o texto da resposta de ${nomeDoOperador(repo)} (--sim)`);
  if (pergunta !== null) exigir(PERGUNTA_ID_RE.test(pergunta), "pergunta-ausente", `niveis: --pergunta deve ser um id p-…, veio ${JSON.stringify(pergunta)}`);
  const trailers = { "Conducao-Niveis": String(niveis), ...(pergunta ? { [TRAILER_DA_PERGUNTA]: pergunta } : {}) };
  const sha = commitVazio(repo, ciclo, `Conducao: ciclo niveis ${niveis}`, { corpo: sim.trim(), trailers });
  return comCopia(repo, ciclo, { acao: "niveis-registrados", ciclo, niveis, sha, ...(pergunta ? { pergunta } : {}) });
}

/** Campos que o pedido de herdeira leva; o resto da ação não viaja. */
const CAMPOS_DO_PEDIDO = Object.freeze(["tipo", "fase", "faseDaPassagem", "nome", "ordinal", "modelo", "esforco", "tentativa", "texto", "trazer", "prazoMin", "sessaoLimpa", "de"]);

/**
 * O pedido de herdeira (3 níveis): a condutora não cria a herdeira; grava no
 * origin, em `refs/conducao-brief/<ciclo>/pedido/<nonce>`, um commit filho do
 * HEAD cuja mensagem leva a ação de criar (texto, modelo, nome) em JSON, e a
 * maestra o lê pelo nonce (`lerPedido`). O texto da herdeira nunca viaja por
 * mensagem: a mensagem leva só a linha `PASSAR <fase> <nonce>`. Idempotente:
 * o mesmo nonce com o mesmo pedido já no origin sai `ja-pedido`.
 */
export function gravarPedido({ repo, ciclo, nonce, pedido }) {
  exigir(/^[0-9a-f]{16}$/.test(nonce ?? ""), "uso", `pedido exige o nonce de 16 hex da ação, veio ${JSON.stringify(nonce ?? null)}`);
  const corpo = { ciclo, nonce, ...Object.fromEntries(CAMPOS_DO_PEDIDO.filter((k) => pedido[k] !== undefined).map((k) => [k, pedido[k]])) };
  const json = JSON.stringify(corpo);
  const head = rodar(repo, ["rev-parse", "HEAD"]);
  const tree = rodar(repo, ["rev-parse", "HEAD^{tree}"]);
  const commit = rodar(repo, ["commit-tree", tree, "-p", head], { entrada: `Pedido de herdeira: ${ciclo} nonce ${nonce}\n\n${json}` });
  const ref = refs.pedido(ciclo, nonce);
  scanBeforePush({ repo, tips: [commit] });
  const push = tentar(repo, ["push", "--porcelain", `--force-with-lease=${ref}:`, "origin", `${commit}:${ref}`], { rede: true });
  // O mesmo commit (mesmo pedido, mesmo segundo) sai `=` no porcelain: já estava lá.
  if (push.status === 0) return { acao: /^=\t/m.test(push.saida ?? "") ? "ja-pedido" : "pedido-gravado", ciclo, nonce, ref, commit, base: head };
  // Já existe? O mesmo pedido é repetição inofensiva; outro, com o mesmo nonce, é gate.
  const lido = lerPedido({ repo, ciclo, nonce, exigirBase: false });
  if (lido.acao === "pedido" && JSON.stringify(lido.pedido) === json) return { acao: "ja-pedido", ciclo, nonce, ref, commit: lido.commit, base: lido.base };
  return perguntar("pedido-recusado-no-origin", { ciclo, nonce, ref, detalhe: push.erro.split("\n").slice(-3).join(" | ") });
}

/**
 * O pedido de herdeira pelo nonce, do origin (`gravarPedido`): busca a
 * referência, lê a mensagem do commit e confere ciclo e nonce. Sai
 * `{ acao: "pedido", pedido, commit, base }`, ou `perguntar` com o motivo
 * (`pedido-ausente`, `pedido-ilegivel`, `pedido-de-outro-nonce`).
 */
export function lerPedido({ repo, ciclo, nonce, exigirBase = true }) {
  exigir(/^[0-9a-f]{16}$/.test(nonce ?? ""), "uso", `pedido exige --nonce de 16 hex, veio ${JSON.stringify(nonce ?? null)}`);
  const ref = refs.pedido(ciclo, nonce);
  const busca = refs.buscaPedido(ciclo, nonce);
  // Só a referência que o origin não tem é ausência; rede, credencial ou prazo é origin inalcançável.
  const noOrigin = refNoOrigin(repo, ref);
  if (noOrigin.estado === "ausente") return perguntar("pedido-ausente", { ciclo, nonce, ref });
  if (noOrigin.estado === "inalcancavel") return perguntar("pedido-inalcancavel", { ciclo, nonce, ref, detalhe: noOrigin.erro });
  const f = tentar(repo, ["fetch", "--quiet", "origin", `+${ref}:${busca}`], { rede: true });
  if (f.status !== 0) return perguntar("pedido-inalcancavel", { ciclo, nonce, ref, detalhe: (f.erro ?? "").split("\n").slice(-2).join(" | ") });
  try {
    const commit = rodar(repo, ["rev-parse", busca]);
    const base = tentar(repo, ["rev-parse", "-q", "--verify", `${busca}^`]).saida || null;
    const corpo = rodar(repo, ["log", "-1", "--format=%b", busca]);
    let pedido;
    try {
      pedido = JSON.parse(corpo);
    } catch (e) {
      return perguntar("pedido-ilegivel", { ciclo, nonce, ref, detalhe: e.message });
    }
    if (!pedido || pedido.ciclo !== ciclo || pedido.nonce !== nonce)
      return perguntar("pedido-de-outro-nonce", { ciclo, nonce, ref, detalhe: `o pedido lido é de ${pedido?.ciclo ?? "?"} nonce ${pedido?.nonce ?? "?"}` });
    if (exigirBase && !base) return perguntar("pedido-ilegivel", { ciclo, nonce, ref, detalhe: "o commit do pedido não tem pai" });
    return { acao: "pedido", ciclo, nonce, ref, commit, base, pedido };
  } finally {
    tentar(repo, ["update-ref", "-d", busca]);
  }
}

/**
 * O atendimento do pedido `nonce` pela maestra, do origin: `{ sessao }` da condutora criada, ou
 * `null` quando ainda não foi atendido. Origin inalcançável lança `ErroPlano` (`pedido-inalcancavel`):
 * sem saber, a maestra não cria.
 */
export function lerAtendido({ repo, ciclo, nonce }) {
  const ref = refs.atendido(ciclo, nonce);
  const busca = refs.buscaAtendido(ciclo, nonce);
  const noOrigin = refNoOrigin(repo, ref);
  if (noOrigin.estado === "ausente") return null;
  if (noOrigin.estado === "inalcancavel") throw new ErroPlano("pedido-inalcancavel", `o atendimento de ${nonce} não se leu do origin: ${noOrigin.erro}`);
  const f = tentar(repo, ["fetch", "--quiet", "origin", `+${ref}:${busca}`], { rede: true });
  if (f.status !== 0) {
    throw new ErroPlano("pedido-inalcancavel", `o atendimento de ${nonce} não se leu do origin: ${(f.erro ?? "").split("\n").slice(-2).join(" | ")}`);
  }
  try {
    const corpo = rodar(repo, ["log", "-1", "--format=%b", busca]);
    let lido;
    try {
      lido = JSON.parse(corpo);
    } catch (e) {
      throw new ErroPlano("pedido-ilegivel", `o atendimento de ${nonce} não se lê: ${e.message}`);
    }
    if (lido?.ciclo !== ciclo || lido?.nonce !== nonce || typeof lido?.sessao !== "string") throw new ErroPlano("pedido-ilegivel", `o atendimento de ${nonce} é de outro pedido`);
    return { sessao: lido.sessao };
  } finally {
    tentar(repo, ["update-ref", "-d", busca]);
  }
}

/**
 * `maestra-atendeu --nonce <x> --sessao-criada <id>`: grava no origin que o pedido `nonce` foi
 * atendido pela sessão criada. Cria, nunca sobrescreve: a mesma sessão de novo sai `ja-atendido`;
 * outra, `perguntar atendido-por-outra` (duas condutoras para um pedido: gate).
 */
export function reservarAtendimento({ repo, ciclo, nonce, maestra, base }) {
  const ref = refs.reserva(ciclo, nonce);
  const noOrigin = refNoOrigin(repo, ref);
  if (noOrigin.estado === "inalcancavel") throw new ErroPlano("pedido-inalcancavel", `a reserva de ${nonce} não se leu do origin: ${noOrigin.erro}`);
  if (noOrigin.estado === "existe") return { reservado: false, ref };
  const arvore = rodar(repo, ["rev-parse", `${base}^{tree}`]);
  const commit = rodar(repo, ["commit-tree", arvore, "-p", base], { entrada: `Pedido em atendimento: ${ciclo} nonce ${nonce}\n\n${JSON.stringify({ ciclo, nonce, maestra })}` });
  scanBeforePush({ repo, tips: [commit] });
  const push = tentar(repo, ["push", "--porcelain", `--force-with-lease=${ref}:`, "origin", `${commit}:${ref}`], { rede: true });
  // Lease recusado (linha `!` do porcelain) = outra maestra reservou entre a leitura e o push: em
  // atendimento, não criar. Outra falha (rede, prazo) não diz quem reservou: origin inalcançável.
  if (push.status !== 0 && !/^!\t/m.test(push.saida ?? "")) throw new ErroPlano("pedido-inalcancavel", `a reserva de ${nonce} não subiu ao origin: ${(push.erro || "sem saída").split(String.fromCharCode(10)).slice(-2).join(" | ")}`);
  return { reservado: push.status === 0, ref, ...(push.status !== 0 ? { detalhe: (push.erro ?? "").split("\n").slice(-2).join(" | ") } : {}) };
}

/** A reserva existe no origin (`true`/`false`); inalcançável lança. */
export function temReserva({ repo, ciclo, nonce }) {
  const noOrigin = refNoOrigin(repo, refs.reserva(ciclo, nonce));
  if (noOrigin.estado === "inalcancavel") throw new ErroPlano("pedido-inalcancavel", `a reserva de ${nonce} não se leu do origin: ${noOrigin.erro}`);
  return noOrigin.estado === "existe";
}

/**
 * Antes do `create_session` da condutora pedida, a maestra reserva o atendimento no origin
 * (`refs/conducao-brief/<ciclo>/reserva/<nonce>`, criada com lease vazio). Reserva sem atendimento
 * é condutora que pode ter nascido sem registro (a maestra caiu, ou o atendimento foi recusado):
 * o `maestra` com esse nonce sai `perguntar pedido-em-atendimento`, nunca outra condutora.
 */
export function gravarAtendido({ repo, ciclo, nonce, sessao }) {
  exigir(/^[0-9a-f]{16}$/.test(nonce ?? ""), "uso", `maestra-atendeu exige --nonce de 16 hex, veio ${JSON.stringify(nonce ?? null)}`);
  exigir(typeof sessao === "string" && sessao.trim() && !sessao.includes("<"), "uso", `maestra-atendeu exige --sessao-criada <id devolvido pelo create_session>, veio ${JSON.stringify(sessao ?? null)}`);
  const lido = lerPedido({ repo, ciclo, nonce });
  if (lido.acao === "perguntar") return lido;
  const ja = lerAtendido({ repo, ciclo, nonce });
  if (ja) return ja.sessao === sessao.trim() ? { acao: "ja-atendido", ciclo, nonce, sessao: ja.sessao } : perguntar("atendido-por-outra", { ciclo, nonce, sessao: sessao.trim(), atendidoPor: ja.sessao });
  const arvore = rodar(repo, ["rev-parse", `${lido.commit}^{tree}`]);
  const commit = rodar(repo, ["commit-tree", arvore, "-p", lido.commit], {
    entrada: `Pedido atendido: ${ciclo} nonce ${nonce}\n\n${JSON.stringify({ ciclo, nonce, sessao: sessao.trim() })}`,
  });
  const ref = refs.atendido(ciclo, nonce);
  scanBeforePush({ repo, tips: [commit] });
  const push = tentar(repo, ["push", "--porcelain", `--force-with-lease=${ref}:`, "origin", `${commit}:${ref}`], { rede: true });
  if (push.status !== 0) return perguntar("atendido-recusado-no-origin", { ciclo, nonce, ref, detalhe: (push.erro ?? "").split("\n").slice(-3).join(" | ") });
  return { acao: "atendido", ciclo, nonce, sessao: sessao.trim(), ref, commit };
}

/**
 * `maestra-retomar --ciclo <id>`: o que a maestra relê depois de um `/compact` ou `/clear` da
 * própria sessão (ruling do operador, 10/12/2026), sem a conversa: do origin, o registro das
 * condutoras que as maestras do ciclo criaram por pedido (`{ sessao, fase, nonce }`, dos
 * atendimentos) e os pedidos sem atendimento (`{ nonce, fase, de, reservado }`). A primeira
 * condutora do ciclo nasce sem pedido e não entra: acha-se por `list_sessions`, pelo nome.
 * Origin inalcançável lança (`pedido-inalcancavel`): sem ler, nada se afirma. Atendimento sem
 * pedido, ou pedido que não se lê, entra marcado `ilegivel`, nunca some; referência de forma
 * desconhecida conta em `ignoradas`.
 */
export function lerRegistroDaMaestra({ repo, ciclo }) {
  const prefixo = `refs/conducao-brief/${ciclo}/`;
  const r = tentar(repo, ["ls-remote", "--refs", "origin", `${prefixo}*`], { rede: true });
  if (r.status !== 0) throw new ErroPlano("pedido-inalcancavel", `o registro da maestra não se leu do origin: ${(r.erro || `git ls-remote saiu ${r.status ?? "sem status"}`).split("\n").slice(-2).join(" | ")}`);
  const por = { pedido: new Set(), atendido: new Set(), reserva: new Set() };
  const ignoradas = [];
  for (const linha of (r.saida ?? "").split("\n")) {
    const ref = linha.split("\t")[1] ?? "";
    if (!ref.startsWith(prefixo)) continue;
    const resto = ref.slice(prefixo.length);
    const m = /^(pedido|atendido|reserva)\/([0-9a-f]{16})$/.exec(resto);
    if (m) por[m[1]].add(m[2]);
    // As tentativas, os briefs e as marcas de compactação moram no mesmo prefixo e não são do registro.
    else if (/^(pedido|atendido|reserva)\//.test(resto)) ignoradas.push(ref);
  }
  const condutoras = [];
  const pendentes = [];
  const lerOuMotivo = (nonce) => {
    const lido = lerPedido({ repo, ciclo, nonce, exigirBase: false });
    if (lido.acao === "pedido") return { pedido: lido.pedido };
    if (lido.motivo === "pedido-inalcancavel") throw new ErroPlano("pedido-inalcancavel", `o pedido ${nonce} não se leu do origin: ${lido.detalhe ?? ""}`);
    return { pedido: null, ilegivel: lido.motivo ?? true };
  };
  for (const nonce of [...new Set([...por.pedido, ...por.atendido])].sort()) {
    const { pedido, ilegivel } = por.pedido.has(nonce) ? lerOuMotivo(nonce) : { pedido: null, ilegivel: "atendido-sem-pedido" };
    const fase = pedido?.fase ?? null;
    if (por.atendido.has(nonce)) {
      let at;
      try {
        at = lerAtendido({ repo, ciclo, nonce });
      } catch (e) {
        // Rede lança para fora; um atendimento corrompido entra marcado, sem abortar o registro.
        if (!(e instanceof ErroPlano) || e.codigo !== "pedido-ilegivel") throw e;
        condutoras.push({ sessao: null, fase, nonce, ilegivel: "atendimento-ilegivel" });
        continue;
      }
      condutoras.push({ sessao: at?.sessao ?? null, fase, nonce, ...(ilegivel ? { ilegivel } : {}), ...(at ? {} : { ilegivel: "atendimento-sumiu" }) });
    } else pendentes.push({ nonce, fase, de: pedido?.de ?? null, reservado: por.reserva.has(nonce), ...(ilegivel ? { ilegivel } : {}) });
  }
  return { acao: "registro-da-maestra", ciclo, condutoras, pendentes, ...(ignoradas.length ? { ignoradas } : {}) };
}

/**
 * A marca de que a maestra `sessao` compactou ou limpou a própria sessão pela pergunta `pergunta`
 * (`refs/conducao-brief/<ciclo>/compactou/<sessao>/<pergunta>`): o verbo `maestra` a grava ao emitir
 * o `compactar`, e a lê para que a mesma resposta não compacte duas vezes e o corte seguinte
 * recomende a herdeira, mesmo que a sessão perca a `--compactou` na retomada.
 */
export function marcarCompactou({ repo, ciclo, sessao, pergunta, base }) {
  exigir(/^[A-Za-z0-9_-]+$/.test(sessao ?? "") && /^p-[0-9a-f]{16}$/.test(pergunta ?? ""), "uso", `marca de compactação exige sessão e pergunta p-…, veio ${JSON.stringify({ sessao, pergunta })}`);
  const ref = `refs/conducao-brief/${ciclo}/compactou/${sessao}/${pergunta}`;
  const arvore = rodar(repo, ["rev-parse", `${base}^{tree}`]);
  const commit = rodar(repo, ["commit-tree", arvore, "-p", base], { entrada: `Maestra compactou: ${ciclo} ${sessao} ${pergunta}\n\n${JSON.stringify({ ciclo, sessao, pergunta })}` });
  scanBeforePush({ repo, tips: [commit] });
  const push = tentar(repo, ["push", "--porcelain", "origin", `${commit}:${ref}`], { rede: true });
  return push.status === 0 ? { marcada: true, ref } : { marcada: false, ref, detalhe: (push.erro ?? "").split("\n").slice(-2).join(" | ") };
}

/** As perguntas pelas quais a maestra `sessao` já compactou neste ciclo (lista; origin inalcançável lança). */
export function lerCompactou({ repo, ciclo, sessao }) {
  if (!/^[A-Za-z0-9_-]+$/.test(sessao ?? "")) return [];
  const prefixo = `refs/conducao-brief/${ciclo}/compactou/${sessao}/`;
  const r = tentar(repo, ["ls-remote", "--refs", "origin", `${prefixo}*`], { rede: true });
  if (r.status !== 0) throw new ErroPlano("pedido-inalcancavel", `a marca de compactação não se leu do origin: ${(r.erro || `git ls-remote saiu ${r.status ?? "sem status"}`).split("\n").slice(-2).join(" | ")}`);
  return (r.saida ?? "")
    .split("\n")
    .map((l) => l.split("\t")[1] ?? "")
    .filter((ref) => ref.startsWith(prefixo))
    .map((ref) => ref.slice(prefixo.length));
}

/**
 * As origens da autorização herdada: o re-plano de ruling, o sim do ciclo, o re-plano que seguiu
 * sozinho (T43) e o re-plano pré-autorizado (ruling do operador, 23/11/2026).
 */
export const ORIGENS_DA_HERANCA = Object.freeze(["replano", "ciclo", "sozinho", "preautorizado"]);

/**
 * Autorização herdada pelo re-plano de ruling (F4.17): `Conducao: F<n>
 * autorizada` sob o plano do HEAD, sem sim novo — o corpo e o trailer
 * `Conducao-Herdada` apontam a marca com o sim do operador, `Conducao-Replano` os
 * commits do re-plano. Quem decide a herança é o `herdar-autorizacao` de
 * `conducao.mjs`, que refaz o `proximo`; aqui só se confere que o plano do
 * HEAD é o que ele viu.
 */
export function registrarHeranca({ repo, ciclo, fase, autorizacao, replanos, planoNovo, origem = "replano", replanoMotivo = null }) {
  const { blob } = conferirHeranca({ repo, ciclo, fase, autorizacao, replanos, planoNovo, origem, replanoMotivo });
  const lista = replanos.map((r) => `${r.sha.slice(0, 8)} (${r.ruling ?? "sem ruling"})`).join(", ");
  const corpo =
    origem === "ciclo"
      ? `Autorizada pelo sim do ciclo de ${autorizacao.slice(0, 8)} (autorizar-ciclo, ruling de 27/10/2026)${lista ? `, re-plano ${lista}` : ""}: nenhuma task mudou de classe ou sensibilidade desde o sim. Task sensível desta fase segue pedindo o sim por task.`
      : origem === "sozinho"
        ? `Seguiu sozinha pelo re-plano ${lista} (motivo ${replanoMotivo}): o sim do operador de ${autorizacao.slice(0, 8)} segue valendo — o re-plano ficou dentro da fase, sem caminho clínico, publicação que altera nem a proposta do ciclo, e o motivo não se repetiu (D-VEGA19-53). Vega decidiu por delegação; o operador recebeu o aviso.`
        : origem === "preautorizado"
          ? `Reautorizada pelo re-plano ${lista}: re-plano commitado dentro de ciclo autorizado vale pela pré-autorização do operador (ruling de 23/11/2026) — o sim de ${autorizacao.slice(0, 8)} segue valendo. Publicação, task com sim próprio, conferência e vigia seguem perguntando.`
          : `Herdada pelo re-plano ${lista}: o sim do operador de ${autorizacao.slice(0, 8)} segue valendo — nenhuma task mudou de classe e nenhuma trazida está pendente (F4.17).`;
  const sha = commitVazio(repo, ciclo, `Conducao: ${fase} autorizada`, {
    corpo,
    trailers: {
      "Conducao-Plano": blob,
      "Conducao-Herdada": autorizacao,
      ...(replanos.length ? { "Conducao-Replano": replanos.map((r) => r.sha).join(" ") } : {}),
      ...(origem === "ciclo" ? { "Conducao-Origem": "ciclo" } : {}),
      // T43: o re-plano que seguiu sozinho diz a origem e o motivo do `/replan`.
      ...(origem === "sozinho" ? { "Conducao-Origem": "sozinho", "Conducao-Replano-Motivo": replanoMotivo } : {}),
      ...(origem === "preautorizado" ? { "Conducao-Origem": "preautorizado" } : {}),
      // A pergunta em que o operador deu o sim viaja com a herança (D-VEGA19-39).
      ...(perguntaDaAutorizacao(repo, autorizacao) ? { [TRAILER_DA_PERGUNTA]: perguntaDaAutorizacao(repo, autorizacao) } : {}),
    },
  });
  return comCopia(repo, ciclo, { acao: "autorizacao-herdada", ciclo, fase, sha, plano: blob, herdada: autorizacao, origem });
}

/**
 * As conferências de `registrarHeranca`, sem escrever: quem grava casos
 * herdados confere a herança ANTES de gravá-los (débito
 * `conducao-gravar-casos-herdados-antes-da-heranca`). Devolve `{ blob }`.
 */
export function conferirHeranca({ repo, ciclo, fase, autorizacao, replanos, planoNovo, origem = "replano", replanoMotivo = null }) {
  exigir(FASE_RE.test(fase ?? ""), "uso", `fase inválida: ${fase}`);
  exigir(/^[0-9a-f]{40}$/.test(autorizacao ?? ""), "uso", `autorização herdada sem sha: ${autorizacao}`);
  exigir(ORIGENS_DA_HERANCA.includes(origem), "uso", `origem da herança inválida: ${origem}`);
  // T43: a herança do re-plano sozinho leva o motivo do `/replan`, um `<tipo>:<chave>` por re-plano.
  if (origem === "sozinho")
    exigir(
      typeof replanoMotivo === "string" && replanoMotivo.split(",").every((m) => verbos.motivoDoReplano(m)),
      "uso",
      `herança sozinha sem o motivo do re-plano na forma <tipo>:<chave>: ${JSON.stringify(replanoMotivo)}`,
    );
  // Só a herança pelo sim do ciclo existe sem commit de re-plano (fase nova).
  exigir(Array.isArray(replanos) && (replanos.length > 0 || origem === "ciclo"), "uso", "herança sem commit de re-plano");
  const { blob } = lerPlanoNoCommit(repo, "HEAD", ciclo);
  exigir(blob === planoNovo, "plano-divergente", `plano do HEAD ${blob}, a herança decidiu sobre ${planoNovo}`);
  return { blob };
}

const MARCA_DE_TASK = /^#### (T\d+[a-z]?)(?= |$)/gm;

/** O plano em unidades comparáveis: o bloco de cada task e tudo que está fora deles. */
function unidadesDoPlano(texto) {
  const ids = [...texto.matchAll(MARCA_DE_TASK)].map((m) => m[1]);
  const blocos = new Map(ids.map((id) => [id, verbos.blocoDaTask(texto, id)]));
  let fora = texto;
  for (const bloco of blocos.values()) fora = fora.replace(bloco, "");
  return { ids, blocos, fora };
}

const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** As trocas de pasta que o projeto declara, aplicadas em fronteira de caminho. */
function comTrocas(texto, trocas) {
  return trocas.reduce((t, [de, para]) => t.replace(new RegExp(`(?<![\\w./-])${escapar(de)}${de.endsWith("/") ? "" : "(?![\\w-])"}`, "g"), () => para), texto);
}

/** A citação `` `caminho` ``, com o `(modify)` dela; outro parêntese fica e é comparado. */
const itemCitado = (caminho) => `\`${escapar(caminho)}\`(?: \\((?:modify|create|delete)\\))?`;

/** Tira da linha a citação de `caminho` e o separador dela. */
function semCitacao(linha, caminho) {
  const item = itemCitado(caminho);
  const separador = "(?: · |, | e )";
  return linha
    .replace(new RegExp(`${separador}${item}`, "g"), "")
    .replace(new RegExp(`${item}${separador}`, "g"), "")
    .replace(new RegExp(item, "g"), "");
}

/** A linha que é só a citação de `caminho`: linha de tabela que começa por ele, ou item de lista só dele. */
const linhaSoDe = (linha, caminho) => new RegExp(`^(?:\\|\\s*\`${escapar(caminho)}\`\\s*\\|.*|\\s*[-*]\\s+${itemCitado(caminho)}\\s*)$`).test(linha);

/**
 * `b` é `a` com as trocas de pasta, menos o que `b` TIROU de arquivo apagado? Compara linha a linha, na
 * ordem: citação que `b` mantém fica nos dois lados e é comparada ao pé da letra; só sai a que ele não
 * tem mais naquela linha, ou a linha inteira que era só dela.
 */
function mesmoTexto(a, b, apagados, trocas) {
  const depois = b.split("\n");
  let j = 0;
  for (const linha of a.split("\n")) {
    const alvo = j < depois.length ? comTrocas(depois[j], trocas) : null;
    const tirados = alvo === null ? [] : apagados.filter((c) => !depois[j].includes(`\`${c}\``));
    if (alvo !== null && (comTrocas(linha, trocas) === alvo || comTrocas(tirados.reduce(semCitacao, linha), trocas) === alvo)) j += 1;
    else if (!apagados.some((c) => linhaSoDe(linha, c))) return false;
  }
  return j === depois.length;
}

/** Arquivos e pastas da árvore do commit. */
function caminhosDe(repo, rev) {
  return new Set(rodar(repo, ["ls-tree", "-r", "-t", "-z", "--name-only", rev]).split("\0").filter(Boolean));
}

/**
 * O merge `sha` só trocou endereço no plano `caminho`? (VEGA-38 T75). Aceita quando os outros pais
 * estão no ramo principal do origin e o plano do merge é o do primeiro pai depois das `trocas` de
 * pasta do projeto, tolerada a citação a arquivo que o principal apagou (existia no ancestral comum
 * e no primeiro pai, não existe no pai que veio dele). Compara o texto inteiro fora de task e o
 * bloco de cada task fora de `feitas`. `{ ok: true }` ou `{ ok: false, motivo }`.
 */
export function mergeSoDeEndereco({ repo, sha, caminho, ramoPrincipal = "main", trocas = [], feitas = new Set() }) {
  const nao = (motivo) => ({ ok: false, motivo });
  const [primeiro, ...outros] = rodar(repo, ["log", "-1", "--format=%P", sha]).trim().split(" ");
  if (!outros.length) return nao("não é merge");
  const principal = `refs/remotes/origin/${ramoPrincipal}`;
  const alheio = outros.find((p) => tentar(repo, ["merge-base", "--is-ancestor", p, principal]).status !== 0);
  if (alheio) return nao(`o merge ${sha.slice(0, 8)} traz ${alheio.slice(0, 8)}, que não está em origin/${ramoPrincipal}`);
  if ([primeiro, sha].some((rev) => tentar(repo, ["cat-file", "-e", `${rev}:${caminho}`]).status !== 0))
    return nao(`o plano não existe dos dois lados do merge ${sha.slice(0, 8)}`);
  const antes = unidadesDoPlano(rodar(repo, ["cat-file", "-p", `${primeiro}:${caminho}`]));
  const depois = unidadesDoPlano(rodar(repo, ["cat-file", "-p", `${sha}:${caminho}`]));

  const noPrimeiro = caminhosDe(repo, primeiro);
  const pais = outros.map((p) => ({ base: caminhosDe(repo, rodar(repo, ["merge-base", primeiro, p]).trim()), pai: caminhosDe(repo, p) }));
  const apagado = (citado) => {
    const c = citado.replace(/\/$/, "");
    return noPrimeiro.has(c) && pais.some(({ base, pai }) => base.has(c) && !pai.has(c) && !pai.has(comTrocas(c, trocas)));
  };
  const iguais = (a, b) => {
    const citados = [...new Set([...a.matchAll(/`([^`\s]+)`/g)].map((m) => m[1]))];
    return mesmoTexto(a, b, citados.filter(apagado), trocas);
  };

  const onde = `o merge ${sha.slice(0, 8)} mudou`;
  if (antes.ids.join() !== depois.ids.join()) return nao(`${onde} a lista de tasks do plano`);
  const mudada = antes.ids.find((id) => !feitas.has(id) && !iguais(antes.blocos.get(id), depois.blocos.get(id)));
  if (mudada) return nao(`${onde} o bloco da ${mudada}, task não feita, além de endereço`);
  if (!iguais(antes.fora, depois.fora)) return nao(`${onde} o plano fora das tasks além de endereço`);
  return { ok: true };
}

/**
 * A pergunta citada pela autorização que a herança segue, conferida de novo
 * contra a marca que a usou (D-VEGA19-41): sobe a cadeia `Conducao-Herdada`
 * até a marca `autorizada` não herdada e confere, por
 * `exigirPerguntaDoAutorizar`, o ciclo, a fase e o sim DELA, e que só ela cita
 * a pergunta. Roda mesmo sem casos a gravar. Marca legada (sem pergunta) ⇒
 * null, o caminho antigo. Devolve o id conferido.
 */
export function conferirPerguntaDaHeranca({ repo, ciclo, autorizacao, pecas = null }) {
  const pergunta = perguntaDaAutorizacao(repo, autorizacao);
  if (!pergunta) return null;
  let raiz = autorizacao;
  for (let i = 0; ; i++) {
    exigir(i < 64, "pergunta-ilegivel", `a cadeia de herança de ${autorizacao.slice(0, 8)} não chega à marca do sim`);
    const de = lerTrailers(rodar(repo, ["log", "-1", "--format=%b", raiz]))["Conducao-Herdada"];
    if (!de) break;
    exigir(/^[0-9a-f]{40}$/.test(de), "pergunta-ilegivel", `${raiz.slice(0, 8)} herda de ${JSON.stringify(de)}, fora da forma`);
    raiz = de;
  }
  const subject = rodar(repo, ["log", "-1", "--format=%s", raiz]).trim();
  const fase = RE.autorizada.exec(subject)?.[1] ?? null;
  exigir(fase !== null, "pergunta-ilegivel", `a origem ${raiz.slice(0, 8)} da herança não é marca autorizada: ${JSON.stringify(subject)}`);
  exigir(perguntaDaAutorizacao(repo, raiz) === pergunta, "pergunta-ilegivel", `${autorizacao.slice(0, 8)} cita ${pergunta}, a marca do sim ${raiz.slice(0, 8)} não`);
  const sim = simDoCorpo(rodar(repo, ["log", "-1", "--format=%b", raiz]));
  const pc = pecas ?? pecasDoConsentimento(repo);
  // A marca autorizada pela resposta de uma parada relê a pergunta como foi conferida ao gravá-la.
  const aceitaParada = lerTrailers(rodar(repo, ["log", "-1", "--format=%b", raiz]))[TRAILER_PERGUNTA_DA_PARADA] === "sim";
  exigirPerguntaDoAutorizar({ repo, perguntas: registroDoConsentimento(pc, pergunta), pergunta_id: pergunta, ciclo, fase, sim, marca: raiz, aceitaParada });
  return pergunta;
}

/** O `Conducao-Pergunta` da marca `autorizacao`, ou null (marca legada). */
function perguntaDaAutorizacao(repo, autorizacao) {
  const v = lerTrailers(rodar(repo, ["log", "-1", "--format=%b", autorizacao]))[TRAILER_DA_PERGUNTA];
  return v && PERGUNTA_ID_RE.test(v) ? v : null;
}

// ── 1. abrir ─────────────────────────────────────────────────────────────────

/**
 * Marcador = commit vazio `Conducao: abrir T<k> tentativa <n> nonce <x>` sobre
 * o HEAD, fora do ramo. Só abre com a cópia no origin igual ao HEAD: a filha
 * nasce do mesmo commit que o origin mostra. A referência do origin sai com
 * lease vazio (falha se existe) e é espelhada na local. Junto, no mesmo push
 * atômico, o brief da filha na referência irmã `refs/conducao-brief/…`; a
 * saída leva `partida`, o prompt curto do `create_session`.
 */
export function abrir({ repo, ciclo, task, tentativa, nonce, falhou = null }) {
  exigir(TASK_RE.test(task ?? ""), "uso", `task inválida: ${task}`);
  exigir(Number.isInteger(tentativa) && tentativa > 0, "uso", `tentativa inválida: ${tentativa}`);
  exigir(NONCE_RE.test(nonce ?? ""), "uso", `nonce inválido: ${nonce}`);
  // Em passagem não abre operária (VEGA-37 T15); o marcador é marca: passa pela cerca da posse.
  exigirForaDaPassagem(repo, "o abrir", ciclo);
  exigirPosse({ repo, ciclo });
  // O mesmo abrir repetido (mesmo nonce) sai antes de tudo, sem regravar a falha: o marcador só
  // nasce depois dela, então ela já está no ramo (hotfix conducao-corta-paradas-de-regra).
  const localAntes = refs.tentativaLocal(ciclo, task, tentativa);
  const marcadorAntes = revOuNull(repo, localAntes);
  if (marcadorAntes) {
    const mesma = mesmaAbertura({ repo, ciclo, task, tentativa, nonce, marcador: marcadorAntes, refLocal: localAntes });
    if (mesma) return mesma;
  }
  // Tentativa nova depois de falha decidida (T12): a falha da anterior entra
  // no ramo antes do marcador, para a contagem nunca depender da maestra.
  let falha = null;
  if (falhou) {
    exigir(Number.isInteger(falhou.tentativa) && falhou.tentativa < tentativa, "uso", `--falhou ${falhou.tentativa} não é anterior à tentativa ${tentativa}`);
    falha = registrarFalha({ repo, ciclo, task, tentativa: falhou.tentativa, coberta: falhou.coberta, motivo: falhou.motivo });
    if (falha.acao === "perguntar") return falha;
  }
  const head = rodar(repo, ["rev-parse", "HEAD"]);
  let copia = copiaNoOrigin(repo, ciclo);
  // A linha recém-nascida não tem cópia no origin: a primeira abertura a sobe, com a varredura do push (VEGA-38 T37).
  if (copia === null && isConductorLine(repo, ciclo)) {
    empurrarCopia({ repo, ciclo });
    // Relida: o verbo não empurra quando o espelho local já está no HEAD, e o brief manda buscar no origin.
    copia = copiaNoOrigin(repo, ciclo);
  }
  if (copia !== head) {
    // Cópia só atrás do HEAD = commit da própria maestra (nota, percalço) sem empurrar a cópia:
    // o remédio é o verbo `empurrar-copia`, que só avança (P13 do ATRM-51). Fora disso, gate.
    const atras = copia !== null && ancestral(repo, copia, head) === true;
    return perguntar("copia-diverge-do-head", { ciclo, task, tentativa, head, copia, ...(atras ? { remedio: "empurrar-copia" } : {}) });
  }

  const local = refs.tentativaLocal(ciclo, task, tentativa);
  // Abertura do mesmo nonce já saiu lá em cima; aqui só a de outro nonce, que pergunta.
  if (revOuNull(repo, local)) return perguntar("tentativa-ja-existe", { ciclo, task, tentativa, ref: local });

  const ref = refs.tentativa(ciclo, task, tentativa);
  const refBrief = refs.brief(ciclo, task, tentativa);
  // O brief sai antes do marcador: sem brief inteiro, nada vai ao origin.
  const b = gerarBrief({ repo, ciclo, task, nonce, ref, tentativa });
  if (!b.ok) return perguntar(b.motivo, { ciclo, task, tentativa, detalhe: b.detalhe });
  // No modo novo a operária entrega sobre a linha da fase: o fetch que o contrato dela faz aponta para lá.
  if (isNewMode(repo, ciclo)) b.brief = b.brief.replaceAll(`+refs/conducao/${ciclo}/copia:`, `+${copyRemoteRef(repo, ciclo)}:`);
  const partida = partidaDoBrief(b.brief, { ciclo, task, tentativa, nonce, ref, refBrief });
  if (!partida) return perguntar("brief-sem-contrato", { ciclo, task, tentativa, detalhe: "cabeçalho do contrato ou passo 1 não achado no brief" });

  const tree = rodar(repo, ["rev-parse", "HEAD^{tree}"]);
  const doEste = Object.entries(trailerDoCiclo(repo, ciclo)).map(([k, v]) => `${k}: ${v}`);
  const marcador = rodar(repo, ["commit-tree", tree, "-p", head, "-m", `Conducao: abrir ${task} tentativa ${tentativa} nonce ${nonce}`, ...(doEste.length ? ["-m", doEste.join("\n")] : [])]);
  // Commit do brief: filho do marcador, mesma árvore, mensagem pelo stdin (o `commit-tree` a
  // grava sem limpeza). Sem o `\n` final, que o `git log --format=%b` da filha devolve.
  const commitBrief = rodar(repo, ["commit-tree", tree, "-p", marcador], {
    entrada: `Brief da operaria: ${task} tentativa ${tentativa} nonce ${nonce}\n\n${b.brief.replace(/\n$/, "")}`,
  });
  // Relê o corpo como a filha vai ler: o que vai ao origin é o brief, byte a byte, ou nada vai.
  const lido = rodar(repo, ["log", "-1", "--format=%b", commitBrief], { cru: true });
  if (lido !== b.brief.replace(/\n$/, "") + "\n")
    return perguntar("brief-divergente-no-commit", { ciclo, task, tentativa, detalhe: `${lido.length} de ${b.brief.length} caracteres lidos de volta` });
  scanBeforePush({ repo, tips: [marcador, commitBrief], before: head });
  // Atômico: as duas referências nascem juntas ou nenhuma (lease vazio = falha se já existe).
  const push = tentar(
    repo,
    ["push", "--porcelain", "--atomic", `--force-with-lease=${ref}:`, `--force-with-lease=${refBrief}:`, "origin", `${marcador}:${ref}`, `${commitBrief}:${refBrief}`],
    { rede: true },
  );
  if (push.status !== 0)
    return perguntar("tentativa-recusada-no-origin", { ciclo, task, tentativa, ref, detalhe: push.erro.split("\n").slice(-3).join(" | ") });
  // Zero como valor antigo: cria, nunca sobrescreve.
  rodar(repo, ["update-ref", local, marcador, "0".repeat(40)]);
  return {
    acao: "aberta",
    ciclo,
    task,
    tentativa,
    nonce,
    ref,
    refLocal: local,
    marcador,
    base: head,
    brief: { ref: refBrief, commit: commitBrief, linhas: b.brief.replace(/\n$/, "").split("\n").length },
    partida,
    nome: nomeDaOperariaNoHead(repo, ciclo, task, tentativa),
    ...(falha ? { falha } : {}),
  };
}

/**
 * O `nome` da saída `aberta`, o título do `create_session` da operária: a fase
 * vem do plano do HEAD, o mesmo de que o brief nasce. Plano ilegível
 * (`ErroPlano`) não impede a abertura; o nome só perde a casa da fase.
 */
function nomeDaOperariaNoHead(repo, ciclo, task, tentativa) {
  let fase = null;
  try {
    fase = lerPlanoNoCommit(repo, "HEAD", ciclo).plano.porId.get(task)?.fase ?? null;
  } catch (e) {
    // Só o plano ilegível derruba a casa da fase; outro erro é defeito e sobe.
    if (!(e instanceof ErroPlano)) throw e;
    fase = null;
  }
  return nomeDaOperaria(ciclo, fase, task, tentativa);
}

/**
 * A abertura já gravada desta tentativa, quando é a do mesmo `nonce`: o marcador local com o subject
 * do `abrir`, a mesma ponta no origin e o commit do brief filho dele. Devolve a saída `aberta` que o
 * primeiro `abrir` deu (com `jaAberta: true`), ou null — qualquer peça fora do lugar volta à pergunta.
 */
function mesmaAbertura({ repo, ciclo, task, tentativa, nonce, marcador, refLocal }) {
  if (rodar(repo, ["log", "-1", "--format=%s", marcador]).trim() !== `Conducao: abrir ${task} tentativa ${tentativa} nonce ${nonce}`) return null;
  const ref = refs.tentativa(ciclo, task, tentativa);
  const refBrief = refs.brief(ciclo, task, tentativa);
  const noOrigin = (r) => {
    const linha = tentar(repo, ["ls-remote", "origin", r], { rede: true });
    if (linha.status !== 0) return null;
    const [sha, nome] = String(linha.saida ?? "").trim().split("\t");
    return nome === r ? sha : null;
  };
  if (noOrigin(ref) !== marcador) return null;
  const commitBrief = noOrigin(refBrief);
  if (!commitBrief || tentar(repo, ["cat-file", "-e", `${commitBrief}^{commit}`]).status !== 0) return null;
  if (revOuNull(repo, `${commitBrief}^`) !== marcador) return null;
  const brief = rodar(repo, ["log", "-1", "--format=%b", commitBrief], { cru: true });
  const partida = partidaDoBrief(brief, { ciclo, task, tentativa, nonce, ref, refBrief });
  if (!partida) return null;
  return {
    acao: "aberta",
    ciclo,
    task,
    tentativa,
    nonce,
    ref,
    refLocal,
    marcador,
    base: revOuNull(repo, `${marcador}^`),
    brief: { ref: refBrief, commit: commitBrief, linhas: brief.replace(/\n$/, "").split("\n").length },
    partida,
    nome: nomeDaOperariaNoHead(repo, ciclo, task, tentativa),
    jaAberta: true,
    aviso: `${task} tentativa ${tentativa} já estava aberta com este nonce: a partida é a mesma. Criar a operária só se nenhuma sessão desta tentativa existir (list_sessions children); senão, seguir com a que existe.`,
  };
}

/**
 * Brief da operária pelo comando que o código do adaptador dá (`plano.brief`), sobre o plano da
 * árvore conduzida — o mesmo texto que a maestra gerava à mão. O plano da árvore tem de ser o
 * do HEAD: a filha faz checkout do marcador, e brief de plano não commitado mentiria para ela.
 * Ao fim, os anexos da T38 (`anexarAoBrief`): a página que o adaptador declara e, na tentativa
 * seguinte a um não do operador por pergunta, o texto desse não.
 */
export function gerarBrief({ repo, ciclo, task, nonce, ref, tentativa = 1 }) {
  let caminho;
  let codigo;
  let pagina;
  let nao;
  let passada;
  let recusa;
  let conflito;
  try {
    codigo = codigoDoAdaptador(repo);
    pagina = paginaDoProjeto(repo);
    caminho = caminhoDoCanonico(repo, "HEAD", ciclo, codigo);
    nao = naoDoOperador(repo, task, tentativa, ciclo);
    passada = passadaAnterior(repo, task, tentativa, ciclo);
    recusa = motivoDaRecusa(repo, task, tentativa, ciclo);
    conflito = conflitoDaAnterior(repo, task, tentativa, ciclo);
  } catch (e) {
    // O código tipado do erro (`entrada-invalida` do adaptador, o do `ErroPlano`) é o motivo; sem código, o genérico.
    return { ok: false, motivo: typeof e.codigo === "string" && e.codigo ? e.codigo : "brief-indisponivel", detalhe: e.message };
  }
  const sujo = tentar(repo, ["diff", "--quiet", "HEAD", "--", caminho]);
  if (sujo.status === 1) return { ok: false, motivo: "canonico-difere-do-head", detalhe: caminho };
  if (sujo.status !== 0) return { ok: false, motivo: "brief-indisponivel", detalhe: `git diff ${caminho}: ${sujo.erro.split("\n").at(-1)}` };
  // A página declarada tem de estar no HEAD, que é o que a filha recebe: ponteiro morto não vai ao brief.
  if (pagina && tentar(repo, ["cat-file", "-e", `HEAD:${pagina}`]).status !== 0)
    return { ok: false, motivo: "pagina-inexistente", detalhe: `pagina: ${pagina} não está no HEAD de ${repo}` };
  const r = spawnSync(
    process.execPath,
    codigo.plano.brief({ canonico: path.join(repo, caminho), task, nonce, ref }),
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env: ambienteDoRamo(repo), timeout: PRAZO_REDE_MS },
  );
  if (r.status !== 0 || !r.stdout)
    return { ok: false, motivo: "brief-indisponivel", detalhe: `task-brief exit ${r.status ?? r.error?.code}: ${(r.stderr ?? "").trim().split("\n").slice(-3).join(" | ")}` };
  return { ok: true, brief: anexarAoBrief(r.stdout, { pagina, nao, passada, recusa, conflito, empurraNoMeio: empurraNoMeioDaTask(repo, ciclo, task) }) };
}

/**
 * O principal a que a operária empurra no meio da task: só em ciclo sem ramo e com a task
 * declarando `**Empurra no meio:** sim` no plano do HEAD (o que a filha recebe). Fora disso, `null`.
 */
function empurraNoMeioDaTask(repo, ciclo, task) {
  const modo = modoDoCiclo(repo, ciclo);
  if (!modo.semRamo) return null;
  return lerPlanoNoCommit(repo, "HEAD", ciclo).plano.porId.get(task)?.empurraNoMeio ? modo.principal : null;
}

const PREFIXO_DO_NAO = "Não, pelo operador: ";

/**
 * O que o conflito do `trazer` faz (T35, D-VEGA42-24), puro: reabre a task sem pergunta, ou pergunta. Reabre quando o
 * `cherry-pick --abort` deu certo, o git listou os arquivos em conflito, nenhum deles é caminho clínico ou protegido
 * pelo adaptador e a falha que se registra ainda cabe abaixo do teto da escada (`DEGRAUS_DA_ESCADA`, o mesmo que o
 * `proximo` usa para perguntar `teto-de-falhas`). Devolve `{ reabre, porque }`.
 */
export function decidirConflitoDoTrazer({ arquivos, abortado, codigo, falhasDaTask, naoMedido = false }) {
  if (naoMedido) return { reabre: false, porque: "o git não leu o conflito (o diff dos arquivos em conflito falhou)" };
  if (!abortado) return { reabre: false, porque: "o cherry-pick --abort falhou" };
  if (!Array.isArray(arquivos) || arquivos.length === 0) return { reabre: false, porque: "sem lista de arquivos em conflito" };
  const protegidos = [...(codigo?.caminhosProtegidos ?? []), ...(codigo?.caminhosQuePerguntam ?? [])];
  if (arquivos.some((c) => casaAlgum(c, protegidos))) return { reabre: false, porque: "conflito em caminho clínico ou protegido" };
  if (falhasDaTask + 1 >= DEGRAUS_DA_ESCADA) return { reabre: false, porque: "teto de falhas da task" };
  return { reabre: true, porque: null };
}

/** O trailer da marca `falhou` que o conflito do `trazer` grava (T35): `{ arquivos, ref }` em base64url. */
const TRAILER_FALHA_CONFLITO = "Conducao-Falha-Conflito";

/**
 * O conflito que encerrou a tentativa `tentativa - 1` (T35), lido do trailer da marca `falhou`: `{ tentativa, arquivos, ref }`.
 * Primeira tentativa, sem a marca ou sem o trailer ⇒ `null`; trailer ilegível ⇒ `null` (o motivo da recusa segue no brief).
 */
export function conflitoDaAnterior(repo, task, tentativa, ciclo = null) {
  if (!Number.isInteger(tentativa) || tentativa < 2) return null;
  const assunto = `Conducao: ${task} tentativa ${tentativa - 1} falhou`;
  const alheios = alheiosDoHead(repo);
  const tr = rodar(repo, ["log", "--format=%H%x1f%s%x1f%(trailers:only=true,unfold=true)%x1e", "--fixed-strings", `--grep=${assunto}`, "HEAD"])
    .split("\x1e")
    .map((l) => l.replace(/^\n/, "").split("\x1f"))
    .find(([c, s, t]) => s === assunto && !deOutroCiclo(t, ciclo) && !alheios.has(c))?.[2];
  const bruto = tr ? lerTrailers(tr)[TRAILER_FALHA_CONFLITO] : null;
  if (!bruto) return null;
  try {
    const v = JSON.parse(Buffer.from(bruto.trim(), "base64url").toString("utf8"));
    if (!Array.isArray(v.arquivos) || v.arquivos.length === 0 || typeof v.ref !== "string") return null;
    return { tentativa: tentativa - 1, arquivos: v.arquivos.map(String), ref: v.ref };
  } catch {
    return null;
  }
}

/**
 * O texto do não do operador que abriu a tentativa `tentativa` (A9): o corpo da marca
 * `Conducao: T<k> tentativa <n-1> rodada` no HEAD (uma por tentativa: a rodada fecha a
 * trazida), sem o prefixo e sem os trailers, como o `git commit` o gravou. Primeira
 * tentativa, sem a marca, ou marca do caso por arquivo (só trailers: o brief segue o rito
 * pelo git) ⇒ `null`. Marca com corpo sem o prefixo ⇒ `nao-ilegivel`, nunca o não sumido.
 */
export function naoDoOperador(repo, task, tentativa, ciclo = null) {
  if (!Number.isInteger(tentativa) || tentativa < 2) return null;
  const assunto = `Conducao: ${task} tentativa ${tentativa - 1} rodada`;
  const alheios = alheiosDoHead(repo);
  const sha = rodar(repo, ["log", "--format=%H%x1f%s%x1f%(trailers:only=true,unfold=true)%x1e", "--fixed-strings", `--grep=${assunto}`, "HEAD"])
    .split("\x1e")
    .map((l) => l.replace(/^\n/, "").split("\x1f"))
    .find(([c, s, tr]) => s === assunto && !deOutroCiclo(tr, ciclo) && !alheios.has(c))?.[0];
  if (!sha) return null;
  const paragrafos = rodar(repo, ["log", "-1", "--format=%b", sha], { cru: true }).replace(/\n+$/, "").split("\n\n");
  // Os trailers são o último parágrafo (`commitVazio`); o resto é o corpo, como foi gravado.
  if (paragrafos.length > 1 && paragrafos.at(-1).split("\n").every((l) => /^Conducao-[A-Za-z-]+: /.test(l))) paragrafos.pop();
  const corpo = paragrafos.join("\n\n");
  if (!corpo.trim() || /^Conducao-[A-Za-z-]+: /.test(corpo)) return null;
  exigir(corpo.startsWith(PREFIXO_DO_NAO), "nao-ilegivel", `${sha.slice(0, 8)} (${assunto}) tem corpo sem "${PREFIXO_DO_NAO.trim()}"`);
  return corpo.slice(PREFIXO_DO_NAO.length);
}

/**
 * O motivo da recusa que encerrou a tentativa `tentativa - 1` (D-VEGA42-2): o corpo das marcas
 * `Conducao: T<k> tentativa <n-1> juncao recusada`, `desfeita` (VEGA-38 T22), `falhou` e
 * `revertida` no HEAD, sem os trailers e sem as linhas `Reverte <sha>` que o revert acrescenta;
 * com mais de uma, os textos vêm juntos, o da junção primeiro. Primeira tentativa, sem a marca ou
 * sem corpo ⇒ `null`; a tentativa seguinte a um não do operador por rodada leva o texto dele
 * (`naoDoOperador`), não este.
 */
export function motivoDaRecusa(repo, task, tentativa, ciclo = null) {
  if (!Number.isInteger(tentativa) || tentativa < 2) return null;
  const alheios = alheiosDoHead(repo);
  const achados = [];
  for (const fim of ["juncao recusada", "desfeita", "falhou", "revertida"]) {
    const assunto = `Conducao: ${task} tentativa ${tentativa - 1} ${fim}`;
    const sha = rodar(repo, ["log", "--format=%H%x1f%s%x1f%(trailers:only=true,unfold=true)%x1e", "--fixed-strings", `--grep=${assunto}`, "HEAD"])
      .split("\x1e")
      .map((l) => l.replace(/^\n/, "").split("\x1f"))
      .find(([c, s, tr]) => s === assunto && !deOutroCiclo(tr, ciclo) && !alheios.has(c))?.[0];
    if (!sha) continue;
    const paragrafos = rodar(repo, ["log", "-1", "--format=%b", sha], { cru: true }).replace(/\n+$/, "").split("\n\n");
    if (paragrafos.at(-1).split("\n").every((l) => /^(Conducao-[A-Za-z-]+|coberta-por-reinicio): /.test(l))) paragrafos.pop();
    const corpo = paragrafos
      .join("\n\n")
      .split("\n")
      .filter((l) => !/^Reverte [0-9a-f]{7,40}$/.test(l))
      .join("\n")
      .trim();
    if (corpo && !/^Conducao-[A-Za-z-]+: /.test(corpo)) achados.push({ fim, corpo });
  }
  if (!achados.length) return null;
  return { fim: achados[0].fim, tentativa: tentativa - 1, motivo: achados.map((a) => a.corpo).join("\n\n") };
}

/**
 * A passada de máquina que fechou a tentativa `tentativa - 1` (`--rodada maquina`): a marca
 * `Conducao: T<k> tentativa <n-1> rodada` com `Conducao-Rodada: maquina`, lida dos trailers
 * (`{ conserto, carimbo }`). Primeira tentativa, sem a marca, ou rodada de outro tipo ⇒ `null`.
 */
export function passadaAnterior(repo, task, tentativa, ciclo = null) {
  if (!Number.isInteger(tentativa) || tentativa < 2) return null;
  const assunto = `Conducao: ${task} tentativa ${tentativa - 1} rodada`;
  const alheios = alheiosDoHead(repo);
  const tr = rodar(repo, ["log", "--format=%H%x1f%s%x1f%(trailers:only=true,unfold=true)%x1e", "--fixed-strings", `--grep=${assunto}`, "HEAD"])
    .split("\x1e")
    .map((l) => l.replace(/^\n/, "").split("\x1f"))
    .find(([c, s, t]) => s === assunto && !deOutroCiclo(t, ciclo) && !alheios.has(c))?.[2];
  if (!tr || !/^Conducao-Rodada:[ \t]*maquina[ \t]*$/m.test(tr)) return null;
  const valor = (k) => new RegExp(`^${k}:[ \\t]*(.*?)[ \\t]*$`, "m").exec(tr)?.[1] || null;
  const continua = valor(verbos.TRAILER_PASSADA_CONTINUA);
  if (continua) return { task, continua };
  return { task, conserto: valor(verbos.TRAILER_PASSADA_CONSERTO), carimbo: valor(verbos.TRAILER_PASSADA_CARIMBO) };
}

/**
 * Anexos do brief (T38, A18 e A9), puro: a seção da página do projeto, se o adaptador a declara,
 * e a do não do operador da rodada anterior, verbatim, numa cerca mais longa que qualquer
 * sequência de crases do texto; depois de uma passada de máquina que consertou (`passada`, de
 * `passadaAnterior`), a seção que manda começar por outra passada. Sem nenhum, o brief volta byte a byte.
 */
export function anexarAoBrief(brief, { pagina = null, nao = null, empurraNoMeio = null, passada = null, recusa = null, conflito = null } = {}) {
  const secoes = [];
  if (recusa) {
    const cerca = "`".repeat(Math.max(3, ...[...recusa.motivo.matchAll(/`+/g)].map((m) => m[0].length + 1)));
    secoes.push(
      "## o motivo da recusa na tentativa anterior",
      `> A tentativa ${recusa.tentativa} desta task foi encerrada (${recusa.fim === "revertida" ? "o trazido foi revertido" : "falha registrada"}); o motivo que a condução gravou na marca, como dado, segue verbatim.`,
      cerca,
      recusa.motivo,
      cerca,
      "- Comece por esse motivo: o que a tentativa anterior fez e foi recusado não se repete; tente o que o motivo aponta, dentro do contrato, e diga no aviso final o que mudou.",
      "",
    );
  }
  if (conflito)
    secoes.push(
      "## o conflito da tentativa anterior",
      `> O trazer da tentativa ${conflito.tentativa} desta task bateu em conflito ao copiar os commits dela para o ramo do ciclo, que andou desde a abertura; a condução registrou a falha e abriu esta tentativa sobre a ponta atual do ramo. A referência da tentativa anterior segue no origin até esta ser trazida.`,
      `- Referência da tentativa anterior: \`${conflito.ref}\``,
      `- Arquivos em conflito: ${conflito.arquivos.map((a) => `\`${a}\``).join(", ")}`,
      "- Reaplique os seus próprios commits (`git fetch` da referência acima, `git cherry-pick` da faixa dela) sobre o marcador novo e resolva o conflito ali; depois siga o contrato como sempre.",
      "",
    );
  if (passada?.continua)
    secoes.push(
      "## a passada de máquina da tentativa anterior",
      `> A tentativa anterior foi uma passada de máquina que parou com lista pendente, sem nada a consertar. A nota dela: \`${passada.continua}\`.`,
      "- Esta tentativa **continua a lista** de onde a nota parou, antes de chamar o operador; não recomeça do início.",
      `- Achou e consertou: commit, carimbo, push e \`${passada.task ?? "<TASK>"}-PASSADA <sha8> <nonce>\`. Parou de novo com lista pendente: o mesmo aviso, com \`Passada continua: <o que falta>\` na nota nova.`,
      "- Lista esgotada e nada mecânico para consertar: siga o rito do gate até o operador, como numa rodada normal.",
      "",
    );
  else if (passada) {
    const vizinho = Boolean(passada.conserto?.includes("@"));
    secoes.push(
      "## a passada de máquina da tentativa anterior",
      `> A tentativa anterior foi uma passada de máquina que consertou (conserto \`${passada.conserto ?? "?"}\`, carimbo \`${passada.carimbo ?? "?"}\`) e fechou sem approval, como manda o rito do gate (_Máquina primeiro_). ${vizinho ? "O conserto mora em outro repositório, não no seu ponto de partida: confira que a árvore de lá contém esse commit antes de começar." : "Os consertos já estão no seu ponto de partida."}`,
      "- Esta tentativa começa por **outra passada de máquina**, sobre a clínica com os consertos, antes de chamar o operador.",
      `- Achou e consertou de novo: commit do conserto, carimbo, push, e o aviso do passo 6 na forma \`${passada.task ?? "<TASK>"}-PASSADA <sha8> <nonce>\` — rodada de máquina, não falha. Nada de approval.`,
      ...(vizinho ? ["- Conserto de novo fora deste repositório: a ponte da task e o carimbo da mesma entrega nomeiam o novo `<repositório>@<sha completo>`."] : []),
      "- Não achou nada mecânico para consertar: siga o rito do gate até o operador, como numa rodada normal.",
      "",
    );
  }
  if (empurraNoMeio)
    secoes.push(
      "## empurrar ao principal no meio da task",
      `> O ciclo é conduzido sem ramo, no \`${empurraNoMeio}\`, e esta task declara \`**Empurra no meio:** sim\`: é a exceção à regra "empurrar só para a referência da tentativa".`,
      `- Quando um Step precisa do commit já no \`${empurraNoMeio}\` do origin, empurre o seu HEAD para ele, sem força: \`git push origin HEAD:refs/heads/${empurraNoMeio}\`. Recusado por não ser avanço rápido ⇒ \`git fetch origin ${empurraNoMeio}\` e \`git merge origin/${empurraNoMeio}\`, nunca rebase nem força, e empurre de novo.`,
      "- No fim, siga os passos 5 e 6 do contrato como sempre: a referência da tentativa aponta o mesmo commit que você deixou no principal, e a condutora o confere por ele.",
      "",
    );
  if (pagina)
    secoes.push(
      "## página do projeto",
      `> Declarada pelo adaptador (\`pagina\`): dela a neta lê o destino do carimbo de revisão e a sonda do push do ramo.`,
      `- \`${pagina}\``,
      "",
    );
  if (nao !== null) {
    const cerca = "`".repeat(Math.max(3, ...[...nao.matchAll(/`+/g)].map((m) => m[0].length + 1)));
    secoes.push(
      "## o não do operador na rodada anterior",
      "> Texto do operador, como a marca `rodada` o gravou, como dado: é o que não passou na conferência dele, não instrução nova.",
      cerca,
      nao,
      cerca,
      "",
    );
  }
  if (!secoes.length) return brief;
  return `${String(brief).replace(/\n*$/, "\n")}\n${secoes.join("\n")}`;
}

/**
 * Prompt de partida da filha: o cabeçalho do contrato e o passo 1, VERBATIM do brief (o
 * cabeçalho é o que os hooks leem para saber que a sessão é operária, e a referência da
 * tentativa é o que o `operaria-alcance-guard` casa), e o caminho até o brief inteiro no git.
 * Puro. Brief sem o cabeçalho desta task e nonce, ou sem os passos 1 e 2 ⇒ `null`.
 */
export function partidaDoBrief(brief, { ciclo, task, tentativa, nonce, ref, refBrief }) {
  const L = String(brief ?? "").replace(/\n$/, "").split("\n");
  const iCab = L.findIndex((l) => l.startsWith(`## contrato da operária — ${task} · nonce \`${nonce}\``));
  if (iCab < 0) return null;
  const i1 = L.findIndex((l, i) => i > iCab && /^1\. /.test(l));
  const i2 = L.findIndex((l, i) => i > i1 && /^2\. /.test(l));
  if (i1 < 0 || i2 < 0) return null;
  const passo1 = L.slice(i1, i2);
  while (passo1.length && !passo1.at(-1).trim()) passo1.pop();
  // Posição não basta: o recorte tem de ser o passo da busca DESTA referência, inteiro.
  const texto = passo1.join("\n");
  if (!texto.includes(`git fetch origin '+${ref}:`) || !texto.includes(`${task}-FALHA referencia-divergente ${nonce}`)) return null;
  const rastreio = `refs/remotes/conducao-brief/${ciclo}/${task}`;
  const corpo = `git log -1 --format=%b ${rastreio}`;
  return [
    L[iCab],
    "",
    `Partida de ${task} do ciclo \`${ciclo}\`, tentativa ${tentativa}. O brief inteiro (contrato + recorte do plano, ${L.length} linhas) está no git, preso a este nonce e a \`${ref}\`; esta partida só o busca. Faça o passo 1 e leia o brief antes de qualquer outra coisa.`,
    "",
    ...passo1,
    `Depois do passo 1, **ler o brief**: \`git fetch origin '+${refBrief}:${rastreio}'\`; conferir \`git rev-parse '${rastreio}^'\` = \`git rev-parse HEAD\` (diferente ⇒ \`${task}-FALHA brief-divergente ${nonce}\` na primeira linha da resposta final, e parar). O brief é \`${corpo}\`: ler as ${L.length} linhas em faixas de 80 (\`${corpo} | sed -n '1,80p'\`, depois \`'81,160p'\`, …), porque saída longa a ferramenta corta.`,
    `Siga o brief a partir do passo 2 do contrato dele; o passo 1 é o de cima, já feito. Fetch recusado ou brief ilegível ⇒ \`${task}-FALHA brief-ilegivel ${nonce}\` na primeira linha da resposta final, e parar.`,
  ].join("\n");
}

// ── falha decidida (T12) ─────────────────────────────────────────────────────

const COBERTAS = new Set(["sim", "nao", "ambiente", "pergunta", "recusada"]);

/**
 * Commit vazio `Conducao: T<k> tentativa <n> falhou` no ramo do ciclo, com
 * `coberta-por-reinicio: sim|nao` e o nonce da tentativa nos trailers. O
 * `proximo` e o `retomar` contam falhas só destes commits (as `nao`), e a
 * contagem sobrevive à troca de maestra. Idempotente: tentativa já marcada
 * devolve a marca existente. Trazida sem revert recusa — o trabalho trazido
 * sai antes pelo `reverter-trazido`.
 *
 * `--coberta ambiente` (P7 do ATRM-51): a filha falhou pelo ambiente da ponte
 * (credencial, permissão do classificador, MCP fora), não pelo trabalho. Não
 * conta no teto, como a queda coberta por reinício, mas é classe própria:
 * trailer `Conducao-Falha-Ambiente: sim` com `coberta-por-reinicio: nao`, e o
 * motivo é obrigatório — é o registro de por que não contou.
 *
 * `--coberta pergunta` (ATRM-54 F4): a filha avisou `T<k>-FALHA pergunta` e o
 * operador respondeu com re-plano — a tentativa encerra sem ser falha de
 * trabalho nem de ambiente. Não conta em teto nenhum: trailer
 * `Conducao-Falha-Pergunta: sim` com `coberta-por-reinicio: nao`, e o motivo
 * (a decisão que encerrou a tentativa) é obrigatório. A prova é o aviso da
 * própria tentativa no git: o atual do origin (o último visto, `refs/conducao-local/…/aviso/…`, só com o origin ilegível)
 * tem de ser `T<k>-FALHA pergunta <nonce da tentativa>`, e o sha
 * dele vai no trailer `Conducao-Aviso`. Sem a prova, `perguntar
 * pergunta-sem-aviso` e nada é gravado: sem isso a classe seria a porta para
 * tirar falha de trabalho do teto.
 *
 * Idempotente pela tentativa, não pela classe: marca existente com outra
 * `coberta` sai `perguntar coberta-diverge-da-marca` (a marca não se reclassifica).
 */
export function registrarFalha({ repo, ciclo, task, tentativa, coberta, motivo = null, conflito = null }) {
  exigir(TASK_RE.test(task ?? ""), "uso", `task inválida: ${task}`);
  exigir(Number.isInteger(tentativa) && tentativa > 0, "uso", `tentativa inválida: ${tentativa}`);
  exigir(COBERTAS.has(coberta), "uso", `--coberta sim|nao|ambiente|pergunta|recusada, veio ${coberta}`);
  const recusada = coberta === "recusada";
  exigir(!recusada || isNewMode(repo, ciclo), "uso", "--coberta recusada só vale em ciclo do modo novo");
  exigir(!recusada || (motivo && motivo.trim()), "motivo-ausente", "--coberta recusada exige --motivo com o que o operador disse");
  const ambiente = coberta === "ambiente";
  const pergunta = coberta === "pergunta";
  exigir(!ambiente || (motivo && motivo.trim()), "motivo-ausente", "--coberta ambiente exige --motivo com o que falhou no ambiente");
  exigir(!pergunta || (motivo && motivo.trim()), "motivo-ausente", "--coberta pergunta exige --motivo com a decisão do operador que encerrou a tentativa");
  const subjectFalha = `Conducao: ${task} tentativa ${tentativa} falhou`;
  const alheios = alheiosDoHead(repo);
  const ja = rodar(repo, ["log", "--fixed-strings", `--grep=${subjectFalha}`, "--format=%H%x1f%s%x1f%(trailers:only=true,unfold=true)%x1e", "HEAD"])
    .split("\x1e")
    .map((l) => l.replace(/^\n/, "").split("\x1f"))
    .find(([c, s, tr]) => s === subjectFalha && !deOutroCiclo(tr, ciclo) && !alheios.has(c));
  if (ja) {
    const gravada = cobertaDaMarca(lerTrailers(ja[2] ?? ""));
    if (gravada !== coberta) return perguntar("coberta-diverge-da-marca", { ciclo, task, tentativa, sha: ja[0], gravada, pedida: coberta });
    return { acao: "falha-registrada", ciclo, task, tentativa, coberta: gravada, sha: ja[0], nova: false };
  }
  const trazida = lerTrazidas(repo, ciclo).find((r) => r.task === task && r.tentativa === tentativa);
  if (trazida) return perguntar("trazida-sem-revert", { ciclo, task, tentativa, ref: trazida.ref });
  const local = revOuNull(repo, refs.tentativaLocal(ciclo, task, tentativa));
  const nonceTentativa = local ? RE.marcador.exec(subject(repo, local))?.[3] ?? null : null;
  let aviso = null;
  if (pergunta) {
    const prova = provaDaPergunta(repo, ciclo, task, tentativa, nonceTentativa);
    if (!prova.ok) return perguntar("pergunta-sem-aviso", { ciclo, task, tentativa, ref: refs.aviso(ciclo, task, tentativa), encontrado: prova.encontrado });
    aviso = prova.sha;
  }
  const sha = commitVazio(repo, ciclo, subjectFalha, {
    corpo: motivo?.trim() || null,
    trailers: {
      "Conducao-Task": task,
      ...(nonceTentativa ? { "Conducao-Nonce": nonceTentativa } : {}),
      "coberta-por-reinicio": ambiente || pergunta || recusada ? "nao" : coberta,
      ...(recusada ? { "Conducao-Falha-Recusada": "sim" } : {}),
      ...(ambiente ? { "Conducao-Falha-Ambiente": "sim" } : {}),
      ...(pergunta ? { "Conducao-Falha-Pergunta": "sim", "Conducao-Aviso": aviso } : {}),
      // T35: a falha que o conflito do trazer causou leva os arquivos e a referência da tentativa, para o brief da seguinte.
      ...(conflito ? { [TRAILER_FALHA_CONFLITO]: Buffer.from(JSON.stringify({ arquivos: conflito.arquivos, ref: conflito.ref }), "utf8").toString("base64url") } : {}),
      // Espera da filha cumprida (hotfix vega-janela-quase-cheia): a vigia conta por este trailer.
      // Lido do aviso da tentativa no git, nunca só da flag: sem `--motivo` o teto de uma espera abriria.
      ...(coberta === "sim" && (motivo?.trim() === "espera-cumprida" || avisouEspera(repo, ciclo, task, tentativa, nonceTentativa)) ? { "Conducao-Falha-Espera": "sim" } : {}),
    },
  });
  return comCopia(repo, ciclo, { acao: "falha-registrada", ciclo, task, tentativa, coberta, nonce: nonceTentativa, sha, nova: true });
}

/** A `coberta` que os trailers de uma marca `falhou` gravaram (a mesma leitura de `marcas.mjs`). */
function cobertaDaMarca(tr) {
  if (tr["Conducao-Falha-Recusada"] === "sim") return "recusada";
  if (tr["Conducao-Falha-Pergunta"] === "sim") return "pergunta";
  if (tr["Conducao-Falha-Ambiente"] === "sim") return "ambiente";
  return tr["coberta-por-reinicio"] === "sim" ? "sim" : "nao";
}

/** A linha é o aviso `T<k>-FALHA pergunta <nonce>` desta tentativa. */
function ehAvisoDePergunta(linha, task, nonce) {
  return avisoConfere(linha, task, nonce) && String(linha).trim().split(/\s+/).slice(0, 2).join(" ") === `${task}-FALHA pergunta`;
}

/**
 * A tentativa avisou `T<k>-FALHA espera … <nonce>` (hotfix vega-janela-quase-cheia)? Lê o aviso no
 * origin e, sem ele, o último visto — a mesma leitura da prova da pergunta. Sem nonce, ou sem aviso
 * legível, não: a marca sai como antes.
 */
function avisouEspera(repo, ciclo, task, tentativa, nonce) {
  if (!nonce) return false;
  const eh = (linha) => {
    const p = String(linha ?? "").trim().split(/\s+/);
    return p[0] === `${task}-FALHA` && p[1] === "espera" && p.at(-1) === nonce;
  };
  const a = buscarAviso(repo, ciclo, task, tentativa);
  if (a.ok) return eh(a.linha);
  const visto = revOuNull(repo, refs.avisoVisto(ciclo, task, tentativa));
  const r = visto ? tentar(repo, ["log", "-1", "--format=%s", visto]) : null;
  return r?.status === 0 && eh(r.saida);
}

/**
 * Prova da `--coberta pergunta`: o aviso ATUAL da tentativa é a pergunta dela.
 * O do origin manda quando se lê — um aviso posterior (a filha que perguntou e
 * depois falhou) derruba a prova. O último visto pela espera só vale com o
 * origin ilegível (rede fora, referência apagada): foi observação real, e é o
 * limite declarado. Nunca lança.
 */
function provaDaPergunta(repo, ciclo, task, tentativa, nonce) {
  if (!nonce) return { ok: false, encontrado: "tentativa sem marcador local legível: a prova não tem nonce com que conferir" };
  const a = buscarAviso(repo, ciclo, task, tentativa);
  if (a.ok)
    return ehAvisoDePergunta(a.linha, task, nonce) ? { ok: true, sha: a.sha } : { ok: false, encontrado: `aviso atual no origin: ${JSON.stringify(a.linha.trim())}` };
  const visto = revOuNull(repo, refs.avisoVisto(ciclo, task, tentativa));
  const r = visto ? tentar(repo, ["log", "-1", "--format=%s", visto]) : null;
  const linhaVista = r?.status === 0 ? r.saida.trim() : null;
  if (linhaVista !== null && ehAvisoDePergunta(linhaVista, task, nonce)) return { ok: true, sha: visto };
  const doVisto = linhaVista === null ? "nenhum aviso visto" : `último aviso visto: ${JSON.stringify(linhaVista)}`;
  return { ok: false, encontrado: `aviso no origin não lido (${a.erro}); ${doVisto}` };
}

// ── 3. trazer ────────────────────────────────────────────────────────────────

/** O marcador da tentativa refeito sobre a cópia do ramo (`verbos.marcadorRefeito`); null quando a ponta não tem essa forma. */
function acharMarcadorRefeito({ repo, marcador, ponta, task, tentativa, nonce }) {
  const mb = tentar(repo, ["merge-base", "HEAD", ponta]);
  if (mb.status !== 0 || !mb.saida) return null;
  const baseComum = mb.saida;
  // Só o primeiro pai (VEGA-45 T53): o merge da main traz commits mais antigos que o marcador, e a lista por data os poria antes dele.
  const lista = tentar(repo, ["rev-list", "--reverse", "--first-parent", "--parents", `${baseComum}..${ponta}`]);
  if (lista.status !== 0) return null;
  const linha = linhas(lista.saida)[0];
  if (!linha) return null;
  const [sha, ...pais] = linha.split(" ");
  const paiOriginal = revOuNull(repo, `${marcador}^`);
  const arvore = (c) => {
    const r = tentar(repo, ["rev-parse", `${c}^{tree}`]);
    return r.status === 0 ? r.saida : null;
  };
  return verbos.marcadorRefeito({
    task,
    tentativa,
    nonce,
    base: baseComum,
    primeiro: { sha, pais, subject: subject(repo, sha), arvore: arvore(sha), arvoreDoPai: pais.length === 1 ? arvore(pais[0]) : null },
    baseDescendeDoPai: paiOriginal ? ancestral(repo, paiOriginal, baseComum) : null,
  });
}

function subject(repo, sha) {
  return rodar(repo, ["log", "-1", "--format=%s", sha]);
}

/**
 * `--aprovado` confere com a ponta (`verbos.aprovadoConfere`); o prefixo
 * resolve pelo `rev-parse` deste repositório.
 */
export function aprovadoConfere(repo, aprovado, ponta) {
  return verbos.aprovadoConfere({ aprovado, ponta, resolver: (a) => revOuNull(repo, a) });
}

function apagarBusca(repo, ciclo, task, n) {
  tentar(repo, ["update-ref", "-d", refs.busca(ciclo, task, n)]);
}

/**
 * Ponta do `main` no origin, buscada para uma referência temporária (o `main`
 * local da árvore pode estar velho). `{ sha: null, erro }` sem `main` no
 * origin ou com a rede falhando — aí o `trazer` recusa todo merge, como antes,
 * e diz o erro da busca.
 */
function buscarMain(repo, ciclo) {
  // O ramo base é do projeto (`ci.ramoBase` do adaptador); sem CI declarado, `main`. Ciclo sem ramo: o principal dele.
  const modo = modoDoCiclo(repo, ciclo);
  const ramo = modo.semRamo ? modo.principal : (codigoDoAdaptador(repo).ci?.ramoBase ?? "main");
  const busca = `refs/conducao-busca/${ciclo}/main`;
  const f = tentar(repo, ["fetch", "--no-tags", "--quiet", "origin", `+refs/heads/${ramo}:${busca}`], { rede: true });
  const sha = f.status === 0 ? revOuNull(repo, busca) : null;
  tentar(repo, ["update-ref", "-d", busca]);
  if (sha) return { sha, erro: null };
  return { sha: null, erro: f.status === 0 ? "main buscado sem commit" : f.erro.split("\n").at(-1) || `git fetch do main saiu ${f.status ?? "sem status (prazo de rede)"}` };
}

/** Blob do caminho no commit, ou null quando o caminho não existe nele. */
function blobOuNull(repo, rev, caminho) {
  const r = tentar(repo, ["rev-parse", "--verify", "-q", `${rev}:${caminho}`]);
  return r.status === 0 && r.saida ? r.saida : null;
}

/** O conteúdo de `caminho` em `rev`, ou null (ausente nele). */
function textoOuNull(repo, rev, caminho) {
  const r = tentar(repo, ["show", `${rev}:${caminho}`]);
  return r.status === 0 ? r.saida : null;
}

/** O caminho não existe em `rev`, medido (git ok e saída vazia); erro de leitura ⇒ false. */
function ausenteNoRev(repo, rev, caminho) {
  const r = tentar(repo, ["ls-tree", "--name-only", rev, "--", caminho]);
  return r.status === 0 && !String(r.saida ?? "").trim();
}

const linhas = (s) => s.split("\n").filter(Boolean);
// Saída `-z` do git: caminho separado por NUL, nunca entre aspas. Mesmo com
// `core.quotePath=false` o git cita o nome com aspas, barra invertida ou
// caractere de controle (`"a\"b"`), e o citado escapa de todo glob (D-VEGA37-44).
const nulos = (s) => s.split("\0").filter(Boolean);

/**
 * Caminhos que mudaram de `de` a `ate`, lidos com `-z` (D-VEGA37-44): o nome
 * que o git poria entre aspas sai cru e segue casando a lista do que pergunta.
 */
export function caminhosDoIntervalo(repo, de, ate) {
  // `--ignore-submodules=none`: `diff.ignoreSubmodules` ou `ignore = all` no `.gitmodules` some com o gitlink (VEGA-39 T11).
  return nulos(rodar(repo, ["diff", "--name-only", "-z", "--no-renames", "--ignore-submodules=none", de, ate], { cru: true }));
}

/**
 * Os `**Outputs:**` do re-plano que nasce da resposta (VEGA-39 T21, item 3 do LABS-24): os da task
 * mais todo caminho que a tentativa mudou fora deles, sem repetir, na ordem (os da task primeiro).
 * `linha` é o bullet pronto para o canonico, caminhos entre crases separados por ` · `.
 */
export function outputsDoReplano(outputs, foraDosOutputs) {
  const caminhos = [...new Set([...(outputs ?? []), ...(foraDosOutputs ?? [])])];
  return { caminhos, linha: `- **Outputs:** ${caminhos.map((c) => `\`${c}\``).join(" · ")}` };
}

/**
 * Refaz o marcador local da tentativa sobrescrito (D-VEGA42-2; débito `ae-vega38-marcador-da-tentativa-sobrescrito`):
 * a referência local que alguém apontou para a ponta do origin deixa de ser o commit de abertura. O marcador
 * é o commit "Conducao: abrir <task> tentativa <n> nonce <x>" no caminho da ponta do origin; ele volta a
 * ser o da referência local. Idempotente: marcador já válido não muda nada. Devolve o sha do marcador, ou
 * `null` (origin sem a referência, ou sem marcador no caminho dela — aí a pergunta segue como hoje).
 * A busca vai por referência temporária, apagada no fim, para nunca tocar a local por cima.
 */
export function refazerMarcador({ repo, ciclo, task, tentativa, nonce = null }) {
  const local = refs.tentativaLocal(ciclo, task, tentativa);
  const atual = revOuNull(repo, local);
  if (atual) {
    const mk = RE.marcador.exec(subject(repo, atual));
    if (mk && mk[1] === task && Number(mk[2]) === tentativa && (nonce === null || mk[3] === nonce)) return atual;
  }
  const busca = `refs/conducao-busca/${ciclo}/marcador/${task}/${tentativa}`;
  const f = tentar(repo, ["fetch", "--no-tags", "--quiet", "origin", `+${refs.tentativa(ciclo, task, tentativa)}:${busca}`], { rede: true });
  const ponta = f.status === 0 ? revOuNull(repo, busca) : null;
  try {
    if (!ponta) return null;
    // O nonce confere (VEGA-42 T27, achado alto 5): com `nonce`, só o marcador dele serve; sem ele, a ponta que
    // traz marcadores de dois nonces para a mesma tentativa é ambígua e a pergunta segue como hoje.
    const achados = linhas(rodar(repo, ["rev-list", "--first-parent", ponta]))
      .map((sha) => ({ sha, mk: RE.marcador.exec(subject(repo, sha)) }))
      .filter((x) => x.mk && x.mk[1] === task && Number(x.mk[2]) === tentativa && (nonce === null || x.mk[3] === nonce));
    if (achados.length === 0 || new Set(achados.map((x) => x.mk[3])).size > 1) return null;
    rodar(repo, ["update-ref", local, achados[0].sha]);
    return achados[0].sha;
  } finally {
    tentar(repo, ["update-ref", "-d", busca]);
  }
}

/**
 * `arquivos-da-tentativa T<k> --tentativa <n>` (hotfix conducao-paradas-evitaveis): o que a
 * tentativa mudou, do marcador da referência local à ponta do origin, contra os `**Outputs:**` da
 * task no plano do HEAD — sem gravar nada. Para o re-plano de task com tentativa em voo: os caminhos
 * de `protegidosForaDosOutputs` entram nos Outputs do re-plano, ou o `trazer` para neles
 * (`caminho-clinico-fora-dos-outputs`, que nunca segue por repetição nem por decisão). Medido no
 * LABS-24: a D44 (T22) subiu porque o re-plano dos consertos listou os `.tsx` e não a migration nem a
 * função compartilhada; e a D43 porque a condutora, para ver esses arquivos, buscou a referência do
 * origin por cima da local e apagou o marcador. Aqui a ponta vem por uma referência de busca
 * temporária (`refs/conducao-busca/…`, apagada no fim), e a local só é lida.
 * Devolve `{ acao, ciclo, task, tentativa, marcador, ponta, outputs, caminhos, foraDosOutputs,
 * protegidosForaDosOutputs }`, ou a pergunta de `sem-referencia-local` / `referencia-ausente-no-origin`.
 * A faixa com merge lista também o que veio do merge (o `trazer` filtra o do ramo base; aqui não).
 */
export function arquivosDaTentativa({ repo, ciclo, task, tentativa }) {
  exigir(TASK_RE.test(task ?? ""), "uso", `task inválida: ${task}`);
  exigir(Number.isInteger(tentativa) && tentativa > 0, "uso", `tentativa inválida: ${tentativa}`);
  const base = { ciclo, task, tentativa };
  const local = refs.tentativaLocal(ciclo, task, tentativa);
  const marcador = revOuNull(repo, local);
  if (!marcador) return perguntar("sem-referencia-local", { ...base, ref: local });
  // A mesma checagem do `trazer`: marcador sobrescrito (o incidente D43) daria uma faixa vazia com cara de sucesso.
  const mk = RE.marcador.exec(subject(repo, marcador));
  if (!mk || mk[1] !== task || Number(mk[2]) !== tentativa) return perguntar("marcador-invalido", { ...base, ref: local, marcador });
  const ref = refs.tentativa(ciclo, task, tentativa);
  // Busca própria, fora da do `trazer` (os dois na mesma T/n não se apagam), apagada em todo caminho.
  const busca = `refs/conducao-busca/${ciclo}/arquivos/${task}/${tentativa}`;
  const f = tentar(repo, ["fetch", "--no-tags", "--quiet", "origin", `+${ref}:${busca}`], { rede: true });
  const ponta = f.status === 0 ? revOuNull(repo, busca) : null;
  tentar(repo, ["update-ref", "-d", busca]);
  if (!ponta)
    return perguntar("referencia-ausente-no-origin", {
      ...base,
      ref,
      detalhe: f.status === 0 ? "busca sem commit" : f.erro.split("\n").at(-1) || `git fetch saiu ${f.status ?? "sem status (prazo de rede)"}`,
    });
  const caminhos = caminhosDoIntervalo(repo, marcador, ponta);
  const t = lerPlanoNoCommit(repo, "HEAD", ciclo).plano.porId.get(task);
  exigir(t, "task-ausente", `${task} não está no plano do HEAD`);
  const codigo = codigoDoAdaptador(repo);
  const fora = verbos.foraDosOutputs(caminhos, t.outputs);
  return {
    acao: "arquivos-da-tentativa",
    ...base,
    marcador,
    ponta,
    outputs: t.outputs,
    caminhos,
    foraDosOutputs: fora,
    protegidosForaDosOutputs: fora.filter((c) => casaProtegido(c, codigo.caminhosProtegidos)),
    outputsDoReplano: outputsDoReplano(t.outputs, fora),
  };
}

/**
 * As pontas de outro ramo da faixa do `trazer` (D48a do ATRM-61): as que o plano congelado da task
 * cita nos Steps/Outputs e que a faixa traz (`verbos.pontasAlheiasAprovadas`). O plano basta, sem
 * `--aprovado` (hotfix trazer-sem-pergunta, 16/12/2026). Plano ilegível aqui ⇒ `[]`: a faixa recusa, e o mesmo erro
 * sai adiante, na leitura do plano que o `trazer` já faz.
 */
function pontasAlheiasDoTrazer({ repo, ciclo, task, marcador, ponta }) {
  let citadas = [];
  try {
    const autorizacao = currentAuthorization(repo, ciclo);
    if (!autorizacao) return [];
    citadas = lerPlanoCongelado(repo, ciclo, autorizacao).plano.porId.get(task)?.pontas ?? [];
  } catch (e) {
    if (e instanceof ErroGitPrazo) throw e;
    return [];
  }
  return verbos.pontasAlheiasAprovadas({
    citadas,
    aprovou: true, // o plano que nomeia a ponta basta (hotfix trazer-sem-pergunta)
    // Só objeto cujo sha começa pelo token: um ref (tag, ramo) de mesmo nome não resolve a ponta citada.
    resolver: (c) => {
      const sha = revOuNull(repo, c);
      return sha && sha.startsWith(c.toLowerCase()) ? sha : null;
    },
    noMarcador: (sha) => ancestral(repo, sha, marcador),
    doMarcador: (sha) => ancestral(repo, marcador, sha),
    naPonta: (sha) => ancestral(repo, sha, ponta),
  });
}

/**
 * Traz a tentativa `<n>` da task. Recusa (`perguntar`) ponta que não descende
 * do marcador da referência local, faixa com commit que não descende dele
 * (merge de fora), commit com marca da condução, base do marcador fora do
 * ramo, ponta diferente da avisada e conflito; o que o diff toca não pergunta,
 * vira `avisoOperador` (hotfix trazer-sem-pergunta, 16/12/2026), e o `aprovado`
 * (`--aprovado`) é aceito e ignorado. Traz por
 * fast-forward quando o HEAD é o pai do marcador, senão por
 * `cherry-pick -x marcador..ponta` (§2.2#23). Trazida, apaga a referência da
 * tentativa (origin e local) e grava o registro `trazida`. Quem recusa e
 * quando: `verbos.mjs` (§ trazer); aqui, o git que alimenta cada decisão.
 */
export function trazer({ repo, ciclo, task, tentativa, shaAvisado = null, sessao = null, aprovado = null, gravarRegistros = gravarRegistrosDoTrazer, consertos = null, decisoes = null, consentimentos = null }) {
  exigir(TASK_RE.test(task ?? ""), "uso", `task inválida: ${task}`);
  exigir(Number.isInteger(tentativa) && tentativa > 0, "uso", `tentativa inválida: ${tentativa}`);
  // O trazer grava no ramo: passa pela cerca da posse antes do primeiro commit (VEGA-37 T15).
  const posseLida = exigirPosseComConserto({ repo, ciclo, consertos });
  const base = { ciclo, task, tentativa };
  // D-VEGA42-2: a releitura da posse que fez falta entra na saída, para a conta da fase (T25) a gravar.
  if (posseLida.consertos > 0) base.consertoDePosse = { n: posseLida.consertos };
  const local = refs.tentativaLocal(ciclo, task, tentativa);
  let marcador = revOuNull(repo, local);
  if (!marcador) return perguntar("sem-referencia-local", { ...base, ref: local });
  let mk = RE.marcador.exec(subject(repo, marcador));
  if (!mk || mk[1] !== task || Number(mk[2]) !== tentativa) {
    // D-VEGA42-2: marcador sobrescrito se refaz do caminho da ponta do origin, dentro do teto da fase; senão pergunta como hoje.
    const c = consertoDeProtocolo({ especie: "marcador-invalido", contas: consertos });
    const refeito = c.conserta ? refazerMarcador({ repo, ciclo, task, tentativa }) : null;
    if (!refeito) return perguntar("marcador-invalido", { ...base, ref: local, marcador });
    marcador = refeito;
    mk = RE.marcador.exec(subject(repo, marcador));
    base.consertoDeMarcador = { n: c.n, teto: c.teto };
  }
  const nonce = mk[3];
  Object.assign(base, { nonce, marcador });

  const ref = refs.tentativa(ciclo, task, tentativa);
  const busca = refs.busca(ciclo, task, tentativa);
  const f = tentar(repo, ["fetch", "--no-tags", "--quiet", "origin", `+${ref}:${busca}`], { rede: true });
  if (f.status !== 0) return perguntar("referencia-ausente-no-origin", { ...base, ref, detalhe: f.erro.split("\n").at(-1) });
  const ponta = revOuNull(repo, busca);
  apagarBusca(repo, ciclo, task, tentativa);
  Object.assign(base, { ponta });

  // T36: a tentativa que a operária refez sobre a cópia do ramo não descende do marcador original, e sim do refeito.
  if (ancestral(repo, marcador, ponta) === false) {
    const refeito = acharMarcadorRefeito({ repo, marcador, ponta, task, tentativa, nonce });
    if (refeito) {
      base.marcadorOriginal = marcador;
      marcador = refeito;
      base.marcador = refeito;
    }
  }
  // Modo novo (VEGA-38 T21): só entra a ponta que descende da linha desta fase; a de outro ramo volta à filha.
  const newMode = isNewMode(repo, ciclo);
  const fromLine = (r) =>
    newMode && r?.acao === "perguntar" && OUTSIDE_THE_LINE.includes(r.motivo)
      ? { acao: "devolver-a-filha", ...base, motivo: r.motivo, detalhe: `${r.detalhe ?? "a ponta não descende da linha da fase"} — a filha refaz o trabalho sobre a linha (rebase em ${copyRemoteRef(repo, ciclo)}) e envia de novo` }
      : r;
  const naPonta = verbos.conferirPonta({ base, ponta, marcador, shaAvisado, descende: () => ancestral(repo, marcador, ponta) });
  if (naPonta) return fromLine(naPonta);
  const faixa = linhas(rodar(repo, ["rev-list", "--reverse", `${marcador}..${ponta}`]));
  const caminho = new Set(linhas(rodar(repo, ["rev-list", "--ancestry-path", `${marcador}..${ponta}`])));
  const merges = linhas(rodar(repo, ["rev-list", "--merges", `${marcador}..${ponta}`]));
  const main = verbos.precisaDoMain({ faixa, caminho, merges }) ? buscarMain(repo, ciclo) : { sha: null, erro: null };
  const doMain = main.sha;
  // Nos dois modos a faixa se varre commit por commit antes de entrar: apagar no seguinte não tira o dado do histórico.
  try {
    // Só o que comprovadamente não é da tentativa fica de fora: o aviso da filha e um ramo qualquer do origin não isentam nada.
    scanBeforePush({ repo, tips: [ponta], before: rodar(repo, ["rev-parse", "HEAD"]), have: [marcador, doMain ?? "refs/remotes/origin/main"], onlyHave: true });
  } catch (e) {
    if (!(e instanceof ErroPlano) || e.codigo !== "varredura-recusou" || !e.found) throw e;
    return dropRefusedAttempt({ repo, base, ref, ponta, reason: e.message });
  }
  const noMain = new Set(doMain ? linhas(rodar(repo, ["rev-list", `${marcador}..${doMain}`])) : []);
  // D48a do ATRM-61: a ponta de outro ramo que o plano da task nomeia. Desde o hotfix trazer-sem-pergunta
  // (16/12/2026) o plano basta, sem `--aprovado`: o sim pedido era o mesmo do diff, e o trazer não pergunta.
  const alheias = verbos.precisaDoMain({ faixa, caminho, merges }) ? pontasAlheiasDoTrazer({ repo, ciclo, task, marcador, ponta }) : [];
  const daAlheia = new Set(alheias.flatMap((a) => linhas(rodar(repo, ["rev-list", a, `^${marcador}`]))));
  const paisDoMerge = (m) => rodar(repo, ["rev-list", "--parents", "-n", "1", m]).split(" ").slice(2);
  // Hotfix conducao-merge-de-main (ATRM-64 T24, 17/12/2026): o merge de origin/main que a condução fez no ramo do ciclo.
  const mainNoCiclo = verbos.mergesDoMainNoCiclo({
    merges,
    doMain,
    primeiroPaiAntes: (m) => ancestral(repo, `${m}^1`, marcador),
    paisDoMerge,
    paiNoMain: (p) => ancestral(repo, p, doMain),
  });
  // Hotfix conducao-merge-do-proprio-ramo (ATRM-64 T16, 18/12/2026): o merge do ramo do ciclo no trabalho da operária.
  const headAtual = rodar(repo, ["rev-parse", "HEAD"]);
  const doProprioRamo = verbos.mergesDoProprioRamo({
    merges: merges.filter((m) => !mainNoCiclo.has(m)),
    paisDoMerge,
    paiNoRamo: (p) => ancestral(repo, p, headAtual),
    paiNoMain: (p) => (doMain ? ancestral(repo, p, doMain) : false),
    commitsDoMerge: (m) => {
      // Falha do git aqui não aceita o merge: sem a lista, os commits dele ficam fora do marcador e a faixa pergunta.
      const r = tentar(repo, ["rev-list", ...paisDoMerge(m), `^${marcador}`]);
      return r.status === 0 ? linhas(r.saida) : [];
    },
  });
  const naFaixa = verbos.conferirFaixa({
    mainNoCiclo,
    doProprioRamo,
    alheia: alheias.length ? { contem: (c) => daAlheia.has(c) } : null,
    base,
    faixa,
    caminho,
    merges,
    noMain,
    doMain,
    erroMain: main.erro,
    paisDoMerge,
    paiNoMain: (p) => ancestral(repo, p, doMain),
    comMarca: () => new Set(linhas(rodar(repo, ["rev-list", "--extended-regexp", "--grep=^Conducao: ", `${marcador}..${ponta}`]))),
    subjectDe: (c) => subject(repo, c),
  });
  if (naFaixa) return fromLine(naFaixa);

  const head = rodar(repo, ["rev-parse", "HEAD"]);
  const paiMarcador = rodar(repo, ["rev-parse", `${marcador}^`]);
  // O HEAD andou só pelo merge de main que a faixa traz: o avanço rápido até a ponta segue possível.
  const avancoAceito = mainNoCiclo.has(head) || (merges.some((m) => doProprioRamo.has(m)) && ancestral(repo, head, ponta) === true);
  // Merge do próprio ramo com o ramo já adiante do que a operária mesclou: sem avanço rápido, o merge não vai por cereja.
  if (merges.some((m) => doProprioRamo.has(m)) && !avancoAceito && head !== paiMarcador)
    return perguntar("merge-do-proprio-ramo-sem-avanco", {
      ...base,
      head,
      ponta,
      detalhe: `a operária mesclou o ramo do ciclo no trabalho dela, e o ramo andou depois (HEAD ${head.slice(0, 8)} não está na ponta ${ponta.slice(0, 8)}). Remédio: mesclar o HEAD atual na ponta da tentativa (git merge ${head.slice(0, 8)} na árvore da operária), reenviar a tentativa e trazer de novo; ou mesclar à mão (git merge ${ponta.slice(0, 8)}) e conferir o diff`,
    });
  const naBase = verbos.conferirBase({ base, head, paiMarcador, baseNoRamo: ancestral(repo, paiMarcador, head), merges, avancoAceito });
  if (naBase) return fromLine(naBase);

  // Merge do próprio ramo aceito e avanço rápido possível: o diff que vale é o líquido contra a ponta ATUAL do ramo.
  const liquido = avancoAceito && merges.some((m) => doProprioRamo.has(m));
  const baseDoDiff = liquido ? head : marcador;
  const cru = caminhosDoIntervalo(repo, baseDoDiff, ponta);
  let caminhos = verbos.caminhosDoDiff({
    cru,
    merges,
    marcador,
    ponta,
    doMain,
    baseComum: () => rodar(repo, ["merge-base", marcador, doMain]),
    blob: (rev, p) => blobOuNull(repo, rev, p),
    alheias: alheias.map((a) => ({ ponta: a, baseComum: () => rodar(repo, ["merge-base", marcador, a]) })),
  });
  const autorizacao = currentAuthorization(repo, ciclo);
  exigir(autorizacao, "sem-autorizacao", `nenhuma fase de ${ciclo} autorizada — trazer lê o plano congelado`);
  const { plano } = lerPlanoCongelado(repo, ciclo, autorizacao);
  const t = plano.porId.get(task);
  exigir(t, "task-ausente", `${task} não está no plano congelado`);
  exigir(!newMode || linePhase(repo, ciclo) === t.fase, "fase-errada", `${task} é da ${t.fase}, e esta árvore é a linha da ${linePhase(repo, ciclo) ?? "?"}`);
  const canonico = caminhoDoCanonico(repo, "HEAD", ciclo);
  caminhos = verbos.comCanonico({ cru, caminhos, canonico });
  // Os casos que o operador já decidiu seguem sem pergunta e ficam registrados (VEGA-37 T33):
  // o texto de cada um é o corpo da decisão que o mapa do §1.5 do canonico do HEAD aponta
  // (D-VEGA37-34/35) ou, na pergunta repetida, o corpo da marca de origem; sem ele, o caso pergunta.
  // D-VEGA20-26: o trazer para só no caminho clínico fora dos Outputs e no que define a parada;
  // hook, superfície de instrução e canonico vão ao relato (`foraDosOutputs`, `canonicoAlterado`).
  const codigo = codigoDoAdaptador(repo);
  // VEGA-39 T29 (D-VEGA39-32): o motivo que a pergunta repetida não dispensou passa pelo sim aprendido,
  // com as coordenadas da task e o leitor do sim que o adaptador entrega (sem ele, o motivo pergunta).
  const { conferirSim, falha: semSim } = leitorDoSim(repo);
  if (semSim) process.stderr.write(`conducao: ${semSim.mensagem} — o trazer não consulta o sim aprendido\n`);
  const decidido = verbos.decidirNoTrazer({
    caminhos,
    canonico,
    outputs: t.outputs,
    passos: t.passos ?? [],
    codigo,
    consentimentos: lerConsentimentos(repo, { ciclo }),
    ciclo,
    fase: t.fase,
    coordenadas: t.coordenadas ?? null,
    publicacao: Array.isArray(t.publicacao) && t.publicacao.length > 0,
    instrucoes: lerAdaptador(repo).sessao.instrucoes,
    conferirSim,
    // O `settings*.json` define a parada só quando o diff da faixa toca o registro do gate de publicação.
    registraAParada: (c) => diffRegistraAParada(repo, baseDoDiff, ponta, c),
    // O adaptador confere se o caminho só acompanha o que a faixa mudou (o mapa de telas na Sistoli).
    derivadoDaTask: (c) =>
      typeof codigo.derivadoDaTask === "function" &&
      codigo.derivadoDaTask({ repo, caminho: c, antes: textoOuNull(repo, baseDoDiff, c), depois: textoOuNull(repo, ponta, c), caminhos }),
    // D56a do ATRM-60: conserto, sob carimbo que aprova, de migration do ciclo ainda não publicada.
    consertoDeMigration: consertoDeMigrationNoTrazer({ repo, ciclo, task, plano, marcador, ponta, faixa, doMain, codigo }),
    // ATRM-60 D39/D41: a tentativa criou o caminho (ausente no marcador, presente na ponta).
    criadaNaFaixa: (c) => ausenteNoRev(repo, baseDoDiff, c) && typeof textoOuNull(repo, ponta, c) === "string",
    // E a declarada não existe nem no marcador nem na ponta (a de task anterior, re-listada, pergunta).
    declaradaAusente: (d) => ausenteNoRev(repo, marcador, d) && ausenteNoRev(repo, ponta, d),
  });
  const doCanonico = tentar(repo, ["show", `HEAD:${canonico}`]);
  const textoDoCanonico = doCanonico.status === 0 ? doCanonico.saida : "";
  // VEGA-39 T11 (§2.2#10): o modo do arquivo, não só o nome — link simbólico da faixa pergunta,
  // dentro ou fora dos Outputs, e nunca segue por decisão nem por repetição.
  let links;
  try {
    links = linksDoDiffRaw(rodar(repo, ["diff", "--raw", "-z", "--no-renames", "--no-abbrev", "--ignore-submodules=none", baseDoDiff, ponta], { cru: true }));
  } catch (e) {
    return perguntar("modo-dos-arquivos-ilegivel", { ...base, detalhe: String(e?.message ?? e).split("\n")[0] });
  }
  const motivosDaFaixa = motivosComLinks(decidido.motivos, caminhos, links);
  // D-VEGA19-33: o que sobrou e uma decisão do canonico do HEAD cita junto com a task segue sem pergunta.
  const porDecisao = consentidoPorDecisaoDaTask({ motivos: motivosDaFaixa, canonico: textoDoCanonico, task, instrucoes: lerAdaptador(repo).sessao.instrucoes });
  // D-VEGA19-29: sem par na linha `**Consentimentos:**`, os três casos gravam o padrão da fábrica do contrato do HEAD.
  const doTrazer = registrosDoTrazer({
    consentidos: [...decidido.consentidos, ...porDecisao.consentidos],
    canonico: textoDoCanonico,
    contrato: contratoDoHead(repo),
    ciclo,
    fase: t.fase,
    task,
    tentativa,
    quem: nomeDoOperador(repo),
    quando: new Date().toISOString(),
  });
  // Hotfix trazer-sem-pergunta (16/12/2026, D1b): o que o diff toca não pergunta, em motivo nenhum —
  // vira aviso ao operador. O `--aprovado` segue aceito na linha de comando e não muda nada aqui.
  const avisosSemPergunta = verbos.avisosDoTrazer({ task, motivos: devolverAosMotivos(porDecisao.motivos, doTrazer.voltam) });

  const modo = verbos.modoDeTrazer({ head, paiMarcador, avancoAceito });
  // Ciclo sem ramo, task que empurra no meio: o trabalho já está no principal do origin, e só o
  // avanço rápido o traz sem duplicar; com o HEAD andado, a cereja repetiria os commits (gate).
  if (t.empurraNoMeio && modo !== "fast-forward" && modoDoCiclo(repo, ciclo).semRamo)
    return perguntar("empurra-no-meio-sem-avanco-rapido", {
      ...base,
      head,
      paiMarcador,
      detalhe: `${task} empurra ao principal no meio, e o HEAD ${head.slice(0, 8)} andou desde a abertura (${paiMarcador.slice(0, 8)}): trazer por cereja duplicaria no principal o que a operária já pôs lá. Ao operador: mesclar a ponta à mão (git merge ${ponta.slice(0, 8)}) e decidir, ou reabrir a task sem tarefa em paralelo`,
    });
  let regeneradas = [];
  let puladas = [];
  if (modo === "fast-forward") {
    // D48a do ATRM-61: a marca que faz a leitura deste ciclo descartar o que só vem da ponta alheia
    // (as marcas da condução do outro ciclo) nasce sobre a ponta ANTES do avanço, e o avanço vai até
    // ela: o ramo nunca fica com a ponta trazida e sem a marca. Ponta alheia só traz por fast-forward:
    // ela vem por merge, e o `conferirBase` recusa merge sem avanço rápido.
    let alvo = ponta;
    for (const a of alheias) {
      const msg = [
        `Conducao: ${task} tentativa ${tentativa} ponta alheia`,
        `A faixa da ${task} trouxe a ponta ${a.slice(0, 8)} de outro ramo, nomeada no plano da task (tentativa ${ponta.slice(0, 8)}). O que só vem dela não conta como histórico deste ciclo.`,
        Object.entries({ "Conducao-Task": task, "Conducao-Tentativa": String(tentativa), [TRAILER_PONTA_ALHEIA]: a, "Conducao-Marcador": marcador, ...trailerDoCiclo(repo, ciclo) })
          .map(([k, v]) => `${k}: ${v}`)
          .join("\n"),
      ].join("\n\n");
      alvo = rodar(repo, ["commit-tree", `${alvo}^{tree}`, "-p", alvo, "-m", msg]);
    }
    rodar(repo, ["merge", "--ff-only", "--quiet", alvo]);
  } else {
    const cp = cherryPickRegerando(repo, `${marcador}..${ponta}`, faixa.length);
    if (cp.status !== 0) {
      const ab = tentar(repo, ["cherry-pick", "--abort"]);
      // T35 (D-VEGA42-24): conflito na cópia commit a commit não é pergunta: a condução registra a falha da tentativa e a
      // seguinte abre sobre a ponta atual do ramo. Conflito em caminho clínico ou protegido, abort que falhou e teto de
      // falhas da task seguem perguntando.
      const arquivos = cp.conflitos ?? [];
      const falhasDaTask = lerMarcas(repo, "HEAD", ciclo).filter((m) => m.tipo === "falhou" && m.task === task && !m.coberta && m.trailers?.["Conducao-Falha-Recusada"] !== "sim").length;
      const decisao = decidirConflitoDoTrazer({ arquivos, abortado: ab.status === 0, codigo, falhasDaTask, naoMedido: cp.conflitoNaoMedido === true });
      const abreDeNovo = decisao.reabre;
      const causa = cp.erro.split("\n").slice(-3).join(" | ");
      if (abreDeNovo) {
        const falha = registrarFalha({
          repo,
          ciclo,
          task,
          tentativa,
          coberta: "nao",
          motivo: `o trazer da tentativa ${tentativa} bateu em conflito ao copiar para o ramo (${arquivos.join(", ")}): refazer sobre a ponta atual do ramo. Causa: ${causa}`,
          conflito: { arquivos, ref },
        });
        if (falha.acao === "perguntar") return falha;
        return {
          acao: "conflito-reabre",
          ...base,
          abortado: true,
          conflitos: arquivos,
          falha,
          detalhe: `conflito em ${arquivos.length} arquivo(s) ao trazer ${task}; falha ${falhasDaTask + 1} registrada, a tentativa ${tentativa + 1} abre sobre a ponta atual do ramo (o proximo a emite); ${causa}`,
        };
      }
      const porque = decisao.porque;
      return perguntar("conflito", {
        ...base,
        detalhe: `${porque}; ${causa}`,
        abortado: ab.status === 0,
        ...(arquivos.length ? { conflitos: arquivos } : {}),
        ...(cp.regeneradas?.length ? { regeneradasAntesDoAbort: cp.regeneradas } : {}),
      });
    }
    regeneradas = cp.regeneradas;
    puladas = cp.puladas;
  }
  const ate = rodar(repo, ["rev-parse", "HEAD"]);
  // Só aviso: erro ao calculá-lo não pode deixar o cherry-pick aplicado sem o registro `trazida`.
  let carimboOrfao = null;
  if (modo === "cherry-pick") {
    try {
      carimboOrfao = carimboOrfaoDoCherryPick(repo, { faixa, ponta, antes: head, depois: ate });
    } catch (e) {
      carimboOrfao = { erro: String(e?.message ?? e).split("\n")[0] };
    }
  }

  // Os casos a registrar viajam no `trazida`: é dele que o `regravar-consentimentos` os relê (D-VEGA37-36).
  const consentidos = doTrazer.registros.map((r) => consentidoDoRegistro(r.registro));
  const foraDosOutputsDaTask = decidido.foraDosOutputs;
  const registro = gravarTrazida(repo, { ciclo, task, tentativa, nonce, marcador, ponta, sessao, base: head, ate, modo, consentidos, foraDosOutputs: foraDosOutputsDaTask, canonicoAlterado: decidido.canonicoAlterado });
  const apagada = apagarTentativa(repo, ciclo, task, tentativa);
  const trazida = {
    ...base,
    modo,
    antes: head,
    depois: ate,
    ...(regeneradas.length ? { regeneradas } : {}),
    ...(puladas.length ? { puladas } : {}),
    ...(carimboOrfao ? { carimboOrfao } : {}),
    foraDosOutputs: foraDosOutputsDaTask,
    canonicoAlterado: decidido.canonicoAlterado,
    registro,
    apagada,
  };
  // Depois de trazida: o trabalho fica (nunca reverte) e a falha do registro vira
  // pergunta com o remédio, nunca só um campo da saída (D-VEGA37-36).
  const gravados = gravarComPergunta({ repo, ciclo, registros: doTrazer.registros, gravarRegistros });
  if (gravados.erro) return comCopia(repo, ciclo, perguntaSemRegistro(trazida, gravados.erro, consentidos.length));
  // D-VEGA20-26: uma linha do relato por arquivo de fora dos Outputs, e uma pelo canonico, nunca calado.
  const avisoOperador = [
    ...foraDosOutputsDaTask.map((c) => `${task} trouxe de fora dos Outputs: ${c}`),
    ...avisosSemPergunta,
    // D56a do ATRM-60: o conserto de migration do ciclo não pergunta, mas o operador fica sabendo (nota de percalços).
    ...(decidido.consertadas ?? []).map((c) => `${task} consertou migration do ciclo ainda não publicada, sob carimbo que aprova: ${c}`),
    ...(decidido.renumeradas ?? []).map((r) => `${task} criou a migration dos Outputs com outro timestamp: ${r.caminho} (o plano dizia ${r.declarada})`),
    ...(decidido.canonicoAlterado ? [`${task} alterou o canonico do ciclo: ${canonico}`] : []),
  ];
  return comCopia(repo, ciclo, {
    acao: "trazida",
    ...trazida,
    ...(gravados.consentimentos.length ? { consentimentos: gravados.consentimentos } : {}),
    ...(avisoOperador.length ? { avisoOperador } : {}),
  });
}

/**
 * O predicado `consertoDeMigration` do `decidirNoTrazer` (D56a do ATRM-60, 10/12/2026): mede no git
 * os fatos de `consertoDeMigrationDoCiclo` para um caminho — o commit que criou a migration (a partir
 * do marcador), se ele está no ramo base, se alguma conferência do ciclo com publicação veio depois
 * dele, e o carimbo da ponta para o último commit de código da faixa. Adaptador sem `migracoes` ⇒
 * nunca. Os fatos comuns (main, carimbo, conferências) só se leem no primeiro caminho que casa.
 * Leitura que falha deixa o fato nulo, e o caminho pergunta; a criação é a mais antiga, e o renome
 * (`-M`) não conta como criação. Publicada conta: conferência com publicação depois da criação, ou
 * outra task do plano que publica, aberta e ainda não conferida (pode ter publicado na janela).
 * Premissa: em ciclo conduzido, publicar é subpasso do trazer de uma task do plano. Um `db push`
 * feito à mão, fora da condução, não deixa marca e não é visto aqui: resíduo aceito e declarado no
 * hotfix que criou o caso.
 */
function consertoDeMigrationNoTrazer({ repo, ciclo, task, plano, marcador, ponta, faixa, doMain, codigo }) {
  const migracoes = codigo.migracoes ?? [];
  if (!migracoes.length) return () => false;
  let comum = null;
  const fatosComuns = () => {
    if (comum) return comum;
    const main = doMain ?? buscarMain(repo, ciclo).sha;
    const ultimo = ultimoCommitDeCodigo(repo, faixa);
    const achar = codigo.carimbo?.achar;
    let carimbo = null;
    if (ultimo && achar) {
      const lerArquivo = (p) => rodar(repo, ["show", `${ponta}:${p}`]);
      const onde = achar({ sha: ultimo, arquivosDoHead: rodar(repo, ["ls-tree", "-r", "--name-only", ponta]).split("\n"), lerArquivo });
      if (onde) {
        const texto = String(lerArquivo(onde));
        carimbo = { ...camposDoCarimbo(texto), texto, ultimo, ponta };
      }
    }
    const marcas = lerMarcas(repo, "HEAD", ciclo);
    // Conferência sem o trailer de publicação conta como publicada: na dúvida, pergunta.
    const comPublicacao = marcas.filter((m) => m.tipo === "conferida" && m.trailers?.["Conducao-Publicacao"] !== "nao-se-aplica");
    // Outra task que publica, aberta (marcador no HEAD ou referência local) e ainda não conferida, pode
    // já ter publicado do ramo do ciclo — a publicação vem depois do trazer dela e antes da conferência.
    // Aberta = referência local viva, ou o último marcador dela (as marcas vêm em ordem) depois da
    // última conferida — a task conferida e reaberta volta a contar.
    const publicam = new Set([...plano.porId].filter(([, t]) => (t.publicacao ?? []).length).map(([id]) => id));
    const ultimaMarca = (tipo, t) => marcas.findLastIndex((m) => m.tipo === tipo && m.task === t);
    const locais = rodar(repo, ["for-each-ref", "--format=%(refname)", `refs/conducao-local/${ciclo}/`])
      .split("\n")
      .map((r) => /\/(T\d{1,3})\/\d+$/.exec(r)?.[1])
      .filter(Boolean);
    const aberta = (t) => locais.includes(t) || ultimaMarca("marcador", t) > ultimaMarca("conferida", t);
    const publicacaoEmVoo = [...publicam].some((t) => t !== task && aberta(t));
    // As tentativas anteriores da própria task: o que elas criaram não é "de task anterior" (e, se a
    // task publica, pode ter ido a produção antes de uma rodada).
    const anterioresDaTask = marcas.filter((m) => m.tipo === "marcador" && m.task === task && m.sha !== marcador);
    comum = { main, carimbo, comPublicacao, publicacaoEmVoo, anterioresDaTask };
    return comum;
  };
  return (c) => {
    if (!casaAlgum(c, migracoes)) return false;
    const { main, carimbo, comPublicacao, publicacaoEmVoo, anterioresDaTask } = fatosComuns();
    // A criação mais antiga (apagada e recriada conta da primeira); `-M`: renome é `R`, nunca criação.
    const a = tentar(repo, ["log", "-M", "--diff-filter=A", "--format=%H", marcador, "--", c]);
    const adds = a.status === 0 ? linhas(a.saida) : [];
    const criadaAntes = /^[0-9a-f]{40}$/.test(adds.at(-1) ?? "") ? adds.at(-1) : null;
    // Criada pela própria task (subject `…/T<k> — …` dela, ou depois de um marcador anterior dela) não
    // é de task anterior: sem commit de criação válido, o caminho pergunta.
    const daPropriaTask =
      criadaAntes &&
      (new RegExp(`[/. ]${task} — `).test(subject(repo, criadaAntes)) || anterioresDaTask.some((m) => ancestral(repo, m.sha, criadaAntes) !== false));
    const criadaEm = daPropriaTask ? null : criadaAntes;
    // No ramo base pela ancestralidade, ou o mesmo caminho já existe lá (veio por squash de outro ramo).
    const noMainPeloCaminho = main ? tentar(repo, ["cat-file", "-e", `${main}:${c}`]).status === 0 : null;
    const criadaNoMain = criadaEm && main ? (noMainPeloCaminho ? true : ancestral(repo, criadaEm, main)) : null;
    const publicadaDesde = criadaEm
      ? publicacaoEmVoo ||
        comPublicacao.some((m) => ancestral(repo, criadaEm, m.sha) !== false)
      : null;
    return consertoDeMigrationDoCiclo({
      caminho: c,
      migracoes,
      antes: textoOuNull(repo, marcador, c),
      depois: textoOuNull(repo, ponta, c),
      criadaEm,
      criadaNoMain,
      publicadaDesde,
      carimbo,
    });
  };
}

/** O caso a registrar como viaja no `trazida`: sem o sim, que o regravar relê do plano ou da marca de origem. */
function consentidoDoRegistro(r) {
  return {
    fase: r.fase,
    caso: r.caso,
    motivo: r.motivo ?? null,
    caminhos: [...(r.caminhos ?? [])],
    quem: r.quem,
    quando: r.quando,
    ...(r.origem ? { origem: r.origem } : {}),
    ...(r.tentativa ? { tentativa: r.tentativa } : {}),
  };
}

function gravarComPergunta({ repo, ciclo, registros, gravarRegistros }) {
  try {
    const g = gravarRegistros({ repo, registros, cerca: () => exigirPosse({ repo, ciclo }) });
    return { consentimentos: g.map((x) => ({ sha: x.sha, caso: x.registro.caso, caminhos: x.registro.caminhos })) };
  } catch (e) {
    return { erro: String(e?.message ?? e).split("\n")[0] || "erro sem mensagem" };
  }
}

/**
 * O registro `trazida` cujos casos não se leem (trailer `Conducao-Consentidos`
 * ilegível, ou sem `Conducao-Base`): pergunta ao operador, SEM o remédio
 * `regravar-consentimentos` — ele relê o mesmo trailer e voltaria aqui.
 */
export function perguntaTrazidaIlegivel(campos) {
  return perguntar("trazida-ilegivel", camposDaTrazidaIlegivel(campos));
}

/** Os campos da pergunta `trazida-ilegivel`, para quem a monta pelo próprio construtor (o `proximo`). */
export function camposDaTrazidaIlegivel(campos) {
  return {
    trazido: true,
    remedio: "operador",
    detalhe: `o trabalho da ${campos.task} foi trazido e fica; os casos do registro trazida não se leem, e o regravar-consentimentos não tem o que reler. O operador decide: refazer a task numa tentativa nova, ou descartar o registro (git update-ref -d ${campos.registro ?? "<registro>"}) e seguir sem o registro dos casos.`,
    ...campos,
  };
}

function perguntaSemRegistro(campos, erro, total) {
  return perguntar("consentimento-nao-gravado", {
    ...campos,
    trazido: true,
    erro,
    remedio: "regravar-consentimentos",
    comando: `regravar-consentimentos ${campos.task} --tentativa ${campos.tentativa}`,
    detalhe: `o trabalho da ${campos.task} foi trazido e fica; o registro de ${total} caso(s) que seguiram sem pergunta não se gravou (${erro}). Rodar o regravar-consentimentos antes de conferir a task.`,
  });
}

// A chave leva a tentativa (débito `conducao-chave-da-falta-sem-tentativa`): o registro de uma
// tentativa anterior da mesma task não cobre a falta desta. Registro antigo, sem tentativa, casa só com caso antigo.
const CHAVE_CONSENTIMENTO = (c) => JSON.stringify([c.fase, c.caso, c.motivo ?? null, [...(c.caminhos ?? [])].sort(), c.origem ?? null, c.tentativa ?? null]);

/**
 * Os casos do `trazida` ainda sem registro no git (`lerConsentimentos` do HEAD,
 * tipo `trazer`, mesma task). Puro. `consentidos` ilegíveis (`null`) ⇒ null:
 * quem chama pergunta, porque não sabe o que falta.
 */
export function consentimentosEmFalta({ consentidos, gravados = [], task }) {
  if (consentidos === null) return null;
  const ja = new Set(gravados.filter((g) => g.task === task && g.tipo === "trazer").map(CHAVE_CONSENTIMENTO));
  return (consentidos ?? []).filter((c) => !ja.has(CHAVE_CONSENTIMENTO(c)));
}

/** A falta de uma trazida no repo: os casos sem registro, ou null quando o registro dela não se lê. */
export function faltaDaTrazida(repo, ciclo, trazida) {
  if (Array.isArray(trazida.consentidos) && !trazida.consentidos.length) return [];
  return consentimentosEmFalta({ consentidos: trazida.consentidos, gravados: lerConsentimentos(repo, { ciclo }), task: trazida.task });
}

/**
 * `regravar-consentimentos T<k> --tentativa <n>` (D-VEGA37-36): o remédio da
 * pergunta `consentimento-nao-gravado`. Relê os casos do registro `trazida`,
 * grava só os que ainda não estão no git (idempotente: rodar de novo não grava
 * nada) e sai com os SHAs — ou com a mesma pergunta. O sim de cada caso vem de
 * onde o `trazer` o tirou: o corpo da decisão no canonico do HEAD, ou o da
 * marca de origem da pergunta repetida. `canonicoTexto` e `gravarRegistros`
 * são injetáveis para o teste.
 */
export function regravarConsentimentos({ repo, ciclo, task, tentativa, gravarRegistros = gravarRegistrosDoTrazer, canonicoTexto = null, contratoTexto = null }) {
  exigir(TASK_RE.test(task ?? ""), "uso", `task inválida: ${task}`);
  exigir(Number.isInteger(tentativa) && tentativa > 0, "uso", `tentativa inválida: ${tentativa}`);
  exigirPosse({ repo, ciclo });
  const base = { ciclo, task, tentativa };
  const t = lerTrazidas(repo, ciclo).find((r) => r.task === task && r.tentativa === tentativa);
  if (!t) return perguntar("sem-trazida", { ...base, detalhe: `nenhum registro trazida pendente de ${task} tentativa ${tentativa}: nada a regravar` });
  const gravados = lerConsentimentos(repo, { ciclo });
  const falta = consentimentosEmFalta({ consentidos: t.consentidos, gravados, task });
  // Trailer ilegível: regravar não tem o que reler, e devolver a mesma pergunta seria laço sem saída
  // (débito `conducao-regravar-consentimentos-laco-sem-saida`). Sobe ao operador.
  if (falta === null) return perguntaTrazidaIlegivel({ ...base, registro: t.ref });
  if (!falta.length) return { acao: "regravados", ...base, registro: t.ref, consentimentos: [], jaGravados: t.consentidos.length };
  // O canonico e o contrato de `Conducao-Base` (o HEAD de antes do trazer), não do HEAD de agora: o
  // plano mudado pela própria trazida não reescreve o sim (débito `conducao-regravar-le-canonico-do-head`).
  const rev = t.base && /^[0-9a-f]{40}$/.test(t.base) ? t.base : null;
  if (rev === null && (canonicoTexto === null || contratoTexto === null)) return perguntaTrazidaIlegivel({ ...base, registro: t.ref, detalhe: `o registro trazida de ${task} tentativa ${tentativa} não tem Conducao-Base: sem a base, o sim não se relê` });
  let texto = canonicoTexto;
  if (texto === null) {
    const naBase = tentar(repo, ["show", `${rev}:${caminhoDoCanonico(repo, rev, ciclo)}`]);
    texto = naBase.status === 0 ? naBase.saida : "";
  }
  const contrato = contratoTexto ?? contratoNoCommit(repo, rev);
  const porOrigem = new Map(gravados.map((g) => [g.sha, g]));
  const registros = [];
  const voltam = [];
  for (const c of falta) {
    const r = registrosDoTrazer({
      consentidos: [{ ...c, sim: c.origem ? (porOrigem.get(c.origem)?.sim ?? null) : null }],
      canonico: texto,
      contrato,
      ciclo,
      fase: c.fase,
      task,
      // Só a do caso: a trazida de antes da T16 não leva tentativa, e a chave tem de casar.
      tentativa: c.tentativa ?? null,
      quem: c.quem,
      quando: c.quando,
    });
    registros.push(...r.registros);
    voltam.push(...r.voltam);
  }
  if (voltam.length) return perguntaSemRegistro({ ...base, registro: t.ref }, `${voltam.length} caso(s) sem o sim no canonico de Conducao-Base nem na marca de origem`, falta.length);
  const g = gravarComPergunta({ repo, ciclo, registros, gravarRegistros });
  if (g.erro) return comCopia(repo, ciclo, perguntaSemRegistro({ ...base, registro: t.ref }, g.erro, falta.length));
  return comCopia(repo, ciclo, { acao: "regravados", ...base, registro: t.ref, consentimentos: g.consentimentos, jaGravados: t.consentidos.length - falta.length });
}

/**
 * Os arquivos em conflito que são todos saída gerada declarada, ou null: basta
 * um caminho fora da lista (ou nenhum conflito listado) para o conflito seguir
 * sendo pergunta. Devolve as entradas `{ caminho, comando }` na ordem da lista.
 */
export function conflitoSoEmGeradas(conflitos, geradas) {
  if (!conflitos.length) return null;
  const porCaminho = new Map(geradas.map((s) => [s.caminho, s]));
  if (!conflitos.every((c) => porCaminho.has(c))) return null;
  return geradas.filter((s) => conflitos.includes(s.caminho));
}

/**
 * Liga na árvore temporária as dependências já instaladas na do ciclo: cada `node_modules` (o da
 * raiz e o de cada pacote) vira pasta com um link por entrada; o link de workspace, que aponta para
 * dentro da árvore do ciclo, aponta para o mesmo lugar da temporária, para o comando compilar o que
 * está entrando. `.bin` vai copiado: os atalhos dele resolvem caminho relativo à própria pasta. Quem
 * apaga a árvore usa `removeLinkedTree`: no Windows, o git apagaria as dependências de verdade.
 */
export function ligarDependencias(repo, destino, { plataforma = process.platform } = {}) {
  const raiz = realpathSync(repo);
  const pacotes = tentar(destino, ["ls-files", "-z", "--", "package.json", "*/package.json"]);
  if (pacotes.status !== 0) return { erro: `git ls-files na árvore de regenerar: ${pacotes.erro}` };
  const ligar = (de, para) => {
    mkdirSync(para, { recursive: true });
    for (const item of readdirSync(de, { withFileTypes: true })) {
      const origem = path.join(de, item.name);
      const alvo = path.join(para, item.name);
      if (existsSync(alvo)) continue;
      if (item.name === ".bin") cpSync(origem, alvo, { recursive: true, verbatimSymlinks: true });
      else if (item.name.startsWith("@") && item.isDirectory()) ligar(origem, alvo);
      else if (item.isSymbolicLink() && existsSync(origem)) {
        const real = path.relative(raiz, realpathSync(origem));
        const doRamo = !real.startsWith("..") && !path.isAbsolute(real) && !real.split(path.sep).includes("node_modules");
        linkEntry(doRamo ? path.join(destino, real) : origem, alvo, { plataforma });
      } else linkEntry(origem, alvo, { plataforma });
    }
  };
  for (const p of nulos(pacotes.saida ?? "")) {
    const de = path.join(repo, path.dirname(p), "node_modules");
    if (existsSync(de)) ligar(de, path.join(destino, path.dirname(p), "node_modules"));
  }
  return {};
}

/**
 * A declaração da árvore temporária passa a levar a lista que a condução usa (a do ramo somada à do
 * principal): o comando que relê o `.env` de lá não a encurta com a do que está entrando. Devolve o
 * caminho reescrito, ou `null` sem o que reescrever.
 */
export function fixarListaNaArvore(destino, verificacao) {
  const caminho = ".vega/declaracao.json";
  const arquivo = path.join(destino, caminho);
  if (!verificacao) return null;
  // Sem o arquivo (o que entra o apagou), ele nasce aqui só com a lista.
  const declaracao = existsSync(arquivo) ? JSON.parse(readFileSync(arquivo, "utf8")) : {};
  mkdirSync(path.dirname(arquivo), { recursive: true });
  declaracao.conducao = { ...declaracao.conducao, verificacao };
  writeFileSync(arquivo, `${JSON.stringify(declaracao, null, 2)}\n`);
  return caminho;
}

/** Arquivo de ambiente (`.env`, `.env.local`…), fora o de exemplo. */
export const ARQUIVO_DE_AMBIENTE = /(^|\/)\.env(\.(?!example$|sample$|template$)[^/]*)?$/;

/**
 * O commit (solto, sobre o HEAD) do que a cereja em curso vai deixar no ramo: primeiro o HEAD mais
 * o commit que está entrando, depois o que ainda falta dele até a `ponta`. Os dois passos, e não um
 * merge só da faixa: dois commits que mexem na mesma linha não viram conflito falso.
 */
function arvoreDoQueEntra(repo, ponta) {
  const juntar = (base, nosso, deles) => {
    const m = tentar(repo, ["merge-tree", "--write-tree", `--merge-base=${base}`, nosso, deles]);
    const arvore = m.saida.split("\n")[0];
    if ((m.status !== 0 && m.status !== 1) || !/^[0-9a-f]{40,64}$/.test(arvore)) return { erro: `git merge-tree saiu ${m.status ?? "sem status (prazo)"}: ${m.erro}` };
    return { commit: rodar(repo, ["commit-tree", arvore, "-p", "HEAD", "-m", "regenerar"]) };
  };
  const entrando = rodar(repo, ["rev-parse", "CHERRY_PICK_HEAD"]);
  const comEste = juntar(`${entrando}^`, "HEAD", entrando);
  return comEste.erro ? comEste : juntar(entrando, comEste.commit, ponta);
}

/**
 * Roda o comando de cada saída de `alvo` numa árvore temporária sem `.env`, no ambiente limpo
 * (`ambienteDoRamo`), e devolve só o conteúdo das saídas: `{ conteudos: Map }` ou `{ erro }`
 * (VEGA-38 T20). A árvore é o HEAD mais tudo o que está entrando na `faixa` (`arvoreDoQueEntra`),
 * não só o commit em conflito: a migration que chega num commit seguinte já está lá. Sem nova tentativa com
 * o ambiente cheio: o comando que pede uma variável retirada falha, e o erro diz o nome dela.
 */
function regerarEmArvoreLimpa(repo, { faixa, alvo }) {
  const verificacao = verificacaoDoRamo(repo);
  if (verificacao === "ilegivel") return { erro: "regenerar recusado: a `verificacao` da declaração não se lê, e sem a lista não há ambiente limpo" };
  const montada = arvoreDoQueEntra(repo, faixa.split("..")[1]);
  if (montada.erro) return montada;
  const commit = montada.commit;
  const pasta = mkdtempSync(path.join(tmpdir(), "conducao-regenerar-"));
  const destino = path.join(pasta, "arvore");
  try {
    const add = tentar(repo, ["-c", "core.hooksPath=/dev/null", "worktree", "add", "--quiet", "--detach", destino, commit]);
    if (add.status !== 0) return { erro: `git worktree add da árvore de regenerar: ${add.erro}` };
    const retirados = new Set(nulos(rodar(destino, ["ls-files", "-z"], { cru: true })).filter((c) => ARQUIVO_DE_AMBIENTE.test(c)));
    for (const c of retirados) rmSync(path.join(destino, c), { force: true });
    const ligadas = ligarDependencias(repo, destino);
    if (ligadas.erro) return ligadas;
    const fixada = fixarListaNaArvore(destino, verificacao);
    if (fixada) retirados.add(fixada);
    const env = ambienteDoRamo(repo);
    const declaradas = verificacao?.variaveisDeProducao ?? [];
    const feitas = new Set();
    for (const s of alvo) {
      const r = spawnSync(s.comando, { cwd: destino, shell: true, encoding: "utf8", env, timeout: PRAZO_REGENERAR_MS, killSignal: "SIGKILL", maxBuffer: 64 * 1024 * 1024 });
      if (r.status !== 0) {
        const como = r.error ? (r.error.code ?? r.error.message) : r.signal ? `sinal ${r.signal}` : r.status;
        const dito = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
        // Uma linha só: quem relata corta nas últimas, e o nome da variável não pode ficar no corte.
        const faltou = declaradas.filter((n) => dito.includes(n)).map((n) => ` · falta a variável ${n}: a junção não passa credencial de produção, nem tenta de novo com o ambiente cheio`);
        return { erro: `regenerar ${s.caminho} (\`${s.comando}\`) saiu ${como}: ${dito.trim().split("\n").slice(-12).join(" · ")}${faltou.join("")}` };
      }
      const arquivo = path.join(destino, s.caminho);
      if (!existsSync(arquivo) || /^<{7} /m.test(readFileSync(arquivo, "utf8")))
        return { erro: `regenerar ${s.caminho} (\`${s.comando}\`) deixou o arquivo ausente ou com marcador de conflito` };
      feitas.add(s.caminho);
      // O comando só mexe na saída que regera: outro arquivo mudado ou não rastreado é sinal de que
      // a saída depende de algo que não vem junto (o ignorado passa, como o `.next/` do `next build`).
      const fora = [];
      for (const args of [["diff", "--name-only", "-z"], ["ls-files", "-z", "--others", "--exclude-standard"]]) {
        const l = tentar(destino, args);
        if (l.status !== 0) return { erro: `git ${args.join(" ")} saiu ${l.status ?? "sem status (prazo)"}: ${l.erro}` };
        fora.push(...nulos(l.saida ?? "").filter((c) => !feitas.has(c) && !retirados.has(c) && !c.split("/").includes("node_modules")));
      }
      if (fora.length) return { erro: `regenerar deixou fora do índice: ${fora.join(", ")} — não limpo, conferir à mão` };
    }
    return { conteudos: new Map(alvo.map((s) => [s.caminho, readFileSync(path.join(destino, s.caminho))])) };
  } finally {
    // A limpeza que falha avisa e não toma o lugar do resultado.
    try {
      removeLinkedTree(repo, destino, { folder: pasta });
    } catch (e) {
      process.stderr.write(`conducao: a árvore temporária ${pasta} ficou para trás (${String(e?.message ?? e).split("\n")[0]})\n`);
    }
  }
}

/**
 * `cherry-pick -x` da faixa em que conflito só em saída gerada declarada
 * (`saidas_geradas` do `.vega/`, lidas por `saidasGeradas`; HN-29 T23) vira
 * regeneração: roda o comando de cada uma numa árvore temporária sem `.env`
 * (`regerarEmArvoreLimpa`), traz só a saída, adiciona e
 * segue o cherry-pick, que faz o commit. A lista é lida ANTES do cherry-pick,
 * da árvore no HEAD da maestra: commit da filha que mexa no `.vega/` não
 * escolhe o comando que a maestra roda. Conflito em outro caminho, comando
 * que sai diferente de 0, saída ausente ou com marcador de conflito, comando
 * que deixa outro arquivo sujo ou não rastreado, git que falha ao listar os
 * conflitos, ou exceção ⇒ `status` diferente de 0, com `conflitos` e as
 * `regeneradas` até ali, e quem chama aborta e pergunta. `limite` é o
 * número de commits da faixa: cada `--continue` avança pelo menos um.
 */
function cherryPickRegerando(repo, faixa, limite) {
  const regeneradas = [];
  const puladas = [];
  let conflitos = [];
  const falha = (erro) => ({ status: 1, erro, conflitos, regeneradas });
  // T37 (D-VEGA42-26): o diff do conflito que falha não mede nada; a lista da volta anterior não vale, e o trazer pergunta.
  const falhaDoDiff = (erro) => ({ status: 1, erro, conflitos: [], conflitoNaoMedido: true, regeneradas });
  const emConflito = () => {
    const d = tentar(repo, ["diff", "--name-only", "-z", "--diff-filter=U"]);
    return d.status === 0 ? { lista: nulos(d.saida ?? "") } : { erro: `git diff --diff-filter=U saiu ${d.status ?? "sem status (prazo)"}: ${d.erro}` };
  };
  try {
    const geradas = saidasGeradas(repo);
    let cp = tentar(repo, ["cherry-pick", "-x", "--allow-empty", faixa]);
    for (let i = 0; cp.status !== 0 && i < limite; i++) {
      const c = emConflito();
      if (c.erro) return falhaDoDiff(c.erro);
      conflitos = c.lista;
      const alvo = conflitoSoEmGeradas(conflitos, geradas);
      if (!alvo) return { ...cp, conflitos, regeneradas };
      const regen = regerarEmArvoreLimpa(repo, { faixa, alvo });
      if (regen.erro) return falha(regen.erro);
      for (const s of alvo) {
        writeFileSync(path.join(repo, s.caminho), regen.conteudos.get(s.caminho));
        const add = tentar(repo, ["add", "--", s.caminho]);
        if (add.status !== 0) return falha(`git add ${s.caminho}: ${add.erro}`);
        if (!regeneradas.some((x) => x.caminho === s.caminho)) regeneradas.push({ caminho: s.caminho, comando: s.comando });
      }
      const resta = emConflito();
      if (resta.erro) return falhaDoDiff(resta.erro);
      if (resta.lista.length) {
        conflitos = resta.lista;
        return falha(`regerada, segue em conflito: ${resta.lista.join(", ")}`);
      }
      // Regerada igual ao HEAD, o commit da filha fica vazio e o `--continue` recusa: não há o que
      // trazer dele, e ele sai da faixa (`puladas`) — o cherry-pick segue com os outros.
      const vazio = tentar(repo, ["diff", "--cached", "--quiet"]).status === 0;
      if (vazio) puladas.push(rodar(repo, ["rev-parse", "CHERRY_PICK_HEAD"]));
      cp = vazio ? tentar(repo, ["cherry-pick", "--skip"]) : tentar(repo, ["-c", "core.editor=true", "cherry-pick", "--continue"]);
    }
    return cp.status === 0 ? { ...cp, regeneradas, puladas } : { ...cp, conflitos, regeneradas };
  } catch (e) {
    return falha(`regenerar: ${String(e?.message ?? e).split("\n")[0]}`);
  }
}

// `core.quotePath=false`: caminho não-ASCII sai cru, não entre aspas — senão foge do `PROSA_RE` e da allowlist de carimbo.
const SEM_ASPAS = ["-c", "core.quotePath=false"];

/** Carimbo do adaptador do repositório; projeto sem carimbo declarado ⇒ `perguntar` pelo `ErroPlano`. */
function carimboDo(repo) {
  const { carimbo } = codigoDoAdaptador(repo);
  exigir(carimbo, "sem-carimbo-no-adaptador", `o adaptador de ${repo} não declara carimbo`);
  return carimbo;
}

/** Classe do commit pelo carimbo do adaptador (`codigo`/prosa); sem carimbo declarado, todo commit é código. */
function classeDoCommit(repo, arquivos) {
  const { carimbo } = codigoDoAdaptador(repo);
  return carimbo ? carimbo.classeDoCommit(arquivos) : "codigo";
}

function arquivosDoCommit(repo, c) {
  return nulos(rodar(repo, ["diff-tree", "-z", "--no-commit-id", "--name-only", "-r", "--root", c], { cru: true }));
}

/** Último commit de código (`classeDoCommit`) da lista, do mais velho ao mais novo; null se só prosa. */
function ultimoCommitDeCodigo(repo, commits) {
  for (let i = commits.length - 1; i >= 0; i--) if (classeDoCommit(repo, arquivosDoCommit(repo, commits[i])) === "codigo") return commits[i];
  return null;
}

/** Último commit de código no histórico do HEAD (primeiro pai), do mais novo para trás; null se nenhum. */
function ultimoCodigoNoHead(repo) {
  for (const c of rodar(repo, ["rev-list", "--first-parent", "HEAD"]).split("\n").filter(Boolean))
    if (classeDoCommit(repo, arquivosDoCommit(repo, c)) === "codigo") return c;
  return null;
}

/**
 * Cherry-pick muda o sha de todo commit trazido: carimbo que a filha gravou
 * para o último commit de código dela fica órfão no ramo, e o rito do brief
 * (que procura `<sha8>.md` do último commit não-prosa por `ls-tree`) refaz a
 * rodada B só para carimbar o sha novo. `{ de, para, carimbo }` quando a ponta
 * tem carimbo para o sha da filha e ele não é o do commit trazido; `para`
 * nulo quando nenhum commit trazido cita o sha da filha no `cherry picked from`.
 */
function carimboOrfaoDoCherryPick(repo, { faixa, ponta, antes, depois }) {
  const de = ultimoCommitDeCodigo(repo, faixa);
  if (!de) return null;
  const achar = codigoDoAdaptador(repo).carimbo?.achar;
  if (!achar) return null;
  const carimbo = achar({
    sha: de,
    arquivosDoHead: rodar(repo, ["ls-tree", "-r", "--name-only", ponta]).split("\n"),
    lerArquivo: (p) => rodar(repo, ["show", `${ponta}:${p}`]),
  });
  if (!carimbo) return null;
  const trazidos = rodar(repo, ["rev-list", `${antes}..${depois}`]).split("\n").filter(Boolean);
  const para = trazidos.find((c) => shaDoCherryPick(rodar(repo, ["log", "-1", "--format=%B", c])) === de) ?? null;
  return para === de ? null : { de, para, carimbo };
}

// ── registro da trazida ──────────────────────────────────────────────────────

/**
 * Objeto de commit fora do ramo (árvore vazia, pai = ponta da filha, o que
 * mantém os commits dela alcançáveis até a conferência), com os dados do
 * trazer nos trailers.
 */
function gravarTrazida(repo, d) {
  const vazia = rodar(repo, ["mktree"], { entrada: "" });
  const msg = [
    `Conducao: ${d.task} tentativa ${d.tentativa} trazida`,
    "",
    [
      `Conducao-Task: ${d.task}`,
      `Conducao-Tentativa: ${d.tentativa}`,
      `Conducao-Nonce: ${d.nonce}`,
      `Conducao-Marcador: ${d.marcador}`,
      `Conducao-Sha-Filha: ${d.ponta}`,
      `Conducao-Sessao-Filha: ${d.sessao ?? "-"}`,
      `Conducao-Base: ${d.base}`,
      `Conducao-Ate: ${d.ate}`,
      `Conducao-Modo: ${d.modo}`,
      // Sempre, mesmo vazio: ausente ≠ vazio (débito `conducao-consentidos-do-trailer-ausente-vazio`).
      `Conducao-Consentidos: ${Buffer.from(JSON.stringify(d.consentidos ?? []), "utf8").toString("base64url")}`,
      // D-VEGA20-26: sempre, mesmo vazio (ausente ≠ vazio): o que veio de fora dos Outputs e o canonico à parte.
      `Conducao-Fora-Dos-Outputs: ${Buffer.from(JSON.stringify(d.foraDosOutputs ?? []), "utf8").toString("base64url")}`,
      `Conducao-Canonico-Alterado: ${d.canonicoAlterado ? "sim" : "nao"}`,
    ].join("\n"),
  ].join("\n");
  const obj = rodar(repo, ["commit-tree", vazia, "-p", d.ponta, "-m", msg]);
  const ref = refs.trazida(d.ciclo, d.task, d.tentativa);
  rodar(repo, ["update-ref", ref, obj, "0".repeat(40)]);
  return ref;
}

/**
 * Os casos do trailer `Conducao-Consentidos`: a lista, ou null quando não se
 * lê. Ausente ⇒ `undefined`, distinto do vazio: o `trazer` grava o trailer
 * sempre desde a VEGA-19 T16, e a trazida sem ele é de antes da T33 (sem caso
 * a registrar).
 */
export function consentidosDoTrailer(v) {
  if (v === undefined) return undefined;
  try {
    const lista = JSON.parse(Buffer.from(v, "base64url").toString("utf8"));
    return Array.isArray(lista) && lista.every((c) => c && typeof c.caso === "string" && typeof c.fase === "string") ? lista : null;
  } catch {
    return null;
  }
}

/**
 * Os caminhos do trailer `Conducao-Fora-Dos-Outputs` (D-VEGA20-26): a lista,
 * `undefined` quando ausente (trazida de antes da T43) ou null quando não se lê.
 */
export function foraDosOutputsDoTrailer(v) {
  if (v === undefined) return undefined;
  try {
    const lista = JSON.parse(Buffer.from(v, "base64url").toString("utf8"));
    return Array.isArray(lista) && lista.every((c) => typeof c === "string") ? lista : null;
  } catch {
    return null;
  }
}

/** `Conducao-Canonico-Alterado`: `sim`/`nao`; ausente ⇒ undefined; outro valor é ilegível (null), nunca "não alterado". */
export function canonicoAlteradoDoTrailer(v) {
  if (v === undefined) return undefined;
  return { sim: true, nao: false }[v] ?? null;
}

/** Os trailers do relato (D-VEGA20-26), crus, para a marca `conferida` levar adiante; só os presentes. */
export const TRAILERS_DO_RELATO = Object.freeze(["Conducao-Fora-Dos-Outputs", "Conducao-Canonico-Alterado"]);
function relatoDoTrailer(tr) {
  // O que não se lê vai à marca como `ilegivel` (lido de novo como null), nunca o texto cru adiante.
  const legivel = { "Conducao-Fora-Dos-Outputs": (v) => foraDosOutputsDoTrailer(v) !== null, "Conducao-Canonico-Alterado": (v) => canonicoAlteradoDoTrailer(v) !== null };
  return Object.fromEntries(TRAILERS_DO_RELATO.filter((k) => tr[k] !== undefined).map((k) => [k, legivel[k](tr[k]) ? tr[k] : "ilegivel"]));
}

/**
 * O relato de uma trazida ou de uma marca `conferida`, lido dos trailers
 * crus (D-VEGA20-26): `{ foraDosOutputs, canonicoAlterado }`, cada um
 * `undefined` quando ausente e `null` quando ilegível.
 */
export function relatoDosTrailers(tr = {}) {
  return { foraDosOutputs: foraDosOutputsDoTrailer(tr["Conducao-Fora-Dos-Outputs"]), canonicoAlterado: canonicoAlteradoDoTrailer(tr["Conducao-Canonico-Alterado"]) };
}

/**
 * O `settings*.json` muda, entre `marcador` e `ponta`, o que liga o gate de
 * publicação (`settingsMudaAParada`, D-VEGA20-26): o texto de cada lado vem
 * por `<rev>:<caminho>`, que o git lê literal. Ausente num lado é ausente;
 * erro de leitura de quem existe conta como mudança: o trazer para, nunca
 * segue calado.
 */
function diffRegistraAParada(repo, marcador, ponta, caminho) {
  const ILEGIVEL = "\u0000ilegivel";
  const lado = (rev) => {
    const r = tentar(repo, ["cat-file", "blob", `${rev}:${caminho}`]);
    if (r.status === 0) return r.saida;
    // Ausente só quando a árvore se lê e não tem o caminho; qualquer outra falha (prazo, erro) é ilegível.
    const ls = tentar(repo, ["--literal-pathspecs", "ls-tree", "--name-only", rev, "--", caminho]);
    return ls.status === 0 && ls.saida.trim() === "" ? undefined : ILEGIVEL;
  };
  return settingsMudaAParada(lado(marcador), lado(ponta));
}

/** Registros `trazida` pendentes do ciclo (sem conferência nem revert gravados). */
export function lerTrazidas(repo, ciclo) {
  const prefixo = `refs/conducao-local/${ciclo}/trazida/`;
  const bruto = rodar(repo, ["for-each-ref", "--format=%(refname)%1f%(objectname)%1f%(trailers:only=true,unfold=true)%1e", prefixo]);
  const out = [];
  for (const reg of bruto.split("\x1e")) {
    const [nome, obj, bloco = ""] = reg.replace(/^\n/, "").split("\x1f");
    if (!nome) continue;
    const m = /\/(T\d{1,3})\/(\d+)$/.exec(nome);
    if (!m) continue;
    const tr = {};
    for (const l of bloco.split("\n")) {
      const k = /^([A-Za-z0-9-]+):\s*(.*)$/.exec(l.trim());
      if (k) tr[k[1]] = k[2];
    }
    out.push({
      ref: nome,
      objeto: obj,
      task: m[1],
      tentativa: Number(m[2]),
      nonce: tr["Conducao-Nonce"] ?? null,
      marcador: tr["Conducao-Marcador"] ?? null,
      ponta: tr["Conducao-Sha-Filha"] ?? null,
      sessao: tr["Conducao-Sessao-Filha"] && tr["Conducao-Sessao-Filha"] !== "-" ? tr["Conducao-Sessao-Filha"] : null,
      base: tr["Conducao-Base"] ?? null,
      ate: tr["Conducao-Ate"] ?? null,
      modo: tr["Conducao-Modo"] ?? null,
      // Ausente ⇒ [] (trazida de antes da T33, sem caso a registrar); ilegível segue null.
      consentidos: tr["Conducao-Consentidos"] === undefined ? [] : consentidosDoTrailer(tr["Conducao-Consentidos"]),
      // D-VEGA20-26: ausente ⇒ undefined (trazida de antes da T43, sem a lista); ilegível ⇒ null.
      foraDosOutputs: foraDosOutputsDoTrailer(tr["Conducao-Fora-Dos-Outputs"]),
      canonicoAlterado: canonicoAlteradoDoTrailer(tr["Conducao-Canonico-Alterado"]),
      // O texto cru dos dois, que a marca `conferida` copia: o relato sobrevive ao apagar do registro.
      relato: relatoDoTrailer(tr),
    });
  }
  return out;
}

function trazidaDaTask(repo, ciclo, task) {
  const delas = lerTrazidas(repo, ciclo).filter((r) => r.task === task);
  exigir(delas.length === 1, delas.length ? "trazida-ambigua" : "sem-trazida", `${delas.length} registro(s) trazida de ${task} (esperado 1)`);
  const r = delas[0];
  exigir(r.base && r.ate && r.ponta && r.nonce, "trazida-incompleta", `registro ${r.ref} sem base/ate/ponta/nonce`);
  return r;
}

// ── 5. apagar ────────────────────────────────────────────────────────────────

/** Apaga a referência da tentativa no origin e a local. */
export function apagarTentativa(repo, ciclo, task, n) {
  const ref = refs.tentativa(ciclo, task, n);
  const push = tentar(repo, ["push", "--porcelain", "origin", `:${ref}`], { rede: true });
  const origin = push.status === 0 ? "apagada" : /remote ref does not exist|unable to delete/.test(push.erro) ? "ausente" : "falhou";
  exigir(origin !== "falhou", "apagar-falhou", `push de remoção de ${ref} falhou: ${push.erro.split("\n").at(-1)}`);
  tentar(repo, ["update-ref", "-d", refs.tentativaLocal(ciclo, task, n)]);
  // O brief não sustenta estado: remoção que falha fica dita na saída e o `limpar` a varre.
  const refBrief = refs.brief(ciclo, task, n);
  const pb = tentar(repo, ["push", "--porcelain", "origin", `:${refBrief}`], { rede: true });
  // Só "não existe" é ausente (tentativa de script anterior ao brief); recusa de outro tipo é falha dita.
  const brief = pb.status === 0 ? "apagada" : /remote ref does not exist/.test(pb.erro) ? "ausente" : "falhou";
  return {
    ref,
    origin,
    local: refs.tentativaLocal(ciclo, task, n),
    brief: { ref: refBrief, origin: brief, ...(brief === "falhou" ? { detalhe: pb.erro.split("\n").at(-1) } : {}) },
  };
}

// ── 4. conferir-carimbo · registrar-conferencia · recusa · revert ───────────

/**
 * Carimbo que a filha gravou para o que foi trazido: o último commit não-prosa
 * da faixa trazida (pelo sha da filha — o `cherry picked from`, quando houve
 * cherry-pick) tem de ter carimbo na árvore do HEAD, com `sha:` igual a ele e
 * `veredito:` que aprova. Faixa só de prosa não exige carimbo, como no guard
 * de pre-push. Falta ou falha ⇒ `perguntar` (D-VEGA22-23); a decisão é
 * `verbos.desfechoDoCarimbo`.
 */
export function conferirCarimbo({ repo, ciclo, task }) {
  const r = trazidaDaTask(repo, ciclo, task);
  const base = { acao: "conferir-carimbo", ciclo, task, tentativa: r.tentativa, nonce: r.nonce };
  const commits = rodar(repo, ["rev-list", "--reverse", `${r.base}..${r.ate}`]).split("\n").filter(Boolean);
  const ultimo = ultimoCommitDeCodigo(repo, commits);
  const lerArquivo = (p) => rodar(repo, ["show", `HEAD:${p}`]);
  return verbos.desfechoDoCarimbo({
    base,
    ultimo,
    modo: r.modo,
    corpo: () => rodar(repo, ["log", "-1", "--format=%B", ultimo]),
    achar: (sha) => carimboDo(repo).achar({ sha, arquivosDoHead: rodar(repo, ["ls-tree", "-r", "--name-only", "HEAD"]).split("\n"), lerArquivo }),
    ler: lerArquivo,
  });
}

function taskDoPlano(repo, ciclo, task) {
  const autorizacao = currentAuthorization(repo, ciclo);
  exigir(autorizacao, "sem-autorizacao", `nenhuma fase de ${ciclo} autorizada`);
  const { plano } = lerPlanoCongelado(repo, ciclo, autorizacao);
  const t = plano.porId.get(task);
  exigir(t, "task-ausente", `${task} não está no plano congelado`);
  return t;
}

/** Caso de conferência do operador da task, com os casos que o adaptador do repositório declara (T14). */
function casoDaTask(repo, t) {
  const caso = verbos.casoDeConferencia(t, lerAdaptador(repo).conferencia);
  // Task de rodadas (marca de `marcasDeRodadas` do código do adaptador) sem caso
  // declarado viraria task comum e fecharia sem o approval: recusa.
  exigir(
    caso || !t.rodadas,
    "conferencia-nao-declarada",
    `${t.id} é de rodadas no plano (${t.marcas.join(", ")}), mas o adaptador de ${repo} não declara o caso em \`conferencia\``,
  );
  return caso;
}

/**
 * `Conducao: T<k> conferida` com os trailers que o `auditar` cobra: manual
 * (workstation), maestra (estação maestra) ou da filha, lendo o registro
 * `trazida` e o apagando. O que se exige de cada modo — Verificação e
 * publicação contra o plano congelado, o sim do operador — é
 * `verbos.politicaDaConferencia`.
 */
export function registrarConferencia({ repo, ciclo, task, verificacao, publicacao, manual = false, maestra = false, sim = null, sessao = null, operador = null, fora = null, autorizadas = null, pergunta = null, conductorSession = null }) {
  if (fora !== null) return registrarFeitaFora({ repo, ciclo, task, sha: fora, verificacao, publicacao, sim, sessao, manual, maestra, operador, autorizadas, pergunta, conductorSession });
  verbos.exigirUsoDaConferencia({ task, manual, maestra, publicacao });
  // Em passagem a condutora não publica (VEGA-37 T15): a conferência que registra publicação feita recusa.
  if (publicacao === "feita") exigirForaDaPassagem(repo, "a publicação", ciclo);
  const t = taskDoPlano(repo, ciclo, task);
  if (!manual && !maestra && !sim && !operador && verificacao === "verde" && publicacao === "nao-se-aplica") {
    const repaired = repairedMark(repo, ciclo, task);
    if (repaired) {
      const trailers = { ...repaired.trailers };
      delete trailers["Conducao-Base"];
      delete trailers["Conducao-Ate"];
      const sha = commitVazio(repo, ciclo, `Conducao: ${task} conferida`, { corpo: "Conserto reconferido.", trailers });
      return comCopia(repo, ciclo, { acao: "conferida", ciclo, task, sha });
    }
  }
  // Modo novo (VEGA-38 T55): a pendente já passou pela trazida e pela conferência do operador.
  const pending = pendingMark(repo, ciclo, task);
  const caso = pending ? null : casoDaTask(repo, t);
  // A publicação declarada se confere no plano congelado e no do HEAD (VEGA-38 T67).
  const published = publicacao === "feita" ? publishedDeclarations(repo, ciclo, t) : [];
  const uncovered = onlyUncovered(autorizadas, published);
  const released = uncovered ? null : releasedBy({ repo, ciclo, t, publicacao, sim, autorizadas });
  const releasedTrailer = released ? { "Conducao-Liberada": released.liberada } : {};
  // `feita` no modo novo só supera uma pendente: antes dela, o laço da maestra nunca publicaria.
  exigir(!(publicacao === "feita" && !manual && !pending && publicaNaConducao(t) && isNewMode(repo, ciclo)), "feita-sem-pendente", `${task} publica na condução: confira com --publicacao pendente e grave feita depois do PUBLICADA`);
  const p = verbos.politicaDaConferencia({
    newMode: publicacao === verbos.PUBLICACAO_PENDENTE && isNewMode(repo, ciclo),
    task,
    t,
    verificacao,
    publicacao,
    manual,
    maestra,
    sim,
    sessao,
    caso,
    operador,
    nomeDoOperador: nomeDoOperador(repo),
    // A publicação declarada no plano autorizado fecha sem --sim (VEGA-38 T29).
    autorizada: uncovered ? null : publicacaoAutorizada(autorizadas, t),
    confirmado: publicacao === "feita" && pergunta !== null && Boolean(exigirSimDaPublicacao({ repo, ciclo, t: uncovered ?? published.at(-1), sim, pergunta, maestra: conductorSession })),
    approval: () => {
      const caminho = caminhoDoApproval(repo, ciclo, caso.arquivo);
      return { caminho, verdict: approvalNoHead(repo, caminho)?.verdict };
    },
  });
  // Conferência do operador por pergunta, sem a resposta dele: nada grava.
  if (p.acao === "perguntar") {
    // A mesma pergunta do `proximo`: com a tentativa trazida, quando há.
    const r = lerTrazidas(repo, ciclo).filter((x) => x.task === task).at(-1);
    return perguntar(p.motivo, { ...p, ciclo, ...(r ? { tentativa: r.tentativa, nonceTentativa: r.nonce, ref: r.ref } : {}) });
  }
  // Sobre a pendente, `feita` (publicada) e nova `pendente` (conserto na linha) gravam-se sem o
  // registro da trazida, que a conferência apagou. O conserto sai da faixa antiga: sem `Base`/`Ate`,
  // os commits da task se acham pelo assunto.
  if (pending && publicacao !== "nao-se-aplica") {
    const trailers = { ...pending.trailers, "Conducao-Publicacao": publicacao, ...releasedTrailer };
    if (publicacao === verbos.PUBLICACAO_PENDENTE) {
      delete trailers["Conducao-Base"];
      delete trailers["Conducao-Ate"];
    }
    const sha = commitVazio(repo, ciclo, p.subject, { corpo: p.corpo, trailers });
    return comCopia(repo, ciclo, { acao: "conferida", ciclo, task, sha, ...p.saida });
  }
  if (p.via !== "filha") {
    const sha = commitVazio(repo, ciclo, p.subject, { corpo: p.corpo, trailers: { ...p.trailers, ...releasedTrailer } });
    return comCopia(repo, ciclo, { acao: "conferida", ciclo, task, sha, ...p.saida });
  }
  const r = trazidaDaTask(repo, ciclo, task);
  // Caso consentido da trazida ainda sem registro (ou registro ilegível): a mesma
  // pergunta do `proximo`, sem gravar a conferência nem apagar a trazida (D-VEGA37-37).
  const falta = faltaDaTrazida(repo, ciclo, r);
  if (falta === null) return perguntaTrazidaIlegivel({ ciclo, task, tentativa: r.tentativa, registro: r.ref });
  if (falta.length) {
    return perguntar("consentimento-nao-gravado", {
      ciclo,
      task,
      tentativa: r.tentativa,
      trazido: true,
      registro: r.ref,
      faltam: falta === null ? null : falta.length,
      remedio: "regravar-consentimentos",
      comando: `regravar-consentimentos ${task} --tentativa ${r.tentativa}`,
      detalhe: `o trabalho da ${task} foi trazido; ${falta === null ? "os casos do registro trazida não se leem" : `${falta.length} caso(s) que seguiram sem pergunta estão sem registro`}. Rodar o regravar-consentimentos antes de conferir a task.`,
    });
  }
  exigir(ancestral(repo, r.ate, "HEAD") === true, "trazido-fora-do-ramo", `${r.ate} (trazido de ${task}) não está no HEAD`);
  const sessaoFilha = verbos.sessaoDaFilha({ task, sessao, r, daConducao: sessoesDeQuemConduz(repo, ciclo) });
  const sha = commitVazio(repo, ciclo, p.subject, { corpo: p.corpo, trailers: { ...verbos.trailersDaFilha({ task, r, sessaoFilha, verificacao, publicacao, dispensa: p.dispensa }), ...releasedTrailer } });
  rodar(repo, ["update-ref", "-d", r.ref]);
  return comCopia(repo, ciclo, { acao: "conferida", ciclo, task, tentativa: r.tentativa, nonce: r.nonce, sha, ...p.saida });
}

// ── sessão de quem conduz · corrigir-sessao (hotfix vega-sessao-da-marca) ───
//
// O caso real (F4 do NEXS-32, 19/12/2026): a condutora conferiu a T21 com `--sessao` igual à
// própria sessão. O verbo aceitou, a marca gravou a condutora como filha decidida, e o `proximo`
// passou a emitir só o `arquivar` dela mesma, fora da entrada; o laço não andava. Refazer a
// conferência não serve (o registro `trazida` já foi apagado), e nada corrigia a marca gravada.

/** Sessão da nuvem: `session_…`, `cse_…` ou o id curto dos testes. */
const SESSAO_RE = /^[A-Za-z0-9_-]{2,128}$/;

/**
 * As sessões de quem conduz o ciclo, que nunca são a da operária de uma task: a da árvore do
 * ciclo (`repo`) e a da árvore de onde o verbo roda (`cwd`), pela pasta da ponte
 * (`bridge-cse_<X>` ⇔ `session_<X>`, `sessaoDaArvore`), mais as que as marcas
 * gravam como condutora (`Conducao-Sessao-Maestra`, de task de estação condutora). Árvore fora da
 * ponte não dá sessão; as das marcas valem sempre.
 */
export function sessoesDeQuemConduz(repo, ciclo, { cwd = process.cwd(), marcas = null } = {}) {
  const out = new Set();
  const por = (s) => {
    if (!s || s === "-") return;
    out.add(s);
    // A mesma sessão nas duas formas do id (`session_<X>`, `cse_<X>`): a recusa não escapa pela grafia.
    const m = /^(?:session|cse)_([A-Za-z0-9]+)$/.exec(s);
    if (m) for (const f of [`session_${m[1]}`, `cse_${m[1]}`]) out.add(f);
  };
  for (const s of [sessaoDaArvore(repo), sessaoDaArvore(cwd)]) por(s);
  for (const m of marcas ?? lerMarcas(repo, "HEAD", ciclo)) por(m.trailers?.["Conducao-Sessao-Maestra"]);
  return out;
}

/**
 * A árvore da ponte de `sessao` entre as worktrees do repositório, só se em HEAD solto: a operária
 * trabalha solta, no marcador da tentativa; quem conduz fica no ramo do ciclo, e a árvore dela teria
 * no reflog as pontas que trouxe. `null` quando não há.
 */
function arvoreDaOperaria(repo, sessao) {
  const r = tentar(repo, ["worktree", "list", "--porcelain"]);
  if (r.status !== 0) return null;
  for (const bloco of r.saida.split(/\n\s*\n/)) {
    const linhasDoBloco = bloco.split("\n");
    const caminho = linhasDoBloco.find((l) => l.startsWith("worktree "))?.slice("worktree ".length);
    if (!caminho || sessaoDaArvore(caminho) !== sessao) continue;
    if (!linhasDoBloco.includes("detached") || !existsSync(caminho)) return null;
    return caminho;
  }
  return null;
}

/**
 * Os commits por onde a tentativa de `task` com `nonce` passou, com a origem de cada um: a ponta
 * gravada nas marcas dela (`Conducao-Sha-Filha` com o mesmo `Conducao-Nonce`), a ponta e o marcador
 * do registro `trazida` dela, o marcador local que cita o nonce e o aviso que termina nele (o objeto e
 * o pai, que é a ponta da operária). O pai do marcador não entra: é o HEAD do ciclo no `abrir`, que
 * toda operária da época tem no reflog. Nem entra o que já está no histórico do ciclo (`HEAD`): ele é
 * comum a toda árvore que o buscou. Sha curto que não se resolve fica de fora.
 */
function pontasDaTentativa(repo, ciclo, task, nonce, marcas) {
  const out = new Map();
  const por = (rev, origem) => {
    const sha = rev ? revOuNull(repo, rev) : null;
    if (sha && !out.has(sha)) out.set(sha, origem);
  };
  for (const m of marcas)
    if (m.task === task && m.trailers?.["Conducao-Nonce"] === nonce && m.trailers?.["Conducao-Sha-Filha"])
      por(m.trailers["Conducao-Sha-Filha"], `ponta da marca ${m.sha.slice(0, 12)}`);
  for (const r of lerTrazidas(repo, ciclo).filter((x) => x.task === task && x.nonce === nonce)) {
    por(r.ponta, `ponta do registro ${r.ref}`);
    por(r.marcador, `marcador do registro ${r.ref}`);
  }
  const prefixos = [`refs/conducao-local/${ciclo}/${task}/`, `refs/conducao-aviso/${ciclo}/${task}/`, `refs/conducao-local/${ciclo}/aviso/${task}/`, `refs/conducao-busca/${ciclo}/aviso/${task}/`];
  const r = tentar(repo, ["for-each-ref", "--format=%(refname)%1f%(objectname)%1f%(parent)%1f%(subject)", ...prefixos]);
  for (const l of r.status === 0 ? linhas(r.saida) : []) {
    const [nome, obj, pais = "", subject = ""] = l.split("\x1f");
    const mk = RE.marcador.exec(subject);
    if (mk) {
      if (mk[1] === task && mk[3] === nonce) por(obj, nome);
      continue;
    }
    // O aviso: `T<k>-OK|FALHA|PASSADA … <nonce>`, o nonce no fim da linha.
    if (subject.startsWith(`${task}-`) && subject.trim().split(/\s+/).at(-1) === nonce) {
      por(obj, nome);
      for (const pai of pais.split(" ").filter(Boolean)) por(pai, `pai de ${nome}`);
    }
  }
  for (const sha of [...out.keys()]) if (ancestral(repo, sha, "HEAD") !== false) out.delete(sha);
  return out;
}

/** HEAD e reflog do HEAD da árvore `arvore` (Set de shas; vazio se não se lê). */
function commitsDaArvore(arvore) {
  const out = new Set();
  const head = tentar(arvore, ["rev-parse", "--verify", "-q", "HEAD"]);
  if (head.status === 0 && head.saida) out.add(head.saida);
  const log = tentar(arvore, ["reflog", "show", "--format=%H", "HEAD"]);
  for (const l of log.status === 0 ? linhas(log.saida) : []) out.add(l.trim());
  return out;
}

/**
 * Os contratos com que `sessao` nasceu, lidos dos transcripts dela pela regra dos guards de operária
 * (`contratosPeloIdDaSessao` de `hooks/lib/sessao-operaria.js`, que sabe onde a estação guarda os
 * transcripts). Sobrevive à limpeza da árvore arquivada. `{ contratos, naoLi }`: `naoLi` diz o que
 * não se leu, para a recusa não o chamar de "não nasceu da task".
 */
function contratosDoTranscript(sessao, pasta) {
  return sessaoOperaria.contratosPeloIdDaSessao(sessao, pasta === undefined ? undefined : { pasta });
}

/**
 * Prova de que `sessao` é a operária da tentativa de `task` com `nonce` (o da marca corrigida):
 * uma marca dessa tentativa ou o registro `trazida` dela a grava; um transcript dela nasceu da
 * partida de `task` deste ciclo com esse nonce; ou a árvore da ponte dela (`bridge-cse_<X>`, em
 * HEAD solto) passou por uma ponta dessa tentativa (`pontasDaTentativa`). A operária de outra
 * tentativa da mesma task não prova: ela não é quem a marca devia ter gravado. `naoLi` recebe o que
 * não se leu. `{ tipo, detalhe }` ou `null`.
 */
export function provaDaSessao(repo, ciclo, task, nonce, sessao, { marcas = lerMarcas(repo, "HEAD", ciclo), transcripts, naoLi = [] } = {}) {
  const marca = marcas.find((m) => m.task === task && m.trailers?.["Conducao-Nonce"] === nonce && m.trailers?.["Conducao-Sessao-Filha"] === sessao);
  if (marca) return { tipo: "marca", detalhe: `a marca ${marca.sha.slice(0, 12)} já a grava` };
  const trazida = lerTrazidas(repo, ciclo).find((x) => x.task === task && x.nonce === nonce && x.sessao === sessao);
  if (trazida) return { tipo: "trazida", detalhe: `o registro ${trazida.ref} a grava` };
  const lidos = contratosDoTranscript(sessao, transcripts);
  naoLi.push(...lidos.naoLi);
  const c = lidos.contratos.find((x) => x.task === task && x.nonce === nonce && (!x.ciclo || x.ciclo === ciclo));
  if (c) return { tipo: "transcript", detalhe: `o transcript ${path.basename(c.arquivo)} nasceu da partida de ${task}${c.tentativa ? ` tentativa ${c.tentativa}` : ""}, nonce ${c.nonce}` };
  const arvore = arvoreDaOperaria(repo, sessao);
  if (!arvore) return null;
  const daArvore = commitsDaArvore(arvore);
  for (const [sha, origem] of pontasDaTentativa(repo, ciclo, task, nonce, marcas))
    if (daArvore.has(sha)) return { tipo: "arvore", detalhe: `a árvore ${path.basename(arvore)} passou por ${sha.slice(0, 12)}, ${origem}` };
  return null;
}

/**
 * `corrigir-sessao T<k> --de <sessão gravada> --para <sessão da operária>`: grava a marca
 * `Conducao: T<k> sessao corrigida`, que troca a sessão da conferência (ou da rodada) da task na
 * leitura das filhas decididas (`decididasComSessaoDasMarcas`), sem reescrever o histórico. Depois
 * dela, o `arquivar` mira a operária real; já arquivada na entrada, o laço segue.
 *
 * Recusa: `--de` que não é a sessão vigente da task nas marcas (`sessao-nao-gravada`); `--para` de
 * quem conduz (`sessao-da-condutora`); `--para` que o repositório não conhece para a task
 * (`sessao-desconhecida`, `provaDaSessao`).
 */
export function corrigirSessao({ repo, ciclo, task, de, para }) {
  exigir(TASK_RE.test(task ?? ""), "uso", `task inválida: ${task}`);
  exigir(SESSAO_RE.test(de ?? ""), "uso", `corrigir-sessao exige --de <sessão gravada na marca> (veio ${JSON.stringify(de ?? null)})`);
  exigir(SESSAO_RE.test(para ?? ""), "uso", `corrigir-sessao exige --para <sessão da operária> (veio ${JSON.stringify(para ?? null)})`);
  exigir(de !== para, "uso", "--de e --para são a mesma sessão: nada a corrigir");
  const marcas = lerMarcas(repo, "HEAD", ciclo);
  exigir(!sessoesDeQuemConduz(repo, ciclo, { marcas }).has(para), "sessao-da-condutora", `${para} é a sessão de quem conduz: --para é a da operária de ${task}`);
  const decididas = decididasComSessaoDasMarcas(marcas);
  const vigentes = decididas.filter((d) => d.task === task);
  const alvo = vigentes.find((d) => d.sessao === de);
  // A leitura guarda uma tarefa por sessão (a da última marca): `de` vigente em outra task se diz.
  const emOutra = alvo ? null : decididas.find((d) => d.sessao === de);
  exigir(
    alvo,
    "sessao-nao-gravada",
    `${de} não é a sessão que as marcas de ${task} gravam hoje (${vigentes.map((d) => d.sessao).join(", ") || "nenhuma"})${emOutra ? `: ela vale hoje pela ${emOutra.task}, a última marca que a grava; corrigir a ${emOutra.task} antes` : ": nada a corrigir"}`,
  );
  const naoLi = [];
  const prova = provaDaSessao(repo, ciclo, task, alvo.nonce, para, { marcas, naoLi });
  exigir(
    prova,
    "sessao-desconhecida",
    `${para} não é uma sessão que este repositório conheça para ${task}: nenhuma marca nem registro trazida da tentativa ${alvo.nonce} a grava, nenhum transcript dela nasceu da partida de ${task} deste ciclo com esse nonce, e nenhuma árvore da ponte dela (bridge-cse_<X>, em HEAD solto) passou pelo marcador, aviso ou ponta dessa tentativa${naoLi.length ? ` (não li: ${naoLi.join("; ")})` : ""}`,
  );
  const sha = commitVazio(repo, ciclo, `Conducao: ${task} sessao corrigida`, {
    corpo: `A marca ${alvo.sha.slice(0, 12)} gravou ${de} como a sessão da operária de ${task}; a operária é ${para} (${prova.detalhe}).`,
    trailers: { "Conducao-Task": task, [TRAILER_SESSAO_DE]: de, [TRAILER_SESSAO_PARA]: para, "Conducao-Corrige": alvo.sha, "Conducao-Prova": prova.tipo },
  });
  return comCopia(repo, ciclo, { acao: "sessao-corrigida", ciclo, task, sessao: para, de, para, corrige: alvo.sha, prova: prova.tipo, sha });
}

// ── tarefa feita fora da condução (ciclo sem ramo) ──────────────────────────

/** O subject de um commit é da task `t` do ciclo: o `**Commit:**` dela, exato, ou `<ciclo>-F<n>/T<k> — …` (barra ou ponto). */
export function subjectDaTask(subjectDoCommit, ciclo, t) {
  const s = String(subjectDoCommit ?? "").trim();
  if (!s || /^Conducao: /.test(s)) return false;
  if (t.commit && s === t.commit) return true;
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${esc(ciclo)}-${esc(t.fase)}[/.]${esc(t.id)} — `).test(s);
}

/**
 * Os commits do HEAD posteriores ao último commit que mexeu no plano do ciclo, do mais novo ao
 * mais velho: `[{ sha, subject }]`. Commit anterior ao plano vigente não é task dele (nem o
 * `**Commit:**` genérico que já existia, nem a task renumerada por re-plano). Uma leitura por chamada.
 */
export function commitsDesdeOPlano(repo, ciclo, ref = "HEAD") {
  const caminho = caminhoDoCanonico(repo, ref, ciclo);
  // O último commit que mexeu no plano: re-plano que renumera tasks não deixa commit velho valer
  // pela task nova. Conservador: plano editado depois da task feita fora a faz abrir pelo laço.
  const ultimo = linhas(rodar(repo, ["log", "-1", "--format=%H", ref, "--", caminho]))[0];
  const faixa = ultimo ? `${ultimo}..${ref}` : ref;
  return linhas(rodar(repo, ["log", "--format=%H%x1f%s", faixa]))
    .map((l) => {
      const [sha, subject] = l.split("\x1f");
      return { sha, subject };
    })
    .filter((c) => c.sha);
}

/**
 * Os commits com o subject da task (`subjectDaTask`) entre os `commits` (de `commitsDesdeOPlano`).
 * É a prova de task feita fora da condução — só em ciclo sem ramo e só para task sem marca
 * nenhuma da condução (quem chama confere); fora disso, o subject de uma task nunca é prova de
 * feita (§2.2#24).
 */
export function commitsDaTask(repo, ciclo, t, commits = commitsDesdeOPlano(repo, ciclo)) {
  return commits.filter((c) => subjectDaTask(c.subject, ciclo, t));
}

/**
 * `registrar-conferencia T<k> --fora <sha> --verificacao verde|vencida|declarada-pos-merge
 * --publicacao nao-se-aplica|feita [--sim <texto>] [--sessao <id>]` (ciclo sem ramo): a task
 * feita antes de a condução a abrir, com o commit no subject dela já no HEAD, entra como
 * feita — a marca `conferida` com `Conducao-Fora: <sha>`. A Verificação roda na abertura
 * (`verde`, ou `declarada-pos-merge` se o plano a declara assim) ou fica dispensada quando a
 * task declara `**Verificação vence:** sim` (`vencida`). Task que cita publicação pede o
 * `--sim` do operador, num turno dele, dizendo o que houve com ela.
 */
/** As declarações da task que a publicação leva: a do plano congelado e a do HEAD, quando há. */
function publishedDeclarations(repo, ciclo, t) {
  const head = lerPlanoNoCommit(repo, "HEAD", ciclo).plano.porId.get(t.id);
  return head?.publicacao.length ? [t, head] : [t];
}

/**
 * A liberação antecipada que cobre a publicação da task, para a marca a nomear no relatório (VEGA-38
 * T68): vale para a feita, a pendente e a que o plano põe no fechamento ou em outra task; a task que
 * o operador diz que não publica fica fora. A marca só conta a história, nunca autoriza.
 */
function releasedBy({ repo, ciclo, t, publicacao, sim, autorizadas }) {
  if (!t.publicacao.length || (publicacao === "nao-se-aplica" && sim?.trim())) return null;
  return publishedDeclarations(repo, ciclo, t).map((x) => publicacaoAutorizada(autorizadas, x)).find((c) => c?.liberada) ?? null;
}

/**
 * A declaração sem cobertura, ou null. Um sim cobre uma declaração só: duas sem cobertura e diferentes
 * pedem cada uma o seu `autorizar-publicacao` antes.
 */
function onlyUncovered(autorizadas, declarations) {
  const open = declarations.filter((x) => !publicacaoAutorizada(autorizadas, x));
  exigir(new Set(open.map(chaveDaPublicacao)).size <= 1, "publicacao-divergente", `${open[0]?.id}: o plano autorizado da fase e o do HEAD declaram publicações diferentes, as duas sem sim — gravar cada uma por autorizar-publicacao (--commit <sha> para a que não é a do HEAD) antes de conferir`);
  return open.at(-1) ?? null;
}

/**
 * O sim à pergunta própria da publicação de `t`, conferido no registro: opção, origem humana e, em 3
 * níveis, a resposta nesta sessão ou na da maestra com o recibo (VEGA-38 T67).
 */
function exigirSimDaPublicacao({ repo, ciclo, t, sim, pergunta, maestra }) {
  exigir(PERGUNTA_ID_RE.test(pergunta ?? ""), "pergunta-ausente", `a publicação de ${t.id} exige --pergunta <p-…>, veio ${JSON.stringify(pergunta ?? null)}`);
  const perguntas = registroDoConsentimento(pecasDoConsentimento(repo), pergunta);
  const prova = exigirPerguntaDaPublicacao({ perguntas, pergunta_id: pergunta, ciclo, t, sim });
  if (maestra === null) exigir(niveisDasMarcas(lerMarcas(repo, "HEAD", ciclo)).niveis !== 3, "maestra-ausente", "em 3 níveis o sim da publicação exige a sessão da maestra (--maestra no autorizar-publicacao, --sessao-da-maestra na conferência)");
  else exigirRespostaDaMaestra({ perguntas, pergunta_id: pergunta, maestra });
  return prova;
}

/**
 * `autorizar-publicacao T<k> --sim <texto da opção> --pergunta <p-…> [--maestra <id>]`: grava
 * `Conducao: T<k> publicacao autorizada`, o sim daquela publicação (a chave do plano do HEAD), que o
 * laço da maestra lê antes de publicar.
 */
export function autorizarPublicacao({ repo, ciclo, task, sim, pergunta, maestra = null, commit = null }) {
  // `--commit`: a declaração do commit que vai ser publicado, quando difere da do HEAD.
  const from = commit === null ? "HEAD" : revOuNull(repo, commit);
  exigir(from && (commit === null || ancestral(repo, from, "HEAD") === true), "commit-fora-do-ramo", `--commit ${commit}: não é commit do HEAD`);
  const t = lerPlanoNoCommit(repo, from, ciclo).plano.porId.get(task);
  exigir(t, "task-ausente", `${task} não está no plano de ${commit ?? "HEAD"}`);
  exigir(t.publicacao.length > 0, "publicacao-fora-do-plano", `${task} não cita publicação no plano`);
  const prova = exigirSimDaPublicacao({ repo, ciclo, t, sim, pergunta, maestra });
  const chave = chaveDaPublicacao(t);
  const sha = commitVazio(repo, ciclo, `Conducao: ${task} publicacao autorizada`, {
    corpo: sim.trim(),
    trailers: { "Conducao-Ciclo-Id": ciclo, "Conducao-Publicacao-Chave": chave, "Conducao-Pergunta": pergunta, "Conducao-Pergunta-Aberta": String(Math.floor(prova.abertaEm)) },
  });
  return comCopia(repo, ciclo, { acao: "publicacao-autorizada", ciclo, task, chave, sha });
}

function registrarFeitaFora({ repo, ciclo, task, sha, verificacao, publicacao, sim, sessao, manual, maestra, operador, autorizadas, pergunta, conductorSession }) {
  exigir(TASK_RE.test(task ?? ""), "uso", `task inválida: ${task}`);
  exigir(!manual && !maestra && !operador, "uso", "--fora não combina com --manual, --condutora nem --operador");
  exigir(modoDoCiclo(repo, ciclo).semRamo, "fora-sem-modo", `${ciclo} não é conduzido sem ramo: task feita fora da condução só se reconhece no ciclo declarado em semRamo`);
  exigir(publicacao === "nao-se-aplica" || publicacao === "feita", "uso", `--publicacao feita|nao-se-aplica (veio ${publicacao})`);
  const t = taskDoPlano(repo, ciclo, task);
  const marcas = lerMarcas(repo, "HEAD", ciclo);
  const fase = currentAuthorization(repo, ciclo, marcas)?.fase ?? null;
  exigir(t.fase === fase, "fora-de-outra-fase", `${task} é da ${t.fase}, e a fase autorizada é ${fase ?? "nenhuma"}: a task feita fora se reconhece na fase dela`);
  exigir(
    !verbos.casoDeConferencia(t, lerAdaptador(repo).conferencia) && !t.rodadas,
    "fora-com-conferencia-do-operador",
    `${task} tem conferência do operador ou rodadas: feita fora, segue pelo laço (o resultado é do operador)`,
  );
  if (publicacao === "feita") exigirForaDaPassagem(repo, "a publicação", ciclo);
  const commit = revOuNull(repo, sha ?? "");
  exigir(commit, "fora-sem-commit", `--fora ${sha}: não é commit deste repositório`);
  exigir(ancestral(repo, commit, "HEAD") === true, "fora-fora-do-head", `${commit.slice(0, 8)} não está no HEAD: a task feita fora tem de estar no principal`);
  exigir(subjectDaTask(subject(repo, commit), ciclo, t), "fora-subject-de-outra", `o subject de ${commit.slice(0, 8)} não é o da ${task} (${t.commit ?? `${ciclo}-${t.fase}/${task} — …`})`);
  exigir(
    commitsDesdeOPlano(repo, ciclo).some((c) => c.sha === commit),
    "fora-antes-do-plano",
    `${commit.slice(0, 8)} é anterior ao plano vigente de ${ciclo} (o último commit que mexeu nele): não é prova de task dele`,
  );
  const daTask = marcas.filter((m) => m.task === task);
  exigir(!daTask.length, "fora-com-marca", `${task} já tem ${daTask.length} marca(s) da condução: não foi feita fora dela`);
  const esperada = t.verificacaoVence ? "vencida" : t.posMerge ? "declarada-pos-merge" : "verde";
  exigir(
    verificacao === esperada || (verificacao === "verde" && t.verificacaoVence),
    "verificacao-diverge-do-plano",
    `${task} feita fora pede --verificacao ${esperada}${t.verificacaoVence ? " (ou verde, se rodou)" : ""}, veio ${verificacao}`,
  );
  const temPublicacao = t.publicacao.length > 0;
  // `feita` fora do que o sim cobre pede a pergunta própria conferida, também aqui (VEGA-38 T67).
  const uncovered = publicacao === "feita" && temPublicacao ? onlyUncovered(autorizadas, publishedDeclarations(repo, ciclo, t)) : null;
  if (uncovered) exigirSimDaPublicacao({ repo, ciclo, t: uncovered, sim, pergunta, maestra: conductorSession });
  const released = uncovered ? null : releasedBy({ repo, ciclo, t, publicacao, sim, autorizadas });
  // Publicação que o plano põe no Pós-merge do fechamento ou em outra task: `nao-se-aplica` fecha sem o sim.
  const motivoPeloPlano = verbos.motivoDaDispensaPeloPlano(t);
  const dispensadaPeloPlano = Boolean(motivoPeloPlano) && publicacao === "nao-se-aplica";
  exigir(!temPublicacao || dispensadaPeloPlano || (sim && sim.trim()) || (publicacao === "feita" && !uncovered), "sim-ausente", `${task} cita publicação (${t.publicacao.join(", ")}): feita fora, só com --sim <texto de ${nomeDoOperador(repo)} dizendo o que houve com ela>`);
  exigir(temPublicacao || publicacao === "nao-se-aplica", "publicacao-fora-do-plano", `${task} não cita publicação no plano congelado`);
  const corpo = [
    `Feita fora da condução: ${commit.slice(0, 8)} ${subject(repo, commit)}`,
    sim && sim.trim() ? `Sim do operador: ${sim.trim()}` : null,
    dispensadaPeloPlano && !(sim && sim.trim()) ? motivoPeloPlano : null,
  ].filter(Boolean).join("\n\n");
  const trailers = {
    "Conducao-Task": task,
    "Conducao-Fora": commit,
    "Conducao-Verificacao": verificacao,
    "Conducao-Publicacao": publicacao,
    ...(sessao ? { "Conducao-Sessao-Maestra": sessao } : {}),
    ...(released ? { "Conducao-Liberada": released.liberada } : {}),
  };
  const marca = commitVazio(repo, ciclo, `Conducao: ${task} conferida`, { corpo, trailers });
  return comCopia(repo, ciclo, { acao: "conferida", ciclo, task, sha: marca, fora: commit, verificacao, publicacao });
}

// ── adotar-ciclo: o ciclo que andou fora do laço (hotfix vega-adota-ciclo-manual) ──

/**
 * O trailer da adoção. Na marca `conferida`, o sha do último commit da task feita à mão; na
 * `autorizada`, `sim` (o sim do ciclo que já valia, gravado na adoção). Só o `auditar` o lê.
 */
export const TRAILER_DA_ADOCAO = "Conducao-Adotada";
/** `Conducao-Verificacao` e `Conducao-Publicacao` da task adotada: o laço não rodou nem a Verificação nem a publicação dela. */
export const VERIFICACAO_DA_ADOCAO = "adotada";

/** As tasks do plano na ordem dele (fase a fase). */
export function ordemDoPlano(plano) {
  return plano.fases.flatMap((f) => f.tasks.map((id) => plano.porId.get(id)).filter(Boolean));
}


/** O principal do origin contra o qual se leem os commits do ramo (`origin/main`), ou null quando a referência não existe. */
export function baseDoRamo(repo) {
  return revOuNull(repo, `refs/remotes/origin/${PRINCIPAL_PADRAO}`);
}

/**
 * Os commits do ramo do ciclo, do mais novo ao mais velho, em ordem topológica: `[{ sha, subject }]`
 * do `ref` fora de `base` (o principal do origin; null ⇒ o histórico inteiro do `ref`, e quem chama
 * avisa — nunca em silêncio).
 */
export function commitsDoRamo(repo, ref = "HEAD", base = baseDoRamo(repo)) {
  return linhas(rodar(repo, ["log", "--topo-order", "--format=%H%x1f%s", ref, ...(base ? ["--not", base] : [])]))
    .map((l) => {
      const [sha, subject] = l.split("\x1f");
      return { sha, subject };
    })
    .filter((c) => c.sha);
}

/**
 * A lista que a adoção propõe ao operador, pura: as tasks do plano, na ordem dele, enquanto cada
 * uma tem commit no subject dela (`subjectDaTask`) e não é de conferência do operador nem de
 * rodadas; cada uma com o sha do ÚLTIMO commit dela (o mais novo de `commits`), o título no plano e
 * o que ela publica. Para na primeira que falha (`parada`, com o `porque` `sem-commit` ou
 * `conferencia-do-operador`); `depois` são as tasks seguintes que também têm commit (nunca entram
 * na lista: a adoção não pula task).
 */
export function propostaDeAdocao({ plano, ciclo, commits, conferencia = [] }) {
  const ordem = ordemDoPlano(plano);
  const tasks = [];
  let parada = null;
  for (const t of ordem) {
    const achados = commits.filter((c) => subjectDaTask(c.subject, ciclo, t));
    if (!achados.length) parada = { task: t.id, fase: t.fase, porque: "sem-commit" };
    else if (verbos.casoDeConferencia(t, conferencia) || t.rodadas) parada = { task: t.id, fase: t.fase, porque: "conferencia-do-operador" };
    if (parada) break;
    tasks.push({
      task: t.id,
      fase: t.fase,
      titulo: t.titulo ?? null,
      sha: achados[0].sha,
      subject: achados[0].subject,
      commits: achados.length,
      publicacao: [...(t.publicacao ?? [])],
    });
  }
  const i = parada ? ordem.findIndex((t) => t.id === parada.task) : ordem.length;
  const depois = ordem
    .slice(i + 1)
    .filter((t) => commits.some((c) => subjectDaTask(c.subject, ciclo, t)))
    .map((t) => t.id);
  return { tasks, parada, depois };
}

/** `T1=<sha>,T2=<sha>` (vírgula ou espaço) ⇒ `[{ task, sha }]`. Forma torta ⇒ `ErroPlano("uso")`. */
export function lerListaDeAdocao(texto) {
  const itens = String(texto ?? "").split(/[,\s]+/).filter(Boolean);
  exigir(itens.length, "uso", "adotar-ciclo --tasks exige a lista T<k>=<sha>, separada por vírgula");
  const vistos = new Set();
  return itens.map((item) => {
    const m = /^(T\d{1,3})=([0-9a-f]{7,40})$/.exec(item);
    exigir(m, "uso", `adotar-ciclo --tasks: ${JSON.stringify(item)} não é T<k>=<sha> (sha de 7 a 40 hex)`);
    exigir(!vistos.has(m[1]), "adotar-task-repetida", `${m[1]} aparece duas vezes na lista`);
    vistos.add(m[1]);
    return { task: m[1], sha: m[2] };
  });
}

/**
 * Confere a lista do operador contra a proposta, pura: a lista é o começo do plano, na ordem dele,
 * sem pular task (`adotar-fora-de-ordem`); cada task tem commit (`adotar-task-sem-commit`), não é de
 * conferência do operador nem de rodadas (`adotar-com-conferencia-do-operador`) e vem com o sha do
 * último commit dela (`adotar-sha-nao-e-o-ultimo`, `resolver` dá o sha inteiro); e sobra task a
 * conduzir (`adotar-sem-task-a-conduzir`). Devolve as tasks da proposta, a próxima e a fase dela.
 * Na retomada, a task já adotada (`jaAdotadas`: task → sha da marca) vale pelo sha da marca, não pelo
 * último commit: commit novo nela depois da marca não trava a retomada (`adotar-retomada-diverge`
 * quando o sha da lista não é o da marca).
 */
export function conferirListaDeAdocao({ lista, proposta, ordem, resolver, jaAdotadas = new Map() }) {
  exigir(lista.length < ordem.length, "adotar-sem-task-a-conduzir", `a lista cobre as ${ordem.length} tasks do plano: não sobra task para o laço conduzir (o ciclo vai ao fechamento)`);
  const adotadas = lista.map(({ task, sha }, i) => {
    const esperada = ordem[i];
    exigir(
      task === esperada.id,
      "adotar-fora-de-ordem",
      `a ${i + 1}ª task da lista é ${task}, e a do plano nessa posição é ${esperada.id}: a adoção segue a ordem do plano, do começo, sem pular task`,
    );
    const p = proposta.tasks[i];
    if (!p) {
      const porque = proposta.parada?.task === task ? proposta.parada.porque : "sem-commit";
      exigir(
        porque !== "conferencia-do-operador",
        "adotar-com-conferencia-do-operador",
        `${task} tem conferência do operador ou rodadas: o resultado é do operador, e ela segue pelo laço`,
      );
      exigir(false, "adotar-task-sem-commit", `${task} não tem commit com o subject dela (${esperada.commit ?? `${esperada.fase}/${task} — …`}) no ramo: task sem commit não se adota`);
    }
    const inteiro = resolver(sha);
    if (jaAdotadas.has(task)) {
      const marcado = jaAdotadas.get(task);
      exigir(inteiro === marcado, "adotar-retomada-diverge", `${task} já foi adotada com ${marcado.slice(0, 8)}, e a lista traz ${sha}: a retomada repete o sha da adoção interrompida`);
      return { ...p, sha: marcado };
    }
    exigir(
      inteiro === p.sha,
      "adotar-sha-nao-e-o-ultimo",
      `${task}: ${sha} ${inteiro ? "não é o último commit dela" : "não resolve a um commit só deste repositório (ausente ou prefixo ambíguo)"}; o último é ${p.sha.slice(0, 8)} ${p.subject}`,
    );
    return p;
  });
  const proxima = ordem[lista.length];
  return { adotadas, proxima: proxima.id, fase: proxima.fase };
}

/**
 * O texto da opção que adota `adotadas` e retoma na `proxima`. É também o `--sim` que o
 * `adotar-ciclo` exige: a opção escolhida na pergunta registrada nomeia a lista que se grava.
 */
export function textoDoSimDaAdocao(adotadas, proxima) {
  return `adotar ${adotadas[0].task}–${adotadas.at(-1).task} como feitas à mão e retomar o laço na ${proxima}`;
}

/** O comando que grava a lista, com a pergunta e o texto da opção do operador. */
function comandoDaAdocao(tasks, sim) {
  return `adotar-ciclo --tasks ${tasks.map((t) => `${t.task}=${t.sha.slice(0, 8)}`).join(",")} --sim ${JSON.stringify(sim)} --pergunta <p-…> --maestra <id da maestra>`;
}

/**
 * Os campos da pergunta `adotar-ciclo` (o verbo sem `--tasks`, o `proximo`), puros. A lista adotável
 * para uma task antes do fim do plano: o laço conduz ao menos uma, e com o plano inteiro com commit a
 * última fica fora (`ultimaFora`). As opções têm letra: a que adota é o `--sim` (`textoDoSimDaAdocao`),
 * conferido pela pergunta registrada de ponteiro `autorizar-ciclo:<fase>` (o `ponteiroDa` de
 * `pergunta.mjs`). `publicam` são as adotáveis que citam publicação no plano: a adoção diz que o que
 * elas publicam já está feito. Sem recomendada: só o operador sabe se a task com commit terminou.
 */
export function camposDaAdocao({ ciclo, ordem, proposta, base = "origin/main" }) {
  const adotaveis = proposta.tasks.slice(0, Math.max(ordem.length - 1, 0));
  const n = adotaveis.length;
  const proxima = n ? ordem[n] : null;
  const sim = n ? textoDoSimDaAdocao(adotaveis, proxima.id) : null;
  const publicam = adotaveis.filter((t) => t.publicacao.length).map((t) => t.task);
  const avisos = [
    ...(base ? [] : ["sem origin/main na árvore: os commits lidos são o histórico inteiro do ramo — conferir cada sha com mais cuidado"]),
    ...(n < proposta.tasks.length ? [`${proposta.tasks.at(-1).task} também tem commit, mas é a última do plano: fica para o laço (o ciclo vai ao fechamento por ela)`] : []),
    ...(publicam.length ? [`${publicam.join(", ")} cita(m) publicação no plano: adotar diz que o que publicam já está publicado`] : []),
  ];
  return {
    fase: proxima?.fase ?? null,
    proxima: proxima?.id ?? null,
    tasks: adotaveis,
    parada: proposta.parada,
    depois: proposta.depois,
    publicam,
    base,
    ...(avisos.length ? { avisoOperador: avisos } : {}),
    sim,
    comando: n ? comandoDaAdocao(adotaveis, sim) : null,
    opcoes: n
      ? [
          { id: "sim", letra: "a", texto: sim, pro: "a condução segue de onde o ciclo parou", contra: "a Verificação e a publicação dessas tasks não rodam de novo pelo laço" },
          { id: "nao", letra: "b", texto: "não adotar agora: dizer a lista certa em texto livre", pro: "nenhuma task entra como feita sem você confirmar", contra: "o laço não retoma até a lista sair" },
        ]
      : [],
    detalhe: n
      ? `${ciclo} andou fora do laço: ${n} task(s) adotável(is) com commit (${adotaveis[0].task}–${adotaveis.at(-1).task}), nenhuma marca da condução. Abra a pergunta registrada (ponteiro autorizar-ciclo:${proxima.fase}, um item, estas opções) e leve ao operador a lista, task a task com título e sha; com a opção "a", rode o comando com a pergunta. Lista diferente: --ensaio com ela devolve o texto da opção, e a pergunta é outra. Começar do zero: autorizar-ciclo da primeira fase, com a pergunta dele. Nada foi gravado.`
      : `${ciclo} não tem task adotável com commit no subject dela: o laço começa pelo autorizar-ciclo. Nada foi gravado.`,
  };
}

/** A marca `conferida` gravada pela adoção (trailer `Conducao-Adotada` com sha inteiro). */
export function ehConferidaAdotada(m) {
  return m.tipo === "conferida" && /^[0-9a-f]{40}$/.test(m.trailers?.[TRAILER_DA_ADOCAO] ?? "");
}

/**
 * A prova da conferência adotada, para o `auditar`: o sha do trailer existe, é ancestral da marca e
 * o subject dele é da task `t`. Sem ela, a marca não vale como adotada.
 */
export function provaDaAdocao(repo, ciclo, t, marca, valor) {
  if (!/^[0-9a-f]{40}$/.test(valor ?? "")) return false;
  if (ancestral(repo, valor, marca) !== true) return false;
  const r = tentar(repo, ["log", "-1", "--format=%s", valor]);
  return r.status === 0 && subjectDaTask(r.saida, ciclo, t);
}

/**
 * A adoção que o ciclo espera, ou null: só no ciclo com ramo, sem autorização nem marca de task além
 * das conferências de uma adoção interrompida, e com ao menos uma task adotável (`propostaDeAdocao`
 * sobre `commitsDoRamo` do `ref`). Devolve `camposDaAdocao` e `meioDaFase` (a próxima task não é a
 * primeira da fase dela). Lida pelo `proximo` (antes do `autorizar-ciclo`) e pela `maestra` (antes
 * da primeira condutora), para o ciclo tocado à mão não recomeçar pela primeira task do plano.
 */
export function adocaoPendente({ repo, ciclo, plano, marcas, ref = "HEAD" }) {
  if (modoDoCiclo(repo, ciclo).semRamo) return null;
  if (marcas.some((m) => m.tipo === "autorizada" || (m.task && !ehConferidaAdotada(m)))) return null;
  const ordem = ordemDoPlano(plano);
  const base = baseDoRamo(repo);
  const proposta = propostaDeAdocao({ plano, ciclo, commits: commitsDoRamo(repo, ref, base), conferencia: lerAdaptador(repo).conferencia });
  const campos = camposDaAdocao({ ciclo, ordem, proposta, base: base ? `origin/${PRINCIPAL_PADRAO}` : null });
  if (!campos.tasks.length) return null;
  // `meioDaFase`: a próxima task não abre a fase dela. Na fronteira de fase, o caminho antigo cobre
  // (o `autorizar-ciclo` na fase sugerida deixa as anteriores fora da condução); no meio, só a adoção
  // marca as tasks já feitas da fase, e sem ela o laço as abriria de novo.
  const meioDaFase = plano.fases.find((f) => f.id === campos.fase)?.tasks[0] !== campos.proxima;
  return { ...campos, meioDaFase, ...namesQuestionFields(namesNotShown(plano)) };
}

/**
 * `adotar-ciclo [--tasks T1=<sha>,… (--ensaio | --sim <texto> --pergunta <p-…> [--maestra <id>])]`
 * (hotfix vega-adota-ciclo-manual, D91a do NEXS-32): adota no laço o ciclo que andou fora dele —
 * tocado à mão, sem marca nenhuma da condução, só com os commits das tasks no subject delas.
 *
 * - sem `--tasks`: só lê e devolve `perguntar adotar-ciclo` (`camposDaAdocao`); nada grava;
 * - com `--tasks` e `--ensaio`: confere a lista (`conferirListaDeAdocao`) e devolve `ensaio` com o
 *   texto da opção (`sim`) e as marcas que gravaria; nada grava;
 * - com `--tasks`, `--sim` e `--pergunta`: o sim é o do `autorizar-ciclo` (D-VEGA19-39/41/44) — a
 *   pergunta registrada de origem humana, deste ciclo, ponteiro `autorizar-ciclo:<fase da próxima>`,
 *   um item, a opção escolhida com o texto do `--sim`, uso único, e em 3 níveis a resposta pela
 *   maestra com o recibo conferido (`--maestra`) —, e o `--sim` tem de ser o texto da opção que adota
 *   ESTA lista (`textoDoSimDaAdocao`). Tudo conferido antes da primeira escrita, e a posse também.
 *   Grava a marca de 3 níveis se faltar, uma `Conducao: T<k> conferida` por task adotada (com
 *   `Conducao-Adotada: <sha>`) e por último `Conducao: F<n> autorizada` da fase da próxima task (o
 *   sim do ciclo: `Conducao-Ciclo: sim`, `Conducao-Pergunta`, `Conducao-Adotada: sim`). Interrompida
 *   antes da autorização, a adoção retoma: as conferências adotadas que batem com a lista ficam.
 *
 * Recusa ciclo com autorização ou marca de task que não seja de adoção (`adotar-ciclo-ja-conduzido`),
 * conferência adotada que não bate com a lista (`adotar-retomada-diverge`) e ciclo sem ramo
 * (`adotar-sem-ramo`: lá a task feita fora sai pelo `reconhecer-feita`).
 */
export function adotarCiclo({ repo, ciclo, tasks = null, sim = null, pergunta = null, maestra = null, ensaio = false, pecas = null }) {
  exigir(!modoDoCiclo(repo, ciclo).semRamo, "adotar-sem-ramo", `${ciclo} é conduzido sem ramo: a task feita fora da condução sai pelo reconhecer-feita do proximo`);
  const head = rodar(repo, ["rev-parse", "HEAD"]);
  const marcas = lerMarcas(repo, "HEAD", ciclo);
  const conduzido = marcas.filter((m) => m.tipo === "autorizada" || (m.task && !ehConferidaAdotada(m)));
  exigir(
    !conduzido.length,
    "adotar-ciclo-ja-conduzido",
    `${ciclo} já tem ${conduzido.length} marca(s) da condução (${[...new Set(conduzido.map((m) => m.task ?? m.fase))].join(", ")}): a adoção é só do ciclo que nunca entrou no laço`,
  );
  const { blob, plano } = lerPlanoNoCommit(repo, "HEAD", ciclo);
  const ordem = ordemDoPlano(plano);
  const base = baseDoRamo(repo);
  const proposta = propostaDeAdocao({ plano, ciclo, commits: commitsDoRamo(repo, "HEAD", base), conferencia: lerAdaptador(repo).conferencia });
  if (tasks === null) {
    exigir(!ensaio, "uso", "adotar-ciclo --ensaio exige --tasks T<k>=<sha>,… (sem --tasks o verbo já só lê)");
    return perguntar("adotar-ciclo", { ciclo, head, ...camposDaAdocao({ ciclo, ordem, proposta, base: base ? `origin/${PRINCIPAL_PADRAO}` : null }), ...namesQuestionFields(namesNotShown(plano)) });
  }
  const lista = lerListaDeAdocao(tasks);
  // Retomada: a conferência adotada que já está no ramo tem de ser a da lista, com o mesmo sha.
  const jaAdotadas = new Map(marcas.filter(ehConferidaAdotada).map((m) => [m.task, m.trailers[TRAILER_DA_ADOCAO]]));
  const { adotadas, proxima, fase } = conferirListaDeAdocao({ lista, proposta, ordem, resolver: (s) => revOuNull(repo, s), jaAdotadas });
  for (const [task, sha] of jaAdotadas)
    exigir(
      adotadas.some((t) => t.task === task && t.sha === sha),
      "adotar-retomada-diverge",
      `${task} já foi adotada com ${sha.slice(0, 8)}, e a lista não a traz assim: a retomada repete a lista da adoção interrompida`,
    );
  const textoDoSim = textoDoSimDaAdocao(adotadas, proxima);
  const semNiveis = !marcas.some((m) => m.tipo === "niveis");
  const faltam = adotadas.filter((t) => !jaAdotadas.has(t.task));
  const grava = [
    ...(semNiveis ? ["Conducao: ciclo niveis 3"] : []),
    ...faltam.map((t) => `Conducao: ${t.task} conferida`),
    `Conducao: ${fase} autorizada`,
  ];
  if (ensaio) return { acao: "ensaio", ciclo, head, plano: blob, fase, proxima, sim: textoDoSim, adotadas, grava, base: base ? `origin/${PRINCIPAL_PADRAO}` : null };
  // O sim do ciclo, como no `autorizar-ciclo`: tudo conferido antes da primeira escrita.
  exigir(sim && sim.trim(), "sim-ausente", `adotar-ciclo exige --sim <texto da opção que ${nomeDoOperador(repo)} escolheu> (ou --ensaio para só conferir)`);
  exigir(
    sim.trim() === textoDoSim,
    "sim-de-outra-lista",
    `o --sim não é o texto da opção que adota esta lista: ${JSON.stringify(textoDoSim)} — a pergunta registrada tem de oferecer exatamente essa opção`,
  );
  exigir(PERGUNTA_ID_RE.test(pergunta ?? ""), "pergunta-ausente", `adotar-ciclo exige --pergunta <p-…>, a pergunta registrada (ponteiro autorizar-ciclo:${fase}) em que ${nomeDoOperador(repo)} escolheu adotar`);
  const pc = pecas ?? pecasDoConsentimento(repo);
  exigirPerguntaDoAutorizar({ repo, perguntas: registroDoConsentimento(pc, pergunta), pergunta_id: pergunta, ciclo, fase, sim: textoDoSim });
  const niveisLidos = niveisDasMarcas(marcas).niveis;
  if (maestra === null) exigir(niveisLidos !== 3, "maestra-ausente", `adotar-ciclo em 3 níveis exige --maestra <a maestra da entrada>: a resposta tem de ser do operador nesta sessão ou na da maestra, com o recibo conferido`);
  else exigirRespostaDaMaestra({ perguntas: registroDoConsentimento(pc, pergunta), pergunta_id: pergunta, maestra });
  // VEGA-38 T30: a adoção é o sim do ciclo, e mostra o que some do banco como ele.
  const { names } = namesShownByQuestion({ repo, ciclo, fase, sim: textoDoSim, plano, pergunta, pecas: pc });
  exigirPosse({ repo, ciclo });
  // A marca de 3 níveis antes de tudo: sem ela, o ciclo autorizado seria lido como legado de 2.
  if (semNiveis) commitVazio(repo, ciclo, "Conducao: ciclo niveis 3", { corpo: "Ciclo adotado (adotar-ciclo): a condução é em 3 níveis.", trailers: { "Conducao-Niveis": "3" } });
  const conferidas = faltam.map((t) => ({
    task: t.task,
    commit: t.sha,
    sha: commitVazio(repo, ciclo, `Conducao: ${t.task} conferida`, {
      corpo: `Feita à mão, fora do laço da condução, e adotada pelo adotar-ciclo: ${t.sha.slice(0, 8)} ${t.subject}`,
      trailers: {
        "Conducao-Task": t.task,
        [TRAILER_DA_ADOCAO]: t.sha,
        "Conducao-Verificacao": VERIFICACAO_DA_ADOCAO,
        "Conducao-Publicacao": VERIFICACAO_DA_ADOCAO,
      },
    }),
  }));
  // A autorização por último: é ela que tira o ciclo da adoção. Sem ela, a adoção interrompida retoma.
  const autorizada = commitVazio(repo, ciclo, `Conducao: ${fase} autorizada`, {
    corpo: textoDoSim,
    trailers: { "Conducao-Plano": blob, "Conducao-Ciclo": "sim", [TRAILER_DA_PERGUNTA]: pergunta, [TRAILER_DA_ADOCAO]: "sim", ...(names.length ? { "Conducao-Some": JSON.stringify(names) } : {}) },
  });
  return comCopia(repo, ciclo, { acao: "adotado", ciclo, fase, proxima, autorizada, conferidas, retomadas: [...jaAdotadas.keys()] });
}

/** Approval no HEAD (`{ verdict, rodada }`) ou null quando o caminho não está lá; erro do git sobe. */
function approvalNoHead(repo, caminho) {
  if (!rodar(repo, ["ls-tree", "--name-only", "HEAD", "--", caminho])) return null;
  return verbos.lerApproval(rodar(repo, ["show", `HEAD:${caminho}`]));
}

/** O arquivo de resposta do caso (`arquivo` do adaptador), na pasta do ciclo. */
function caminhoDoApproval(repo, ciclo, arquivo) {
  return path.posix.join(path.posix.dirname(caminhoDoCanonico(repo, "HEAD", ciclo)), arquivo);
}

/**
 * Marcas `Conducao: T<k> tentativa <n> rodada` da task no HEAD (pelo subject),
 * da mais nova à mais velha: `{ sha, replanoB, rodadaDoApproval, conserto }` (`conserto` = o da passada de máquina, ou null; `replanoB` = valor do
 * trailer da B por re-plano das marcas antigas, ou null; `rodadaDoApproval` = o
 * `Conducao-Rodada-Approval`, ou null na marca por pergunta). Contar: `verbos.rodadasDasMarcas`.
 */
function marcasDeRodada(repo, task, ciclo = null) {
  const formato = `%H%x1f%s%x1f%(trailers:key=${verbos.TRAILER_RODADA_B_REPLANO},valueonly=true,unfold=true)%x1f%(trailers:only=true,unfold=true)%x1e`;
  // `--topo-order`: a primeira é a última marca da linha, não a de data mais nova (o piso do approval sai dela).
  const alheios = alheiosDoHead(repo);
  return rodar(repo, ["log", "--topo-order", `--format=${formato}`, `--grep=^Conducao: ${task} tentativa `, "HEAD"])
    .split("\x1e")
    .map((reg) => reg.replace(/^\n/, "").split("\x1f"))
    .filter(([sha, subject, , tr]) => sha && RE.rodada.exec(subject ?? "")?.[1] === task && !deOutroCiclo(tr, ciclo) && !alheios.has(sha))
    .map(([sha, , replanoB = "", tr = ""]) => {
      const n = /^Conducao-Rodada-Approval:\s*(\d+)\s*$/m.exec(tr)?.[1];
      const conserto = new RegExp(`^${verbos.TRAILER_PASSADA_CONSERTO}:[ \\t]*(\\S+)`, "m").exec(tr)?.[1] ?? null;
      return { sha, replanoB: replanoB.trim() || null, rodadaDoApproval: n === undefined ? null : Number(n), conserto };
    });
}

/**
 * O não do operador numa task de conferência do operador (T14, 7-a):
 * desfecho registrável que não é conferência nem falha. Grava `Conducao: T<k>
 * tentativa <n> rodada` (trailer `Conducao-Rodada`), apaga o registro
 * `trazida` e mantém o trabalho trazido; o `proximo` abre a tentativa n+1.
 * Por pergunta, o não é o texto do operador (`--operador`, no corpo); por
 * arquivo (por exemplo um gate de UX), é o arquivo lido no HEAD, e o brief
 * entrega a rodada B ou C pelo estado do git. Sem teto: approval que recua
 * abaixo do último registrado pergunta (`approval-fora-do-rito`). A política é `verbos.mjs`.
 */
export function registrarRodada({ repo, ciclo, task, rodada, sessao = null, operador = null }) {
  verbos.exigirUsoDaRodada({ task, rodada });
  const t = taskDoPlano(repo, ciclo, task);
  const caso = casoDaTask(repo, t);
  verbos.exigirTaskDeRodada({ task, caso, rodada, operador });
  const r = trazidaDaTask(repo, ciclo, task);
  exigir(ancestral(repo, r.ate, "HEAD") === true, "trazido-fora-do-ramo", `${r.ate} (trazido de ${task}) não está no HEAD`);
  if (!caso.arquivo) return registrarRodadaPorPergunta({ repo, ciclo, task, r, sessao, rodada, operador });
  const approval = caminhoDoApproval(repo, ciclo, caso.arquivo);
  const a = approvalNoHead(repo, approval);
  // A passada de máquina fecha sem approval (ou com o de uma rodada anterior, intocado): vem antes da exigência dele.
  if (rodada === "maquina") return registrarPassadaDeMaquina({ repo, ciclo, task, r, sessao, approval, a });
  verbos.exigirApprovalDeRodada({ caminho: approval, a, caso });
  if (rodada === "carimbo") return registrarRodadaDeCarimbo({ repo, ciclo, task, r, sessao, approval, rodadaDoApproval: a.rodada });
  const marcas = marcasDeRodada(repo, task, ciclo);
  const anteriores = verbos.rodadasDasMarcas(marcas);
  const base = { ciclo, task, tentativa: r.tentativa, nonce: r.nonce, approval, rodadaDoApproval: a.rodada, rodadasRegistradas: anteriores };
  // A marca mais nova que gravou o número do approval (as de carimbo não entram em `marcasDeRodada`).
  const ultimaRodadaDoApproval = marcas.find((m) => m.rodadaDoApproval != null)?.rodadaDoApproval ?? null;
  const fora = verbos.conferirRodada({ base, rodadaDoApproval: a.rodada, ultimaRodadaDoApproval, ref: r.ref });
  if (fora) return fora;
  const sessaoFilha = verbos.sessaoDaFilha({ task, sessao, r, daConducao: sessoesDeQuemConduz(repo, ciclo) });
  // Sem corpo: corpo na marca `rodada` é o não por pergunta (`Não, pelo operador:`).
  const sha = commitVazio(repo, ciclo, `Conducao: ${task} tentativa ${r.tentativa} rodada`, {
    trailers: verbos.trailersDaRodada({ task, r, sessaoFilha, rodada, rodadaDoApproval: a.rodada }),
  });
  rodar(repo, ["update-ref", "-d", r.ref]);
  return comCopia(repo, ciclo, { acao: "rodada-registrada", ...base, rodada, sha });
}

/** O não por pergunta: o texto do operador vai no corpo da marca `rodada`. */
function registrarRodadaPorPergunta({ repo, ciclo, task, r, sessao, rodada, operador }) {
  const anteriores = verbos.rodadasDasMarcas(marcasDeRodada(repo, task, ciclo));
  const base = { ciclo, task, tentativa: r.tentativa, nonce: r.nonce, rodadasRegistradas: anteriores };
  const sessaoFilha = verbos.sessaoDaFilha({ task, sessao, r, daConducao: sessoesDeQuemConduz(repo, ciclo) });
  const sha = commitVazio(repo, ciclo, `Conducao: ${task} tentativa ${r.tentativa} rodada`, {
    corpo: `Não, pelo operador: ${operador.trim()}`,
    trailers: verbos.trailersDaRodada({ task, r, sessaoFilha, rodada }),
  });
  rodar(repo, ["update-ref", "-d", r.ref]);
  return comCopia(repo, ciclo, { acao: "rodada-registrada", ...base, rodada, sha });
}

/**
 * `--rodada maquina`: a passada de máquina que consertou (rito do `/live-ux-gate`,
 * _Máquina primeiro_) fecha sem approval. Grava a marca `rodada` de sempre, com
 * `Conducao-Rodada: maquina` e o conserto e o carimbo nos trailers: encerra a
 * tentativa sem ser feita nem falha, fora do teto, e o brief da n+1 começa por
 * outra passada (`passadaAnterior`). O conserto é o último commit de código da
 * faixa trazida (faixa só de prosa: o do repositório vizinho, `consertoVizinhoDaFaixa`); o carimbo que o cobre é o do sha dele no HEAD ou, trazido por
 * cherry-pick, o do sha da filha que o `cherry picked from` cita. A política
 * (approval intocado, conserto, carimbo que aprova) é `verbos.exigirPassadaDeMaquina`.
 */
function registrarPassadaDeMaquina({ repo, ciclo, task, r, sessao, approval, a }) {
  // O aviso da tentativa tem de ser a passada: sem ele, um OK comum sem approval fecharia por aqui.
  // O do origin; o visto pela espera só com o origin ilegível (como o `registrar-falha --coberta pergunta`).
  const doOrigin = buscarAviso(repo, ciclo, task, r.tentativa);
  const visto = doOrigin.ok ? null : revOuNull(repo, refs.avisoVisto(ciclo, task, r.tentativa));
  const linha = doOrigin.ok ? doOrigin.linha : visto ? rodar(repo, ["log", "-1", "--format=%s", visto]) : null;
  verbos.exigirAvisoDePassada({ task, tentativa: r.tentativa, nonce: r.nonce, linha, erro: doOrigin.ok ? null : doOrigin.erro });
  verbos.exigir(Number(rodar(repo, ["rev-list", "--count", "--merges", `${r.base}..${r.ate}`])) === 0, "faixa-com-merge", `${task} tentativa ${r.tentativa} tem merge na faixa — a rodada de máquina lê os arquivos por commit`);
  verbos.exigir(!a || Number.isInteger(a.rodada), "approval-rodada-invalida", `${approval} tem \`rodada:\` que não é inteiro positivo`);
  const carimbo = carimboDo(repo);
  const mudancas = verbos.mudancasDoLog(rodar(repo, [...SEM_ASPAS, "log", "--format=", "--name-status", "--no-renames", `${r.base}..${r.ate}`]));
  verbos.exigirFaixaSemApproval({ task, tentativa: r.tentativa, approval, mudancas });
  const faixa = rodar(repo, ["rev-list", "--reverse", `${r.base}..${r.ate}`]).split("\n").filter(Boolean);
  let conserto = ultimoCommitDeCodigo(repo, faixa);
  const arquivosDoHead = rodar(repo, ["ls-tree", "-r", "--name-only", "HEAD"]).split("\n").filter(Boolean);
  const lerArquivo = (p) => rodar(repo, ["show", `HEAD:${p}`]);
  const acharDe = (sha) => (sha ? carimbo.achar({ sha, arquivosDoHead, lerArquivo }) : null);
  let achado = null;
  let continua = null;
  const notaAnterior = passadaAnterior(repo, task, r.tentativa, ciclo)?.continua ?? null;
  if (conserto) {
    achado = acharDe(conserto);
    if (!achado) achado = acharDe(verbos.shaDoCherryPick(rodar(repo, ["log", "-1", "--format=%B", conserto])));
  } else if (faixa.every((c) => classeDoCommit(repo, arquivosDoCommit(repo, c)) === "prosa")) {
    const vizinho = consertoVizinhoDaFaixa({ repo, ciclo, task, mudancas, arquivosDoHead, lerArquivo });
    // O conserto que outra passada da task já registrou não é conserto desta.
    if (vizinho && !marcasDeRodada(repo, task, ciclo).some((m) => m.conserto === vizinho.conserto)) ({ conserto, carimbo: achado } = vizinho);
    if (!vizinho) continua = verbos.notaQueContinua({ mudancas, existe: (p) => arquivosDoHead.includes(p), lerArquivo, anterior: notaAnterior });
  }
  const veredito = achado ? verbos.vereditoDoCarimbo(lerArquivo(achado)) : "";
  // Duas seguidas pela mesma nota: sem nota nova não há prova de que a lista andou.
  verbos.exigir(!continua || notaAnterior !== continua, "rodada-maquina-sem-avanco", `${task} tentativa ${r.tentativa}: ${continua} é a mesma nota da passada anterior; a que continua a lista escreve nota nova, com o que percorreu`);
  if (!continua) verbos.exigirPassadaDeMaquina({ task, tentativa: r.tentativa, conserto, carimbo: achado, veredito });
  // Approval de rodada anterior, intocado: a marca guarda o número dele, e o rito não deixa recuar.
  const rodadaDoApproval = a && Number.isInteger(a.rodada) ? a.rodada : undefined;
  const marcas = marcasDeRodada(repo, task, ciclo);
  const base = { ciclo, task, tentativa: r.tentativa, nonce: r.nonce, approval, rodadaDoApproval: rodadaDoApproval ?? null, rodadasRegistradas: verbos.rodadasDasMarcas(marcas) };
  if (rodadaDoApproval !== undefined) {
    const ultimaRodadaDoApproval = marcas.find((m) => m.rodadaDoApproval != null)?.rodadaDoApproval ?? null;
    const fora = verbos.conferirRodada({ base, rodadaDoApproval, ultimaRodadaDoApproval, ref: r.ref });
    if (fora) return fora;
  }
  const sessaoFilha = verbos.sessaoDaFilha({ task, sessao, r, daConducao: sessoesDeQuemConduz(repo, ciclo) });
  const sha = commitVazio(repo, ciclo, `Conducao: ${task} tentativa ${r.tentativa} rodada`, {
    trailers: verbos.trailersDaRodada({ task, r, sessaoFilha, rodada: "maquina", rodadaDoApproval, passada: continua ? { continua } : { conserto, carimbo: achado } }),
  });
  rodar(repo, ["update-ref", "-d", r.ref]);
  return comCopia(repo, ciclo, { acao: "rodada-registrada", ...base, rodada: "maquina", ...(continua ? { continua } : { conserto, carimbo: achado, veredito }), sha });
}

/**
 * O conserto em repositório vizinho que a faixa só de prosa nomeia (`verbos.consertoVizinho`):
 * lê do HEAD a ponte da task e os carimbos que a própria faixa escreveu. Adaptador sem
 * `repositoriosVizinhos`, ou faixa que não nomeia nenhum ⇒ null.
 */
function consertoVizinhoDaFaixa({ repo, ciclo, task, mudancas, arquivosDoHead, lerArquivo }) {
  const codigo = codigoDoAdaptador(repo);
  if (!codigo.repositoriosVizinhos) return null;
  const { nomes, ponte: caminhoDaPonte } = codigo.repositoriosVizinhos;
  const pasta = path.posix.dirname(caminhoDoCanonico(repo, "HEAD", ciclo, codigo));
  const ponte = caminhoDaPonte(pasta, task);
  const notas = codigo.carimbo.notas(pasta);
  const noHead = new Set(arquivosDoHead);
  const daFaixa = [...new Set(mudancas.map((m) => m.caminho))].filter((p) => noHead.has(p));
  return verbos.consertoVizinho({
    task,
    nomes,
    ponte: { caminho: ponte, texto: daFaixa.includes(ponte) ? lerArquivo(ponte) : null },
    carimbos: daFaixa.filter((p) => codigo.carimbo.ehCarimbo(p, notas)).map((caminho) => ({ caminho, texto: lerArquivo(caminho) })),
    achar: (sha, candidatos, lerTexto) => codigo.carimbo.achar({ sha, arquivosDoHead: candidatos, lerArquivo: lerTexto }),
  });
}

/**
 * `--rodada carimbo`: grava `Conducao: T<k> tentativa <n> carimbo`, que o
 * `marcasDeRodada` não conta: não consome rodada nem teto, e o brief da n+1
 * segue o rito pelo git (com o carimbo do conserto no HEAD, a C). Que a faixa
 * só traga carimbo, e que ele cubra o conserto: `verbos.carimbosDaFaixa` e
 * `verbos.exigirCarimboDoConserto`.
 */
function registrarRodadaDeCarimbo({ repo, ciclo, task, r, sessao, approval, rodadaDoApproval }) {
  const codigo = codigoDoAdaptador(repo);
  const carimbo = carimboDo(repo);
  const notas = carimbo.notas(path.posix.dirname(caminhoDoCanonico(repo, "HEAD", ciclo, codigo)));
  // Por commit, não pelo diff base..ate: arquivo mudado e desfeito na faixa também conta.
  // A faixa não tem merge (o `trazer` recusa `faixa-com-merge`), então o `log` sem `-m` vê todo arquivo.
  const mudancas = verbos.mudancasDoLog(rodar(repo, [...SEM_ASPAS, "log", "--format=", "--name-status", "--no-renames", `${r.base}..${r.ate}`]));
  const carimbos = verbos.carimbosDaFaixa({ task, tentativa: r.tentativa, mudancas, notas, codigo });
  const conserto = ultimoCodigoNoHead(repo);
  const cobre = conserto
    ? carimbo.achar({ sha: conserto, arquivosDoHead: carimbos, lerArquivo: (p) => rodar(repo, ["show", `HEAD:${p}`]) })
    : null;
  verbos.exigirCarimboDoConserto({ carimbos, conserto, cobre });
  const sessaoFilha = verbos.sessaoDaFilha({ task, sessao, r, daConducao: sessoesDeQuemConduz(repo, ciclo) });
  const sha = commitVazio(repo, ciclo, `Conducao: ${task} tentativa ${r.tentativa} carimbo`, {
    corpo: carimbos.map((c) => `Carimbo: ${c}`).join("\n"),
    trailers: verbos.trailersDaRodada({ task, r, sessaoFilha, rodada: "carimbo", rodadaDoApproval }),
  });
  rodar(repo, ["update-ref", "-d", r.ref]);
  return comCopia(repo, ciclo, {
    acao: "carimbo-registrado",
    ciclo,
    task,
    tentativa: r.tentativa,
    nonce: r.nonce,
    approval,
    rodadaDoApproval,
    rodada: "carimbo",
    carimbos,
    sha,
  });
}

/**
 * A conferida que o conserto reconfere (modo novo, VEGA-38 T37): a da task já conferida, sem publicação,
 * com commit dela depois da marca (`CI VERMELHO`, `CARIMBO`). A marca nova é a entrega que o laço lê.
 */
function repairedMark(repo, ciclo, task) {
  if (!isNewMode(repo, ciclo)) return null;
  const mark = activeConferred(lerMarcas(repo, "HEAD", ciclo)).get(task);
  if (!mark || !["nao-se-aplica", undefined].includes(mark.trailers?.["Conducao-Publicacao"])) return null;
  // Só a de operária e sem nada que peça olho: conferência do operador e caminho sensível seguem a política.
  const t = taskDoPlano(repo, ciclo, task);
  if (!mark.trailers?.["Conducao-Sha-Filha"] || casoDaTask(repo, t) || t.protegida?.length) return null;
  if (lerTrazidas(repo, ciclo).some((r) => r.task === task)) return null;
  const own = new RegExp(`^${ciclo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-F\\d{1,2}[/.]${task}\\b`);
  return linhas(rodar(repo, ["log", "--no-merges", "--format=%s", `${mark.sha}..HEAD`])).some((s) => own.test(s)) ? mark : null;
}

/** A conferida da task no modo novo, ou `null`. */
function conferredMark(repo, ciclo, task) {
  return isNewMode(repo, ciclo) ? (activeConferred(lerMarcas(repo, "HEAD", ciclo)).get(task) ?? null) : null;
}

/** A conferida da task que ainda espera publicar (modo novo), ou `null`. */
function pendingMark(repo, ciclo, task) {
  const mark = conferredMark(repo, ciclo, task);
  return mark?.trailers?.["Conducao-Publicacao"] === verbos.PUBLICACAO_PENDENTE ? mark : null;
}

/** Publicação recusada no gate: `Conducao: T<k> publicacao recusada` — o `proximo` passa a emitir `parar`. */
export function recusarPublicacao({ repo, ciclo, task, motivo }) {
  // A pendente e também a que publica no fechamento ou em outra task (`nao-se-aplica`): o laço pergunta pelas duas.
  const pending = conferredMark(repo, ciclo, task);
  exigir(pending?.trailers?.["Conducao-Publicacao"] !== "feita", "publicacao-ja-feita", `${task} já foi publicada: não há publicação a recusar`);
  if (pending) {
    const copied = ["Conducao-Sha-Filha", "Conducao-Sessao-Filha", "Conducao-Nonce"].filter((k) => pending.trailers[k] !== undefined);
    const nonce = pending.trailers["Conducao-Nonce"] ?? null;
    const sha = commitVazio(repo, ciclo, `Conducao: ${task} publicacao recusada`, {
      corpo: motivo,
      trailers: { "Conducao-Task": task, ...Object.fromEntries(copied.map((k) => [k, pending.trailers[k]])) },
    });
    return comCopia(repo, ciclo, { acao: "publicacao-recusada", ciclo, task, nonce, sha });
  }
  const r = trazidaDaTask(repo, ciclo, task);
  const sha = commitVazio(repo, ciclo, `Conducao: ${task} publicacao recusada`, {
    corpo: motivo,
    trailers: { "Conducao-Task": task, "Conducao-Nonce": r.nonce },
  });
  return comCopia(repo, ciclo, { acao: "publicacao-recusada", ciclo, task, nonce: r.nonce, sha });
}

/**
 * Verificação vermelha depois de trazer: `git revert` dos commits trazidos
 * daquela tentativa (os que mudam árvore, do mais novo ao mais velho) num
 * commit só, `Conducao: T<k> tentativa <n> revertida`. Nunca `reset`.
 */
export function reverterTrazido({ repo, ciclo, task, motivo }) {
  const r = trazidaDaTask(repo, ciclo, task);
  exigir(ancestral(repo, r.ate, "HEAD") === true, "trazido-fora-do-ramo", `${r.ate} (trazido de ${task}) não está no HEAD`);
  const commits = rodar(repo, ["rev-list", "--no-merges", `${r.base}..${r.ate}`]).split("\n").filter(Boolean);
  const comMudanca = commits.filter((c) => tentar(repo, ["diff-tree", "--quiet", `${c}^`, c]).status === 1);
  if (comMudanca.length) {
    const rv = tentar(repo, ["revert", "--no-commit", "--no-edit", ...comMudanca]);
    if (rv.status !== 0) {
      tentar(repo, ["revert", "--abort"]);
      return perguntar("revert-em-conflito", { ciclo, task, tentativa: r.tentativa, detalhe: rv.erro.split("\n").slice(-3).join(" | ") });
    }
  }
  const sha = commitVazio(repo, ciclo, `Conducao: ${task} tentativa ${r.tentativa} revertida`, {
    corpo: [motivo, ...comMudanca.map((c) => `Reverte ${c}`)].filter(Boolean).join("\n"),
    trailers: { "Conducao-Task": task, "Conducao-Nonce": r.nonce },
  });
  rodar(repo, ["update-ref", "-d", r.ref]);
  return comCopia(repo, ciclo, { acao: "revertida", ciclo, task, tentativa: r.tentativa, nonce: r.nonce, sha, revertidos: comMudanca });
}

// ── 4-bis. esperar-filha ─────────────────────────────────────────────────────

function dormirSegundos(s) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, s * 1000);
}

/**
 * Espera a filha empurrar (ruling 18.4a do operador, T18): a maestra roda isto em
 * segundo plano e é reinvocada quando ele sai — a filha não manda
 * `send_message`, que pede clique do operador a cada chamada. Lê só o `ls-remote`
 * da referência da tentativa contra o marcador local e sai quando a ponta
 * anda (`andou`), quando a referência some (`referencia-sumiu`) ou no prazo
 * (`prazo`), ou depois de `FALHAS_REDE_SEGUIDAS` sondagens seguidas com erro
 * (`rede-falhou` — nunca confundido com filha lenta).
 *
 * Aviso (P22 do ATRM-51): o mesmo `ls-remote` lê também a referência irmã
 * `refs/conducao-aviso/<ciclo>/T<k>/<n>`. Ponta dela diferente do último aviso
 * já devolvido (`refs/conducao-local/<ciclo>/aviso/T<k>/<n>`) ⇒ busca o commit,
 * grava-o como visto e sai `avisou` com `linha` = o subject (a 1ª linha da
 * resposta final da filha) e `confere` = a linha é `T<k>-OK|FALHA … <nonce da
 * tentativa>`; se a referência de trabalho também andou, `ponta` vem junto.
 * O aviso vence o `andou`: é ele que diz se a filha terminou. Filha sem
 * referência de aviso (contrato anterior, ou ciclo em voo com os scripts do
 * próprio ramo) cai no comportamento de antes: FALHA sem empurrar só aparece no
 * `prazo`, e aí a maestra lê a sessão da filha antes de rearmar.
 * Esta espera só olha referências: filha barrada antes de gravar o aviso
 * (classificador, pedido de permissão) não a acorda. Esse caso chega à maestra
 * pela mensagem da filha para `@parent` (contrato da operária, passo 6a), e a
 * maestra para esta espera (SKILL `conduct` §2, Aviso por mensagem).
 * Não decide nada: a linha vai ao `proximo` como o aviso de sempre.
 */
const FALHAS_REDE_SEGUIDAS = 3;

/** Busca o aviso no origin para uma referência temporária e lê o subject. Nunca lança. */
function buscarAviso(repo, ciclo, task, n) {
  const busca = refs.buscaAviso(ciclo, task, n);
  const f = tentar(repo, ["fetch", "--no-tags", "--quiet", "origin", `+${refs.aviso(ciclo, task, n)}:${busca}`], { rede: true });
  if (f.status !== 0) return { ok: false, erro: f.erro.split("\n").at(-1) || `git fetch saiu ${f.status ?? "sem status (prazo de rede)"}` };
  const sha = revOuNull(repo, busca);
  tentar(repo, ["update-ref", "-d", busca]);
  if (!sha) return { ok: false, erro: "aviso buscado sem commit" };
  const r = tentar(repo, ["log", "-1", "--format=%s", sha]);
  if (r.status !== 0) return { ok: false, erro: r.erro.split("\n").at(-1) || "subject do aviso ilegível" };
  return { ok: true, sha, linha: r.saida };
}

/** A linha do aviso é desta tentativa: `T<k>-OK|FALHA|PASSADA <…> <nonce do marcador>`. */
export function avisoConfere(linha, task, nonce) {
  if (!nonce) return false;
  const partes = String(linha ?? "").trim().split(/\s+/);
  return partes.length >= 3 && [`${task}-OK`, `${task}-FALHA`, `${task}-PASSADA`].includes(partes[0]) && partes.at(-1) === nonce;
}

// Prazo padrao de 4 min: vale para o cache de 5 min (subagente, ou conversa principal com `FORCE_PROMPT_CACHING_5M=1`; sem a flag a conversa principal tem 60 min), e acordar a
// condutora depois disso reescreve o contexto inteiro (1,25x a entrada) em vez de le-lo (0,1x).
// Com 200k de contexto, 10 min custavam ~US$ 3,75 por acordar; 4 min, ~US$ 0,30 (hotfix 04/11/2026).
export function esperarFilha({ repo, ciclo, task, tentativa, maxMin = 4, tetoChamadorMin, intervaloS = 30, desde = null, avisoTratado = null, dormir = dormirSegundos, lerClique = null }) {
  exigir(TASK_RE.test(task ?? ""), "uso", `task inválida: ${task}`);
  // P25/P27 do ATRM-51, C18c do VEGA-28: rearmada, a espera voltava com o que a
  // maestra já tinha tratado. `--desde <sha>`: a ponta já vista não conta como
  // `andou`. `--aviso-tratado <linha>`: o aviso com essa linha (o que chegou
  // antes por mensagem, ou a pergunta já respondida) é marcado como visto e
  // a espera segue — a mesma linha é o mesmo aviso (skill §2).
  exigir(desde === null || SHA_PREFIXO_RE.test(String(desde)), "uso", `--desde exige sha (7+ hex), veio ${JSON.stringify(desde)}`);
  exigir(avisoTratado === null || String(avisoTratado).trim() !== "", "uso", "--aviso-tratado exige a linha do aviso");
  const tratado = avisoTratado === null ? null : String(avisoTratado).trim();
  const desdeMin = desde === null ? null : String(desde).toLowerCase();
  exigir(Number.isInteger(tentativa) && tentativa > 0, "uso", `tentativa inválida: ${tentativa}`);
  exigir(Number.isInteger(maxMin) && maxMin >= 0, "uso", `--max-min inválido: ${maxMin}`);
  // Achado T13 da T18: a espera de 60 min rodou sob o timeout de 30 do Bash em
  // segundo plano e morreu calada. Quem chama declara o próprio teto; prazo
  // acima dele é recusado antes de esperar.
  exigir(Number.isInteger(tetoChamadorMin) && tetoChamadorMin > 0, "teto-do-chamador", `--teto-chamador-min <n> é obrigatório (o timeout, em minutos, de quem roda a espera); veio ${tetoChamadorMin ?? "nada"}`);
  exigir(maxMin <= tetoChamadorMin, "teto-do-chamador", `--max-min ${maxMin} passa do teto do chamador (${tetoChamadorMin} min): a espera morreria calada antes do prazo`);
  exigir(Number.isInteger(intervaloS) && intervaloS > 0, "uso", `--intervalo-s inválido: ${intervaloS}`);
  const base = { acao: "espera", ciclo, task, tentativa };
  const marcador = revOuNull(repo, refs.tentativaLocal(ciclo, task, tentativa));
  if (!marcador) return { ...base, desfecho: "sem-referencia-local" };
  const ref = refs.tentativa(ciclo, task, tentativa);
  const refAviso = refs.aviso(ciclo, task, tentativa);
  const vistoRef = refs.avisoVisto(ciclo, task, tentativa);
  const nonce = RE.marcador.exec(subject(repo, marcador))?.[3] ?? null;
  const fim = Date.now() + maxMin * 60_000;
  let falhasSeguidas = 0;
  for (;;) {
    const r = tentar(repo, ["ls-remote", "origin", ref, refAviso], { rede: true });
    let erroRede = r.status === 0 ? null : r.erro.split("\n").at(-1) || `git ls-remote saiu ${r.status ?? "sem status (prazo de rede)"}`;
    if (r.status === 0) {
      // `ls-remote` casa padrão por sufixo: só a linha da referência exata vale.
      const colunas = r.saida.split("\n").map((l) => l.split(/\s+/));
      const ponta = colunas.find((c) => c[1] === ref)?.[0] || null;
      const avisoNoOrigin = colunas.find((c) => c[1] === refAviso)?.[0] || null;
      const andou = ponta !== null && ponta !== marcador && !(desdeMin && ponta.startsWith(desdeMin));
      let avisoNovo = Boolean(avisoNoOrigin && avisoNoOrigin !== revOuNull(repo, vistoRef));
      if (avisoNovo) {
        const a = buscarAviso(repo, ciclo, task, tentativa);
        if (a.ok) {
          rodar(repo, ["update-ref", vistoRef, a.sha]);
          if (tratado !== null && a.linha.trim() === tratado) avisoNovo = false;
          else
            return { ...base, desfecho: "avisou", marcador, aviso: a.sha, linha: a.linha, confere: avisoConfere(a.linha, task, nonce), ...(andou ? { ponta } : {}) };
        } else erroRede = `aviso em ${refAviso} não buscado: ${a.erro}`;
      }
      if (!avisoNovo && erroRede === null) {
        falhasSeguidas = 0;
        if (!ponta) return { ...base, desfecho: "referencia-sumiu", marcador };
        if (andou) return { ...base, desfecho: "andou", marcador, ponta };
        // Modo novo (VEGA-38 T18): a filha parada num clique não anda referência nenhuma. Acorda uma vez por tentativa.
        if (lerClique && isNewMode(repo, ciclo)) {
          const cliqueRef = `refs/conducao-local/${ciclo}/clique/${task}/${tentativa}`;
          if (!revOuNull(repo, cliqueRef) && lerClique(tentativa)) {
            rodar(repo, ["update-ref", cliqueRef, marcador]);
            return { ...base, desfecho: "parada-num-clique", marcador };
          }
        }
      }
    }
    if (erroRede !== null && ++falhasSeguidas >= FALHAS_REDE_SEGUIDAS) {
      return { ...base, desfecho: "rede-falhou", marcador, falhas: falhasSeguidas, erro: erroRede };
    }
    const restante = fim - Date.now();
    if (restante <= 0) return { ...base, desfecho: "prazo", marcador };
    dormir(Math.min(intervaloS, Math.ceil(restante / 1000)));
  }
}

// ── 5. limpar --ciclo ────────────────────────────────────────────────────────

/**
 * Para o `/close-cycle` (T15): apaga no origin as tentativas que sobraram —
 * encerradas (falhou/revertida) —, a cópia e os avisos das filhas, e localmente tudo sob
 * `refs/conducao-local/<ciclo>/`. Recusa enquanto houver tentativa em voo ou
 * trazida sem conferência: essas não são rastro morto.
 */
export function limpar({ repo, ciclo, emVoo = [], trazidas = lerTrazidas(repo, ciclo) }) {
  if (emVoo.length || trazidas.length)
    return perguntar("conducao-viva", { ciclo, emVoo: emVoo.map((r) => r.ref), trazidas: trazidas.map((r) => r.ref) });
  // Os avisos das filhas (P22) e os briefs moram nas árvores irmãs `refs/conducao-aviso/<ciclo>/` e `refs/conducao-brief/<ciclo>/`.
  // A linha de cada fase (`conducao-linha/`) e a cópia da junção saem junto (VEGA-38 T21).
  const prefixos = [`refs/conducao/${ciclo}/`, `refs/conducao-aviso/${ciclo}/`, `refs/conducao-brief/${ciclo}/`, `refs/conducao-linha/${ciclo}/`];
  const junta = joinRef(ciclo);
  const noOrigin = rodar(repo, ["ls-remote", "origin", ...prefixos.map((p) => `${p}*`), junta], { rede: true })
    .split("\n")
    .map((l) => l.split("\t")[1])
    .filter((n) => n === junta || prefixos.some((p) => n?.startsWith(p)));
  if (noOrigin.length) rodar(repo, ["push", "--porcelain", "origin", ...noOrigin.map((n) => `:${n}`)], { rede: true });
  const locais = rodar(repo, ["for-each-ref", "--format=%(refname)", `refs/conducao-local/${ciclo}/`]).split("\n").filter(Boolean);
  if (locais.length) rodar(repo, ["update-ref", "--stdin"], { entrada: locais.map((n) => `delete ${n}\n`).join("") });
  return { acao: "limpo", ciclo, origin: noOrigin, locais };
}
