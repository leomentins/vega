# Condutora — o que ela faz sob a maestra

O lado da condutora na condução em 3 níveis: a entrada do `proximo`, o que ela manda à maestra e a pergunta ao operador. O laço da maestra, os ramos, a mesclagem e a herdeira dela são da maestra ([`maestra.md`](maestra.md)); a condutora não precisa abri-lo.

## A entrada

A condutora soma à entrada do `proximo` `maestra` (o `parent_session_id` do `get_session` dela) e `linhagem`. Sem `maestra`, sai `perguntar maestra-ausente`. A passagem à herdeira (`pedir-herdeira`, `PASSAR <fase> <nonce>`, `HERDEIRA`) é só do modo antigo ([`two-modes.md`](two-modes.md) §Passagem entre condutoras).

## Modo novo

Ciclo com a marca `Conducao: ciclo ramo maestra` ([`two-modes.md`](two-modes.md)):

- **A árvore é a linha da fase.** `conducao.mjs proximo --fase F<n>`: o verbo decide só essa fase e antes traz para a linha o que as outras já juntaram. A linha tem cópia no origin (`refs/conducao-linha/<ciclo>/F<n>`), não tem proposta nem CI, e a condutora grava só nela: sem ramo, sem posse, sem push do ramo.
- **Task conferida é task entregue.** A saída traz `avisarMaestra` (`ENTREGA <T<k>> <sha8>`): mandá-la à maestra por `send_message`.
- **Publicar e mesclar são da maestra.** A task que publica confere-se antes, com `registrar-conferencia <T<k>> --verificacao verde --publicacao pendente`, e vai no `ENTREGA`. No `PUBLICADA <T<k>>`: verificação pós-publicação e `--publicacao feita`, entregando de novo. `PUBLICAÇÃO FALHOU` ⇒ consertar o que o gate disse; só o não do operador grava `recusar-publicacao`, seguido de `undo-delivery`. Dependente da pendente espera.
- **O que a maestra manda:** `JUNÇÃO RECUSADA` ⇒ consertar na linha, com o subject da task, e `empurrar-copia` (a junção aceita a entrega nova). `CI VERMELHO` é de task **já juntada**: o mesmo conserto, e ela só volta ao laço reconferida (`registrar-conferencia <T<k>> --verificacao verde --publicacao nao-se-aplica`, ou `pendente` na que publica e ainda não publicou), com o `ENTREGA`; o mesmo depois de um `CARIMBO`; `CARIMBO <sha8>` ⇒ carimbar a faixa (`carimbar.mjs --fase F<n>`) e entregar; `undo-delivery <T<k>>` ⇒ rodar o verbo na linha e entregar o desfazimento; `ENTROU`, `VERDE`, `BANCO LIVRE <sha>` ⇒ chamar o `proximo` (o sha do `BANCO LIVRE` entra como `ci` verde).
- **A rodada verde vem da maestra.** A condutora não lê CI: o `VERDE <sha8>` entra na entrada como `ci: { sha, veredito: "verde" }`, mantido nas chamadas seguintes. Sem ele o fechamento fica em `esperar ci-pendente`.
- **Encerrar a fase:** com a rodada verde que contém o fechamento, o `proximo` emite `encerrar-sessao` (`conducao.mjs encerrar-sessao --fase F<n> --nonce <nonce>`), manda à maestra `ENCERRADA F<n> (rodar o maestra-laco)` e para.
- **Sim do ciclo** (modo novo): gravado o `autorizar-ciclo`, mandar à maestra `SIM-DO-CICLO F<n> (rodar o maestra-laco)`. Em `esperar sim-do-ciclo-pendente`, outra fase já pediu: parar até a maestra mandar `SIM DO CICLO`.
- **Liberação das publicações:** a pergunta de publicação é a do verbo, byte a byte: `conducao.mjs pergunta-de-publicacao T<k>` devolve ponteiro, título e as três opções (só esta · esta e as próximas do ciclo · não). Abrir sempre com o `--ciclo` (pergunta sem ciclo não é lida). Quando o operador pedir para retirar, `conducao.mjs pergunta-de-publicacao` sem task devolve as opções manter e retirar, no mesmo ponteiro; a resposta gravada vale sozinha: seguem os passos 1 a 3 de §A pergunta, e só o verbo do passo 4 não existe.
- **Parada tem alcance** (`stop-scope.mjs`): a pergunta segura a task, as citadas ou só a publicação; o resto da fase segue.

## O que ela manda à maestra

O que vai à maestra por `send_message`, pela primeira linha:

- **`PERGUNTA <p-…>`** — pergunta registrada ao operador (§A pergunta).
- **`PARADA <motivo>`** — só quando a condutora parou e não segue sozinha: recusa de verbo, passo que sai ≠ 0.
- **`AVISO <assunto>`** — a condutora seguiu e não há o que fazer: o `avisoOperador` ou o `aviso` de uma ação que andou. O `avisar` que a deixou esperando é `PARADA`; na dúvida, também.
- **`ENTREGA`** (modo novo), **`PASSAR`** e **`PUBLICAR`** (modo antigo), **`MESCLAR`** e **`EXPORTAR`** (peças exportadas, no fechamento), e no modo novo **`SIM-DO-CICLO`** e **`ENCERRADA`** — a linha que a ação, ou o rito do planejamento e do fechamento, manda.

## A pergunta

O operador responde na sessão da maestra. A pergunta é registrada pela condutora, e a prova é a de sempre (`origemEfetiva` sobre o transcript da condutora): a maestra mostra o bloco e leva o recibo; a condutora grava e confere ([`contrato.md`](contrato.md) §A resposta que chega por outra sessão, com a maestra no papel do hub).

**Na condutora**, a cada gate (SKILL §3.1, inclusive a pergunta de filha):

1. abre a pergunta pelo `comando.mjs abrir` e mostra o bloco na própria sessão, como em 2 níveis: a marca `<!-- pergunta p-… -->` no transcript dela é o que o gancho pareia depois;
2. manda à `maestra` da entrada, por `send_message`, a linha `PERGUNTA <p-…>`, e para o que a pergunta segura; o resto segue pelo `proximo`.

A pergunta que a **operária** abriu (o bloco saiu no transcript dela, e a condutora o leva à maestra sem reabrir) segue o mesmo caminho: a prova da resposta se relê também no transcript da condutora, só pelo recibo conferido (`get_event:`), e só com o repasse amarrado ali — o `send_message` desta condutora à sessão do recibo com a 1ª linha `PERGUNTA <p-…>`, depois dele o `RESPOSTA <p-…>` dessa mesma sessão com o `Recibo:`, e nenhuma outra pergunta nomeada pelo mesmo recibo. O evento continua conferido como sempre (do operador, posterior à abertura, com a escolha). O gancho da condutora grava essa autoria no fim do turno, mesmo com a resposta já gravada pelo `responder --recibo`.

**`T<k> respondida-aqui <nonce>`** da operária: o operador respondeu dentro dela, e ela já seguiu. Conferir o turno dele por `list_events` da sessão da operária, contar à maestra por `AVISO <p-…> respondida na operária`, para ela não cobrar mais aquela pergunta, e gravar `respondidaEm` no item de `perguntasAbertas`. Não mandar outra resposta à operária.

**De volta à condutora**, com `RESPOSTA <p-…>` da `maestra` da entrada, no mesmo turno e nesta ordem:

1. `get_event` com a sessão e o evento do `Recibo:`. É a chamada que o gancho reconfere (`digitado-no-hub-conferido`): sem ela, a resposta fica `repasse-hub` e não vale. Mensagem com prints colados passa do teto da ferramenta, e o Claude Code salva o resultado num arquivo da sessão: o gancho lê esse arquivo (o da pasta `tool-results` da sessão, do tamanho que o aviso declara, sem escrita depois) e confere igual, pelos blocos de texto; nunca pedir ao operador que reenvie só o texto, e o literal do passo 2 sai do bloco de texto desse arquivo;
2. `comando.mjs responder --pergunta <p-…> --literal "<texto do evento, verbatim>" --recibo "<sessão> <evento>" --por hub:<maestra>`: o literal vem do `get_event`, nunca da mensagem. O `--por` só registra por onde a resposta chegou (`rota.por`), e a prova não depende dele: esquecido, a resposta segue valendo pela autoria, e não se regrava nem se reabre por ele (o `--por` não se grava depois). No texto livre, o mesmo: o gancho confere o evento (mensagem do operador, posterior à abertura, sem número nem letra) e a releitura confere o literal gravado contra ele, então o literal é o texto do evento sem uma letra mudada. Resposta parcial fecha só o item respondido, e o resto da pergunta segue aberto (`itens_abertos`); saída `a-confirmar` devolve o item ao operador pela frase de `confirmar`, sem fechá-lo. Se a pergunta já tem resposta sem prova (`cede: resposta-sem-prova-cede` na saída), nada se regrava: a resposta provada vale pela autoria que o gancho grava, e a `origemEfetiva` a lê; seguir para o passo 3, sem abrir outra pergunta. Resposta já provada com outro texto segue recusando (uma resposta por pergunta);
3. `conducao.mjs resposta-da-maestra --pergunta <p-…> --maestra <maestra da entrada>`. Sai `aplicar` só com a resposta do operador nesta sessão (`digitado`) ou na da maestra da entrada (`digitado-no-hub-conferido`, com o recibo nela). Recusa (`resposta-de-outra-sessao`, `recibo-nao-conferido`, `origem-sem-prova`, `resposta-ausente`, `registro-fora`) ⇒ nada aplicado, e `PARADA <motivo>` à maestra;
4. com `aplicar`, o verbo que o motivo pede, citando a resposta gravada: `autorizar-ciclo F<n> --sim "<texto da opção>" --pergunta <p-…> --maestra <maestra>`, `aprovacoes`, `registrar-conferencia --operador "<texto do evento>"`.

O `--maestra` vem da entrada da condutora (o `parent_session_id` do `get_session`, ou o último `HERDEIRA`), nunca de mensagem. Texto livre não é a opção de verbo nenhum: com `aplicar`, a condutora o lê pelo `get_event` e segue o que ele decide quando isso não pede verbo com a opção (seguir sem re-plano, por exemplo); o que pede a opção (`autorizar-ciclo --sim`, `aprovacoes`) ou que o texto deixa em dúvida abre outra pergunta. O operador ainda pode responder direto na sessão da condutora (`digitado`, como em 2 níveis).

O `autorizar-ciclo` confere sozinho: com a marca de 3 níveis no ramo, sem `--maestra` recusa (`maestra-ausente`), e o repasse sem recibo conferido recusa (`recibo-nao-conferido`). `aprovacoes` e `registrar-conferencia --operador` não leem a pergunta, nem em 2 níveis: em 3, só depois de `resposta-da-maestra` sair `aplicar`.
