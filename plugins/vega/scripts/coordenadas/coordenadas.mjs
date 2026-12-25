/**
 * coordenadas.mjs — as quatro coordenadas de toda pergunta, task e despacho (VEGA-39 T3, D-VEGA39-1 e D-VEGA39-5).
 *
 * Quem emite escreve, no ato, o estrago se der errado, a etapa da fábrica, quem decide e o
 * que toca. Cada coordenada tem três níveis: ela inteira, o gênero e a espécie. Os níveis
 * ficam em lista ordenada (a posição no caminho é o nível), e a conferência é por prefixo:
 * coordenada com menos níveis é válida, e um nível acrescentado depois (abaixo da espécie ou
 * entre dois) não invalida o que já foi escrito (D-VEGA39-1).
 *
 * São réguas cruzadas com aninhamento de gênero e espécie. A ordem de peso: o estrago limita
 * (o pior estrago da task é o teto do que um sim pode cobrir); etapa, quem decide e o que toca
 * agrupam. As espécies de "o que toca" próprias de um projeto (na Sistoli, as doze classes de
 * `executor-tier-policy.md`) entram por `opcoes.especies`, do adaptador, nunca daqui.
 *
 * Forma escrita: `{ estrago: "nao_volta/publicacao", etapa: "execucao", quem_decide: "engenharia", o_que_toca: "tela/C4" }`
 * — o valor é o caminho abaixo da coordenada, gênero e depois espécie, separados por `/`.
 */

/** A ordem de peso das coordenadas: a primeira limita, as outras agrupam. */
export const ORDEM_DE_PESO = Object.freeze(["estrago", "etapa", "quem_decide", "o_que_toca"]);

const gen = (id, ...especies) => Object.freeze({ id, especies: Object.freeze(especies) });

/**
 * Os níveis de cada coordenada: `generos` em lista ordenada (do menos ao mais pesado no
 * estrago), cada um com a lista ordenada das suas espécies.
 */
export const COORDENADAS = Object.freeze({
  estrago: Object.freeze({
    id: "estrago",
    papel: "limita",
    generos: Object.freeze([
      gen("desfaz_no_git", "arquivo_local", "ramo_do_ciclo"),
      gen("nao_volta", "publicacao", "banco_de_producao", "mensagem_externa"),
      gen("do_medico", "laudo_assinado", "caminho_clinico"),
    ]),
  }),
  etapa: Object.freeze({
    id: "etapa",
    papel: "agrupa",
    generos: Object.freeze([
      gen("desenho", "brainstorm", "esboco"),
      gen("planejamento", "write_plan", "plan_review"),
      gen("execucao", "task", "fechamento_de_fase"),
      gen("fechamento", "close_cycle", "publicacao"),
    ]),
  }),
  quem_decide: Object.freeze({
    id: "quem_decide",
    papel: "agrupa",
    generos: Object.freeze([
      gen("engenharia", "operador_da_sessao", "alcada_de_arquitetura"),
      gen("socio", "qualquer_socio"),
      gen("medico", "paridade"),
    ]),
  }),
  o_que_toca: Object.freeze({
    id: "o_que_toca",
    papel: "agrupa",
    generos: Object.freeze([
      gen("banco"),
      gen("funcao"),
      gen("tela"),
      gen("prosa"),
      gen("harness"),
    ]),
  }),
});

const SEPARADOR = "/";

/** Os gêneros e espécies de uma coordenada, somadas as espécies próprias do projeto (`{ <coordenada>: { <gênero>: [espécie, …] } }`). */
function niveisDe(coordenada, especies = {}) {
  const base = COORDENADAS[coordenada];
  const extras = especies?.[coordenada] ?? {};
  return base.generos.map((g) => ({ id: g.id, especies: [...g.especies, ...(extras[g.id] ?? []).filter((e) => !g.especies.includes(e))] }));
}

/**
 * Confere uma coordenada escrita por prefixo e devolve o caminho dela do topo até o nível
 * escrito: `["estrago", "nao_volta", "publicacao"]`. Coordenada inexistente, gênero
 * inexistente, espécie fora do gênero e nível a mais que o último existente são recusados.
 * @returns {{ ok: true, caminho: string[] } | { ok: false, motivo: string }}
 */
export function conferirCoordenada(coordenada, escrita, opcoes = {}) {
  if (!Object.hasOwn(COORDENADAS, coordenada)) return { ok: false, motivo: `coordenada inexistente: ${JSON.stringify(coordenada)}` };
  if (typeof escrita !== "string" || !escrita.trim()) return { ok: false, motivo: `${coordenada}: faltando o valor` };
  const partes = escrita.split(SEPARADOR);
  if (partes.some((p) => !p)) return { ok: false, motivo: `${coordenada}: nível vazio em ${JSON.stringify(escrita)}` };
  const [genero, especie, ...sobra] = partes;
  const generos = niveisDe(coordenada, opcoes.especies);
  const g = generos.find((x) => x.id === genero);
  if (!g) return { ok: false, motivo: `${coordenada}: gênero inexistente ${JSON.stringify(genero)} (valem: ${generos.map((x) => x.id).join(", ")})` };
  if (sobra.length) return { ok: false, motivo: `${coordenada}: nível a mais em ${JSON.stringify(escrita)} (só há gênero e espécie)` };
  if (especie === undefined) return { ok: true, caminho: [coordenada, genero] };
  if (!g.especies.includes(especie)) return { ok: false, motivo: `${coordenada}: espécie ${JSON.stringify(especie)} fora do gênero ${genero} (valem: ${g.especies.join(", ") || "nenhuma"})` };
  return { ok: true, caminho: [coordenada, genero, especie] };
}

/**
 * O que se aproveita de uma coordenada escrita à mão: ela inteira, ou só o gênero quando a espécie não
 * existe. Gênero fora da lista não se aproveita, e o motivo traz os válidos. A task de plano não passa por
 * aqui: lá a espécie desconhecida segue recusada (`conferirCoordenada`).
 * @returns {{ ok: true, valor: string } | { ok: false, motivo: string }}
 */
export function aproveitarCoordenada(coordenada, escrita, opcoes = {}) {
  if (conferirCoordenada(coordenada, escrita, opcoes).ok) return { ok: true, valor: escrita };
  const genero = typeof escrita === "string" ? escrita.split(SEPARADOR)[0] : escrita;
  const r = conferirCoordenada(coordenada, genero, opcoes);
  return r.ok ? { ok: true, valor: genero } : { ok: false, motivo: r.motivo };
}

/**
 * Confere as quatro coordenadas de uma vez: as quatro presentes, nenhuma a mais, cada uma
 * conferida por prefixo. Devolve os caminhos na ordem de peso.
 * @returns {{ ok: true, caminhos: Record<string, string[]> } | { ok: false, motivos: string[] }}
 */
export function conferirCoordenadas(escritas, opcoes = {}) {
  if (!escritas || typeof escritas !== "object" || Array.isArray(escritas)) return { ok: false, motivos: ["coordenadas: esperado objeto com as quatro coordenadas"] };
  const motivos = [];
  const caminhos = {};
  for (const c of ORDEM_DE_PESO) {
    if (!Object.hasOwn(escritas, c)) {
      motivos.push(`${c}: coordenada faltando`);
      continue;
    }
    const r = conferirCoordenada(c, escritas[c], opcoes);
    if (r.ok) caminhos[c] = r.caminho;
    else motivos.push(r.motivo);
  }
  for (const k of Object.keys(escritas)) if (!ORDEM_DE_PESO.includes(k)) motivos.push(`coordenada inexistente: ${JSON.stringify(k)}`);
  return motivos.length ? { ok: false, motivos } : { ok: true, caminhos };
}

/** O peso do estrago escrito (0 = desfaz no git); o teto que um sim cobre. `null` se a coordenada não confere. */
export function pesoDoEstrago(escrita) {
  const r = conferirCoordenada("estrago", escrita);
  return r.ok ? COORDENADAS.estrago.generos.findIndex((g) => g.id === r.caminho[1]) : null;
}
