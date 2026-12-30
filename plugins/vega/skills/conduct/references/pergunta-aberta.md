# Pergunta aberta não trava as outras

A pergunta que espera o operador numa task para só aquela task. As outras seguem.

No modo novo o que cada motivo segura vem da tabela de `stop-scope.mjs` (task, as citadas, só a publicação ou tudo), e vale entre fases: onde ela diz "só a publicação" ou "tudo", ela vence o "só aquela task" acima e o §O que o `proximo` faz. O campo da entrada e a resposta são iguais nos dois modos.

## Quais perguntas

Toda pergunta de uma task (VEGA-42 T12, AC-VEGA42-3): `conferencia-do-operador`, `pergunta-da-filha`, `task-sensivel` e também `terceira-falha`, `teto-de-falhas`, `prazo-vencido`, `filha-esperando-clique`, `filha-sumiu`, `tentativa-sem-filha`, `trazida-sem-conferencia` e todo motivo novo, menos os de integridade do trazer (`MOTIVOS_DE_INTEGRIDADE`, `MOTIVOS_QUE_NUNCA_REPETEM`) e os de publicação (`publicacao*`), que seguem como no SKILL §3 (`PERGUNTAS_QUE_NAO_SEGUEM` em `conducao.mjs`). A pergunta de fase (CI, plano, passagem) não tem task `T<k>` e não congela nada.

## O campo da entrada

Ao levar ao operador uma dessas perguntas, a condutora acrescenta um item em `perguntasAbertas` na entrada do `proximo`:

```json
{ "task": "T45", "tentativa": 2, "motivo": "conferencia-do-operador", "abertaEm": "<ISO de quando o bloco saiu>" }
```

- `task`, `tentativa` e `motivo` são os da ação. A `task-sensivel` da estação condutora sai com tentativa 0, e 0 vale. Na `task-sensivel`, um item basta, e um item por task listada também vale.
- Resposta parcial lida item a item: na `task-sensivel`, a task listada cujo item já tem `respondidaEm` não fica parada; só as sem resposta esperam.
- Quando o operador responde, o item ganha `respondidaEm` (ISO da resposta) e fica na lista até a tentativa fechar: o tempo entre `abertaEm` e `respondidaEm` não conta no prazo da tentativa, seja qual for o motivo (o motivo novo herda a pausa).
- A lista é da condutora, nunca derivada da saída. Campo ausente, motivo fora da lista ou instante ilegível dão `perguntar entrada-invalida`.

## O que o `proximo` faz

- A task da pergunta para: nada dela é trazido, conferido, vigiado nem aberto. Quem depende dela também não abre. A vaga e os Outputs dela seguem ocupados, inclusive os da trazida que espera a conferência, porque um não do operador tira o trabalho dela.
- As outras seguem na ordem de sempre: trazer, conferir, abrir. A ação sai com `perguntasAbertas`, as perguntas que seguraram a task.
- Sem mais nada a fazer, volta a mesma pergunta: mesma `task`, `tentativa` e `motivo`. O nonce segue o HEAD e pode ter mudado. **Não perguntar de novo ao operador:** esperar o turno dele.
- `perguntasSemEco` na saída: item aberto que o `proximo` não pergunta mais, porque já foi respondido sem `respondidaEm` ou porque foi superado. Ele não congela nem pausa nada. Consertar a lista: gravar `respondidaEm` ou tirar o item.

## O que não muda

- A resposta vale só no turno do operador e entra pelo verbo que o motivo pede (SKILL §3, `perguntar`).
- **Conferência do operador:** a parte da máquina fecha antes de levar a pergunta (`trazer`, `conferir` e a Verificação). Se o HEAD andou até a resposta, a Verificação roda de novo antes do `registrar-conferencia`. Assim a espera fica entre conferências, e trazer outra task nesse tempo não é o commit concorrente do SKILL §5.
- A ordem é do `proximo`: nenhuma task é pulada nem reordenada à mão.
- O conflito do `trazer` reabre a task como falha (SKILL §3); só pergunta nos casos de lá.
