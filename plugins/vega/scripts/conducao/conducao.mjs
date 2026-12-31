#!/usr/bin/env node
/**
 * conducao.mjs — verbos da condução de ciclo por sessão.
 *
 * Sem estado próprio: cada chamada relê o plano congelado (ler-plano.mjs), as
 * marcas no git local da worktree conduzida e a entrada que a maestra
 * observou, e devolve UMA linha JSON. O script nunca chama ferramenta de
 * sessão — quem abre, avisa e arquiva é a maestra (D-VEGA22-2).
 *
 *   proximo  [--repo <worktree>] --ciclo <id> [--entrada <arquivo|json>] [--reinicio <arquivo>] [--ponte-ativa-desde <iso>] [--modelo <id>]
 *      o laço da condutora. `--nivel` (o nível da maestra) saiu na VEGA-37 T8: sai 2 com o motivo do
 *      papel aposentado; a condutora que fecha a fase cria a seguinte (`criar` do `encerrar-sessao`).
 *      o `--reinicio` só vale confirmado pela ponte (`reinicioConfirmado`): sem confirmação é
 *      ignorado, com uma linha de aviso no stderr; `--modelo` é o id do modelo da sessão que chama,
 *      que entra no recibo da decisão do agente (sem ele, o recibo diz só "o agente")
 *   maestra --ciclo <id> --sessao <id desta> --linhagem <depth>/<limit> --contexto <usados>/<max>
 *           [--nonce <x>] [--anterior <id>] [--ordinal <k>] [--registro <json|arquivo>] [--herdeira <p-…>] [--compactou] [--troca [--forcar-com-sim <texto do operador>]]
 *      só em 3 níveis (niveis.mjs, hotfix vega-conducao-niveis): sem `--nonce`, a primeira condutora
 *      (a de planejamento no ramo `ciclo-<id>-plano`); com ele, o pedido de herdeira que a condutora
 *      gravou no origin ⇒ `criar-condutora` (com o `responder` à pedinte; com `compactar` quando o
 *      operador escolheu compactar ou limpar esta sessão), `passar-maestra` (contexto no corte, cadeia
 *      com lugar e o sim do operador lido no registro pela `--herdeira`: D13a/D17b do L4) ou
 *      `perguntar` (`herdeira-da-maestra`, que oferece compactar ou limpar antes da herdeira,
 *      `teto-de-linhagem`, `linhagem-ausente`, `niveis-nao-tres`, `pedido-*`); de qualquer árvore.
 *      `--compactou`: esta sessão já compactou ou limpou no ciclo (a retomada o põe), e o próximo
 *      corte recomenda a herdeira. `--troca` (sem `--nonce`): o ciclo veio de outra conta, estação ou
 *      sessão, e a condutora entra pelo `troca.mjs assumir` no lugar do adotar com tomar-posse
 *      (skill `handoff`); sem a flag, ciclo já conduzido sai com `avisoDaTroca`. `--forcar-com-sim`: a
 *      máquina da dona está fora do ar e o operador disse sim; o `assumir` do texto sai com `--forcar`
 *   maestra-atendeu --ciclo <id> --nonce <x> --sessao-criada <id>
 *      a maestra grava no origin (`refs/conducao-brief/<ciclo>/atendido/<nonce>`) a condutora que criou
 *      para o pedido; o `maestra` com o mesmo nonce passa a sair `responder-de-novo`, nunca outra condutora
 *   maestra-retomar --ciclo <id>
 *      depois do /compact ou do /clear da maestra: do origin, as condutoras criadas por pedido
 *      (`{ sessao, fase, nonce }`) e os pedidos sem atendimento (`{ nonce, fase, de, reservado }`)
 *   reinicio-valido --arquivo <ponte-reinicio.json> [--ponte-ativa-desde <iso>]
 *      exit 0 confirmado · 1 não confirmado (o `proximo` o ignoraria) · 2 uso
 *   conferir T<k> [--repo <worktree>] --ciclo <id>
 *      exit 1 com `perguntar binario-ausente` quando o primeiro executável de algum
 *      segmento da Verificação não está no PATH (achado T10 da T18); palavra-chave de shell não conta.
 *      `saidaForaDoGit` + `avisoSaida` quando a tentativa trazida acrescentou padrão a um `.gitignore`
 *   retomar  [--repo <worktree>] --ciclo <id>
 *      também `nota` (a nota de passagem mais recente), `avisos` (os das operárias, por referência
 *      do origin) e `ci` (o último run da proposta, pelo gh): a partida da herdeira (VEGA-37 T17)
 *      `conduzir`: a fase que a condutora que retoma conduz, só pelas marcas (`faseAConduzir`, VEGA-37 T11):
 *      ciclo do modelo antigo encerrado à espera da maestra segue na fase seguinte, sem maestra
 *   auditar  --nota <arquivo> [--repo <repo>]
 *   auditar  --ciclo <id> --ref <ref> [--repo <repo>] [--exigir-fases F1,F2] [--exigir-encerramentos F1,ciclo]
 *      exit 1 com violação, fase pedida sem condução ou encerramento pedido ausente (T22)
 *
 * Pré-voo (T30, D-VEGA29-15) — `--ciclo` opcional:
 *   pre-voo --repo <projeto> [--ciclo <id>] [--herdeira --entrada <json>]
 *      `--herdeira` (VEGA-37 T17): soma as conferências da partida da herdeira —
 *      árvore na ponta do ramo, época da posse = a da nota + 1, inscrição feita (ou projeto sem proposta)
 *      confere plugin carregado, instalação única, ponte com Restart e tráfego não essencial pelo
 *      contrato do host que a declaração dá (v5); falha ⇒ `perguntar pre-voo` com `falhas`
 *      ({ conferencia, encontrado, remedio }), exit 1, e nenhuma filha abre. Com `--ciclo`, avisa
 *      (sem parar) a tarefa de julgamento em tier `mecanico`. O `abrir` não o roda: quem conduz roda
 *      no começo da sessão
 *
 * CI da proposta (T14) — sem --ciclo:
 *   ci --push-em <iso> --runs <arquivo|json> --pr <arquivo|json> [--sha <sha>] [--agora <iso>] [--prazo-min <n>]
 *      esperar · avisar (sem-run | proposta-desalinhada) · ler-run; sempre exit 0
 *   conferir-workflows [--repo <repo>]
 *      exit 1 com workflow de gatilho `push` fora de `main` que lê `secrets.`
 *
 * Verbos de git (git-conducao.mjs, T10) — todos com --ciclo (e --repo, ou a árvore pelo ramo); saem 1
 * quando a resposta é `perguntar`:
 *   niveis [--linhagem <depth>/<limit>]
 *      em quantos níveis o ciclo roda: a marca `Conducao: ciclo niveis <n>`, `legado` (2) com
 *      autorização sem marca, ou `padrao` (3); nunca pergunta (D10c do L4: sempre 3 níveis)
 *   niveis <2|3> --sim <texto> [--pergunta <p-…>]
 *      grava a marca com a resposta do operador; a última vence
 *   resposta-da-maestra --pergunta <p-…> --maestra <id>
 *      3 níveis: antes de aplicar a resposta que a maestra levou, confere pelo registro que ela é do
 *      operador nesta sessão (`digitado`) ou na da maestra (`digitado-no-hub-conferido` com o recibo
 *      nela); sai `aplicar`, ou `perguntar` com o motivo (`resposta-ausente`, `resposta-de-outra-sessao`,
 *      `recibo-nao-conferido`, `origem-sem-prova`, `registro-fora`). Nada grava
 *   pedir-herdeira --nonce <x> --entrada <a mesma do proximo>
 *      3 níveis: refaz o `proximo`, exige `pedir-herdeira` (ou o `criar` do `fechar-ciclo`) com o nonce
 *      e grava o pedido em `refs/conducao-brief/<ciclo>/pedido/<nonce>` no origin; sai com `mensagem`
 *      (`PASSAR <fase> <nonce>`) e `para` (a maestra)
 *   autorizar-fase F<n> --sim <texto>
 *      aposentado (D-VEGA29-14): recusa, exit 1, e aponta o `autorizar-ciclo`
 *   autorizar-ciclo F<n> --sim <texto> --pergunta <p-…> [--maestra <id>]
 *      `--maestra` (3 níveis): a resposta tem de ser do operador nesta sessão ou na da maestra (recibo conferido)
 *      o sim do operador à fase de partida e às seguintes (ruling de 27/10/2026): cada fase nova, e re-plano
 *      sem ruling, sai `herdar-autorizacao` (origem `ciclo`) enquanto nenhuma task mudar de classe ou
 *      sensibilidade desde o sim; task sensível de fase herdada pelo ciclo pergunta por nonce
 *   adotar-ciclo [--tasks T1=<sha>,… (--ensaio | --sim <texto da opção> --pergunta <p-…> [--maestra <id>])]
 *      o ciclo que andou fora do laço (hotfix vega-adota-ciclo-manual): sem `--tasks` só lê e pergunta
 *      (`perguntar adotar-ciclo`, ponteiro `autorizar-ciclo:<fase>`, a lista das tasks com commit e o sha
 *      do último commit de cada); com `--ensaio` confere a lista e mostra o que gravaria; com `--sim` e a
 *      pergunta conferida como no `autorizar-ciclo`, grava, pela cerca da posse, a conferência de cada
 *      task adotada e por último a autorização da fase da próxima task (o sim do ciclo); interrompida,
 *      retoma (`references/adotar-ciclo.md`)
 *   herdar-autorizacao F<n> --nonce <x>
 *      autorização herdada pelo re-plano de ruling do `/replan` (F4.17): refaz o `proximo` e só
 *      grava `Conducao: F<n> autorizada` (trailers `Conducao-Herdada`, `Conducao-Replano`) quando ele
 *      devolve `herdar-autorizacao` da mesma fase e do mesmo nonce
 *   abrir T<k> --tentativa <n> --nonce <x> --modo-maestra <modo> [--falhou <n-1> --coberta sim|nao|ambiente|pergunta [--motivo <texto>]]
 *      `--modo-maestra` = o `session_context.permission_mode` do `get_session` da maestra; fora de `auto`
 *      sai `perguntar modo-da-maestra` sem gravar nada (P19 do ATRM-51)
 *      grava também o brief da filha em `refs/conducao-brief/<ciclo>/T<k>/<n>` e devolve `partida`,
 *      o prompt curto do `create_session` (ruling F3.2a)
 *   criar-ramo --ciclo <id> --tipo plano|execucao
 *      a maestra cria o ramo do ciclo sem checkout (D11b do L4): commit vazio sobre origin/main
 *      (`commit-tree`), referência local e push só dela; sai `ramo-criado` com o ramo, o sha e o
 *      `depois` (proposta em rascunho e inscrição, da maestra). Outro ramo do ciclo vivo recusa
 *   etapa <id> --ciclo <id> [--rodada <n>] [--arvore <árvore do ciclo>] [--contexto-arquivo <arquivo>]
 *      o pedido de nascimento de uma etapa do planejamento (`/spec-review` · `/write-plan` ·
 *      `/plan-review` na Sistoli: `etapasDoPlanejamento` do código do adaptador), que nasce na sua
 *      sessão: sai `criar-etapa` com `pedido` (curto, em palavras, nunca abrindo com `/`, que o
 *      `create_session` recusa), `modelo` (o do tier da etapa na declaração), `nome` e `contrato`
 *      (primeira linha `<ETAPA> <saída> <sha8>` a @parent; gate humano `PERGUNTA <p-…>` com o bloco do
 *      `comando.mjs abrir`). `--rodada` só na etapa com teto de rodadas (default 1; acima do teto, exit 1).
 *      A árvore do ciclo (sem `--arvore`, a que tem o ramo `ciclo-<id>` aberto) vai no pedido: a etapa
 *      trabalha nela, commita e não empurra, salvo a declarada `empurra`, que empurra e abre a proposta
 *      `--contexto-arquivo`: o que a etapa precisa saber e não está no git, no fim do pedido
 *      Nada grava (hotfix conducao-pedido-da-etapa, 23/11/2026)
 *   trazer T<k> --tentativa <n> [--sha <sha8>] [--sessao <id>] [--aprovado <sha>]
 *      aceita merge de origin/main na faixa (só por fast-forward; o que veio do main não pergunta) e
 *      caminho clínico de tela no segmento que os Steps nomeiam (C24 do VEGA-28, P21/P24 do ATRM-51)
 *      conflito do cherry-pick só em saída gerada declarada (`saidas_geradas` do `.vega/`) é regerado
 *      pelo comando dela e entra no commit, sem perguntar (`regeneradas`; HN-29 T23)
 *      não pergunta pelo que o diff toca (hotfix trazer-sem-pergunta, 16/12/2026): cada motivo
 *      vira linha de `avisoOperador`; `--aprovado` só conta na citação morta que não se prova (só o da ponta a trazer)
 *      registro de caso consentido que não se grava depois da trazida sai `perguntar consentimento-nao-gravado`
 *      com o trabalho trazido e `remedio: regravar-consentimentos` (D-VEGA37-36); o `proximo` repete a
 *      pergunta enquanto faltar registro
 *   regravar-consentimentos T<k> --tentativa <n>
 *      relê os casos do registro `trazida`, grava só os que faltam no git (idempotente) e sai `regravados`
 *      com os SHAs, ou a mesma pergunta
 *   arquivos-da-tentativa T<k> --tentativa <n>
 *      só lê: o que a tentativa mudou (marcador local → ponta do origin) contra os Outputs da task no
 *      plano do HEAD, com `protegidosForaDosOutputs` — o que o re-plano tem de pôr nos Outputs para o
 *      `trazer` não parar. Nunca buscar a referência do origin por cima de `refs/conducao-local/…`
 *   saber gravar --texto <texto> | saber ler [--ref <ref>]
 *      o que a maestra sabe e o plano não guarda (D-VEGA43-13): uma linha por entrada em
 *      `notes/saber-da-maestra.md` do ciclo, commitada e com a cópia empurrada; só ids e decisões.
 *      `ler` lê do commit (default HEAD) e não exige posse (saber-da-maestra.mjs)
 *   conferir-carimbo T<k>
 *   registrar-conferencia T<k> --verificacao verde|declarada-pos-merge --publicacao feita|nao-se-aplica|pendente [--sessao <id>] [--sim <texto>] [--operador <texto>]
 *      `pendente` (modo novo, VEGA-38 T55): a task que publica na condução entra no ramo antes de publicar;
 *      depois de publicada, `feita` grava sem o registro da trazida; o não do operador é `recusar-publicacao`.
 *      task cuja linha **Publicação:** põe o push no Pós-merge do `/close-cycle` fecha `nao-se-aplica`
 *      sem `--sim`, com o motivo lido do plano (hotfix conducao-paradas-evitaveis)
 *      `--publicacao feita` fora do que o sim do operador cobre exige `--pergunta <p-…>` (ponteiro `publicacao:<ciclo>`) com o
 *      `--sim` da opção e, em 3 níveis, `--sessao-da-maestra <id>`; também em `--manual` e `--fora` (VEGA-38 T67)
 *   autorizar-publicacao T<k> --sim <texto da opção> --pergunta <p-…> [--maestra <id>] [--commit <sha>]
 *      grava o sim daquela publicação, que o laço da maestra lê antes de publicar
 *   pergunta-de-publicacao [T<k>]
 *      monta a pergunta (ponteiro `publicacao:<ciclo>`): com a task, a publicação dela e três opções
 *      de texto fixo (só esta · esta e as próximas do ciclo · não); sem task, manter ou retirar a
 *      liberação, quando o operador pede. Só lê; quem abre é quem conduz (VEGA-38 T68)
 *   registrar-conferencia T<k> --manual --sim <texto> --publicacao feita|nao-se-aplica
 *   registrar-conferencia T<k> --fora <sha> --verificacao verde|vencida|declarada-pos-merge --publicacao nao-se-aplica|feita [--sim <texto>] [--sessao <id>]
 *     (ciclo sem ramo: a task feita fora da condução, que o proximo emite como reconhecer-feita)
 *   registrar-conferencia T<k> --condutora --verificacao verde|declarada-pos-merge --publicacao feita|nao-se-aplica --sessao <id da condutora>
 *      task de estação condutora feita por quem conduz; `--maestra` é o nome antigo da flag, aceito igual (D-VEGA26-21)
 *   registrar-conferencia T<k> --rodada nao|needs-rework [--operador <texto>] [--sessao <id>]
 *      só task de conferência do operador (T14, 7-a): o não dele grava `Conducao: T<k> tentativa <n> rodada`,
 *      que encerra a tentativa sem ser feita nem falha, e o `proximo` abre a n+1. Por pergunta, `--operador`
 *      = o texto do operador dizendo não (obrigatório). Por arquivo (caso declarado no adaptador, por exemplo
 *      um gate de UX por arquivo; `needs-rework` é o mesmo não): o approval do HEAD diz não
 *      (`verdict: NEEDS_REWORK`) com `rodada` que não recua abaixo da última registrada (recuou ⇒
 *      `perguntar approval-fora-do-rito`), e o brief entrega a rodada B ou C. Sem teto de rodadas
 *      (25/11/2026): o gate segue até o operador aprovar
 *   registrar-conferencia T<k> --rodada carimbo [--sessao <id>]
 *      mesma task, caso por arquivo, approval em NEEDS_REWORK, tentativa trazida que só acrescenta carimbo (o carimbo que o
 *      adaptador declara; outro arquivo ⇒ `rodada-carimbo-fora-do-carimbo`):
 *      grava `Conducao: T<k> tentativa <n> carimbo`, que não conta como rodada
 *   registrar-conferencia T<k> --rodada maquina [--sessao <id>]
 *      mesma task, caso por arquivo, tentativa avisada `T<k>-PASSADA` (passada de máquina que consertou, sem
 *      approval — rito do gate, D48a do LABS-24): grava a marca `rodada` com `Conducao-Rodada: maquina`, fora
 *      do teto de falhas, e o brief da n+1 começa por outra passada. Exige o aviso PASSADA da tentativa, faixa sem o arquivo do caso, com
 *      commit de código e carimbo que aprova (`rodada-maquina-*`); faixa só de prosa: o conserto no repositório
 *      vizinho que o adaptador declara, nomeado igual no carimbo e na ponte da task (`<repositório>@<sha completo>`)
 *   (toda conferência e rodada de operária recusa `--sessao`, ou a sessão do trazer, igual à de quem conduz:
 *      `sessao-da-condutora`; hotfix vega-sessao-da-marca)
 *   corrigir-sessao T<k> --de <sessão gravada> --para <sessão da operária>
 *      grava `Conducao: T<k> sessao corrigida`: a marca da task que gravou `--de` passa a valer como de
 *      `--para` para a rede de arquivamento, sem reescrever o histórico. Recusa `sessao-nao-gravada`
 *      (`--de` não é a sessão vigente da task), `sessao-da-condutora` e `sessao-desconhecida` (nenhuma
 *      marca nem trazida grava `--para`, o transcript dela não nasceu da partida da task com um nonce dela, e a
 *      árvore da ponte dela, em HEAD solto, não passou por tentativa, aviso ou brief da task)
 *   recusar-publicacao T<k> [--motivo <texto>]
 *   reverter-trazido T<k> [--motivo <texto>]
 *   registrar-falha T<k> --tentativa <n> --coberta sim|nao|ambiente|pergunta|recusada [--motivo <texto>]
 *      `ambiente` e `pergunta` exigem `--motivo` e não contam no teto de 2 do trabalho; `ambiente` tem
 *      teto próprio (`BOTOES.tetoFalhasAmbiente`), `pergunta` — tentativa encerrada porque o operador
 *      respondeu a `pergunta-da-filha` com re-plano (ATRM-54 F4) — não conta em teto nenhum
 *      (trailer `Conducao-Falha-Pergunta`; o `retomar` mostra `falhasPergunta`). `pergunta` exige no git o
 *      aviso atual `T<k>-FALHA pergunta <nonce>` da tentativa (o do origin; o visto pela espera só com o origin ilegível; sha no trailer
 *      `Conducao-Aviso`); sem ele sai `perguntar pergunta-sem-aviso` sem gravar. Tentativa já marcada com
 *      outra coberta sai `perguntar coberta-diverge-da-marca`: a marca não se reclassifica
 *   responder-filha T<k> --tentativa <n> --texto <resposta>
 *      a resposta do operador à pergunta de operária aberta fora do host da lista, pelo adaptador dele
 *      (D-VEGA43-49); o aviso respondido deixa de voltar no `proximo`
 *   antes-de-dormir --espera-min <n>
 *      `decisao` = `compactar` | `seguir`: compacta quando a espera passa do tempo de vida do cache
 *      (5 min com FORCE_PROMPT_CACHING_5M=1 no ambiente da sessão, 60 sem ela)
 *   empurrar-copia
 *   juntar-main [--manual --sim <autorização do operador>]
 *      traz a origin/main ao ramo quando ela anda à frente (merge com rerere ligado só aqui, trailer Conducao-Junta-Main); `--manual` registra o merge que o operador fez e autorizou (VEGA-42 T13)
 *   esperar-filha T<k> --tentativa <n> --teto-chamador-min <n> [--max-min 4] [--intervalo-s 30] [--desde <sha>] [--aviso-tratado <linha>]
 *      `--desde`: a ponta já vista não conta como `andou`; `--aviso-tratado`: o aviso com essa linha
 *      (já tratado por mensagem) é marcado visto e a espera segue (P25/P27 do ATRM-51)
 *      sai quando a referência da tentativa anda no origin, some, no prazo ou com a rede falhando
 *      (ruling 18.4a, T18), ou `avisou` quando a referência irmã `refs/conducao-aviso/…` anda,
 *      com a `linha` do aviso (P22 do ATRM-51) — a maestra roda em segundo plano; exit 0, ou 2 sem o teto de
 *      quem chama ou com --max-min acima dele (achado T13 da T18)
 *   limpar
 *   empurrar-ramo --nonce <x>
 *      o push do ramo do ciclo no fechamento (VEGA-37 T9): refaz o `proximo` e só empurra quando
 *      ele devolve `empurrar-ramo` com o mesmo nonce; só da árvore dona da posse (o `posse.comando` da
 *      declaração; sem ele, sem cerca e o pulo na saída), só com a proposta aberta
 *      (projeto `ci: false`: sem proposta, pula inscrição e CI), nunca forçado
 *   passar F<n> --nota <arquivo> [--entrada <json|arquivo com filhas>]
 *      a nota de passagem no molde (`references/nota-de-passagem.md`, até `ALVO_NOTA_TOKENS`) vai a
 *      `<pasta do canonico>/notes/passagem-F<n>-<k>.md` com época, lock_id e ponta na cabeça, e a marca
 *      `Conducao: F<n> em passagem` sai no mesmo commit (VEGA-37 T15); só em fronteira limpa (nenhuma
 *      tentativa em voo, trazida sem conferência nem filha viva da entrada). Em passagem, `abrir` e
 *      `registrar-conferencia --publicacao feita` recusam (`em-passagem`) até a herdeira confirmar
 *      (`Conducao: F<n> passagem confirmada`, VEGA-37 T16) ou a anterior desistir
 *      O verbo refaz o `proximo` e, se ele emite `passar` de outra fase que a pedida, recusa
 *      (`passar-fase-trocada`): o rótulo da passagem é a fase de quem sai
 *   desistir-da-passagem F<n> [--motivo <texto>]
 *      `Conducao: F<n> passagem desistida`: a anterior sai de "em passagem" e segue dona
 *   desanexar-ramo | confirmar-passagem | retomar-da-passagem --nonce <x> --entrada <json|arquivo>
 *   desmontar-anterior --nonce <x> --entrada <json|arquivo> --arquivadas <arquivo>
 *   posse-do-fechamento [--ref <ref>]
 *      só lê: o par da posse (`lock_id`, época) da marca `Conducao-Encerrada: ciclo`, que a
 *      condutora de fechamento passa ao `passar-posse` do projeto (hotfix posse-no-fechamento)
 *      os verbos da ordem da troca refazem o `proximo` e levam a MESMA `--entrada` do `proximo` que
 *      emitiu a ação (o `comando` da ação o diz, com o campo que muda a ação: `herdeira` no
 *      `retomar-da-passagem`, `inscrita` no `confirmar-passagem`, `anterior` no `desmontar-anterior`);
 *      sem `--entrada` recusam (`sem-entrada`), e ação diferente recusa nomeando a entrada (VEGA-37 T51)
 *   Cerca do par da posse (D-VEGA37-17): todo verbo que grava marca ou empurra a cópia lê a posse
 *      (`posse.comando` da declaração) e recusa, exit 1 e o motivo no stderr, posse alheia, leitura que
 *      falha, dona sem `lock_id` ou época, e par (`lock_id`, época) da sessão diferente do da posse
 *   encerrar-sessao --fase F<n>|ciclo --nonce <x>
 *      marca `Conducao: F<n> sessao encerrada` (trailer `Conducao-Encerrada`) e empurra a cópia (T21);
 *      `--fase ciclo` é a do `fechar-ciclo`: a sessão que a grava para (T22); com o nonce já na
 *      cópia remota, não grava nem empurra e sai 0; origin inalcançável ⇒ sai 1 sem marcador (VEGA-26 T10) —
 *      o verbo exige rede sempre, mesmo com a marca já no ramo local
 *
 * Sem `--repo`, os verbos do ciclo (proximo · conferir · retomar · os de git) acham a árvore
 * pelo ramo `ciclo-<id>[-<slug>]` aberto em `git worktree list` (VEGA-26 T10); com `--repo`, ela.
 *
 * Log de eventos (log-eventos.mjs, T13): toda saída do `proximo` vira evento
 * `intencao`; a dos verbos de git, `registrado` (`intencao` quando pergunta).
 * O que a maestra observou entra por
 *   registrar-evento --acao <a> [--fase F<n>] [--task T<k>] [--tentativa <n>] [--sessao <id>]
 *                    [--estado <e>] [--sha <sha>] [--nonce <x>] [--quando <ISO>]
 * com procedência `observado`. Falha ao gravar o log avisa no stderr e não
 * muda a saída nem o exit do verbo.
 *   servido --sessao <id> --nonce <x> --modelo <m> [--modelo-do-turno <m>] [--esforco <e>]
 * (VEGA-40 T6): logo depois de cada `create_session`, com o que o `get_session` reporta
 * (`session_context.model`, `external_metadata.last_served_model`, o esforço); casa com a ação
 * pelo nonce, grava pedido e servido lado a lado (evento `servido`) e devolve `aviso` quando divergem.
 *
 * A volta da parada aposentada (VEGA-20 T20): quando o operador diz na conversa que quer voltar a
 * ser perguntado, a sessão grava a frase dele por
 *   voltar-a-perguntar --motivo <m> --recibo "<sessao> <evento>"
 * (evento `volta`, procedência `observado`, sem comando para o operador). O revert da marca
 * `aposentada` e o não da conferência do que ela trouxe gravam o mesmo evento, pelo `proximo`.
 *
 * Ações do `proximo`: arquivar · abrir · trazer · esperar · perguntar · herdar-autorizacao ·
 * fechar-fase · empurrar-ramo · inscrever-na-proposta (os passos do ramo no fechamento, VEGA-37 T9:
 * `comPassosDoRamo`) · encerrar-sessao (VEGA-37 T8; desde a T16 sem `criar`: a seguinte nasce
 * pela ordem da troca) · fechar-ciclo · parar · e a ordem da troca (VEGA-37 T16, `regraPassagem`
 * de regras.mjs): passar · desanexar-ramo · criar-condutora (a herdeira) · passar-posse ·
 * soltar-inscricao · confirmar-passagem · retomar-da-passagem · arquivar-anterior · desmontar-anterior. Toda ação leva nonce determinístico por ciclo, alvo,
 * tentativa e HEAD: o mesmo estado repetido emite a mesma ação com o mesmo
 * nonce. `arquivar <sessão>` (D-VEGA22-25) não depende do HEAD e vem antes de
 * toda outra ação.
 *
 * Entrada (JSON):
 *   { "filhas": [{ "sessao", "task", "tentativa", "nonce", "estado", "aviso", "arquivamentos", "vez" }],
 *     (`vez` ausente ⇒ o `esperandoAVez()` do adaptador, se o código o tiver, marca `"esperando"`)
 *     "agora": "<ISO>",
 *     "tetoPonte": 16,           (ausente ⇒ o `capacidade()` do adaptador, se declarado; senão o padrão)
 *     "ci": { "sha": "…", "veredito": "verde|vermelho|rodando|sem-run|cancelado", "run": <id> },
 *     "ciDevido": { … a mesma forma, da rodada que a ação nomeia em `ciDevido` },
 *     "sessaoMaestra": "<id da sessão que chama>",
 *     "proposta": { "numero": <N>, "state": "OPEN|MERGED|CLOSED" },
 *     "inscrita": true,          (a condutora já chamou `subscribe_pr_activity` na proposta, T9)
 *     "aprovacoes": [{ "task": "T<k>", "nonce": "…" }] }
 * `ci` é o veredito que a maestra leu por dentro do run (`ler-run`); o
 * `proximo` não lê run nenhum (limite declarado, T21). `sessaoMaestra` só
 * entra no texto da próxima sessão, nunca na decisão. `proposta` é o
 * `gh pr view --json number,state` da proposta do ciclo: só o `MERGED` decide
 * (T22 — depois do merge o `proximo` não emite nada).
 * `aprovacoes` é o "sim" do operador, num turno dele, a uma pergunta de task
 * (`task-sensivel`): vale para a task em toda tentativa (D18a do operador,
 * 16/11/2026; antes, só para o nonce perguntado, D-VEGA22-21). O sim do ciclo
 * cobre toda task sensível do plano congelado, inclusive nas fases herdadas; a
 * pergunta só sai, fora do sim dado à fase, para a task que toca caminho
 * clínico ou publica alterando o existente (`simProprio`, `ler-plano.mjs`).
 * A publicação em si segue pedindo o sim por task (skill §Publicar).
 *
 * `arquivamentos` são os nonces de `arquivar` que a maestra já executou na
 * filha: o mesmo nonce 2 vezes sem `ARCHIVED` vira `perguntar`.
 *
 * Vigia de filha (T12): regra de falha única em `regraVigia` (regras.mjs); as falhas contadas
 * são só os commits `Conducao: T<k> tentativa <n> falhou` com
 * `coberta-por-reinicio: nao`, então a contagem sobrevive à troca de maestra.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, appendFileSync, constants as fsConstants, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as adaptador from "./adaptador.mjs";
import * as calibracao from "./calibracao.mjs";
import { conferirCitacaoMorta, desfechoDaTrazida, refazerNaTrazida } from "./dead-citation.mjs";
import { CLASSE_DA_CITACAO_MORTA, camposDaPergunta } from "../pergunta/destinatarios.mjs";
import { BOTOES } from "./botoes.mjs";
import { claimCycleYes } from "./cycle-yes.mjs";
import * as gitConducao from "./git-conducao.mjs";
import { andar as andarOsPassos, idDaSessao, VERBO_DO_PASSO, VARIAVEL_ANDAR_EM_USO } from "./andar.mjs";
import { dependentsOf, isNewMode, legacyMotives, scopeOf } from "./stop-scope.mjs";
import { joinDelivery, openRefusals, rebuildLine, undoDelivery } from "./join.mjs";
import { coberturaDasPublicacoes, coverageRefs, nextMaestraStep, publishCommand, readLoopState, remember, undoFromClosedLine } from "./maestra-loop.mjs";
import { openRound } from "./ci-round.mjs";
import { ACAO_FIM, janelaDoSinal, prazoDoEstado, sinalDeVida } from "./vigia.mjs";
import { linePhase, lineRef, planCommitsThroughJunctions, receiveJoined, setLinePhase } from "./phase-line.mjs";
import { MIGRATION_TRAILER, WAIT_REASON, readDatabaseState } from "./migration-order.mjs";
import { conferirDecisaoDaMaestra, conferirSimDaTaskSensivel, definemAParadaDe, escreverCasosHerdados, exigirPerguntaCitadaDaMarca, leitorDoSim, liberacaoVigente, opcoesDaPublicacao, opcoesDaRetirada, PONTEIRO_DA_PUBLICACAO, lerConsentimentos, linhasDoCiclo, ORIGENS_HUMANAS, marcasQueCitamAPergunta, pecasDoConsentimento, perguntaRespondidaDoCiclo, prepararCasosHerdados } from "./consentimento.mjs";
import * as logEventos from "./log-eventos.mjs";
import * as tomadaDaTask from "./tomada.mjs";
import * as entregaDaTask from "./entrega.mjs";
import * as pergunta from "./pergunta.mjs";
import * as tropeco from "./tropeco.mjs";
import { executableNames, preVoo, projetoComVerboDeArvore } from "./pre-voo.mjs";
import { pedidoDaEtapa } from "./etapa.mjs";
import { criarRamo } from "./criar-ramo.mjs";
import { existe as existeDeclaracao, posseDoProjeto, saidasGeradas } from "../vega/declaracao.mjs";
import { ErroGitPrazo, PRAZO_REDE_MS, tentarGit } from "./git-exec.mjs";
import { trailers as lerTrailers, RE, TRAILER_HOST, TRAILER_MODELO, activeConferred, decididasComSessaoDasMarcas, heldByRepeatedRefusal, lerMarcas, marcasDoSatisfiesTrocadas, niveisDasMarcas, shasAlheios, ultimaAutorizacao } from "./marcas.mjs";
import * as niveis from "./niveis.mjs";
import {
  consertoDeProtocolo,
  contextoDaDecisao,
  decididasDeQuemConduz,
  filhasVivasDoGit,
  sessoesQueConduzem,
  regraAbrir,
  regraArquivar,
  regraAutorizarFase,
  // old-mode:start
  regraCiDevido,
  // old-mode:end
  regraEncerrarSessao,
  regraEsperar,
  estadoDaDivida,
  regraFaseForaDoPlano,
  regraFazerCondutora,
  regraFecharCiclo,
  regraFecharFase,
  // old-mode:start
  regraPassagem,
  regraPassarNaFronteira,
  // old-mode:end
  regraPublicacaoRecusada,
  regraReabertaSemFechamento,
  regraReplano,
  regraSemSaida,
  regraBancoSemPublicacao,
  regraOrdemDoBanco,
  regraTrazer,
  regraTrazidaSemConferencia,
  regraVigia,
  regraWorkstation,
  nomeDaCondutora,
  faseFalhou,
  parDaCondutora,
  parDoDespacho,
  coordenadasEscritas,
  declaraFilhas,
  vagasDoTeto,
  TRAILER_DA_APOSENTADA,
  TEXTO_DA_CALIBRACAO,
  acaoDaAposentadoria,
  instanciaDaParada,
  opcaoDaResposta,
  antesDeDormir,
  ttlDoCacheMin,
} from "./regras.mjs";
import {
  TRAILER_REPLANO_MOTIVO,
  avisoDePassada,
  TRAILER_REPLANO_PERGUNTA,
  casoDeConferencia,
  eventoDaVoltaAMando,
  eventosDaVolta,
  exigirVoltaAMando,
  opcoesDaConferencia,
  replanoSozinho,
  rulingDoReplano,
  voltasDoRamo,
  motivoDaDispensaPeloPlano,
  decidirMarca,
  desfechoDoCarimbo,
} from "./verbos.mjs";
import { reciboDoAgente } from "../pergunta/renderizar.mjs";
import { sessaoDaArvore } from "../pergunta/chave-do-log.mjs";
import {
  ErroPlano,
  codigoDoPlano,
  git,
  lerPlanoCongelado,
  lerPlanoNoCommit,
  publicaNaConducao,
  tasksQueMudaramDeClasse,
  withMarkedDependencies,
  namesNotShown,
  namesQuestionFields,
} from "./ler-plano.mjs";
import { gravarSaber, lerSaber } from "./saber-da-maestra.mjs";

import { ORDEM_DE_PESO, conferirCoordenadas } from "../coordenadas/coordenadas.mjs";
import { acharSincrono, completarSincrono } from "../despacho/linha.mjs";
import { HOST_PADRAO, REGISTRO_DE_HOSTS, hostAtual, hostDaCondutora, hostDeDestino, tipoDaTask } from "./hosts/escolha.mjs";
import { exigirAdaptador } from "./hosts/porta.mjs";
import { PASTA_DAS_OPERARIAS } from "./hosts/orca.mjs";
import { NIVEIS as NIVEIS_DE_ESFORCO, TIERS as TIERS_DO_DESPACHO } from "../despacho/regra.mjs";

const { parsePhaseCommit } = createRequire(import.meta.url)("../../hooks/lib/phase-commit-regex.js");

/**
 * A Verificação roda embrulhada: sem as variáveis de produção que a declaração
 * do adaptador lista (`verificacao.variaveisDeProducao`, `env -u`) e com a
 * marca que ela nomeia (`verificacao.marcaSemCofre`, ligada em `=1`), que o
 * guard de cofre do projeto lê. Sem o campo, nenhuma variável sai e a marca é
 * `MARCA_SEM_COFRE_PADRAO`. O `env -u` não alcança credencial em arquivo
 * (token de CLI, cofre): limite declarado. `GH_TOKEN` fica — a Verificação lê CI por `gh`.
 */
export const SEM_COFRE = `${adaptador.MARCA_SEM_COFRE_PADRAO}=1`;

// ── nonce ────────────────────────────────────────────────────────────────────

/**
 * A linha `Coordenadas:` de uma task (VEGA-39 T6, AC-VEGA39-2), dos caminhos que a leitura do
 * plano devolve (T5: `{ estrago: ["estrago", "nao_volta", "publicacao"], … }`), na ordem de peso.
 * Puro. Task sem coordenadas ⇒ `null`.
 */
export function linhaDeCoordenadas(coordenadas) {
  if (!coordenadas || typeof coordenadas !== "object") return null;
  const pares = ORDEM_DE_PESO.filter((c) => Array.isArray(coordenadas[c]) && coordenadas[c].length > 1).map((c) => `${c}=${coordenadas[c].slice(1).join("/")}`);
  return pares.length ? `Coordenadas: ${pares.join(" · ")}` : null;
}

/**
 * A abertura com a linha das coordenadas da task no fim da partida, que é o prompt do
 * `create_session` da operária: é ela que o `despacho-tier-guard` lê, e sem a linha o despacho
 * passa com aviso. O brief no git já leva o bullet `**Coordenadas:**` no recorte verbatim da task.
 * Puro. Fora de `aberta`, sem partida ou sem coordenadas, devolve a abertura como veio.
 */
export function partidaComCoordenadas(aberta, coordenadas) {
  if (!aberta || aberta.acao !== "aberta" || typeof aberta.partida !== "string") return aberta;
  const linha = linhaDeCoordenadas(coordenadas);
  if (!linha || aberta.partida.split("\n").includes(linha)) return aberta;
  return { ...aberta, coordenadas: linha, partida: `${aberta.partida.replace(/\n*$/, "")}\n\n${linha}` };
}

/** Coordenadas da task no plano do commit dado; plano ilegível ou task sem elas ⇒ `null` (o guard avisa). */
function coordenadasDaTaskNoCommit(repo, commit, ciclo, task) {
  try {
    return lerPlanoNoCommit(repo, commit, ciclo).plano.tasks.find((t) => t.id === task)?.coordenadas ?? null;
  } catch {
    return null;
  }
}

export function nonce(ciclo, alvo, tentativa, head) {
  // 11 dígitos seguidos num nonce leem como CPF na varredura da cópia, que o recusa: sorteia outro.
  for (let salt = 0; ; salt++) {
    const n = createHash("sha256")
      .update([ciclo, alvo, String(tentativa), head, ...(salt ? [String(salt)] : [])].join("\0"))
      .digest("hex")
      .slice(0, 16);
    if (!/\d{11}/.test(n)) return n;
  }
}

// ── marcas no git ────────────────────────────────────────────────────────────

// A gramática e a leitura moram em `marcas.mjs` (VEGA-29 T5); `lerMarcas` segue exportada daqui.
export { lerMarcas };

/** Referências locais de tentativa: `refs/conducao-local/<ciclo>/T<k>/<n>`. */
export function lerRefsLocais(repo, ciclo) {
  const prefixo = `refs/conducao-local/${ciclo}/`;
  const bruto = git(repo, ["for-each-ref", "--format=%(refname)%1f%(objectname)%1f%(subject)%1f%(committerdate:unix)", prefixo]);
  const refs = [];
  for (const l of bruto.split("\n")) {
    if (!l) continue;
    const [nome, sha, subject, quando] = l.split("\x1f");
    // Só `T<k>/<n>` logo abaixo do prefixo: `copia` e `trazida/…` são outra coisa.
    const m = /^(T\d{1,3})\/(\d+)$/.exec(nome.slice(prefixo.length));
    if (!m) continue;
    const mk = RE.marcador.exec(subject ?? "");
    const valido = mk && mk[1] === m[1] && Number(mk[2]) === Number(m[2]);
    // `abertaEm` (epoch s) é a data do marcador: a vigia mede o prazo a partir dela.
    refs.push({ ref: nome, sha, task: m[1], tentativa: Number(m[2]), nonce: valido ? mk[3] : null, abertaEm: Number(quando) || null });
  }
  return refs;
}

/**
 * Estado por task derivado só das marcas e das referências locais. `trazidas`
 * são os registros do `trazer` ainda sem conferência nem revert (T10): a task
 * fica fora do conjunto pronto até um dos dois.
 */
export function estadoDasTasks(marcas, refs, trazidas = []) {
  const feitas = new Set();
  const recusadas = new Set();
  // Modo novo (VEGA-38 T55): conferida que ainda espera publicar; quem depende dela não anda.
  const publicacaoPendente = new Set();
  const refusedPending = new Set();
  const encerradas = new Map(); // task → Set(tentativa) falhou|revertida
  const maxTent = new Map();
  const subir = (t, n) => maxTent.set(t, Math.max(maxTent.get(t) ?? 0, n));
  const encerrar = (t, n) => {
    if (!encerradas.has(t)) encerradas.set(t, new Set());
    encerradas.get(t).add(n);
  };
  for (const m of marcas) {
    if (m.tipo === "conferida") {
      feitas.add(m.task);
      if (m.trailers?.["Conducao-Publicacao"] === "pendente") publicacaoPendente.add(m.task);
      else publicacaoPendente.delete(m.task);
      refusedPending.delete(m.task);
    } else if (m.tipo === "recusada") {
      recusadas.add(m.task);
      // O não do operador à pendente tira a task das feitas.
      if (publicacaoPendente.delete(m.task)) {
        feitas.delete(m.task);
        refusedPending.add(m.task);
      }
    }
    // Desfeita (VEGA-38 T22): sai das feitas até nova conferência, e a recusada reabre.
    else if (m.tipo === "desfeita") {
      feitas.delete(m.task);
      recusadas.delete(m.task);
      publicacaoPendente.delete(m.task);
      refusedPending.delete(m.task);
      encerrar(m.task, m.tentativa);
      subir(m.task, m.tentativa);
    }
    // Rodada da conferência por arquivo dizendo não: encerra a tentativa sem ser
    // feita nem falha — a seguinte é a próxima rodada da mesma task. A de
    // carimbo também encerra, e o brief da seguinte acha a rodada pelo git.
    else if (m.tipo === "falhou" || m.tipo === "revertida" || m.tipo === "rodada" || m.tipo === "carimbo") {
      encerrar(m.task, m.tentativa);
      subir(m.task, m.tentativa);
    } else if (m.tipo === "marcador") subir(m.task, m.tentativa);
  }
  // Falhas contadas = commits `falhou` com `coberta-por-reinicio: nao` (ou sem
  // o trailer): queda coberta pelo registro de reinício não conta (T12).
  const falhas = new Map();
  // Falha de ambiente (P7 do ATRM-51) não conta no teto de trabalho, mas tem teto
  // próprio (`TETO_FALHAS_AMBIENTE`): sem ele, quem classifica reabriria para sempre.
  const falhasAmbiente = new Map();
  // Tentativa encerrada por pergunta respondida com re-plano (ATRM-54 F4): não conta
  // em teto nenhum; contada só para o `retomar` mostrar.
  const falhasPergunta = new Map();
  // Reaberturas pela espera da filha (hotfix vega-janela-quase-cheia): fora de teto, limitadas a uma por task na vigia.
  const esperasCumpridas = new Map();
  const falhadas = new Set(); // `T<k>/<n>` com commit `falhou`
  const decididos = new Set(); // nonces de tentativa já decididas: conferida, falhou, revertida, rodada, carimbo
  for (const m of marcas) {
    if (m.tipo === "falhou") {
      falhadas.add(`${m.task}/${m.tentativa}`);
      if (!m.coberta && m.trailers?.["Conducao-Falha-Recusada"] !== "sim") falhas.set(m.task, (falhas.get(m.task) ?? 0) + 1);
      if (m.ambiente) falhasAmbiente.set(m.task, (falhasAmbiente.get(m.task) ?? 0) + 1);
      if (m.pergunta) falhasPergunta.set(m.task, (falhasPergunta.get(m.task) ?? 0) + 1);
      if (m.espera) esperasCumpridas.set(m.task, (esperasCumpridas.get(m.task) ?? 0) + 1);
    }
    const n = m.trailers?.["Conducao-Nonce"];
    if (n && (m.tipo === "conferida" || m.tipo === "falhou" || m.tipo === "revertida" || m.tipo === "rodada" || m.tipo === "carimbo")) decididos.add(n);
  }
  // Filha cuja tentativa o git já decidiu, pela sessão que a marca grava, com a correção de sessão
  // aplicada (`decididasComSessaoDasMarcas`, marcas.mjs).
  const decididasComSessao = decididasComSessaoDasMarcas(marcas);
  // Verificação vermelha: revertida sem o commit `falhou` da mesma tentativa é
  // falha decidida ainda por gravar (a gravação sai no `abrir` seguinte).
  const revertidasSemFalha = new Map();
  for (const m of marcas)
    if (m.tipo === "revertida" && !feitas.has(m.task) && !falhadas.has(`${m.task}/${m.tentativa}`))
      revertidasSemFalha.set(m.task, { tentativa: m.tentativa, nonce: m.trailers?.["Conducao-Nonce"] ?? null });

  const emVoo = new Map();
  for (const r of refs) {
    subir(r.task, r.tentativa);
    if (feitas.has(r.task) || refusedPending.has(r.task) || encerradas.get(r.task)?.has(r.tentativa)) continue;
    const atual = emVoo.get(r.task);
    if (!atual || r.tentativa > atual.tentativa) emVoo.set(r.task, r);
  }
  for (const t of recusadas) if (feitas.has(t)) recusadas.delete(t);
  const pendentes = new Map();
  for (const r of trazidas) {
    subir(r.task, r.tentativa);
    if (feitas.has(r.task) || encerradas.get(r.task)?.has(r.tentativa)) continue;
    pendentes.set(r.task, r);
  }
  return { feitas, recusadas, emVoo, falhas, falhasAmbiente, falhasPergunta, esperasCumpridas, maxTent, trazidas: pendentes, decididos, decididasComSessao, revertidasSemFalha, publicacaoPendente };
}

// ── decisão (pura) ───────────────────────────────────────────────────────────

const AVISO_RE = /^(T\d{1,3})-(OK|FALHA|PASSADA)\s+(\S+)(?:\s+.*)?\s+(\S+)$/;

/**
 * Aviso da filha: `T<k>-OK <sha8> <nonce>`, `T<k>-FALHA <motivo…> <nonce>` ou
 * `T<k>-PASSADA <sha8> <nonce>` — a passada de máquina que consertou, no rito do
 * gate por arquivo: trazida como o OK e fechada por `--rodada maquina`, fora do
 * teto de falhas. A forma antiga, exatamente `T<k>-FALHA passada-de-maquina-consertou
 * <nonce>`, é a mesma passada, sem sha (`arg` null); com outro token no meio, é falha.
 * Só a task com caso por arquivo tem passada: nas outras, `regraTrazer`/`regraVigia` a leem como FALHA.
 */
export function lerAviso(aviso) {
  const m = AVISO_RE.exec(String(aviso ?? "").trim());
  if (!m) return null;
  const passada = avisoDePassada(aviso, m[1], m[4]);
  if (m[2] === "FALHA" && passada) return { task: m[1], tipo: "PASSADA", arg: null, nonce: m[4], antigo: true };
  // PASSADA fora da forma (`T<k>-PASSADA <sha8> <nonce>`, três tokens) não é aviso legível.
  if (m[2] === "PASSADA" && !passada) return null;
  return { task: m[1], tipo: m[2], arg: m[3], nonce: m[4] };
}

/**
 * Estado da filha como a entrada o traz, sem depender de caixa nem do prefixo
 * da API (P16 do ATRM-51, C24 do VEGA-28): `archived`, ` Archived ` e
 * `SESSION_STATUS_ARCHIVED` são `ARCHIVED`. Antes, só a forma exata contava, e
 * a filha arquivada voltava a ser arquivada e ocupava vaga do teto.
 */
export function estadoDaFilha(estado) {
  if (typeof estado !== "string") return estado;
  return estado.trim().toUpperCase().replace(/^SESSION_STATUS_/, "");
}

/**
 * Mudança de plano que o sim do operador não cobre (F4.17, review de segurança):
 * task que muda de classe, task que ganha ou perde publicação ou caminho
 * clínico, e task já sensível que troca o que publica, o caminho clínico que
 * toca ou a fase. Task nova comum (classe `null` → `comum`) não conta (C24 do
 * VEGA-28: o re-plano da T10–T12 do ATRM-52 evitou task nova só para não
 * derrubar a herança). `ids` restringe às tasks dadas; sem ele, todas.
 */
export function mudancasQuePerguntam(de, para, ids = null) {
  const todos = ids ?? [...new Set([...de.porId.keys(), ...para.porId.keys()])];
  const sensivel = (t) => Boolean(t && (t.publicacao.length || t.protegida.length));
  const out = [];
  for (const id of todos) {
    const a = de.porId.get(id);
    const b = para.porId.get(id);
    const classeDe = a?.classe ?? null;
    const classePara = b?.classe ?? null;
    if (classeDe !== classePara && !(classeDe === null && classePara === "comum")) {
      out.push({ task: id, de: classeDe, para: classePara });
      continue;
    }
    // Marca do `satisfies` trocada (VEGA-39 T14): muda o que a conferência exige, e o sim que viu o
    // plano antigo não a cobre.
    const marcas = marcasDoSatisfiesTrocadas(a, b);
    if (marcas) {
      out.push({ task: id, marcas });
      continue;
    }
    // Segmento de tela clínica dos Steps libera o `trazer` (P21/P24): mudá-lo é mudar sensibilidade.
    // As telas são do adaptador que leu cada plano (`codigoDoPlano`).
    const segA = JSON.stringify(gitConducao.segmentosDosSteps(a?.passos ?? [], codigoDoPlano(de)));
    const segB = JSON.stringify(gitConducao.segmentosDosSteps(b?.passos ?? [], codigoDoPlano(para)));
    // `simProprio` (D18a) mudado — a task passou a alterar o existente, ou a tocar caminho clínico — é
    // mudar sensibilidade: o sim antigo, do ciclo ou da task, não a cobre.
    const simDe = a?.simProprio ?? null;
    const simPara = b?.simProprio ?? null;
    if (sensivel(a) !== sensivel(b) || (a && b && segA !== segB) || (!a && segB !== "[]") || (a && b && simDe !== simPara)) out.push({ task: id, sensibilidade: true });
    else if (
      sensivel(a) &&
      (JSON.stringify(a.publicacao) !== JSON.stringify(b.publicacao) ||
        // A publicação que sai do fechamento para dentro da task (ou o contrário) muda o que pede sim.
        (a.publicacaoNoFechamento ?? null) !== (b.publicacaoNoFechamento ?? null) ||
        (a.publicacaoEmOutraTask ?? null) !== (b.publicacaoEmOutraTask ?? null) ||
        JSON.stringify(a.protegida) !== JSON.stringify(b.protegida) ||
        a.fase !== b.fase)
    )
      out.push({ task: id, sensibilidade: true });
  }
  return out;
}

/**
 * Mudança de alcance que só o ruling do operador (`/replan`) carrega: task que
 * nasce ou some, ou que troca `**Outputs:**` (Output declarado libera o
 * `trazer`), Verificação (a maestra a executa) ou estação. A herança pelo sim
 * do ciclo sem ruling exige lista vazia (review do hotfix pós-ATRM-52).
 */
export function mudancasDeAlcance(de, para) {
  const ids = [...new Set([...de.porId.keys(), ...para.porId.keys()])];
  return ids.filter((id) => {
    const a = de.porId.get(id);
    const b = para.porId.get(id);
    if (!a || !b) return true;
    return (
      JSON.stringify(a.outputs) !== JSON.stringify(b.outputs) ||
      a.verificacao !== b.verificacao ||
      // Pós-merge muda o que a conferência exige (`verde` ⇒ `declarada-pos-merge`): é alcance.
      Boolean(a.posMerge) !== Boolean(b.posMerge) ||
      a.estacao !== b.estacao ||
      a.fase !== b.fase
    );
  });
}

/** Campos do plano parseado que decidem a condução de uma task (T22 passo 1). */
// `verificacao` e `posMerge` entram porque o `conferir` os lê do plano congelado: trocá-los sem
// mudar a lista deixava a condução sob o plano velho (percalço 1 da F0 do L4, hotfix
// conducao-niveis-e-replano). `marcas` (as do `satisfies`) entram pelo mesmo motivo: a conferência as
// lê do plano congelado, e a troca só da marca deixava o re-plano calado (VEGA-39 T14, T52 do L4).
const CAMPOS_DO_PLANO = ["fase", "deps", "classe", "outputs", "publicacao", "publicacaoNoFechamento", "publicacaoEmOutraTask", "estacao", "verificacao", "posMerge", "empurraNoMeio", "verificacaoVence", "marcas", "someDoBanco"];

/**
 * Tasks cujo plano parseado mudou entre dois planos: as que nasceram, sumiram
 * ou mudaram algum de `CAMPOS_DO_PLANO`. Blob diferente com lista vazia é
 * mudança que não toca a condução (§13, nota, typo).
 */
export function diferencaDoPlano(antigo, novo) {
  const ids = [...new Set([...antigo.porId.keys(), ...novo.porId.keys()])];
  const out = [];
  for (const id of ids) {
    const de = antigo.porId.get(id);
    const para = novo.porId.get(id);
    if (!de || !para) {
      out.push({ task: id, mudou: de ? "sumiu" : "nasceu" });
      continue;
    }
    const campos = CAMPOS_DO_PLANO.filter((c) => JSON.stringify(de[c]) !== JSON.stringify(para[c]));
    if (campos.length)
      out.push({ task: id, mudou: "campos", campos: Object.fromEntries(campos.map((c) => [c, { de: de[c], para: para[c] }])) });
  }
  return out;
}

/** Re-plano de ruling do `/replan` (F4.17): a política mora em `verbos.mjs`, que o rito de rodadas também lê. */
export { rulingDoReplano };

/**
 * A ordem das regras do `proximo` (VEGA-29 T7): a primeira que devolve ação
 * decide. É o contrato da decisão — a rede de arquivamento antes de tudo, o
 * fechamento e a autorização antes da fase, e dentro dela trazer antes da
 * vigia, a vigia antes do fazer-condutora e do abrir (ela preenche `reabrir`), e a
 * pergunta `sem-saida` por último, sempre decidindo.
 */
export const ORDEM_DAS_REGRAS = Object.freeze([
  regraArquivar,
  // old-mode:start
  regraPassagem,
  // old-mode:end
  regraFaseForaDoPlano,
  regraFecharCiclo,
  regraEncerrarSessao,
  // old-mode:start
  regraPassarNaFronteira,
  // old-mode:end
  regraAutorizarFase,
  regraReplano,
  regraReabertaSemFechamento,
  regraPublicacaoRecusada,
  regraTrazidaSemConferencia,
  // old-mode:start
  regraCiDevido,
  // old-mode:end
  regraOrdemDoBanco,
  regraBancoSemPublicacao,
  regraTrazer,
  regraVigia,
  regraFazerCondutora,
  regraAbrir,
  regraEsperar,
  regraWorkstation,
  regraFecharFase,
  regraSemSaida,
]);

/**
 * Saída gerada declarada (`saidas_geradas` do `.vega/`, a mesma lista do
 * `git-guard`; HN-29 T23) não ocupa vaga: as tasks em voo e as prontas de
 * servidor chegam à `regraAbrir` sem ela nos Outputs, e duas tasks que só
 * dividem saída gerada abrem juntas — o conflito nela, no `trazer`, vira
 * regeneração. O plano não muda: só a leitura da vaga.
 */
export function semSaidasGeradasNaVaga(ctx, geradas) {
  if (!geradas.length) return ctx;
  const gerada = new Set(geradas);
  const sem = (t) => ({ ...t, outputs: t.outputs.filter((o) => !gerada.has(o)) });
  const voo = Object.getOwnPropertyDescriptor(ctx, "vooAtivo").get;
  const servidor = Object.getOwnPropertyDescriptor(ctx, "servidor").get;
  return Object.defineProperties(ctx, {
    vooAtivo: { get: () => voo.call(ctx).map((v) => ({ ...v, t: sem(v.t) })), enumerable: true, configurable: true },
    servidor: { get: () => servidor.call(ctx).map(sem), enumerable: true, configurable: true },
  });
}

/**
 * O contexto da decisão (regras.mjs `contextoDaDecisao`), com a fábrica de
 * ações `acao` e os auxiliares desta casa injetados. Os campos estão descritos lá;
 * `geradas` são os caminhos das saídas geradas declaradas (`semSaidasGeradasNaVaga`);
 * `consentimentos` são os casos do ciclo no git (`lerConsentimentos`); `modelo` é o id do modelo
 * da sessão que chama (`proximo --modelo`), que o recibo da decisão do agente nomeia.
 */
export function contextoDoProximo({ ciclo, head, plano, planoBlob, planoHead, planoHeadBlob, diffPlano, autorizacoes, estado, entrada = {}, agora = null, reinicioEm = null, encerradas = new Set(), repo = null, replanos = null, anteriores = [], planoHeadTexto = null, planoTexto = null, reconhecer = parsePhaseCommit, autorizacaoDoCiclo = null, conferencia = [], temCi = true, geradas = [], tiers = {}, passagem = null, consentimentos = [], niveis: arranjo = 2, emEspera = new Set(), newMode = false, seguraPublicacao = false, modelo = null, despacho = null, host = null, consertosDaFase = null, quemConduz = [], publicacoesAutorizadas: autorizadas = null, hosts = null, hostDaCondutora: appDaCondutora = null, aberturas = null, ciDevido = null, linePhaseId = null, greenContainsClosing = false, banco = null, juncaoRecusada = new Map() }, acao) {
  // Prazo estendido por andamento (conducao-prazo-com-progresso): a ação que decide depois da vigia
  // (esperar, abrir…) leva a extensão ao log; só aditivo, e a pergunta segue como a regra a fez.
  const comExtensao = (tipo, alvo, tentativa, campos) => {
    const a = acao(tipo, alvo, tentativa, campos);
    return ctx.estendidos?.length && a.acao !== "perguntar" && a.prazoEstendido === undefined ? { ...a, prazoEstendido: ctx.estendidos.map((e) => e.task).join("+") } : a;
  };
  const ctx = contextoDaDecisao(
    { ciclo, head, plano, planoBlob, planoHead, planoHeadBlob, diffPlano, autorizacoes, estado, entrada, agora, reinicioEm, encerradas, repo, replanos, anteriores, planoHeadTexto, planoTexto, reconhecer, autorizacaoDoCiclo, conferencia, temCi, tiers, passagem, consentimentos, niveis: arranjo, emEspera, newMode, seguraPublicacao, despacho, host, hosts, hostDaCondutora: appDaCondutora, quemConduz, aberturas, ciDevido, linePhaseId, greenContainsClosing, banco, juncaoRecusada, publicacoesAutorizadas: autorizadas },
    {
      acao: comExtensao,
      nonce,
      lerAviso,
      estadoDaFilha,
      diferencaDoPlano,
      mudancasQuePerguntam,
      mudancasDeAlcance,
      rulingDoReplano,
      replanoSozinho,
      reciboDoAgente: (a) => reciboDoAgente({ ...a, modelo }),
      nomeDoOperador: () => (repo ? adaptador.nomeDoOperador(repo) : "o operador"),
      tasksQueMudaramDeClasse,
      textoDaProximaSessao,
      textoDoFechamento,
      // old-mode:start
      // A árvore da herdeira nasce sem o que o `adotar` dá (hotfix conducao-arvore-pronta): o
      // texto manda adotá-la logo depois do trazer-ramo, com as reservas que a árvore anterior gravou.
      textoDaHerdeira: (o) => textoDaHerdeira({ ...o, adotar: repo ? adotarDaHerdeira(repo, ciclo, o?.trazer?.ramo ?? null) : null }),
      prazoConfirmacaoMin: BOTOES.prazoConfirmacaoPassagemMin,
      // old-mode:end
      fechamentoDoCiclo: () => fechamentoDoProjeto(repo),
      casoDeConferencia,
      opcoesDaConferencia,
      tetoPadrao: BOTOES.tetoFilhasPadrao,
      tetoFalhasAmbiente: BOTOES.tetoFalhasAmbiente,
      silencioFilhaCaidaMin: BOTOES.silencioFilhaCaidaMin,
      epoch,
    },
  );
  // A conta do que a fase já consertou, por espécie (VEGA-42 T25): as regras de conserto a leem; sem ela, perguntam.
  ctx.consertosDaFase = consertosDaFase;
  return semSaidasGeradasNaVaga(ctx, geradas);
}

/** A chave com que o modo novo cala uma parada: o motivo e a task, ou a fase. */
const chaveDaParada = (d) => `${d.motivo}:${d.task ?? d.fase ?? ""}`;

/** Modo novo: a pergunta já levada ao operador não vale como decisão, e a regra seguinte decide (`comAlcance`). */
const semAsCaladas = (decidida, caladas) => (decidida && !caladas.has(chaveDaParada(decidida)) ? decidida : null);

/** As perguntas abertas e o clique, conforme o modo do ciclo (`params.newMode`, VEGA-38 T18). */
function comOModoDoCiclo(pelasRegras, params, decidirDeNovo) {
  const newMode = params.newMode === true;
  const opcoes = { newMode, plan: params.plano, done: params.estado?.feitas };
  const decidida = comSimDaTaskSensivel(comPerguntasAbertas(pelasRegras, params.entrada?.perguntasAbertas, opcoes), params, decidirDeNovo);
  return newMode ? comAvisoDeClique(decidida, params.entrada?.filhas) : decidida;
}

/**
 * A ação do `proximo`, decidida sem I/O: a primeira das `ORDEM_DAS_REGRAS`
 * que decide, sobre o contexto de `contextoDoProximo` (parâmetros lá). A
 * fábrica `acao` põe em toda ação o nonce do HEAD, o ciclo e o blob do plano.
 */
export function decidir(params) {
  const { ciclo, head, planoBlob } = params;
  const fabrica = (tipo, alvo, tentativa, campos) => ({
    acao: tipo,
    nonce: nonce(ciclo, alvo, tentativa, head),
    ciclo,
    head,
    plano: planoBlob,
    ...campos,
  });
  // A pergunta das regras sai pelo construtor único (pergunta.mjs, T12).
  const contexto = (params, emEspera) => contextoDoProximo({ ...params, emEspera }, pergunta.comPergunta(fabrica));
  const pelasRegras = (emEspera, caladas = new Set(), seguraPublicacao = false) => {
    const ctx = contexto({ ...params, seguraPublicacao }, emEspera);
    const propria = decididasDeQuemConduz(ctx);
    for (const regra of ORDEM_DAS_REGRAS) {
      const decidida = semAsCaladas(regra(ctx), caladas);
      if (decidida) return comAvisoDeQuemConduz(comCiDevido(decidida, params), propria);
    }
    throw new Error("decidir: nenhuma regra decidiu — regraSemSaida, a última, sempre decide");
  };
  return comOModoDoCiclo(pelasRegras, params, decidir);
}

/**
 * Toda ação da fase que começou devendo CI leva a dívida (VEGA-44 T43): é por ela que a herdeira
 * sabe qual rodada ler (`gh run view <run>`) e põe o veredito em `entrada.ciDevido`. A pergunta
 * passa como veio (o construtor a reconhece por identidade).
 */
function comCiDevido(decidida, params) {
  if (decidida.acao === "perguntar" || decidida.ciDevido !== undefined) return decidida;
  const divida = estadoDaDivida(params);
  if (!divida || divida.estado === "paga") return decidida;
  return { ...decidida, ciDevido: { fase: params.ciDevido.fase, sha: divida.sha, run: divida.run, estado: divida.estado } };
}

/**
 * A `task-sensivel` lê o sim que o operador anotou pelo nome de cada task que ela lista (VEGA-42 T6;
 * `conferirSimDaTaskSensivel`): todas cobertas ⇒ vira a aprovação de cada uma (o mesmo efeito do sim dado
 * na pergunta) e as regras decidem de novo, sem o leitor (uma passada só); uma que não cobre ⇒ a
 * pergunta segue inteira. Sem `conferirSim` em `params` (testes e chamadores sem adaptador) não muda nada.
 * O sim da repetição nunca a cobre, e caminho clínico e publicação seguem perguntando (D-VEGA42-8).
 */
export function comSimDaTaskSensivel(decidida, params, decidirDeNovo) {
  if (decidida?.acao !== "perguntar" || decidida.motivo !== "task-sensivel" || typeof params.conferirSim !== "function") return decidida;
  const listadas = Array.isArray(decidida.tasks) ? decidida.tasks : [];
  if (!listadas.length) return decidida;
  let definem = null;
  try {
    definem = definemAParadaDe(params.repo ? adaptador.codigoDoAdaptador(params.repo) : adaptador.codigoDoNucleo());
  } catch (e) {
    // A parada segue, mas o motivo fica à vista (VEGA-42 T27, achado alto 5): o `catch` mudo escondia o adaptador que não carrega.
    process.stderr.write(`conducao: sim da task sensível não lido (${String(e?.message ?? e).split("\n")[0]}) — a pergunta segue inteira\n`);
    return decidida;
  }
  const novas = [];
  for (const x of listadas) {
    const t = params.plano?.porId?.get(x.task);
    if (!t) return decidida;
    const r = conferirSimDaTaskSensivel({
      task: x.task,
      caminhos: [...(x.caminhosProtegidos ?? t.protegida ?? [])],
      publicacao: (x.publicacao ?? t.publicacao ?? []).length > 0,
      coordenadas: t.coordenadas ?? null,
      consentimentos: params.consentimentos ?? [],
      ciclo: params.ciclo,
      fase: decidida.fase,
      instrucoes: params.instrucoes ?? null,
      conferirSim: params.conferirSim,
      definemAParada: definem,
    });
    if (r.resultado !== "segue") return decidida;
    novas.push({ task: x.task, nonce: decidida.nonce, sim: r.sim?.id ?? null });
  }
  return decidirDeNovo({ ...params, conferirSim: null, entrada: { ...params.entrada, aprovacoes: [...(params.entrada?.aprovacoes ?? []), ...novas] } });
}

/**
 * O aviso da marca que gravou quem conduz como filha decidida (hotfix condutora-nao-se-arquiva):
 * a rede não arquiva a própria sessão, e a marca se corrige com `corrigir-sessao`.
 */
export function avisoDeQuemConduz(decididas) {
  return decididas
    .map((d) => `a marca ${d.marca} da ${d.task}${d.sha ? ` (${String(d.sha).slice(0, 8)})` : ""} grava como operária ${d.sessao}, que é a sessão de quem conduz: a rede de arquivamento não a arquiva; corrigir com corrigir-sessao ${d.task} --de ${d.sessao} --para <id da operária, o session_id que mandou o aviso de ${d.task}>`)
    .join("; ");
}

/** A ação decidida, com `avisoQuemConduz` quando alguma marca grava quem conduz como operária. */
export function comAvisoDeQuemConduz(decidida, decididas) {
  return decididas.length ? Object.assign(decidida, { avisoQuemConduz: avisoDeQuemConduz(decididas) }) : decidida;
}

/**
 * As listas do modo antigo, lidas da tabela única (`stop-scope.mjs`, VEGA-38 T18): as que seguram só a task
 * (hotfix conducao-pergunta-aberta-nao-trava; VEGA-42 T12, T30, AC-VEGA42-3) e as que param a fase. A
 * classificação é total e fecha para o lado seguro: motivo fora de `PERGUNTAS_QUE_SEGURAM_SO_A_TASK` para a
 * fase; o teste da varredura reprova o motivo novo sem classe.
 */
export const PERGUNTAS_QUE_ESPERAM_O_OPERADOR = Object.freeze(["conferencia-do-operador", "pergunta-da-filha", "task-sensivel"]);
export const PERGUNTAS_QUE_SEGURAM_SO_A_TASK = legacyMotives("holds");
export const PERGUNTAS_QUE_NAO_SEGUEM = legacyMotives("stops");

/** A pergunta desse motivo, numa task, segura só a task: só quem está na lista dos que seguram (motivo sem classe para a fase). */
export const perguntaQueEspera = (motivo) => typeof motivo === "string" && PERGUNTAS_QUE_SEGURAM_SO_A_TASK.includes(motivo);

/** A forma de um motivo de pergunta da task registrada (a entrada guarda a pergunta que a condutora já levou, de qualquer classe). */
const motivoDeForma = (motivo) => typeof motivo === "string" && /^[a-z][a-z0-9-]*$/.test(motivo);

/**
 * A pergunta aberta não trava o que não depende dela (hotfix conducao-pergunta-aberta-nao-trava,
 * 28/11/2026). `abertas` é o `perguntasAbertas` da entrada: as perguntas que a condutora já levou
 * ao operador (`task`, `tentativa`, `motivo`; com `respondidaEm`, já respondida, só conta na pausa
 * do prazo). Quando as regras decidem uma pergunta de `PERGUNTAS_QUE_ESPERAM_O_OPERADOR` que casa
 * com uma aberta, a task dela entra em `emEspera` (na `task-sensivel`, toda task que ela lista) e
 * as regras decidem de novo: a task parada não é trazida, conferida nem vigiada, quem depende dela
 * não abre (não está feita), e a vaga e os Outputs dela seguem ocupados (segue em voo). A ação que
 * sai leva `perguntasAbertas`, as que seguem com o operador. Sem outra coisa a fazer — só esperar
 * filhas paradas, sem vaga, ou `sem-saida` —, a primeira pergunta volta como hoje. A ordem não muda:
 * a pergunta que ainda não foi levada sai primeiro, e nenhuma resposta é dada aqui.
 */
export function comPerguntasAbertas(pelasRegras, abertas, { newMode = false, plan = null, done = new Set() } = {}) {
  if (newMode) return comAlcance(pelasRegras, abertas, { plan, done });
  const vivas = (Array.isArray(abertas) ? abertas : []).filter((p) => p && typeof p.task === "string" && typeof p.motivo === "string" && p.respondidaEm == null);
  const emEspera = new Set();
  const congeladas = [];
  // `esgotou`: as regras não tinham mais nada a fazer (só esperar, ou a pergunta repetida). Aí a
  // aberta que elas não perguntaram (respondida sem `respondidaEm`, ou superada) sai em
  // `perguntasSemEco`, para a condutora consertar a lista; e também quando a ação é sobre a task
  // dela (a vigia acusou o prazo, por exemplo). Fora disso, outra ação pode só ter vindo na frente.
  const com = (d, esgotou) => {
    const semEco = vivas.filter(
      (p) => (esgotou || p.task === d.task) && !congeladas.some((c) => c.task === p.task && c.motivo === p.motivo && c.tentativa === p.tentativa),
    );
    // No próprio objeto: a pergunta construída que se copia sai sem `ponteiro`.
    return Object.assign(
      d,
      congeladas.length ? { perguntasAbertas: congeladas } : {},
      semEco.length ? { perguntasSemEco: semEco.map(({ task, tentativa, motivo }) => ({ task, tentativa, motivo })) } : {},
    );
  };
  const soEspera = (d) =>
    d.motivo === "sem-saida" ||
    (d.acao === "esperar" && (d.motivo === "sem-vaga" || (["filhas-em-voo", WAIT_REASON].includes(d.motivo) && (d.emVoo ?? []).every((id) => emEspera.has(id)))));
  let primeira = null;
  for (;;) {
    const d = pelasRegras(emEspera);
    // A `task-sensivel` é uma por fase e lista as pendentes: casa pela listada em qualquer posição,
    // porque a primeira (a `task` da ação) muda com a ordem das prontas.
    const listadas = d.motivo === "task-sensivel" && Array.isArray(d.tasks) ? d.tasks.map((x) => x.task) : [d.task];
    const item =
      d.acao === "perguntar" && perguntaQueEspera(d.motivo) && (d.motivo === "task-sensivel" || /^T\d{1,3}$/.test(d.task ?? ""))
        ? vivas.find((p) => p.motivo === d.motivo && (d.motivo === "task-sensivel" ? listadas.includes(p.task) : p.task === d.task && p.tentativa === d.tentativa))
        : null;
    if (!item) {
      if (!primeira) return vivas.length ? com(d, d.acao === "esperar") : d;
      return soEspera(d) ? com(primeira, true) : com(d, d.acao === "esperar");
    }
    primeira ??= d;
    // Resposta parcial lida item a item: a task listada cujo item já tem `respondidaEm` não entra na espera.
    const respondidas = new Set((Array.isArray(abertas) ? abertas : []).filter((p) => p && p.motivo === d.motivo && p.respondidaEm != null).map((p) => p.task));
    const novas = listadas.filter((id) => !emEspera.has(id) && !(d.motivo === "task-sensivel" && respondidas.has(id)));
    // Rede: a regra que devolve a pergunta de uma task já parada não pode girar o laço.
    if (!novas.length) return com(primeira, true);
    for (const id of novas) emEspera.add(id);
    // Os itens da entrada que casaram: na `task-sensivel`, todo item dela cuja task a pergunta lista
    // (a condutora pode gravar um por task, e nenhum deles é lista velha).
    const casados = d.motivo === "task-sensivel" ? vivas.filter((p) => p.motivo === "task-sensivel" && listadas.includes(p.task)) : [item];
    for (const p of casados) if (!congeladas.some((c) => c.task === p.task && c.motivo === p.motivo && c.tentativa === p.tentativa)) congeladas.push({ task: p.task, tentativa: p.tentativa, motivo: p.motivo });
  }
}

/**
 * O modo novo (VEGA-38 T18, AC-VEGA38-1, AC-VEGA38-2): cada parada segura o que o alcance dela diz
 * (`scopeOf`). A task de um item aberto (`task` ou `cited`) entra em `emEspera` desde o começo; a
 * pergunta que as regras tornam a fazer sobre um item já levado (plano mudado, task sensível, CI
 * vermelho) é calada e o resto segue, segurando as tasks listadas, ou, na de publicação, só o que
 * publica. Alcance `all` nunca é calado. Acabado o que não depende, sai `esperar` com o que está preso
 * e nenhuma resposta escolhida. `pelasRegras(emEspera, caladas, seguraPublicacao)`.
 */
function comAlcance(pelasRegras, abertas, { plan, done }) {
  const vivas = (Array.isArray(abertas) ? abertas : []).filter((p) => p && typeof p.motivo === "string" && p.respondidaEm == null && scopeOf(p.motivo) !== "all");
  const emEspera = new Set(vivas.filter((p) => ["task", "cited"].includes(scopeOf(p.motivo)) && typeof p.task === "string").map((p) => p.task));
  const caladas = new Set();
  const presoPor = new Map(vivas.filter((p) => emEspera.has(p.task)).map((p) => [p.task, p.motivo]));
  let seguraPublicacao = vivas.some((p) => scopeOf(p.motivo) === "publication");
  let primeira = null;
  const espera = (d) => ({
    acao: "esperar",
    nonce: d.nonce,
    ciclo: d.ciclo,
    head: d.head,
    plano: d.plano,
    motivo: "esperando-resposta",
    fase: d.fase ?? primeira?.fase,
    presas: [...presoPor].map(([task, motivo]) => ({ task, motivo })),
    dependentes: dependentsOf(plan, emEspera, done),
    ...(seguraPublicacao ? { publicacaoPresa: true } : {}),
    perguntasAbertas: vivas.map(({ task, tentativa, motivo }) => ({ task, tentativa, motivo })),
  });
  for (;;) {
    const d = pelasRegras(emEspera, caladas, seguraPublicacao);
    const listadas =
      d.motivo === "task-sensivel" && Array.isArray(d.tasks)
        ? d.tasks.map((x) => x.task)
        : Array.isArray(d.tasksMudadas)
          ? d.tasksMudadas.map((x) => x.task)
          : d.task
            ? [d.task]
            : [];
    const alcance = d.acao === "perguntar" || d.motivo === "publicacao-recusada" ? scopeOf(d.motivo) : "all";
    // Publicação recusada é decisão já dada: não precisa de item na entrada para segurar só a task dela.
    const levada =
      alcance !== "all" &&
      (d.motivo === "publicacao-recusada" ||
        vivas.some((p) => p.motivo === d.motivo && (alcance === "publication" || listadas.includes(p.task))));
    const chave = chaveDaParada(d);
    if (!levada || caladas.has(chave)) {
      const parado =
        d.motivo === "sem-saida" ||
        (d.acao === "esperar" &&
          (d.motivo === "sem-vaga" || d.motivo === "ci-devido" || (["filhas-em-voo", WAIT_REASON].includes(d.motivo) && (d.emVoo ?? []).every((id) => emEspera.has(id)))));
      if (parado && (emEspera.size || seguraPublicacao || primeira)) return primeira && !vivas.length ? primeira : espera(d);
      const fora = [...presoPor].map(([task, motivo]) => ({ task, motivo }));
      return fora.length ? Object.assign(d, { presas: fora }) : d;
    }
    primeira ??= d;
    caladas.add(chave);
    if (alcance === "publication") {
      seguraPublicacao = true;
      if (d.motivo !== "publicacao-recusada") continue;
    }
    const respondidas = new Set((Array.isArray(abertas) ? abertas : []).filter((p) => p && p.motivo === d.motivo && p.respondidaEm != null).map((p) => p.task));
    for (const id of listadas)
      if (!respondidas.has(id)) {
        emEspera.add(id);
        presoPor.set(id, d.motivo);
      }
  }
}

/**
 * A filha parada num clique vira aviso no primeiro turno em que aparece (VEGA-38 T18, só no modo novo),
 * qualquer que seja a ação do turno. Grava no próprio objeto: a pergunta construída não se copia.
 */
function comAvisoDeClique(decidida, filhas) {
  const paradas = (Array.isArray(filhas) ? filhas : []).filter(
    (f) => f && !f.aviso && estadoDaFilha(f.estado) !== "ARCHIVED" && (estadoDaFilha(f.statusBucket) === "BLOCKED" || estadoDaFilha(f.estado) === "REQUIRES_ACTION"),
  );
  if (!paradas.length) return decidida;
  const avisos = paradas.map((f) => `${f.task ?? "uma task"} está parada num clique na sessão ${f.sessao ?? "sem id"}: só o operador pode responder`);
  return Object.assign(decidida, { avisoOperador: [...(decidida.avisoOperador ?? []), ...avisos] });
}

/**
 * Os passos do ramo no fechamento da fase e do ciclo (VEGA-37 T9, §2.2#3): a
 * condutora empurra o ramo, se inscreve na proposta e lê o CI pelo próprio
 * laço, sem pedir a uma sessão acima. Sobre a ação que as regras decidiram
 * para o fechamento (`esperar ci-pendente`, `encerrar-sessao`, `fechar-ciclo`),
 * em ordem:
 *   1. `empurrar-ramo` — a ponta do ramo no origin (`ramo.noOrigin`, pela
 *      referência de rastreio) não é o HEAD;
 *   2. `inscrever-na-proposta` — empurrado e a entrada sem `inscrita: true`
 *      (a condutora chama `subscribe_pr_activity`; o script só emite);
 *   3. `esperar ci-pendente` com `passo: "ci"` — o verbo `ci` que já existe,
 *      cujo veredito a condutora põe na entrada (`ci`).
 * CI verde ou vermelho no HEAD já pressupõe o ramo no origin: a ação passa
 * como veio. Projeto sem CI (`temCi: false`, que é também sem proposta) só
 * empurra, e os dois pulos saem na ação. Sem `ramo` (árvore sem `origin`, ou
 * HEAD destacado) não há para onde empurrar e a ação passa como veio.
 *
 * Em 3 níveis (VEGA-20 T37, D10a do operador, 21/11/2026) a inscrição na
 * proposta é da maestra, do começo ao fim do ciclo: a condutora empurra e lê
 * o CI, sem `inscrever-na-proposta` e sem cobrar `inscrita` da entrada.
 */
export function comPassosDoRamo(decidida, { ramo, temCi, entrada = {}, niveis = 2 }) {
  const { ciclo, head, plano } = decidida;
  const fabrica = (tipo, alvo, tentativa, campos) => ({ acao: tipo, nonce: nonce(ciclo, alvo, tentativa, head), ciclo, head, plano, ...campos });
  const doFechamento =
    (decidida.faseSeguinte !== undefined || decidida.fase === "ciclo") &&
    (decidida.acao === "encerrar-sessao" || decidida.acao === "fechar-ciclo" || (decidida.acao === "esperar" && decidida.motivo === "ci-pendente"));
  if (!doFechamento || !ramo) return decidida;
  if (temCi && decidida.acao !== "esperar") return decidida;
  const alvo = decidida.fase;
  if (ramo.noOrigin !== head) {
    const pulos = temCi ? [] : [{ passo: "inscrever-na-proposta", motivo: "projeto-sem-proposta" }, { passo: "ci", motivo: "projeto-sem-ci" }];
    return fabrica("empurrar-ramo", `ramo:${alvo}`, 0, { fase: alvo, ramo: ramo.nome, sha: head, depois: decidida.acao, ...(pulos.length ? { pulos, motivo: gitConducao.motivoDosPulos(pulos) } : {}) });
  }
  if (!temCi) return decidida;
  if (niveis !== 3 && entrada.inscrita !== true)
    return fabrica("inscrever-na-proposta", `inscricao:${alvo}`, 0, { fase: alvo, ramo: ramo.nome, proposta: entrada.proposta?.numero ?? null, ferramenta: "subscribe_pr_activity", depois: "ci" });
  return { ...decidida, passo: "ci" };
}

// old-mode:start
/**
 * `passar F<n>`: o rótulo da passagem é a fase de quem sai. Refaz o `proximo` com a
 * mesma entrada e, quando ele emite `passar`, recusa fase diferente da da ação
 * (`passar F3` sobre `passar F2` gravava "F3 em passagem" e a herdeira repetia a
 * passagem). Outra ação emitida não é julgada aqui: a fronteira limpa é de `gitConducao.passar`.
 */
export function conferirFaseDoPassar({ repo, ciclo, fase, entrada }) {
  if (!fase) return;
  const p = proximo({ repo, ciclo, entrada });
  if (p.acao === "passar" && p.fase !== fase)
    throw new ErroPlano("passar-fase-trocada", `o proximo emite passar ${p.fase} (a fase de quem sai; seguinte ${p.faseSeguinte}), não passar ${fase}: rode passar ${p.fase}`);
}

/**
 * As filhas que o git decidiu (marca com `Conducao-Sessao-Filha`), da fase que o `passar` passa e
 * das não encerradas, que a entrada não traz como `archived` — ausente da lista conta como viva
 * (hotfix conducao-filha-conferida-arquivada: a F1 do ATRM-40 passou com `filhas: []` e quatro
 * operárias vivas). Pelo git e pelo plano do HEAD, sem depender de o `proximo` chegar à regra.
 */
export function filhasVivasNoPassar({ repo, ciclo, fase, filhas, estado, marcas, entrada = {} }) {
  let plano = null;
  try {
    plano = lerPlanoNoCommit(repo, "HEAD", ciclo).plano;
  } catch (e) {
    if (!(e instanceof ErroPlano)) throw e;
  }
  const encerradas = new Set(marcas.filter((m) => m.tipo === "encerrada").map((m) => m.fase));
  const normalizadas = filhas.map((f) => ({ ...f, estado: estadoDaFilha(f?.estado) }));
  // Quem conduz (a sessão da árvore do ciclo e o `sessaoMaestra` da entrada) não é filha viva da fronteira.
  const quemConduz = sessoesQueConduzem({ entrada, quemConduz: [sessaoDaArvore(repo)].filter(Boolean) });
  return filhasVivasDoGit({ filhas: normalizadas, decididasComSessao: estado.decididasComSessao, plano, encerradas, incluir: fase, quemConduz }).map((d) => d.sessao);
}
// old-mode:end

export const TRAILER_CI_DEVIDO = "Conducao-CI-Devido";
// old-mode:start
export const TRAILER_CI_RUN = "Conducao-CI-Run";

/** O último commit de código do HEAD que o carimbo do projeto não cobre, com a base da faixa a revisar; `null` = coberto. */
function faixaSemCarimbo(repo) {
  const { carimbo } = adaptador.codigoDoAdaptador(repo);
  if (!carimbo) return null;
  let arquivosDoHead = null;
  const lerArquivo = (p) => git(repo, ["show", `HEAD:${p}`]);
  const coberto = (sha) => {
    arquivosDoHead ??= git(repo, ["ls-tree", "-r", "--name-only", "HEAD"]).split("\n");
    const d = desfechoDoCarimbo({ base: {}, ultimo: sha, modo: "proprio", corpo: () => "", achar: (s) => carimbo.achar({ sha: s, arquivosDoHead, lerArquivo }), ler: lerArquivo });
    return d.desfecho === "carimbado";
  };
  let descoberto = null;
  // Teto de 300 commits: folga sobre o ramo do VEGA-44 (291 em 25/12/2026).
  // Só a linha do ramo (`--first-parent`): commit que veio da main por merge já foi revisado lá.
  const temMain = tentarGit(repo, ["rev-parse", "-q", "--verify", "origin/main"]).status === 0;
  const linha = ["rev-list", "--first-parent", "--no-merges", "--max-count=300", "HEAD", ...(temMain ? ["^origin/main"] : [])];
  for (const sha of git(repo, linha).split("\n").filter(Boolean)) {
    const arquivos = git(repo, ["diff-tree", "--no-commit-id", "--name-only", "-r", "--root", sha]).split("\n").filter(Boolean);
    if (!arquivos.length || carimbo.classeDoCommit(arquivos) !== "codigo") continue;
    if (coberto(sha)) return descoberto ? { sha: descoberto, desde: sha, destinos: carimbo.destinos } : null;
    descoberto ??= sha;
  }
  if (!descoberto) return null;
  const base = tentarGit(repo, ["merge-base", "origin/main", "HEAD"]);
  return { sha: descoberto, desde: base.status === 0 ? base.saida.trim() : `${descoberto}^`, destinos: carimbo.destinos };
}

/**
 * O CI que a última fase encerrada ficou devendo (trailer `Conducao-CI-Devido: <sha> <run> [vermelho]`
 * da marca dela), com os consertos registrados depois. Marca sem o trailer encerrou com verde.
 */
export function resumoDoCiDevido(repo, ciclo, marcas) {
  const marca = marcas.findLast((m) => m.tipo === "encerrada" && m.fase !== "ciclo");
  if (!marca) return null;
  const trailer = git(repo, ["log", "-1", `--format=%(trailers:key=${TRAILER_CI_DEVIDO},valueonly)`, marca.sha]).trim();
  const [sha, run, cor] = trailer.split(/\s+/);
  if (!sha || !run) return null;
  const consertos = git(repo, ["log", "--reverse", `--format=%H%x1f%(trailers:key=${TRAILER_CI_RUN},valueonly,separator=%x2C)`, `${marca.sha}..HEAD`])
    .split("\n")
    .map((l) => l.split("\x1f"))
    .filter(([, r]) => r?.trim());
  const base = consertos.at(-1)?.[0] ?? sha;
  const validos = [base, ...git(repo, ["rev-list", `${base}..HEAD`]).split("\n").filter(Boolean)];
  const ramo = gitConducao.ramoNoOrigin(repo, ciclo);
  const aEmpurrar = Boolean(consertos.length && ramo && (!ramo.noOrigin || tentarGit(repo, ["merge-base", "--is-ancestor", base, ramo.noOrigin]).status !== 0));
  return {
    fase: marca.fase,
    sha,
    run,
    vermelho: cor === "vermelho",
    consertos: consertos.map(([, r]) => r.trim()),
    validos,
    ramo: ramo?.nome ?? null,
    aEmpurrar,
    semCarimbo: aEmpurrar ? faixaSemCarimbo(repo) : null,
  };
}

/**
 * `registrar-conserto-ci --run <id>`: grava o conserto do CI vermelho (marcador vazio com
 * `Conducao-CI-Run`) e empurra a cópia. Pede commit posterior ao devido cujo subject cite a rodada.
 */
export function registrarConsertoDoCi({ repo, ciclo, run }) {
  if (!/^[0-9A-Za-z_-]+$/.test(run ?? "")) throw new ErroPlano("uso", `registrar-conserto-ci exige --run <id da rodada>, veio ${JSON.stringify(run ?? null)}`);
  const d = resumoDoCiDevido(repo, ciclo, lerMarcas(repo, "HEAD", ciclo));
  if (!d) throw new ErroPlano("sem-ci-devido", "nenhuma fase encerrada deve CI: não há conserto a registrar");
  const base = { acao: "conserto-do-ci", ciclo, fase: d.fase, run };
  if (d.consertos.includes(run)) return gitConducao.comCopia(repo, ciclo, { ...base, sha: git(repo, ["rev-parse", "HEAD"]).trim(), jaEstava: true });
  const citam = git(repo, ["log", "--format=%s", `${d.sha}..HEAD`]).split("\n").filter((s) => s.split(/[^0-9A-Za-z_-]+/).includes(run) && !s.startsWith("Conducao"));
  if (!citam.length) throw new ErroPlano("sem-conserto", `nenhum commit depois de ${d.sha.slice(0, 8)} cita a rodada ${run} no subject: commitar o conserto antes de registrar`);
  gitConducao.exigirPosse({ repo, ciclo });
  const extras = Object.entries(gitConducao.trailerDoCiclo(repo, ciclo)).map(([k, v]) => `\n${k}: ${v}`).join("");
  git(repo, ["commit", "-q", "--allow-empty", "-m", `Conducao: ${d.fase} ci consertado`, "-m", `${TRAILER_CI_RUN}: ${run}${extras}`]);
  return gitConducao.comCopia(repo, ciclo, { ...base, sha: git(repo, ["rev-parse", "HEAD"]).trim(), jaEstava: false });
}

/**
 * `trazer-carimbo --sha <sha>`: traz da referência da filha de carimbo só commits de carimbo
 * (nenhum código), por cherry-pick, e empurra a cópia.
 */
export function trazerCarimbo({ repo, ciclo, sha }) {
  if (!/^[0-9a-f]{40}$/.test(sha ?? "")) throw new ErroPlano("uso", `trazer-carimbo exige --sha <40 hex>, veio ${JSON.stringify(sha ?? null)}`);
  const { carimbo } = adaptador.codigoDoAdaptador(repo);
  if (!carimbo) throw new ErroPlano("sem-carimbo-no-adaptador", `o adaptador de ${repo} não declara carimbo`);
  const ref = `refs/conducao/${ciclo}/carimbo/${sha.slice(0, 8)}`;
  const local = ref.replace("refs/conducao/", "refs/remotes/conducao/");
  const busca = tentarGit(repo, ["fetch", "-q", "--no-tags", "origin", `+${ref}:${local}`], { rede: true });
  if (busca.status !== 0) throw new ErroPlano("carimbo-inalcancavel", `não consegui buscar ${ref}: ${(busca.erro || "sem saída").split("\n").at(-1)}`);
  const commits = git(repo, ["rev-list", "--reverse", "--cherry-pick", "--right-only", "--no-merges", `HEAD...${local}`]).split("\n").filter(Boolean);
  for (const c of commits) {
    const arquivos = git(repo, ["diff-tree", "--no-commit-id", "--name-only", "-r", c]).split("\n").filter(Boolean);
    const alheios = arquivos.filter((a) => carimbo.classeDoCommit([a]) !== "prosa" || !/(^|\/)(notes\/reviews|review-carimbo)\/[^/]+\.md$/.test(a));
    if (alheios.length) throw new ErroPlano("carimbo-com-outro-arquivo", `${c.slice(0, 8)} de ${ref} toca além do carimbo: ${alheios.join(", ")}`);
  }
  gitConducao.exigirPosse({ repo, ciclo });
  for (const c of commits) git(repo, ["cherry-pick", "--allow-empty", c]);
  const falta = faixaSemCarimbo(repo);
  if (falta) throw new ErroPlano("sem-carimbo", `o HEAD segue sem carimbo que aprova para ${falta.sha.slice(0, 8)} depois de trazer ${ref}`);
  return gitConducao.comCopia(repo, ciclo, { acao: "carimbo-trazido", ciclo, sha, commits });
}
// old-mode:end

/**
 * `empurrar-ramo --nonce <x>` (VEGA-37 T9): não confia em quem chama — refaz o
 * `proximo` e só empurra quando ele devolve `empurrar-ramo` com o mesmo nonce
 * (o nonce leva o HEAD: o HEAD conferido é o que o `proximo` viu). As cercas
 * de posse e de proposta e o push sem força são de `gitConducao.empurrarRamo`.
 */
export function empurrarRamo({ repo, ciclo, nonce: n, ...opcoes }) {
  if (!/^[0-9a-f]{16}$/.test(n ?? "")) throw new ErroPlano("uso", `empurrar-ramo exige --nonce, veio ${JSON.stringify(n ?? null)}`);
  const p = proximo({ repo, ciclo });
  if (p.acao !== "empurrar-ramo" || p.nonce !== n)
    throw new ErroPlano("empurrar-recusado", `o proximo devolve ${p.acao}${p.motivo ? ` ${p.motivo}` : ""} (nonce ${p.nonce}), não empurrar-ramo ${n}`);
  // Ciclo sem ramo: o principal sobe sem proposta (o `semRamo` da declaração é a exceção declarada).
  const semProposta = adaptador.modoDoCiclo(repo, ciclo).semRamo ? { temProposta: false } : {};
  return { ...gitConducao.empurrarRamo({ repo, ciclo, head: p.head, ...semProposta, ...opcoes }), fase: p.fase, nonce: n };
}

/** Raiz do plugin que carrega a skill e os verbos da condução (`<raiz>/scripts/conducao/`). */
const RAIZ_DOS_VERBOS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * O plugin pelo caminho relativo à raiz do repositório que o abriga,
 * ou `null` quando ele mora fora de um repositório. O texto que uma sessão NOVA executa aponta o plugin
 * pela árvore dela (`<árvore>/<relativo>`), nunca pela de quem a cria: a árvore da maestra é de sessão e
 * não segue a main, então o código dela destoa do adaptador do ramo que a nova adota.
 */
export function relativoDoPlugin(raiz = RAIZ_DOS_VERBOS) {
  for (let d = raiz; ; d = path.dirname(d)) {
    if (existsSync(path.join(d, ".git"))) {
      const rel = path.relative(d, raiz);
      return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? rel.split(path.sep).join("/") : null;
    }
    if (path.dirname(d) === d) return null;
  }
}

/** A raiz do plugin vista da árvore da sessão que nasce (`arvore`: caminho ou `<árvore>`); absoluta se o plugin não mora num repositório. */
export function raizDoPluginNaArvore(arvore) {
  const rel = relativoDoPlugin();
  return rel ? `${arvore}/${rel}` : RAIZ_DOS_VERBOS;
}

// ── a ordem da troca (VEGA-37 T16, D-VEGA37-18, D-VEGA37-19) ────────────────
//
// As regras puras moram em regras.mjs (`regraPassagem`, `regraPassarNaFronteira`);
// aqui ficam o resumo que elas leem e os verbos que executam cada passo. Todo
// verbo da ordem refaz o `proximo` e só age quando ele devolve a mesma ação
// com o mesmo nonce — menos o `trazer-ramo`, que roda antes do ramo existir na
// árvore da herdeira e confere o nonce que o `criar-condutora` lhe deu.

// old-mode:start
const TIPOS_DA_PASSAGEM = new Set(["passagem", "confirmada", "desistida"]);
// old-mode:end

/** As árvores do repositório por `git worktree list --porcelain`: `{ caminho, head, ramo, destacada }`. */
export function arvoresDoRepo(repo) {
  const out = [];
  let atual = null;
  for (const l of git(repo, ["worktree", "list", "--porcelain"]).split("\n")) {
    if (l.startsWith("worktree ")) {
      atual = { caminho: l.slice("worktree ".length), head: null, ramo: null, destacada: false };
      out.push(atual);
    } else if (!atual) continue;
    else if (l.startsWith("HEAD ")) atual.head = l.slice(5);
    else if (l.startsWith("branch ")) atual.ramo = l.slice(7).replace(/^refs\/heads\//, "");
    else if (l === "detached") atual.destacada = true;
  }
  return out;
}

// old-mode:start
/** O motivo da trava (`locked <motivo>`) da árvore em `git worktree list`; `null` sem trava. */
function travaDaArvore(repo, caminho) {
  let atual = null;
  for (const l of git(repo, ["worktree", "list", "--porcelain"]).split("\n")) {
    if (l.startsWith("worktree ")) atual = l.slice("worktree ".length);
    else if (atual && mesmoCaminho(atual, caminho) && (l === "locked" || l.startsWith("locked "))) return l.slice("locked".length).trim();
  }
  return null;
}
// old-mode:end

function mesmoCaminho(a, b) {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return path.resolve(a) === path.resolve(b);
  }
}

/**
 * O que impede de desmontar a árvore (`null` = limpa): mudança no `status`, ou
 * arquivo ignorado sob `notes/sensivel/`, que o `git worktree remove` apagaria
 * sem perguntar. Status que não se lê conta como sujo (fail-closed).
 */
export function sujeiraDaArvore(caminho) {
  const st = tentarGit(caminho, ["status", "--porcelain"]);
  if (st.status !== 0) return `status ilegível (${st.erro || `exit ${st.status}`})`;
  if (st.saida) return `${st.saida.split("\n").length} caminho(s) no status`;
  const sens = tentarGit(caminho, ["status", "--porcelain", "--ignored", "--", ":(glob)**/notes/sensivel/**"]);
  if (sens.status !== 0) return `status das notas sensíveis ilegível (${sens.erro || `exit ${sens.status}`})`;
  if (sens.saida) return `${sens.saida.split("\n").length} nota(s) sensível(is) ignorada(s)`;
  return null;
}

// old-mode:start
/**
 * A árvore da anterior (D-VEGA37-19): a única, fora esta, destacada na marca de
 * passagem — o caminho sai de `git worktree list --porcelain`, nunca da nota.
 * Nenhuma ⇒ `null` (já saiu); mais de uma ⇒ sem caminho, e nada se desmonta.
 */
export function arvoreDaAnterior(repo, passagem) {
  if (!passagem) return null;
  const propria = git(repo, ["rev-parse", "--show-toplevel"]).trim();
  const achadas = arvoresDoRepo(repo).filter((a) => a.destacada && a.head === passagem && !mesmoCaminho(a.caminho, propria));
  if (!achadas.length) return null;
  if (achadas.length > 1)
    return { caminho: null, nome: null, suja: true, motivo: `${achadas.length} árvores destacadas em ${passagem.slice(0, 8)} (${achadas.map((a) => a.caminho).join(", ")}): nenhuma se desmonta` };
  const caminho = achadas[0].caminho;
  const sujeira = sujeiraDaArvore(caminho);
  return { caminho, nome: path.basename(caminho), suja: sujeira !== null, motivo: sujeira };
}

/**
 * O resumo da passagem que as regras leem (`ctx.passagem`, comentário em
 * regras.mjs): das marcas, sem I/O; com passagem aberta ou confirmada por
 * último, também a posse (pelo leitor da cerca), o ramo anexado ou não, a
 * confirmação na ponta do ramo (a anterior destacada não a vê no HEAD) e a
 * árvore da anterior. O encerramento e a passagem aberta que uma troca de
 * comando alcançou (`passadaPelaTroca`, marcas.mjs) contam como confirmados.
 */
export function resumoDaPassagem(repo, ciclo, marcas, { lerPosse = gitConducao.lerPosseDaCerca } = {}) {
  const encerradas = new Set();
  const passarDepoisDe = new Set();
  const falhas = new Map();
  const noMeio = new Map();
  const confirmadas = new Set();
  let aberta = null;
  let ultima = null;
  const confirmar = (fase) => {
    if (encerradas.has(fase)) confirmadas.add(fase);
    else noMeio.set(fase, (noMeio.get(fase) ?? 0) + 1);
    falhas.clear();
    aberta = null;
  };
  // A passagem que ficou aberta quando a troca levou a posse: quem assumiu é a herdeira dela.
  const fecharPelaTroca = () => aberta?.passadaPelaTroca && confirmar(aberta.fase);
  for (const m of marcas) {
    if (m.tipo === "encerrada") {
      // Antes de a fase contar como encerrada: a passagem que a troca fechou era de meio de fase, e o
      // encerramento que quem assumiu gravou depois pede a passagem dele.
      fecharPelaTroca();
      encerradas.add(m.fase);
      if (m.depois === "passar") passarDepoisDe.add(m.fase);
      if (m.passadaPelaTroca) confirmadas.add(m.fase);
    }
    if (!TIPOS_DA_PASSAGEM.has(m.tipo)) continue;
    ultima = m;
    if (m.tipo === "passagem") {
      fecharPelaTroca();
      aberta = { ...m, fronteira: encerradas.has(m.fase) };
    }
    else if (m.tipo === "desistida") {
      falhas.set(m.fase, (falhas.get(m.fase) ?? 0) + 1);
      aberta = null;
    } else confirmar(m.fase);
  }
  fecharPelaTroca();
  const resumo = { aberta, ultima, falhas, noMeio, confirmadas, passarDepoisDe };
  if (!aberta && ultima?.tipo !== "confirmada") return resumo;
  let posse;
  try {
    posse = lerPosse(repo, ciclo);
  } catch (e) {
    posse = { estado: "nao-li", motivo: e.message };
  }
  const anexado = Boolean(tentarGit(repo, ["symbolic-ref", "-q", "HEAD"]).saida);
  let confirmadaNoRamo = false;
  if (aberta && !anexado && aberta.ramo) {
    const ref = `refs/heads/${aberta.ramo}`;
    if (tentarGit(repo, ["rev-parse", "--verify", "-q", ref]).status === 0)
      confirmadaNoRamo = lerMarcas(repo, ref, ciclo).some((m) => m.tipo === "confirmada" && m.confirma === aberta.sha);
  }
  // A árvore da anterior só importa a quem tem o ramo: a herdeira, para a confirmação e o desmonte.
  const sha = aberta ? (anexado ? aberta.sha : null) : posse?.estado === "dona" ? ultima.confirma : null;
  return { ...resumo, posse, anexado, confirmadaNoRamo, arvoreDaAnterior: sha ? arvoreDaAnterior(repo, sha) : null };
}

/**
 * O prompt da herdeira (VEGA-37 T16): o `trazer-ramo` com o nonce que o
 * `criar-condutora` deu, a nota, e o `proximo` na própria árvore, que segue a
 * ordem (passar-posse, inscrição, confirmação). O passar-posse vai pelo verbo
 * de posse da página do projeto, e o pré-voo da herdeira vem depois dele, que
 * é quem sobe a época conferida (VEGA-37 T49). Depois da confirmação, a
 * herdeira segue o laço da fase herdada — o desmonte da anterior, depois as
 * ações da fase até o fim (VEGA-37 T53, D-VEGA37-56). Quem arquiva a anterior é a
 * herdeira, logo depois da confirmação (`arquivar-anterior`, D19a).
 * Em 3 níveis (VEGA-20 T37) a inscrição é da maestra: o texto não manda a
 * herdeira se inscrever, nem diz que a anterior soltou.
 */
export function textoDaHerdeira({ ciclo, fase, sessao, nota, trazer, niveis: arranjo = 2, adotar = null }) {
  const raiz = raizDoPluginNaArvore("<árvore>");
  const verbos = `node ${raiz}/scripts/conducao/conducao.mjs`;
  const anterior = sessao ?? "<id da condutora anterior>";
  const preparar = adotar ? ` ${passoDeAdotarDaHerdeira(ciclo, adotar)}` : "";
  const coordenadas = linhaDeCoordenadas(conferirCoordenadas(coordenadasDaCondutora(fase)).caminhos);
  if (arranjo === 3)
    return [
      `Conduzir ${ciclo} — ${fase}, como herdeira da condutora ${anterior}, pela skill ${raiz}/skills/conduct/SKILL.md. <árvore> é o diretório de trabalho desta sessão.`,
      `1. ${verbos} trazer-ramo --repo <árvore> --ciclo ${ciclo} --ramo ${trazer.ramo ?? "<ramo do ciclo>"} --passagem ${trazer.passagem} --tentativa ${trazer.tentativa} --nonce ${trazer.nonce}${preparar}`,
      `2. ${verbos} proximo --repo <árvore> --ciclo ${ciclo} e seguir passar-posse. O passar-posse vai pelo verbo de posse que a página do projeto nomeia (campo pagina da declaração), com o lock_id e a época da ação; a época sobe nessa escrita. A inscrição na proposta é da maestra o ciclo inteiro: nunca subscribe_pr_activity nem unsubscribe_pr_activity aqui; a linha CI <sha8> <estado> que ela manda só acorda, e o veredito é o do gh pelo ci do proximo.`,
      `Canal e contador: fale com o operador pelo "Canal do operador" que a nota de passagem diz em Ponteiros (relé por send_message, com recibo, quando é o caso; nunca só nesta sessão se ele não a vê), e numere a próxima decisão pela "Próxima decisão" dela, sem recomeçar.`,
      `3. Depois do passar-posse, rotina de partida, nesta ordem e só com o git, o estado do harness e a nota (nunca a conversa da anterior): pré-voo (${verbos} pre-voo --repo <árvore> --ciclo ${ciclo} --herdeira; exit 1 ⇒ cada falha ao operador e parar) · estado pelo git (${verbos} retomar --repo <árvore> --ciclo ${ciclo}: tasks, avisos das operárias, CI da proposta) · a nota de passagem ${nota ?? "(campo nota do retomar)"} · a lista de tasks da fase no canonico.`,
      `4. ${verbos} proximo --repo <árvore> --ciclo ${ciclo} --entrada '{"anterior":{"sessao":"${anterior}","estado":"<estado no get_session>"}}' e seguir a ação: confirmar-passagem.`,
      `5. Depois do confirmar-passagem, seguir o laço do proximo da skill na fase herdada (${fase}), chamando ${verbos} proximo --repo <árvore> --ciclo ${ciclo} --entrada <arquivo> a cada ação, com a entrada montada pela §2 da skill (filhas, agora, ci, proposta, aprovacoes, sessaoMaestra), somando anterior (sessao ${anterior}, estado no get_session) enquanto a anterior não for desmontada: primeiro o arquivar-anterior (archive_session de ${anterior}, que já parou; somar o nonceArquivar executado em anterior.arquivamentos), depois o desmontar-anterior, que o proximo emite quando o get_session dá a anterior arquivada; depois as ações da fase, até o encerrar-sessao ou o fechar-ciclo, ou até uma pergunta ao operador.`,
    ].concat(coordenadas ?? []).join("\n");
  return [
    `Conduzir ${ciclo} — ${fase}, como herdeira da condutora ${anterior}, pela skill ${raiz}/skills/conduct/SKILL.md. <árvore> é o diretório de trabalho desta sessão.`,
    `1. ${verbos} trazer-ramo --repo <árvore> --ciclo ${ciclo} --ramo ${trazer.ramo ?? "<ramo do ciclo>"} --passagem ${trazer.passagem} --tentativa ${trazer.tentativa} --nonce ${trazer.nonce}${preparar}`,
    `2. ${verbos} proximo --repo <árvore> --ciclo ${ciclo} e seguir passar-posse e inscrever-na-proposta. O passar-posse vai pelo verbo de posse que a página do projeto nomeia (campo pagina da declaração), com o lock_id e a época da ação; a época sobe nessa escrita.`,
    `Canal e contador: fale com o operador pelo "Canal do operador" que a nota de passagem diz em Ponteiros (relé por send_message, com recibo, quando é o caso; nunca só nesta sessão se ele não a vê), e numere a próxima decisão pela "Próxima decisão" dela, sem recomeçar.`,
    `3. Depois do passar-posse, rotina de partida, nesta ordem e só com o git, o estado do harness e a nota (nunca a conversa da anterior): pré-voo (${verbos} pre-voo --repo <árvore> --ciclo ${ciclo} --herdeira --entrada '{"inscrita":true}'; exit 1 ⇒ cada falha ao operador e parar) · estado pelo git (${verbos} retomar --repo <árvore> --ciclo ${ciclo}: tasks, avisos das operárias, CI da proposta) · a nota de passagem ${nota ?? "(campo nota do retomar)"} · a lista de tasks da fase no canonico.`,
    `4. ${verbos} proximo --repo <árvore> --ciclo ${ciclo} --entrada '{"inscrita":true,"anterior":{"sessao":"${anterior}","estado":"<estado no get_session>"}}' e seguir a ação: inscrever-na-proposta, depois confirmar-passagem.`,
    `5. Depois do confirmar-passagem, seguir o laço do proximo da skill na fase herdada (${fase}), chamando ${verbos} proximo --repo <árvore> --ciclo ${ciclo} --entrada <arquivo> a cada ação, com a entrada montada pela §2 da skill (filhas, agora, ci, proposta, aprovacoes, sessaoMaestra), somando inscrita: true e anterior (sessao ${anterior}, estado no get_session) enquanto a anterior não for desmontada: primeiro o arquivar-anterior (archive_session de ${anterior}, que já soltou a inscrição e parou; somar o nonceArquivar executado em anterior.arquivamentos), depois o desmontar-anterior, que o proximo emite quando o get_session dá a anterior arquivada; depois as ações da fase, até o encerrar-sessao ou o fechar-ciclo, ou até uma pergunta ao operador.`,
  ].concat(coordenadas ?? []).join("\n");
}
// old-mode:end

/**
 * O que a herdeira passa ao `adotar` da árvore dela (hotfix conducao-arvore-pronta, 17/12/2026):
 * a árvore da sessão nasce sem `.husky/_`, sem `node_modules` e sem os artefatos da lane do
 * substrato, e o primeiro commit da condução caía no pre-commit (medido no NEXS-33). O slug sai do
 * ramo da passagem; banda e lane, do marcador que a árvore anterior (`repo`) gravou ao adotar —
 * o `adotar` relê a reserva do ciclo, não cria outra. Ciclo sem ramo, ou projeto sem os verbos de
 * árvore (sem `worktrees_de_ciclo` na declaração, como o hub: hotfix vega-arvore-pronta-consumidor)
 * ⇒ `null`: o texto segue sem o passo.
 */
export function adotarDaHerdeira(repo, ciclo, ramo) {
  try {
    if (adaptador.modoDoCiclo(repo, ciclo).semRamo) return null;
  } catch {
    return null;
  }
  if (!projetoComVerboDeArvore(repo)) return null;
  const reservas = reservasDaArvore(repo, ciclo);
  const prefixo = `ciclo-${ciclo}-`;
  return {
    slug: ramo && ramo.startsWith(prefixo) ? ramo.slice(prefixo.length) : null,
    lane: Boolean(reservas?.lane),
    migracao: Boolean(reservas?.banda),
    conferirReservas: reservas === null,
  };
}

/** O passo do `adotar` no texto da herdeira, colado ao trazer-ramo (antes do passar-posse e do pré-voo). */
export function passoDeAdotarDaHerdeira(ciclo, { slug = null, lane = false, migracao = false, conferirReservas = false } = {}) {
  const flags = [slug ? ` --slug ${slug}` : "", migracao ? " --migracao" : "", lane ? " --lane" : ""].join("");
  const reservas = conferirReservas
    ? ` Antes, estado.mjs lane ler --eixo migration e --eixo substrato: o ciclo ${ciclo} com banda ⇒ --migracao, com lane ⇒ --lane.`
    : "";
  return `Logo depois, na mesma <árvore>, pelo verbo de árvore que a página do projeto nomeia: arvore.mjs adotar --ciclo ${ciclo}${flags} — prepara a árvore como a da anterior (gate de commit, dependências e, com --lane, os artefatos da lane do substrato), relendo as reservas do ciclo sem criar outra.${reservas} Saída ≠ 0 ⇒ ao operador e parar.`;
}

// ── níveis da condução (hotfix vega-conducao-niveis; lógica pura em niveis.mjs) ──

/**
 * O ramo do ciclo pelas referências (`refs/heads/ciclo-<id>[-<slug>]`), sem
 * depender de árvore: na passagem o ramo fica destacado, e a maestra roda de
 * qualquer árvore do mesmo repositório. Nenhum ou dois ⇒ erro, nunca escolha.
 */
export function ramoDoCiclo(repo, ciclo) {
  const r = tentarGit(repo, ["for-each-ref", "--format=%(refname:short)", "refs/heads/"]);
  if (r.status !== 0) throw new ErroPlano("ramo-ilegivel", `as referências de ${repo} não se leram: ${(r.erro || "sem saída").split(String.fromCharCode(10))[0]}`);
  // Ciclo sem ramo (declarado em `semRamo`): o ramo do ciclo é o local da condução (`conducao/<id>`),
  // que acompanha o principal; ciclo-<id> não conta. A maestra o cria (`garantirRamoDaConducao`).
  const modo = adaptador.modoDoCiclo(raizDaArvore(repo), ciclo);
  if (modo.semRamo) {
    const tem = (r.saida ?? "").split("\n").some((x) => x.trim() === modo.ramo);
    if (!tem)
      throw new ErroPlano(
        "ramo-da-conducao-ausente",
        `${ciclo} é conduzido sem ramo de ciclo, no ramo local ${modo.ramo} que sobe ao ${modo.principal}, e ${repo} não tem refs/heads/${modo.ramo}: a maestra o cria; à mão, git branch --no-track ${modo.ramo} origin/${modo.principal}`,
      );
    return modo.ramo;
  }
  const achados = (r.saida ?? "").split("\n").map((x) => x.trim()).filter((x) => x && ehRamoDoCiclo(x, ciclo));
  if (achados.length !== 1)
    throw new ErroPlano(achados.length ? "ramo-do-ciclo-ambiguo" : "ramo-do-ciclo-ausente", `${achados.length} ramo(s) ciclo-${ciclo} em ${repo}${achados.length ? `: ${achados.join(", ")}` : ""} — passe --repo <árvore do ciclo>`);
  return achados[0];
}

/**
 * `niveis --ciclo <id>` sem número: em quantos níveis o ciclo roda, pelas marcas
 * (`niveisDasMarcas`): a marca antiga, o legado (2) ou o padrão (3). Nunca
 * pergunta: a condução é sempre em 3 níveis (D10c do L4, p-2fe3674c014f0735).
 * `--linhagem` segue aceito e não muda nada.
 */
export function lerNiveis({ repo, ciclo }) {
  const lido = niveisDasMarcas(lerMarcas(repo, "HEAD", ciclo));
  return { acao: "niveis", ciclo, niveis: lido.niveis, origem: lido.origem, sha: lido.sha };
}

/**
 * `pedir-herdeira --nonce <x> --entrada <a mesma do proximo>` (3 níveis): refaz
 * o `proximo` com a entrada recebida e exige `pedir-herdeira` com o nonce — o
 * da passagem, ou o `criar` do `fechar-ciclo` —, e grava o pedido no origin
 * (`gitConducao.gravarPedido`). Sai com a `mensagem` e o `para` que a condutora
 * manda à maestra por `send_message`.
 */
export function pedirHerdeira({ repo, ciclo, nonce: n, entrada }) {
  if (!/^[0-9a-f]{16}$/.test(n ?? "")) throw new ErroPlano("uso", `pedir-herdeira exige --nonce, veio ${JSON.stringify(n ?? null)}`);
  if (entrada == null || typeof entrada !== "object")
    throw new ErroPlano("sem-entrada", "pedir-herdeira exige --entrada, a mesma do proximo que emitiu a ação: o verbo refaz o proximo com ela");
  const p = proximo({ repo, ciclo, entrada });
  const acao = p.acao === "pedir-herdeira" ? p : p.acao === "fechar-ciclo" && p.criar?.acao === "pedir-herdeira" ? p.criar : null;
  if (!acao || acao.nonce !== n)
    throw new ErroPlano(
      "pedir-herdeira-recusado",
      `o pedir-herdeira refaz o proximo com a entrada recebida, e ele devolve ${p.acao}${p.motivo ? ` ${p.motivo}` : ""} (nonce ${p.nonce}), não pedir-herdeira ${n}: passe a mesma --entrada do proximo que emitiu a ação`,
    );
  gitConducao.exigirPosse({ repo, ciclo });
  const r = gitConducao.gravarPedido({ repo, ciclo, nonce: n, pedido: acao });
  if (r.acao === "perguntar") return r;
  return { ...r, fase: acao.fase, tipo: acao.tipo, para: acao.maestra, mensagem: acao.mensagem, depois: acao.depois };
}

/** O id local da sessão do host vem de uma variável de ambiente; o nome é achado por padrão para o núcleo não citar fornecedor. */
const varDaSessaoLocal = () => Object.keys(process.env).find((k) => /^[A-Z]+_CODE_SESSION_ID$/.test(k)) ?? "";

/**
 * O par sessão local → ciclo da maestra (D-VEGA34-7), no cache do usuário, só com ciclo e instante e os
 * `pergunta_id` já entregues. O gancho `pergunta-na-maestra` lê o mesmo arquivo (mesma pasta e forma:
 * o gancho `pergunta-na-maestra`, na pasta de hooks do projeto); o plugin não importa de lá, por isso a escrita mora aqui.
 */
export function gravarMarcadorDaMaestra({ sessao, ciclo, env = process.env, agora = Date.now() } = {}) {
  const reSessao = /^[A-Za-z0-9_-]{1,128}$/;
  const reCiclo = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
  if (typeof sessao !== "string" || !reSessao.test(sessao) || typeof ciclo !== "string" || !reCiclo.test(ciclo)) return false;
  const pasta = env.SISTOLI_MAESTRA_DIR || path.join(env.XDG_CACHE_HOME || path.join(homedir(), ".cache"), "sistoli-maestra");
  const arquivo = path.join(pasta, `${sessao}.json`);
  let entregues = [];
  try {
    const antes = JSON.parse(readFileSync(arquivo, "utf8"));
    if (antes?.ciclo === ciclo && Array.isArray(antes.entregues)) entregues = antes.entregues;
  } catch {
    /* sem marcador anterior */
  }
  mkdirSync(pasta, { recursive: true });
  const tmp = `${arquivo}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify({ ciclo, em: new Date(agora).toISOString(), entregues })}\n`);
  renameSync(tmp, arquivo);
  return true;
}

/**
 * `maestra --ciclo <id> --sessao <id desta> --linhagem d/l --contexto usados/max
 * [--nonce <x>] [--anterior <id>] [--ordinal <k>] [--registro <json>]`: a
 * decisão da maestra (`niveis.decidirMaestra`). Com `--nonce`, o pedido que a
 * condutora gravou no origin; sem ele, a primeira condutora do ciclo, pela fase
 * que as marcas do ramo dão a conduzir. Só em ciclo de 3 níveis. A primeira
 * nasce com o texto de adotar o ramo na árvore dela (`passosDeAdotar`), e o
 * verbo solta o ramo da árvore da maestra antes de devolver a ação
 * (`soltarParaAPrimeira`; D9c do L4).
 */
export function maestra({ repo, ciclo, sessao, linhagem, contexto, nonce: n = null, anterior = null, ordinal = 1, registro = null, herdeira = null, compactou = false, troca = false, forcarComSim = null, lerPergunta = null, lerContextoLocal = null, agora = Date.now() }) {
  if (!sessao || !String(sessao).trim()) throw new ErroPlano("uso", "maestra exige --sessao <id desta sessão>");
  if (!Number.isSafeInteger(ordinal) || ordinal < 1) throw new ErroPlano("uso", `maestra: --ordinal deve ser inteiro ≥ 1, veio ${JSON.stringify(ordinal)}`);
  if (troca && n) throw new ErroPlano("uso", "maestra: --troca é da condutora que assume, sem pedido: não vai com --nonce");
  if (forcarComSim !== null && (!troca || !String(forcarComSim).trim() || String(forcarComSim).startsWith("--"))) throw new ErroPlano("uso", "maestra: --forcar-com-sim leva o texto do operador e só vai com --troca");
  if (troca && !projetoDeclaraPosse(repo)) throw new ErroPlano("troca-sem-posse", "maestra --troca: o projeto não declara posse, e sem ela não há o que assumir; crie a condutora sem --troca");
  if (troca && adaptador.modoDoCiclo(repo, ciclo).semRamo) throw new ErroPlano("troca-sem-ramo", `maestra --troca: ${ciclo} é conduzido sem ramo de ciclo, que o assumir não traz; crie a condutora sem --troca`);
  const lin = niveis.parDeInteiros(linhagem);
  // O `context_usage` do get_session atrasa depois da compactação (medido no NEXS-33: 466.610 lidos
  // contra 165.989 no transcript): o transcript local desta sessão, quando legível, vence o
  // `--contexto` nos usados (`contexto-local.mjs`). O máximo: a janela do modelo, quando o adaptador
  // a diz, vence o informado — com autocompact o `get_session` dá a janela do autocompact (500k
  // medido, contra 1M do modelo), e o corte cairia sobre ela, um corte duplo (hotfix maestra-autocompact).
  const informado = niveis.parDeInteiros(contexto);
  const lido = typeof lerContextoLocal === "function" ? lerContextoLocal() : adaptador.contextoDaSessaoDoProjeto(repo);
  const local = lido && Number.isSafeInteger(lido.usados) ? lido : null;
  const ctxt = informado && local ? [local.usados, local.janela ?? informado[1]] : informado;
  const erroLocal = lido?.erro ? { erroDoTranscript: lido.erro } : {};
  const contextoLido = local
    ? { informado: informado ? informado[0] : null, transcript: local.usados, origem: local.origem, fonte: informado ? "transcript" : null, ...(local.janela ? { janela: local.janela, maxInformado: informado ? informado[1] : null } : {}) }
    : informado || lido?.erro
      ? { informado: informado ? informado[0] : null, transcript: null, fonte: informado ? "get_session" : null, ...erroLocal }
      : null;
  let lista = [];
  if (registro) {
    try {
      lista = JSON.parse(existsSync(registro) ? readFileSync(registro, "utf8") : registro);
    } catch (e) {
      throw new ErroPlano("uso", `--registro: ${e.message}`);
    }
    if (!Array.isArray(lista)) throw new ErroPlano("uso", "--registro deve ser uma lista JSON");
  }
  let criar;
  let marcas;
  let head;
  let atendido = null;
  let propria = null;
  let anexada = null;
  let ramoDaPrimeira = null;
  let ramoDaConducao = null;
  let avisoDaPonta = null;
  let newMode = false;
  let adoptFirst = null;
  if (n) {
    const lido = gitConducao.lerPedido({ repo, ciclo, nonce: n });
    if (lido.acao === "perguntar") return lido;
    criar = lido.pedido;
    head = lido.base;
    atendido = gitConducao.lerAtendido({ repo, ciclo, nonce: n });
    // Reservado e não atendido: a condutora pode ter nascido sem registro. Gate, nunca outra.
    if (!atendido && gitConducao.temReserva({ repo, ciclo, nonce: n }))
      return pergunta.perguntar({
        acao: "perguntar",
        nonce: n,
        ciclo,
        head,
        motivo: "pedido-em-atendimento",
        nome: criar.nome ?? null,
        detalhe: `o pedido ${n} foi reservado por uma maestra e não tem atendimento: procure por list_sessions a sessão ${criar.nome ?? "da herdeira"}; achada, maestra-atendeu --nonce ${n} --sessao-criada <id>; não achada, o operador decide`,
      });
    marcas = lerMarcas(repo, lido.base, ciclo);
    newMode = gitConducao.isNewModeAt(repo, ciclo, lido.base);
  } else {
    // Ciclo sem ramo: o ramo local da condução nasce aqui, na ponta do principal do origin, sem abrir árvore.
    ramoDaConducao = gitConducao.garantirRamoDaConducao({ repo, ciclo });
    const ramo = ramoDoCiclo(repo, ciclo);
    // Na troca, o ramo deste clone pode ser de antes: a fase se lê da ponta que a outra estação deixou.
    const ponta = troca ? pontaDaTroca(repo, ciclo, ramo) : { ref: `refs/heads/${ramo}` };
    avisoDaPonta = ponta.aviso ?? null;
    const ref = ponta.ref;
    head = git(repo, ["rev-parse", ref]).trim();
    marcas = lerMarcas(repo, ref, ciclo);
    // O ramo de planejamento (`ciclo-<id>-plano`, D11b do L4) ainda não tem plano a ler:
    // a primeira condutora dele é a de planejamento, que roda as etapas (planejar.md §3).
    const doPlano = ramo === ramoDePlanejamento(ciclo);
    let plano = null;
    if (!doPlano) {
      try {
        plano = lerPlanoNoCommit(repo, ref, ciclo).plano;
      } catch (e) {
        if (!(e instanceof ErroPlano)) throw e;
      }
    }
    const pelasMarcas = doPlano ? { fase: "planejamento", situacao: "planejamento" } : faseAConduzir(marcas, plano ? plano.fases.map((f) => f.id) : null);
    // Ciclo tocado à mão (hotfix vega-adota-ciclo-manual): sem marca e com commits de task no ramo,
    // a primeira condutora é a da fase da primeira task sem commit, e adota o ciclo antes do laço.
    const adocao = pelasMarcas.situacao === "sem-marca" && plano ? gitConducao.adocaoPendente({ repo, ciclo, plano, marcas, ref }) : null;
    const alvo = adocao ? { ...pelasMarcas, fase: adocao.fase, situacao: "adocao" } : pelasMarcas;
    if (!alvo.fase) throw new ErroPlano("fase-ausente", `nenhuma fase a conduzir em ${ramo}: o plano não se lê nem há marca`);
    // O ramo é da condutora (D9c do L4): ela o adota na árvore dela, com as reservas
    // que a árvore que o abriu gravou — a anexada agora ou, já solto, esta (a maestra).
    propria = git(repo, ["rev-parse", "--show-toplevel"]).trim();
    anexada = arvoresDoRepo(repo).find((a) => a.ramo === ramo) ?? null;
    const reservas = reservasDaArvore(anexada?.caminho ?? propria, ciclo);
    newMode = !doPlano && gitConducao.isNewModeAt(repo, ciclo, ref);
    const slug = ramo.startsWith(`ciclo-${ciclo}-`) ? ramo.slice(`ciclo-${ciclo}-`.length) : null;
    const fase = alvo.situacao === "fechamento" ? "fechamento" : alvo.fase;
    // A primeira condutora passa pela regra de despacho (VEGA-40 T5): o par dela, nunca o modelo de quem cria.
    const modelo = plano?.fases.find((f) => f.id === fase)?.modelo ?? null;
    const adoption = {
      slug,
      migracao: Boolean(reservas?.banda),
      lane: Boolean(reservas?.lane),
      conferirReservas: reservas === null,
      posse: projetoDeclaraPosse(repo),
      troca,
      forcarComSim,
      ...(adaptador.modoDoCiclo(repo, ciclo).semRamo ? { principal: adaptador.modoDoCiclo(repo, ciclo).principal, ramoLocal: ramo } : {}),
    };
    // Modo novo (VEGA-38 T23): o ramo e a posse ficam na árvore desta maestra, antes da primeira condutora.
    if (newMode) adoptFirst = maestraHoldsBranch({ repo, ciclo, ramo, propria, anexada, adoption });
    criar = {
      primeira: true,
      tipo: "primeira",
      fase,
      nome: nomeDaCondutora(ciclo, fase),
      ...parDaCondutora({ despacho: despachoDoRepo(repo), ciclo, hosts: adaptador.lerAdaptador(repo).hosts, hostDaCondutora: hostDaCondutora() }, { legado: modelo, faseFalhou: faseFalhou(plano, estadoDasTasks(marcas, []), fase) }),
      texto: textoDaProximaSessao({
        ciclo,
        fase,
        repo,
        sessao: null,
        primeira: true,
        autorizada: alvo.situacao === "fase-aberta",
        peloCiclo: troca && marcas.some((m) => m.tipo === "autorizada" && m.ciclo),
        adocao: adocao?.meioDaFase ? { tasks: adocao.tasks.length, faixa: `${adocao.tasks[0].task}–${adocao.tasks.at(-1).task}`, proxima: adocao.proxima } : null,
        adotar: newMode ? { line: ramo } : adoption,
      }),
      // Ciclo já conduzido, sem pedido de herdeira: quase sempre é troca, e o texto de primeira não a faz.
      ...(!troca && marcas.some((m) => m.tipo === "autorizada") && projetoDeclaraPosse(repo)
        ? { avisoDaTroca: `${ciclo} já foi conduzido: se ele vem de outra conta, estação ou sessão que caiu, não use este texto — rode de novo com --troca (skill troca)` }
        : {}),
      ...(adocao?.meioDaFase ? { adocao: { tasks: adocao.tasks.map((t) => t.task), proxima: adocao.proxima, comando: adocao.comando } } : {}),
    };
    ramoDaPrimeira = ramo;
    n = nonce(ciclo, "maestra:primeira", 0, head);
  }
  const lidos = niveisDasMarcas(marcas);
  // As perguntas pelas quais esta maestra já compactou (só com pedido: a primeira condutora não corta).
  const compactadas = criar.primeira ? [] : gitConducao.lerCompactou({ repo, ciclo, sessao: String(sessao).trim() });
  // Ciclo sem ramo: como o ramo local ficou (nasceu, avançou, ou a busca falhou e ele ficou como estava) sai em toda saída.
  // Somar no lugar, nunca copiar: a cópia de uma pergunta perde a marca do construtor, e o log a recusa.
  // A leitura da troca que pode ser velha (`avisoDaPonta`) também: a pergunta que sai dela diz isso.
  const comRamo = (o) => Object.assign(o, ramoDaConducao ? { ramoDaConducao } : {}, avisoDaPonta ? { avisoDaPonta } : {});
  if (lidos.niveis !== 3)
    return comRamo(pergunta.perguntar({
      acao: "perguntar",
      nonce: n,
      ciclo,
      head,
      motivo: "niveis-nao-tres",
      niveis: lidos.niveis,
      origem: lidos.origem,
      detalhe: `o ciclo roda em ${lidos.niveis ?? "nível nenhum escolhido"} (${lidos.origem}): a maestra só existe em 3 níveis — niveis 3 --sim "<texto do operador>" antes`,
    }));
  if (adoptFirst?.stuck)
    return comRamo(stuckBranch({ ciclo, head, nonce: n, ramo: ramoDaPrimeira }, "ramo-preso", adoptFirst.stuck));
  if (adoptFirst?.steps)
    return comRamo({ acao: "adotar-ramo", nonce: n, ciclo, head, ramo: ramoDaPrimeira, passos: adoptFirst.steps, depois: "com os passos feitos, rodar o verbo maestra de novo: a primeira condutora nasce com a própria linha, sem o ramo e sem a posse" });
  const decidida = comContextoLido(niveis.decidirMaestra({
    ciclo,
    newMode,
    sessao: String(sessao).trim(),
    linhagem: lin ? { depth: lin[0], limit: lin[1] } : null,
    contexto: ctxt ? { usados: ctxt[0], max: ctxt[1] } : null,
    criar,
    nonce: n,
    ordinal,
    anterior,
    registro: lista,
    atendido,
    raiz: RAIZ_DOS_VERBOS,
    raizNaArvore: raizDoPluginNaArvore("<árvore>"),
    perguntar: (o) => pergunta.perguntar({ head, ...o }),
    herdeira: herdeira ? escolhaDaHerdeira({ repo, ciclo, pergunta_id: herdeira, ordinal, ler: lerPergunta }) : null,
    compactou: Boolean(compactou) || compactadas.length > 0,
    gasta: Boolean(herdeira) && compactadas.includes(herdeira),
    // O experimento de autocompact que o projeto registra para a maestra (hotfix maestra-autocompact).
    autocompact: local?.autocompact ?? null,
    agora,
    // A herdeira da maestra nasce com o par da regra (D-VEGA40-6), nunca o session_context.model desta sessão.
    parDaMaestra: parDoDespacho({ despacho: despachoDoRepo(repo), ciclo, hosts: adaptador.lerAdaptador(repo).hosts, hostDaCondutora: hostDaCondutora() }, { papel: "maestra" }),
  }), contextoLido);
  // A reserva antes do create_session: só a maestra que a grava cria a condutora deste pedido.
  if (decidida.acao === "criar-condutora" && !criar.primeira) {
    const r = gitConducao.reservarAtendimento({ repo, ciclo, nonce: n, maestra: String(sessao).trim(), base: head });
    if (!r.reservado)
      return pergunta.perguntar({ acao: "perguntar", nonce: n, ciclo, head, motivo: "pedido-em-atendimento", nome: criar.nome ?? null, detalhe: `outra maestra reservou o pedido ${n} agora: não criar; ler o atendimento de novo`, ...(r.detalhe ? { origem: r.detalhe } : {}) });
    // A compactação fica no origin, só com a reserva feita: a mesma resposta não compacta duas
    // vezes, e o corte seguinte recomenda a herdeira mesmo que a retomada perca a `--compactou`.
    if (decidida.compactar && herdeira) {
      const marca = gitConducao.marcarCompactou({ repo, ciclo, sessao: String(sessao).trim(), pergunta: herdeira, base: head });
      if (!marca.marcada) decidida.compactar.aviso = `a marca da compactação não subiu ao origin (${marca.detalhe}): na retomada, --compactou é a única memória dela`;
    }
    return { ...decidida, reserva: r.ref };
  }
  if (decidida.acao === "criar-condutora" && criar.primeira && newMode) return comRamo(decidida);
  if (decidida.acao === "criar-condutora" && criar.primeira) {
    const solta = soltarParaAPrimeira({ repo, ciclo, head, nonce: n, decidida, ramo: ramoDaPrimeira, propria, anexada });
    if (criar.avisoDaTroca && solta.acao === "criar-condutora") solta.avisoDaTroca = criar.avisoDaTroca;
    return comRamo(solta);
  }
  return comRamo(decidida);
}

/** O laço é assíncrono (os módulos do projeto se carregam da árvore): o código de saída volta na promessa. */
function emitirLaco(args, io) {
  return maestraLaco(args).then(
    (saida) => {
      io.stdout.write(`${JSON.stringify(saida)}\n`);
      return 0;
    },
    (e) => {
      const falha = pergunta.perguntar({ acao: "perguntar", ciclo: args.ciclo, motivo: e.codigo ?? "laco-da-maestra-falhou", detalhe: e.message });
      io.stdout.write(`${JSON.stringify(falha)}\n`);
      return 1;
    },
  );
}

/**
 * Um passo do laço da maestra no modo novo (VEGA-38 T35). O que é do script (abrir rodada, desfazer
 * em linha encerrada) já roda aqui; o resto sai pronto para executar. A ação feita volta em `feito`.
 */
export async function maestraLaco({ repo, ciclo, sessao, entry = {}, gh = undefined }) {
  if (!isNewMode(repo, ciclo)) throw new ErroPlano("laco-so-no-modo-novo", `${ciclo} não tem a marca do modo novo: o laço dele é o do verbo maestra`);
  // Com o `MESCLAR` na mão a posse já pode ser da sessão de fechamento: mesclar não escreve no ramo,
  // e a junção confere a posse por si.
  if (!entry.mesclar) {
    try {
      gitConducao.exigirPosse({ repo, ciclo });
    } catch (e) {
      // Aberto o fechamento, a posse passa para ele antes do `MESCLAR`: é a espera, não uma parada.
      const closing = (entry.condutoras ?? []).some((x) => x.fase === "fechamento" && !x.encerrada);
      if (e?.codigo !== "posse-alheia" || !closing) throw e;
      vigiarSessoes({ repo, ciclo, sessao, condutoras: entry.condutoras ?? [] });
      return { acao: "esperar", ciclo, motivos: [{ motivo: "aguardando-mesclar" }] };
    }
  }
  const state = await readLoopState({ repo, ciclo, entry, gh, provenCycleYes: () => simDoCicloDasOutrasLinhas(repo, ciclo, null) });
  vigiarSessoes({ repo, ciclo, sessao, condutoras: entry.condutoras ?? [] });
  const step = nextMaestraStep(state);
  const verbs = `node ${RAIZ_DOS_VERBOS}/scripts/conducao/conducao.mjs`;
  const again = `rodar maestra-laco de novo com ${JSON.stringify(step.chave ?? null)} em "feito"`;
  switch (step.acao) {
    case "abrir-rodada": {
      const opened = openRound({ repo, ciclo, decision: step, ...(gh ? { gh } : {}) });
      if (opened.acao !== "rodada-ausente") return opened;
      // Logo depois do push o run pode ainda não estar na lista: a primeira vez só espera.
      if (!remember(repo, ciclo).has(`rodada-sem-run:${step.sha}`)) {
        remember(repo, ciclo, [`rodada-sem-run:${step.sha}`]);
        return { acao: "esperar", ciclo, motivos: [{ motivo: "rodada-em-curso", sha: step.sha }] };
      }
      // Ponta no origin e sem run: o push não faz nascer nenhum; sem isto o laço pediria a mesma rodada sempre.
      remember(repo, ciclo, [`rodada-ausente:${step.sha}`]);
      return pergunta.perguntar({ ...opened, acao: "perguntar", motivo: "rodada-ausente", detalhe: `o origin já tem ${step.sha.slice(0, 8)} e não há run do CI: disparar a rodada à mão` });
    }
    case "desfazer": {
      const undone = undoFromClosedLine({ repo, ciclo, phase: step.fase, task: step.task, motivo: step.motivo });
      // Só o desfazimento que chegou ao ramo se grava como feito; o resto se repete, sem a chave em "feito".
      if (undone.acao !== "desfeita")
        return { ...undone, depois: `${undone.motivo ?? undone.juncao}: rodar maestra-laco de novo, sem pôr chave em "feito"; a mesma falha duas vezes vai ao operador` };
      remember(repo, ciclo, [step.chave]);
      return { ...undone, chave: step.chave };
    }
    case "juntar":
      return { ...step, comando: `${verbs} join ${step.task} --repo '${repo}' --ciclo ${ciclo} --sha ${step.sha}${step.desfazimento ? " --undo" : ""}${step.verde ? ` --verde ${step.verde}` : ""}`, depois: `rodar o comando em segundo plano e, terminado, ${again}; a recusa volta pelo laço` };
    case "criar-condutora": {
      // O nonce da ação (VEGA-38 T71): vai no texto, que o guard de despacho lê, e no log, onde o `servido` acha o pedido.
      // A sessão morta da fase entra na semente: a recriada na mesma ponta tem outro nonce.
      const dead = (entry.condutoras ?? []).findLast((c) => c.fase === step.fase && c.encerrada)?.sessao ?? "";
      const actionNonce = nonce(ciclo, `${step.chave}:${dead}`, 0, step.head);
      const dispatch = (created) => {
        const out = { ...created, nonce: actionNonce, texto: `${created.texto}\nDespacho: nonce \`${actionNonce}\`.` };
        logar(out, "intencao", undefined, adaptador.lerAdaptador(repo));
        return out;
      };
      if (step.fase === "fechamento") {
        const closed = lerMarcas(repo, "HEAD", ciclo).filter((m) => m.tipo === "encerrada").map((m) => m.fase);
        const phases = state.plan.fases.map((f) => f.id);
        const texto = textoDoFechamento({ ciclo, repo, sessao, conduzidas: phases, exigirEncerramentos: phases.filter((id) => closed.includes(id)), anterior: "maestra" });
        return dispatch({
          ...step,
          nome: nomeDaCondutora(ciclo, step.fase),
          ...parDaCondutora({ despacho: despachoDoRepo(repo), ciclo, hosts: adaptador.lerAdaptador(repo).hosts, hostDaCondutora: hostDaCondutora() }, { legado: null }),
          texto: [texto, niveis.linhaDaMaestra(sessao, { newMode: true, closing: true }), `Sinal de vida para a vigia de fora: vigia.mjs vida com --sessao <id desta sessão>.`].join("\n"),
          depois: `create_session com o texto, o modelo e o esforço da ação (model e effort), depois ${again}; com o MESCLAR <N> <sha> dela, chamar o laço com "mesclar" na entrada`,
        });
      }
      const branch = `ciclo-${ciclo}`;
      const modelo = state.plan.fases.find((f) => f.id === step.fase)?.modelo ?? null;
      const texto = textoDaProximaSessao({ ciclo, fase: step.fase, repo, sessao: null, primeira: true, autorizada: false, adotar: { line: branch } });
      return dispatch({
        ...step,
        nome: nomeDaCondutora(ciclo, step.fase),
        ...parDaCondutora({ despacho: despachoDoRepo(repo), ciclo, hosts: adaptador.lerAdaptador(repo).hosts, hostDaCondutora: hostDaCondutora() }, { legado: modelo, faseFalhou: faseFalhou(state.plan, estadoDasTasks(lerMarcas(repo, "HEAD", ciclo), []), step.fase) }),
        texto: [texto, step.recado, niveis.linhaDaMaestra(sessao, { newMode: true }), `Sinal de vida para a vigia de fora: vigia.mjs vida com --sessao <id desta sessão>.`].filter(Boolean).join("\n"),
        depois: `create_session com o texto, o modelo e o esforço da ação (model e effort), depois ${again}`,
      });
    }
    case "publicar": {
      const comandos = publishCommand({ verb: step.verbo, tree: state.tree, outputs: state.plan.porId.get(step.task)?.outputs, script: state.pieces?.publisher });
      if (!comandos) return pergunta.perguntar({ ...step, acao: "perguntar", motivo: "publicacao-sem-comando", detalhe: `${step.task} publica "${step.verbo}", que não tem comando fechado` });
      return { ...step, arvore: state.tree, comandos, depois: `rodar os comandos e ${again}, com "resultados": [{ "chave": ${JSON.stringify(step.chave)}, "resultado": "ok" ou "falhou", "motivo": o que o gate disse, "commit": ${JSON.stringify(step.commit)} }]; sem o resultado a publicação não conta; falha por causa de fora, já resolvida e sem commit novo ⇒ a mesma chave com "repetir"` };
    }
    case "mesclar":
      return { ...step, comando: `node ${state.pieces.mergeRule} ${step.proposta} --mesclar`, depois: `mesclada, mandar a mensagem ao operador e ${again}` };
    case "avisar":
      return { ...step, comando: `node ${state.pieces.mergeRule} ${step.proposta} --marcar-avisado`, depois: `mandar a mensagem ao operador, rodar o comando e ${again}` };
    case "mensagem":
      return { ...step, depois: `send_message à condutora e ${again}` };
    case "perguntar":
      return pergunta.perguntar({ ...step, depois: `levar ao operador e ${again}` });
    default:
      return step;
  }
}

/**
 * A vigia de fora olha cada sessão (VEGA-38 T35): a maestra grava o próprio sinal a cada passo, e a
 * condutora encerrada sai da vigia. O sinal da condutora é ela quem grava. Falha aqui não para o laço.
 */
function vigiarSessoes({ repo, ciclo, sessao, condutoras }) {
  try {
    const pasta = adaptador.lerAdaptador(repo).pastaDoLog;
    const agora = new Date().toISOString();
    const intervaloMin = janelaDoSinal("operaria")?.de ?? prazoDoEstado("operaria");
    logEventos.registrar(sinalDeVida({ ciclo, sessao, estado: "operaria", intervaloMin, agora }), { procedencia: "observado", quando: agora, pasta });
    for (const c of condutoras.filter((x) => x.encerrada && x.sessao))
      logEventos.registrar({ acao: ACAO_FIM, ciclo, sessao: c.sessao }, { procedencia: "observado", quando: agora, pasta });
  } catch (e) {
    process.stderr.write(`conducao maestra-laco: a vigia não recebeu o sinal (${e?.code ?? e?.name ?? "erro"})\n`);
  }
}

/** Soma à decisão da maestra, no lugar (como `comRamo`), de onde veio o contexto que ela usou (o transcript ou o get_session). */
function comContextoLido(decidida, contextoLido) {
  if (!contextoLido || !decidida || typeof decidida !== "object") return decidida;
  return Object.assign(decidida, { contextoLido });
}

/**
 * A resposta do operador à herdeira da maestra (D13a do L4), lida no registro de perguntas pela
 * peça que já existe (`perguntas.perguntaDoAutorizar`; D17b, p-317f0e4be5157d84). Devolve
 * `{ pergunta, escolha }` com `compactar` (a), `limpar` (b), `sim` (c, só para a passagem desta
 * maestra: o texto da opção nomeia a maestra seguinte), `sempre` (d) ou `nao` (e); qualquer coisa que não se confere — registro fora
 * do ar, origem sem prova humana, pergunta de outro ciclo, escolha que não casa — sai
 * `{ escolha: null, aviso }`, e a maestra pergunta de novo: nunca passa sem o sim lido.
 */
export function escolhaDaHerdeira({ repo, ciclo, pergunta_id, ordinal, ler = null }) {
  const nada = (aviso) => ({ pergunta: pergunta_id, escolha: null, aviso });
  if (!/^p-[0-9a-f]{16}$/.test(pergunta_id ?? "")) return nada(`--herdeira fora da forma (${JSON.stringify(pergunta_id ?? null)}): perguntar de novo`);
  let r;
  try {
    const registro = ler ? null : pecasDoConsentimento(repo).perguntas;
    const leitor = ler ?? registro?.perguntaDoAutorizar?.bind(registro);
    if (typeof leitor !== "function") return nada("o projeto não declara o registro de perguntas: perguntar de novo");
    r = leitor(pergunta_id);
  } catch (e) {
    return nada(`o registro de perguntas não respondeu (${String(e?.message ?? e).split("\n")[0]}): perguntar de novo`);
  }
  if (!r || r.sem_registro === true) return nada("o registro de perguntas está fora do ar: perguntar de novo");
  if (!ORIGENS_HUMANAS.includes(r.origem)) return nada(`a resposta de ${pergunta_id} não tem prova de origem humana (${r.origem ?? "sem resposta"}): perguntar de novo`);
  // A pergunta tem de ser a da herdeira deste ciclo, como a do autorizar (exigirPerguntaDoAutorizar):
  // abertura lida, mesmo id, mesmo ciclo, o ponteiro dela e um item só. Outra pergunta do ciclo
  // respondida "b" não vira "não pergunte mais".
  const ab = r.abertura ?? null;
  if (!ab) return nada(`${pergunta_id} sem abertura no registro: perguntar de novo`);
  if (ab.pergunta_id !== undefined && ab.pergunta_id !== pergunta_id) return nada(`a abertura lida é de ${ab.pergunta_id}, não de ${pergunta_id}: perguntar de novo`);
  if (ab.ciclo !== ciclo) return nada(`${pergunta_id} é do ciclo ${JSON.stringify(ab.ciclo ?? null)}, não de ${ciclo}: perguntar de novo`);
  if (ab.ponteiro !== niveis.PONTEIRO_DA_HERDEIRA) return nada(`${pergunta_id} aponta ${JSON.stringify(ab.ponteiro ?? null)}, não ${niveis.PONTEIRO_DA_HERDEIRA}: não é a pergunta da herdeira, perguntar de novo`);
  const itens = Array.isArray(ab.itens) ? ab.itens : [];
  if (itens.length !== 1) return nada(`${pergunta_id} tem ${itens.length} itens; a da herdeira tem um só: perguntar de novo`);
  const numero = itens[0]?.numero ?? null;
  const letras = [...new Set((r.escolhas ?? []).filter((e) => numero === null || e?.numero === undefined || e.numero === numero).map((e) => e?.letra))];
  if (letras.length !== 1) return nada(`${pergunta_id} sem uma escolha só (${JSON.stringify(letras)}): perguntar de novo`);
  const letra = letras[0];
  const opcao = (itens[0].opcoes ?? []).find((o) => o?.letra === letra);
  const esperadas = Object.fromEntries(niveis.opcoesDaHerdeira(ordinal).map((o) => [o.id, o.texto]));
  if (letra === "c" && opcao?.texto !== esperadas.c) return nada(`o "só desta vez" de ${pergunta_id} foi para outra passagem: perguntar de novo`);
  if (!(letra in esperadas) || opcao?.texto !== esperadas[letra]) return nada(`a opção ${letra} de ${pergunta_id} não é a da herdeira, byte a byte: perguntar de novo`);
  return { pergunta: pergunta_id, escolha: niveis.ESCOLHA_DA_LETRA[letra] };
}

/**
 * De onde a maestra lê o ciclo numa troca: a mais nova entre o ramo local, o ramo e a cópia da condução
 * no origin, quando a local é ancestral dela. O objeto vem por `fetch` sem gravar ref nem mexer no ramo.
 * Origin mudo, ou ponta que divergiu ⇒ a local, com `aviso`: a fase da condutora pode sair velha, e o
 * `proximo` dela, depois do `assumir`, lê a certa.
 */
function pontaDaTroca(repo, ciclo, ramo) {
  let ref = `refs/heads/${ramo}`;
  const avisos = [];
  const ls = tentarGit(repo, ["ls-remote", "origin", `refs/heads/${ramo}`, `refs/conducao/${ciclo}/copia`], { rede: true });
  if (ls.status !== 0) return { ref, aviso: `o origin não respondeu (${(ls.erro || "sem saída").split("\n").at(-1)}): a fase foi lida do ramo local, que pode ser velho` };
  for (const l of (ls.saida ?? "").split("\n").filter(Boolean)) {
    const [sha, nome] = l.split("\t");
    const trazido = tentarGit(repo, ["cat-file", "-e", `${sha}^{commit}`]).status === 0 || tentarGit(repo, ["fetch", "--quiet", "--no-write-fetch-head", "--refmap=", "origin", nome], { rede: true }).status === 0;
    if (trazido && tentarGit(repo, ["merge-base", "--is-ancestor", ref, sha]).status === 0) ref = sha;
    else if (!trazido || tentarGit(repo, ["merge-base", "--is-ancestor", sha, ref]).status !== 0) avisos.push(`${nome} no origin (${sha.slice(0, 8)}) não se comparou, ou divergiu, da ponta lida`);
  }
  return avisos.length ? { ref, aviso: avisos.join("; ") } : { ref };
}

/** A pergunta de quando o ramo do ciclo não pode mudar de árvore. */
const stuckBranch = ({ ciclo, head, nonce: n, ramo }, motivo, detalhe) => pergunta.perguntar({ acao: "perguntar", nonce: n, ciclo, head, motivo, ramo, detalhe });

/**
 * Modo novo: a maestra tem o ramo na árvore dela e segura a posse? `null` quando sim; `{ steps }`
 * com o que falta (adotar e tomar a posse, ou o `assumir` da troca); `{ stuck }` quando o ramo está
 * em outra árvore ou a posse não se lê.
 */
function maestraHoldsBranch({ repo, ciclo, ramo, propria, anexada, adoption }) {
  if (anexada && !mesmoCaminho(anexada.caminho, propria) && !adoption.troca)
    return { stuck: `o ramo ${ramo} está anexado em ${anexada.caminho}, não na árvore desta maestra: no modo novo o ramo e a posse são dela` };
  const posse = gitConducao.lerPosseDaCerca(propria, ciclo);
  if (posse !== null && !["sem-posse", "outra", "dona"].includes(posse?.estado))
    return { stuck: `a posse de ${ciclo} não se lê nesta árvore (${posse?.motivo ?? "sem leitura"}): sem ela não se sabe se a maestra a segura` };
  if (anexada && mesmoCaminho(anexada.caminho, propria) && (posse === null || posse.estado === "dona")) return null;
  return { steps: passosDeAdotar(ciclo, adoption) };
}

/**
 * A maestra solta o ramo do ciclo antes do `create_session` da primeira
 * condutora (D9c do L4), para ela o abrir na árvore dela. Só a árvore desta
 * maestra se solta, limpa e sem a posse do ciclo; ramo em outra árvore, árvore
 * suja ou posse aqui ⇒ pergunta, sem mexer em nada. Já solto ⇒ segue (o verbo
 * se repete se o `create_session` falhar).
 */
function soltarParaAPrimeira({ repo, ciclo, head, nonce: n, decidida, ramo, propria, anexada }) {
  const preso = (motivo, detalhe) => stuckBranch({ ciclo, head, nonce: n, ramo }, motivo, detalhe);
  if (!anexada) return { ...decidida, ramoSolto: { ramo, de: null } };
  if (!mesmoCaminho(anexada.caminho, propria))
    return preso("ramo-preso", `o ramo ${ramo} está anexado em ${anexada.caminho}, não na árvore desta maestra: a primeira condutora não o abriria; soltar lá (git switch --detach, árvore limpa) ou o operador decide`);
  const sujeira = sujeiraDaArvore(propria);
  if (sujeira) return preso("ramo-preso", `a árvore desta maestra (${propria}) tem o ramo ${ramo} e não está limpa (${sujeira}): commitar antes de soltar`);
  let posse;
  try {
    posse = gitConducao.lerPosseDaCerca(propria, ciclo);
  } catch (e) {
    return preso("posse-ilegivel", `a posse de ${ciclo} nesta árvore não se lê (${String(e?.message ?? e).split("\n")[0]}): sem saber se a maestra a segura, o ramo não se solta`);
  }
  // null: o projeto não declara leitor da posse (a cerca pula). Fora disso só sem-posse, outra ou dona se leem.
  if (posse !== null && !["sem-posse", "outra", "dona"].includes(posse?.estado))
    return preso("posse-ilegivel", `a posse de ${ciclo} nesta árvore não se lê (${posse?.motivo ?? "sem leitura"}): sem saber se a maestra a segura, o ramo não se solta`);
  if (posse?.estado === "dona")
    return preso("posse-na-maestra", `a árvore desta maestra segura a posse de ${ciclo}: soltá-la (estado.mjs lane liberar --eixo estacao --ciclo ${ciclo}) antes, para a primeira condutora tomá-la na árvore dela`);
  git(propria, ["switch", "--quiet", "--detach"]);
  return { ...decidida, ramoSolto: { ramo, de: propria } };
}

/**
 * Os verbos da passagem que refazem o `proximo` (`acaoConferida`) e o campo da
 * entrada que muda a ação de cada um (VEGA-37 T51, achado 4 da T28): sem a
 * mesma entrada do `proximo` que os emitiu, o `proximo` interno devolve outra
 * ação (sem `herdeira`, a anterior volta ao `criar-condutora` da primeira
 * tentativa).
 */
const VERBOS_COM_A_ENTRADA = Object.freeze({
  "desanexar-ramo": null,
  "confirmar-passagem": "inscrita", // em 2 níveis; em 3 a inscrição é da maestra (T37) e o campo não muda a ação
  "retomar-da-passagem": "herdeira",
  "desmontar-anterior": "anterior",
});

/** O campo da entrada que muda a ação do verbo, no arranjo: em 3 níveis a inscrição é da maestra e `inscrita` não muda nada (T37). */
function campoDoVerbo(verbo, arranjo) {
  const campo = VERBOS_COM_A_ENTRADA[verbo] ?? null;
  return arranjo === 3 && campo === "inscrita" ? null : campo;
}

/** A ação de um verbo da passagem leva o `comando`: o verbo, o nonce e a mesma `--entrada` deste `proximo`. */
function comAEntradaDoVerbo(acao, arranjo = 2) {
  if (!Object.hasOwn(VERBOS_COM_A_ENTRADA, acao?.acao)) return acao;
  const campo = campoDoVerbo(acao.acao, arranjo);
  const extra = acao.acao === "desmontar-anterior" ? " --arquivadas <arquivo>" : "";
  return { ...acao, comando: `${acao.acao} --nonce ${acao.nonce} --entrada <a mesma deste proximo>${extra}${campo ? ` (o campo ${campo} muda a ação)` : ""}` };
}

// old-mode:start
/**
 * Refaz o `proximo` com a entrada recebida e exige a ação `tipo` com o nonce
 * `n`; devolve a ação. Sem entrada recusa (`sem-entrada`); ação diferente
 * recusa dizendo que o verbo refaz o `proximo` e pede a mesma entrada dele,
 * nomeando o campo que muda a ação — nunca outra ação calada.
 */
function acaoConferida({ repo, ciclo, entrada, tipo, nonce: n, verbo }) {
  if (!/^[0-9a-f]{16}$/.test(n ?? "")) throw new ErroPlano("uso", `${verbo} exige --nonce, veio ${JSON.stringify(n ?? null)}`);
  const campo = campoDoVerbo(verbo, niveisDasMarcas(lerMarcas(repo, "HEAD", ciclo)).niveis ?? 2);
  const doCampo = campo ? ` (o campo ${campo} muda a ação)` : "";
  if (entrada == null || typeof entrada !== "object")
    throw new ErroPlano("sem-entrada", `${verbo} exige --entrada, a mesma do proximo que emitiu ${tipo}: o verbo refaz o proximo com ela${doCampo}`);
  const p = proximo({ repo, ciclo, entrada });
  if (p.acao !== tipo || p.nonce !== n) {
    const faltou = campo && entrada[campo] === undefined ? `; a entrada recebida veio sem ${campo}` : "";
    throw new ErroPlano(
      `${verbo}-recusado`,
      `o ${verbo} refaz o proximo com a entrada recebida, e ele devolve ${p.acao}${p.motivo ? ` ${p.motivo}` : ""} (nonce ${p.nonce}), não ${tipo} ${n}: passe a mesma --entrada do proximo que emitiu a ação${doCampo}${faltou}`,
    );
  }
  return p;
}

/** `desanexar-ramo --nonce`: a anterior em passagem solta o ramo (`git switch --detach`) e fica com a posse. */
export function desanexarRamo({ repo, ciclo, nonce: n, entrada }) {
  const p = acaoConferida({ repo, ciclo, entrada, tipo: "desanexar-ramo", nonce: n, verbo: "desanexar-ramo" });
  git(repo, ["switch", "--quiet", "--detach"]);
  return { acao: "ramo-desanexado", ciclo, fase: p.fase, ramo: p.ramo, sha: p.passagem, nonce: n };
}

/**
 * `trazer-ramo --ramo <r> --passagem <sha> --tentativa <k> --nonce <x>`, na
 * árvore da herdeira (passo 3): a árvore limpa, a ponta do ramo é a marca de
 * passagem aberta, o nonce é o do `criar-condutora`; abre o ramo (`git switch`,
 * que recusa enquanto a anterior o tiver anexado) e confere o HEAD na ponta.
 */
export function trazerRamo({ repo, ciclo, ramo, passagem, tentativa, nonce: n }) {
  if (!ramo || !/^[0-9a-f]{40}$/.test(passagem ?? "") || !Number.isInteger(tentativa) || tentativa < 1 || !/^[0-9a-f]{16}$/.test(n ?? ""))
    throw new ErroPlano("uso", "trazer-ramo exige --ramo <r> --passagem <sha inteiro> --tentativa <k> --nonce <x>");
  if (n !== nonce(ciclo, `herdeira:${passagem}`, tentativa, passagem))
    throw new ErroPlano("trazer-ramo-recusado", `o nonce ${n} não é o do criar-condutora da passagem ${passagem.slice(0, 8)}, tentativa ${tentativa}`);
  const sujeira = sujeiraDaArvore(repo);
  if (sujeira) throw new ErroPlano("arvore-suja", `a árvore da herdeira não está limpa (${sujeira}): o ramo só se traz para árvore limpa`);
  const ref = `refs/heads/${ramo}`;
  const ponta = tentarGit(repo, ["rev-parse", "--verify", "-q", ref]).saida;
  if (ponta !== passagem) throw new ErroPlano("ponta-diferente", `a ponta de ${ramo} é ${ponta ? ponta.slice(0, 8) : "(ramo ausente)"}, não a passagem ${passagem.slice(0, 8)}`);
  const aberta = gitConducao.passagemAberta(lerMarcas(repo, ref, ciclo));
  if (aberta?.sha !== passagem) throw new ErroPlano("sem-passagem", `a ponta de ${ramo} não é uma passagem aberta de ${ciclo}`);
  const sw = tentarGit(repo, ["switch", "--quiet", ramo]);
  if (sw.status !== 0) throw new ErroPlano("ramo-preso", `o ramo ${ramo} não abriu aqui (${sw.erro}) — a anterior ainda o tem anexado?`);
  const head = git(repo, ["rev-parse", "HEAD"]).trim();
  if (head !== passagem) throw new ErroPlano("ponta-diferente", `o HEAD trazido é ${head.slice(0, 8)}, não a passagem ${passagem.slice(0, 8)}`);
  return { acao: "ramo-trazido", ciclo, fase: aberta.fase, ramo, ponta: head, tentativa, nonce: n };
}

/** `confirmar-passagem --nonce`: a herdeira dona fecha a passagem, com a árvore suja da anterior registrada. */
export function confirmarPassagem({ repo, ciclo, nonce: n, entrada }) {
  const p = acaoConferida({ repo, ciclo, entrada, tipo: "confirmar-passagem", nonce: n, verbo: "confirmar-passagem" });
  const arvore = arvoreDaAnterior(repo, p.passagem);
  const suja = arvore?.suja ? arvore.caminho ?? arvore.motivo : null;
  return { ...gitConducao.confirmarPassagem({ repo, ciclo, passagem: p.passagem, epoca: p.epocaNova, arvoreSuja: suja }), nonce: n };
}

/**
 * `retomar-da-passagem --nonce` (época parada, sem confirmação no prazo): a
 * anterior, que nunca deixou de ser dona, solta o ramo da árvore da herdeira
 * (limpa; suja recusa), reanexa o ramo na ponta da passagem e grava a
 * desistência. A herdeira se arquiva por quem chama (`arquivar`), nunca se reabre.
 * A posse se confere antes de mexer em ramo: alheia ou ilegível, o verbo recusa
 * sem tocar em ramo nem em árvore.
 */
export function retomarDaPassagem({ repo, ciclo, nonce: n, entrada }) {
  const p = acaoConferida({ repo, ciclo, entrada, tipo: "retomar-da-passagem", nonce: n, verbo: "retomar-da-passagem" });
  if (!p.ramo) throw new ErroPlano("sem-ramo", `a marca de passagem ${p.passagem.slice(0, 8)} não traz o ramo (Conducao-Ramo): reanexar à mão`);
  // A cerca antes de qualquer `switch` (D-VEGA37-58): com a posse de outra árvore,
  // ou ilegível, nenhum ramo troca de árvore. Sem leitor e `sem-posse` passam.
  gitConducao.exigirPosse({ repo, ciclo });
  const ponta = tentarGit(repo, ["rev-parse", "--verify", "-q", `refs/heads/${p.ramo}`]).saida;
  if (ponta !== p.passagem) throw new ErroPlano("ramo-andou", `a ponta de ${p.ramo} é ${ponta ? ponta.slice(0, 8) : "(ausente)"}, não a passagem ${p.passagem.slice(0, 8)} — alguém gravou depois dela`);
  const propria = git(repo, ["rev-parse", "--show-toplevel"]).trim();
  const presa = arvoresDoRepo(repo).find((a) => a.ramo === p.ramo && !mesmoCaminho(a.caminho, propria));
  if (presa) {
    const sujeira = sujeiraDaArvore(presa.caminho);
    if (sujeira) throw new ErroPlano("ramo-preso", `o ramo ${p.ramo} está anexado em ${presa.caminho}, que não está limpa (${sujeira}): o operador decide`);
    git(presa.caminho, ["switch", "--quiet", "--detach"]);
  }
  git(repo, ["switch", "--quiet", p.ramo]);
  const motivo = `sem confirmação da herdeira ${p.arquivar ?? "?"} em ${p.prazoMin} min; época parada: a anterior segue dona e tenta de novo`;
  return { ...gitConducao.desistirDaPassagem({ repo, ciclo, fase: p.fase, motivo }), acao: "passagem-retomada", arquivar: p.arquivar ?? null, nonce: n };
}

/**
 * `desmontar-anterior --nonce --arquivadas <arquivo>` (D-VEGA37-19): a herdeira
 * grava o nome da anterior na lista de arquivadas da limpeza (T12) e remove a
 * árvore dela por `git worktree remove`, sem `--force` — só com a anterior
 * arquivada e a árvore limpa, reconferidas aqui.
 */
export function desmontarAnterior({ repo, ciclo, nonce: n, entrada, arquivadas }) {
  if (!arquivadas) throw new ErroPlano("uso", "desmontar-anterior exige --arquivadas <arquivo da lista de arquivadas da limpeza>");
  const p = acaoConferida({ repo, ciclo, entrada, tipo: "desmontar-anterior", nonce: n, verbo: "desmontar-anterior" });
  const arvore = arvoreDaAnterior(repo, p.passagem);
  if (!arvore?.caminho || !mesmoCaminho(arvore.caminho, p.caminho)) throw new ErroPlano("arvore-trocada", `a árvore da anterior não é mais ${p.caminho}`);
  if (arvore.suja) throw new ErroPlano("arvore-da-anterior-suja", `${p.caminho}: ${arvore.motivo} — nada se apaga; o operador decide`);
  const lista = existsSync(arquivadas) ? readFileSync(arquivadas, "utf8") : "";
  if (!lista.split("\n").includes(arvore.nome)) {
    mkdirSync(path.dirname(arquivadas), { recursive: true });
    appendFileSync(arquivadas, `${lista && !lista.endsWith("\n") ? "\n" : ""}${arvore.nome}\n`);
  }
  // A ponte do host trava toda árvore de sessão com um motivo que cita o nome da árvore e o pid
  // dela (`<host> agent <nome> (pid …)`) e não solta a da sessão arquivada (débito
  // ae-atrm64-arvore-da-condutora-anterior-nao-desmonta). Com a anterior arquivada e a árvore limpa,
  // reconferidas acima, a trava cujo motivo cita ESTA árvore e um pid sai por `worktree unlock`;
  // trava de outro dono segue recusando (o operador decide).
  const trava = travaDaArvore(repo, arvore.caminho);
  const destravada = trava !== null && trava.includes(` ${arvore.nome} (pid `);
  if (destravada) {
    const u = tentarGit(repo, ["worktree", "unlock", arvore.caminho]);
    if (u.status !== 0) throw new ErroPlano("desmonte-recusado", `git worktree unlock ${arvore.caminho}: ${u.erro} — o nome ficou na lista de arquivadas, a limpeza a solta`);
  }
  const rm = tentarGit(repo, ["worktree", "remove", arvore.caminho]);
  if (rm.status !== 0) throw new ErroPlano("desmonte-recusado", `git worktree remove ${arvore.caminho}: ${rm.erro}${destravada ? " (a trava da ponte ja saiu)" : ""} — o nome ficou na lista de arquivadas, a limpeza a solta`);
  return { acao: "anterior-desmontada", ciclo, fase: p.fase, caminho: arvore.caminho, nome: arvore.nome, arquivadas, nonce: n };
}
// old-mode:end

/**
 * As coordenadas da condutora de uma fase (VEGA-39 AC-VEGA39-2): ela conduz sobre o ramo do ciclo
 * (estrago que se desfaz no git, decide a engenharia, toca o harness); a etapa vem da fase.
 */
export function coordenadasDaCondutora(fase) {
  const etapa = fase === "planejamento" ? "planejamento/write_plan" : fase === "fechamento" ? "fechamento/close_cycle" : "execucao/fechamento_de_fase";
  return { estrago: "desfaz_no_git/ramo_do_ciclo", etapa, quem_decide: "engenharia/operador_da_sessao", o_que_toca: "harness" };
}

/**
 * Texto da próxima sessão (T21), na forma de `/write-plan` §Granularidade de
 * sessão: o comando da sessão nova e o pré-voo da skill, com o arquivamento
 * da sessão que encerra antes do `retomar`. Desde a VEGA-37 T8 é o prompt do
 * `criar-condutora` que a condutora que encerra a fase executa (`anterior`:
 * "condutora anterior"); o padrão "maestra anterior" fica para quem chama
 * sem dizer.
 */
export function textoDaProximaSessao({ ciclo, fase, repo, sessao, peloCiclo = false, anterior = "maestra anterior", primeira = false, autorizada = false, adotar = null, adocao = null }) {
  // A primeira condutora de 3 níveis (adotar): a árvore é a da própria sessão,
  // nunca a da maestra, que solta o ramo antes do create_session.
  const arvore = adotar ? "<árvore>" : repo ?? "<worktree do ciclo conduzido>";
  const operador = adaptador.nomeDoOperador(repo);
  const raiz = raizDoPluginNaArvore(arvore);
  // A skill vai num token só (o papel da sessão é lido por `\S*`): sem a árvore conhecida, o marcador.
  const raizDaSkill = raizDoPluginNaArvore(adotar || !repo ? "<árvore>" : repo);
  const verbos = `node ${raiz}/scripts/conducao/conducao.mjs`;
  return [
    adotar
      ? `Conduzir ${ciclo} — ${fase}, pela skill ${raizDaSkill}/skills/conduct/SKILL.md. <árvore> é o diretório de trabalho desta sessão: ${adotar.line ? "ela é a linha da fase, e o ramo do ciclo fica na árvore da maestra" : "o ramo do ciclo abre nela, nunca na árvore da maestra"}.`
      : `Conduzir ${ciclo} — ${fase}, pela skill ${raizDaSkill}/skills/conduct/SKILL.md (worktree conduzida: ${arvore}).`,
    ...(adotar ? passosDeAdotar(ciclo, adotar) : []),
    ...(fase === "planejamento" ? textoDoPlanejamento(ciclo, verbos) : []),
  ]
    .concat(fase === "planejamento" ? [] : linhasDoLaco({ ciclo, fase, arvore, sessao, peloCiclo, anterior, primeira, autorizada, verbos, operador, adocao, line: Boolean(adotar?.line) }))
    .concat(linhaDeCoordenadas(conferirCoordenadas(coordenadasDaCondutora(fase)).caminhos))
    .join("\n");
}

/** As linhas do laço do `proximo` no texto da próxima condutora de fase (pré-voo, retomar, proximo). */
function linhasDoLaco({ ciclo, fase, arvore, sessao, peloCiclo, anterior, primeira, autorizada, verbos, operador, adocao = null, line = false }) {
  // Modo novo: a condutora nasce na linha da fase; nada de anterior a arquivar, e o sim do ciclo pode já ter sido dado noutra fase.
  if (line)
    return [
      `Pré-voo da skill §1; no passo 2, só outra condutora viva desta mesma fase conta.`,
      `${verbos} retomar --repo ${arvore} --ciclo ${ciclo}`,
      `${verbos} proximo --repo ${arvore} --ciclo ${ciclo} --fase ${fase} → executar a ação emitida: herdar-autorizacao grava o sim do ciclo sem perguntar de novo; perguntar autorizar-ciclo leva a pergunta a ${operador}.`,
    ];
  const lines = [
    primeira
      ? `Pré-voo da skill §1; no passo 2, sem ${anterior} a arquivar.`
      : `Pré-voo da skill §1; no passo 2, archive_session da ${anterior} ${sessao ?? "<id da sessão que encerrou>"} antes do retomar.`,
    `${verbos} retomar --repo ${arvore} --ciclo ${ciclo}`,
    adocao
      ? `${verbos} adotar-ciclo --repo ${arvore} --ciclo ${ciclo} → o ciclo andou fora do laço (${adocao.faixa} com commit, nenhuma marca): levar a pergunta adotar-ciclo a ${operador}; com o sim dele, conferir a lista com --ensaio e gravar pelo comando da pergunta; o proximo segue na ${adocao.proxima}.`
      : autorizada
      ? `${verbos} proximo --repo ${arvore} --ciclo ${ciclo} → ${fase} já autorizada: executar a ação emitida.`
      : peloCiclo
      ? `${verbos} proximo --repo ${arvore} --ciclo ${ciclo} → herdar-autorizacao ${fase} pelo sim do ciclo: gravar com herdar-autorizacao, sem pedir a ${operador}.`
      : `${verbos} proximo --repo ${arvore} --ciclo ${ciclo} → perguntar autorizar-ciclo ${fase}: pedir o sim do ciclo a ${operador}.`,
  ];
  return lines;
}

/** O nome do ramo de planejamento do ciclo (D11b do L4): slug fixo `plano`. */
export function ramoDePlanejamento(ciclo) {
  return `ciclo-${ciclo}-plano`;
}

/**
 * O que a condutora de planejamento faz depois de adotar o ramo (D5b e D16a do L4): o laço das
 * etapas de `references/planejar.md` §3 na árvore dela, sem `proximo` (não há plano ainda), e o
 * aviso à maestra para mesclar quando o `/plan-review` sai executável com CI verde (D12b).
 */
function textoDoPlanejamento(ciclo, verbos) {
  return [
    `Pré-voo da skill §1 só nos passos de repositório e inscrição (add_repo; a inscrição na proposta é da maestra); não há plano conduzível ainda, então nem retomar nem proximo.`,
    `Seguir o laço de references/planejar.md §3: cada etapa nasce do pedido de ${verbos} etapa <id> --ciclo ${ciclo} (que acha esta árvore pelo ramo), uma sessão por etapa e por rodada do /plan-review; quem empurra é a sessão do /plan-review, desta árvore.`,
    `Com o /plan-review em exit executable e o CI da proposta verde no sha empurrado: MESCLAR <número da proposta> <sha> à maestra e parar; a maestra mescla, apaga o ramo e arquiva esta sessão.`,
  ];
}

/**
 * Os passos com que a primeira condutora de 3 níveis abre o ramo na própria
 * árvore (D9c do L4): `adotar` com o slug do ramo e as reservas que a árvore
 * da maestra gravou (banda e lane são do ciclo no registro, por estação: o
 * `adotar` as relê, não reserva outras), depois a posse ali e as reservas
 * atrás dela. O lock da árvore é de cada árvore: nada passa da maestra.
 */
/**
 * O projeto declara posse (`posse` em `.vega/declaracao.json`)? Só então o texto da primeira
 * condutora cita os verbos de posse e de lane, que são do projeto (débito do ENSAIO-1 do hub,
 * 25/11/2026: o texto mandava rodar `estado.mjs lane ler` e `troca.mjs tomar-posse`, que só existem
 * na fonte). Sem declaração (a árvore do núcleo, os testes do núcleo) ou com ela ilegível ⇒ `true`:
 * na dúvida, o passo segue escrito (a condutora o lê na página do projeto), nunca some calado. Só a
 * declaração legível sem `posse` (o consumidor) tira os verbos.
 */
export function projetoDeclaraPosse(repo) {
  try {
    if (!repo || !existeDeclaracao(repo)) return true;
    return Boolean(posseDoProjeto(repo));
  } catch {
    return true;
  }
}

export function passosDeAdotar(ciclo, { slug = null, migracao = false, lane = false, conferirReservas = false, principal = null, ramoLocal = null, posse = true, troca = false, forcarComSim = null, line = null } = {}) {
  // Modo novo (VEGA-38 T23): a árvore da condutora é a linha da fase, sem ramo e sem posse.
  if (line)
    return [
      `Antes do pré-voo, na <árvore> (cwd), nesta ordem; saída ≠ 0 em qualquer passo ⇒ PARADA <motivo> à maestra e parar:`,
      `a. git fetch origin ${line} && git switch --detach FETCH_HEAD — esta árvore é a linha da fase, de HEAD solto. O ramo e a posse do ciclo ficam com a maestra: nunca arvore.mjs adotar, tomar-posse, lane transferir nem push do ramo.`,
      `b. preparar a árvore para commitar (gate de commit e dependências), como a página do projeto manda.`,
    ];
  // Troca de comando: o `assumir` toma a posse, traz as reservas, o código do ramo e a última foto da
  // outra árvore, e grava o marco que conta a fase encerrada como passada. Tomar a posse por fora dele
  // perde os três.
  if (troca)
    return [
      `Antes do pré-voo, na <árvore> (cwd), pelo verbo de troca que a página do projeto nomeia com o caminho; saída ≠ 0 ⇒ PARADA <motivo> à maestra e parar:`,
      `a. troca.mjs assumir --ciclo ${ciclo}${slug ? ` --slug ${slug}` : ""}${forcarComSim ? " --forcar" : ""} — o ciclo vem de outra conta, estação ou sessão: traz a posse, o ramo, as reservas e o que ela não empurrou ${forcarComSim ? `(a máquina da dona está fora do ar, e o operador autorizou quebrar a posse: ${JSON.stringify(String(forcarComSim).trim())})` : "(exit 4 = a outra ainda não soltou: PARADA posse-ocupada, nunca --forcar)"}. Nunca arvore.mjs adotar nem tomar-posse no lugar dele.`,
    ];
  const flags = [slug ? ` --slug ${slug}` : "", migracao ? " --migracao" : "", lane ? " --lane" : ""].join("");
  // Ciclo sem ramo (`semRamo`): não há ramo de ciclo a adotar; a árvore abre o ramo local da
  // condução (a maestra o criou na ponta do principal do origin), e cada marca sobe ao principal.
  const abrir = principal
    ? `a. git switch ${ramoLocal} — ${ciclo} é conduzido sem ramo de ciclo: o ramo local ${ramoLocal} acompanha o ${principal}, e cada marca e cada tarefa conferida sobem por push origin HEAD:${principal}, sem força; o ${principal} aberto em outra árvore (o clone principal) não importa e não se mexe nele. ${ramoLocal} aberto em outra árvore: PARADA ramo-preso.`
    : `a. arvore.mjs adotar --ciclo ${ciclo}${flags} — abre o ramo do ciclo aqui${migracao || lane ? "; a banda e a lane do ciclo voltam as mesmas" : ""}. Ramo preso em outra árvore: PARADA ramo-preso.`;
  return [
    posse
      ? `Antes do pré-voo, na <árvore> (cwd), nesta ordem, pelos verbos de árvore e de posse que a página do projeto nomeia com o caminho (campo pagina da declaração); saída ≠ 0 em qualquer passo ⇒ PARADA <motivo> à maestra e parar:`
      : `Antes do pré-voo, na <árvore> (cwd), nesta ordem; saída ≠ 0 em qualquer passo ⇒ PARADA <motivo> à maestra e parar:`,
    ...(conferirReservas && posse
      ? [`Antes do a: estado.mjs lane ler --eixo migration e --eixo substrato; o ciclo ${ciclo} com banda ⇒ --migracao no adotar, com lane ⇒ --lane (o adotar relê a reserva do ciclo, não cria outra).`]
      : []),
    abrir,
    ...(posse ? [`b. troca.mjs tomar-posse --ciclo ${ciclo} — a posse do ciclo nesta árvore (exit 4 = posse ocupada por outra árvore: PARADA posse-ocupada, nunca --forcar).`] : []),
    ...(posse && (migracao || lane) ? [`c. estado.mjs lane transferir --ciclo ${ciclo} — as reservas seguem a posse até esta árvore.`] : []),
  ];
}

/**
 * O que a árvore que teve o ramo do ciclo gravou ao adotá-lo (`<git-dir>/sistoli-arvore.json`
 * do `arvore.mjs adotar`): banda e lane, para a primeira condutora pedir as mesmas.
 * Ausente, ilegível ou de outro ciclo ⇒ `null`.
 */
export function reservasDaArvore(caminho, ciclo) {
  const gd = tentarGit(caminho, ["rev-parse", "--absolute-git-dir"]);
  if (gd.status !== 0 || !gd.saida) return null;
  try {
    const m = JSON.parse(readFileSync(path.join(gd.saida, "sistoli-arvore.json"), "utf8"));
    if (m?.ciclo !== ciclo) return null;
    return { banda: m.banda ?? null, lane: m.lane ?? null };
  } catch {
    return null;
  }
}

/**
 * O adaptador de despacho do projeto de `repo` (a export nomeada `despachoDoProjeto` do código do
 * adaptador, VEGA-40 T2), que dá à regra de despacho o tipo de cada classe e a escada por host;
 * sem `repo`, o da árvore do núcleo; o projeto que não o declara, ou ilegível, `null` (com o erro no stderr).
 */
export function despachoDoRepo(repo = null) {
  try {
    return (repo ? adaptador.codigoDoAdaptador(repo) : adaptador.codigoDoNucleo()).despacho ?? null;
  } catch (e) {
    process.stderr.write(`conducao: despachoDoProjeto ilegível, as sessões nascem com o modelo do tier ou da fase e sem esforço — ${e.codigo ?? e.name}: ${e.message}\n`);
    return null;
  }
}

/**
 * O comando que abre o fechamento do ciclo no projeto (`fechamentoDoCiclo` do
 * código do adaptador de `repo`; sem `repo`, o da árvore do núcleo; HN-29
 * T39), ou `null` se o projeto não o declara. Ilegível ⇒ `null`, com o erro
 * no stderr (o texto sai neutro, mas a falha do adaptador não some).
 */
export function fechamentoDoProjeto(repo = null) {
  try {
    return (repo ? adaptador.codigoDoAdaptador(repo) : adaptador.codigoDoNucleo()).fechamentoDoCiclo ?? null;
  } catch (e) {
    process.stderr.write(`conducao: fechamentoDoCiclo ilegível, vale o texto neutro — ${e.codigo ?? e.name}: ${e.message}\n`);
    return null;
  }
}

/**
 * Texto da sessão limpa do fechamento do ciclo (T22; HN-29 T39). O comando
 * vem do adaptador (`fechamento`, o `fechamentoDoCiclo`): com ele, a sessão
 * abre por esse comando e lê o fechamento do projeto; sem ele, a primeira
 * linha é o pedido neutro. A posse se lê da árvore da anterior (`repo`), que
 * ainda tem o ramo; depois o ramo vem para a árvore desta sessão (`<árvore>`),
 * dona desde a posse, e a auditoria e a limpeza rodam nela, pelos verbos dela
 * (hotfix fechamento-audita-a-propria-arvore): a árvore da anterior, arquivada,
 * sai do disco pela limpeza de hora em hora antes do Step 10.0, e a cerca só
 * aceita o push do ramo vindo da dona. `ramo` e `adotar` saem de `repo`;
 * ramo ilegível ⇒ o marcador do ramo e nenhum passo de adotar.
 */
export function textoDoFechamento({ ciclo, repo, sessao, conduzidas, exigirEncerramentos, anterior = "maestra anterior", fechamento = fechamentoDoProjeto(repo), ramo = ramoDoFechamento(repo, ciclo), adotar = ramo ? adotarDaHerdeira(repo, ciclo, ramo) : null }) {
  const arvore = repo ?? "<worktree do ciclo conduzido>";
  const verbosDaAnterior = `node ${raizDoPluginNaArvore(arvore)}/scripts/conducao/conducao.mjs`;
  const raiz = raizDoPluginNaArvore("<árvore>");
  const verbos = `node ${raiz}/scripts/conducao/conducao.mjs`;
  const auditar = `${verbos} auditar --repo <árvore> --ciclo ${ciclo} --ref HEAD --exigir-fases ${conduzidas.join(",")} ${exigirEncerramentos.length ? `--exigir-encerramentos ${exigirEncerramentos.join(",")} ` : ""}— diferente de 0 ⇒ parar.`;
  const limpar = `${verbos} limpar --repo <árvore> --ciclo ${ciclo}`;
  // Modo novo: a maestra segue viva, porque é ela quem mescla (VEGA-38 T55).
  const keepsMaestra = Boolean(repo) && existsSync(repo) && isNewMode(repo, ciclo);
  const arquivar = keepsMaestra
    ? `nenhum archive_session aqui: a maestra ${sessao ?? "<id dela>"} segue viva e mescla depois do MESCLAR; posse e ramo (linhas seguintes)`
    : `archive_session da ${anterior} ${sessao ?? "<id da sessão que encerrou>"}`;
  // A posse vem antes do arquivamento (hotfix posse-no-fechamento): com a anterior arquivada, a limpeza tira a árvore dela.
  // Terceira linha, nunca segunda: o `FECHAMENTO_RE` do hook reconhece a condutora pela segunda (`Ciclo conduzido`).
  // Modo novo (VEGA-38 T23): a dona é a maestra, viva, e ela indica quem recebe antes do passar-posse.
  const newMode = Boolean(repo) && existsSync(repo) && isNewMode(repo, ciclo);
  const posseNewMode = `Posse antes de tudo, nesta ordem (o ramo e a posse estão com a maestra): (1) posse.mjs eu --arvore <árvore>, o verbo de posse que a página do projeto nomeia, dá a arvore e o host desta sessão; (2) mandar os dois à dona por send_message e esperar: ela grava estado.mjs lane indicar-herdeira --ciclo ${ciclo} --arvore <a> --host <h>, solta o ramo (git switch --detach) e responde com o lock_id e a época da posse; (3) só então o passar-posse pelo verbo de posse que a página do projeto nomeia, com esse par, rodado da árvore desta sessão, que vira a dona. Dona morta ⇒ estado.mjs lane liberar --eixo estacao --ciclo ${ciclo} --dona-morta. Recusa ⇒ parar.`;
  const posse = newMode ? posseNewMode : `Posse antes do archive_session: ${verbosDaAnterior} posse-do-fechamento --repo ${arvore} --ciclo ${ciclo} dá o lock_id e a época da marca do ciclo; com eles, o passar-posse pelo verbo de posse que a página do projeto nomeia (campo pagina da declaração), rodado da árvore desta sessão, que vira a dona. Diferente de 0 ⇒ parar sem arquivar: sem-marca-do-ciclo ⇒ esperar a marca e rodar de novo; outra recusa ⇒ o remédio da mensagem; posse passada sem o cache gravado ⇒ regravar o cache com o par do envelope.`;
  // O ramo segue a posse: a anterior o solta e esta árvore o abre (o `git switch` recusa enquanto a anterior o tiver anexado).
  // Com o `adotar` do projeto, é ele quem abre o ramo (busca e confere com o origin); sem ele, o `git switch`.
  // Ramo que não se leu ao gerar o texto ⇒ parar e perguntar, nunca um marcador que a sessão adivinharia.
  const abertura = !ramo
    ? null
    : adotar
      ? `depois a <árvore> abre o ${ramo} pelo adotar da linha, nunca por git switch à mão. ${passoDeAdotarDaHerdeira(ciclo, adotar)}`
      : `depois, na <árvore>, git switch ${ramo}.`;
  const trazerRamo = newMode && abertura
    ? `Ramo nesta árvore, depois da posse: a dona já o soltou; ${abertura} <árvore> é o diretório de trabalho desta sessão, e daqui em diante a worktree do ciclo é ela. Recusa ⇒ parar.`
    : abertura
    ? `Ramo nesta árvore, depois da posse e antes do archive_session: git -C ${arvore} status limpo (suja ⇒ parar sem arquivar e perguntar ao operador), git -C ${arvore} switch --detach (a anterior solta o ${ramo}); ${abertura} <árvore> é o diretório de trabalho desta sessão, e daqui em diante a worktree do ciclo é ela. Recusa ⇒ parar sem arquivar; a posse já passou: retomar deste passo, sem repetir a posse.`
    : `Ramo nesta árvore, depois da posse e antes do archive_session: o ramo do ciclo não se leu ao gerar este texto ⇒ parar sem arquivar e perguntar ao operador (git -C ${arvore} branch --show-current o mostra).`;
  if (!fechamento)
    return [
      `feche o ciclo ${ciclo} numa sessão limpa`,
      `Ciclo conduzido (worktree: ${arvore}); ${arquivar}${keepsMaestra ? "." : " antes da auditoria, depois da posse e do ramo (linhas seguintes)."}`,
      posse,
      trazerRamo,
      `Rodar os verbos da condução pela <árvore> (${raiz}):`,
      `- auditoria: ${auditar}`,
      `- limpeza: ${limpar}`,
    ].join("\n");
  return [
    // O `create_session` recusa pedido que abre com `/`: o comando vai numa frase (hotfix conducao-pedido-da-etapa).
    `Rode o ${fechamento} do ${ciclo}.`,
    `Ciclo conduzido (worktree: ${arvore}); ${arquivar}${keepsMaestra ? "." : " antes do Ato A, depois da posse e do ramo (linhas seguintes)."}`,
    posse,
    trazerRamo,
    `Ler o ${fechamento} do projeto e rodar os verbos da condução pela <árvore> (${raiz}):`,
    `- Ato A §8.9: ${auditar}`,
    `- Step 10.0: ${limpar}`,
  ].join("\n");
}

/**
 * O ramo do ciclo para o texto do fechamento (`ramoDoCiclo`); sem `repo`, ou ilegível, `null` — o
 * texto manda parar e perguntar. A recusa de uma árvore que existe vai ao stderr (ambíguo, ausente,
 * ilegível): o texto sai, mas a causa não some.
 */
export function ramoDoFechamento(repo, ciclo) {
  if (!repo) return null;
  try {
    return ramoDoCiclo(repo, ciclo);
  } catch (e) {
    if (existsSync(repo)) process.stderr.write(`conducao: o ramo de ${ciclo} não se leu em ${repo}, o texto do fechamento manda parar — ${e.codigo ?? e.name}: ${e.message}\n`);
    return null;
  }
}

/**
 * `encerrar-sessao`: commit vazio `Conducao: F<n> sessao encerrada` no ramo
 * conduzido, com `Conducao-Encerrada: F<n>` e o nonce nos trailers, e a cópia
 * empurrada. O id da sessão não entra: `/clear` o mantém, e compará-lo
 * prenderia o laço. A marca já presente não grava outra; o nonce já na
 * cópia remota não grava nem empurra (VEGA-26 T10).
 */
export function encerrarSessao({ repo, ciclo, fase, nonce: n, ciDevido = null }) {
  if (!/^(F\d{1,2}|ciclo)$/.test(fase ?? "")) throw new ErroPlano("uso", `encerrar-sessao exige --fase F<n>|ciclo, veio ${JSON.stringify(fase ?? null)}`);
  if (!/^[0-9A-Za-z_-]{4,64}$/.test(n ?? "")) throw new ErroPlano("uso", `encerrar-sessao exige --nonce, veio ${JSON.stringify(n ?? null)}`);
  const remota = encerradaNaCopiaRemota(repo, ciclo, fase, n);
  if (remota)
    return {
      acao: "encerrada",
      ciclo,
      fase,
      nonce: n,
      sha: remota.sha,
      jaEstava: true,
      copia: { copia: remota.copia, empurrada: false },
      detalhe: `a sessão já estava encerrada: o marcador ${remota.sha.slice(0, 8)} com o nonce ${n} está na cópia remota; nada gravado nem empurrado, e o ramo local não recebeu o marcador (trazer a cópia para cá antes do proximo)`,
    };
  const devido = ciDevido === null ? null : /^([0-9a-f]{40}):([0-9A-Za-z_-]+)(:vermelho)?$/.exec(ciDevido);
  if (ciDevido !== null && !devido) throw new ErroPlano("uso", `encerrar-sessao exige --ci-devido <sha>:<run>[:vermelho], veio ${JSON.stringify(ciDevido)}`);
  const ja = lerMarcas(repo, "HEAD", ciclo).find((m) => m.tipo === "encerrada" && m.fase === fase);
  // VEGA-44 T43: a ação que deixa CI devido tem nonce próprio; sem o `--ci-devido` a dívida sumiria calada.
  if (!ja && !devido && n === nonce(ciclo, `encerrar:${fase}:devido`, 0, git(repo, ["rev-parse", "HEAD"]).trim()))
    throw new ErroPlano("sem-ci-devido", "esta ação encerra com a rodada do CI ainda devida: passe o `argumentos` dela (--ci-devido <sha>:<run>)");
  const trailerDevido = devido ? `\n${TRAILER_CI_DEVIDO}: ${devido[1]} ${devido[2]}${devido[3] ? " vermelho" : ""}` : "";
  // A marca passa pela cerca da posse (VEGA-37 T15); a cópia, no `comCopia`, também.
  const par = ja ? null : gitConducao.exigirPosse({ repo, ciclo });
  // Na marca do ciclo vai o par da dona (hotfix posse-no-fechamento, tropeço 52 do VEGA-41): o
  // fechamento não passa pela ordem da troca, e sem o par a condutora de fechamento não toma a
  // posse — ela ficava com a árvore da última fase, que a limpeza tira depois do arquivamento.
  const posse = fase === "ciclo" && par?.estado === "dona" ? `\nConducao-Lock: ${par.lock_id}\nConducao-Epoca: ${par.epoca}` : "";
  if (!ja)
    // `Conducao-Depois: passar` (VEGA-37 T16): a fase seguinte nasce pela ordem da troca. Marca antiga, sem o
    // trailer, segue lida como antes — a sessão seguinte já criada autoriza a fase.
    git(repo, ["commit", "-q", "--allow-empty", "-m", `Conducao: ${fase} sessao encerrada`, "-m", `Conducao-Encerrada: ${fase}\nConducao-Nonce: ${n}${fase === "ciclo" || isNewMode(repo, ciclo) ? "" : "\nConducao-Depois: passar"}${trailerDevido}${posse}${Object.entries(gitConducao.trailerDoCiclo(repo, ciclo)).map(([k, v]) => `\n${k}: ${v}`).join("")}`]);
  const sha = ja?.sha ?? git(repo, ["rev-parse", "HEAD"]).trim();
  return gitConducao.comCopia(repo, ciclo, { acao: "encerrada", ciclo, fase, nonce: n, sha, jaEstava: !!ja });
}

/**
 * `posse-do-fechamento [--ref <ref>]` (hotfix posse-no-fechamento, tropeço 52 do VEGA-41): o par
 * da posse (`lock_id`, época) que a dona gravou na marca `Conducao-Encerrada: ciclo`. A condutora
 * de fechamento o passa ao verbo de posse do projeto (`passar-posse`), da árvore dela, antes de
 * arquivar a anterior: o fechamento herda a posse pelo mesmo caminho da passagem. Só lê.
 */
export function posseDoFechamento({ repo, ciclo, ref = "HEAD" }) {
  const marca = lerMarcas(repo, ref, ciclo).findLast((m) => m.tipo === "encerrada" && m.fase === "ciclo");
  if (!marca) throw new ErroPlano("sem-marca-do-ciclo", `${ref} não tem a marca Conducao-Encerrada: ciclo de ${ciclo} — a condutora da última fase ainda não fechou o ciclo: espere a marca e rode de novo`);
  const epoca = /^\d+$/.test(marca.epoca ?? "") ? Number(marca.epoca) : null;
  if (!marca.lock || !epoca)
    throw new ErroPlano(
      "marca-sem-posse",
      `a marca ${marca.sha.slice(0, 8)} não traz o par da posse (Conducao-Lock/Conducao-Epoca): o ciclo fechou sem posse, ou antes do hotfix posse-no-fechamento — sem posse no banco a cerca passa; com a árvore dona fora do disco, o lane liberar --dona-morta do projeto a solta, nunca o --forcar`,
    );
  return { acao: "posse-do-fechamento", ciclo, sha: marca.sha, lock_id: marca.lock, epoca };
}

/**
 * O marcador de encerramento com este nonce na cópia remota, lida por
 * `ls-remote` — nunca pela referência local de rastreio, que outra estação
 * não atualizou (VEGA-26 T10, 15-a: o marcador vazio duplicado e o
 * `copia-push-falhou` da volta desktop → servidor). `null` quando a cópia
 * não existe ou não o tem; origin inalcançável lança, antes de gravar nada.
 */
function encerradaNaCopiaRemota(repo, ciclo, fase, n) {
  const ref = gitConducao.copyRemoteRef(repo, ciclo);
  const falhou = (r) =>
    new ErroPlano(
      "copia-remota-inalcancavel",
      `não consegui conferir a cópia remota ${ref}: ${(r.erro || "sem saída").split("\n").slice(-2).join(" | ")} — nenhum marcador gravado; conserte o acesso ao origin e rode encerrar-sessao de novo`,
    );
  const ls = tentarGit(repo, ["ls-remote", "origin", ref], { rede: true });
  if (ls.status !== 0) throw falhou(ls);
  const copia = ls.saida.split("\n").map((l) => l.split("\t")).find(([, nome]) => nome === ref)?.[0] ?? null;
  if (!copia) return null;
  if (tentarGit(repo, ["cat-file", "-e", `${copia}^{commit}`]).status !== 0) {
    // Só o FETCH_HEAD: a referência de rastreio da cópia fica como está.
    const busca = tentarGit(repo, ["fetch", "-q", "--no-tags", "origin", ref], { rede: true });
    if (busca.status !== 0) throw falhou(busca);
  }
  const log = tentarGit(repo, [
    "log",
    "-F",
    `--grep=Conducao-Nonce: ${n}`,
    "--format=%H%x1f%(trailers:key=Conducao-Encerrada,valueonly)%x1f%(trailers:key=Conducao-Nonce,valueonly)%x1e",
    copia,
  ]);
  if (log.status !== 0) throw falhou(log);
  for (const reg of log.saida.split("\x1e")) {
    const [sha, enc, non] = reg.trim().split("\x1f");
    if (sha && enc?.trim() === fase && non?.trim() === n) return { sha, copia };
  }
  return null;
}

/**
 * As marcas que o `limpar` lê: as do HEAD e as do ramo do ciclo (local `ciclo-<id>[-<slug>]` e o
 * espelho dele no origin), sem repetir sha. O Step 10.0 roda da árvore principal depois do squash
 * (ATRM-61, 16/12/2026): o `main` não tem marca nenhuma, e toda tentativa que perdeu para outra
 * aparecia em voo. A recusa segue: tentativa de task sem `conferida` em ramo nenhum continua viva.
 */
export function marcasDoFechamento(repo, ciclo) {
  const r = tentarGit(repo, ["for-each-ref", "--format=%(refname)", "refs/heads/", "refs/remotes/origin/"]);
  const ramos = (r.status === 0 ? r.saida ?? "" : "")
    .split("\n")
    .map((x) => x.trim())
    .filter((x) => {
      const curto = x.replace(/^refs\/heads\//, "").replace(/^refs\/remotes\/origin\//, "");
      return curto !== x && ehRamoDoCiclo(curto, ciclo);
    });
  const vistos = new Set();
  const out = [];
  for (const ref of ["HEAD", ...ramos])
    for (const m of lerMarcas(repo, ref, ciclo)) {
      if (vistos.has(m.sha)) continue;
      vistos.add(m.sha);
      out.push(m);
    }
  return out;
}

/** Ramo do ciclo, com ou sem slug — a mesma regra do `adotar` (VEGA-26 T7). */
const ehRamoDoCiclo = (ramo, ciclo) => ramo === `ciclo-${ciclo}` || ramo.startsWith(`ciclo-${ciclo}-`);

/** A raiz da árvore que contém `de` (a declaração mora nela); sem git, o próprio `de`. */
function raizDaArvore(de) {
  const r = tentarGit(de, ["rev-parse", "--show-toplevel"]);
  return r.status === 0 && r.saida ? r.saida.trim() : de;
}

/**
 * O ramo que a árvore do ciclo tem aberto: `ciclo-<id>[-<slug>]`, ou, no ciclo declarado sem
 * ramo (`semRamo`), o ramo local da condução (`conducao/<id>`) — e aí ciclo-<id> não conta, nem o
 * principal, que fica aberto no clone principal sem ser a árvore de ninguém.
 */
export function ramoAceitoDoCiclo(repo, ciclo, ramo) {
  if (!ramo) return false;
  const modo = adaptador.modoDoCiclo(raizDaArvore(repo), ciclo);
  return modo.semRamo ? ramo === modo.ramo : ehRamoDoCiclo(ramo, ciclo);
}

/**
 * A árvore que tem o ramo do ciclo aberto, por `git worktree list --porcelain`
 * a partir de `de` (VEGA-26 T10). Só git: o núcleo da condução não importa
 * script do projeto (D-VEGA26-15). Nenhuma ⇒ manda adotar; duas ⇒ o git não
 * deixaria (sem `--force`), e é erro, nunca escolha.
 */
export function arvoreDoCiclo(ciclo, de = process.cwd()) {
  const r = tentarGit(de, ["worktree", "list", "--porcelain"]);
  if (r.status !== 0)
    throw new ErroPlano("arvore-ilegivel", `não consegui listar as árvores a partir de ${de}: ${(r.erro || "sem saída").split("\n")[0]} — passe --repo <árvore do ciclo>`);
  const blocos = [];
  for (const linha of r.saida.split("\n")) {
    if (linha.startsWith("worktree ")) blocos.push({ arvore: linha.slice("worktree ".length), ramo: null, morta: false });
    else if (blocos.length && linha.startsWith("branch refs/heads/")) blocos.at(-1).ramo = linha.slice("branch refs/heads/".length);
    // `prunable`: a pasta sumiu e o registro ficou; não é árvore de pé.
    else if (blocos.length && linha.startsWith("prunable")) blocos.at(-1).morta = true;
  }
  const modo = adaptador.modoDoCiclo(raizDaArvore(de), ciclo);
  const achadas = blocos.filter((b) => b.ramo && !b.morta && ramoAceitoDoCiclo(de, ciclo, b.ramo));
  if (!achadas.length)
    throw new ErroPlano(
      "arvore-do-ciclo-ausente",
      modo.semRamo
        ? `nenhuma árvore tem o ramo local ${modo.ramo} aberto, e ${ciclo} é conduzido sem ramo de ciclo, nele (sobe ao ${modo.principal}) — abra a árvore da condutora nele (git switch ${modo.ramo}; sem ele, git switch --no-track -c ${modo.ramo} origin/${modo.principal}) ou passe --repo <árvore>`
        : `nenhuma árvore tem o ramo ciclo-${ciclo} aberto — adote a árvore da sessão para o ciclo pelo verbo do projeto (arvore.mjs adotar --ciclo ${ciclo}) ou passe --repo <árvore>`,
    );
  if (achadas.length > 1)
    throw new ErroPlano(
      "arvore-do-ciclo-ambigua",
      `${achadas.length} árvores com ramo do ciclo ${ciclo} aberto (${achadas.map((a) => `${a.ramo} em ${a.arvore}`).join("; ")}) — passe --repo <árvore>`,
    );
  return path.resolve(achadas[0].arvore);
}

/** Verbos que leem a árvore do ciclo: sem `--repo`, ela é achada pelo ramo. */
const VERBOS_DA_ARVORE = new Set(["proximo", "conferir", "retomar", "andar"]);

// ── verbos ───────────────────────────────────────────────────────────────────

const CICLO_TASK_RE = (ciclo) =>
  new RegExp(`^${ciclo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-(F\\d{1,2})[/.](T\\d{1,3}) — `);

/** Antes da primeira autorização: a fase sugerida é a primeira com task sem commit dela (sugestão, nunca prova). */
function faseSugerida(repo, ciclo, plano) {
  const re = CICLO_TASK_RE(ciclo);
  const comCommit = new Set();
  for (const s of git(repo, ["log", "--format=%s", "HEAD"]).split("\n")) {
    const m = re.exec(s);
    if (m) comCommit.add(m[2]);
  }
  return plano.fases.find((f) => f.tasks.some((t) => !comCommit.has(t)))?.id ?? null;
}

function erroComoPergunta(ciclo, head, e) {
  return pergunta.perguntar({
    acao: "perguntar",
    nonce: nonce(ciclo, "plano", 0, head),
    ciclo,
    head,
    motivo: e.codigo,
    detalhe: e.message,
  });
}

/** Epoch em segundos de um instante ISO ou de um número (já em segundos); null se ilegível. */
function epoch(v) {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  const ms = typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

/**
 * A unidade de usuário da ponte, da declaração (`sessao.ponte.unidade`, v5):
 * o núcleo não nomeia host nem ponte (T30, D-VEGA29-15). Declaração ilegível
 * ou sem o campo ⇒ `null`.
 */
function unidadeDaPonte(repo) {
  try {
    return adaptador.lerAdaptador(repo).sessao.ponte?.unidade ?? null;
  } catch {
    return null;
  }
}

/**
 * Hora (epoch s) em que a ponte entrou em `active` pela última vez — o
 * `ActiveEnterTimestamp` da unidade de usuário. `null` quando não se lê
 * (sem systemd de usuário, unidade ausente ou não declarada, nunca ativa).
 */
export function ponteAtivaDesde(unidade) {
  if (!unidade) return null;
  try {
    const v = execFileSync("systemctl", ["--user", "show", unidade, "-p", "ActiveEnterTimestamp", "--value", "--timestamp=unix"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 10_000,
    }).trim();
    const m = /^@(\d+)$/.exec(v);
    return m && Number(m[1]) > 0 ? Number(m[1]) : null;
  } catch {
    return null;
  }
}

/**
 * O registro do `reiniciar-ponte.sh` só cobre queda se a ponte de fato
 * (re)subiu depois dele: o verbo pede o restart com `--no-block` e grava o
 * registro ANTES (a sessão que chamou morre com o restart), então o arquivo
 * pode existir sem reinício nenhum. Confirmado = `ativaDesde` (epoch s, o
 * `ActiveEnterTimestamp`) ≥ `quando`. Registro velho confirmado por uma subida
 * posterior não estende a cobertura: o `proximo` só cobre tentativa ABERTA
 * antes de `quando` (`cobertaPorReinicio`).
 */
export function reinicioConfirmado(reinicio, ativaDesde) {
  if (!reinicio || typeof reinicio !== "object") return { valido: false, motivo: "sem-registro" };
  const quando = epoch(reinicio.quando);
  if (quando === null) return { valido: false, motivo: "registro-sem-hora" };
  if (ativaDesde === null || ativaDesde === undefined) return { valido: false, motivo: "ponte-sem-hora-de-subida", quando: reinicio.quando };
  const subida = new Date(ativaDesde * 1000).toISOString();
  if (ativaDesde < quando) return { valido: false, motivo: "ponte-nao-subiu-depois-do-registro", quando: reinicio.quando, ativaDesde: subida };
  return { valido: true, quando: reinicio.quando, ativaDesde: subida };
}

/** Lê o arquivo do `--reinicio` e o confirma pela ponte; devolve `{ reinicio, confirmacao }`. */
function carregarReinicio(arquivo, ativaDesdeFlag, repo) {
  if (!arquivo || !existsSync(arquivo)) return { reinicio: null, confirmacao: null };
  let reg;
  try {
    reg = JSON.parse(readFileSync(arquivo, "utf8"));
  } catch {
    return { reinicio: null, confirmacao: { valido: false, motivo: "registro-ilegivel" } };
  }
  const ativaDesde = ativaDesdeFlag !== undefined ? epoch(ativaDesdeFlag) : ponteAtivaDesde(unidadeDaPonte(repo));
  const confirmacao = reinicioConfirmado(reg, ativaDesde);
  return { reinicio: confirmacao.valido ? reg : null, confirmacao };
}

/**
 * Problemas de forma da entrada da maestra (T17, 20-a): lista vazia = entrada
 * legível. Confere o que o `proximo` lê (SKILL §2 passo 1) — campo de cima
 * desconhecido (typo como `filha`), lista que não é lista, campo de filha ou
 * de aprovação com tipo errado, `ci` que não é objeto, `tetoPonte` não
 * inteiro, `agora` ilegível. Campo a mais dentro de uma filha
 * passa: a sessão traz o que a API der.
 */
export function problemasDaEntrada(entrada, { newMode = false } = {}) {
  const objeto = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  if (!objeto(entrada)) return [`a entrada é ${Array.isArray(entrada) ? "lista" : typeof entrada}, esperado objeto`];
  const out = [];
  const tipo = (onde, v, ok, esperado) => {
    if (v !== undefined && v !== null && !ok(v)) out.push(`${onde}: ${JSON.stringify(v)?.slice(0, 60)}, esperado ${esperado}`);
  };
  const texto = (v) => typeof v === "string";
  const inteiro = (v) => Number.isInteger(v) && v >= 0;
  for (const k of Object.keys(entrada)) if (!CAMPOS_DA_ENTRADA.includes(k)) out.push(`campo desconhecido: ${k}`);
  const lista = (nome, item) => {
    const v = entrada[nome];
    if (v === undefined || v === null) return;
    // Objeto vazio é a lista vazia escrita à mão (`"aprovacoes": {}`, 8 paradas `entrada-invalida`
    // medidas em 20/11/2026): nada a decidir de diferente, então não para. Objeto com chave segue recusado.
    if (objeto(v) && !Object.keys(v).length) return;
    if (!Array.isArray(v)) return out.push(`${nome}: esperado lista`);
    v.forEach((x, i) => (objeto(x) ? item(x, `${nome}[${i}]`) : out.push(`${nome}[${i}]: esperado objeto`)));
  };
  lista("filhas", (f, onde) => {
    for (const k of ["sessao", "task", "nonce", "estado", "statusBucket", "aviso", "fase"]) tipo(`${onde}.${k}`, f[k], texto, "texto");
    // Último estado na fila de builds (HN-29 T52): `vez: 1` não pode passar como "não espera" calado.
    tipo(`${onde}.vez`, f.vez, texto, "texto");
    // Quando a maestra mandou a mensagem do `cutucar` à filha caída (T18).
    tipo(`${onde}.cutucadaEm`, f.cutucadaEm, (v) => epoch(v) !== null, "instante ISO ou epoch em segundos");
    // Quando quem conduz viu a queda em curso pela primeira vez (T40): `cutucadaEm` anterior não conta.
    tipo(`${onde}.caidaEm`, f.caidaEm, (v) => epoch(v) !== null, "instante ISO ou epoch em segundos");
    // `caidaEm` no futuro (relógio, ms no lugar de s) faria todo `cutucadaEm` contar como de queda velha: `cutucar` sem fim.
    if (f.caidaEm != null && epoch(f.caidaEm) !== null && epoch(f.caidaEm) > (epoch(entrada.agora) ?? Date.now() / 1000) + 60)
      out.push(`${onde}.caidaEm: ${JSON.stringify(f.caidaEm)}, depois de agora`);
    // Último andamento visto na operária (commit novo no ramo ou na árvore dela): o prazo vencido com
    // andamento dentro da janela de um prazo estende a espera em vez de perguntar.
    tipo(`${onde}.andamentoEm`, f.andamentoEm, (v) => epoch(v) !== null, "instante ISO ou epoch em segundos");
    tipo(`${onde}.tentativa`, f.tentativa, inteiro, "inteiro >= 0");
    tipo(`${onde}.arquivamentos`, f.arquivamentos, (a) => Array.isArray(a) && a.every(texto), "lista de textos");
  });
  lista("aprovacoes", (a, onde) => {
    for (const k of ["task", "nonce"]) tipo(`${onde}.${k}`, a[k], texto, "texto");
  });
  // A pergunta que a condutora já levou ao operador (hotfix conducao-pergunta-aberta-nao-trava): sem
  // `task` ou `motivo` ela não congela nada, e um instante ilegível desligaria a pausa do prazo calado.
  lista("perguntasAbertas", (p, onde) => {
    // Todo campo, menos `respondidaEm`, é exigido: um motivo digitado errado nunca casaria, e a trava voltaria calada.
    // No modo novo, a pergunta de publicação (CI vermelho) é da condução, não de uma task.
    const daPublicacao = newMode && typeof p.motivo === "string" && scopeOf(p.motivo) === "publication";
    for (const k of daPublicacao ? ["motivo", "abertaEm"] : ["task", "tentativa", "motivo", "abertaEm"]) if (p[k] === undefined || p[k] === null) out.push(`${onde}.${k}: ausente`);
    tipo(`${onde}.task`, p.task, (v) => typeof v === "string" && /^T\d{1,3}$/.test(v), "T<k>");
    if (newMode) tipo(`${onde}.motivo`, p.motivo, (m) => motivoDeForma(m) && scopeOf(m) !== "all", "texto: motivo de alcance task, cited ou publication (stop-scope.mjs)");
    else tipo(`${onde}.motivo`, p.motivo, (m) => motivoDeForma(m) && !PERGUNTAS_QUE_NAO_SEGUEM.includes(m), `texto: todo motivo de pergunta da task, fora ${PERGUNTAS_QUE_NAO_SEGUEM.join(" | ")}`);
    // A `task-sensivel` da estação condutora sai com tentativa 0.
    tipo(`${onde}.tentativa`, p.tentativa, inteiro, "inteiro >= 0");
    for (const k of ["abertaEm", "respondidaEm"]) tipo(`${onde}.${k}`, p[k], (v) => epoch(v) !== null, "instante ISO ou epoch em segundos");
    if (p.respondidaEm != null && epoch(p.respondidaEm) !== null && epoch(p.abertaEm) !== null && epoch(p.respondidaEm) < epoch(p.abertaEm))
      out.push(`${onde}.respondidaEm: antes de abertaEm`);
  });
  tipo("ci", entrada.ci, objeto, "objeto");
  if (objeto(entrada.ci)) {
    tipo("ci.sha", entrada.ci.sha, texto, "texto");
    // Veredito fora de `verde|vermelho` (`em-curso`) é CI sem veredito: `ci-pendente`, não forma errada.
    tipo("ci.veredito", entrada.ci.veredito, texto, "texto");
  }
  tipo("ciDevido", entrada.ciDevido, objeto, "objeto");
  if (objeto(entrada.ciDevido)) {
    tipo("ciDevido.sha", entrada.ciDevido.sha, texto, "texto");
    tipo("ciDevido.veredito", entrada.ciDevido.veredito, texto, "texto");
  }
  tipo("proposta", entrada.proposta, objeto, "objeto");
  if (objeto(entrada.proposta)) tipo("proposta.state", entrada.proposta.state, texto, "texto");
  // A condutora já chamou `subscribe_pr_activity` na proposta (T9): `"sim"` não pode passar como não inscrita calado.
  tipo("inscrita", entrada.inscrita, (v) => typeof v === "boolean", "true ou false");
  tipo("tetoPonte", entrada.tetoPonte, inteiro, "inteiro >= 0");
  tipo("agora", entrada.agora, (v) => epoch(v) !== null, "instante ISO ou epoch em segundos");
  tipo("sessaoMaestra", entrada.sessaoMaestra, texto, "texto");
  // Três níveis (hotfix vega-conducao-niveis): a maestra é a mãe desta condutora; a linhagem é a do get_session.
  tipo("maestra", entrada.maestra, texto, "texto");
  tipo("linhagem", entrada.linhagem, (v) => niveis.linhagemValida(v) !== null, "objeto { depth, limit } de inteiros");
  // A ordem da troca (VEGA-37 T16): a anterior lê a herdeira que criou (`get_session`), e a herdeira, a anterior.
  for (const lado of ["herdeira", "anterior"]) {
    tipo(lado, entrada[lado], objeto, "objeto");
    if (!objeto(entrada[lado])) continue;
    // `arquivamentos` (só a anterior): os `nonceArquivar` do `arquivar-anterior` já executados (D19a).
    // `statusBucket` (do `get_session`) e `nonce` (da ação de criar) passam calados: 2 paradas
    // `entrada-invalida` em 20/11/2026 eram só eles. Outro campo segue parando — um erro de digitação
    // (`arquivamento`, `criadaEM`) sumiria com o teto do arquivar ou o prazo da herdeira.
    const campos = [...(lado === "anterior" ? ["sessao", "estado", "criadaEm", "arquivamentos"] : ["sessao", "estado", "criadaEm"]), "statusBucket", "nonce"];
    for (const k of Object.keys(entrada[lado])) if (!campos.includes(k)) out.push(`${lado}: campo desconhecido: ${k}`);
    for (const k of ["sessao", "estado"]) tipo(`${lado}.${k}`, entrada[lado][k], texto, "texto");
    tipo(`${lado}.arquivamentos`, entrada[lado].arquivamentos, (a) => Array.isArray(a) && a.every(texto), "lista de textos");
    tipo(`${lado}.criadaEm`, entrada[lado].criadaEm, (v) => epoch(v) !== null, "instante ISO ou epoch em segundos");
  }
  return out;
}

/**
 * Motivo da recusa do `--nivel` (VEGA-37 T8): o papel maestra foi aposentado.
 * A condutora que fecha a fase cria a seguinte, e a decisão do operador chega
 * pela própria condutora, sem sessão intermediária (AC-VEGA37-1).
 */
export const MOTIVO_SEM_NIVEL =
  "proximo não tem mais nível: o papel maestra foi aposentado (VEGA-37) — a condutora que fecha a fase cria a seguinte pelo `criar` do encerrar-sessao; rode o proximo sem --nivel";

/** Campos de cima que o `proximo` lê da entrada (SKILL §2 passo 1). */
const CAMPOS_DA_ENTRADA = Object.freeze(["filhas", "aprovacoes", "ci", "ciDevido", "proposta", "inscrita", "tetoPonte", "agora", "sessaoMaestra", "herdeira", "anterior", "maestra", "linhagem", "perguntasAbertas"]);

/**
 * A entrada com `vez: "esperando"` nas filhas cuja sessão o adaptador diz ter
 * build esperando a vez (HN-29 T52, `esperandoAVez()` do código do adaptador):
 * é o sinal que a regra da vaga lê (T25). `vez` que a entrada traga vence
 * (`null` conta como ausente, como em `problemasDaEntrada`); sem
 * a função, ou sem ninguém esperando, a entrada volta como está. A função que
 * falha não marca ninguém — todas contam como vivas, o lado seguro — e o
 * motivo sai numa linha de stderr.
 */
export function comVezDoAdaptador(repo, entrada) {
  if (!Array.isArray(entrada.filhas)) return entrada;
  let esperando;
  try {
    esperando = adaptador.esperandoAVezDoProjeto(repo);
  } catch (e) {
    if (!(e instanceof adaptador.ErroAdaptador) || e.codigo !== "vez-ilegivel") throw e;
    process.stderr.write(`conducao: vez não lida pelo adaptador (${e.message}) — nenhuma filha marcada, todas contam como vivas\n`);
    return entrada;
  }
  if (!esperando?.length) return entrada;
  const lista = new Set(esperando);
  let marcadas = 0;
  const filhas = entrada.filhas.map((f) => {
    if (f === null || typeof f !== "object" || f.vez != null || !lista.has(f.sessao)) return f;
    marcadas++;
    return { ...f, vez: "esperando" };
  });
  if (!marcadas) return entrada;
  process.stderr.write(`conducao: ${marcadas} filha(s) esperando a vez de build, lido pelo adaptador\n`);
  return { ...entrada, filhas };
}

/**
 * A entrada com as sessões que a condução abriu fora do host padrão (VEGA-43 T58): o `list_sessions` não as
 * enxerga. Cada uma entra em `filhas` com o nonce do log, o aviso da referência de aviso e o estado que o
 * adaptador lê sem esperar (`statusBucket: BLOCKED`; `leitura` = `morto` ou `ilegivel`); a encerrada no log
 * entra como arquivada. Sem a lista `filhas` declarada, a entrada volta como está.
 */
export function comSessoesDeFora(repo, ciclo, entrada, { registro, hosts = REGISTRO_DE_HOSTS }) {
  if (!declaraFilhas(entrada)) return entrada;
  const deFora = registro.sessoesDeFora();
  if (!deFora.length) return entrada;
  const lidos = avisosDasOperarias(repo, ciclo);
  if (lidos.erro) process.stderr.write(`conducao: aviso das sessões de outro host não lido (${lidos.erro})\n`);
  const filhas = Array.isArray(entrada.filhas) ? [...entrada.filhas] : [];
  // A pergunta já respondida pelo `responder-filha` não se relê (T49): casa pelo commit do aviso; o aviso novo é outro commit.
  const respondidos = registro.avisosRespondidos?.() ?? [];
  for (const s of deFora) {
    const i = filhas.findIndex((f) => f?.sessao && idDaSessao(f.sessao) === s.sessao);
    const doOrigin = lidos.avisos.find((a) => a.task === s.task && a.tentativa === s.tentativa);
    const jaRespondido = respondidos.filter((r) => r.task === s.task && r.tentativa === s.tentativa);
    const respondida = doOrigin?.linha
      ? jaRespondido.some((r) => r.sha === doOrigin.sha)
      : jaRespondido.some((r) => r.textoSha256 === hashDoAviso(filhas[i]?.aviso));
    if (respondida && i >= 0) {
      const { aviso: _respondido, ...resto } = filhas[i];
      filhas[i] = resto;
    }
    const aviso = respondida ? undefined : (doOrigin?.linha ?? filhas[i]?.aviso);
    const campos = { sessao: s.sessao, task: s.task, tentativa: s.tentativa, nonce: s.nonce, host: s.host, estado: s.encerrada ? "ARCHIVED" : "RUNNING", ...(aviso ? { aviso } : {}) };
    // O `archived` que quem conduz declarou fica: é a saída quando o host já não tem o que encerrar.
    if (i >= 0 && estadoDaFilha(filhas[i].estado) === "ARCHIVED") campos.estado = "ARCHIVED";
    let leitura = s.encerrada === "morta" ? "morto" : null;
    if (campos.estado !== "ARCHIVED" && !aviso) {
      try {
        const r = exigirAdaptador(hosts[s.host]).acompanhar({ id: s.sessao, semEspera: true });
        leitura = r.leitura;
        // O aviso que o host acabou de levar ao origin, depois da leitura dos avisos acima. O já respondido, com a rodada
        // terminada de novo, é fim sem aviso.
        if (r.aviso && jaRespondido.some((x) => x.sha === r.aviso.sha)) leitura = "ilegivel";
        else if (r.aviso) campos.aviso = r.aviso.linha;
        if (r.motivo) process.stderr.write(`conducao: sessão ${s.sessao} no host ${s.host}: ${String(r.motivo).split("\n")[0]}\n`);
      } catch (e) {
        process.stderr.write(`conducao: estado da sessão ${s.sessao} no host ${s.host} não lido (${String(e.message).split("\n")[0]})\n`);
      }
      if (!["vivo", "esperando", "morto"].includes(leitura)) leitura = "ilegivel";
    }
    if (leitura === "esperando") campos.statusBucket = "BLOCKED";
    if (leitura === "morto" || leitura === "ilegivel") campos.leitura = leitura;
    filhas[i < 0 ? filhas.length : i] = { ...(i < 0 ? {} : filhas[i]), ...campos };
  }
  return { ...entrada, filhas };
}

/**
 * A leitura do clique para o `esperar-filha` (VEGA-38 T18): a sessão aberta fora do host da lista diz
 * ao adaptador dela se está esperando. A do host da lista o script não lê (quem a lê é `get_session`, da
 * condutora), e leitura que falha nunca acorda a espera.
 */
export function leitorDeClique({ ciclo, decl, task, registro = registroDoLog({ ciclo, decl }), hosts = REGISTRO_DE_HOSTS }) {
  return (tentativa) => {
    const s = registro.sessoesDeFora().findLast((x) => x.task === task && x.tentativa === tentativa && !x.encerrada);
    if (!s) return false;
    try {
      return exigirAdaptador(hosts[s.host]).acompanhar({ id: s.sessao, semEspera: true }).leitura === "esperando";
    } catch {
      return false;
    }
  };
}

/** O hash da linha do aviso, a forma dele no log (valor de atributo é token, sem espaço). */
function hashDoAviso(linha) {
  return typeof linha === "string" ? createHash("sha256").update(linha.trim()).digest("hex") : null;
}

/**
 * Responde à pergunta de uma operária aberta fora do host da lista (D-VEGA43-49): o `send_message` não a
 * alcança, então a resposta sai pelo `avisar` do adaptador que a abertura gravou. Só depois de enviada a
 * linha do aviso vai ao log como respondida; envio que falha não grava nada.
 */
export function responderAFilha({ repo, ciclo, task, tentativa, texto, registro, hosts = REGISTRO_DE_HOSTS }) {
  if (typeof texto !== "string" || !texto.trim() || !Number.isInteger(tentativa)) throw new ErroPlano("uso", "responder-filha exige T<k> --tentativa <n> --texto <resposta do operador>");
  const s = registro.sessoesDeFora().findLast((x) => x.task === task && x.tentativa === tentativa && !x.encerrada);
  if (!s) throw new ErroPlano("sessao-de-fora-desconhecida", `o log não tem sessão de outro host de pé para ${task} tentativa ${tentativa}: sessão do host padrão se responde por send_message`);
  const lidos = avisosDasOperarias(repo, ciclo);
  const aviso = lidos.avisos.find((a) => a.task === task && a.tentativa === tentativa);
  if (!aviso?.linha?.startsWith(`${task}-FALHA pergunta `))
    throw new ErroPlano("sem-pergunta-aberta", `${task} tentativa ${tentativa} não tem pergunta no aviso do origin${lidos.erro ? ` (${lidos.erro})` : ""}`);
  try {
    if (!Object.hasOwn(hosts, s.host) || !hosts[s.host]) throw new Error("o host não tem adaptador no registro de hosts");
    exigirAdaptador(hosts[s.host]).avisar({ acao: "pergunta-da-filha", nonce: s.nonce, id: s.sessao, mensagem: texto });
  } catch (e) {
    throw new ErroPlano("resposta-nao-enviada", `a resposta não saiu pelo host ${s.host}, e nada foi gravado: ${String(e?.message ?? e).split("\n")[0]}`);
  }
  registro.gravarRespondida({ task, tentativa, sessao: s.sessao, sha: aviso.sha, textoSha256: hashDoAviso(aviso.linha) });
  return { acao: "filha-respondida", ciclo, task, tentativa, sessao: s.sessao, host: s.host, sha: aviso.sha };
}

/**
 * O sim próprio provado noutro app (D-VEGA43-16): o item de `aprovacoes` da task cita a `pergunta`, e o
 * registro diz que ela é a `task-sensivel` deste ciclo, de um item que nomeia a task, respondida por
 * origem humana com uma opção que começa por "sim". Qualquer outra coisa não prova.
 */
export function simProvadoDaTask({ ciclo, task, aprovacoes, perguntas }) {
  return (Array.isArray(aprovacoes) ? aprovacoes : []).some((a) => {
    if (a?.task !== task || !/^p-[0-9a-f]{16}$/.test(a.pergunta ?? "")) return false;
    try {
      const r = perguntas?.perguntaDoAutorizar(a.pergunta);
      const ab = r?.abertura;
      if (!ORIGENS_HUMANAS.includes(r?.origem) || ab?.pergunta_id !== a.pergunta || ab.ciclo !== ciclo || !String(ab.ponteiro).startsWith("conducao:task-sensivel:")) return false;
      const [item, ...outros] = ab.itens ?? [];
      const [escolha, ...mais] = r.escolhas ?? [];
      if (!item || outros.length || !escolha || mais.length || !new RegExp(`\\b${task}\\b`).test(JSON.stringify(item))) return false;
      const opcao = (item.opcoes ?? []).find((o) => String(o?.letra).toLowerCase() === String(escolha.letra).toLowerCase());
      return /^\s*sim\b/i.test(opcao?.texto ?? "");
    } catch (e) {
      process.stderr.write(`conducao: o sim da ${task} não se leu (${String(e?.message ?? e).split("\n")[0]}) — não conta\n`);
      return false;
    }
  });
}

/**
 * A entrada com o teto da ponte medido pelo adaptador (HN-29 T24): sem
 * `tetoPonte` na entrada e com a declaração `capacidade: "codigo"`, o teto é
 * filhas vivas (a mesma conta de `vagasDoTeto`) + `filhasNovas` do
 * `capacidade()` do adaptador, que recebe em `liveChildren` as sessões das
 * filhas vivas (nem arquivada, nem caída, nem morta): a parada quase não usa
 * CPU, e sem isso cada chamada reabriria as mesmas vagas. `tetoPonte` na entrada vence; medição `null`
 * (ou declaração sem o campo) deixa a entrada como está, e vale o teto padrão.
 */
export function comTetoDoAdaptador(repo, entrada) {
  if (Number.isInteger(entrada.tetoPonte)) return entrada;
  const filhas = Array.isArray(entrada.filhas) ? entrada.filhas : [];
  const gone = (f) => estadoDaFilha(f.estado) === "ARCHIVED" || f.leitura === "morto" || (f.statusBucket !== undefined && estadoDaFilha(f.statusBucket) === "FAILED");
  const liveChildren = filhas.filter((f) => f && !gone(f)).map((f) => f.sessao ?? null);
  const cap = adaptador.capacidadeDoProjeto(repo, { liveChildren });
  if (!cap) return entrada;
  const { vivas } = vagasDoTeto({ filhas, tetoPonte: 0, tetoPadrao: 0, largura: 0, vooAtivo: [] });
  const tetoPonte = vivas + cap.filhasNovas;
  process.stderr.write(`conducao: tetoPonte ${tetoPonte} = ${vivas} viva(s) + ${cap.filhasNovas} nova(s), medido pelo adaptador${cap.texto ? ` (${cap.texto})` : ""}\n`);
  return { ...entrada, tetoPonte };
}

/**
 * A capacidade só se exige para abrir trabalho (VEGA-38 T26). Ilegível, a decisão sai com o teto nas
 * vivas: trazer, juntar e arquivar seguem. Só quando abrir é o que resta ela recusa; com filha em
 * voo, a espera segue com o aviso. `decidirCom` recebe a entrada com o teto.
 */
export function decidirComCapacidade(repo, entrada, decidirCom) {
  let medida;
  try {
    medida = comTetoDoAdaptador(repo, entrada);
  } catch (e) {
    if (!(e instanceof adaptador.ErroAdaptador) || e.codigo !== "capacidade-ilegivel") throw e;
    const { vivas } = vagasDoTeto({ filhas: Array.isArray(entrada.filhas) ? entrada.filhas : [], tetoPonte: 0, tetoPadrao: 0, largura: 0, vooAtivo: [] });
    const semVaga = decidirCom({ ...entrada, tetoPonte: vivas });
    if (semVaga.acao !== "esperar" || decidirCom({ ...entrada, tetoPonte: Number.MAX_SAFE_INTEGER }).acao !== "abrir") return semVaga;
    if (semVaga.motivo === "sem-vaga") throw e;
    return { ...semVaga, avisoOperador: [...(semVaga.avisoOperador ?? []), `${e.message}: nada abre até a leitura voltar`] };
  }
  return decidirCom(medida);
}

/**
 * `reinicio` é o registro que `reiniciar-ponte.sh` grava em todo reinício da
 * ponte (`ponte-reinicio.json`; vale o `quando`), já confirmado pela CLI
 * (`reinicioConfirmado`); a maestra o passa com `--reinicio <arquivo>`.
 * `entrada.agora` fixa o relógio da vigia (testes, replay); sem ele vale o
 * relógio da máquina.
 */
export function proximo({ repo, ciclo, entrada = {}, entradaErro = null, reinicio = null, nivel = null, historico = undefined, modelo = null, consertos = null, origemDaEntrada = "agente", decisoes = null, registroDeHosts = REGISTRO_DE_HOSTS, fase: requestedPhase = null }) {
  if (nivel !== null) throw new ErroPlano("uso", MOTIVO_SEM_NIVEL);
  voltasEmTodoProximo(repo, ciclo);
  let head = git(repo, ["rev-parse", "HEAD"]).trim();
  // Modo novo (VEGA-38 T21): a decisão é de uma fase só, e antes dela a linha recebe o que as outras já juntaram.
  const newMode = isNewMode(repo, ciclo);
  const phase = newMode ? requestedPhase ?? linePhase(repo, ciclo) : null;
  if (newMode) {
    if (!phase) throw new ErroPlano("uso", "no modo novo o proximo decide uma fase: passe --fase F<n>");
    const conflict = enterLine(repo, ciclo, phase);
    if (conflict) return conflict;
    head = git(repo, ["rev-parse", "HEAD"]).trim();
  }
  // `consertos` é a conta da fase (objeto) ou quem a lê (função, a do `main`): só se lê depois do HEAD, e uma vez.
  let contaLida;
  const contaDaFase = () => (typeof consertos === "function" ? (contaLida === undefined ? (contaLida = consertos()) : contaLida) : consertos);
  // Fronteira (T17, 20-a): entrada que não se lê, ou de forma errada, vira
  // pergunta; nunca decisão calada (filhas não-lista lidas como nenhuma filha).
  const problemas = entradaErro ? [entradaErro] : problemasDaEntrada(entrada, { newMode });
  if (problemas.length) {
    // D-VEGA42-2: entrada que a saída de um agente errou se refaz dentro do teto de conserto da fase (a mesma conta da T8);
    // a que vem de pessoa, ou passado o teto, pergunta como antes.
    const c = origemDaEntrada === "agente" ? consertoDeProtocolo({ especie: "entrada-invalida", contas: contaDaFase() }) : { conserta: false };
    if (c.conserta)
      return {
        acao: "esperar",
        nonce: nonce(ciclo, "entrada", c.n, head),
        ciclo,
        head,
        motivo: "refazer-entrada",
        problemas,
        conserto: { especie: c.especie, n: c.n, teto: c.teto },
        detalhe: `a entrada do proximo não se lê: ${problemas.join("; ")} — refazer a entrada (SKILL §2 passo 1) e rodar o proximo de novo; conserto ${c.n} de ${c.teto} (a entrada vale como saída de agente; pessoa que digita passa --origem-da-entrada pessoa)`,
      };
  }
  if (problemas.length)
    return pergunta.perguntar({
      acao: "perguntar",
      nonce: nonce(ciclo, "entrada", 0, head),
      ciclo,
      head,
      motivo: "entrada-invalida",
      problemas,
      detalhe: `a entrada do proximo não se lê: ${problemas.join("; ")} — nada foi decidido; refazer a entrada (SKILL §2 passo 1)`,
    });
  const marcas = lerMarcas(repo, "HEAD", ciclo);
  let autorizacoes = marcas.filter((m) => m.tipo === "autorizada");
  // Modo novo (VEGA-38 T59): o sim do ciclo dado a outra fase vale antes de a linha dela juntar.
  if (newMode && !autorizacoes.some((a) => a.ciclo)) autorizacoes = [...simDoCicloDasOutrasLinhas(repo, ciclo, phase), ...autorizacoes];
  let noHead;
  try {
    noHead = lerPlanoNoCommit(repo, "HEAD", ciclo);
  } catch (e) {
    if (e instanceof ErroPlano) return erroComoPergunta(ciclo, head, e);
    throw e;
  }
  const encerradas = new Set(marcas.filter((m) => m.tipo === "encerrada").map((m) => m.fase));
  // No modo novo a autorização e o plano congelado são os da fase; sem a dela, o sim do ciclo é a base.
  const ofPhase = newMode ? autorizacoes.filter((a) => a.fase === phase) : autorizacoes;
  const ultima = ofPhase.at(-1) ?? (newMode ? autorizacoes.findLast((a) => a.ciclo) : undefined);
  if (!ultima) {
    // Ciclo tocado à mão até o meio de uma fase (hotfix vega-adota-ciclo-manual): a pergunta é a da
    // adoção. O sim da fase sugerida deixaria fora da condução só as fases anteriores, e o laço
    // abriria de novo as tasks já feitas desta. Na fronteira de fase, o caminho antigo cobre.
    const adocao = newMode ? null : gitConducao.adocaoPendente({ repo, ciclo, plano: noHead.plano, marcas });
    if (adocao?.meioDaFase)
      return pergunta.perguntar({
        acao: "perguntar",
        nonce: nonce(ciclo, "adotar-ciclo", 0, head),
        ciclo,
        head,
        ...adocao,
        motivo: "adotar-ciclo",
      });
    const fase = phase ?? faseSugerida(repo, ciclo, noHead.plano);
    // Modo novo (VEGA-38 T71): o sim vale para o ciclo, e só uma fase o pede.
    const holder = newMode ? claimCycleYes({ repo, ciclo, phase, phases: noHead.plano.fases.map((f) => f.id) }) : null;
    if (holder && holder !== phase)
      return {
        acao: "esperar",
        nonce: nonce(ciclo, "sim-do-ciclo", 0, head),
        ciclo,
        head,
        motivo: "sim-do-ciclo-pendente",
        fase: phase,
        pedidoPor: holder,
        detalhe: `a ${holder} já pediu o sim do ciclo ao operador, e a resposta vale para todas as fases: esperar SIM DO CICLO da maestra, sem abrir outra pergunta`,
      };
    return pergunta.perguntar({
      acao: "perguntar",
      nonce: nonce(ciclo, fase ?? "ciclo", 0, head),
      ciclo,
      head,
      plano: null,
      motivo: "autorizar-ciclo",
      fase,
      sugestao: true,
      planoNovo: noHead.blob,
      planoAnterior: null,
      mudaramDeClasse: [],
      ...namesQuestionFields(namesNotShown(noHead.plano)),
      ci: entrada.ci ?? null,
    });
  }
  let congelado;
  try {
    congelado = lerPlanoCongelado(repo, ciclo, ultima);
  } catch (e) {
    if (e instanceof ErroPlano) return erroComoPergunta(ciclo, head, e);
    throw e;
  }
  if (newMode) {
    // A dependência que a junção marcou conta como declarada, e a task recusada duas vezes pelo mesmo
    // motivo fica presa até a resposta do operador (VEGA-38 T22).
    congelado = { ...congelado, plano: withMarkedDependencies(congelado.plano, marcas) };
    noHead = { ...noHead, plano: withMarkedDependencies(noHead.plano, marcas) };
    const open = entrada.perguntasAbertas ?? [];
    const repeated = heldByRepeatedRefusal(marcas)
      .filter((h) => congelado.plano.porId.get(h.task)?.fase === phase && !open.some((p) => p.task === h.task && p.motivo === h.motivo && p.respondidaEm == null))
      .map((h) => ({ ...h, abertaEm: new Date().toISOString() }));
    if (repeated.length) entrada = { ...entrada, perguntasAbertas: [...open, ...repeated] };
  }
  const diffPlano =
    noHead.blob !== congelado.blob ? git(repo, ["diff", congelado.blob, noHead.blob]) : null;
  // Commits que mexeram no canonico desde a autorização (F4.17), pela linha do
  // ciclo (`--first-parent`): merge entra só quando muda o canonico em relação
  // ao primeiro pai, e aí o subject dele nunca é de ruling e a herança cai na
  // pergunta. Merge de origin/main que não muda o canonico do ciclo fica de
  // fora (C24 do VEGA-28: o `--full-history` o listava porque o main tem outra
  // versão do canonico). Canonico em outro caminho ⇒ null, sem herança.
  // T43 (D-VEGA19-53): junto do subject, o trailer `Replano-Motivo` de cada re-plano, e os
  // re-planos anteriores do ciclo que o levam — a regra do re-plano sozinho recusa o motivo repetido.
  const replanos =
    diffPlano && noHead.caminho === congelado.caminho
      ? newMode
        ? replanosPelasJuncoes(repo, ciclo, ultima.sha, noHead.caminho)
        : commitsDoCanonico(repo, `${ultima.sha}..HEAD`, noHead.caminho)
      : null;
  const doReplano = new Set((replanos ?? []).map((c) => c.sha));
  // Os anteriores pela história inteira, não só a linha do ciclo: re-plano que entrou por merge conta.
  const anteriores = replanos?.length
    ? commitsDoCanonico(repo, "HEAD", noHead.caminho, { linhaDoCiclo: false }).filter((c) => c.motivo && !doReplano.has(c.sha))
    : [];
  const planoHeadTexto = replanos?.length ? git(repo, ["cat-file", "-p", noHead.blob]) : null;
  // O canonico congelado na autorização: a restrição `replano` → pergunta vale pelo que o sim viu,
  // não só pelo que o re-plano escreveu (o re-plano não apaga a própria restrição).
  const planoTexto = replanos?.length ? git(repo, ["cat-file", "-p", congelado.blob]) : null;
  // O último sim do operador ao ciclo (`autorizar-ciclo`), com o plano congelado
  // nele: a régua do que o sim cobre. Marca ilegível não cobre nada.
  const autorizacaoDoCiclo = simDoCicloCoberto(repo, ciclo, autorizacoes);
  const estado = estadoDasTasks(marcas, lerRefsLocais(repo, ciclo), gitConducao.lerTrazidas(repo, ciclo));
  // A recusa da junção está nas marcas que a linha recebeu: a task sai das feitas sem depender da mensagem.
  const juncaoRecusada = newMode ? openRefusals(repo, marcas) : new Map();
  for (const task of juncaoRecusada.keys()) estado.feitas.delete(task);
  // Merge trazido à mão que mexeu no plano: se só trocou endereço, a pré-autorização segue (VEGA-38 T75).
  const mergesAMao = (replanos ?? []).filter((c) => c.merge && !c.juntaMain);
  if (mergesAMao.length) {
    const projeto = adaptador.lerAdaptador(repo);
    const trocas = adaptador.codigoDoAdaptador(repo).trocasDeEndereco?.() ?? [];
    for (const c of mergesAMao)
      c.endereco = gitConducao.mergeSoDeEndereco({ repo, sha: c.sha, caminho: noHead.caminho, ramoPrincipal: projeto.ci?.ramoBase, trocas, feitas: estado.feitas });
  }
  // As referências locais são do clone inteiro: a fase só enxerga as tentativas e trazidas das tasks dela.
  if (newMode) keepPhaseOnly(estado, noHead.plano, phase);
  // Trazida com caso consentido sem registro: a task não segue enquanto a pergunta estiver aberta (D-VEGA37-36).
  for (const r of estado.trazidas.values()) {
    const falta = gitConducao.faltaDaTrazida(repo, ciclo, r);
    if (falta !== null && !falta.length) continue;
    // Registro ilegível: o regravar não tem o que reler — sobe ao operador, sem laço (VEGA-19 T16).
    if (falta === null)
      return pergunta.perguntar({
        acao: "perguntar",
        nonce: nonce(ciclo, r.task, r.tentativa, head),
        ciclo,
        head,
        motivo: "trazida-ilegivel",
        ...gitConducao.camposDaTrazidaIlegivel({ task: r.task, tentativa: r.tentativa, registro: r.ref }),
      });
    return pergunta.perguntar({
      acao: "perguntar",
      nonce: nonce(ciclo, r.task, r.tentativa, head),
      ciclo,
      head,
      task: r.task,
      tentativa: r.tentativa,
      motivo: "consentimento-nao-gravado",
      trazido: true,
      registro: r.ref,
      faltam: falta === null ? null : falta.length,
      remedio: "regravar-consentimentos",
      comando: `regravar-consentimentos ${r.task} --tentativa ${r.tentativa}`,
      detalhe: `o trabalho da ${r.task} foi trazido; ${falta === null ? "os casos do registro trazida não se leem" : `${falta.length} caso(s) que seguiram sem pergunta estão sem registro`}. Rodar o regravar-consentimentos antes de conferir a task.`,
    });
  }
  const decl = adaptador.lerAdaptador(repo);
  // Ciclo sem ramo (`semRamo`): sem proposta, sem CI da proposta — o fechamento da fase empurra o principal e segue.
  const modo = adaptador.modoDoCiclo(repo, ciclo);
  const temCi = modo.semRamo ? false : decl.ci;
  // O que a condução abriu fora do host padrão (VEGA-43 T58): as sessões e o que o log sabe de cada abertura.
  const registroDeFora = registroDoLog({ ciclo, decl });
  // Ciclo sem ramo: a task feita fora da condução, com o commit dela já no principal, sai como feita
  // antes de o laço a abrir — só com o plano do HEAD igual ao congelado (plano mudado pergunta antes).
  if (modo.semRamo && !diffPlano) {
    const fora = feitaForaDaConducao({ repo, ciclo, head, plano: congelado.plano, marcas, estado, conferencia: decl.conferencia });
    if (fora) return fora;
  }
  // O arranjo gravado (`conducao.mjs niveis`); sem a marca, 2 (legado). Em 3, a inscrição na proposta é da maestra (T37).
  const arranjo = niveisDasMarcas(marcas).niveis ?? 2;
  const paraDecidir = {
    ciclo,
    head,
    niveis: arranjo,
    newMode,
    // old-mode:start
    // O CI que a fase anterior ficou devendo, lido do git e das marcas (VEGA-44 T43).
    ciDevido: temCi === false || newMode ? null : resumoDoCiDevido(repo, ciclo, marcas),
    // old-mode:end
    linePhaseId: phase,
    juncaoRecusada,
    banco: newMode ? databaseOfTheCycle({ repo, ciclo, plan: congelado.plano, marks: marcas, ci: entrada.ci }) : null,
    greenContainsClosing: newMode && greenRunContainsClosing({ repo, marks: marcas, plan: congelado.plano, phase, ci: entrada.ci }),
    // A sessão da árvore do ciclo (pasta da ponte) é de quem conduz: a rede nunca a arquiva.
    quemConduz: [sessaoDaArvore(repo)].filter(Boolean),
    autorizacaoDoCiclo,
    // O que publica sem pergunta: o declarado no plano que o operador autorizou (VEGA-38 T29). No modo
    // novo, `autorizacoes` abaixo é só a da fase; aqui contam todas.
    publicacoesAutorizadas: coberturaDasPublicacoes(repo, ciclo, { refs: coverageRefs(repo, ciclo) }),
    plano: congelado.plano,
    planoBlob: congelado.blob,
    planoHead: noHead.plano,
    planoHeadBlob: noHead.blob,
    diffPlano,
    autorizacoes: ofPhase,
    estado,
    aberturas: registroDeFora.aberturas(),
    agora: entrada.agora !== undefined ? epoch(entrada.agora) : Math.floor(Date.now() / 1000),
    reinicioEm: reinicio ? epoch(reinicio.quando) : null,
    encerradas,
    repo,
    replanos,
    anteriores,
    planoHeadTexto,
    planoTexto,
    // Casos de conferência do operador que o adaptador declara (T14) e se o
    // projeto tem CI da proposta (T15, 5-a).
    conferencia: decl.conferencia,
    temCi,
    // Saídas geradas declaradas não serializam tasks (HN-29 T23).
    geradas: saidasGeradas(repo).map((s) => s.caminho),
    // O mapa tier → modelo: a filha nasce com o do tier da task, senão o da fase.
    tiers: decl.tiers,
    // old-mode:start
    // A ordem da troca (VEGA-37 T16): o resumo das marcas de passagem e, com passagem em curso, a posse e as árvores.
    passagem: newMode ? null : resumoDaPassagem(repo, ciclo, marcas),
    // old-mode:end
    // Os casos do ciclo no git.
    consentimentos: lerConsentimentos(repo, { ciclo }),
    // O modelo da sessão que chama (`--modelo`), para o recibo da decisão do agente.
    modelo,
    // Modelo e esforço de toda sessão criada saem da regra de despacho (VEGA-40 T5), com o
    // adaptador de despacho do projeto e o host da entrada (sem ele, o da condução).
    despacho: despachoDoRepo(repo),
    host: typeof entrada.host === "string" && entrada.host.trim() ? entrada.host.trim() : null,
    // O host que o operador declarou por ciclo e por tipo de task (VEGA-43 T16): para onde a sessão abre.
    hosts: decl.hosts ?? null,
    // O app em que a condutora roda, quando a herdeira abre por ele: dá o modelo dela.
    hostDaCondutora: hostDaCondutora(),
    // O leitor do sim que o operador anotou (VEGA-42 T6): só a `task-sensivel` o consulta.
    conferirSim: leitorDoSim(repo).conferirSim,
    instrucoes: decl.sessao?.instrucoes ?? null,
    // A conta da fase que as regras de conserto leem (VEGA-42 T25): `esperar aguardando-conferencia` dentro do teto.
    consertosDaFase: contaDaFase(),
    citacoesMortas: citacoesDasFilhas({ repo, ciclo, filhas: entrada.filhas, emVoo: estado.emVoo, planoBlob: congelado.blob, instrucoes: decl.sessao?.instrucoes }),
  };
  // A vez antes do teto: o teto medido conta as vivas, e a filha esperando a vez não é viva (T25).
  // Com o teto medido a vez não soma vaga (as vagas são `filhasNovas`): quem espera a vez está na
  // fila de build, e a medição conta a fila e a CPU. Só o `tetoPonte` fixado à mão faz a vez valer
  // (ruling do operador 02/11/2026, 8a).
  const comVez = comVezDoAdaptador(repo, comSessoesDeFora(repo, ciclo, entrada, { registro: registroDeFora, hosts: registroDeHosts }));
  const decidida = decidirComCapacidade(repo, comVez, (comTeto) => decidir({ ...paraDecidir, entrada: comTeto }));
  // Os passos do ramo no fechamento (T9) vêm depois da ordem das regras, sobre a ação que ela decidiu.
  // No modo novo a árvore é a linha, não o ramo: quem empurra o ramo é a maestra.
  const comRamo = comAEntradaDoVerbo(newMode ? decidida : comPassosDoRamo(decidida, { ramo: gitConducao.ramoNoOrigin(repo, ciclo), temCi: temCi !== false, entrada, niveis: arranjo }), arranjo);
  // Os níveis por último: em 3, quem cria a herdeira é a maestra (pedir-herdeira); em 2, a conta da cadeia.
  const comNiveis = niveis.comPublicacaoPelaMaestra(niveis.comNiveis(comRamo, { niveis: arranjo, entrada, perguntar: pergunta.perguntar }), {
    niveis: arranjo,
    entrada,
    // Em 3 níveis a publicação é da maestra (hotfix publicacao-pela-maestra): só a task que publica na condução.
    publicaNaConducao: publicaNaConducao(congelado.plano.tasks.find((t) => t.id === comRamo?.task)),
    newMode,
    perguntar: pergunta.perguntar,
  });
  // A decisão registrada pela maestra responde a parada igual, depois dos vetos e antes da calibração (VEGA-42 T25).
  const pelaMaestra = comDecisaoDaMaestra(comNiveis, { repo, ciclo, plano: congelado.plano, decl, decisoes, consentimentos: lerConsentimentos(repo, { ciclo }) });
  if (pelaMaestra !== comNiveis) return pelaMaestra;
  // A aposentadoria depois de tudo (VEGA-20 T19): a parada que sobrou, com a instância da task do plano.
  return comAposentadoria(comNiveis, { repo, plano: congelado.plano, historico, decl });
}

/** A prova do diff de cada operária em voo que avisou `citacao-morta`, por task; as regras a recebem pronta. */
function citacoesDasFilhas({ repo, ciclo, filhas, emVoo, planoBlob, instrucoes }) {
  const out = new Map();
  for (const f of Array.isArray(filhas) ? filhas : []) {
    const a = lerAviso(f?.aviso);
    const r = a && emVoo.get(a.task);
    if (!r || a.tipo !== "FALHA" || a.arg !== "pergunta" || a.nonce !== r.nonce || f.nonce !== r.nonce) continue;
    const aviso = String(f.aviso).trim();
    const { classe, sha } = camposDaPergunta(aviso);
    if (classe !== CLASSE_DA_CITACAO_MORTA) continue;
    out.set(a.task, { aviso, ...conferirCitacaoMorta({ repo, ciclo, task: a.task, tentativa: r.tentativa, nonce: r.nonce, sha, planoBlob, instrucoes, codigo: () => adaptador.codigoDoAdaptador(repo) }) });
  }
  return out;
}

/**
 * A citação morta conferida num sha e trazida com outro refaz a prova (VEGA-38 T81). A que não fecha
 * pergunta ao operador; o `--aprovado` dele só vale para a ponta que seria trazida. Devolve
 * `{ pergunta }` ou `{ sha }` (o que o trazer exige da ponta).
 */
function citacaoNaTrazida({ repo, ciclo, task, tentativa, sha, aprovado }) {
  const ultima = ultimaAutorizacao(lerMarcas(repo, "HEAD", ciclo), isNewMode(repo, ciclo) ? linePhase(repo, ciclo) : null);
  if (!ultima || !Number.isInteger(tentativa)) return { sha };
  const { blob } = lerPlanoCongelado(repo, ciclo, ultima);
  let falta;
  try {
    const instrucoes = adaptador.lerAdaptador(repo).sessao.instrucoes;
    falta = refazerNaTrazida({ repo, ciclo, task, tentativa, sha, planoBlob: blob, instrucoes, codigo: () => adaptador.codigoDoAdaptador(repo) });
  } catch (e) {
    // Prova que não se refaz não traz calado, e o erro do git não derruba o verbo.
    const lida = sha
      ? tentarGit(repo, ["rev-parse", "-q", "--verify", `${sha}^{commit}`])
      : tentarGit(repo, ["ls-remote", "origin", `refs/conducao/${ciclo}/${task}/${tentativa}`], { rede: true });
    falta = { sha: (lida.status === 0 && lida.saida.split("\t")[0].trim()) || null, motivo: `erro: ${String(e?.message ?? e).split("\n")[0]}`, caminhos: [] };
  }
  const desfecho = desfechoDaTrazida({ refeita: falta, sha, aprovado, confere: (a, ponta) => gitConducao.aprovadoConfere(repo, a, ponta) });
  if (!desfecho.pergunta) return { sha: desfecho.sha };
  const head = git(repo, ["rev-parse", "HEAD"]).trim();
  return { pergunta: pergunta.perguntar({
    acao: "perguntar",
    nonce: nonce(ciclo, task, tentativa, head),
    ciclo,
    head,
    task,
    tentativa,
    motivo: "pergunta-da-filha",
    classe: "superficie-de-instrucao",
    trabalho: "pronto",
    destinatario: "operador",
    sha: falta.sha,
    caminhos: falta.caminhos,
    detalhe: `${falta.motivo.startsWith("erro:") ? "não deu para conferir a citação morta" : "a citação morta não se prova"} no sha que seria trazido da ${task} (${falta.motivo}): o sim do operador traz com --sha <ponta> --aprovado <ponta>`,
  }) };
}

/**
 * As marcas do sim do ciclo gravadas nas linhas das outras fases, cada uma provada no registro de
 * perguntas como a do HEAD: ciclo, fase, texto do sim, resposta do operador e uso único, no HEAD e
 * em todas as linhas. A que não prova fica de fora, com o motivo em stderr, e a fase pergunta.
 */
function simDoCicloDasOutrasLinhas(repo, ciclo, phase) {
  const out = [];
  let perguntas = null;
  for (const [other, tip] of linhasDoCiclo(repo, ciclo)) {
    if (other === phase) continue;
    for (const m of lerMarcas(repo, tip, ciclo).filter((x) => x.tipo === "autorizada" && x.ciclo && !x.herdada)) {
      try {
        // Um trailer só se lê como a prova o lê (linha aparada): pelo `%(trailers)` do git, a linha recuada escaparia.
        const read = lerTrailers(git(repo, ["log", "-1", "--format=%b", m.sha]));
        const id = read["Conducao-Pergunta"] ?? "";
        if (!/^p-[0-9a-f]{16}$/.test(id)) throw new ErroPlano("pergunta-ausente", "a marca não cita a pergunta do sim");
        // A prova sobe pela herança até outra marca: aqui só vale a marca do próprio sim.
        if (read["Conducao-Herdada"] !== undefined) throw new ErroPlano("sim-herdado", "a marca diz herdar de outra: vale quando a linha juntar");
        // A ligação da resposta de parada com o re-plano só se prova ao gravar: aqui ela só vale depois de juntar.
        if (read["Conducao-Pergunta-Parada"] !== undefined) throw new ErroPlano("sim-de-parada", "o sim veio da resposta de uma parada: vale quando a linha juntar");
        perguntas ??= pecasDoConsentimento(repo);
        if (perguntas.falha) throw new ErroPlano(perguntas.falha.codigo, perguntas.falha.mensagem);
        exigirPerguntaCitadaDaMarca({ repo, perguntas: perguntas.perguntas, pergunta_id: id, ciclo, sha: m.sha });
        out.push({ marca: m, em: Number(git(repo, ["log", "-1", "--format=%ct", m.sha]).trim()) });
      } catch (e) {
        if (!(e instanceof ErroPlano)) throw e;
        process.stderr.write(`conducao: sim do ciclo ${m.sha.slice(0, 8)} da linha ${other} ignorado (${e.codigo}): ${e.message}\n`);
      }
    }
  }
  // Quem lê pega o último: o mais novo por data do commit, nunca o da linha de nome maior.
  return out.sort((a, b) => a.em - b.em).map((x) => x.marca);
}

/**
 * A árvore vira a linha da fase e recebe a ponta juntada antes de qualquer decisão. Recebida, a linha
 * sobe na hora (o `abrir` compara o HEAD com a cópia do origin). Conflito ⇒ a ação que o nomeia.
 */
function enterLine(repo, ciclo, phase) {
  setLinePhase(repo, ciclo, phase);
  const got = receiveJoined({ repo, ciclo, phase, fence: () => gitConducao.exigirPosse({ repo, ciclo }) });
  if (got.received) gitConducao.empurrarCopia({ repo, ciclo });
  if (!got.conflict) return null;
  const head = git(repo, ["rev-parse", "HEAD"]).trim();
  return {
    acao: "conflito-na-junta",
    nonce: nonce(ciclo, `junta:${phase}`, 0, head),
    ciclo,
    head,
    fase: phase,
    ponta: got.tip,
    tasks: got.tasks,
    arquivos: got.files,
    detalhe: `a ponta juntada não entra na linha da ${phase}: conflito em ${got.files.join(", ")}, com ${got.tasks.join(", ") || "commit sem task"} da linha. A mescla foi abortada; desfazer e reabrir a task`,
  };
}

/** Tira do estado o que é de task de outra fase (as marcas, que dizem o que está feito, ficam). */
function keepPhaseOnly(estado, plan, phase) {
  const mine = new Set(plan.fases.find((f) => f.id === phase)?.tasks ?? []);
  for (const map of [estado.emVoo, estado.trazidas]) for (const task of [...map.keys()]) if (!mine.has(task)) map.delete(task);
  estado.decididasComSessao = (estado.decididasComSessao ?? []).filter((d) => mine.has(d.task));
}

/** O recurso `banco` do ciclo (VEGA-38 T25), só quando há migration no plano ou já juntada. */
function databaseOfTheCycle({ repo, ciclo, plan, marks, ci }) {
  const any = [...plan.porId.values()].some((t) => t.migracao) || marks.some((m) => m.trailers?.[MIGRATION_TRAILER]);
  if (!any) return null;
  const green = ci?.veredito === "verde" && /^[0-9a-f]{7,40}$/.test(ci.sha ?? "") ? ci.sha : null;
  return readDatabaseState({ repo, ciclo, plan, green, remote: true });
}

/** A rodada verde da entrada contém o fechamento da fase (a conferência da task de fechamento, ou a última)? */
function greenRunContainsClosing({ repo, marks, plan, phase, ci }) {
  if (ci?.veredito !== "verde" || !/^[0-9a-f]{7,40}$/.test(ci.sha ?? "")) return false;
  const tasks = plan.fases.find((f) => f.id === phase)?.tasks ?? [];
  const closing = tasks.find((id) => plan.porId.get(id)?.fechamento);
  const mark = [...activeConferred(marks).values()].findLast((m) => (closing ? m.task === closing : tasks.includes(m.task)));
  return Boolean(mark) && tentarGit(repo, ["merge-base", "--is-ancestor", mark.sha, ci.sha]).status === 0;
}

/**
 * Ciclo sem ramo (hotfix vega-conducao-sem-ramo): a primeira task do plano, na ordem dele, sem
 * marca nenhuma da condução, sem tentativa e com commit no subject dela no HEAD sai como
 * `reconhecer-feita` — a condutora roda a Verificação (`verificacao: rodar`), salvo quando a task
 * declara que ela vence (`vencida`) ou é pós-merge, e grava pelo `registrar-conferencia --fora`.
 * Nenhuma ⇒ `null`, e o laço segue.
 */
export function feitaForaDaConducao({ repo, ciclo, head, plano, marcas, estado, conferencia = [] }) {
  const comMarca = new Set(marcas.filter((m) => m.task).map((m) => m.task));
  // Só a fase autorizada agora: a de depois espera o sim dela; a conferência do operador e as rodadas seguem pelo laço.
  const fase = marcas.findLast((m) => m.tipo === "autorizada")?.fase ?? null;
  let commits = null;
  for (const t of plano.tasks) {
    if (t.fase !== fase || t.rodadas || casoDeConferencia(t, conferencia)) continue;
    if (estado.feitas.has(t.id) || comMarca.has(t.id) || (estado.maxTent.get(t.id) ?? 0) > 0 || estado.emVoo.has(t.id) || estado.trazidas.has(t.id)) continue;
    commits ??= gitConducao.commitsDesdeOPlano(repo, ciclo);
    const achados = gitConducao.commitsDaTask(repo, ciclo, t, commits);
    if (!achados.length) continue;
    const verificacao = t.verificacaoVence ? "vencida" : t.posMerge ? "declarada-pos-merge" : "rodar";
    const sha = achados[0].sha;
    const registrar = `registrar-conferencia ${t.id} --fora ${sha} --verificacao ${verificacao === "rodar" ? "verde" : verificacao} --publicacao ${publicaNaConducao(t) ? "<feita|nao-se-aplica> --sim <texto do operador>" : "nao-se-aplica"}`;
    return {
      acao: "reconhecer-feita",
      nonce: nonce(ciclo, `fora:${t.id}`, 0, head),
      ciclo,
      head,
      fase: t.fase,
      task: t.id,
      sha,
      subject: achados[0].subject,
      commits: achados.length,
      verificacao,
      passos: verificacao === "rodar" ? [`conferir ${t.id}`, registrar] : [registrar],
      detalhe:
        verificacao === "rodar"
          ? `${t.id} foi feita fora da condução (${sha.slice(0, 8)} no principal): rodar a Verificação como o conferir a devolve e, verde, gravar pelo registrar-conferencia --fora; vermelha, ao operador`
          : `${t.id} foi feita fora da condução (${sha.slice(0, 8)} no principal) e ${verificacao === "vencida" ? "declara que a Verificação vence" : "declara a Verificação pós-merge"}: gravar pelo registrar-conferencia --fora, sem rodá-la`,
    };
  }
  return null;
}

/**
 * A parada de resposta constante se aposenta (VEGA-20 T19, AC-VEGA20-1/3, D5a): a pergunta que
 * o `proximo` emitiria passa, com a instância da task do plano que ela nomeia
 * (`instanciaDaParada`), a `calibracao.consulta` (T6), que veta pela marca da instância —
 * publicação, caminho protegido ou clínico, as exclusões de `consentimento.mjs`, salvo
 * `canonico-do-ciclo` (D-VEGA20-18) — antes de olhar o histórico. Veredito `aposentado` ⇒ a ação
 * `aposentada` (`acaoDaAposentadoria`), com a resposta constante, a linha do relato e o comando
 * `aposentar --nonce`, que grava o commit com o trailer `Conducao-Aposentada`. Qualquer outra
 * coisa ⇒ a parada como veio. A aposentadoria já gravada para a mesma task e motivo, e a parada
 * de volta, para: a resposta aplicada não a fechou, e quem decide é o operador.
 *
 * `historico`: o histórico da calibração (teste); sem ele, o do log e do adaptador
 * (`historicoDaParada`), lido só quando a instância passa os vetos. Erro na leitura ⇒ a parada.
 */
export function comAposentadoria(saida, { repo, plano, historico = undefined, decl = null }) {
  if (saida?.acao !== "perguntar" || !pergunta.foiConstruida(saida)) return saida;
  const lida = instanciaDaSaida(saida, { repo, plano, decl });
  if (!lida) return saida;
  const { instancia, instrucoes, definemAParada } = lida;
  if (calibracao.vetoDaInstancia(saida.motivo, instancia, { instrucoes, definemAParada })) return saida;
  // Motivo que não vira o sujeito da marca: o commit não seria lido e a mesma parada se reaplicaria sem fim.
  if (!RE.aposentada.test(`Conducao: ${saida.task} aposentada ${saida.motivo}`)) return saida;
  // O desfazer de uma aposentadoria (VEGA-20 T20) entra no log antes do histórico: o motivo desfeito
  // volta a `observacao`. Sem ler ou gravar a volta, a parada segue (nunca reaplicar o desfeito).
  try {
    registrarVoltasDoRamo(repo, saida.ciclo, decl);
  } catch (e) {
    if (e instanceof ErroGitPrazo) throw e;
    process.stderr.write(`conducao: a volta da aposentadoria não foi lida (${e.message}) — a parada ${saida.motivo} segue\n`);
    return saida;
  }
  try {
    const h = historico === undefined ? historicoDaParada(repo, saida.motivo) : historico;
    const c = calibracao.consulta(saida.motivo, h, instancia);
    // Histórico ilegível desliga a aposentadoria: a parada segue, e o porquê sai no stderr, nunca calado.
    if (c.erro) process.stderr.write(`conducao: calibração sem histórico (${c.erro}) — a parada ${saida.motivo} segue\n`);
    if (c.veredito !== "aposentado") return saida;
    // Uma aposentadoria por task e motivo: o nonce muda com o HEAD (o próprio commit a muda), e a
    // resposta que abre tentativa nova (o não da conferência) se reaplicaria a cada rodada.
    if (lerAposentadas(repo, "HEAD", saida.ciclo ?? null).some((x) => x.task === saida.task && x.motivo === saida.motivo))
      return { ...saida, aposentadaAplicada: true, detalhe: `a resposta constante de ${saida.motivo} já foi aplicada nesta task e a parada voltou: decide o operador` };
    const decisoes = (h?.porMotivo?.get(saida.motivo)?.entradas ?? []).map((e) => e.decisao);
    const a = acaoDaAposentadoria(saida, c, { decisoes });
    return a ? { ...a, decisao: pergunta.decisaoDe(saida).id } : saida;
  } catch (e) {
    process.stderr.write(`conducao: calibração não lida (${e.message}) — a parada segue\n`);
    return saida;
  }
}

/**
 * A instância da parada que a calibração e a decisão da maestra consultam, com as instruções da sessão e a lista do
 * que define a parada (a mesma leitura, num lugar só): `{ instancia, instrucoes, definemAParada }`, ou `null` quando a
 * parada não tem instância legível (a parada segue como veio). Os caminhos que a trazida mudou fora dos Outputs e os
 * protegidos do adaptador entram na instância: a tela clínica dos Steps, que o trazer libera, para aqui.
 */
export function instanciaDaSaida(saida, { repo, plano, decl = null }) {
  let extras = [];
  let protegidos = [];
  let definemAParada = null;
  try {
    const r = gitConducao.lerTrazidas(repo, saida.ciclo).find((x) => x.task === saida.task && (!Number.isInteger(saida.tentativa) || x.tentativa === saida.tentativa));
    if (r && !Array.isArray(r.foraDosOutputs)) return null;
    extras = r?.foraDosOutputs ?? [];
    const codigo = adaptador.codigoDoAdaptador(repo);
    protegidos = [...(codigo.caminhosProtegidos ?? []), ...(codigo.caminhosQuePerguntam ?? [])];
    // Adaptador sem a lista do que define a parada: fica `null` e o veto sai `define-a-parada`.
    try {
      definemAParada = definemAParadaDe(codigo);
    } catch (e) {
      process.stderr.write(`conducao: ${e.message} — a parada segue\n`);
      definemAParada = null;
    }
  } catch (e) {
    process.stderr.write(`conducao: instância da parada não lida (${e.message}) — a parada segue\n`);
    return null;
  }
  const instancia = instanciaDaParada(saida, plano, { extras, protegidos });
  if (!instancia) return null;
  return { instancia, instrucoes: decl?.sessao?.instrucoes ?? [], definemAParada };
}

/**
 * A decisão registrada pela maestra responde a parada da condução (VEGA-42 T6/T25, D-VEGA42-8; ponto 11 da nota da
 * maestra do LABS-23). Roda depois dos vetos da calibração (publicação, caminho protegido ou clínico, instruções de
 * sessão, o que define a parada, os motivos e tipos que nunca repetem) e só então lê as linhas de `harness.decisoes`
 * de origem `maestra` (`decisoes`: lista ou função; sem ela a parada segue, nenhuma leitura é inventada). Quem decide é
 * `conferirDecisaoDaMaestra`, que roda de novo o `antesDoSim` e só responde linha `ruling-citada` de confiança alta,
 * do ciclo, de título igual ao da parada (o `motivo`) e com uma letra que é opção dela. Responde pelo mesmo caminho da
 * aposentadoria (ação `aposentada`, `por: decisao-da-maestra`, que o `aposentar --nonce` grava e que a calibração deixa
 * fora do histórico); uma por task e motivo. Sem letra (`sim` sem opção) a parada segue.
 */
export function comDecisaoDaMaestra(saida, { repo, ciclo, plano, decl = null, decisoes = null, consentimentos = [] }) {
  if (decisoes == null || saida?.acao !== "perguntar" || !pergunta.foiConstruida(saida)) return saida;
  const lida = instanciaDaSaida(saida, { repo, plano, decl });
  if (!lida) return saida;
  const { instancia, instrucoes, definemAParada } = lida;
  if (calibracao.vetoDaInstancia(saida.motivo, instancia, { instrucoes, definemAParada })) return saida;
  if (lerAposentadas(repo, "HEAD", saida.ciclo ?? null).some((x) => x.task === saida.task && x.motivo === saida.motivo)) return saida;
  let linhas;
  try {
    linhas = typeof decisoes === "function" ? decisoes() : decisoes;
  } catch (e) {
    process.stderr.write(`conducao: decisões da maestra não lidas (${String(e?.message ?? e).split("\n")[0].slice(0, 160)}) — a parada segue\n`);
    return saida;
  }
  const r = conferirDecisaoDaMaestra({
    decisoes: Array.isArray(linhas) ? linhas : [],
    titulo: saida.motivo,
    task: saida.task ?? null,
    consentimentos,
    ciclo,
    fase: saida.fase,
    tipo: instancia.tipo,
    motivo: saida.motivo,
    caminhos: instancia.caminhos,
    instrucoes,
    coordenadas: saida.coordenadas ?? null,
    publicacao: instancia.publicacao.length > 0,
    definemAParada,
  });
  if (r.resultado !== "segue") return saida;
  const a = acaoDaAposentadoria(saida, { veredito: "aposentado", resposta: r.decisao.escolha, n: 1, sequencias: 1 });
  if (!a) return saida;
  return {
    ...a,
    por: "decisao-da-maestra",
    relato: `seguiu pela decisão da maestra: ${saida.motivo}`,
    textoDeQuemResponde: `seguiu pela decisão da maestra (${r.decisao.fonte ?? "sem fonte"}): ${saida.motivo}`,
    decisao: pergunta.decisaoDe(saida).id,
  };
}

/**
 * O histórico da calibração para a parada `motivo`: o log do adaptador; só com perguntas
 * registradas do motivo bastantes para o degrau `aposentado` (`SEQUENCIAS_PARA_APOSENTAR` + 1
 * decisões distintas: com menos, nenhuma série chega lá) ele pede as respostas ao adaptador
 * (`calibracao.carregarHistorico`), que é uma consulta ao registro do projeto. Com menos, o
 * histórico sem respostas: a parada segue, sem a consulta.
 */
function historicoDaParada(repo, motivo) {
  const decl = adaptador.lerAdaptador(repo);
  const lido = calibracao.lerLinhasDoLog([decl.pastaDoLog, decl.pastaDaPergunta]);
  if (lido.erro) return calibracao.historicoComErro(lido.erro);
  const decisoes = new Set();
  for (const l of lido.linhas)
    if (l.linha === "evento" && l.acao === calibracao.ACAO_DA_PERGUNTA && l.atributos?.motivo === motivo && typeof l.atributos.decisao === "string") decisoes.add(l.atributos.decisao);
  if (decisoes.size <= calibracao.SEQUENCIAS_PARA_APOSENTAR) {
    // O histórico curto leva a mesma lista do que define a parada que `carregarHistorico` leva.
    let definemAParada;
    try {
      definemAParada = definemAParadaDe(adaptador.codigoDoAdaptador(repo));
    } catch {
      return calibracao.historicoComErro("adaptador-sem-definem-a-parada");
    }
    return calibracao.historicoDe({ linhas: lido.linhas, respostas: [], instrucoes: decl.sessao?.instrucoes ?? [], definemAParada });
  }
  return calibracao.carregarHistorico(repo);
}

/**
 * Os commits da aposentadoria do ramo (`aposentar --nonce`, marca `aposentada` de `marcas.mjs`),
 * do mais velho ao mais novo: `{ sha, task, motivo, nonce, resposta, iguais, tentativa }`.
 */
export function lerAposentadas(repo, ref = "HEAD", ciclo = null) {
  return lerMarcas(repo, ref, ciclo)
    .filter((m) => m.tipo === "aposentada")
    .map(({ sha, task, motivo, nonce, resposta, iguais, tentativa }) => ({ sha, task, motivo, nonce, resposta, iguais, tentativa }));
}

/**
 * O desfazer entra no log em todo `proximo` (VEGA-20 T20), não só na parada do motivo: o histórico
 * da calibração é de todos os ciclos. Falha aqui só avisa (a parada do motivo a cobra de novo, e
 * para); o prazo do git sobe como em todo verbo.
 */
function voltasEmTodoProximo(repo, ciclo) {
  // Sem HEAD não há marca a desfazer; o erro do ramo vazio é o do proximo, que vem logo depois.
  if (tentarGit(repo, ["rev-parse", "--verify", "-q", "HEAD"]).status !== 0) return;
  try {
    registrarVoltasDoRamo(repo, ciclo);
  } catch (e) {
    if (e instanceof ErroGitPrazo) throw e;
    process.stderr.write(`conducao: a volta da aposentadoria não foi gravada (${e.message})\n`);
  }
}

/**
 * Os commits do ramo que dizem do desfazer (VEGA-20 T20), do mais velho ao mais novo: as marcas
 * `aposentada` e `rodada`, e os que trazem `This reverts commit` no corpo.
 * `{ sha, subject, corpo, quando }`, `quando` = a data do commit.
 */
function commitsDoDesfazer(repo, ref = "HEAD", ciclo = null) {
  const bruto = git(repo, [
    "log",
    "--reverse",
    "--topo-order",
    "--extended-regexp",
    "--grep=^Conducao: T[0-9]{1,3} (aposentada |tentativa [0-9]+ rodada$)",
    "--grep=^This reverts commit [0-9a-f]{7,40}",
    "--format=%H%x1f%s%x1f%cI%x1f%b%x1e",
    ref,
  ]);
  const alheios = shasAlheios(repo, ref, (a) => git(repo, a));
  return bruto
    .split("\x1e")
    .map((r) => r.replace(/^\n/, ""))
    .filter(Boolean)
    .map((r) => {
      const [sha, subject, quando, corpo = ""] = r.split("\x1f");
      return { sha, subject, quando, corpo };
    })
    // A marca de outro ciclo (ciclo sem ramo, no principal) não volta neste, nem a que só vem de ponta alheia.
    .filter((c) => !gitConducao.deOutroCiclo(c.corpo, ciclo) && !alheios.has(c.sha));
}

/**
 * Grava no log o evento `volta` de cada aposentadoria desfeita no ramo (VEGA-20 T20): o revert da
 * marca `aposentada`, ou o não da conferência do que ela trouxe (`verbos.voltasDoRamo`).
 * Procedência `registrado` (o fato está no git), horário do commit que desfez: repetir não duplica
 * (a chave do log é o conteúdo). Devolve as voltas; erro sobe para quem chama.
 */
export function registrarVoltasDoRamo(repo, ciclo, decl = null) {
  const aposentadas = lerAposentadas(repo, "HEAD", ciclo);
  if (!aposentadas.length) return [];
  const voltas = voltasDoRamo({ aposentadas, commits: commitsDoDesfazer(repo, "HEAD", ciclo), textoDaCalibracao: TEXTO_DA_CALIBRACAO });
  if (!voltas.length) return [];
  const pasta = (decl ?? adaptador.lerAdaptador(repo)).pastaDoLog;
  for (const ev of eventosDaVolta({ ciclo, voltas })) {
    const { quando, ...saida } = ev;
    logEventos.registrar(saida, { procedencia: "registrado", quando: quando ?? undefined, pasta });
  }
  return voltas;
}

/**
 * `voltar-a-perguntar --motivo <m> --recibo "<sessao> <evento>"` (VEGA-20 T20, AC-VEGA20-2): a
 * frase do operador na conversa, gravada pela sessão — o operador não ganha comando. Grava no log o
 * evento `volta` (procedência `observado`), que a calibração lê como recomeço do histórico do
 * motivo: ele volta ao degrau `observacao` e para na próxima vez.
 */
export function voltarAPerguntar({ ciclo, motivo, recibo, decl, quando = undefined }) {
  const v = exigirVoltaAMando({ motivo, recibo });
  // O motivo tem de ter parado alguma vez: o erro de digitação gravaria a volta de um fantasma, e o real seguiria aposentado.
  const lido = calibracao.lerLinhasDoLog([decl.pastaDoLog, decl.pastaDaPergunta]);
  if (lido.erro) throw new ErroPlano("log-ilegivel", `voltar-a-perguntar não leu o log (${lido.erro}): nada gravado`);
  const conhecido = lido.linhas.some((l) => l.linha === "evento" && l.acao === calibracao.ACAO_DA_PERGUNTA && l.atributos?.motivo === v.motivo);
  if (!conhecido) throw new ErroPlano("motivo-desconhecido", `nenhuma parada ${v.motivo} no log: confira o motivo — nada gravado`);
  const saida = eventoDaVoltaAMando({ ciclo, ...v });
  const r = logEventos.registrar(saida, { procedencia: "observado", quando, pasta: decl.pastaDoLog });
  // O mesmo recibo de novo não grava (a chave é o conteúdo): a volta já está, com o horário da primeira.
  return { acao: r.novo ? "volta-registrada" : "volta-ja-registrada", ciclo, motivo: v.motivo, desfecho: saida.desfecho, recibo: v.recibo, ...r };
}

/** A linha do relato de uma aposentadoria gravada. */
export function linhaDaAposentada(a) {
  return `seguiu sozinha: ${a.motivo} (${a.iguais ?? "?"} iguais)`;
}

/**
 * `aposentar --nonce <x> [--entrada <json>]` (VEGA-20 T19): grava o commit que a aposentadoria produz. Não confia em
 * quem chama: refaz o `proximo` e só grava quando ele devolve `aposentada` com o mesmo nonce. O
 * commit é vazio, `Conducao: <task> aposentada <motivo>`, com os trailers `Conducao-Aposentada`,
 * `Conducao-Nonce`, `Conducao-Resposta` e `Conducao-Iguais`. Depois dele a condutora aplica a
 * opção da resposta constante (`opcao`) como aplicaria a resposta do operador.
 */
export function aposentar({ repo, ciclo, nonce: n, entrada = {}, historico = undefined, decisoes = null }) {
  if (!/^[0-9a-f]{16}$/.test(n ?? "")) throw new ErroPlano("uso", `aposentar exige --nonce, veio ${JSON.stringify(n ?? null)}`);
  const p = proximo({ repo, ciclo, entrada, historico, decisoes });
  if (p.acao !== "aposentada" || p.nonce !== n)
    throw new ErroPlano("aposentadoria-recusada", `o proximo devolve ${p.acao}${p.motivo ? ` ${p.motivo}` : ""} (nonce ${p.nonce}), não aposentada ${n}`);
  const subject = `Conducao: ${p.task} aposentada ${p.motivo}`;
  if (!RE.aposentada.test(subject)) throw new ErroPlano("aposentadoria-recusada", `o sujeito ${JSON.stringify(subject)} não é a marca aposentada`);
  gitConducao.exigirPosse({ repo, ciclo });
  const corpo = [p.por === "decisao-da-maestra" ? `Seguiu sozinha, pela decisão da maestra: ${p.motivo} com a resposta ${p.resposta}.` : `Seguiu sozinha, pela calibração: ${p.motivo} com a resposta ${p.resposta} (${p.n} iguais, ${p.sequencias} sequências).`];
  const trailers = [`${TRAILER_DA_APOSENTADA}: ${p.motivo}`, `Conducao-Nonce: ${n}`, `Conducao-Resposta: ${p.resposta}`, `Conducao-Iguais: ${p.n}`, `Conducao-Task: ${p.task}`, ...(Number.isInteger(p.tentativa) ? [`Conducao-Tentativa: ${p.tentativa}`] : []), ...Object.entries(gitConducao.trailerDoCiclo(repo, ciclo)).map(([k, v]) => `${k}: ${v}`)];
  git(repo, ["commit", "-q", "--allow-empty", "-m", subject, "-m", corpo.join("\n"), "-m", trailers.join("\n")]);
  const sha = git(repo, ["rev-parse", "HEAD"]).trim();
  return gitConducao.comCopia(repo, ciclo, {
    acao: "aposentada-registrada",
    ciclo,
    task: p.task,
    ...(p.fase !== undefined ? { fase: p.fase } : {}),
    motivo: p.motivo,
    resposta: p.resposta,
    n: p.n,
    sequencias: p.sequencias,
    ...(p.decisoes ? { decisoes: p.decisoes } : {}),
    decisao: p.decisao,
    por: p.por,
    nonce: n,
    sha,
    opcao: p.opcao,
    relato: p.relato,
    textoDeQuemResponde: p.textoDeQuemResponde,
  });
}

/**
 * Os commits da linha do ciclo (`--first-parent`) que mexeram em `caminho` no intervalo `faixa`,
 * com o subject e os trailers `Replano-Motivo` (T43) e `Replano-Pergunta`: `{ sha, subject, motivo,
 * pergunta }`, null no que faltar. `caminho` null lê só o commit `faixa`. Registro por `%x1e`: o trailer vem depois do subject e pode faltar.
 */
export function commitsDoCanonico(repo, faixa, caminho, { linhaDoCiclo = true } = {}) {
  const fmt = `--format=%H%x1f%s%x1f%(trailers:key=${TRAILER_REPLANO_MOTIVO},valueonly=true,separator=%x2c)%x1f%(trailers:key=${TRAILER_REPLANO_PERGUNTA},valueonly=true,separator=%x2c)%x1f%(trailers:key=Conducao-Junta-Main,valueonly=true,separator=%x2c)%x1f%P%x1e`;
  return git(repo, ["log", ...(caminho === null ? ["-1"] : linhaDoCiclo ? ["--first-parent"] : []), fmt, faixa, ...(caminho === null ? [] : ["--", caminho])])
    .split("\x1e")
    .map((r) => r.replace(/^\n+/, ""))
    .filter(Boolean)
    .map((r) => {
      const [sha, subject = "", motivo = "", pergunta = "", junta = "", pais = ""] = r.split("\x1f");
      // `merge`: o commit tem mais de um pai — o canonico chegou de fora do ciclo (merge de main).
      return { sha: sha.trim(), subject, motivo: motivo.trim() || null, pergunta: pergunta.trim() || null, merge: pais.trim().split(/\s+/).filter(Boolean).length > 1, juntaMain: /^[0-9a-f]{40}$/.test(junta.trim()) };
    });
}

/**
 * Os re-planos desde `base` no modo novo, na forma de `commitsDoCanonico`: o que a junção trouxe da linha
 * de outra fase conta como re-plano do ciclo (`planCommitsThroughJunctions`). O trazido vai sem `motivo`
 * nem `pergunta`, e `junction` tira o ruling dele: valem na fase em que nasceram, e aqui mudança de alcance
 * ou de classe só passa pela pré-autorização do ciclo.
 * O `git log --first-parent` com caminho omite o merge cujo primeiro pai já está em `base`: se ele não é
 * junção de re-plano, a lista sai null e a fase pergunta, em vez de seguir sem dizer que ele existe.
 */
function replanosPelasJuncoes(repo, ciclo, base, caminho) {
  const found = planCommitsThroughJunctions({ repo, ciclo, base, file: caminho });
  const listed = new Set(commitsDoCanonico(repo, `${base}..HEAD`, caminho).map((c) => c.sha));
  if (found.some((c) => c.merge && !listed.has(c.sha))) return null;
  return found.map(({ sha, junction }) => {
    const [c] = commitsDoCanonico(repo, sha, null);
    return junction ? { ...c, junction, motivo: null, pergunta: null } : c;
  });
}

/**
 * O último sim do operador ao ciclo (`autorizar-ciclo`), com o plano congelado nele e avançado pelos
 * re-planos de decisão registrada: a régua do que o sim cobre. Sem marca, ou ilegível, null.
 */
function simDoCicloCoberto(repo, ciclo, autorizacoes) {
  const marcaDoCiclo = autorizacoes.findLast((m) => m.ciclo) ?? null;
  if (!marcaDoCiclo) return null;
  let base;
  try {
    base = { sha: marcaDoCiclo.sha, plano: lerPlanoCongelado(repo, ciclo, marcaDoCiclo).plano };
  } catch (e) {
    if (!(e instanceof ErroPlano)) throw e;
    process.stderr.write(`conducao: sim do ciclo ${marcaDoCiclo.sha.slice(0, 8)} ignorado (${e.codigo}) — cada fase pede o sim de ${adaptador.nomeDoOperador(repo)}\n`);
    return null;
  }
  // VEGA-39 T14: o re-plano vindo de decisão registrada é parte do plano autorizado, não divergência
  // até o fim do ciclo — o plano coberto pelo sim avança pelas heranças seguintes cujo re-plano a cita.
  return planoCobertoPeloSim({
    autorizacoes,
    marcaDoCiclo,
    base,
    lerPlano: (m) => lerPlanoCongelado(repo, ciclo, m).plano,
    replanoDeDecisao: replanoDeDecisaoRegistrada(repo, ciclo),
    avisar: (m) => process.stderr.write(`conducao: ${m}\n`),
  });
}

/**
 * O plano coberto pelo sim do ciclo (VEGA-39 T14, item 4 das paradas do LABS-24): o congelado na
 * marca do `autorizar-ciclo` (`base`), avançado pelas autorizações herdadas seguintes, na ordem. A
 * herança que não muda nada do que pergunta (`mudancasQuePerguntam`) segue sem avançar; a que muda e
 * cujo re-plano (`Conducao-Replano`) é todo de decisão registrada (`replanoDeDecisao`) avança o plano
 * para o dela; a primeira que muda sem decisão registrada — o re-plano sozinho, o pré-autorizado sem
 * pergunta — para o avanço, e o que ela mudou segue divergindo do sim, como antes. Autorização não
 * herdada depois do sim, ou plano ilegível, também para. O sha devolvido é sempre o da marca do sim
 * (a herança aponta o sim do operador); `avancadoPor` lista as heranças que moveram o plano.
 */
export function planoCobertoPeloSim({ autorizacoes, marcaDoCiclo, base, lerPlano, replanoDeDecisao, avisar = () => {} }) {
  const i = autorizacoes.findIndex((a) => a.sha === marcaDoCiclo?.sha);
  if (!base || i < 0) return base;
  let plano = base.plano;
  const avancadoPor = [];
  for (let k = i + 1; k < autorizacoes.length; k++) {
    const a = autorizacoes[k];
    if (!a.herdada) break;
    let p;
    try {
      p = lerPlano(a);
    } catch (e) {
      if (!(e instanceof ErroPlano)) throw e;
      avisar(`plano coberto pelo sim parou em ${a.sha.slice(0, 8)}: plano ilegível (${e.codigo})`);
      break;
    }
    if (!mudancasQuePerguntam(plano, p).length) continue;
    // A autorização anterior a esta herança: a pergunta da decisão tem de ter nascido depois dela.
    if (!replanoDeDecisao(a.replanos ?? [], autorizacoes[k - 1])) break;
    plano = p;
    avancadoPor.push(a.sha);
  }
  return avancadoPor.length ? { ...base, plano, avancadoPor } : base;
}

/**
 * Os commits de re-plano `shas` são todos de decisão registrada (VEGA-39 T14): cada um cita em
 * `Replano-Pergunta` ao menos uma pergunta, e toda pergunta citada passa por
 * `perguntaRespondidaDoCiclo` — deste ciclo, respondida pelo operador, aberta depois de `anterior`
 * (a autorização que a herança mudou), nunca a de um `autorizar-ciclo` nem a já citada por marca.
 * Lista vazia, git que falha ou registro de perguntas que não carrega ⇒ false, com o motivo em
 * stderr (o lado conservador: a fase seguinte pergunta). O prazo do git (`ErroGitPrazo`) propaga,
 * como em todo o `proximo`. O registro carrega uma vez, só quando alguma herança precisa dele.
 */
function replanoDeDecisaoRegistrada(repo, ciclo) {
  let perguntas;
  const avisar = (m) => process.stderr.write(`conducao: plano coberto pelo sim não avança — ${m}\n`);
  return (shas, anterior) => {
    if (!Array.isArray(shas) || !shas.length) return false;
    if (perguntas === undefined) {
      const pc = pecasDoConsentimento(repo);
      perguntas = pc.falha ? null : pc.perguntas;
      if (pc.falha) avisar(`${pc.falha.codigo}: ${pc.falha.mensagem}`);
    }
    if (!perguntas) return false;
    let abertaDesde = null;
    try {
      abertaDesde = anterior?.sha ? Number(git(repo, ["log", "-1", "--format=%ct", anterior.sha]).trim()) : null;
    } catch (e) {
      if (e instanceof ErroGitPrazo) throw e;
      avisar(`a hora da autorização ${anterior.sha.slice(0, 8)} não se lê`);
      return false;
    }
    if (!Number.isFinite(abertaDesde) || abertaDesde <= 0) {
      avisar("sem a hora da autorização que o re-plano mudou");
      return false;
    }
    return shas.every((sha) => {
      let citadas;
      try {
        citadas = git(repo, ["log", "-1", `--format=%(trailers:key=${TRAILER_REPLANO_PERGUNTA},valueonly=true,separator=%x2c)`, sha])
          .split(",")
          .map((v) => v.trim())
          .filter(Boolean);
      } catch (e) {
        if (e instanceof ErroGitPrazo) throw e;
        avisar(`o re-plano ${sha.slice(0, 8)} não se lê (${String(e?.message ?? e).split("\n")[0]})`);
        return false;
      }
      if (!citadas.length) return false;
      return citadas.every((id) =>
        perguntaRespondidaDoCiclo({
          perguntas,
          pergunta_id: id,
          ciclo,
          abertaDesde,
          usada: (p) => marcasQueCitamAPergunta(repo, p, { tips: isNewMode(repo, ciclo) ? [...linhasDoCiclo(repo, ciclo).values()] : [] }).length > 0,
          aoRecusar: (motivo) => avisar(`${id} citada em ${sha.slice(0, 8)}: ${motivo}`),
        }),
      );
    });
  };
}

/**
 * `herdar-autorizacao F<n> --nonce <x>` (F4.17): grava a autorização herdada
 * pelo re-plano de ruling ou pelo sim do ciclo (`autorizar-ciclo`, origem
 * `ciclo`). Não confia em quem chama: refaz o `proximo` e só
 * grava quando ele devolve `herdar-autorizacao` da mesma fase e do mesmo nonce.
 * O sim que a herança segue é o que está no git (a marca `autorizada` de
 * origem): a herdeira não pede o sim de novo nem o recebe por mensagem
 * (T20); os casos da ação ficam registrados por `consentimento.mjs`.
 */
export function herdarAutorizacao({ repo, ciclo, fase, nonce: n }) {
  if (!/^F\d{1,2}$/.test(fase ?? "")) throw new ErroPlano("uso", `herdar-autorizacao exige F<n>, veio ${JSON.stringify(fase ?? null)}`);
  if (!/^[0-9a-f]{16}$/.test(n ?? "")) throw new ErroPlano("uso", `herdar-autorizacao exige --nonce, veio ${JSON.stringify(n ?? null)}`);
  const p = proximo({ repo, ciclo });
  if (p.acao !== "herdar-autorizacao" || p.fase !== fase || p.nonce !== n)
    throw new ErroPlano(
      "heranca-recusada",
      `o proximo devolve ${p.acao}${p.motivo ? ` ${p.motivo}` : ""}${p.fase ? ` ${p.fase}` : ""} (nonce ${p.nonce}), não herdar-autorizacao ${fase} ${n}`,
    );
  // VEGA-37 T20 (D-VEGA37-35), VEGA-19 T16: os casos que a ação traz ficam registrados antes da
  // marca herdada, com o sim lido da marca de origem, o gate irmão que só aceita esse corpo, byte a
  // byte, o de PHI do projeto e — com a pergunta citada pelo sim do ciclo — a origem humana dela
  // (D-VEGA19-39). Ordem: conferir os casos e a herança sem escrever; só então gravar os casos e a
  // herança (débito `conducao-gravar-casos-herdados-antes-da-heranca`). Falha ao conferir ⇒ nada
  // gravado: o próximo `herdar-autorizacao` refaz.
  // D-VEGA19-41: a pergunta citada pela marca de origem se confere aqui, mesmo sem casos a gravar —
  // o ciclo, a fase e o sim da marca que a usou, a opção escolhida e o uso único. Peças carregadas
  // uma vez para as duas conferências; falha de carga recusa (nunca vira consentimento).
  const pecas = pecasDoConsentimento(repo);
  gitConducao.conferirPerguntaDaHeranca({ repo, ciclo, autorizacao: p.autorizacao, pecas });
  const preparados = prepararCasosHerdados({
    repo,
    ciclo,
    pedidos: [p.consentimento, ...(p.consentimentos ?? [])],
    quem: adaptador.nomeDoOperador(repo),
    pecas,
  });
  gitConducao.conferirHeranca({ repo, ciclo, fase, autorizacao: p.autorizacao, replanos: p.replanos, planoNovo: p.planoNovo, origem: p.origem ?? "replano", replanoMotivo: p.replanoMotivo ?? null });
  const consentimentos = escreverCasosHerdados({
    repo,
    preparados,
    cerca: () => gitConducao.exigirPosse({ repo, ciclo }),
  }).map((c) => ({ sha: c.sha, caso: c.registro.caso, ...(c.registro.task ? { task: c.registro.task } : {}), ...(c.pergunta ? { pergunta: c.pergunta } : {}) }));
  const r = gitConducao.registrarHeranca({ repo, ciclo, fase, autorizacao: p.autorizacao, replanos: p.replanos, planoNovo: p.planoNovo, origem: p.origem ?? "replano", replanoMotivo: p.replanoMotivo ?? null });
  process.stderr.write(`conducao: ${p.aviso}\n`);
  // T43: o re-plano que seguiu sozinho passa o aviso ao operador com o motivo e o `replano:<sha8>`;
  // o pré-autorizado (ruling de 23/11/2026), o aviso e o `replano:<sha8>`.
  return { ...r, aviso: p.aviso, consentimentos, ...(p.origem === "sozinho" ? { avisarOperador: true, replanoMotivo: p.replanoMotivo, ponteiro: p.ponteiro, recibo: p.recibo ?? null } : {}), ...(p.origem === "preautorizado" ? { avisarOperador: true, ponteiro: p.ponteiro } : {}) };
}

/** Aspas simples de shell. */
function shq(s) {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

export function embrulharSemProducao(comando, { marcaSemCofre = adaptador.MARCA_SEM_COFRE_PADRAO, variaveisDeProducao = [] } = {}) {
  const partes = ["env", ...variaveisDeProducao.flatMap((v) => ["-u", v]), `${marcaSemCofre}=1`, "bash", "-c", shq(comando)];
  return partes.join(" ");
}

export { executaveisDaVerificacao } from "./verbos.mjs";
import { executaveisDaVerificacao } from "./verbos.mjs";

export function noPath(nome, repo, PATH = process.env.PATH ?? "", home = process.env.HOME || homedir(), plataforma = process.platform) {
  const executavel = (f) => executableNames(f, plataforma).some((c) => {
    try { accessSync(c, fsConstants.X_OK); return true; } catch { return false; }
  });
  // `~/…` na Verificação é o home de quem roda (o shell expande; aqui também, senão sai binario-ausente).
  if (nome === "~" || nome.startsWith("~/")) return executavel(path.join(home, nome.slice(1)));
  if (nome.includes("/")) return executavel(path.resolve(repo, nome));
  return PATH.split(path.delimiter).filter(Boolean).some((d) => executavel(path.join(d, nome)));
}

/**
 * Verificação da task no plano congelado na última autorização, sem as variáveis de produção.
 * Binário ausente no PATH da maestra (achado T10 da T18: `npx --no-install deno`
 * sem deno na estação) vira `perguntar binario-ausente` com os nomes — a
 * Verificação crua nunca sai, para não ser trocada à mão em silêncio.
 */
export function conferir({ repo, ciclo, task }) {
  const own = isNewMode(repo, ciclo) ? linePhase(repo, ciclo) : null;
  const autorizacoes = lerMarcas(repo, "HEAD", ciclo).filter((m) => m.tipo === "autorizada" && (!own || m.fase === own));
  const ultima = autorizacoes.at(-1);
  if (!ultima) throw new ErroPlano("sem-autorizacao", `nenhuma fase de ${ciclo} autorizada — conferir lê só plano congelado`);
  const { blob, plano } = lerPlanoCongelado(repo, ciclo, ultima);
  const t = plano.porId.get(task);
  if (!t) throw new ErroPlano("task-ausente", `${task} não está no plano congelado ${blob}`);
  if (!t.verificacao) throw new ErroPlano("verificacao-ausente", `${task} sem comando de Verificação no plano`);
  const ausentes = executaveisDaVerificacao(t.verificacao).filter((n) => !noPath(n, repo));
  if (ausentes.length) return pergunta.perguntar({ acao: "perguntar", motivo: "binario-ausente", ciclo, task, plano: blob, binarios: ausentes });
  // Só aviso: erro ao medir não derruba o conferir, e sai dito como indeterminado.
  let saida;
  try {
    saida = saidaForaDoGit(repo, ciclo, task);
  } catch (e) {
    saida = [{ indeterminado: String(e?.stderr ?? e?.message ?? e).trim().split("\n")[0] }];
  }
  return {
    acao: "conferir",
    ciclo,
    task,
    plano: blob,
    posMerge: t.posMerge,
    comando: t.verificacao,
    verificacao: embrulharSemProducao(t.verificacao, adaptador.verificacaoDoProjeto(repo)),
    ...(saida.length
      ? {
          saidaForaDoGit: saida,
          avisoSaida:
            `a tentativa trazida acrescentou estes padrões a um .gitignore: o que a task gerou sob eles ficou na worktree da filha e não veio pelo trazer. Verificação vermelha por arquivo ausente aqui não é falha de trabalho — ler a filha antes de reverter, e perguntar a ${adaptador.nomeDoOperador(repo)} onde a Verificação roda.`,
        }
      : {}),
  };
}

/**
 * Padrões que a tentativa trazida da task acrescentou a um `.gitignore` (C24
 * do VEGA-28: a T11 do ATRM-52 gitignorou `demonstracao/saida/`, e a
 * Verificação, rodada na worktree do ciclo, leu um manifesto que só existia
 * na da filha). Sem trazida pendente da task, lista vazia.
 */
export function saidaForaDoGit(repo, ciclo, task) {
  const r = gitConducao.lerTrazidas(repo, ciclo).filter((x) => x.task === task).at(-1);
  if (!r?.base || !r?.ate) return [];
  const diff = git(repo, ["-c", "core.quotePath=false", "diff", "-U0", "--no-color", "--no-renames", r.base, r.ate, "--", ".gitignore", ":(glob)**/.gitignore"]);
  const out = [];
  let arquivo = null;
  for (const l of diff.split("\n")) {
    if (l.startsWith("+++ ")) arquivo = l === "+++ /dev/null" ? null : l.slice(4).replace(/^b\//, "");
    else if (arquivo && l.startsWith("+")) {
      const padrao = l.slice(1).trim();
      if (padrao && !padrao.startsWith("#") && !padrao.startsWith("!")) out.push({ arquivo, padrao });
    }
  }
  return out;
}

// ── retomar ──────────────────────────────────────────────────────────────────

function revParse(repo, ref) {
  try {
    return git(repo, ["rev-parse", "--verify", "-q", `${ref}^{commit}`]).trim() || null;
  } catch {
    return null;
  }
}

function ancestral(repo, a, b) {
  const r = tentarGit(repo, ["merge-base", "--is-ancestor", a, b]);
  if (r.status === 0) return true;
  return r.status === 1 ? false : null; // 128: objeto ausente localmente
}

/** Referências da condução no origin (`refs/conducao/<ciclo>/…`), sem buscar objeto nenhum. */
function lerRefsOrigin(repo, ciclo) {
  const prefixo = `refs/conducao/${ciclo}/`;
  const bruto = git(repo, ["ls-remote", "origin", `${prefixo}*`]);
  const refs = new Map();
  for (const l of bruto.split("\n")) {
    const [sha, nome] = l.split("\t");
    if (sha && nome?.startsWith(prefixo)) refs.set(nome, sha);
  }
  return refs;
}

/**
 * A nota de passagem mais recente do ramo (VEGA-37 T17): a da última marca
 * `passagem`, lida no commit da própria marca (`git show <sha>:<nota>`), com o
 * par que ela leva. `null` sem passagem; nota que não se lê vem com `erro`.
 */
export function notaMaisRecente(repo, marcas) {
  const m = marcas.findLast((x) => x.tipo === "passagem");
  if (!m) return null;
  const base = { passagem: m.sha, fase: m.fase, epoca: m.epoca ?? null, lock_id: m.lock ?? null, ramo: m.ramo ?? null, caminho: m.nota ?? null };
  if (!m.nota) return { ...base, corpo: null, erro: "a marca não traz a nota (Conducao-Nota)" };
  const r = tentarGit(repo, ["show", `${m.sha}:${m.nota}`]);
  return r.status === 0 ? { ...base, corpo: r.saida } : { ...base, corpo: null, erro: r.erro.split("\n").at(-1) || `git show saiu ${r.status}` };
}

/**
 * Os avisos das operárias do ciclo pelas referências do origin
 * (`refs/conducao-aviso/<ciclo>/T<k>/<n>`, VEGA-37 T17): por referência, o sha e
 * a linha (o subject do commit de aviso). Objeto que não está aqui é buscado
 * para uma referência temporária, apagada em seguida — lido, nunca adotado.
 * Nunca lança: origin mudo sai `{ erro }`, aviso ilegível sai com `erro` na linha.
 */
export function avisosDasOperarias(repo, ciclo) {
  const prefixo = `refs/conducao-aviso/${ciclo}/`;
  const ls = tentarGit(repo, ["ls-remote", "origin", `${prefixo}*`]);
  if (ls.status !== 0) return { erro: ls.erro.split("\n").at(-1) || `git ls-remote saiu ${ls.status}`, avisos: [] };
  const avisos = [];
  for (const l of ls.saida.split("\n")) {
    const [sha, ref] = l.split("\t");
    const m = /^([^/]+)\/(\d+)$/.exec(ref?.startsWith(prefixo) ? ref.slice(prefixo.length) : "");
    if (!sha || !m) continue;
    let local = tentarGit(repo, ["cat-file", "-e", `${sha}^{commit}`]).status === 0;
    if (!local) {
      const temp = `refs/conducao-retomar/${ciclo}/aviso/${m[1]}/${m[2]}`;
      const f = tentarGit(repo, ["fetch", "--no-tags", "--quiet", "origin", `+${ref}:${temp}`]);
      tentarGit(repo, ["update-ref", "-d", temp]);
      local = f.status === 0 && tentarGit(repo, ["cat-file", "-e", `${sha}^{commit}`]).status === 0;
    }
    const linha = local ? tentarGit(repo, ["log", "-1", "--format=%s", sha]) : null;
    avisos.push({ task: m[1], tentativa: Number(m[2]), ref, sha, ...(linha?.status === 0 ? { linha: linha.saida } : { linha: null, erro: "aviso não buscado do origin" }) });
  }
  avisos.sort((a, b) => Number(a.task.slice(1)) - Number(b.task.slice(1)) || a.tentativa - b.tentativa);
  return { avisos };
}

/** Roda o `gh` sem shell, com prazo; JSON ou `{ erro }`. */
function ghJson(repo, args) {
  try {
    return { valor: JSON.parse(execFileSync("gh", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 20_000 })) };
  } catch (e) {
    return { erro: String(e.stderr ?? e.message).trim().split("\n").at(-1) || e.code || "gh falhou" };
  }
}

/**
 * O último CI da proposta do ramo (VEGA-37 T17), pelo `gh`: a proposta e o run
 * mais recente do sha para que ela aponta. Não decide veredito — `conclusion`
 * sozinho não é veredito; quem lê o run por dentro é o `ci` do laço. Projeto
 * sem CI (`ci: false`, o mesmo modo da T9) sai com o pulo. Nunca lança.
 */
export function ciDaProposta({ repo, ramo, ciclo = null }) {
  let temCi = true;
  try {
    temCi = adaptador.lerAdaptador(repo).ci !== false;
  } catch {
    // declaração ilegível: segue como projeto com CI, e o gh diz o resto.
  }
  if (!temCi) return { pulo: "projeto-sem-ci" };
  // Ciclo sem ramo (`semRamo`): não há proposta de onde ler CI.
  if (ciclo && adaptador.modoDoCiclo(repo, ciclo).semRamo) return { pulo: "ciclo-sem-ramo" };
  if (!ramo) return { erro: "HEAD destacado: sem ramo, sem proposta" };
  const pr = ghJson(repo, ["pr", "view", ramo, "--json", "number,state,headRefOid,mergeStateStatus"]);
  if (pr.erro) return { erro: `gh pr view ${ramo}: ${pr.erro}` };
  const proposta = { numero: pr.valor.number ?? null, state: pr.valor.state ?? null, headRefOid: pr.valor.headRefOid ?? null, mergeStateStatus: pr.valor.mergeStateStatus ?? null };
  if (!proposta.headRefOid) return { proposta, run: null };
  const runs = ghJson(repo, ["run", "list", "--commit", proposta.headRefOid, "--limit", "20", "--json", "databaseId,headSha,status,conclusion,createdAt,workflowName"]);
  if (runs.erro) return { proposta, erro: `gh run list: ${runs.erro}` };
  const run = (Array.isArray(runs.valor) ? runs.valor : []).toSorted((a, b) => Date.parse(b.createdAt ?? "") - Date.parse(a.createdAt ?? ""))[0] ?? null;
  return { proposta, run, leitura: "conclusion não é veredito: o ci do laço lê o run por dentro" };
}

/**
 * Estado da condução reconstruído só do git local (marcas no ramo e
 * referências `refs/conducao-local/…`), conferido contra o origin. O origin
 * nunca é fonte: referência dele que diverge da local é relatada, nunca
 * buscada nem adotada (§5 do plano de origem da condução).
 *
 * Partida da herdeira (VEGA-37 T17, AC-VEGA37-8): o `retomar` também devolve a
 * nota de passagem mais recente (`nota`), os avisos das operárias pelas
 * referências (`avisos`) e o último CI da proposta (`ci`, pelo `lerCi`) — o que
 * a herdeira precisa para seguir sem ler a conversa da anterior.
 */
export function retomar({ repo, ciclo, lerCi = ciDaProposta }) {
  const head = git(repo, ["rev-parse", "HEAD"]).trim();
  let ramo = null;
  try {
    ramo = git(repo, ["symbolic-ref", "--short", "-q", "HEAD"]).trim() || null;
  } catch {
    ramo = null;
  }
  const marcas = lerMarcas(repo, "HEAD", ciclo);
  const locais = lerRefsLocais(repo, ciclo);
  const trazidas = gitConducao.lerTrazidas(repo, ciclo);
  const estado = estadoDasTasks(marcas, locais, trazidas);
  const autorizadas = [...new Set(marcas.filter((m) => m.tipo === "autorizada").map((m) => m.fase))];
  const porNum = (a, b) => Number(a.slice(1)) - Number(b.slice(1));

  const divergencias = [];
  let origin;
  try {
    origin = lerRefsOrigin(repo, ciclo);
  } catch (e) {
    divergencias.push({ tipo: "origin-inacessivel", detalhe: String(e.stderr ?? e.message).trim().split("\n")[0] });
  }
  if (origin) {
    const own = isNewMode(repo, ciclo) ? linePhase(repo, ciclo) : null;
  const copiaRef = own ? lineRef(ciclo, own) : `refs/conducao/${ciclo}/copia`;
    const copia = origin.get(copiaRef) ?? null;
    if (!copia && autorizadas.length) divergencias.push({ tipo: "copia-ausente", ref: copiaRef, local: head });
    else if (copia && copia !== head)
      divergencias.push({
        tipo: "copia-diverge",
        ref: copiaRef,
        origin: copia,
        local: head,
        // true: o origin tem commit da condução que o ramo local não tem.
        originAFrente: ancestral(repo, head, copia),
      });
    const prefixoLocal = `refs/conducao-local/${ciclo}/`;
    const vistos = new Set();
    for (const r of locais) {
      const nomeOrigin = `refs/conducao/${ciclo}/${r.ref.slice(prefixoLocal.length)}`;
      vistos.add(nomeOrigin);
      const sha = origin.get(nomeOrigin);
      if (!sha) divergencias.push({ tipo: "so-local", ref: r.ref, local: r.sha });
      else if (sha !== r.sha) divergencias.push({ tipo: "tentativa-diverge", ref: r.ref, origin: sha, local: r.sha });
    }
    for (const [nome, sha] of origin)
      if (nome !== copiaRef && !vistos.has(nome)) divergencias.push({ tipo: "so-no-origin", ref: nome, origin: sha });
  }

  return {
    acao: "retomar",
    ciclo,
    head,
    ramo,
    autorizadas,
    feitas: [...estado.feitas].sort(porNum),
    recusadas: [...estado.recusadas].sort(porNum),
    emVoo: [...estado.emVoo.values()]
      .sort((a, b) => porNum(a.task, b.task))
      .map((r) => ({ task: r.task, tentativa: r.tentativa, ref: r.ref, sha: r.sha, nonce: r.nonce })),
    trazidas: [...estado.trazidas.values()]
      .sort((a, b) => porNum(a.task, b.task))
      // D-VEGA20-26: o que a trazida trouxe de fora dos Outputs e se alterou o canonico, lidos do registro.
      .map((r) => ({
        task: r.task,
        tentativa: r.tentativa,
        ref: r.ref,
        ponta: r.ponta,
        nonce: r.nonce,
        ...(r.foraDosOutputs !== undefined ? { foraDosOutputs: r.foraDosOutputs } : {}),
        ...(r.canonicoAlterado !== undefined ? { canonicoAlterado: r.canonicoAlterado } : {}),
      })),
    // D-VEGA20-26: o relato das tasks já conferidas, lido da marca `conferida` (o registro `trazida` foi apagado).
    conferidas: relatosConferidos(marcas).sort((a, b) => porNum(a.task, b.task)),
    // Relato ilegível nunca vira null calado: cada um nomeia a trazida ou a marca de onde veio.
    avisosDoRelato: avisosDoRelato([...estado.trazidas.values()], relatosConferidos(marcas)),
    // VEGA-20 T19: as paradas que seguiram sozinhas pela calibração, com a linha do relato.
    aposentadas: lerAposentadas(repo, "HEAD", ciclo).map((a) => ({ ...a, relato: linhaDaAposentada(a) })),
    falhas: Object.fromEntries([...estado.falhas].sort(([a], [b]) => porNum(a, b))),
    falhasAmbiente: Object.fromEntries([...estado.falhasAmbiente].sort(([a], [b]) => porNum(a, b))),
    falhasPergunta: Object.fromEntries([...estado.falhasPergunta].sort(([a], [b]) => porNum(a, b))),
    conduzir: faseAConduzir(marcas, fasesDoPlano(repo, ciclo)),
    divergencias,
    nota: notaMaisRecente(repo, marcas),
    avisos: avisosDasOperarias(repo, ciclo),
    ci: (() => {
      try {
        return lerCi({ repo, ramo, ciclo });
      } catch (e) {
        return { erro: e.message };
      }
    })(),
  };
}

/** As marcas `conferida` que levam o relato da trazida (D-VEGA20-26): `{ task, sha, foraDosOutputs, canonicoAlterado }`. */
function relatosConferidos(marcas) {
  return marcas
    .filter((m) => m.tipo === "conferida" && gitConducao.TRAILERS_DO_RELATO.some((k) => m.trailers?.[k] !== undefined))
    .map((m) => {
      const r = gitConducao.relatoDosTrailers(m.trailers);
      return {
        task: m.task,
        sha: m.sha,
        ...(r.foraDosOutputs !== undefined ? { foraDosOutputs: r.foraDosOutputs } : {}),
        ...(r.canonicoAlterado !== undefined ? { canonicoAlterado: r.canonicoAlterado } : {}),
      };
    });
}

/** Um aviso por relato ilegível (`null`), nomeando a trazida pela referência ou a marca `conferida` pelo sha. */
function avisosDoRelato(trazidas, conferidas) {
  const out = [];
  const campos = [["foraDosOutputs", "Conducao-Fora-Dos-Outputs"], ["canonicoAlterado", "Conducao-Canonico-Alterado"]];
  for (const r of trazidas)
    for (const [campo, trailer] of campos)
      if (r[campo] === null) out.push({ task: r.task, tentativa: r.tentativa, trazida: r.ref, trailer, detalhe: `${trailer} ilegível na trazida ${r.ref}: o relato dela não se lê` });
  for (const c of conferidas)
    for (const [campo, trailer] of campos)
      if (c[campo] === null) out.push({ task: c.task, conferida: c.sha, trailer, detalhe: `${trailer} ilegível na marca conferida ${c.sha.slice(0, 8)} da ${c.task}` });
  return out;
}

/** Ids das fases do plano no HEAD, ou `null` quando o plano (ou o adaptador) não se lê aqui. */
function fasesDoPlano(repo, ciclo) {
  try {
    return lerPlanoNoCommit(repo, "HEAD", ciclo).plano.fases.map((f) => f.id);
  } catch {
    return null;
  }
}

/**
 * A fase que a condutora que retoma conduz, só pelas marcas (VEGA-37 T11,
 * D-VEGA37-7, AC-VEGA37-9). A marca `Conducao-Encerrada` e a autorização são
 * as mesmas nos dois modelos: um ciclo que a condutora do modelo antigo
 * encerrou esperando a maestra criar a seguinte segue aqui na fase seguinte,
 * sem maestra — quem roda o `retomar` é a condutora nova, e o `proximo` dela
 * pede (ou herda) a autorização da fase. A autorização herdada que a maestra
 * gravou (`Conducao-Origem: ciclo`) conta como qualquer autorização.
 *
 * `fases` é a ordem do plano; `null` (plano ou adaptador ilegível, como o do
 * ramo sob o motor de `main`, D-VEGA37-26) cai na ordem numérica das marcas,
 * com `fonte: "marcas"`. Devolve `{ fase, situacao, fonte, depoisDe }`:
 * `situacao` `fase-aberta` (autorizada e não encerrada) · `fase-seguinte`
 * (ainda sem autorização) · `fechamento` (todas encerradas, ou o ciclo) ·
 * `sem-marca` (nenhuma fase autorizada nem encerrada: `fase` é a primeira do
 * plano, ou `null` sem ele).
 */
export function faseAConduzir(marcas, fases = null) {
  const encerradas = new Set(marcas.filter((m) => m.tipo === "encerrada").map((m) => m.fase));
  const autorizadas = new Set(marcas.filter((m) => m.tipo === "autorizada").map((m) => m.fase));
  const fonte = fases ? "plano" : "marcas";
  const num = (f) => Number(f.slice(1));
  const encerradasDeFase = [...encerradas].filter((f) => f !== "ciclo").sort((a, b) => num(a) - num(b));
  const depoisDe = encerradasDeFase.at(-1) ?? null;
  if (encerradas.has("ciclo")) return { fase: "fechamento", situacao: "fechamento", fonte, depoisDe };
  const ordem = fases ?? [...new Set([...autorizadas, ...encerradas])].sort((a, b) => num(a) - num(b));
  // Fases antes da primeira com marca ficaram fora da condução (feitas à mão), como o `iPrimeira` de regras.mjs.
  const iPrimeira = ordem.findIndex((f) => autorizadas.has(f) || encerradas.has(f));
  const aberta = ordem.slice(Math.max(iPrimeira, 0)).find((f) => !encerradas.has(f));
  if (!autorizadas.size && !encerradas.size) return { fase: fases?.[0] ?? null, situacao: "sem-marca", fonte, depoisDe };
  if (aberta) return { fase: aberta, situacao: autorizadas.has(aberta) ? "fase-aberta" : "fase-seguinte", fonte, depoisDe };
  // Sem plano, a fase depois da última encerrada é a seguinte pelo número; com plano, não há outra.
  if (!fases) return { fase: `F${num(depoisDe) + 1}`, situacao: "fase-seguinte", fonte, depoisDe };
  return { fase: "fechamento", situacao: "fechamento", fonte, depoisDe };
}

// ── auditar ──────────────────────────────────────────────────────────────────

const VERIFICACOES = new Set(["verde", "declarada-pos-merge", "manual"]);
/** `Conducao-Executor` de task feita por quem conduz: `condutora`, e `maestra` de commit antigo (D-VEGA26-21). */
const EXECUTORES_CONDUTORA = new Set(["condutora", "maestra"]);
const PUBLICACOES = new Set(["feita", "nao-se-aplica"]);

/** Nota de pré-condições da T17: `ciclo_conduzido: <id>` e `ramo: <ramo>`, uma por linha. */
export function lerNota(texto) {
  const campo = (nome) => new RegExp(`^${nome}:[ \\t]*(\\S+)[ \\t]*$`, "m").exec(texto)?.[1] ?? null;
  return { ciclo: campo("ciclo_conduzido"), ramo: campo("ramo") };
}

/**
 * Confere o rastro de um ciclo conduzido nos commits do ramo — nunca na
 * referência de abertura, que a T10 apaga. Conduzidas são as fases com marca
 * de autorização; as anteriores (a F0 feita à mão) ficam fora e a saída o
 * declara. Regras por task conduzida: um commit `Conducao: T<k> conferida`
 * com os trailers da T10 (`manual` em task de estação workstation, sem sha
 * nem sessão de filha; `Conducao-Executor: condutora` com a sessão de quem
 * conduz em task de estação condutora — `maestra`, o valor antigo do trailer,
 * segue aceito em commit antigo), depois das conferências das tasks de `**Inputs:**` e
 * depois da marca da própria fase.
 *
 * Sem a nota (T22): `ciclo` e `ref` direto — a nota da T17 mora só na worktree
 * do ciclo de origem da condução e o ramo do conduzido some no fechamento (`refs/pull/<N>/head`
 * fica). `exigirFases` e `exigirEncerramentos` viram violação quando falta a
 * marca de autorização da fase ou a `Conducao-Encerrada` pedida.
 */
export function auditar({ repo, nota = null, ciclo: cicloPedido = null, ref: refPedida = null, exigirFases = [], exigirEncerramentos = [] }) {
  let ciclo = cicloPedido;
  let ramo = null;
  let ref = refPedida;
  if (nota) {
    ({ ciclo, ramo } = lerNota(readFileSync(nota, "utf8")));
    if (!ciclo || !ramo)
      throw new ErroPlano("nota-incompleta", `${nota} sem ${!ciclo ? "ciclo_conduzido:" : "ramo:"} — a nota é a da T17`);
    ref = `refs/heads/${ramo}`;
  } else if (!ciclo || !ref) throw new ErroPlano("uso", "auditar exige --nota <arquivo> ou --ciclo <id> --ref <ref>");
  for (const f of exigirFases) if (!/^F\d{1,2}$/.test(f)) throw new ErroPlano("uso", `--exigir-fases: ${JSON.stringify(f)} não é F<n>`);
  for (const f of exigirEncerramentos)
    if (!/^(F\d{1,2}|ciclo)$/.test(f)) throw new ErroPlano("uso", `--exigir-encerramentos: ${JSON.stringify(f)} não é F<n> nem ciclo`);
  const ponta = revParse(repo, ref);
  if (!ponta) throw new ErroPlano("ramo-ausente", `${ref} não existe em ${repo}`);

  const marcas = lerMarcas(repo, ref, ciclo);
  const autorizacoes = marcas.filter((m) => m.tipo === "autorizada");
  const conferidas = marcas.filter((m) => m.tipo === "conferida");
  const encerramentos = [...new Set(marcas.filter((m) => m.tipo === "encerrada").map((m) => m.fase))];
  // Exigências da chamada (T22): fase pedida sem marca de autorização e
  // encerramento pedido sem a marca `Conducao-Encerrada` saem como violação.
  const fasesAutorizadas = new Set(autorizacoes.map((m) => m.fase));
  const exigidas = [
    ...exigirFases.filter((f) => !fasesAutorizadas.has(f)).map((f) => ({ fase: f, regra: "fase-nao-conduzida" })),
    ...exigirEncerramentos.filter((f) => !encerramentos.includes(f)).map((f) => ({ fase: f, regra: "encerramento-ausente" })),
  ];
  const base = { acao: "auditar", ciclo, ramo, ref, ponta, encerramentos };
  if (!conferidas.length)
    return { ...base, plano: null, violacoes: [{ regra: "sem-conferencia", detalhe: `${ref} não tem nenhum commit de conferência` }, ...exigidas] };
  if (!autorizacoes.length)
    return { ...base, plano: null, violacoes: [{ regra: "sem-autorizacao", detalhe: `${ref} tem conferência sem marca de fase autorizada` }, ...exigidas] };

  const { blob, plano } = lerPlanoCongelado(repo, ciclo, autorizacoes.at(-1));
  const pos = (m) => marcas.indexOf(m);
  const autorizadaEm = new Map();
  for (const m of autorizacoes) if (!autorizadaEm.has(m.fase)) autorizadaEm.set(m.fase, pos(m));
  const conferidaDe = new Map();
  for (const m of conferidas) if (!conferidaDe.has(m.task)) conferidaDe.set(m.task, m);
  // VEGA-38 T55: a pendente vale só superada; quem julga a publicação é então a última conferida.
  const latestOf = new Map(conferidas.map((m) => [m.task, m]));

  const conduzidas = plano.fases.filter((f) => autorizadaEm.has(f.id));
  const conduzidasIds = new Set(conduzidas.map((f) => f.id));
  const tasksConduzidas = new Set(conduzidas.flatMap((f) => f.tasks));
  // A declaração do adaptador só é lida se alguma conferência dispensou publicação.
  let decl = null;
  const declaracao = () => (decl ??= adaptador.lerAdaptador(repo));
  const violacoes = [];
  const tasks = [];
  for (const f of conduzidas)
    for (const id of f.tasks) {
      const t = plano.porId.get(id);
      const c = conferidaDe.get(id);
      if (!c) {
        violacoes.push({ task: id, fase: f.id, regra: "sem-conferencia" });
        continue;
      }
      const tr = c.trailers;
      const verif = tr["Conducao-Verificacao"] ?? null;
      tasks.push({ task: id, fase: f.id, conferida: c.sha, verificacao: verif });
      const faltando = ["Conducao-Task", "Conducao-Verificacao", "Conducao-Publicacao"];
      const pelaCondutora = EXECUTORES_CONDUTORA.has(tr["Conducao-Executor"]);
      // Re-plano da maestra (VEGA-39 T21, defeito 7 do LABS-23): a marca que cita `Replano-Pergunta`
      // não tem filha nem sessão de maestra a provar; os trailers comuns seguem cobrados.
      const replanoDaMaestra = Boolean(tr["Replano-Pergunta"]);
      // Task adotada (hotfix vega-adota-ciclo-manual): feita à mão antes do laço, sem filha, sem
      // Verificação nem publicação pelo laço — a marca prova o commit dela, não o que ele não rodou.
      // Só com prova: o sha do trailer é ancestral da marca e o subject dele é desta task, e a marca
      // vem antes da primeira autorização (a adoção grava ali; no meio do laço, não é adoção).
      const valorDaAdocao = tr[gitConducao.TRAILER_DA_ADOCAO];
      const adotada =
        valorDaAdocao !== undefined && pos(c) < pos(autorizacoes[0]) && gitConducao.provaDaAdocao(repo, ciclo, t, c.sha, valorDaAdocao);
      if (valorDaAdocao !== undefined && !adotada) violacoes.push({ task: id, regra: "adotada-sem-prova", valor: valorDaAdocao, sha: c.sha });
      const daAdocao = (v) => adotada && v === gitConducao.VERIFICACAO_DA_ADOCAO;
      if (replanoDaMaestra || adotada) {
        // nada além dos comuns
      } else if (pelaCondutora) faltando.push("Conducao-Sessao-Maestra");
      else if (verif !== "manual") faltando.push("Conducao-Sha-Filha", "Conducao-Sessao-Filha", "Conducao-Nonce");
      const ausentes = faltando.filter((k) => !tr[k]);
      if (ausentes.length) violacoes.push({ task: id, regra: "trailers-ausentes", trailers: ausentes, sha: c.sha });
      if (tr["Conducao-Task"] && tr["Conducao-Task"] !== id)
        violacoes.push({ task: id, regra: "trailer-task-diverge", valor: tr["Conducao-Task"], sha: c.sha });
      if (verif && !VERIFICACOES.has(verif) && !daAdocao(verif)) violacoes.push({ task: id, regra: "verificacao-invalida", valor: verif, sha: c.sha });
      const last = latestOf.get(id);
      const superseding = [c, last].some((m) => m.trailers["Conducao-Publicacao"] === "pendente") ? last : c;
      const publ = superseding.trailers["Conducao-Publicacao"];
      if (publ === "pendente") violacoes.push({ task: id, regra: "publicacao-pendente", sha: superseding.sha });
      else if (publ && !PUBLICACOES.has(publ) && !daAdocao(publ)) violacoes.push({ task: id, regra: "publicacao-invalida", valor: publ, sha: superseding.sha });
      // Task que o plano liga a publicação só fecha `nao-se-aplica` com a
      // dispensa do operador (ruling 18.7, T18): o trailer com o papel (T16),
      // ou, em commit antigo, a frase legada que o adaptador declara. A publicação
      // que o plano põe no Pós-merge do fechamento dispensa-se pelo próprio plano, e só
      // com a linha do motivo no corpo citando a declaração do plano congelado, verbatim.
      if (publ === "nao-se-aplica" && t.publicacao.length) {
        const corpo = git(repo, ["log", "-1", "--format=%B", superseding.sha]);
        const peloPlano =
          !publicaNaConducao(t) && corpo.split("\n").some((l) => l === motivoDaDispensaPeloPlano(t));
        if (!peloPlano && !adaptador.dispensouPublicacao(declaracao(), { trailers: superseding.trailers, corpo }))
          violacoes.push({ task: id, regra: "nao-se-aplica-sem-sim", publicacao: t.publicacao, sha: c.sha });
      }
      if (t.estacao === "workstation" && verif !== "manual" && !adotada)
        violacoes.push({ task: id, regra: "workstation-sem-manual", valor: verif, sha: c.sha });
      if (!adotada && (t.estacao === "condutora") !== pelaCondutora)
        violacoes.push({ task: id, regra: pelaCondutora ? "maestra-fora-da-estacao" : "maestra-sem-executor", estacao: t.estacao, sha: c.sha });
      // A adoção grava as conferências antes da autorização (é ela que fecha a adoção).
      if (!adotada && pos(c) < autorizadaEm.get(f.id))
        violacoes.push({ task: id, regra: "conferencia-antes-da-autorizacao", fase: f.id, sha: c.sha });
      // Task desfeita e refeita vale pela conferência da entrega refeita; só reconferir (publicação,
      // conserto) não muda a ordem (D-VEGA47-32).
      const desfeita = marcas.findLast((m) => m.tipo === "desfeita" && m.task === id);
      const entregue = (desfeita && conferidas.find((m) => m.task === id && pos(m) > pos(desfeita))) ?? c;
      for (const d of t.deps) {
        if (!tasksConduzidas.has(d)) continue;
        const cd = conferidaDe.get(d);
        if (cd && pos(cd) > pos(entregue)) violacoes.push({ task: id, regra: "conferida-antes-da-dependencia", dependencia: d, sha: entregue.sha });
      }
    }

  return {
    ...base,
    plano: blob,
    conduzidas: [...conduzidasIds],
    foraDaConducao: {
      fases: plano.fases.filter((f) => !conduzidasIds.has(f.id)).map((f) => f.id),
      motivo: "sem marca de fase autorizada — feitas à mão, fora da auditoria",
    },
    tasks,
    violacoes: [...violacoes, ...exigidas],
  };
}

// ── CI da proposta (T14) ─────────────────────────────────────────────────────

/** Folga de relógio entre a hora anotada do push e o `createdAt` do run. */
const FOLGA_RELOGIO_MS = 60_000;

/**
 * Decide o que o CI da proposta diz depois do push de fim de fase. Puro: os
 * runs (`gh run list --json databaseId,headSha,status,conclusion,createdAt,workflowName`)
 * e a proposta (`gh pr view --json number,state,mergeable,mergeStateStatus,headRefOid`)
 * vêm da maestra.
 *
 * - proposta que não aponta para o sha empurrado ⇒ `avisar`, `proposta-desalinhada`;
 * - nenhum run do sha nascido depois do push, dentro do prazo ⇒ `esperar`;
 * - nenhum run depois do prazo ⇒ `avisar`, `sem-run`, com o estado de
 *   mesclagem — proposta `CONFLICTING` não gera run e o required check fica
 *   pendente para sempre, sem vermelho (`veredito-de-ci.md` item 1);
 * - run em curso ⇒ `esperar`;
 * - todos terminados ⇒ `ler-run`: `conclusion` não é veredito (item 5, step com
 *   `continue-on-error` sai `success`), então a saída manda ler por dentro.
 */
export function decidirCi({ pushEm, runs, pr, agora = null, sha = null, prazoMin = BOTOES.prazoRunCiMin, veredito = vereditoDoCi() }) {
  const tPush = Date.parse(pushEm ?? "");
  if (Number.isNaN(tPush)) throw new ErroPlano("uso", `ci: --push-em inválido: ${pushEm}`);
  const tAgora = agora === null ? Date.now() : Date.parse(agora);
  if (Number.isNaN(tAgora)) throw new ErroPlano("uso", `ci: --agora inválido: ${agora}`);
  if (!Array.isArray(runs)) throw new ErroPlano("uso", "ci: --runs deve ser uma lista JSON");
  if (!pr || typeof pr !== "object" || Array.isArray(pr)) throw new ErroPlano("uso", "ci: --pr deve ser um objeto JSON");

  const alvo = sha ?? pr.headRefOid ?? null;
  const mesclagem = {
    proposta: pr.number ?? null,
    state: pr.state ?? null,
    mergeable: pr.mergeable ?? null,
    mergeStateStatus: pr.mergeStateStatus ?? null,
    headRefOid: pr.headRefOid ?? null,
  };
  const base = { pushEm: new Date(tPush).toISOString(), sha: alvo, prazoMin, mesclagem };
  const casaSha = (a, b) => !!a && !!b && (a.startsWith(b) || b.startsWith(a));

  if (sha && pr.headRefOid && !casaSha(sha, pr.headRefOid))
    return {
      acao: "avisar",
      veredito: "proposta-desalinhada",
      ...base,
      aviso: `a proposta aponta para ${pr.headRefOid.slice(0, 8)}, não para o ${sha.slice(0, 8)} empurrado — empurrar antes de ler veredito`,
    };

  const dePush = runs.filter(
    (r) => (!alvo || casaSha(r.headSha ?? "", alvo)) && Date.parse(r.createdAt ?? "") >= tPush - FOLGA_RELOGIO_MS,
  );
  if (!dePush.length) {
    const prazoEm = tPush + prazoMin * 60_000;
    if (tAgora < prazoEm) return { acao: "esperar", motivo: "run-nao-nasceu", ...base, ate: new Date(prazoEm).toISOString() };
    const minutos = Math.floor((tAgora - tPush) / 60_000);
    const porque =
      pr.mergeable === "CONFLICTING"
        ? "a proposta está CONFLICTING, e proposta em conflito não gera run (§Veredito de CI item 1) — resolver o conflito e empurrar"
        : pr.state && pr.state !== "OPEN"
          ? `a proposta está ${pr.state}, não OPEN`
          : `mergeable=${pr.mergeable ?? "?"}, mergeStateStatus=${pr.mergeStateStatus ?? "?"}`;
    return {
      acao: "avisar",
      veredito: "sem-run",
      ...base,
      minutosDesdePush: minutos,
      aviso: `nenhum run do CI ${minutos} min depois do push (prazo ${prazoMin} min): ${porque}`,
    };
  }
  const emCurso = dePush.filter((r) => r.status !== "completed");
  if (emCurso.length) return { acao: "esperar", motivo: "run-em-curso", ...base, runs: emCurso.map((r) => r.databaseId ?? null) };
  return {
    acao: "ler-run",
    ...base,
    runs: dePush.map((r) => ({ id: r.databaseId ?? null, workflow: r.workflowName ?? null, conclusion: r.conclusion ?? null })),
    lerPorDentro: dePush.map((r) => `gh run view ${r.databaseId} --log`),
    aviso: veredito,
  };
}

/** Aviso do `ler-run` sem adaptador que diga onde mora o veredito do CI. */
const VEREDITO_PADRAO = "`conclusion` não é veredito: ler o run por dentro antes de avisar o operador";

/**
 * Onde mora o veredito do CI do projeto (`ci.veredito` do código do adaptador
 * de `repo`; sem `repo`, o da árvore do núcleo); ilegível ⇒ o padrão, com o
 * erro no stderr (o veredito sai igual, mas a falha do adaptador não some).
 */
function vereditoDoCi(repo = null) {
  try {
    return (repo ? adaptador.codigoDoAdaptador(repo) : adaptador.codigoDoNucleo()).ci?.veredito ?? VEREDITO_PADRAO;
  } catch (e) {
    process.stderr.write(`conducao: ci.veredito ilegível, vale o padrão — ${e.codigo ?? e.name}: ${e.message}\n`);
    return VEREDITO_PADRAO;
  }
}

const COMENTARIO_YAML = /(^|\s)#.*$/;

/** Lista YAML inline `[a, "b"]`, escalar, ou bloco `- a` logo abaixo da chave. */
function listaYaml(linhas, i, valorInline) {
  const limpa = (x) => x.trim().replace(/^["']|["']$/g, "");
  const v = valorInline.trim();
  if (v.startsWith("[")) return v.replace(/^\[|\]$/g, "").split(",").map(limpa).filter(Boolean);
  if (v) return [limpa(v)];
  const out = [];
  for (let j = i + 1; j < linhas.length; j++) {
    const m = linhas[j].match(/^\s*-\s+(.*)$/);
    if (m) out.push(limpa(m[1]));
    else if (linhas[j].trim()) break;
  }
  return out;
}

/**
 * O gatilho `push` de um workflow: `null` sem push; `{ soMain, branches }` com
 * push. `soMain` só quando `branches` é exatamente `[main]`, sem `tags` nem
 * `branches-ignore` — qualquer outra forma dispara em push fora de `main`.
 */
export function gatilhoDePush(texto) {
  const linhas = texto.split(/\r?\n/).map((l) => l.replace(COMENTARIO_YAML, "").replace(/\s+$/, ""));
  const reOn = /^["']?(on|true)["']?:/;
  const iOn = linhas.findIndex((l) => reOn.test(l));
  if (iOn < 0) return null;
  const inline = linhas[iOn].replace(/^["']?(on|true)["']?:\s*/, "");
  if (inline) return listaYaml(linhas, iOn, inline).includes("push") ? { soMain: false, branches: null } : null;
  let iPush = -1;
  let indPush = 0;
  for (let j = iOn + 1; j < linhas.length; j++) {
    const l = linhas[j];
    if (!l.trim()) continue;
    if (/^\S/.test(l)) break;
    const m = l.match(/^(\s+)(?:-\s+)?push:?\s*$/) ?? l.match(/^(\s+)push:(.*)$/);
    if (m) {
      iPush = j;
      indPush = m[1].length;
      break;
    }
  }
  if (iPush < 0) return null;
  const chaves = {};
  for (let j = iPush + 1; j < linhas.length; j++) {
    const l = linhas[j];
    if (!l.trim()) continue;
    if (l.match(/^(\s*)/)[1].length <= indPush) break;
    const m = l.match(/^\s*([\w-]+):\s*(.*)$/);
    if (m) chaves[m[1]] = listaYaml(linhas, j, m[2]);
  }
  const branches = chaves.branches ?? null;
  const soMain = !!branches?.length && branches.every((b) => b === "main") && !chaves.tags && !chaves["branches-ignore"];
  return {
    soMain,
    branches,
    ...(chaves.tags ? { tags: chaves.tags } : {}),
    ...(chaves["branches-ignore"] ? { branchesIgnore: chaves["branches-ignore"] } : {}),
  };
}

/** Linhas (1-based), fora de comentário, que leem `secrets.X` ou `secrets[…]`. */
function linhasComSecrets(texto) {
  const out = [];
  texto.split(/\r?\n/).forEach((l, i) => {
    if (/\bsecrets\s*(\.|\[)/.test(l.replace(COMENTARIO_YAML, ""))) out.push(i + 1);
  });
  return out;
}

/**
 * `conferir-workflows`: workflow com gatilho `push` que dispara fora de `main`
 * e lê `secrets.` deixa o push da filha (ramo ou `refs/conducao/*`) rodar
 * código com segredo do repositório. Sai 1 com qualquer um (§2.2#16 do
 * plano de origem da condução).
 */
export function conferirWorkflows({ repo }) {
  const pasta = path.join(repo, ".github", "workflows");
  if (!existsSync(pasta)) return { acao: "workflows", ok: true, conferidos: [], violacoes: [] };
  const conferidos = [];
  const violacoes = [];
  for (const nome of readdirSync(pasta).filter((n) => /\.ya?ml$/.test(n)).sort()) {
    const arquivo = `.github/workflows/${nome}`;
    const texto = readFileSync(path.join(pasta, nome), "utf8");
    const push = gatilhoDePush(texto);
    const secrets = linhasComSecrets(texto);
    conferidos.push({ arquivo, push: push ? (push.soMain ? "main" : "fora-de-main") : "sem-push", secrets: secrets.length });
    if (push && !push.soMain && secrets.length)
      violacoes.push({ arquivo, branches: push.branches, ...(push.tags ? { tags: push.tags } : {}), linhasSecrets: secrets });
  }
  return { acao: "workflows", ok: violacoes.length === 0, conferidos, violacoes };
}

// ── CLI ──────────────────────────────────────────────────────────────────────

function flag(argv, nome) {
  const i = argv.indexOf(nome);
  return i >= 0 ? argv[i + 1] : undefined;
}

/** `--modelo <id>`: sem valor proprio (ausente ou a flag seguinte), nulo — nunca outra flag no recibo. */
function modeloDaFlag(argv) {
  const v = flag(argv, "--modelo");
  return typeof v === "string" && v.trim() && !v.startsWith("--") ? v.trim() : null;
}

/**
 * `{ valor }` ou `{ erro }` — nunca lança (T17, 20-a): arquivo ausente ou JSON
 * ilegível é problema da entrada, que vira `perguntar entrada-invalida`, não
 * exceção com pilha (exit 2).
 */
function lerEntrada(valor, nome) {
  if (valor === undefined) return { valor: {} };
  let txt;
  try {
    txt = /^\s*[[{]/.test(valor) ? valor : readFileSync(valor, "utf8");
  } catch (e) {
    return { erro: `${nome}: arquivo ilegível (${e.code ?? e.message}): ${valor}` };
  }
  try {
    return { valor: JSON.parse(txt) };
  } catch (e) {
    return { erro: `${nome}: JSON ilegível (${e.message})` };
  }
}

const TASK_DA_PERGUNTA_RE = /^T\d{1,3}$/;

/**
 * A pergunta de publicação, montada pelo script (VEGA-38 T68): quem conduz a abre byte a byte. Com
 * `task`, a publicação dela por extenso e as três opções; sem, manter ou retirar a liberação.
 */
export function perguntaDePublicacao({ repo, ciclo, task = null }) {
  const base = { acao: "pergunta-de-publicacao", ciclo, ponteiro: `${PONTEIRO_DA_PUBLICACAO}${ciclo}`, liberada: Boolean(liberacaoVigente({ repo, ciclo })) };
  if (task === null) return { ...base, titulo: `Liberação das próximas publicações de ${ciclo}`, opcoes: opcoesDaRetirada(ciclo) };
  const t = lerPlanoNoCommit(repo, "HEAD", ciclo).plano.porId.get(task);
  if (!t) throw new ErroPlano("task-ausente", `${task} não está no plano de HEAD`);
  if (!t.publicacao.length) throw new ErroPlano("publicacao-fora-do-plano", `${task} não cita publicação no plano`);
  const alvos = t.outputs.length ? ` Arquivos: ${t.outputs.join(", ")}.` : "";
  return { ...base, task, titulo: `Publicar ${task}: ${t.publicacao.join(", ")}`, contexto: `${t.publicacaoDeclarada ?? t.publicacao.join(", ")}.${alvos}`, opcoes: opcoesDaPublicacao(ciclo, t) };
}

const VERBOS_GIT = new Set([
  "autorizar-fase",
  "autorizar-ciclo",
  "abrir",
  "trazer",
  "regravar-consentimentos",
  "arquivos-da-tentativa",
  "conferir-carimbo",
  "registrar-conferencia",
  "corrigir-sessao",
  "marcar",
  "tomar",
  "entregar",
  "recusar-publicacao",
  "autorizar-publicacao",
  "pergunta-de-publicacao",
  "reverter-trazido",
  "join",
  "undo-delivery",
  "rebuild-line",
  "registrar-falha",
  "empurrar-copia",
  "juntar-main",
  "limpar",
  "esperar-filha",
  "antes-de-dormir",
  "encerrar-sessao",
  // old-mode:start
  "registrar-conserto-ci",
  "trazer-carimbo",
  // old-mode:end
  "herdar-autorizacao",
  "empurrar-ramo",
  // old-mode:start
  "passar",
  "desistir-da-passagem",
  "desanexar-ramo",
  "trazer-ramo",
  "confirmar-passagem",
  "retomar-da-passagem",
  "desmontar-anterior",
  // old-mode:end
  "posse-do-fechamento",
  "niveis",
  "pedir-herdeira",
  "resposta-da-maestra",
  "aposentar",
  "adotar-ciclo",
  "saber",
  "responder-filha",
]);

function inteiro(v) {
  return v !== undefined && /^\d+$/.test(v) ? Number(v) : undefined;
}

// ── a conta de consertos da fase e as decisões da maestra, no laço (VEGA-42 T25) ──

/** O evento que a conta de consertos da fase lê: `acao`, e o `motivo` que carrega a espécie. */
export const ACAO_DO_CONSERTO = "conserto-de-protocolo";

/** Os `esperar` que já são um conserto de protocolo, por motivo → espécie (a T8 e a T9 os emitem, o laço já os loga). */
const ESPECIE_DO_ESPERAR = Object.freeze({ "refazer-entrada": "entrada-invalida", "aguardando-conferencia": "trazida-sem-conferencia" });

/**
 * Os eventos de conserto que a saída de um verbo de git deixa para a conta da fase: o marcador refeito
 * (`consertoDeMarcador`) e a posse relida (`consertoDePosse`, `vezes` = quantas). O conflito do trazer não entra: reabre
 * a task como falha registrada (T35), não como conserto. Só tokens e números; o nonce do evento é o da tentativa. Cada
 * ocorrência leva o `instante` (opção) e conta uma vez: a repetição idêntica não se funde numa só.
 */
export function eventosDeConserto(saida, { instante = new Date().toISOString() } = {}) {
  if (!saida || typeof saida !== "object" || !saida.ciclo) return [];
  const base = { acao: ACAO_DO_CONSERTO, ciclo: saida.ciclo, ...(saida.task ? { task: saida.task } : {}), ...(Number.isInteger(saida.tentativa) ? { tentativa: saida.tentativa } : {}), ...(saida.nonce ? { nonce: saida.nonce } : {}) };
  // A espécie vai por variável: um `motivo:` literal aqui seria lido como parada montada à mão (`pergunta.test.mjs`).
  // `instante` desfaz a chave idêntica: o log grava por chave, e a repetição idêntica na mesma tentativa seria um
  // evento só (VEGA-42 T27, achado alto 4): cada ocorrência leva o seu instante e conta.
  const de = (especie, vezes) => ({ ...base, ["motivo"]: especie, vezes, instante });
  const out = [];
  if (saida.consertoDeMarcador) out.push(de("marcador-invalido", 1));
  if (saida.consertoDePosse?.n > 0) out.push(de("posse-alheia", saida.consertoDePosse.n));
  return out;
}

/**
 * A conta do que a fase já consertou, por espécie (`consertoDeProtocolo` lê `contas[especie]`), lida do log da
 * condução desde a autorização da fase em curso: os `esperar` `refazer-entrada` e `aguardando-conferencia` (um por
 * `nonce`, a chave do evento) e os eventos `conserto-de-protocolo` do trazer (somando `vezes`). Log que não se lê
 * ⇒ `null`: a ausência da conta nunca conserta, a parada pergunta como antes. Arquivo de log que ainda não existe
 * ⇒ conta zerada (nada foi consertado). `desde`: instante da autorização da fase (ISO); sem ele, o log inteiro.
 */
export function consertosDaFase({ ciclo, pastaDoLog, desde = null, linhas = undefined }) {
  let lidas = linhas;
  if (lidas === undefined) {
    try {
      lidas = logEventos.lerLog(logEventos.arquivoDoLog(ciclo, pastaDoLog));
    } catch (e) {
      process.stderr.write(`conducao: conta de consertos não lida (${e.message}) — o conserto pergunta como antes\n`);
      return null;
    }
  }
  const corte = desde ? Date.parse(desde) : null;
  if (desde && !Number.isFinite(corte)) return null;
  const vistos = new Set();
  const conta = {};
  for (const l of lidas) {
    if (l?.linha !== "evento") continue;
    // O `esperar` conta um por `nonce` (a chave do evento); o conserto do trazer conta cada ocorrência.
    if (l.acao !== ACAO_DO_CONSERTO && vistos.has(l.chave)) continue;
    const t = Date.parse(l.quando ?? "");
    if (corte !== null && !(t >= corte)) continue;
    const m = l.atributos?.motivo;
    const especie = l.acao === "esperar" ? ESPECIE_DO_ESPERAR[m] : l.acao === ACAO_DO_CONSERTO ? m : null;
    if (!especie) continue;
    if (l.acao !== ACAO_DO_CONSERTO) vistos.add(l.chave);
    const n = l.acao === ACAO_DO_CONSERTO && Number.isInteger(l.atributos?.vezes) ? l.atributos.vezes : 1;
    conta[especie] = (conta[especie] ?? 0) + n;
  }
  return conta;
}

/** A conta da fase para o verbo: `--consertos` sobrescreve; sem ele, a do log desde a autorização da fase (ou `null`). */
function consertosDoVerbo(resto, { repo, ciclo }) {
  if (flag(resto, "--consertos")) return lerEntrada(flag(resto, "--consertos"), "--consertos").valor ?? null;
  // Lida só quando alguém a pede, depois do HEAD: o git que estoura o prazo sobe como em todo verbo.
  return () => {
    try {
      const decl = adaptador.lerAdaptador(repo);
      const own = isNewMode(repo, ciclo) ? linePhase(repo, ciclo) : null;
      const ultima = lerMarcas(repo, "HEAD", ciclo).filter((m) => m.tipo === "autorizada" && (!own || m.fase === own)).at(-1);
      const desde = ultima?.sha ? git(repo, ["log", "-1", "--format=%cI", ultima.sha]).trim() : null;
      return consertosDaFase({ ciclo, pastaDoLog: decl.pastaDoLog, desde });
    } catch (e) {
      if (e instanceof ErroGitPrazo) throw e;
      process.stderr.write(`conducao: conta de consertos não lida (${e.message}) — o conserto pergunta como antes\n`);
      return null;
    }
  };
}

/**
 * As linhas de `harness.decisoes` de origem `maestra` do ciclo, lidas do banco do harness (VEGA-42 T27, achado
 * alto 1 da revisão da F1): `{ fonte, ciclo, item, titulo, escolha, confianca, maestra, chave_tipada }`, com `maestra` o
 * `detalhe.maestra` da linha (a forma que `linhasDaMaestra`, de `lib/decisao-da-maestra.mjs`, grava). Síncrona,
 * como o `proximo`: um processo filho lê com o papel `reader`. Sem a árvore do harness (o corpo exportado da
 * fábrica não a leva) não há decisão a ler: lista vazia. Banco que não responde lança, e `comDecisaoDaMaestra`
 * deixa a parada seguir com o motivo no stderr.
 */
export function lerDecisoesDaMaestra({
  repo,
  ciclo,
  executar = execFileSync,
  // O núcleo não nomeia a pasta do projeto: o banco do harness fica 4 níveis acima deste módulo, em `scripts/estado/lib`.
  banco = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "scripts", "estado", "lib", "banco.mjs"),
}) {
  if (!existsSync(banco)) return [];
  const programa = [
    `import { conectar } from ${JSON.stringify(pathToFileURL(banco).href)};`,
    "const [raiz, ciclo] = process.argv.slice(1);",
    'const sql = await conectar({ role: "reader", raiz });',
    "try {",
    "  const r = await sql`SELECT fonte, ciclo, item, titulo, escolha, confianca, origem, detalhe FROM harness.decisoes WHERE origem = 'maestra' AND ciclo = ${ciclo} ORDER BY id`;",
    "  process.stdout.write(JSON.stringify(r.map(({ detalhe, ...c }) => ({ ...c, maestra: detalhe?.maestra ?? null, chave_tipada: detalhe?.chave_tipada ?? null }))));",
    "} finally { await sql.end({ timeout: 1 }).catch(() => {}); }",
  ].join("\n");
  const saida = executar(process.execPath, ["--input-type=module", "-e", programa, repo, ciclo], { encoding: "utf8", timeout: PRAZO_REDE_MS, stdio: ["ignore", "pipe", "pipe"] });
  const linhas = JSON.parse(saida);
  if (!Array.isArray(linhas)) throw new Error("a leitura das decisões da maestra não devolveu uma lista");
  return linhas;
}

/**
 * De onde vem a entrada do `proximo` (VEGA-42 T27, achado alto 5): `--origem-da-entrada agente|pessoa`. Sem a
 * flag a entrada vale como saída de agente (o conserto dentro do teto) e o `esperar refazer-entrada` diz isso no
 * detalhe, para o padrão não ser silencioso; valor fora das duas formas é erro de uso.
 */
export function origemDaEntradaDoVerbo(resto) {
  const v = flag(resto, "--origem-da-entrada");
  if (v === undefined) return "agente";
  if (v !== "agente" && v !== "pessoa") throw new ErroPlano("uso", `--origem-da-entrada: ${JSON.stringify(v)} não é agente nem pessoa`);
  return v;
}

/**
 * As decisões da maestra para o verbo (VEGA-42 T27): `--decisoes` sobrescreve; sem ele, a leitura do banco
 * (`lerDecisoesDaMaestra`), feita só quando alguém a pede. `--decisoes` ilegível ou fora da forma de lista sobe
 * como erro (`decisoes-ilegiveis`), nunca como `null` calado.
 */
export function decisoesDoVerbo(resto, { repo, ciclo }) {
  if (flag(resto, "--decisoes")) {
    const l = lerEntrada(flag(resto, "--decisoes"), "--decisoes");
    if (l.erro) throw new ErroPlano("decisoes-ilegiveis", `${l.erro}: nada foi lido, a parada não segue pela maestra`);
    if (!Array.isArray(l.valor)) throw new ErroPlano("decisoes-ilegiveis", "--decisoes: esperava uma lista de linhas de harness.decisoes");
    return l.valor;
  }
  return () => lerDecisoesDaMaestra({ repo, ciclo });
}

/** Despacho dos verbos de git (T10). Uso errado vira `ErroPlano("uso")`, exit 1. */
function verboDeGit(verbo, resto, { repo, ciclo }) {
  const task = resto.find((a) => /^T\d{1,3}$/.test(a));
  const exigirTask = () => {
    if (!task) throw new ErroPlano("uso", `${verbo} exige T<k>`);
    return task;
  };
  switch (verbo) {
    case "autorizar-fase":
      // Aposentado (D-VEGA29-14, ruling 23-a do `/spec-review`): o sim vale
      // para o ciclo inteiro. Recusa antes de gravar qualquer marca.
      throw new ErroPlano(
        "verbo-aposentado",
        "autorizar-fase foi aposentado: o sim vale para o ciclo inteiro — autorizar-ciclo F<n> --sim <texto> --pergunta <p-…>; mudança de classe ou de sensibilidade e publicação seguem perguntando",
      );
    case "autorizar-ciclo":
      return gitConducao.autorizarCiclo({ repo, ciclo, fase: resto.find((a) => /^F\d{1,2}$/.test(a)), sim: flag(resto, "--sim"), pergunta: flag(resto, "--pergunta") ?? null, maestra: flag(resto, "--maestra") ?? null });
    case "resposta-da-maestra":
      return gitConducao.respostaDaMaestra({ repo, ciclo, pergunta: flag(resto, "--pergunta"), maestra: flag(resto, "--maestra") });
    case "abrir": {
      // P19 do ATRM-51: a filha nasce no modo de permissão da maestra, e o
      // `create_session` recusa modo mais permissivo que o de quem chama. Fora
      // de um modo sem clique, a filha pararia a cada comando sem ninguém para
      // clicar. A maestra passa o `session_context.permission_mode` do próprio
      // `get_session`; sem ele o verbo não abre. Os modos sem clique vêm do
      // adaptador (`sessao.modosSemClique`, default `["auto"]`; T15,
      // D-VEGA29-29) — o da sessão criadora, nunca o `--permission-mode` da ponte.
      const modoBruto = flag(resto, "--modo-maestra");
      if (modoBruto === undefined || !modoBruto.trim())
        throw new ErroPlano("uso", "abrir exige --modo-maestra <session_context.permission_mode do get_session da maestra>");
      const modo = modoBruto.trim().toLowerCase().replace(/^permission_mode_/, "");
      const decl = adaptador.lerAdaptador(repo);
      if (!adaptador.modoSemClique(decl, modo))
        return pergunta.perguntar({
          acao: "perguntar",
          motivo: "modo-da-maestra",
          ciclo,
          task: exigirTask(),
          modo,
          modosSemClique: [...decl.sessao.modosSemClique],
          detalhe: `a maestra está em ${modo}: a filha herdaria esse modo e pararia a cada comando. Pedir a ${decl.operador.nome} que volte a maestra a um modo sem clique (${decl.sessao.modosSemClique.join(", ")}); nada foi gravado.`,
        });
      const falhou = flag(resto, "--falhou");
      const aberta = gitConducao.abrir({
        repo,
        ciclo,
        task: exigirTask(),
        tentativa: inteiro(flag(resto, "--tentativa")),
        nonce: flag(resto, "--nonce"),
        falhou: falhou === undefined ? null : { tentativa: inteiro(falhou), coberta: flag(resto, "--coberta"), motivo: flag(resto, "--motivo") ?? null },
      });
      // VEGA-39 T6: o plano do marcador é o do brief (a árvore do marcador é a do HEAD que o gerou)
      if (aberta?.acao !== "aberta") return aberta;
      return partidaComCoordenadas(aberta, coordenadasDaTaskNoCommit(repo, aberta.marcador ?? "HEAD", ciclo, exigirTask()));
    }
    case "registrar-falha":
      return gitConducao.registrarFalha({
        repo,
        ciclo,
        task: exigirTask(),
        tentativa: inteiro(flag(resto, "--tentativa")),
        coberta: flag(resto, "--coberta"),
        motivo: flag(resto, "--motivo") ?? null,
      });
    case "tomar":
      return tomadaDaTask.tomar({ repo, decl: adaptador.lerAdaptador(repo), ciclo, task: exigirTask(), nonce: flag(resto, "--nonce"), tentativa: inteiro(flag(resto, "--tentativa")) });
    case "entregar": {
      // D-VEGA43-7: a entrega por verbo, uma vez, com o desfecho e o custo por host e modelo.
      const n = (f) => (flag(resto, f) === undefined ? undefined : Number(flag(resto, f)));
      const tokens = Object.fromEntries([["input", "--tokens-in"], ["output", "--tokens-out"], ["cacheRead", "--cache-read"], ["cacheWrite", "--cache-write"]].map(([k, f]) => [k, n(f)]).filter(([, v]) => v !== undefined));
      // D-VEGA43-28: nonce ou tentativa que nunca abriu nem tomou a task não entrega (a forma errada é do próprio verbo).
      const nonceDado = flag(resto, "--nonce");
      if (/^[0-9a-f]{16}$/.test(nonceDado ?? ""))
        tomadaDaTask.exigirSeletorGravado({ repo, decl: adaptador.lerAdaptador(repo), ciclo, task: exigirTask(), nonce: nonceDado, tentativa: inteiro(flag(resto, "--tentativa")) });
      return entregaDaTask.entregar({
        decl: adaptador.lerAdaptador(repo),
        ciclo,
        task: exigirTask(),
        nonce: flag(resto, "--nonce"),
        tentativa: inteiro(flag(resto, "--tentativa")),
        desfecho: flag(resto, "--desfecho"),
        motivo: flag(resto, "--motivo"),
        sha: flag(resto, "--sha"),
        host: flag(resto, "--host"),
        modelo: flag(resto, "--modelo"),
        tokens,
        marcas: lerMarcas(repo, "HEAD", ciclo),
        lerAviso,
        custoDaTask: entregaDaTask.custoDoProjeto(repo),
      });
    }
    case "trazer": {
      // D-VEGA43-6: a entrega de tentativa cuja tomada venceu (ou foi retomada) é recusada pelo nonce.
      // A referência local sobrescrita se refaz antes, para a abertura dela ser achada (D-VEGA42-2).
      const tentativaDada = inteiro(flag(resto, "--tentativa"));
      if (Number.isInteger(tentativaDada)) gitConducao.refazerMarcador({ repo, ciclo, task: exigirTask(), tentativa: tentativaDada });
      tomadaDaTask.exigirTomadaViva({ repo, decl: adaptador.lerAdaptador(repo), ciclo, task: exigirTask(), tentativa: tentativaDada });
      const citacao = citacaoNaTrazida({ repo, ciclo, task: exigirTask(), tentativa: tentativaDada, sha: flag(resto, "--sha") ?? null, aprovado: flag(resto, "--aprovado") ?? null });
      if (citacao.pergunta) return citacao.pergunta;
      return gitConducao.trazer({
        repo,
        ciclo,
        task: exigirTask(),
        tentativa: inteiro(flag(resto, "--tentativa")),
        shaAvisado: citacao.sha,
        sessao: flag(resto, "--sessao") ?? null,
        aprovado: flag(resto, "--aprovado") ?? null,
        // T32: a decisão da maestra que responde o conflito (lida do banco só se o trazer bater em conflito de causa respondida).
        decisoes: decisoesDoVerbo(resto, { repo, ciclo }),
        consertos: (() => {
          const c = consertosDoVerbo(resto, { repo, ciclo });
          return typeof c === "function" ? c() : c;
        })(),
      });
    }
    case "regravar-consentimentos":
      return gitConducao.regravarConsentimentos({ repo, ciclo, task: exigirTask(), tentativa: inteiro(flag(resto, "--tentativa")) });
    case "arquivos-da-tentativa":
      return gitConducao.arquivosDaTentativa({ repo, ciclo, task: exigirTask(), tentativa: inteiro(flag(resto, "--tentativa")) });
    case "saber": {
      // D-VEGA43-13: o que a maestra sabe e o plano não guarda, num arquivo do ramo do ciclo.
      if (resto[0] === "gravar") return gravarSaber({ repo, ciclo, texto: flag(resto, "--texto") });
      if (resto[0] === "ler") return lerSaber({ repo, ciclo, ref: flag(resto, "--ref") ?? "HEAD" });
      throw new ErroPlano("uso", "saber exige gravar --texto <texto> ou ler [--ref <ref>]");
    }
    case "responder-filha":
      return responderAFilha({ repo, ciclo, task: exigirTask(), tentativa: inteiro(flag(resto, "--tentativa")), texto: flag(resto, "--texto"), registro: registroDoLog({ ciclo, decl: adaptador.lerAdaptador(repo) }) });
    case "conferir-carimbo":
      return gitConducao.conferirCarimbo({ repo, ciclo, task: exigirTask() });
    case "registrar-conferencia": {
      if (resto.includes("--rodada")) {
        // Allowlist: flag da conferência (ou qualquer outra) não passa calada pela rodada.
        const aceitas = new Set(["--rodada", "--operador", "--sessao", "--repo", "--ciclo"]);
        const alheias = resto.filter((a) => a.startsWith("--") && !aceitas.has(a));
        if (alheias.length) throw new ErroPlano("uso", `--rodada não combina com ${alheias.join(", ")}`);
        return gitConducao.registrarRodada({
          repo,
          ciclo,
          task: exigirTask(),
          rodada: flag(resto, "--rodada"),
          sessao: flag(resto, "--sessao") ?? null,
          operador: flag(resto, "--operador") ?? null,
        });
      }
      return gitConducao.registrarConferencia({
        autorizadas: coberturaDasPublicacoes(repo, ciclo, { refs: coverageRefs(repo, ciclo) }),
        repo,
        ciclo,
        task: exigirTask(),
        verificacao: flag(resto, "--verificacao"),
        publicacao: flag(resto, "--publicacao"),
        manual: resto.includes("--manual"),
        maestra: resto.includes("--condutora") || resto.includes("--maestra"),
        sim: flag(resto, "--sim") ?? null,
        sessao: flag(resto, "--sessao") ?? null,
        operador: flag(resto, "--operador") ?? null,
        fora: flag(resto, "--fora") ?? null,
        pergunta: flag(resto, "--pergunta") ?? null,
        conductorSession: flag(resto, "--sessao-da-maestra") ?? null,
      });
    }
    case "corrigir-sessao":
      return gitConducao.corrigirSessao({ repo, ciclo, task: exigirTask(), de: flag(resto, "--de"), para: flag(resto, "--para") });
    case "marcar": {
      tomadaDaTask.exigirTomadaViva({ repo, decl: adaptador.lerAdaptador(repo), ciclo, task: exigirTask(), nonce: flag(resto, "--nonce") ?? undefined, tentativa: inteiro(flag(resto, "--tentativa")) });
      const d = decidirMarca({ task: exigirTask(), host: flag(resto, "--host") ?? null, modelo: flag(resto, "--modelo") ?? null, env: process.env, marcas: lerMarcas(repo, "HEAD", ciclo) });
      // A repetição empurra a cópia de novo: a marca gravada com o push falho não fica só na árvore.
      if (!d.gravar) return gitConducao.comCopia(repo, ciclo, { acao: "ja-marcada", ciclo, task, host: d.host, modelo: d.modelo, sha: d.sha });
      // A marca é o commit inteiro: índice sujo ou mescla presa entrariam nela. Depois, a cerca da posse, antes de gravar.
      if (tentarGit(repo, ["diff", "--cached", "--quiet"]).status !== 0 || tentarGit(repo, ["rev-parse", "-q", "--verify", "MERGE_HEAD"]).status !== 1)
        throw new ErroPlano("indice-sujo", "há mudança no índice ou mescla em aberto: o commit do marcar leva só a marca");
      gitConducao.exigirPosse({ repo, ciclo });
      const trailers = { "Conducao-Task": task, [TRAILER_HOST]: d.host, [TRAILER_MODELO]: d.modelo, ...gitConducao.trailerDoCiclo(repo, ciclo) };
      git(repo, ["commit", "-q", "--allow-empty", "-m", `Conducao: ${task} marcada`, "-m", Object.entries(trailers).map(([k, v]) => `${k}: ${v}`).join("\n")]);
      return gitConducao.comCopia(repo, ciclo, { acao: "marcada", ciclo, task, host: d.host, modelo: d.modelo, sha: git(repo, ["rev-parse", "HEAD"]).trim() });
    }
    case "autorizar-publicacao":
      return gitConducao.autorizarPublicacao({ repo, ciclo, task: exigirTask(), sim: flag(resto, "--sim") ?? null, pergunta: flag(resto, "--pergunta") ?? null, maestra: flag(resto, "--maestra") ?? null, commit: flag(resto, "--commit") ?? null });
    case "pergunta-de-publicacao":
      return perguntaDePublicacao({ repo, ciclo, task: resto.find((x) => TASK_DA_PERGUNTA_RE.test(x)) ?? null });
    case "recusar-publicacao":
      return gitConducao.recusarPublicacao({ repo, ciclo, task: exigirTask(), motivo: flag(resto, "--motivo") });
    case "join":
      return joinDelivery({ repo, ciclo, task: exigirTask(), sha: flag(resto, "--sha"), undo: resto.includes("--undo"), green: flag(resto, "--verde") ?? null });
    case "undo-delivery":
      return undoDelivery({ repo, ciclo, task: exigirTask(), motivo: flag(resto, "--motivo") ?? null });
    case "rebuild-line":
      return rebuildLine({ repo, ciclo, phase: resto.find((a) => /^F\d{1,2}$/.test(a)) ?? flag(resto, "--fase") });
    case "reverter-trazido":
      return gitConducao.reverterTrazido({ repo, ciclo, task: exigirTask(), motivo: flag(resto, "--motivo") });
    case "empurrar-copia":
    {
      const c = gitConducao.empurrarCopia({ repo, ciclo });
      const aviso = gitConducao.avisoDoPrincipal(c.principal);
      return { acao: "copia", ciclo, ...c, ...(aviso ? { avisoOperador: [aviso] } : {}) };
    }
    case "juntar-main": {
      const j = gitConducao.juntarMain({ repo, ciclo, manual: resto.includes("--manual"), autorizacao: flag(resto, "--sim") ?? null });
      return j.acao === "main-juntada" ? gitConducao.comCopia(repo, ciclo, j) : j;
    }
    case "esperar-filha": {
      const numero = (nome) => {
        if (!resto.includes(nome)) return undefined;
        const v = flag(resto, nome);
        if (v === undefined || !/^\d+$/.test(v)) throw new ErroPlano("uso", `${nome} exige inteiro >= 0, veio ${JSON.stringify(v ?? null)}`);
        return Number(v);
      };
      const maxMin = numero("--max-min");
      const intervaloS = numero("--intervalo-s");
      return gitConducao.esperarFilha({
        repo,
        ciclo,
        task: exigirTask(),
        tentativa: inteiro(flag(resto, "--tentativa")),
        tetoChamadorMin: numero("--teto-chamador-min"),
        desde: resto.includes("--desde") ? flag(resto, "--desde") ?? "" : null,
        avisoTratado: resto.includes("--aviso-tratado") ? flag(resto, "--aviso-tratado") ?? "" : null,
        lerClique: leitorDeClique({ ciclo, decl: adaptador.lerAdaptador(repo), task: exigirTask() }),
        ...(maxMin === undefined ? {} : { maxMin }),
        ...(intervaloS === undefined ? {} : { intervaloS }),
      });
    }
    case "antes-de-dormir": {
      // `compactar` | `seguir` — a maestra o roda no fim do turno, antes de esperar.
      const espera = flag(resto, "--espera-min");
      if (espera === undefined || !/^\d+$/.test(espera)) throw new ErroPlano("uso", `antes-de-dormir exige --espera-min <inteiro>, veio ${JSON.stringify(espera ?? null)}`);
      // A configuração em vigor chega à sessão como variável de ambiente.
      const env = process.env;
      const ttlMin = ttlDoCacheMin(env);
      return { acao: "antes-de-dormir", ciclo, esperaPrevistaMin: Number(espera), ttlMin, decisao: antesDeDormir({ esperaPrevistaMin: Number(espera), ttlMin }) };
    }
    case "herdar-autorizacao":
      return herdarAutorizacao({ repo, ciclo, fase: resto.find((a) => /^F\d{1,2}$/.test(a)), nonce: flag(resto, "--nonce") });
    case "empurrar-ramo":
      return empurrarRamo({ repo, ciclo, nonce: flag(resto, "--nonce") });
    case "encerrar-sessao":
      return encerrarSessao({ repo, ciclo, fase: flag(resto, "--fase"), nonce: flag(resto, "--nonce"), ciDevido: flag(resto, "--ci-devido") ?? null });
    // old-mode:start
    case "registrar-conserto-ci":
      return registrarConsertoDoCi({ repo, ciclo, run: flag(resto, "--run") });
    case "trazer-carimbo":
      return trazerCarimbo({ repo, ciclo, sha: flag(resto, "--sha") });
    case "passar": {
      // No modo novo o `proximo` não emite passagem; chamado à mão, o verbo recusa (VEGA-38 T75).
      if (isNewMode(repo, ciclo)) throw new ErroPlano("passar-no-modo-novo", `${ciclo} roda no modo novo, sem passagem entre condutoras: o passar não se aplica`);
      const fase = resto.find((a) => /^F\d{1,2}$/.test(a));
      const arquivo = flag(resto, "--nota");
      if (!arquivo) throw new ErroPlano("uso", "passar exige --nota <arquivo com o corpo da nota, no molde de references/nota-de-passagem.md>");
      let corpo;
      try {
        corpo = readFileSync(arquivo, "utf8");
      } catch (e) {
        throw new ErroPlano("nota-ilegivel", `--nota ${arquivo}: ${e.code ?? e.message}`);
      }
      const entrada = lerEntrada(flag(resto, "--entrada"), "--entrada");
      if (entrada.erro) throw new ErroPlano("entrada-invalida", entrada.erro);
      // A sessão aberta em outro host conta como filha (VEGA-43 T58).
      entrada.valor = comSessoesDeFora(repo, ciclo, entrada.valor, { registro: registroDoLog({ ciclo, decl: adaptador.lerAdaptador(repo) }) });
      // Filha viva = a mesma conta do teto da ponte (`vagasDoTeto`): toda que não está arquivada.
      const filhas = Array.isArray(entrada.valor.filhas) ? entrada.valor.filhas : [];
      // Caixa normalizada como no `proximo` (`estadoDaFilha`): `archived` do get_session é arquivada.
      const daEntrada = filhas.filter((f) => estadoDaFilha(f.estado) !== "ARCHIVED").map((f) => f.sessao ?? f.task ?? "?");
      conferirFaseDoPassar({ repo, ciclo, fase, entrada: entrada.valor });
      const marcas = lerMarcas(repo, "HEAD", ciclo);
      const estado = estadoDasTasks(marcas, lerRefsLocais(repo, ciclo), gitConducao.lerTrazidas(repo, ciclo));
      // Mais as decididas no git e vivas, que a entrada pode ter deixado de fora.
      const vivas = [...new Set([...daEntrada, ...filhasVivasNoPassar({ repo, ciclo, fase, filhas, estado, marcas, entrada: entrada.valor })])];
      const r = gitConducao.passar({ repo, ciclo, fase, corpo, emVoo: [...estado.emVoo.values()], trazidas: [...estado.trazidas.values()], vivas });
      // Ao entrar em passagem a anterior desanexa o ramo e fica com a posse (VEGA-37 T16): a herdeira o traz.
      // Falhou o switch ⇒ o proximo emite `desanexar-ramo`; a passagem já está gravada.
      const sw = tentarGit(repo, ["switch", "--quiet", "--detach"]);
      return { ...r, desanexado: sw.status === 0, ...(sw.status !== 0 ? { detalheDesanexar: sw.erro } : {}) };
    }
    case "desanexar-ramo":
    case "confirmar-passagem":
    case "retomar-da-passagem":
    case "desmontar-anterior": {
      // Sem `--entrada` o verbo recusa (`sem-entrada`): ele refaz o proximo e só a mesma entrada devolve a mesma ação (T51).
      const bruta = flag(resto, "--entrada");
      const entrada = bruta === undefined ? { valor: undefined } : lerEntrada(bruta, "--entrada");
      if (entrada.erro) throw new ErroPlano("entrada-invalida", entrada.erro);
      const args = { repo, ciclo, nonce: flag(resto, "--nonce"), entrada: entrada.valor };
      if (verbo === "desanexar-ramo") return desanexarRamo(args);
      if (verbo === "confirmar-passagem") return confirmarPassagem(args);
      if (verbo === "retomar-da-passagem") return retomarDaPassagem(args);
      return desmontarAnterior({ ...args, arquivadas: flag(resto, "--arquivadas") });
    }
    // old-mode:end
    case "posse-do-fechamento":
      return posseDoFechamento({ repo, ciclo, ref: flag(resto, "--ref") ?? "HEAD" });
    case "niveis": {
      const n = resto.find((a) => /^[0-9]+$/.test(a));
      if (n === undefined) return lerNiveis({ repo, ciclo, linhagem: flag(resto, "--linhagem") });
      return gitConducao.registrarNiveis({ repo, ciclo, niveis: Number(n), sim: flag(resto, "--sim"), pergunta: flag(resto, "--pergunta") ?? null });
    }
    case "pedir-herdeira": {
      const bruta = flag(resto, "--entrada");
      const entrada = bruta === undefined ? { valor: undefined } : lerEntrada(bruta, "--entrada");
      if (entrada.erro) throw new ErroPlano("entrada-invalida", entrada.erro);
      return pedirHerdeira({ repo, ciclo, nonce: flag(resto, "--nonce"), entrada: entrada.valor });
    }
    case "aposentar": {
      const bruta = flag(resto, "--entrada");
      const entrada = bruta === undefined ? { valor: {} } : lerEntrada(bruta, "--entrada");
      if (entrada.erro) throw new ErroPlano("entrada-invalida", entrada.erro);
      return aposentar({ repo, ciclo, nonce: flag(resto, "--nonce"), entrada: entrada.valor ?? {}, decisoes: decisoesDoVerbo(resto, { repo, ciclo }) });
    }
    case "adotar-ciclo": {
      const r = gitConducao.adotarCiclo({
        repo,
        ciclo,
        tasks: flag(resto, "--tasks") ?? null,
        sim: flag(resto, "--sim") ?? null,
        pergunta: flag(resto, "--pergunta") ?? null,
        maestra: flag(resto, "--maestra") ?? null,
        ensaio: resto.includes("--ensaio"),
      });
      if (r.acao !== "ensaio") return r;
      // O ensaio mostra o que a maestra leria depois de gravar: as marcas da adoção somadas às do ramo,
      // sobre as fases do plano do HEAD (plano que não se lê recusa, nunca cai na ordem das marcas).
      const depois = [
        ...lerMarcas(repo, "HEAD", ciclo),
        ...r.adotadas.map((t) => ({ tipo: "conferida", sha: null, task: t.task, trailers: {} })),
        { tipo: "autorizada", sha: null, fase: r.fase, plano: r.plano, ciclo: true },
      ];
      return { ...r, maestra: faseAConduzir(depois, lerPlanoNoCommit(repo, "HEAD", ciclo).plano.fases.map((f) => f.id)) };
    }
    // old-mode:start
    case "trazer-ramo":
      return trazerRamo({ repo, ciclo, ramo: flag(resto, "--ramo"), passagem: flag(resto, "--passagem"), tentativa: inteiro(flag(resto, "--tentativa")), nonce: flag(resto, "--nonce") });
    case "desistir-da-passagem":
      return gitConducao.desistirDaPassagem({ repo, ciclo, fase: resto.find((a) => /^F\d{1,2}$/.test(a)), motivo: flag(resto, "--motivo") ?? null });
    // old-mode:end
    case "limpar": {
      const estado = estadoDasTasks(marcasDoFechamento(repo, ciclo), lerRefsLocais(repo, ciclo), gitConducao.lerTrazidas(repo, ciclo));
      return gitConducao.limpar({ repo, ciclo, emVoo: [...estado.emVoo.values()], trazidas: [...estado.trazidas.values()] });
    }
  }
  throw new ErroPlano("uso", `verbo de git desconhecido: ${verbo}`);
}

/**
 * A parada sai com o `ponteiro` da pergunta registrada (`pergunta.ponteiroDa`,
 * SKILL §3.1) e a `chave` escondida (`pergunta.chaveDa`: ciclo, fase, task,
 * origem `condutora`), o mesmo id que o evento do log grava; ponteiro que o verbo já
 * pôs fica. Pura: chamada em todo lugar onde uma parada vira JSON, antes do
 * log, para o ponteiro não depender do adaptador se ler. Parada que não passou
 * pelo construtor sai sem ponteiro, com aviso no stderr.
 */
function comPonteiro(saida) {
  if (saida?.acao !== "perguntar") return saida;
  // A chave escondida da parada (hotfix chave-da-pergunta, 23/11/2026): a condutora a passa ao `abrir`.
  if (saida.chave === undefined) saida.chave = pergunta.chaveDa(saida);
  if (saida.ponteiro !== undefined) return saida;
  if (pergunta.foiConstruida(saida)) saida.ponteiro = pergunta.ponteiroDa(saida);
  else process.stderr.write(`conducao: pergunta ${JSON.stringify(saida.motivo ?? null)} fora do construtor: sai sem ponteiro e sem evento tipado\n`);
  return saida;
}

/**
 * O evento `entregue` da fila da maestra (VEGA-38 T26): no modo novo, a task conferida na linha, com a
 * cópia no origin, está entregue. A entrada no ramo é o `juntada` que o próprio `join` grava.
 */
function logarEntrega(saida, { repo, ciclo, decl }) {
  if (saida?.acao !== "conferida" || !isNewMode(repo, ciclo)) return;
  // A mensagem à maestra, no lugar do `PASSAR` entre fases (VEGA-38 T35); o laço lê a entrega do git.
  saida.avisarMaestra = `ENTREGA ${saida.task} ${String(saida.sha).slice(0, 8)}`;
  logar({ acao: "entregue", ciclo, task: saida.task, fase: linePhase(repo, ciclo), sha: saida.sha }, "registrado", undefined, decl);
}

/**
 * Grava a saída no log de eventos do ciclo, na pasta que o adaptador declara;
 * a pergunta vai para onde o adaptador diz que ela grava (D-VEGA29-4), e com
 * ela o evento `pergunta` da decisão tipada (T12, só tokens). O log nunca
 * derruba o verbo, salvo nos de `SO_EXISTE_NO_LOG`, em que o evento é o único efeito. A parada ganha aqui o
 * `ponteiro` (`comPonteiro`).
 */
/** Saídas de `tomar` e `entregar`: sem o evento gravado nada aconteceu, e o verbo não pode sair com sucesso. */
const SO_EXISTE_NO_LOG = new Set(["tomada", "ja-tomada", "entrega"]);

function logar(saida, procedencia, quando, decl, opcoesDoTropeco = {}) {
  const ehPergunta = saida?.acao === "perguntar";
  comPonteiro(saida);
  try {
    logEventos.registrar(saida, { procedencia, quando, pasta: ehPergunta ? decl.pastaDaPergunta : decl.pastaDoLog });
    if (ehPergunta) pergunta.gravar(saida, decl, { quando });
  } catch (e) {
    if (SO_EXISTE_NO_LOG.has(saida?.acao)) throw new ErroPlano("log-nao-gravado", `${saida.acao} da ${saida.task} não foi gravada no log da condução: ${e.message}`);
    process.stderr.write(`conducao: log de eventos nao gravado: ${e.message}\n`);
  }
  if (ehPergunta) tropecoViraDebito(saida, decl, opcoesDoTropeco);
}

/**
 * O recusador de paciente do tropeço (VEGA-42 T38): a peça `phi` do consentimento do projeto (a mesma do
 * `pecasDoConsentimento`), adaptada à forma que o `tropeco.mjs` espera: recebe os campos de texto e lança se
 * o gate recusa, falha ou devolve forma desconhecida. Sem adaptador ou sem a peça: `null` (o tropeço devolve
 * `phi-sem-gate` e o motivo cai no rastro `tropeco-nao-gravado`).
 */
function phiDoProjeto(repo) {
  let peca = null;
  try {
    peca = pecasDoConsentimento(repo).phi;
  } catch {
    return null;
  }
  if (typeof peca !== "function") return null;
  return (campos) => {
    const v = peca({ ciclo: "", fase: "", task: "", motivo: "", corpo: Object.values(campos).map(String).join("\n") });
    if (!v || v.recusar !== false) throw new Error(`texto recusado pelo gate de PHI do projeto: ${v?.mensagem ?? "forma desconhecida"}`);
  };
}

/**
 * O tropeço da condução vira débito no ato (VEGA-42 T18): a parada que chegou ao operador (conserto no teto,
 * falha repetida, protocolo) vai a `tropeco.registrarTropeco`. A gravação que falha deixa o evento
 * `tropeco-nao-gravado` no log (só o motivo) e a condução segue: nunca lança, nunca se engole.
 */
export function tropecoViraDebito(saida, decl, { repo, executar, agora, phi } = {}) {
  if (!tropeco.especieDaSaida(saida)) return { gravado: false, motivo: "sem-tropeco" };
  if (!saida.ciclo) return { gravado: false, motivo: "sem-ciclo" };
  const r = tropeco.registrarTropeco({ saida, ciclo: saida.ciclo, ...(phi !== undefined ? { phi } : { phi: phiDoProjeto(repo ?? tropeco.RAIZ_DO_REPO) }), ...(repo ? { repo } : {}), ...(executar ? { executar } : {}), ...(agora ? { agora } : {}) });
  if (!r.gravado && r.motivo !== "sem-tropeco") {
    try {
      logEventos.registrar(
        { acao: tropeco.EVENTO_NAO_GRAVADO, ciclo: saida.ciclo, motivo: String(r.motivo).replace(/[^A-Za-z0-9._:/+@-]/g, "_").slice(0, 100) },
        { procedencia: "observado", pasta: decl.pastaDoLog },
      );
    } catch (e) {
      process.stderr.write(`conducao: tropeço não gravado (${r.motivo}) e o log também não (${e.message})\n`);
    }
  }
  return r;
}

/**
 * O `registro` do `andar` visto pelo log de eventos do ciclo, por nonce (D-VEGA43-23): `feito`, `emitido` e
 * `falhou` são eventos `andar-feito`, `andar-emitido` e `andar-falhou` (procedência `observado`, esquema do log
 * como está). Lê o log a cada pergunta, então a retomada depois de queda vê o que o processo anterior gravou.
 */
export function registroDoLog({ ciclo, decl }) {
  const arquivo = logEventos.arquivoDoLog(ciclo, decl.pastaDoLog);
  const eventos = (acao, nonce) =>
    logEventos.lerLog(arquivo).filter((l) => l.linha === "evento" && l.procedencia === "observado" && l.acao === acao && l.atributos?.nonce === nonce);
  const aberturas = (acao, task) =>
    logEventos
      .lerLog(arquivo)
      .filter((l) => l.linha === "evento" && l.procedencia === "observado" && l.acao === acao && l.objetos?.some((o) => o.id === `task:${ciclo}/${task}`));
  const tem = (l, idDoObjeto) => l.objetos.some((o) => o.id === idDoObjeto);
  const daTentativa = (lista, task, tentativa) => lista.filter((l) => tem(l, `tentativa:${ciclo}/${task}/${tentativa}`));
  const objetoDe = (l, tipo) => l.objetos.find((o) => o.tipo === tipo)?.id.slice(tipo.length + 1) ?? null;
  const daAbertura = () => logEventos.lerLog(arquivo).filter((l) => l.linha === "evento" && l.procedencia === "observado" && l.acao?.startsWith("andar-"));
  /** As sessões abertas fora do host padrão, com o motivo do encerramento de cada uma (`null`: de pé). */
  const sessoesDeFora = () => {
    const linhas = daAbertura();
    const encerradas = new Map(linhas.filter((l) => l.acao === "andar-encerrada").map((l) => [objetoDe(l, "sessao"), l.atributos?.motivo ?? "arquivada"]));
    return linhas
      .filter((l) => l.acao === "andar-abertura")
      .map((l) => {
        const [, task, tentativa] = objetoDe(l, "tentativa")?.split("/") ?? [];
        const sessao = objetoDe(l, "sessao");
        return { task, tentativa: Number(tentativa), nonce: l.atributos?.nonce, host: l.atributos?.host, sessao, encerrada: encerradas.get(sessao) ?? null };
      })
      .filter((s) => s.task && s.sessao && s.host);
  };
  const vezesQueFalhou = (task, tentativa) => daTentativa(aberturas("andar-abertura-falhou", task), task, tentativa).length;
  return {
    sessoesDeFora,
    /** Por `T<k>/<n>`, o que o log sabe da abertura: `sessao`, `falhou` ou só a `intencao`. */
    aberturas: () => {
      const mapa = new Map();
      for (const l of daAbertura()) {
        const estado = { "andar-intencao": "intencao", "andar-abertura": "sessao", "andar-abertura-falhou": "falhou" }[l.acao];
        const tentativa = estado && objetoDe(l, "tentativa");
        if (!tentativa) continue;
        const chave = tentativa.slice(tentativa.indexOf("/") + 1);
        if (mapa.get(chave)?.estado === "sessao") continue;
        mapa.set(chave, { estado, host: l.atributos?.host ?? mapa.get(chave)?.host ?? null });
      }
      return mapa;
    },
    // `vezes` distingue a intenção que se repete depois de uma falha: o log deduplica o evento idêntico.
    gravarIntencao: ({ task, tentativa, nonce, host }) =>
      logEventos.registrar({ acao: "andar-intencao", ciclo, task, tentativa, nonce, host, vezes: vezesQueFalhou(task, tentativa) + 1 }, { procedencia: "observado", pasta: decl.pastaDoLog }),
    sessaoAberta: ({ task, antesDe }) => sessoesDeFora().findLast((s) => s.task === task && s.tentativa < antesDe && !s.encerrada) ?? null,
    avisosRespondidos: () =>
      daAbertura()
        .filter((l) => l.acao === "andar-respondida")
        .map((l) => {
          const [, task, tentativa] = objetoDe(l, "tentativa")?.split("/") ?? [];
          return { task, tentativa: Number(tentativa), sha: l.atributos?.sha, textoSha256: l.atributos?.textoSha256 };
        }),
    gravarRespondida: ({ task, tentativa, sessao, sha, textoSha256 }) =>
      logEventos.registrar({ acao: "andar-respondida", ciclo, task, tentativa, sessao, sha, textoSha256 }, { procedencia: "observado", pasta: decl.pastaDoLog }),
    gravarEncerrada: ({ task, tentativa, host, sessao, motivo }) =>
      logEventos.registrar({ acao: "andar-encerrada", ciclo, task, tentativa, host, sessao, motivo }, { procedencia: "observado", pasta: decl.pastaDoLog }),
    // A abertura fora do host padrão (VEGA-43 T45): o host é o que ela gravou, por sessão; sem ela, por tentativa.
    gravarAbertura: ({ task, tentativa, nonce, host, sessao }) =>
      logEventos.registrar({ acao: "andar-abertura", ciclo, task, tentativa, nonce, host, sessao }, { procedencia: "observado", pasta: decl.pastaDoLog }),
    hostDaAbertura: ({ task, tentativa, sessao }) => {
      const todas = aberturas("andar-abertura", task);
      const daSessao = todas.filter((l) => tem(l, `sessao:${sessao}`));
      return (daSessao.length ? daSessao : daTentativa(todas, task, tentativa)).at(-1)?.atributos?.host ?? null;
    },
    // A abertura que falhou: `registrada` diz que a tentativa ganhou a marca de falha; `sem-registro`, que se reabre.
    gravarAberturaFalha: ({ task, tentativa, nonce, motivo }) =>
      logEventos.registrar({ acao: "andar-abertura-falhou", ciclo, task, tentativa, nonce, motivo }, { procedencia: "observado", pasta: decl.pastaDoLog }),
    aberturaFalha: ({ task, tentativa }) =>
      daTentativa(aberturas("andar-abertura", task), task, tentativa).length
        ? null
        : (daTentativa(aberturas("andar-abertura-falhou", task), task, tentativa).at(-1)?.atributos?.motivo ?? null),
    feito: (nonce) => eventos("andar-feito", nonce).length > 0,
    emitido: (nonce) => eventos("andar-emitido", nonce).length > 0,
    falhas: (nonce) => eventos("andar-falhou", nonce).length,
    gravar: (nonce, estado, detalhe = {}) => {
      const saida = { acao: `andar-${estado}`, ciclo, nonce, modo: detalhe.acao };
      // `vezes` distingue as falhas do mesmo nonce: o log deduplica o evento idêntico.
      if (estado === "falhou") saida.vezes = eventos("andar-falhou", nonce).length + 1;
      if (detalhe.lote) saida.textoSha256 = detalhe.lote;
      if (detalhe.motivo) saida.motivo = detalhe.motivo;
      logEventos.registrar(saida, { procedencia: "observado", pasta: decl.pastaDoLog });
    },
  };
}

/** Roda `calibrar` com `VEGA_ANDAR_EM_USO=1` no ambiente, que o filho da regravação herda; restaura depois. */
export function calibrarComMarca(calibrar) {
  if (typeof calibrar !== "function") return null;
  return (...a) => {
    const antes = process.env[VARIAVEL_ANDAR_EM_USO];
    process.env[VARIAVEL_ANDAR_EM_USO] = "1";
    try {
      return calibrar(...a);
    } finally {
      if (antes === undefined) delete process.env[VARIAVEL_ANDAR_EM_USO];
      else process.env[VARIAVEL_ANDAR_EM_USO] = antes;
    }
  };
}

/** `registrar-evento`: o que a maestra observou, procedência `observado`. */
function registrarEvento(resto, ciclo, decl) {
  const acao = flag(resto, "--acao");
  if (!acao) throw new ErroPlano("uso", "registrar-evento exige --acao <a>");
  const saida = { acao, ciclo };
  for (const k of ["fase", "task", "sessao", "estado", "sha", "nonce", "modelo", "esforco"]) {
    const v = flag(resto, `--${k}`);
    if (v !== undefined) saida[k] = v;
  }
  const n = inteiro(flag(resto, "--tentativa"));
  if (n !== undefined) saida.tentativa = n;
  const r = logEventos.registrar(saida, { procedencia: "observado", quando: flag(resto, "--quando"), pasta: decl.pastaDoLog });
  return { acao: "evento-registrado", ciclo, ...r };
}

// ── servido contra pedido (VEGA-40 T6, AC-VEGA40-4) ─────────────────────────

/** `T3:<modelo>+T5:<modelo>` → Map task → valor. */
function porTask(texto) {
  const m = new Map();
  for (const par of String(texto ?? "").split("+")) {
    const i = par.indexOf(":");
    if (i > 0) m.set(par.slice(0, i), par.slice(i + 1));
  }
  return m;
}

/**
 * O pedido de uma ação de criação de sessão, achado no log pelo nonce: a ação com `nonce` próprio
 * (`criar-condutora` e as da troca) leva `modelo` e `esforco`; o `abrir` leva `nonces` na ordem das
 * tasks da leva, que é a ordem dos objetos `task` do evento, e o par por task em `modelos`/`esforcos`.
 * Vale a última intenção com o nonce que leva o par; a repetida sem par (`responder-de-novo`, a
 * pergunta do mesmo nonce) não apaga o pedido, e só sem nenhuma com par vale a última sem ele.
 * Sem achar, `null`.
 */
export function pedidoDoNonce(linhas, nonce) {
  const eventos = linhas.filter((l) => l.linha === "evento" && l.procedencia === "intencao");
  let semPar = null;
  for (let k = eventos.length - 1; k >= 0; k--) {
    const ev = eventos[k];
    const a = ev.atributos ?? {};
    const sufixo = (tipo) => ev.objetos?.filter((o) => o.tipo === tipo).map((o) => o.id.slice(o.id.lastIndexOf("/") + 1)) ?? [];
    const fase = sufixo("fase")[0] ?? null;
    if (a.nonce === nonce) {
      const p = { acao: ev.acao, fase, task: sufixo("task")[0] ?? null, tentativa: null, modelo: a.modelo ?? null, esforco: a.esforco ?? null };
      if (p.modelo || p.esforco) return p;
      semPar ??= p;
      continue;
    }
    const i = typeof a.nonces === "string" ? a.nonces.split("+").indexOf(nonce) : -1;
    if (i < 0) continue;
    const task = sufixo("task")[i] ?? null;
    const tent = ev.objetos?.find((o) => o.tipo === "tentativa" && task && o.id.includes(`/${task}/`));
    return {
      acao: ev.acao,
      fase,
      task,
      tentativa: tent ? Number(tent.id.slice(tent.id.lastIndexOf("/") + 1)) : null,
      modelo: porTask(a.modelos).get(task) ?? null,
      esforco: porTask(a.esforcos).get(task) ?? null,
    };
  }
  return semPar;
}

/**
 * O id `m` é o modelo que `nome` diz: `nome` contido nele, ou as mesmas palavras do rótulo do app em ordem
 * (`Nome Médio` × `nome-4-médio`), com só número de versão a mais no id.
 */
function casaNome(m, nome) {
  if (m.toLowerCase().includes(nome.toLowerCase())) return true;
  if (!nome.includes(" ")) return false;
  const palavras = (t) => t.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const doNome = palavras(nome);
  let i = 0;
  for (const p of palavras(m)) {
    if (p === doNome[i]) i++;
    else if (!/^\d+$/.test(p)) return false;
  }
  return doNome.length > 0 && i === doNome.length;
}

/**
 * O degrau de um modelo na escada do host (`{ mecanico: { model }, parecer, critico }`): o índice
 * do tier em `TIERS_DO_DESPACHO` cujo `model` é o id ou está contido nele (o apelido do tier
 * contido no id completo que o host reporta). Fora da escada, -1: não se compara, só se diz diferente.
 */
export function degrauDoModelo(modelo, escada) {
  if (typeof modelo !== "string" || !modelo || !escada) return -1;
  const m = modelo.toLowerCase();
  return TIERS_DO_DESPACHO.findIndex((t) => {
    const alias = typeof escada[t]?.model === "string" ? escada[t].model.toLowerCase() : "";
    return alias && alias !== "inherit" && casaNome(m, alias);
  });
}

function mesmoModelo(a, b, escada) {
  if (a === b) return true;
  if (casaNome(a, b) || casaNome(b, a)) return true;
  const da = degrauDoModelo(a, escada);
  return da >= 0 && da === degrauDoModelo(b, escada);
}

const PESO_DA_DIVERGENCIA = Object.freeze({ "sem-leitura": 1, acima: 2, diferente: 3, abaixo: 4 });

/**
 * Pedido contra servido. Pura. Modelo: o servido (`session_context.model`) e o do turno
 * (`last_served_model`, que pega o fallback de um turno) contra o pedido; vale o pior dos dois.
 * Esforço: na ordem global `NIVEIS_DE_ESFORCO`; pedido com esforço e servido sem leitura é
 * `sem-leitura`. Pedido nulo não se confere. Toda divergência leva aviso — nunca passa calada
 * (AC-VEGA40-4); a abaixo do pedido é o rebaixamento.
 *
 * @returns {{ divergencia: string[], aviso: string|null }}
 */
export function conferirServido({ pedido, servido, escada = null, sessao = null }) {
  const divergencia = [];
  if (pedido?.modelo) {
    let pior = null;
    for (const m of [servido?.modelo, servido?.modeloDoTurno].filter((x) => typeof x === "string" && x)) {
      if (mesmoModelo(pedido.modelo, m, escada)) continue;
      const dp = degrauDoModelo(pedido.modelo, escada);
      const ds = degrauDoModelo(m, escada);
      const tipo = dp >= 0 && ds >= 0 ? (ds < dp ? "abaixo" : "acima") : "diferente";
      if (!pior || PESO_DA_DIVERGENCIA[tipo] > PESO_DA_DIVERGENCIA[pior]) pior = tipo;
    }
    if (!servido?.modelo && !servido?.modeloDoTurno) pior = "sem-leitura";
    if (pior) divergencia.push(`modelo-${pior}`);
  }
  if (pedido?.esforco) {
    const e = servido?.esforco;
    if (!e) divergencia.push("esforco-sem-leitura");
    else if (e !== pedido.esforco) {
      const ip = NIVEIS_DE_ESFORCO.indexOf(pedido.esforco);
      const is = NIVEIS_DE_ESFORCO.indexOf(e);
      divergencia.push(`esforco-${ip >= 0 && is >= 0 ? (is < ip ? "abaixo" : "acima") : "diferente"}`);
    }
  }
  if (!divergencia.length) return { divergencia, aviso: null };
  const lado = (m, e) => `${m ?? "?"}/${e ?? "?"}`;
  const servidoTexto = lado(servido?.modelo, servido?.esforco) + (servido?.modeloDoTurno && servido.modeloDoTurno !== servido?.modelo ? ` (turno em ${servido.modeloDoTurno})` : "");
  const rebaixou = divergencia.some((d) => d.endsWith("-abaixo"));
  return {
    divergencia,
    aviso:
      `${rebaixou ? "rebaixamento" : "servido diferente do pedido"}: a sessão ${sessao ?? "criada"} pediu ${lado(pedido.modelo, pedido.esforco)} ` +
      `e foi servida em ${servidoTexto} (${divergencia.join(", ")}) — mostrar ao operador`,
  };
}

/**
 * `servido --sessao <id> --nonce <x> --modelo <session_context.model> [--modelo-do-turno <last_served_model>]
 * [--esforco <e>]`: a maestra o chama logo depois de cada `create_session`, com o que o `get_session`
 * reporta. Casa com a ação pelo nonce no log do ciclo, grava o evento `servido` (procedência
 * `observado`) com pedido e servido lado a lado e devolve o aviso quando divergem.
 */
/** Completa a linha do despacho com o servido; `{ perdida: "linha-perdida: <motivo>" }` quando não dá. Nunca lança. */
function completarLinhaDoServido({ raiz, nonce, servido }) {
  try {
    const achada = acharSincrono(nonce, { raiz });
    if (!achada?.ok || !achada.despacho_id) return { perdida: `linha-perdida: nenhuma linha de despacho com o nonce ${nonce}` };
    const feito = completarSincrono(
      achada.despacho_id,
      {
        "gen_ai.response.model": servido.modelo,
        "gen_ai.response.reasoning.level": servido.esforco ?? null,
      },
      { raiz },
    );
    return feito?.ok ? { perdida: null } : { perdida: `linha-perdida: ${feito?.motivo ?? "destino"}` };
  } catch (e) {
    return { perdida: `linha-perdida: ${e?.name ?? "throw"}` };
  }
}

function registrarServido(resto, ciclo, decl, repo) {
  const sessao = flag(resto, "--sessao");
  const nonce = flag(resto, "--nonce");
  const modelo = flag(resto, "--modelo");
  if (!sessao || !nonce || !modelo) throw new ErroPlano("uso", "servido exige --sessao <id> --nonce <x> --modelo <m> [--modelo-do-turno <m>] [--esforco <e>]");
  const servido = { modelo, modeloDoTurno: flag(resto, "--modelo-do-turno") ?? null, esforco: flag(resto, "--esforco") ?? null };
  const pedido = pedidoDoNonce(logEventos.lerLog(logEventos.arquivoDoLog(ciclo, decl.pastaDoLog)), nonce);
  let escada = null;
  // A declaração mora na raiz da árvore: chamado de uma subpasta, o verbo sobe até ela.
  const raiz = tentarGit(repo, ["rev-parse", "--show-toplevel"]);
  const despacho = despachoDoRepo(raiz.status === 0 && raiz.saida ? raiz.saida : repo);
  if (despacho?.hostDaConducao) {
    try {
      // A escada do host de destino (VEGA-43 T16). O pedido não guarda o tipo da task: entre o host do ciclo e os
      // declarados por tipo, vale a escada que conhece o modelo pedido.
      const destino = (tipo) => despacho.escadaDoHost(hostDeDestino(ciclo, tipo, { hosts: decl.hosts, padrao: despacho.hostDaConducao }));
      const doCiclo = destino(null);
      // A da condutora não segue o host do ciclo: a escada do padrão entra na busca.
      escada = [doCiclo, ...Object.keys(decl.hosts?.tipo ?? {}).map(destino), despacho.escadaDoHost(hostDaCondutora() ?? despacho.hostDaConducao)].find((e) => degrauDoModelo(pedido?.modelo, e) >= 0) ?? doCiclo;
    } catch (e) {
      process.stderr.write(`conducao: escada do host ilegível, o servido só se compara por igualdade — ${e.message}\n`);
    }
  }
  const { divergencia, aviso } = pedido
    ? conferirServido({ pedido, servido, escada, sessao })
    : { divergencia: [], aviso: `o nonce ${nonce} não casa com nenhuma ação no log do ciclo: o servido da sessão ${sessao} fica gravado sem o pedido ao lado — mostrar ao operador` };
  const evento = {
    acao: "servido",
    ciclo,
    fase: pedido?.fase ?? undefined,
    task: pedido?.task ?? undefined,
    tentativa: pedido?.tentativa ?? undefined,
    sessao,
    nonce,
    modelo: pedido?.modelo ?? undefined,
    esforco: pedido?.esforco ?? undefined,
    modeloServido: servido.modelo,
    modeloDoTurno: servido.modeloDoTurno ?? undefined,
    esforcoServido: servido.esforco ?? undefined,
    divergencia: divergencia.length ? divergencia.join("+") : undefined,
  };
  const r = logEventos.registrar(evento, { procedencia: "observado", quando: flag(resto, "--quando"), pasta: decl.pastaDoLog });
  // O log vem primeiro. Depois a linha do despacho (VEGA-40 T12): acha-se pelo nonce da ação e completa-se pelo
  // `despacho_id` dela (o id só vai ao filho; quem conduz não o vê). Não achar, ou o destino falhar, é aviso
  // `linha-perdida` e nunca muda a saída do `servido`.
  const linha = completarLinhaDoServido({ raiz: raiz.status === 0 && raiz.saida ? raiz.saida : repo, nonce, servido });
  return {
    ...(linha.perdida ? { avisoLinha: linha.perdida } : {}),
    acao: "servido",
    ciclo,
    sessao,
    nonce,
    pedido: pedido ? { acao: pedido.acao, task: pedido.task, modelo: pedido.modelo, esforco: pedido.esforco } : null,
    servido,
    divergencia,
    aviso,
    ...r,
  };
}

/**
 * Git que passou do prazo (T17, 20-a): desfecho nomeado `git-prazo-estourado`
 * como pergunta, com o comando e os `*.lock` achados sob o git-dir — o lock
 * que sobra é o que a próxima chamada encontraria. JSON no stdout (o `main`
 * sai 1); vai ao log quando há ciclo e o adaptador se lê.
 */
function gitPrazoEstourado(e, { verbo, repo, ciclo }, io) {
  const saida = pergunta.perguntar({
    acao: "perguntar",
    motivo: e.codigo,
    ...(ciclo ? { ciclo } : {}),
    verbo: verbo ?? null,
    comando: e.comando,
    prazoMs: e.prazoMs,
    locks: e.locks,
    detalhe: `${e.message} — nada além do que o git já tinha feito foi gravado; ver o lock antes de repetir`,
  });
  comPonteiro(saida);
  io.stderr.write(`conducao: ${e.codigo}: ${e.message}\n`);
  if (ciclo) {
    try {
      logar(saida, "intencao", undefined, adaptador.lerAdaptador(repo));
    } catch {
      // O adaptador ilegível não esconde o desfecho: o JSON sai igual.
    }
  }
  io.stdout.write(`${JSON.stringify(saida)}\n`);
}

/**
 * Recusa tipada do adaptador (`ErroAdaptador`: declaração ou código inválido)
 * ou do log (`ErroLogV0`: pasta do log com log v0, D-VEGA29-21) como pergunta,
 * com `motivo: e.codigo` — os verbos emitem JSON, e a recusa sai no mesmo
 * canal. A linha do stderr segue a de antes. Não vai ao log: o adaptador que
 * diz onde ele mora é o que não se leu, ou o log é o recusado. O `main` sai 1.
 */
function recusaComoPergunta(e, { verbo, ciclo }, io) {
  io.stderr.write(`conducao: ${e.codigo}: ${e.message}\n`);
  let saida;
  try {
    saida = pergunta.perguntar({
      acao: "perguntar",
      motivo: e.codigo,
      ...(ciclo ? { ciclo } : {}),
      verbo: verbo ?? null,
      detalhe: e.message,
    });
  } catch (p) {
    // Código fora da forma de motivo: a recusa já está no stderr; o JSON não sai, e o exit segue 1.
    io.stderr.write(`conducao: recusa sem pergunta (${p.message})\n`);
    return;
  }
  io.stdout.write(`${JSON.stringify(comPonteiro(saida))}\n`);
}

/**
 * O verbo da linha de comando. `io` é a saída, o ambiente e a pasta de quem chama (padrão: os do
 * processo). Devolve o código de saída; o `maestra-laco` devolve a promessa dele.
 */
export function main(argv, deQuemChama) {
  const io = { stdout: process.stdout, stderr: process.stderr, env: process.env, cwd: process.cwd(), ...deQuemChama };
  const [verbo, ...resto] = argv;
  const repoFlag = flag(resto, "--repo");
  let repo = path.resolve(io.cwd, repoFlag ?? ".");
  const ciclo = flag(resto, "--ciclo");
  const sair = (codigo, msg) => {
    io.stderr.write(`conducao: ${msg}\n`);
    return codigo;
  };
  try {
    if (verbo === "auditar") {
      const nota = flag(resto, "--nota");
      const ref = flag(resto, "--ref");
      if (!nota && !(ciclo && ref)) return sair(2, "auditar exige --nota <arquivo> ou --ciclo <id> --ref <ref>");
      const lista = (nome) => (flag(resto, nome) ?? "").split(",").map((x) => x.trim()).filter(Boolean);
      const saida = auditar({
        repo,
        ...(nota ? { nota: path.resolve(nota) } : { ciclo, ref }),
        exigirFases: lista("--exigir-fases"),
        exigirEncerramentos: lista("--exigir-encerramentos"),
      });
      io.stdout.write(`${JSON.stringify(saida)}\n`);
      return saida.violacoes.length ? 1 : 0;
    }
    if (verbo === "conferir-workflows") {
      const saida = conferirWorkflows({ repo });
      io.stdout.write(`${JSON.stringify(saida)}\n`);
      return saida.ok ? 0 : 1;
    }
    if (verbo === "ci") {
      const pr = flag(resto, "--pr");
      if (!pr) return sair(2, "ci exige --push-em <iso> --runs <json> --pr <json>");
      const prazo = inteiro(flag(resto, "--prazo-min"));
      const runs = lerEntrada(flag(resto, "--runs") ?? "[]", "--runs");
      const prLido = lerEntrada(pr, "--pr");
      const problemas = [runs.erro, prLido.erro].filter(Boolean);
      if (problemas.length) {
        const p = pergunta.perguntar({ acao: "perguntar", motivo: "entrada-invalida", ...(ciclo ? { ciclo } : {}), problemas, detalhe: `o ci não lê a entrada: ${problemas.join("; ")}` });
        io.stdout.write(`${JSON.stringify(comPonteiro(p))}\n`);
        return 1;
      }
      const saida = decidirCi({
        pushEm: flag(resto, "--push-em"),
        runs: runs.valor,
        pr: prLido.valor,
        agora: flag(resto, "--agora") ?? null,
        sha: flag(resto, "--sha") ?? null,
        ...(prazo !== undefined ? { prazoMin: prazo } : {}),
        veredito: vereditoDoCi(repo),
      });
      io.stdout.write(`${JSON.stringify(saida)}\n`);
      return 0;
    }
    if (verbo === "reinicio-valido") {
      const arquivo = flag(resto, "--arquivo");
      if (!arquivo) return sair(2, "reinicio-valido exige --arquivo <ponte-reinicio.json>");
      const { confirmacao } = carregarReinicio(arquivo, flag(resto, "--ponte-ativa-desde"), repo);
      const saida = confirmacao ?? { valido: false, motivo: "sem-registro" };
      io.stdout.write(`${JSON.stringify(saida)}\n`);
      return saida.valido ? 0 : 1;
    }
    if (verbo === "maestra-laco") {
      if (!ciclo) return sair(2, "maestra-laco exige --ciclo <id>");
      const sessao = flag(resto, "--sessao");
      if (!sessao) return sair(2, "maestra-laco exige --sessao <id desta sessão>");
      const entrada = lerEntrada(flag(resto, "--entrada") ?? "{}", "--entrada");
      if (entrada.erro) return sair(2, `maestra-laco: ${entrada.erro}`);
      const tree = repoFlag ?? io.cwd;
      const codigo = emitirLaco({ repo: tree, ciclo, sessao, entry: entrada.valor }, io);
      return codigo;
    }
    if (verbo === "pre-voo") {
      const herdeira = resto.includes("--herdeira");
      if (herdeira && !ciclo) return sair(2, "pre-voo --herdeira exige --ciclo <id>");
      const entrada = lerEntrada(flag(resto, "--entrada"), "--entrada");
      if (entrada.erro) return sair(2, `pre-voo: ${entrada.erro}`);
      const saida = preVoo({ repo, ciclo: ciclo ?? null, herdeira, entrada: entrada.valor ?? {} });
      comPonteiro(saida);
      if (ciclo && saida.acao === "perguntar") logar(saida, "intencao", undefined, adaptador.lerAdaptador(repo));
      io.stdout.write(`${JSON.stringify(saida)}\n`);
      return saida.acao === "perguntar" ? 1 : 0;
    }
    if (!ciclo) return sair(2, "--ciclo é obrigatório");
    if (verbo === "criar-ramo") {
      io.stdout.write(`${JSON.stringify(criarRamo({ repo, ciclo, tipo: flag(resto, "--tipo"), modo: flag(resto, "--modo") ?? null }))}\n`);
      return 0;
    }
    if (verbo === "etapa") {
      const rodadaBruta = flag(resto, "--rodada");
      const rodada = rodadaBruta === undefined ? undefined : (inteiro(rodadaBruta) ?? NaN);
      const arvore = path.resolve(flag(resto, "--arvore") ?? arvoreDoCiclo(ciclo, repo));
      const lido = tentarGit(arvore, ["rev-parse", "--abbrev-ref", "HEAD"]);
      // Árvore que o git não lê é outro defeito que "fora do ramo": diz o erro real.
      if (lido.status !== 0) throw new ErroPlano("arvore-ilegivel", `o git não lê o ramo de ${arvore}: ${(lido.erro || "sem saída").split("\n")[0]}`);
      const ramo = lido.saida === "HEAD" ? null : lido.saida;
      const doContexto = flag(resto, "--contexto-arquivo");
      let contexto;
      // Grafia que o `flag` não lê criaria a etapa sem o contexto, calada.
      const torta = resto.find((a) => a.startsWith("--contexto") && a !== "--contexto-arquivo");
      if (torta) throw new ErroPlano("uso", `${torta}: a forma é --contexto-arquivo <arquivo>`);
      if (resto.includes("--contexto-arquivo")) {
        if (!doContexto || doContexto.startsWith("--")) throw new ErroPlano("uso", "--contexto-arquivo exige o caminho do arquivo");
        try {
          contexto = readFileSync(doContexto, "utf8");
        } catch (e) {
          throw new ErroPlano("contexto-ilegivel", `--contexto-arquivo ${doContexto}: ${e.message}`);
        }
      }
      const saida = pedidoDaEtapa({ repo, ciclo, etapa: resto[0]?.startsWith("--") ? undefined : resto[0], rodada, arvore, ramo, contexto });
      io.stdout.write(`${JSON.stringify(saida)}\n`);
      return 0;
    }
    if (verbo === "conferir" && !resto.some((a) => /^T\d{1,3}$/.test(a))) return sair(2, "conferir exige T<k>");
    if (repoFlag === undefined && (VERBOS_DA_ARVORE.has(verbo) || VERBOS_GIT.has(verbo))) repo = arvoreDoCiclo(ciclo, io.cwd);
    const decl = adaptador.lerAdaptador(repo);
    if (verbo === "registrar-evento") {
      io.stdout.write(`${JSON.stringify(registrarEvento(resto, ciclo, decl))}\n`);
      return 0;
    }
    if (verbo === "servido") {
      io.stdout.write(`${JSON.stringify(registrarServido(resto, ciclo, decl, repo))}\n`);
      return 0;
    }
    if (verbo === "voltar-a-perguntar") {
      io.stdout.write(`${JSON.stringify(voltarAPerguntar({ ciclo, motivo: flag(resto, "--motivo"), recibo: flag(resto, "--recibo"), decl }))}\n`);
      return 0;
    }
    if (VERBOS_GIT.has(verbo)) {
      const saida = verboDeGit(verbo, resto, { repo, ciclo });
      logar(saida, saida.acao === "perguntar" ? "intencao" : "registrado", undefined, decl);
      for (const e of eventosDeConserto(saida)) logar(e, "registrado", undefined, decl);
      logarEntrega(saida, { repo, ciclo, decl });
      io.stdout.write(`${JSON.stringify(saida)}\n`);
      // Escrita parcial (T17): a marca está no ramo, a cópia não — sai 1 com o JSON, para a maestra rodar o remédio.
      return saida.acao === "perguntar" || saida.acao === gitConducao.DESFECHO_SEM_COPIA ? 1 : 0;
    }
    if (verbo === "andar") {
      // D-VEGA43-2: roda os passos do script e emenda o seguinte; devolve o julgamento ou o lote do host.
      const { reinicio } = carregarReinicio(flag(resto, "--reinicio"), flag(resto, "--ponte-ativa-desde"), repo);
      if (resto.includes("--nivel")) return sair(2, MOTIVO_SEM_NIVEL);
      const entrada = lerEntrada(flag(resto, "--entrada"), "--entrada");
      const chamarProximo = () =>
        registrarIntencao(
          proximo({
            repo,
            ciclo,
            entrada: entrada.valor ?? {},
            entradaErro: entrada.erro ?? null,
            reinicio,
            modelo: modeloDaFlag(resto),
            consertos: consertosDoVerbo(resto, { repo, ciclo }),
            decisoes: decisoesDoVerbo(resto, { repo, ciclo }),
            origemDaEntrada: origemDaEntradaDoVerbo(resto),
          }),
          decl,
        );
      // O resultado entra no log antes do `proximo` seguinte (retoma pelo nonce).
      const executarPasso = (a) => executarPassoDoAndar(a, { repo, ciclo, decl });
      // D-VEGA43-3: o adaptador do projeto regrava a calibração, síncrona, antes de o `proximo` decidir.
      const regravar = despachoDoRepo(repo)?.regravarCalibracao;
      const registro = registroDoLog({ ciclo, decl });
      const saida = andarOsPassos({ proximo: chamarProximo, executar: executarPasso, registro, calibrar: calibrarComMarca(regravar), ...destinoDoAndar({ repo, ciclo, decl, registro, aprovacoes: entrada.valor?.aprovacoes }) });
      io.stdout.write(`${JSON.stringify(saida)}\n`);
      if (saida.parou === "passo-falhou" || saida.parou === "sem-avanco" || saida.parou === "calibracao-falhou") return 1;
      return 0;
    }
    let saida;
    if (verbo === "proximo") {
      const { reinicio, confirmacao } = carregarReinicio(flag(resto, "--reinicio"), flag(resto, "--ponte-ativa-desde"), repo);
      if (confirmacao && !confirmacao.valido)
        io.stderr.write(`conducao: registro de reinício ignorado (${confirmacao.motivo}) — a queda não fica coberta\n`);
      if (resto.includes("--nivel")) return sair(2, MOTIVO_SEM_NIVEL);
      const entrada = lerEntrada(flag(resto, "--entrada"), "--entrada");
      saida = proximo({
        repo,
        ciclo,
        fase: flag(resto, "--fase") ?? null,
        entrada: entrada.valor ?? {},
        entradaErro: entrada.erro ?? null,
        reinicio,
        modelo: modeloDaFlag(resto),
        // A conta da fase vem do git e do log da condução; `--consertos` a sobrescreve (VEGA-42 T25).
        consertos: consertosDoVerbo(resto, { repo, ciclo }),
        decisoes: decisoesDoVerbo(resto, { repo, ciclo }),
        origemDaEntrada: origemDaEntradaDoVerbo(resto),
      });
      logar(saida, "intencao", undefined, decl);
    }
    else if (verbo === "retomar") saida = retomar({ repo, ciclo });
    else if (verbo === "maestra-atendeu") {
      saida = gitConducao.gravarAtendido({ repo, ciclo, nonce: flag(resto, "--nonce"), sessao: flag(resto, "--sessao-criada") });
      logar(saida, saida.acao === "perguntar" ? "intencao" : "registrado", undefined, decl);
      io.stdout.write(`${JSON.stringify(saida)}\n`);
      return saida.acao === "perguntar" ? 1 : 0;
    } else if (verbo === "maestra-retomar") saida = gitConducao.lerRegistroDaMaestra({ repo, ciclo });
    else if (verbo === "maestra") {
      saida = maestra({
        repo,
        ciclo,
        sessao: flag(resto, "--sessao"),
        linhagem: flag(resto, "--linhagem"),
        contexto: flag(resto, "--contexto"),
        nonce: flag(resto, "--nonce") ?? null,
        anterior: flag(resto, "--anterior") ?? null,
        ordinal: flag(resto, "--ordinal") === undefined ? 1 : (inteiro(flag(resto, "--ordinal")) ?? NaN),
        registro: flag(resto, "--registro") ?? null,
        herdeira: flag(resto, "--herdeira") ?? null,
        compactou: resto.includes("--compactou"),
        troca: resto.includes("--troca"),
        forcarComSim: resto.includes("--forcar-com-sim") ? (flag(resto, "--forcar-com-sim") ?? "") : null,
      });
      // D-VEGA34-7: o par sessão local → ciclo, para o gancho `pergunta-na-maestra` achar a maestra.
      // A falha do marcador não trava o verbo, mas sai na resposta: sem ele a maestra não recebe as perguntas.
      try {
        const variavel = varDaSessaoLocal();
        if (!gravarMarcadorDaMaestra({ sessao: (variavel && io.env[variavel]) || null, ciclo })) {
          saida.marcador = `nao-gravado: sem id de sessao valido em ${variavel || "(variavel nao declarada)"}`;
        }
      } catch (e) {
        saida.marcador = `nao-gravado: ${e?.code ?? e?.name ?? "erro"}`;
      }
      if (saida.marcador) io.stderr.write(`conducao maestra: marcador ${saida.marcador}; as perguntas das filhas nao chegam por gancho\n`);
      logar(saida, "intencao", undefined, decl);
      io.stdout.write(`${JSON.stringify(saida)}\n`);
      return saida.acao === "perguntar" ? 1 : 0;
    }
    else if (verbo === "conferir") {
      const task = resto.find((a) => /^T\d{1,3}$/.test(a));
      saida = conferir({ repo, ciclo, task });
      if (saida.acao === "perguntar") {
        logar(saida, "intencao", undefined, decl);
        io.stdout.write(`${JSON.stringify(saida)}\n`);
        return 1;
      }
    } else
      return sair(2, `verbo desconhecido: ${verbo ?? "(nenhum)"} — proximo | andar | conferir | retomar | auditar | pre-voo | etapa | criar-ramo | registrar-evento | ${[...VERBOS_GIT].join(" | ")} | voltar-a-perguntar`);
    io.stdout.write(`${JSON.stringify(saida)}\n`);
    return 0;
  } catch (e) {
    if (e instanceof ErroGitPrazo) {
      gitPrazoEstourado(e, { verbo, repo, ciclo }, io);
      return 1;
    }
    if (e instanceof ErroPlano) return sair(e.codigo === "teto-do-chamador" ? 2 : 1, `${e.codigo}: ${e.message}`);
    if (e instanceof adaptador.ErroAdaptador || e instanceof logEventos.ErroLogV0) {
      recusaComoPergunta(e, { verbo, ciclo }, io);
      return 1;
    }
    return sair(2, e.stack ?? String(e));
  }
}

const direto = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (direto) {
  const codigo = main(process.argv.slice(2));
  if (typeof codigo === "number") process.exitCode = codigo;
  else codigo.then((c) => (process.exitCode = c));
}

export const SCRIPT = fileURLToPath(import.meta.url);
/** O `proximo` do `andar`: ponteiro e intenção no log; fora de `main` para o extrator de códigos ler só `return` com literal. */
function registrarIntencao(p, decl) {
  comPonteiro(p);
  logar(p, "intencao", undefined, decl);
  return p;
}

/**
 * A pasta própria de uma tentativa aberta fora do host padrão: árvore solta no marcador, no cache do
 * usuário. Nunca a árvore conduzida: a operária faz `checkout --detach` na pasta em que nasce.
 * `criada` diz se este passo a criou: só essa ele pode remover.
 */
function pastaDaOperaria({ repo, ciclo, task, tentativa, marcador }) {
  const cache = process.env.XDG_CACHE_HOME || path.join(homedir(), ".cache");
  const pasta = path.join(cache, PASTA_DAS_OPERARIAS, `${ciclo}-${task}-${tentativa}-${marcador.slice(0, 8)}`);
  if (existsSync(pasta)) return { pasta, criada: false };
  const r = tentarGit(repo, ["worktree", "add", "--detach", pasta, marcador]);
  if (r.status !== 0) throw new ErroPlano("pasta-da-operaria", `o git não criou ${pasta}: ${(r.erro || "sem saída").split("\n")[0]}`);
  return { pasta, criada: true };
}

/** Os processos com o diretório de trabalho dentro de `pasta`. Só o Linux responde; no Windows o `git worktree remove` já recusa a pasta em uso. */
export function processosNaPasta(pasta) {
  if (!existsSync("/proc/self/cwd")) return [];
  const alvo = realpathSync(pasta);
  return readdirSync("/proc").filter((pid) => {
    if (!/^\d+$/.test(pid)) return false;
    try {
      const cwd = readlinkSync(`/proc/${pid}/cwd`);
      return cwd === alvo || cwd.startsWith(alvo + path.sep);
    } catch {
      // Saiu enquanto se lia, ou é de outro usuário.
      return false;
    }
  });
}

/** Remove, sem `--force`, a árvore que o passo criou; devolve por que ela ficou, se ficou. */
function soltarPasta(repo, pasta) {
  // O `encerrar` do adaptador já pode ter removido a árvore limpa.
  if (!existsSync(pasta)) return [];
  const vivos = processosNaPasta(pasta);
  if (vivos.length) return [`a pasta ${pasta} ficou de pé: há processo vivo nela (pid ${vivos.join(", ")})`];
  const r = tentarGit(repo, ["worktree", "remove", pasta]);
  return r.status === 0 ? [] : [`a pasta ${pasta} ficou de pé: ${(r.erro || "o git recusou").split("\n")[0]}`];
}

/**
 * O destino de cada task no `andar` (VEGA-43 T42): o host é o `hostDeDestino` do tipo da task; fora do
 * padrão, a tentativa se abre aqui (o mesmo `abrir` do verbo, sem o modo da maestra: o adaptador do
 * destino prova o `auto` dele) e a partida vai como pedido. Tentativa que já estava aberta não se relança,
 * salvo a que o log diz que não chegou a abrir sessão nem ganhou a marca de falha.
 *
 * O `desfazer` (T45) roda quando a sessão não abre: solta a pasta criada aqui e grava a falha da
 * tentativa como de ambiente, para o `proximo` seguinte a reabrir.
 */
export function destinoDoAndar({ repo, ciclo, decl, registro, git = gitConducao, env = process.env, registroDeHosts = REGISTRO_DE_HOSTS, aprovacoes = [], perguntas = undefined }) {
  const despacho = despachoDoRepo(repo);
  const coordenadas = (task) => coordenadasDaTaskNoCommit(repo, "HEAD", ciclo, task);
  // A condutora no app (T49) não tem a ferramenta de sessão do host padrão: a herdeira abre pelo adaptador.
  const noApp = hostDaCondutora(env) !== null;
  let plano = null;
  return {
    ...(noApp ? { condutora: registroDeHosts[hostAtual(env, { registro: registroDeHosts })], pastaDaCondutora: repo } : {}),
    instanciaDaTask: (t) => {
      plano ??= lerPlanoNoCommit(repo, "HEAD", ciclo).plano;
      const task = plano.tasks.find((x) => x.id === t.task);
      if (!task) throw new ErroPlano("task-fora-do-plano", `${t.task} não está no plano do HEAD`);
      return { publicacao: task.publicacao, simProprio: task.simProprio };
    },
    simProvado: (t) => simProvadoDaTask({ ciclo, task: t.task, aprovacoes, perguntas: perguntas === undefined ? pecasDoConsentimento(repo).perguntas : perguntas }),
    hostDaTarefa: (t) => {
      const tipo = tipoDaTask(coordenadasEscritas(coordenadas(t.task)), despacho);
      return hostDeDestino(ciclo, tipo, { hosts: decl.hosts, padrao: despacho?.hostDaConducao ?? HOST_PADRAO });
    },
    abrirNoDestino: (t, destino) => {
      const f = t.falhaAnterior;
      const { task, tentativa, nonce } = t;
      const aberta = git.abrir({ repo, ciclo, task, tentativa, nonce, falhou: f ? { tentativa: f.tentativa, coberta: f.coberta, motivo: f.motivo ?? null } : null });
      logar(aberta, aberta.acao === "perguntar" ? "intencao" : "registrado", undefined, decl);
      for (const e of eventosDeConserto(aberta)) logar(e, "registrado", undefined, decl);
      if (aberta.acao !== "aberta") throw new ErroPlano(aberta.motivo ?? "abrir-recusado", aberta.detalhe ?? "o abrir não abriu a tentativa");
      let adotando = false;
      if (aberta.jaAberta) {
        const antes = registro.aberturaFalha({ task, tentativa });
        if (antes === "registrada") throw new ErroPlano("tentativa-falhou", `${task} tentativa ${tentativa} já tem a falha gravada: o proximo seguinte abre a próxima`);
        // O host que adota retoma a sessão da mesma tentativa pelo `abrir` dele, em vez de abrir outra (D-VEGA43-32).
        adotando = antes === null && registroDeHosts[destino]?.adota === true;
        if (antes !== "sem-registro" && !adotando) throw new ErroPlano("tentativa-ja-aberta", `${task} tentativa ${tentativa} já estava aberta: conferir a sessão antes de abrir outra`);
      }
      let criada = null;
      const desfazer = (motivo) => {
        // Adoção que não deu (PC fora, app fechado) não é falha da tentativa: ela pode estar rodando.
        if (adotando) return [];
        const notas = criada ? soltarPasta(repo, criada) : [];
        let estado = "sem-registro";
        try {
          const r = git.registrarFalha({ repo, ciclo, task, tentativa, coberta: "ambiente", motivo: `a abertura no host ${destino} falhou: ${motivo.split("\n")[0].slice(0, 300)}` });
          logar(r, r.acao === "perguntar" ? "intencao" : "registrado", undefined, decl);
          if (r.acao === "perguntar") notas.push(`a falha da tentativa não foi gravada (${r.motivo}): a task se reabre na mesma tentativa`);
          else {
            estado = "registrada";
            if (r.acao === gitConducao.DESFECHO_SEM_COPIA) notas.push("a marca de falha não chegou à cópia no origin: rodar empurrar-copia");
          }
        } catch (e) {
          notas.push(`a falha da tentativa não foi gravada (${e.message}): a task se reabre na mesma tentativa`);
        }
        registro.gravarAberturaFalha({ task, tentativa, nonce, motivo: estado });
        return notas;
      };
      try {
        const pedido = partidaComCoordenadas(aberta, coordenadas(task)).partida;
        const { pasta, criada: nova } = pastaDaOperaria({ repo, ciclo, task, tentativa, marcador: aberta.marcador });
        if (nova) criada = pasta;
        return { pedido, pasta, desfazer };
      } catch (e) {
        const notas = desfazer(e.message);
        throw new Error([e.message, ...notas].join(" · "));
      }
    },
  };
}

/** Um passo do script que o `andar` executa; erro de plano vira `{ erro }`, o resto sobe. */
function executarPassoDoAndar(a, { repo, ciclo, decl }) {
  const verboDoPasso = VERBO_DO_PASSO[a.acao](a);
  try {
    const r = verboDeGit(verboDoPasso[0], verboDoPasso.slice(1), { repo, ciclo });
    logar(r, r.acao === "perguntar" ? "intencao" : "registrado", undefined, decl);
    logarEntrega(r, { repo, ciclo, decl });
    return r;
  } catch (e) {
    if (e instanceof ErroPlano) return { erro: `${e.codigo}: ${e.message}` };
    throw e;
  }
}

