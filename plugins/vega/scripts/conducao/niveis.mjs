/**
 * niveis.mjs — em quantos níveis a condução roda, e o que muda em 3 (hotfix vega-conducao-niveis).
 *
 * Dois arranjos, escolhidos pelo operador no começo da condução (`conducao.mjs niveis`):
 *
 *   2 níveis  condutora → operária. A condutora cria a própria herdeira (`criar-condutora`),
 *             e cada passagem soma um elo à cadeia de sessões criadas uma pela outra.
 *   3 níveis  maestra → condutora → operária. A condutora não cria a herdeira: grava o pedido no
 *             origin (`pedir-herdeira`) e avisa a maestra (`PASSAR <fase> <nonce>`); a maestra, que
 *             é a mãe de toda condutora, a cria (`conducao.mjs maestra`). A cadeia só cresce quando a
 *             própria maestra passa o comando à herdeira dela (`passar-maestra`), na régua de janela.
 *
 * O teto da cadeia é o da plataforma: `get_session` devolve `lineage: { depth, limit }`, e
 * `create_session` recusa a sessão que já está em `depth = limit` (medido em 20/11/2026 no
 * RFCT-4: limite 8). Uma sessão em `d` cria filha em `d+1`; a operária de uma condutora em `c`
 * nasce em `c+1`, então a condutora só serve se `c+1 ≤ limit`.
 *
 * Puro: sem git e sem I/O. `nonce` e `perguntar` entram por parâmetro (os de `conducao.mjs` e
 * `pergunta.mjs`), para este módulo não importar quem o importa.
 */
import { tickerDoCiclo } from "./ticker.mjs";

/** O teto da cadeia quando a sessão não o mede (o `limit` medido em 20/11/2026). */
export const LIMITE_PADRAO = 8;

/** Fração da janela em que a maestra passa o comando (a faixa de corte de `references/janela.md`, D17a). */
export const CORTE_DA_MAESTRA = 0.4;

/** O ponteiro da pergunta da herdeira da maestra no registro (D13a, D17b do L4): só ela dá o sim. */
export const PONTEIRO_DA_HERDEIRA = "maestra:herdeira";

/**
 * Fração da janela em que compactar já não basta e a recomendação passa à herdeira: o teto da
 * régua de `references/janela.md` (0,5; 500k em 1M).
 */
export const TETO_DA_MAESTRA = 0.5;

/**
 * O registro de autocompact da maestra (`{ teto, valeAte }`), se vale em `agora`; senão `null`.
 * `valeAte` ausente ou nulo ⇒ sem prazo. Fora da forma ou vencido ⇒ `null`, e vale a régua sem ele.
 */
export function experimentoEmVigor(autocompact, agora = Date.now()) {
  if (!autocompact || !Number.isSafeInteger(autocompact.teto) || autocompact.teto <= 0) return null;
  if (autocompact.valeAte === undefined || autocompact.valeAte === null) return { teto: autocompact.teto, valeAte: null };
  const ate = typeof autocompact.valeAte === "string" ? Date.parse(autocompact.valeAte) : NaN;
  return Number.isFinite(ate) && Number.isFinite(agora) && agora < ate ? { teto: autocompact.teto, valeAte: autocompact.valeAte } : null;
}

/**
 * As opções da pergunta da herdeira, byte a byte: o verbo confere o texto da letra escolhida.
 * Compactar ou limpar vêm antes da herdeira (ruling do operador, 10/12/2026, hotfix
 * vega-maestra-compacta-antes-da-herdeira): a mesma sessão conserva o id, com que as condutoras e
 * os hotfixes falam com ela, e as inscrições de proposta. O `/compact` e o `/clear` são do
 * operador: a maestra não os roda.
 */
export function opcoesDaHerdeira(ordinal) {
  return [
    { id: "a", texto: "compactar esta maestra (/compact) e seguir nela", pro: "a mesma sessão segue, com o id e as inscrições", contra: "o resumo pode perder detalhe da conversa" },
    { id: "b", texto: "limpar esta maestra (/clear) e seguir nela pela retomada", pro: "contexto limpo, a mesma sessão", contra: "tudo o que não está no registro se perde" },
    { id: "c", texto: `passar à maestra ${ordinal + 1} só desta vez`, pro: "começa com contexto novo", contra: "troca o id da sessão e pergunta de novo no próximo corte" },
    { id: "d", texto: "passar à herdeira, e não pergunte mais neste ciclo", pro: "não pergunta de novo neste ciclo", contra: "vale para os próximos cortes sem você ver" },
    { id: "e", texto: "não: seguir nesta sessão como está", pro: "nada muda agora", contra: "o contexto segue crescendo e o próximo corte vem mais caro" },
  ];
}

/** A letra da pergunta da herdeira → a escolha que o verbo maestra lê. */
export const ESCOLHA_DA_LETRA = Object.freeze({ a: "compactar", b: "limpar", c: "sim", d: "sempre", e: "nao" });

/**
 * O texto que a maestra mostra ao operador para depois do `/compact` ou do `/clear`: a mesma
 * sessão retoma o laço sem a conversa, pelo verbo `maestra-retomar` (o registro das condutoras e
 * os pedidos pendentes, do origin) e pela fila de perguntas abertas do registro.
 */
export function textoDaRetomada({ ciclo, sessao, ordinal, raiz, comando, herdeira = null }) {
  const verbos = `node ${raiz}/scripts/conducao/conducao.mjs`;
  return [
    `Maestra de ${ciclo} (condução em 3 níveis), a mesma sessão ${sessao} depois do ${comando}, pela skill ${raiz}/skills/conduct/SKILL.md §Três níveis e ${raiz}/skills/conduct/references/maestra.md.`,
    `1. ${verbos} maestra-retomar --ciclo ${ciclo}: o registro das condutoras que as maestras deste ciclo criaram (sessão, fase, nonce) e os pedidos pendentes no origin. Pedido pendente sem reserva ⇒ o verbo maestra com --nonce dele; reservado sem atendimento ⇒ references/maestra.md (pedido-em-atendimento).`,
    `2. node ${raiz}/scripts/pergunta/comando.mjs ler --abertas: as perguntas ainda sem resposta. A inscrição na proposta do ciclo segue nesta sessão (o id não mudou): não se inscrever de novo.`,
    `3. Seguir o laço da maestra (references/maestra.md). Toda chamada do verbo maestra desta sessão leva --ordinal ${ordinal} --compactou${herdeira ? ` --herdeira ${herdeira}` : ""}: no próximo corte a recomendação já é a herdeira.`,
  ].join("\n");
}

/** `{ depth, limit }` válido, ou `null`. */
export function linhagemValida(l) {
  const ok = (v) => Number.isSafeInteger(v) && v >= 0;
  return l && typeof l === "object" && ok(l.depth) && ok(l.limit) && l.limit >= 1 ? { depth: l.depth, limit: l.limit } : null;
}

/** `"<a>/<b>"` → `[a, b]` inteiros, ou `null`. Para `--linhagem 1/8` e `--contexto 141521/1000000`. */
export function parDeInteiros(v) {
  const m = /^(\d+)\/(\d+)$/.exec(String(v ?? "").trim());
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/**
 * Quantas sessões de condutora cabem a partir de uma sessão em `depth`, em 2 níveis: a
 * primeira condutora nasce dela (`depth+1`, ou é ela mesma quando `propria`), e cada
 * passagem desce um elo até a última condutora que ainda abre operária (`limit−1`).
 */
export function condutorasEmDoisNiveis({ depth, limit, propria = true }) {
  const primeira = propria ? depth : depth + 1;
  return Math.max(0, limit - 1 - primeira + 1);
}

/**
 * Quantas maestras cabem em 3 níveis a partir da primeira em `depth`: a maestra em `m` só
 * serve se a operária das condutoras dela couber (`m+2 ≤ limit`). Passagens = maestras − 1.
 */
export function maestrasEmTresNiveis({ depth, limit }) {
  return Math.max(0, limit - 2 - depth + 1);
}

/** Linha que a condutora nascida da maestra recebe no prompt: o arranjo de 3 níveis, sem ler a skill inteira. */
export function linhaDaMaestra(maestra, { newMode = false, closing = false } = {}) {
  return [
    `Três níveis: a maestra deste ciclo é ${maestra} (o parent_session_id desta sessão).`,
    `Some "maestra": "${maestra}" à entrada de todo proximo e "linhagem" (lineage do get_session desta sessão).`,
    ...(newMode && closing
      ? [`A publicação e a mescla são da maestra; o ramo e a posse passam a esta sessão no fechamento, pelos passos acima. Terminado o que é dela, mandar MESCLAR <N> <sha>.`]
      : newMode
      ? [
          `O ramo, a posse, o push, o CI, a publicação e a mescla são da maestra; esta sessão grava só na linha da fase (references/condutora.md §Modo novo).`,
          `Task conferida é task entregue: mandar à maestra ENTREGA <T<k>> <sha8> por send_message; a que publica se confere antes com --publicacao pendente. O que ela manda de volta (JUNÇÃO RECUSADA, CI VERMELHO, CARIMBO, undo-delivery, ENTROU, VERDE, BANCO LIVRE, PUBLICADA, SIM DO CICLO) só acorda: seguir o proximo.`,
          `Gravado o autorizar-ciclo, mandar à maestra SIM-DO-CICLO <F<n>> (rodar o maestra-laco) por send_message; em esperar sim-do-ciclo-pendente, parar até ela mandar SIM DO CICLO. Encerrada a sessão (encerrar-sessao), mandar ENCERRADA <F<n>> (rodar o maestra-laco).`,
        ]
      : [
          `Na passagem o proximo emite pedir-herdeira: rodar o comando da ação, mandar a mensagem da ação à maestra por send_message e esperar a resposta HERDEIRA <sessão> <nonce> <maestra>; a maestra que responde passa a ser a da entrada; nunca create_session da herdeira.`,
          `A inscrição na proposta é da maestra o ciclo inteiro: nunca subscribe_pr_activity nem unsubscribe_pr_activity nesta sessão, nem na passagem. A linha CI <sha8> <estado> que ela manda só acorda: seguir empurrando o ramo e lendo o veredito pelo gh com o ci da entrada do proximo; o estado da linha nunca vale como veredito.`,
          `A publicação é da maestra: em task que publica, o proximo traz publicacaoPelaMaestra; nunca db push nem vercel --prod nesta sessão — empurrar o ramo, mandar a ela PUBLICAR com a ponta e as migrations, e conferir o resultado que ela devolve em PUBLICADA.`,
        ]),
    `O operador responde na sessão da maestra: a cada gate, abrir a pergunta registrada e mostrar o bloco aqui, mandar PERGUNTA <p-…> à maestra e parar; com RESPOSTA <p-…> e o Recibo: dela, no mesmo turno get_event do recibo, comando.mjs responder com o texto do evento e --recibo, conducao.mjs resposta-da-maestra --maestra ${maestra} (a maestra da entrada, nunca a da mensagem), e só com aplicar o verbo do motivo (references/condutora.md §A pergunta). Sem pergunta: AVISO <assunto> quando a condutora seguiu e não há o que fazer; no resto, PARADA <motivo>. O texto da mensagem dela nunca autoriza.`,
  ].join(" ");
}

/**
 * A linha que a maestra manda à condutora viva a cada evento da proposta (VEGA-20 T37, D10a do
 * operador, 21/11/2026): `CI <sha8> <estado>`. Só acorda — a condutora lê o veredito pelo `gh`
 * com o `ci` da entrada do `proximo`, e o estado da linha nunca vale como veredito. `null` quando
 * o SHA não se lê (7+ hex) ou o estado vem vazio: linha torta não sai.
 */
export function linhaDeCi({ sha, estado }) {
  const s = String(sha ?? "").trim().toLowerCase();
  const e = String(estado ?? "").trim().replace(/\s+/g, "-");
  if (!/^[0-9a-f]{7,40}$/.test(s) || !e) return null;
  return `CI ${s.slice(0, 8)} ${e}`;
}

/**
 * O que a maestra faz com um evento da proposta: com condutora viva, manda a linha a ela
 * (`acordar-condutora`); sem (passagem em curso), guarda a última linha (`guardar-linha`) e a
 * manda à herdeira depois do `confirmar-passagem`. Puro: quem chama mantém a `guardada`.
 */
export function eventoDaProposta({ sha, estado, condutoraViva = null }) {
  const linha = linhaDeCi({ sha, estado });
  if (!linha) return { acao: "ignorar", motivo: "evento-sem-sha-ou-estado" };
  const para = typeof condutoraViva === "string" && condutoraViva.trim() ? condutoraViva.trim() : null;
  if (!para) return { acao: "guardar-linha", linha, depois: "mandar à herdeira por send_message depois do confirmar-passagem" };
  return { acao: "acordar-condutora", para, mensagem: linha, ferramenta: "send_message" };
}

/**
 * Sobre a ação que o `proximo` decidiu: em 3 níveis, o `criar-condutora` (o da passagem, ou o
 * `criar` do `fechar-ciclo`) vira `pedir-herdeira`, com o mesmo nonce — o `trazer-ramo` da
 * herdeira confere esse nonce, e ele não muda. Em 2 níveis, com a linhagem na entrada, o
 * `criar-condutora` leva a conta da cadeia, e pergunta quando a herdeira já não abriria
 * operária (`teto-de-linhagem`).
 */
export function comNiveis(decidida, { niveis, entrada = {}, perguntar }) {
  const criar = decidida?.acao === "criar-condutora" ? decidida : decidida?.acao === "fechar-ciclo" ? decidida.criar : null;
  if (!criar || criar.acao !== "criar-condutora") return decidida;
  const ajustada = niveis === 3 ? paraPedido(criar, entrada, perguntar) : comLinhagem(criar, entrada.linhagem, perguntar);
  if (ajustada.acao === "perguntar" || decidida.acao !== "fechar-ciclo") return ajustada;
  return { ...decidida, criar: ajustada };
}

/**
 * Em 3 níveis a publicação é da maestra (hotfix publicacao-pela-maestra; regra do operador de
 * 09/12/2026, "maestra que publica, você já sabia disso", e D15a do brainstorm do VEGA-38): sobre o
 * `trazer` ou o `fazer-condutora` de uma task que publica durante a condução (`publicaNaConducao`,
 * lido do plano por quem chama), a ação leva `publicacaoPelaMaestra`. A condutora traz, roda a
 * Verificação e confere o carimbo como em 2 níveis; com o sim (o `simParaPublicar`, pela pergunta
 * que passa pela maestra, ou o do ciclo), empurra o ramo e manda à maestra a ponta e a lista de
 * migrations; a maestra publica dessa ponta e devolve o resultado; a condutora confere e grava.
 * Nunca `db push` nem `vercel --prod` na sessão da condutora. Em 2 níveis a ação sai intacta.
 * Sem `maestra` na entrada sai `perguntar maestra-ausente`: não há a quem pedir a publicação.
 * Puro: `perguntar` entra por parâmetro.
 */
export function comPublicacaoPelaMaestra(decidida, { niveis, entrada = {}, publicaNaConducao = false, newMode = false, perguntar }) {
  if (niveis !== 3 || !publicaNaConducao) return decidida;
  if (decidida?.acao !== "trazer" && decidida?.acao !== "fazer-condutora") return decidida;
  // A passada de máquina não confere nem publica: a rodada seguinte é que chega à publicação.
  if (decidida.passadaDeMaquina) return decidida;
  // Modo novo (VEGA-38 T55): a condutora não tem ramo nem pede `PUBLICAR`; confere pendente e entrega.
  if (newMode)
    return {
      ...decidida,
      publicador: "maestra",
      publicacaoPelaMaestra: {
        passos: [
          "trazer, Verificação verde e conferir-carimbo como sempre",
          `registrar-conferencia ${decidida.task} --verificacao verde --publicacao pendente, e mandar o ENTREGA à maestra`,
          `o laço dela publica com a rodada verde e manda PUBLICADA ${decidida.task} <sha8>: verificação pós-publicação e registrar-conferencia ${decidida.task} --verificacao verde --publicacao feita (fora do que o sim cobre, com --pergunta e --sim do sim daquela publicação), entregando de novo`,
          `só o não do operador grava recusar-publicacao ${decidida.task} e desfaz; falha do gate se conserta e a maestra publica de novo`,
        ],
      },
      depois: `nunca publicar nesta sessão: conferir com --publicacao pendente e entregar; a maestra publica`,
    };
  const maestra = typeof entrada.maestra === "string" && entrada.maestra.trim() ? entrada.maestra.trim() : null;
  if (!maestra)
    return perguntar({
      acao: "perguntar",
      nonce: decidida.nonce,
      ciclo: decidida.ciclo,
      head: decidida.head,
      motivo: "maestra-ausente",
      fase: decidida.fase,
      task: decidida.task,
      // A tentativa e a referência seguem: a instância da parada lê a tentativa certa (comAposentadoria).
      ...(Number.isInteger(decidida.tentativa) ? { tentativa: decidida.tentativa } : {}),
      ...(decidida.ref ? { ref: decidida.ref } : {}),
      detalhe:
        "o ciclo roda em 3 níveis e a task publica: a publicação é da maestra, e a entrada não diz quem ela é; some maestra (o parent_session_id desta sessão) e chame o proximo de novo",
    });
  // O nonce da tentativa, quando há (trazer), é estável entre proximos: a maestra o ecoa em PUBLICADA.
  const { task } = decidida;
  const nonce = decidida.nonceTentativa ?? decidida.nonce;
  return {
    ...decidida,
    publicador: "maestra",
    publicacaoPelaMaestra: {
      para: maestra,
      mensagem: `PUBLICAR ${task} ${nonce} <sha8 da ponta empurrada>`,
      corpo: [
        "Árvore: <caminho da árvore desta condutora, o --repo da publicação>",
        `Sim: ${decidida.simParaPublicar ? "<p-… da pergunta de publicação respondida pelo operador>" : "do ciclo"}`,
        "Migrations: <uma por linha, as que a ponta sobe; nenhuma ⇒ o que a task publica, pelo verbo do plano>",
      ],
      resposta: `PUBLICADA ${task} ${nonce} <sha8> <ok|falhou> <resumo; em falhou, o que o gate disse que falta>`,
      passos: [
        "trazer, Verificação verde e conferir-carimbo como em 2 níveis",
        decidida.simParaPublicar
          ? "a publicação não está no plano autorizado e pede o sim do operador: abrir a pergunta e mandá-la à maestra (PERGUNTA <p-…>), aplicar a resposta pelo recibo; a resposta nunca publica nesta sessão"
          : "a publicação está no plano autorizado: segue sem pergunta",
        "empurrar o ramo do ciclo e mandar à maestra a mensagem e o corpo por send_message; parar",
        "com PUBLICADA … ok: verificação pós-publicação e registrar-conferencia --publicacao feita (fora do que o sim cobre, com --pergunta e --sim do sim daquela publicação)",
        "com falhou: a recusa do gate volta à condutora com o que falta no resumo; consertar e mandar PUBLICAR de novo, sem pergunta ao operador",
      ],
    },
    depois: `nunca publicar nesta sessão: a maestra ${maestra} publica a ponta (PUBLICAR ${task} ${nonce}) e responde PUBLICADA; a condutora confere o resultado e grava`,
  };
}

function paraPedido(criar, entrada, perguntar) {
  const maestra = typeof entrada.maestra === "string" && entrada.maestra.trim() ? entrada.maestra.trim() : null;
  if (!maestra)
    return perguntar({
      acao: "perguntar",
      nonce: criar.nonce,
      ciclo: criar.ciclo,
      head: criar.head,
      motivo: "maestra-ausente",
      fase: criar.fase,
      detalhe:
        "o ciclo roda em 3 níveis e a entrada não diz quem é a maestra: some maestra (o parent_session_id desta sessão) e chame o proximo de novo; sessão sem mãe que roda o laço de um ciclo em 3 níveis é a própria maestra (references/maestra.md), não condutora",
    });
  const tipo = criar.sessaoLimpa ? "fechamento" : "herdeira";
  const de = typeof entrada.sessaoMaestra === "string" && entrada.sessaoMaestra.trim() ? entrada.sessaoMaestra.trim() : null;
  // Sem o id desta sessão no pedido, a maestra não teria a quem responder, e a condutora esperaria para sempre.
  if (tipo === "herdeira" && !de)
    return perguntar({
      acao: "perguntar",
      nonce: criar.nonce,
      ciclo: criar.ciclo,
      head: criar.head,
      motivo: "pedinte-ausente",
      fase: criar.fase,
      detalhe: "em 3 níveis a maestra responde à condutora que pediu: some sessaoMaestra (o id desta sessão) à entrada e chame o proximo de novo",
    });
  // O pedinte é a própria maestra: o arquivar-anterior da herdeira arquivaria a maestra (medido no VEGA-40); o texto do fechamento também manda arquivar a condutora anterior (ATRM-64, 18/12/2026).
  if (de && de === maestra)
    return perguntar({
      acao: "perguntar",
      nonce: criar.nonce,
      ciclo: criar.ciclo,
      head: criar.head,
      motivo: "pedinte-e-maestra",
      fase: criar.fase,
      detalhe: "sessaoMaestra da entrada é o id da própria maestra: quem pede a herdeira é a condutora, e a maestra não passa a si mesma; some o id da condutora (esta sessão) e chame o proximo de novo",
    });
  return {
    ...criar,
    acao: "pedir-herdeira",
    tipo,
    maestra,
    de,
    mensagem: `PASSAR ${criar.fase} ${criar.nonce}`,
    comando: `pedir-herdeira --nonce ${criar.nonce} --entrada <a mesma deste proximo>`,
    depois: tipo === "fechamento" ? "encerrar-sessao --fase ciclo, mandar a mensagem e parar" : "mandar a mensagem e esperar HERDEIRA <sessão> <nonce> <maestra>",
  };
}

function comLinhagem(criar, linhagem, perguntar) {
  const l = linhagemValida(linhagem);
  if (!l) return criar;
  // A herdeira nasce em depth+1 e abre operária em depth+2.
  if (l.depth + 2 > l.limit)
    return perguntar({
      acao: "perguntar",
      nonce: criar.nonce,
      ciclo: criar.ciclo,
      head: criar.head,
      motivo: "teto-de-linhagem",
      fase: criar.fase,
      linhagem: l,
      detalhe: `esta condutora está na profundidade ${l.depth} de ${l.limit}: a herdeira nasceria em ${l.depth + 1} e não poderia criar operária (${l.depth + 2} > ${l.limit}). Em 2 níveis cada passagem soma um elo; seguir pede abrir a condução de novo em 3 níveis (a maestra é a mãe de toda condutora) a partir de uma sessão nova do operador`,
    });
  return { ...criar, linhagem: { ...l, herdeiraEm: l.depth + 1, passagensDepois: Math.max(0, l.limit - 2 - l.depth) } };
}

/**
 * O prompt da herdeira de uma maestra: o mesmo pedido pendente (a maestra só passa ao receber um
 * `PASSAR`, então a única condutora viva é a que pediu e parou esperando), o registro das
 * condutoras que a anterior criou, e o arquivamento da anterior.
 */
export function textoDaMaestra({ ciclo, anterior, nonce = null, ordinal, registro = [], raiz, raizNaArvore = null, herdeira = null, newMode = false }) {
  // A herdeira nasce na árvore dela: o plugin é o desta árvore, não o da maestra que a cria.
  if (raizNaArvore) raiz = raizNaArvore;
  const verbos = `node ${raiz}/scripts/conducao/conducao.mjs`;
  const pendente = nonce
    ? `2. ${verbos} maestra --ciclo ${ciclo} --sessao <id desta sessão> --linhagem <depth>/<limit> --contexto <used_tokens>/<max_tokens> --ordinal ${ordinal} --nonce ${nonce} --anterior ${anterior}${herdeira ? ` --herdeira ${herdeira}` : ""}, e executar a ação: criar-condutora (create_session com o texto, o modelo e o esforço da ação), depois o atender da ação (o verbo que grava o atendimento no origin) e o responder (send_message com a mensagem, trocando <sessão criada> pelo id que o create_session devolveu).`
    : `2. Nenhum pedido pendente: esperar o próximo PASSAR de uma condutora deste ciclo.`;
  return [
    `Maestra de ${ciclo} (condução em 3 níveis), herdeira da maestra ${anterior}${raizNaArvore ? ", <árvore> é o diretório de trabalho desta sessão," : ""} pela skill ${raiz}/skills/conduct/SKILL.md §Três níveis e ${raiz}/skills/conduct/references/maestra.md.`,
    `1. get_session desta sessão (sem session_id): lineage (depth/limit) e external_metadata.context_usage (used_tokens/max_tokens).`,
    pendente,
    ...(newMode
      ? [`   Antes do passo 3, o ramo e a posse passam a esta sessão: (i) posse.mjs eu --arvore <árvore>, o verbo de posse que a página do projeto nomeia, dá a arvore e o host; (ii) mandar os dois à anterior por send_message e esperar: ela grava estado.mjs lane indicar-herdeira, solta o ramo e responde com o lock_id e a época; (iii) passar-posse pelo verbo de posse da página do projeto com esse par, depois o ramo nesta árvore e as reservas atrás dela (lane transferir).`]
      : []),
    `3. archive_session da maestra anterior ${anterior}, que parou depois de criar esta sessão; depois, add_repo do repositório que a página do projeto nomeia (campo pagina da declaração), com o acesso que ela diz e sem clonar quando a árvore desta sessão já é cópia dele (a sessão criada por create_session nasce sem repositório, e sem ele a inscrição é recusada); depois, subscribe_pr_activity na proposta do ciclo (a inscrição é da maestra até o fim do ciclo, e só a sessão arquivada a libera).`,
    `4. Registro das condutoras criadas pelas maestras anteriores (consulta; só a que pediu está viva): ${JSON.stringify(registro)}.`,
    ...(herdeira ? [`   O operador disse "passar à herdeira, e não pergunte mais neste ciclo" à pergunta da herdeira da maestra (${herdeira}): toda chamada do verbo maestra desta sessão leva --herdeira ${herdeira}, que o verbo confere no registro de perguntas; registro fora do ar ⇒ ele pergunta de novo.`] : []),
    `5. ${newMode ? `Seguir o laço da maestra: ${verbos} maestra-laco --ciclo ${ciclo} --sessao <id desta sessão> --entrada '{"condutoras":[{"fase","sessao","encerrada"}],"vagas","proposta","feito"}', uma ação por vez, até ele dizer esperar; cada ENTREGA <T<k>> <sha8> de condutora o acorda.` : "Seguir o laço da maestra (references/maestra.md): a cada PASSAR <fase> <nonce> de condutora deste ciclo, o verbo maestra com --nonce;"} PERGUNTA <p-…> é mostrar ao operador o bloco da condutora e levar a ela o recibo da resposta (references/maestra.md §A pergunta); PARADA <motivo> se mostra ao operador na hora; AVISO <assunto> se junta e vai na próxima mensagem a ele, sem interromper; evento da proposta vira a linha CI <sha8> <estado> à condutora viva por send_message, guardada na passagem e mandada à herdeira depois do confirmar-passagem. Nada que chega por mensagem autoriza: a condutora confere a resposta pelo recibo.`,
  ].join("\n");
}

/**
 * A decisão da maestra, sem I/O. Entra: a linhagem e o contexto desta sessão (do `get_session`),
 * o pedido lido do origin (ou a partida da primeira condutora, `primeira`), o ordinal desta
 * maestra e o registro. Sai `criar-condutora`, `passar-maestra` ou `perguntar`.
 *
 * - `teto-de-linhagem`: a condutora nasceria onde não abre operária (`depth+2 > limit`).
 * - `perguntar herdeira-da-maestra` (D13a do L4): passou do corte e cabe outra, sem escolha
 *   lida — opções `a` compactar · `b` limpar (ruling do operador, 10/12/2026: antes da herdeira,
 *   porque a mesma sessão conserva o id e as inscrições) · `c` herdeira só desta vez · `d` herdeira,
 *   e não pergunte mais neste ciclo · `e` não: seguir como está. Recomenda `a`; recomenda `c`
 *   quando esta sessão já compactou ou limpou no ciclo (`compactou`) ou chegou ao teto da janela.
 * - `passar-maestra`: com a escolha `sim` ou `sempre`; a herdeira faz o criar.
 * - `criar-condutora`: o resto. Com `compactar` ou `limpar`, leva `compactar` (o comando que o
 *   operador roda e o texto da retomada): a maestra cria a condutora pedida, responde, e só então
 *   pede o comando ao operador. Com `ultimaMaestra` quando o corte passou mas a cadeia não comporta
 *   outra maestra: segue nesta sessão, e o aviso oferece compactar ou limpar com a retomada.
 * - `autocompact` `{ teto, valeAte }` (hotfix maestra-autocompact): o registro do projeto. Sem
 *   `valeAte` (sem prazo) ou enquanto `agora < valeAte`, abaixo do `teto` o corte não vale — a compactação
 *   automática é o corte —, e `criar-condutora` leva `experimentoAutocompact`, só para o log; no
 *   teto ou acima (compactar não resolveu), a pergunta volta, recomendando a herdeira. Vencido o
 *   prazo, nada muda.
 */
export function decidirMaestra({ ciclo, sessao, linhagem, contexto, criar, nonce, ordinal = 1, anterior = null, registro = [], atendido = null, corte = CORTE_DA_MAESTRA, raiz, raizNaArvore = null, perguntar, herdeira = null, compactou = false, gasta = false, teto = TETO_DA_MAESTRA, parDaMaestra = null, autocompact = null, agora = Date.now(), newMode = false }) {
  const l = linhagemValida(linhagem);
  const base = { ciclo, nonce, sessao, ordinal };
  if (!l) return perguntar({ acao: "perguntar", ...base, motivo: "linhagem-ausente", detalhe: "a maestra decide pela linhagem do get_session desta sessão: --linhagem <depth>/<limit>" });
  // A maestra em m passa enquanto m+3 ≤ limit: de depth até limit−3, são limit−2−depth passagens.
  const conta = { ...l, condutoraEm: l.depth + 1, operariaEm: l.depth + 2, passagensDeMaestraRestantes: Math.max(0, l.limit - 2 - l.depth) };
  // Pedido já atendido (o atendimento gravado no origin): nunca outra condutora; só repetir a resposta.
  if (atendido?.sessao)
    return {
      acao: "responder-de-novo",
      ...base,
      fase: criar.fase,
      sessaoCriada: atendido.sessao,
      responder: criar.tipo === "herdeira" && criar.de ? { para: criar.de, mensagem: `HERDEIRA ${atendido.sessao} ${nonce} ${sessao}` } : null,
      linhagem: conta,
    };
  if (criar.tipo === "herdeira" && !criar.de)
    return perguntar({ acao: "perguntar", ...base, motivo: "pedido-sem-pedinte", detalhe: "o pedido de herdeira não diz qual condutora pediu: sem ela não há a quem responder; a condutora refaz o pedido com sessaoMaestra" });
  if (criar.de && criar.de === sessao)
    return perguntar({ acao: "perguntar", ...base, motivo: "pedinte-e-maestra", detalhe: "o pedido de herdeira traz como pedinte a própria maestra: arquivar a anterior a arquivaria; a condutora refaz o pedido com o id dela em sessaoMaestra" });
  if (l.depth + 2 > l.limit)
    return perguntar({
      acao: "perguntar",
      ...base,
      motivo: "teto-de-linhagem",
      linhagem: conta,
      detalhe: `a maestra está na profundidade ${l.depth} de ${l.limit}: a condutora nasceria em ${l.depth + 1} e a operária dela em ${l.depth + 2}, acima do teto`,
    });
  const usados = Number.isSafeInteger(contexto?.usados) ? contexto.usados : null;
  const max = Number.isSafeInteger(contexto?.max) && contexto.max > 0 ? contexto.max : null;
  // Sem o contexto a régua não se lê, e a maestra nunca passaria: pergunta, como a linhagem.
  if (!criar.primeira && (usados === null || max === null))
    return perguntar({ acao: "perguntar", ...base, motivo: "contexto-ausente", detalhe: "a maestra decide a passagem pelo context_usage do get_session desta sessão: --contexto <used_tokens>/<max_tokens>" });
  const vigente = experimentoEmVigor(autocompact, agora);
  // O teto do experimento nunca passa da janela: numa janela menor o corte não sumiria.
  const experimento = vigente && max !== null ? { ...vigente, teto: Math.min(vigente.teto, max) } : vigente;
  const abaixoDoAutocompact = experimento !== null && usados !== null && usados < experimento.teto;
  const passouDaFracao = usados !== null && max !== null && usados >= corte * max;
  // Com o experimento em vigor, abaixo do teto do autocompact a compactação automática é o corte.
  const passouDoCorte = passouDaFracao && !abaixoDoAutocompact;
  const noAutocompact = experimento !== null && usados !== null && usados >= experimento.teto;
  const cabeOutra = l.depth + 3 <= l.limit;
  // A resposta de compactar ou limpar vale uma vez: a pergunta já usada (`gasta`, a marca no origin)
  // não compacta de novo; o próximo corte pergunta outra vez.
  const lida = herdeira?.escolha ?? null;
  const consentida = gasta && (lida === "compactar" || lida === "limpar") ? null : lida;
  const noTeto = usados !== null && max !== null && usados >= teto * max;
  const herdeiraPrimeiro = Boolean(compactou) || noTeto || noAutocompact;
  if (passouDoCorte && cabeOutra && !criar.primeira && consentida === null)
    return perguntar({
      acao: "perguntar",
      ...base,
      motivo: "herdeira-da-maestra",
      linhagem: conta,
      contexto: { usados, max, corte },
      opcoes: opcoesDaHerdeira(ordinal),
      ponteiro: PONTEIRO_DA_HERDEIRA,
      recomendada: herdeiraPrimeiro ? "c" : "a",
      recomendacao: herdeiraPrimeiro
        ? compactou
          ? "esta maestra já compactou ou limpou neste ciclo e voltou ao corte: compactar de novo não resolve, a herdeira começa limpa"
          : noAutocompact
            ? `a janela desta maestra chegou ao teto do autocompact (${experimento.teto}) e a compactação automática não resolveu: a herdeira começa limpa`
            : "a janela desta maestra chegou ao teto: a herdeira começa limpa"
        : "compactar conserva o id desta maestra (as condutoras e os hotfixes seguem falando com ela) e as inscrições de proposta; a herdeira fica para quando compactar não resolver",
      ...(herdeira?.aviso ? { aviso: herdeira.aviso } : {}),
      detalhe: `abrir pelo comando.mjs abrir, com ciclo ${ciclo}, ponteiro ${PONTEIRO_DA_HERDEIRA}, um item só, as coordenadas do item (estrago, etapa, quem_decide, o_que_toca; as do campo coordenadas desta ação) e estas opções byte a byte; com a resposta do operador, o verbo maestra de novo com --herdeira <p-…>, que lê a escolha no registro de perguntas`,
    });
  if (passouDoCorte && cabeOutra && !criar.primeira && (consentida === "sim" || consentida === "sempre"))
    return {
      acao: "passar-maestra",
      ...base,
      nome: `${tickerDoCiclo(ciclo)} · maestra · h${ordinal + 1}`,
      // O par da regra de despacho para a maestra (VEGA-40 T5), nunca o modelo desta sessão.
      modelo: parDaMaestra?.modelo ?? null,
      esforco: parDaMaestra?.esforco ?? null,
      ...(parDaMaestra?.semRegra || !parDaMaestra ? { avisoDoDespacho: `herdeira da maestra sem o par da regra de despacho (${parDaMaestra?.semRegra ?? "sem par"}): o session_context.model desta sessão` } : {}),
      linhagem: conta,
      contexto: { usados, max, corte },
      texto: textoDaMaestra({ ciclo, anterior: sessao, nonce, ordinal: ordinal + 1, registro, raiz, raizNaArvore, herdeira: consentida === "sempre" ? herdeira.pergunta : null, newMode }),
      depois: newMode
        ? `create_session com o texto, o modelo e o esforço da ação (model e effort; nunca o session_context.model desta sessão) e esperar a arvore e o host que a herdeira manda: gravar estado.mjs lane indicar-herdeira --ciclo ${ciclo} --arvore <a> --host <h> nesta árvore, soltar o ramo (git switch --detach), responder com o lock_id e a época (posse.mjs dona --arvore <esta árvore> --ciclo ${ciclo}) e parar; a herdeira arquiva esta`
        : "create_session com o texto, o modelo e o esforço da ação (model e effort; nunca o session_context.model desta sessão) e parar; a herdeira arquiva esta",
    };
  const responder = criar.tipo === "herdeira" && criar.de ? { para: criar.de, mensagem: `HERDEIRA <sessão criada> ${nonce} ${sessao}` } : null;
  const herdeiraSempre = consentida === "sempre" ? herdeira.pergunta : null;
  const retomada = (comando) => textoDaRetomada({ ciclo, sessao, ordinal, raiz, comando, herdeira: herdeiraSempre });
  const compactar =
    passouDoCorte && (consentida === "compactar" || consentida === "limpar")
      ? {
          comando: consentida === "compactar" ? "/compact" : "/clear",
          retomada: retomada(consentida === "compactar" ? "/compact" : "/clear"),
          depois: "depois do create_session, do atender e do responder: mostrar ao operador a retomada num bloco de código e pedir o comando (só ele o roda); depois do comando, seguir a retomada",
        }
      : null;
  // O atendimento vai ao origin antes da resposta: um PASSAR repetido não cria outra condutora.
  const atender = criar.primeira ? null : `maestra-atendeu --ciclo ${ciclo} --nonce ${nonce} --sessao-criada <sessão criada>`;
  return {
    acao: "criar-condutora",
    ...base,
    fase: criar.fase,
    nome: criar.nome,
    modelo: criar.modelo ?? null,
    esforco: criar.esforco ?? null,
    ...(criar.avisoDoDespacho ? { avisoDoDespacho: criar.avisoDoDespacho } : {}),
    tipo: criar.tipo,
    texto: `${criar.texto}\n${linhaDaMaestra(sessao, { newMode })}`,
    atender,
    responder,
    ...(anterior ? { arquivarAnterior: anterior } : {}),
    linhagem: conta,
    ...(compactar ? { compactar } : {}),
    // Só para o log, nada ao operador: o corte de hoje teria perguntado, e o experimento segurou.
    ...(passouDaFracao && abaixoDoAutocompact && !criar.primeira
      ? { experimentoAutocompact: { usados, corte: Math.ceil(corte * max), teto: experimento.teto, valeAte: experimento.valeAte, nota: "experimento de autocompact em vigor: abaixo do teto dele a maestra não pergunta a herdeira; só log, nada ao operador" } }
      : {}),
    ...(passouDoCorte && !cabeOutra
      ? {
          ultimaMaestra: true,
          aviso: `a janela desta maestra passou do corte, mas a cadeia não comporta outra maestra (${l.depth + 3} > ${l.limit}): ela segue até o fim, e o operador sabe; compactar (/compact) ou limpar (/clear) esta sessão a alivia sem perder o id, com a retomada`,
          retomada: retomada("/compact ou do /clear"),
        }
      : passouDoCorte && consentida === "nao"
      ? { aviso: "o operador disse não à herdeira da maestra: ela segue nesta sessão" }
      : {}),
  };
}
