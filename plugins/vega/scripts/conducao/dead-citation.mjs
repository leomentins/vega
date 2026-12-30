/**
 * dead-citation.mjs — a instrução que só citava o que a task tirou (VEGA-38 T81, AC-VEGA38-28).
 *
 * A operária avisa `classe:citacao-morta sha:<sha>`; aqui o diff prova, ou não, que a troca é só de
 * citação. Confirmada, a pergunta fica com a condutora; tudo o que a prova não reconhece sobe ao
 * operador. A base é o marcador da tentativa e o plano é o autorizado, nunca o da ponta.
 *
 * Conferem-se os arquivos da faixa fora dos Outputs (os dos Outputs o plano já autorizou) e fora
 * dos carimbos de revisão. Cada um tem de ser `.md` de skill, de regra ou de instrução de sessão do
 * adaptador, com as mesmas linhas na mesma posição, diferentes só dentro de crase simples, e cada
 * trecho trocado provado.
 */
import path from "node:path";
import { casaAlgum, casaProtegido, git } from "./ler-plano.mjs";
import { definemAParadaDe, NUNCA_PELO_CARIMBO, SEGUEM_PERGUNTANDO } from "./consentimento.mjs";

/** As instruções que a exceção alcança, mais as de sessão que o adaptador declara em `.md`. */
const SKILLS_E_REGRAS = Object.freeze(["**/skills/**/*.md", "**/rules/**/*.md"]);
/** `.*\/rules/**` segue perguntando no resto da condução; aqui é a própria superfície da exceção. */
const GLOB_DE_RULES = ".*/rules/**";
const CARIMBOS = ".agents/ciclo/**/notes/reviews/*.md";
const ARQUIVO_DE_TESTE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const PLANO_E_ESTADO = ".agents/ciclo/**";
const ARQUIVO_REGULAR = /^100(?:644|755)$/;
const NOME_DE_PECA = /^(?:--?)?[A-Za-z][A-Za-z0-9-]{2,}$/;
const METACARACTERE = /[;&|<>$\\]/;
/** O conferidor de nomes, pelo lugar dele na pasta do host; tem de já existir na base e chegar igual. */
const CONFERENCIA = /^node (\.[a-z]+\/scripts\/planning-pipeline\/assert-test-names\.mjs) --file ([\w./-]+)((?: --name (?:"[^"]+"|'[^']+'))+)$/;

class Nao extends Error {
  constructor(motivo, caminho = null) {
    super(motivo);
    this.motivo = motivo;
    this.caminho = caminho;
  }
}

const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const contemNome = (texto, nome) => new RegExp(`(?<![\\w-])${escapar(nome)}(?![\\w-])`).test(texto);
const entreCrases = (texto) => [...String(texto).matchAll(/`([^`\n]+)`/g)].map((m) => m[1].trim());

function arvoreDe(repo, rev) {
  return git(repo, ["ls-tree", "-r", "-z", "--name-only", rev]).split("\0").filter(Boolean);
}

/** Os arquivos da árvore que o trecho `t` endereça: o caminho inteiro ou um sufixo por segmento. */
const enderecados = (arvore, t) => arvore.filter((p) => p === t || p.endsWith(`/${t}`));

function renomeados(repo, base, ponta) {
  const campos = git(repo, ["diff", "-M", "--name-status", "-z", base, ponta]).split("\0");
  const out = new Map();
  for (let i = 0; i < campos.length - 1; ) {
    if (campos[i].startsWith("R")) {
      out.set(campos[i + 1], campos[i + 2]);
      i += 3;
    } else i += 2;
  }
  return out;
}

/** As linhas que moram em bloco cercado ou no frontmatter. */
function linhasIntocaveis(linhas) {
  const out = new Set();
  let cerca = null;
  let frontmatter = linhas[0]?.trim() === "---";
  linhas.forEach((l, i) => {
    if (frontmatter) {
      out.add(i);
      if (i > 0 && l.trim() === "---") frontmatter = false;
      return;
    }
    const m = /^\s*(?:>\s*)*(?:(?:[-*+]|\d+[.)])\s+)?(`{3,}|~{3,})(.*)$/.exec(l);
    if (cerca) {
      out.add(i);
      if (m && m[1].startsWith(cerca) && !m[2].trim()) cerca = null;
    } else if (m) {
      out.add(i);
      cerca = m[1];
    }
  });
  return out;
}

/** A palavra do trecho ainda endereça arquivo ou pasta da árvore? Padrão com curinga conta como que sim. */
function aindaEndereca(arvore, palavra) {
  return palavra.split("=").some((parte) => {
    const limpa = parte.replace(/^["'(]+|["'),;.]+$/g, "").replace(/(?::\d+)+$/, "");
    if (!limpa) return false;
    const t = path.posix.normalize(limpa).replace(/^(?:\.\.\/)+/, "").replace(/\/+$/, "");
    if (t === "." || t === "..") return false;
    return /[*?[{]/.test(t) || enderecados(arvore, t).length > 0 || arvore.some((p) => p.startsWith(`${t}/`) || p.includes(`/${t}/`));
  });
}

/** O que a task tirou por ordem do plano: arquivos `(delete)` e verbos ou opções dos Steps. */
function pecasTiradas({ repo, base, ponta, bullets, arvoreBase, arvorePonta }) {
  const outputsCrus = bullets.get("Outputs") ?? "";
  // Só a entrada declarada vale como Output: caminho citado em prosa na linha segue conferido.
  const outputs = [...outputsCrus.matchAll(/`([^`\s]+)`\s*\((?:create|modify|delete)\b/g)].map((m) => m[1]);
  const arquivos = [...outputsCrus.matchAll(/`([^`\n]+)`\s*\(delete\b/g)].map((m) => m[1]).filter((p) => arvoreBase.includes(p) && !arvorePonta.includes(p));
  const nomes = new Map();
  const ler = (rev, p) => git(repo, ["cat-file", "blob", `${rev}:${p}`]);
  for (const nome of new Set(entreCrases(bullets.get("Steps") ?? "").filter((v) => NOME_DE_PECA.test(v)))) {
    const donos = outputs.filter((p) => arvoreBase.includes(p) && arvorePonta.includes(p) && contemNome(ler(base, p), nome));
    if (donos.length && donos.every((p) => !contemNome(ler(ponta, p), nome))) nomes.set(nome, donos);
  }
  return { outputs, arquivos, nomes };
}

/** O teste nomeado existe no arquivo, na ponta. */
function testeExiste(repo, ponta, arvore, arquivo, nomes) {
  if (!arvore.includes(arquivo)) return false;
  const texto = git(repo, ["cat-file", "blob", `${ponta}:${arquivo}`]);
  // A chamada abre a linha: teste em comentário não conta.
  return nomes.every((n) => new RegExp(`^\\s*(?:await )?(?:test|it)\\(\\s*(["'\`])${escapar(n)}\\1`, "m").test(texto));
}

/** Um trecho em crase trocado: o antigo cita peça tirada, e o novo é o endereço novo ou uma conferência. */
function provarTroca({ repo, ponta, antes, depois, pecas, arvorePonta, rename, conferidores }) {
  if (METACARACTERE.test(antes) || METACARACTERE.test(depois)) throw new Nao("comando-encadeado");
  const palavras = antes.split(/\s+/).filter(Boolean);
  const citaArquivo = [];
  for (const palavra of palavras) {
    const t = palavra.replace(/^\.\//, "");
    if (!t.includes(".")) continue;
    const tirado = pecas.arquivos.find((p) => p === t || p.endsWith(`/${t}`));
    if (tirado && !enderecados(arvorePonta, t).length) citaArquivo.push({ palavra, tirado });
  }
  const scripts = palavras.filter((p) => /\.[cm]?[jt]sx?$|\.sh$|\.py$/.test(p)).map((p) => p.replace(/^\.\//, ""));
  // O nome sozinho no trecho, ou junto do script dono: `git status` não cita a opção `status` de outro.
  const nomesCitados = [...pecas.nomes].filter(
    ([nome, donos]) => antes === nome || (scripts.length > 0 && contemNome(antes, nome) && scripts.every((s) => donos.some((d) => d === s || d.endsWith(`/${s}`)))),
  );
  const citaNome = nomesCitados.length > 0;
  if (!citaArquivo.length && !citaNome) throw new Nao("peca-nao-tirada");

  const conferencia = CONFERENCIA.exec(depois);
  if (conferencia && conferidores.includes(conferencia[1])) {
    const nomes = [...conferencia[3].matchAll(/--name (?:"([^"]+)"|'([^']+)')/g)].map((m) => m[1] ?? m[2]);
    // Só a peça tirada (e o script dono do nome) pode sumir junto: outra ordem do trecho não some calada.
    const tiradas = new Set(citaArquivo.map((c) => c.palavra));
    const donos = nomesCitados.flatMap(([, d]) => d);
    const outra = palavras.find(
      (p) => !tiradas.has(p) && !donos.some((d) => d === p.replace(/^\.\//, "") || d.endsWith(`/${p}`)) && aindaEndereca(arvorePonta, p),
    );
    if (outra) throw new Nao("palavra-que-ainda-existe");
    const arquivo = conferencia[2];
    if (ARQUIVO_DE_TESTE.test(arquivo) && !casaProtegido(arquivo, [CARIMBOS]) && testeExiste(repo, ponta, arvorePonta, arquivo, nomes)) return;
    throw new Nao("teste-ausente");
  }
  if (citaArquivo.length === 1) {
    const [{ palavra, tirado }] = citaArquivo;
    const destino = rename.get(tirado);
    // O destino é o que o plano declarou, nunca a pasta que a conferência pula.
    if (destino && pecas.outputs.includes(destino) && !casaProtegido(destino, [CARIMBOS])) {
      const segmentos = destino.split("/");
      const formas = segmentos.map((_, i) => segmentos.slice(i).join("/")).filter((f) => enderecados(arvorePonta, f).length === 1);
      if (formas.some((f) => palavras.map((p) => (p === palavra ? f : p)).join(" ") === depois && antes.split(palavra).join(f) === depois)) return;
    }
  }
  throw new Nao("trecho-novo-nao-reconhecido");
}

/**
 * A prova sobre `base..ponta` (shas no repositório). `bullets` são os da task no plano autorizado.
 * Devolve `{ confirmada, motivo, caminhos, trocas: [{ arquivo, antes, depois }] }`.
 */
export function provarCitacaoMorta({ repo, base, ponta, bullets, codigo, instrucoes = [] }) {
  const alcancadas = [...SKILLS_E_REGRAS, ...instrucoes.filter((g) => g.endsWith(".md"))];
  const caminhos = [];
  const trocas = [];
  try {
    if (git(repo, ["rev-list", "--merges", `${base}..${ponta}`]).trim()) throw new Nao("merge-na-faixa");
    const proibidos = [
      ...SEGUEM_PERGUNTANDO.filter((g) => g !== GLOB_DE_RULES),
      ...NUNCA_PELO_CARIMBO,
      ...definemAParadaDe(codigo),
      ...(codigo.caminhosQuePerguntam ?? codigo.caminhosProtegidos),
    ];
    const arvoreBase = arvoreDe(repo, base);
    const arvorePonta = arvoreDe(repo, ponta);
    const pecas = pecasTiradas({ repo, base, ponta, bullets, arvoreBase, arvorePonta });
    const rename = renomeados(repo, base, ponta);
    const mudados = new Set(git(repo, ["diff", "--name-only", "--no-renames", "-z", base, ponta]).split("\0"));
    const conferidores = arvoreBase.filter((p) => arvorePonta.includes(p) && !mudados.has(p));
    const campos = git(repo, ["diff", "--raw", "-z", "--no-renames", "--no-abbrev", "--ignore-submodules=none", base, ponta]).split("\0");
    for (let i = 0; i + 1 < campos.length; i += 2) {
      const [modoAntes, modoDepois, , , status] = campos[i].slice(1).split(" ");
      const arquivo = campos[i + 1];
      if (casaAlgum(arquivo, [CARIMBOS])) continue;
      // Antes dos Outputs: o que sobe, sobe mesmo declarado.
      if (casaProtegido(arquivo, [...proibidos, PLANO_E_ESTADO])) throw new Nao("caminho-que-sobe", arquivo);
      if (pecas.outputs.includes(arquivo)) continue;
      if (!casaAlgum(arquivo, alcancadas)) throw new Nao("fora-das-instrucoes", arquivo);
      if (status !== "M" || modoAntes !== modoDepois || !ARQUIVO_REGULAR.test(modoDepois)) throw new Nao("arquivo-criado-apagado-ou-de-outro-modo", arquivo);
      const antigas = git(repo, ["cat-file", "blob", `${base}:${arquivo}`]).split("\n");
      const novas = git(repo, ["cat-file", "blob", `${ponta}:${arquivo}`]).split("\n");
      if (antigas.length !== novas.length) throw new Nao("linha-apagada-ou-criada", arquivo);
      const fora = new Set([...linhasIntocaveis(antigas), ...linhasIntocaveis(novas)]);
      caminhos.push(arquivo);
      for (let n = 0; n < antigas.length; n++) {
        const [antes, depois] = [antigas[n], novas[n]];
        if (antes === depois) continue;
        if (fora.has(n)) throw new Nao("bloco-cercado-ou-frontmatter", arquivo);
        const a = antes.split("`");
        const d = depois.split("`");
        if (antes.includes("``") || depois.includes("``") || a.length % 2 === 0 || d.length !== a.length) throw new Nao("crases", arquivo);
        for (let j = 0; j < a.length; j++) {
          if (a[j] === d[j]) continue;
          if (j % 2 === 0) throw new Nao("texto-fora-das-crases", arquivo);
          provarTroca({ repo, ponta, antes: a[j], depois: d[j], pecas, arvorePonta, rename, conferidores });
        }
        trocas.push({ arquivo, antes, depois });
      }
    }
    if (!trocas.length) throw new Nao("sem-troca");
    return { confirmada: true, motivo: null, caminhos, trocas };
  } catch (e) {
    const motivo = e instanceof Nao ? e.motivo : `erro: ${String(e?.message ?? e).split("\n")[0]}`;
    return { confirmada: false, motivo, caminhos: e instanceof Nao && e.caminho ? [e.caminho] : [], trocas: [] };
  }
}

/** A ponta de uma referência do origin, com os objetos buscados; a temporária não fica. */
function buscarDoOrigin(repo, ref, temp) {
  git(repo, ["fetch", "--no-tags", "--quiet", "origin", `+${ref}:${temp}`]);
  const sha = git(repo, ["rev-parse", "--verify", `${temp}^{commit}`]).trim();
  git(repo, ["update-ref", "-d", temp]);
  return sha;
}

const refDaTentativa = (ciclo, task, tentativa) => `refs/conducao/${ciclo}/${task}/${tentativa}`;
const refTemporaria = (ciclo, task, tentativa, nome) => `refs/conducao-retomar/${ciclo}/citacao/${task}/${tentativa}/${nome}`;

const refConferida = (ciclo, task, tentativa) => `refs/conducao-retomar/${ciclo}/citacao/${task}/${tentativa}/conferida`;

function nonceDoMarcador(repo, task, tentativa, ponta) {
  const prefixo = `Conducao: abrir ${task} tentativa ${tentativa} nonce `;
  const assunto = git(repo, ["log", "--fixed-strings", `--grep=${prefixo}`, "--format=%s", ponta])
    .split("\n")
    .find((s) => s.startsWith(prefixo));
  return assunto?.slice(prefixo.length) ?? "";
}

function marcadorDa(repo, { task, tentativa, nonce, ponta }) {
  const assunto = `Conducao: abrir ${task} tentativa ${tentativa} nonce ${nonce}`;
  const achados = git(repo, ["log", "--fixed-strings", `--grep=${assunto}`, "--format=%H%x09%s", ponta])
    .split("\n")
    .map((l) => l.split("\t"))
    .filter(([, s]) => s === assunto);
  // Um segundo commit com o mesmo assunto encurtaria a faixa conferida.
  if (achados.length !== 1) throw new Error("marcador da tentativa ausente ou repetido");
  const [[marcador]] = achados;
  if (git(repo, ["rev-parse", `${marcador}^{tree}`]) !== git(repo, ["rev-parse", `${marcador}^^{tree}`])) throw new Error("marcador da tentativa não é vazio");
  // O marcador nasce sobre o ramo: commit da operária posto antes dele ficaria fora da faixa.
  git(repo, ["merge-base", "--is-ancestor", `${marcador}^`, "HEAD"]);
  return marcador;
}

function bulletsDaTask(repo, planoBlob, task, codigo) {
  const t = codigo.plano.ler(git(repo, ["cat-file", "blob", planoBlob])).tasks.find((x) => x.id === task);
  if (!t) throw new Error(`${task} fora do plano autorizado`);
  return t.bullets;
}

/**
 * A conferência do aviso: o `sha` que ele nomeia tem de ser a ponta da tentativa no origin.
 * Nunca lança; o que não se lê não confirma.
 */
export function conferirCitacaoMorta({ repo, ciclo, task, tentativa, nonce, sha, planoBlob, codigo, instrucoes }) {
  try {
    const ponta = buscarDoOrigin(repo, refDaTentativa(ciclo, task, tentativa), refTemporaria(ciclo, task, tentativa, "ponta"));
    // Registrada antes de qualquer recusa: a trazida não depende da referência de aviso da operária.
    git(repo, ["update-ref", refConferida(ciclo, task, tentativa), ponta]);
    if (!/^[0-9a-f]{8,40}$/.test(sha ?? "")) throw new Error("aviso sem sha");
    if (!ponta.startsWith(sha)) throw new Error("a ponta da tentativa no origin não é o sha do aviso");
    const carregado = codigo();
    const base = marcadorDa(repo, { task, tentativa, nonce, ponta });
    const prova = provarCitacaoMorta({ repo, base, ponta, bullets: bulletsDaTask(repo, planoBlob, task, carregado), codigo: carregado, instrucoes });
    return { ...prova, sha: ponta };
  } catch (e) {
    return { confirmada: false, motivo: `erro: ${String(e?.message ?? e).split("\n")[0]}`, caminhos: [], trocas: [], sha: null };
  }
}

/**
 * Na trazida: a tentativa que avisou citação morta refaz a prova sobre o sha que chega. `null` quando
 * não houve citação morta; senão o sha conferido, com `motivo` no que não se provou. Ponta sem troca
 * fora dos Outputs passa.
 */
export function refazerNaTrazida({ repo, ciclo, task, tentativa, sha = null, planoBlob, codigo, instrucoes }) {
  const ref = `refs/conducao-aviso/${ciclo}/${task}/${tentativa}`;
  let avisado = null;
  if (git(repo, ["ls-remote", "origin", ref]).trim()) {
    const aviso = buscarDoOrigin(repo, ref, refTemporaria(ciclo, task, tentativa, "aviso"));
    avisado = git(repo, ["log", "--first-parent", "--max-count=50", "--format=%s", aviso])
      .split("\n")
      .find((l) => l.startsWith(`${task}-`) && /\sclasse:citacao-morta\s/.test(l));
  }
  const conferida = git(repo, ["for-each-ref", "--format=%(objectname)", refConferida(ciclo, task, tentativa)]).trim();
  if (!avisado && !conferida) return null;
  const ponta = buscarDoOrigin(repo, refDaTentativa(ciclo, task, tentativa), refTemporaria(ciclo, task, tentativa, "trazida"));
  const trazido = sha ? git(repo, ["rev-parse", "--verify", `${sha}^{commit}`]).trim() : ponta;
  const nonce = avisado?.trim().split(/\s+/).at(-1) ?? nonceDoMarcador(repo, task, tentativa, conferida);
  const carregado = codigo();
  const base = marcadorDa(repo, { task, tentativa, nonce, ponta: trazido });
  const prova = provarCitacaoMorta({ repo, base, ponta: trazido, bullets: bulletsDaTask(repo, planoBlob, task, carregado), codigo: carregado, instrucoes });
  const passa = prova.confirmada || prova.motivo === "sem-troca";
  return { sha: trazido, motivo: passa ? null : prova.motivo, caminhos: prova.caminhos };
}

/**
 * O que o `trazer` faz com a prova refeita. Sem falta, segue no sha provado. Com falta, só o
 * `--aprovado` que confere com a ponta a trazer segue; senão pergunta.
 */
export function desfechoDaTrazida({ refeita, sha = null, aprovado = null, confere }) {
  if (!refeita) return { pergunta: false, sha };
  if (!refeita.motivo) return { pergunta: false, sha: sha ?? refeita.sha };
  const aprovada = Boolean(aprovado && refeita.sha && confere(aprovado, refeita.sha));
  return { pergunta: !aprovada, sha: sha ?? (aprovada ? refeita.sha : null) };
}
