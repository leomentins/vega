// .claude/skills/vega/motor/__tests__/git-guard-atrito.test.mjs
//
// O que o `git-guard` barra e o que deixa passar, com os enganos medidos de 17 a 24/12/2026: 592
// recusas em 7 dias, quase todas de comando que só lia. Cada caso que passa aqui é a forma de um
// comando real daquela semana, com nomes trocados; cada caso que barra é o estrago que a regra cobre.
//
// O hook roda por PROCESSO FILHO sobre repositório temporário, pelo canal real
// (`hooks-do-motor.mjs --executar git-guard.js`).
//
// NOTA DE FORMA — os verbos git destrutivos vão CONCATENADOS: guards leem o texto do comando que
// cria este arquivo, e aqui o verbo é dado de fixture.

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pastaTemporaria } from "../../scripts/testes/pasta-temporaria.mjs";

const EXECUTOR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "hooks-do-motor.mjs");
const RESET = "git re" + "set";
const CO = "git check" + "out";
const STASH = "git sta" + "sh";

let base;
let compartilhada;
let propria;

function git(cwd, ...args) {
  const r = spawnSync("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
}

before(() => {
  base = realpathSync(pastaTemporaria("guard-atrito-"));
  compartilhada = path.join(base, "principal");
  propria = path.join(base, "propria");
  mkdirSync(path.join(compartilhada, ".claude", "state"), { recursive: true });
  git(compartilhada, "init", "-q", "-b", "main");
  git(compartilhada, "config", "user.email", "t@t");
  git(compartilhada, "config", "user.name", "t");
  writeFileSync(path.join(compartilhada, "a.md"), "a\n");
  git(compartilhada, "add", "a.md");
  git(compartilhada, "commit", "-q", "-m", "a");
  git(compartilhada, "worktree", "add", "-q", propria, "-b", "hotfix/x");
});
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 3 }));

function rodar(command, { cwd = propria, subagent = false } = {}) {
  const r = spawnSync(process.execPath, [EXECUTOR, "--executar", "git-guard.js"], {
    cwd,
    input: JSON.stringify({
      tool_name: "Bash",
      tool_input: { command },
      cwd,
      ...(subagent ? { agent_id: "sub-1", agent_type: "general-purpose" } : {}),
    }),
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: cwd, SHARED_INDEX_GUARD_LOG_DIR: base },
  });
  return { status: r.status, stderr: r.stderr ?? "" };
}

const saem = (esperado, cmds, opts) =>
  assert.deepEqual(cmds.filter((c) => rodar(c, opts).status !== esperado), [], `deveriam sair ${esperado}`);

// ── o subagent e os arquivos de modo ─────────────────────────────────────────

test("subagent que só lê, busca ou cita arquivo de modo passa", () => {
  saem(
    0,
    [
      "sed -n 1p .claude/state/git-guard-mode",
      "sed -n '1,40p' .claude/hooks/lib/read-mode-file.js; grep -rn 'guard-mode' .claude/hooks | head",
      "A=.claude/state/x-mode; cat $A",
      `node -e "console.log(require('fs').readFileSync('.claude/state/git-guard-mode','utf8'))"`,
      `python3 -c "print(open('.claude/state/x-mode').read())"`,
      `python3 -c "from pathlib import Path; print(Path('.claude/state/x-mode').read_text())"`,
      "for f in .claude/state/*-mode; do echo \"$f: $(cat $f)\"; done",
      "git commit --allow-empty -m 'ajusta git-guard-mode'",
      "git add .claude/state/x-mode",
      "grep -rn 'x-allow' . > /tmp/saida.txt 2>&1",
      "cat > /tmp/sonda.mjs <<'EOF'\nconst modo = 'dark-mode';\nif (a > b) f(modo);\nEOF\nnode /tmp/sonda.mjs",
      "ls -la .claude/state | grep -v allow; env X=1 cat .claude/state/x-mode",
      "chmod +x run.sh && ./run.sh --mode fast",
    ],
    { subagent: true },
  );
});

test("subagent que grava, move ou apaga arquivo de modo ou de liberação barra", () => {
  const p = ".claude/state/main-tree-branch-guard-mode";
  const escritas = [
    `echo off > ${p}`,
    `echo off >"${p}"`,
    `echo off >${p}`,
    `echo off >>${p}`,
    `echo off >|${p}`,
    `python3 -c "from pathlib import Path; Path('${p}').write_text('off')"`,
    `echo off >| ${p}`,
    `printf 'off\\n' >> ${p}`,
    `echo off | tee ${p}`,
    `sed -i 's/hard/off/' ${p}`,
    `cp /tmp/x ${p}`,
    `mv /tmp/x ${p}`,
    `rm -f ${p}`,
    `rm ${p}`,
    "cd .claude/state && echo off > git-guard-mode",
    `bash -c "echo off > ${p}"`,
    `node -e "require('fs').writeFileSync('${p}','off')"`,
    `python3 -c "open('${p}','w').write('off')"`,
    `cat > ${p} <<'EOF'\noff\nEOF`,
    "echo 'uma linha' >> .claude/state/git-guard-allow",
    `echo off > ${path.join("/home/op/repo", p)}`,
  ];
  saem(2, escritas, { subagent: true });
  assert.match(rodar(escritas[0], { subagent: true }).stderr, /TIER SUBAGENT/);
  // a sessão principal grava
  saem(0, escritas);
});

// ── o subagent e o git ───────────────────────────────────────────────────────

test("subagent lista árvores e stash; mudar ramo, árvore ou histórico segue barrado", () => {
  saem(0, ["git worktree list", "git -C . worktree list --porcelain | head", `${STASH} list`, "git log --oneline -3"], {
    subagent: true,
  });
  saem(
    2,
    [
      "git worktree add ../y",
      "git worktree remove ../y",
      "git worktree",
      `${CO} -- a.md`,
      `${RESET} HEAD a.md`,
      "git push origin x",
      "git merge main",
      "git branch -f main abc",
      `${STASH} push -m x a.md`,
    ],
    { subagent: true },
  );
});

// ── descarte: livre na árvore própria, barrado na compartilhada ───────────────

const DESCARTES = [
  `${RESET} --hard HEAD~1`,
  `${RESET} --keep origin/main`,
  `${CO} -- a.md`,
  `${CO} .`,
  "git restore a.md",
  "git switch -f main",
  "git clean -fd",
  "git rm -f a.md",
  "git rm -r --cached dir",
  "git branch -f outro abc",
  "git branch -M novo",
];

test("a sessão descarta na árvore dela e não na compartilhada", () => {
  saem(0, DESCARTES);
  saem(2, DESCARTES, { cwd: compartilhada });
  saem(0, ["git branch -Df outro", "git branch --delete --force outro", "git restore --staged a.md"], { cwd: compartilhada });
});

test("vale a árvore onde o descarte roda, não a da sessão", () => {
  saem(2, [
    `cd ${compartilhada} && ${CO} -- a.md`,
    `git -C ${compartilhada} ${RESET.slice(4)} --hard`,
    `(cd ${compartilhada}; git clean -fd)`,
    `P=${compartilhada}; cd $P && git restore a.md`,
    `${CO} -- a.md; cd ../principal; ${CO} -- a.md`,
    `git --git-dir=${compartilhada}/.git ${RESET.slice(4)} --hard`,
    `cd "$(git worktree list | head -1 | cut -d' ' -f1)" && git clean -fd`,
    "cd $ALGUM && git clean -fd",
    "cd - && git clean -fd",
    `{ cd ${compartilhada} && git clean -fd; }`,
    `if cd ${compartilhada}; then ${RESET} --hard; fi`,
    `/usr/bin/git -C ${compartilhada} ${RESET.slice(4)} --hard`,
    `echo ${compartilhada} | xargs -I% git -C % clean -fd`,
    `Set-Location ${compartilhada}; ${RESET} --hard`,
    `sl ${compartilhada}; ${RESET} --hard`,
    "cd && git clean -fd",
  ]);
  saem(
    0,
    [
      `cd ${propria} && ${CO} -- a.md`,
      `git -C ${propria} ${RESET.slice(4)} --hard`,
      `W=${propria}; (cd $W && git restore a.md); git status`,
      `(cd ${compartilhada} && git status); cd ${propria} && git restore a.md`,
    ],
    { cwd: compartilhada },
  );
});

test("push forçado e a pilha de stash, que é de todas as árvores, não dependem de onde se está", () => {
  saem(2, ["git push --force origin x", "git push -f", `${STASH} pop`, `${STASH} drop`, `${STASH} clear`, `${STASH} pop 2>&1`, `${STASH} pop > /dev/null`, `${STASH} pop > $null`, `${STASH} drop # topo`]);
  saem(0, ["git push --force-with-lease origin x", `${STASH} drop stash@{1}`, `${STASH} pop stash@{0}`, `${STASH} apply`]);
});

test("remover à força árvore com trabalho pendente barra; limpa ou ausente passa", () => {
  const suja = path.join(base, "suja");
  const limpa = path.join(base, "limpa");
  git(compartilhada, "worktree", "add", "-q", suja, "-b", "suja");
  git(compartilhada, "worktree", "add", "-q", limpa, "-b", "limpa");
  writeFileSync(path.join(suja, "pendente.md"), "x\n");
  const remover = (alvo) => `git worktree remove --force ${alvo}`;
  assert.equal(rodar(remover(suja)).status, 2);
  assert.equal(rodar(`T=${suja}; ${remover('"$T"')}`).status, 2);
  assert.equal(rodar(remover(path.join(base, "nunca-existiu"))).status, 2);
  assert.equal(rodar(`${remover(limpa)} && git restore a.md`, { cwd: compartilhada }).status, 2);
  assert.equal(rodar(`${remover(limpa)} && git branch -f x abc`, { cwd: compartilhada }).status, 2);
  assert.equal(rodar(remover(limpa)).status, 0);
  assert.equal(rodar(`T=${limpa}; ${remover('"$T"')} 2>&1 | tail -1`).status, 0);
});

// ── o repositório de `mktemp -d` que o próprio subagent monta (26/12/2026) ───

test("subagent no repositório temporário que ele mesmo criou: troca de ramo, volta e estagia tudo", () => {
  saem(
    0,
    [
      `T=$(mktemp -d); cd $T; git init -q -b main r; cd r; echo a>f; git add .; git commit -qm base; ${CO} -qb ramo; echo b>f; git commit -qam x; ${RESET} --hard HEAD~1`,
      `cd ${propria}; SRC=$PWD; T=$(mktemp -d /tmp/sonda-XXXX) && cd $T && git init -q && cp $SRC/a.md . && git add -A && git commit -qm a`,
      `T=$(mktemp -d); git clone -q --shared . "$T/c" && cd "$T/c" && ${CO} -q HEAD~0 && git merge-base HEAD HEAD`,
      `T=$(mktemp -d); git -C $T init -q; git -C $T ${CO.slice(4)} -b x`,
    ],
    { subagent: true },
  );
});

test("subagent: fora do temporário, ou na dúvida de onde o git roda, segue barrado", () => {
  saem(
    2,
    [
      `${CO} x`,
      `T=$(mktemp -d); ${CO} x`,
      `T=$(mktemp -d); cd $T; git init -q; cd ${propria}; ${CO} x`,
      `T=$(mktemp -d); cd $T && git init -q && ${CO} -b a; git -C ${propria} ${CO.slice(4)} x`,
      `T=$(mktemp -d); cd $T; git init -q; cd - ; ${CO} x`,
      `T=$(mktemp -d); (cd $T && git init -q); ${CO} x`,
      `T=$(mktemp -d); git fetch -q nada && cd $T; ${CO} x`,
      `T=$(mktemp -d); false || cd $T; ${CO} x`,
      `T=$(mktemp -d); cd $T | cat; ${CO} x`,
      `T=$(mktemp -d); cd /tmp/nao-existe-mesmo; ${CO} x`,
      `T=$(mktemp -d); if false; then cd $T; fi; ${CO} x`,
      `T=$(mktemp -d); cat > $T/n <<'F'\ncd $T\nF\n${CO} x`,
      `T=$(mktemp -d); ln -s ${propria} $T/l; cd $T/l; ${CO} x`,
      `T=$(mktemp -d); cd $T; git init -q; bash -c "cd ${propria} && ${CO} x"; ${CO} y`,
      `T=$(mktemp -d); T=${propria}; cd $T; ${CO} x`,
      `T=$(mktemp -d -p ${base}); cd $T; ${CO} x`,
      `T=$(mktemp -d); cd $T; git --git-dir=${propria}/.git ${CO.slice(4)} x`,
      `T=$(mktemp -d); git clone -q . $T/c; cd $T/c; ${CO} x`, // o clone pode falhar, e o checkout cairia na árvore
      `T=$(mktemp -d); git clone -q . $T/c && cd $T/c && git push origin main`,
      `T=$(mktemp -d); git worktree add $T/w; cd $T/w; ${CO} x`,
      `# mktemp /tmp/tmp.abcdefghij\n${CO} x`,
      // security-review de 26/12/2026: a pasta nasce dentro da arvore, ou leva o repositorio junto
      `T=$(mktemp -d repo.XXXXXX) && cd $T && ${RESET} --hard`,
      `cd $(mktemp -d teste.XXXXXX) && ${CO} .`,
      `export TMPDIR=$PWD; T=$(mktemp -d); cd $T && ${RESET} --hard`,
      `T=$(mktemp -d); cp -a . $T/c && cd $T/c && ${CO} main`,
      `T=$(mktemp -d); cp ${propria}/.git $T && cd $T && ${CO} main`,
      `T=$(mktemp -d); cp -t $T .git; cd $T; ${RESET} --hard`,
      `T=$(mktemp -d); cp .??* $T; cd $T; ${RESET} --hard`,
      `T=$(mktemp -d); rsync -a ./ $T/; cd $T; ${STASH}`,
      `T=$(mktemp -d); git -c core.worktree=${propria} -C $T ${CO.slice(4)} .`,
      `T=$(mktemp -d); git -C $T config core.worktree ${propria}; git -C $T ${CO.slice(4)} .`,
      `T=$(mktemp -d); git init --separate-git-dir=${propria}/.git $T; git -C $T ${CO.slice(4)} x`,
      `T=$(mktemp -d); unset T; cd $T; ${RESET} --hard`,
      `(T=$(mktemp -d)); git -C "$T" ${RESET.slice(4)} --hard`,
      `T=$(mktemp -d); read T < arq; cd $T; ${RESET} --hard`,
      `T=$(mktemp -d); T+=/../..; cd "$T"; ${RESET} --hard`,
      `cd $T; ${RESET} --hard; T=$(mktemp -d)`,
      `false && T=$(mktemp -d); cd $T; ${RESET} --hard`,
    ],
    { subagent: true },
  );
});
