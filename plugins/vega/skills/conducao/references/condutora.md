# Condutora — o que ela faz sob a maestra

O lado da condutora na condução em 3 níveis: a entrada do `proximo`, a passagem, o que ela manda à maestra e a pergunta ao operador. O laço, os ramos, a mesclagem e a herdeira da maestra são da maestra ([`maestra.md`](maestra.md)); a condutora não precisa abri-lo.

## A entrada e a passagem

A condutora soma à entrada do `proximo` `maestra` (o `parent_session_id` do `get_session` dela) e `linhagem`. Sem `maestra`, sai `perguntar maestra-ausente`. Onde 2 níveis emitem `criar-condutora`, o `proximo` emite `pedir-herdeira`, com o mesmo nonce. A condutora:

1. roda o `comando` da ação (`pedir-herdeira --nonce <nonce> --entrada <a mesma do proximo>`), que refaz o `proximo` e grava o pedido no origin (`refs/conducao-brief/<ciclo>/pedido/<nonce>`): texto, modelo, esforço e nome da herdeira;
2. manda a `mensagem` da ação (`PASSAR <fase> <nonce>`) à `maestra` por `send_message`, e espera;
3. com `HERDEIRA <sessão> <nonce> <maestra>`: confere pelo `get_session` que o título da sessão é o `nome` da ação (ação emitida antes do padrão de 28/11/2026 leva o nome antigo, sem a letra do contador — `· 2` onde hoje sai `· h2`; vale o `nome` que a ação trouxe), põe `herdeira: { sessao, criadaEm }` na entrada e segue a ordem da troca (SKILL §6), igual à de 2 níveis. A `<maestra>` da resposta passa a ser a `maestra` da entrada: depois de uma passagem de maestra, a mãe desta condutora está arquivada, e um novo pedido (`retomar-da-passagem`), uma `PERGUNTA` ou uma `PARADA` vão à maestra que respondeu.

Sem `sessaoMaestra` (o id desta sessão) na entrada, sai `perguntar pedinte-ausente`: a maestra não teria a quem responder.

No `fechar-ciclo`, o `criar` vem como `pedir-herdeira`. A ordem é: o comando dele, o `encerrar-sessao --fase ciclo`, a mensagem, e parar.

## O que ela manda à maestra

O que vai à maestra por `send_message`, pela primeira linha:

- **`PERGUNTA <p-…>`** — pergunta registrada ao operador (§A pergunta).
- **`PARADA <motivo>`** — só quando a condutora parou e não segue sozinha: recusa de verbo, passo que sai ≠ 0.
- **`AVISO <assunto>`** — a condutora seguiu e não há o que fazer: o `avisoOperador` ou o `aviso` de uma ação que andou. O `avisar` que a deixou esperando é `PARADA`; na dúvida, também.
- **`PASSAR`, `PUBLICAR` e `MESCLAR`** — a linha que a ação, ou o rito do planejamento e do fechamento, manda.

## A pergunta

O operador responde na sessão da maestra. A pergunta é registrada pela condutora, e a prova é a de sempre (`origemEfetiva` sobre o transcript da condutora): a maestra mostra o bloco e leva o recibo; a condutora grava e confere ([`contrato.md`](contrato.md) §A resposta que chega por outra sessão, com a maestra no papel do hub).

**Na condutora**, a cada gate (SKILL §3.1, inclusive a pergunta de filha):

1. abre a pergunta pelo `comando.mjs abrir` e mostra o bloco na própria sessão, como em 2 níveis: a marca `<!-- pergunta p-… -->` no transcript dela é o que o gancho pareia depois;
2. manda à `maestra` da entrada, por `send_message`, a linha `PERGUNTA <p-…>`, e para.

A pergunta que a **operária** abriu (o bloco saiu no transcript dela, e a condutora o leva à maestra sem reabrir) segue o mesmo caminho: a prova da resposta se relê também no transcript da condutora, só pelo recibo conferido (`get_event:`), e só com o repasse amarrado ali — o `send_message` desta condutora à sessão do recibo com a 1ª linha `PERGUNTA <p-…>`, depois dele o `RESPOSTA <p-…>` dessa mesma sessão com o `Recibo:`, e nenhuma outra pergunta nomeada pelo mesmo recibo. O evento continua conferido como sempre (do operador, posterior à abertura, com a escolha). O gancho da condutora grava essa autoria no fim do turno, mesmo com a resposta já gravada pelo `responder --recibo` (hotfix pareador-pergunta-de-operaria, D56a do LABS-24, p-9172e62fbd58ace5).

**`T<k> respondida-aqui <nonce>`** da operária: o operador respondeu dentro dela, e ela já seguiu. Conferir o turno dele por `list_events` da sessão da operária, contar à maestra por `AVISO <p-…> respondida na operária`, para ela não cobrar mais aquela pergunta, e gravar `respondidaEm` no item de `perguntasAbertas`. Não mandar outra resposta à operária.

**De volta à condutora**, com `RESPOSTA <p-…>` da `maestra` da entrada, no mesmo turno e nesta ordem:

1. `get_event` com a sessão e o evento do `Recibo:`. É a chamada que o gancho reconfere (`digitado-no-hub-conferido`): sem ela, a resposta fica `repasse-hub` e não vale. Mensagem com prints colados passa do teto da ferramenta, e o Claude Code salva o resultado num arquivo da sessão: o gancho lê esse arquivo (o da pasta `tool-results` da sessão, do tamanho que o aviso declara, sem escrita depois) e confere igual, pelos blocos de texto; nunca pedir ao operador que reenvie só o texto, e o literal do passo 2 sai do bloco de texto desse arquivo (hotfix vega-recibo-com-imagens, D74 do ATRM-60);
2. `comando.mjs responder --pergunta <p-…> --literal "<texto do evento, verbatim>" --recibo "<sessão> <evento>" --por hub:<maestra>`: o literal vem do `get_event`, nunca da mensagem. O `--por` só registra por onde a resposta chegou (`rota.por`), e a prova não depende dele: esquecido, a resposta segue valendo pela autoria, e não se regrava nem se reabre por ele (o `--por` não se grava depois). No texto livre, o mesmo: o gancho confere o evento (mensagem do operador, posterior à abertura, sem número nem letra) e a releitura confere o literal gravado contra ele, então o literal é o texto do evento sem uma letra mudada. Se a pergunta já tem resposta sem prova (`cede: resposta-sem-prova-cede` na saída), nada se regrava: a resposta provada vale pela autoria que o gancho grava, e a `origemEfetiva` a lê; seguir para o passo 3, sem abrir outra pergunta. Resposta já provada com outro texto segue recusando (uma resposta por pergunta);
3. `conducao.mjs resposta-da-maestra --pergunta <p-…> --maestra <maestra da entrada>`. Sai `aplicar` só com a resposta do operador nesta sessão (`digitado`) ou na da maestra da entrada (`digitado-no-hub-conferido`, com o recibo nela). Recusa (`resposta-de-outra-sessao`, `recibo-nao-conferido`, `origem-sem-prova`, `resposta-ausente`, `registro-fora`) ⇒ nada aplicado, e `PARADA <motivo>` à maestra;
4. com `aplicar`, o verbo que o motivo pede, citando a resposta gravada: `autorizar-ciclo F<n> --sim "<texto da opção>" --pergunta <p-…> --maestra <maestra>`, `aprovacoes`, `registrar-conferencia --operador "<texto do evento>"`.

O `--maestra` vem da entrada da condutora (o `parent_session_id` do `get_session`, ou o último `HERDEIRA`), nunca de mensagem. Texto livre não é a opção de verbo nenhum: com `aplicar`, a condutora o lê pelo `get_event` e segue o que ele decide quando isso não pede verbo com a opção (seguir sem re-plano, por exemplo); o que pede a opção (`autorizar-ciclo --sim`, `aprovacoes`) ou que o texto deixa em dúvida abre outra pergunta. O operador ainda pode responder direto na sessão da condutora (`digitado`, como em 2 níveis).

O `autorizar-ciclo` confere sozinho: com a marca de 3 níveis no ramo, sem `--maestra` recusa (`maestra-ausente`), e o repasse sem recibo conferido recusa (`recibo-nao-conferido`). `aprovacoes` e `registrar-conferencia --operador` não leem a pergunta, nem em 2 níveis: em 3, só depois de `resposta-da-maestra` sair `aplicar`.
