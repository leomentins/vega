/**
 * calibracao.mjs — o esforço de partida de cada classe se move pela medição, e a troca de modelo
 * sobe ao operador (VEGA-40 T16; D-VEGA40-8, AC-VEGA40-6).
 *
 * SEM ESTADO PRÓPRIO. A calibração é lida das linhas por despacho (T12/T13) e do desfecho por task
 * (`desfechoDoLog`, T14): quem chama dá as duas coisas, e o resultado sai delas, sempre igual.
 *
 * A REGRA (D-VEGA40-8), por classe × host, sobre o modelo atual da classe:
 *   - parte da semente (o esforço do tipo de trabalho da classe, na escada do host);
 *   - três tasks seguidas fechadas de primeira descem um degrau, e a sequência zera;
 *   - uma task que falhou na primeira tentativa sobe um degrau, e a sequência zera;
 *   - no topo da escada do host, a falha seguinte na primeira devolve a PERGUNTA da troca de modelo,
 *     com o número e as coordenadas, para a maestra abrir por `pergunta/comando.mjs abrir`;
 *   - trocar o modelo da classe re-semeia e zera: só a corrida final de despachos com o mesmo modelo
 *     conta, e uma classe que voltou a um modelo antigo começa de novo, não retoma.
 *
 * "FALHA NA PRIMEIRA" é a task que abriu duas ou mais tentativas (fechada depois ou ainda aberta);
 * "fechou de primeira" é a task conferida com uma tentativa. Task aberta com uma tentativa só não
 * conta: ainda não é desfecho.
 *
 * O corpo não importa nada do projeto: a escada vem de quem chama (o `escadaDoHost` do adaptador).
 */
import { desfechoDoLog, juntarLinhas, ligacaoPorNonce } from "./custo-por-entrega.mjs";
import { NIVEIS } from "./regra.mjs";

/** Quantas tasks seguidas fechadas de primeira descem um degrau. */
export const SEGUIDAS_PARA_DESCER = 3;

/** As coordenadas da pergunta da troca de modelo (reversível no git: o plano ou o adaptador mudam). */
export const COORDENADAS_DA_PERGUNTA = Object.freeze({
  estrago: "desfaz_no_git/ramo_do_ciclo",
  etapa: "execucao/task",
  quem_decide: "engenharia/operador_da_sessao",
  o_que_toca: "harness",
});

/** O índice de partida na escada: o nível da semente, senão o primeiro acima dele, senão o topo. */
function indiceDaSemente(escada, semente) {
  const exato = escada.indexOf(semente);
  if (exato >= 0) return exato;
  const alvo = NIVEIS.indexOf(semente);
  const acima = escada.findIndex((x) => NIVEIS.indexOf(x) >= alvo);
  return acima >= 0 ? acima : escada.length - 1;
}

/**
 * A calibração de UMA classe × host × modelo, pura.
 * @param {object} p
 * @param {boolean[]} p.desfechos em ordem de tempo: `true` = fechou de primeira, `false` = falhou na primeira
 * @param {string[]} p.escada a escada de esforço que o host oferece àquele modelo, do menor ao maior
 * @param {string} p.semente o esforço de partida do tipo de trabalho da classe
 * @returns {{ esforco: string|null, indice: number, seguidas: number, pergunta: boolean, topo: boolean }}
 */
export function calibrar({ desfechos = [], escada = [], semente } = {}) {
  if (!Array.isArray(escada) || escada.length === 0) return { esforco: null, indice: -1, seguidas: 0, pergunta: false, topo: false };
  // Semente fora dos níveis daria o índice 0 (o menor esforço) calado.
  if (!NIVEIS.includes(semente)) throw new Error(`calibrar: semente ${JSON.stringify(semente)} fora dos níveis (${NIVEIS.join(", ")})`);
  const topo = escada.length - 1;
  let indice = indiceDaSemente(escada, semente);
  let seguidas = 0;
  let pergunta = false;
  for (const deuCerto of desfechos) {
    if (deuCerto) {
      seguidas += 1;
      if (seguidas >= SEGUIDAS_PARA_DESCER) {
        indice = Math.max(0, indice - 1);
        seguidas = 0;
        // Descer do topo fecha a pergunta: a classe já não está no teto. Um fechamento só não a apaga.
        if (indice < topo) pergunta = false;
      }
    } else {
      seguidas = 0;
      if (indice >= topo) pergunta = true;
      else indice += 1;
    }
  }
  return { esforco: escada[indice], indice, seguidas, pergunta, topo: indice >= topo };
}

// ── o instantâneo que a regra síncrona lê (VEGA-40 T22, D-VEGA40-14) ──────────────────

/** Versão do formato do instantâneo; outra versão vale como ausente. */
export const VERSAO_DO_INSTANTANEO = 1;

/**
 * O intervalo mais longo, em ms, entre duas linhas consecutivas por hora de criação — a medida de
 * "velho" do instantâneo. Menos de duas horas legíveis ⇒ `null` (sem intervalo medido, sem validade).
 */
export function intervaloMaisLongoMs(linhas) {
  const horas = (linhas ?? [])
    .map((l) => Date.parse(l?.criado_em ?? l?.created_at ?? ""))
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  let maior = null;
  for (let i = 1; i < horas.length; i++) maior = Math.max(maior ?? 0, horas[i] - horas[i - 1]);
  return maior;
}

/**
 * O instantâneo local: as entregas medidas e a validade, gravado por quem lê o banco e os logs
 * (o adaptador do projeto, a cada entrega) para a regra, que é síncrona, só ler um arquivo.
 * @param {{ linhas: object[], logsPorCiclo: Record<string, object[]>, agora?: Date }} p
 */
export function montarInstantaneo({ linhas = [], logsPorCiclo = {}, agora = new Date() } = {}) {
  const desfechos = Object.fromEntries(Object.entries(logsPorCiclo).map(([c, l]) => [c, desfechoDoLog(l)]));
  return {
    versao: VERSAO_DO_INSTANTANEO,
    gerado_em: agora.toISOString(),
    validade_ms: intervaloMaisLongoMs(linhas),
    despachos: linhas.length,
    entregas: entregasMedidas(linhas, desfechos, { logsPorCiclo }),
  };
}

/**
 * O que o `adaptador.calibracao` devolve à regra, a partir do instantâneo lido: instantâneo ausente,
 * de outra versão, sem validade medida ou mais velho que ela ⇒ a semente, com o motivo dito
 * (nunca calado). `instantaneo: null` é o arquivo ausente.
 * @returns {{ esforco: string|null, motivo: string, pergunta?: object }}
 */
export function calibracaoDoInstantaneo({ instantaneo, agora = new Date(), classe, tier, modelo, host, escada = [], semente }) {
  const daSemente = (porque) => {
    const c = calibracaoDaClasse({ entregas: [], classe, host, modelo, escada, semente });
    return { esforco: c.esforco, motivo: `classe ${classe}: ${porque}; vale a semente ${semente} (D-VEGA40-14)` };
  };
  if (!instantaneo || typeof instantaneo !== "object") return daSemente("instantâneo da calibração ausente (o adaptador do projeto o grava a cada entrega)");
  if (instantaneo.versao !== VERSAO_DO_INSTANTANEO) return daSemente(`instantâneo da calibração de versão ${JSON.stringify(instantaneo.versao)}, não ${VERSAO_DO_INSTANTANEO}`);
  const geradoEm = Date.parse(instantaneo.gerado_em ?? "");
  if (!Number.isFinite(geradoEm)) return daSemente("instantâneo da calibração sem hora legível");
  const validade = instantaneo.validade_ms;
  if (!Number.isFinite(validade)) return daSemente("instantâneo da calibração sem intervalo medido entre despachos (menos de dois)");
  const idade = agora.getTime() - geradoEm;
  if (idade > validade) return daSemente(`instantâneo da calibração velho: ${Math.round(idade / 60000)} min, limite ${Math.round(validade / 60000)} min (o intervalo mais longo entre despachos medidos)`);
  if (!Array.isArray(instantaneo.entregas)) return daSemente("instantâneo da calibração sem lista de entregas legível");
  const c = calibracaoDaClasse({ entregas: instantaneo.entregas, classe, host, modelo, escada, semente });
  return c.pergunta ? { esforco: c.esforco, motivo: c.motivo, pergunta: c.pergunta } : { esforco: c.esforco, motivo: c.motivo };
}

/** `harness/C5` → `C5`; coordenada só com o gênero não tem classe (a regra pergunta pela espécie). */
function classeDaCoordenada(oQueToca) {
  if (typeof oQueToca !== "string" || !oQueToca) return null;
  const partes = oQueToca.split("/");
  return partes.length >= 2 ? partes[partes.length - 1] || null : null;
}

/**
 * As tasks que abriram com regra própria (`regraDaTask` do adaptador): o `abrir` as grava no log em
 * `foraDaCalibracao` (`T15+T16`). O par delas não veio da classe, então o desfecho não mede a classe.
 * @returns {Set<string>} `<ciclo>\u0000<task>`
 */
export function tasksForaDaCalibracao(logsPorCiclo) {
  const fora = new Set();
  for (const [ciclo, linhas] of Object.entries(logsPorCiclo ?? {}))
    for (const l of linhas ?? []) {
      const v = l?.linha === "evento" ? l.atributos?.foraDaCalibracao : null;
      if (typeof v === "string") for (const task of v.split("+")) if (task) fora.add(`${ciclo}\u0000${task}`);
    }
  return fora;
}

/**
 * As entregas medidas: uma por task com desfecho, na ordem do primeiro despacho. O modelo, o host e
 * a classe são os da PRIMEIRA tentativa (é dela que o desfecho fala).
 * @param {object[]} linhas as linhas por despacho (corpo ou colunas do banco)
 * @param {Record<string, Record<string, {fechou:boolean, tentativas:number}>>} desfechos `ciclo → desfechoDoLog(log do ciclo)`
 * @param {{ logsPorCiclo?: Record<string, object[]> }} [opcoes] os logs da condução: a linha do guard não grava
 *   ciclo nem task, e é pelo nonce deles (`ligacaoPorNonce`) que ela acha a task — sem eles, ela não conta
 * @returns {{ classe: string, host: string, modelo: string, deuCerto: boolean, ciclo: string, task: string, quando: string|null }[]}
 */
export function entregasMedidas(linhas, desfechos = {}, { logsPorCiclo = null } = {}) {
  const fora = tasksForaDaCalibracao(logsPorCiclo);
  const ligacao = logsPorCiclo ? ligacaoPorNonce(logsPorCiclo) : {};
  const brutas = (linhas ?? [])
    .filter((l) => l && typeof l === "object")
    .map((l) => {
      const lig = !(l.ciclo && l.task) && l.nonce ? ligacao[l.nonce] : null;
      return lig ? { ...l, ciclo: lig.ciclo, task: lig.task, tentativa: l.tentativa ?? lig.tentativa } : l;
    });
  // `juntarLinhas` já devolve a forma plana, sem a hora: a hora do pedido se busca pelo despacho_id.
  const horaDoDespacho = new Map();
  // `criado_em` na linha do corpo, `created_at` na do banco.
  for (const l of brutas) {
    const hora = l.criado_em ?? l.created_at;
    if (l.despacho_id && typeof hora === "string" && !horaDoDespacho.has(l.despacho_id)) horaDoDespacho.set(l.despacho_id, hora);
  }
  const porTask = new Map();
  juntarLinhas(brutas).forEach((n, ordem) => {
    if (!n.ciclo || !n.task || n.tipo === "servido") return;
    const chave = `${n.ciclo}\u0000${n.task}`;
    const tentativa = n.tentativa ?? 1;
    const atual = porTask.get(chave);
    if (atual && atual.tentativa <= tentativa) return;
    porTask.set(chave, { n, tentativa, quando: horaDoDespacho.get(n.despacho_id) ?? null, ordem });
  });
  const entregas = [];
  for (const { n, quando, ordem } of porTask.values()) {
    if (fora.has(`${n.ciclo}\u0000${n.task}`)) continue;
    const d = desfechos?.[n.ciclo]?.[n.task];
    const classe = classeDaCoordenada(n.coordenadas?.o_que_toca);
    // O modelo PEDIDO (o alias do mapa, como a regra pergunta); o servido só quando o host fica com o pedido.
    const modelo = n.modeloPedido ?? n.modelo;
    if (!d || !classe || !n.host || !modelo) continue;
    const falhou = d.tentativas >= 2;
    const deuCerto = d.fechou && d.tentativas <= 1;
    if (!falhou && !deuCerto) continue;
    entregas.push({ classe, host: n.host, modelo, deuCerto: !falhou, ciclo: n.ciclo, task: n.task, quando, ordem });
  }
  entregas.sort((a, b) => (a.quando && b.quando && a.quando !== b.quando ? (a.quando < b.quando ? -1 : 1) : a.ordem - b.ordem));
  return entregas.map(({ ordem, ...resto }) => resto);
}

/**
 * A corrida final da classe × host com o modelo atual: só o que veio depois da última troca de modelo.
 * `modelo` fora da corrida (a classe já roda noutro) → corrida vazia: o modelo novo parte da semente.
 */
export function corridaDoModelo(entregas, { classe, host, modelo }) {
  const dela = entregas.filter((e) => e.classe === classe && e.host === host);
  let inicio = dela.length;
  while (inicio > 0 && dela[inicio - 1].modelo === dela[dela.length - 1].modelo) inicio -= 1;
  const corrida = dela.slice(inicio);
  return corrida.length && corrida[0].modelo === modelo ? corrida : [];
}

/**
 * O esforço de partida calibrado de uma classe, ou a semente quando não há medida.
 * @param {object} p
 * @param {object[]} p.entregas `entregasMedidas(...)`
 * @param {string} p.classe @param {string} p.host @param {string} p.modelo
 * @param {string[]} p.escada @param {string} p.semente
 * @returns {{ esforco: string|null, semente: string, calibrado: boolean, medidas: number, seguidas: number, pergunta: object|null, motivo: string }}
 */
export function calibracaoDaClasse({ entregas = [], classe, host, modelo, escada = [], semente }) {
  const corrida = corridaDoModelo(entregas, { classe, host, modelo });
  const r = calibrar({ desfechos: corrida.map((e) => e.deuCerto), escada, semente });
  const falhas = corrida.filter((e) => !e.deuCerto).length;
  const medidas = corrida.length;
  let pergunta = null;
  if (r.pergunta) {
    const ultima = corrida[corrida.length - 1];
    pergunta = {
      classe,
      host,
      modelo,
      esforco: r.esforco,
      coordenadas: { ...COORDENADAS_DA_PERGUNTA },
      numero: { medidas, falhas_na_primeira: falhas, falhou_em: `${ultima.ciclo}/${ultima.task}` },
      texto: `A classe ${classe} falhou na primeira tentativa no topo do esforço (${r.esforco}) de ${modelo} no host ${host}: ${falhas} falha(s) em ${medidas} task(s) medida(s) com esse modelo. Trocar o modelo da classe?`,
    };
  }
  const motivo = medidas === 0
    ? `classe ${classe}: sem medida com ${modelo} no host ${host}; vale a semente ${semente} (D-VEGA40-8)`
    : `classe ${classe}: ${medidas} task(s) medida(s) com ${modelo} no host ${host}, ${falhas} falha(s) na primeira; esforço calibrado ${r.esforco} a partir da semente ${semente} (D-VEGA40-8)`;
  return { esforco: r.esforco, semente, calibrado: medidas > 0, medidas, seguidas: r.seguidas, pergunta, motivo };
}
