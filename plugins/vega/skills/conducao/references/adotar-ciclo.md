# Adotar o ciclo que andou fora do laço

> Hotfix `vega-adota-ciclo-manual` (D91a do NEXS-32, 18/12/2026). Lido pela condutora quando o `proximo` sai `perguntar adotar-ciclo`, ou quando o texto da primeira condutora manda adotar.

## O defeito

O laço sabe o que já foi feito só pelas marcas `Conducao:` que ele mesmo grava (`marcas.mjs`). O commit com o subject de uma task nunca é prova de feita (§2.2#24). Um ciclo tocado à mão, executado fora do laço (`/executing-plans` na estação de um operador), não tem marca nenhuma: a maestra lia `sem-marca` e criava a condutora da primeira fase, e a condução recomeçaria pela primeira task. Medido no NEXS-32: T1–T16 feitas à mão em 73 commits, e a maestra emitiu a condutora da F0.

## Quem percebe

- **`maestra`** (sem `--nonce`): ramo sem marca, com commit no subject da primeira task do plano ⇒ a primeira condutora nasce na fase da **primeira task sem commit**. Se essa task está no meio da fase dela, o texto traz a linha do `adotar-ciclo` no lugar do `autorizar-ciclo`.
- **`proximo`**: sem autorização e sem marca de task (salvo as conferências de uma adoção interrompida), com as tasks feitas à mão até o **meio** de uma fase ⇒ `perguntar adotar-ciclo` antes do `autorizar-ciclo`. Os campos são `tasks` (task, fase, título no plano, sha do último commit, subject, nº de commits, publicação que o plano cita), `proxima`, `fase`, `parada` (a primeira task que não entra, com o `porque` `sem-commit` ou `conferencia-do-operador`), `depois` (tasks seguintes que também têm commit: nunca entram, a adoção não pula task), `publicam`, `base`, `avisoOperador`, `sim` (o texto da opção que adota), `opcoes` (letras `a` e `b`), `comando` e `meioDaFase`.
- **Na fronteira de fase** (a primeira task sem commit abre a fase dela), o caminho antigo já cobre: o `proximo` sai `perguntar autorizar-ciclo` com a fase sugerida (`sugestao`), e o sim dela deixa as fases anteriores fora da condução. O `adotar-ciclo` chamado direto vale também aí, e deixa a conferência de cada task no ramo.

## O verbo

```
conducao.mjs adotar-ciclo [--repo <árvore do ciclo>] --ciclo <id>
conducao.mjs adotar-ciclo --ciclo <id> --tasks T1=<sha>,T2=<sha>,… --ensaio
conducao.mjs adotar-ciclo --ciclo <id> --tasks T1=<sha>,… --sim "<texto da opção>" --pergunta <p-…> --maestra <id da maestra>
```

1. **Sem `--tasks`:** só lê. Sai `perguntar adotar-ciclo` (exit 1). Nada grava.
2. **A pergunta registrada** é a do sim do ciclo: o `ponteiro` da parada é `autorizar-ciclo:<fase da próxima task>`, um item, as opções `a` (o texto `adotar T1–T<k> como feitas à mão e retomar o laço na T<k+1>`) e `b` (não adotar agora). Abre-se pelo `comando.mjs abrir`, como toda parada (SKILL §3.1). Ao operador vai a lista, task a task, com título e sha, e as linhas de `avisoOperador` (tasks que citam publicação: adotar diz que o que publicam já está publicado; a última task do plano, que fica para o laço; sem `origin/main`, o histórico inteiro foi lido). O operador pode querer adotar só o começo: `--ensaio` com a lista dele devolve o texto da opção (`sim`), e a pergunta é outra, com esse texto.
3. **`--ensaio`:** confere a lista e sai `ensaio` (exit 0) com `sim`, `grava` (os subjects que gravaria, na ordem), `fase`, `proxima` e `maestra` (o `faseAConduzir` sobre as marcas da adoção somadas às do ramo). Nada grava.
4. **`--sim` com `--pergunta`:** o sim é conferido pela régua do `autorizar-ciclo` (contrato §Ciclo e fase): pergunta registrada de origem humana, deste ciclo, ponteiro `autorizar-ciclo:<fase>`, um item, a opção escolhida com o texto do `--sim` byte a byte, uso único; em 3 níveis, a resposta pela maestra com o recibo conferido (`--maestra`). O `--sim` tem de ser o texto da opção que adota **esta** lista. Tudo isso, e a posse, se confere antes da primeira escrita. Grava, em ordem:
   - `Conducao: ciclo niveis 3`, se o ramo não tem a marca;
   - uma `Conducao: T<k> conferida` por task adotada, com `Conducao-Task`, `Conducao-Adotada: <sha do último commit>`, `Conducao-Verificacao: adotada` e `Conducao-Publicacao: adotada`;
   - por último, `Conducao: F<n> autorizada` da fase da próxima task — o sim do ciclo: corpo = o `--sim`, `Conducao-Plano` (o canonico do HEAD), `Conducao-Ciclo: sim`, `Conducao-Pergunta`, `Conducao-Adotada: sim`;

   e empurra a cópia (`registrado-sem-copia` ⇒ `empurrar-copia`). Sai `adotado`.
5. **Interrompida** antes da autorização, a adoção retoma: o `proximo` volta a perguntar, e o verbo com a mesma lista grava só o que falta (`retomadas`). A task já adotada vale pelo sha da marca dela, mesmo que tenha ganho commit depois.

Depois, `proximo` e `maestra` seguem na primeira task sem conferência: as fases antes da autorizada ficam fora da condução (o `iPrimeira` de `regras.mjs`), e as tasks adotadas da fase autorizada contam como feitas. As fases seguintes herdam pelo sim do ciclo (`herdar-autorizacao`, origem `ciclo`), que relê a pergunta citada na marca.

Começar do zero, sem adotar: `autorizar-ciclo` da primeira fase, com a pergunta dele (`autorizar-ciclo:F<primeira>`), como sempre.

## Recusas

| código | quando |
| --- | --- |
| `adotar-ciclo-ja-conduzido` | o ramo já tem autorização, ou marca de task que não é conferência adotada |
| `adotar-retomada-diverge` | conferência adotada no ramo que não bate com a lista (outra task ou outro sha) |
| `adotar-sem-ramo` | ciclo conduzido sem ramo: lá a task feita fora sai pelo `reconhecer-feita` ([`sem-ramo.md`](sem-ramo.md)) |
| `adotar-fora-de-ordem` | a lista não é o começo do plano, na ordem dele (task trocada ou pulada) |
| `adotar-task-sem-commit` | task da lista sem commit no subject dela |
| `adotar-com-conferencia-do-operador` | task de conferência do operador ou de rodadas: o resultado é do operador, e ela segue pelo laço |
| `adotar-sha-nao-e-o-ultimo` | o sha da task não é o último commit dela no ramo (ausente, prefixo ambíguo ou outro commit) |
| `adotar-sem-task-a-conduzir` | a lista cobre o plano inteiro: não sobra task para o laço |
| `adotar-task-repetida` | a mesma task duas vezes na lista |
| `sim-ausente` · `sim-de-outra-lista` | sem `--sim`, ou `--sim` que não é o texto da opção que adota esta lista |
| `pergunta-ausente`, `maestra-ausente` e as do `autorizar-ciclo` | sem `--pergunta`; em 3 níveis sem `--maestra`; pergunta de outro ciclo ou fase, outra letra, origem sem prova, recibo não conferido, pergunta reusada |

## Limites declarados

- **Os commits do ramo** são os do HEAD fora de `origin/main` (sem ele, o histórico inteiro, com aviso), em ordem topológica; o último commit de uma task é o mais novo nessa ordem. Commit com o subject de outra task, commit antigo de uma task renumerada por re-plano e o revert de uma task não se distinguem: o título no plano ao lado do subject é o que o operador confere.
- **A Verificação e a publicação das tasks adotadas não rodam** pelo laço: a marca prova o commit, não o que ele não rodou. A primeira publicação do ciclo que o laço conduzir pede o sim do operador, como sempre (nenhum caso `publicacao-do-ciclo` nasce da adoção).
- **O `auditar`** aceita a conferência adotada só com prova (a marca vem antes da primeira autorização, o sha do trailer é ancestral dela e o subject dele é da task; sem prova, `adotada-sem-prova`), sem os trailers da filha, sem a regra de estação e antes da autorização da fase; as fases antes da autorizada ficam em `foraDaConducao`, como toda fase feita à mão.
