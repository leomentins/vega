/**
 * ler-plano.mjs — o único leitor do plano para todos os verbos da condução
 * (VEGA-22 T6).
 *
 * O plano que vale é o `canonico.md` no commit da marca de fase autorizada
 * (`git show <marca>:<caminho>`), nunca a árvore: a marca grava o blob no
 * trailer `Conducao-Plano`, e plano mudado depois — por filha ou por
 * `/replan` — só vale com nova autorização (ruling 2a e 11a do plan-review
 * v1). O formato do plano é do projeto (T20): o código do adaptador diz onde
 * o plano mora (`plano.raiz`/`plano.casa`) e o parseia (`plano.ler`: fases,
 * tasks, declarações da T5); daqui para baixo a regra é do núcleo, e o que o
 * plano não declara cai na leitura conservadora.
 */
import { TIERS, TIER_PADRAO, codigoDoAdaptador, codigoDoNucleo } from "./adaptador.mjs";
import { git as gitExec } from "./git-exec.mjs";
import { BOTOES } from "./botoes.mjs";
import { conferirCoordenadas } from "../coordenadas/coordenadas.mjs";
import { isNewMode } from "./stop-scope.mjs";

/** Erro de leitura do plano com código estável, para a ação `perguntar`. */
export class ErroPlano extends Error {
  constructor(codigo, mensagem) {
    super(mensagem);
    this.codigo = codigo;
  }
}

/** Saída crua (sem aparar), pelo executor único: com prazo e `git-prazo-estourado` no estouro (T17). */
export function git(repo, args) {
  return gitExec(repo, args, { cru: true });
}

/**
 * Estação de nome antigo → o valor de hoje (4-a da condução, D-VEGA26-21):
 * `maestra` é o nome antigo de `condutora`, a sessão que conduz a fase e faz
 * a task dela. O plano se lê normalizado, então plano congelado com `maestra`
 * e relido com `condutora` não muda de estação nem de classe.
 */
export const ESTACOES_LEGADAS = Object.freeze({ maestra: "condutora" });

/** A estação normalizada: o nome antigo vira o de hoje; o resto passa igual. */
export function normalizarEstacao(v) {
  return Object.hasOwn(ESTACOES_LEGADAS, v) ? ESTACOES_LEGADAS[v] : v;
}

/** Mesma regra do `plan-check` (`FECHA_FASE`): task que fecha fase não abre filha. */
const FECHA_FASE_RE = /\b(fechamento-de-fase|review-gate)\b/;
/**
 * `review-gate` só fecha a fase quando é o último da cadeia: com task da mesma
 * fase dependendo dele (UI-heavy: review-gate → live-ux-gate → fechamento), é
 * task comum. Sem isso a task do meio nunca abre e a fase dá `sem-saida`.
 */
const FECHAMENTO_DE_FASE_RE = /\bfechamento-de-fase\b/;
/**
 * Task de rodadas: uma marca de `marcasDeRodadas` do adaptador abrindo um
 * parêntese do `satisfies` (a marca é token `[a-z0-9-]`, conferido pelo
 * `validarCodigo` — nada a escapar).
 */
function deRodadas(satisfies, marcas) {
  return marcas.some((m) => new RegExp(`\\(${m}\\b`, "i").test(satisfies));
}
/**
 * Marcas entre parênteses do `satisfies` (`(fechamento-de-fase)`,
 * `(conferencia-do-operador)`…), minúsculas — todo token do parêntese, também
 * em `(review-gate, live-ux-gate)` ou `(a + b)`.
 */
const PARENTESE_RE = /\(([^()]*)\)/g;
const MARCA_RE = /^[a-z0-9][a-z0-9-]*$/;
function marcasDo(satisfies) {
  const tokens = [...satisfies.matchAll(PARENTESE_RE)].flatMap((m) => m[1].toLowerCase().split(/[\s,+;/]+/));
  return [...new Set(tokens.filter((x) => MARCA_RE.test(x)))];
}

/**
 * Tasks citadas em `**Inputs:**`, fora de crase (path citado não é dependência). No modo novo
 * (VEGA-38 T22, D-VEGA38-26) só conta o `T<k>` que abre um item da lista, não o do meio da frase.
 */
function tasksEmInputs(inputs, newMode = false) {
  if (newMode) {
    let plain = inputs.replace(/`[^`]*`/g, "");
    for (let previous = ""; previous !== plain; ) [previous, plain] = [plain, plain.replace(/\([^()]*\)/g, "")];
    return plain
      .split(/[·;,\n]| e /)
      .map((item) => /^\s*(?:[-*]\s+)?(T\d{1,3})\b/.exec(item)?.[1])
      .filter(Boolean);
  }
  return [...inputs.replace(/`[^`]*`/g, "").matchAll(/\bT\d{1,3}\b/g)].map((m) => m[0]);
}

/** Paths entre crases de um bullet (`**Outputs:**`). */
/** Os tokens de 7 a 40 hex do texto, sem repetição, na ordem; o `trazer` resolve cada um no git. */
export function pontasCitadas(valor) {
  return [...new Set([...String(valor ?? "").matchAll(/(?<![0-9a-zA-Z])[0-9a-f]{7,40}(?![0-9a-zA-Z])/g)].map((m) => m[0]))];
}

function pathsEntreCrases(valor) {
  return [...valor.matchAll(/`([^`\n]+)`/g)].map((m) => m[1].trim()).filter((v) => !/\s/.test(v));
}

/**
 * Comando da Verificação: o único trecho em crase da linha. Mais de um trecho
 * é prosa com comando dentro — fundir os trechos entregaria crase solta ao
 * `bash -c` do `conferir`, que a executaria como substituição de comando; sem
 * trecho único, `null` (o `conferir` recusa com `verificacao-ausente`).
 */
export function comandoDaVerificacao(valor) {
  // Crase escapada dentro do trecho é parte do comando, não o fim dele (D-VEGA38-26).
  const trechos = [...valor.matchAll(/(?<!\\)`((?:\\[\s\S]|[^`\\])+)`/g)];
  return trechos.length === 1 ? trechos[0][1] : null;
}

/**
 * Tier declarado (T30, D-VEGA29-15): o valor de `**Tier:**`, sem crase nem
 * caixa; ausente ⇒ `null`. Fora de `TIERS` vai a `invalidas`, como toda
 * declaração fora do vocabulário — nunca vira o default calado.
 */
function tierDeclarado(valor) {
  if (valor === undefined || valor === null) return null;
  const v = String(valor).replaceAll("`", "").trim().toLowerCase();
  return v || null;
}

/** Bullet de sim/não da task: só `sim` (sem crase, ponto nem caixa) liga. */
function bulletSim(valor) {
  return typeof valor === "string" && /^sim\.?$/i.test(valor.replaceAll("`", "").trim());
}

/**
 * Glob dos botões → RegExp: `**` qualquer profundidade, `*` um segmento.
 * Com `protegido` (VEGA-39 T11, §2.2#9), o modo das listas que negam
 * (`casaProtegido`): sem diferenciar caixa — o checkout do Windows e do macOS
 * não diferencia, e `.Husky/pre-commit` roda como `.husky/pre-commit` —, e
 * `dir/**` no fim casa também o próprio `dir` — o diretório nu, que no git é
 * link simbólico ou gitlink, ainda é o caminho que a lista protege. As listas
 * que liberam ficam no modo exato: ali a caixa trocada ou a raiz do módulo
 * casariam outro arquivo no Linux, e liberariam o que não foi citado (P21/P24
 * do ATRM-51).
 */
export function globParaRegex(glob, { protegido = false } = {}) {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (protegido && c === "/" && glob.slice(i + 1) === "**") {
      re += "(?:/.*)?";
      break;
    }
    if (c === "*" && glob[i + 1] === "*") {
      // `**/` casa zero ou mais diretórios; `**` no fim casa o resto.
      if (glob[i + 2] === "/") {
        re += "(?:.*/)?";
        i += 2;
      } else {
        re += ".*";
        i += 1;
      }
    } else if (c === "*") re += "[^/]*";
    else re += c.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`, protegido ? "iu" : "");
}

export function casaAlgum(caminho, globs, opcoes) {
  return globs.some((g) => globParaRegex(g, opcoes).test(caminho));
}

/**
 * O caminho na forma que o sistema de arquivos sem caixa enxerga: NFKC (o
 * sinal de Kelvin vira `K`, o s longo vira `s`) e caixa baixa, para casar como
 * o APFS e o NTFS abrem o arquivo.
 */
function formaSemCaixa(caminho) {
  return String(caminho).normalize("NFKC").toLowerCase();
}

/**
 * `casaAlgum` das listas que negam (o que segue perguntando, o que nunca
 * repete, as instruções de sessão, o que define a parada, o que o carimbo não
 * cobre): sem caixa, na forma normalizada, e com `dir/**` casando o próprio
 * `dir` (VEGA-39 T11, §2.2#9).
 */
export function casaProtegido(caminho, globs) {
  const opcoes = { protegido: true };
  return casaAlgum(caminho, globs, opcoes) || casaAlgum(formaSemCaixa(caminho), globs, opcoes);
}

/**
 * Classe da task na regra do conjunto pronto (T6 passo 4): `workstation` sai
 * como `parar`; `condutora` sai como `fazer-condutora` (a condutora executa na
 * worktree do ciclo, sem filha); `sensivel` (publicação ou caminho clínico)
 * pergunta antes de abrir; `fechamento` vira `fechar-fase`; `comum` abre direto.
 */
function classificar(t) {
  if (t.estacao === "workstation") return "workstation";
  if (t.estacao === "condutora") return "condutora";
  if (t.publicacao.length || t.protegida.length) return "sensivel";
  if (t.fechamento) return "fechamento";
  return "comum";
}

// D18a do operador (16/11/2026): o sim do ciclo cobre toda task sensível; pede o sim de novo
// (`task-sensivel`) só a que toca dado de paciente ou caminho clínico (`caminhosQuePerguntam` do
// adaptador) ou publica apagando ou alterando algo existente. Publicação só de acréscimo
// (migration aditiva, coluna nova, verbo novo) não pergunta — e só a anotação `**Publicação:**`
// que a declara aditiva a dispensa: calada ou genérica, pergunta (lado conservador). A task que só
// escreve num caminho protegido não clínico (migration, Edge Function), sem publicar, pergunta
// quando o texto dela apaga ou altera.
const PUBLICACAO_ADITIVA_DECLARADA = /\baditiv|\bacr[ée]scimo|s[óo] acrescenta/i;
const PUBLICACAO_QUE_ALTERA_DECLARADA = /destrutiv|\bapag|\baltera|\bsubstitu|\bremov/i;
const PUBLICACAO_QUE_ALTERA_NO_TEXTO =
  /\bDROP\b|\bRENAME\b|\bTRUNCATE\b|\bDELETE\s+FROM\b|\bUPDATE\s+\S+\s+SET\b|\bALTER\s+COLUMN\b|\bALTER\s+POLICY\b|\bREVOKE\b|destrutiv/i;

/** A linha `**Publicação:**` da task começa por `não`: a task declara que não publica. */
export function declaraQueNaoPublica(declarada) {
  return typeof declarada === "string" && /^\s*n[ãa]o\b/i.test(declarada);
}

/** O que a task cita quando `**Publicação:** sim` não nomeia verbo nenhum. */
export const PUBLICACAO_DECLARADA = "Publicação: sim";

/**
 * O que a task publica (VEGA-38 T11): o campo declarado é a fonte — `não` não publica, `sim, …`
 * publica, ainda que o texto não nomeie o verbo. Sem o campo (ou com outra forma, o lado
 * conservador), os verbos citados no texto, como antes.
 */
export function publicacaoDaTask(declarada, texto, verbos) {
  if (declaraQueNaoPublica(declarada)) return [];
  const citados = verbos.filter((p) => texto.includes(p));
  if (!citados.length && /^\s*sim\b/i.test(declarada ?? "")) return [PUBLICACAO_DECLARADA];
  return citados;
}

/**
 * A linha `**Publicação:**` põe a publicação no Pós-merge do fechamento do ciclo (`/close-cycle`),
 * fora da condução: "o push sai no Pós-merge do `/close-cycle`", "…; esta task não publica". Devolve
 * o texto declarado (o motivo que a conferência grava), ou null. A que publica "nesta task" não casa.
 * Hotfix conducao-paradas-evitaveis (LABS-24, D35/D36/D38): a task seguia `publicacao-pendente` e a
 * fase dela fora da herança pelo sim do ciclo, embora a publicação fosse do fechamento.
 */
export function publicacaoNoFechamento(declarada, verbos = []) {
  if (typeof declarada !== "string") return null;
  const d = declarada.trim();
  if (!d || declaraQueNaoPublica(d)) return null;
  // Sinal de publicação dentro da task veta (lado conservador: a dúvida pergunta).
  if (PUBLICA_NA_TASK.test(d)) return null;
  // Orações por `;` ou fim de frase. A que põe a publicação no fechamento é a afirmativa (sai/sobe no
  // Pós-merge); todo verbo de publicação da linha tem de estar nela, salvo quando ela retoma o verbo
  // pelo nome ("o push sai…", "o deploy sai…"): aí o verbo da oração anterior é o que ela adia.
  const oracoes = d.split(/;|\.\s/);
  const noFechamento = oracoes.filter((o) => SAI_NO_FECHAMENTO.test(o));
  const fimSemVerbo = TASK_NAO_PUBLICA_NO_FIM.test(d);
  if (!noFechamento.length && !fimSemVerbo) return null;
  const retoma = noFechamento.some((o) => RETOMA_O_VERBO.test(o));
  const comVerbo = oracoes.filter((o) => verbos.some((v) => o.includes(v)));
  if (comVerbo.some((o) => !noFechamento.includes(o) && !retoma)) return null;
  return d;
}
const PUBLICA_NA_TASK =
  /\bn(?:esta|essa)\s+(?:task|tarefa)\b|\bna\s+(?:pr[óo]pria\s+)?(?:task|tarefa)\b|\besta\s+(?:task|tarefa)\s+publica\b|\bagora\b|\bhoje\b|\bna\s+[TF]\d|\bneste\s+commit\b|\bna\s+confer[êe]ncia\b|\bdurante\b|\bantes\s+do\s+p[óo]s-merge|\bn[ãa]o\s+espera|\bsem\s+esperar|\bpela\s+(?:maestra|condutora|operária|operaria)\b/i;
const SAI_NO_FECHAMENTO = /\b(?:sai|saem|sobe|sobem|vai|v[ãa]o)\b[^;]*?\bno\s+p[óo]s-merge\s+do\s+`?\/?close-cycle\b/i;
const RETOMA_O_VERBO = /^\s*(?:e\s+)?(?:o|a)\s+(?:push|deploy|publica[çc][ãa]o)\s+(?:sai|sobe|vai)\b/i;
const TASK_NAO_PUBLICA_NO_FIM = /\besta\s+(?:task|tarefa)\s+n[ãa]o\s+publica\s*[.)]?\s*$/i;

/**
 * A linha `**Publicação:**` põe a publicação em OUTRA task do plano e fecha dizendo que esta não
 * publica: "a m08 e a m08b sobem na T15 (…); a m08c, escrita na T29 e publicada no Pós-merge depois
 * do `vercel --prod`; esta task não publica". Devolve o texto declarado (o motivo que a conferência
 * grava), ou null. Hotfix conducao-paradas-fabricadas (ATRM-60, D37): o veto `na T<k>` de
 * `publicacaoNoFechamento` derrubava a citação da task posterior, e a T14 parava em
 * `publicacao-pendente` sem publicar nada. Lado conservador, todas as condições:
 *   — a linha termina em "esta task não publica";
 *   — nenhum sinal de publicação dentro da task (`PUBLICA_NA_TASK`, menos o `na T<k>`);
 *   — toda task citada (`T<k>`) existe no plano (`ids`) e é outra, e há ao menos uma;
 *   — nada da task nem relativo a uma task citada ("desta migration", "depois da T2", "antes da T2"):
 *     a publicação tem de estar NA outra task, não em volta dela;
 *   — toda oração com verbo de publicação põe a publicação na outra task (`na`/`pela T<k>`) ou no
 *     Pós-merge.
 */
export function publicacaoEmOutraTask(declarada, verbos = [], id = null, ids = []) {
  if (typeof declarada !== "string" || !id) return null;
  const d = declarada.trim();
  if (!d || declaraQueNaoPublica(d) || !TASK_NAO_PUBLICA_NO_FIM.test(d)) return null;
  if (PUBLICA_NA_TASK_SALVO_OUTRA.test(d) || EM_VOLTA_DA_TASK.test(d)) return null;
  // Id com sufixo (`T15a`) entra inteiro: fora de `ids`, a linha pergunta.
  const citadas = [...d.matchAll(/\bT\d{1,3}[a-z]?\b/g)].map((m) => m[0]);
  if (!citadas.length || citadas.some((c) => c === id || !ids.includes(c))) return null;
  // Oração também em ", e"/", mas": o segundo verbo não pega carona no `na T<k>` do primeiro.
  const comVerbo = d.split(/;|\.\s|,\s*(?:e|mas)\s/).filter((o) => verbos.some((v) => o.includes(v)));
  if (comVerbo.some((o) => !NA_OUTRA_TASK.test(o) && !/\bp[óo]s-merge\b/i.test(o))) return null;
  return d;
}
const EM_VOLTA_DA_TASK =
  /\bdest[ae]s?\b|\b(?:depois|ap[óo]s|antes)\s+d[ao]s?\s+(?:T\d|commit|confer[êe]ncia|push|deploy)|\bp[óo]s-merge\s+d[ao]\s+(?:fase|task|tarefa)\b|\bem\s+seguida\b|\blogo\s+(?:ap[óo]s|depois)\b/i;
const NA_OUTRA_TASK = /\b(?:na|pela)\s+T\d/i;
// `PUBLICA_NA_TASK` sem o `na T<k>` (a task citada se confere à parte: outra, e no plano); `na F<n>` segue vetando.
const PUBLICA_NA_TASK_SALVO_OUTRA = new RegExp(PUBLICA_NA_TASK.source.replace("|\\bna\\s+[TF]\\d|", "|\\bna\\s+F\\d|"), "i");
if (PUBLICA_NA_TASK_SALVO_OUTRA.source === PUBLICA_NA_TASK.source) throw new Error("ler-plano: PUBLICA_NA_TASK sem o veto `na [TF]<n>` — conferir publicacaoEmOutraTask");

/**
 * A task publica DURANTE a condução: cita verbo de publicação e o plano não a põe no fechamento
 * (`publicacaoNoFechamento`) nem em outra task (`publicacaoEmOutraTask`). É o que a conferência, o
 * sim da publicação e a herança da fase leem; a classe e a sensibilidade seguem lendo `publicacao` inteira.
 */
export function publicaNaConducao(t) {
  return Boolean(t && t.publicacao.length > 0 && !t.publicacaoNoFechamento && !t.publicacaoEmOutraTask);
}

/**
 * Por que a task pede o sim de novo, mesmo coberta pelo sim do ciclo:
 * `caminho-clinico` · `publicacao-que-altera` · null (o sim do ciclo a cobre).
 */
export function simProprio({ clinica, publicacao, protegida = [], declarada, texto }) {
  if (clinica.length) return "caminho-clinico";
  // Caminho protegido que não é clínico (migration, Edge Function) é publicação em potência:
  // a task que só escreve a migration destrutiva, sem citar o verbo, também pergunta.
  if (!publicacao.length && !protegida.length) return null;
  const d = typeof declarada === "string" ? declarada : "";
  // `**Publicação:** não` diz que a task não publica, ainda que o texto cite o verbo ("não rodar db
  // push"): só o caminho protegido segue pelo texto.
  if (declaraQueNaoPublica(d)) return protegida.length && PUBLICACAO_QUE_ALTERA_NO_TEXTO.test(texto) ? "publicacao-que-altera" : null;
  // Alteração declarada vence: "aditiva; remove a coluna antiga" altera.
  if (PUBLICACAO_QUE_ALTERA_DECLARADA.test(d)) return "publicacao-que-altera";
  // "não aditiva" não é aditiva.
  if (/n[ãa]o\s+aditiv/i.test(d)) return "publicacao-que-altera";
  if (PUBLICACAO_ADITIVA_DECLARADA.test(d)) return null;
  if (publicacao.length) return "publicacao-que-altera";
  return PUBLICACAO_QUE_ALTERA_NO_TEXTO.test(texto) ? "publicacao-que-altera" : null;
}

/**
 * `**Coordenadas:**` da task (VEGA-39 T5): `estrago=… · etapa=… · quem_decide=… · o_que_toca=…`,
 * com ` · ` ou `,` entre os pares e o valor sem crase. Devolve `{ escritas }` se há bullet, e os
 * `motivos` da conferência do módulo das coordenadas; sem bullet, `null`.
 */
function coordenadasDaTask(bruto, especies) {
  if (bruto === undefined) return null;
  const limpo = String(bruto).trim().replace(/\.$/, "").replace(/`/g, "");
  const escritas = {};
  const motivos = [];
  for (const par of limpo.split(/\s*(?:·|,|;)\s*/).filter(Boolean)) {
    const m = /^([a-z_]+)\s*=\s*(\S+)$/.exec(par);
    if (!m) motivos.push(`par ilegível: ${JSON.stringify(par)}`);
    else escritas[m[1]] = m[2];
  }
  const r = conferirCoordenadas(escritas, { especies });
  return r.ok ? { escritas, caminhos: r.caminhos, motivos } : { escritas, caminhos: null, motivos: [...motivos, ...r.motivos] };
}

/**
 * `**Some do banco:**` (VEGA-38 T30): as entradas como o plano as escreve, entre crases (ou
 * separadas por `·`). A forma quem confere é o `plan-check`; o núcleo só mostra e compara o texto.
 */
function entradasQueSomem(field) {
  const text = String(field ?? "").trim();
  const quoted = [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1].trim());
  if (!quoted.length) return text.replace(/\.$/, "").split(/\s*[·;]\s*/).filter(Boolean);
  // O que sobrou fora das crases também vai para a pergunta: calado, ninguém o veria.
  const outside = text.replace(/`[^`]*`/g, " ").replace(/[\s·;,.]+/g, " ").trim();
  return outside ? [...quoted, outside] : quoted;
}

/** Operação em que o objeto fica: o gate pergunta de novo na publicação (a mesma leitura de `keepsObject`). */
const OBJECT_STAYS_RE = /^(?:retype|delete-rows)\s|^drop\s+(?:default|not-null)\s/;

/** O que some do banco no plano e ainda não foi mostrado num sim (`shown`: os nomes das marcas). */
export function namesNotShown(plano, shown = new Set()) {
  const seen = new Set(shown);
  const out = [];
  for (const f of plano?.fases ?? [])
    for (const id of f.tasks)
      for (const nome of plano.porId.get(id)?.someDoBanco ?? []) {
        if (seen.has(nome)) continue;
        seen.add(nome);
        out.push({ fase: f.id, task: id, nome });
      }
  return out;
}

/** Os campos da pergunta do sim do ciclo para os nomes `pending`; sem nomes, nenhum. */
export function namesQuestionFields(pending = []) {
  if (!pending.length) return {};
  const fases = [...new Set(pending.map((p) => p.fase))].map((fase) => ({
    fase,
    nomes: pending.filter((p) => p.fase === fase).map((p) => ({ nome: p.nome, perguntaNaPublicacao: OBJECT_STAYS_RE.test(p.nome) })),
  }));
  const porFase = fases.map((f) => `${f.fase}: ${f.nomes.map((n) => `\`${n.nome}\`${n.perguntaNaPublicacao ? " (pergunta de novo na publicação)" : ""}`).join(", ")}`);
  return { someDoBanco: fases, listaNaPergunta: `Some do banco — ${porFase.join("; ")}` };
}

/**
 * O que a pergunta mostra de `nome`: ele entre crases, no título, no contexto ou no texto da opção
 * que autoriza (`sim`). Comentário HTML não aparece na tela e não conta. Nome com crase dentro não se
 * delimita: nunca conta como mostrado.
 */
export function nameIsShown(abertura, sim, nome) {
  if (String(nome).includes("`")) return false;
  const visible = (abertura?.itens ?? []).flatMap((it) => [it?.titulo, it?.contexto, ...(it?.opcoes ?? []).map((o) => (String(o?.texto ?? "").trim() === sim ? o.texto : null))]);
  return visible.some((t) => typeof t === "string" && t.replace(/<!--[\s\S]*?(?:-->|$)/g, " ").includes(`\`${nome}\``));
}

/**
 * Plano parseado a partir do texto (puro — sem git). `codigo` é o código do
 * adaptador (`codigoDoAdaptador(repo)`); sem ele, o da árvore do núcleo.
 */
export function lerPlano(texto, codigo = codigoDoNucleo(), { newMode = false } = {}) {
  const { ciclo, rito = null, fases: phases, tasks, declaracoes: decl } = codigo.plano.ler(texto);
  // Tier (T30): da tarefa (`**Tier:**`), senão da fase (o heading, lido pelo adaptador como `tier`), senão `inherit`.
  const invalidasDeTier = [];
  const tierDaFase = new Map();
  for (const f of phases) {
    const v = tierDeclarado(f.tier);
    if (v && !TIERS.includes(v)) invalidasDeTier.push({ campo: "Tier", valor: `${f.id}: ${v}` });
    tierDaFase.set(f.id, v && TIERS.includes(v) ? v : null);
  }
  const larguraDeclarada = !decl.ausentes.some((a) => a.campo === "Largura do ciclo");

  const lista = [];
  for (const [i, t] of tasks.entries()) {
    const d = decl.porTask.get(t.id);
    const explicitas = tasksEmInputs(t.bullets.get("Inputs") ?? "", newMode);
    // Leitura conservadora: sem task em Inputs e sem independência declarada,
    // depende da anterior no §3.
    const deps = explicitas.length
      ? explicitas
      : d.independente || i === 0
        ? []
        : [tasks[i - 1].id];
    const texto = [t.title, ...t.bullets.values()].join("\n");
    const outputs = pathsEntreCrases(t.bullets.get("Outputs") ?? "");
    // `**Publicação:**` (T40, AC-VEGA20-20; VEGA-38 T11): a declaração é a fonte (`publicacaoDaTask`).
    const publicacao = publicacaoDaTask(t.bullets.get("Publicação"), texto, codigo.publicacao);
    // O verbo só na linha `**Publicação:**`: verbo nos Steps (ou em outro campo) diz que a task publica.
    const soNaLinha =
      publicacao.length > 0 &&
      !codigo.publicacao.some((p) => [t.title, ...[...t.bullets].filter(([k]) => k !== "Publicação").map(([, v]) => v)].join("\n").includes(p));
    const task = {
      id: t.id,
      titulo: t.title,
      fase: t.phase,
      deps,
      independente: d.independente,
      estacao: normalizarEstacao(d.estacao),
      posMerge: d.verificacaoPosMerge,
      // Ciclo sem ramo (`semRamo`, hotfix vega-conducao-sem-ramo): a operária empurra ao principal
      // dentro da task (`**Empurra no meio:** sim`), e a Verificação de task feita fora da condução
      // é dispensada quando ela vence (`**Verificação vence:** sim`). Ausente ⇒ false.
      // O adaptador que não as lê nas declarações as acha no bullet da task (`- **Empurra no meio:** sim`).
      empurraNoMeio: d.empurraNoMeio === true || bulletSim(t.bullets.get("Empurra no meio")),
      verificacaoVence: d.verificacaoVence === true || bulletSim(t.bullets.get("Verificação vence")),
      // O subject de commit da task (`**Commit:**`), quando o plano o declara: a task feita fora da condução se acha por ele.
      // Subject quebrado em linhas volta a ser uma só.
      commit: (t.bullets.get("Commit") ?? "").replace(/\s*\n\s*/g, " ").trim() || null,
      prazoMin: d.prazoMin ?? BOTOES.prazoPadraoMin,
      outputs,
      // Caminhos entre crases dos Steps: o `trazer` lê neles os segmentos de tela que a task muda (P21/P24).
      passos: pathsEntreCrases(t.bullets.get("Steps") ?? ""),
      // Pontas de commit (7 a 40 hex) que os Steps e os Outputs citam, em qualquer lugar do texto: o
      // `trazer` aceita, com `--aprovado`, a faixa que traz a ancestralidade de uma delas (D48a do ATRM-61).
      pontas: pontasCitadas(`${t.bullets.get("Steps") ?? ""}\n${t.bullets.get("Outputs") ?? ""}`),
      verificacao: comandoDaVerificacao(t.bullets.get("Verificação") ?? ""),
      fechamento: FECHA_FASE_RE.test(t.satisfiesRaw),
      // Task de rodadas (`marcasDeRodadas` do adaptador): A · B · C, uma tentativa por rodada.
      rodadas: deRodadas(t.satisfiesRaw, codigo.marcasDeRodadas),
      // Marcas do `satisfies`: a conferência do operador (T14) casa por elas com o adaptador.
      marcas: marcasDo(t.satisfiesRaw),
      publicacao,
      // A linha `**Publicação:**` como escrita: parte da identidade da publicação (VEGA-38 T67).
      publicacaoDeclarada: t.bullets.get("Publicação") ?? null,
      // Publicação do Pós-merge do fechamento (texto declarado), ou null: a conferência fecha
      // `nao-se-aplica` sem o sim do operador, com o motivo lido do plano.
      // Só quando o verbo vem da própria linha: verbo de publicação nos Steps (ou em outro campo) diz
      // que a task publica, e a linha que o põe no fechamento não a dispensa.
      publicacaoNoFechamento: soNaLinha ? publicacaoNoFechamento(t.bullets.get("Publicação"), codigo.publicacao) : null,
      // Publicação de outra task do plano (texto declarado), ou null: mesma regra do verbo fora da linha
      // (hotfix conducao-paradas-fabricadas, ATRM-60 D37).
      publicacaoEmOutraTask: soNaLinha
        ? publicacaoEmOutraTask(t.bullets.get("Publicação"), codigo.publicacao, t.id, tasks.map((x) => x.id))
        : null,
      protegida: outputs.filter((o) => casaProtegido(o, codigo.caminhosProtegidos)),
      someDoBanco: entradasQueSomem(t.bullets.get("Some do banco")),
      // Ocupa o recurso `banco` do ciclo (VEGA-38 T25): migration nos Outputs ou `**Receita:** migration`.
      migracao: outputs.some((o) => casaProtegido(o, codigo.migracoes ?? [])) || /\bmigration\b/i.test(t.bullets.get("Receita") ?? ""),
      simProprio: simProprio({
        clinica: outputs.filter((o) => casaProtegido(o, codigo.caminhosQuePerguntam ?? codigo.caminhosProtegidos)),
        publicacao,
        protegida: outputs.filter((o) => casaProtegido(o, codigo.caminhosProtegidos)),
        declarada: t.bullets.get("Publicação"),
        texto,
      }),
      tier: tierDaFase.get(t.phase) ?? TIER_PADRAO,
    };
    const tierDaTask = tierDeclarado(t.bullets.get("Tier"));
    if (tierDaTask && !TIERS.includes(tierDaTask)) invalidasDeTier.push({ campo: "Tier", valor: tierDaTask, task: t.id });
    else if (tierDaTask) task.tier = tierDaTask;
    const coord = coordenadasDaTask(t.bullets.get("Coordenadas"), codigo.especies);
    task.coordenadas = coord?.caminhos ?? null;
    if (coord && !coord.caminhos) invalidasDeTier.push({ campo: "Coordenadas", valor: coord.motivos.join("; "), task: t.id });
    lista.push(task);
  }
  const rebaixadas = lista.filter(
    (task, i) =>
      task.fechamento &&
      !FECHAMENTO_DE_FASE_RE.test(tasks[i].satisfiesRaw) &&
      lista.some((o) => o.fase === task.fase && o.deps.includes(task.id)),
  );
  for (const task of rebaixadas) task.fechamento = false;
  // Fase que ficaria sem fechamento nenhum guarda o último review-gate: plano
  // torto segue dando `sem-saida` alto, como antes, em vez de nunca encerrar.
  for (const fase of new Set(rebaixadas.map((t) => t.fase)))
    if (!lista.some((t) => t.fase === fase && t.fechamento)) rebaixadas.findLast((t) => t.fase === fase).fechamento = true;
  // A publicação posta em outra task precisa de dono: alguma task citada publica de fato (cita verbo e
  // não a empurra para outra task). Citada que não publica (`**Publicação:** não`, sem verbo, ou que
  // também diz "esta task não publica") deixaria a publicação sem dono: pergunta. A leitura é sobre a
  // marcação anterior a esta passada, para dois planos que se apontam caírem os dois.
  const porIdDaLista = new Map(lista.map((t) => [t.id, t]));
  const empurram = new Set(lista.filter((t) => t.publicacaoEmOutraTask).map((t) => t.id));
  const dono = (id) => (porIdDaLista.get(id)?.publicacao.length ?? 0) > 0 && !empurram.has(id);
  for (const task of lista)
    if (task.publicacaoEmOutraTask && ![...task.publicacaoEmOutraTask.matchAll(/\bT\d{1,3}[a-z]?\b/g)].some((m) => dono(m[0])))
      task.publicacaoEmOutraTask = null;
  for (const task of lista) task.classe = classificar(task);
  const plano = {
    ciclo,
    // O que o adaptador leu do plano para a regra própria da task (`regraDaTask`); o núcleo só repassa.
    rito,
    invalidas: [...decl.invalidas, ...invalidasDeTier],
    largura: larguraDeclarada ? decl.largura : BOTOES.larguraPadrao,
    larguraDeclarada,
    fases: phases.map((f) => ({
      id: f.id,
      modelo: f.model,
      tier: tierDaFase.get(f.id) ?? TIER_PADRAO,
      tasks: lista.filter((t) => t.fase === f.id).map((t) => t.id),
    })),
    tasks: lista,
    porId: new Map(lista.map((t) => [t.id, t])),
  };
  // O código que leu o plano viaja com ele, fora da enumeração (não entra em
  // JSON nem em comparação): quem compara dois planos lê as telas dele.
  Object.defineProperty(plano, "codigo", { value: codigo });
  return plano;
}

/** Código do adaptador que leu o plano; plano montado à mão cai no da árvore do núcleo. */
export function codigoDoPlano(plano) {
  return plano?.codigo ?? codigoDoNucleo();
}

/** Caminho do plano vivo do ciclo na árvore de um commit, onde o adaptador diz (`plano.raiz`/`plano.casa`). */
export function caminhoDoCanonico(repo, commit, ciclo, codigo = codigoDoAdaptador(repo)) {
  const arquivos = git(repo, ["ls-tree", "-r", "--name-only", commit, "--", codigo.plano.raiz]).split("\n");
  const casados = arquivos.filter((p) => p && codigo.plano.casa(p, ciclo));
  // Com `canonico.md` na pasta vale o antigo: um `plan.md` ao lado dele não é o plano (D-VEGA38-11).
  const antigos = casados.filter((p) => p.endsWith("/canonico.md"));
  const hits = antigos.length ? antigos : casados;
  if (hits.length !== 1)
    throw new ErroPlano(
      "canonico-ausente",
      `${hits.length} canonico(s) de ${ciclo} em ${commit} (esperado 1)`,
    );
  return hits[0];
}

/** Plano de um commit: caminho, blob e o plano parseado. */
export function lerPlanoNoCommit(repo, commit, ciclo) {
  const codigo = codigoDoAdaptador(repo);
  const caminho = caminhoDoCanonico(repo, commit, ciclo, codigo);
  const blob = git(repo, ["rev-parse", `${commit}:${caminho}`]).trim();
  const texto = git(repo, ["show", `${commit}:${caminho}`]);
  const plano = lerPlano(texto, codigo, { newMode: isNewMode(repo, ciclo) });
  // Ausente cai na leitura conservadora (T5); declarado fora do vocabulário
  // não: `Workstation` lido como `servidor` abriria filha onde a task não roda.
  if (plano.invalidas.length)
    throw new ErroPlano(
      "declaracao-invalida",
      plano.invalidas.map((d) => `${d.task ?? "§1.5"} ${d.campo}: ${d.valor}`).join(" · "),
    );
  if (plano.ciclo && plano.ciclo !== ciclo)
    throw new ErroPlano("ciclo-divergente", `canonico declara cycle: ${plano.ciclo}, pedido ${ciclo}`);
  return { caminho, blob, plano };
}

/**
 * Plano congelado na marca de autorização: lido do commit da marca e
 * conferido contra o blob do trailer `Conducao-Plano`. Marca sem trailer ou
 * com blob diferente do da própria árvore não autoriza plano nenhum.
 */
export function lerPlanoCongelado(repo, ciclo, marca) {
  if (!marca.plano)
    throw new ErroPlano("marca-sem-plano", `autorização de ${marca.fase} (${marca.sha}) sem trailer Conducao-Plano`);
  const lido = lerPlanoNoCommit(repo, marca.sha, ciclo);
  if (lido.blob !== marca.plano)
    throw new ErroPlano(
      "plano-divergente",
      `autorização de ${marca.fase} (${marca.sha}) grava Conducao-Plano ${marca.plano}, a árvore dela tem ${lido.blob}`,
    );
  return lido;
}

/**
 * O plano com as dependências que as marcas gravaram (`Conducao: T<k> dependencia`, VEGA-38 T22):
 * passam a contar como declaradas. A que fecharia um ciclo de dependências fica de fora.
 */
export function withMarkedDependencies(plano, marks) {
  const found = marks.filter((m) => m.tipo === "dependencia" && plano.porId.has(m.task) && plano.porId.has(m.origem));
  if (!found.length) return plano;
  const byId = new Map([...plano.porId].map(([id, t]) => [id, { ...t, deps: [...t.deps] }]));
  const reaches = (from, to, seen = new Set()) =>
    from === to || (!seen.has(from) && Boolean(seen.add(from)) && (byId.get(from)?.deps ?? []).some((d) => reaches(d, to, seen)));
  for (const m of found) if (!reaches(m.origem, m.task) && !byId.get(m.task).deps.includes(m.origem)) byId.get(m.task).deps.push(m.origem);
  const out = { ...plano, tasks: plano.tasks.map((t) => byId.get(t.id)), porId: byId };
  Object.defineProperty(out, "codigo", { value: plano.codigo });
  return out;
}

/** Tasks que mudaram de classe entre dois planos (inclui as que nasceram ou sumiram). */
export function tasksQueMudaramDeClasse(antigo, novo) {
  const ids = [...new Set([...antigo.porId.keys(), ...novo.porId.keys()])];
  const out = [];
  for (const id of ids) {
    const de = antigo.porId.get(id)?.classe ?? null;
    const para = novo.porId.get(id)?.classe ?? null;
    if (de !== para) out.push({ task: id, de, para });
  }
  return out;
}
