# Rodadas fora do não — só carimbo e passada de máquina

> Corpo do bullet da §Conferência do operador da skill (caso por arquivo). O não do operador (`--rodada nao|needs-rework`) fica na skill.

## Só carimbo — `--rodada carimbo`

Em `nao`, tentativa que só acrescenta carimbo nos destinos da página do projeto, depois de um `carimboOrfao` ⇒ `registrar-conferencia T<k> --rodada carimbo [--sessao <id>]`, nunca `--rodada nao` (`approval-fora-do-rito`). Grava `Conducao: T<k> tentativa <n> carimbo`, fora de rodada; a n+1 entrega a rodada final. Recusas, gate nas três: `rodada-carimbo-fora-do-carimbo` (arquivo fora dos destinos ou carimbo apagado), `rodada-carimbo-sem-carimbo`, `rodada-carimbo-nao-cobre-o-conserto`.

## Passada de máquina — `--rodada maquina`

O rito do gate por arquivo (_Máquina primeiro_): a passada de máquina que consertou fecha com os consertos commitados e carimbados, **sem approval**, e a seguinte começa por outra passada.

- **Aviso:** a operária avisa `T<k>-PASSADA <sha8> <nonce>`. A forma antiga, exatamente `T<k>-FALHA passada-de-maquina-consertou <nonce>`, lê-se igual, sem sha (com outro token no meio, é falha). Nenhuma das duas é falha: o `proximo` sai `trazer` com `passadaDeMaquina: true` e `depois` = o verbo da rodada, nunca reabertura nem conta no teto. Só na task com caso por arquivo; nas outras, o aviso conta como FALHA.
- **Depois do `trazer`**, sem Verificação nem conferência: `registrar-conferencia T<k> --rodada maquina [--sessao <id>]`. Grava `Conducao: T<k> tentativa <n> rodada` com `Conducao-Rodada: maquina`, o conserto em `Conducao-Passada-Conserto` e o carimbo em `Conducao-Passada-Carimbo`; encerra a tentativa sem ser feita nem falha, e o `proximo` abre a n+1. Approval de rodada anterior, intocado na faixa, vai no `Conducao-Rodada-Approval`, e o rito não deixa recuar (`approval-fora-do-rito`).
- **Trazida parada:** o `perguntar trazida-sem-conferencia` do caso por arquivo traz `passadaDeMaquina` com o verbo; serve quando a tentativa foi passada.
- **Brief da n+1:** a seção `## a passada de máquina da tentativa anterior` manda começar por outra passada; consertou de novo ⇒ outro `PASSADA`; nada mecânico ⇒ segue o rito até o operador.
- **Recusas, gate em todas:** `rodada-maquina-sem-aviso` (o aviso da tentativa, lido do origin — o visto pela espera só com o origin ilegível —, não é a passada: um OK comum sem approval não fecha por aqui), `faixa-com-merge`, `approval-rodada-invalida`, `rodada-maquina-com-approval` (a faixa escreveu o arquivo do caso: é rodada do operador), `rodada-maquina-sem-conserto` (sem commit de código: a passada sem conserto chama o operador), `rodada-maquina-sem-carimbo`, `rodada-maquina-carimbo-nao-aprova` — o carimbo é o do último commit de código da faixa ou, trazido por cherry-pick, o do sha da filha que o `cherry picked from` cita.
