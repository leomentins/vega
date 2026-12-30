# Os dois modos — e o que só vale no antigo

> §Qual é o modo do ciclo é para todos; o resto, para quem conduz um ciclo **sem** a marca do modo novo. Esta página sai junto com o modo antigo.

## Qual é o modo do ciclo

Quem diz é a marca, nunca a idade do ciclo: **modo novo** é o ciclo com o commit `Conducao: ciclo ramo maestra` no ramo de execução, gravado pelo `criar-ramo` quando o ramo nasce (botão `ramoNaMaestra` de `botoes.mjs`, ou `--modo ramo-na-maestra`). Sem a marca, o ciclo é do modo antigo até fechar, mesmo aberto hoje: com o botão desligado, ciclo novo nasce no antigo.

```bash
git log <ramo do ciclo> --format=%s | grep -Fx 'Conducao: ciclo ramo maestra'
```

Só o assunto exato conta (o corpo de um commit que cita a marca não; o script confere ainda o `Conducao-Ciclo-Id`). Saiu linha ⇒ novo ([`maestra.md`](maestra.md) §O laço no modo novo e [`condutora.md`](condutora.md) §Modo novo); vazio ⇒ antigo. O planejamento (`ciclo-<id>-plano`) corre igual nos dois.

| | Modo novo | Modo antigo |
| --- | --- | --- |
| Ramo e posse na execução | da maestra | da condutora da fase |
| Condutora | na linha da fase dela, com o `proximo --fase F<n>` | na árvore com o ramo |
| Fases ao mesmo tempo | as que o plano e a máquina deixarem | uma por vez |
| Push do ramo e CI | a maestra, pelo `maestra-laco` | a condutora, no fim da fase (abaixo) |
| Publicação | a maestra, da árvore no commit da rodada verde | a condutora, ou a maestra por `PUBLICAR` (abaixo) |
| De uma fase à outra | o laço abre a condutora da fase pronta | passagem à herdeira (abaixo) |

O resto é o mesmo nos dois.

## Push do ramo e CI da proposta

Pela condutora, no fim da fase (e antes, só para publicar em 3 níveis ou subir o conserto do CI, abaixo); a inscrição é da maestra (3 níveis), do nascimento do ramo à mesclagem ([`maestra.md`](maestra.md) §A proposta).

1. **Empurrar** — `conducao.mjs empurrar-ramo --nonce <nonce>` quando o `proximo` emite `empurrar-ramo`: o verbo refaz o `proximo` e só empurra da árvore dona da posse, com a proposta aberta, nunca forçado. Anotar a hora (`date -u +%FT%TZ`).
2. **Inscrever** — só em ciclo legado de 2 níveis: no `inscrever-na-proposta`, `subscribe_pr_activity`; depois, `inscrita: true`.
3. **Ler**, a cada evento ou turno até a ação que o pede andar (entre fases basta a rodada existir):

```
gh run list --branch ciclo-<id> --json databaseId,headSha,status,conclusion,createdAt,workflowName > runs.json
gh pr view <N> --json number,state,mergeable,mergeStateStatus,headRefOid > pr.json
node <raiz do plugin>/scripts/conducao/conducao.mjs ci --push-em <hora> --runs runs.json --pr pr.json --sha <SHA>
```

   - `esperar` — run não nasceu dentro do prazo (`BOTOES.prazoRunCiMin`) ou está em curso.
   - `avisar sem-run` — avisar o operador **sem ele pedir**, com o estado de mesclagem (proposta `CONFLICTING` não gera run).
   - `avisar proposta-desalinhada` — `headRefOid` ≠ SHA; empurrar antes de ler.
   - `ler-run` — ler por dentro (`lerPorDentro`, o agregador de desfechos, `--log-failed`).
4. **Usar** — `{ sha, veredito, run }` entra como `ci` na entrada do `proximo`, que não lê run (limite declarado): o `encerrar-sessao` confia no veredito lido. `esperar run-em-curso` ⇒ `rodando` com o id em `run`; `avisar sem-run` ⇒ `sem-run`; rodada cancelada ⇒ `cancelado`.

- **`fechar-fase`** — depois de trazer e conferir o fechamento, o `proximo` emite `empurrar-ramo` (e, só em 2 níveis, `inscrever-na-proposta`), que a própria condutora executa, e ela lê o CI.
- **`encerrar-sessao`** — a fase fechou e a rodada do HEAD existe: `conducao.mjs encerrar-sessao --fase <fase> --nonce <nonce>` grava a marca `Conducao-Encerrada` e empurra a cópia. Com a rodada ainda `rodando` ou `vermelho` (e id), a ação traz `ciDevido` e `argumentos`: passar o `--ci-devido` dela ao verbo, sem o que ele recusa. Depois vem `passar` (§Passagem). Variantes: `esperar ci-pendente` (sem rodada para o HEAD, cancelada, ou a fase anterior ainda sem verde) ⇒ ler o CI; `perguntar ci-vermelho` (vermelho sem id de rodada) ⇒ gate com o run lido.

<!-- old-mode:start -->
## CI devido

A fase seguinte começa sem esperar o verde da anterior, no máximo uma à frente. Enquanto a ação trouxer `ciDevido`, ler aquela rodada (`gh run view <run>`) e pôr o veredito em `entrada.ciDevido`; o verde lido vale só na entrada, então mantê-lo nas chamadas seguintes da fase. Publicar e fechar o ciclo exigem verde: a task que publica espera (`esperar ci-devido`, com `seguradas`).

- **`consertar-ci`** — vermelho é a primeira tarefa da fase em curso, sem perguntar: ler por dentro, consertar na árvore do ciclo, commitar citando o id da rodada no subject, rodar o teste que reprovou e então `conducao.mjs registrar-conserto-ci --run <id>`.
- O conserto sobe assim que conferido (`empurrar-ramo`, motivo `conserto-do-ci`). Sem carimbo que o cubra, antes vem `abrir-carimbo`: `create_session` com o `nome`, o `modelo`, o `esforco` e o `texto` como prompt; ela entra em `filhas` com `nonce` = `nonceDaFilha` e o `aviso` dela (`CARIMBO-OK`). `esperar carimbo-em-voo` até lá; depois `trazer-carimbo` (`conducao.mjs trazer-carimbo --sha <sha>`) e `archive_session` dela.
<!-- old-mode:end -->

## Publicação em 3 níveis

A condutora trouxe, verificou, conferiu o carimbo e empurrou o ramo, e manda `PUBLICAR <T<k>> <nonce> <sha8>` com a árvore dela, o sim (`do ciclo`, ou a `p-…` da pergunta de publicação fora do plano) e as migrations da ponta. A maestra confere que a ponta do ramo no origin é o `<sha8>` e, fora do plano, que o sim é o que o operador deu nesta sessão; publica pelo verbo do projeto com `--repo <árvore da condutora>` (o `publicacao-gate` libera ou recusa com o que falta); verifica o efeito como a página do projeto pede; e responde `PUBLICADA <T<k>> <nonce> <sha8> ok|falhou <resumo>`. Gate recusou ⇒ resolver o que ele diz que falta, ou devolver como `falhou` com o motivo; não é pergunta ao operador. Publicação que rodou e falhou ⇒ dizer ao operador antes de responder.

<!-- old-mode:start -->
## Passagem entre condutoras

**Uma fase por condutora:** fase fechada com a rodada do CI criada, a sessão grava o encerramento, passa o comando à herdeira — nunca conduz a fase seguinte na mesma sessão. A última fase fecha com `fechar-ciclo`: o fechamento é de uma condutora `fechamento` em sessão limpa.

Na fronteira — a fase encerrada, ou, sem autocompact registrado, a régua de janela ([`janela.md`](janela.md)) — a condutora passa o comando, cada passo uma ação do `proximo` com nonce, na ordem:

1. `passar F<n> --nota <arquivo> --entrada <a do proximo>` — a nota no molde de [`nota-de-passagem.md`](nota-de-passagem.md), só em fronteira limpa; a condutora fica **em passagem** (`abrir` e publicação recusam) e não solta a posse. `desanexar-ramo` se o ramo ficou anexado.
2. `criar-condutora` — a herdeira: `create_session` com o `texto` emitido como prompt (o `trazer-ramo` vai dentro dele), o `modelo` e o `esforco` emitidos. Em 3 níveis, `pedir-herdeira` (abaixo).
3. Na herdeira: `trazer-ramo`; `passar-posse` com o `lock_id` e a época da nota, pelo verbo de posse que a página do projeto nomeia — a **época** sobe nessa escrita, e a cerca da posse recusa dali em diante todo verbo que grava da árvore anterior; depois, o pré-voo `--herdeira` (árvore na ponta, época = a da nota + 1, inscrição).
4. `soltar-inscricao` (anterior, `unsubscribe_pr_activity`) · `inscrever-na-proposta` (herdeira), só em 2 níveis · `confirmar-passagem` (herdeira).
5. Herdeira, logo após confirmar: `arquivar-anterior` (`archive_session` da anterior, que já parou) e, com a árvore limpa, `desmontar-anterior`.

Sem confirmação no prazo emitido, a época diz quem é a dona: parada, a anterior segue dona (`retomar-da-passagem`; na segunda falha, a pergunta); subida, a dona é a herdeira e a anterior para. A herdeira retoma só com o git, o estado do harness e a nota (`conducao.mjs retomar` devolve `nota`, `avisos` das operárias e `ci` da proposta), nunca com a conversa da anterior.
<!-- old-mode:end -->

### Em 3 níveis, quem cria a herdeira é a maestra

Onde 2 níveis emitem `criar-condutora`, o `proximo` emite `pedir-herdeira`, com o mesmo nonce; nunca `create_session` da herdeira pela condutora. A condutora:

1. roda o `comando` da ação (`pedir-herdeira --nonce <nonce> --entrada <a mesma do proximo>`), que refaz o `proximo` e grava o pedido no origin (`refs/conducao-brief/<ciclo>/pedido/<nonce>`): texto, modelo, esforço e nome da herdeira;
2. manda a `mensagem` da ação (`PASSAR <fase> <nonce>`) à `maestra` por `send_message`, e espera;
3. com `HERDEIRA <sessão> <nonce> <maestra>`: confere pelo `get_session` que o título da sessão é o `nome` da ação (ação emitida antes do padrão de 28/11/2026 leva o nome antigo, sem a letra do contador — `· 2` onde hoje sai `· h2`; vale o `nome` que a ação trouxe), põe `herdeira: { sessao, criadaEm }` na entrada e segue a ordem acima. A `<maestra>` da resposta passa a ser a `maestra` da entrada: depois de uma passagem de maestra, a mãe desta condutora está arquivada, e um novo pedido (`retomar-da-passagem`), uma `PERGUNTA` ou uma `PARADA` vão à maestra que respondeu.

Sem `sessaoMaestra` (o id desta sessão) na entrada, sai `perguntar pedinte-ausente`: a maestra não teria a quem responder. No `fechar-ciclo`, o `criar` vem como `pedir-herdeira`, e a ordem é: o comando dele, o `encerrar-sessao --fase ciclo`, a mensagem, e parar.

Na maestra, o `PASSAR <fase> <nonce>` se atende por [`maestra.md`](maestra.md) §O laço.

## Sessão de fechamento

A posse dela vem da dona anterior pelo texto da ação: sem a marca do modo novo, `posse-do-fechamento` dá o par da marca `Conducao-Encerrada: ciclo`, e a sessão roda o `passar-posse` antes de arquivar a anterior.
