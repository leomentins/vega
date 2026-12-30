/**
 * verbos.mjs — a política dos verbos da condução (VEGA-29 T8).
 *
 * O que `trazer`, `conferir-carimbo`, `registrar-conferencia` (com o modo da
 * maestra e o manual) e o rito de rodadas decidem, sem git: recebem o que a
 * casca de I/O (`git-conducao.mjs`) leu e devolvem a pergunta, o erro
 * (`ErroPlano`) ou o que gravar. O que só o git responde chega como valor ou
 * como função injetada (`descende`, `blob`, `approval`…), chamada no mesmo
 * ponto em que a casca a chamava — a ordem das recusas é o contrato. Subiu
 * como estava na T8; a T14 generalizou o rito de rodadas na conferência do
 * operador (§ conferência do operador).
 */
import { MARCA_DA_CONFERENCIA, PAPEL_DA_DISPENSA, TRAILER_DA_DISPENSA, codigoDoNucleo } from "./adaptador.mjs";
import { ErroPlano, casaAlgum, casaProtegido, publicaNaConducao } from "./ler-plano.mjs";
import { perguntar as construirPergunta } from "./pergunta.mjs";
import { CASOS, SETTINGS_DO_HOST, conferirPeloSimAgora, definemAParadaDe, migrationRenumerada } from "./consentimento.mjs";
import { ACAO_DA_VOLTA as VOLTA_DA_CALIBRACAO } from "./calibracao.mjs";
import { hostDoAmbiente } from "./hosts/escolha.mjs";
import { createRequire } from "node:module";

const { parsePhaseCommit, sameCycle } = createRequire(import.meta.url)("../../hooks/lib/phase-commit-regex.js");

export const TASK_RE = /^T\d{1,3}$/;

/**
 * Re-plano de ruling do `/replan` (F4.17): subject
 * `<ciclo>-F<n>/D-<CICLO>-<N> — re-plano de <alvo>: …`, reconhecido pelo
 * `phase-commit-regex.js` do harness, do mesmo ciclo. Devolve o id do ruling
 * ou null. `reconhecer` existe para a contraprova (regex desligado ⇒ null).
 * Lido pela herança da autorização (`conducao.mjs`) e pela rodada B por re-plano.
 */
export function rulingDoReplano(subject, ciclo, reconhecer = parsePhaseCommit) {
  const p = reconhecer(subject);
  if (!p || !p.ruling || !sameCycle(p.cycleId, ciclo)) return null;
  return p.description.startsWith(`${p.ruling} — re-plano de `) ? p.ruling : null;
}

// ── o re-plano que segue sozinho (T43, D-VEGA19-53) ─────────────────────────

/** O trailer do commit do `/replan` com o motivo do re-plano: `<tipo>:<chave>`. */
export const TRAILER_REPLANO_MOTIVO = "Replano-Motivo";
/**
 * O trailer do commit do re-plano que nasceu de uma resposta do operador: o id da pergunta
 * registrada (`p-…`) cuja resposta pediu o re-plano. Com ele, a mesma resposta vale como o sim da
 * fase sob o plano novo (`autorizar-pela-resposta`), sem a segunda pergunta `plano-mudou`
 * (hotfix conducao-corta-paradas-de-regra; memória `replano-pede-o-sim-da-fase-na-mesma-pergunta`).
 */
export const TRAILER_REPLANO_PERGUNTA = "Replano-Pergunta";
/** Os tipos de motivo que o re-plano sozinho aceita. */
export const TIPOS_DE_MOTIVO = Object.freeze(["ci", "revisao", "operaria", "escopo"]);
const MOTIVO_RE = new RegExp(`^(${TIPOS_DE_MOTIVO.join("|")}):([a-z0-9][a-z0-9._-]{0,63})$`);
/** Tasks novas, além do fechamento, que o re-plano sozinho admite (limiar deduzido, sob observação). */
export const TASKS_NOVAS_DO_REPLANO = 2;
/** Estações cuja task nova mexe na proposta do ciclo ou fora do servidor. */
const ESTACOES_QUE_PERGUNTAM = Object.freeze(["condutora", "workstation"]);
/** Steps que mesclam, fecham ou reabrem a proposta do ciclo. */
const MEXE_NA_PROPOSTA_RE =
  /\bgh\s+pr\s+(?:merge|close|reopen)\b|\b(?:mescl|merg|fech|reabr)\w*\s+(?:a\s+|o\s+)?(?:proposta|PR|pull\s+request)\b/i;

/** O motivo `{ tipo, chave }` de um trailer `Replano-Motivo`, ou null fora da forma. */
export function motivoDoReplano(valor) {
  const m = MOTIVO_RE.exec(String(valor ?? "").trim());
  return m ? { tipo: m[1], chave: m[2] } : null;
}

/**
 * O bloco de uma task no texto do canonico: do heading `#### <id> ` até o heading seguinte
 * (`####`, `###` ou `##`). Sem o heading ⇒ "".
 */
export function blocoDaTask(texto, id) {
  const linhas = String(texto ?? "").split("\n");
  const i = linhas.findIndex((l) => l.startsWith(`#### ${id} `) || l === `#### ${id}`);
  if (i < 0) return "";
  const fim = linhas.findIndex((l, j) => j > i && /^#{2,4}\s/.test(l));
  return linhas.slice(i, fim < 0 ? linhas.length : fim).join("\n");
}

/**
 * O re-plano dentro da fase que segue sem perguntar ao operador (D-VEGA19-53). Pura: o que só a
 * casca lê chega por parâmetro. `de`/`para` são os planos (congelado e do HEAD), `fase` a fase em
 * curso ou reaberta (`{ id, tasks }`), `replanos` os commits que mexeram no canonico desde a
 * autorização (`{ sha, subject, motivo }`, `motivo` = o valor do trailer `Replano-Motivo`),
 * `anteriores` os re-planos anteriores do ciclo (`{ sha, motivo }`). Opções: `ciclo` e `reconhecer`
 * (o ruling do subject), `diferencaDoPlano`, `mudancasQuePerguntam` e `mudancasDeAlcance` (de `conducao.mjs`),
 * `aditiva(m)` (a mudança sensível aditiva na ordem, que não conta), `trazidas` (ids da fase com
 * trazida sem conferência), `textoDaTask(id)` (o bloco da task no canonico do HEAD) e `restrita`
 * (a linha `**Consentimentos:**` devolve o caso à pergunta).
 *
 * Devolve `{ sozinho, motivo, porque }`: `motivo` é o `<tipo>:<chave>` dos re-planos (vários,
 * separados por vírgula); `porque` é null quando segue sozinho, senão o primeiro que falhou —
 * `sem-motivo` (commit sem o trailer: o comportamento de hoje), `sem-ruling`, `task-sumiu`,
 * `fase-nova`, `fora-da-fase`, `tasks-demais`, `sim-proprio`, `mudanca-de-classe`, `proposta`, `alcance`,
 * `trazida-pendente`, `restricao` ou, por último, `replano-repetido` (a chave já apareceu num
 * re-plano anterior do ciclo).
 */
export function replanoSozinho({ de, para, fase, replanos, anteriores = [] }, opcoes = {}) {
  const { ciclo = null, reconhecer = parsePhaseCommit, diferencaDoPlano, mudancasQuePerguntam, mudancasDeAlcance = null, aditiva = () => false, trazidas = [], textoDaTask = () => "", restrita = false } = opcoes;
  const nao = (porque, motivo = null) => ({ sozinho: false, motivo, porque });
  if (!Array.isArray(replanos) || !replanos.length || !de || !para || !fase) return nao("sem-motivo");
  const motivos = replanos.map((c) => motivoDoReplano(c.motivo));
  if (motivos.some((m) => !m)) return nao("sem-motivo");
  const motivo = [...new Set(motivos.map((m) => `${m.tipo}:${m.chave}`))].join(",");
  if (!replanos.every((c) => rulingDoReplano(c.subject ?? "", ciclo, reconhecer))) return nao("sem-ruling", motivo);
  const diferenca = diferencaDoPlano(de, para);
  if (diferenca.some((d) => d.mudou === "sumiu")) return nao("task-sumiu", motivo);
  const fasesDe = new Set(de.fases.map((f) => f.id));
  if (para.fases.some((f) => !fasesDe.has(f.id))) return nao("fase-nova", motivo);
  const daFase = (t) => !t || t.fase === fase.id;
  if (!diferenca.every((d) => para.porId.get(d.task)?.fase === fase.id && daFase(de.porId.get(d.task)))) return nao("fora-da-fase", motivo);
  const nascidas = diferenca.filter((d) => d.mudou === "nasceu").map((d) => para.porId.get(d.task));
  if (nascidas.filter((t) => !t.fechamento).length > TASKS_NOVAS_DO_REPLANO) return nao("tasks-demais", motivo);
  const tocadas = diferenca.map((d) => para.porId.get(d.task));
  if (tocadas.some((t) => t.simProprio)) return nao("sim-proprio", motivo);
  // O fechamento novo da fase é parte do re-plano que a regra admite: nasce com a classe dele.
  const fechamentoNovo = (m) => m.de === null && m.para === "fechamento" && Boolean(para.porId.get(m.task)?.fechamento) && !de.porId.has(m.task);
  if (mudancasQuePerguntam(de, para).some((m) => !aditiva(m) && !fechamentoNovo(m))) return nao("mudanca-de-classe", motivo);
  if (nascidas.some((t) => ESTACOES_QUE_PERGUNTAM.includes(t.estacao))) return nao("proposta", motivo);
  // Bloco que não se lê não prova que a task deixa a proposta em paz: pergunta.
  if (tocadas.some((t) => { const b = textoDaTask(t.id); return !b || MEXE_NA_PROPOSTA_RE.test(b); })) return nao("proposta", motivo);
  // Task que já existia e troca Outputs (libera o trazer), Verificação (quem conduz a executa) ou estação: pergunta.
  if (typeof mudancasDeAlcance !== "function" || mudancasDeAlcance(de, para).some((id) => de.porId.has(id) && para.porId.has(id))) return nao("alcance", motivo);
  if (trazidas.length) return nao("trazida-pendente", motivo);
  if (restrita) return nao("restricao", motivo);
  const vistas = new Set(anteriores.map((a) => motivoDoReplano(a.motivo)?.chave).filter(Boolean));
  if (motivos.some((m) => vistas.has(m.chave))) return nao("replano-repetido", motivo);
  return { sozinho: true, motivo, porque: null };
}

export function exigir(cond, codigo, msg) {
  if (!cond) throw new ErroPlano(codigo, msg);
}

/** `acao` e `motivo` por último: campo `acao` do chamador nunca mascara a pergunta. Sai pelo construtor único (T12). */
export function perguntar(motivo, campos = {}) {
  return construirPergunta({ ...campos, acao: "perguntar", motivo });
}

// ── trazer ───────────────────────────────────────────────────────────────────

/** Paths do diff fora do que a task declara em `**Outputs:**` (exato, ou dentro de um diretório declarado). */
export function foraDosOutputs(caminhos, outputs) {
  return caminhos.filter((c) => !outputs.some((o) => c === o || c.startsWith(o.endsWith("/") ? o : `${o}/`)));
}

/**
 * Segmentos de tela clínica que os Steps nomeiam (P21/P24 do ATRM-51): o
 * diretório citado, ou o diretório do arquivo citado, desde que ele mesmo
 * fique dentro de `telasProtegidasDosSteps` do adaptador (`codigo`; sem ele, o
 * da árvore do núcleo) — a raiz do módulo, ou um arquivo direto nela, nunca é
 * segmento.
 */
export function segmentosDosSteps(passos = [], codigo = codigoDoNucleo()) {
  const out = [];
  for (const p of passos) {
    const s = p.replace(/\/+$/, "");
    const base = s.split("/").at(-1) ?? "";
    const seg = /\.[A-Za-z0-9]+$/.test(base) ? s.slice(0, s.lastIndexOf("/")) : s;
    if (seg && casaAlgum(seg, codigo.telasProtegidasDosSteps)) out.push(seg);
  }
  return [...new Set(out)];
}

/**
 * O que, no diff da filha, para o trazer (D-VEGA20-26): só o caminho clínico
 * fora dos `**Outputs:**` da task (`caminho-clinico-fora-dos-outputs`) e o
 * que define as paradas que ficam (`define-a-parada`, mesmo declarado). Hook,
 * superfície de instrução, `settings*.json` e o canonico do ciclo deixam de
 * parar, dentro ou fora dos Outputs: o que vem de fora vai ao relato
 * (`foraDosOutputs`) e o canonico à parte (`canonicoAlterado`). O dado de
 * paciente no conteúdo fica com o gate PHI do commit da operária, no escopo
 * que o projeto dá a ele, e com a conferência do relato.
 * Caminho clínico e tela dos Steps vêm do código do adaptador (`codigo`, T20).
 */
export function motivosParaPerguntar(args) {
  return decidirNoTrazer(args).motivos;
}

/**
 * Dado de teste que não é código: `*.json` ou `*.md` sob uma pasta
 * `__tests__/fixtures/`, fora da declaração de adaptador de um dublê
 * (`.altair/`, `.vega/`) (D-VEGA19-42). Só ele sai das superfícies de
 * instrução, e nunca dentro de pasta que o host carrega inteira
 * (as pastas `rules`, `agents`, `commands` e `workflows` de uma pasta
 * oculta da raiz) nem com nome `SKILL.md`;
 * `*.mjs`, `*.js`, `*.cjs` e o resto da pasta seguem — o dublê
 * executável roda nos testes da condutora e do CI, com a credencial do banco
 * do harness, e o plano que o muda o lista nos Outputs.
 */
export function ehDadoDeFixture(caminho) {
  const c = String(caminho ?? "");
  // A declaração de adaptador de um dublê (`.altair/`, `.vega/`) escolhe o código que roda: segue.
  if (!/(^|\/)__tests__\/fixtures\/.+\.(json|md)$/.test(c) || /\/__tests__\/fixtures\/(.+\/)?\.(altair|vega)\//.test(`/${c}`)) return false;
  // Pasta que o host carrega inteira (regras, agentes, comandos, workflows) lê a fixture
  // como instrução, em qualquer profundidade; `SKILL.md` em qualquer lugar também: segue.
  if (/^\.[^/]+\/(rules|agents|commands|workflows)\//.test(c) || /(^|\/)SKILL\.md$/.test(c)) return false;
  return true;
}

/**
 * `motivosParaPerguntar` com o que deixou de perguntar por consentimento
 * (VEGA-37 T19) e o que vai ao relato (D-VEGA20-26):
 * `{ motivos, consentidos, foraDosOutputs, canonicoAlterado }`. Cada
 * consentido é `{ caso, motivo, caminhos }` de `consentimento.mjs` — a casca
 * de I/O grava o registro por `gravarConsentimento`. Segue sem pergunta a tela
 * dos Steps (caminho clínico que os Steps nomeiam, registrada), o motivo já
 * respondido na fase (`consentimentos` + `fase`, pergunta repetida) e, depois
 * dela, o motivo que o sim aprendido ou a regra de nascença cobre
 * (`conferirPeloSimAgora`, VEGA-39 T29, D-VEGA39-32): `coordenadas` da task
 * (`lerPlano`), `publicacao` (a task cita publicação), `instrucoes` do
 * adaptador e `conferirSim` (o leitor síncrono do sim, `simDoProjeto`). As
 * exclusões são as da T10 (motivo que nunca repete, caminho que segue
 * perguntando, instrução de sessão, médico, tela, o que não volta sem sim pelo
 * nome, leitor ausente ou que lança); `define-a-parada` de caminho que casa
 * a lista do que define a parada pergunta sempre (D-VEGA39-38: nem a pergunta
 * repetida, nem a nascença, nem sim algum o dispensam), e o de outro caminho
 * entra como qualquer motivo (D-VEGA39-33); o da falha fechada do adaptador
 * sem a lista nunca segue. O casamento do que define a parada e dos caminhos
 * protegidos é o `casaProtegido` (a caixa trocada não escapa do motivo). O
 * caminho clínico nunca segue (`MOTIVOS_QUE_NUNCA_REPETEM`).
 * `foraDosOutputs` são os caminhos da faixa fora dos Outputs, sem o canonico;
 * `registraAParada(caminho)` diz se o diff de um `settings*.json` registra o
 * gate de publicação (a casca lê o diff; sem ela, nenhum registra). O que
 * define a parada é a união do motor com o `definemAParada` do `codigo`;
 * `codigo` sem a lista para a faixa inteira, com o porquê no stderr.
 * `derivadoDaTask(caminho)` diz se um caminho clínico fora dos Outputs só
 * acompanha o que a própria faixa mudou (o `derivadoDaTask` do adaptador, que
 * a casca chama com o antes e o depois do arquivo): ele deixa de perguntar e
 * vai ao relato (`foraDosOutputs`) e a `derivados`. Erro nele ⇒ pergunta.
 * `consertoDeMigration(caminho)` (D56a do ATRM-60) diz se o caminho clínico é
 * conserto, sob carimbo que aprova, de migration do ciclo ainda não publicada
 * (`consertoDeMigrationDoCiclo`, medido pela casca): vira o consentido
 * `conserto-de-migration-do-ciclo` e vai a `consertadas`. Erro nele ⇒ pergunta.
 * `criadaNaFaixa(caminho)` (hotfix conducao-paradas-fabricadas, ATRM-60 D39/D41)
 * diz se a tentativa criou o caminho (ausente no marcador, presente na ponta):
 * a migration declarada nos Outputs e criada com timestamp maior e o mesmo nome
 * (`migrationRenumerada`) vira o consentido `migration-renumerada` e vai a
 * `renumeradas` (`{ caminho, declarada }`), desde que `declaradaAusente(declarada)`
 * diga que a declarada não existe no marcador nem na ponta. Erro em qualquer
 * dos dois ⇒ pergunta.
 */
export function decidirNoTrazer({ caminhos, canonico, outputs, passos = [], codigo = codigoDoNucleo(), consentimentos = [], ciclo = null, fase = null, coordenadas = null, publicacao = false, instrucoes = null, conferirSim = null, registraAParada = () => false, derivadoDaTask = () => false, consertoDeMigration = () => false, criadaNaFaixa = () => false, declaradaAusente = () => false }) {
  const motivos = [];
  const consentidos = [];
  // D-VEGA20-26: o que define as paradas que ficam conta como publicação, mesmo declarado nos Outputs.
  // A lista é a do motor somada à do adaptador (`definemAParadaDe`); adaptador sem ela ⇒ toda a faixa
  // para por `define-a-parada` (falha fechada), nunca a lista vazia.
  let definem = null;
  let semLista = null;
  try {
    definem = definemAParadaDe(codigo);
  } catch (e) {
    semLista = e.message;
  }
  if (definem === null) {
    process.stderr.write(`conducao: ${semLista} — o trazer para a faixa inteira por define-a-parada\n`);
    motivos.push({ motivo: "define-a-parada", caminhos: [...caminhos], semLista: true });
  }
  else {
    const daParada = caminhos.filter((c) => casaProtegido(c, definem) || (casaProtegido(c, SETTINGS_DO_HOST) && registraAParada(c)));
    if (daParada.length) motivos.push({ motivo: "define-a-parada", caminhos: daParada });
  }
  const segmentos = segmentosDosSteps(passos, codigo);
  const foraDeclarados = foraDosOutputs(caminhos.filter((c) => casaProtegido(c, codigo.caminhosProtegidos)), outputs);
  const daTela = (c) =>
    casaAlgum(c, codigo.telasProtegidasDosSteps) && !casaAlgum(c, codigo.foraDasTelasDosSteps) && segmentos.some((s) => c.startsWith(`${s}/`));
  const pelaTela = foraDeclarados.filter(daTela);
  // Derivado da faixa (hotfix vega-digital-do-mapa-de-telas): o adaptador confere o conteúdo; falha ⇒ pergunta.
  const derivados = foraDeclarados.filter((c) => !daTela(c) && derivadoSemErro(derivadoDaTask, c));
  // Migration declarada, criada com timestamp maior e o mesmo nome (ATRM-60 D39/D41); falha ⇒ pergunta.
  const renumeradas = foraDeclarados
    // Só migration do adaptador chega aos predicados: cada um custa processos git por caminho.
    .filter((c) => !daTela(c) && !derivados.includes(c) && casaAlgum(c, codigo.migracoes ?? []))
    .map((c) => ({
      caminho: c,
      declarada: migrationRenumerada({ caminho: c, migracoes: codigo.migracoes ?? [], outputs, caminhos, criada: predicadoSemErro(criadaNaFaixa, c, "criadaNaFaixa") }),
    }))
    // A declarada não existe nem antes nem depois da tentativa: se existe, a nova é DDL além do plano.
    .filter((r) => r.declarada && predicadoSemErro(declaradaAusente, r.declarada, "declaradaAusente"));
  const renumerado = (c) => renumeradas.some((r) => r.caminho === c);
  // Conserto de migration do ciclo (D56a do ATRM-60): a casca mede no git e no carimbo; falha ⇒ pergunta.
  const consertadas = foraDeclarados.filter((c) => !daTela(c) && !derivados.includes(c) && !renumerado(c) && predicadoSemErro(consertoDeMigration, c, "consertoDeMigration"));
  const clinicos = foraDeclarados.filter((c) => !daTela(c) && !derivados.includes(c) && !renumerado(c) && !consertadas.includes(c));
  if (pelaTela.length) consentidos.push({ caso: CASOS.telaDosSteps, motivo: "caminho-clinico-fora-dos-outputs", caminhos: pelaTela });
  if (consertadas.length) consentidos.push({ caso: CASOS.consertoDeMigrationDoCiclo, motivo: "caminho-clinico-fora-dos-outputs", caminhos: consertadas });
  if (renumeradas.length) consentidos.push({ caso: CASOS.migrationRenumerada, motivo: "caminho-clinico-fora-dos-outputs", caminhos: renumeradas.map((r) => r.caminho) });
  if (clinicos.length) motivos.push({ motivo: "caminho-clinico-fora-dos-outputs", caminhos: clinicos });
  // Pergunta repetida (o mesmo motivo já respondido pelo operador nesta fase) e, depois dela, o sim
  // aprendido (VEGA-39 T29): uma conferência só, com as exclusões da T10. O caminho clínico nunca segue
  // (`MOTIVOS_QUE_NUNCA_REPETEM`); `define-a-parada` de caminho da lista pergunta sempre (D-VEGA39-38,
  // a lista vai à conferência), o de outro caminho segue como qualquer motivo (D-VEGA39-33), e o da
  // falha fechada do adaptador sem a lista (`semLista`) pergunta sempre.
  const ficam = [];
  for (const m of motivos) {
    if (!fase || m.semLista) {
      ficam.push(semMarca(m));
      continue;
    }
    const r = conferirPeloSimAgora({ consentimentos, ciclo, fase, tipo: "trazer", motivo: m.motivo, caminhos: m.caminhos, instrucoes, coordenadas, publicacao, conferirSim, definemAParada: definem });
    if (r.resultado === "segue" && r.caso === CASOS.perguntaRepetida)
      consentidos.push({ caso: CASOS.perguntaRepetida, motivo: m.motivo, caminhos: m.caminhos, origem: r.origem.sha ?? null, sim: r.origem.sim, quem: r.origem.quem });
    else if (r.resultado === "segue" && r.caso === CASOS.simAprendido) consentidos.push({ caso: CASOS.simAprendido, motivo: m.motivo, caminhos: m.caminhos, sim: r.sim });
    else ficam.push(semMarca(m));
  }
  return {
    motivos: ficam,
    consentidos,
    foraDosOutputs: foraDosOutputs(caminhos, outputs).filter((c) => c !== canonico),
    canonicoAlterado: caminhos.includes(canonico),
    derivados,
    consertadas,
    renumeradas,
  };
}

/** O motivo como sai do `decidirNoTrazer`: sem a marca interna da falha fechada. */
function semMarca({ semLista, ...m }) {
  return m;
}

/** `derivadoDaTask(c) === true`, e só isso: exceção ou outro valor ⇒ não é derivado, com o porquê no stderr. */
function derivadoSemErro(derivadoDaTask, c) {
  return predicadoSemErro(derivadoDaTask, c, "derivadoDaTask");
}

function predicadoSemErro(fn, c, nome) {
  try {
    return fn(c) === true;
  } catch (e) {
    process.stderr.write(`conducao: ${nome}(${c}) falhou (${e?.message ?? e}) — o caminho pergunta\n`);
    return false;
  }
}

export const SHA_PREFIXO_RE = /^[0-9a-f]{7,40}$/;

/**
 * `--aprovado` confere com a ponta: o SHA inteiro, ou prefixo de 7+ caracteres
 * da ponta que o git resolve sem ambiguidade para ela (P24 do ATRM-51).
 * Prefixo ambíguo no repositório não confere — o git não o resolve.
 * `resolver(prefixo)` é o `rev-parse` da casca (sha ou null), chamado só para prefixo.
 */
export function aprovadoConfere({ aprovado, ponta, resolver }) {
  if (!aprovado || !ponta) return false;
  const a = String(aprovado).trim().toLowerCase();
  if (!SHA_PREFIXO_RE.test(a) || !ponta.startsWith(a)) return false;
  return a.length === ponta.length || resolver(a) === ponta;
}

/**
 * A ponta buscada contra o aviso e o marcador: ponta diferente da avisada,
 * ponta igual ao marcador (nada trazido) e ponta que não descende do marcador
 * perguntam. `descende()` é o `merge-base --is-ancestor` da casca; null ⇒ segue.
 */
export function conferirPonta({ base, ponta, marcador, shaAvisado, descende }) {
  if (shaAvisado && !ponta.startsWith(shaAvisado)) return perguntar("ponta-diverge-do-aviso", { ...base, shaAvisado });
  if (ponta === marcador) return perguntar("sem-trabalho", base);
  if (descende() !== true) return perguntar("ponta-nao-descende-do-marcador", base);
  return null;
}

/**
 * A tentativa refeita sobre a cópia do ramo (T36, D-VEGA42-24): a operária buscou a cópia, refez os commits
 * dela por rebase e o marcador da tentativa (commit vazio) veio junto, com sha novo. O marcador refeito é o
 * primeiro commit da faixa, pela linha do primeiro pai, sobre a base comum com o HEAD (`base`): filho único dela, de árvore igual à do pai e
 * com o subject `Conducao: abrir T<k> tentativa <n> nonce <x>` da própria tentativa; e a base descende do pai do
 * marcador original (ou é ele): só avança, nunca recua. Qualquer outra forma ⇒ null, e a ponta que não descende
 * do marcador original pergunta como antes. `primeiro` e `baseDescendeDoPai` vêm da casca.
 */
export function marcadorRefeito({ task, tentativa, nonce, base, primeiro, baseDescendeDoPai }) {
  if (!primeiro || baseDescendeDoPai !== true) return null;
  if (primeiro.pais.length !== 1 || primeiro.pais[0] !== base) return null;
  if (!primeiro.arvore || primeiro.arvore !== primeiro.arvoreDoPai) return null;
  return primeiro.subject === `Conducao: abrir ${task} tentativa ${tentativa} nonce ${nonce}` ? primeiro.sha : null;
}

/**
 * O main só é buscado quando a faixa tem merge ou commit de fora do caminho
 * do marcador; a falha da busca vai junto da recusa, para rede caída não
 * parecer culpa da filha.
 */
export function precisaDoMain({ faixa, caminho, merges }) {
  return merges.length > 0 || faixa.some((c) => !caminho.has(c));
}

/**
 * Toda a faixa tem de descender do marcador: merge que puxa commit de fora
 * deixa `marcador..ponta` maior que o caminho de ancestralidade. Merge de
 * origin/main (C24 do VEGA-28: o plano da T9 do ATRM-52 mandava mesclar o
 * main): o que veio do main já está no main, revisado e mesclado por
 * proposta. Só ele é aceito fora do caminho do marcador; qualquer outro
 * commit de fora segue recusado, e merge só quando todo pai além do primeiro
 * está no main.
 *
 * Marca da condução só quem conduz escreve (a condutora; a maestra no modelo
 * de três papéis, aposentado na VEGA-37 T8 — as marcas dela seguem lidas
 * iguais), nunca a neta: `lerMarcas` e `ultimaAutorizacao`
 * leem o histórico do HEAD, então uma marca trazida da filha (no subject ou
 * em linha do corpo) valeria como autorização ou conferência forjada. Do
 * main, conta o commit cujo SUBJECT é marca: é o que o `lerMarcas` leria.
 *
 * Da casca: `paisDoMerge(m)` (pais além do primeiro), `paiNoMain(p)` (ancestral
 * do main: true/false/null), `comMarca()` (Set dos commits com linha
 * `Conducao: `), `subjectDe(c)`.
 */
export function conferirFaixa({ base, faixa, caminho, merges, noMain, doMain, erroMain, paisDoMerge, paiNoMain, comMarca, subjectDe, alheia = null, mainNoCiclo = new Set(), doProprioRamo = new Set() }) {
  const extra = erroMain ? { erroMain } : {};
  // Merge de origin/main no ramo do ciclo durante a task, em regra feito pela condução (hotfix conducao-merge-de-main,
  // caso ATRM-64 T24, 17/12/2026): `mainNoCiclo` (de `mergesDoMainNoCiclo`) é aceito fora do caminho do
  // marcador e como pai de merge. Ele mesmo não é merge alheio: o primeiro pai é o ramo de antes da task,
  // os outros estão no main. A marca da condução e o diff seguem conferidos.
  // Merge do PRÓPRIO ramo do ciclo no trabalho da operária (hotfix conducao-merge-do-proprio-ramo, caso ATRM-64 T16,
  // 18/12/2026): `doProprioRamo` (de `mergesDoProprioRamo` + os commits que só entram por ele) é o trabalho que a
  // condução já trouxe. Aceito fora do caminho do marcador e como pai de merge; a marca da condução dele é do ramo.
  const doCiclo = (c) => mainNoCiclo.has(c) || doProprioRamo.has(c);
  // Ponta de outro ramo (D48a do ATRM-61): `alheia` só chega quando o plano da task nomeia a ponta e o
  // `--aprovado` confere com a ponta da tentativa. O que vem dela (`alheia.contem`) é aceito fora do
  // caminho do marcador, como pai de merge e com marca da condução: a marca é do outro ciclo, e a
  // leitura deste a descarta pela marca `ponta alheia` que o `trazer` grava (`shasAlheios`).
  const daAlheia = (c) => alheia !== null && alheia.contem(c) === true;
  const fora = faixa.filter((c) => !caminho.has(c) && !noMain.has(c) && !daAlheia(c) && !doCiclo(c));
  if (fora.length) return perguntar("faixa-fora-do-marcador", { ...base, fora, ...extra });
  const paiAceito = (p) => daAlheia(p) || doCiclo(p) || (Boolean(doMain) && paiNoMain(p) === true);
  const mergeAlheio = merges.filter((m) => !daAlheia(m) && !doCiclo(m) && (!(doMain || alheia) || paisDoMerge(m).some((p) => !paiAceito(p))));
  if (mergeAlheio.length) return perguntar("faixa-com-merge", { ...base, merges: mergeAlheio, ...extra });
  const marcados = comMarca();
  const marcas = faixa.filter((c) => marcados.has(c) && !daAlheia(c) && !doProprioRamo.has(c) && (!noMain.has(c) || /^Conducao: /.test(subjectDe(c))));
  if (marcas.length) return perguntar("faixa-com-marca-da-conducao", { ...base, marcas });
  return null;
}

/**
 * Os merges de origin/main que a condução fez no ramo do ciclo durante a task
 * (hotfix conducao-merge-de-main, 17/12/2026): merge da faixa cujo primeiro pai
 * é ancestral do marcador (o ramo de antes da task) e cujos outros pais todos
 * estão no main. Sem main buscado, nenhum. Da casca: `primeiroPaiAntes(m)`
 * (`merge-base --is-ancestor m^1 marcador`: true/false/null), `paisDoMerge(m)`
 * (pais além do primeiro) e `paiNoMain(p)`. Valor que não é `true` ⇒ não aceito;
 * exceção da casca (prazo do git, inclusive) sobe, como nos vizinhos, para a
 * recusa não culpar a filha por um git que caiu.
 *
 * A autoria não é conferida: um merge com a mesma forma feito pela operária
 * também passa. Não abre buraco: todo ancestral dele está no ramo de antes da
 * task ou no main, e o diff da faixa (`caminhosDoDiff`) segue mostrando o que a
 * resolução do merge trouxe de novo.
 */
export function mergesDoMainNoCiclo({ merges, doMain, primeiroPaiAntes, paisDoMerge, paiNoMain }) {
  const aceitos = new Set();
  if (!doMain) return aceitos;
  for (const m of merges) {
    const outros = paisDoMerge(m);
    if (primeiroPaiAntes(m) === true && outros.length > 0 && outros.every((p) => paiNoMain(p) === true)) aceitos.add(m);
  }
  return aceitos;
}

/**
 * Os merges do PRÓPRIO ramo do ciclo que a operária fez no trabalho dela (hotfix
 * conducao-merge-do-proprio-ramo, 18/12/2026; caso ATRM-64 T16: conflito num arquivo
 * do gravador, e ela mesclou o ramo, que já tinha 8 commits de T25 e T26 trazidos).
 * Merge da faixa cujos outros pais todos são alcançáveis da ponta ATUAL do ramo
 * (`paiNoRamo(p)`: `merge-base --is-ancestor p HEAD`, true/false/null) ou do main
 * (`paiNoMain(p)`). Pelo menos um tem de estar no ramo, senão é o caso do #1113.
 * Merge de ramo alheio (outro pai fora dos dois) não entra. Valor que não é `true`
 * ⇒ não aceito; exceção da casca sobe. `commitsDoMerge(m)` (da casca) traz os
 * commits que só entram na faixa por esse merge (`marcador..<outros pais>`):
 * só esses ficam isentos de `faixa-fora-do-marcador`; commit avulso segue recusado.
 * Devolve o conjunto dos merges aceitos mais esses commits.
 */
export function mergesDoProprioRamo({ merges, paisDoMerge, paiNoRamo, paiNoMain, commitsDoMerge }) {
  const aceitos = new Set();
  for (const m of merges) {
    const outros = paisDoMerge(m);
    if (outros.length === 0) continue;
    if (!outros.every((p) => paiNoRamo(p) === true || paiNoMain(p) === true)) continue;
    if (!outros.some((p) => paiNoRamo(p) === true)) continue;
    aceitos.add(m);
    for (const c of commitsDoMerge(m)) aceitos.add(c);
  }
  return aceitos;
}

/**
 * Base do marcador no ramo; e cherry-pick não reproduz merge: com merge do
 * main, só fast-forward traz. `baseNoRamo` é o `merge-base --is-ancestor` da casca.
 * `avancoAceito`: o HEAD andou desde a abertura só pelo merge de main que a
 * condução fez no ramo e a faixa traz (`mergesDoMainNoCiclo` contém o HEAD) —
 * o avanço rápido segue possível, e conta como se o HEAD fosse o pai do marcador.
 */
export function conferirBase({ base, head, paiMarcador, baseNoRamo, merges, avancoAceito = false }) {
  if (baseNoRamo !== true) return perguntar("base-do-marcador-fora-do-ramo", { ...base, baseMarcador: paiMarcador, head });
  if (merges.length && head !== paiMarcador && avancoAceito !== true)
    return perguntar("merge-do-main-exige-fast-forward", { ...base, merges, head, baseMarcador: paiMarcador });
  return null;
}

/**
 * O diff que pede pergunta parte sempre do diff cru `marcador..ponta`. Com
 * merge do main, sai só o caminho que o main mudou desde a base comum E que
 * na ponta está igual à ponta do main: o resto — inclusive arquivo que a
 * resolução do merge devolveu a uma versão velha — segue contando (review do
 * hotfix: `diff-tree --cc` escondia a resolução igual a um dos pais).
 * `blob(rev, caminho)` e `baseComum()` são da casca.
 *
 * Ponta alheia aprovada (D48a do ATRM-61): `alheias` traz `{ ponta, baseComum() }` de cada uma, e o
 * caminho que só ela mudou, e que na ponta da tentativa ficou igual ao dela, sai pela mesma regra.
 */
export function caminhosDoDiff({ cru, merges, marcador, ponta, doMain, baseComum, blob, alheias = [] }) {
  if (!merges.length) return cru;
  const fontes = [...(doMain ? [{ ponta: doMain, baseComum }] : []), ...alheias].map((f) => ({ ponta: f.ponta, bc: f.baseComum() }));
  // Sai só o que é mudança SÓ da fonte (o main ou a ponta alheia): o ciclo não
  // mexeu no caminho desde a base (marcador == base) e a ponta ficou igual à
  // fonte. Caminho que os dois mudaram, resolvido pela versão da fonte, desfaz
  // o ciclo e segue contando.
  return cru.filter(
    (p) =>
      !fontes.some((f) => {
        const naBase = blob(f.bc, p);
        const naFonte = blob(f.ponta, p);
        const soDaFonte = blob(marcador, p) === naBase && naBase !== naFonte;
        return soDaFonte && blob(ponta, p) === naFonte;
      }),
  );
}

/**
 * As pontas de outro ramo que o plano da task nomeia e que a faixa traz (D48a do ATRM-61, 11/12/2026):
 * cada sha citado nos Steps/Outputs (`pontasCitadas`) que resolve para commit, nem está no marcador
 * nem descende dele (commit da própria faixa não vale), e é ancestral da ponta da tentativa. Só com `--aprovado` que confere com a ponta (`aprovou`):
 * sem ele, `[]`, e a faixa segue perguntando. Da casca: `resolver(c)` (sha completo do commit, ou
 * null), `noMarcador(sha)`, `doMarcador(sha)` e `naPonta(sha)` (ancestralidade: true/false/null).
 */
export function pontasAlheiasAprovadas({ citadas = [], aprovou, resolver, noMarcador, naPonta, doMarcador = () => null }) {
  if (!aprovou) return [];
  const out = [];
  for (const c of citadas) {
    const sha = resolver(c);
    if (!sha || out.includes(sha)) continue;
    // A ponta alheia não é do marcador para trás nem dele para a frente: commit da própria faixa não vale.
    if (noMarcador(sha) !== false || doMarcador(sha) !== false || naPonta(sha) !== true) continue;
    out.push(sha);
  }
  return out;
}

/** O canonico do ciclo conta pelo diff cru, mesmo quando veio igual ao do main. */
export function comCanonico({ cru, caminhos, canonico }) {
  return cru.includes(canonico) && !caminhos.includes(canonico) ? [...caminhos, canonico] : caminhos;
}

/**
 * O trazer não pergunta pelo que o diff toca (hotfix trazer-sem-pergunta, 16/12/2026, pedido do
 * operador: "nao quero que me peça mais esses trazer"; D1b da mesma data: nem pelo gate de
 * publicação). Trazer é git no ramo do ciclo e se desfaz (`reverter-trazido`); o freio que fica é o
 * da publicação no ato (`publicacao-gate`, `conferir-carimbo`, sim da publicação fora do plano) e o do
 * merge. Cada motivo que perguntava — `define-a-parada` (`.vega/`, o gate de publicação), caminho
 * protegido ou clínico fora dos Outputs, link simbólico — vira uma linha do `avisoOperador`, que
 * quem conduz passa ao operador. O caminho clínico não é decisão clínico-regulatória no trazer
 * (teste do regulatório: trazer ao ramo não muda laudo assinado). As recusas de integridade do git
 * (`conferirPonta`, `conferirFaixa`, `conferirBase`) não passam por aqui e seguem.
 */
export function avisosDoTrazer({ task, motivos }) {
  return motivos.flatMap((m) => m.caminhos.map((c) => `${task} trouxe sem pergunta (${m.motivo}): ${c}`));
}

/**
 * Legado (até o hotfix trazer-sem-pergunta, 16/12/2026, o `trazer` chamava isto): diff que pedia
 * pergunta só trazia com `--aprovado` que confere com a ponta;
 * `--aprovado` que veio e não confere diz por quê (P24 do ATRM-51): antes,
 * repetia a pergunta calado.
 */
export function exigirAprovacao({ base, ponta, aprovado, motivos, confere }) {
  if (!motivos.length || confere()) return null;
  if (aprovado) return perguntar("aprovado-nao-confere", { ...base, sha: ponta, aprovado, motivos });
  return perguntar("trazer-exige-aprovacao", { ...base, sha: ponta, motivos });
}

/** Fast-forward quando o HEAD é o pai do marcador, senão `cherry-pick -x marcador..ponta` (§2.2#23). */
export function modoDeTrazer({ head, paiMarcador, avancoAceito = false }) {
  return head === paiMarcador || avancoAceito === true ? "fast-forward" : "cherry-pick";
}

// ── conferir-carimbo ─────────────────────────────────────────────────────────

/** Veredito de carimbo que aprova: o começo do texto, antes de qualquer ressalva. Fora daqui ⇒ perguntar. */
const VEREDITO_APROVA_RE = /^["']?\s*(aprovad[oa]|approved?\b|verde\b|pass\b|pass-with-warnings\b|ready\b|0 critical)/i;

export function vereditoAprova(texto) {
  return VEREDITO_APROVA_RE.test(String(texto ?? "").trim());
}

// O `-x` acrescenta a linha no FIM da mensagem; uma igual no corpo é texto da filha.
const CHERRY_RE = /^\(cherry picked from commit ([0-9a-f]{40})\)$/gm;

/** SHA da última linha `(cherry picked from commit …)` do corpo, ou null. */
export function shaDoCherryPick(corpo) {
  return [...corpo.matchAll(CHERRY_RE)].at(-1)?.[1] ?? null;
}

/** Linha `veredito:` do carimbo, aparada; vazia quando não há. */
export function vereditoDoCarimbo(texto) {
  return /^veredito:[ \t]*(.*)$/m.exec(texto)?.[1]?.trim() ?? "";
}

/**
 * Desfecho do `conferir-carimbo` para o último commit não-prosa trazido
 * (`ultimo`, null ⇒ só prosa). Na casca: `corpo` do commit, `achar(sha)` (o
 * `acharCarimbo` sobre a árvore do HEAD) e `ler(caminho)`. Falta ou falha ⇒
 * `perguntar` (D-VEGA22-23).
 */
export function desfechoDoCarimbo({ base, ultimo, modo, corpo, achar, ler }) {
  if (!ultimo) return { ...base, desfecho: "so-prosa" };
  const texto = corpo();
  const shaFilha = modo === "cherry-pick" ? shaDoCherryPick(texto) : ultimo;
  if (!shaFilha) return perguntar("trazido-sem-cherry-picked-from", { ...base, commit: ultimo });
  const carimbo = achar(shaFilha);
  if (!carimbo) return perguntar("sem-carimbo", { ...base, sha: shaFilha });
  const veredito = vereditoDoCarimbo(ler(carimbo));
  if (!vereditoAprova(veredito)) return perguntar("carimbo-nao-aprova", { ...base, sha: shaFilha, carimbo, veredito });
  return { ...base, desfecho: "carimbado", sha: shaFilha, carimbo, veredito };
}

// ── registrar-conferencia ────────────────────────────────────────────────────

export const VERIFICACOES = new Set(["verde", "declarada-pos-merge"]);

/**
 * A dispensa de publicação (T16, AC-VEGA29-10): task que o plano liga a
 * publicação e fecha `nao-se-aplica` leva este trailer, com o papel de quem
 * dispensou. O `auditar` casa só ele; a frase dos commits já gravados é do
 * adaptador (`publicacao.frasesLegadas`), nunca do núcleo.
 */
export { TRAILER_DA_DISPENSA, PAPEL_DA_DISPENSA };
export const PUBLICACOES = new Set(["feita", "nao-se-aplica"]);
/**
 * Modo novo (VEGA-38 T55): a task que publica durante a condução é conferida e juntada antes de
 * publicar. Não é desfecho: só `feita` ou a recusa do operador a encerram.
 */
export const PUBLICACAO_PENDENTE = "pendente";
/** A linha do corpo da conferência que dispensa a publicação pelo plano; o `auditar` a confere verbatim. */
export const MOTIVO_DO_FECHAMENTO = "Sem publicação nesta task — o plano a põe no fechamento: ";
/** A mesma linha quando o plano põe a publicação em outra task (`publicacaoEmOutraTask`; ATRM-60 D37). */
export const MOTIVO_DE_OUTRA_TASK = "Sem publicação nesta task — o plano a põe em outra task: ";
/** A declaração em várias linhas vira uma: o `auditar` confere o motivo como UMA linha do corpo. */
const numaLinha = (v) => v.replace(/\s*\n\s*/g, " ");

/**
 * A linha do corpo que dispensa a publicação pelo plano, ou null quando o plano não a dispensa: o
 * fechamento vence (a forma gravada desde o hotfix conducao-paradas-evitaveis), depois outra task.
 */
export function motivoDaDispensaPeloPlano(t) {
  if (t?.publicacaoNoFechamento) return `${MOTIVO_DO_FECHAMENTO}${numaLinha(t.publicacaoNoFechamento)}`;
  if (t?.publicacaoEmOutraTask) return `${MOTIVO_DE_OUTRA_TASK}${numaLinha(t.publicacaoEmOutraTask)}`;
  return null;
}
/**
 * Estação de task feita por quem conduz: `condutora` e o nome antigo
 * `maestra` (D-VEGA26-21). `lerPlano` já normaliza; o nome antigo fica aqui
 * para quem chama a política com a task crua.
 */
export const ESTACOES_DA_CONDUTORA = new Set(["condutora", "maestra"]);

/** O uso que se confere antes de ler o plano. */
export function exigirUsoDaConferencia({ task, manual, maestra, publicacao }) {
  exigir(TASK_RE.test(task ?? ""), "uso", `task inválida: ${task}`);
  exigir(!(manual && maestra), "uso", "--manual e --condutora são exclusivos");
  exigir(PUBLICACOES.has(publicacao) || publicacao === PUBLICACAO_PENDENTE, "uso", `--publicacao feita|nao-se-aplica|pendente (veio ${publicacao})`);
}

/**
 * O que a conferência grava, contra a task `t` do plano congelado. Com
 * `manual`, fecha task de estação workstation feita à mão (sem filha); com
 * `maestra` (a flag `--condutora`, ou `--maestra`, o nome antigo), fecha task de
 * estação condutora feita por quem conduz; sem os
 * dois (`via: "filha"`), a casca lê o registro `trazida` e completa os
 * trailers por `trailersDaFilha`. A Verificação e a publicação têm de bater
 * com o plano: pós-merge declarado ⇒ `declarada-pos-merge`; task que cita
 * publicação ⇒ `feita`, ou `nao-se-aplica` com `sim` = o texto do operador, num
 * turno dele, dizendo que a task não publica — a citação vem de texto do
 * plano e pega também passo que só *menciona* o verbo (T7 do NODUS-4 imprime
 * a dica do deploy; ruling 18.7, T18). O texto vai no corpo do commit de
 * conferência. `feita` só exige `sim` = o texto do operador, num turno dele,
 * autorizando a publicação, quando ela não está no plano que ele autorizou
 * (`autorizada`, de `publicacaoAutorizada`; VEGA-38 T29). A declarada no plano
 * fecha sem `--sim`, citando a marca do sim no corpo.
 *
 * Conferência do operador (`caso`, de `casoDeConferencia`): com resposta por
 * arquivo, `approval()` devolve `{ caminho, verdict }` do arquivo no HEAD (ou
 * `{ caminho, verdict: undefined }` sem ele) e o não recusa; com resposta por
 * pergunta, sem `operador` (o texto do operador dizendo sim) a conferência
 * não grava e devolve a pergunta `conferencia-do-operador`.
 */
export function politicaDaConferencia({ task, t, verificacao, publicacao, manual = false, maestra = false, sim = null, sessao = null, approval, caso = null, operador = null, nomeDoOperador = "o operador", autorizada = null, confirmado = false, newMode = false }) {
  const pendingPublication = publicacao === PUBLICACAO_PENDENTE;
  if (pendingPublication) {
    exigir(newMode === true, "pendente-fora-do-modo-novo", `--publicacao pendente é só do modo novo do ciclo; ${task} segue com feita ou nao-se-aplica`);
    exigir(publicaNaConducao(t), "pendente-sem-publicacao", `${task} não publica durante a condução: pendente não se aplica`);
    exigir(!manual && verificacao === "verde", "pendente-sem-verde", `${task}: pendente só com a Verificação verde, veio ${manual ? "manual" : verificacao}`);
  }
  const temPublicacao = t.publicacao.length > 0;
  const semPublicacaoComSim = temPublicacao && publicacao === "nao-se-aplica" && !manual && Boolean(sim && sim.trim());
  // A linha `**Publicação:**` põe o push no Pós-merge do fechamento (`publicacaoNoFechamento`) ou em
  // outra task do plano (`publicacaoEmOutraTask`): a task não publica, e `nao-se-aplica` fecha sem o
  // sim, com o motivo lido do plano (hotfix conducao-paradas-evitaveis, LABS-24 D36/D38; hotfix
  // conducao-paradas-fabricadas, ATRM-60 D37).
  const motivoPeloPlano = motivoDaDispensaPeloPlano(t);
  const semPublicacaoPeloPlano = temPublicacao && publicacao === "nao-se-aplica" && !semPublicacaoComSim && Boolean(motivoPeloPlano);
  if (temPublicacao && publicacao !== "feita" && !pendingPublication && !semPublicacaoComSim && !semPublicacaoPeloPlano)
    throw new ErroPlano(
      "publicacao-pendente",
      `${task} cita publicação (${t.publicacao.join(", ")}) — conferência só depois dela, ou --publicacao nao-se-aplica --sim <texto de ${nomeDoOperador} dizendo que a task não publica>`,
    );
  if (!temPublicacao && publicacao === "feita")
    throw new ErroPlano("publicacao-fora-do-plano", `${task} não cita publicação no plano congelado`);
  // Fora do que o sim cobre, só a pergunta própria conferida (`confirmado`): texto em --sim não basta,
  // também em --manual (VEGA-38 T67).
  if (publicacao === "feita" && !autorizada && !confirmado)
    throw new ErroPlano(
      "sim-da-publicacao-ausente",
      `${task} publicou e a publicação não está no plano que ${nomeDoOperador} autorizou — exige --pergunta <p-…> (ponteiro publicacao:<ciclo>) com o --sim da opção escolhida por ${nomeDoOperador}`,
    );
  const publicadaComSim = publicacao === "feita" && confirmado;
  const publicadaPeloPlano = publicacao === "feita" && !manual && !publicadaComSim && Boolean(autorizada);
  const temOperador = textoDoOperador(operador);
  exigir(
    !temOperador || (caso && !caso.arquivo),
    "operador-fora-da-conferencia",
    `${task} não é conferência do operador por pergunta — --operador é só para ela`,
  );
  const linhasDoCorpo = [
    semPublicacaoComSim
      ? `Sem publicação: ${sim.trim()}`
      : semPublicacaoPeloPlano
        ? motivoPeloPlano
      : publicadaComSim
        ? `Publicada com o sim do operador: ${sim.trim()}`
        : publicadaPeloPlano
          ? autorizada.liberada
            ? `Publicada pela liberação antecipada das publicações do ciclo (${autorizada.liberada})`
            : `Publicada com o sim do ciclo: declarada no plano autorizado (origem ${autorizada.origem})`
          : null,
    temOperador ? `Conferida pelo operador: ${operador.trim()}` : null,
  ].filter(Boolean);
  const corpoDoSim = linhasDoCorpo.length ? { corpo: linhasDoCorpo.join("\n\n") } : {};
  // A dispensa é campo, com o papel de quem dispensou — nunca o nome (T16, AC-VEGA29-10).
  const dispensa = semPublicacaoComSim ? { [TRAILER_DA_DISPENSA]: PAPEL_DA_DISPENSA } : {};
  const subject = `Conducao: ${task} conferida`;

  if (manual) {
    exigir(t.estacao === "workstation", "manual-fora-de-workstation", `${task} é de estação ${t.estacao} — --manual é só para workstation`);
    exigir(sim && sim.trim(), "sim-ausente", `--manual exige o texto de ${nomeDoOperador} dizendo que a task terminou (--sim)`);
    return {
      via: "manual",
      subject,
      corpo: sim,
      trailers: { "Conducao-Task": task, "Conducao-Verificacao": "manual", "Conducao-Publicacao": publicacao },
      saida: { verificacao: "manual", publicacao },
    };
  }

  exigir(t.estacao !== "workstation", "workstation-sem-manual", `${task} é de estação workstation — fecha só com --manual`);
  exigir(VERIFICACOES.has(verificacao), "uso", `--verificacao verde|declarada-pos-merge (veio ${verificacao})`);
  const esperada = t.posMerge ? "declarada-pos-merge" : "verde";
  exigir(verificacao === esperada, "verificacao-diverge-do-plano", `${task} pede ${esperada}, veio ${verificacao}`);
  // Resposta por pergunta ainda sem o operador: nada grava, depois das recusas de estação.
  let pendente = null;
  if (caso?.arquivo) {
    const a = approval();
    const resposta = respostaDoArquivo(caso, a.verdict);
    exigir(
      resposta !== "nao",
      "approval-pede-rodada",
      `${a.caminho} está em ${a.verdict} — o operador disse não: a rodada fecha por --rodada nao, nunca pela conferência`,
    );
    // Só o sim declarado fecha: approval ausente ou com valor fora dos dois lados não é resposta.
    exigir(
      resposta === "sim",
      "approval-sem-resposta",
      `${a.caminho} ${a.verdict === undefined ? "não está no HEAD" : `tem verdict ${a.verdict ?? "ausente"}`} — só ${caso.sim.join("/")} fecha pela conferência`,
    );
  } else if (caso && !temOperador) pendente = perguntaDaConferencia({ task, marca: caso.marca });

  // Estação condutora: feita por quem conduz, na worktree do ciclo — sem
  // filha, sem referência de tentativa e sem trazida; a sessão gravada é a dela.
  // O executor é a estação do plano, que `lerPlano` já lê normalizada
  // (`maestra` → `condutora`, D-VEGA26-21): o trailer novo é `condutora`.
  const daCondutora = ESTACOES_DA_CONDUTORA.has(t.estacao);
  if (maestra) {
    exigir(daCondutora, "maestra-fora-da-estacao", `${task} é de estação ${t.estacao} — --condutora é só para estação condutora`);
    exigir(sessao, "sessao-ausente", "--condutora exige --sessao <id da sessão condutora>");
    if (pendente) return pendente;
    const executor = t.estacao;
    return {
      via: executor,
      subject,
      ...corpoDoSim,
      trailers: {
        "Conducao-Task": task,
        "Conducao-Executor": executor,
        "Conducao-Sessao-Maestra": sessao,
        "Conducao-Verificacao": verificacao,
        "Conducao-Publicacao": publicacao,
        ...dispensa,
      },
      saida: { executor, verificacao, publicacao },
    };
  }
  exigir(!daCondutora, "maestra-sem-flag", `${task} é de estação condutora — fecha só com --condutora`);
  if (pendente) return pendente;
  return { via: "filha", subject, ...corpoDoSim, dispensa, saida: { verificacao, publicacao } };
}

/**
 * Sessão da filha: a passada agora, ou a gravada no `trazer`; nenhuma ⇒ erro. A sessão de quem
 * conduz (`daConducao`, de `sessoesDeQuemConduz`) nunca é a da operária: a marca a gravaria como
 * filha decidida, e o `arquivar` passaria a mirar a própria condutora (hotfix vega-sessao-da-marca,
 * T21 do NEXS-32). `--condutora` e `--manual` não passam por aqui.
 */
export function sessaoDaFilha({ task, sessao, r, daConducao = [] }) {
  const s = sessao ?? r.sessao;
  exigir(s, "sessao-ausente", `sessão da filha de ${task} ausente — passe --sessao no trazer ou aqui`);
  exigir(
    !new Set(daConducao).has(s),
    "sessao-da-condutora",
    `${s} é a sessão de quem conduz, não a da operária de ${task}: passe --sessao <id da operária, o session_id que mandou o aviso de ${task}>${sessao ? "" : " (esta veio do trazer)"}. Marca já gravada com a sessão errada se corrige com corrigir-sessao ${task} --de <gravada> --para <da operária>`,
  );
  return s;
}

/** Trailers da conferência de task trazida de filha (`r` = registro `trazida`). */
export function trailersDaFilha({ task, r, sessaoFilha, verificacao, publicacao, dispensa = {} }) {
  return {
    "Conducao-Task": task,
    "Conducao-Sha-Filha": r.ponta,
    "Conducao-Sessao-Filha": sessaoFilha,
    "Conducao-Nonce": r.nonce,
    "Conducao-Verificacao": verificacao,
    "Conducao-Publicacao": publicacao,
    ...dispensa,
    // VEGA-38 T22: os commits da task no ramo, que o desfazimento e a junção leem pela marca.
    ...(r.base && r.ate ? { "Conducao-Base": r.base, "Conducao-Ate": r.ate } : {}),
    ...(r.tentativa ? { "Conducao-Tentativa": String(r.tentativa) } : {}),
    // D-VEGA20-26: o relato da trazida vai à marca, porque a conferência apaga o registro `trazida`.
    ...(r.relato ?? {}),
  };
}

// ── conferência do operador (T14, 7-a) ───────────────────────────────────────
//
// Task que só o operador confere (subir algo no celular, olhar uma tela): a
// filha faz a parte da máquina, o núcleo pergunta o resultado, e um não abre
// rodada nova — a tentativa seguinte da mesma task. A task se marca no
// `satisfies` com `(conferencia-do-operador)`, ou com uma marca que o
// adaptador declara em `conferencia`. A resposta vem de um de dois lugares:
//   - pergunta (a marca do núcleo, ou caso declarado sem `arquivo`): o núcleo
//     pergunta pela pergunta tipada; sim ⇒ `registrar-conferencia … --operador
//     <texto>`, não ⇒ `registrar-conferencia … --rodada nao --operador <texto>`;
//   - arquivo (caso declarado com `arquivo`, por exemplo um gate de UX): o
//     operador respondeu na sessão da filha, e o `verdict:` do arquivo na pasta
//     do ciclo é a resposta (`sim`/`nao` do caso). O rito A · B · C e a rodada
//     de carimbo são deste lugar: B conserta sem regravar o arquivo.

/**
 * O texto do operador (`--operador`) está presente? Vazio ou só espaço é
 * ausente; valor que começa por `--` é outra flag lida no lugar dele (o
 * `flag()` do CLI pega o argv seguinte), e recusa.
 */
export function textoDoOperador(operador) {
  const s = typeof operador === "string" ? operador.trim() : "";
  exigir(!s.startsWith("--"), "uso", `--operador sem texto (veio ${s}) — o valor é o texto do operador`);
  return s.length > 0;
}

/** O caso de conferência do operador da task `t` (null: task comum). A marca do núcleo vale em todo projeto. */
export function casoDeConferencia(t, casos = []) {
  const marcas = t?.marcas ?? [];
  if (marcas.includes(MARCA_DA_CONFERENCIA)) return { marca: MARCA_DA_CONFERENCIA };
  return casos.find((c) => marcas.includes(c.marca)) ?? null;
}

/** A resposta que o arquivo do caso dá: `sim`, `nao`, ou null (sem arquivo, ou valor fora dos dois lados). */
export function respostaDoArquivo(caso, verdict) {
  if (caso.sim.includes(verdict)) return "sim";
  if (caso.nao.includes(verdict)) return "nao";
  return null;
}

/** As duas opções da pergunta do resultado, as mesmas no `proximo` e na conferência. */
export function opcoesDaConferencia(task) {
  return [
    { id: "sim", texto: `conferido: registrar-conferencia ${task} … --operador <texto do operador>`, pro: "a task fecha e a fase segue", contra: "o que você não viu na tela passa" },
    { id: "nao", texto: `nova rodada: registrar-conferencia ${task} --rodada nao --operador <texto do operador>`, pro: "o defeito que você viu volta para conserto", contra: "mais uma rodada de trabalho e de espera" },
  ];
}

/** A pergunta do resultado ao operador (por pergunta). Sem recomendada: só o operador sabe. */
export function perguntaDaConferencia({ task, marca, ...campos }) {
  return perguntar("conferencia-do-operador", { ...campos, task, marca, opcoes: opcoesDaConferencia(task) });
}

// ── rito de rodadas (`--rodada`) ─────────────────────────────────────────────

/**
 * `nao` é o não do operador; `needs-rework` é o mesmo não, no nome do `/live-ux-gate`; `carimbo` fecha a B só de carimbo;
 * `maquina` fecha a passada de máquina que consertou sem approval (o rito do `/live-ux-gate`, _Máquina primeiro_).
 */
export const RODADAS = new Set(["nao", "needs-rework", "carimbo", "maquina"]);
// Sem teto de rodadas: o gate segue até o operador aprovar. Um teto travava o gate na passada só de
// máquina que consertava dentro da tentativa e na rodada do operador que ainda pedia conserto.

/**
 * Frontmatter do `live-ux-gate-approval.md`: `verdict` e `rodada` (ausente
 * conta como 1, como no rito). `rodada` que não é inteiro positivo sai `NaN`.
 */
export function lerApproval(texto) {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(String(texto ?? ""))?.[1];
  if (fm === undefined) return { verdict: null, rodada: null };
  const verdict = /^verdict:[ \t]*["']?([A-Z_]+)["']?[ \t]*$/m.exec(fm)?.[1] ?? null;
  const bruta = /^rodada:[ \t]*(.*?)[ \t]*$/m.exec(fm)?.[1];
  const rodada = bruta === undefined ? 1 : /^[1-9]\d*$/.test(bruta) ? Number(bruta) : Number.NaN;
  return { verdict, rodada };
}

/** O uso de `--rodada`, antes de ler o plano. */
export function exigirUsoDaRodada({ task, rodada }) {
  exigir(TASK_RE.test(task ?? ""), "uso", `task inválida: ${task}`);
  exigir(RODADAS.has(rodada), "uso", `--rodada nao|needs-rework|carimbo|maquina (veio ${rodada})`);
}

/**
 * Só task de conferência do operador (`caso`) tem rodada; a de carimbo, só
 * com resposta por arquivo; `--operador` só com resposta por pergunta, onde
 * ele é obrigatório (o não é do operador, nunca da maestra).
 */
export function exigirTaskDeRodada({ task, caso, rodada = "nao", operador = null }) {
  exigir(caso, "rodada-fora-da-conferencia", `${task} não é conferência do operador no plano congelado — --rodada é só da task que o operador confere`);
  if (caso.arquivo) {
    exigir(!textoDoOperador(operador), "uso", `${task} lê a resposta do operador em ${caso.arquivo} — --operador não se aplica`);
    return;
  }
  exigir(rodada !== "carimbo" && rodada !== "maquina", "uso", `${task} pergunta o resultado ao operador — --rodada ${rodada} é só do caso com arquivo`);
  exigir(textoDoOperador(operador), "operador-ausente", `--rodada ${rodada} em ${task} exige --operador <texto do operador dizendo não>`);
}

/** O arquivo do caso lido no HEAD (`a`, null sem ele) tem de dizer não e ter `rodada:` válida. */
export function exigirApprovalDeRodada({ caminho, a, caso }) {
  exigir(a, "approval-ausente", `${caminho} não está no HEAD — sem approval não há rodada a registrar`);
  exigir(
    respostaDoArquivo(caso, a.verdict) === "nao",
    "approval-nao-pede-rodada",
    `${caminho} tem verdict ${a.verdict ?? "ausente"} — só ${caso.nao.join("/")} é rodada; ${caso.sim.join("/")} fecha pela conferência verde`,
  );
  exigir(Number.isInteger(a.rodada), "approval-rodada-invalida", `${caminho} tem \`rodada:\` que não é inteiro positivo`);
}

/**
 * Trailer da marca `rodada` cuja rodada B foi feita fora da task, por re-plano
 * de decisão registrada (valor: o sha do re-plano). Só se lê hoje, nas marcas
 * gravadas até 25/11/2026: a marca que o traz conta como duas (`anteriores`).
 */
export const TRAILER_RODADA_B_REPLANO = "Conducao-Rodada-B-Replano";

/** Rodadas que as marcas `rodada` da task contam: 1 por marca, 2 na que traz o trailer da B por re-plano. */
export function rodadasDasMarcas(marcas) {
  return marcas.reduce((n, m) => n + (m.replanoB ? 2 : 1), 0);
}

/**
 * `needs-rework` contra o rito: o approval da vez não pode recuar abaixo do
 * último que se registrou (`ultimaRodadaDoApproval`, o trailer
 * `Conducao-Rodada-Approval` da marca `rodada` mais nova; null sem marca com ele).
 * Repetir o número é a B (conserto sem approval novo, ou passada de máquina);
 * subir é a C, e subir mais de um é a B feita dentro da tentativa — as duas
 * valem, sem re-plano e sem teto. Approval que recuou é approval velho no HEAD:
 * pergunta ao operador.
 *
 * null ⇒ a rodada se grava; senão, a pergunta.
 */
export function conferirRodada({ base, rodadaDoApproval, ultimaRodadaDoApproval = null, ref }) {
  if (ultimaRodadaDoApproval == null || rodadaDoApproval >= ultimaRodadaDoApproval) return null;
  return perguntar("approval-fora-do-rito", { ...base, rodadaMinima: ultimaRodadaDoApproval, ref });
}

/** O conserto e o carimbo da passada de máquina, na marca `rodada` dela; o brief da n+1 os lê (`passadaAnterior`). */
export const TRAILER_PASSADA_CONSERTO = "Conducao-Passada-Conserto";
export const TRAILER_PASSADA_CARIMBO = "Conducao-Passada-Carimbo";
/** A nota da passada que parou com lista pendente e nada a consertar, na marca `rodada` dela. */
export const TRAILER_PASSADA_CONTINUA = "Conducao-Passada-Continua";
const PASSADA_CONTINUA_RE = /^Passada continua:[ \t]*\S/m;

/**
 * A nota, escrita na própria faixa, que declara `Passada continua: <o que falta>`: a passada parou pelo tamanho da
 * lista, sem nada a consertar, e a seguinte segue dela. `null` sem a declaração. A nota nova vem antes da `anterior`,
 * que a faixa pode ter só retocado. Pura.
 */
export function notaQueContinua({ mudancas, existe, lerArquivo, anterior = null }) {
  const notas = [...new Set(mudancas.filter((m) => m.status !== "D" && /\.md$/.test(m.caminho)).map((m) => m.caminho))].filter(existe);
  const dizem = notas.filter((p) => PASSADA_CONTINUA_RE.test(lerArquivo(p)));
  return dizem.find((p) => p !== anterior) ?? dizem[0] ?? null;
}

/** Trailers da marca `Conducao: T<k> tentativa <n> rodada|carimbo`; sem arquivo (por pergunta), sem `Conducao-Rodada-Approval`. */
export function trailersDaRodada({ task, r, sessaoFilha, rodada, rodadaDoApproval, passada = null }) {
  return {
    "Conducao-Task": task,
    "Conducao-Sha-Filha": r.ponta,
    "Conducao-Sessao-Filha": sessaoFilha,
    "Conducao-Nonce": r.nonce,
    "Conducao-Rodada": rodada,
    // A faixa que o trazer copiou: o desfazer tira também o código da tentativa que não foi conferida (VEGA-38 T69).
    ...(r.base && r.ate ? { "Conducao-Base": r.base, "Conducao-Ate": r.ate } : {}),
    ...(rodadaDoApproval === undefined ? {} : { "Conducao-Rodada-Approval": String(rodadaDoApproval) }),
    // A passada de máquina (`--rodada maquina`) nomeia o conserto e o carimbo nos trailers, nunca no
    // corpo: corpo na marca `rodada` é o não por pergunta (`naoDoOperador`).
    ...(passada?.continua ? { [TRAILER_PASSADA_CONTINUA]: passada.continua } : passada ? { [TRAILER_PASSADA_CONSERTO]: passada.conserto, [TRAILER_PASSADA_CARIMBO]: passada.carimbo } : {}),
  };
}


/** Saída de `git log --format= --name-status --no-renames` em `{ status, caminho }`. */
export function mudancasDoLog(texto) {
  return texto
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      const i = l.indexOf("\t");
      return { status: l.slice(0, i), caminho: l.slice(i + 1) };
    });
}

/**
 * `--rodada carimbo`: a tentativa trazida só acrescentou carimbo — a rodada B
 * refeita para carimbar o conserto que o cherry-pick re-shaou (carimbo órfão,
 * F4 do ATRM-51). Todo arquivo da faixa trazida (`mudancas`, por commit: o
 * mudado e desfeito também conta) tem de ser carimbo acrescentado ou alterado
 * num destino do carimbo do adaptador (`codigo.carimbo.ehCarimbo`, com
 * `notas` = a pasta de carimbos do ciclo); qualquer outro, ou carimbo
 * apagado, recusa — código no meio é rodada B de verdade, por `needs-rework`.
 * Devolve os carimbos, ordenados.
 */
export function carimbosDaFaixa({ task, tentativa, mudancas, notas, codigo = codigoDoNucleo() }) {
  exigir(codigo.carimbo, "sem-carimbo-no-adaptador", `${task}: --rodada carimbo, mas o adaptador não declara carimbo`);
  const ehCarimbo = (p) => codigo.carimbo.ehCarimbo(p, notas);
  const fora = [...new Set(mudancas.filter((m) => !(ehCarimbo(m.caminho) && (m.status === "A" || m.status === "M"))).map((m) => `${m.status} ${m.caminho}`))];
  exigir(
    fora.length === 0,
    "rodada-carimbo-fora-do-carimbo",
    `${task} tentativa ${tentativa} muda mais que carimbo (${fora.join(", ")}) — --rodada carimbo é só para tentativa que acrescenta carimbo; o resto fecha por --rodada needs-rework`,
  );
  const carimbos = [...new Set(mudancas.map((m) => m.caminho))].sort();
  exigir(carimbos.length > 0, "rodada-carimbo-sem-carimbo", `${task} tentativa ${tentativa} não traz arquivo nenhum — nada a registrar como carimbo`);
  return carimbos;
}

/**
 * O carimbo trazido tem de cobrir o conserto: o último commit de código do
 * HEAD (`conserto`), com `sha:` e reviewer válidos (`cobre`, o `acharCarimbo`
 * da casca). Carimbo de sha alheio fecharia a tentativa e o rito refaria a B de novo.
 */
export function exigirCarimboDoConserto({ carimbos, conserto, cobre }) {
  exigir(
    cobre,
    "rodada-carimbo-nao-cobre-o-conserto",
    `nenhum carimbo trazido (${carimbos.join(", ")}) cobre o último commit de código do HEAD (${conserto ?? "nenhum"})`,
  );
}

/**
 * `--rodada maquina`: a tentativa trazida foi uma passada de máquina que
 * consertou (rito do `/live-ux-gate`, _Máquina primeiro_): fecha com os
 * consertos commitados e carimbados, sem approval novo, e a seguinte começa
 * por outra passada. Grava-se a marca `rodada` (trailer `Conducao-Rodada:
 * maquina`), que não conta no teto de falhas. Três exigências, todas gate:
 * - a faixa trazida não escreveu o arquivo do caso (`approval` = o caminho):
 *   approval escrito é rodada do operador, por `--rodada nao|needs-rework` ou
 *   pela conferência verde (`rodada-maquina-com-approval`);
 * - a faixa tem conserto (`conserto`, null sem ele): um commit de código
 *   daqui ou, na faixa só de prosa, o `<repositório>@<sha>` de um repositório
 *   vizinho (`consertoVizinho`); passada sem conserto chama o operador, não
 *   fecha por máquina (`rodada-maquina-sem-conserto`), salvo a que parou com lista
 *   pendente e o diz na nota (`notaQueContinua`), que também não tem carimbo a cobrar;
 * - o carimbo do conserto existe e aprova (`carimbo` = o caminho achado, ou
 *   null; `veredito` = a linha `veredito:` dele): `rodada-maquina-sem-carimbo`,
 *   `rodada-maquina-carimbo-nao-aprova`.
 */
/** O motivo com que a operária avisava a passada de máquina antes do aviso `PASSADA`. */
export const MOTIVO_PASSADA_ANTIGO = "passada-de-maquina-consertou";

/**
 * A linha é o aviso de passada de máquina desta tentativa? `T<k>-PASSADA <sha8> <nonce>`, ou a
 * forma antiga exata `T<k>-FALHA passada-de-maquina-consertou <nonce>` — com qualquer outro token,
 * é falha de verdade. `{ sha }` (null na antiga) ou null.
 */
export function avisoDePassada(linha, task, nonce) {
  const p = String(linha ?? "").trim().split(/\s+/);
  if (!nonce || p.length !== 3 || p[2] !== nonce) return null;
  if (p[0] === `${task}-PASSADA`) return { sha: p[1] };
  if (p[0] === `${task}-FALHA` && p[1] === MOTIVO_PASSADA_ANTIGO) return { sha: null };
  return null;
}

/** `--rodada maquina` só fecha tentativa cujo aviso (do origin, ou o visto) é a passada. */
export function exigirAvisoDePassada({ task, tentativa, nonce, linha, erro = null }) {
  exigir(
    avisoDePassada(linha, task, nonce),
    "rodada-maquina-sem-aviso",
    `${task} tentativa ${tentativa}: o aviso da operária ${linha ? `é "${linha}"` : `não se leu${erro ? ` (${erro})` : ""}`} — --rodada maquina só fecha a tentativa avisada \`${task}-PASSADA <sha8> ${nonce}\``,
  );
}

/** A primeira das três exigências, à parte: vale antes de procurar o conserto. */
export function exigirFaixaSemApproval({ task, tentativa, approval, mudancas }) {
  exigir(
    !mudancas.some((m) => m.caminho === approval),
    "rodada-maquina-com-approval",
    `${task} tentativa ${tentativa} escreveu ${approval} — com approval a tentativa é rodada do operador: --rodada nao|needs-rework, ou a conferência verde`,
  );
}

const SHA_COMPLETO = /^[0-9a-f]{40}$/;
const SHA_DO_CARIMBO_RE = /^sha:[ \t]*(\S.*?)[ \t]*$/m;

/**
 * O conserto que mora num repositório vizinho (D38b do GAME-3), puro: a faixa só de prosa o
 * nomeia duas vezes, na ponte da task (linha `T<k> → <repositório>@<sha completo>`; com várias, a
 * última) e no `sha:` de um carimbo; todo conserto que um carimbo da faixa cita está na ponte. `nomes` = os repositórios que o adaptador declara; `ponte` =
 * `{ caminho, texto }` (`texto` null fora da faixa); `carimbos` = `[{ caminho, texto }]` da faixa;
 * `achar(sha, candidatos, lerTexto)` = a busca do adaptador, que cobra revisor e o nome do arquivo.
 * Devolve `{ conserto, carimbo }` (`carimbo` null sem um que valha), ou null se nada nomeia
 * conserto vizinho. É afirmação de quem fez a passada, não prova: ninguém aqui lê o outro repositório.
 */
export function consertoVizinho({ task, nomes, ponte, carimbos, achar }) {
  const linhas = [...String(ponte.texto ?? "").matchAll(/^(T\d{1,3})[ \t]*→[ \t]*(\S.*?)[ \t]*$/gm)].filter((m) => m[1] === task).map((m) => m[2]);
  const daPonte = linhas.at(-1) ?? null;
  const citados = carimbos.map((c) => ({ ...c, valor: SHA_DO_CARIMBO_RE.exec(c.texto)?.[1] ?? "" })).filter((c) => c.valor.includes("@"));
  if (!daPonte && !citados.length) return null;
  const valido = (v) => {
    const i = v.lastIndexOf("@");
    return nomes.includes(v.slice(0, i)) && SHA_COMPLETO.test(v.slice(i + 1));
  };
  const invalido = [...linhas.map((valor) => ({ caminho: ponte.caminho, valor })), ...citados].find((x) => !valido(x.valor));
  exigir(!invalido, "rodada-maquina-conserto-invalido", `${invalido?.caminho} nomeia ${invalido?.valor} — o conserto fora deste repositório é \`<repositório>@<sha de 40 dígitos>\`, num repositório que o adaptador declara (${nomes.join(", ")})`);
  const cobrem = citados.filter((c) => c.valor === daPonte);
  exigir(
    daPonte && (cobrem.length || !citados.length) && citados.every((c) => linhas.includes(c.valor)),
    "rodada-maquina-ponte-diverge",
    `a ponte ${ponte.caminho} ${daPonte ? `cita ${daPonte}` : `não traz, nesta faixa, a linha "${task} → <repositório>@<sha>"`}, e o carimbo cita ${citados.map((c) => c.valor).join(", ")} — os dois têm de nomear o mesmo conserto`,
  );
  const sha = daPonte.slice(daPonte.lastIndexOf("@") + 1);
  // O adaptador lê `sha: <hex>`: o prefixo do repositório, já conferido, sai antes da busca.
  const semPrefixo = new Map(cobrem.map((c) => [c.caminho, c.texto.replace(SHA_DO_CARIMBO_RE, `sha: ${sha}`)]));
  return { conserto: daPonte, carimbo: cobrem.length ? achar(sha, [...semPrefixo.keys()], (p) => semPrefixo.get(p)) : null };
}

export function exigirPassadaDeMaquina({ task, tentativa, conserto, carimbo, veredito }) {
  exigir(conserto, "rodada-maquina-sem-conserto", `${task} tentativa ${tentativa} não traz commit de código nem nomeia conserto novo em repositório vizinho — passada sem conserto chama o operador, não fecha como rodada de máquina`);
  exigir(carimbo, "rodada-maquina-sem-carimbo", `o conserto ${conserto?.includes("@") ? conserto : conserto?.slice(0, 8)} de ${task} não tem carimbo que valha no HEAD (<sha8>.md no destino, com sha: e reviewers:) — a passada que consertou fecha com o carimbo`);
  exigir(
    vereditoAprova(veredito),
    "rodada-maquina-carimbo-nao-aprova",
    `${carimbo} tem veredito ${veredito || "ausente"} — a passada de máquina fecha só com carimbo que aprova`,
  );
}

// ── a volta da parada aposentada (VEGA-20 T20, AC-VEGA20-2, D5a) ────────────

/** O evento do log que devolve o motivo ao degrau `observacao` e zera o histórico dele (`calibracao.mjs`). */
export const ACAO_DA_VOLTA = VOLTA_DA_CALIBRACAO;
/**
 * A linha que o `git revert` escreve no corpo; o commit à mão do revert da marca vazia a repete.
 * Toda linha conta (o commit que reverte várias), e o sha vale abreviado (7+, `revert.reference`).
 */
const REVERTE_RE = /^This reverts commit ([0-9a-f]{7,40})\b/gm;
/** O corpo da marca `rodada` por pergunta (`git-conducao.mjs`, `PREFIXO_DO_NAO`). */
const PREFIXO_DO_NAO = "Não, pelo operador: ";
const RODADA_RE = /^Conducao: (T\d{1,3}) tentativa (\d+) rodada$/;
/** O motivo da volta tem a forma do motivo da marca `aposentada` (`marcas.mjs`). */
const MOTIVO_DA_VOLTA_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** Cada parte do recibo (`<sessao> <evento>`): token sem espaço, como o atributo do log o aceita. */
const PARTE_DO_RECIBO_RE = /^[A-Za-z0-9._:-]{1,99}$/;

/**
 * O que desfez cada aposentadoria do ramo (VEGA-20 T20), puro. `aposentadas`: as marcas
 * `aposentada` (`{ sha, task, motivo, tentativa }`); `commits`: os commits do ramo, do mais velho ao
 * mais novo, `{ sha, subject, corpo, quando }`, com as próprias marcas entre eles (a ordem é o que
 * diz "depois"). Desfaz a aposentadoria, no primeiro commit depois dela:
 *  - `revert` — o corpo traz `This reverts commit <sha da marca>`;
 *  - `rejeicao` — a marca `rodada` da mesma task (e tentativa, quando a marca a tem): o não da
 *    conferência do que ela trouxe. A rodada cujo corpo abre com `Não, pelo operador: <textoDaCalibracao>:` é a própria
 *    aposentadoria aplicando o não, e não conta.
 * Devolve `[{ motivo, task, tentativa, desfecho, sha, desfeita, quando }]`, uma por aposentadoria
 * desfeita; `sha` é o commit que desfez, `desfeita` a marca.
 */
export function voltasDoRamo({ aposentadas = [], commits = [], textoDaCalibracao }) {
  exigir(typeof textoDaCalibracao === "string" && textoDaCalibracao.length > 0, "uso", "voltasDoRamo exige o texto da calibração");
  const ordem = new Map(commits.map((c, i) => [c.sha, i]));
  const daCalibracao = `${PREFIXO_DO_NAO}${textoDaCalibracao}:`;
  const reverte = (corpo, sha) => [...corpo.matchAll(REVERTE_RE)].some((m) => sha.startsWith(m[1]));
  const voltas = [];
  for (const a of aposentadas) {
    const ia = ordem.get(a.sha);
    if (ia === undefined) continue;
    let volta = null;
    for (const c of commits.slice(ia + 1)) {
      const corpo = String(c.corpo ?? "");
      if (reverte(corpo, a.sha)) volta = { desfecho: "revert", c };
      else {
        const m = RODADA_RE.exec(String(c.subject ?? ""));
        const mesma = m && m[1] === a.task && (!Number.isInteger(a.tentativa) || Number(m[2]) === a.tentativa);
        if (mesma && !corpo.trimStart().startsWith(daCalibracao)) volta = { desfecho: "rejeicao", c };
      }
      if (volta) break;
    }
    if (!volta) continue;
    voltas.push({
      motivo: a.motivo,
      task: a.task,
      tentativa: Number.isInteger(a.tentativa) ? a.tentativa : null,
      desfecho: volta.desfecho,
      sha: volta.c.sha,
      desfeita: a.sha,
      // Nunca antes da marca: relógio atrasado de quem desfez não deixa a volta antes das perguntas que aposentaram.
      quando: maisTarde(volta.c.quando, commits[ia].quando),
    });
  }
  return voltas;
}

/** O mais tarde de dois horários ISO legíveis (o ilegível não conta; os dois ilegíveis ⇒ null). */
function maisTarde(a, b) {
  const t = [a, b].map((x) => Date.parse(x ?? "")).filter(Number.isFinite);
  return t.length ? new Date(Math.max(...t)).toISOString() : null;
}

/**
 * O uso de `voltar-a-perguntar --motivo <m> --recibo "<sessao> <evento>"` (VEGA-20 T20): o motivo
 * na forma do da marca `aposentada`, e o recibo da frase do operador na conversa — a sessão e o
 * evento em que ele disse que quer voltar a ser perguntado. Devolve `{ motivo, recibo }`, o recibo
 * como token (`<sessao>/<evento>`), que o log aceita.
 */
export function exigirVoltaAMando({ motivo, recibo }) {
  exigir(MOTIVO_DA_VOLTA_RE.test(motivo ?? ""), "uso", `voltar-a-perguntar exige --motivo <motivo da parada>, veio ${JSON.stringify(motivo ?? null)}`);
  const partes = String(recibo ?? "").trim().split(/\s+/).filter(Boolean);
  exigir(
    partes.length === 2 && partes.every((p) => PARTE_DO_RECIBO_RE.test(p)),
    "recibo-ausente",
    `voltar-a-perguntar exige --recibo "<sessao> <evento>" — a sessão e o evento em que o operador disse que quer voltar a ser perguntado; veio ${JSON.stringify(recibo ?? null)}`,
  );
  return { motivo, recibo: partes.join("/") };
}


/**
 * Os eventos `volta` das aposentadorias desfeitas (`voltasDoRamo`): um por desfazer, com o
 * motivo que volta a parar, a task e a tentativa da aposentadoria, o `desfecho` (`revert` ou
 * `rejeicao`) e o `sha` do commit que desfez. A calibração (`calibracao.mjs`, T6) lê o evento como
 * recomeço do histórico do motivo e o devolve ao degrau `observacao`. `quando` é o do commit que
 * desfez: o evento repetido tem a mesma chave e não duplica.
 */
export function eventosDaVolta({ ciclo, voltas = [] }) {
  return voltas.map((v) => ({
    acao: ACAO_DA_VOLTA,
    ciclo,
    task: v.task,
    ...(Number.isInteger(v.tentativa) ? { tentativa: v.tentativa } : {}),
    motivo: v.motivo,
    desfecho: v.desfecho,
    sha: v.sha,
    quando: v.quando,
  }));
}

/**
 * O evento `volta` a mando do operador (`voltar-a-perguntar`): a sessão grava a frase dele com o
 * recibo (`<sessao>/<evento>`, de `exigirVoltaAMando`); o operador não ganha comando.
 */
export function eventoDaVoltaAMando({ ciclo, motivo, recibo }) {
  return { acao: ACAO_DA_VOLTA, ciclo, motivo, desfecho: "a-mando", recibo };
}

const BUILTINS = new Set([
  "cd", "test", "[", "[[", "export", "echo", "true", "false", ":", "exit", "return", "printf",
  "set", "unset", "shift", "read", "local", "source", ".", "pwd", "eval", "exec", "wait",
]);
/**
 * Palavras-chave de shell (C24 do VEGA-28: `for`/`do`/`done` da T10 do ATRM-52
 * saíam `binario-ausente`). As de PREFIXO vêm antes de um comando: pula-se a
 * palavra e o comando seguinte conta. As de SEGMENTO abrem cabeçalho sem
 * comando (`for x in …`, `case … in`): o segmento inteiro fica de fora. As de
 * FECHO não carregam comando.
 */
const PALAVRAS_DE_PREFIXO = new Set(["if", "then", "else", "elif", "do", "while", "until", "{", "!", "time"]);
const PALAVRAS_DE_SEGMENTO = new Set(["for", "case", "select", "function"]);
const PALAVRAS_DE_FECHO = new Set(["fi", "done", "esac", "}"]);

/**
 * Primeiro executável de cada segmento (`&&`, `||`, `;`, `|`, fim de linha),
 * fora de aspas e de parênteses, pulando atribuição `VAR=…`, palavra-chave de
 * shell e builtin. Palavra com `$` não se resolve sem rodar: fica de fora,
 * nunca acusada.
 */
export function executaveisDaVerificacao(comando) {
  const segmentos = [];
  let atual = "", aspa = null, prof = 0;
  for (let i = 0; i < comando.length; i++) {
    const c = comando[i];
    if (aspa) {
      if (c === "\\" && aspa !== "'") { atual += c + (comando[++i] ?? ""); continue; }
      if (c === aspa) aspa = null;
      atual += c;
      continue;
    }
    // Barra antes de quebra de linha é continuação: o texto segue no mesmo segmento.
    if (c === "\\" && comando[i + 1] === "\n") { i++; atual += " "; continue; }
    if (c === "\\") { atual += c + (comando[++i] ?? ""); continue; }
    // Crase abre texto de comando aninhado: `;` dentro dela não separa a Verificação.
    if (c === "'" || c === '"' || c === "`") { aspa = c; atual += c; continue; }
    // Comentário (`#` no começo de palavra) vai até o fim da linha e não é comando.
    if (c === "#" && (atual === "" || /\s$/.test(atual))) {
      while (i + 1 < comando.length && comando[i + 1] !== "\n") i++;
      continue;
    }
    if (c === "(") prof++;
    if (c === ")" && prof > 0) prof--;
    if (prof === 0 && (c === ";" || c === "|" || c === "\n" || (c === "&" && comando[i + 1] === "&"))) {
      if (c === "&" || (c === "|" && comando[i + 1] === "|")) i++;
      segmentos.push(atual);
      atual = "";
      continue;
    }
    atual += c;
  }
  segmentos.push(atual);
  const nomes = [];
  for (const seg of segmentos) {
    // Braço de `case` (`a) cmd`, `*) cmd`): o padrão antes do `)` não é comando.
    const palavras = palavrasDoSegmento(seg.trim().replace(/^[^\s()]+\)(?:\s+(?=\S)|\s*$)/, ""));
    let p = 0;
    while (
      p < palavras.length &&
      (PALAVRAS_DE_PREFIXO.has(palavras[p]) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(palavras[p]) || (p > 0 && palavras[p].startsWith("-") && PALAVRAS_DE_PREFIXO.has(palavras[p - 1])))
    )
      p++;
    // `time -p -v x`: opções seguidas de um prefixo também ficam para trás.
    while (p > 0 && p < palavras.length && palavras[p].startsWith("-") && palavras.slice(0, p).some((w) => PALAVRAS_DE_PREFIXO.has(w))) p++;
    if (PALAVRAS_DE_SEGMENTO.has(palavras[p])) continue;
    // Subshell `( … )` é uma palavra só: conta a primeira de dentro.
    const primeira = palavras[p]?.replace(/^[({]+/, "").split(/\s+/)[0]?.replace(/^(['"])(.*)\1$/, "$2");
    // Opção (`-n`, `-v`) nunca é comando: é sobra de leitura, não binário.
    if (!primeira || primeira.startsWith("-") || primeira.includes("$") || BUILTINS.has(primeira) || PALAVRAS_DE_FECHO.has(primeira)) continue;
    nomes.push(primeira);
  }
  return [...new Set(nomes)];
}

/**
 * As palavras de um segmento, cortadas em espaço só fora de aspas e de
 * parênteses (hotfix conducao-corta-paradas-de-regra): `S=$(gh api …)`,
 * `G=$(mktemp -d)/x` e `V="$(command -v y)"` são uma atribuição só. Cortar em
 * todo espaço fazia `api`, `rev-parse`, `-n`, `-v` e `-d)/x` saírem como
 * binário ausente.
 */
function palavrasDoSegmento(seg) {
  const out = [];
  let atual = "", aspa = null, prof = 0;
  for (let i = 0; i < seg.length; i++) {
    const c = seg[i];
    if (aspa) {
      if (c === "\\" && aspa !== "'") { atual += c + (seg[++i] ?? ""); continue; }
      if (c === aspa) aspa = null;
      atual += c;
      continue;
    }
    if (c === "\\") { atual += c + (seg[++i] ?? ""); continue; }
    if (c === "'" || c === '"' || c === "`") { aspa = c; atual += c; continue; }
    if (c === "(") prof++;
    if (c === ")" && prof > 0) prof--;
    if (prof === 0 && /\s/.test(c)) {
      if (atual) out.push(atual);
      atual = "";
      continue;
    }
    atual += c;
  }
  if (atual) out.push(atual);
  return out;
}


/**
 * A main anda à frente do ramo (VEGA-42 T13): há `doMain` e ele não é ancestral do HEAD.
 * `descende()` é o `merge-base --is-ancestor doMain HEAD` da casca (true/false/null). Não
 * medido (null) conta como à frente: o merge é o que decide, e conflito aborta.
 */
export function mainAFrente({ doMain, descende }) {
  return !!doMain && descende() !== true;
}

// ── a marca com host e modelo (VEGA-43 T10, D-VEGA43-4) ──────────────────────

const SLUG_DA_MARCA_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/**
 * A política do verbo `marcar T<k>`: de que host e de que modelo é a marca, e se ela já está gravada.
 * O host vem de `--host`, senão de `SISTOLI_AGENTE`; sem nenhum dos dois, do host que se reconhece no
 * ambiente (`hostDoAmbiente`, do registro da porta); sem ele, recusa (`host-ausente`): host adivinhado é marca falsa.
 * O modelo vem de `--modelo`, senão de `SISTOLI_MODELO`; sem ele, recusa (`modelo-ausente`).
 * A mesma marca (task, host e modelo) não se grava de novo: devolve `ja-marcada` com a sha da existente.
 */
export function decidirMarca({ task, host = null, modelo = null, env = {}, marcas = [] }) {
  exigir(TASK_RE.test(task ?? ""), "uso", `marcar exige T<k> (veio ${JSON.stringify(task ?? null)})`);
  const h = (host || env.SISTOLI_AGENTE || hostDoAmbiente(env) || "").trim().toLowerCase();
  exigir(h, "host-ausente", "marcar: sem --host nem SISTOLI_AGENTE, e o ambiente não é o de um host que a condução reconheça: diga o host com --host");
  exigir(SLUG_DA_MARCA_RE.test(h), "uso", `marcar: host ${JSON.stringify(h)} fora da forma (minúsculas, dígitos, ponto, hífen)`);
  const m = String(modelo || env.SISTOLI_MODELO || "").trim();
  exigir(m, "modelo-ausente", "marcar: sem --modelo nem SISTOLI_MODELO: a marca grava o modelo declarado, não adivinha");
  exigir(/^\S{1,80}$/.test(m), "uso", `marcar: modelo ${JSON.stringify(m)} fora da forma (uma palavra, até 80 caracteres)`);
  const igual = marcas.findLast((x) => x.tipo === "marcada" && x.task === task && x.host === h && x.modelo === m);
  return igual ? { gravar: false, host: h, modelo: m, sha: igual.sha } : { gravar: true, host: h, modelo: m, sha: null };
}
