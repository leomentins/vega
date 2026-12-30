/**
 * consentimento.mjs — os casos que o operador já decidiu, num lugar só (VEGA-37 T19, D-VEGA37-20).
 *
 * Um caso resolvido é uma pergunta que a condução NÃO faz porque o operador já
 * mandou não fazê-la. Cada um vira uma marca no git — commit vazio no ramo com
 * subject `Conducao: <fase> consentimento <caso>` — com os campos que a
 * pergunta registrada do banco vai precisar (VEGA-19): ciclo, fase, caso, quem
 * respondeu, quando e o texto literal do sim de origem. Por começar com
 * `Conducao: `, o `conferirFaixa` do `trazer` recusa essa marca vinda de
 * operária, como recusa toda marca da condução.
 *
 * Dono único: este módulo é o único que grava (`gravarConsentimento`) e o único
 * que lê (`lerConsentimentos`, `consentimentosDoLog`) essas marcas; `marcas.mjs`
 * não as conhece de propósito. As regras (`regras.mjs`) e a política do
 * `trazer` (`verbos.mjs`) chamam só as funções puras daqui — `casoResolvido`,
 * `seguePorRepeticao`, `sensivelAditivaNaOrdem`, `consentidoNoTrazer`,
 * `simDaPublicacaoDoCiclo` — e
 * devolvem o registro do caso junto com a ação; quem grava é a casca de I/O.
 *
 * Os oito casos (D-VEGA37-20, D-VEGA37-22, D-VEGA37-27, D-VEGA37-52, §2.2#4 do canonico):
 *   já cobertos pelo script, que passam a registrar —
 *     `heranca-entre-fases`           (`regraAutorizarFase`, sim do ciclo);
 *     `replano-sem-mudanca-de-classe` (`regraReplano`);
 *     `replano-sozinho`               (`regraReplano`, fase reaberta; D-VEGA19-53): decisão de Vega
 *                                     por delegação, que o operador recebe como aviso;
 *     `tela-dos-steps`                (`motivosParaPerguntar`, segmento dos Steps);
 *     `replano`                       (`regraReplano`, fase reaberta, fase nova; ruling do operador de
 *                                     23/11/2026): todo re-plano commitado dentro de ciclo autorizado
 *                                     reautoriza a fase pelo sim que já valia, e o operador recebe o aviso;
 *   novos —
 *     `sensivel-aditiva-na-ordem`      task sensível nova, na ordem do plano, dentro da fase autorizada;
 *     `pergunta-repetida`              mesmo tipo e mesmo motivo já respondidos na fase;
 *     `instrucao-declarada-em-outputs` superfície de instrução (ou hook) que é arquivo declarado em Outputs;
 *     `teste-que-acompanha-o-codigo`   teste ou contrato do motor fora dos Outputs que acompanha o código declarado;
 *     `publicacao-do-ciclo`            registro antigo do sim da primeira publicação do ciclo; só se lê (a cobertura é do plano autorizado);
 *     `decisao-registrada-da-task`     decisão do canonico que cita a task e o caminho trazido (D-VEGA19-33);
 *     `publicacao-que-altera-na-abertura` task que publica alterando o existente, aberta sem pergunta sob o
 *                                     sim do ciclo; gravado na entrada da fase (`herdar-autorizacao`), e a
 *                                     publicação segue perguntando no trazer (hotfix de 28/11/2026);
 *     `conserto-de-migration-do-ciclo` conserto, sob carimbo que aprova, de migration que o ciclo criou em
 *                                     task anterior e ainda não publicou (`consertoDeMigrationDoCiclo`; D56a
 *                                     do ATRM-60, 10/12/2026); grava a linha própria do `contrato.md`;
 *     `migration-renumerada`           a migration declarada nos Outputs, criada com timestamp maior e o
 *                                     mesmo nome (`migrationRenumerada`; ATRM-60 D39/D41, 10/12/2026);
 *                                     grava a linha própria do `contrato.md`.
 * Os três primeiros casos do `trazer` (`instrucao-declarada-em-outputs`,
 * `teste-que-acompanha-o-codigo`, `tela-dos-steps`) valem em todo ciclo pelo
 * padrão da fábrica (D-VEGA19-29): o texto exato mora no `contrato.md` da
 * condução, e a linha `**Consentimentos:**` do canonico só restringe.
 * Mais o registro de origem, `resposta-do-operador`: o sim que a pergunta
 * repetida reaproveita. Tipo novo sobe uma vez; publicação nunca entra na
 * repetição: tem o caso próprio.
 *
 * PHI: o texto literal do sim passa pelo gate do projeto antes do commit
 * (`phi` injetado — na Sistoli, `recusarPhiDoConsentimento` do gate de PHI do
 * projeto, pelo adaptador, `consentimentoDoProjeto()` de `.vega/sistoli.mjs`).
 * Sem gate, a escrita recusa (fail-closed): o núcleo é neutro de projeto e não
 * sabe varrer PHI sozinho. O gate de igualdade do caso (`gate`: byte a byte
 * com a marca de origem, o plano ou a conferência) e o de PHI valem JUNTOS —
 * os dois aceitam, ou nada grava (VEGA-19 T16, veredito da T4).
 *
 * O registro de perguntas (VEGA-19 T16, D-VEGA19-27/39/40): o projeto que o
 * declara (`perguntas` das peças do adaptador) recebe cada caso como pergunta
 * registrada — abertura + resposta `sim` — ANTES da marca no git, e a marca
 * leva o `pergunta_id` no trailer `Conducao-Pergunta`. A resposta grava:
 *   — caso herdado do sim do ciclo: `agente`, com `ponteiro` = a pergunta em
 *     que o operador deu o sim (o `--pergunta` do `autorizar-ciclo`), só
 *     depois de a `origemEfetiva()` dela dar `digitado`,
 *     `digitado-no-hub-conferido` ou `repasse-hub`; sem prova que resolva,
 *     recusa, nada gravado;
 *   — padrão da fábrica, decisão do mapa `**Consentimentos:**` e
 *     `decisao-registrada-da-task`: `padrao-da-fabrica`, com a marca de
 *     consentimento da condução (título e ponteiro próprios), fora das medidas;
 *   — `publicacao-do-ciclo`: `agente`, ponteiro = a marca `conferida`.
 * Marca `autorizada` antiga, sem o trailer, segue o caminho legado (git, gate
 * byte a byte + PHI), só para ciclos já fechados e para a F2 do VEGA-19.
 * Para publicação, a marca sem pergunta provada só cobre se está na lista
 * fechada de `legacy-yes-marks.mjs` (VEGA-38 T73).
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { INSTRUCOES_AUSENTES, PROJETO_DE_TESTE, RAIZ_DO_PLUGIN, caminhoDeCodigo, caminhoDoEmbutido, codigoDoAdaptador, ehNomeEmbutido, lerAdaptador } from "./adaptador.mjs";
import { git as rodarGit, tentarGit } from "./git-exec.mjs";
import { tituloNormalizado } from "./normalized-title.mjs";
import { casaAlgum, casaProtegido, ErroPlano } from "./ler-plano.mjs";
import { shasAlheios, trailers as lerTrailers } from "./marcas.mjs";
import { isNewMode } from "./stop-scope.mjs";

/** Os casos que seguem sem pergunta, mais o registro de origem do sim (`resposta-do-operador`). */
export const CASOS = Object.freeze({
  herancaEntreFases: "heranca-entre-fases",
  replanoSemMudancaDeClasse: "replano-sem-mudanca-de-classe",
  replanoSozinho: "replano-sozinho",
  // Ruling do operador, 23/11/2026 ("pra replanos sempre vale preautorização"): o re-plano
  // commitado dentro de ciclo autorizado reautoriza a fase sem perguntar; a marca é
  // `Conducao: <fase> consentimento replano`.
  replanoPreautorizado: "replano",
  telaDosSteps: "tela-dos-steps",
  sensivelAditivaNaOrdem: "sensivel-aditiva-na-ordem",
  perguntaRepetida: "pergunta-repetida",
  instrucaoDeclaradaEmOutputs: "instrucao-declarada-em-outputs",
  testeQueAcompanhaOCodigo: "teste-que-acompanha-o-codigo",
  publicacaoDoCiclo: "publicacao-do-ciclo",
  decisaoRegistradaDaTask: "decisao-registrada-da-task",
  cobertoPeloCarimbo: "coberto-pelo-carimbo",
  // Hotfix vega-task-sensivel-publicacao-sem-pergunta (28/11/2026, "nao precisava ter pedido"): sob o
  // sim do ciclo, a task cujo único sim próprio é publicar alterando o existente abre sem pergunta —
  // abrir não publica; a publicação pergunta no trazer e no gate do projeto.
  publicacaoQueAlteraNaAbertura: "publicacao-que-altera-na-abertura",
  // Hotfix conducao-conserto-de-migration-do-ciclo (10/12/2026, D56a do ATRM-60, "nao me pede mais
  // isso"): o conserto, sob carimbo que aprova, de migration que o próprio ciclo criou em task anterior
  // e ainda não publicou segue no trazer sem pergunta, com aviso (`consertoDeMigrationDoCiclo`).
  consertoDeMigrationDoCiclo: "conserto-de-migration-do-ciclo",
  // Hotfix conducao-paradas-fabricadas (10/12/2026, ATRM-60 D39/D41): a migration que os Outputs
  // declaram, criada com outro timestamp (acima do máximo no ato de criar, como a regra manda) e o
  // mesmo nome, segue no trazer sem pergunta, com aviso (`migrationRenumerada`).
  migrationRenumerada: "migration-renumerada",
  // VEGA-39 T10 (D-VEGA39-6, D-VEGA39-8): o caso que seguiu pelo sim aprendido ou pela regra de
  // nascença; a marca cita o sim que o cobriu (`registroDoSimAprendido`).
  simAprendido: "sim-aprendido",
  respostaDoOperador: "resposta-do-operador",
});
const NOMES_DOS_CASOS = new Set(Object.values(CASOS));

/**
 * Motivos de integridade do `trazer` (`verbos.conferirFaixa`, `registrarHeranca`):
 * nunca seguem por repetição — o sim de ontem a uma faixa adulterada não
 * aprova a de hoje (Steps da T19).
 */
export const MOTIVOS_DE_INTEGRIDADE = Object.freeze(["faixa-com-marca-da-conducao", "faixa-fora-do-marcador", "faixa-com-merge", "plano-divergente"]);

/**
 * Tipos de pergunta que nunca seguem por repetição: a publicação não segue
 * por repetição porque o que a cobre é o plano autorizado (`publicacaoAutorizada`).
 */
export const TIPOS_QUE_NUNCA_REPETEM = Object.freeze(["publicacao", "publicar", "task-sensivel"]);

/**
 * O que, mesmo declarado em Outputs, segue perguntando no `trazer`
 * (D-VEGA37-22, D-VEGA37-27): o que, vivo no ramo, decide efeito fora do
 * repositório. Fonte: as exclusões escritas no ruling — `settings*.json`,
 * dependência nova, script de instalação, config de guard sob `state/`, e o
 * arquivo lido por hook que decide `archive_session`/`send_message`/
 * `create_session` (`sessao-operaria.js`, lido por `operaria-alcance-guard.js`,
 * `conducao-nonce-guard.js` e `operaria-stop-guard.js`). Muda quando o ruling
 * mudar a lista; o glob de `state/` cobre a pasta inteira (inclusive o
 * `vigia-de-fora-mode`, que o ruling só sobe com `ligado` — ler o valor pede
 * o blob, e a leitura conservadora pergunta sempre).
 */
/**
 * Despachantes de guard (D-VEGA37-42): comando registrado num `hooks.json` ou
 * `settings*.json` que roda outros guards pelo nome, sem ser ele mesmo um guard
 * — o do motor (`hooks-do-motor.mjs`, pelo qual o registro do host roda o guard
 * do git) e os executores dos outros hosts (`run-existing-hook.mjs`,
 * `run-post-hook.mjs` sob a pasta de hooks do host, que também decidem quais
 * guards fecham na falha). Fonte: os comandos dos registros; o caso "todo
 * registro de hook e todo despachante de guard seguem perguntando" reprova
 * quando um registro passa a despachar por um comando fora desta lista.
 */
export const DESPACHANTES_DE_GUARD = Object.freeze([
  "**/motor/hooks-do-motor.mjs",
  ".*/hooks/run-existing-hook.mjs",
  ".*/hooks/run-post-hook.mjs",
]);

/** Dependência, lockfile e instalação: o que roda na máquina de quem instala (D-VEGA37-29, D-VEGA37-40). */
export const DEPENDENCIA_E_INSTALACAO = Object.freeze([
  "**/package.json",
  "**/pnpm-lock.yaml",
  "**/package-lock.json",
  "**/yarn.lock",
  "**/pnpm-workspace.yaml",
  "**/instalar-*.sh",
  "**/install*.sh",
  "**/.npmrc",
  "**/.pnpmfile.cjs",
  // Ferramenta, no mesmo grupo da D-VEGA37-40.
  "**/.mcp.json",
  "**/mcp.json",
]);

/**
 * D37c do VEGA-20 (VEGA-39 T11): as quatro peças que governam o freio de
 * publicação e de dado de paciente, que nem o sim, nem a repetição, nem o
 * carimbo dispensam — o motor da condução (o que decide se a filha para, com o
 * adaptador embutido e as peças que ele importa para a pergunta, as
 * coordenadas e a declaração), o guard do carimbo de revisão, o registro do
 * gate nos `hooks.json` dos outros hosts (`**\/hooks.json`, nas duas listas) e
 * o gate PHI do commit com a varredura que ele chama.
 */
export const FREIO_DA_D37C = Object.freeze([
  "**/vega/scripts/conducao/*.mjs",
  "**/vega/scripts/conducao/adaptadores/*.mjs",
  "**/vega/scripts/pergunta/*.mjs",
  "**/vega/scripts/coordenadas/*.mjs",
  "**/vega/scripts/vega/*.mjs",
  "**/hooks/pre-push-review-carimbo-guard.mjs",
  "**/scripts/phi-scan-staged.mjs",
  "**/scripts/lib/varredura-phi-segredo.mjs",
]);

export const SEGUEM_PERGUNTANDO = Object.freeze([
  "**/settings*.json",
  "**/package.json",
  "**/pnpm-lock.yaml",
  "**/package-lock.json",
  "**/yarn.lock",
  "**/pnpm-workspace.yaml",
  "**/instalar-*.sh",
  "**/install*.sh",
  ".*/state/**",
  "**/hooks/lib/sessao-operaria.js",
  // D-VEGA37-40: o que decide dependência, instalação ou ferramenta sobe ao
  // operador (D-VEGA37-29) — `.npmrc` (`script-shell`) e `.pnpmfile.cjs`
  // executam código na instalação; `.mcp.json` decide ferramenta.
  "**/.npmrc",
  "**/.pnpmfile.cjs",
  "**/.mcp.json",
  // D-VEGA37-41: o que liga, desliga ou registra guard, por diretório e papel,
  // nunca por nome de guard — as libs que dão modo aos guards, o registro dos
  // hooks (`hooks.json`; `settings*.json` e `state/` já acima), o hook do git,
  // os workflows do CI e a declaração do projeto à fábrica. O corpo de cada
  // hook e guard (`*-guard.js`, `*-gate.js`, …) fica com quem conduz, que
  // confere o diff (decisão 16a de Leo).
  "**/hooks/lib/read-mode-file.js",
  "**/hooks/lib/modo-do-guarda.js",
  "**/hooks/lib/publicacao-liberacao-ciclo.mjs",
  ".husky/**",
  ".github/workflows/**",
  ".vega/**",
  // D-VEGA37-42: a 26b por papel até o fim — todo registro de hook do
  // repositório (`**/hooks.json`, de todo host e do plugin; o
  // `settings*.json` já acima), os despachantes de guard, o baseline do
  // gitleaks (`.github/scripts/`), o runner do CI, o dono do código, o passo
  // que cobra o carimbo de revisão, a declaração antiga do projeto (`.altair/`)
  // e todo arquivo de modo de guard (`*-mode`) em qualquer lugar. O motor de
  // consentimento (`conducao/*.mjs`) é corpo e fica com quem conduz (16a).
  "**/hooks.json",
  ...DESPACHANTES_DE_GUARD,
  ".github/scripts/**",
  ".github/runner/**",
  ".github/CODEOWNERS",
  ".*/scripts/review-carimbo-ci.mjs",
  ".altair/**",
  "**/*-mode",
  // D-VEGA37-44: a configuração e o registro de hook de cada host, por glob
  // neutro — a configuração do host (`.<host>/config.toml`), o registro com
  // nome próprio sob a pasta de hooks do host (`.<host>/hooks/<nome>.json`),
  // o `mcp.json` sem ponto (o `.mcp.json` já acima) e a lista do que o
  // gitleaks ignora. Até a T42 cada host declarar os seus no adaptador.
  ".*/config.toml",
  ".*/hooks/*.json",
  "**/mcp.json",
  "**/.gitleaksignore",
  // VEGA-44 T54: as exceções do próprio varredor, alargadas, calam o gate de segredo.
  "**/.gitleaks.toml",
  // VEGA-39 T11 (AC-VEGA39-3): o que trocava ambiente, configuração de
  // ferramenta e pipeline de build sem pergunta (T38/1 do VEGA-37).
  "**/.envrc",
  "**/*.config.*",
  "**/turbo.json",
  // A configuração do `tsc`: `exclude` e `strict` furam o `tsc = 0` sem pergunta (revisão da T11).
  "**/tsconfig*.json",
  // Os caminhos de liga e desliga de guard que a T38/3 e a T38/4 do VEGA-37
  // acharam fora da lista: as configurações que barram no CI, o registro de
  // hook numa subpasta do host, as ações e o dependabot do GitHub, o
  // manifesto do plugin (declara `hooks` e `mcpServers`), as libs dos
  // despachantes e a que decide a árvore para os guards de escrita.
  "**/.dependency-cruiser.cjs",
  "**/eslint-suppressions.json",
  "**/.squawk.toml",
  ".*/hooks/*/*.json",
  ".github/actions/**",
  ".github/dependabot.yml",
  "**/.*-plugin/plugin.json",
  ".*/hooks/lib/parse-apply-patch.mjs",
  ".*/hooks/lib/find-git-root.mjs",
  ".*/hooks/lib/read-stdin-json.mjs",
  "**/hooks/lib/tree-kind.js",
  // As rules das pastas de host, que o host carrega sem pedido: instrução de
  // sessão que o glob declarado no adaptador não pega. A variante `.local.md`
  // de cada glob declarado nasce no adaptador (`variantesDeInstrucao`), e a
  // caixa trocada sai do casador sem caixa.
  ".*/rules/**",
  ...FREIO_DA_D37C,
  // O submódulo: `ignore = all` no `.gitmodules` some com o gitlink dos diffs.
  "**/.gitmodules",
]);

/**
 * `SEGUEM_PERGUNTANDO` para caminho que é ARQUIVO declarado nos Outputs da
 * task (D-VEGA19-32): `.vega/**` sai da lista nesse caso; o resto fica, e
 * `.vega/<x>-mode` segue perguntando por `**\/*-mode`. Fora dos Outputs vale
 * a lista inteira.
 */
export const SEGUEM_PERGUNTANDO_DECLARADO = Object.freeze(SEGUEM_PERGUNTANDO.filter((g) => g !== ".vega/**"));

/**
 * O que a pergunta repetida nunca dispensa (D-VEGA37-37): hoje é o próprio
 * `SEGUEM_PERGUNTANDO` — `.husky/` entrou nele por D-VEGA37-41 e `*-mode` fora
 * de `state/` por D-VEGA37-42. Fica um nome separado para a repetição poder
 * crescer sem mudar o que `acompanhaOCodigo` e `consentidoNoTrazer` liberam.
 */
export const NUNCA_REPETEM_POR_CAMINHO = Object.freeze([...SEGUEM_PERGUNTANDO]);

/**
 * Motivos do `trazer` que a pergunta repetida nunca dispensa (D-VEGA37-40),
 * como os de integridade: o canonico do ciclo é o estado vivo que só a
 * maestra grava, e caminho clínico nunca segue por repetição. Separado de
 * `MOTIVOS_DE_INTEGRIDADE` para não mudar quem o lê por outro critério.
 * `define-a-parada` saiu da lista (D-VEGA39-33, que revê a D-VEGA37-40 só
 * nesse motivo): segue pela pergunta repetida e pelo sim aprendido como
 * qualquer motivo, e o caminho que segue perguntando (`NUNCA_REPETEM_POR_CAMINHO`,
 * com `.vega/**`) continua perguntando pelo caminho.
 */
export const MOTIVOS_QUE_NUNCA_REPETEM = Object.freeze(["canonico-do-ciclo", "caminho-clinico-fora-dos-outputs", "link-simbolico"]);

/**
 * O motivo do `trazer` para o link simbólico da faixa (VEGA-39 T11, §2.2#10):
 * o casamento de caminho lê o nome do link, nunca o alvo, e um link nos
 * Outputs que aponta para `.husky/pre-commit` passaria pelo nome comum. Nunca
 * segue por repetição nem por decisão (`MOTIVOS_QUE_NUNCA_REPETEM`): só o
 * operador, pelo `--aprovado`, o traz.
 */
export const MOTIVO_LINK_SIMBOLICO = "link-simbolico";

/**
 * As instruções de sessão do adaptador, ou todo caminho quando faltam (VEGA-39
 * T11, §2.2#11): ausente ou fora da forma nunca vira lista vazia — sem saber o
 * que é instrução, a conferência, a repetição e a decisão perguntam.
 */
export function instrucoesOuTodas(instrucoes) {
  return Array.isArray(instrucoes) ? instrucoes : INSTRUCOES_AUSENTES;
}

/** Modo do git para link simbólico e para gitlink (o diretório que aponta para outro repositório). */
export const MODO_LINK_SIMBOLICO = "120000";
export const MODO_GITLINK = "160000";
const MODOS_DE_LINK = Object.freeze([MODO_LINK_SIMBOLICO, MODO_GITLINK]);

/**
 * Os caminhos que são link simbólico ou gitlink, antes ou depois, na saída de
 * `git diff --raw -z --no-renames` (`:<modo antes> <modo depois> <sha> <sha> <status>\0<caminho>\0`).
 * Puro. Saída fora da forma lança: o `trazer` não segue sem saber o modo.
 */
export function linksDoDiffRaw(saida) {
  const partes = String(saida ?? "").split("\0");
  if (partes.at(-1) === "") partes.pop();
  const links = [];
  for (let i = 0; i < partes.length; i += 2) {
    const cab = /^:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ [A-Z]\d*$/.exec(partes[i]);
    const caminho = partes[i + 1];
    if (!cab || caminho === undefined) throw new Error(`git diff --raw fora da forma: ${JSON.stringify(partes[i])}`);
    if (MODOS_DE_LINK.includes(cab[1]) || MODOS_DE_LINK.includes(cab[2])) links.push(caminho);
  }
  return links;
}

/**
 * Os motivos do `trazer` somados ao do link simbólico: dos `caminhos` da
 * tentativa, os que são link (`links`) viram `link-simbolico`, dentro ou
 * fora dos Outputs. Puro.
 */
export function motivosComLinks(motivos, caminhos, links) {
  const daFaixa = caminhos.filter((c) => links.includes(c));
  return daFaixa.length ? [...motivos, { motivo: MOTIVO_LINK_SIMBOLICO, caminhos: daFaixa }] : motivos;
}

/**
 * O que define as paradas que ficam no `trazer` (D-VEGA20-26): conta como
 * publicação e para mesmo declarado nos Outputs (`define-a-parada`). O motor
 * guarda só o que é de todo projeto — a declaração e o código do adaptador
 * (`.vega/**`, `.altair/**`); o resto (o gate de publicação, a liberação da
 * publicação do ciclo, os scripts de publicação do banco, o `db push` do
 * estado) o projeto declara em `definemAParada` no `codigo` do adaptador, e
 * quem lê usa a união (`definemAParadaDe`). Sem ela, a operária que esvazia
 * `caminhosProtegidos` ou os verbos de publicação seria trazida calada e
 * desligaria o freio do trazer seguinte.
 * O registro do gate num `settings*.json` também conta, pelo conteúdo dos
 * dois lados (`settingsMudaAParada`), nunca pelo caminho: o `settings*.json`
 * que não mexe no gate segue sem pergunta.
 */
export const DEFINEM_A_PARADA = Object.freeze([".vega/**", ".altair/**"]);

/**
 * A lista efetiva do que define a parada: a do motor e a que o `codigo` do
 * adaptador declara em `definemAParada`. Campo ausente nunca vale lista
 * vazia: sem a lista do projeto, lança, e quem lê veta `define-a-parada`
 * (falha fechada).
 */
export function definemAParadaDe(codigo) {
  const doProjeto = codigo?.definemAParada;
  if (!Array.isArray(doProjeto) || !doProjeto.every((g) => typeof g === "string" && g.trim()))
    throw new Error("o código do adaptador não declara `definemAParada` — o que define a parada fica sem a lista do projeto");
  return Object.freeze([...new Set([...DEFINEM_A_PARADA, ...doProjeto])]);
}

/** O `settings*.json` que mexe no registro do gate de publicação define a parada (D-VEGA20-26). */
export const SETTINGS_DO_HOST = Object.freeze(["**/settings*.json"]);
const GATE_DE_PUBLICACAO_RE = /publicacao-gate/;

/**
 * O que, num `settings*.json`, liga o gate de publicação: `disableAllHooks` e
 * cada objeto que tem um texto que cita o gate, em qualquer profundidade,
 * inteiro (chaves em ordem: `timeout`, `async`, `type` contam), com o caminho
 * dele no JSON e o `matcher` mais próximo acima — trocar o matcher, mexer no
 * objeto do gate, apagar o registro ou repetir a chave `hooks` (o JSON fica com
 * a última) mudam essa leitura sem citar o gate na linha. `undefined` =
 * arquivo ausente; `null` = ilegível.
 */
function registroDaParada(texto) {
  if (texto === null || texto === undefined) return undefined;
  let json;
  try {
    json = JSON.parse(texto);
  } catch {
    return null;
  }
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  const registros = new Set();
  const ordenado = (v) =>
    Array.isArray(v) ? v.map(ordenado) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, ordenado(v[k])])) : v;
  (function andar(v, caminho, matcher, pai) {
    if (typeof v === "string") {
      if (GATE_DE_PUBLICACAO_RE.test(v)) registros.add(JSON.stringify([caminho.slice(0, -1), matcher, ordenado(pai ?? v)]));
    } else if (Array.isArray(v)) v.forEach((x, i) => andar(x, [...caminho, i], matcher, v));
    else if (v && typeof v === "object") {
      const m = Object.hasOwn(v, "matcher") ? v.matcher : matcher;
      for (const [k, x] of Object.entries(v)) andar(x, [...caminho, k], m, v);
    }
  })(json, [], null, null);
  return JSON.stringify({ desligado: json.disableAllHooks ?? null, registros: [...registros].sort() });
}

/**
 * O `settings*.json` muda a parada de publicação entre `antes` e `depois` (o
 * texto do arquivo em cada lado; `null`/`undefined` = ausente): o registro do
 * gate ou o `disableAllHooks` mudam, ou um dos lados é ilegível. Fail-closed:
 * o ilegível para (D-VEGA20-26).
 */
export function settingsMudaAParada(antes, depois) {
  const a = registroDaParada(antes);
  const d = registroDaParada(depois);
  if (a === null || d === null) return true;
  const vazio = JSON.stringify({ desligado: null, registros: [] });
  return (a ?? vazio) !== (d ?? vazio);
}

/**
 * Teste e contrato do motor (D-VEGA37-27): `__tests__/*.test.mjs` do motor e
 * dos hooks e `contrato-atual.md`. Fonte: o texto do ruling, item 16 da
 * condução da F1 (percalços T8–T11).
 */
export const TESTES_E_CONTRATOS_DO_MOTOR = Object.freeze(["**/__tests__/*.test.mjs", "**/contrato-atual.md"]);

export const SUBJECT_RE = /^Conducao: (F\d{1,2}) consentimento ([a-z][a-z0-9-]*)$/;
const FASE_RE = /^F\d{1,2}$/;
const TRAILER = Object.freeze({
  caso: "Conducao-Consentimento",
  ciclo: "Conducao-Ciclo-Conduzido",
  quem: "Conducao-Quem",
  quando: "Conducao-Quando",
  task: "Conducao-Task",
  tipo: "Conducao-Tipo",
  motivo: "Conducao-Motivo",
  origem: "Conducao-Origem-Sim",
  caminhos: "Conducao-Caminhos",
  tentativa: "Conducao-Tentativa",
  pergunta: "Conducao-Pergunta",
  citada: "Conducao-Pergunta-Citada",
});

/** O trailer da marca `autorizada` com a pergunta em que o operador deu o sim (D-VEGA19-39). */
export const TRAILER_DA_PERGUNTA = TRAILER.pergunta;
/** O id opaco de pergunta registrada (`p-` + 16 hex). */
export const PERGUNTA_ID_RE = /^p-[0-9a-f]{16}$/;
/** As origens que valem como resposta do operador (D-VEGA19-27); `agente` nunca. */
export const ORIGENS_HUMANAS = Object.freeze(["digitado", "digitado-no-hub-conferido", "repasse-hub"]);
/**
 * A marca de pergunta de consentimento da condução (D-VEGA19-40): título e
 * ponteiro próprios. O registro da Sistoli (`estado/lib/pergunta.mjs`) aceita
 * a resposta `padrao-da-fabrica` só com as duas; a paridade é testada.
 */
export const TITULO_DO_CONSENTIMENTO = "Consentimento da condução";
export const PONTEIRO_DO_CONSENTIMENTO = "consentimento-da-conducao:";
/** A sessão fixa do registro do consentimento: o id não muda com a sessão que grava (regravar é idempotente). */
export const SESSAO_DO_CONSENTIMENTO = "conducao-consentimento";

function texto(v) {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/**
 * O registro de um caso, conferido: `ciclo`, `fase`, `caso`, `quem`, `quando`
 * (ISO 8601 UTC) e `sim` (texto literal do sim de origem) obrigatórios;
 * `task`, `tipo`, `motivo`, `origem` (sha da marca com o sim) e `caminhos`
 * opcionais. Puro: as regras o devolvem junto com a ação.
 */
export function casoResolvido({ ciclo, fase, caso, quem, quando, sim, task = null, tipo = null, motivo = null, origem = null, caminhos = [], tentativa = null, pergunta = null, citada = null }) {
  if (!texto(ciclo)) throw new ErroPlano("uso", "consentimento sem ciclo");
  if (!FASE_RE.test(fase ?? "")) throw new ErroPlano("uso", `consentimento com fase inválida: ${JSON.stringify(fase ?? null)}`);
  if (!NOMES_DOS_CASOS.has(caso)) throw new ErroPlano("uso", `caso de consentimento desconhecido: ${JSON.stringify(caso ?? null)}`);
  if (!texto(quem)) throw new ErroPlano("uso", "consentimento sem quem respondeu");
  if (!texto(quando) || Number.isNaN(Date.parse(quando))) throw new ErroPlano("uso", `consentimento com quando inválido: ${JSON.stringify(quando ?? null)}`);
  if (!texto(sim)) throw new ErroPlano("sim-ausente", "consentimento sem o texto literal do sim de origem");
  for (const [k, v] of Object.entries({ task, tipo, motivo, origem }))
    if (v !== null && !/^[A-Za-z0-9._:/-]+$/.test(v)) throw new ErroPlano("uso", `consentimento com ${k} fora da forma de token: ${JSON.stringify(v)}`);
  if (!Array.isArray(caminhos) || caminhos.some((c) => typeof c !== "string" || /[\s,]/.test(c)))
    throw new ErroPlano("uso", "consentimento com caminhos fora da forma (lista de caminhos sem espaço nem vírgula)");
  const t = tentativa === null || tentativa === undefined ? null : Number(tentativa);
  if (t !== null && !(Number.isInteger(t) && t > 0)) throw new ErroPlano("uso", `consentimento com tentativa inválida: ${JSON.stringify(tentativa)}`);
  for (const [k, v] of Object.entries({ pergunta, citada }))
    if (v !== null && v !== undefined && !PERGUNTA_ID_RE.test(v)) throw new ErroPlano("uso", `consentimento com ${k} fora da forma p-<16 hex>: ${JSON.stringify(v)}`);
  return Object.freeze({
    ciclo: ciclo.trim(),
    fase,
    caso,
    quem: quem.trim(),
    quando: new Date(quando).toISOString(),
    sim: sim.trim(),
    task,
    tipo,
    motivo,
    origem,
    caminhos: Object.freeze([...caminhos]),
    tentativa: t,
    pergunta: pergunta ?? null,
    citada: citada ?? null,
  });
}

/** A mensagem do commit da marca: subject, o sim literal no corpo, os campos em trailers. */
export function mensagemDoCaso(r) {
  const tr = [
    [TRAILER.caso, r.caso],
    [TRAILER.ciclo, r.ciclo],
    [TRAILER.quem, r.quem],
    [TRAILER.quando, r.quando],
    [TRAILER.task, r.task],
    [TRAILER.tipo, r.tipo],
    [TRAILER.motivo, r.motivo],
    [TRAILER.origem, r.origem],
    [TRAILER.caminhos, r.caminhos.length ? r.caminhos.join(",") : null],
    [TRAILER.tentativa, r.tentativa ?? null],
    [TRAILER.pergunta, r.pergunta ?? null],
    [TRAILER.citada, r.citada ?? null],
  ].filter(([, v]) => v !== null && v !== undefined);
  return { subject: `Conducao: ${r.fase} consentimento ${r.caso}`, corpo: r.sim, trailers: tr.map(([k, v]) => `${k}: ${v}`).join("\n") };
}

/**
 * O id da pergunta registrada de um caso (`p-` + 16 hex): o `sha256` de
 * sessão fixa, número 1, assunto e tentativa, na regra do `idDaPergunta` da
 * fábrica. O assunto leva ciclo, fase, caso, task, tipo, motivo, caminhos e
 * origem; a TENTATIVA vai à parte, e a 2ª tentativa é outra pergunta. O mesmo
 * caso dá o mesmo id: regravar não duplica (o registro devolve `ja_existiam`).
 */
export function perguntaDoConsentimento(r) {
  const assunto = JSON.stringify([r.ciclo, r.fase, r.caso, r.task ?? null, r.tipo ?? null, r.motivo ?? null, [...(r.caminhos ?? [])].sort(), r.origem ?? null]);
  const chave = JSON.stringify([SESSAO_DO_CONSENTIMENTO, 1, assunto, r.tentativa ?? null]);
  return `p-${createHash("sha256").update(chave).digest("hex").slice(0, 16)}`;
}

/** A versão do esquema da pergunta da fábrica (`pergunta/forma.mjs`, `ESQUEMA_VERSAO`): a pergunta do consentimento grava na mesma. */
const VERSAO_DO_ESQUEMA = 1;

/**
 * Os dois eventos do registro de um caso: a abertura (título e ponteiro de
 * consentimento da condução, o texto exato do sim no contexto, opção única
 * `sim`) e a resposta `sim` com a origem e o ponteiro dados. Puro.
 */
export function eventosDoConsentimento(r, { pergunta_id, origem_resposta, ponteiro }) {
  const titulo = `${TITULO_DO_CONSENTIMENTO}: ${r.caso}`;
  // D-VEGA20-29 (VEGA-20 T44): o re-plano sozinho herda com o ponteiro da pergunta citada, e o registro
  // só reconhece a resposta de Vega ao `replano-sozinho` (e a delegação D58 dela) pelo ponteiro do
  // consentimento. A citada segue no ponteiro, depois do prefixo, e no trailer `Conducao-Pergunta-Citada`.
  const doReplano = r.caso === CASOS.replanoSozinho && typeof ponteiro === "string" && !ponteiro.startsWith(PONTEIRO_DO_CONSENTIMENTO);
  const comum = { pergunta_id, sessao: SESSAO_DO_CONSENTIMENTO, ciclo: r.ciclo, versao_esquema: VERSAO_DO_ESQUEMA, has_patient_data: false, item: "D1", titulo, ponteiro: doReplano ? `${PONTEIRO_DO_CONSENTIMENTO}${ponteiro}` : ponteiro };
  return [
    {
      ...comum,
      evento: "abertura",
      carimbo: r.quando,
      assunto: `${r.caso} ${r.fase}${r.task ? ` ${r.task}` : ""}${r.tentativa ? ` tentativa ${r.tentativa}` : ""}`,
      itens: [{ numero: 1, titulo, contexto: r.sim, opcoes: [{ letra: "a", texto: "sim" }], recomendada: "a" }],
    },
    {
      ...comum,
      evento: "resposta",
      carimbo: r.quando,
      perguntado_em: r.quando,
      resposta_literal: "sim",
      origem_resposta,
      // T43 (D-VEGA19-53): o re-plano que segue sozinho é decisão de Vega por delegação — o registro
      // do projeto grava a delegação que o operador digitou e confere a autoria humana dela.
      // D-VEGA20-29 (VEGA-20 T44): a delegação de Vega é sempre do mandato engenharia (D-VEGA19-55);
      // sem ele o registro recusava a resposta (`mandato: esperado …`) e o re-plano sozinho parava.
      ...(r.caso === CASOS.replanoSozinho ? { quem: "vega", mandato: "engenharia" } : {}),
    },
  ];
}

/**
 * Confere um caso sem gravar nada: o registro (`casoResolvido`), o gate de
 * igualdade do caso (`gate`, opcional) e o de PHI do projeto (`phi`), os dois
 * sobre o mesmo texto — ambos aceitam, ou recusa. Com `perguntas`, devolve
 * também os eventos do registro de perguntas.
 * Sem `phi`: projeto sem filtro de PHI próprio (`semFiltroDoProjeto`, o
 * `phiPeloCaso` das peças — sem código, ou o embutido que declara `phi` =
 * `PHI_DO_CASO`) usa o gate do caso no lugar dele, como antes da T16
 * (D-VEGA19-46, critério da D-VEGA19-57); projeto com
 * código próprio que não exporta o filtro, ou caso sem gate, recusa por
 * `phi-sem-gate` (fail-closed: a Sistoli segue com o filtro obrigatório).
 */
export function conferirConsentimento({ registro, gate = null, phi, semFiltroDoProjeto = false, perguntas = null, origem_resposta = "agente", ponteiro = null }) {
  const r0 = casoResolvido(registro);
  const peloCaso = typeof phi !== "function" && semFiltroDoProjeto === true && typeof gate === "function";
  if (typeof phi !== "function" && !peloCaso) throw new ErroPlano("phi-sem-gate", "consentimento sem gate de PHI do projeto: nada gravado (fail-closed)");
  const entrada = { ciclo: r0.ciclo, fase: r0.fase, task: r0.task, motivo: r0.motivo ?? r0.caso, corpo: r0.sim };
  for (const [nome, g] of peloCaso ? [["do caso", gate]] : [["do caso", gate], ["de PHI", phi]]) {
    if (g === null) continue;
    if (typeof g !== "function") throw new ErroPlano("phi-recusado", `gate ${nome} não é função · fail-closed`);
    let veredito;
    try {
      veredito = g(entrada);
    } catch {
      veredito = { recusar: true, mensagem: `gate ${nome} falhou · fail-closed` };
    }
    if (!veredito || typeof veredito.recusar !== "boolean") throw new ErroPlano("phi-recusado", `gate ${nome} devolveu forma desconhecida · fail-closed`);
    if (veredito.recusar) throw new ErroPlano("phi-recusado", `sim recusado pelo gate ${nome}: ${veredito.mensagem ?? "sem detalhe"}`);
  }
  // Os outros campos que viram trailer no git (quem, caminhos) passam pelo gate de PHI também;
  // sem filtro do projeto, o gate do caso é o único, como antes da T16 (D-VEGA19-46).
  if (peloCaso) return comEventos(r0, { perguntas, origem_resposta, ponteiro });
  let dosTrailers;
  try {
    dosTrailers = phi({ ...entrada, corpo: [r0.quem, ...r0.caminhos].join("\n") });
  } catch {
    dosTrailers = { recusar: true, mensagem: "gate de PHI falhou · fail-closed" };
  }
  if (!dosTrailers || dosTrailers.recusar !== false) throw new ErroPlano("phi-recusado", `trailers recusados pelo gate de PHI: ${dosTrailers?.mensagem ?? "forma desconhecida"}`);
  return comEventos(r0, { perguntas, origem_resposta, ponteiro });
}

/** O caso conferido e, com `perguntas`, os eventos do registro de perguntas. */
function comEventos(r0, { perguntas, origem_resposta, ponteiro }) {
  if (!perguntas) return { registro: r0, eventos: null };
  if (typeof perguntas.gravar !== "function") throw new ErroPlano("registro-sem-gravador", "registro de perguntas sem gravar(): nada gravado (fail-closed)");
  const pergunta_id = perguntaDoConsentimento(r0);
  const r = casoResolvido({ ...r0, pergunta: pergunta_id });
  return { registro: r, eventos: eventosDoConsentimento(r, { pergunta_id, origem_resposta, ponteiro }) };
}

/**
 * Grava o caso. `phi(entrada)` é o gate do projeto, com a forma
 * `{ recusar, mensagem }` de `recusarPhi`; recebe `{ ciclo, fase, task,
 * motivo, corpo }` (a escrita `consentimento` de `CAMPOS_POR_ESCRITA`).
 * `gate`, o de igualdade do caso, na mesma forma. `cerca()` é a cerca da posse
 * da casca de I/O (`exigirPosse`). Sem `phi` (salvo `semFiltroDoProjeto`,
 * pelo gate do caso: `conferirConsentimento`) ou sem `cerca` ⇒ recusa, nada
 * gravado. Com `perguntas` (o registro do projeto), a abertura e a resposta
 * vão a ele antes do commit; registro que recusa ⇒ nada no git. Devolve
 * `{ sha, registro, pergunta }`.
 */
export function gravarConsentimento({ repo, registro, gate = null, phi, semFiltroDoProjeto = false, cerca, perguntas = null, origem_resposta = "agente", ponteiro = null, rodar = rodarGit, avisar = AVISO_PADRAO }) {
  const c = conferirConsentimento({ registro, gate, phi, semFiltroDoProjeto, perguntas, origem_resposta, ponteiro });
  if (typeof cerca !== "function") throw new ErroPlano("sem-cerca", "consentimento sem a cerca da posse: nada gravado");
  const g = escreverConsentimento({ repo, conferido: c, perguntas, cerca, rodar });
  avisarSemRegistro({ phi, perguntas, casos: 1, avisar });
  return g;
}

/**
 * O que a saída do `gravar` prova (D-VEGA19-48): `null` quando o registro confirmou a gravação,
 * senão o motivo — `na-fila` (algum evento só na fila local: `enfileirados` > 0, ou
 * `sem_registro`, que cobre o evento que já estava na fila de uma tentativa anterior) ou
 * `sem-prova` (forma que não se lê: nada, `Promise` de adaptador assíncrono, saída sem `gravados`
 * nem `ja_existiam` numéricos). "Não sei" nunca vira "registrado".
 */
function provaDaGravacao(saida) {
  // `gravar` assíncrono: sem prova, e a rejeição tratada aqui não derruba o processo.
  if (saida && typeof saida.then === "function") {
    Promise.resolve(saida).catch(() => {});
    return "sem-prova";
  }
  const lista = Array.isArray(saida) ? saida : saida && typeof saida === "object" && typeof saida.then !== "function" ? [saida] : null;
  if (!lista || lista.length === 0 || lista.some((x) => !x || typeof x !== "object")) return "sem-prova";
  if (lista.some((x) => x.sem_registro === true || (Number(x.enfileirados) || 0) > 0)) return "na-fila";
  if (lista.some((x) => typeof x.gravados !== "number" && typeof x.ja_existiam !== "number")) return "sem-prova";
  return null;
}

/**
 * A marca do mesmo caso no git do HEAD (mesma pergunta do consentimento: mesmo caso, mesma
 * tentativa), ou null. Havendo mais de uma, a que afirma a pergunta vence: a marca que completa
 * uma marca rebaixada (gravada com o registro fora) é a que vale daí em diante.
 */
function marcaDoMesmoCaso(repo, r, rodar) {
  const id = perguntaDoConsentimento(r);
  const mesmas = lerConsentimentos(repo, { ciclo: r.ciclo, rodar }).filter((c) => c.fase === r.fase && c.caso === r.caso && perguntaDoConsentimento(c) === id);
  return mesmas.find((c) => c.pergunta) ?? mesmas[0] ?? null;
}

/**
 * A escrita de um caso já conferido: cerca, registro de perguntas (se há), marca no git
 * (D-VEGA19-48):
 *   — a repetição é idempotente: caso já marcado no HEAD (mesma pergunta do consentimento) não
 *     ganha segunda marca; o registro é chamado de novo (o mesmo id dá `ja_existiam`, e o que
 *     ficou na fila drena), e a saída traz `repetida: true` com o sha da marca existente. A
 *     exceção é a marca rebaixada (sem `Conducao-Pergunta`) cuja pergunta agora se provou: ganha
 *     a marca que a completa, uma vez só (`completa: <sha da rebaixada>`);
 *   — sem prova da gravação (`provaDaGravacao`: evento na fila local, ou saída que não se lê), a
 *     marca sai SEM `Conducao-Pergunta`: a pergunta não está provada no registro, e a marca não a
 *     afirma (`na_fila` ou `sem_prova` = o id);
 *   — depois do commit, a marca é relida do HEAD e conferida (subject, caso e pergunta) antes de
 *     dar o caso por gravado; HEAD que não é a marca ⇒ `marca-nao-confere`.
 */
function escreverConsentimento({ repo, conferido, perguntas, cerca, rodar }) {
  cerca();
  let r = conferido.registro;
  let naFila = null;
  if (conferido.eventos) {
    let saida;
    try {
      saida = perguntas.gravar(conferido.eventos);
    } catch (e) {
      throw new ErroPlano("registro-recusado", `registro de perguntas recusou ${r.caso} (${String(e?.message ?? e).split("\n")[0]}): nada gravado no git`);
    }
    const semProva = provaDaGravacao(saida);
    if (semProva) {
      naFila = { [semProva === "na-fila" ? "na_fila" : "sem_prova"]: r.pergunta };
      r = casoResolvido({ ...r, pergunta: null });
    }
  }
  const ja = marcaDoMesmoCaso(repo, r, rodar);
  // A rebaixada cuja pergunta agora se provou segue para a marca que a completa; o resto repete.
  const completa = ja && !ja.pergunta && r.pergunta ? ja.sha : null;
  // O registro devolvido é o da marca existente, nunca o desta chamada (`sim`/`quem` podem diferir).
  if (ja && !completa) return { sha: ja.sha, registro: casoResolvido(ja), pergunta: ja.pergunta ?? null, repetida: true, ...(naFila ?? {}) };
  // A marca que completa a rebaixada repete os campos dela; só a pergunta, agora provada, entra.
  if (completa) r = casoResolvido({ ...ja, pergunta: r.pergunta });
  const m = mensagemDoCaso(r);
  rodar(repo, ["commit", "-q", "--allow-empty", "-m", m.subject, "-m", m.corpo, "-m", m.trailers]);
  const sha = rodar(repo, ["rev-parse", "HEAD"]);
  const [lida] = consentimentosDoLog(rodar(repo, ["log", "-1", `--format=%H${SEP_CAMPO}%s${SEP_CAMPO}%b${SEP_REG}`, sha]));
  if (!lida || lida.caso !== r.caso || lida.fase !== r.fase || (lida.pergunta ?? null) !== (r.pergunta ?? null))
    throw new ErroPlano("marca-nao-confere", `a marca de ${r.caso} relida do HEAD (${String(sha).slice(0, 8)}) não confere com o caso gravado: o consentimento não está dado por gravado`);
  return { sha, registro: r, pergunta: r.pergunta, ...(completa ? { completa } : {}), ...(naFila ?? {}) };
}

/**
 * O aviso de peças com filtro de PHI e sem registro de perguntas (D-VEGA19-48): o caso grava só
 * no git, e isso não passa calado. `avisar` recebe a linha (padrão: stderr).
 */
function avisarSemRegistro({ phi, perguntas, falha = null, casos, avisar }) {
  if (typeof phi !== "function" || perguntas || casos === 0) return;
  avisar(`consentimento: ${casos} caso(s) gravado(s) só no git, sem pergunta registrada — o projeto tem filtro de PHI e não declara registro de perguntas${falha?.mensagem ? ` (${falha.mensagem})` : ""}\n`);
}
const AVISO_PADRAO = (linha) => process.stderr.write(linha);

// ── as peças do projeto (VEGA-19 T16) ──────────────────────────────────────

/** O nome da função que o código do adaptador exporta, fora do `default`, com as peças do consentimento. */
export const EXPORT_DO_CONSENTIMENTO = "consentimentoDoProjeto";
/**
 * O `phi` que o embutido sem filtro de PHI próprio declara (D-VEGA19-57): o
 * gate do caso faz as vezes do filtro (D-VEGA19-46). Só vale de embutido; de
 * código próprio, o mesmo valor não é filtro e a escrita recusa por
 * `phi-sem-gate` (a Sistoli segue com o filtro obrigatório).
 */
export const PHI_DO_CASO = "gate-do-caso";
const requerer = createRequire(import.meta.url);

/**
 * As peças do consentimento pelo adaptador do projeto em `repo`: `{ phi,
 * perguntas, falha }`, de `consentimentoDoProjeto()` exportada (fora do
 * `default`) pelo código que a declaração aponta. Síncrona: a condução grava
 * em série. Peça que falta sai nula, e `falha` diz por quê — `{ codigo,
 * mensagem }`, nunca engolida (D-VEGA19-41): `adaptador-nao-carrega` (a
 * declaração ou o código não carregam, ou a função lança),
 * `consentimento-sem-export` (o código não exporta a função) ou
 * `registro-nao-declarado` (sem código, ou as peças sem `perguntas`). Quem
 * escreve sem pergunta citada e sem `phi` recusa por `phi-sem-gate`
 * (fail-closed), salvo o projeto sem código próprio, que confere pelo gate do
 * caso (D-VEGA19-46); quem cita pergunta passa por `registroDoConsentimento`,
 * que recusa pela `falha`.
 * `semCodigoProprio` (D-VEGA19-45): o projeto não declara código, ou declara
 * um embutido (`superpowers`). `phiPeloCaso` (D-VEGA19-57): sem filtro de PHI
 * próprio — sem código, ou embutido cujo `phi` é `PHI_DO_CASO` —, o gate do
 * caso faz as vezes do `phi`. A pergunta citada se confere igual em todo
 * projeto (T33): o embutido a lê do registro do destino `git`; sem registro,
 * recusa por `registro-nao-declarado`.
 */
export function pecasDoConsentimento(repo) {
  let semCodigoProprio = false;
  let semCodigo = false;
  // Falha de carga do embutido não vira "sem filtro": só o projeto sem código nenhum cai no gate do caso.
  const falhou = (codigo, mensagem) => ({ phi: null, perguntas: null, semCodigoProprio, phiPeloCaso: semCodigo, falha: Object.freeze({ codigo, mensagem }) });
  const curto = (e) => String(e?.message ?? e).split("\n")[0];
  let caminho = null;
  try {
    codigoDoAdaptador(repo);
    const { codigo } = lerAdaptador(repo);
    semCodigoProprio = !codigo || ehNomeEmbutido(codigo);
    semCodigo = !codigo;
    if (codigo) caminho = ehNomeEmbutido(codigo) ? caminhoDoEmbutido(codigo) : caminhoDoCodigoDeclarado(repo, codigo);
  } catch (e) {
    return falhou("adaptador-nao-carrega", `o adaptador do projeto não carrega (${curto(e)})`);
  }
  if (!caminho) return falhou("registro-nao-declarado", "o projeto não declara código de adaptador com o registro de perguntas");
  let fn;
  try {
    fn = requerer(caminho)?.[EXPORT_DO_CONSENTIMENTO];
  } catch (e) {
    return falhou("adaptador-nao-carrega", `o código do adaptador não carrega (${curto(e)})`);
  }
  if (typeof fn !== "function") return falhou("consentimento-sem-export", `o código do adaptador não exporta ${EXPORT_DO_CONSENTIMENTO}()`);
  let p;
  try {
    p = fn({ repo }) ?? {};
  } catch (e) {
    return falhou("adaptador-nao-carrega", `${EXPORT_DO_CONSENTIMENTO}() lançou (${curto(e)})`);
  }
  const phi = typeof p.phi === "function" ? p.phi : null;
  const phiPeloCaso = semCodigoProprio && p.phi === PHI_DO_CASO;
  const perguntas = p.perguntas ?? null;
  return { phi, perguntas, semCodigoProprio, phiPeloCaso, falha: perguntas ? null : Object.freeze({ codigo: "registro-nao-declarado", mensagem: `${EXPORT_DO_CONSENTIMENTO}() sem o registro de perguntas` }) };
}

/** O nome da função que o código do adaptador exporta, fora do `default`, com o leitor do sim aprendido. */
export const EXPORT_DO_SIM = "simDoProjeto";

/**
 * O leitor do sim aprendido pelo adaptador do projeto em `repo` (VEGA-39 T29, D-VEGA39-32): a
 * função `conferirSim(caso)` de `simDoProjeto()`, export nomeada do código que a declaração aponta
 * (fora do `default`, que o `validarCodigo` do plugin da `main` confere campo a campo). Síncrona,
 * como o `trazer`. O plugin nunca importa a lib do sim do projeto: quem a conhece é o adaptador.
 * Devolve `{ conferirSim, falha }`; sem o leitor (adaptador que não carrega, sem código, sem a
 * export, ou que lança), `conferirSim` sai nulo e a conferência pergunta com `sim-indisponivel`.
 */
export function leitorDoSim(repo) {
  const sem = (codigo, mensagem) => ({ conferirSim: null, falha: Object.freeze({ codigo, mensagem }) });
  const curto = (e) => String(e?.message ?? e).split("\n")[0];
  let caminho = null;
  try {
    codigoDoAdaptador(repo);
    const { codigo } = lerAdaptador(repo);
    if (codigo) caminho = ehNomeEmbutido(codigo) ? caminhoDoEmbutido(codigo) : caminhoDoCodigoDeclarado(repo, codigo);
  } catch (e) {
    return sem("adaptador-nao-carrega", `o adaptador do projeto não carrega (${curto(e)})`);
  }
  if (!caminho) return sem("sim-nao-declarado", "o projeto não declara código de adaptador com o leitor do sim");
  let fn;
  try {
    fn = requerer(caminho)?.[EXPORT_DO_SIM];
  } catch (e) {
    return sem("adaptador-nao-carrega", `o código do adaptador não carrega (${curto(e)})`);
  }
  if (typeof fn !== "function") return sem("sim-nao-declarado", `o código do adaptador não exporta ${EXPORT_DO_SIM}()`);
  let p;
  try {
    p = fn({ repo }) ?? {};
  } catch (e) {
    return sem("adaptador-nao-carrega", `${EXPORT_DO_SIM}() lançou (${curto(e)})`);
  }
  if (typeof p.conferirSim !== "function") return sem("sim-nao-declarado", `${EXPORT_DO_SIM}() sem conferirSim`);
  return { conferirSim: p.conferirSim, falha: null };
}

/**
 * O projeto sem filtro de PHI próprio, pelas peças: `phiPeloCaso` (D-VEGA19-57);
 * peças montadas à mão sem ele (testes, chamador antigo) caem no
 * `semCodigoProprio` de antes.
 */
function semFiltroDe(pc) {
  return typeof pc?.phiPeloCaso === "boolean" ? pc.phiPeloCaso : pc?.semCodigoProprio === true;
}

/**
 * O registro de perguntas das peças, para quem cita uma pergunta: a `falha`
 * das peças recusa com o motivo dela, registro ausente recusa por
 * `registro-nao-declarado`. Nunca devolve nulo: pergunta citada sem quem a
 * confira não vira consentimento (D-VEGA19-41).
 */
export function registroDoConsentimento(pecas, pergunta_id) {
  if (pecas?.falha) throw new ErroPlano(pecas.falha.codigo, `${pecas.falha.mensagem}: a pergunta ${pergunta_id} não se confere, nada gravado (fail-closed)`);
  if (!pecas?.perguntas) throw new ErroPlano("registro-nao-declarado", `o projeto não declara registro de perguntas: a pergunta ${pergunta_id} não se confere, nada gravado (fail-closed)`);
  return pecas.perguntas;
}

/**
 * O caminho do código declarado, na regra de `codigoDoAdaptador`: na pasta do
 * adaptador do repo; senão — a declaração da árvore do núcleo copiada para
 * outro repositório, como as suítes fazem — na árvore do núcleo, só com o
 * mesmo nome declarado.
 */
function caminhoDoCodigoDeclarado(repo, rel) {
  try {
    return caminhoDeCodigo(repo, rel, "codigo");
  } catch (e) {
    const nucleo = process.env.NODE_TEST_CONTEXT ? PROJETO_DE_TESTE : RAIZ_DO_PLUGIN;
    if (path.resolve(repo) === path.resolve(nucleo) || lerAdaptador(nucleo).codigo !== rel) throw e;
    return caminhoDeCodigo(nucleo, rel, "codigo");
  }
}

/**
 * A pergunta em que o operador deu o sim, citada pela marca `sha`: o trailer
 * `Conducao-Pergunta` da marca `autorizada` (D-VEGA19-39) ou o
 * `Conducao-Pergunta-Citada` de uma marca de consentimento herdada. null ⇒
 * marca legada.
 */
export function perguntaCitadaDaMarca(repo, sha, { rodar = rodarGit } = {}) {
  const tr = lerTrailers(rodar(repo, ["log", "-1", "--format=%b", sha]));
  const autorizada = /^Conducao: F\d{1,2} autorizada$/.test(rodar(repo, ["log", "-1", "--format=%s", sha]).trim());
  // Trailer da pergunta em marca de outra forma: recusa, nunca cai no caminho legado (fail-closed).
  if (tr[TRAILER.pergunta] && !autorizada && !tr[TRAILER.citada])
    throw new ErroPlano("pergunta-ilegivel", `${sha.slice(0, 8)} cita pergunta (${TRAILER.pergunta}) sem ser marca autorizada nem consentimento herdado`);
  const v = autorizada ? (tr[TRAILER.pergunta] ?? null) : (tr[TRAILER.citada] ?? null);
  if (v === null || v === undefined) return null;
  if (!PERGUNTA_ID_RE.test(v)) throw new ErroPlano("pergunta-ilegivel", `${sha.slice(0, 8)} cita pergunta fora da forma: ${JSON.stringify(v)}`);
  return v;
}

/**
 * Confere que a pergunta citada tem resposta do operador pela `origemEfetiva()`
 * do registro: `digitado`, `digitado-no-hub-conferido` ou `repasse-hub`.
 * `agente`, sem resposta, prova que não resolve ou registro ausente ⇒ recusa.
 * Registro fora do ar (`sem_registro`: só a fila local se leu) ⇒
 * `registro-fora`, distinto de "sem prova de origem humana" (D-VEGA19-41).
 */
export function exigirOrigemHumana(perguntas, pergunta_id) {
  if (!perguntas || typeof perguntas.origemEfetiva !== "function")
    throw new ErroPlano("origem-sem-prova", `sem registro de perguntas para conferir a origem de ${pergunta_id}: nada gravado (fail-closed)`);
  let o;
  try {
    o = perguntas.origemEfetiva(pergunta_id);
  } catch (e) {
    throw new ErroPlano("origem-sem-prova", `origem de ${pergunta_id} não se lê (${String(e?.message ?? e).split("\n")[0]}): nada gravado`);
  }
  return origemHumanaOuRecusa(o, pergunta_id);
}

/** A origem lida, ou a recusa: `registro-fora` antes de tudo, depois `origem-sem-prova`. */
function origemHumanaOuRecusa(o, pergunta_id) {
  if (o?.sem_registro === true)
    throw new ErroPlano("registro-fora", `o registro de perguntas está fora do ar: a origem de ${pergunta_id} não se confere agora (nada gravado; repita com o registro de pé)`);
  if (!ORIGENS_HUMANAS.includes(o?.origem))
    throw new ErroPlano("origem-sem-prova", `a resposta de ${pergunta_id} não tem prova de origem humana (${o?.origem ?? "sem resposta"}${o?.motivo ? `, ${o.motivo}` : ""}): o sim herdado não vale${typeof o?.conserto === "string" && o.conserto ? ` — ${o.conserto}` : ""}`);
  return o.origem;
}

/**
 * A pergunta `pergunta_id` é decisão registrada deste ciclo (VEGA-39 T14): aberta em `ciclo`, com
 * resposta escolhida e origem humana pela leitura do autorizar (`perguntaDoAutorizar`, a mesma de
 * `exigirPerguntaDoAutorizar`). A escolha registrada é a decisão que o re-plano aplica (qualquer
 * letra da pergunta: o commit do re-plano é a aplicação dela). Fora, como no `autorizar-ciclo`: a
 * pergunta do próprio sim (ponteiro `autorizar-ciclo:`), a já citada por alguma marca (`usada`, uso
 * único) e a aberta antes da autorização que a herança mudou (`abertaDesde`, epoch s — ela não é
 * desta fase). Não lança: registro ausente, fora do ar ou ilegível, resposta do agente, sem escolha,
 * ou de outro ciclo ⇒ false, com o motivo em `aoRecusar` — quem lê (o plano coberto pelo sim do
 * ciclo) fica no lado conservador e pergunta.
 */
export function perguntaRespondidaDoCiclo({ perguntas, pergunta_id, ciclo, abertaDesde = null, usada = () => false, aoRecusar = () => {} }) {
  const nao = (motivo) => (aoRecusar(motivo), false);
  if (!PERGUNTA_ID_RE.test(pergunta_id ?? "")) return nao("pergunta fora da forma");
  if (!perguntas || typeof perguntas.perguntaDoAutorizar !== "function") return nao("sem registro de perguntas");
  let r;
  try {
    r = perguntas.perguntaDoAutorizar(pergunta_id, Object.freeze({ ciclo, fase: null, sim: null }));
  } catch (e) {
    return nao(`registro ilegível (${String(e?.message ?? e).split("\n")[0]})`);
  }
  if (r?.sem_registro === true) return nao("registro fora do ar");
  if (!ORIGENS_HUMANAS.includes(r?.origem)) return nao(`sem origem humana (${r?.origem ?? "sem resposta"})`);
  const ab = r?.abertura ?? null;
  if (!ab || ab.pergunta_id !== pergunta_id) return nao("sem abertura");
  if (ab.ciclo !== ciclo) return nao(`de outro ciclo (${JSON.stringify(ab.ciclo ?? null)})`);
  if (typeof ab.ponteiro === "string" && ab.ponteiro.startsWith(PONTEIRO_DO_AUTORIZAR)) return nao("é a pergunta de um autorizar-ciclo");
  if (abertaDesde !== null) {
    const abertaEm = Date.parse(ab.carimbo ?? "") / 1000;
    if (!Number.isFinite(abertaEm) || abertaEm < abertaDesde) return nao("aberta antes da autorização que o re-plano mudou");
  }
  if (!Array.isArray(r.escolhas) || !r.escolhas.length) return nao("sem escolha");
  let jaUsada;
  try {
    jaUsada = usada(pergunta_id);
  } catch (e) {
    return nao(`uso não se confere (${String(e?.message ?? e).split("\n")[0]})`);
  }
  return jaUsada ? nao("já citada por uma marca") : true;
}

/** O id de uma sessão (a forma do `session_id` do host). */
const SESSAO_RE = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * Em 3 níveis o operador responde à pergunta da condutora na sessão da maestra
 * (hotfix vega-maestra-leva-pergunta). A condutora só aplica a decisão depois
 * de conferir, pela `origemEfetiva()` do registro, que a resposta é um turno
 * do operador nesta sessão (`digitado`) ou na sessão da SUA maestra
 * (`digitado-no-hub-conferido`, com o recibo nessa sessão e o `get_event`
 * dela já conferido pelo gancho). O texto da mensagem da maestra nunca conta:
 * a prova é o evento do operador, relido pela plataforma.
 *   — sem resposta ⇒ `resposta-ausente` (a pergunta segue aberta: esperar);
 *   — registro fora ⇒ `registro-fora`; sem registro ⇒ `registro-nao-declarado`;
 *   — `digitado-no-hub-conferido` de outra sessão ⇒ `resposta-de-outra-sessao`;
 *   — `repasse-hub` (recibo não conferido) ⇒ `recibo-nao-conferido`;
 *   — `agente` ou prova que não resolve ⇒ `origem-sem-prova`.
 * Devolve `{ origem, recibo }`.
 */
export function exigirRespostaDaMaestra({ perguntas, pergunta_id, maestra }) {
  if (!PERGUNTA_ID_RE.test(pergunta_id ?? "")) throw new ErroPlano("pergunta-ausente", `exige --pergunta <p-…>, veio ${JSON.stringify(pergunta_id ?? null)}`);
  if (!SESSAO_RE.test(maestra ?? "")) throw new ErroPlano("maestra-ausente", `exige --maestra <id da maestra da entrada>, veio ${JSON.stringify(maestra ?? null)}`);
  if (!perguntas || typeof perguntas.origemEfetiva !== "function")
    throw new ErroPlano("registro-nao-declarado", `sem registro de perguntas para conferir quem respondeu ${pergunta_id}: nada aplicado (fail-closed)`);
  let o;
  try {
    o = perguntas.origemEfetiva(pergunta_id);
  } catch (e) {
    throw new ErroPlano("origem-sem-prova", `a origem de ${pergunta_id} não se lê (${String(e?.message ?? e).split("\n")[0]}): nada aplicado`);
  }
  if (o?.sem_registro === true)
    throw new ErroPlano("registro-fora", `o registro de perguntas está fora do ar: quem respondeu ${pergunta_id} não se confere agora (repita com o registro de pé)`);
  if (o?.origem == null) throw new ErroPlano("resposta-ausente", `${pergunta_id} ainda não tem resposta no registro: rodar comando.mjs responder com o texto do evento do recibo, ou esperar`);
  // A resposta provada que substituiu a gravada sem prova (VEGA-39 T19) dá as escolhas a aplicar.
  const substituida = o.substituida === true && Array.isArray(o.escolhas) ? { escolhas: o.escolhas, substituida: true } : {};
  if (o.origem === "digitado") return { origem: o.origem, recibo: null, ...substituida };
  const sessaoDoRecibo = String(o.recibo ?? "").trim().split(/\s+/)[0] || null;
  if (o.origem === "digitado-no-hub-conferido") {
    if (sessaoDoRecibo !== maestra)
      throw new ErroPlano("resposta-de-outra-sessao", `a resposta de ${pergunta_id} veio da sessão ${JSON.stringify(sessaoDoRecibo)}, não da maestra ${maestra}: em 3 níveis só a maestra do ciclo leva a resposta do operador`);
    return { origem: o.origem, recibo: o.recibo, ...substituida };
  }
  if (o.origem === "repasse-hub")
    throw new ErroPlano("recibo-nao-conferido", `a resposta de ${pergunta_id} chegou por repasse sem o get_event do recibo conferido (${o.motivo ?? "sem motivo"}): chamar get_event com a sessão e o evento do Recibo no mesmo turno, e conferir de novo`);
  // O repasse sem recibo conferido segue recusado (VEGA-39 T19): o conserto é o get_event sobre o
  // Recibo da maestra nesta sessão; a resposta que o operador já deu vale, sem pedir de novo.
  throw new ErroPlano(
    "origem-sem-prova",
    `a resposta de ${pergunta_id} não tem prova de origem humana (${o.origem}${o.motivo ? `, ${o.motivo}` : ""}): nada aplicado — com o repasse "RESPOSTA ${pergunta_id}" e o "Recibo: <sessão> <evento>" da maestra, chamar get_event sobre o recibo nesta sessão e rodar de novo (a maestra acha o evento com comando.mjs recibo --eventos <saída do list_events>)`,
  );
}

/**
 * A convenção da pergunta do `autorizar-ciclo` (D-VEGA19-44): a abertura
 * grava `ciclo` = o ciclo e `ponteiro` = este prefixo + a fase (`F<n>`), com
 * um item só; a opção que autoriza é a de texto byte a byte igual ao `--sim`.
 */
export const PONTEIRO_DO_AUTORIZAR = "autorizar-ciclo:";

/**
 * As paradas da condução cuja resposta pode pedir re-plano da fase (a vigia, o CI, a pergunta da
 * operária, o trazer que pede aprovação): só a pergunta delas, citada em `Replano-Pergunta`, vale como o sim da fase
 * (hotfix conducao-corta-paradas-de-regra). Ponteiro `conducao:<motivo>:<id>` de outro motivo recusa.
 */
export const PARADAS_QUE_REPLANEJAM = Object.freeze([
  "ci-vermelho",
  "pergunta-da-filha",
  // A parada por falha de quem executa sai na terceira falha (VEGA-40 T5, D-VEGA40-5); `segunda-falha`
  // fica como histórico: a pergunta `conducao:segunda-falha:*` aberta antes do corte segue replanejando.
  "terceira-falha",
  "segunda-falha",
  "teto-de-falhas",
  "teto-de-falhas-ambiente",
  "filha-sumiu",
  "tentativa-sem-filha",
  "prazo-vencido",
  "replano-repetido",
  "trazer-exige-aprovacao",
]);

/**
 * Até quando (epoch s) uma abertura gravada sem ciclo ainda é legado que o re-plano do ciclo pode
 * ligar: meia-noite de 11/12/2026 em Brasília, o dia seguinte ao deste conserto (hotfix
 * vega-pergunta-ciclo-replano, 10/12/2026), que passou a gravar o ciclo na abertura. Não é limiar
 * medido: é a data do conserto, com a folga do dia da mesclagem.
 */
export const LEGADO_SEM_CICLO_ATE = Date.parse("2026-12-11T03:00:00.000Z") / 1000;

/** Trailer da marca autorizada pela resposta de uma parada: as conferências da herança o releem. */
export const TRAILER_PERGUNTA_DA_PARADA = "Conducao-Pergunta-Parada";

/**
 * Confere que a pergunta citada pelo `autorizar-ciclo --pergunta` (ou pela
 * marca de origem de uma herança) prova o sim DESTE ciclo e DESTA fase
 * (D-VEGA19-41, D-VEGA19-44). O registro devolve, por
 * `perguntas.perguntaDoAutorizar(id, pedido)`, `{ origem, motivo,
 * sem_registro, abertura, escolhas }` — `pedido` (`{ ciclo, fase, sim }`) só
 * o dublê do projeto de teste usa; o registro real o ignora e a conferência é
 * toda daqui:
 *   — registro fora ⇒ `registro-fora`; origem não humana ⇒ `origem-sem-prova`;
 *   — sem abertura ⇒ `pergunta-sem-abertura`; abertura de outro ciclo ⇒
 *     `pergunta-de-outro-ciclo` (a abertura sem ciclo, só quando a parada liga pelo re-plano
 *     abaixo: o ciclo é o do commit que a cita); ponteiro diferente de `autorizar-ciclo:<fase>`
 *     ⇒ `pergunta-de-outra-fase` — salvo, com `aceitaParada`, o `conducao:<motivo>:<id>` da
 *     parada cuja resposta pediu o re-plano desta fase (trailer `Replano-Pergunta`), ou a pergunta
 *     registrada deste ciclo de ponteiro livre (nem `autorizar-ciclo:` nem `conducao:`), aberta fora de task;
 *     mais de um item ⇒ `pergunta-fora-da-convencao` — salvo a pergunta da parada que pediu o
 *     re-plano (`daParada`), com qualquer número de itens, cuja resposta escolhe uma opção em cada
 *     item (`exigirRespostaDeCadaItem`; senão `resposta-nao-autoriza`); o `--sim` é o texto de uma
 *     das opções escolhidas;
 *   — nenhuma opção (ou mais de uma) com o texto do `sim` ⇒ `sim-diferente-da-pergunta`
 *     (os dois lados no mesmo aparo, `trim()`: o `--sim` cru e a opção, como o `simDoCorpo` da
 *     marca relida; D-VEGA19-48);
 *   — a resposta não escolhe só essa letra ("não", outra letra) ⇒ `resposta-nao-autoriza`;
 *     resposta literal "sim" sem `escolhas` também: ela vira a escolha `sim`, não a letra da
 *     opção, e "sim" casaria qualquer sim do operador na sessão (D-VEGA19-44, D-VEGA19-48) — a
 *     resposta do autorizar escolhe a letra (`D1a`, `a`);
 *   — outra marca `autorizada` não herdada já cita a pergunta ⇒ `pergunta-reusada`
 *     (`marca`: a própria marca de origem, na herança, não conta).
 */
export function exigirPerguntaDoAutorizar({ repo, perguntas, pergunta_id, ciclo, fase, sim, marca = null, aceitaParada = false, paradaAbertaDesde = null, aoAceitarParada = null, rodar = rodarGit }) {
  if (!perguntas || typeof perguntas.perguntaDoAutorizar !== "function")
    throw new ErroPlano("registro-nao-declarado", `o registro de perguntas não lê a pergunta do autorizar (perguntaDoAutorizar): ${pergunta_id} não se confere, nada gravado (fail-closed)`);
  let r;
  try {
    r = perguntas.perguntaDoAutorizar(pergunta_id, Object.freeze({ ciclo, fase, sim }));
  } catch (e) {
    throw new ErroPlano("origem-sem-prova", `a pergunta ${pergunta_id} não se lê (${String(e?.message ?? e).split("\n")[0]}): nada gravado`);
  }
  const origem = origemHumanaOuRecusa(r, pergunta_id);
  const ab = r?.abertura ?? null;
  if (!ab || ab.pergunta_id !== pergunta_id) throw new ErroPlano("pergunta-sem-abertura", `a pergunta ${pergunta_id} não tem abertura no registro: o sim não se confere`);
  // A pergunta de uma parada da condução (`conducao:<motivo>:<id>`) cuja resposta pediu o re-plano
  // desta fase vale como o sim dela, quando quem chama provou a ligação pelo trailer
  // `Replano-Pergunta` (`aceitaParada`; hotfix conducao-corta-paradas-de-regra). O resto da conferência é o mesmo.
  // A parada é desta fase: aberta depois da autorização que o re-plano mudou (`paradaAbertaDesde`, epoch s).
  // Sem carimbo na abertura, ou sem a hora, não liga: recusa (a releitura da herança não passa a hora:
  // a ligação foi conferida ao gravar a marca).
  const abertaEm = Date.parse(ab.carimbo ?? "") / 1000;
  const nestaFase = paradaAbertaDesde === null ? marca !== null : Number.isFinite(abertaEm) && abertaEm >= paradaAbertaDesde;
  // A pergunta registrada deste ciclo aberta fora de task (ponteiro livre: nem `autorizar-ciclo:` nem
  // `conducao:`) também liga, pelas mesmas conferências (T38 do VEGA-20, AC-VEGA20-17).
  const ponteiroLivre = ab.ponteiro == null || (typeof ab.ponteiro === "string" && !ab.ponteiro.startsWith(PONTEIRO_DO_AUTORIZAR) && !ab.ponteiro.startsWith("conducao:"));
  const daParadaDaConducao = typeof ab.ponteiro === "string" && ab.ponteiro.startsWith("conducao:") && PARADAS_QUE_REPLANEJAM.includes(ab.ponteiro.split(":")[1] ?? "");
  const daParada = aceitaParada === true && nestaFase && (daParadaDaConducao || ponteiroLivre);
  // A abertura gravada sem ciclo (registro antigo, antes do `abrir` resolver o ciclo pela chave:
  // D60 do ATRM-60, 10/12/2026) liga quando o re-plano DESTE ciclo a cita em `Replano-Pergunta`: o
  // ciclo se lê pelo commit do re-plano (`daParada`), não pela abertura. Só a aberta antes do conserto
  // (`LEGADO_SEM_CICLO_ATE`): depois dele, pergunta sem ciclo é de fora de ciclo (hotfix, docs, sessão
  // avulsa) e não vira o sim de fase nenhuma. Ciclo gravado diferente recusa sempre.
  const cicloPeloReplano = (ab.ciclo ?? null) === null && daParada && Number.isFinite(abertaEm) && abertaEm < LEGADO_SEM_CICLO_ATE;
  if (ab.ciclo !== ciclo && !cicloPeloReplano) throw new ErroPlano("pergunta-de-outro-ciclo", `a pergunta ${pergunta_id} é do ciclo ${JSON.stringify(ab.ciclo ?? null)}, não de ${ciclo}: não autoriza este ciclo`);
  if (ab.ponteiro !== `${PONTEIRO_DO_AUTORIZAR}${fase}` && !daParada)
    throw new ErroPlano("pergunta-de-outra-fase", `a pergunta ${pergunta_id} aponta ${JSON.stringify(ab.ponteiro ?? null)}, não ${PONTEIRO_DO_AUTORIZAR}${fase}: não autoriza esta fase`);
  const itens = Array.isArray(ab.itens) ? ab.itens : [];
  const escolhas = Array.isArray(r.escolhas) ? r.escolhas : [];
  // Vários itens só na resposta da parada que pediu o re-plano (`daParada`, ligada pelo trailer
  // `Replano-Pergunta`; ATRM-60 F4, D63-D64 → D65 de novo, 10/12/2026): o re-plano aplica as escolhas
  // dessa resposta, e a pergunta de um item repetiria o sim dado. A D-VEGA19-44 (um item) quer o sim
  // inequívoco; a resposta que dá uma letra a cada item também é. A pergunta `autorizar-ciclo:<fase>`
  // segue com um item só.
  if (itens.length > 1 && daParada) exigirRespostaDeCadaItem({ pergunta_id, itens, escolhas });
  else if (itens.length !== 1) throw new ErroPlano("pergunta-fora-da-convencao", `a pergunta ${pergunta_id} tem ${itens.length} itens: a do autorizar tem um só (D-VEGA19-44)`);
  const aparado = String(sim ?? "").trim();
  const candidatas = itens.flatMap((it) => (it?.opcoes ?? []).map((o) => ({ o, numero: it?.numero ?? null })));
  const autorizam = candidatas.filter(({ o }) => typeof o?.texto === "string" && o.texto.trim() === aparado);
  if (autorizam.length !== 1)
    throw new ErroPlano("sim-diferente-da-pergunta", `nenhuma opção da pergunta ${pergunta_id} tem, byte a byte, o texto do --sim${autorizam.length > 1 ? " (mais de uma tem)" : ""}: o sim gravado é o texto da opção que autoriza`);
  // A opção que autoriza é uma letra (D-VEGA19-44): `sim` casaria qualquer "sim" do operador na sessão.
  const letra = /^[a-z]$/i.test(String(autorizam[0].o.letra ?? "")) ? String(autorizam[0].o.letra).toLowerCase() : "";
  const numero = autorizam[0].numero;
  // Um item: a resposta é essa letra só. Vários: a letra do `--sim` é a escolhida no item dela (cada
  // item já conferido acima).
  const escolheu =
    itens.length === 1
      ? escolhas.length === 1 &&
        String(escolhas[0]?.letra ?? "").toLowerCase() === letra &&
        (escolhas[0].numero == null || numero == null || Number(escolhas[0].numero) === Number(numero))
      : escolhas.some((e) => Number(e?.numero) === Number(numero) && String(e?.letra ?? "").toLowerCase() === letra);
  if (!letra || !escolheu)
    throw new ErroPlano("resposta-nao-autoriza", `a resposta de ${pergunta_id} não escolhe a opção que autoriza (${letra || "?"}): ${JSON.stringify(escolhas.map((e) => `${e?.numero ?? ""}${e?.letra ?? ""}`))}`);
  // Na pergunta que autoriza o ciclo (`autorizar-ciclo:<fase>`), só a opção recomendada autoriza,
  // salvo a da adoção, que nasce sem recomendada (`ehAdocaoSemRecomendada`); na
  // resposta de uma parada (`daParada`) a escolhida segue valendo. A marca já gravada (`marca`) é
  // releitura do sim dado antes, e não se rejulga (VEGA-38 T74).
  if (marca === null && ab.ponteiro === `${PONTEIRO_DO_AUTORIZAR}${fase}`) {
    const recomendada = String(itens[0]?.recomendada ?? ab.recomendada ?? "").toLowerCase();
    if (recomendada !== letra && !ehAdocaoSemRecomendada(aparado, recomendada))
      throw new ErroPlano("resposta-nao-autoriza", `a resposta de ${pergunta_id} escolhe ${letra}, que não é a opção recomendada (${recomendada || "nenhuma"}): só a recomendada autoriza o ciclo`);
  }
  // Modo novo (VEGA-38 T59): cada fase grava na linha dela, então o reuso se conta no HEAD e em todas.
  const tips = isNewMode(repo, ciclo, { rodar }) ? [...linhasDoCiclo(repo, ciclo, { rodar }).values()] : [];
  const usos = marcasQueCitamAPergunta(repo, pergunta_id, { rodar, tips }).filter((sha) => !marca || !sha.startsWith(marca));
  if (usos.length > 0)
    throw new ErroPlano("pergunta-reusada", `a pergunta ${pergunta_id} já autorizou ${usos[0].slice(0, 8)}: uma pergunta autoriza uma marca só`);
  // O sim veio da pergunta de uma parada: quem grava a marca é avisado (`Conducao-Pergunta-Parada`).
  if (daParada && ab.ponteiro !== `${PONTEIRO_DO_AUTORIZAR}${fase}` && typeof aoAceitarParada === "function") aoAceitarParada();
  return origem;
}

/**
 * A resposta de uma pergunta de vários itens vale como o sim da fase só quando escolhe, em cada
 * item, uma letra que é opção dele — uma escolha por item, todas com o número do item, nenhum item
 * sem resposta. Senão ⇒ `resposta-nao-autoriza` (o mesmo código da letra errada: a resposta não
 * autoriza). O comentário ao lado das letras ("63a 64a — nao precisava ter me pedido") não muda as
 * escolhas e passa, como no item único; o texto livre no lugar da letra (alternativa livre,
 * `N-texto`) deixa o item sem escolha e recusa. As escolhas são as de UMA resposta registrada:
 * item respondido em outra mensagem não entra nela e conta como sem resposta. Abertura com item sem
 * número, repetido ou sem letra ⇒ `pergunta-fora-da-convencao`.
 */
function exigirRespostaDeCadaItem({ pergunta_id, itens, escolhas }) {
  const letrasPorItem = new Map();
  for (const it of itens) {
    const n = Number(it?.numero);
    const letras = new Set((it?.opcoes ?? []).map((o) => String(o?.letra ?? "").toLowerCase()).filter((l) => /^[a-z]$/.test(l)));
    if (typeof it?.numero !== "number" || !Number.isInteger(n) || n <= 0 || letrasPorItem.has(n) || letras.size === 0)
      throw new ErroPlano("pergunta-fora-da-convencao", `a pergunta ${pergunta_id} tem item sem número, repetido ou sem letra: a resposta de cada item não se confere`);
    letrasPorItem.set(n, letras);
  }
  const lidas = escolhas.map((e) => `${e?.numero ?? ""}${e?.letra ?? ""}`);
  const nao = (porque) => new ErroPlano("resposta-nao-autoriza", `a resposta de ${pergunta_id} não autoriza a fase (${porque}): ${JSON.stringify(lidas)}`);
  const vistos = new Set();
  for (const e of escolhas) {
    const n = e?.numero == null ? NaN : Number(e.numero);
    const letra = String(e?.letra ?? "").toLowerCase();
    if (!letrasPorItem.has(n)) throw nao(`escolha sem item ${e?.numero ?? "?"} da pergunta`);
    if (vistos.has(n)) throw nao(`duas escolhas no item ${n}`);
    if (!letrasPorItem.get(n).has(letra)) throw nao(`${letra || "?"} não é opção do item ${n}`);
    vistos.add(n);
  }
  const semResposta = [...letrasPorItem.keys()].filter((n) => !vistos.has(n));
  if (semResposta.length) throw nao(`item sem resposta: ${semResposta.map((n) => `D${n}`).join(", ")}`);
}

/**
 * As conferências da pergunta citada por uma marca de origem (`sha`) — a do caso herdado e a do
 * `pergunta-repetida` —, as mesmas do `autorizar-ciclo` (D-VEGA19-48): sobe da marca até a
 * `autorizada` não herdada em que o operador deu o sim (pela `Conducao-Herdada` da autorizada, ou
 * pela `Conducao-Origem-Sim` de um consentimento herdado) e confere, por
 * `exigirPerguntaDoAutorizar`, o ciclo, a fase e o sim DELA, com a própria marca do sim fora da
 * contagem de reuso. A cadeia que não chega a uma `autorizada` que cite a pergunta ⇒
 * `pergunta-ilegivel`. Devolve a origem humana.
 */
export function exigirPerguntaCitadaDaMarca({ repo, perguntas, pergunta_id, ciclo, sha, rodar = rodarGit }) {
  let raiz = sha;
  for (let i = 0; ; i++) {
    if (i >= 64) throw new ErroPlano("pergunta-ilegivel", `a cadeia de ${String(sha).slice(0, 8)} não chega à marca do sim`);
    if (!/^[0-9a-f]{40}$/.test(raiz ?? "")) throw new ErroPlano("pergunta-ilegivel", `a cadeia de ${String(sha).slice(0, 8)} passa por ${JSON.stringify(raiz ?? null)}, fora da forma de sha`);
    const subject = rodar(repo, ["log", "-1", "--format=%s", raiz]).trim();
    const tr = lerTrailers(rodar(repo, ["log", "-1", "--format=%b", raiz]));
    if (/^Conducao: F\d{1,2} autorizada$/.test(subject)) {
      if (!tr["Conducao-Herdada"]) break;
      raiz = tr["Conducao-Herdada"];
    } else if (SUBJECT_RE.test(subject) && tr[TRAILER.citada]) raiz = tr[TRAILER.origem];
    else throw new ErroPlano("pergunta-ilegivel", `${raiz.slice(0, 8)} não é marca autorizada nem consentimento herdado: ${JSON.stringify(subject)}`);
  }
  const fase = /^Conducao: (F\d{1,2}) autorizada$/.exec(rodar(repo, ["log", "-1", "--format=%s", raiz]).trim())[1];
  const tr = lerTrailers(rodar(repo, ["log", "-1", "--format=%b", raiz]));
  if (tr[TRAILER.pergunta] !== pergunta_id)
    throw new ErroPlano("pergunta-ilegivel", `${String(sha).slice(0, 8)} cita ${pergunta_id}, a marca do sim ${raiz.slice(0, 8)} não`);
  const sim = simDoCorpo(rodar(repo, ["log", "-1", "--format=%b", raiz]));
  // A marca autorizada pela resposta de uma parada (a citação foi conferida ao gravá-la) relê igual.
  const aceitaParada = tr[TRAILER_PERGUNTA_DA_PARADA] === "sim";
  return exigirPerguntaDoAutorizar({ repo, perguntas, pergunta_id, ciclo, fase, sim, marca: raiz, aceitaParada, rodar });
}

/**
 * A pergunta da adoção nasce sem recomendada (`camposDaAdocao`: só o operador sabe se a task com commit
 * terminou), e a opção que adota tem texto fixo (`textoDoSimDaAdocao`): só com as duas coisas a falta de
 * recomendação não recusa. `sim` já aparado; `recomendada` é a da abertura.
 */
export function ehAdocaoSemRecomendada(sim, recomendada) {
  return !recomendada && /^adotar T\d+–T\d+ como feitas à mão e retomar o laço na T\d+$/.test(sim);
}

/**
 * O texto do sim vem da marca, que a sessão escreve: ser igual a uma opção da pergunta não basta, porque a
 * opção escolhida pode ser o "não". Como prova para publicar, a opção é a que a ABERTURA recomendou, e nunca
 * uma recusa (a mesma regra do que apaga, `publicacao-nomes.mjs`). Falta de recomendação recusa, salvo na
 * pergunta da adoção, que nasce sem recomendada e cuja opção que adota tem texto fixo (`textoDoSimDaAdocao`).
 */
export function exigirSimRecomendado({ perguntas, pergunta_id, ciclo, fase, sim }) {
  const aparado = String(sim ?? "").trim();
  const itens = perguntas.perguntaDoAutorizar(pergunta_id, Object.freeze({ ciclo, fase, sim }))?.abertura?.itens ?? [];
  const autoriza = itens.some((it) => (it?.opcoes ?? []).some((o) => String(o?.texto ?? "").trim() === aparado && (o.letra === it.recomendada || ehAdocaoSemRecomendada(aparado, it.recomendada))));
  if (!autoriza || /^(n[ãa]o|adiar|parar|cancelar)(?![\p{L}])/iu.test(aparado))
    throw new ErroPlano("resposta-nao-autoriza", `a opção escolhida em ${pergunta_id} não é a recomendada, ou é uma recusa: não prova o sim`);
}

/**
 * As marcas `Conducao: F<n> autorizada` do HEAD que citam `pergunta_id` pelo
 * trailer `Conducao-Pergunta` e não são herdadas (sem `Conducao-Herdada` na
 * forma de SHA inteiro: a herança leva a pergunta da origem, não a usa de
 * novo; trailer torto conta como uso).
 */
export function marcasQueCitamAPergunta(repo, pergunta_id, { rodar = rodarGit, tips = [] } = {}) {
  const bruto = rodar(repo, ["log", "-F", `--grep=${pergunta_id}`, `--format=%H${SEP_CAMPO}%s${SEP_CAMPO}%b${SEP_REG}`, "HEAD", ...tips]);
  const out = [];
  for (const reg of bruto.split(SEP_REG)) {
    const [sha, subject, corpo = ""] = reg.replace(/^\n/, "").split(SEP_CAMPO);
    if (!sha || !/^Conducao: F\d{1,2} autorizada$/.test(String(subject).trim())) continue;
    const tr = lerTrailers(corpo);
    if (tr[TRAILER.pergunta] === pergunta_id && !/^[0-9a-f]{40}$/.test(tr["Conducao-Herdada"] ?? "")) out.push(sha.trim());
  }
  return out;
}

/**
 * As pontas das linhas de fase do ciclo no origin, com os objetos trazidos: `Map fase → sha`. Sem
 * conseguir ler, recusa: o que não se lê nunca vale como linha sem uso.
 */
export function linhasDoCiclo(repo, ciclo, { rodar = rodarGit } = {}) {
  const prefix = `refs/conducao-busca/${ciclo}/sim-${process.pid}/`;
  const f = tentarGit(repo, ["fetch", "--no-tags", "--quiet", "origin", `+refs/conducao-linha/${ciclo}/*:${prefix}*`], { rede: true });
  if (f.status !== 0) throw new ErroPlano("linha-ilegivel", `não li as linhas de ${ciclo} no origin: ${String(f.erro).split("\n")[0]}`);
  const out = new Map();
  for (const line of rodar(repo, ["for-each-ref", "--format=%(refname) %(objectname)", prefix]).split("\n").filter(Boolean)) {
    const [name, sha] = line.split(" ");
    out.set(name.slice(prefix.length), sha);
    tentarGit(repo, ["update-ref", "-d", name]);
  }
  return out;
}

const SEP_CAMPO = "\x1f";
const SEP_REG = "\x1e";

/** O corpo sem o parágrafo final de trailers (o sim literal). */
export function simDoCorpo(corpo) {
  const paragrafos = corpo.replace(/\s+$/, "").split(/\n\s*\n/);
  if (paragrafos.length > 1 && paragrafos.at(-1).split("\n").every((l) => /^[A-Za-z0-9-]+:\s/.test(l.trim()))) paragrafos.pop();
  return paragrafos.join("\n\n").trim();
}

/**
 * Os casos de uma saída de `git log --format=%H%x1f%s%x1f%b%x1e`, na ordem da
 * saída. Só vale a marca cujo trailer `Conducao-Consentimento` repete o caso do
 * subject e cujos campos conferem (`casoResolvido`); o resto é ignorado.
 */
export function consentimentosDoLog(bruto) {
  const out = [];
  for (const reg of bruto.split(SEP_REG)) {
    const [sha, subject, corpo = ""] = reg.replace(/^\n/, "").split(SEP_CAMPO);
    if (!sha || !subject) continue;
    const m = SUBJECT_RE.exec(subject);
    if (!m) continue;
    const tr = lerTrailers(corpo);
    if (tr[TRAILER.caso] !== m[2]) continue;
    try {
      const r = casoResolvido({
        ciclo: tr[TRAILER.ciclo],
        fase: m[1],
        caso: m[2],
        quem: tr[TRAILER.quem],
        quando: tr[TRAILER.quando],
        sim: simDoCorpo(corpo),
        task: tr[TRAILER.task] ?? null,
        tipo: tr[TRAILER.tipo] ?? null,
        motivo: tr[TRAILER.motivo] ?? null,
        origem: tr[TRAILER.origem] ?? null,
        caminhos: tr[TRAILER.caminhos] ? tr[TRAILER.caminhos].split(",") : [],
        tentativa: tr[TRAILER.tentativa] ?? null,
        pergunta: tr[TRAILER.pergunta] ?? null,
        citada: tr[TRAILER.citada] ?? null,
      });
      out.push({ sha: sha.trim(), ...r });
    } catch {
      // marca malformada não vale como consentimento
    }
  }
  return out;
}

/** Os casos registrados no histórico de `ref`, em ordem cronológica, do ciclo `ciclo` (todos, sem ele). */
export function lerConsentimentos(repo, { ref = "HEAD", ciclo = null, rodar = rodarGit } = {}) {
  const bruto = rodar(repo, ["log", "--reverse", "--topo-order", "--extended-regexp", "--grep=^Conducao: F[0-9]{1,2} consentimento ", "--format=%H%x1f%s%x1f%b%x1e", ref]);
  const alheios = shasAlheios(repo, ref, (a) => rodar(repo, a));
  const todos = consentimentosDoLog(bruto).filter((c) => !alheios.has(c.sha));
  return ciclo ? todos.filter((c) => c.ciclo === ciclo) : todos;
}

// ── os casos, puros ─────────────────────────────────────────────────────────

/**
 * A pergunta do mesmo tipo e mesmo motivo já respondida na fase: o registro
 * `resposta-do-operador` (ou um `pergunta-repetida` que já o reaproveitou)
 * que a cobre, ou null. Motivo de integridade, tipo de publicação e pergunta
 * de tipo novo (nenhuma resposta na fase) ⇒ null: sobe ao operador; o mesmo
 * para `canonico-do-ciclo` e `caminho-clinico-fora-dos-outputs`
 * (`MOTIVOS_QUE_NUNCA_REPETEM`, D-VEGA37-40).
 * Caminho da pergunta que segue perguntando (`NUNCA_REPETEM_POR_CAMINHO`) ⇒
 * null, mesmo com resposta anterior do mesmo tipo e motivo (D-VEGA37-37).
 * Sem `caminhos` (ausente ou não-lista) ⇒ null: sem a lista não há como
 * conferir o caminho, e a pergunta sobe em vez de repetir (D-VEGA37-38).
 * Caminho que casa as instruções de sessão que o adaptador declara
 * (`instrucoes`, `sessao.instrucoes`) ⇒ null: sempre pergunta (D-VEGA37-45).
 */
export function seguePorRepeticao({ consentimentos = [], ciclo, fase, tipo, motivo, caminhos, instrucoes = null }) {
  instrucoes = instrucoesOuTodas(instrucoes);
  if (!tipo || !motivo) return null;
  if (!Array.isArray(caminhos)) return null;
  if (MOTIVOS_DE_INTEGRIDADE.includes(motivo) || MOTIVOS_QUE_NUNCA_REPETEM.includes(motivo)) return null;
  if (caminhos.some((x) => casaProtegido(x, NUNCA_REPETEM_POR_CAMINHO))) return null;
  if (caminhos.some((x) => casaProtegido(x, instrucoes))) return null;
  if (TIPOS_QUE_NUNCA_REPETEM.includes(tipo) || /publica/.test(motivo)) return null;
  return (
    consentimentos.findLast(
      (c) => c.ciclo === ciclo && c.fase === fase && c.tipo === tipo && c.motivo === motivo && (c.caso === CASOS.respostaDoOperador || c.caso === CASOS.perguntaRepetida),
    ) ?? null
  );
}

// ── o sim aprendido (VEGA-39 T10, D-VEGA39-6, D-VEGA39-8) ───────────────────

/** Caminho que sai do repositório: absoluto, da casa do usuário ou acima da raiz. */
export function foraDoRepositorio(caminho) {
  if (typeof caminho !== "string") return true;
  const c = caminho.replace(/\\/g, "/");
  return c.startsWith("/") || c.startsWith("~") || /^[A-Za-z]:\//.test(c) || c === ".." || c.startsWith("../") || c.includes("/../");
}

/** As coordenadas da task (`{ <coordenada>: [coordenada, gênero, espécie?] }`, de `lerPlano`) na forma escrita do sim. */
function coordenadasEscritas(coordenadas) {
  if (!coordenadas || typeof coordenadas !== "object" || Array.isArray(coordenadas)) return null;
  const out = {};
  for (const c of ["estrago", "etapa", "quem_decide", "o_que_toca"]) {
    const v = coordenadas[c];
    if (Array.isArray(v) && v.length >= 2 && v[0] === c && v.slice(1).every((x) => typeof x === "string" && x)) out[c] = v.slice(1).join("/");
    else if (typeof v === "string" && v.trim()) out[c] = v.trim();
    else return null;
  }
  return out;
}

/** O motivo do `trazer` que o que define a parada levanta (D-VEGA20-26). */
export const MOTIVO_DEFINE_A_PARADA = "define-a-parada";
const listaDeGlobs = (l) => Array.isArray(l) && l.length > 0 && l.every((g) => typeof g === "string" && g.trim());

const generoDe = (v) => String(v ?? "").split("/")[0];
const PERGUNTA_DO_SIM = (motivo, extra = {}) => ({ resultado: "pergunta", motivo, sim: null, ...extra });

/**
 * A conferência da condução, na ordem negar, perguntar, permitir (D-VEGA39-6):
 *   0. `define-a-parada` com caminho que casa `definemAParada` (a lista de `definemAParadaDe`, que
 *      quem chama entrega) pergunta antes de tudo (D-VEGA39-38); lista ausente ou ilegível nesse
 *      motivo também pergunta (falha fechada);
 *   1. a pergunta repetida na fase (`seguePorRepeticao`, igualdade exata) segue;
 *   2. as listas que perguntam vencem qualquer sim e o sim nem é consultado: motivo de integridade
 *      ou que nunca repete (inclui `caminho-clinico-fora-dos-outputs`), caminho que segue
 *      perguntando (`NUNCA_REPETEM_POR_CAMINHO`) ou que casa as instruções de sessão do adaptador,
 *      caminhos ausentes, o que é do médico e o que toca tela (a tela segue subindo);
 *   3. o sim aprendido e a regra de nascença, pelo `conferirSim(caso)` injetado (o `conferir` do
 *      verbo `sim`, que já traz a nascença da D-VEGA39-8). `Publicação: sim`, tipo em
 *      `TIPOS_QUE_NUNCA_REPETEM`, motivo de publicação ou caminho fora do repositório forçam o
 *      estrago "não volta", seja qual for a coordenada declarada: aí só o sim pelo nome do caso
 *      (`nomeDoCaso`) segue, nunca o largo nem a nascença. O `publicacao-gate` segue perguntando
 *      onde pergunta hoje: esta conferência não o substitui.
 * Falha fechado: `conferirSim` ausente ou que lança, resposta fora da forma, ou coordenada ausente
 * ou inválida na task ⇒ `pergunta` com motivo `sim-indisponivel`; só `segue` explícito segue.
 * Devolve `{ resultado: "segue" | "pergunta", motivo, caso?, sim, origem? }`: `caso` é o nome do
 * consentimento (`pergunta-repetida` ou `sim-aprendido`), `sim` o resumo do sim que cobriu.
 */
export async function conferirPeloSim(args) {
  const p = antesDoSim(args);
  if (p.fim) return p.fim;
  let r;
  try {
    r = await args.conferirSim(p.caso);
  } catch (e) {
    return simQueLancou(e);
  }
  return depoisDoSim(r, p);
}

/**
 * A mesma conferência, síncrona, para o `trazer` (VEGA-39 T29, D-VEGA39-32): o `trazer` grava em
 * série, sem `await`, e o leitor do sim que o adaptador entrega (`simDoProjeto`) responde na hora.
 * Mesma ordem e mesmas exclusões de `conferirPeloSim` (as partes são as mesmas, sem cópia); leitor
 * que devolve promessa ⇒ `sim-indisponivel` (falha fechada: não há como esperar a resposta aqui).
 */
export function conferirPeloSimAgora(args) {
  const p = antesDoSim(args);
  if (p.fim) return p.fim;
  let r;
  try {
    r = args.conferirSim(p.caso);
  } catch (e) {
    return simQueLancou(e);
  }
  if (r && typeof r.then === "function") {
    // A promessa abandonada não pode virar rejeição sem dono.
    r.then(
      () => {},
      () => {},
    );
    return PERGUNTA_DO_SIM("sim-indisponivel", { detalhe: ["leitor do sim assíncrono no trazer"] });
  }
  return depoisDoSim(r, p);
}

/**
 * A parte da conferência antes de consultar o sim: a pergunta repetida e as listas que perguntam.
 * Devolve `{ fim }` (o resultado, sem consultar o sim) ou `{ caso, naoVolta }` (o caso a conferir).
 */
function antesDoSim({
  consentimentos = [],
  ciclo,
  fase,
  tipo = null,
  motivo = null,
  caminhos,
  instrucoes = null,
  coordenadas = null,
  publicacao = false,
  nomeDoCaso = null,
  tituloDaEspecie = null,
  conferirSim = null,
  definemAParada = null,
}) {
  instrucoes = instrucoesOuTodas(instrucoes);
  // D-VEGA39-38: o `define-a-parada` do que define a parada pergunta sempre, antes da pergunta
  // repetida e do sim (nem a nascença, nem o sim largo, nem o sim pelo nome o dispensam). A lista
  // vem de quem chama (`definemAParadaDe`); ausente ou ilegível ⇒ pergunta (falha fechada).
  if (motivo === MOTIVO_DEFINE_A_PARADA) {
    if (!listaDeGlobs(definemAParada)) return { fim: PERGUNTA_DO_SIM("define-a-parada-sem-lista") };
    if (!Array.isArray(caminhos) || caminhos.some((x) => casaProtegido(x, definemAParada))) return { fim: PERGUNTA_DO_SIM("define-a-parada-de-publicacao") };
  }
  const repetida = seguePorRepeticao({ consentimentos, ciclo, fase, tipo, motivo, caminhos, instrucoes });
  if (repetida) return { fim: { resultado: "segue", motivo: "pergunta-repetida", caso: CASOS.perguntaRepetida, sim: null, origem: repetida } };
  if (!Array.isArray(caminhos)) return { fim: PERGUNTA_DO_SIM("sem-caminhos") };
  if (motivo && (MOTIVOS_DE_INTEGRIDADE.includes(motivo) || MOTIVOS_QUE_NUNCA_REPETEM.includes(motivo))) return { fim: PERGUNTA_DO_SIM("motivo-que-segue-perguntando") };
  if (caminhos.some((x) => casaProtegido(x, NUNCA_REPETEM_POR_CAMINHO))) return { fim: PERGUNTA_DO_SIM("caminho-que-segue-perguntando") };
  if (caminhos.some((x) => casaProtegido(x, instrucoes))) return { fim: PERGUNTA_DO_SIM("instrucao-de-sessao") };
  const escritas = coordenadasEscritas(coordenadas);
  if (!escritas) return { fim: PERGUNTA_DO_SIM("sim-indisponivel", { detalhe: ["coordenadas ausentes ou fora da forma na task"] }) };
  if (generoDe(escritas.quem_decide) === "medico" || generoDe(escritas.estrago) === "do_medico") return { fim: PERGUNTA_DO_SIM("do-medico") };
  if (generoDe(escritas.o_que_toca) === "tela") return { fim: PERGUNTA_DO_SIM("toca-tela") };
  const naoVolta =
    publicacao === true || (tipo !== null && TIPOS_QUE_NUNCA_REPETEM.includes(tipo)) || (motivo !== null && /publica/.test(motivo)) || caminhos.some(foraDoRepositorio);
  // VEGA-42 T4: o nome da espécie só vai ao caso quando ele volta; o que não volta só segue pelo nome que o chamador deu.
  const nomeDaEspecie = !naoVolta && tipo && motivo && tituloDaEspecie ? nomeDaRepeticao({ tipo, motivo, titulo: tituloDaEspecie }) : null;
  const caso = { ...escritas, nome_do_caso: texto(nomeDoCaso) ?? nomeDaEspecie };
  if (naoVolta && generoDe(caso.estrago) !== "nao_volta") caso.estrago = "nao_volta";
  if (typeof conferirSim !== "function") return { fim: PERGUNTA_DO_SIM("sim-indisponivel", { detalhe: ["sem leitor do sim"] }) };
  return { caso, naoVolta };
}

// ── o sim que nasce da repetição (VEGA-42 T4, D-VEGA42-1, D-VEGA42-10) ──────

/**
 * Quantas respostas seguidas da recomendada, na mesma espécie, abrem a pergunta de confirmação do alcance.
 * Origem: `medir-paradas.mjs --por-especie` e análise de repetição de 19/12/2026 (T2 do VEGA-42): depois de
 * 2 seguidas a seguinte seguiu em 102 de 102 (depois de 1, em 114 de 115). Linha de base: `notes/linha-de-base-T2.md`.
 * Muda quando: a medida de F1 achar uma espécie com 2 seguidas e a terceira divergindo.
 */
export const LIMIAR_DA_REPETICAO = 2;

/** O nome do caso do sim da repetição: o mesmo prefixo que o verbo `sim` lista como origem `repeticao`. */
export const PREFIXO_DO_NOME_DA_REPETICAO = "repeticao:";

/** As origens de resposta que provam autoria do operador (a mesma lista do verbo `sim`; `repasse-hub` e `agente` ficam fora). */
export const ORIGENS_QUE_CONTAM_NA_REPETICAO = Object.freeze(["digitado", "digitado-no-hub-conferido"]);

/** O hash da espécie (tipo, motivo e título normalizado): o id opaco que vai ao nome do caso; o título nunca sai. */
export function especieDaPergunta({ tipo, motivo, titulo }) {
  const t = texto(tipo);
  const m = texto(motivo);
  const n = tituloNormalizado(titulo);
  if (!t || !m || !n) return null;
  return createHash("sha256").update(`${t}|${m}|${n}`).digest("hex").slice(0, 12);
}

/** `repeticao:<hash>` ou null (espécie sem tipo, motivo ou título). */
export function nomeDaRepeticao(args) {
  const h = especieDaPergunta(args);
  return h ? `${PREFIXO_DO_NOME_DA_REPETICAO}${h}` : null;
}

const motivosDe = (motivo) => (Array.isArray(motivo) ? motivo : String(motivo ?? "").split(".")).map((m) => String(m).trim()).filter(Boolean);

/**
 * As respostas que contam para o limiar: da mesma espécie, de item único, que seguiram a recomendada, sem marca
 * de dado de paciente e com origem que prova (`origem_efetiva` em `ORIGENS_QUE_CONTAM_NA_REPETICAO`).
 * `respostas`: `{ ciclo, fase, tipo, motivo, titulo, item_unico, seguiu_recomendada, has_patient_data, origem_efetiva }`.
 * Devolve `{ no_ciclo, na_fase }`.
 */
export function seguidasDaEspecie({ respostas = [], ciclo, fase, tipo, motivo, titulo }) {
  const alvo = especieDaPergunta({ tipo, motivo, titulo });
  if (!alvo) return { no_ciclo: 0, na_fase: 0 };
  const contam = respostas.filter(
    (r) =>
      r &&
      r.ciclo === ciclo &&
      r.item_unico === true &&
      r.seguiu_recomendada === true &&
      r.has_patient_data === false &&
      ORIGENS_QUE_CONTAM_NA_REPETICAO.includes(r.origem_efetiva) &&
      especieDaPergunta({ tipo: r.tipo, motivo: r.motivo, titulo: r.titulo }) === alvo,
  );
  return { no_ciclo: contam.length, na_fase: contam.filter((r) => r.fase === fase).length };
}

/**
 * Depois das regras de hoje e antes de perguntar: a espécie bateu o limiar? Nunca para tipo de
 * `TIPOS_QUE_NUNCA_REPETEM`, motivo (ou sub-motivo) de integridade ou de `MOTIVOS_QUE_NUNCA_REPETEM`, motivo de
 * publicação, nem caminho que segue perguntando (D-VEGA42-8). Devolve `{ abrir, motivo, nome_do_caso?, seguidas }`.
 */
export function decidirRepeticao({ respostas = [], ciclo, fase, tipo, motivo, titulo, caminhos, instrucoes = null, limiar = LIMIAR_DA_REPETICAO }) {
  const nao = (m) => ({ abrir: false, motivo: m, seguidas: { no_ciclo: 0, na_fase: 0 } });
  const motivos = motivosDe(motivo);
  if (!tipo || motivos.length === 0 || !Array.isArray(caminhos)) return nao("sem-especie");
  if (TIPOS_QUE_NUNCA_REPETEM.includes(tipo)) return nao("tipo-que-nunca-repete");
  if (motivos.some((m) => MOTIVOS_DE_INTEGRIDADE.includes(m) || MOTIVOS_QUE_NUNCA_REPETEM.includes(m) || /publica/.test(m))) return nao("motivo-que-nunca-repete");
  if (caminhos.some((x) => foraDoRepositorio(x) || casaProtegido(x, NUNCA_REPETEM_POR_CAMINHO) || casaProtegido(x, instrucoesOuTodas(instrucoes)))) return nao("caminho-que-segue-perguntando");
  const seguidas = seguidasDaEspecie({ respostas, ciclo, fase, tipo, motivo: motivos.join("."), titulo });
  if (seguidas.no_ciclo < limiar) return { abrir: false, motivo: "abaixo-do-limiar", seguidas };
  return { abrir: true, motivo: "limiar-batido", nome_do_caso: nomeDaRepeticao({ tipo, motivo: motivos.join("."), titulo }), seguidas };
}

/**
 * A pergunta de confirmação do alcance da espécie (opção única "confirmar…" como recomendada) e o sim que a
 * resposta anota. `ponteiroDaConfirmacao` é o do verbo `sim` (injetado: o corpo do plugin não importa a Sistoli).
 * Só tipo, motivo, hash e contagem vão ao texto: nunca o título da pergunta.
 */
export function pedidoDeConfirmacaoDaRepeticao({ decisao, tipo, motivo, coordenadas, ponteiroDaConfirmacao }) {
  if (!decisao?.abrir || !decisao.nome_do_caso) throw new ErroPlano("uso", "confirmação da repetição sem decisão que bata o limiar");
  if (typeof ponteiroDaConfirmacao !== "function") throw new ErroPlano("uso", "confirmação da repetição sem o ponteiro do verbo sim");
  const escritas = coordenadasEscritas(coordenadas);
  if (!escritas) throw new ErroPlano("uso", "confirmação da repetição sem as coordenadas da task");
  const hash = decisao.nome_do_caso.slice(PREFIXO_DO_NOME_DA_REPETICAO.length);
  const alcance = `a pergunta da espécie ${hash} (tipo ${tipo}, motivo ${motivo}) segue pela recomendada sem perguntar, depois de ${decisao.seguidas.no_ciclo} respostas seguidas dela`;
  const sim = { efeito: "permitir", ...escritas, alcance, nome_do_caso: decisao.nome_do_caso };
  const titulo = `Nao me pergunte mais: ${alcance}`;
  return {
    sim,
    ponteiro: ponteiroDaConfirmacao(sim),
    pergunta: {
      titulo,
      has_patient_data: false,
      itens: [{ numero: 1, titulo, coordenadas: escritas, opcoes: [{ letra: "a", texto: "confirmar este sim" }, { letra: "b", texto: "seguir perguntando" }], recomendada: "a" }],
    },
  };
}

/** Anota o sim da repetição depois da resposta do operador; `anotar` é o do verbo `sim`, com a pergunta como `pergunta_origem`. */
export async function anotarSimDaRepeticao({ pedido, pergunta_id, anotar, deps }) {
  if (typeof anotar !== "function") throw new ErroPlano("uso", "anotar o sim da repetição sem o verbo sim");
  return anotar({ ...pedido.sim, pergunta: pergunta_id }, deps);
}

/** O leitor do sim que lançou: só o código do erro, nunca a mensagem crua. */
function simQueLancou(e) {
  return PERGUNTA_DO_SIM("sim-indisponivel", { detalhe: [String(e?.code ?? e?.name ?? "erro-de-leitura").slice(0, 64)] });
}

/** A parte da conferência depois do sim: a forma da resposta, o sim nomeado e o que não volta. */
function depoisDoSim(r, { caso, naoVolta }) {
  if (!r || typeof r !== "object" || !["segue", "pergunta", "nega"].includes(r.resultado)) return PERGUNTA_DO_SIM("sim-indisponivel", { detalhe: ["resposta do sim fora da forma"] });
  if (r.resultado !== "segue") return PERGUNTA_DO_SIM(r.motivo ?? r.resultado, { sim: r.sim ?? null, ...(r.detalhe ? { detalhe: r.detalhe } : {}) });
  // Segue só com o sim que cobriu nomeado: sem ele não há o que citar no consentimento.
  if (!r.sim || typeof r.sim !== "object" || !texto(r.sim.id)) return PERGUNTA_DO_SIM("sim-indisponivel", { detalhe: ["segue sem o sim que cobriu"] });
  if (naoVolta && !(texto(r.sim.nome_do_caso) && r.sim.nome_do_caso === caso.nome_do_caso)) return PERGUNTA_DO_SIM("nao-volta-sem-sim-pelo-nome", { sim: r.sim });
  return { resultado: "segue", motivo: r.motivo ?? "sim-aprendido", caso: CASOS.simAprendido, sim: r.sim };
}

// ── o sim nas paradas sem fio (VEGA-42 T6, D-VEGA42-1, D-VEGA42-8) ──────────

/** O nome do caso do sim que o operador anota para a `task-sensivel` de uma task (`task-sensivel:T6`). */
export const PREFIXO_DO_NOME_DA_TASK_SENSIVEL = "task-sensivel:";

/**
 * A `task-sensivel` lê o sim que o OPERADOR anotou pelo nome da task (VEGA-42 T6; débito
 * `debito-vega-conferirpelosim-sem-chamador-de-producao`). O tipo `task-sensivel` está em
 * `TIPOS_QUE_NUNCA_REPETEM`, então a pergunta repetida e o sim da repetição nunca a cobrem: só segue o
 * sim cujo `nome_do_caso` é o da própria task (`depoisDoSim`, `nao-volta-sem-sim-pelo-nome`), e aqui
 * ainda se recusa o nome da repetição e a regra de nascença. Os vetos de `antesDoSim` (caminho clínico,
 * `NUNCA_REPETEM_POR_CAMINHO`, instruções de sessão, médico, tela) valem como em toda conferência.
 * Síncrona (o laço do `proximo` é síncrono). Devolve o resultado de `conferirPeloSimAgora`.
 */
export function conferirSimDaTaskSensivel({ task, caminhos, publicacao = false, coordenadas, consentimentos = [], ciclo, fase, instrucoes = null, conferirSim, definemAParada = null }) {
  const nome = `${PREFIXO_DO_NOME_DA_TASK_SENSIVEL}${task}`;
  // Publicação nunca entra no automático deste ciclo (D-VEGA42-8, AC-VEGA42-8), nem pelo sim do operador por nome.
  if (publicacao === true) return PERGUNTA_DO_SIM("publicacao-segue-perguntando");
  const r = conferirPeloSimAgora({
    consentimentos,
    ciclo,
    fase,
    tipo: "task-sensivel",
    motivo: "task-sensivel",
    caminhos,
    instrucoes,
    coordenadas,
    publicacao,
    nomeDoCaso: nome,
    conferirSim,
    definemAParada,
  });
  if (r.resultado !== "segue") return r;
  const s = r.sim ?? {};
  if (r.caso !== CASOS.simAprendido || s.id === "nascenca" || String(s.nome_do_caso ?? "").startsWith(PREFIXO_DO_NOME_DA_REPETICAO) || s.nome_do_caso !== nome)
    return PERGUNTA_DO_SIM("sim-que-nao-e-do-operador", { sim: s });
  return r;
}

/**
 * O escopo que a decisão da maestra declara, lido da chave tipada que o leitor entrega (`detalhe.chave_tipada`, forma
 * fixa: ciclo, fase, task; VEGA-42 T34, D-VEGA42-22 H2). O `item` real (`D84`) e as colunas de `harness.decisoes` não
 * dizem task nem fase: só a chave diz. Chave ausente ou de forma livre não declara escopo (`null` em cada eixo).
 */
export function escopoDaChave(d) {
  const c = d?.chave_tipada;
  const eixo = (v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);
  if (!c || typeof c !== "object" || c.forma !== "fixa") return { ciclo: null, fase: null, task: null };
  return { ciclo: eixo(c.ciclo), fase: eixo(c.fase), task: eixo(c.task) };
}

/**
 * O escopo da decisão da maestra contra a parada (VEGA-42 T27, achado alto 2 da revisão da F1; T34 troca a fonte pela
 * chave tipada): a linha cuja chave nomeia outro ciclo, outra task ou outra fase nunca responde. Linha sem chave de
 * escopo (decisão do ciclo, `D5`) segue casando só pelo título. Parada sem task (`task` nulo) não cede à linha de task.
 */
function escopoDaDecisaoCasa(d, { ciclo, task, fase }) {
  const item = typeof d.item === "string" ? d.item.trim() : "";
  // Item fora das formas conhecidas (task, fase, decisão `D5`) não prova escopo nenhum: não casa.
  if (item !== "" && !/^(?:T\d{1,3}|F\d+(?:\.\d+)?|D\d+)$/.test(item)) return false;
  const e = escopoDaChave(d);
  if (e.ciclo !== null && e.ciclo !== ciclo) return false;
  if (e.task !== null && e.task !== task) return false;
  if (e.fase !== null && !(e.fase === fase || (typeof fase === "string" && e.fase.startsWith(`${fase}.`)))) return false;
  return true;
}

/**
 * A decisão registrada pela maestra responde a pergunta igual da condução (VEGA-42 T6; ponto 11 da nota
 * da maestra do LABS-23). `decisoes` são linhas de `harness.decisoes` (`origem: "maestra"`). Só responde
 * a linha de formato fixo, `ruling-citada` e de confiança alta, do mesmo ciclo, com ruling verbatim, cujo
 * título normalizado é o da pergunta (`titulo`) e que escolheu uma letra ou `sim`. A leitura roda
 * DEPOIS de `antesDoSim`: quando ele devolve `{ fim }` (caminho clínico, link simbólico fora do
 * repositório, integridade, `define-a-parada`, médico, tela) a maestra nunca é lida, e o que não volta
 * (`naoVolta`: publicação, tipo que nunca repete, caminho fora do repositório) nunca é respondido por
 * ela. Devolve `{ resultado: "segue", motivo: "decisao-da-maestra", decisao }` ou `{ resultado: "pergunta", motivo }`.
 */
export function conferirDecisaoDaMaestra({ decisoes = [], titulo, task = null, ...args }) {
  const p = antesDoSim({ ...args, conferirSim: () => ({ resultado: "pergunta" }) });
  if (p.fim) return p.fim;
  if (p.naoVolta) return PERGUNTA_DO_SIM("nao-volta-sem-sim-pelo-nome");
  const alvo = tituloNormalizado(titulo);
  if (!alvo || !Array.isArray(decisoes)) return PERGUNTA_DO_SIM("sem-decisao-da-maestra");
  const achada = decisoes.findLast(
    (d) =>
      d?.origem === "maestra" &&
      d.maestra?.tipo === "ruling-citada" &&
      d.confianca === "alta" &&
      Array.isArray(d.maestra.rulings) &&
      d.maestra.rulings.length > 0 &&
      d.ciclo === args.ciclo &&
      typeof d.fonte === "string" &&
      d.fonte.trim() !== "" &&
      tituloNormalizado(d.titulo) === alvo &&
      escopoDaDecisaoCasa(d, { ciclo: args.ciclo, task, fase: args.fase }) &&
      (d.escolha != null || d.maestra.decisao === "sim"),
  );
  if (!achada) return PERGUNTA_DO_SIM("sem-decisao-da-maestra");
  return { resultado: "segue", motivo: "decisao-da-maestra", decisao: { fonte: achada.fonte ?? null, item: achada.item ?? null, escolha: achada.escolha ?? null } };
}

/**
 * O consentimento gravado do caso que seguiu pelo sim aprendido: cita o sim que o cobriu — `origem`
 * = o id dele (`nascenca` para a regra de nascença), `citada` = a pergunta de origem dele, e o texto
 * diz o alcance. Puro; `casoResolvido` confere a forma.
 */
export function registroDoSimAprendido({ ciclo, fase, task = null, tipo = null, motivo = null, caminhos = [], quem, quando, sim, tentativa = null }) {
  if (!sim || !texto(sim.id)) throw new ErroPlano("sim-ausente", "consentimento pelo sim aprendido sem o sim que o cobriu");
  // O alcance vai ao corpo do commit: achatado numa linha, para nao forjar trailer (`Chave: valor`) da marca.
  const alcance = (texto(sim.alcance) ?? "(sem alcance escrito)").replace(/\s+/g, " ");
  return casoResolvido({
    ciclo,
    fase,
    caso: CASOS.simAprendido,
    quem,
    quando,
    sim: `Seguiu pelo sim aprendido ${sim.id}: ${alcance}`,
    task,
    tipo,
    motivo,
    origem: sim.id,
    caminhos,
    tentativa,
    citada: PERGUNTA_ID_RE.test(sim.origem ?? "") ? sim.origem : null,
  });
}

/**
 * Task sensível nova adicionada na ordem do plano, dentro da fase autorizada:
 * nasceu no plano novo (não existia no congelado), é sensível só por caminho
 * clínico (publicação nunca entra), está na fase `faseId`, e as tasks que já
 * existiam na fase seguem na mesma ordem relativa. `de`/`para` são planos de
 * `lerPlano`; `mudanca` é uma entrada de `mudancasQuePerguntam`.
 */
export function sensivelAditivaNaOrdem({ de, para, faseId, mudanca }) {
  if (!mudanca || mudanca.de !== null || mudanca.para !== "sensivel") return false;
  const t = para?.porId?.get(mudanca.task);
  if (!t || de?.porId?.has(mudanca.task)) return false;
  if (t.fase !== faseId || (t.publicacao ?? []).length) return false;
  const faseDe = de?.fases?.find((f) => f.id === faseId);
  const fasePara = para?.fases?.find((f) => f.id === faseId);
  if (!faseDe || !fasePara || !fasePara.tasks.includes(mudanca.task)) return false;
  const antigasNaNova = fasePara.tasks.filter((id) => faseDe.tasks.includes(id));
  return JSON.stringify(antigasNaNova) === JSON.stringify(faseDe.tasks.filter((id) => fasePara.tasks.includes(id)));
}

function diretorio(c) {
  const i = c.lastIndexOf("/");
  return i < 0 ? "" : c.slice(0, i);
}

/**
 * Teste ou contrato do motor fora dos Outputs que acompanha código declarado
 * (D-VEGA37-27): `<dir>/__tests__/<x>.test.mjs` com algum Output de código
 * (não teste) em `<dir>/`; `contrato-atual.md` com algum Output de código no
 * mesmo diretório. O que segue perguntando (`SEGUEM_PERGUNTANDO`) nunca acompanha.
 */
export function acompanhaOCodigo(caminho, outputs) {
  if (outputs.includes(caminho) || casaProtegido(caminho, SEGUEM_PERGUNTANDO)) return false;
  if (!casaAlgum(caminho, TESTES_E_CONTRATOS_DO_MOTOR)) return false;
  const codigo = outputs.filter((o) => !casaAlgum(o, TESTES_E_CONTRATOS_DO_MOTOR) && !o.endsWith("/") && !casaProtegido(o, SEGUEM_PERGUNTANDO));
  const dir = diretorio(caminho);
  if (!/(^|\/)__tests__$/.test(dir)) {
    // `contrato-atual.md`: algum Output de código no mesmo diretório.
    return codigo.some((o) => diretorio(o) === dir);
  }
  // Teste: só o que leva o nome de um Output de código do diretório pai
  // (`<raiz>/__tests__/<nome>[-<sufixo>].test.mjs` para `<raiz>/<nome>.<ext>`);
  // teste qualquer no diretório não acompanha (débito `consentimento-acompanha-o-codigo-teste-irrestrito`).
  const raiz = dir === "__tests__" ? "" : dir.slice(0, -"/__tests__".length);
  const nome = caminho.slice(dir.length + 1).replace(/\.test\.mjs$/, "");
  return codigo.some((o) => {
    if (diretorio(o) !== raiz) return false;
    const base = o.slice(raiz.length ? raiz.length + 1 : 0).replace(/\.[^./]+$/, "");
    return nome === base || nome.startsWith(`${base}-`);
  });
}

/**
 * O que o `trazer` deixa de perguntar por consentimento, dado um motivo
 * (`alcance-dos-hooks` ou `superficie-de-instrucao`) e seus caminhos:
 *   — caminho que é ARQUIVO declarado em Outputs e não está em
 *     `SEGUEM_PERGUNTANDO_DECLARADO` ⇒ `instrucao-declarada-em-outputs`
 *     (D-VEGA37-22; `.vega/**` declarado entra, D-VEGA19-32);
 *   — teste ou contrato do motor que acompanha o código declarado ⇒
 *     `teste-que-acompanha-o-codigo` (D-VEGA37-27).
 * Caminho que casa as instruções de sessão que o adaptador declara
 * (`instrucoes`, `sessao.instrucoes`) nunca é consentido por declaração nem por repetição,
 * mesmo declarado (D-VEGA37-45) — só pelo carimbo que aprova a ponta (D1a, hotfix conducao-corta-paradas-de-regra). A regra lê o campo, nunca uma lista de nomes.
 * Com `carimbo` que cobre a ponta (`carimboCobreAPonta`), o que sobrou — fora
 * dos Outputs, ou declarado e em `SEGUEM_PERGUNTANDO_DECLARADO` — vira
 * `coberto-pelo-carimbo`, menos `NUNCA_PELO_CARIMBO` (D-VEGA19-58).
 * Devolve `{ restantes, consentidos: [{ caso, motivo, caminhos }] }`.
 */
export function consentidoNoTrazer({ motivo, caminhos, outputs, instrucoes = null, carimbo = null }) {
  instrucoes = instrucoesOuTodas(instrucoes);
  const declarados = [];
  const acompanham = [];
  const restantes = [];
  const sessao = [];
  for (const c of caminhos) {
    if (casaProtegido(c, instrucoes)) sessao.push(c);
    else if (outputs.includes(c) && !casaProtegido(c, SEGUEM_PERGUNTANDO_DECLARADO)) declarados.push(c);
    else if (acompanhaOCodigo(c, outputs)) acompanham.push(c);
    else restantes.push(c);
  }
  // D-VEGA19-58: o que sobrou, a revisão aprovada da tentativa cobre — menos o que muda a regra que ela seguiu.
  // D1a (hotfix conducao-corta-paradas-de-regra): as instruções de sessão do adaptador também.
  const cobre = carimboCobreAPonta(carimbo);
  const pelaRevisao = cobre ? [...sessao, ...restantes].filter((c) => !casaProtegido(c, NUNCA_PELO_CARIMBO)) : [];
  const consentidos = [];
  if (declarados.length) consentidos.push({ caso: CASOS.instrucaoDeclaradaEmOutputs, motivo, caminhos: declarados });
  if (acompanham.length) consentidos.push({ caso: CASOS.testeQueAcompanhaOCodigo, motivo, caminhos: acompanham });
  if (pelaRevisao.length) consentidos.push({ caso: CASOS.cobertoPeloCarimbo, motivo, caminhos: pelaRevisao, carimbo: carimbo.caminho ?? null });
  const ficam = new Set([...sessao, ...restantes].filter((c) => !pelaRevisao.includes(c)));
  return { restantes: caminhos.filter((c) => ficam.has(c)), consentidos };
}

// ── o que a revisão aprovada cobre no trazer (T46, D-VEGA19-58) ─────────────

/**
 * O que segue perguntando no `trazer` mesmo com carimbo `APPROVED` cobrindo a
 * ponta: registro de hook (`settings*.json`, `hooks.json`, o registro com nome
 * próprio do host e os despachantes de guard), os guards (`*-guard.*`,
 * `*-gate.*`, as libs que lhes dão modo) e todo arquivo de modo (`*-mode`) —
 * mudam a regra que a própria revisão seguiu. Em `state/` segue perguntando só
 * a configuração dos guards (D-VEGA19-61): os arquivos de modo (`*-mode`) e de
 * limiar (`*-threshold`), o registro de modos (`guard-mode-registry.json`), a
 * lista de liberação do git-guard (`git-guard-allow*`) e os esquemas que um
 * guard valida (`*-schema.json`); o resto de `state/` — `operators.json`, os
 * carimbos, os contratos — o carimbo cobre. Desde a D1a do hotfix
 * conducao-corta-paradas-de-regra (20/11/2026), também dependência e instalação
 * seguem parando, e as instruções de sessão do adaptador e o canonico do ciclo
 * passam a seguir pelo carimbo, com aviso; o caminho clínico fora dos Outputs
 * segue parando (outro motivo).
 */
export const NUNCA_PELO_CARIMBO = Object.freeze([
  // VEGA-39 T11: as peças do freio da D37c também não seguem pelo carimbo.
  ...FREIO_DA_D37C,
  // D1a do hotfix conducao-corta-paradas-de-regra (20/11/2026): dependência e instalação seguem
  // parando com carimbo — decidem o que roda na máquina (D-VEGA37-29, D-VEGA37-40) —, e o hook do git
  // e o passo do CI que cobra o carimbo: são registro de hook e guard, e mudam a regra da revisão.
  ...DEPENDENCIA_E_INSTALACAO,
  ".husky/**",
  ".*/scripts/review-carimbo-ci.mjs",
  "**/settings*.json",
  "**/hooks.json",
  ".*/hooks/*.json",
  ...DESPACHANTES_DE_GUARD,
  "**/*-guard.js",
  "**/*-guard.mjs",
  "**/*-guard.cjs",
  "**/*-gate.js",
  "**/*-gate.mjs",
  "**/*-gate.cjs",
  // Fechamento de F3: o guard com o papel no meio do nome (`gap3-sql-guard-dml-extension.js`,
  // `frontmatter-guard-memory.js`; casa também teste de guard, do lado seguro) e a lib que o
  // `publicacao-gate.js` usa para liberar a publicação — publicação segue perguntando (D-VEGA19-58).
  "**/*-guard-*.js",
  "**/*-guard-*.mjs",
  "**/*-guard-*.cjs",
  "**/hooks/lib/publicacao-liberacao-ciclo.mjs",
  "**/hooks/lib/read-mode-file.js",
  "**/hooks/lib/modo-do-guarda.js",
  ".*/state/**/*-threshold",
  ".*/state/guard-mode-registry.json",
  ".*/state/git-guard-allow*",
  ".*/state/**/*-schema.json",
  "**/*-mode",
]);

const REVIEWERS_LEVE_RE = /^\[?\s*gerado\b/i;
const APPROVED_RE = /^["']?\s*APPROVED\b/i;
const SHA_DO_CARIMBO_RE = /^[0-9a-f]{8,40}$/;

/**
 * Os campos do carimbo de revisão (`sha:` · `reviewers:` · `veredito:`), aparados;
 * campo ausente ⇒ "". Puro.
 */
export function camposDoCarimbo(texto) {
  const t = String(texto ?? "");
  const campo = (n) => new RegExp(`^${n}:[ \\t]*(.*)$`, "m").exec(t)?.[1]?.trim() ?? "";
  return { sha: campo("sha"), reviewers: campo("reviewers"), veredito: campo("veredito") };
}

/**
 * O carimbo da tentativa cobre a ponta trazida (D-VEGA19-58): `veredito:
 * APPROVED`, `reviewers:` de revisor real (não vazio, não `gerado`/leve) e
 * `sha:` que é o último commit não-prosa da faixa (`ultimo`) ou o `de` de um
 * carimbo órfão (`orfao`) cujo `para` é esse commit ou a ponta. `carimbo` =
 * `{ sha, reviewers, veredito, ultimo, ponta, orfao, publicacao }`; task com
 * publicação nunca é coberta. Falta qualquer peça ⇒ false. Puro.
 */
export function carimboCobreAPonta(carimbo) {
  if (!carimbo || carimbo.publicacao) return false;
  const sha = String(carimbo.sha ?? "").toLowerCase();
  const reviewers = String(carimbo.reviewers ?? "").trim();
  if (!SHA_DO_CARIMBO_RE.test(sha) || !APPROVED_RE.test(String(carimbo.veredito ?? "").trim())) return false;
  if (!reviewers || /^\[\s*\]$/.test(reviewers) || REVIEWERS_LEVE_RE.test(reviewers)) return false;
  const ultimo = String(carimbo.ultimo ?? "");
  if (/^[0-9a-f]{40}$/.test(ultimo) && ultimo.startsWith(sha)) return true;
  const o = carimbo.orfao;
  if (!o || !/^[0-9a-f]{40}$/.test(o.de ?? "") || !o.de.startsWith(sha)) return false;
  return Boolean(o.para) && (o.para === ultimo || o.para === carimbo.ponta);
}

// ── o conserto de migration do ciclo (hotfix de 10/12/2026, D56a do ATRM-60) ──

const PAR_DE_ACHADOS_RE = /^[a-z][a-z0-9-]*=C(\d+)\/H\d+\/M\d+\/L\d+$/;

/**
 * O carimbo não prova que está sem crítico: fail-closed sobre as linhas
 * `achados:` (a forma que o `carimbar.mjs` grava, `<revisor>=C<n>/H<n>/M<n>/L<n>`
 * por revisor). Bloqueante quando não há linha, quando uma está vazia ou tem
 * par fora da forma (o formato antigo `achados: 12` não conta crítico), ou
 * quando algum par conta crítico (`C<n>`, n > 0) — mesmo consertado depois: a
 * contagem é a da revisão, e o caso pergunta. Puro.
 */
export function carimboTemBloqueante(texto) {
  const linhas = [...String(texto ?? "").matchAll(/^achados:[ \t]*(.*)$/gm)].map((m) => m[1]);
  if (!linhas.length) return true;
  return linhas.some((l) => {
    const pares = l.trim().replace(/^\[|\]$/g, "").split(/[\s,·;]+/).filter(Boolean);
    return !pares.length || pares.some((p) => {
      const m = PAR_DE_ACHADOS_RE.exec(p);
      return !m || Number(m[1]) > 0;
    });
  });
}

/**
 * O caminho clínico fora dos Outputs que o `trazer` deixa de perguntar por
 * `conserto-de-migration-do-ciclo` (ruling do operador, 10/12/2026, D56a do
 * ATRM-60: "nao me pede mais isso"): o conserto, feito sob carimbo que aprova,
 * numa migration que o próprio ciclo criou em task anterior e ainda não
 * publicou. Todas as condições, ou pergunta como antes:
 *   — `caminho` casa as migrations que o adaptador declara (`migracoes`): tela
 *     de laudo, Edge Function e todo outro caminho clínico seguem perguntando;
 *   — existia antes da tentativa e segue existindo (`antes` e `depois` são
 *     texto): migration nova nesta tentativa, ou apagada, pergunta;
 *   — `criadaEm` é o commit que a criou, e ele não está no ramo base
 *     (`criadaNoMain === false`): a de outro ciclo ou anterior ao ciclo veio
 *     pelo main e pergunta; main ilegível (`null`) pergunta;
 *   — nenhuma conferência do ciclo com publicação feita depois de `criadaEm`
 *     (`publicadaDesde === false`): a que pode já ter ido a produção altera o
 *     existente e pergunta; `null` pergunta;
 *   — `carimbo` (`{ sha, reviewers, veredito, ultimo, ponta, orfao, texto }`)
 *     cobre a ponta e não tem bloqueante (`carimboTemBloqueante`).
 * A task que publica não muda nada aqui: a publicação segue no gate do projeto.
 * Puro. Devolve boolean.
 */
export function consertoDeMigrationDoCiclo({ caminho, migracoes = [], antes = null, depois = null, criadaEm = null, criadaNoMain = null, publicadaDesde = null, carimbo = null }) {
  if (!Array.isArray(migracoes) || !migracoes.length || !casaAlgum(String(caminho ?? ""), migracoes)) return false;
  if (typeof antes !== "string" || typeof depois !== "string") return false;
  if (!/^[0-9a-f]{40}$/.test(criadaEm ?? "") || criadaNoMain !== false || publicadaDesde !== false) return false;
  // `publicacao: false` de propósito: o carimbo cobre o conserto, nunca a publicação, que pergunta no gate.
  if (!carimbo || !carimboCobreAPonta({ ...carimbo, publicacao: false })) return false;
  return !carimboTemBloqueante(carimbo.texto);
}

// ── a migration renumerada (hotfix conducao-paradas-fabricadas, ATRM-60 D39/D41) ──

const MIGRATION_COM_TIMESTAMP_RE = /^(.*\/)?(\d{14})_([^/]+)$/;

/**
 * A migration que os Outputs declaram e a tentativa criou com outro timestamp: a regra manda o
 * timestamp acima do máximo NO ATO DE CRIAR, e o plano, escrito antes, não sabe qual vai ser
 * (ATRM-60: a m06 do plano em `…010500_atrm60_m06_…` saiu em `…010800_atrm60_m06_…`, e o trazer
 * perguntava pelo caminho clínico fora dos Outputs). Devolve o caminho declarado a que `caminho`
 * corresponde, ou null (e o caminho pergunta como antes). Todas as condições:
 *   — `caminho` casa as migrations do adaptador (`migracoes`) e tem a forma `<dir>/<14 dígitos>_<nome>`;
 *   — `criada === true`: a tentativa criou o arquivo (não existia no marcador e existe na ponta);
 *     migration que já existia (de task anterior, do main) não é renumeração;
 *   — há UM só Output declarado no mesmo diretório, com o mesmo `<nome>` e timestamp MENOR;
 *   — esse Output não está entre os `caminhos` da faixa (o plano não foi criado também), e nenhum
 *     outro caminho da faixa corresponde a ele (duas renumerações de uma declarada perguntam).
 * Migration nova com nome que o plano não declara (a m07b do ATRM-60) segue perguntando. Puro.
 */
export function migrationRenumerada({ caminho, migracoes = [], outputs = [], caminhos = [], criada = false }) {
  if (!Array.isArray(migracoes) || !migracoes.length || criada !== true) return null;
  const c = String(caminho ?? "");
  if (!casaAlgum(c, migracoes)) return null;
  const m = MIGRATION_COM_TIMESTAMP_RE.exec(c);
  if (!m) return null;
  const [, dir = "", ts, nome] = m;
  const correspondeA = (p) => {
    const d = MIGRATION_COM_TIMESTAMP_RE.exec(String(p ?? ""));
    return d && (d[1] ?? "") === dir && d[3] === nome && d[2] !== ts ? d : null;
  };
  const declaradas = outputs.filter((o) => {
    const d = correspondeA(o);
    return d && BigInt(d[2]) < BigInt(ts);
  });
  if (declaradas.length !== 1) return null;
  const [declarada] = declaradas;
  // `outputs.includes(c)`: defesa da função pura (o `decidirNoTrazer` já passa só o de fora dos Outputs).
  if (outputs.includes(c) || caminhos.includes(declarada)) return null;
  if (caminhos.some((p) => p !== c && !outputs.includes(p) && correspondeA(p))) return null;
  return declarada;
}

/**
 * O pedido de registro que uma regra devolve junto com a ação (`consentimento`
 * da ação): o caso, a fase e o sha da marca com o sim de origem (`origem`).
 * A regra é pura e não lê o corpo do commit; quem grava completa `quem`,
 * `quando` e o `sim` literal lendo a marca `origem`, e passa por
 * `gravarConsentimento`.
 */
export function pedidoDeCaso({ caso, fase, origem, task = null, motivo = null, tasks = [] }) {
  if (!NOMES_DOS_CASOS.has(caso)) throw new ErroPlano("uso", `caso de consentimento desconhecido: ${JSON.stringify(caso ?? null)}`);
  if (!FASE_RE.test(fase ?? "")) throw new ErroPlano("uso", `pedido de consentimento com fase inválida: ${JSON.stringify(fase ?? null)}`);
  return Object.freeze({ caso, fase, origem: origem ?? null, task, motivo, tasks: Object.freeze([...tasks]) });
}

// ── a publicação coberta pelo sim do operador (VEGA-38 T29 e T67, AC-VEGA38-12 e -22) ──

/** Os alvos de cada verbo, lidos dos Outputs; `null` = o alvo não se determina. */
const ALVOS_DO_VERBO = Object.freeze({
  "db push": (outputs) => {
    const daPasta = outputs.filter((o) => /(^|\/)supabase\/migrations(\/|$)/.test(o));
    return daPasta.length && daPasta.every((o) => /\/[^/*?{}[\]]+\.sql$/.test(o)) ? daPasta : null;
  },
  "functions deploy": (outputs) => {
    const daPasta = outputs.filter((o) => /(^|\/)supabase\/functions(\/|$)/.test(o));
    const nomes = daPasta.map((o) => /supabase\/functions\/([a-z0-9][\w-]*)\//i.exec(o)?.[1]);
    return nomes.length && nomes.every(Boolean) ? nomes : null;
  },
  "vercel --prod": (outputs) => {
    const nomes = outputs.map((o) => /^apps\/([\w-]+)\//.exec(o)?.[1]).filter(Boolean);
    return nomes.length ? nomes : null;
  },
});

/**
 * A identidade da publicação de uma task (D-VEGA38-52): a task, a linha `**Publicação:**`, os verbos
 * e os alvos. Sem alvo determinável em algum verbo, entram os Outputs inteiros: só a mudança do que
 * o plano declara muda a chave. Puro.
 */
export function chaveDaPublicacao(t) {
  const unicos = (l) => [...new Set(l)].sort();
  const verbos = unicos(t.publicacao ?? []);
  const outputs = t.outputs ?? [];
  // `db-publish` é o nome do script do `db push`/`functions deploy`, não um verbo a mais.
  const efetivos = verbos.some((v) => v !== "db-publish" && ALVOS_DO_VERBO[v]) ? verbos.filter((v) => v !== "db-publish") : verbos;
  const alvos = efetivos.map((v) => ALVOS_DO_VERBO[v]?.(outputs) ?? null);
  const determinado = alvos.length > 0 && alvos.every(Boolean);
  const linha = String(t.publicacaoDeclarada ?? "").replace(/\s+/g, " ").trim();
  const corpo = [t.id, linha, verbos, determinado ? alvos.map(unicos) : ["outputs", unicos(outputs)]];
  return createHash("sha256").update(JSON.stringify(corpo)).digest("hex").slice(0, 16);
}

/**
 * O que o sim do operador cobre. `sins` são as autorizações que ele viu (nem herdadas, nem vindas de
 * parada ou de ponteiro livre), na ordem, cada uma com a marca (`origem`) e as `tasks` do plano
 * daquela marca: o sim do ciclo (`tudo`) troca o conjunto inteiro; o de fase, só as tasks da fase.
 * `recusas` (`{ task, quando }`) são os "não" registrados; `proprios` (`{ task, chave, sha,
 * abertaEm }`) os sins à pergunta própria de uma publicação. Toda task que declara publicação conta,
 * inclusive a do Pós-merge do fechamento e a transferida a outra task. Puro.
 */
export function publicacoesAutorizadas(sins = [], { recusas = [], proprios = [] } = {}) {
  const mapa = new Map();
  for (const { origem, tudo, tasks } of sins) {
    if (tudo) mapa.clear();
    for (const t of tasks) {
      if (t.publicacao.length) mapa.set(t.id, { origem, publicacao: [...t.publicacao], chave: chaveDaPublicacao(t) });
      else mapa.delete(t.id);
    }
  }
  return Object.assign(mapa, { recusas, proprios });
}

const DECLARA_QUE_ALTERA_RE = /destrutiv|\bapag|\balter|\bsubstitu|\bremov|\bn[ãa]o\b[^;.]*aditiv|aditiv\w*\)?\s*[:=]?\s*n[ãa]o\b|\b(?:update|delete|truncate|drop|rename|revoke)\b/i;
const DECLARA_QUE_SO_ACRESCENTA_RE = /\baditiv|\bacr[ée]scimo|s[óo] acrescenta/i;
const LEVA_AO_BANCO_RE = /db push|db-publish|estado\.mjs db push|^Publicação: sim$/;

/**
 * A publicação de `t` apaga ou altera dado ou coluna, ou não se prova que só acrescenta: a que vai
 * ao banco sem se declarar aditiva entra aqui (lado conservador). Puro.
 */
export function publicacaoQueApaga(t) {
  const linha = String(t?.publicacaoDeclarada ?? "");
  if (DECLARA_QUE_ALTERA_RE.test(linha) || (t?.someDoBanco ?? []).length) return true;
  return (t?.publicacao ?? []).some((v) => LEVA_AO_BANCO_RE.test(v)) && !DECLARA_QUE_SO_ACRESCENTA_RE.test(linha);
}

/**
 * O que cobre a publicação da task `t`, ou null (sem mapa, ninguém é coberto). O sim à pergunta
 * própria daquela publicação vale sempre que a pergunta nasceu depois do último "não"; o plano visto
 * só vale sem "não" nenhum e com a publicação igual; a liberação antecipada (`mapa.liberacao`, relida
 * do registro) só vale sem "não" nenhum e nunca para a que apaga (`apaga`: o SQL diz que apaga).
 */
export function publicacaoAutorizada(mapa, t, { apaga = false } = {}) {
  if (!mapa || !t?.publicacao?.length) return null;
  const chave = chaveDaPublicacao(t);
  const nao = (mapa.recusas ?? []).filter((r) => r.task === t.id);
  const ultimoNao = nao.length ? Math.max(...nao.map((r) => r.quando)) : null;
  // A marca é só o ponteiro: com `conferir`, o sim se relê no registro, e a hora que vale é a dele.
  const proprio = (mapa.proprios ?? []).find((p) => {
    if (p.task !== t.id || p.chave !== chave) return false;
    const abertaEm = mapa.conferir ? mapa.conferir(p, t) : p.abertaEm;
    return abertaEm !== null && (ultimoNao === null || abertaEm >= ultimoNao);
  });
  if (proprio) return { origem: proprio.sha, publicacao: [...t.publicacao], chave };
  if (ultimoNao !== null) return null;
  const visto = mapa.get(t.id);
  if (visto?.chave === chave) return visto;
  if (apaga || publicacaoQueApaga(t)) return null;
  const vigente = mapa.liberacao?.() ?? null;
  const liberada = vigente && !vigente.recusadas.includes(t.id) ? vigente.pergunta : null;
  return liberada ? { origem: liberada, publicacao: [...t.publicacao], chave, liberada } : null;
}

/** O ponteiro da pergunta própria de uma publicação. */
export const PONTEIRO_DA_PUBLICACAO = "publicacao:";

/** O texto da opção que autoriza só esta: nomeia a task, os verbos e a chave daquela publicação. */
export function opcaoDaPublicacao(ciclo, t) {
  return `Publicar ${t.id} de ${ciclo}: ${t.publicacao.join(", ")} (publicação ${chaveDaPublicacao(t)})`;
}

/** As três opções da pergunta de publicação nova, derivadas do texto da primeira. */
function opcoesDeQuemPublica(ciclo, task, chave, primeira) {
  return [
    { id: "sim", letra: "a", texto: primeira },
    { id: "liberar", letra: "b", texto: `Publicar ${task} de ${ciclo} e liberar as próximas publicações deste ciclo (publicação ${chave})` },
    { id: "nao", letra: "c", texto: `Não publicar ${task}` },
  ];
}

/** As três opções de texto fixo da pergunta de publicação de `t` (VEGA-38 T68). */
export function opcoesDaPublicacao(ciclo, t) {
  return opcoesDeQuemPublica(ciclo, t.id, chaveDaPublicacao(t), opcaoDaPublicacao(ciclo, t));
}

/** As duas opções da pergunta que o operador pede para retirar a liberação. */
export function opcoesDaRetirada(ciclo) {
  return [
    { id: "manter", letra: "a", texto: `Manter a liberação das próximas publicações de ${ciclo}` },
    { id: "retirar", letra: "b", texto: `Retirar a liberação das próximas publicações de ${ciclo}` },
  ];
}

/** As opções do item são exatamente `esperadas`: mesma quantidade, letra e texto byte a byte. */
function mesmoConjunto(opcoes, esperadas) {
  return (
    Array.isArray(opcoes) &&
    opcoes.length === esperadas.length &&
    esperadas.every((e, i) => String(opcoes[i]?.letra ?? "").toLowerCase() === e.letra && opcoes[i]?.texto === e.texto)
  );
}

/** A opção que a resposta escolheu, só quando ela escolhe uma e uma só; senão null. */
function opcaoEscolhida(opcoes, escolhas) {
  if (!Array.isArray(escolhas) || escolhas.length !== 1) return null;
  const letra = String(escolhas[0]?.letra ?? "").toLowerCase();
  return opcoes.find((o) => o.letra === letra) ?? null;
}

/**
 * Confere o sim à pergunta própria da publicação de `t`: resposta de origem humana, deste ciclo,
 * ponteiro `publicacao:<ciclo>`, um item só, as três opções byte a byte e a resposta escolhendo uma
 * das duas que publicam (igual ao `--sim`, quando dado). Devolve `{ origem, abertaEm }`.
 */
export function exigirPerguntaDaPublicacao({ perguntas, pergunta_id, ciclo, t, sim = null }) {
  if (!PERGUNTA_ID_RE.test(pergunta_id ?? "")) throw new ErroPlano("pergunta-ausente", `a publicação de ${t.id} fora do que o sim viu exige --pergunta <p-…> (ponteiro ${PONTEIRO_DA_PUBLICACAO}${ciclo}), veio ${JSON.stringify(pergunta_id ?? null)}; texto em --sim sozinho não basta`);
  if (!perguntas || typeof perguntas.perguntaDoAutorizar !== "function")
    throw new ErroPlano("registro-nao-declarado", `sem registro de perguntas, ${pergunta_id} não se confere: nada gravado (fail-closed)`);
  const esperadas = opcoesDaPublicacao(ciclo, t);
  const publicam = esperadas.slice(0, 2);
  let r;
  try {
    r = perguntas.perguntaDoAutorizar(pergunta_id, Object.freeze({ ciclo, fase: null, sim: sim ?? esperadas[0].texto }));
  } catch (e) {
    throw new ErroPlano("origem-sem-prova", `a pergunta ${pergunta_id} não se lê (${String(e?.message ?? e).split("\n")[0]}): nada gravado`);
  }
  const origem = origemHumanaOuRecusa(r, pergunta_id);
  // Quem libera publicação é o sim provado: o repasse de outra sessão é ela quem atesta (VEGA-38 T69).
  if (!ORIGENS_QUE_LIBERAM.includes(origem)) throw new ErroPlano("origem-sem-prova", `a resposta de ${pergunta_id} é ${origem}, sem prova: não autoriza publicação — o operador responde nesta sessão, ou o recibo dele se confere pelo get_event`);
  const ab = r?.abertura ?? null;
  if (!ab || ab.pergunta_id !== pergunta_id) throw new ErroPlano("pergunta-sem-abertura", `a pergunta ${pergunta_id} não tem abertura no registro`);
  if (ab.ciclo !== ciclo) throw new ErroPlano("pergunta-de-outro-ciclo", `a pergunta ${pergunta_id} é do ciclo ${JSON.stringify(ab.ciclo ?? null)}, não de ${ciclo}`);
  if (ab.ponteiro !== `${PONTEIRO_DA_PUBLICACAO}${ciclo}`)
    throw new ErroPlano("pergunta-de-outra-coisa", `a pergunta ${pergunta_id} aponta ${JSON.stringify(ab.ponteiro ?? null)}, não ${PONTEIRO_DA_PUBLICACAO}${ciclo}: sim dado a outra pergunta não acrescenta publicação`);
  const itens = Array.isArray(ab.itens) ? ab.itens : [];
  if (itens.length !== 1) throw new ErroPlano("pergunta-fora-da-convencao", `a pergunta ${pergunta_id} tem ${itens.length} itens: a de publicação tem um só`);
  if (!mesmoConjunto(itens[0]?.opcoes, esperadas) || (sim !== null && !publicam.some((o) => o.texto === String(sim).trim())))
    throw new ErroPlano("sim-diferente-da-pergunta", `as opções de ${pergunta_id} têm de ser, byte a byte, ${JSON.stringify(esperadas.map((o) => o.texto))}, e o --sim uma das duas que publicam`);
  const escolhida = opcaoEscolhida(esperadas, r.escolhas);
  if (!publicam.includes(escolhida) || (sim !== null && escolhida.texto !== String(sim).trim()))
    throw new ErroPlano("resposta-nao-autoriza", `a resposta de ${pergunta_id} não escolhe a opção que publica`);
  const abertaEm = Date.parse(ab.carimbo ?? "") / 1000;
  if (!Number.isFinite(abertaEm)) throw new ErroPlano("pergunta-sem-abertura", `a abertura de ${pergunta_id} não tem hora`);
  return { origem, abertaEm };
}

// ── a liberação antecipada (VEGA-38 T68, AC-VEGA38-22) ──────────────────────

const PRAZO_DA_LISTA_MS = 60_000;
export const ORIGENS_QUE_LIBERAM = Object.freeze(["digitado", "digitado-no-hub-conferido"]);

/** Os eventos das perguntas do ciclo, pelo registro que o projeto declara (`pergunta/comando.mjs`). */
function eventosDoRegistro(repo, ciclo) {
  const codigo = [
    `const m = await import(${JSON.stringify(new URL("../pergunta/comando.mjs", import.meta.url).href)});`,
    "const [repo, ciclo] = process.argv.slice(1);",
    "const r = await (await m.registroDoProjeto(repo)).ler({ ciclo });",
    "process.stdout.write(JSON.stringify({ eventos: r.eventos, sem_registro: Boolean(r.sem_registro), truncado: Boolean(r.truncado || r.descartadas) }));",
  ].join("\n");
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", codigo, repo, ciclo], { encoding: "utf8", timeout: PRAZO_DA_LISTA_MS, maxBuffer: 64 * 1024 * 1024 });
  if (r.error || r.status !== 0) throw new Error(`o registro não respondeu (${r.error?.code ?? `exit ${r.status}`})`);
  return JSON.parse(String(r.stdout).trim().split("\n").at(-1));
}

/** O que a resposta de uma pergunta do ponteiro faz: `libera` · `retira` · `recusa` (o "não" de uma task) · `nada`; o resto lança. */
function efeitoDaResposta({ perguntas, pergunta_id, ciclo }) {
  const r = perguntas.perguntaDoAutorizar(pergunta_id, Object.freeze({ ciclo, fase: null, sim: null }));
  const origem = origemHumanaOuRecusa(r, pergunta_id);
  const ab = r?.abertura ?? null;
  if (ab?.pergunta_id !== pergunta_id || ab.ciclo !== ciclo || ab.ponteiro !== `${PONTEIRO_DA_PUBLICACAO}${ciclo}` || ab.itens?.length !== 1)
    throw new Error(`${pergunta_id} fora da forma`);
  const opcoes = ab.itens[0]?.opcoes;
  const retirada = opcoesDaRetirada(ciclo);
  if (mesmoConjunto(opcoes, retirada)) {
    const escolhida = opcaoEscolhida(retirada, r.escolhas);
    if (!escolhida) throw new Error(`${pergunta_id} sem opção escolhida`);
    return { efeito: escolhida.id === "retirar" ? "retira" : "nada", ab };
  }
  // A de publicação: a task e a chave saem da primeira opção, e as outras duas se derivam delas.
  const primeira = String(opcoes?.[0]?.texto ?? "");
  const m = /^Publicar (T\d{1,3}) de (\S+): .+ \(publicação ([0-9a-f]{16})\)$/.exec(primeira);
  const esperadas = m && m[2] === ciclo ? opcoesDeQuemPublica(ciclo, m[1], m[3], primeira) : null;
  if (!esperadas || !mesmoConjunto(opcoes, esperadas)) throw new Error(`${pergunta_id} não é pergunta montada pela condução`);
  const escolhida = opcaoEscolhida(esperadas, r.escolhas);
  if (!escolhida) throw new Error(`${pergunta_id} sem opção escolhida`);
  // O repasse de outra sessão é quem repassa que o atesta: serve para retirar, nunca para liberar.
  if (escolhida.id === "liberar" && !ORIGENS_QUE_LIBERAM.includes(origem)) throw new Error(`${pergunta_id}: ${origem} não libera`);
  return { efeito: { liberar: "libera", nao: "recusa" }[escolhida.id] ?? "nada", task: m[1], ab };
}

/**
 * A liberação das próximas publicações do ciclo que está valendo (`{ pergunta, recusadas }`), ou
 * null. Lê o registro a cada chamada: nunca marca, trailer ou `--sim`. Vale a resposta mais nova
 * que libera, pela hora dela, enquanto nada respondido depois de a pergunta dela ser aberta retirar:
 * a resposta antiga gravada com atraso não passa na frente da retirada. "Não", "só esta" e "manter"
 * não a desfazem; a task do "não" fica fora (`recusadas`). Registro fora do ar, cortado, resposta
 * sem prova humana, ilegível ou a confirmar ⇒ null (recusa), com o motivo em `avisar`.
 */
export function liberacaoVigente({ repo, ciclo, avisar = AVISO_PADRAO, perguntas }) {
  try {
    perguntas ??= pecasDoConsentimento(repo).perguntas;
    if (!perguntas || typeof perguntas.perguntaDoAutorizar !== "function") throw new Error("sem registro de perguntas");
    const lido = typeof perguntas.eventosDoCiclo === "function" ? perguntas.eventosDoCiclo(ciclo) : eventosDoRegistro(repo, ciclo);
    if (lido?.sem_registro || lido?.truncado || !Array.isArray(lido?.eventos)) throw new Error("registro fora do ar ou leitura cortada");
    const doPonteiro = new Set(lido.eventos.filter((e) => e.evento === "abertura" && e.ciclo === ciclo && e.ponteiro === `${PONTEIRO_DA_PUBLICACAO}${ciclo}`).map((e) => e.pergunta_id));
    const respondidas = new Set(lido.eventos.filter((e) => e.evento === "resposta").map((e) => e.pergunta_id));
    const quando = new Map();
    for (const e of lido.eventos) {
      // A leitura a confirmar de pergunta sem resposta é resposta que ainda não se lê.
      if (!["resposta", "a-confirmar"].includes(e.evento) || !doPonteiro.has(e.pergunta_id)) continue;
      if (e.evento === "a-confirmar" && respondidas.has(e.pergunta_id)) continue;
      const hora = Date.parse(e.carimbo ?? "");
      if (!Number.isFinite(hora)) throw new Error(`resposta de ${e.pergunta_id} sem hora`);
      quando.set(e.pergunta_id, Math.max(hora, quando.get(e.pergunta_id) ?? hora));
    }
    let libera = null;
    const recusadas = new Set();
    for (const [pergunta_id, hora] of [...quando].sort((x, y) => y[1] - x[1])) {
      let lida;
      try {
        if (!respondidas.has(pergunta_id)) throw new Error(`${pergunta_id} a confirmar`);
        lida = efeitoDaResposta({ perguntas, pergunta_id, ciclo });
      } catch (e) {
        // Ilegível de antes da pergunta que libera não a alcança.
        if (libera && hora <= libera.abertaEm) continue;
        throw e;
      }
      if (lida.efeito === "recusa") recusadas.add(lida.task);
      if (lida.efeito === "retira" && (!libera || hora > libera.abertaEm)) return null;
      if (lida.efeito === "libera" && !libera) {
        const abertaEm = Date.parse(lida.ab.carimbo ?? "");
        if (!Number.isFinite(abertaEm)) throw new Error(`${pergunta_id} sem hora de abertura`);
        libera = { pergunta: pergunta_id, abertaEm };
      }
    }
    return libera ? { pergunta: libera.pergunta, recusadas: [...recusadas] } : null;
  } catch (e) {
    avisar(`conducao: a liberação de publicações de ${ciclo} não se confere (${String(e?.message ?? e).split("\n")[0]}): não vale\n`);
    return null;
  }
}

export const SUBJECT_DO_SIM_DA_PUBLICACAO_RE = /^Conducao: (T\d{1,3}) publicacao autorizada$/;

/** Os sins próprios gravados no histórico de `refs`: `[{ task, chave, sha, abertaEm, pergunta }]`. */
export function lerSinsDaPublicacao(repo, { refs = ["HEAD"], ciclo, rodar = rodarGit } = {}) {
  const bruto = rodar(repo, ["log", "--extended-regexp", "--grep=^Conducao: T[0-9]{1,3} publicacao autorizada$", `--format=%H${SEP_CAMPO}%s${SEP_CAMPO}%b${SEP_REG}`, ...refs]);
  const alheios = new Set(refs.flatMap((ref) => [...shasAlheios(repo, ref, (a) => rodar(repo, a))]));
  const out = [];
  for (const reg of bruto.split(SEP_REG)) {
    const [sha, subject, corpo = ""] = reg.replace(/^\n/, "").split(SEP_CAMPO);
    const m = SUBJECT_DO_SIM_DA_PUBLICACAO_RE.exec(subject ?? "");
    if (!m || alheios.has(sha.trim())) continue;
    const tr = lerTrailers(corpo);
    const abertaEm = Number(tr["Conducao-Pergunta-Aberta"]);
    if (tr["Conducao-Ciclo-Id"] !== ciclo || !PERGUNTA_ID_RE.test(tr["Conducao-Pergunta"] ?? "") || !Number.isFinite(abertaEm)) continue;
    out.push({ task: m[1], chave: tr["Conducao-Publicacao-Chave"] ?? null, sha: sha.trim(), abertaEm, pergunta: tr["Conducao-Pergunta"] });
  }
  return out;
}

// ── o sim herdado (T20, D-VEGA37-35) ────────────────────────────────────────

/**
 * O sim de origem de um caso herdado: o corpo da marca `Conducao: F<n>
 * autorizada` de `origem`, lido do git (sem o parágrafo de trailers), e a
 * data do commit dela. É o texto que o operador deu num turno dele; nada que
 * chega por mensagem entra aqui. Marca que não é `autorizada`, ou sem corpo ⇒
 * recusa (`origem-sem-sim`), nada gravado.
 */
export function simDaMarcaDeOrigem(repo, origem, { rodar = rodarGit } = {}) {
  if (!/^[0-9a-f]{40}$/.test(origem ?? "")) throw new ErroPlano("uso", `marca de origem sem sha: ${JSON.stringify(origem ?? null)}`);
  const [quando = "", subject = "", ...corpo] = rodar(repo, ["log", "-1", "--format=%cI%x1f%s%x1f%b", origem]).split(SEP_CAMPO);
  if (!/^Conducao: F\d{1,2} autorizada$/.test(subject.trim()))
    throw new ErroPlano("origem-sem-sim", `${origem.slice(0, 8)} não é marca autorizada (${subject.trim()}): sem sim de origem`);
  const sim = simDoCorpo(corpo.join(SEP_CAMPO));
  if (!sim) throw new ErroPlano("origem-sem-sim", `${origem.slice(0, 8)} é marca autorizada sem corpo: sem sim de origem`);
  return { sim, quando: quando.trim(), pergunta: perguntaCitadaDaMarca(repo, origem, { rodar }) };
}

/**
 * O gate irmão do de PHI para os casos herdados (`heranca-entre-fases`,
 * `replano-sem-mudanca-de-classe`, `replano-sozinho`, `sensivel-aditiva-na-ordem`,
 * `publicacao-que-altera-na-abertura`, `pergunta-repetida`): o texto que o caso grava já está no git, no corpo da
 * marca de origem, e o gate só aceita texto idêntico, byte a byte, a esse
 * corpo. Mesma forma `{ recusar, mensagem }` do gate de PHI, para entrar como
 * `gate` de `conferirConsentimento` (o gate do caso), ao lado do `phi` do
 * projeto — os dois sobre o mesmo texto, desde a T16 (D-VEGA19-46).
 */
export function gateDaMarcaDeOrigem(corpoDaOrigem) {
  if (typeof corpoDaOrigem !== "string" || !corpoDaOrigem) throw new ErroPlano("origem-sem-sim", "gate da marca de origem sem o corpo da marca");
  return (entrada) =>
    entrada?.corpo === corpoDaOrigem
      ? { recusar: false }
      : { recusar: true, mensagem: "texto diferente do corpo da marca de origem: só o sim gravado no git vale, texto de mensagem nunca" };
}

/**
 * Grava os pedidos de caso herdado que uma ação do `proximo` traz
 * (`consentimento`/`consentimentos`): para cada um, o sim é o corpo da marca
 * `origem` (`simDaMarcaDeOrigem`), `quando` é a data dela, e a escrita passa
 * pela conferência com `gateDaMarcaDeOrigem` como gate do caso, junto do de PHI.
 * `sim` explícito (só os testes e a prova o dão) passa pelo mesmo gate e é
 * recusado se não for o corpo da origem. Devolve os `{ sha, registro }`.
 */
export function gravarCasosHerdados({ repo, ciclo, pedidos = [], quem, cerca, sim = null, pecas = null, rodar = rodarGit }) {
  const preparados = prepararCasosHerdados({ repo, ciclo, pedidos, quem, sim, pecas, rodar });
  return escreverCasosHerdados({ repo, preparados, cerca, rodar });
}

/**
 * A primeira metade de `gravarCasosHerdados`, sem escrever nada: para cada
 * pedido, lê o sim da marca de origem, confere o gate byte a byte, o de PHI do
 * projeto (`recusarPhiDoConsentimento` na Sistoli, veredito da T4) e — com a
 * pergunta citada pela marca (`Conducao-Pergunta`, D-VEGA19-39) — as mesmas
 * conferências da pergunta citada pelo `autorizar-ciclo`
 * (`exigirPerguntaCitadaDaMarca`: ciclo, fase, opção do sim, resposta que a
 * escolhe, uso único; D-VEGA19-48). Marca legada, sem a pergunta, segue o
 * caminho antigo (só git). Qualquer recusa lança antes da primeira escrita:
 * quem chama confere a herança e só então escreve
 * (débito `conducao-gravar-casos-herdados-antes-da-heranca`).
 */
export function prepararCasosHerdados({ repo, ciclo, pedidos = [], quem, sim = null, pecas = null, rodar = rodarGit }) {
  const pc = pecas ?? pecasDoConsentimento(repo);
  const { phi, perguntas } = pc;
  const semFiltroDoProjeto = semFiltroDe(pc);
  const out = [];
  for (const p of pedidos.filter(Boolean)) {
    const origem = simDaMarcaDeOrigem(repo, p.origem, { rodar });
    const citada = origem.pergunta;
    // Pergunta citada sem registro que a confira recusa pelo motivo da carga (D-VEGA19-41).
    if (citada) exigirPerguntaCitadaDaMarca({ repo, perguntas: registroDoConsentimento(pc, citada), pergunta_id: citada, ciclo, sha: p.origem, rodar });
    const registro = {
      ciclo,
      fase: p.fase,
      caso: p.caso,
      quem,
      quando: origem.quando,
      sim: sim ?? origem.sim,
      task: p.task ?? null,
      motivo: p.motivo ?? null,
      origem: p.origem,
      citada,
    };
    const registroDePerguntas = citada ? perguntas : null;
    const conferido = conferirConsentimento({ registro, gate: gateDaMarcaDeOrigem(origem.sim), phi, semFiltroDoProjeto, perguntas: registroDePerguntas, origem_resposta: "agente", ponteiro: citada });
    out.push({ conferido, perguntas: registroDePerguntas });
  }
  return out;
}

/** A segunda metade: escreve os casos já conferidos por `prepararCasosHerdados`. Devolve os `{ sha, registro, pergunta }`. */
export function escreverCasosHerdados({ repo, preparados = [], cerca, rodar = rodarGit }) {
  if (typeof cerca !== "function") throw new ErroPlano("sem-cerca", "consentimento sem a cerca da posse: nada gravado");
  return preparados.map(({ conferido, perguntas }) => escreverConsentimento({ repo, conferido, perguntas, cerca, rodar }));
}

// ── o registro do trazer e o gate do plano (T33, D-VEGA37-34, D-VEGA37-35) ──

const SECAO_15_RE = /^###\s+1\.5\b/;
const TITULO_RE = /^#{1,3}\s/;
const MAPA_RE = /^\*\*Consentimentos:\*\*(.*)$/;
const PAR_RE = /`([a-z][a-z0-9-]*)`\s*→\s*(D-[A-Za-z0-9]+-\d+|pergunta)(?![\w-])/g;
/** O valor da linha `**Consentimentos:**` que devolve o caso à pergunta (D-VEGA19-29). */
export const RESTRICAO_PERGUNTA = "pergunta";

/** As linhas do canonico, sem `\r`. */
function linhasDoCanonico(canonico) {
  return typeof canonico === "string" ? canonico.split("\n").map((l) => l.replace(/\r$/, "")) : [];
}

/**
 * A linha `**Consentimentos:**` do §1.5 do canonico, lida: `estado` é
 * `ausente` (sem a linha em lugar nenhum), `uma`, `varias` (mais de uma linha
 * no §1.5, ambíguo) ou `ilegivel` (linha fora do §1.5, caso desconhecido, ou
 * seta que nenhum par consumiu); `pares` é caso → id de decisão ou `pergunta`; `repetidos`,
 * os casos que aparecem duas vezes na linha (ambíguos, fora de `pares`).
 */
export function linhaDeConsentimentos(canonico) {
  const vazia = { estado: "ausente", pares: new Map(), repetidos: new Set() };
  const ilegivel = { ...vazia, estado: "ilegivel" };
  const linhas = linhasDoCanonico(canonico);
  const todas = linhas.flatMap((l, i) => (MAPA_RE.test(l) ? [i] : []));
  const inicio = linhas.findIndex((l) => SECAO_15_RE.test(l));
  if (inicio < 0) return todas.length ? ilegivel : vazia;
  const fimRel = linhas.slice(inicio + 1).findIndex((l) => TITULO_RE.test(l));
  const fim = fimRel < 0 ? linhas.length : inicio + 1 + fimRel;
  // A linha fora do §1.5 (heading renomeado, linha no lugar errado) não some: o caso pergunta.
  if (todas.some((i) => i <= inicio || i >= fim)) return ilegivel;
  const doMapa = linhas.slice(inicio + 1, fim).map((l) => MAPA_RE.exec(l)).filter(Boolean);
  if (!doMapa.length) return vazia;
  if (doMapa.length > 1) return { ...vazia, estado: "varias" };
  const pares = new Map();
  const repetidos = new Set();
  for (const [, caso, alvo] of doMapa[0][1].matchAll(PAR_RE)) {
    if (!NOMES_DOS_CASOS.has(caso)) return ilegivel;
    if (pares.has(caso)) repetidos.add(caso);
    pares.set(caso, alvo);
  }
  // Seta que nenhum par consumiu (`→ Pergunta`, `->`, `⇒`) ou caso citado fora de um par (`` `x`: pergunta ``,
  // caso sem crase) é restrição que não se lê: o caso pergunta, nunca cai no padrão.
  const resto = doMapa[0][1].replace(PAR_RE, "");
  if (/→|⇒|⟶|->|=>/.test(resto) || [...NOMES_DOS_CASOS].some((n) => resto.includes(n))) return ilegivel;
  for (const caso of repetidos) pares.delete(caso);
  return { estado: "uma", pares, repetidos };
}

/**
 * O mapa caso → id de decisão da linha `**Consentimentos:**` do §1.5 do
 * canonico (D-VEGA37-35). Fail-closed: sem §1.5, sem a linha, ou com mais de
 * uma linha no §1.5 ⇒ mapa vazio; caso que aparece duas vezes na linha sai do
 * mapa (ambíguo); caso apontado a `pergunta` não entra (D-VEGA19-29).
 */
export function mapaDeConsentimentos(canonico) {
  const { pares } = linhaDeConsentimentos(canonico);
  return new Map([...pares].filter(([, alvo]) => alvo !== RESTRICAO_PERGUNTA));
}

// ── o padrão da fábrica (T27, D-VEGA19-29) ──────────────────────────────────

/** Os casos do `trazer` que valem em todo ciclo pelo padrão da fábrica (D-VEGA19-29). */
export const CASOS_DO_PADRAO = Object.freeze([CASOS.instrucaoDeclaradaEmOutputs, CASOS.testeQueAcompanhaOCodigo, CASOS.telaDosSteps]);
/** O que o padrão da fábrica grava: os três casos e o que a revisão aprovada cobre (D-VEGA19-58). */
export const CASOS_QUE_O_PADRAO_GRAVA = Object.freeze([...CASOS_DO_PADRAO, CASOS.cobertoPeloCarimbo, CASOS.consertoDeMigrationDoCiclo, CASOS.migrationRenumerada]);
/** A origem gravada no registro do caso consentido pelo padrão da fábrica. */
export const ORIGEM_DO_PADRAO = "padrao-da-fabrica";
const SECAO_PADRAO_RE = /^##\s+Padrão da fábrica\s*$/;
const ROTULO_PADRAO = "**Padrão da fábrica:** ";

/**
 * O corpo exato do padrão da fábrica no `contrato.md` da condução: a única
 * linha que começa com `**Padrão da fábrica:** `, dentro da única seção
 * `## Padrão da fábrica`. Fail-closed: contrato sem a seção, com ela
 * duplicada, sem a linha ou com mais de uma ⇒ null, e o caso pergunta.
 */
export function padraoDaFabrica(contrato) {
  return linhaRotuladaDoPadrao(contrato, ROTULO_PADRAO);
}

/** O rótulo da linha do caso `conserto-de-migration-do-ciclo`, na seção do padrão da fábrica do `contrato.md`. */
export const ROTULO_CONSERTO_DE_MIGRATION = "**Conserto de migration do ciclo:** ";
/** O rótulo da linha do caso `migration-renumerada`, na mesma seção. */
export const ROTULO_MIGRATION_RENUMERADA = "**Migration renumerada:** ";
/** A linha própria de cada caso que a tem; os outros casos do padrão gravam a linha do padrão. */
const ROTULO_PROPRIO = Object.freeze({
  [CASOS.consertoDeMigrationDoCiclo]: ROTULO_CONSERTO_DE_MIGRATION,
  [CASOS.migrationRenumerada]: ROTULO_MIGRATION_RENUMERADA,
});

/**
 * O corpo da única linha que começa com `rotulo`, dentro da única seção
 * `## Padrão da fábrica`. Fail-closed como `padraoDaFabrica`: sem a seção, com
 * ela duplicada, sem a linha ou com mais de uma ⇒ null.
 */
function linhaRotuladaDoPadrao(contrato, rotulo) {
  const linhas = linhasDoCanonico(contrato);
  const secoes = linhas.flatMap((l, i) => (SECAO_PADRAO_RE.test(l) ? [i] : []));
  if (secoes.length !== 1) return null;
  const rotuladas = linhas.flatMap((l, i) => (l.startsWith(rotulo) ? [i] : []));
  if (rotuladas.length !== 1) return null;
  const fimRel = linhas.slice(secoes[0] + 1).findIndex((l) => /^#{1,2}\s/.test(l));
  const fim = fimRel < 0 ? linhas.length : secoes[0] + 1 + fimRel;
  if (rotuladas[0] <= secoes[0] || rotuladas[0] >= fim) return null;
  return texto(linhas[rotuladas[0]].slice(rotulo.length));
}

/**
 * O corpo da linha `- **<id>:** …` do canonico: o texto depois do rótulo, até
 * o fim da linha, sem espaço nas pontas. Nenhuma linha, ou mais de uma com o
 * mesmo id ⇒ null (fail-closed).
 */
export function corpoDaDecisao(canonico, id) {
  if (!/^D-[A-Za-z0-9]+-\d+$/.test(id ?? "")) return null;
  const rotulo = `- **${id}:** `;
  const achadas = linhasDoCanonico(canonico).filter((l) => l.startsWith(rotulo));
  if (achadas.length !== 1) return null;
  return texto(achadas[0].slice(rotulo.length));
}

function gateDoCorpo(corpo, fonte, caso) {
  return (entrada) =>
    entrada?.corpo === corpo
      ? { recusar: false }
      : { recusar: true, mensagem: `texto fora do plano: só o corpo exato de ${fonte} vale para ${caso}` };
}

/**
 * O gate do plano para um caso do `trazer` (D-VEGA37-34, D-VEGA19-29): o
 * corpo que o caso grava e o gate que aceita só esse corpo, byte a byte —
 * substring, normalização e texto vindo de mensagem são recusados. Mesma forma
 * `{ recusar, mensagem }` do gate de PHI, para entrar como `phi` de
 * `gravarConsentimento`. Em ordem:
 *   — linha `**Consentimentos:**` duplicada no §1.5, ilegível ou fora dele, ou o caso repetido nela ⇒ null;
 *   — `` `<caso>` → pergunta `` ⇒ null: a linha devolve o caso à pergunta;
 *   — `` `<caso>` → D-… `` ⇒ o corpo daquela decisão no canonico (null se ausente);
 *   — sem par: caso de `CASOS_QUE_O_PADRAO_GRAVA` com o canonico lido e o `contrato`
 *     com a seção do padrão ⇒ o corpo do padrão (no `conserto-de-migration-do-ciclo`,
 *     o da linha própria dele na seção), `origem` `padrao-da-fabrica`;
 *     qualquer outro ⇒ null, o caso pergunta.
 * Devolve `{ decisao, origem, corpo, gate }` ou null.
 */
export function gateDoPlano(canonico, caso, { contrato = null } = {}) {
  const linha = linhaDeConsentimentos(canonico);
  if (linha.estado === "varias" || linha.estado === "ilegivel" || linha.repetidos.has(caso)) return null;
  const alvo = linha.pares.get(caso);
  if (alvo === RESTRICAO_PERGUNTA) return null;
  if (alvo) {
    const corpo = corpoDaDecisao(canonico, alvo);
    if (!corpo) return null;
    return Object.freeze({ decisao: alvo, origem: null, corpo, gate: gateDoCorpo(corpo, `${alvo} no canonico do HEAD`, caso) });
  }
  if (!CASOS_QUE_O_PADRAO_GRAVA.includes(caso) || !texto(canonico)) return null;
  // O conserto de migration do ciclo e a migration renumerada têm a linha própria no contrato (o padrão não os nomeia).
  const corpo = ROTULO_PROPRIO[caso] ? linhaRotuladaDoPadrao(contrato, ROTULO_PROPRIO[caso]) : padraoDaFabrica(contrato);
  if (!corpo) return null;
  return Object.freeze({ decisao: null, origem: ORIGEM_DO_PADRAO, corpo, gate: gateDoCorpo(corpo, "padrão da fábrica no contrato da condução do HEAD", caso) });
}

// ── a decisão registrada da task (T27, D-VEGA19-33) ─────────────────────────

const DECISAO_RE = /^- \*\*(D-[A-Za-z0-9]+-\d+):\*\* /;
const TASK_RE = /^T\d+$/;

function escapar(t) {
  return t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Negação na oração: "a T27 não toca X" nunca consente X.
const NEGACAO_RE = /(?<![\p{L}])(?:não|nao|nunca|nem|jamais|sem|proíb\p{L}*|proib\p{L}*|exceto|exceç\p{L}*|excec\p{L}*|salvo|menos|fora|retir\p{L}*|deixa)(?![\p{L}])/iu;

/**
 * Uma oração do `corpo` (corte em `.`, `;`, `:` ou `,` seguidos de espaço, ou fim de
 * linha) cita a task `task` (`T<k>`, sem pegar `T<k>0` nem `T<k>.1`) e o caminho
 * `caminho` inteiro, sem negação? Menção solta em orações diferentes não
 * consente; oração com negação também não (fail-closed).
 */
function citaTaskECaminho(corpo, task, caminho) {
  const daTask = new RegExp(`(?<![A-Za-z0-9_-])${task}(?![0-9]|\\.\\d)`);
  const doCaminho = new RegExp(`(?<![\\w./-])${escapar(caminho)}(?![\\w/-]|\\.\\w)`);
  return corpo
    .split(/[.;:,](?=\s|$)/)
    .some((oracao) => daTask.test(oracao) && doCaminho.test(oracao) && !NEGACAO_RE.test(oracao));
}

/**
 * A primeira decisão do canonico, na ordem do texto, cujo corpo cita a task e
 * o caminho (D-VEGA19-33), ou null. Só decisão de rótulo único
 * (`corpoDaDecisao`). Puro.
 */
export function decisaoQueCita(canonico, task, caminho) {
  if (!TASK_RE.test(task ?? "") || !texto(caminho)) return null;
  for (const l of linhasDoCanonico(canonico)) {
    const m = DECISAO_RE.exec(l);
    if (!m) continue;
    const corpo = corpoDaDecisao(canonico, m[1]);
    if (corpo && citaTaskECaminho(corpo, task, caminho)) return m[1];
  }
  return null;
}

/**
 * O que o `trazer` deixa de perguntar porque uma decisão do operador já
 * registrada no canonico do HEAD nomeia a task e o caminho (D-VEGA19-33),
 * mesmo em `SEGUEM_PERGUNTANDO`: dos motivos que sobraram, cada caminho que
 * uma decisão cita junto com a task sai do motivo e vira
 * `decisao-registrada-da-task`, agrupado pela decisão. Nunca sai: motivo de
 * integridade, `canonico-do-ciclo`, `caminho-clinico-fora-dos-outputs`
 * (D-VEGA37-40) e caminho das instruções de sessão (`instrucoes`,
 * D-VEGA37-45). Puro. Devolve `{ motivos, consentidos }`.
 */
export function consentidoPorDecisaoDaTask({ motivos = [], canonico, task, instrucoes = null }) {
  instrucoes = instrucoesOuTodas(instrucoes);
  const ficam = [];
  const consentidos = [];
  for (const m of motivos) {
    if (MOTIVOS_DE_INTEGRIDADE.includes(m.motivo) || MOTIVOS_QUE_NUNCA_REPETEM.includes(m.motivo)) {
      ficam.push(m);
      continue;
    }
    const restantes = [];
    const porDecisao = new Map();
    for (const c of m.caminhos) {
      const id = casaProtegido(c, instrucoes) ? null : decisaoQueCita(canonico, task, c);
      if (!id) restantes.push(c);
      else porDecisao.set(id, [...(porDecisao.get(id) ?? []), c]);
    }
    for (const [decisao, caminhos] of porDecisao) consentidos.push({ caso: CASOS.decisaoRegistradaDaTask, motivo: m.motivo, caminhos, decisao });
    if (restantes.length) ficam.push({ ...m, caminhos: restantes });
  }
  return { motivos: ficam, consentidos };
}

/**
 * Os registros que o `trazer` grava, um por item de `consentidos` de
 * `decidirNoTrazer` (mais os de `consentidoPorDecisaoDaTask`), e os que voltam
 * a perguntar. `canonico` é o TEXTO do canonico do HEAD; `contrato`, o TEXTO do
 * `contrato.md` da condução no HEAD. Casos do plano
 * (`instrucao-declarada-em-outputs`, `teste-que-acompanha-o-codigo`,
 * `tela-dos-steps`, e todo caso futuro) gravam pelo `gateDoPlano`: o corpo da
 * decisão que a linha `**Consentimentos:**` aponta ou, sem par, o padrão da
 * fábrica do `contrato` (origem `padrao-da-fabrica`); sem nenhum, voltam.
 * `decisao-registrada-da-task` grava o corpo exato da decisão que cita a task
 * e todos os caminhos dela (origem = o id da decisão); sem isso, volta.
 * `pergunta-repetida` grava o corpo da marca de origem (`origem`), que a casca
 * relê do git e confere pelo `gateDaMarcaDeOrigem`; sem origem, volta.
 * `sim-aprendido` (VEGA-39 T29) grava por `registroDoSimAprendido`, que cita o
 * sim que cobriu (`sim`, o resumo dele: origem = o id), com o gate do texto que
 * ele mesmo escreve; sem o sim (o `regravar-consentimentos` não o relê), volta.
 * Registro que não confere (`casoResolvido`) também volta. Puro.
 * Devolve `{ registros: [{ registro, decisao?, gate? }], voltam: [{ motivo, caminhos }] }`.
 */
export function registrosDoTrazer({ consentidos = [], canonico, contrato = null, ciclo, fase, task = null, tentativa = null, quem, quando }) {
  const registros = [];
  const voltam = [];
  for (const c of consentidos) {
    const volta = () => voltam.push({ motivo: c.motivo, caminhos: [...(c.caminhos ?? [])] });
    const comum = { ciclo, fase, caso: c.caso, quando, task, tipo: "trazer", motivo: c.motivo ?? null, caminhos: c.caminhos ?? [], tentativa: c.tentativa ?? tentativa };
    try {
      if (c.caso === CASOS.perguntaRepetida) {
        if (!/^[0-9a-f]{40}$/.test(c.origem ?? "") || !texto(c.sim)) {
          volta();
          continue;
        }
        const registro = casoResolvido({ ...comum, quem: c.quem ?? quem, sim: c.sim, origem: c.origem });
        registros.push({ registro });
        continue;
      }
      if (c.caso === CASOS.simAprendido) {
        if (!c.sim || typeof c.sim !== "object" || !texto(c.sim.id)) {
          volta();
          continue;
        }
        const registro = registroDoSimAprendido({ ciclo, fase, task, tipo: "trazer", motivo: c.motivo ?? null, caminhos: c.caminhos ?? [], quem, quando, sim: c.sim, tentativa: c.tentativa ?? tentativa });
        registros.push({ registro, gate: gateDoCorpo(registro.sim, `o sim aprendido ${c.sim.id}`, c.caso) });
        continue;
      }
      if (c.caso === CASOS.decisaoRegistradaDaTask) {
        const decisao = c.decisao ?? c.origem ?? null;
        const corpo = corpoDaDecisao(canonico, decisao);
        const caminhos = c.caminhos ?? [];
        if (!corpo || !caminhos.length || !caminhos.every((x) => citaTaskECaminho(corpo, task ?? "", x)) || !TASK_RE.test(task ?? "")) {
          volta();
          continue;
        }
        const gate = gateDoCorpo(corpo, `${decisao} no canonico do HEAD`, c.caso);
        registros.push({ registro: casoResolvido({ ...comum, quem, sim: corpo, origem: decisao }), decisao, gate });
        continue;
      }
      const plano = gateDoPlano(canonico, c.caso, { contrato });
      if (!plano) {
        volta();
        continue;
      }
      // D-VEGA19-39: o caso mapeado a uma decisão grava a origem = o id dela; o padrão, `padrao-da-fabrica`.
      registros.push({ registro: casoResolvido({ ...comum, quem, sim: plano.corpo, origem: plano.origem ?? plano.decisao }), decisao: plano.decisao, gate: plano.gate });
    } catch {
      volta();
    }
  }
  return { registros, voltam };
}

/** Os motivos do `trazer` somados aos casos que voltaram a perguntar, por motivo, sem caminho repetido. */
export function devolverAosMotivos(motivos = [], voltam = []) {
  const out = motivos.map((m) => ({ ...m, caminhos: [...m.caminhos] }));
  for (const v of voltam) {
    const ja = out.find((m) => m.motivo === v.motivo);
    if (ja) ja.caminhos = [...new Set([...ja.caminhos, ...v.caminhos])];
    else out.push({ motivo: v.motivo, caminhos: [...new Set(v.caminhos)] });
  }
  return out;
}

/**
 * Grava os registros de `registrosDoTrazer` por `gravarConsentimento`, com a
 * cerca da posse injetada. Caso do plano: o gate do plano. `pergunta-repetida`:
 * o corpo da marca `origem` relido do git agora, e o `gateDaMarcaDeOrigem`
 * sobre ele — texto de mensagem nunca entra. Devolve os `{ sha, registro }`.
 */
export function gravarRegistrosDoTrazer({ repo, registros = [], cerca, pecas = null, rodar = rodarGit, avisar = AVISO_PADRAO }) {
  const pc = pecas ?? pecasDoConsentimento(repo);
  const { phi, perguntas } = pc;
  const semFiltroDoProjeto = semFiltroDe(pc);
  // Confere todos antes de escrever o primeiro: recusa de um não deixa os outros pela metade.
  const preparados = registros.map(({ registro, gate, decisao = null }) => {
    if (registro.caso === CASOS.perguntaRepetida) {
      const corpo = simDoCorpo(rodar(repo, ["log", "-1", "--format=%b", registro.origem]));
      if (!corpo) throw new ErroPlano("origem-sem-sim", `${registro.origem.slice(0, 8)} sem corpo: sem sim de origem`);
      // A repetição herda a pergunta citada pela marca de origem; marca legada, o caminho antigo.
      const citada = perguntaCitadaDaMarca(repo, registro.origem, { rodar });
      if (citada) exigirPerguntaCitadaDaMarca({ repo, perguntas: registroDoConsentimento(pc, citada), pergunta_id: citada, ciclo: registro.ciclo, sha: registro.origem, rodar });
      const reg = citada ? { ...registro, citada } : registro;
      const conferido = conferirConsentimento({ registro: reg, gate: gateDaMarcaDeOrigem(corpo), phi, semFiltroDoProjeto, perguntas: citada ? perguntas : null, origem_resposta: "agente", ponteiro: citada });
      return { conferido, perguntas: citada ? perguntas : null };
    }
    if (typeof gate !== "function") throw new ErroPlano("sem-gate-do-plano", `${registro.caso} sem o gate do plano: nada gravado (fail-closed)`);
    // Padrão da fábrica, decisão do mapa e decisão registrada da task: não é resposta do operador (D-VEGA19-29/39/40).
    const conferido = conferirConsentimento({
      registro,
      gate,
      phi,
      semFiltroDoProjeto,
      perguntas,
      origem_resposta: ORIGEM_DO_PADRAO,
      ponteiro: `${PONTEIRO_DO_CONSENTIMENTO}${registro.origem ?? decisao ?? ORIGEM_DO_PADRAO}`,
    });
    return { conferido, perguntas };
  });
  if (typeof cerca !== "function") throw new ErroPlano("sem-cerca", "consentimento sem a cerca da posse: nada gravado");
  const gravados = preparados.map(({ conferido, perguntas: p }) => escreverConsentimento({ repo, conferido, perguntas: p, cerca, rodar }));
  // Peças com `phi` e sem `perguntas`: os casos do plano gravam só no git — avisa, nunca calado (D-VEGA19-48).
  avisarSemRegistro({ phi, perguntas, falha: pc.falha, casos: preparados.filter((x) => !x.perguntas).length, avisar });
  return gravados;
}
