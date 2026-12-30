# Pedido: o que escrever quando se despacha à mão

> Vale para sessão filha, subagente e estágio de workflow. Tarefa, condução e etapa do planejamento são escritas pela máquina: nada à mão.

## Modelo

Escreva `model` sempre que o tipo não tiver perfil próprio.

1. **Agente com perfil:** não escreva `model`; vale o do perfil. Suba a Opus quando a linha 2 valer para o que ele vai fazer. Perfil em Opus não desce.
2. **Opus:** superfície que o projeto lista como gatilho (na Sistoli, `.claude/dispatch.md` §Eixo de tier); o estrago não volta ou é decisão do médico; texto de regra (skill, rule, CLAUDE.md); decisão de arquitetura; julgar estado de fora (CI, banco, web). Na dúvida, Opus.
3. **Sonnet:** o resto, inclusive código pequeno, varredura e conferência.
4. **Haiku:** só retorno de lista fechada ou formato fixo, sem julgar nem escrever.

As exceções nomeadas do projeto vencem estas linhas. `effort`: escreva só quando quiser diferente do que a filha herda (mesmo modelo da mãe: o nível dela; outro modelo: `medium`). Estágio em arquivo de workflow escreve `model` e `effort` sempre; com `agentType`, o `model` é o do perfil.

## Antes de mandar

- **Alguém já mexe nesses arquivos?** `git diff --name-only origin/main...origin/ciclo-<id> -- <arquivos>` em cada ciclo vivo. Se sim, o conserto vai ao ciclo.
- **Usa outra máquina?** `ssh -o BatchMode=yes -o ConnectTimeout=5 <host> exit`. Sem resposta, não abra.
- **O operador está liberando um lote?** Mostre antes uma linha por filha: o que muda e o tamanho.
- **É workflow?** A lista de entrada não está vazia, e o script para na primeira linha se estiver.

## Moldes

- **Hotfix e avulsa:** Objetivo · Já sei (com onde se confere) · Não fazer · Pronto quando · Devolve a `@parent` por `send_message` (resultado, decisões e perguntas) · `Coordenadas: estrago=<gênero> · o_que_toca=<gênero>`
- **Revisor:** Faixa ou documento · Foco · Já decidido
- **Geral:** Pergunta · Fontes · Limite · Retorno (teto em linhas)
- **Estágio:** os do geral, mais `schema` e a conferência da lista

Se o operador responder dentro da filha, a resposta vale: ela segue e conta à mãe em uma linha. Pergunta de operária (`T<k>-FALHA pergunta`) não conta como falha.
