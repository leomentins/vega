/**
 * maestra-loop.mjs — o laço da maestra no modo novo do ciclo (VEGA-38 T35, AC-VEGA38-3/5/6).
 *
 * `nextMaestraStep(state)` é puro e devolve UMA ação, sempre na mesma ordem: o que volta à condutora;
 * juntar o entregue; acordar quem espera; abrir a condutora de fase com task pronta; ler ou abrir a
 * rodada do CI; publicar o que tem rodada verde; avisar ou mesclar; esperar. A maestra não julga nada.
 *
 * `readLoopState` monta o estado do git, do CI e das peças do projeto. O que é do projeto (carimbo,
 * histórico de produção, extrator do que some, mescla, destaque do relatório) se carrega da árvore e,
 * ausente ou ilegível, sai como "não sei", que segura a publicação ou a mescla — nunca como "nada".
 *
 * A entrada traz o que só a sessão sabe: `condutoras` (`{ fase, sessao, encerrada? }`), `vagas`,
 * `proposta`, `feito` (as chaves das ações já executadas, que não se repetem), `resultados` (o que deu
 * cada `publicar`: `{ chave, resultado: "ok"|"falhou"|"repetir", motivo? }`) e `mesclar` (o `MESCLAR`
 * recebido da condutora de fechamento). Ação `publicar` feita sem resultado não é publicação.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { codigoDoAdaptador } from "./adaptador.mjs";
import { cycleYesHolder } from "./cycle-yes.mjs";

import { chaveDaPublicacao, exigirPerguntaDaPublicacao, lerSinsDaPublicacao, pecasDoConsentimento, registroDoConsentimento, liberacaoVigente, exigirPerguntaCitadaDaMarca, ORIGENS_QUE_LIBERAM, opcaoDaPublicacao, perguntaCitadaDaMarca, exigirSimRecomendado, simDoCorpo, opcoesDaPublicacao, PONTEIRO_DA_PUBLICACAO, publicacaoAutorizada, publicacoesAutorizadas, TRAILER_PERGUNTA_DA_PARADA } from "./consentimento.mjs";
import { diagnoseRed, lastGreen, nextRound, provingReasons, readRunDetail, readRuns, roundBase, roundJunctions } from "./ci-round.mjs";
import { git, tentarGit } from "./git-exec.mjs";
import { DESFECHO_SEM_COPIA, ligarDependencias } from "./git-conducao.mjs";
import { joinDelivery, openRefusals, undoDelivery, resendJoinedCopy } from "./join.mjs";
import { LEGACY_YES_MARKS } from "./legacy-yes-marks.mjs";
import { ErroPlano, lerPlanoCongelado, lerPlanoNoCommit, publicaNaConducao, withMarkedDependencies } from "./ler-plano.mjs";
import { activeConferred, lerMarcas, trailers as readTrailers } from "./marcas.mjs";
import { databaseGate, readDatabaseState } from "./migration-order.mjs";
import { joinRef, lineRef, setLinePhase } from "./phase-line.mjs";
import { isNewMode } from "./stop-scope.mjs";

const lines = (s) => String(s ?? "").split("\n").filter(Boolean);
const short = (sha) => String(sha ?? "").slice(0, 8);
const isAncestor = (repo, a, b) => tentarGit(repo, ["merge-base", "--is-ancestor", a, b]).status === 0;

// ── o que a migration faz ────────────────────────────────────────────────────

const bare = (name) => {
  const id = String(name ?? "").replace(/"/g, "").replace(/\(.*$/s, "").trim().toLowerCase();
  return id.includes(".") ? id : `public.${id}`;
};

const CREATES = /\bcreate\s+(?:or\s+replace\s+)?(?:(?:unique|unlogged|materialized|temp|temporary)\s+)*(table|function|view)\s+(?:if\s+not\s+exists\s+)?([\w."]+)/g;
const ADDS_COLUMN = /\balter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?([\w."]+)[^;]*?\badd\s+column\s+(?:if\s+not\s+exists\s+)?([\w"]+)/g;
const ADDS_CONSTRAINT = /\balter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?([\w."]+)[^;]*?\badd\s+constraint\s+([\w"]+)/g;

/**
 * `aditiva` · `apaga` · `mista`. `destructive` é o extrator do projeto (`destructiveObjects`): objeto
 * apagado e recriado com o mesmo nome conta como acréscimo; o que some e cria outra coisa é mista.
 * Default e not null retirados não fazem sumir objeto. Tipo trocado ou linha apagada não só
 * acrescenta: sobe depois da tela, como o gate de publicação cobra.
 */
export function classifyMigration(sql, destructive) {
  const text = String(sql).replace(/--[^\n]*/g, " ").replace(/\/\*[\s\S]*?\*\//g, " ").toLowerCase();
  const created = [...text.matchAll(CREATES)].map((m) => bare(m[2]));
  for (const m of text.matchAll(ADDS_COLUMN)) created.push(`${bare(m[1])}.${m[2].replace(/"/g, "")}`);
  const recreated = new Set([...created, ...[...text.matchAll(ADDS_CONSTRAINT)].map((m) => `${bare(m[1])}.${m[2].replace(/"/g, "")}`)]);
  const found = destructive(sql);
  const changes = found.some((o) => o.operation === "retype" || o.operation === "delete-rows");
  const dropped = found.filter((o) => (o.operation === "drop" || o.operation === "rename") && o.kind !== "default" && o.kind !== "not-null");
  // Sem nome, não há como provar que foi recriado: conta como o que some.
  const gone = dropped.filter((o) => o.operation === "rename" || !o.name || !recreated.has(bare(o.name)));
  if (!gone.length) return changes ? "apaga" : "aditiva";
  const names = new Set(dropped.map((o) => bare(o.name)));
  return created.some((c) => !names.has(c)) ? "mista" : "apaga";
}

const IDENT = '(?:"(?:[^"]|"")*"|%(?:\\d+\\$)?[Is]|[\\p{L}\\p{N}_$]+)';
/** `UPDATE … SET`, o `do update set` do `on conflict` e o `merge`: regravam dado (VEGA-38 T68 e T69). */
const OVERWRITES_ROWS = new RegExp(`\\bupdate\\s+(?:only\\s+)?${IDENT}(?:\\s*\\.\\s*${IDENT})*(?:\\s*\\*)?(?:\\s+(?:as\\s+)?${IDENT})?\\s+set\\b|\\bdo\\s+update\\s+set\\b|\\bmerge\\s+into\\b`, "iu");

/**
 * O SQL sem comentário, numa varredura só: `--` e `/*` dentro de literal ou de nome entre aspas não
 * abrem comentário, e o de bloco aninha. O texto do literal se limpa por dentro, só ele (SQL
 * dinâmico); o corpo `$$` é lido como o resto.
 */
function withoutComments(sql) {
  const token = /(?<![\w$])[eE]'(?:[^'\\]|\\[\s\S]|'')*'|'(?:[^']|'')*'|"(?:[^"]|"")*"|--[^\n]*|\/\*/g;
  let out = "";
  let from = 0;
  for (let m; (m = token.exec(sql)); ) {
    const [found] = m;
    out += sql.slice(from, m.index);
    from = token.lastIndex;
    if (found === "/*") {
      for (let depth = 1; depth && from < sql.length; from++) {
        if (sql.startsWith("/*", from)) (depth++, from++);
        else if (sql.startsWith("*/", from)) (depth--, from++);
      }
      token.lastIndex = from;
      out += " ";
    } else if (found.startsWith("--")) out += " ";
    else if (found.startsWith('"')) out += found;
    else {
      const open = found.indexOf("'") + 1;
      out += found.slice(0, open) + withoutComments(found.slice(open, -1)) + "'";
    }
  }
  return out + sql.slice(from);
}

/** O SQL regrava linhas? */
export const overwritesRows = (sql) => OVERWRITES_ROWS.test(withoutComments(String(sql)));

// ── o que o sim do operador cobre ────────────────────────────────────────────

/** A marca autorizada veio da resposta de uma parada ou de ponteiro livre: não acrescenta publicação. */
function daRespostaDeParada(repo, sha) {
  return new RegExp(`^${TRAILER_PERGUNTA_DA_PARADA}: sim$`, "m").test(git(repo, ["log", "-1", "--format=%b", sha]));
}

/** Relê no registro o sim próprio de uma marca: a hora da abertura, ou `null` (não cobre). */
function recheckOwnYes(repo, ciclo) {
  let perguntas;
  return (mark, t) => {
    try {
      perguntas ??= registroDoConsentimento(pecasDoConsentimento(repo), mark.pergunta);
      return exigirPerguntaDaPublicacao({ perguntas, pergunta_id: mark.pergunta, ciclo, t }).abertaEm;
    } catch (e) {
      process.stderr.write(`conducao: o sim de ${t.id} em ${mark.sha.slice(0, 8)} não se confere (${e?.codigo ?? e?.name ?? "erro"}): não cobre\n`);
      return null;
    }
  };
}

/**
 * Por que o sim da marca `sha` não se prova: a pergunta que ela cita não se confere no registro com
 * origem que libera publicação. `null` = provado. Toda falha de leitura recusa.
 */
function unprovenYes(repo, ciclo, fase, sha, pieces) {
  try {
    // A conferência lê qualquer linha do corpo; quem chega aqui não é herdada nem de parada pelo bloco de
    // trailers. Linha dessas fora dele faria a marca se provar pelo sim de outra, ou por outra pergunta.
    const body = readTrailers(git(repo, ["log", "-1", "--format=%b", sha]));
    if (body["Conducao-Herdada"] !== undefined) return "herança fora do bloco de trailers";
    if (body[TRAILER_PERGUNTA_DA_PARADA] !== undefined) return "parada fora do bloco de trailers";
    const id = perguntaCitadaDaMarca(repo, sha);
    if (!id) return "sem pergunta citada";
    const perguntas = registroDoConsentimento(pieces(), id);
    const origem = exigirPerguntaCitadaDaMarca({ repo, perguntas, pergunta_id: id, ciclo, sha });
    if (!ORIGENS_QUE_LIBERAM.includes(origem)) return `${origem}, sem prova`;
    exigirSimRecomendado({ perguntas, pergunta_id: id, ciclo, fase, sim: simDoCorpo(git(repo, ["log", "-1", "--format=%b", sha])) });
    return null;
  } catch (e) {
    process.stderr.write(`conducao: ${sha.slice(0, 8)}: ${String(e?.message ?? e).split("\n")[0]}\n`);
    return e?.codigo ?? e?.name ?? "erro";
  }
}

/**
 * O mapa do que o operador viu ou liberou (`publicacoesAutorizadas`), lido do git em `refs`: o plano
 * congelado em cada sim dado à entrada da fase ou do ciclo (nunca o avançado pelo re-plano), os "não"
 * registrados, os sins à pergunta própria e a liberação antecipada (lida do registro só quando algo
 * precisa dela, uma vez por mapa). Marca ilegível não cobre nada; git que falha lança. A marca de sim
 * fora da lista fechada (`legacy`) só cobre com a pergunta dela provada no registro (VEGA-38 T73).
 */
export function coberturaDasPublicacoes(repo, ciclo, { refs = ["HEAD"], legacy = LEGACY_YES_MARKS } = {}) {
  const marcas = refs.map((ref) => lerMarcas(repo, ref, ciclo));
  const sins = [];
  const unreadable = [];
  let pieces;
  const registry = () => (pieces ??= pecasDoConsentimento(repo));
  for (const m of marcas[0].filter((x) => x.tipo === "autorizada" && !x.herdada)) {
    if (daRespostaDeParada(repo, m.sha)) continue;
    const unproven = legacy.has(m.sha) ? null : unprovenYes(repo, ciclo, m.fase, m.sha, registry);
    if (unproven) {
      process.stderr.write(`conducao: o sim de ${m.fase} em ${m.sha.slice(0, 8)} não se confere (${unproven}): não cobre publicação\n`);
      unreadable.push(`${m.sha.slice(0, 8)} (${unproven})`);
      // Como o ilegível: o sim do ciclo recusado troca o conjunto, e os anteriores não seguem valendo.
      if (m.ciclo) sins.push({ origem: m.sha, tudo: true, tasks: [] });
      continue;
    }
    let plano;
    try {
      plano = lerPlanoCongelado(repo, ciclo, m).plano;
    } catch (e) {
      if (!(e instanceof ErroPlano)) throw e;
      unreadable.push(`${m.sha.slice(0, 8)} (${e.codigo})`);
      // O sim do ciclo ilegível troca o conjunto do mesmo jeito: os anteriores não seguem valendo.
      if (m.ciclo) sins.push({ origem: m.sha, tudo: true, tasks: [] });
      continue;
    }
    sins.push({ origem: m.sha, tudo: Boolean(m.ciclo), tasks: m.ciclo ? plano.tasks : plano.tasks.filter((t) => t.fase === m.fase) });
  }
  const recusas = marcas
    .flat()
    .filter((m) => m.tipo === "recusada")
    .map((m) => ({ task: m.task, quando: Number(git(repo, ["log", "-1", "--format=%ct", m.sha])) }));
  let released;
  let failure = null;
  const avisar = (line) => {
    failure = line.trim();
    process.stderr.write(line);
  };
  const liberacao = () => (released === undefined ? (released = liberacaoVigente({ repo, ciclo, avisar })) : released);
  return Object.assign(publicacoesAutorizadas(sins, { recusas, proprios: lerSinsDaPublicacao(repo, { refs, ciclo }) }), { ilegiveis: unreadable, conferir: recheckOwnYes(repo, ciclo), liberacao, falhaDaLiberacao: () => failure });
}

/**
 * De onde a linha da fase lê os sins à pergunta própria: o HEAD e, no modo novo, a ponta juntada do
 * origin, onde a maestra os grava. Origin sem ponta: só o HEAD. Origin fora do ar recusa: a ponta pode
 * ter um não do operador, e lê-lo como falta de recusa gravaria a publicação.
 */
export function coverageRefs(repo, ciclo) {
  if (!isNewMode(repo, ciclo)) return ["HEAD"];
  const there = tentarGit(repo, ["ls-remote", "origin", joinRef(ciclo)], { rede: true });
  if (there.status === 0 && !there.saida.trim()) return ["HEAD"];
  const f = there.status === 0 ? tentarGit(repo, ["fetch", "--no-tags", "--quiet", "origin", joinRef(ciclo)], { rede: true }) : there;
  if (f.status !== 0) throw new ErroPlano("junta-ilegivel", `não li ${joinRef(ciclo)} no origin, onde ficam os sins e os nãos da publicação: ${f.erro.split("\n")[0]} — rodar de novo com a rede no ar`);
  const tip = tentarGit(repo, ["rev-parse", "-q", "--verify", "FETCH_HEAD^{commit}"]);
  return tip.status === 0 ? ["HEAD", tip.saida] : ["HEAD"];
}

/**
 * As publicações que o commit verde leva sem cobertura: `[{ task, chave, opcao }]`. A declaração é
 * conferida no plano do commit publicado e no do HEAD. Leitura que falha ⇒ `{ erro }`.
 */
export function publicationsWithoutYes({ repo, ciclo, green, refs, plan, tasks, erasing = new Set() }) {
  try {
    const mapa = coberturaDasPublicacoes(repo, ciclo, { refs });
    const verde = lerPlanoNoCommit(repo, green, ciclo).plano;
    const faltam = new Map();
    const liberadas = new Set();
    for (const id of tasks)
      for (const [t, commit] of [[plan.porId.get(id), null], [verde.porId.get(id), green]]) {
        if (!t?.publicacao.length) continue;
        const coberta = publicacaoAutorizada(mapa, t, { apaga: erasing.has(id) });
        if (coberta?.liberada) liberadas.add(id);
        if (coberta) continue;
        const chave = chaveDaPublicacao(t);
        // A declaração do HEAD e a do verde, quando diferem, pedem cada uma o seu sim.
        if (!faltam.has(`${id}:${chave}`)) faltam.set(`${id}:${chave}`, { task: id, chave, opcao: opcaoDaPublicacao(ciclo, t), opcoes: opcoesDaPublicacao(ciclo, t), commit });
      }
    return { faltam: [...faltam.values()], ilegiveis: mapa.ilegiveis, liberadas: [...liberadas], falhaDaLiberacao: mapa.falhaDaLiberacao() };
  } catch (e) {
    return { erro: String(e?.message ?? e).split("\n")[0] };
  }
}

// ── a decisão ────────────────────────────────────────────────────────────────

const phaseOf = (state, task) => state.plan.porId.get(task)?.fase ?? null;
const liveConductor = (state, phase) => (state.conductors ?? []).find((c) => c.fase === phase && !c.encerrada) ?? null;
const sent = (state, key) => (state.sent ?? new Set()).has(key);

/** A mensagem à condutora da fase; sem condutora viva, a fase reabre com o motivo. */
function toConductor(state, phase, key, mensagem, extra = {}) {
  if (sent(state, key)) return null;
  // Sem fase (commit fora de task) não há condutora a quem mandar: é da pessoa.
  if (!phase) return { acao: "perguntar", chave: key, motivo: "sem-condutora", detalhe: mensagem };
  const c = liveConductor(state, phase);
  if (c) return { acao: "mensagem", chave: key, para: c.sessao, fase: phase, mensagem, ...extra };
  return { acao: "criar-condutora", chave: key, fase: phase, recado: mensagem, ...extra };
}

/** A junção da task que está no ramo: task refeita é outra, e a memória da anterior não vale. */
const version = (state, task) => short(state.version?.get(task));

/** A entrega que está por publicar, para a chave: `:<sha8>` da última `pendente` (mais de uma, só com linhas divergentes). */
const deliveryOf = (state, id) => (state.pendingOf?.get(id) ?? []).map((sha) => `:${short(sha)}`).join("");
/** A chave com que a maestra registra o `ok` do que conferiu em produção. */
const confirmedKey = (state, id, verb) => `publicar:${id}:${verb}:conferida${deliveryOf(state, id)}`;

/** Desfazer a task: a condutora viva reverte e entrega; encerrada, o laço o roda na linha dela. */
function undo(state, task, motivo) {
  const phase = phaseOf(state, task) ?? state.phaseOfGone?.get(task) ?? null;
  const key = `desfazer:${task}:${motivo}:${version(state, task)}`;
  if (sent(state, key)) return null;
  if (!phase) return { acao: "perguntar", chave: key, motivo: "sem-condutora", task, detalhe: `${task} precisa ser desfeita (${motivo}) e não se sabe a fase dela` };
  const c = liveConductor(state, phase);
  if (c) return { acao: "mensagem", chave: key, para: c.sessao, fase: phase, mensagem: `undo-delivery ${task} (${motivo})`, task, motivo };
  // Já desfeita na linha e só falta juntar: quem repete é o `juntar`, quando o ramo ou o verde andarem.
  if ((state.deliveries ?? []).some((d) => d.desfazimento && d.task === task)) return null;
  return { acao: "desfazer", chave: key, task, fase: phase, motivo };
}

/** Os verbos que o laço sabe publicar; `db-publish` sozinho é o nome do script, não um verbo. */
const KNOWN_VERBS = /^(db push|functions deploy|vercel --prod)$/;
function verbsFor(state, id) {
  const declared = state.plan.porId.get(id)?.publicacao ?? [];
  const known = declared.filter((v) => KNOWN_VERBS.test(v));
  // O `db push` do banco do harness não é o de produção: citado junto, ninguém adivinha qual é.
  const unknown = declared.filter((v) => !KNOWN_VERBS.test(v) && !(v === "db-publish" && known.some((k) => k !== "vercel --prod")));
  return { known: unknown.includes("estado.mjs db push") ? known.filter((v) => v !== "db push") : known, unknown };
}

const needsDatabase = (verbs) => verbs.some((v) => /\bdb push\b/.test(v));
const needsScreenOrFunction = (verbs) => verbs.some((v) => /vercel|functions deploy/.test(v));

/**
 * O que publicar e o que segura: `{ returns: [ações], steps: [ações], waits: [motivos] }`. Só há
 * publicação de task que a rodada verde contém, da árvore no commit dessa rodada.
 */
function publication(state) {
  const out = { returns: [], steps: [], waits: [] };
  // `feita` na marca sem `ok` registrado não conta: a maestra confere a produção e registra.
  for (const id of state.unrecorded ?? []) {
    // A entrega vai na chave: a refeita pergunta e se registra de novo.
    const key = `feita-sem-resultado:${id}${deliveryOf(state, id)}`;
    const keys = verbsFor(state, id).known.map((v) => confirmedKey(state, id, v));
    if (!sent(state, key)) out.returns.push({ acao: "perguntar", chave: key, motivo: "feita-sem-resultado", task: id, detalhe: `${id} está como feita e não há ok registrado desta entrega (o de uma versão anterior não conta). Publicada de fato, com o último conserto ⇒ registrar em resultados "ok" a chave ${keys.join(" e ")}. Não publicada ⇒ a condutora desfaz com undo-delivery ${id}` });
    out.waits.push({ motivo: "feita-sem-resultado", tasks: [id] });
  }
  const waiting = [...(state.unpublished ?? [])];
  if (!waiting.length) return out;
  // A publicação leva a árvore inteira: recusada ou desfeita ainda na árvore segura tudo.
  const refused = [...(state.refusedPublication ?? [])].filter((id) => state.joined.has(id));
  if (refused.length || state.undoneOutsideGreen?.length) {
    out.waits.push({ motivo: "publicacao-recusada", tasks: [...refused, ...(state.undoneOutsideGreen ?? [])] });
    return out;
  }
  const unverified = waiting.filter((id) => state.unverified?.has(id));
  if (unverified.length) out.waits.push({ motivo: "sem-conferencia-verde", tasks: unverified });
  const ready = waiting.filter((id) => state.green && state.inGreen?.has(id) && !state.unverified?.has(id));
  if (!ready.length) {
    out.waits.push({ motivo: "sem-rodada-verde", tasks: waiting });
    return out;
  }
  if (!state.unstamped) {
    out.waits.push({ motivo: "carimbo-ilegivel", tasks: ready, ...(state.judgeFailure ? { detalhe: state.judgeFailure } : {}) });
    return out;
  }
  if (state.unstamped.length) {
    for (const { sha, fase } of state.unstamped) {
      const a = toConductor(state, fase, `carimbo:${sha}`, `CARIMBO ${short(sha)}: carimbar a faixa da fase até aqui (carimbar.mjs --fase ${fase})`);
      if (a) out.returns.push(a);
    }
    out.waits.push({ motivo: "carimbo-pendente", commits: state.unstamped.map((u) => short(u.sha)) });
    return out;
  }
  if (!Array.isArray(state.pending)) {
    out.waits.push({ motivo: "migrations-ilegiveis", detalhe: state.pending?.erro ?? "não lidas", tasks: ready });
    return out;
  }
  // Antes de todo `publicar`: o commit publicado leva só o que o operador viu ou liberou (VEGA-38
  // T67). Sem a leitura, ou com falta, nada da árvore sobe.
  const cover = state.coverage;
  if (!cover || cover.erro) {
    const key = `publicacao-sem-sim:ilegivel:${state.green}`;
    if (!sent(state, key)) out.returns.push({ acao: "perguntar", chave: key, motivo: "publicacao-sem-sim", detalhe: `a cobertura das publicações de ${short(state.green)} não se lê (${cover?.erro ?? "não lida"}): nada sobe` });
    out.waits.push({ motivo: "publicacao-sem-sim", tasks: ready });
    return out;
  }
  if (cover.faltam.length) {
    const unread = `${cover.ilegiveis?.length ? ` Marcas de sim que não se leem: ${cover.ilegiveis.join(", ")}.` : ""}${cover.falhaDaLiberacao ? ` ${cover.falhaDaLiberacao}.` : ""}`;
    for (const { task: id, chave, opcao, opcoes, commit } of cover.faltam) {
      // A junção na chave: a task refeita depois de um "não" pergunta de novo.
      const key = `publicacao-sem-sim:${id}:${chave}:${version(state, id)}`;
      if (!sent(state, key))
        out.returns.push({
          acao: "perguntar",
          chave: key,
          motivo: "publicacao-sem-sim",
          task: id,
          ponteiro: `${PONTEIRO_DA_PUBLICACAO}${state.ciclo}`,
          opcoes,
          detalhe: `${id} publica o que ${state.ciclo} não tinha no plano quando o operador deu o sim: abrir a pergunta registrada (ponteiro ${PONTEIRO_DA_PUBLICACAO}${state.ciclo}, um item, as opções desta ação byte a byte; a primeira é "${opcao}"). "a" ou "b" ⇒ autorizar-publicacao ${id} --sim "<texto da opção escolhida>" --pergunta <p-…> --maestra <id desta sessão>${commit ? ` --commit ${commit}` : ""}; "c" ⇒ recusar-publicacao ${id}.${unread}`,
        });
    }
    out.waits.push({ motivo: "publicacao-sem-sim", tasks: [...new Set(cover.faltam.map((x) => x.task))] });
    return out;
  }
  const pending = state.pending.map((m) => ({ ...m, classe: classifyMigration(m.sql, state.destructive) }));
  const mixed = pending.filter((m) => m.classe === "mista");
  for (const m of mixed) {
    if (m.task) {
      const a = undo(state, m.task, "migration-mista");
      if (a) out.returns.push(a);
      continue;
    }
    // Sem task dona não há quem desfazer: é da pessoa.
    const key = `migration-mista-sem-task:${m.file}`;
    if (!sent(state, key)) out.returns.push({ acao: "perguntar", chave: key, motivo: "migration-mista-sem-task", migration: m.file, detalhe: `${m.file} apaga e cria na mesma migration, não sobe e nenhuma task do ciclo é dona dela` });
  }
  const undeclared = pending.filter((m) => {
    const t = m.task && state.plan.porId.get(m.task);
    return t && !t.publicacao.length;
  });
  for (const m of undeclared) {
    const key = `migration-sem-publicacao:${m.file}`;
    if (!sent(state, key)) out.returns.push({ acao: "perguntar", chave: key, motivo: "migration-sem-publicacao", task: m.task, migration: m.file });
  }
  if (undeclared.length) out.waits.push({ motivo: "migration-sem-publicacao", migrations: undeclared.map((m) => m.file) });
  const additive = pending.filter((m) => m.classe === "aditiva");
  const destroys = pending.filter((m) => m.classe === "apaga");
  // O `db push` leva tudo o que está na árvore: só sobe com toda migration pendente liberada.
  const closing = [...state.plan.porId.keys()].every((id) => state.joined.has(id));
  const released = (m) => {
    // Sem task do ciclo, só a que a `main` já tem.
    if (!m.task) return Boolean(m.onMain);
    const t = state.plan.porId.get(m.task);
    if (!t) return false;
    if (ready.includes(m.task) || state.published?.has(m.task)) return true;
    if (t.publicacaoNoFechamento) return closing;
    return Boolean(t.publicacaoEmOutraTask) && ready.some((id) => new RegExp(`\\b${id}\\b`).test(t.publicacaoEmOutraTask));
  };
  const blockers = pending.filter((m) => !released(m) && !undeclared.includes(m));
  for (const m of blockers.filter((x) => !x.task && !mixed.includes(x))) {
    const key = `migration-sem-task:${m.file}`;
    if (!sent(state, key)) out.returns.push({ acao: "perguntar", chave: key, motivo: "migration-sem-publicacao", migration: m.file });
  }
  const databaseBlocked = mixed.length > 0 || undeclared.length > 0 || blockers.length > 0;
  if (blockers.length) out.waits.push({ motivo: "banco-preso", migrations: blockers.map((m) => m.file) });
  // Cada tentativa tem a sua chave: a que falhou ganha a seguinte (`:r<n>`).
  const attemptsOf = (id, verb) => {
    const base = `publicar:${id}:${verb}:${version(state, id)}`;
    const failures = [];
    let key = base;
    for (let n = 1; state.results?.get(key)?.resultado === "falhou" || state.results?.get(key)?.resultado === "repetir"; n++) {
      failures.push({ key, ...state.results.get(key) });
      key = `${base}:r${n}`;
    }
    return { key, last: failures.at(-1), ok: state.results?.get(key)?.resultado === "ok" };
  };
  const done = (id, verb) => attemptsOf(id, verb).ok;
  /** Nada a mandar: publicada, comando sem resultado ainda, ou falha que nada mudou desde então. */
  const held = (id, verb) => {
    const { key, last, ok } = attemptsOf(id, verb);
    if (ok || sent(state, key)) return true;
    return Boolean(last) && last.resultado !== "repetir" && last.commit === state.green;
  };
  const verbsOf = (id) => verbsFor(state, id).known;
  const screenPending = ready.some((id) => verbsOf(id).some((v) => needsScreenOrFunction([v]) && !done(id, v)));
  for (const id of ready) {
    const { unknown } = verbsFor(state, id);
    if (!unknown.length) continue;
    const key = `publicacao-sem-comando:${id}:${version(state, id)}`;
    if (!sent(state, key)) out.returns.push({ acao: "perguntar", chave: key, motivo: "publicacao-sem-comando", task: id, detalhe: `${id} publica ${unknown.join(", ")}, que o laço não sabe executar` });
    out.waits.push({ motivo: "publicacao-sem-comando", tasks: [id] });
  }

  if (additive.length && destroys.length) {
    out.waits.push({ motivo: "banco-em-conflito-de-ordem", migrations: pending.map((m) => m.file) });
    return out;
  }
  const publish = (id, verb) => ({
    acao: "publicar",
    chave: attemptsOf(id, verb).key,
    task: id,
    verbo: verb,
    commit: state.green,
    // A que sai pela liberação antecipada é dita pelo nome à maestra (VEGA-38 T68).
    ...(cover.liberadas?.length ? { liberadas: cover.liberadas, aviso: `sobe pela liberação antecipada das publicações de ${state.ciclo}: ${cover.liberadas.join(", ")}` } : {}),
  });
  // A falha mantém a pendente, com o motivo, ao operador e à condutora; o que foi sem resposta espera.
  for (const id of ready)
    for (const v of verbsOf(id)) {
      const { key, last, ok } = attemptsOf(id, v);
      if (ok) continue;
      if (sent(state, key) && !state.results?.has(key)) out.waits.push({ motivo: "publicacao-sem-resultado", tasks: [id], verbo: v });
      if (!last || last.resultado === "repetir" || last.commit !== state.green) continue;
      const why = last.motivo ?? "sem motivo registrado";
      const message = toConductor(state, phaseOf(state, id), `falhou:${last.key}`, `PUBLICAÇÃO FALHOU ${id} (${v}): ${why}`, { task: id });
      if (message) out.returns.push(message);
      if (!sent(state, `publicacao-falhou:${last.key}`))
        out.returns.push({ acao: "perguntar", chave: `publicacao-falhou:${last.key}`, motivo: "publicacao-falhou", task: id, detalhe: `${id}: ${v} falhou — ${why}` });
      out.waits.push({ motivo: "publicacao-falhou", tasks: [id], detalhe: why });
    }

  // O banco que só acrescenta sobe antes da tela e da função; o que apaga, depois delas.
  const databaseFirst = additive.length > 0;
  const databaseStep = () => {
    if (databaseBlocked) return null;
    for (const id of ready) for (const v of verbsOf(id)) if (needsDatabase([v]) && !done(id, v)) return held(id, v) ? null : publish(id, v);
    return null;
  };
  const screenStep = () => {
    if (mixed.length) return null;
    for (const id of ready) for (const v of verbsOf(id)) if (needsScreenOrFunction([v]) && !held(id, v)) return publish(id, v);
    return null;
  };

  if (databaseFirst) {
    const db = databaseStep();
    if (db) out.steps.push(db);
    // O banco do ciclo ainda não está em produção (bloqueado, ou o push não surtiu): a tela espera.
    else if (databaseBlocked || additive.some((m) => m.task)) {
      if (screenPending) out.waits.push({ motivo: "banco-antes-da-tela", migrations: additive.map((m) => m.file) });
    } else {
      const s = screenStep();
      if (s) out.steps.push(s);
    }
  } else {
    // O que apaga só sobe com a tela publicada: falha ou silêncio dela seguram o banco.
    // Vale a tela de toda task juntada: a que saiu do verde por um conserto ainda não foi ao ar.
    const afterScreen = destroys.length > 0 && [...waiting, ...(state.unrecorded ?? [])].some((id) => verbsOf(id).some((v) => needsScreenOrFunction([v]) && !done(id, v)));
    const s = screenStep() ?? (afterScreen ? null : databaseStep());
    if (s) out.steps.push(s);
    else if (afterScreen) out.waits.push({ motivo: "tela-antes-do-banco", migrations: destroys.map((m) => m.file) });
  }
  if (mixed.length) out.waits.push({ motivo: "migration-mista", migrations: mixed.map((m) => m.file) });
  // Tudo publicado e ainda sem `feita`: espera nomeada, reenviada à condutora viva ou à nova.
  for (const id of ready)
    if (verbsOf(id).length && !verbsFor(state, id).unknown.length && verbsOf(id).every((v) => done(id, v))) {
      const phase = phaseOf(state, id);
      const dead = (state.conductors ?? []).findLast((c) => c.fase === phase && c.encerrada)?.sessao;
      const to = liveConductor(state, phase)?.sessao ?? (dead ? `nova:${dead}` : "nova");
      const a = toConductor(state, phase, `publicada:${id}:${version(state, id)}:${to}`, `PUBLICADA ${id} ${short(state.green)}`);
      if (a) out.returns.push(a);
      out.waits.push({ motivo: "publicacao-sem-registro", tasks: [id] });
    }
  return out;
}

/** O vermelho que fase nenhuma conserta: sem fase dona (anterior a elas) ou que já falhava antes da rodada. */
const stuckFindings = (state) => (state.findings ?? []).filter((f) => f.motivo === "ci-ambiente" || !(f.fase ?? phaseOf(state, f.task)));
const namesOf = (findings) => [...new Set(findings.map((f) => f.teste ?? f.check))];

/** O que volta à condutora antes de tudo: junção recusada, CI vermelho, publicação recusada, task fora do plano. */
function returns(state) {
  const out = [];
  for (const r of state.refusals ?? []) {
    // Quem usa a desfeita sai antes, na linha da fase dela; só então o desfazimento se entrega de novo.
    if (String(r.motivo).startsWith("dependente-no-ramo:")) {
      const left = r.motivo.slice("dependente-no-ramo:".length).split(",").filter((id) => state.joined.has(id));
      const a = left.length
        ? undo(state, left.at(-1), "dependente-no-ramo")
        : toConductor(state, r.fase ?? phaseOf(state, r.task), `recusa:${r.task}:${r.sha}`, `JUNÇÃO RECUSADA ${r.task}: quem usava ${r.task} já saiu do ramo; rodar o proximo (traz a ponta juntada) e entregar o desfazimento de novo`, { task: r.task, motivo: r.motivo });
      if (a) out.push(a);
      continue;
    }
    const gates = r.portoes?.length ? ` (portões reprovados: ${r.portoes.join(", ")})` : "";
    const a = toConductor(state, r.fase ?? phaseOf(state, r.task), `recusa:${r.task}:${r.sha}`, `JUNÇÃO RECUSADA ${r.task}: ${r.motivo}${gates}`, { task: r.task, motivo: r.motivo });
    if (a) out.push(a);
  }
  const stuck = stuckFindings(state);
  for (const f of state.findings ?? []) {
    if (stuck.includes(f)) continue;
    const phase = f.fase ?? phaseOf(state, f.task);
    const what = f.teste ?? f.check;
    const a = toConductor(state, phase, `ci:${state.head}:${phase}:${what}`, `CI VERMELHO ${short(state.head)}: ${what}${f.marca ? ` (${f.marca})` : ""}`, { motivo: f.motivo });
    if (a) out.push(a);
  }
  // Um aviso só por rodada, com tudo o que travou.
  const key = `ci-travado:${state.head}`;
  if (stuck.length && !sent(state, key))
    out.push({ acao: "perguntar", chave: key, motivo: "ci-travado", checks: namesOf(stuck), detalhe: `CI VERMELHO ${short(state.head)} em ${namesOf(stuck).join(", ")}: nenhuma fase do ciclo conserta, o ciclo não publica nem mescla até o vermelho sair` });
  for (const id of state.refusedPublication ?? []) {
    if (!state.joined.has(id)) continue;
    const a = undo(state, id, "publicacao-recusada");
    if (a) out.push(a);
  }
  for (const id of state.joined) {
    if (state.plan.porId.has(id)) continue;
    const a = undo(state, id, "fora-do-plano");
    if (a) out.push(a);
  }
  return out;
}

/** Quem espera é acordado: entrada de outra fase, rodada verde da fase fechada, banco solto. */
function wakes(state) {
  const out = [];
  for (const c of state.conductors ?? []) {
    if (c.encerrada) continue;
    const phase = state.plan.fases.find((f) => f.id === c.fase);
    if (!phase) continue;
    if (state.cycleYes && c.fase !== state.cycleYes.holder) {
      const a = toConductor(state, c.fase, `sim-do-ciclo:${c.fase}:${state.cycleYes.sha}:${state.cycleYes.joined ? "no-ramo" : "na-linha"}`, `SIM DO CICLO ${short(state.cycleYes.sha)}`);
      if (a) out.push(a);
    }
    const open = phase.tasks.filter((id) => !state.done.has(id));
    // Fase aberta olha o que todas as tasks dela usam de fora: o fechamento também espera por isso.
    const used = open.length ? new Set(phase.tasks.flatMap((id) => state.plan.porId.get(id)?.deps ?? [])) : [];
    for (const dep of used)
      if (state.joined.has(dep) && !unreleased(state).has(dep) && phaseOf(state, dep) !== c.fase) {
        const a = toConductor(state, c.fase, `entrou:${c.fase}:${dep}:${version(state, dep)}`, `ENTROU ${dep}`);
        if (a) out.push(a);
      }
    if (!open.length && state.green && phase.tasks.every((id) => state.inGreen?.has(id))) {
      const a = toConductor(state, c.fase, `verde:${c.fase}:${state.green}`, `VERDE ${short(state.green)}`);
      if (a) out.push(a);
    }
    for (const id of open)
      if (state.databaseWaited?.has(id) && !state.databaseHeld?.(id)) {
        // A rodada verde vai no recado: sem ela a condutora segue com a ordem do banco presa.
        const green = state.databaseGreen ?? state.green;
        const a = toConductor(state, c.fase, `banco:${c.fase}:${id}:${short(state.head)}`, green ? `BANCO LIVRE ${green}` : "BANCO LIVRE", { task: id });
        if (a) out.push(a);
      }
  }
  return out;
}

/** A publicação que ainda segura quem depende: a do ramo (a `feita` na linha não basta) e a sem `ok`. */
const unreleased = (state) => new Set([...(state.unreleased ?? state.unpublished ?? []), ...(state.unrecorded ?? [])]);

/** As fases sem condutora viva com task pronta: dependências de fora já no ramo, e o banco livre. */
export function readyPhases(state) {
  return state.plan.fases.filter((f) => {
    if (liveConductor(state, f.id)) return false;
    return f.tasks.some((id) => {
      if (state.done.has(id)) return false;
      const t = state.plan.porId.get(id);
      // Dependente de publicação pendente não abre, nem a fase dele.
      return t.deps.every((d) => !unreleased(state).has(d) && (phaseOf(state, d) === f.id ? true : state.joined.has(d))) && !(t.migracao && state.databaseHeld?.(id));
    });
  });
}

/** Uma ação. `esperar` diz tudo o que está esperando. */
export function nextMaestraStep(state) {
  const base = { ciclo: state.ciclo, head: state.head };
  // A cópia atrasada acompanha toda ação, não só a espera: a mescla não sai calada sobre ela.
  const act = (a) => ({ ...base, ...a, ...(state.copyFailure ? { copiaNaoSubiu: state.copyFailure } : {}) });
  const pub = publication(state);
  if (state.copyFailure) pub.waits.push({ motivo: "copia-juntada-nao-subiu", detalhe: state.copyFailure });

  const back = [...returns(state), ...pub.returns][0];
  if (back) return act(back);

  const refused = new Set((state.refusals ?? []).map((r) => `${r.task}:${r.sha}`));
  // Junção já tentada nesta ponta e nesta rodada (adiada ou descartada, sem marca) não se repete.
  const joinKey = (d) => `juntar:${d.task}:${d.sha}:${short(state.head)}:${short(state.databaseGreen ?? state.green)}`;
  const open = (state.deliveries ?? []).filter((d) => !refused.has(`${d.task}:${d.sha}`));
  const delivery = open.find((d) => !sent(state, joinKey(d)));
  if (delivery && !state.joining)
    return act({
      acao: "juntar",
      chave: joinKey(delivery),
      task: delivery.task,
      sha: delivery.sha,
      segundoPlano: true,
      ...(delivery.desfazimento ? { desfazimento: true } : {}),
      ...(state.databaseGreen ?? state.green ? { verde: state.databaseGreen ?? state.green } : {}),
    });

  const slots = state.slots ?? Infinity;
  const phase = slots > 0 ? readyPhases(state)[0] : undefined;
  if (phase) return act({ acao: "criar-condutora", chave: `condutora:${phase.id}`, fase: phase.id });

  const round = state.round;
  if (round?.acao === "abrir-rodada" && !sent(state, `rodada-ausente:${round.sha}`)) return act({ ...round, chave: `rodada:${round.sha}` });

  if (pub.steps.length) return act(pub.steps[0]);

  // O aviso de verde vem depois de publicar: a condutora espera a publicação, não o contrário.
  const wake = wakes(state)[0];
  if (wake) return act(wake);

  const allJoined = [...state.plan.porId.keys()].every((id) => state.joined.has(id));
  // O que o operador recusou publicar não entra na main enquanto estiver no ramo.
  const refusedOnBranch = [...(state.refusedPublication ?? [])].filter((id) => state.joined.has(id));
  const published = [...(state.unpublished ?? [])].length === 0 && !unreleased(state).size && !refusedOnBranch.length;
  const waits = [...pub.waits];
  if (refusedOnBranch.length && !waits.some((w) => w.motivo === "publicacao-recusada")) waits.push({ motivo: "publicacao-recusada", tasks: refusedOnBranch });
  // O vermelho já avisado e a rodada que não nasceu seguem ditos: a condutora pode ter morrido com o recado.
  if (state.findings?.length) waits.push({ motivo: "ci-vermelho", checks: namesOf(state.findings) });
  if (round?.acao === "rodada-ausente" || (round?.acao === "abrir-rodada" && sent(state, `rodada-ausente:${round.sha}`))) waits.push({ motivo: "rodada-ausente", sha: round.sha });
  if (allJoined && published && !open.length && (state.mergeRequest || state.green === state.head)) {
    // Antes de mesclar ou avisar, a sessão de fechamento, e o `MESCLAR` dela.
    // A condutora de fase viva encerra antes: o fechamento toma o ramo e a posse (VEGA-38 T71).
    const unclosed = (state.conductors ?? []).filter((c) => !c.encerrada && state.plan.fases.some((f) => f.id === c.fase) && !state.closedPhases?.has(c.fase)).map((c) => c.fase);
    if (!state.mergeRequest && unclosed.length) waits.push({ motivo: "aguardando-encerrar", fases: unclosed, detalhe: "a condutora encerrada ou morta entra com encerrada: true" });
    else if (!state.mergeRequest) {
      // A sessão que morreu antes do `MESCLAR` se reabre: a chave leva o id dela.
      const dead = (state.conductors ?? []).findLast((c) => c.fase === "fechamento" && c.encerrada)?.sessao;
      const key = dead ? `condutora:fechamento:${dead}` : "condutora:fechamento";
      if (!liveConductor(state, "fechamento") && !sent(state, key)) return act({ acao: "criar-condutora", chave: key, fase: "fechamento" });
      waits.push({ motivo: "aguardando-mesclar" });
    } else {
      const m = state.merge;
      const highlights = state.highlights ?? "destaque do relatório não lido";
      if (m?.action === "mesclar")
        return act({ acao: "mesclar", chave: `mesclar:${state.head}`, proposta: m.pr, mensagem: `Ciclo ${state.ciclo} mesclado.\n${highlights}` });
      if (m?.action === "avisar" && m.notify !== false && !sent(state, `avisar:${m.pr}`))
        return act({ acao: "avisar", chave: `avisar:${m.pr}`, proposta: m.pr, mensagem: `Ciclo ${state.ciclo} pronto para mesclar; a hora é sua. ${(m.reasons ?? []).join("; ")}\n${highlights}` });
      if (m?.action === "avisar") waits.push({ motivo: "mescla-com-o-operador" });
      else waits.push({ motivo: "mescla-falta", detalhe: m?.missing ?? ["regra da mescla não lida"] });
    }
  }

  for (const d of open) waits.push({ motivo: delivery ? "juncao-em-curso" : "juncao-adiada", task: d.task });
  if (round?.acao === "esperar") waits.push({ motivo: round.motivo, run: round.run });
  const busy = (state.conductors ?? []).filter((c) => !c.encerrada).map((c) => c.fase);
  if (busy.length) waits.push({ motivo: "fases-em-curso", fases: busy });
  if (slots <= 0 && readyPhases(state).length) waits.push({ motivo: "sem-vaga" });
  if (state.openQuestions?.length) waits.push({ motivo: "esperando-operador", perguntas: state.openQuestions });
  const stuck = stuckFindings(state);
  // Travado não é espera: o que anda ainda saiu acima, e o resto não sai sem alguém de fora.
  const lost = state.orphaned ?? [];
  const stops = [
    ...(stuck.length ? [{ motivo: "ci-travado", checks: namesOf(stuck) }] : []),
    ...(lost.length ? [{ motivo: "origem-fora-do-plano", tasks: lost, detalhe: `${lost.join(", ")} usa task que saiu do plano e não volta: levar ao operador` }] : []),
  ];
  if (stops.length) return act({ acao: "travado", motivos: [...stops, ...waits] });
  return act({ acao: "esperar", motivos: waits.length ? waits : [{ motivo: "nada-a-fazer" }] });
}

// ── os passos que o script faz ───────────────────────────────────────────────

const privateCache = () => path.join(process.env.XDG_CACHE_HOME || path.join(homedir(), ".cache"), "conducao-publica");

/** A árvore no commit da rodada verde: a publicação sai dela, nunca da árvore que anda. */
export function publishTree({ repo, ciclo, sha, root = privateCache() }) {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const dir = path.join(root, `conducao-publica-${ciclo}-${short(sha)}`);
  const full = git(repo, ["rev-parse", `${sha}^{commit}`]);
  if (existsSync(dir)) {
    // Só se reaproveita a árvore no commit certo e sem nada mexido.
    const at = tentarGit(dir, ["rev-parse", "HEAD"]);
    const dirty = tentarGit(dir, ["status", "--porcelain"]);
    if (at.status === 0 && at.saida.trim() === full && dirty.status === 0 && !dirty.saida.trim()) return dir;
    tentarGit(repo, ["worktree", "remove", "--force", dir]);
    rmSync(dir, { recursive: true, force: true });
    tentarGit(repo, ["worktree", "prune"]);
  }
  git(repo, ["-c", "core.hooksPath=/dev/null", "worktree", "add", "--quiet", "--detach", dir, full]);
  const linked = ligarDependencias(repo, dir);
  if (linked?.erro) process.stderr.write(`conducao: dependências da árvore de publicação: ${linked.erro}\n`);
  // Só o vínculo do projeto: o resto da pasta pode guardar segredo de produção.
  for (const file of ["project.json", "repo.json"]) {
    const from = path.join(repo, ".vercel", file);
    if (!existsSync(from)) continue;
    mkdirSync(path.join(dir, ".vercel"), { recursive: true });
    cpSync(from, path.join(dir, ".vercel", file));
  }
  return dir;
}

/** O comando de publicação de um verbo do plano, na árvore `tree`; `null` se o verbo não tem forma fechada. */
export function publishCommand({ verb, tree, outputs = [], script = null }) {
  if (verb === "vercel --prod") return [`vercel --prod --cwd '${tree}'`];
  if (!script) return null;
  // O publicador é o da árvore do commit verde, nunca o da árvore que anda.
  const publisher = `node '${path.join(tree, script)}' --repo '${tree}'`;
  if (verb === "db push") return [`${publisher} db push`];
  if (verb === "functions deploy") {
    const names = [...new Set(outputs.map((o) => /supabase\/functions\/([a-z0-9][\w-]*)\//i.exec(o)?.[1]).filter(Boolean))];
    return names.length ? names.map((n) => `${publisher} functions deploy ${n}`) : null;
  }
  return null;
}

/**
 * A condutora da fase já encerrou: o desfazimento roda numa árvore temporária da linha dela, e a
 * entrega de desfazimento entra no ramo pela junção de sempre. A task deixa de estar feita.
 */
export function undoFromClosedLine({ repo, ciclo, phase, task, motivo }) {
  const folder = mkdtempSync(path.join(tmpdir(), "conducao-desfaz-"));
  const dir = path.join(folder, "linha");
  try {
    git(repo, ["fetch", "--no-tags", "--quiet", "origin", lineRef(ciclo, phase)], { rede: true });
    git(repo, ["-c", "core.hooksPath=/dev/null", "worktree", "add", "--quiet", "--detach", dir, "FETCH_HEAD"]);
    setLinePhase(dir, ciclo, phase);
    // Já desfeita na linha (a junção anterior não entrou): só falta juntar.
    const already = !activeConferred(lerMarcas(dir, "HEAD", ciclo)).has(task);
    const undone = already ? { tasks: [task] } : undoDelivery({ repo: dir, ciclo, task, motivo });
    // Sem a cópia no origin o desfazimento morre com esta árvore: nada se junta nem se grava como feito.
    if (undone.acao === DESFECHO_SEM_COPIA) return { acao: "desfazimento-falhou", ciclo, task, motivo: undone.motivo, detalhe: undone.detalhe };
    const joined = joinDelivery({ repo, ciclo, task, sha: git(dir, ["rev-parse", "HEAD"]), undo: true });
    const done = joined.acao === "juntada" || joined.acao === "ja-juntada";
    return { acao: done ? "desfeita" : "desfazimento-falhou", ciclo, task, tasks: undone.tasks, juncao: joined.acao, ...(joined.motivo ? { motivo: joined.motivo } : {}) };
  } finally {
    tentarGit(repo, ["worktree", "remove", "--force", dir]);
    rmSync(folder, { recursive: true, force: true });
    tentarGit(repo, ["worktree", "prune"]);
  }
}

// ── o estado, do git ─────────────────────────────────────────────────────────

const memoryFile = (repo, ciclo) => path.join(path.resolve(repo, git(repo, ["rev-parse", "--git-common-dir"])), `conducao-maestra-${ciclo}.json`);

/** As chaves das ações já executadas; arquivo ilegível é erro, nunca memória vazia. */
export function remember(repo, ciclo, done = []) {
  const file = memoryFile(repo, ciclo);
  const known = new Set(existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : []);
  if (done.some((k) => !known.has(k))) {
    for (const k of done) known.add(k);
    writeFileSync(file, `${JSON.stringify([...known])}\n`);
  }
  return known;
}

const RESULTS = new Set(["ok", "falhou", "repetir"]);

/**
 * Os resultados de `publicar` já registrados: `Map chave → { resultado, motivo, commit }`. O commit é o
 * verde do registro: a falha só se repete quando ele muda, ou com `repetir`.
 */
export function rememberResults(repo, ciclo, entries = [], green = null) {
  const file = memoryFile(repo, ciclo).replace(/\.json$/, "-publicacoes.json");
  const known = new Map(existsSync(file) ? Object.entries(JSON.parse(readFileSync(file, "utf8"))) : []);
  let changed = false;
  for (const e of entries) {
    if (!e?.chave?.startsWith?.("publicar:") || !RESULTS.has(e.resultado)) throw new Error(`resultado de publicação inválido: ${JSON.stringify(e)}`);
    const had = known.get(e.chave);
    if (had?.resultado === e.resultado && (!e.commit || had.commit === e.commit)) continue;
    known.set(e.chave, { resultado: e.resultado, motivo: e.motivo ?? null, commit: e.commit ?? green });
    changed = true;
  }
  if (changed) writeFileSync(file, `${JSON.stringify(Object.fromEntries(known))}\n`);
  return known;
}

/** O diagnóstico roda teste em árvore temporária: uma vez por ponta e tentativa. */
function diagnoseOnce(repo, ciclo, key, diagnose) {
  const file = memoryFile(repo, ciclo).replace(/\.json$/, "-diagnostico.json");
  if (existsSync(file)) {
    const known = JSON.parse(readFileSync(file, "utf8"));
    if (known.key === key) return known.result;
  }
  const result = diagnose();
  writeFileSync(file, `${JSON.stringify({ key, result })}\n`);
  return result;
}

/** A trava da junção com dono vivo: há um `join` em curso. */
function joining(repo, ciclo) {
  const file = path.join(path.resolve(repo, git(repo, ["rev-parse", "--git-common-dir"])), `conducao-junta-${ciclo}.lock`);
  try {
    process.kill(JSON.parse(readFileSync(file, "utf8")).pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}

/** As pontas das linhas no origin: `Map fase → sha`. */
function lineTips(repo, ciclo) {
  const prefix = `refs/conducao-busca/${ciclo}/laco-${process.pid}/`;
  git(repo, ["fetch", "--no-tags", "--quiet", "origin", `+refs/conducao-linha/${ciclo}/*:${prefix}*`], { rede: true });
  return new Map(
    lines(git(repo, ["for-each-ref", "--format=%(refname) %(objectname)", prefix])).map((l) => {
      const [name, sha] = l.split(" ");
      tentarGit(repo, ["update-ref", "-d", name]);
      return [name.slice(prefix.length), sha];
    }),
  );
}

/**
 * Os juízes da publicação (carimbo, histórico de produção, extrator) se carregam da `main` do origin,
 * numa pasta temporária: o ramo que se publica não julga a si mesmo. Sem a `main`, `null`.
 */
function judgesTree(repo, pieces) {
  const main = tentarGit(repo, ["rev-parse", "-q", "--verify", "refs/remotes/origin/main^{commit}"]);
  if (!pieces || main.status !== 0) return null;
  const dir = mkdtempSync(path.join(tmpdir(), "conducao-juizes-"));
  process.once("exit", () => rmSync(dir, { recursive: true, force: true }));
  const tar = path.join(dir, "main.tar");
  const roots = [...new Set([pieces.stampGuard, pieces.productionHistory, pieces.destructiveExtractor, pieces.publisher].map((p) => p.split("/")[0]).concat(".vega"))];
  const present = lines(git(repo, ["ls-tree", "--name-only", main.saida, "--", ...roots]));
  git(repo, ["archive", "--format=tar", "-o", tar, main.saida, "--", ...present]);
  if (spawnSync("tar", ["-xf", tar, "-C", dir]).status !== 0) return null;
  rmSync(tar);
  const modules = path.join(path.dirname(path.resolve(repo, git(repo, ["rev-parse", "--git-common-dir"]))), "node_modules");
  if (existsSync(modules)) symlinkSync(modules, path.join(dir, "node_modules"), "dir");
  return dir;
}

/** Um módulo do projeto, da árvore `repo`; ausente ou quebrado devolve `null` e anota a causa. */
async function projectModule(repo, file, causes = []) {
  try {
    return await import(pathToFileURL(path.join(repo, file)).href);
  } catch (e) {
    causes.push(`${file}: ${String(e?.message ?? e).split("\n")[0]}`);
    return null;
  }
}

/** Os commits sem carimbo até `tip`, com a fase de cada um; `null` = não sei. */
async function unstampedCommits(repo, tip, pieces, judges, causes) {
  const guard = judges && (await projectModule(judges, pieces.stampGuard, causes));
  if (!guard) return null;
  const base = roundBase(repo, tip, null);
  const r = guard.avaliarRamo({ raiz: repo, base, shaLocal: tip });
  if (["so-prosa", "sem-commit", "carimbado"].includes(r.desfecho)) return [];
  if (r.desfecho !== "sem-carimbo") return null;
  const listed = (r.notas ?? []).flatMap((n) => /sem carimbo: ([0-9a-f]{8}(?:, [0-9a-f]{8})*)/.exec(n)?.[1].split(", ") ?? []);
  return (listed.length ? listed : [r.sha]).map((sha) => ({ sha, fase: /-(F\d{1,2})\/T\d/.exec(git(repo, ["log", "-1", "--format=%s", sha]))?.[1] ?? null }));
}

/** As migrations da árvore verde que faltam em produção, com a task de cada uma. */
async function pendingOfTree(repo, tree, joinedPaths, pieces, judges) {
  const causes = [];
  const reader = judges && (await projectModule(judges, pieces.productionHistory, causes));
  // A `main` pode ainda não ter o leitor: espera com o motivo, nunca erro de programa.
  if (typeof reader?.pendingMigrations !== "function") return { erro: ["leitor do histórico de produção ausente na main", ...causes].join(": ") };
  const gitFn = (args, cwd) => {
    const r = tentarGit(cwd, args);
    return { ok: r.status === 0, saida: r.saida, erro: r.erro };
  };
  const r = reader.pendingMigrations({ arvore: tree, gitFn });
  if (r.erro) return { erro: r.erro };
  const owner = (file) => [...joinedPaths].find(([, { paths }]) => paths.some((p) => path.posix.basename(p) === file))?.[0] ?? null;
  const main = lines(tentarGit(repo, ["ls-tree", "-r", "--name-only", "refs/remotes/origin/main"]).saida);
  return r.pending.map((m) => {
    const task = owner(m.file);
    return { ...m, task, ...(task ? {} : { onMain: main.some((p) => p.endsWith(`/${m.file}`)) }) };
  });
}

/** A marca segue valendo: nenhum desfazimento da mesma task veio depois dela. */
export const stillStands = (mark, undone, contains) => !undone.some((u) => u.task === mark.task && u.sha !== mark.sha && contains(mark.sha, u.sha));

/**
 * Junções que avançaram o ramo e caíram antes da marca (VEGA-38 T37): a sessão morreu entre o avanço e
 * a `juntada`. Repetir o `join` as completa; sem isto a task nunca entra em rodada nem em publicação.
 */
function unmarkedJunctions(repo, ciclo, head, marks) {
  const main = tentarGit(repo, ["rev-parse", "-q", "--verify", "refs/remotes/origin/main^{commit}"]);
  const marked = new Set(marks.filter((m) => m.tipo === "juntada").map((m) => m.trailers?.["Conducao-Entrega"]));
  const prefix = "Junta a ";
  return lines(git(repo, ["log", "--first-parent", "--merges", "--format=%P%x1f%s", head, ...(main.status === 0 ? [`^${main.saida}`] : [])])).flatMap((line) => {
    const [parents, subject] = line.split("\x1f");
    const sha = parents.split(" ")[1];
    const found = subject.startsWith(prefix) ? /^(F\d{1,2}) ao ciclo (\S+): (desfaz )?(T\d{1,3})$/.exec(subject.slice(prefix.length)) : null;
    if (!found || found[2] !== ciclo || marked.has(sha)) return [];
    return [{ task: found[4], fase: found[1], sha, ...(found[3] ? { desfazimento: true } : {}) }];
  });
}

/** O estado do ciclo visto da árvore da maestra. `entry` é o que só a sessão sabe. */
export async function readLoopState({ repo, ciclo, entry = {}, gh = undefined, provenCycleYes = () => [] }) {
  // A cópia que não subiu não volta como entrega: o laço a reenvia a cada volta, e diz se falhar.
  let copyFailure = null;
  if (!joining(repo, ciclo)) {
    try {
      resendJoinedCopy({ repo, ciclo, waitMs: 0 });
    } catch (e) {
      copyFailure = String(e?.message ?? e).split("\n")[0];
    }
  }
  const head = git(repo, ["rev-parse", "HEAD"]);
  const marks = lerMarcas(repo, head, ciclo);
  const plan = withMarkedDependencies(lerPlanoNoCommit(repo, head, ciclo).plano, marks);
  const joined = new Set(activeConferred(marks).keys());
  const tips = lineTips(repo, ciclo);
  const done = new Set(joined);
  const deliveries = [];
  const all = [...marks];
  // O último veredito da junção de cada task, do ramo: a `juntada` posterior apaga a recusa.
  const verdicts = new Map(marks.filter((m) => m.tipo === "devolvida" || m.tipo === "juntada").map((m) => [m.task, m]));
  const dependencyRefusals = [...verdicts.values()]
    .filter((m) => m.tipo === "devolvida" && String(m.chave).startsWith("dependencia:"))
    // Conferência nova no ramo (nem de antes da recusa, nem a da entrega recusada, que chega de carona de
    // outra task mesmo desfeita): a task entrou depois, e a recusa acabou.
    .filter((m) => !marks.some((c) => c.tipo === "conferida" && c.task === m.task && !isAncestor(repo, c.sha, m.sha) && !isAncestor(repo, c.sha, m.trailers?.["Conducao-Entrega"])))
    .map((m) => ({ mark: m, origins: m.chave.slice("dependencia:".length).split(",") }));
  const holding = new Set();
  for (const [phase, tip] of tips) {
    const own = lerMarcas(repo, tip, ciclo);
    all.push(...own);
    const conferred = activeConferred(own);
    // A linha que ainda leva a conferência recusada por dependência não entrega nada: juntá-la por
    // qualquer task levaria a mesma recusa. Solta quando refaz ou desfaz a task, ou a origem chega.
    const carried = activeConferred(own);
    const fresh = (id) => carried.has(id) && !isAncestor(repo, carried.get(id).sha, head);
    const held = dependencyRefusals.filter(
      ({ mark, origins }) => fresh(mark.task) && isAncestor(repo, carried.get(mark.task).sha, mark.trailers?.["Conducao-Entrega"]) && origins.some((o) => !joined.has(o) && !fresh(o)),
    );
    for (const { mark } of held) holding.add(mark);
    // A recusada ainda sem conserto não é feita nem se entrega de novo, mesmo com a ponta andando.
    for (const id of openRefusals(repo, own, tip).keys()) conferred.delete(id);
    // A que prende a linha não é feita: commit sem conferência nova não a solta, e a fase segue aberta.
    for (const { mark } of held) conferred.delete(mark.task);
    // A linha carrega marcas de outras fases: a que já está no ramo e saiu dele foi desfeita.
    for (const [id, mark] of conferred) if (joined.has(id) || !isAncestor(repo, mark.sha, head)) done.add(id);
    if (isAncestor(repo, tip, head) || held.length) continue;
    for (const [id, mark] of conferred) if (!isAncestor(repo, mark.sha, head)) deliveries.push({ task: id, fase: phase, sha: tip });
    for (const m of own) if (m.tipo === "desfeita" && joined.has(m.task) && !conferred.has(m.task) && !isAncestor(repo, m.sha, head)) deliveries.push({ task: m.task, fase: phase, sha: tip, desfazimento: true });
  }
  // Antes das demais: o que já está no ramo sem marca ainda não pesa na ordem do banco.
  deliveries.unshift(...unmarkedJunctions(repo, ciclo, head, marks));
  const refusals = marks
    .filter((m) => m.tipo === "devolvida")
    // A que segura uma linha segue avisada mesmo com a ponta adiante da entrega.
    .filter((m) => holding.has(m) || [...tips.values()].includes(m.trailers?.["Conducao-Entrega"]))
    .map((m) => ({ task: m.task, sha: m.trailers["Conducao-Entrega"], fase: plan.porId.get(m.task)?.fase, motivo: m.chave, portoes: (m.trailers["Conducao-Portoes"] ?? "").split(",").filter(Boolean) }));
  // As recusadas por origem que saiu do plano: ela não volta, e esperar por ela não acaba (VEGA-38 T66).
  // Lido das marcas do ramo, e não das pontas: a linha que anda não apaga a recusa.
  const orphaned = dependencyRefusals
    .filter(({ mark, origins }) => plan.porId.has(mark.task) && !joined.has(mark.task) && origins.some((o) => !plan.porId.has(o)))
    .map(({ mark }) => mark.task);
  // A publicação de uma conferência que depois se desfez não vale para a task refeita.
  const undoneMarks = all.filter((m) => m.tipo === "desfeita");
  const stands = (m) => stillStands(m, undoneMarks, (a, b) => isAncestor(repo, a, b));
  const published = new Set(all.filter((m) => m.tipo === "conferida" && ["feita", "nao-se-aplica"].includes(m.trailers?.["Conducao-Publicacao"]) && stands(m)).map((m) => m.task));
  // A recusa pode estar na linha da condutora, e a de uma task desfeita depois não vale para a refeita.
  const refusedPublication = new Set(all.filter((m) => m.tipo === "recusada" && joined.has(m.task) && stands(m)).map((m) => m.task));
  const unpublished = new Set([...joined].filter((id) => plan.porId.has(id) && publicaNaConducao(plan.porId.get(id)) && !published.has(id)));
  const onBranch = activeConferred(marks);
  const publishing = [...joined].filter((id) => plan.porId.has(id) && publicaNaConducao(plan.porId.get(id)));
  const unreleasedOnBranch = new Set(publishing.filter((id) => !["feita", "nao-se-aplica"].includes(onBranch.get(id)?.trailers?.["Conducao-Publicacao"])));
  const unverified = new Set([...unpublished].filter((id) => onBranch.get(id)?.trailers?.["Conducao-Verificacao"] !== "verde"));

  const ramo = `ciclo-${ciclo}`;
  const runs = readRuns({ repo, ramo, ...(gh ? { gh } : {}) });
  const cache = new Map();
  const detail = (run) => {
    if (!cache.has(run.id)) cache.set(run.id, readRunDetail({ repo, run, ...(gh ? { gh } : {}) }));
    return cache.get(run.id);
  };
  const green = lastGreen({ repo, head, runs, detail });
  const base = roundBase(repo, head, green);
  const junctions = roundJunctions({ repo, ciclo, head, base });
  const reasons = provingReasons({ repo, ciclo, plan, head, green, junctions, runs });
  // Desfazimento fora do verde segura toda publicação: ele mesmo tem de ser provado.
  if (!reasons.length && green && junctions.length && marks.some((m) => m.tipo === "desfeita" && !isAncestor(repo, m.sha, green))) reasons.push("desfazimento-entrou");
  // Tudo juntado e a ponta sem verde: sem rodada o laço pararia sem motivo (VEGA-38 T69).
  if (!reasons.length && !entry.mesclar && green !== head && [...plan.porId.keys()].every((id) => joined.has(id))) reasons.push("juntado-sem-verde");
  let round = nextRound({ head, runs, detail, reasons, tasks: junctions.map((j) => j.task) });
  let findings = [];
  let databaseGreen = green;
  if (round.acao === "diagnosticar") {
    const run = runs.find((r) => r.id === round.run);
    const diagnosis = diagnoseOnce(repo, ciclo, `${head}:${round.tentativa}`, () => diagnoseRed({ repo, ciclo, plan, head, base, junctions, detail: detail(run), attempt: round.tentativa }));
    findings = diagnosis.achados ?? [];
    // Vermelho só do carimbo de fase aberta: vale para soltar o banco, nunca para publicar ou mesclar.
    if (diagnosis.acao === "verde-para-banco") databaseGreen = head;
    if (diagnosis.acao === "refazer-rodada") round = { ...round, acao: "abrir-rodada", como: "refazer" };
  }
  const joinedMarks = marks.filter((m) => m.tipo === "juntada");
  // Encerrada: a marca vem depois de toda conferência da fase; a de antes de uma reabertura não conta.
  const conferredOfPhase = (phase) => all.filter((m) => m.tipo === "conferida" && plan.porId.get(m.task)?.fase === phase);
  const closedPhases = new Set(all.filter((m) => m.tipo === "encerrada" && conferredOfPhase(m.fase).every((c) => isAncestor(repo, c.sha, m.sha))).map((m) => m.fase));
  // A última junção da task: verde com a junção antiga não publica o conserto que entrou depois.
  const latestJoin = new Map(joinedMarks.map((m) => [m.task, m.sha]));
  const inGreen = new Set(green ? [...joined].filter((id) => latestJoin.has(id) && isAncestor(repo, latestJoin.get(id), green)) : []);

  const database = readDatabaseState({ repo, ciclo, plan, tip: head, green: databaseGreen, remote: true });
  const gate = databaseGate(database.plan, database.state, { done });
  const migrationTasks = [...database.plan.porId.values()].filter((t) => t.migracao).map((t) => t.id);

  const pieces = codigoDoAdaptador(repo).maestraLoop;
  const version = new Map(joinedMarks.map((m) => [m.task, m.sha]));
  const undoneOutsideGreen = green ? marks.filter((m) => m.tipo === "desfeita" && !isAncestor(repo, m.sha, green)).map((m) => m.task) : [];
  const phaseOfGone = new Map(
    [...joined]
      .filter((id) => !plan.porId.has(id))
      .map((id) => [id, lines(git(repo, ["log", "--format=%s", head])).map((s) => new RegExp(`-(F\\d{1,2})/${id}\\b`).exec(s)?.[1]).find(Boolean)]),
  );
  // O sim do ciclo que uma fase pediu e já está gravado na linha dela: as outras esperavam por ele.
  const holder = cycleYesHolder(repo, ciclo);
  const yes = holder ? provenCycleYes().at(-1) : null;
  const state = {
    closedPhases,
    // Já no ramo ou não entra na chave: o aviso dado antes da junção se repete depois dela.
    cycleYes: yes ? { holder, sha: yes.sha, joined: isAncestor(repo, yes.sha, head) } : null,
    copyFailure,
    version,
    undoneOutsideGreen,
    phaseOfGone,
    published,
    databaseGreen,
    pieces,
    ciclo,
    head,
    plan: database.plan,
    done,
    joined,
    deliveries,
    joining: joining(repo, ciclo),
    refusals,
    orphaned,
    findings,
    refusedPublication,
    unpublished,
    unverified,
    unreleased: unreleasedOnBranch,
    results: rememberResults(repo, ciclo, entry.resultados ?? [], green),
    mergeRequest: entry.mesclar ?? null,
    conductors: entry.condutoras ?? [],
    slots: entry.vagas,
    openQuestions: entry.perguntasAbertas ?? [],
    databaseHeld: (id) => gate.heldBy(id),
    databaseWaited: new Set(database.state.joined.size ? migrationTasks : []),
    round,
    green,
    inGreen,
    sent: remember(repo, ciclo, entry.feito ?? []),
  };

  // O `ok` vale para a entrega que foi ao ar: a última `pendente` da task tem de estar no commit
  // publicado. O de uma versão anterior (conserto, refeita) não conta (VEGA-38 T40).
  // Pela história do git, nunca pela ordem de leitura: a linha de outra fase ainda mostra a `pendente` velha.
  const lastPendings = (id) => {
    const shas = [...new Set(all.filter((m) => m.tipo === "conferida" && m.task === id && m.trailers?.["Conducao-Publicacao"] === "pendente" && stands(m)).map((m) => m.sha))];
    return shas.filter((a) => !shas.some((b) => a !== b && isAncestor(repo, a, b))).sort();
  };
  state.pendingOf = new Map(publishing.map((id) => [id, lastPendings(id)]));
  // A chave `conferida` já nomeia a entrega, conferida em produção; as outras valem pelo commit publicado.
  const recorded = (id, verb) => {
    const pendings = state.pendingOf.get(id);
    return [...state.results].some(([k, r]) => {
      if (!k.startsWith(`publicar:${id}:${verb}:`) || r.resultado !== "ok") return false;
      if (!pendings.length || k === confirmedKey(state, id, verb)) return true;
      return Boolean(r.commit) && pendings.every((p) => isAncestor(repo, p, r.commit));
    });
  };
  state.unrecorded = new Set(
    publishing.filter((id) => {
      const { known, unknown } = verbsFor(state, id);
      const saidDone = all.some((m) => m.tipo === "conferida" && m.task === id && m.trailers?.["Conducao-Publicacao"] === "feita" && stands(m));
      return saidDone && !unknown.length && !known.every((v) => recorded(id, v));
    }),
  );

  if ([...unpublished].some((id) => inGreen.has(id))) {
    state.tree = publishTree({ repo, ciclo, sha: green });
    const judges = judgesTree(repo, pieces);
    const causes = judges ? [] : [pieces ? "a `main` do origin não se copiou para julgar a publicação" : "o projeto não declara os juízes da publicação"];
    state.unstamped = await unstampedCommits(repo, green, pieces, judges, causes);
    if (!state.unstamped && causes.length) state.judgeFailure = causes.join("; ");
    // Ler o histórico roda o publicador da árvore com a credencial: só em commit carimbado.
    state.pending = state.unstamped?.length === 0 ? await pendingOfTree(repo, state.tree, database.state.joined, pieces, judges) : { erro: "árvore sem carimbo" };
    const broken = [];
    const extractor = judges && (await projectModule(judges, pieces.destructiveExtractor, broken));
    if (extractor) state.destructive = extractor.destructiveObjects;
    else state.pending = { erro: ["extrator do que some do banco ausente", ...broken].join(": ") };
    // Tudo o que a árvore leva: a junção no verde que ainda não se deu por publicada, e a dona de
    // migration pendente (a do fechamento e a de outra task também).
    // Não só a última junção: a primeira versão no verde vai ao ar mesmo com o conserto ainda fora dele.
    // Sem marca de junção, não se prova que está fora: entra.
    const inTree = (id) => {
      const own = joinedMarks.filter((m) => m.task === id);
      return !own.length || own.some((m) => isAncestor(repo, m.sha, green));
    };
    const carried = new Set([...joined].filter((id) => inTree(id) && !(published.has(id) && plan.porId.has(id) && publicaNaConducao(plan.porId.get(id)))));
    for (const m of Array.isArray(state.pending) ? state.pending : []) if (m.task) carried.add(m.task);
    // O SQL que não só acrescenta pede o sim pelo nome, com ou sem liberação (VEGA-38 T68).
    const erasing = new Set((Array.isArray(state.pending) ? state.pending : []).filter((m) => m.task && (classifyMigration(m.sql, state.destructive) !== "aditiva" || overwritesRows(m.sql))).map((m) => m.task));
    state.coverage = publicationsWithoutYes({ repo, ciclo, green, refs: [head, ...tips.values()], plan: database.plan, tasks: [...carried], erasing });
  }

  const ready = [...plan.porId.keys()].every((id) => joined.has(id)) && !unpublished.size && !state.unrecorded.size && (Boolean(entry.mesclar) || green === head);
  if (ready) Object.assign(state, mergeAndHighlights({ repo, ciclo, pr: entry.proposta ?? entry.mesclar?.proposta, pieces }));
  return state;
}

/** A regra da mescla e o destaque do relatório, como processos do projeto. */
function mergeAndHighlights({ repo, ciclo, pr, pieces }) {
  if (!pieces) return { highlights: "FALHA: o projeto não declara o relatório", merge: { action: "falta", missing: ["o projeto não declara a regra da mescla"] } };
  const run = (args) => spawnSync(process.execPath, args, { cwd: repo, encoding: "utf8", timeout: 180_000, maxBuffer: 16 * 1024 * 1024 });
  const report = run([pieces.report, ciclo, "--highlights"]);
  // Destaque que não se lê segura a mescla: trava mudada não entra sem ser mostrada.
  if (report.status !== 0) return { highlights: "FALHA: destaque do relatório não lido", merge: { action: "falta", missing: [`destaque do relatório não lido (saída ${report.status})`] } };
  const highlights = report.stdout.trim();
  if (!pr) return { highlights, merge: { action: "falta", missing: ["a entrada não traz o número da proposta"] } };
  const rule = run([pieces.mergeRule, String(pr), "--repo", repo, "--json"]);
  try {
    const merge = JSON.parse(lines(rule.stdout).at(-1));
    return { highlights, merge: { ...merge, pr } };
  } catch {
    return { highlights, merge: { action: "falta", missing: [`regra da mescla não respondeu (saída ${rule.status})`] } };
  }
}
