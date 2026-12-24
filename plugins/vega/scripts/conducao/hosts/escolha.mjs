/**
 * escolha.mjs — em que host a sessão roda e para onde a task abre (VEGA-43 T16, D-VEGA43-10, D-VEGA43-22).
 *
 * Duas leituras, separadas de propósito:
 *   - `hostAtual()` — onde ESTE processo roda, do `SISTOLI_HOST` do ambiente; só escolhe a escada de
 *     modelo do guard de despacho;
 *   - `hostDeDestino(ciclo, tipo)` — para onde a task abre, só da declaração do operador
 *     (`conducao.hosts`); nunca lê o ambiente, senão a condutora dentro de outro app herdaria o host
 *     e ignoraria a declaração.
 * Host fora do registro recusa com o motivo nas duas. Puro: não lê arquivo; quem chama traz a declaração.
 */
import { conferirCoordenada } from "../../coordenadas/coordenadas.mjs";
import { ErroPlano } from "../ler-plano.mjs";
import { hostAntigravity } from "./antigravity.mjs";
import { hostClaude } from "./claude.mjs";
import { hostOrca } from "./orca.mjs";

export const HOST_PADRAO = "claude";
/** O tipo de trabalho do executor cuja task não escreve classe (o `TIPO_DO_PAPEL.executor` da regra). */
const TIPO_SEM_CLASSE = "execucao_de_plano_revisado";

/**
 * O registro dos hosts: o adaptador da porta (`porta.mjs`) de quem a condução sabe abrir sessão;
 * `null` no host que só roda o processo (tem escada de modelo e gancho, e nada se abre nele).
 * O Orca vem antes do Claude porque a sessão dele leva também o sinal do Claude (`hostDoAmbiente`).
 * O `antigravity` declara `semPublicacao`: o `andar` recusa abrir nele task que publica (D-VEGA43-32).
 */
export const REGISTRO_DE_HOSTS = Object.freeze({ orca: hostOrca, antigravity: hostAntigravity, claude: hostClaude, cursor: null, codex: null, grok: null });

function exigirRegistrado(nome, origem, registro) {
  if (!Object.hasOwn(registro, nome))
    throw new ErroPlano("host-fora-do-registro", `host ${JSON.stringify(nome)} (${origem}) fora do registro de adaptadores de host (valem: ${Object.keys(registro).join(", ")})`);
}

/** Onde o processo roda: `SISTOLI_HOST`, senão o Claude. */
export function hostAtual(env = process.env, { registro = REGISTRO_DE_HOSTS } = {}) {
  const nome = typeof env.SISTOLI_HOST === "string" && env.SISTOLI_HOST.trim() ? env.SISTOLI_HOST.trim() : HOST_PADRAO;
  exigirRegistrado(nome, "SISTOLI_HOST", registro);
  return nome;
}

/** O host cujo próprio ambiente se reconhece em `env`, ou `null`: host adivinhado não vale (a marca o grava). */
export function hostDoAmbiente(env = process.env, { registro = REGISTRO_DE_HOSTS } = {}) {
  return Object.values(registro).find((h) => h?.presente?.(env))?.nome ?? null;
}

/**
 * O app em que a condutora roda e em que abre a herdeira pelo adaptador, ou `null`: aí a sessão de quem conduz
 * abre pela ferramenta do host padrão (D-VEGA43-22, D-VEGA43-35). Só o app do Antigravity conduz sem essa ferramenta.
 */
export function hostDaCondutora(env = process.env) {
  return env.SISTOLI_HOST?.trim() === "antigravity" ? "antigravity" : null;
}

const declarado = (mapa, chave) => (chave && mapa && Object.hasOwn(mapa, chave) ? mapa[chave] : undefined);

/**
 * Para onde a sessão abre: o host do tipo de trabalho, senão o do ciclo, senão `padrao` (o
 * `hostDaConducao` do projeto). O declarado tem de estar no registro e ter adaptador da porta.
 */
export function hostDeDestino(ciclo, tipo, { hosts = null, padrao = HOST_PADRAO, registro = REGISTRO_DE_HOSTS } = {}) {
  const doTipo = declarado(hosts?.tipo, tipo);
  const nome = doTipo ?? declarado(hosts?.ciclo, ciclo);
  if (nome === undefined) return padrao;
  const origem = doTipo === undefined ? `conducao.hosts.ciclo.${ciclo}` : `conducao.hosts.tipo.${tipo}`;
  exigirRegistrado(nome, origem, registro);
  if (!registro[nome]) throw new ErroPlano("host-sem-porta", `host ${JSON.stringify(nome)} (${origem}) não tem adaptador da porta: a condução não abre sessão nele`);
  return nome;
}

/**
 * O tipo de trabalho da task, como a `regraDoDespacho` o lê: o `tipoPorClasse` do projeto sobre a classe de
 * `o_que_toca` (`harness/C5`); sem classe escrita, o do executor. Coordenada fora da régua devolve `null`:
 * quem a recusa é a regra, que a confere em seguida.
 */
export function tipoDaTask(coordenadas, despacho) {
  if (coordenadas?.o_que_toca === undefined) return null;
  const r = conferirCoordenada("o_que_toca", coordenadas.o_que_toca, { especies: despacho?.especies });
  if (!r.ok) return null;
  const classe = r.caminho[2];
  return classe === undefined ? TIPO_SEM_CLASSE : (despacho?.tipoPorClasse?.[classe] ?? null);
}
