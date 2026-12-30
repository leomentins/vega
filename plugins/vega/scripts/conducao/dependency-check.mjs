/**
 * dependency-check.mjs — a dependência que a task declara, conferida contra o que ela mudou e usou
 * (VEGA-38 T19, D-VEGA38-9).
 *
 * USOU: arquivo fora dos Outputs da task que ela mudou; ou que ela importa ou cita por caminho e que
 * o ramo não teria sem a task de origem (a origem o cria, ou ele não existe na base). O que ela
 * importa e cita se lê nos arquivos que ela mudou, inteiros, na ponta.
 *
 * Saída de `checkTaskDependencies`:
 *   derivadas   `{ task, origem, arquivo, como }` — uso não declarado, para virar marca;
 *   registrados `{ task, origem, arquivo, motivo }` — uso que não vira dependência: arquivo nos
 *               Outputs das duas, ou origem que já depende desta task (a junção segue);
 *   avisos      `{ task, declarada, motivo: "sem-uso" }` — citada nos Inputs e nunca usada;
 *   naoMedido   `{ arquivo, alvo }` (import que não se resolve) e `{ declarada }` (a citada que, por
 *               isso ou por não ter caminho nos Outputs, não dá para dizer sem uso).
 */
import path from "node:path";

import { codigoDoAdaptador } from "./adaptador.mjs";
import { git, tentarGit } from "./git-exec.mjs";
import { casaAlgum, lerPlano } from "./ler-plano.mjs";

const CODE_RE = /\.(mjs|cjs|js|jsx|ts|tsx|mts|cts)$/;
const EXTENSIONS = ["", ".ts", ".tsx", ".mjs", ".js", ".jsx", ".cjs", ".mts", ".cts", ".d.ts", ".json"];
const ALIAS_PREFIX_RE = /^(@\/|~\/|#)/;

/** `[{ path, creates }]` do bullet `**Outputs:**`: o caminho entre crases e a anotação que o segue. */
export function outputsOf(value) {
  return [...String(value ?? "").matchAll(/`([^`\n]+)`(\s*\(create\b)?/g)]
    .map((m) => ({ path: m[1].trim(), creates: Boolean(m[2]) }))
    .filter((o) => !/\s/.test(o.path) && /[/.]/.test(o.path));
}

/**
 * As tasks do plano como a conferência as lê: `deps` são as da condução (com a suposta, na anterior),
 * `citadas` só os `T<k>` escritos nos Inputs, fora de crase (a regra de `ler-plano.mjs`).
 */
export function tasksFromPlan(planText, codigo) {
  const bulletsById = new Map(codigo.plano.ler(planText).tasks.map((t) => [t.id, t.bullets]));
  return lerPlano(planText, codigo).tasks.map((t) => {
    const bullets = bulletsById.get(t.id);
    const inputs = String(bullets.get("Inputs") ?? "").replace(/`[^`]*`/g, "");
    return { id: t.id, deps: t.deps, citadas: [...new Set(inputs.match(/\bT\d{1,3}\b/g) ?? [])], outputs: outputsOf(bullets.get("Outputs")) };
  });
}

const matches = (file, output) => casaAlgum(file, [output.path.endsWith("/") ? `${output.path}**` : output.path]);
const owns = (task, file) => task.outputs.some((o) => matches(file, o));

/** Tira comentários de linha e de bloco, sem entrar em texto entre aspas. Aspas simples e duplas fecham na linha. */
function stripComments(source) {
  return source.replace(/("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, text) => text ?? "");
}

/** Alvos importados pelo arquivo; `null` é import cujo alvo não está escrito. */
function importsOf(file, source) {
  if (file.endsWith(".py")) return /^\s*(from|import)\s+\S/m.test(source) ? [null] : [];
  if (!CODE_RE.test(file)) return [];
  const code = stripComments(source);
  const found = [];
  for (const re of [/^[ \t]*(?:import|export)\b[^'"`;()=]*?\bfrom\s*(["'])([^"'\n]+)\1/gm, /^[ \t]*import\s*(["'])([^"'\n]+)\1/gm])
    for (const m of code.matchAll(re)) found.push(m[2]);
  for (const m of code.matchAll(/(?<![.\w"'`])(?:import|require)\s*\(\s*(?:(["'`])([^"'`\n]*)\1\s*[,)])?/g))
    found.push(m[2] === undefined || m[2].includes("${") ? null : m[2]);
  return found;
}

/** JSON com comentário e vírgula sobrando (tsconfig); ilegível ⇒ null. */
function parseJsonc(text) {
  try {
    return JSON.parse(stripComments(text).replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (_, s) => s ?? ""));
  } catch {
    return null;
  }
}

/**
 * Resolve import para caminho do repo. `known` diz se o caminho é arquivo da ponta ou Output de
 * alguma task (o que a origem ainda não entregou). Devolve o caminho, `null` (não se resolve) ou
 * `undefined` (pacote de fora do repositório: não há o que medir).
 */
function makeResolver({ files, read, known }) {
  const probe = (base) => {
    const clean = path.posix.normalize(base);
    const stems = [clean, ...(/\.[mc]?jsx?$/.test(clean) ? [clean.replace(/\.[mc]?jsx?$/, "")] : [])];
    const candidates = stems.flatMap((s) => [...EXTENSIONS.map((e) => s + e), ...EXTENSIONS.slice(1).map((e) => `${s}/index${e}`)]);
    return candidates.find((c) => files.has(c)) ?? candidates.find(known) ?? null;
  };

  const aliasesOf = (config, seen = new Set()) => {
    if (!files.has(config) || seen.has(config)) return null;
    seen.add(config);
    const json = parseJsonc(read(config));
    const dir = path.posix.dirname(config);
    const options = json?.compilerOptions;
    if (options?.paths) return { base: path.posix.join(dir, options.baseUrl ?? "."), paths: options.paths };
    for (const parent of [json?.extends ?? []].flat())
      if (parent.startsWith(".")) {
        const found = aliasesOf(path.posix.join(dir, parent.endsWith(".json") ? parent : `${parent}.json`), seen);
        if (found) return found;
      }
    return null;
  };

  const nearestAliases = (from) => {
    for (let dir = path.posix.dirname(from); ; dir = path.posix.dirname(dir)) {
      const found = aliasesOf(path.posix.join(dir, "tsconfig.json"));
      if (found || dir === ".") return found;
    }
  };

  let packages = null;
  const workspace = () => {
    if (packages) return packages;
    packages = new Map();
    for (const file of files)
      if (path.posix.basename(file) === "package.json" && !file.includes("node_modules/")) {
        const json = parseJsonc(read(file));
        if (json?.name) packages.set(json.name, { dir: path.posix.dirname(file), json });
      }
    return packages;
  };

  const firstString = (v) => (typeof v === "string" ? v : v && typeof v === "object" ? firstString(Object.values(v)[0]) : null);

  return (spec, from) => {
    if (spec.startsWith(".")) return probe(path.posix.join(path.posix.dirname(from), spec));
    if (spec.startsWith("node:")) return undefined;
    const aliases = nearestAliases(from);
    for (const [pattern, targets] of Object.entries(aliases?.paths ?? {})) {
      const [head, tail] = pattern.split("*");
      const star = tail === undefined ? (spec === pattern ? "" : null) : spec.startsWith(head) && spec.endsWith(tail) ? spec.slice(head.length, spec.length - tail.length) : null;
      if (star === null) continue;
      for (const target of targets) {
        const found = probe(path.posix.join(aliases.base, target.replace("*", star)));
        if (found) return found;
      }
      return null;
    }
    const parts = spec.split("/");
    const name = parts.slice(0, spec.startsWith("@") ? 2 : 1).join("/");
    const pkg = workspace().get(name);
    if (!pkg) return ALIAS_PREFIX_RE.test(spec) ? null : undefined;
    const sub = spec.slice(name.length + 1);
    const exported = firstString(pkg.json.exports?.[sub ? `./${sub}` : "."] ?? (sub ? null : pkg.json.exports ?? pkg.json.main));
    for (const target of [exported, sub || "index", `src/${sub || "index"}`]) {
      const found = target && probe(path.posix.join(pkg.dir, target));
      if (found) return found;
    }
    return null;
  };
}

/** `from` depende de `target`, direta ou indiretamente. */
function dependsOn(graph, from, target) {
  const seen = new Set();
  const queue = [from];
  while (queue.length)
    for (const dep of graph.get(queue.pop()) ?? []) {
      if (dep === target) return true;
      if (!seen.has(dep)) {
        seen.add(dep);
        queue.push(dep);
      }
    }
  return false;
}

const cites = (source, file) => new RegExp(`(?<![\\w-])${file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w/-]|\\.\\w)`).test(source);

/**
 * Confere a task contra o diff dela (`base..head`). O plano entra por `planText` (com `codigo`, o do
 * adaptador) ou já lido em `tasks`; `planPath` fica fora do diff; `derived` são as dependências
 * `{ task, origem }` já derivadas, que também contam no grafo.
 */
export function checkTaskDependencies({ repo, task, base, head = "HEAD", planText, planPath = null, codigo = null, tasks = null, derived = [] }) {
  const all = tasks ?? tasksFromPlan(planText, codigo ?? codigoDoAdaptador(repo));
  const me = all.find((t) => t.id === task);
  if (!me) throw new Error(`dependency-check: task ${task} não está no plano`);

  const list = (args) => git(repo, args, { cru: true }).split("\0").filter(Boolean);
  const changed = list(["diff", "--name-only", "--no-renames", "-z", base, head, "--"]).filter((f) => f !== planPath);
  const files = new Set(list(["ls-tree", "-r", "-z", "--name-only", head]));
  const read = (file) => git(repo, ["show", `${head}:${file}`], { cru: true });
  const existsAtBase = (file) => tentarGit(repo, ["cat-file", "-e", `${base}:${file}`]).status === 0;

  const others = all.filter((t) => t.id !== task);
  const literalOutputs = [...new Set(others.flatMap((t) => t.outputs.map((o) => o.path)).filter((p) => !/\*|\/$/.test(p)))];
  const resolve = makeResolver({ files, read, known: (file) => all.some((t) => owns(t, file)) });

  // Arquivo usado → como: o que mudou vence o import, que vence a citação.
  const used = new Map();
  const use = (file, how) => used.has(file) || used.set(file, how);
  for (const file of changed) use(file, "mudou");
  const unresolved = [];
  const sources = changed.filter((f) => files.has(f)).map((f) => [f, read(f)]);
  for (const [file, source] of sources)
    for (const spec of importsOf(file, source)) {
      const target = spec === null ? null : resolve(spec, file);
      if (target) use(target, "importa");
      else if (target === null) unresolved.push({ arquivo: file, alvo: spec ?? "import(…)" });
    }
  for (const [, source] of sources) for (const file of literalOutputs) if (cites(source, file)) use(file, "cita");

  const graph = new Map(all.map((t) => [t.id, [...t.deps]]));
  for (const d of derived) graph.get(d.task)?.push(d.origem);

  const derivadas = [];
  const registrados = [];
  for (const [file, como] of [...used].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    let origins = others.filter((t) => owns(t, file));
    if (!origins.length) continue;
    if (owns(me, file)) {
      // Importar o próprio Output não diz nada da outra; mudá-lo, sim, fica registrado.
      if (como === "mudou") for (const o of origins) registrados.push({ task, origem: o.id, arquivo: file, motivo: "nos-outputs-das-duas" });
      continue;
    }
    if (como !== "mudou") {
      const creators = origins.filter((t) => t.outputs.some((o) => o.creates && matches(file, o)));
      if (creators.length) origins = creators;
      else if (existsAtBase(file)) continue;
    }
    for (const origin of origins) {
      if (dependsOn(graph, origin.id, task)) registrados.push({ task, origem: origin.id, arquivo: file, motivo: "origem-depende-da-task" });
      else if (!dependsOn(graph, task, origin.id)) derivadas.push({ task, origem: origin.id, arquivo: file, como });
    }
  }

  const avisos = [];
  const naoMedido = [...unresolved];
  for (const id of me.citadas) {
    const cited = all.find((t) => t.id === id);
    if (!cited || [...used.keys()].some((file) => owns(cited, file))) continue;
    if (unresolved.length || !cited.outputs.length) naoMedido.push({ declarada: id });
    else avisos.push({ task, declarada: id, motivo: "sem-uso" });
  }
  return { task, derivadas, registrados, avisos, naoMedido };
}
