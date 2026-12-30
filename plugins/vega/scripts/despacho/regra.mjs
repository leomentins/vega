/**
 * regra.mjs — modelo e esforço de qualquer despacho, pelo papel, pelas coordenadas e pela
 * tentativa (VEGA-40 T2; D-VEGA40-4, D-VEGA40-5, D-VEGA40-6, D-VEGA40-8).
 *
 * Função pura: não lê arquivo, não lê o modelo de quem despacha. O que é próprio de cada
 * projeto vem do adaptador (`despachoDoProjeto` do `.vega/<projeto>.mjs`):
 *   - `tipoPorClasse`: o tipo de trabalho de cada espécie de "o que toca" (na Sistoli, C1 a C12);
 *   - `escadaDoHost(host)`: o mapa tier → `{ model, effort }` daquele host (na Sistoli, lido de
 *     `tiers.modelo_por_host` em `host-parity-baseline.json`, sem cópia);
 *   - `especies` (opcional): as espécies próprias, para conferir as coordenadas.
 *
 * Quem conduz (AC-VEGA38-18; D37a):
 *   - maestra e condutora (e as herdeiras, e a de fechamento) → `critico` com esforço `low`, nunca o modelo
 *     de quem cria; a condutora com a fase falhada na conferência (`faseFalhou`) sobe um degrau de esforço.
 * Tier de partida de quem não conduz (D-VEGA40-5, D-VEGA40-6):
 *   - etapa do planejamento → `parecer`, `critico` com `faseFalhou` (a etapa de tier `critico`);
 *   - executor, subagente e estágio de Workflow → `parecer`, `critico` com estrago `nao_volta` ou `do_medico`.
 * Tentativa (só do executor, que é quem tem tentativa de task): a 2ª sobe um degrau de esforço
 * no mesmo modelo; a 3ª sobe um tier com o esforço de partida do tier novo, e quem já está no
 * `critico` sobe mais um degrau de esforço. Não há 4ª: a parada sai na terceira falha.
 * Host que escolhe o modelo (D-VEGA40-12; o mapa dele não nomeia modelo em tier nenhum, como o
 * Codex): `modelo` sai nulo, e a 3ª tentativa sobe só o esforço, dois degraus, sem trocar de tier.
 *
 * Esforço de partida pelo tipo de trabalho (D-VEGA40-8): mecânico `low`; mecânico com brief longo
 * `medium`; execução de plano revisado `medium`; julgamento que ninguém revisa (plano,
 * revisor) `high`; maestra e condutora não passam pelo tipo de trabalho. O degrau anda na escada que o host oferece para aquele modelo (`effort` da
 * célula: lista = escada; texto = nível fixo; `null` = o host não oferece, e o esforço sai nulo
 * com a razão no motivo).
 */

import { conferirCoordenada } from "../coordenadas/coordenadas.mjs";

/** A escala de tier de despacho, do mais barato ao topo. `inherit` nunca sai desta regra. */
export const TIERS = Object.freeze(["mecanico", "parecer", "critico"]);

/** A ordem global dos níveis de esforço, para achar o degrau de partida numa escada parcial. */
export const NIVEIS = Object.freeze(["minimal", "low", "medium", "high", "xhigh", "max"]);

/** Tipo de trabalho → esforço de partida (D-VEGA40-8). */
export const ESFORCO_DO_TIPO = Object.freeze({
  mecanico: "low",
  mecanico_com_brief_longo: "medium",
  execucao_de_plano_revisado: "medium",
  julgamento: "high",
});

/** O esforço de partida de quem conduz (maestra e condutora), sem tipo de trabalho nem calibração. */
export const ESFORCO_DA_CONDUCAO = "low";

/** Os papéis que despacham ou são despachados. `estagio` é o estágio `agent()` de Workflow; `etapa`, a etapa do planejamento. */
export const PAPEIS = Object.freeze(["maestra", "condutora", "etapa", "executor", "subagente", "estagio"]);

/** O tipo de trabalho de cada papel quando a classe da tarefa não diz outro (quem conduz não passa por ele). */
const TIPO_DO_PAPEL = Object.freeze({
  etapa: "execucao_de_plano_revisado",
  executor: "execucao_de_plano_revisado",
  subagente: "execucao_de_plano_revisado",
  estagio: "execucao_de_plano_revisado",
});

const ESTRAGO_QUE_SOBE = Object.freeze(["nao_volta", "do_medico"]);
const MAX_TENTATIVA = 3;

/** A escada de esforço de uma célula do mapa: lista ordenada (vazia = o host não oferece). */
export function escadaDaCelula(celula) {
  const e = celula?.effort;
  if (Array.isArray(e)) return e.filter((x) => typeof x === "string" && x);
  if (typeof e === "string" && e) return [e];
  return [];
}

/**
 * O host escolhe o modelo (D-VEGA40-12): o mapa declara isso por escrito em todo tier da escala
 * (`model: null` com `model_fonte: "conta"`). A regra devolve `modelo` nulo e sobe só o esforço.
 * Inferir do `model` nulo sozinho faria um mapa quebrado (chave perdida, JSON truncado) virar
 * despacho aceito; sem a declaração em todos os tiers, o tier nulo segue recusado.
 */
export function hostEscolheOModelo(mapa) {
  return TIERS.every((t) => {
    const c = mapa?.[t];
    return c && typeof c === "object" && c.model === null && c.model_fonte === "conta";
  });
}

/** O índice de partida na escada: o nível pedido, senão o primeiro acima dele, senão o topo. */
function indiceDePartida(escada, nivel) {
  const exato = escada.indexOf(nivel);
  if (exato >= 0) return exato;
  const alvo = NIVEIS.indexOf(nivel);
  const acima = escada.findIndex((x) => NIVEIS.indexOf(x) >= alvo);
  return acima >= 0 ? acima : escada.length - 1;
}

/**
 * Lê o gênero do estrago e a classe de "o que toca", conferidos pelo `conferirCoordenada` com as
 * espécies do adaptador: gênero ou espécie fora da régua lança, nunca cai no tier mais barato
 * (um `nao-volta` digitado errado sairia em `parecer` com motivo de decisão legítima).
 */
function lerCoordenadas(coordenadas, especies) {
  if (!coordenadas || typeof coordenadas !== "object" || Array.isArray(coordenadas)) return null;
  const ler = (c) => {
    if (coordenadas[c] === undefined) return null;
    const r = conferirCoordenada(c, coordenadas[c], { especies });
    if (!r.ok) throw new Error(`regraDoDespacho: ${r.motivo}`);
    return r.caminho;
  };
  const estrago = ler("estrago");
  const toca = ler("o_que_toca");
  return { estrago: estrago?.[1] ?? null, classe: toca?.[2] ?? null };
}

/**
 * Modelo e esforço de um despacho.
 * @param {object} p
 * @param {"maestra"|"condutora"|"etapa"|"executor"|"subagente"|"estagio"} p.papel
 * @param {Record<string,string>} [p.coordenadas] as quatro coordenadas escritas (`estrago: "nao_volta/publicacao"`); obrigatórias para executor, subagente e estágio
 * @param {number} [p.tentativa=1] a tentativa da task (só o executor sobe por ela)
 * @param {string} p.host o host que vai servir o despacho (`claude`, `codex`, `cursor`, `grok`)
 * @param {{ tipoPorClasse: Record<string,string>, escadaDoHost: (host: string) => object }} p.adaptador
 * @param {boolean} [p.faseFalhou=false] a fase da condutora falhou na conferência (na etapa: o tier dela é `critico`)
 * @param {string} [p.tipo] tipo de trabalho declarado (ex.: revisor = `julgamento`), acima do da classe
 *
 * Calibração (VEGA-40 T16, D-VEGA40-8): o adaptador pode dar `calibracao({ classe, tier, modelo, host, escada })`
 * → `{ esforco, motivo } | null`, lida das linhas medidas (`calibracao.mjs`, sem estado). Vale antes da semente,
 * só quando a classe da tarefa dá o tipo (um `tipo` declarado tem semente própria) e o esforço é um degrau da
 * escada do host; a tentativa sobe a partir dele.
 *
 * Regra própria da task (`daTask`, só do executor): o adaptador pode dar a uma task o par de partida dela,
 * `{ nome, tier, esforco }`. Vale no lugar do tier do estrago e do esforço da classe, e a calibração da classe
 * não a move; a escada por tentativa segue por cima. `noTopo` (o gatilho escrito do adaptador disparou) põe a
 * tentativa no `critico` já, sem somar o degrau da 2ª.
 * @param {{ nome: string, tier: string, esforco: string, noTopo?: boolean }|null} [p.daTask]
 * @returns {{ tier: string, modelo: string, esforco: string|null, motivo: string, pergunta?: object }}
 */
export function regraDoDespacho({ papel, coordenadas, tentativa = 1, host, adaptador, faseFalhou = false, tipo, daTask = null } = {}) {
  if (!PAPEIS.includes(papel)) throw new Error(`regraDoDespacho: papel inexistente ${JSON.stringify(papel)} (valem: ${PAPEIS.join(", ")})`);
  if (!adaptador || typeof adaptador.escadaDoHost !== "function") throw new Error("regraDoDespacho: adaptador sem escadaDoHost(host)");
  if (!Number.isInteger(tentativa) || tentativa < 1) throw new Error(`regraDoDespacho: tentativa inválida ${JSON.stringify(tentativa)}`);
  if (tentativa > MAX_TENTATIVA) throw new Error(`regraDoDespacho: tentativa ${tentativa} não existe; a parada sai na terceira falha`);
  if (tipo !== undefined && !Object.hasOwn(ESFORCO_DO_TIPO, tipo)) throw new Error(`regraDoDespacho: tipo de trabalho inexistente ${JSON.stringify(tipo)}`);

  if (daTask) {
    if (papel !== "executor") throw new Error("regraDoDespacho: a regra própria da task só vale para o executor");
    if (!TIERS.includes(daTask.tier)) throw new Error(`regraDoDespacho: regra própria com tier inexistente ${JSON.stringify(daTask.tier)}`);
    if (!NIVEIS.includes(daTask.esforco)) throw new Error(`regraDoDespacho: regra própria com esforço inexistente ${JSON.stringify(daTask.esforco)}`);
  }

  const coord = lerCoordenadas(coordenadas, adaptador.especies);
  const ehDeTarefa = papel === "executor" || papel === "subagente" || papel === "estagio";
  if (ehDeTarefa && !coord?.estrago) throw new Error(`regraDoDespacho: ${papel} sem a coordenada estrago`);

  const motivos = [];
  let tier;
  const conduz = papel === "maestra" || papel === "condutora";
  if (conduz) {
    tier = "critico";
    motivos.push(`${papel} nasce no critico (AC-VEGA38-18)`);
  } else if (papel === "etapa") {
    tier = faseFalhou ? "critico" : "parecer";
    motivos.push(`etapa do planejamento nasce no ${tier}`);
  } else if (daTask) {
    tier = daTask.noTopo ? "critico" : daTask.tier;
    motivos.push(daTask.noTopo ? `regra própria ${daTask.nome}: o gatilho dela põe a tentativa no critico` : `regra própria ${daTask.nome}: nasce no ${tier}`);
  } else if (ESTRAGO_QUE_SOBE.includes(coord.estrago)) {
    tier = "critico";
    motivos.push(`${papel} com estrago ${coord.estrago} nasce no critico (D-VEGA40-5)`);
  } else {
    tier = "parecer";
    motivos.push(`${papel} com estrago ${coord.estrago} nasce no parecer (D-VEGA40-5)`);
  }

  const classe = coord?.classe ?? null;
  const tipoDaClasse = classe ? adaptador.tipoPorClasse?.[classe] : undefined;
  if (classe && tipo === undefined && tipoDaClasse === undefined) throw new Error(`regraDoDespacho: classe ${JSON.stringify(classe)} sem tipo de trabalho em tipoPorClasse do adaptador`);
  const tipoFinal = tipo ?? tipoDaClasse ?? TIPO_DO_PAPEL[papel];
  if (!conduz && !Object.hasOwn(ESFORCO_DO_TIPO, tipoFinal)) throw new Error(`regraDoDespacho: tipo de trabalho inexistente ${JSON.stringify(tipoFinal)} (da ${tipoDaClasse ? `classe ${classe}` : `papel ${papel}`})`);
  const origemDoTipo = tipo ? "declarado" : tipoDaClasse ? `classe ${classe}` : `papel ${papel}`;
  const semente = conduz ? ESFORCO_DA_CONDUCAO : daTask ? daTask.esforco : ESFORCO_DO_TIPO[tipoFinal];
  motivos.push(
    conduz
      ? `quem conduz parte do esforço ${semente}`
      : daTask
        ? `esforço de partida ${semente} da regra própria, sem a calibração da classe`
        : `tipo ${tipoFinal} (${origemDoTipo}): esforço de partida ${semente} (D-VEGA40-8)`,
  );

  const mapa = adaptador.escadaDoHost(host);
  const daConta = hostEscolheOModelo(mapa);

  let degraus = 0;
  if (papel === "condutora" && faseFalhou) {
    degraus = 1;
    motivos.push("condutora com a fase falhada na conferência: um degrau de esforço no mesmo modelo (D37a)");
  } else if (papel === "executor" && tentativa === 2 && !daTask?.noTopo) {
    degraus = 1;
    motivos.push("tentativa 2: um degrau de esforço no mesmo modelo");
  } else if (papel === "executor" && tentativa === 3) {
    if (tier === "critico") {
      degraus = 2;
      motivos.push("tentativa 3 já no critico: mais um degrau de esforço, sem tier acima");
    } else if (daConta) {
      degraus = 2;
      motivos.push(`tentativa 3 no host ${host}, que escolhe o modelo: sobe só o esforço, dois degraus (D-VEGA40-12)`);
    } else {
      tier = TIERS[TIERS.indexOf(tier) + 1];
      motivos.push(`tentativa 3: sobe ao ${tier} com o esforço de partida`);
    }
  }

  const celula = mapa?.[tier];
  if (!celula || typeof celula !== "object") throw new Error(`regraDoDespacho: host ${JSON.stringify(host)} sem modelo para o tier ${tier}`);
  const modelo = typeof celula.model === "string" && celula.model ? celula.model : null;
  if (daConta) motivos.push(`o modelo fica com o host ${host}: o mapa não nomeia modelo (D-VEGA40-12)`);
  else if (!modelo || modelo === "inherit") throw new Error(`regraDoDespacho: host ${JSON.stringify(host)} sem modelo para o tier ${tier}`);
  const nomeDoModelo = modelo ?? "o modelo da conta";

  const escada = escadaDaCelula(celula);
  let esforco = null;
  let pergunta = null;
  if (!escada.length) {
    motivos.push(`o host ${host} não oferece esforço em ${nomeDoModelo}${celula.effort_fonte ? `: ${celula.effort_fonte}` : ""}`);
  } else {
    let nivelDePartida = semente;
    if (!conduz && !daTask && classe && tipo === undefined && typeof adaptador.calibracao === "function") {
      const c = adaptador.calibracao({ classe, tier, modelo, host, escada, semente: nivelDePartida });
      // A regra é síncrona: calibração assíncrona seria descartada calada.
      if (c && typeof c.then === "function") throw new Error("regraDoDespacho: adaptador.calibracao devolveu promessa; a regra é síncrona (leia as linhas medidas antes)");
      if (c && escada.includes(c.esforco)) {
        nivelDePartida = c.esforco;
        motivos.push(`${c.motivo ?? `esforço de partida da classe ${classe} calibrado pela medição`}`);
      } else if (c && c.esforco != null) motivos.push(`calibração ignorada: esforço ${JSON.stringify(c.esforco)} fora da escada do host ${host}`);
      if (c?.pergunta) pergunta = c.pergunta;
    }
    const partida = indiceDePartida(escada, nivelDePartida);
    // Escada sem o nível pedido: o par sai com outro esforço, e o motivo diz qual.
    if (escada[partida] !== nivelDePartida) motivos.push(`o host ${host} não oferece ${nivelDePartida} em ${nomeDoModelo}: sai ${escada[partida]}`);
    const alvo = partida + degraus;
    esforco = escada[Math.min(alvo, escada.length - 1)];
    if (alvo > escada.length - 1) motivos.push(`no topo do esforço que o host ${host} oferece em ${nomeDoModelo}`);
  }

  // A pergunta da troca de modelo (calibração no topo do esforço) sai junto, para quem despacha a abrir.
  return pergunta ? { tier, modelo, esforco, motivo: motivos.join("; "), pergunta } : { tier, modelo, esforco, motivo: motivos.join("; ") };
}
