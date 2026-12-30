# Plano conduzível — o que um plano precisa declarar para ser conduzido

> Contrato do plano que a condução aceita, em qualquer projeto. O núcleo lê o plano pelo código do adaptador (`codigo` no campo `conducao` de `.vega/declaracao.json`): o do projeto, em `.vega/`, ou o embutido do formato público, declarado por nome (`"codigo": "superpowers"`). O leitor muda; o que ele precisa achar em cada tarefa, não.
> **Conferido** por `scripts/conducao/__tests__/conduzivel.test.mjs`: o plano de exemplo (`__tests__/fixtures/exemplo-superpowers.md`) passa lido pelo embutido declarado por nome, e cada anotação da tabela §Anotações obrigatórias, tirada de uma tarefa, faz o plano ser recusado.

## Regra de leitura: nada é adivinhado

O núcleo decide abrir sessão, trazer, publicar e perguntar pelo que o plano **declara**, nunca pelo que o texto dá a entender. Um passo que diz "publicar" ou "o operador abre no celular" não muda a tarefa; a anotação muda. Anotação obrigatória ausente, ou valor fora do vocabulário, não vira default: o plano é recusado com `declaracao-invalida` antes de qualquer sessão abrir, e a pergunta nomeia a tarefa e o campo.

## Anotações obrigatórias de cada tarefa

| anotação | valores | o que o núcleo faz com ela |
| --- | --- | --- |
| `Estação` | `servidor` · `workstation` · `condutora` | onde a tarefa roda: na sessão filha do servidor, na estação do operador, ou pela própria condutora (`maestra` é o nome antigo, lido como `condutora`) |
| `Publicação` | `sim` · `não` | `sim` ⇒ a tarefa publica (banco, deploy, envio para fora do repositório) e quem publica, depois de trazer, é a condutora em 2 níveis e a maestra em 3, nunca a operária. |
| `Sensível` | `sim` · `não` | `sim` ⇒ a tarefa toca dado de paciente ou caminho clínico, ou publica apagando ou alterando algo existente, e pede o sim de quem decide mesmo coberta pelo sim do ciclo. Publicação só de acréscimo (migration aditiva, coluna nova, verbo novo) é `não`, e sai coberta pelo sim do ciclo. Obrigatória no formato público (adaptador `superpowers`); no canonico da Sistoli não se escreve — o leitor do plano (`ler-plano.mjs`) deriva a sensibilidade de `Publicação` e dos caminhos protegidos do adaptador. O gate de publicação do projeto decide à parte, lendo o que de fato sobe: libera o que está commitado e com revisão que aprova, mais a prova que ele exige (CI verde; no ramo do ciclo pode bastar o carimbo), sem noite vermelha ou ausente que segure; recusa, sem perguntar, dizendo o que falta; e pergunta quando só falta autorizar mudança que apaga, renomeia, troca de tipo ou esvazia e que o gate não libera pelo nome |
| `Verificação` | um comando, entre crases | o único comando que a conferência roda depois de trazer; exit 0 é verde |
| `Commit` | o subject do commit | o subject que a tarefa grava; no formato público, sem a anotação, vale o `-m "…"` do `git commit` do passo |

## Anotações opcionais

| anotação | valores | efeito |
| --- | --- | --- |
| `Marcas` | `fechamento-de-fase` · `conferencia-do-operador` · as que o adaptador declara | `fechamento-de-fase` marca a tarefa que fecha a fase — **toda fase precisa de uma**, ou o plano é recusado; `conferencia-do-operador` faz o núcleo perguntar o resultado a quem decide |
| `Independente` | `sim` | a tarefa não depende da anterior (§Dependência de dado e dependência de ordem) |
| `Prazo` | `<n> min` | o prazo da sessão filha; ausente ⇒ o padrão do núcleo |
| `Verificação pós-merge` | `sim` | a Verificação só fica verde depois do merge do ramo |
| `Empurra no meio` | `sim` | só em ciclo sem ramo ([`sem-ramo.md`](sem-ramo.md)): a operária pode empurrar ao ramo principal dentro da tarefa, quando um passo precisa do commit já lá; a tarefa roda sem outra em paralelo |
| `Verificação vence` | `sim` | só em ciclo sem ramo ([`sem-ramo.md`](sem-ramo.md)): feita fora da condução, a tarefa é reconhecida sem rodar a Verificação |
| `Tier` | `mecanico` · `parecer` · `critico` · `inherit` | o tier da tarefa, acima do da fase; ausente ⇒ o da fase, e sem ele `inherit`. O modelo da filha sai de `regraDoDespacho` (`scripts/despacho/regra.mjs`); sem adaptador de despacho ou em task sem `Coordenadas`, sai deste tier pelo mapa do adaptador (sem mapa ou `inherit` ⇒ o `Modelo` da fase). O pré-voo avisa a tarefa de julgamento (fechamento, gate, conferência do operador, sensível) em `mecanico` |

No topo do plano: `Fase` (`F<n>`, default `F1`), `Modelo`, `Tier` (o da fase) e `Largura do ciclo` (quantas tarefas correm ao mesmo tempo; ausente ⇒ o padrão do núcleo).

## Outputs: o arquivo, não o assunto

A lista de arquivos da tarefa (no formato público, `**Arquivos:**` com `Criar` · `Modificar` · `Teste`) é o alcance que o sim aprovou. Ao trazer, o núcleo compara o diff da filha com ela: arquivo mudado fora da lista que os hooks de commit executam, ou que é caminho sensível, faz o `trazer` **parar e perguntar** (`alcance-dos-hooks`, caminho sensível). Só arquivo declarado libera; diretório declarado não libera nada embaixo dele.

**Núcleo dividido por lugar.** Quando o código que a tarefa muda mora em mais de um lugar — o núcleo em uma pasta, o leitor em outra, o contrato escrito numa terceira —, declarar **cada arquivo onde ele mora**, não o assunto da tarefa. "Mudar a regra de autorização" é assunto; os Outputs são os três arquivos que a regra atravessa, com o caminho real de cada um. Se a tarefa *pode* precisar tocar uma peça (o leitor, quando a regra muda a forma do dado), declarar a peça como `Modificar`: arquivo declarado e não mudado não custa nada; arquivo mudado e não declarado custa uma parada e uma pergunta. Na dúvida sobre onde o código mora, ler os imports antes de escrever a lista, não depois de a filha parar.

## Dependência de dado e dependência de ordem

São coisas diferentes, e o plano declara as duas de jeitos diferentes:

- **Dependência de dado** — a tarefa **lê** o que outra escreveu: um arquivo criado, uma decisão gravada, um resultado medido. Declara-se nos **Inputs** da tarefa, citando a tarefa de origem (`T3`). O núcleo só abre a tarefa depois que todas as citadas foram conferidas.
- **Dependência de ordem** — a tarefa não lê nada da outra; só "vem depois" no texto. Sem Inputs que citem tarefa e sem `Independente: sim`, o núcleo lê a tarefa como dependente da anterior (leitura conservadora). Isso serializa o plano sem motivo.

Antes de fechar o plano, para cada tarefa: ela lê algo de uma tarefa anterior? Se não lê, declarar `Independente: sim` — ela corre em paralelo dentro da largura do ciclo. Se lê, citar nos Inputs exatamente as tarefas de que lê, não "a anterior" por hábito. O formato público não tem campo de Inputs: lá a tarefa é `Independente: sim` ou depende da anterior — quem lê de uma tarefa que não é a anterior vem logo depois dela no plano.

## Formato público (adaptador embutido `superpowers`)

O plano que o `writing-plans` do superpowers escreve é lido pelo adaptador embutido, sem código do projeto: a declaração v2 traz `"codigo": "superpowers"` e o plano mora em `docs/planos/<ciclo>.md` ou `docs/superpowers/plans/<ciclo>.md`, um arquivo por ciclo. A tarefa é `### Tarefa <n>: <título>` (ou `### Task <n>:`), as anotações vão uma por linha, `**Campo:** valor`, entre o título e o primeiro passo, e os passos são `- [ ] **Passo <k>: …**`. O que está dentro de bloco de código não é tarefa nem anotação. Vai a perguntar também o plano que sumiria em silêncio: sem tarefa, heading de tarefa fora do formato, numeração com buraco, cerca de código aberta até o fim, anotação repetida ou depois do primeiro passo.
