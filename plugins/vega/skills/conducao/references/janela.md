# Janela de contexto

Toda sessão da condução corta o contexto antes de degradar, e corta numa fronteira limpa. O teto é onde a sessão já deveria ter cortado, nunca onde ela começa a pensar no corte: os avisos chegam antes, em faixas. **Abaixo da última faixa (400k numa janela de 1M) não se corta por janela.** No papel com autocompact registrado, a compactação automática é o corte (§Autocompact). Nos outros, a partir dela a sessão avalia o corte limpo: procura a próxima fronteira limpa e corta nela.

## Faixas e teto

| Janela | Faixas de aviso | Avalia o corte a partir de | Teto |
| --- | --- | --- | --- |
| 1M | 250k · 300k · 400k | 400k | 500k |
| 200k | 50k · 60k · 80k (proporcional) | 80k | 100k |

Valem para todo papel da condução (condutora e operária), contados do zero da janela. Decisão do operador (D17a, 16/11/2026), que trocou a régua do VEGA-37 T23 (teto a 100k acima da carga inicial, ~187k numa janela de 1M): cada passagem custou caro no VEGA-19 (canal e numeração de decisão perdidos, a anterior ociosa), e a diferença de erro medida na T2 do VEGA-37 é de 0,7% para 1,9%.

Os números são do projeto, num arquivo só (na Sistoli, `.claude/state/janela-de-contexto.json`): faixas em fração da janela, teto, tamanho da janela por modelo e o texto de cada papel. Tamanho da janela: o do modelo declarado no arquivo, senão o padrão; contexto observado acima dele sobe ao tamanho seguinte.

## O sensor

Um hook do projeto lê, no transcript da própria sessão, o uso da última resposta do modelo (entrada + cache lido + cache criado) e avisa **uma vez por faixa**, por `additionalContext`. Abaixo da primeira faixa, silêncio. Nunca bloqueia; transcript ausente ou ilegível sai calado. O contexto que desce (compactação) rearma as faixas que ficaram acima dele.

O aviso traz: janela atual e faixa, papel, crescimento por unidade fechada e por chamada, a projeção de onde a unidade atual fecha e quantas cabem até o teto, e o corte do papel.

## Autocompact da maestra de 3 níveis e da condutora

**Condutora:** com `papeis.condutora.experimentoAutocompact` vigente, vale o mesmo aviso neutro, e ela não passa o comando à herdeira por causa da janela, nem abaixo nem acima do `teto`; a passagem no fim da fase não muda. O registro é do papel: alcança também a de shaping e a de planejamento.

**Maestra:** enquanto `papeis.maestra.experimentoAutocompact` (`{ teto, valeAte }` no config) está vigente (sem `valeAte`, ou com ele nulo, não há prazo; com data, até ela), o aviso da **maestra de 3 níveis** não traz as linhas `Decisão`, `Fronteira limpa` e `Corte`, nem a oferta de compactar, limpar ou abrir herdeira: a compactação automática é o corte. Sobra uma linha neutra (`autocompact em <teto> em vigor; nada a decidir`) e a linha explícita **"Não repassar ao operador"** — a maestra não fala de contexto, janela, compactação nem herdeira com ele (o operador mandou quatro vezes: VEGA-40, VEGA-41, VEGA-42 e NEXS-32; e a quinta, em 23/12/2026, tirou o prazo: D33e do ATRM-71). Vale abaixo e acima do `teto`. Papel sem a chave, ou prazo vencido: o aviso é o de sempre. A decisão do verbo `maestra` no teto fica em [`maestra.md`](maestra.md) §Herdeira; o hook só cala a cobrança.

## O número da maestra de 3 níveis

A maestra de 3 níveis lê o contexto no `context_usage` do `get_session`, e esse número atrasa depois de uma compactação: ele só se atualiza quando o turno fecha. Medido na maestra do NEXS-33 (17/12/2026): a sessão compactou sozinha às 01:28 UTC (467.785 → 22.415 tokens), e o `get_session` seguiu dando 466.610 de 500.000 enquanto o painel do app dava 158k; o verbo leu o número velho e abriu a pergunta da herdeira sem motivo. No turno seguinte os dois voltaram a bater (165.989).

Por isso, em 3 níveis, o verbo `maestra` lê o transcript local da própria sessão, a mesma fonte do sensor, pela função `contextoDaSessao()` do código do adaptador: a última resposta do modelo, ou o tamanho pós-compactação quando a compactação é a última coisa no transcript. Achado o número, ele vence o `--contexto` nos usados (o máximo segue o informado), e a saída diz `contextoLido.fonte: "transcript"`. Sem a função, sem o transcript ou ilegível, vale o `--contexto`, com `fonte: "get_session"`: nesse caso, logo depois de compactar, o número pode ser o de antes, e a pergunta da herdeira que ele abrir se confere contra o painel antes de subir ao operador.

## Corte limpo

A unidade é o que o papel fecha sem deixar nada aberto. Com o crescimento médio por unidade (`g`) e o contexto em que a unidade atual começou, a projeção dá onde ela fecha (`fim`) e quantas cabem depois dela até o teto (`⌊(teto − fim) / g⌋`).

- **Faixas abaixo de 400k** (250k, 300k): aviso só informativo, com a projeção. Seguir; não cortar por janela.
- **A partir de 400k**, no papel sem autocompact registrado: avaliar o corte limpo — procurar a próxima fronteira limpa e cortar nela, sem abrir unidade nova. Se `fim` passa do teto, a fronteira é o próximo ponto limpo dentro da unidade atual; senão, o fechamento dela.
- **Passou do teto**, também sem autocompact registrado: cortar na próxima fronteira, sem abrir unidade nova.

## Papéis

| Papel | Como o sensor sabe | Unidade e fronteira limpa | Corte |
| --- | --- | --- | --- |
| **Condutora de execução** (`F<n>`) e **de fechamento** | o pedido de nascimento (`Conduzir <ciclo> — F<n>, pela skill …`, ou o da herdeira) | task conferida e trazida, nenhuma operária viva, nenhuma pergunta aberta | com autocompact registrado, nenhum: a compactação automática é o corte, e ela segue na fase; sem ele, não compacta nem pede `/clear`: passa o comando à herdeira (`proximo` até a ação `passar`, nota no molde de `nota-de-passagem.md`) |
| **Condutora de shaping e de planejamento** | o pedido de nascimento da fase | fim de etapa do desenho ou do plano | com autocompact registrado, a compactação automática; sem ele, compacta na fronteira (`/compact`, `write-plan/references/checkpoints.md`); a fase seguinte é a maestra de 3 níveis quem cria (a de planejamento manda `MESCLAR` e para) |
| **Maestra** (só em 3 níveis) | rodou `conducao.mjs maestra` | uma condutora criada; fronteira limpa é um `PASSAR` recebido, com a condutora que pediu parada | no `PASSAR` seguinte ao corte, o verbo `maestra` pergunta ao operador, e a recomendada é compactar (`/compact`) ou limpar (`/clear`) a própria sessão, que conserva o id e as inscrições de proposta, com a retomada do verbo; a herdeira (`passar-maestra`) é o recurso seguinte, recomendada quando a sessão já compactou no ciclo ou chegou ao teto; com autocompact registrado, só pergunta no teto dele ([`maestra.md`](maestra.md) §Herdeira) |
| **Operária** | o contrato no pedido de nascimento | a própria task fechada (commit; carimbo só em gatilho crítico ou publicação; aviso) | fecha a task pelo menor caminho, sem varredura nova; se a projeção passa o teto antes de fechar, para no próximo commit limpo e avisa `T<k>-FALHA janela <nonce>` |
| **Comum** | o resto | fim de task ou de etapa do pedido | **não recebe aviso** (ruling do operador, 16/11/2026): a sessão fora de condução não é mandada cortar, e quem decide `/compact` ou `/clear` é o operador. No config, `papeis.comum.enabled: false`; apagar a chave volta a avisar |

## A régua da condutora

Desde a D17a a régua é a da tabela acima, em fração da janela (`regua: null` no config do projeto). Com autocompact registrado para a condutora (na Sistoli, desde 25/12/2026), ela não passa o comando por janela. Sem o registro, a partir de 400k a condutora de execução fecha as operárias abertas e passa o comando na fronteira limpa seguinte. Nos dois casos não há nível acima vigiando a janela dela. A maestra antiga, que vigiava a janela das condutoras, está aposentada; a maestra de 3 níveis só cria condutoras e vigia a própria janela.

O sensor guarda a régua anterior como mecanismo: preencher `regua` (`faixasAcima`, `tetoAcima`, `cargaPadrao`) no config volta a contar faixas e teto em tokens **acima da carga inicial** da sessão (o contexto da primeira resposta, relido do começo do transcript a cada leitura).

As decisões do operador que deram esta forma estão na página do projeto (campo `pagina` da declaração).
