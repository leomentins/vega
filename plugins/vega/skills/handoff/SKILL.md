---
name: handoff
description: Troca de comando de um ciclo conduzido — outra conta, outra estação ou outra sessão assume a posse e segue do mesmo ponto, na maestra ou na condutora. Modos `estado` (quem tem a posse, o que falta para soltar), `entregar`, `assumir` (espera sozinha se a outra ainda não soltou) e `recuperar` (dona morta ou parada no meio). Ativar com "preparar handoff de <ciclo> para <conta>", "assumir handoff de <ciclo> da conta <origem>", "assumir handoff, mas ela ainda não soltou", "transferir a posse", "trocar de conta no meio do ciclo", "a sessão que conduzia caiu", "quem está com o ciclo?". ≠ passagem à herdeira na fronteira de fase, na mesma conta (é do laço, `/vega:conduct` §6).
---

# handoff

Uma sessão larga o ciclo, outra o pega do mesmo ponto. A ponte é o registro de posse, que os dois lados leem: nenhuma sessão de um lado manda mensagem à do outro, e as duas ordens do operador podem chegar em qualquer sequência.

**Não é troca:** a fase acabou e a condutora seguinte nasce na mesma conta. Isso é a passagem do laço ([`../conduct/SKILL.md`](../conduct/SKILL.md) §6), que o `proximo` conduz sozinho.

Verbos: `node <troca.mjs> <verbo> --ciclo <id>`, com o caminho que a página do projeto dá (campo `pagina` da declaração); os da condução, como em `/vega:conduct`. Projeto que não declara posse não tem troca: a sessão nova abre pelo `conducao.mjs maestra`, sem a flag `--troca`.

| O operador diz | Modo |
|---|---|
| "quem está com `<ciclo>`?", "já dá para trocar?" | `estado` |
| "preparar handoff de `<ciclo>` para `<destino>`" | `entregar` |
| "assumir handoff de `<ciclo>` de `<origem>`", com ou sem "ela ainda não soltou" | `assumir` |
| "a sessão caiu", "aquela conta travou", "a troca parou no meio" | `recuperar` |

Pedido sem o ciclo: um só ciclo vivo em condução ⇒ é ele; mais de um ⇒ perguntar qual.

**Modo novo** ([`two-modes.md`](../conduct/references/two-modes.md)): o ramo e a posse são da maestra, então é ela que roda o `entregar`, na árvore dela, e a maestra nova roda o `assumir`, na dela. As condutoras antes entregam o que têm em voo; o `entregar` lista as linhas abertas e a condutora de cada uma; do lado que entra, o `maestra-laco` abre de novo a condutora das fases abertas, cada uma na linha dela. Onde os passos abaixo dizem "a condutora" para posse e ramo, leia a maestra; o `passar` e a fase a conduzir são do modo antigo. No §assumir, o `maestra --troca` do passo 2 não cria condutora: devolve `adotar-ramo`, com o `assumir` (e o `--forcar`, se houver) nos `passos`, que a própria maestra roda; feitos, o `maestra-laco`.

## estado

`troca.mjs estado --ciclo <id>`: a posse, a árvore com o ramo, o que está em voo e o verbo seguinte. Só lê. "Não se leu" nunca quer dizer solta. Responder em uma ou duas linhas: com quem está, o que falta.

## entregar

Do lado que sai. A maestra recebe a ordem e a repassa à condutora por `send_message`; em ciclo de 2 níveis, a própria condutora a recebe. A condutora:

1. Para de abrir operária e espera as que estão em voo (`estado` as lista); confere e traz cada uma pelo laço.
2. Fase que ficou pronta se encerra pelo laço (`encerrar-sessao`), e para ali: **não** roda o `passar`. Quem assume já é a sessão nova, e a fase encerrada conta como passada.
3. Anota nos percalços do ciclo as perguntas ainda abertas ao operador, e commita.
4. Arquiva as próprias operárias.
5. `troca.mjs entregar --ciclo <id>`, na árvore dela: sobe a foto final, confere, solta o ramo e, por último, a posse. Saída ≠ 0 ⇒ ler a linha `FALHA`, que diz o que ficou preso, resolver e repetir.
6. Avisa a maestra, se houver, e para.

A maestra que sai roda `unsubscribe_pr_activity` de cada proposta em que se inscreveu, antes de sair.

Quem recebeu a ordem diz ao operador que saiu, e que as sessões deste lado se arquivam pelo aplicativo desta conta: uma conta não arquiva sessão da outra.

Passagem já aberta e sem herdeira criada (o ramo está destacado): reabrir o ramo na árvore da condutora com `git switch` e seguir do passo 3; a troca fecha essa passagem. Herdeira já criada ⇒ a ordem é dela: termina a passagem e, dona, segue daqui.

## assumir

Do lado que entra, numa sessão nova. Em 3 níveis ela é a maestra do ciclo dali em diante, e recebe as perguntas e os avisos.

1. `troca.mjs esperar --ciclo <id>`, em segundo plano com o prazo máximo do host. Posse livre ⇒ sai 0 na hora. Saiu 4 (o teto venceu, a outra segue dona) ou 1 (o registro não respondeu) ⇒ dizer ao operador e rodar de novo; suspeita de queda ⇒ `recuperar`. Nunca escrever laço à mão, nunca assumir com a posse ocupada (única exceção: a máquina fora do ar, em §recuperar).
2. `conducao.mjs maestra --troca --ciclo <id> …` ⇒ `criar-condutora`, com o texto que manda a condutora assumir. Só **depois** do passo 1: a fase dela se lê da ponta que a outra deixou. Sem a flag, o verbo dá o texto da primeira condutora, que não faz a troca, e avisa (`avisoDaTroca`).
3. A condutora, na árvore dela: `troca.mjs assumir --ciclo <id>`, que traz a posse, o ramo, as reservas e o que a outra não empurrou; depois o pré-voo, `retomar` e `proximo`, que segue na fase a conduzir.
4. Inscrição na proposta: a maestra roda `add_repo`, sem clonar quando a árvore da sessão já é cópia do repositório, e depois `subscribe_pr_activity`. Só conta como inscrita com a resposta `Subscribed to activity`. Recusou ⇒ avisar o operador uma vez, seguir sem travar a condução e conferir a proposta por lembrete agendado (`send_later`), com mais uma tentativa de inscrição em cada conferência. Limite observado, não regra da plataforma: proposta que a outra conta já inscreveu pode ser recusada mesmo depois de solta.
5. As perguntas que ficaram abertas estão nos percalços: refazê-las daqui. Se a outra caiu sem anotar, lê-las no registro de perguntas do projeto e dizer ao operador que alguma feita só na conversa pode ter se perdido.

Ciclo de 2 níveis: a própria sessão faz os passos 1, 3, 4 e 5, sem o 2.

**Operárias de antes:** as já decididas não se arquivam nem travam o laço. Trocou só de estação ou de sessão, na mesma conta ⇒ pôr em `filhas` as que o `get_session` ainda acha vivas.

**A fase encerrada antes da troca não se passa de novo.** Exceção: a posse que volta à mesma árvore de onde saiu conta como a mesma sessão, e ali o `proximo` ainda pede a passagem. Por isso a sessão nova assume sempre na árvore dela, nunca na da outra.

## recuperar

A dona não vai rodar o `entregar`, ou o `assumir` parou no meio. O modo roda do lado de quem entra; o verbo `troca.mjs recuperar`, só na máquina que perdeu a posse. Primeiro `estado`; para tratar a dona como morta, a prova de que ela parou: `get_session` na mesma conta; em outra conta, o operador diz.

| Situação | O que fazer |
|---|---|
| Sessão morta, máquina dela no ar (esta ou outra) | `troca.mjs entregar --ciclo <id> --repo <árvore da dona>`, na máquina onde a árvore está (outra ⇒ por uma sessão nela, ou o operador), e seguir pelo `assumir`. O trabalho em disco vem inteiro, sem forçar |
| `assumir` que parou no meio | Rodar o `assumir` de novo na mesma árvore; abandonar ⇒ `troca.mjs desmarcar --ciclo <id>` |
| Máquina da dona fora do ar | Pergunta ao operador, com o que pode ficar para trás. Com o sim, os passos do `assumir` sem o `esperar`, e o `maestra --troca` leva `--forcar-com-sim "<texto do operador>"`, que põe o `--forcar` na ordem da condutora |
| A máquina destituída voltou | Lá: `troca.mjs recuperar --ciclo <id>`, que guarda o que ela tinha sem tocar no ramo |

`--forcar` só na linha da máquina fora do ar, e só com o sim do operador: dona viva e lenta não é dona morta.
