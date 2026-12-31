/**
 * phase-line.mjs — a linha de uma fase, no modo novo do ciclo (VEGA-38 T21, D-VEGA38-1).
 *
 * A linha é a cópia de trabalho da condutora de uma fase: HEAD solto, com cópia no origin em
 * `refs/conducao-linha/<ciclo>/F<n>`. Não é ramo, não tem proposta nem CI. Cada condutora enxerga o
 * que as outras fases já entregaram pela ponta juntada (`refs/conducao-junta/<ciclo>`; antes da
 * primeira junção, o ramo do ciclo), que entra na linha por merge, nunca por avanço rápido, para o
 * `--first-parent` da linha seguir dando só os commits dela. A fase da árvore mora num arquivo da
 * pasta git dela: os verbos a leem sem que ninguém a repita, e outra árvore não a vê.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PRAZO_REDE_MS, git as run, tentarGit as attempt } from "./git-exec.mjs";
import { ErroPlano } from "./ler-plano.mjs";

export const PHASE_RE = /^F\d{1,2}$/;
export const lineRef = (ciclo, phase) => `refs/conducao-linha/${ciclo}/${phase}`;
export const lineLocalRef = (ciclo, phase) => `refs/conducao-local/${ciclo}/linha/${phase}`;
export const joinRef = (ciclo) => `refs/conducao-junta/${ciclo}`;

const stateFile = (repo) => path.join(path.resolve(repo, run(repo, ["rev-parse", "--git-dir"])), "conducao-linha");

/** Grava que esta árvore é a linha de `phase`. */
export function setLinePhase(repo, ciclo, phase) {
  if (!PHASE_RE.test(phase ?? "")) throw new ErroPlano("uso", `--fase exige F<n>, veio ${JSON.stringify(phase ?? null)}`);
  const current = linePhase(repo, ciclo);
  // A linha é de uma fase do começo ao fim: trocar publicaria o HEAD dela na linha da outra.
  if (current && current !== phase) throw new ErroPlano("linha-de-outra-fase", `esta árvore é a linha da ${current}, não da ${phase}`);
  writeFileSync(stateFile(repo), `${ciclo} ${phase}\n`);
}

/** A fase da linha desta árvore neste ciclo, ou `null` (árvore que não é linha). */
export function linePhase(repo, ciclo) {
  try {
    const [deQual, phase] = readFileSync(stateFile(repo), "utf8").trim().split(" ");
    return deQual === ciclo && PHASE_RE.test(phase ?? "") ? phase : null;
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

const taskOfSubject = (s) => /-F\d{1,2}\/(T\d{1,3})\b/.exec(s)?.[1] ?? /^Conducao: (T\d{1,3}) /.exec(s)?.[1] ?? null;

/** As tasks dos commits da própria linha (`--first-parent`, desde a base comum) que tocam os arquivos. */
function tasksOfLine(repo, tip, files) {
  const base = attempt(repo, ["merge-base", "HEAD", tip]);
  const range = base.status === 0 && base.saida ? `${base.saida.trim()}..HEAD` : "HEAD";
  const subjects = run(repo, ["log", "--first-parent", "--format=%s", range, "--", ...files]);
  return [...new Set(subjects.split("\n").map(taskOfSubject).filter(Boolean))];
}

/**
 * Traz para a linha a ponta juntada, buscada agora. Busca que falha, ou sem ponta nenhuma, é erro
 * (nunca "nada entrou"). Devolve `{ received: false }` quando a linha já a tem, `{ received: true,
 * tip }` depois do merge, ou `{ conflict: true, tip, files, tasks }` com a mescla abortada. `fence`
 * (a cerca da posse) roda antes de o merge gravar.
 */
export function receiveJoined({ repo, ciclo, phase, fence = () => {} }) {
  const branch = `refs/heads/ciclo-${ciclo}`;
  const join = joinRef(ciclo);
  const ls = attempt(repo, ["ls-remote", "origin", join, branch], { rede: true, prazoMs: PRAZO_REDE_MS });
  if (ls.status !== 0) throw new ErroPlano("junta-ilegivel", `não li a ponta juntada de ${ciclo} no origin: ${String(ls.erro).split("\n")[0]}`);
  const found = new Set(String(ls.saida).split("\n").map((l) => l.split("\t")[1]?.trim()).filter(Boolean));
  const source = found.has(join) ? join : found.has(branch) ? branch : null;
  if (!source) throw new ErroPlano("junta-ausente", `o origin não tem ${join} nem ${branch}: não há de onde ver as outras fases`);
  const local = `refs/conducao-busca/${ciclo}/junta/${phase}`;
  const fetched = attempt(repo, ["fetch", "--no-tags", "--quiet", "origin", `+${source}:${local}`], { rede: true });
  if (fetched.status !== 0) throw new ErroPlano("junta-ilegivel", `a busca de ${source} falhou: ${String(fetched.erro).split("\n")[0]}`);
  const tip = run(repo, ["rev-parse", local]);
  attempt(repo, ["update-ref", "-d", local]);
  if (attempt(repo, ["merge-base", "--is-ancestor", tip, "HEAD"]).status === 0) return { received: false, tip };
  fence();
  const merge = attempt(repo, ["merge", "--no-ff", "--no-edit", "--quiet", "-m", `Linha de ${phase} recebe a ponta juntada de ${ciclo}`, tip]);
  if (merge.status === 0) return { received: true, tip };
  const files = String(attempt(repo, ["diff", "--name-only", "--diff-filter=U"]).saida ?? "").split("\n").filter(Boolean);
  const aborted = attempt(repo, ["merge", "--abort"]);
  if (attempt(repo, ["rev-parse", "-q", "--verify", "MERGE_HEAD"]).status === 0)
    throw new ErroPlano("junta-presa", `a mescla da ponta juntada falhou e o abort não a desfez (${String(aborted.erro).split("\n")[0]}): MERGE_HEAD segue em ${repo}`);
  if (!files.length) throw new ErroPlano("junta-falhou", `a linha não recebeu a ponta juntada: ${String(merge.erro).split("\n").slice(-2).join(" | ")}`);
  return { conflict: true, tip, files, tasks: tasksOfLine(repo, tip, files) };
}

/** Os dois merges que a condução faz sozinha entre linha e ramo: a linha que recebe a ponta juntada, e a junção da entrega. */
const isJunctionSubject = (subject, ciclo) => {
  const found = /^Linha de F\d{1,2} recebe a ponta juntada de (\S+)$/.exec(subject) ?? /^Junta a F\d{1,2} ao ciclo (\S+): (?:desfaz )?T\d{1,3}$/.exec(subject);
  return found?.[1] === ciclo;
};

/**
 * Os commits que mexeram em `file` de `base` até HEAD, do mais novo ao mais antigo, seguindo as junções
 * de fase: `{ sha, merge, junction }`. No modo novo o re-plano nasce na linha de uma fase e chega às outras pelo
 * segundo pai do merge da junção; o `--first-parent` sozinho não o vê. O merge da junção dá lugar aos
 * commits que trouxe (`junction: true`) só quando tudo nele é re-plano do ciclo: assunto da condução, dois
 * pais, `file` igual ao da mescla sem mão, e, do lado trazido, nenhum commit da `main`, nenhum outro merge
 * que mude `file` e nenhum que descarte a mudança de um pai (a junção a tiraria daqui sem commit que o
 * diga). Senão fica o próprio merge, que quem lê trata como merge de fora.
 */
export function planCommitsThroughJunctions({ repo, ciclo, base, file }) {
  const lines = (args) => run(repo, args).split("\n").filter(Boolean);
  // Saída 1 é o caminho (ou a árvore) que não existe; prazo estourado e falha do git lançam.
  const blobAt = (tree) => {
    const r = attempt(repo, ["rev-parse", "-q", "--verify", `${tree}:${file}`]);
    if (r.status !== 0 && r.status !== 1) throw new ErroPlano("plano-ilegivel", `não li ${file} em ${tree.slice(0, 8)}: ${String(r.erro).split("\n")[0]}`);
    return r.saida;
  };
  // Só o "não" do git (saída 1) prova que o commit não é da main; ref ausente ou erro não prova.
  const outsideMain = (sha) => attempt(repo, ["merge-base", "--is-ancestor", sha, "refs/remotes/origin/main"]).status === 1;
  const mergedClean = (sha, first, second) => {
    // Conflito em algum arquivo ainda dá a árvore, e só importa se `file` está entre eles; falha não dá árvore.
    const r = attempt(repo, ["merge-tree", "--write-tree", "--name-only", "--no-messages", first, second]);
    const [tree, ...conflicted] = r.saida.split("\n");
    return /^[0-9a-f]{40,64}$/.test(tree) && !conflicted.includes(file) && blobAt(tree) === blobAt(sha);
  };
  const walk = (tip, not, inside = false) => {
    const range = [tip, ...not.map((n) => `^${n}`)];
    const plain = new Set(lines(["rev-list", "--first-parent", "--no-merges", ...range, "--", file]));
    return lines(["rev-list", "--first-parent", "--parents", ...range]).flatMap((line) => {
      const [sha, first, ...others] = line.split(" ");
      if (!others.length) return plain.has(sha) ? [{ sha, merge: false, junction: false }] : [];
      const opaque = [{ sha, merge: true, junction: false }];
      if (blobAt(sha) === blobAt(first)) return !inside || others.every((o) => mergedClean(sha, first, o)) ? [] : opaque;
      if (others.length > 1 || !isJunctionSubject(run(repo, ["log", "-1", "--format=%s", sha]), ciclo) || !mergedClean(sha, first, others[0])) return opaque;
      // Dentro de uma junção, a linha que só recebeu o que este lado já tem não traz nada de novo.
      if (inside && !lines(["rev-list", "-1", others[0], ...not.map((n) => `^${n}`)]).length) return [];
      const brought = walk(others[0], [...not, first], true);
      if (!brought.length || !brought.every((c) => !c.merge && outsideMain(c.sha))) return opaque;
      return brought.map((c) => ({ ...c, junction: true }));
    });
  };
  const seen = new Set();
  return walk("HEAD", [base]).filter((c) => !seen.has(c.sha) && seen.add(c.sha));
}
