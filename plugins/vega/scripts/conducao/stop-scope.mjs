/**
 * stop-scope.mjs — a tabela única motivo de parada → alcance (VEGA-38 T18, D-VEGA38-10).
 *
 * Alcances:
 *   - `task`        — a parada nomeia uma task: segura ela e as que dependem dela;
 *   - `cited`       — a pergunta lista tasks (ou as mudadas do plano): seguram as listadas e
 *                     as que dependem delas, que nunca abrem sem a resposta;
 *   - `publication` — segura só o que publica;
 *   - `all`         — atinge a condução inteira.
 *
 * Motivo sem linha é `all`, e o teste reprova motivo emitido sem linha. O alcance só vale em
 * ciclo do modo novo (a marca `Conducao: ciclo ramo maestra`, da T21); no modo antigo valem as
 * listas de antes, que saem desta mesma tabela pela coluna `legacy`: `holds` segura só a task,
 * `stops` para a fase, `null` não estava em lista nenhuma (para a fase).
 */
import { git } from "./git-exec.mjs";

export const SCOPES = Object.freeze(["task", "cited", "publication", "all"]);

const linhas = (scope, legacy, motivos) => motivos.map((m) => [m, Object.freeze({ scope, legacy })]);

export const STOP_TABLE = Object.freeze(
  Object.fromEntries([
    ...linhas("task", "holds", [
      "terceira-falha",
      "teto-de-falhas",
      "teto-de-falhas-ambiente",
      "prazo-vencido",
      "filha-esperando-clique",
      "estado-ilegivel",
      "abertura-sem-sessao",
      "trazida-sem-conferencia",
    ]),
    ...linhas("cited", "holds", ["conferencia-do-operador", "pergunta-da-filha", "task-sensivel"]),
    // Integridade do trazer que nomeia uma task, conflito, marcador, brief, tentativa e trazida.
    ...linhas("task", "stops", [
      "faixa-com-marca-da-conducao",
      "faixa-fora-do-marcador",
      "faixa-com-merge",
      "canonico-do-ciclo",
      "caminho-clinico-fora-dos-outputs",
      "link-simbolico",
      "revert-em-conflito",
      "trazer-exige-aprovacao",
      "consentimento-nao-gravado",
      "conflito",
      "trazida-ilegivel",
      "trazida-sem-revert",
      "juncao-repetida",
      "sem-trazida",
      "coberta-diverge-da-marca",
      "pergunta-sem-aviso",
      "tentativa-ja-existe",
      "tentativa-recusada-no-origin",
      "brief-sem-contrato",
      "brief-divergente-no-commit",
      "marcador-invalido",
      "sem-referencia-local",
      "referencia-ausente-no-origin",
      "merge-do-proprio-ramo-sem-avanco",
      "modo-dos-arquivos-ilegivel",
      "empurra-no-meio-sem-avanco-rapido",
      "pedido-ausente",
      "pedido-ilegivel",
      "pedido-inalcancavel",
      "pedido-de-outro-nonce",
      "pedido-recusado-no-origin",
      "pedido-em-atendimento",
      "atendido-por-outra",
      "atendido-recusado-no-origin",
    ]),
    ...linhas("task", null, [
      "filha-sumiu",
      "tentativa-sem-filha",
      "migration-fora-de-ordem",
      "migration-sem-dona",
      "define-a-parada",
      "aprovado-nao-confere",
      "approval-fora-do-rito",
      "base-do-marcador-fora-do-ramo",
      "carimbo-nao-aprova",
      "merge-do-main-exige-fast-forward",
      "ponta-diverge-do-aviso",
      "ponta-nao-descende-do-marcador",
      "sem-carimbo",
      "sem-trabalho",
      "trazido-sem-cherry-picked-from",
      "workstation",
    ]),
    ...linhas("cited", "stops", ["plano-mudou", "replano-repetido"]),
    // A ordem do banco (VEGA-38 T25): a espera segura a task; a migration sem publicação, só o que publica.
    ...linhas("task", null, ["ordem-do-banco"]),
    ...linhas("publication", "stops", ["migration-sem-publicacao"]),
    ...linhas("all", "stops", ["plano-sem-ordem-do-banco"]),
    ...linhas("publication", "stops", ["ci-vermelho", "publicacao", "publicacao-pendente", "publicacao-do-ciclo", "publicacao-recusada"]),
    // A rodada única (VEGA-38 T24): teste que também falha na última ponta verde.
    ...linhas("publication", null, ["ci-ambiente"]),
    // O laço da maestra (VEGA-38 T35): o que segura só a publicação, e o que devolve a task.
    ...linhas("publication", null, ["sem-rodada-verde", "carimbo-ilegivel", "carimbo-pendente", "migrations-ilegiveis", "banco-antes-da-tela", "banco-em-conflito-de-ordem", "banco-preso", "mescla-com-o-operador", "mescla-falta"]),
    ...linhas("task", null, ["migration-mista", "fora-do-plano", "juncao-em-curso", "juncao-adiada"]),
    // A publicação pendente do modo novo (VEGA-38 T55): o que espera resultado, registro ou o `MESCLAR`.
    ...linhas("publication", null, ["publicacao-sem-registro", "publicacao-sem-resultado", "sem-conferencia-verde", "aguardando-mesclar", "tela-antes-do-banco"]),
    ...linhas("publication", "stops", ["publicacao-falhou", "feita-sem-resultado"]),
    ...linhas("publication", "stops", ["publicacao-sem-comando", "publicacao-sem-sim", "rodada-ausente"]),
    ...linhas("task", "stops", ["sem-condutora"]),
    // Os achados do ensaio (VEGA-38 T59): a espera de outra fase, o vermelho que fase nenhuma conserta e a mista sem dona.
    ...linhas("task", null, ["dependencia-fora-da-linha"]),
    ...linhas("publication", null, ["ci-travado", "migration-mista-sem-task"]),
    ...linhas("all", null, ["laco-so-no-modo-novo", "laco-da-maestra-falhou"]),
    // O que diz respeito à condução inteira.
    ...linhas("all", "stops", [
      "plano-divergente",
      "copia-diverge-do-head",
      "conducao-viva",
      "adotar-ciclo",
      "autorizar-ciclo",
      "fase-autorizada-fora-do-plano",
      "fase-reaberta-sem-fechamento",
      "sem-saida",
      "passagem-sem-posse",
      "passagem-sem-fase-seguinte",
      "passagem-sem-confirmacao",
      "falha-de-arquivamento",
      "arvore-da-anterior-suja",
      "binario-ausente",
      "entrada-invalida",
      "modo-da-maestra",
      "niveis-nao-tres",
    ]),
    ...linhas("all", null, [
      "passagem-entregue",
      "passagem-entregue-sem-confirmacao",
      "passagem-epoca-subiu",
      "contexto-ausente",
      "herdeira-da-maestra",
      "linhagem-ausente",
      "maestra-ausente",
      "pedido-sem-pedinte",
      "pedinte-ausente",
      "pedinte-e-maestra",
      "teto-de-linhagem",
      "pre-voo",
    ]),
  ]),
);

const PESO = Object.freeze({ task: 0, cited: 1, publication: 2, all: 3 });

/** O alcance do motivo; `a+b` leva o mais largo, e motivo sem linha é `all`. */
export function scopeOf(motivo) {
  const partes = String(motivo ?? "").split("+").filter(Boolean);
  const um = (m) => (Object.hasOwn(STOP_TABLE, m) ? STOP_TABLE[m].scope : "all");
  return (partes.length ? partes : [""]).map(um).reduce((a, b) => (PESO[b] > PESO[a] ? b : a));
}

/** Os motivos com a coluna `legacy` pedida, na ordem da tabela. */
export const legacyMotives = (legacy) => Object.freeze(Object.keys(STOP_TABLE).filter((m) => STOP_TABLE[m].legacy === legacy));

export const NEW_MODE_SUBJECT = "Conducao: ciclo ramo maestra";

/** O ciclo é do modo novo? A marca da T21 no histórico do HEAD (a de outro ciclo não conta). */
export function isNewMode(repo, ciclo, { rodar = git } = {}) {
  const bruto = rodar(repo, ["log", "--fixed-strings", `--grep=${NEW_MODE_SUBJECT}`, "--format=%s%x1f%(trailers:key=Conducao-Ciclo-Id,valueonly,separator=%x2C)%x1e", "HEAD"]);
  return bruto.split("\x1e").some((registro) => {
    const [assunto, deQual = ""] = registro.replace(/^\n/, "").split("\x1f");
    return assunto === NEW_MODE_SUBJECT && (!deQual.trim() || deQual.trim() === ciclo);
  });
}

/** As tasks ainda não feitas que dependem, direta ou indiretamente, das presas. */
export function dependentsOf(plan, held, done = new Set()) {
  const alcancadas = new Set(held);
  const todas = [...(plan?.porId?.values() ?? [])];
  for (let cresceu = true; cresceu; ) {
    cresceu = false;
    for (const t of todas)
      if (!alcancadas.has(t.id) && !done.has(t.id) && t.deps.some((d) => alcancadas.has(d))) {
        alcancadas.add(t.id);
        cresceu = true;
      }
  }
  return [...alcancadas].filter((id) => !held.has(id));
}
