# Janela de contexto

Toda sessão da condução corta o contexto antes de degradar, e corta numa fronteira limpa. O teto é onde a sessão já deveria ter cortado, nunca onde ela começa a pensar no corte: o aviso chega antes, na última faixa. **Abaixo da última faixa (400k numa janela de 1M) não se corta por janela.** No papel com autocompact registrado, a compactação automática é o corte (§Autocompact). Nos outros, a partir dela a sessão avalia o corte limpo: procura a próxima fronteira limpa e corta nela.

## Faixas e teto

| Janela | Faixas | Avisa e avalia o corte a partir de | Teto |
| --- | --- | --- | --- |
| 1M | 250k · 300k · 400k | 400k | 500k |
| 200k | 50k · 60k · 80k (proporcional) | 80k | 100k |

Valem para todo papel da condução (condutora e operária), contados do zero da janela. Os números são do projeto, num arquivo só (na Sistoli, `.claude/state/janela-de-contexto.json`): faixas em fração da janela, teto, tamanho da janela por modelo e o texto de cada papel.

## O sensor

Um hook do projeto avisa **uma vez na última faixa e uma no teto**. Abaixo da última faixa, silêncio. Nunca bloqueia. O aviso traz: janela atual e faixa, papel, crescimento por unidade fechada e por chamada, a projeção de onde a unidade atual fecha e quantas cabem até o teto, e o corte do papel.

## Autocompact da maestra de 3 níveis e da condutora

**Condutora:** com `papeis.condutora.experimentoAutocompact` vigente, o sensor não a avisa, e ela não passa o comando à herdeira por causa da janela, nem abaixo nem acima do `teto`; a passagem no fim da fase (modo antigo) não muda. O registro é do papel: alcança também a de shaping e a de planejamento.

**Maestra:** enquanto `papeis.maestra.experimentoAutocompact` (`{ teto, valeAte }` no config) está vigente (sem `valeAte`, ou com ele nulo, não há prazo; com data, até ela), o sensor não avisa a **maestra de 3 níveis**: a compactação automática é o corte. **Não repassar ao operador:** a maestra não fala de contexto, janela, compactação nem herdeira com ele. Vale abaixo e acima do `teto`. Papel sem a chave, ou prazo vencido: o aviso é o de sempre. A decisão do verbo `maestra` no teto fica em [`maestra.md`](maestra.md) §Herdeira.

## O número da maestra de 3 níveis

A maestra de 3 níveis lê o contexto no `context_usage` do `get_session`, e esse número atrasa depois de uma compactação: ele só se atualiza quando o turno fecha. Por isso o verbo `maestra` prefere o transcript local da própria sessão, e a saída diz `contextoLido.fonte`. Com `fonte: "get_session"`, logo depois de compactar, o número pode ser o de antes, e a pergunta da herdeira que ele abrir se confere contra o painel antes de subir ao operador.

## Corte limpo

A unidade é o que o papel fecha sem deixar nada aberto. Com o crescimento médio por unidade (`g`) e o contexto em que a unidade atual começou, a projeção dá onde ela fecha (`fim`) e quantas cabem depois dela até o teto (`⌊(teto − fim) / g⌋`).

- **Abaixo de 400k:** sem aviso. Seguir; não cortar por janela.
- **A partir de 400k**, no papel sem autocompact registrado: avaliar o corte limpo — procurar a próxima fronteira limpa e cortar nela, sem abrir unidade nova. Se `fim` passa do teto, a fronteira é o próximo ponto limpo dentro da unidade atual; senão, o fechamento dela.
- **Passou do teto**, também sem autocompact registrado: cortar na próxima fronteira, sem abrir unidade nova.

## Papéis

| Papel | Como o sensor sabe | Unidade e fronteira limpa | Corte |
| --- | --- | --- | --- |
| **Condutora de execução** (`F<n>`) e **de fechamento** | o pedido de nascimento (`Conduzir <ciclo> — F<n>, pela skill …`, ou o da herdeira) | task conferida e trazida, nenhuma operária viva, nenhuma pergunta aberta | com autocompact registrado, nenhum: a compactação automática é o corte, e ela segue na fase; sem ele, não compacta nem pede `/clear`: passa o comando, no modo antigo ([`two-modes.md`](two-modes.md) §Passagem entre condutoras); no novo não há passagem, e ela compacta na fronteira limpa |
| **Condutora de shaping e de planejamento** | o pedido de nascimento da fase | fim de etapa do desenho ou do plano | com autocompact registrado, a compactação automática; sem ele, compacta na fronteira (`/compact`, `write-plan/references/checkpoints.md`); a fase seguinte é a maestra de 3 níveis quem cria (a de planejamento manda `MESCLAR` e para) |
| **Maestra** (só em 3 níveis) | rodou `conducao.mjs maestra` | uma condutora criada; fronteira limpa é um `PASSAR` recebido, com a condutora que pediu parada; no modo novo, o `maestra-laco` em `esperar` | no modo novo, a compactação automática ou o `/compact`, sem pergunta do verbo; no antigo, o da [`maestra.md`](maestra.md) §Herdeira |
| **Operária** | o contrato no pedido de nascimento | a própria task fechada (commit; carimbo só em gatilho crítico ou publicação; aviso) | fecha a task pelo menor caminho, sem varredura nova; se a projeção passa o teto antes de fechar, para no próximo commit limpo e avisa `T<k>-FALHA janela <nonce>` |
| **Comum** | o resto | fim de task ou de etapa do pedido | **não recebe aviso**: a sessão fora de condução não é mandada cortar, e quem decide `/compact` ou `/clear` é o operador |

As decisões do operador que deram esta forma estão na página do projeto (campo `pagina` da declaração).
