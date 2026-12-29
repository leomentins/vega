/**
 * andar.mjs — o verbo `andar` da condução (VEGA-43 T5, D-VEGA43-2).
 *
 * Chama o `proximo`, roda sozinho a ação que é passo do script, grava o resultado e emenda a
 * seguinte. Devolve ao agente só o que pede julgamento, ou o lote de chamadas de ferramenta do
 * host (criar, avisar, arquivar sessão) numa ação só. Pura: o `proximo` e a execução do passo
 * entram injetados; quem liga ao git e ao log é `conducao.mjs`.
 *
 * A classificação é a de `notes/passos-do-proximo-T3.md` (27 ações), como tabela fixa. Ação que a
 * tabela não conhece volta ao agente como julgamento: o desconhecido nunca anda sozinho.
 */

import { createHash } from "node:crypto";
import { HOST_PADRAO, REGISTRO_DE_HOSTS } from "./hosts/escolha.mjs";
import { exigirAdaptador } from "./hosts/porta.mjs";

/** julgamento: o agente decide · passo: o script pode rodar · lote: só sai por ferramenta do host. */
export const CLASSE_DA_ACAO = Object.freeze({
  perguntar: "julgamento",
  parar: "julgamento",
  "fazer-condutora": "julgamento",
  esperar: "passo",
  trazer: "passo",
  "herdar-autorizacao": "passo",
  "autorizar-pela-resposta": "passo",
  "empurrar-ramo": "passo",
  "inscrever-na-proposta": "passo",
  "fechar-fase": "passo",
  "encerrar-sessao": "passo",
  "fechar-ciclo": "passo",
  "desanexar-ramo": "passo",
  "soltar-inscricao": "passo",
  "desmontar-anterior": "passo",
  "passar-posse": "passo",
  "confirmar-passagem": "passo",
  "retomar-da-passagem": "passo",
  reentregar: "passo",
  abrir: "lote",
  arquivar: "lote",
  "arquivar-anterior": "lote",
  cutucar: "lote",
  "criar-condutora": "lote",
  "criar-fechamento": "lote",
  passar: "lote",
  "pedir-herdeira": "lote",
});

/**
 * Passos que o script roda por verbo próprio sem mais nada do agente (nonce, fase e a entrada que
 * o `andar` recebeu bastam). Os outros passos da tabela têm um pedaço que só o agente tem
 * (a verificação do `trazer`, o `gh` do CI, o `list_sessions` do `reentregar`) e voltam a ele.
 */
export const VERBO_DO_PASSO = Object.freeze({
  "herdar-autorizacao": (a) => ["herdar-autorizacao", a.fase, "--nonce", a.nonce],
  "empurrar-ramo": (a) => ["empurrar-ramo", "--nonce", a.nonce],
  "encerrar-sessao": (a) => ["encerrar-sessao", "--fase", a.fase, "--nonce", a.nonce],
  "desanexar-ramo": (a) => ["desanexar-ramo", "--nonce", a.nonce],
  "confirmar-passagem": (a) => ["confirmar-passagem", "--nonce", a.nonce],
  "retomar-da-passagem": (a) => ["retomar-da-passagem", "--nonce", a.nonce],
});

/** O verbo da porta (D-VEGA43-8) de cada ação de lote e o campo da ação que vira o argumento dele. */
const VERBO_DO_LOTE = Object.freeze({
  abrir: { verbo: "abrir", campo: "tarefas" },
  arquivar: { verbo: "encerrar", campo: "sessao" },
  "arquivar-anterior": { verbo: "encerrar", campo: "sessao" },
  cutucar: { verbo: "avisar", campo: "mensagem" },
  "criar-condutora": { verbo: "abrir", campo: "texto" },
  "criar-fechamento": { verbo: "abrir", campo: "texto" },
  passar: { verbo: "abrir", campo: "texto" },
  "pedir-herdeira": { verbo: "avisar", campo: "mensagem" },
});

export const TETO_DE_PASSOS = 40;

/** Variável que o `andar` põe no ambiente do filho da regravação: `.vega/sistoli.mjs` a lê para não soltar processo (D-VEGA43-23). */
export const VARIAVEL_ANDAR_EM_USO = "VEGA_ANDAR_EM_USO";

/** Hash do lote devolvido ao host, gravado junto do `emitido` (a conferência por `list_sessions` o cita). */
export function hashDoLote(chamadas) {
  return createHash("sha256").update(JSON.stringify(chamadas)).digest("hex");
}

/**
 * Falhas do mesmo passo (mesmo nonce) que o log aceita antes de o `andar` recusar rodá-lo de novo.
 * Uma retentativa cobre a falha de passagem (rede, trava de git); a segunda falha igual é
 * determinística e volta ao agente em vez de repetir. Escolha de desenho de T6, não medida.
 */
export const TETO_DE_FALHAS_POR_PASSO = 2;

/** Registro vazio: sem log injetado, o `andar` se comporta como na T5 (nada lembrado entre chamadas). */
const SEM_REGISTRO = Object.freeze({ feito: () => false, falhas: () => 0, emitido: () => false, gravar: () => {}, gravarAbertura: () => {}, hostDaAbertura: () => null, gravarIntencao: () => {}, sessaoAberta: () => null, gravarEncerrada: () => {} });

const texto = (e) => (e instanceof Error ? e.message : String(e));

/** O id da sessão sem o prefixo de host (`orca_session_id:`): a abertura grava e a ação entrega a mesma forma. */
export const idDaSessao = (s) => String(s).replace(/^[a-z]+_session_id:/, "");

export function classeDaAcao(acao) {
  return Object.hasOwn(CLASSE_DA_ACAO, acao) ? CLASSE_DA_ACAO[acao] : "julgamento";
}

/** O que o host diz antes de abrir (T49). Host sem a sonda está livre; a sonda que lança é host indisponível, nunca falha da task. */
function consultarHost(adaptadorDoHost, tarefa) {
  if (!adaptadorDoHost?.antesDeAbrir) return { estado: "livre" };
  try {
    const r = adaptadorDoHost.antesDeAbrir({ task: tarefa?.task, nonce: tarefa?.nonce });
    if (["livre", "indisponivel", "ocupado", "perguntar"].includes(r?.estado)) return r;
    return { estado: "indisponivel", motivo: `o host respondeu um estado desconhecido: ${JSON.stringify(r?.estado ?? null)}` };
  } catch (e) {
    return { estado: "indisponivel", motivo: texto(e) };
  }
}

/** Por que o destino `semPublicacao` não abre a task, ou `null` (D-VEGA43-16, D-VEGA43-32). O que não se lê recusa. */
function porQueORecusa(tarefa, destino, { instanciaDaTask, simProvado }) {
  try {
    const { publicacao, simProprio } = instanciaDaTask(tarefa);
    if (publicacao.length) return `a ${tarefa.task} publica (${publicacao.join(", ")}) e o host ${destino} não abre publicação`;
    if (simProprio && !simProvado(tarefa)) return `a ${tarefa.task} pede sim próprio (${simProprio}) e só abre no host ${destino} com o sim provado noutro app (o item de aprovacoes da task leva pergunta, o p-… da task-sensivel respondida)`;
    return null;
  } catch (e) {
    return `não li a ${tarefa.task} no plano, e o host ${destino} não abre publicação: ${texto(e)}`;
  }
}

/**
 * Antes de abrir qualquer sessão do lote (T49): o destino de cada task e o que o host dele diz. Nada se
 * abre nem se grava. `parar` para o lote inteiro (host indisponível, pergunta do host, destino que a
 * condutora do app não alcança); `recusadas` são as tasks que o destino não aceita. `ocupado` não para:
 * quem decide é a conferência de cada abertura, depois de encerrar a tentativa anterior.
 */
function preverAbertura(a, { host, condutora, hosts, hostDaTarefa, instanciaDaTask, simProvado }) {
  const recusadas = new Map();
  const parar = (r, destino) => ({
    recusadas,
    parar: { parou: r.estado === "perguntar" ? "host-pergunta" : "host-indisponivel", motivo: `${destino}: ${r.motivo ?? r.estado}`, ...(r.pergunta ? { pergunta: r.pergunta } : {}) },
  });
  if (a.acao !== "abrir") {
    if (!condutora || VERBO_DO_LOTE[a.acao]?.verbo !== "abrir") return { recusadas };
    const r = consultarHost(condutora, { nonce: a.nonce });
    return r.estado === "indisponivel" || r.estado === "perguntar" ? parar(r, condutora.nome) : { recusadas };
  }
  for (const t of a.tarefas ?? []) {
    const destino = hostDaTarefa(t) ?? host.nome;
    if (destino === host.nome) {
      if (condutora) return { recusadas, parar: { parou: "destino-sem-ferramenta", motivo: `a condutora está no ${condutora.nome}, que não tem a ferramenta de sessão do ${host.nome}, e a ${t.task} tem destino no ${host.nome}` } };
      continue;
    }
    const outro = hosts[destino];
    if (outro?.semPublicacao) {
      const motivo = porQueORecusa(t, destino, { instanciaDaTask, simProvado });
      if (motivo) {
        recusadas.set(t.task, { host: destino, motivo });
        continue;
      }
    }
    const r = consultarHost(outro, t);
    if (r.estado === "indisponivel" || r.estado === "perguntar") return parar(r, destino);
  }
  return { recusadas };
}

/** A herdeira (e a condutora de fechamento) de quem conduz no app: abre pelo adaptador, sem a ferramenta de sessão do host padrão. */
function abrirCondutora(a, condutora, pedido, pasta) {
  const falha = (motivo) => ({ falhou: true, host: condutora.nome, motivo });
  try {
    const c = exigirAdaptador(condutora).abrir({ acao: a.acao, nonce: a.nonce, pedido, pasta, modelo: a.modelo, esforco: a.esforco ?? undefined });
    return c.id ? { ...c, host: condutora.nome, feita: true } : falha("o host não devolveu o id da sessão: conferir no app antes de repetir");
  } catch (e) {
    return falha([texto(e), ...(e?.sessaoViva ? [`a conversa ${idDaSessao(e.sessaoViva)} pode estar viva`] : [])].join(" · "));
  }
}

const semLeitorDaTask = () => {
  throw new Error("o andar não recebeu como ler a task no plano");
};

const semPreparo = () => {
  throw new Error("o andar não recebeu como preparar a abertura fora do host padrão");
};

/**
 * A task cujo destino não é o host da lista abre lá agora: `abrirNoDestino` dá o pedido e a pasta, o
 * adaptador do destino executa (`feita`) e `aoAbrir` grava o host e a sessão. A falha é da task e não
 * derruba as outras do lote; o `desfazer` do preparo solta a pasta e a tentativa, e o que não deu para
 * soltar vai no motivo junto do erro original.
 */
function abrirFora(a, tarefa, destino, hosts, abrirNoDestino, aoAbrir, aoIntentar) {
  let preparo = null;
  let chamada;
  try {
    const outro = exigirAdaptador(hosts[destino]);
    // O preparo da task é da máquina de quem conduz e pode levar minutos: sem ele a sessão nasceria sem o ambiente.
    if (tarefa.preparar) throw new Error(`a ${tarefa.task} pede \`${tarefa.preparar}\` antes da sessão, e o andar não o roda: abrir pelo host da lista`);
    preparo = abrirNoDestino(tarefa, destino);
    const { modelo, esforco } = tarefa;
    // A intenção vai ao log antes do `abrir` (T58): sem ela gravada não abre, e sem a sessão dela a vigia pergunta.
    aoIntentar({ task: tarefa.task, tentativa: tarefa.tentativa, nonce: tarefa.nonce, host: destino });
    chamada = outro.abrir({ acao: a.acao, nonce: tarefa.nonce, pedido: preparo.pedido, pasta: preparo.pasta, modelo, esforco: esforco ?? undefined });
  } catch (e) {
    // Sessão que ficou de pé: vai ao log e a tentativa segue aberta, sem falha gravada, ou a task reabriria com duas.
    let notas = [];
    let gravada = false;
    if (e?.sessaoViva) {
      try {
        aoAbrir({ task: tarefa.task, tentativa: tarefa.tentativa, nonce: tarefa.nonce, host: destino, sessao: idDaSessao(e.sessaoViva) });
        gravada = true;
      } catch (g) {
        notas = [`a sessão ${idDaSessao(e.sessaoViva)} não foi gravada no log (${texto(g)})`];
      }
    }
    if (!gravada && !e?.sessaoViva) notas = preparo?.desfazer?.(texto(e)) ?? [];
    return { falhou: true, task: tarefa.task, host: destino, motivo: [texto(e), ...notas].join(" · ") };
  }
  const feita = { ...chamada, task: tarefa.task, host: destino, feita: true };
  // Sem id não há sessão a registrar nem a vigiar: nunca conta como aberta. A intenção fica no log, e a vigia pergunta.
  if (!chamada.id) return { falhou: true, task: tarefa.task, host: destino, motivo: "o host não devolveu o id da sessão: conferir nele se a sessão abriu" };
  try {
    aoAbrir({ task: tarefa.task, tentativa: tarefa.tentativa, nonce: tarefa.nonce, host: destino, sessao: idDaSessao(chamada.id) });
  } catch (e) {
    // A sessão está aberta: não se desfaz; sem o registro, o cutucar e o arquivar dela sairiam pelo host padrão.
    return { ...feita, aviso: `a abertura da ${tarefa.task} no host ${destino} não foi gravada no log (${texto(e)}): avisar e encerrar essa sessão pelo host dela` };
  }
  return feita;
}

/**
 * `avisar` e `encerrar` de uma sessão aberta fora do host da lista, pelo adaptador do host que a
 * abertura gravou. Chamada que falha ou não alcança a sessão é falha da task, nunca o padrão calado.
 */
function chamarFora({ verbo }, a, destino, hosts, valor, aoEncerrar) {
  const falha = (motivo) => ({ falhou: true, task: a.task, host: destino, motivo });
  try {
    if (!Object.hasOwn(hosts, destino) || !hosts[destino]) return falha(`o host ${destino} gravado na abertura não tem adaptador no registro de hosts`);
    if (!a.sessao) return falha(`a ação ${a.acao} não traz a sessão`);
    const outro = exigirAdaptador(hosts[destino]);
    const base = { acao: a.acao, nonce: a.nonce, id: idDaSessao(a.sessao) };
    const r = verbo === "avisar" ? outro.avisar({ ...base, mensagem: valor }) : outro.encerrar(base);
    if (verbo === "encerrar" && !r.mortos?.length) return falha([`o encerrar não alcançou a sessão ${base.id} (nenhum processo encerrado)`, r.aviso].filter(Boolean).join(" · "));
    const feita = { ...r, task: a.task, host: destino, feita: true };
    if (verbo !== "encerrar") return feita;
    try {
      aoEncerrar({ task: a.task, tentativa: a.tentativa ?? null, host: destino, sessao: base.id, motivo: "arquivada" });
    } catch (e) {
      return { ...feita, aviso: [r.aviso, `o encerramento da sessão ${base.id} não foi gravado no log (${texto(e)})`].filter(Boolean).join(" · ") };
    }
    return feita;
  } catch (e) {
    return falha(texto(e));
  }
}

/**
 * Antes de reabrir, toda sessão de fora de tentativa anterior da task é encerrada pelo adaptador (T58),
 * qualquer que seja o motivo da falha. `mortos` vazio é aceito: o que não se confirma, o adaptador lança,
 * e a falha vai ao operador sem abrir outra. Devolve a falha, ou o aviso do adaptador (árvore que ficou).
 */
function encerrarAnteriores(tarefa, hosts, sessaoAberta, aoEncerrar) {
  const avisos = [];
  const motivo = tarefa.falhaAnterior?.motivo === "filha-morta" ? "morta" : "arquivada";
  const vistas = new Set();
  for (;;) {
    const s = sessaoAberta({ task: tarefa.task, antesDe: tarefa.tentativa });
    if (!s || vistas.has(s.sessao)) return { avisos };
    vistas.add(s.sessao);
    try {
      const r = exigirAdaptador(hosts[s.host]).encerrar({ acao: "abrir", nonce: tarefa.nonce, id: s.sessao });
      if (r?.aviso) avisos.push(r.aviso);
      aoEncerrar({ task: tarefa.task, tentativa: s.tentativa, host: s.host, sessao: s.sessao, motivo });
    } catch (e) {
      return { falha: { falhou: true, task: tarefa.task, host: s.host, motivo: `a sessão anterior ${s.sessao} não se encerrou, e a task não reabre: ${texto(e)}` } };
    }
  }
}

/**
 * As chamadas do host que a ação de lote pede, numa lista só, saídas do adaptador de host (a porta).
 * No `abrir`, cada task vai ao host que `hostDaTarefa` diz (T42); a do host da lista sai como chamada.
 * No `avisar` e no `encerrar` de uma task, o host é o que a abertura gravou (`hostDaAbertura`, T45).
 */
export function chamadasDoLote(a, host = REGISTRO_DE_HOSTS[HOST_PADRAO], { hosts = REGISTRO_DE_HOSTS, hostDaTarefa = (t) => t.host, abrirNoDestino = semPreparo, hostDaAbertura = () => null, aoAbrir = () => {}, aoIntentar = () => {}, sessaoAberta = () => null, aoEncerrar = () => {}, condutora = null, pastaDaCondutora = null, recusadas = new Map() } = {}) {
  const f = VERBO_DO_LOTE[a.acao];
  if (!f) return [];
  exigirAdaptador(host);
  const valor = a[f.campo];
  const itens = Array.isArray(valor) ? valor : [valor];
  return itens.filter((v) => v !== undefined && v !== null).map((v) => {
    const base = { acao: a.acao, nonce: a.nonce };
    if (f.verbo === "abrir") {
      if (a.acao !== "abrir" && condutora) return abrirCondutora(a, condutora, v, pastaDaCondutora);
      const recusa = a.acao === "abrir" ? recusadas.get(v.task) : null;
      if (recusa) return { falhou: true, task: v.task, ...recusa };
      const antes = a.acao === "abrir" ? encerrarAnteriores(v, hosts, sessaoAberta, aoEncerrar) : { avisos: [] };
      if (antes.falha) return antes.falha;
      const destino = a.acao === "abrir" ? hostDaTarefa(v) : null;
      const fora = destino && destino !== host.nome;
      // De novo a cada abertura, depois de encerrar a anterior: a primeira do lote pode ter ocupado o host.
      const agora = fora ? consultarHost(hosts[destino], v) : null;
      if (agora && agora.estado !== "livre") return { adiada: true, task: v.task, host: destino, motivo: agora.motivo ?? agora.estado, ...(agora.pergunta ? { pergunta: agora.pergunta } : {}) };
      const chamada = fora ? abrirFora(a, v, destino, hosts, abrirNoDestino, aoAbrir, aoIntentar) : host.abrir({ ...base, pedido: v });
      return antes.avisos.length ? { ...chamada, avisoDoEncerrar: antes.avisos.join(" · ") } : chamada;
    }
    const gravado = a.task ? hostDaAbertura({ task: a.task, tentativa: a.tentativa ?? null, sessao: a.sessao ? idDaSessao(a.sessao) : null }) : null;
    if (gravado && gravado !== host.nome) return chamarFora(f, a, gravado, hosts, v, aoEncerrar);
    if (f.verbo === "avisar") return host.avisar({ ...base, id: a.sessao, mensagem: v });
    return host.encerrar({ ...base, id: v });
  });
}

/**
 * @param {{ proximo: () => object, executar: (acao: object) => object, teto?: number, registro?: object, calibrar?: () => {ok: boolean, motivo?: string}, host?: object }}
 *   `host` é o adaptador de host da porta (`hosts/porta.mjs`); sem ele, o do host padrão do registro.
 *   `hosts`, `hostDaTarefa` e `abrirNoDestino` vão ao `chamadasDoLote`: a task que abre fora de `host`.
 *   O `registro` guarda também a abertura fora de `host` (`gravarIntencao`, `gravarAbertura`, `hostDaAbertura`,
 *   `sessaoAberta`, `gravarEncerrada`).
 *
 *   `condutora` é o adaptador do app em que a condutora roda, sem a ferramenta de sessão do host padrão (T49);
 *   `pastaDaCondutora`, a árvore conduzida que a herdeira recebe. `instanciaDaTask` dá `publicacao` e
 *   `simProprio` do plano, e `simProvado` diz se o sim próprio foi provado noutro app.
 *
 *   `calibrar` (T7) regrava a calibração antes do primeiro `proximo`; `{ ok: false, motivo }` devolve `parou: "calibracao-falhou"`.
 *   `executar` roda o passo e devolve o resultado (uma ação `perguntar` ou `erro` o interrompe) e
 *   grava o resultado no log ANTES de voltar, para o passo seguinte nascer de um estado já escrito.
 *   `registro` é o log da condução visto pelo nonce (T6, AC-VEGA43-2/3): `feito(nonce)` diz que o
 *   passo já rodou e o `andar` o pula; `falhas(nonce)` conta as falhas dele; `emitido(nonce)` diz que o
 *   lote já foi devolvido ao host; `gravar(nonce, estado, detalhe)` escreve `feito`, `falhou` ou
 *   `emitido` ANTES de o `andar` seguir. Queda no meio da sequência retoma por aqui.
 * @returns {{ acao: "andar", parou: string, passos: object[], ultima: object, chamadas?: object[], motivo?: string }}
 */
export function andar({ proximo, executar, teto = TETO_DE_PASSOS, registro = SEM_REGISTRO, calibrar = null, host = REGISTRO_DE_HOSTS[HOST_PADRAO], hosts = REGISTRO_DE_HOSTS, hostDaTarefa = (t) => t.host, abrirNoDestino, condutora = null, pastaDaCondutora = null, instanciaDaTask = semLeitorDaTask, simProvado = () => false }) {
  const passos = [];
  // D-VEGA43-3: a calibração do despacho se regrava aqui, síncrona, ANTES de o `proximo` decidir; a falha volta ao agente.
  if (calibrar) {
    let c;
    try {
      c = calibrar();
    } catch (e) {
      c = { ok: false, motivo: e instanceof Error ? e.message : String(e) };
    }
    if (!c?.ok) return { acao: "andar", parou: "calibracao-falhou", passos, ultima: null, motivo: c?.motivo ?? "a regravação da calibração falhou" };
  }
  const vistos = new Set();
  for (;;) {
    const a = proximo();
    const classe = classeDaAcao(a?.acao);
    const volta = (parou, extra = {}) => ({ acao: "andar", parou, passos, ultima: a, ...extra });
    if (classe === "julgamento") return volta("julgamento");
    if (classe === "lote") {
      // O lote já devolvido (queda depois dele) não sai de novo: criar a mesma sessão duas vezes é o estrago.
      if (a.jaAberta || registro.emitido(a.nonce)) return volta("lote", { chamadas: [], jaEmitido: true, motivo: `o lote ${a.acao} (nonce ${a.nonce}) já foi devolvido ao host: conferir list_sessions antes de criar` });
      const previsto = preverAbertura(a, { host, condutora, hosts, hostDaTarefa, instanciaDaTask, simProvado });
      // Nada foi aberto nem gravado: o `andar` seguinte pergunta ao host de novo.
      if (previsto.parar) return volta(previsto.parar.parou, previsto.parar);
      const todas = chamadasDoLote(a, host, {
        condutora,
        pastaDaCondutora,
        recusadas: previsto.recusadas,
        hosts,
        hostDaTarefa,
        abrirNoDestino,
        hostDaAbertura: (q) => registro.hostDaAbertura?.(q) ?? null,
        aoAbrir: (q) => registro.gravarAbertura?.(q),
        aoIntentar: (q) => registro.gravarIntencao?.(q),
        sessaoAberta: (q) => registro.sessaoAberta?.(q) ?? null,
        aoEncerrar: (q) => registro.gravarEncerrada?.(q),
      });
      const falhas = todas.filter((c) => c.falhou);
      const adiadas = todas.filter((c) => c.adiada);
      const entregues = todas.filter((c) => !c.falhou && !c.adiada);
      // Com falha e nada entregue ao agente, o lote não vira `emitido`: o `andar` seguinte tenta de novo.
      // Com chamada entregue, vira: repetir o lote criaria a mesma sessão duas vezes.
      // O lote que só adiou também não: a task do host ocupado sai no `andar` seguinte, sem falha.
      if ((!falhas.length || entregues.some((c) => !c.feita)) && !(adiadas.length && !entregues.length)) registro.gravar(a.nonce, "emitido", { acao: a.acao, lote: hashDoLote(todas) });
      const extra = { chamadas: entregues, ...(falhas.length ? { falhas } : {}), ...(adiadas.length ? { adiadas } : {}) };
      if (adiadas.length && !entregues.length && !falhas.length) {
        const pergunta = adiadas.find((c) => c.pergunta)?.pergunta;
        return volta(pergunta ? "host-pergunta" : "host-ocupado", { ...extra, motivo: adiadas.map((c) => `${c.task}: ${c.motivo}`).join(" · "), ...(pergunta ? { pergunta } : {}) });
      }
      return volta("lote", extra);
    }
    if (a.acao === "esperar") return volta("espera");
    const monta = VERBO_DO_PASSO[a.acao];
    if (!monta) return volta("julgamento", { motivo: "passo-com-parte-do-agente" });
    if (vistos.has(a.nonce)) return volta("sem-avanco", { motivo: `o proximo repetiu ${a.acao} (nonce ${a.nonce}) depois de rodado` });
    if (registro.feito(a.nonce)) {
      // Passo já gravado como feito (retomada depois de queda): pula, sem rodar de novo.
      vistos.add(a.nonce);
      passos.push({ acao: a.acao, nonce: a.nonce, resultado: "retomado" });
      continue;
    }
    if (registro.falhas(a.nonce) >= TETO_DE_FALHAS_POR_PASSO) return { acao: "andar", parou: "passo-falhou", passos, ultima: a, motivo: `${a.acao} (nonce ${a.nonce}) já falhou ${registro.falhas(a.nonce)} vezes: não repete sem o agente` };
    if (passos.length >= teto) return volta("teto", { motivo: `${teto} passos sem chegar a julgamento` });
    vistos.add(a.nonce);
    let r;
    try {
      r = executar(a);
    } catch (e) {
      // Exceção que não é `ErroPlano`: o passo com efeito colateral nunca fica sem marca; a falha conta no teto.
      registro.gravar(a.nonce, "falhou", { acao: a.acao, motivo: "excecao" });
      throw e;
    }
    passos.push({ acao: a.acao, nonce: a.nonce, resultado: r?.acao ?? "ok" });
    const falhou = r?.acao === "perguntar" || r?.erro;
    registro.gravar(a.nonce, falhou ? "falhou" : "feito", { acao: a.acao });
    if (falhou) return { acao: "andar", parou: "passo-falhou", passos, ultima: a, motivo: r.erro ?? r.motivo ?? "o passo devolveu pergunta", resultado: r };
  }
}
