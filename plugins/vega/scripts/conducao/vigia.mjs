#!/usr/bin/env node
/**
 * vigia.mjs — vigia por estado da condução (VEGA-37 T21, D-VEGA37-5, D-VEGA37-10).
 *
 * A condutora grava **sinal de vida** (`vida`) no log do ciclo com o estado em
 * que está; a vigia lê o log e decide se o ciclo está vivo, em queda, esperando
 * o operador ou desconhecido. Neutro de projeto: os números vêm de `botoes.mjs`
 * e a pasta do log, da declaração do adaptador.
 *
 * Estados da vigia (o que a condutora declara no `vida`):
 *   - `operaria` — operária em curso;
 *   - `ci`       — CI em curso;
 *   - `livre`    — condutora trabalhando sem nada aberto;
 *   - `pergunta` — pergunta aberta ao operador: sem prazo, nunca queda.
 *
 * Decisão (`decidir`):
 *   - `desconhecido` — o ciclo não tem nenhum `vida` (o motor de `main` não os
 *     grava até a mescla): nunca queda, e cada checagem deixa uma linha no log
 *     da vigia (`registrarChecagem`);
 *   - `esperando-operador` — último `vida` em `pergunta`, ou um `perguntar` (ou `pergunta`)
 *     depois do último `vida`. Avisa uma vez por pergunta (hotfix
 *     vigia-de-fora-avisa-pergunta, D65a do LABS-23): a identidade é a
 *     identidade (motivo, fase, task, tentativa) do último evento `pergunta`
 *     registrado na espera, senão a
 *     chave do evento que abriu a espera; a mesma pergunta lembra depois de
 *     `lembretePerguntaMin`, e cada lembrete seguinte espera o anterior vezes
 *     `dobraDoAviso`, até `tetoAvisosPorPergunta` avisos. Teto próprio e por ciclo (`tetoAvisosPerguntaPorDia`),
 *     fora do teto das quedas: queda que gastou o dia não cala a pergunta;
 *   - `vivo` — dentro do prazo do estado;
 *   - `queda` — o prazo do estado venceu sem `vida` novo. O primeiro aviso sai
 *     no vencimento; cada aviso seguinte da mesma queda espera o intervalo
 *     anterior vezes `dobraDoAviso`; e nenhum sai se o dia `America/Sao_Paulo`
 *     já tem `tetoAvisosPorDia` avisos (timestamps do log seguem UTC).
 *
 * Eventos que este módulo grava: `vida`, `queda` e `aviso-da-vigia` (o de
 * pergunta leva `estado: pergunta`, que queda nenhuma tem). O nome
 * `aviso` sozinho já é o do aviso da filha no log (T3 o usa como fim da
 * operária em curso), e a vigia não o conta.
 *
 * O sinal de vida guarda o id do despertador armado (`despertador`), para o
 * seguinte cancelar o anterior (`despertadorAnterior`, T25).
 *
 * CLI (uma linha JSON no stdout):
 *   vigia.mjs vida   --repo R --ciclo C --estado E --intervalo MIN [--despertador ID] [--fase F] [--agora ISO]
 *   vigia.mjs checar --repo R --ciclo C [--agora ISO] [--avisar]
 */
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BOTOES } from "./botoes.mjs";
import * as logEventos from "./log-eventos.mjs";

export const ESTADOS = Object.freeze(["operaria", "ci", "livre", "pergunta"]);
export const ACAO_VIDA = "vida";
export const ACAO_QUEDA = "queda";
export const ACAO_AVISO = "aviso-da-vigia";
export const ACAO_CHECAGEM = "checagem";
/** Ação do log que abre pergunta ao operador (intenção do `proximo`). */
const ABRE_PERGUNTA = new Set(["perguntar"]);
/** Evento do registro de perguntas (`pergunta.mjs`, `EVENTO`): traz a `decisao` opaca. */
const EVENTO_PERGUNTA = "pergunta";
export const FUSO_DO_DIA = "America/Sao_Paulo";

/** Prazo (min) do estado; `null` para `pergunta` (esperar o operador não é queda). */
export function prazoDoEstado(estado, botoes = BOTOES) {
  if (!ESTADOS.includes(estado)) throw new Error(`estado da vigia desconhecido: ${estado}`);
  return {
    operaria: botoes.prazoOperariaEmCursoMin,
    ci: botoes.prazoCiEmCursoMin,
    livre: botoes.prazoCondutoraLivreMin,
    pergunta: null,
  }[estado];
}

/** Janela (min) em que o próximo sinal de vida deve sair: [0,5 · prazo, 0,8 · prazo]. */
export function janelaDoSinal(estado, botoes = BOTOES) {
  const prazo = prazoDoEstado(estado, botoes);
  if (prazo === null) return null;
  return { de: prazo * botoes.fracaoSinalDeVidaMin, ate: prazo * botoes.fracaoSinalDeVidaMax, prazoMin: prazo };
}

/** Dia `America/Sao_Paulo` (`AAAA-MM-DD`) de um instante UTC. */
export function diaBrt(instante) {
  const d = new Date(instante);
  if (Number.isNaN(d.getTime())) throw new Error(`instante ilegível: ${instante}`);
  return new Intl.DateTimeFormat("en-CA", { timeZone: FUSO_DO_DIA, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

const ms = (iso) => Date.parse(iso);

/**
 * Saída do evento `vida`, pronta para `logEventos.registrar`. `intervaloMin` é
 * o atraso do despertador armado: fora da janela do estado, recusa. Em
 * `pergunta` não há janela, e o intervalo é livre.
 */
export function sinalDeVida({ ciclo, estado, intervaloMin, despertador, fase, sessao, agora }, botoes = BOTOES) {
  const prazoMin = prazoDoEstado(estado, botoes);
  if (typeof intervaloMin !== "number" || !Number.isFinite(intervaloMin) || intervaloMin <= 0) throw new Error("sinal de vida exige --intervalo em minutos (> 0)");
  const janela = janelaDoSinal(estado, botoes);
  if (janela && (intervaloMin < janela.de || intervaloMin > janela.ate))
    throw new Error(`intervalo ${intervaloMin} min fora da janela do estado ${estado}: entre ${janela.de} e ${janela.ate} min (prazo ${prazoMin})`);
  const instante = new Date(agora ?? Date.now()).toISOString();
  return {
    acao: ACAO_VIDA,
    ciclo,
    ...(fase ? { fase } : {}),
    ...(sessao ? { sessao } : {}),
    estado,
    intervaloMin,
    ...(prazoMin !== null ? { prazoMin } : {}),
    ...(despertador ? { despertador } : {}),
    instante,
  };
}

const eventos = (linhas) => linhas.filter((l) => l?.linha === "evento" && typeof l.quando === "string" && !Number.isNaN(ms(l.quando)));

/**
 * Estado da vigia que cada ação de intenção do `proximo` implica (D-VEGA34-4): `perguntar` (e a
 * `pergunta` registrada) ⇒ pergunta; `abrir`, `esperar` ⇒ operária; o resto ⇒ livre.
 */
export const ESTADO_DA_ACAO = Object.freeze({ perguntar: "pergunta", pergunta: "pergunta", abrir: "operaria", esperar: "operaria" });
export const estadoDaAcao = (acao) => ESTADO_DA_ACAO[acao] ?? "livre";

/** Último `vida` gravado de fato no log (linha inteira), ou `null`. */
export function vidaExplicita(linhas) {
  const vidas = eventos(linhas).filter((l) => l.acao === ACAO_VIDA && ESTADOS.includes(l.atributos?.estado));
  return vidas.reduce((a, b) => (a === null || ms(b.quando) >= ms(a.quando) ? b : a), null);
}

/**
 * Último sinal de vida: o `vida` explícito, ou a intenção mais nova do log (procedência `intencao`)
 * quando é mais nova que ele, com o estado tirado da ação (D-VEGA34-4). Linha implícita é a própria
 * intenção, com `atributos.estado` acrescentado e sem `despertador`.
 */
export function ultimaVida(linhas) {
  const explicita = vidaExplicita(linhas);
  const intencao = eventos(linhas)
    .filter((l) => l.procedencia === "intencao" && typeof l.acao === "string")
    .reduce((a, b) => (a === null || ms(b.quando) >= ms(a.quando) ? b : a), null);
  if (!intencao || (explicita && ms(intencao.quando) <= ms(explicita.quando))) return explicita;
  return { ...intencao, atributos: { ...(intencao.atributos ?? {}), estado: estadoDaAcao(intencao.acao) }, implicita: true };
}

/** Encerra a vigia de uma sessão: a condutora arquivada não vira queda. */
export const ACAO_FIM = "vigia-fim";

const sessaoDe = (l) => l.objetos?.find((o) => o.tipo === "sessao")?.id ?? null;

/**
 * A sessão vigiada em silêncio há mais tempo (VEGA-38 T35): a maestra e cada condutora viva gravam o
 * próprio `vida`, e o sinal de uma não cobre o da outra. `null` sem nenhuma vencida.
 */
export function sessaoMuda(linhas, agora, botoes = BOTOES) {
  const last = new Map();
  for (const l of eventos(linhas)) {
    const sessao = sessaoDe(l);
    if (!sessao) continue;
    if (l.acao === ACAO_FIM) last.delete(sessao);
    else if (l.acao === ACAO_VIDA && ESTADOS.includes(l.atributos?.estado)) last.set(sessao, l);
  }
  const t = ms(agora);
  const overdue = [...last.values()].filter((l) => l.atributos.estado !== "pergunta" && (t - ms(l.quando)) / 60_000 > prazoDoEstado(l.atributos.estado, botoes));
  return overdue.sort((a, b) => ms(a.quando) - ms(b.quando))[0] ?? null;
}

/** Id do despertador do último sinal de vida — o que o próximo cancela (T25). */
export function despertadorAnterior(linhas) {
  return vidaExplicita(linhas)?.atributos?.despertador ?? null;
}

const ehAvisoDePergunta = (l) => l.acao === ACAO_AVISO && l.atributos?.estado === "pergunta";

/** Avisos de queda da vigia no dia `America/Sao_Paulo` de `agora`, somados todos os logs passados. */
export function avisosNoDia(linhas, agora) {
  const dia = diaBrt(agora);
  return eventos(linhas).filter((l) => l.acao === ACAO_AVISO && !ehAvisoDePergunta(l) && diaBrt(l.quando) === dia).length;
}

/** Avisos da vigia (queda e pergunta) no dia `America/Sao_Paulo` de `agora`, somados todos os ciclos: o teto do operador. */
export function avisosDoOperadorNoDia(linhas, agora) {
  const dia = diaBrt(agora);
  return eventos(linhas).filter((l) => l.acao === ACAO_AVISO && diaBrt(l.quando) === dia).length;
}

/** Avisos de pergunta aberta no dia `America/Sao_Paulo` de `agora` — o teto próprio deles. */
export function avisosDePerguntaNoDia(linhas, agora) {
  const dia = diaBrt(agora);
  return eventos(linhas).filter((l) => ehAvisoDePergunta(l) && diaBrt(l.quando) === dia).length;
}

/** Id opaco de decisão que o registro de perguntas grava (`d-<hex>`): marca o evento como pergunta registrada. */
const PADRAO_DECISAO = /^d-[0-9a-f]{8,64}$/;

/**
 * Identidade da pergunta registrada: motivo, motivos juntados, número, fase, task, tentativa e o
 * `textoSha256` (o hash das opções que o registro grava; o texto em si nunca está no log). Não é a
 * `decisao`: o id dela leva o nonce, que segue o HEAD, e a mesma parada reemitida depois de um
 * commit ganha outro id — medido nos logs do servidor em 28/11/2026, 68 de 69 reemissões trocaram
 * a `decisao` e mantiveram o `textoSha256`. O hash do texto separa duas perguntas diferentes da
 * mesma tentativa (`pergunta-da-filha`). Revisão do hotfix vigia-de-fora-avisa-pergunta.
 */
function identidadeDaPergunta(l) {
  const objeto = (tipo) => (l.objetos ?? []).find((o) => o?.tipo === tipo)?.id ?? null;
  const a = l.atributos ?? {};
  const chave = [a.motivo ?? null, a.motivos ?? null, a.numero ?? null, objeto("fase"), objeto("task"), objeto("tentativa"), a.textoSha256 ?? null];
  return `p-${createHash("sha256").update(JSON.stringify(chave)).digest("hex").slice(0, 16)}`;
}

/**
 * A pergunta aberta: a espera começa depois do último `vida` que não é `pergunta` (pela ordem do
 * log; no empate de instante, vale a posição), ou no início do log. Dentro dela, a pergunta
 * corrente é a identidade do último evento `pergunta` registrado; sem registro, a chave do primeiro
 * evento que abriu a espera (`vida` em `pergunta` ou `perguntar`). Os avisos que contam são os da
 * mesma identidade no log inteiro — um `vida` trabalhando no meio não faz a pergunta avisar de novo
 * — e, para o primeiro registro da espera, os que saíram antes dele pela chave de reserva.
 */
export function perguntaAberta(linhas) {
  const evs = eventos(linhas)
    .map((l, i) => [l, i])
    .sort((a, b) => ms(a[0].quando) - ms(b[0].quando) || a[1] - b[1])
    .map(([l]) => l);
  let inicio = -1;
  evs.forEach((l, i) => {
    if (l.acao === ACAO_VIDA && ESTADOS.includes(l.atributos?.estado) && l.atributos.estado !== "pergunta") inicio = i;
  });
  const espera = evs.slice(inicio + 1);
  const todosAvisos = evs.filter(ehAvisoDePergunta);
  const registradas = espera.filter((l) => l.acao === EVENTO_PERGUNTA && PADRAO_DECISAO.test(l.atributos?.decisao ?? ""));
  if (registradas.length) {
    const ultima = registradas[registradas.length - 1];
    const ref = identidadeDaPergunta(ultima);
    const primeira = registradas.find((l) => identidadeDaPergunta(l) === ref);
    const daReserva = registradas[0] === primeira ? espera.filter((l) => ehAvisoDePergunta(l) && !String(l.atributos?.ref).startsWith("p-") && ms(l.quando) <= ms(primeira.quando)) : [];
    const avisos = [...daReserva, ...todosAvisos.filter((l) => l.atributos?.ref === ref)].sort((a, b) => ms(a.quando) - ms(b.quando));
    return { ref, desde: (daReserva[0] ?? primeira).quando, linha: ultima, avisos };
  }
  const abriu = espera.find((l) => ABRE_PERGUNTA.has(l.acao) || (l.acao === ACAO_VIDA && l.atributos?.estado === "pergunta"));
  if (!abriu) return null;
  return { ref: abriu.chave, desde: abriu.quando, linha: abriu, avisos: todosAvisos.filter((l) => l.atributos?.ref === abriu.chave) };
}

/**
 * Decide o estado do ciclo a partir das linhas do log dele. `todasAsLinhas`
 * (padrão: as do ciclo) é onde o teto do dia conta — a vigia de fora passa as
 * de todos os ciclos, porque o teto é do operador, não do ciclo.
 */
export function decidir({ linhas, agora, todasAsLinhas = linhas, respondidas = null }, botoes = BOTOES) {
  const t = ms(agora);
  if (Number.isNaN(t)) throw new Error(`agora ilegível: ${agora}`);
  const newest = ultimaVida(linhas);
  // Sem pergunta em aberto, a sessão muda vale mais que o sinal novo de outra.
  const vida = newest && newest.atributos.estado !== "pergunta" ? (sessaoMuda(linhas, agora, botoes) ?? newest) : newest;
  if (!vida) {
    // Pergunta registrada sem nenhum sinal de vida: avisa pelas regras de carência e teto (D-VEGA34-5).
    const p = perguntaAberta(linhas);
    if (p && !perguntaRespondida(linhas, respondidas)) return decidirPergunta({ base: { estado: "pergunta", vida: null, vidaEm: null, despertador: null }, linhas, t, agora, todasAsLinhas }, botoes);
    return { situacao: "desconhecido", avisar: false, motivo: "sem-sinal-de-vida" };
  }
  const estado = vida.atributos.estado;
  const desde = ms(vida.quando);
  const base = { estado, vida: vida.chave, vidaEm: vida.quando, despertador: vida.atributos.despertador ?? null };
  const depois = eventos(linhas).filter((l) => ms(l.quando) > desde);
  if (estado === "pergunta" || depois.some((l) => ABRE_PERGUNTA.has(l.acao) || l.acao === EVENTO_PERGUNTA)) {
    // A resposta gravada no registro fecha a espera, qualquer que seja o estado do último `vida`.
    const fechada = perguntaRespondida(linhas, respondidas);
    if (!fechada) return decidirPergunta({ base, linhas, t, agora, todasAsLinhas }, botoes);
    // Sem prazo próprio (`pergunta`), não há queda a medir; nos outros estados a queda segue pelo prazo do `vida`.
    if (estado === "pergunta") return { ...base, situacao: "vivo", avisar: false, motivo: "pergunta-respondida", pergunta: fechada.ref, respondida: true };
  }

  const prazoMin = prazoDoEstado(estado, botoes);
  const silencioMin = (t - desde) / 60_000;
  if (silencioMin <= prazoMin) return { ...base, situacao: "vivo", avisar: false, prazoMin, silencioMin, venceEm: new Date(desde + prazoMin * 60_000).toISOString() };

  // Queda: avisos desta queda são os `aviso-da-vigia` que citam este `vida`.
  const avisos = depois.filter((l) => l.acao === ACAO_AVISO && l.atributos?.ref === vida.chave).sort((a, b) => ms(a.quando) - ms(b.quando));
  const vezes = avisos.length;
  const intervaloMin = prazoMin * botoes.dobraDoAviso ** vezes;
  const desdeUltimo = vezes ? ms(avisos[vezes - 1].quando) : desde;
  const proximoEm = new Date(desdeUltimo + intervaloMin * 60_000).toISOString();
  const queda = { ...base, situacao: "queda", prazoMin, silencioMin, vezes, intervaloMin, proximoAvisoEm: proximoEm };
  if (t < ms(proximoEm)) return { ...queda, avisar: false, motivo: "dobra-do-aviso" };
  const noDia = avisosNoDia(todasAsLinhas, agora);
  if (noDia >= botoes.tetoAvisosPorDia) return { ...queda, avisar: false, motivo: "teto-do-dia", avisosNoDia: noDia, teto: botoes.tetoAvisosPorDia };
  const doOperador = avisosDoOperadorNoDia(todasAsLinhas, agora);
  if (doOperador >= botoes.tetoAvisosPorOperadorPorDia) return { ...queda, avisar: false, motivo: "teto-do-operador", avisosNoDia: doOperador, teto: botoes.tetoAvisosPorOperadorPorDia };
  return { ...queda, avisar: true, avisosNoDia: noDia, teto: botoes.tetoAvisosPorDia };
}

/**
 * A pergunta aberta cuja resposta já está gravada no registro: `respondidas` é o conjunto de ids de
 * decisão (`d-<hex>`) com resposta, lido pelo chamador (a vigia de fora lê o registro). Compara o id
 * de qualquer pergunta registrada da espera atual, não só o da última: a reemissão com nonce novo
 * troca o id e a resposta gravada na primeira continua valendo (a identidade é a mesma).
 */
export function perguntaRespondida(linhas, respondidas) {
  if (!respondidas || respondidas.size === 0) return null;
  const p = perguntaAberta(linhas);
  if (!p) return null;
  const ids = eventos(linhas)
    .filter((l) => l.acao === EVENTO_PERGUNTA && PADRAO_DECISAO.test(l.atributos?.decisao ?? "") && identidadeDaPergunta(l) === p.ref)
    .map((l) => l.atributos.decisao);
  return ids.some((d) => respondidas.has(d)) ? p : null;
}

/** Pergunta aberta: o primeiro aviso na hora, o lembrete depois de `lembretePerguntaMin`, dobrando. */
function decidirPergunta({ base, linhas, t, agora, todasAsLinhas = linhas }, botoes) {
  const p = perguntaAberta(linhas);
  const espera = { ...base, situacao: "esperando-operador" };
  if (!p) return { ...espera, avisar: false, motivo: "pergunta-aberta" };
  const vezes = p.avisos.length;
  const silencioMin = Math.max(0, (t - ms(p.desde)) / 60_000);
  const pergunta = { ...espera, pergunta: p.ref, perguntaEm: p.desde, perguntaLinha: p.linha, silencioMin, vezes };
  // Carência: o primeiro aviso só soa se a pergunta seguir aberta depois dela (medida em `botoes.mjs`).
  if (!vezes && silencioMin < botoes.carenciaPerguntaMin) {
    const avisarEm = new Date(ms(p.desde) + botoes.carenciaPerguntaMin * 60_000).toISOString();
    return { ...pergunta, avisar: false, motivo: "carencia-da-pergunta", carenciaMin: botoes.carenciaPerguntaMin, proximoAvisoEm: avisarEm };
  }
  if (vezes >= botoes.tetoAvisosPorPergunta) return { ...pergunta, avisar: false, motivo: "pergunta-ja-lembrada", teto: botoes.tetoAvisosPorPergunta };
  if (vezes) {
    const intervaloMin = botoes.lembretePerguntaMin * botoes.dobraDoAviso ** (vezes - 1);
    const proximoEm = new Date(ms(p.avisos[vezes - 1].quando) + intervaloMin * 60_000).toISOString();
    if (t < ms(proximoEm)) return { ...pergunta, avisar: false, motivo: "pergunta-avisada", intervaloMin, proximoAvisoEm: proximoEm };
  }
  // Teto por ciclo: pergunta em laço num ciclo não cala a de outro.
  const noDia = avisosDePerguntaNoDia(linhas, agora);
  if (noDia >= botoes.tetoAvisosPerguntaPorDia) return { ...pergunta, avisar: false, motivo: "teto-da-pergunta", avisosNoDia: noDia, teto: botoes.tetoAvisosPerguntaPorDia };
  const doOperador = avisosDoOperadorNoDia(todasAsLinhas, agora);
  if (doOperador >= botoes.tetoAvisosPorOperadorPorDia) return { ...pergunta, avisar: false, motivo: "teto-do-operador", avisosNoDia: doOperador, teto: botoes.tetoAvisosPorOperadorPorDia };
  return { ...pergunta, avisar: true, motivo: "pergunta-aberta", avisosNoDia: noDia, teto: botoes.tetoAvisosPerguntaPorDia, prioridade: prioridadeDaPergunta(p, vezes, botoes) };
}

/**
 * Prioridade do aviso pela espécie: o lembrete (pergunta já avisada) desce; a pergunta registrada sem
 * task para a fase inteira e soa acima da que para uma task. Sem registro (`perguntar` ou `vida`), vale a da task.
 */
export function prioridadeDaPergunta(p, vezes, botoes = BOTOES) {
  if (vezes > 0) return botoes.prioridadeLembrete;
  const registrada = p.linha?.acao === EVENTO_PERGUNTA;
  const temTask = (p.linha?.objetos ?? []).some((o) => o?.tipo === "task");
  return registrada && !temTask ? botoes.prioridadePerguntaDaFase : botoes.prioridadePerguntaDaTask;
}

/**
 * Agrupa as perguntas que vão avisar na mesma passada: a abertura de cada uma cai dentro de
 * `janelaAgrupamentoPerguntaMin` da primeira do grupo. Recebe `[{ ciclo, perguntaEm }]` e devolve
 * grupos de ciclos, o primeiro de cada grupo a mais antiga. Só ciclo e instante: nenhum texto passa.
 */
export function agruparPerguntas(candidatas, botoes = BOTOES) {
  const ordem = [...candidatas].sort((a, b) => ms(a.perguntaEm) - ms(b.perguntaEm) || (a.ciclo < b.ciclo ? -1 : 1));
  const grupos = [];
  for (const c of ordem) {
    const g = grupos[grupos.length - 1];
    if (g && ms(c.perguntaEm) - ms(g[0].perguntaEm) <= botoes.janelaAgrupamentoPerguntaMin * 60_000) g.push(c);
    else grupos.push([c]);
  }
  return grupos.map((g) => g.map((c) => c.ciclo));
}

/** Saídas de log de uma decisão: as da queda, ou o `aviso-da-vigia` da pergunta quando `avisar`. */
export function eventosDaDecisao(ciclo, d, agora) {
  if (d.situacao === "esperando-operador") {
    if (!d.avisar || !d.pergunta) return [];
    return [{ acao: ACAO_AVISO, ciclo, estado: "pergunta", ref: d.pergunta, vezes: d.vezes + 1, dia: diaBrt(agora) }];
  }
  return eventosDaQueda(ciclo, d, agora);
}

/** Saídas de log (`queda` e, se `avisar`, `aviso-da-vigia`) para uma decisão de queda. */
export function eventosDaQueda(ciclo, d, agora) {
  if (d.situacao !== "queda") return [];
  const saidas = [{ acao: ACAO_QUEDA, ciclo, estado: d.estado, prazoMin: d.prazoMin, ref: d.vida }];
  if (d.avisar)
    saidas.push({ acao: ACAO_AVISO, ciclo, estado: d.estado, ref: d.vida, vezes: d.vezes + 1, intervaloMin: d.intervaloMin, dia: diaBrt(agora) });
  return saidas;
}

/** Pasta do log da vigia: `vigia/` dentro da pasta do log do projeto. */
export function pastaDaVigia(pastaDoLog) {
  return path.join(pastaDoLog, "vigia");
}

/**
 * Uma linha por checagem no log da vigia (separado do log do ciclo, que só
 * guarda fatos da condução). O `instante` faz cada checagem ser linha nova.
 */
export function registrarChecagem({ ciclo, decisao, agora, pastaDoLog }) {
  const saida = { acao: ACAO_CHECAGEM, ciclo, estado: decisao.situacao, motivo: decisao.motivo ?? decisao.situacao, instante: new Date(agora).toISOString() };
  return logEventos.registrar(saida, { procedencia: "observado", quando: agora, pasta: pastaDaVigia(pastaDoLog) });
}

/**
 * Checagem de um ciclo: decide, grava `queda`/`aviso-da-vigia` no log do
 * ciclo (o `aviso-da-vigia` só com `avisar`, que é quem manda o aviso de
 * fato — T22) e uma linha de checagem no log da vigia.
 */
export function checar({ ciclo, agora, pastaDoLog, avisar = false, todasAsLinhas, respondidas = null }, botoes = BOTOES) {
  const linhas = logEventos.lerLog(logEventos.arquivoDoLog(ciclo, pastaDoLog));
  const d = decidir({ linhas, agora, todasAsLinhas: todasAsLinhas ?? linhas, respondidas }, botoes);
  const decisao = avisar ? d : { ...d, avisar: false, ...(d.avisar ? { motivo: "sem-avisar" } : {}) };
  for (const s of eventosDaDecisao(ciclo, decisao, agora)) logEventos.registrar(s, { procedencia: "observado", quando: agora, pasta: pastaDoLog });
  registrarChecagem({ ciclo, decisao, agora, pastaDoLog });
  const { perguntaLinha: _linha, ...semLinha } = decisao;
  return { acao: "vigia", ciclo, ...semLinha };
}

// ── CLI ─────────────────────────────────────────────────────────────────────

function flag(args, nome) {
  const i = args.indexOf(nome);
  return i >= 0 ? args[i + 1] : undefined;
}

async function main(argv) {
  const [verbo, ...resto] = argv;
  const repo = flag(resto, "--repo") ?? process.cwd();
  const ciclo = flag(resto, "--ciclo");
  if (!ciclo) throw new Error("uso: vigia.mjs <vida|checar> --ciclo C [--repo R]");
  const agora = flag(resto, "--agora") ?? new Date().toISOString();
  const { lerAdaptador } = await import("./adaptador.mjs");
  const { pastaDoLog } = lerAdaptador(repo);
  if (verbo === "vida") {
    const saida = sinalDeVida({
      ciclo,
      estado: flag(resto, "--estado"),
      intervaloMin: Number(flag(resto, "--intervalo")),
      despertador: flag(resto, "--despertador"),
      fase: flag(resto, "--fase"),
      sessao: flag(resto, "--sessao"),
      agora,
    });
    const r = logEventos.registrar(saida, { procedencia: "observado", quando: agora, pasta: pastaDoLog });
    return { ...saida, chave: r.chave, novo: r.novo };
  }
  if (verbo === "checar") return checar({ ciclo, agora, pastaDoLog, avisar: resto.includes("--avisar") });
  throw new Error(`verbo desconhecido: ${verbo}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (r) => process.stdout.write(`${JSON.stringify(r)}\n`),
    (e) => {
      process.stdout.write(`${JSON.stringify({ acao: "erro", motivo: e.message })}\n`);
      process.exit(1);
    },
  );
}
