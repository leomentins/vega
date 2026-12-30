/**
 * Botões do loop da condução — a ÚNICA fonte de botão que o código
 * da condução lê (D-VEGA22-24). Cada botão traz valor, origem e o sinal medido
 * que o faz mudar; o contrato vivo que os cita é `skills/conduct/references/contrato.md`
 * (bumpado na T18 com a medição da F3 em mãos).
 *
 * Ajustar aqui, nunca no ponto de uso: botão espalhado é botão que ninguém
 * acha quando a oferta (teto, capacidade da ponte) ou a demanda (o que pede
 * o operador) muda.
 */
export const BOTOES = Object.freeze({
  /**
   * Teto de filhas quando a entrada da maestra não traz o da ponte.
   * Origem: `--capacity 16` da ponte de filhas (`systemctl show` de 15/10,
   * §2.2#14 do plano de origem da condução), mantido quando ela foi aposentada
   * (decisions/filha-herdeira-da-maestra): a filha nasce na ponte do operador
   * (`instalar-ponte.sh`, `--capacity 64`), que divide a capacidade com a
   * maestra e as sessões do operador — 16 filhas + maestra cabem com folga.
   * Muda quando: a capacidade da ponte do operador baixar de teto + maestra +
   * sessões do operador, ou a condução pedir mais largura que isto.
   */
  tetoFilhasPadrao: 16,

  /**
   * Largura do ciclo quando o plano não a declara (plano anterior à T5).
   * Origem: leitura conservadora da T5 (`DECLARACOES_PADRAO.largura`) — o
   * plano velho nunca disse que suas tasks rodam juntas.
   * Muda quando: nunca para cima sem declaração do plano; é o piso seguro.
   */
  larguraPadrao: 1,

  /**
   * Falhas de ambiente (`--coberta ambiente`) de uma task antes de o `proximo`
   * parar e perguntar (`teto-de-falhas-ambiente`). A tentativa encerrada por
   * pergunta respondida com re-plano (`--coberta pergunta`) não entra aqui nem
   * no teto de trabalho (ATRM-54 F4). Não somam ao teto de 2 do
   * trabalho, mas ambiente que cai três vezes na mesma task não é acaso.
   * Origem: ATRM-51 F0 (22/10/2026) — a T3 caiu 2 vezes por ambiente antes de
   * passar; a 3ª no mesmo lugar pede o operador, não outra tentativa.
   * Muda quando: um ciclo conduzido medir ambiente legítimo caindo 3+ vezes.
   */
  tetoFalhasAmbiente: 3,

  /**
   * Minutos de silêncio da filha caída (`status_bucket` `FAILED`, sem aviso)
   * depois da mensagem da maestra (`cutucar`) antes de a vigia contar falha
   * de ambiente e reabrir a tentativa (T18 do VEGA-29, sota E2.B2: a sessão
   * servida pela ponte que cai volta com uma mensagem, sem reiniciar a ponte).
   * Origem: a queda passageira medida da ponte (VEGA-37 T3,
   * `notes/medicao-vigia-T3.md`: 2 reinícios no journal da unidade, 45 s e
   * 294 s, máximo arredondado a 5 min) — 10 min é o dobro do máximo medido;
   * a filha que volta responde no turno seguinte, em segundos.
   * Muda quando: um ciclo conduzido medir a filha cutucada voltando depois
   * disto, ou a série de quedas que a vigia grava (`queda`, T21) passar de 5 min.
   */
  silencioFilhaCaidaMin: 10,

  /**
   * Minutos de silêncio da condutora caída (`status_bucket` `FAILED`) depois
   * da mensagem da maestra (`cutucar`, `proximo --nivel maestra`) antes de a
   * maestra perguntar ao operador (`perguntar condutora-caida`, situação
   * `caida`) em vez de esperar sem prazo (T39 do VEGA-29, no molde da T18).
   * Origem: a mesma medição de `silencioFilhaCaidaMin` (queda passageira da
   * ponte, máximo 5 min, VEGA-37 T3) — a condutora é uma sessão servida pela
   * mesma ponte, e volta com a mensagem no turno seguinte.
   * Muda quando: um ciclo conduzido medir a condutora cutucada voltando depois
   * disto, ou a pergunta saindo com a condutora ainda a caminho de voltar.
   */
  silencioCondutoraCaidaMin: 10,

  /**
   * Prazo de uma task sem `**Prazo:**` declarado, em minutos.
   * Origem: nasceu chute do plano de origem da condução; a VEGA-37 T3 mediu a
   * duração da operária em curso (393 tentativas de 9 ciclos,
   * `notes/medicao-vigia-T3.md`): p95 36 min, p99 124 min — 120 fica entre
   * os dois (acima de mais de 95% das tentativas medidas, abaixo do p99).
   * Muda quando: a amostra crescer e o p95 da operária em curso passar de 120,
   * ou a vigia (T21) medir mais de 5% das tentativas estourando o prazo sem queda.
   */
  prazoPadraoMin: 120,

  /**
   * Minutos depois do push de fim de fase sem run do CI nascer para o
   * `conducao.mjs ci` decidir "sem run" e avisar o operador com o estado de
   * mesclagem da proposta (proposta `CONFLICTING` não gera run —
   * `veredito-de-ci.md` item 1).
   * Origem: a F0 do plano de origem da condução mediu o run nascendo no mesmo minuto do push
   * (`minutos_ate_o_run_nascer: 0`, `notes/premissas-f0.md`); 15 é folga
   * para fila do GitHub, não medição.
   * Muda quando: a T18 medir run nascendo depois disto em proposta saudável.
   * Não se aplica a projeto sem CI (`ci: false` no adaptador, T15): ali a
   * fase fecha pela Verificação da última tarefa e nenhum run é esperado.
   */
  prazoRunCiMin: 15,

  /**
   * Prazo, em minutos desde a criação da herdeira, para ela confirmar a
   * passagem (VEGA-37 T16, ordem da troca). Passado o prazo sem confirmação,
   * cada lado decide pela época: parada, a anterior retoma; subida, a anterior
   * para e avisa o operador.
   * Origem: p95 do tempo de partida de uma condutora, 59 min (44 partidas,
   * `notes/medicao-passagem-T4.md` do VEGA-37; p50 0,8 min, a cauda é de
   * sessão retomada depois de espera), com margem declarada de 50% sobre ele
   * (59 × 1,5 = 88,5, arredondado para cima): a herdeira que parte na cauda
   * ainda tem o trazer, a posse e a inscrição pela frente.
   * Muda quando: a amostra passar de 44 partidas e o p95 mudar, ou uma
   * passagem medida confirmar depois do prazo com a herdeira saudável.
   */
  prazoConfirmacaoPassagemMin: 89,

  // ── vigia por estado (VEGA-37 T21, D-VEGA37-5 e D-VEGA37-10) ──────────────
  // Lidos por `vigia.mjs`. O prazo de cada estado é o p99 medido na T3
  // (`notes/medicao-vigia-T3.md` do VEGA-37: 9 ciclos, 9.621 linhas de log,
  // 17 dias) mais a margem da queda passageira (máximo medido, 5 min), na
  // opção que o operador escolheu na T6 (decisão 6c, `notes/teto-de-avisos-T6.md`).
  // Pergunta aberta ao operador não tem prazo: esperar o operador não é queda.

  /**
   * Prazo de silêncio com operária em curso (da abertura da tentativa ao aviso).
   * Origem: p99 124 min (393 intervalos, T3) + 5 min de queda passageira = 129.
   * Muda quando: o p99 da série de `vida` com estado `operaria` sair de
   * 124 min, ou a queda passageira medida pelos eventos `queda` passar de 5 min.
   */
  prazoOperariaEmCursoMin: 129,

  /**
   * Prazo de silêncio com CI em curso (duração do run do workflow no GitHub).
   * Origem: p99 61 min (137 runs terminais, T3) + 5 min de queda passageira = 66.
   * Muda quando: o p99 da duração dos runs de `ciclo-*` sair de 61 min.
   */
  prazoCiEmCursoMin: 66,

  /**
   * Prazo de silêncio com a condutora trabalhando sem nada aberto.
   * Origem: p99 47 min (989 fatias de até 4 h, T3) + 5 min de queda passageira = 52.
   * Muda quando: o p99 da série de `vida` com estado `livre` sair de 47 min.
   */
  prazoCondutoraLivreMin: 52,

  /**
   * Fração do prazo do estado em que a condutora grava o próximo sinal de
   * vida: nem antes de `fracaoSinalDeVidaMin` (enche o log e o despertador),
   * nem depois de `fracaoSinalDeVidaMax` (o prazo vence antes do sinal).
   * Origem: fonte externa, validação SOTA do VEGA-37 (2.B2, duas fontes,
   * `notes/sota-validation-20261113.md`): Kubernetes renova a posse na metade
   * do prazo ("renewal every leaseDurationSeconds ÷ 2"); Temporal limita o
   * heartbeat a 0,8 do timeout ("heartbeatTimeout * 0.8").
   * Muda quando: a vigia medir aviso falso de sinal gravado dentro da janela
   * (o sinal chegou, mas depois do prazo).
   */
  fracaoSinalDeVidaMin: 0.5,
  fracaoSinalDeVidaMax: 0.8,

  /**
   * Fator do intervalo entre avisos repetidos da mesma queda: o primeiro sai
   * quando o prazo vence, e cada seguinte espera o intervalo anterior vezes este.
   * Origem: fonte externa, validação SOTA do VEGA-37 (2.B1, `[single-source]`):
   * RFC 6298 §5.5, "The host MUST set RTO <- RTO * 2 ("back off the timer")".
   * Muda quando: o operador disser que o aviso repetido chega espaçado demais
   * (ou cedo demais) para a queda que ele ainda não atendeu.
   */
  dobraDoAviso: 2,

  /**
   * Teto de avisos da vigia ao operador por dia `America/Sao_Paulo`, somados
   * todos os ciclos. Alcançado o teto, a queda segue no log e o aviso espera o
   * dia seguinte.
   * Origem: decisão 6c do operador na T6 do VEGA-37 (`teto-avisos-por-dia: 2`,
   * `notes/teto-de-avisos-T6.md`), sobre o pior caso de ~0,65 aviso falso por
   * dia que a T3 mediu com os prazos no p99 + 5 min.
   * Muda quando: o operador fixar outro teto, ou a contagem real de avisos por
   * dia (eventos `aviso-da-vigia`) bater o teto em dia sem queda real.
   */
  tetoAvisosPorDia: 2,

  /**
   * Minutos entre o aviso de uma pergunta aberta ao operador e o primeiro
   * lembrete dela; cada lembrete seguinte espera o anterior vezes
   * `dobraDoAviso` (4 h, 8 h, 16 h…). A pergunta nova avisa na hora.
   * Origem: hotfix vigia-de-fora-avisa-pergunta (D65a do LABS-23, 28/11/2026):
   * um aviso por pergunta, e a que fica aberta meio expediente lembra uma vez.
   * Muda quando: o operador disser que o lembrete chega cedo ou tarde demais.
   */
  lembretePerguntaMin: 240,

  /**
   * Teto de avisos de pergunta aberta por dia `America/Sao_Paulo`, POR CICLO
   * (pergunta em laço num ciclo não cala a de outro) — próprio, fora de `tetoAvisosPorDia`: a pergunta é o
   * que o operador mais precisa ver, e queda que gastou o teto do dia não a
   * cala; nem o aviso de pergunta gasta o teto das quedas. O teto só barra
   * laço (pergunta que troca de id a cada checagem), não o dia normal.
   * Origem: hotfix vigia-de-fora-avisa-pergunta (D65a do LABS-23, 28/11/2026).
   * Muda quando: um dia real de condução bater o teto com perguntas legítimas.
   */
  tetoAvisosPerguntaPorDia: 8,

  /**
   * Avisos que uma mesma pergunta aberta manda ao todo: o primeiro e um
   * lembrete. Depois ela segue na caixa de perguntas, sem tocar o celular.
   * Origem: avisos de dezembro no log da condução (23/12/2026, hotfix
   * vega-aviso-so-verdadeiro): 221 perguntas avisadas, 187 resolvidas no 1º
   * aviso e 26 no 2º; das 8 que passaram do 2º, uma levou 8 avisos em 20 dias
   * sem andar. Pedido do operador no mesmo dia: só o verdadeiro e relevante.
   * Muda quando: uma pergunta viva ficar esquecida depois do lembrete.
   */
  tetoAvisosPorPergunta: 2,

  /**
   * Carência do primeiro aviso de pergunta aberta (D-VEGA42-9): a pergunta que
   * segue aberta depois deste tempo avisa; a que o operador responde antes
   * não precisava do aviso. Só o primeiro aviso espera; o lembrete segue o
   * `lembretePerguntaMin`.
   * Origem: `.agents/ciclo/vega/closed/VEGA-42-passe-que-conserta/notes/linha-de-base-T2.md`,
   * bloco "Carência do primeiro aviso de pergunta aberta" (19/12/2026, T2 do
   * VEGA-42): p50 do tempo de resposta das perguntas avulsas, 7,9 min nos cinco
   * ciclos (n 82) e 7,8 em dezembro (n 122), arredondado para cima ao minuto.
   * Muda quando: o p50 das avulsas passar de 8 min em duas medidas seguidas.
   */
  carenciaPerguntaMin: 8,

  /**
   * Janela de agrupamento (min): as perguntas abertas cuja abertura cai dentro
   * desta distância da primeira do grupo sobem num aviso só (D-VEGA42-5).
   * Origem: `.agents/ciclo/vega/closed/VEGA-42-passe-que-conserta/notes/linha-de-base-T2.md`,
   * bloco "Janela de agrupamento de perguntas abertas" (19/12/2026, T2 do
   * VEGA-42): p90 do intervalo entre a primeira e a última abertura dos lotes
   * respondidos em dezembro (n 23), 2,4 min, arredondado para cima ao minuto.
   * Muda quando: a F3 medir aviso agrupado que o operador respondeu em separado.
   */
  janelaAgrupamentoPerguntaMin: 3,

  /**
   * Teto de avisos da vigia por OPERADOR por dia `America/Sao_Paulo`, somados
   * todos os ciclos e as duas espécies (queda e pergunta); passado o teto, o
   * aviso espera o dia seguinte e fica no log. Soma-se ao teto por ciclo.
   * Origem: `.agents/ciclo/vega/closed/VEGA-42-passe-que-conserta/notes/linha-de-base-T2.md`,
   * bloco "Teto de avisos por operador por dia" (19/12/2026, T2 do VEGA-42):
   * p75 diário dos 258 avisos de dezembro (19 dias), 19; o p90 (24) é o máximo e não cortaria dia nenhum.
   * Muda quando: um dia passar de 19 avisos já com o agrupamento ligado.
   */
  tetoAvisosPorOperadorPorDia: 19,

  /**
   * Prioridade do aviso no celular (escala de 1 a 5 do ntfy, 3 é o padrão),
   * pela espécie da pergunta: a que para a fase inteira soa acima da que para
   * uma task, e o lembrete de pergunta já avisada desce abaixo das duas.
   * Origem: fonte externa, documentação do ntfy ("Message priority", 19/12/2026,
   * T16 do VEGA-42): 5 max, 4 high, 3 default, 2 low, 1 min; high vibra e
   * low não soa. A medida de dezembro não separa espécie, então os degraus são
   * os vizinhos do padrão, sem número próprio.
   * Muda quando: o operador disser que o aviso da fase soa igual ao da task, ou que o lembrete soa demais.
   */
  prioridadePerguntaDaFase: 4,
  prioridadePerguntaDaTask: 3,
  prioridadeLembrete: 2,

  /**
   * Consertos automáticos da cauda de protocolo por espécie e por fase
   * (D-VEGA42-2): marcador da tentativa sobrescrito, posse alheia transitória e
   * trazida sem conferência tentam de novo até este teto; no seguinte a condução
   * pergunta como antes.
   * Origem: ocorrências por (ciclo, motivo) das paradas de protocolo desde a
   * base de 20/11/2026, 30 ciclos do log, p90 = 2 e máximo 2 (linha de base
   * `notes/linha-de-base-T2.md`, bloco "Teto de consertos de protocolo", 19/12/2026,
   * T2 do VEGA-42). A contagem da fase é no máximo a do ciclo.
   * Muda quando: um ciclo conduzido tiver uma espécie de protocolo com 3 ou mais
   * ocorrências numa fase.
   */
  tetoConsertoDeProtocolo: 2,

  // Publicação, caminhos clínicos e telas dos Steps são do projeto: vêm do
  // código do adaptador (`publicacao`, `caminhosProtegidos`,
  // `telasProtegidasDosSteps`, `foraDasTelasDosSteps`; T20).

  /**
   * Superfícies de instrução: o que a maestra (ou o harness dela) lê como
   * instrução ou permissão no turno seguinte — settings, skills, regras,
   * agentes, `AGENTS.md`, MCP e o que decide CI e revisão. Trabalho de filha
   * que toca isto pergunta antes de trazer, separado do alcance dos hooks.
   * Origem: MAJOR do security-reviewer no fechamento de F2, ruling 16.1a de
   * o operador (15/10/2026).
   * Muda quando: nasce arquivo que o harness lê como instrução fora daqui.
   * A pasta de configuração do host não tem nome no núcleo (T30, D-VEGA29-15):
   * vale qualquer pasta oculta da raiz (o glob começa por `.*`), que pergunta
   * a mais, nunca a menos; o arquivo de instrução que o host lê pelo nome vem
   * da declaração (`sessao.instrucoes`), somado a esta lista.
   */
  superficiesDeInstrucao: Object.freeze([
    ".*/settings*.json",
    ".*/skills/**",
    ".*/rules/**",
    ".*/agents/**",
    ".*/commands/**",
    ".*/workflows/**",
    ".*/launch.json",
    "**/AGENTS.md",
    ".mcp.json",
    // Código do adaptador do projeto (T20): o núcleo o carrega e executa na
    // maestra — filha que o muda pergunta antes de trazer. `.vega/` é a
    // declaração do projeto à fábrica (HN-29 T11); `.altair/`, a de antes.
    ".vega/**",
    ".altair/**",
    ".github/workflows/**",
    ".github/CODEOWNERS",
  ]),

  /**
   * Base fixa do alcance: o que os hooks de commit da maestra executam, mais
   * a pasta de estado do host (pasta oculta, glob `.*`) e os verbos de
   * publicação. Trabalho de filha que toca isto pergunta antes de trazer
   * (D-VEGA22-17). A T8 deriva e confere a lista contra os próprios hooks;
   * aqui mora só o valor.
   * Origem: esboço §Paradas para o operador, §2.2#8 e rulings 1a e PD-2 do
   * plan-review v1; `.squawk.toml` entrou na T8, achado pela extração (o
   * `pre-commit` roda o squawk com essa config) — a medição §2.2#8 só olhou
   * a pasta do host.
   * O que só um projeto executa (os scripts dele, o schema que o validador
   * dele lê, as configs de publicação) não mora aqui: vem do código do
   * adaptador (`alcanceDosHooks`, HN-29 T39), somado a esta base.
   * Muda quando: um hook de commit passa a chamar algo fora dela (o teste da
   * T8 falha).
   */
  /**
   * O ciclo nasce no modo novo (a marca `Conducao: ciclo ramo maestra`, gravada pelo `criar-ramo`)
   * sem pedir `--modo ramo-na-maestra`. Origem: D-VEGA38-7 e D-VEGA38-39; ligado em 2026-12-28, com
   * a segunda rodada do ensaio real da VEGA-38 T38 verde. Muda quando: o modo novo falhar em ciclo
   * real (desligar vale para ciclo que nascer depois; o que já nasceu nele segue até fechar).
   */
  ramoNaMaestra: true,
  baseAlcance: Object.freeze([
    ".husky/**",
    ".*/hooks/**",
    ".*/scripts/**",
    ".*/state/**",
    ".*/rules/financial.md",
    "**/package.json",
    "turbo.json",
    "pnpm-lock.yaml",
    // Review da execução (T19): o pnpm e o node leem estes ao rodar a
    // Verificação ou os hooks — `.npmrc` (`script-shell`) e `.pnpmfile.cjs`
    // executam código sem passar por package.json.
    "**/.npmrc",
    ".pnpmfile.cjs",
    "pnpm-workspace.yaml",
    ".nvmrc",
    ".envrc",
    ".gitattributes",
    "**/*.config.js",
    "**/*.config.mjs",
    "**/*.config.cjs",
    "**/*.config.ts",
    "**/eslint.config.*",
    "**/vitest.config.*",
    "**/.prettierrc*",
    "**/prettier.config.*",
    ".squawk.toml",
  ]),
});
