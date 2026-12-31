// Testes do operaria-alcance-guard (ruling 3a, 13/10/2026): a operária arquiva só a si mesma e
// escreve só para "@parent"; a sessão provada comum arquiva e escreve para qualquer uma (ruling
// F4.8b, 23/10/2026); dentro disso o hook devolve `allow`, fora devolve `deny` — nunca `ask`
// (hotfix vega-alcance-sem-ask, 13/11/2026) —, e nenhum caminho sai sem decisão.
// Prova viva = hook invocado direto com JSON no stdin — nenhuma sessão real é tocada.
//
// Rodar: node --test hooks/__tests__/operaria-alcance-guard.test.mjs

import { test } from "node:test";
import assert from "node:assert";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HOOK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "operaria-alcance-guard.js");
const ARQUIVAR = "mcp__claude-code-remote__archive_session";
const MENSAGEM = "mcp__claude-code-remote__send_message";
const RAIZ = "/srv/x/projeto/.claude/worktrees/bridge-cse_01AbC123";
const EU = "session_01AbC123";

import os from "node:os";
import { pastaTemporaria } from "../../scripts/testes/pasta-temporaria.mjs";

// Log de condução isolado por teste: o hook não lê mais a última ação emitida (F4.8b), e o teste
// "a ação `arquivar` emitida não alarga a operária" prova que o log não decide; o log real da
// estação nunca pode decidir um teste.
const LOG_VAZIO = pastaTemporaria("alcance-log-");

function logCom(linhas) {
  const d = pastaTemporaria("alcance-log-");
  fs.writeFileSync(
    path.join(d, "CICLO-1-teste.jsonl"),
    linhas.map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join("\n") + "\n",
  );
  return d;
}

function intencao(acao, sessao, atributos = {}, quando = new Date().toISOString()) {
  return {
    linha: "evento",
    procedencia: "intencao",
    acao,
    objetos: sessao ? [{ id: `sessao:${sessao}`, tipo: "sessao", qualificador: "alvo" }] : [],
    atributos,
    quando,
  };
}

/** Transcript cujo pedido de nascimento é `pedido` (o brief da condução faz operária). */
function transcriptCom(pedido) {
  const d = pastaTemporaria("alcance-transcript-");
  const f = path.join(d, "t.jsonl");
  fs.writeFileSync(f, JSON.stringify({ type: "user", message: { role: "user", content: pedido } }) + "\n");
  return f;
}

// Transcript da maestra (nasceu de pedido de Rita): a liberação da condução exige leitura positiva.
const MAESTRA = transcriptCom("Conduzir CICLO-1-teste — F1");
// Transcript de operária: o raio estreito (a si mesma e @parent) é o padrão dos testes abaixo;
// a sessão comum (MAESTRA) tem o raio largo do ruling F4.8b, testado no fim.
const OPERARIA = transcriptCom(`## contrato da operária — T4 · nonce \`${"b".repeat(16)}\`\n\nVocê é a operária…`);

function run(tool_name, tool_input, { raiz = RAIZ, cwd = RAIZ, raw, logDir = LOG_VAZIO, transcript_path = OPERARIA } = {}) {
  const env = { ...process.env };
  delete env.CLAUDE_PROJECT_DIR;
  if (raiz !== null) env.CLAUDE_PROJECT_DIR = raiz;
  env.ALTAIR_CONDUCAO_LOG_DIR = logDir;
  const r = spawnSync(process.execPath, [HOOK], {
    input: raw ?? JSON.stringify({ tool_name, tool_input, cwd, transcript_path }),
    encoding: "utf8",
    env,
  });
  assert.strictEqual(r.status, 0, r.stderr);
  const out = r.stdout.trim();
  assert.ok(out, "o hook saiu sem decisão");
  return JSON.parse(out).hookSpecificOutput.permissionDecision;
}

test("arquivar a si mesma é permitido", () => {
  assert.strictEqual(run(ARQUIVAR, { session_id: EU }), "allow");
  assert.strictEqual(
    run(ARQUIVAR, { session_id: EU }, { raiz: `${RAIZ}/` }),
    "allow",
  );
});

test("arquivar a si mesma com raiz Windows é permitido", () => {
  assert.strictEqual(
    run(
      ARQUIVAR,
      { session_id: EU },
      { raiz: "D:\\\\projeto\\\\.claude\\worktrees\\bridge-cse_01AbC123" },
    ),
    "allow",
  );
});

test("o id vem da raiz do projeto, nunca do cwd (cd para a worktree de outra sessão)", () => {
  const vitima = "/srv/x/projeto/.claude/worktrees/bridge-cse_01Vitima";
  assert.strictEqual(
    run(ARQUIVAR, { session_id: "session_01Vitima" }, { cwd: vitima }),
    "deny",
  );
  assert.strictEqual(
    run(ARQUIVAR, { session_id: EU }, { cwd: "/tmp/qualquer" }),
    "allow",
  );
});

test("arquivar outra sessão recusa", () => {
  assert.strictEqual(run(ARQUIVAR, { session_id: "session_01Outra" }), "deny");
});

test("arquivar com id que só começa igual ao próprio recusa", () => {
  assert.strictEqual(run(ARQUIVAR, { session_id: `${EU}X` }), "deny");
  assert.strictEqual(
    run(ARQUIVAR, { session_id: EU }, { raiz: `${RAIZ}X` }),
    "deny",
  );
  assert.strictEqual(
    run(ARQUIVAR, { session_id: EU }, { raiz: `${RAIZ}-copia` }),
    "deny",
  );
});

test("raiz que só CONTÉM a worktree de sessão, sem terminar nela, recusa", () => {
  assert.strictEqual(
    run(ARQUIVAR, { session_id: EU }, { raiz: `${RAIZ}/apps/web` }),
    "deny",
  );
});

test("arquivar sem saber quem é recusa", () => {
  assert.strictEqual(run(ARQUIVAR, { session_id: EU }, { raiz: null }), "deny");
  assert.strictEqual(
    run(ARQUIVAR, { session_id: EU }, { raiz: "/srv/x/projeto" }),
    "deny",
  );
  assert.strictEqual(
    run(
      ARQUIVAR,
      { session_id: EU },
      { raiz: "/srv/x/projeto-worktrees/bridge-cse_01AbC123" },
    ),
    "deny",
  );
});

test("arquivar sem id ou com id de outro tipo recusa", () => {
  assert.strictEqual(run(ARQUIVAR, {}), "deny");
  assert.strictEqual(run(ARQUIVAR, { session_id: [EU] }), "deny");
  assert.strictEqual(run(ARQUIVAR, { session_id: { id: EU } }), "deny");
  assert.strictEqual(run(ARQUIVAR, null), "deny");
});

test("mensagem para @parent com texto é permitida", () => {
  assert.strictEqual(
    run(MENSAGEM, { session_id: "@parent", message: "ok" }),
    "allow",
  );
});

test("mensagem para id explícito recusa, mesmo que seja o pai", () => {
  assert.strictEqual(
    run(MENSAGEM, { session_id: "session_01Pai", message: "ok" }),
    "deny",
  );
});

test("mensagem para @parent com QUALQUER chave além de session_id, message e priority válida recusa", () => {
  for (const extra of [
    { to: "parent" },
    { visibility: "posted_to_shared_channel" },
    { slack_message_ts: "1.2" },
    { attachments: [{ file_uuid: "f" }] },
    { in_reply_to: "1.2" },
    { thread_ts: "1.2" },
    { priority: "agora" },
    { priority: 1 },
    { channel: "C1" },
    { campo_que_ainda_nao_existe: true },
  ]) {
    assert.strictEqual(
      run(MENSAGEM, { session_id: "@parent", message: "ok", ...extra }),
      "deny",
      JSON.stringify(extra),
    );
  }
});

test("mensagem sem alvo ou sem texto recusa", () => {
  assert.strictEqual(run(MENSAGEM, { message: "ok" }), "deny");
  assert.strictEqual(run(MENSAGEM, { session_id: "@parent" }), "deny");
  assert.strictEqual(
    run(MENSAGEM, { session_id: "@parent", message: { texto: "x" } }),
    "deny",
  );
});

test("ferramenta que não é nenhuma das três recusa (matcher alargado por engano)", () => {
  assert.strictEqual(run("mcp__claude-code-remote__get_session", {}), "deny");
  assert.strictEqual(run("Read", { file_path: "/etc/hosts" }), "deny");
});

test("entrada vazia, nula ou ilegível recusa", () => {
  for (const raw of ["", "null", "[]", "{}", "{nao-json"]) {
    assert.strictEqual(run(null, null, { raw }), "deny", JSON.stringify(raw));
  }
});

const PLUGIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const lerJson = (rel) => JSON.parse(fs.readFileSync(path.join(PLUGIN, rel), "utf8"));

test("o hooks.json do plugin liga o hook às duas ferramentas e a nenhuma outra", () => {
  const s = lerJson("hooks/hooks.json");
  const blocos = s.hooks.PreToolUse.filter((b) =>
    (b.hooks || []).some((h) =>
      String(h.command).includes("operaria-alcance-guard.js"),
    ),
  );
  assert.strictEqual(blocos.length, 1);
  assert.ok(
    blocos[0].hooks[0].command.includes("${CLAUDE_PLUGIN_ROOT}/hooks/operaria-alcance-guard.js"),
    "o comando aponta para dentro do plugin",
  );
  const rx = new RegExp(`^(?:${blocos[0].matcher})$`);
  assert.ok(rx.test(ARQUIVAR));
  assert.ok(rx.test(MENSAGEM));
  assert.ok(rx.test("Bash"), "o push de aviso da operária passa pelo Bash");
  assert.ok(rx.test("PowerShell"), "no Windows o comando também sai pela ferramenta PowerShell");
  for (const outra of [
    "mcp__claude-code-remote__get_session",
    "mcp__claude-code-remote__create_session",
    "mcp__claude-code-remote__list_sessions",
  ]) {
    assert.ok(!rx.test(outra), outra);
  }
});

// A permissão das duas ferramentas é SÓ do hook. Se elas fossem a um allow que o plugin
// declarasse, hook que não roda (caminho relativo, timeout, node ausente) viraria allow livre.
test("archive_session e send_message ficam fora de qualquer allow do plugin — quem decide é o hook", () => {
  for (const rel of [".claude-plugin/plugin.json", "hooks/hooks.json"]) {
    const s = lerJson(rel);
    const allow = (s.permissions && s.permissions.allow) || [];
    for (const t of [ARQUIVAR, MENSAGEM]) {
      assert.ok(
        !allow.some((r) => r === t || r.startsWith(`${t}(`)),
        `${t} no allow de ${rel}`,
      );
    }
    assert.ok(!allow.some((r) => /^mcp__claude-code-remote__(\*|$)/.test(r)), rel);
  }
});

// O plugin não libera create_session: a capacidade de criar sessão vem do settings de quem o
// instala, e o matcher deste hook não cobre create_session.
test("create_session fica fora de qualquer allow do plugin (a capacidade vem do settings de quem instala)", () => {
  for (const rel of [".claude-plugin/plugin.json", "hooks/hooks.json"]) {
    const s = lerJson(rel);
    const allow = (s.permissions && s.permissions.allow) || [];
    const t = "mcp__claude-code-remote__create_session";
    assert.ok(
      !allow.some((r) => r === t || r.startsWith(`${t}(`)),
      `${t} no allow de ${rel}`,
    );
  }
});

// Re-revisão de 0c567974..197eb1af (13/10/2026).
test("arquivar a si mesma com QUALQUER chave além de session_id recusa", () => {
  for (const extra of [
    { session_ids: ["session_01Vitima"] },
    { delete: true },
    { motivo: "x" },
  ]) {
    assert.strictEqual(
      run(ARQUIVAR, { session_id: EU, ...extra }),
      "deny",
      JSON.stringify(extra),
    );
  }
});

test("sem raiz conhecida, nem id nulo vira allow", () => {
  assert.strictEqual(
    run(ARQUIVAR, { session_id: null }, { raiz: null }),
    "deny",
  );
  assert.strictEqual(run(ARQUIVAR, {}, { raiz: "" }), "deny");
});

test("raiz relativa ou com quebra de linha não identifica a sessão", () => {
  assert.strictEqual(
    run(
      ARQUIVAR,
      { session_id: EU },
      { raiz: "x/.claude/worktrees/bridge-cse_01AbC123" },
    ),
    "deny",
  );
  assert.strictEqual(
    run(
      ARQUIVAR,
      { session_id: EU },
      { raiz: `/srv/x\n/y/.claude/worktrees/bridge-cse_01AbC123` },
    ),
    "deny",
  );
});

test("alvo que só começa com @parent recusa", () => {
  for (const alvo of ["@parent-x", "@parent ", "@PARENT"]) {
    assert.strictEqual(
      run(MENSAGEM, { session_id: alvo, message: "ok" }),
      "deny",
      alvo,
    );
  }
});

test(
  "sem como escrever a decisão, o hook bloqueia (exit 2)",
  { skip: !fs.existsSync("/dev/full") },
  () => {
    const r = spawnSync("sh", ["-c", `node "${HOOK}" >/dev/full`], {
      input: JSON.stringify({
        tool_name: ARQUIVAR,
        tool_input: { session_id: EU },
      }),
      encoding: "utf8",
      env: { ...process.env, CLAUDE_PROJECT_DIR: RAIZ },
    });
    assert.strictEqual(r.status, 2);
  },
);

// ── sessão comum: raio largo (ruling F4.8b de Rita, 23/10/2026) ─────────────────────────────────

const OUTRA = "session_01Outra";

test("sessão comum arquiva outra sessão sem recusa", () => {
  assert.strictEqual(run(ARQUIVAR, { session_id: OUTRA }, { transcript_path: MAESTRA }), "allow");
  // nem precisa saber quem é: o raio largo não depende da raiz do projeto
  assert.strictEqual(run(ARQUIVAR, { session_id: OUTRA }, { transcript_path: MAESTRA, raiz: null }), "allow");
});

test("sessão comum manda mensagem para id explícito sem recusa", () => {
  assert.strictEqual(
    run(MENSAGEM, { session_id: OUTRA, message: "ok" }, { transcript_path: MAESTRA }),
    "allow",
  );
  assert.strictEqual(
    run(MENSAGEM, { session_id: "@parent", message: "ok" }, { transcript_path: MAESTRA }),
    "allow",
  );
});

test("operária arquiva outra sessão ⇒ recusa", () => {
  assert.strictEqual(run(ARQUIVAR, { session_id: OUTRA }, { transcript_path: OPERARIA }), "deny");
  assert.strictEqual(run(ARQUIVAR, { session_id: EU }, { transcript_path: OPERARIA }), "allow");
});

test("operária manda mensagem para id explícito ⇒ recusa", () => {
  assert.strictEqual(
    run(MENSAGEM, { session_id: OUTRA, message: "ok" }, { transcript_path: OPERARIA }),
    "deny",
  );
});

test("a ação `arquivar` emitida pela condução não alarga a operária", () => {
  const logDir = logCom([intencao("arquivar", OUTRA, { nonce: "a".repeat(16) })]);
  assert.strictEqual(run(ARQUIVAR, { session_id: OUTRA }, { logDir, transcript_path: OPERARIA }), "deny");
});

test("transcript ausente, ilegível ou acima do teto ⇒ raio estreito (a dúvida não libera)", () => {
  const ausente = path.join(LOG_VAZIO, "nao-existe.jsonl");
  const pasta = pastaTemporaria("alcance-transcript-");
  // 9 MB de anexos antes do pedido: acima do teto de leitura
  const grande = path.join(pasta, "grande.jsonl");
  const anexo = JSON.stringify({ type: "attachment", texto: "x".repeat(1024 * 1024) }) + "\n";
  fs.writeFileSync(grande, anexo.repeat(9) + JSON.stringify({ type: "user", message: { role: "user", content: "Conduzir X" } }) + "\n");
  for (const transcript_path of [null, ausente, pasta, grande]) {
    const rotulo = String(transcript_path);
    assert.strictEqual(run(ARQUIVAR, { session_id: OUTRA }, { transcript_path }), "deny", rotulo);
    assert.strictEqual(run(MENSAGEM, { session_id: OUTRA, message: "ok" }, { transcript_path }), "deny", rotulo);
    // o raio estreito segue valendo
    assert.strictEqual(run(ARQUIVAR, { session_id: EU }, { transcript_path }), "allow", rotulo);
    assert.strictEqual(run(MENSAGEM, { session_id: "@parent", message: "ok" }, { transcript_path }), "allow", rotulo);
  }
});

test("sessão comum com chave extra ou tipo errado ⇒ recusa", () => {
  const t = { transcript_path: MAESTRA };
  for (const extra of [{ force: true }, { session_ids: [EU] }]) {
    assert.strictEqual(run(ARQUIVAR, { session_id: OUTRA, ...extra }, t), "deny", JSON.stringify(extra));
  }
  for (const extra of [{ priority: "urgente" }, { visibility: "posted_to_shared_channel" }, { campo_que_ainda_nao_existe: true }]) {
    assert.strictEqual(
      run(MENSAGEM, { session_id: OUTRA, message: "ok", ...extra }, t),
      "deny",
      JSON.stringify(extra),
    );
  }
  assert.strictEqual(run(ARQUIVAR, { session_id: [OUTRA] }, t), "deny");
  for (const vazio of ["", "  "]) {
    assert.strictEqual(run(ARQUIVAR, { session_id: vazio }, t), "deny", JSON.stringify(vazio));
    assert.strictEqual(run(MENSAGEM, { session_id: vazio, message: "ok" }, t), "deny", JSON.stringify(vazio));
  }
  assert.strictEqual(run(ARQUIVAR, {}, t), "deny");
  assert.strictEqual(run(MENSAGEM, { session_id: OUTRA }, t), "deny");
  assert.strictEqual(run(MENSAGEM, { session_id: OUTRA, message: { texto: "x" } }, t), "deny");
  assert.strictEqual(run(MENSAGEM, { session_id: { id: OUTRA }, message: "ok" }, t), "deny");
});

// ── push do aviso da operária (P22 do ATRM-51) ─────────────────────────────────────────────────

/** Saída crua do hook: `null` quando ele não decide (sai 0 sem nada no stdout). */
function decisaoOuNada(tool_name, tool_input, transcript_path) {
  const env = { ...process.env, CLAUDE_PROJECT_DIR: RAIZ, ALTAIR_CONDUCAO_LOG_DIR: LOG_VAZIO };
  const r = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ tool_name, tool_input, cwd: RAIZ, transcript_path }),
    encoding: "utf8",
    env,
  });
  assert.strictEqual(r.status, 0, r.stderr);
  const out = r.stdout.trim();
  return out ? JSON.parse(out).hookSpecificOutput.permissionDecision : null;
}

const NONCE_OP = "c".repeat(16);
const OPERARIA_T27 = transcriptCom(
  `## contrato da operária — T27 · nonce \`${NONCE_OP}\`\n\nVocê é a operária de **T27** do ciclo \`ATRM-51-x\`.\n` +
    `git push origin 'HEAD:refs/conducao/ATRM-51-x/T27/1'\n`,
);
const SHA_AVISO = "0123456789abcdef0123456789abcdef01234567";

test("operária empurra o aviso da própria tentativa sem recusa", () => {
  for (const command of [
    `git push origin ${SHA_AVISO}:refs/conducao-aviso/ATRM-51-x/T27/1`,
    `git push origin '${SHA_AVISO.slice(0, 12)}:refs/conducao-aviso/ATRM-51-x/T27/1'`,
    `git push origin "${SHA_AVISO}:refs/conducao-aviso/ATRM-51-x/T27/1"`,
  ]) {
    // Antes do conserto o hook não via o Bash, e o `Bash` que chegasse a ele saía `ask`.
    assert.strictEqual(decisaoOuNada("Bash", { command }, OPERARIA_T27), "allow", command);
  }
});

test("aviso de outra tentativa, task ou ciclo pela operária recusa", () => {
  for (const ref of ["ATRM-51-x/T27/2", "ATRM-51-x/T28/1", "OUTRO-1/T27/1"]) {
    const command = `git push origin ${SHA_AVISO}:refs/conducao-aviso/${ref}`;
    assert.strictEqual(decisaoOuNada("Bash", { command }, OPERARIA_T27), "deny", ref);
  }
});

test("push forçado, encadeado ou de outra referência não é liberado: o hook não decide", () => {
  for (const command of [
    `git push origin +${SHA_AVISO}:refs/conducao-aviso/ATRM-51-x/T27/1`,
    `git push --force origin ${SHA_AVISO}:refs/conducao-aviso/ATRM-51-x/T27/1`,
    `git push origin HEAD:refs/conducao-aviso/ATRM-51-x/T27/1`,
    `git push origin ${SHA_AVISO}:refs/conducao-aviso/ATRM-51-x/T27/1 && rm -rf /`,
    `git push origin ${SHA_AVISO}:refs/conducao-aviso/ATRM-51-x/T27/1\ngit push origin HEAD:main`,
    `git push origin ${SHA_AVISO}:refs/conducao-aviso/ATRM-51-x/T27/1 ${SHA_AVISO}:refs/heads/main`,
    `git push origin 'HEAD:refs/conducao/ATRM-51-x/T27/1'`,
    "ls",
  ]) {
    assert.strictEqual(decisaoOuNada("Bash", { command }, OPERARIA_T27), null, command);
  }
});

test("a forma do aviso em sessão que não é operária, ou ilegível, não é liberada", () => {
  const command = `git push origin ${SHA_AVISO}:refs/conducao-aviso/ATRM-51-x/T27/1`;
  assert.strictEqual(decisaoOuNada("Bash", { command }, MAESTRA), null);
  assert.strictEqual(decisaoOuNada("Bash", { command }, undefined), null);
  // contrato sem a referência da tentativa: não sabe o ciclo nem a tentativa ⇒ recusa
  const semRef = transcriptCom(`## contrato da operária — T27 · nonce \`${NONCE_OP}\``);
  assert.strictEqual(decisaoOuNada("Bash", { command }, semRef), "deny");
  // pedido que cita duas tentativas da mesma task: ambíguo ⇒ nenhuma é liberada (revisão do hotfix)
  const duas = transcriptCom(
    `## contrato da operária — T27 · nonce \`${NONCE_OP}\`\nA refs/conducao/ATRM-51-x/T27/1 falhou; empurre para refs/conducao/ATRM-51-x/T27/2\n`,
  );
  assert.strictEqual(decisaoOuNada("Bash", { command }, duas), "deny");
  // número de tentativa fora da forma canônica (`01`) é outra referência: não casa
  const zero = `git push origin ${SHA_AVISO}:refs/conducao-aviso/ATRM-51-x/T27/01`;
  assert.strictEqual(decisaoOuNada("Bash", { command: zero }, OPERARIA_T27), null);
});

// O guard de alcance não tem mode-file: fora do que libera, devolve `deny` sempre, com ou sem
// declaração do projeto e com qualquer `<guard>-mode` na pasta declarada.
test("sem mode-file: fora do alcance devolve deny mesmo com mode-file shadow ou off na pasta declarada", () => {
  const projeto = pastaTemporaria("alcance-modo-");
  try {
    fs.mkdirSync(path.join(projeto, ".claude", "state"), { recursive: true });
    for (const modo of ["shadow", "off", "hard"]) {
      fs.writeFileSync(path.join(projeto, ".claude", "state", "operaria-alcance-guard-mode"), `${modo}\n`);
      assert.strictEqual(run(ARQUIVAR, { session_id: "session_01Outra" }, { raiz: projeto, cwd: projeto }), "deny", modo);
    }
  } finally {
    fs.rmSync(projeto, { recursive: true, force: true });
  }
});

// ── hotfix vega-alcance-sem-ask (13/11/2026): priority e resposta a quem escreveu ──────────────

test("priority now/next/later passa, para @parent e na sessão comum", () => {
  for (const priority of ["now", "next", "later"]) {
    assert.strictEqual(run(MENSAGEM, { session_id: "@parent", message: "ok", priority }), "allow", priority);
    assert.strictEqual(
      run(MENSAGEM, { session_id: OUTRA, message: "ok", priority }, { transcript_path: MAESTRA }),
      "allow",
      priority,
    );
  }
});

/** Transcript de operária que recebeu mensagem de `remetente` (linha como o harness grava). */
function operariaQueRecebeuDe(remetente, { comoUser = false, citado = false } = {}) {
  const f = transcriptCom(`## contrato da operária — T47 · nonce \`${"d".repeat(16)}\`\n\nVocê é a operária…`);
  const cabecalho = `<cross-session-message from-session="${remetente}">\nThe following was sent by another Claude Code session…`;
  const conteudo = citado ? `veja: ${cabecalho}` : cabecalho;
  const linha = comoUser
    ? { type: "user", isMeta: true, message: { role: "user", content: conteudo } }
    : { type: "queue-operation", operation: "enqueue", content: conteudo };
  fs.appendFileSync(f, JSON.stringify(linha) + "\n");
  return f;
}

test("operária responde pelo id a quem escreveu para ela, sem pergunta", () => {
  const PAI = "session_01Condutora";
  for (const comoUser of [false, true]) {
    const t = operariaQueRecebeuDe(PAI, { comoUser });
    assert.strictEqual(run(MENSAGEM, { session_id: PAI, message: "recebi" }, { transcript_path: t }), "allow");
    assert.strictEqual(
      run(MENSAGEM, { session_id: PAI, message: "recebi", priority: "later" }, { transcript_path: t }),
      "allow",
    );
    // quem não escreveu segue fora do raio
    assert.strictEqual(run(MENSAGEM, { session_id: OUTRA, message: "oi" }, { transcript_path: t }), "deny");
    // arquivar quem escreveu não entra no raio
    assert.strictEqual(run(ARQUIVAR, { session_id: PAI }, { transcript_path: t }), "deny");
  }
});

test("cabeçalho citado no meio de um texto não prova remetente", () => {
  const t = operariaQueRecebeuDe("session_01Citado", { citado: true });
  assert.strictEqual(run(MENSAGEM, { session_id: "session_01Citado", message: "x" }, { transcript_path: t }), "deny");
});

test("o motivo da recusa diz a forma que passa", () => {
  const r = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ tool_name: MENSAGEM, tool_input: { session_id: OUTRA, message: "x" }, transcript_path: OPERARIA }),
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: RAIZ },
  });
  const o = JSON.parse(r.stdout.trim()).hookSpecificOutput;
  assert.strictEqual(o.permissionDecision, "deny");
  assert.match(o.permissionDecisionReason, /@parent/);
  assert.match(o.permissionDecisionReason, /sem pedir ao operador/);
});

test("texto digitado na sessão (user sem isMeta) ou tool_result não prova remetente", () => {
  const f = transcriptCom(`## contrato da operária — T47 · nonce \`${"d".repeat(16)}\``);
  const cab = `<cross-session-message from-session="session_01Colado">\nx`;
  fs.appendFileSync(f, JSON.stringify({ type: "user", message: { role: "user", content: cab } }) + "\n");
  fs.appendFileSync(
    f,
    JSON.stringify({ type: "user", isMeta: true, message: { role: "user", content: [{ type: "tool_result", content: cab }] } }) + "\n",
  );
  assert.strictEqual(run(MENSAGEM, { session_id: "session_01Colado", message: "x" }, { transcript_path: f }), "deny");
});

test("remetentesProvados: CRLF, diretório, teto lido pela cauda", async () => {
  const { remetentesProvados } = await import(HOOK);
  const d = pastaTemporaria("alcance-rem-");
  const linha = (id) => JSON.stringify({ type: "queue-operation", content: `<cross-session-message from-session="${id}">\nx` });
  const crlf = path.join(d, "crlf.jsonl");
  fs.writeFileSync(crlf, linha("session_01A") + "\r\n" + linha("session_01B") + "\r\n");
  assert.deepStrictEqual([...remetentesProvados(crlf)].sort(), ["session_01A", "session_01B"]);
  assert.strictEqual(remetentesProvados(d).size, 0, "diretório");
  // acima do teto: o remetente do fim é lido; o do começo, fora da janela, não
  const grande = path.join(d, "grande.jsonl");
  fs.writeFileSync(grande, linha("session_01Velho") + "\n" + "x".repeat(4096) + "\n" + linha("session_01Novo") + "\n");
  const r = remetentesProvados(grande, { teto: 1024 });
  assert.ok(r.has("session_01Novo"));
  assert.ok(!r.has("session_01Velho"));
});

test("archive_session com chave extra recusa pela forma, mesmo sem raiz conhecida", () => {
  const r = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ tool_name: ARQUIVAR, tool_input: { session_id: EU, force: true }, transcript_path: OPERARIA }),
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: "" },
  });
  const o = JSON.parse(r.stdout.trim()).hookSpecificOutput;
  assert.strictEqual(o.permissionDecision, "deny");
  assert.match(o.permissionDecisionReason, /só com a chave session_id/);
});

// Hotfix conducao-paradas-evitaveis (LABS-24, D43): a condutora buscou a tentativa do origin por cima
// de refs/conducao-local/<ciclo>/T22/1 e apagou o marcador. Escrita nessa referência pelo Bash
// recusa em qualquer sessão; ler passa, e o resto do Bash segue sem decisão.
test("escrita em refs/conducao-local pelo Bash recusa em qualquer sessão; ler não decide", () => {
  const local = "refs/conducao-local/LABS-24-porta-e-handoff/T22/1";
  for (const command of [
    `git fetch origin +refs/conducao/LABS-24-porta-e-handoff/T22/1:${local}`,
    `git -C /srv/arvore fetch --no-tags origin 'refs/conducao/LABS-24-porta-e-handoff/T22/1:${local}'`,
    `git update-ref ${local} HEAD`,
    `git update-ref -d ${local}`,
    `git log -1 ${local} && git update-ref ${local} HEAD`,
    // Contornos que a revisão achou: variável, `--stdin`, arquivo em `.git/`, e o comando misto (fail-closed).
    `L=${local}; git update-ref $L HEAD`,
    "printf 'delete refs/conducao-local/C/T1/1\\n' | git update-ref --stdin",
    "git for-each-ref --format='delete %(refname)' refs/conducao-local | git update-ref --stdin",
    "rm .git/refs/conducao-local/C/T1/1",
    "sed -i '/conducao-local/d' .git/packed-refs",
    `git --git-dir /x/.git update-ref -d ${local}`,
    `git -C "/caminho com espaço" update-ref -d ${local}`,
    `git log -1 ${local}; git fetch origin main`,
    `git fetch -q origin; git update-ref ${local} HEAD`,
  ]) {
    for (const sessao of [MAESTRA, OPERARIA_T27, undefined]) assert.strictEqual(decisaoOuNada("Bash", { command }, sessao), "deny", command);
  }
  for (const command of [
    `git rev-parse ${local}`,
    `git log -1 --format=%s ${local}`,
    "git for-each-ref refs/conducao-local/",
    "git show refs/conducao-local/VEGA-9-push-e-tag/T1/1",
    "git fetch origin +refs/conducao/LABS-24-porta-e-handoff/T22/1:refs/remotes/tentativa",
    `git diff ${local} HEAD -- src/branch.ts`,
    `git log ${local} --grep=push`,
    `git fetch -q origin && git log -1 ${local}`,
    `git fetch --prune 2>/dev/null; git rev-parse ${local}`,
  ]) {
    assert.strictEqual(decisaoOuNada("Bash", { command }, MAESTRA), null, command);
  }
});

test("PowerShell: os dois juízos do Bash valem, na grafia dele", () => {
  const local = "refs/conducao-local/LABS-24-x/T22/1";
  for (const command of [
    `git update-ref ${local} HEAD`,
    `git.exe update-ref -d ${local}`,
    `& "C:\\Program Files\\Git\\cmd\\git.exe" update-ref ${local} HEAD`,
    `git \`\n  update-ref ${local} HEAD`,
    `$r = "${local}"; git -C $env:REPO update-ref $r HEAD`,
    `if ($?) { git fetch origin +refs/conducao/LABS-24-x/T22/1:${local} }`,
    "Remove-Item -Recurse -Force .git\\refs\\conducao-local",
    "del .git\\refs\\conducao-local\\C\\T1\\1",
    "'x' >.git\\refs\\conducao-local\\C\\T1\\1",
    "(Get-Content .git\\packed-refs) -notmatch 'conducao-local' | Set-Content .git\\packed-refs",
    "[IO.File]::Delete('.git\\refs\\conducao-local\\C\\T1\\1')",
    "Remove-Item (Join-Path .git refs conducao-local)",
    "Get-ChildItem .git\\refs\\conducao-local -Recurse | Remove-Item",
    "(Get-Item .git\\refs\\conducao-local\\C\\T1\\1).Delete()",
    `git -C (Get-Location) update-ref ${local} HEAD`,
    `git -C (Join-Path (Get-Location) x) update-ref ${local} HEAD`,
    `Start-Process git -ArgumentList 'update-ref','${local}','HEAD'`,
    `Start-Process git -ArgumentList @('update-ref', '${local}', 'HEAD') -Wait`,
  ]) {
    for (const sessao of [MAESTRA, OPERARIA_T27, undefined])
      assert.strictEqual(decisaoOuNada("PowerShell", { command }, sessao), "deny", command);
  }
  for (const command of [
    `git rev-parse ${local}`,
    `git log -1 --format='%s' ${local} | Select-Object -First 1`,
    `if ($true) { git fetch origin }; git rev-parse ${local}`,
    "Get-Content .git\\refs\\conducao-local\\C\\T1\\1",
    "Remove-Item .git\\index.lock",
    `git -C (Get-Location) log -1 --format='%(refname)' ${local}`,
    "Get-ChildItem",
  ]) {
    assert.strictEqual(decisaoOuNada("PowerShell", { command }, MAESTRA), null, command);
  }
  const aviso = (n) => ({ command: `git push origin '${SHA_AVISO}:refs/conducao-aviso/ATRM-51-x/T27/${n}'` });
  assert.strictEqual(decisaoOuNada("PowerShell", aviso(1), OPERARIA_T27), "allow");
  assert.strictEqual(decisaoOuNada("PowerShell", aviso(2), OPERARIA_T27), "deny");
  assert.strictEqual(decisaoOuNada("PowerShell", aviso(1), MAESTRA), null);
});

// D29a (D-VEGA43-25): o erro interno deste guarda recusa (exit 2) com qualquer mode-file, ou sem ele.
test("o erro interno do guard de alcance recusa em qualquer modo", () => {
  const preload = path.join(pastaTemporaria("alcance-preload-"), "preload.cjs");
  // Faz o hook lançar só dentro de `decidir`, onde o alvo da chamada é conferido com `trim`.
  fs.writeFileSync(
    preload,
    `const orig = String.prototype.trim;\nString.prototype.trim = function () {\n  if (new Error().stack.includes("at decidir ")) throw new Error("falha-injetada");\n  return orig.call(this);\n};\n`,
  );
  for (const modo of ["hard", "soft", "shadow", "off", null]) {
    const projeto = pastaTemporaria("alcance-erro-");
    const logs = pastaTemporaria("alcance-log-");
    if (modo) {
      fs.mkdirSync(path.join(projeto, ".claude", "state"), { recursive: true });
      fs.writeFileSync(path.join(projeto, ".claude", "state", "operaria-alcance-guard-mode"), `${modo}\n`);
    }
    const r = spawnSync(process.execPath, ["--require", preload, HOOK], {
      input: JSON.stringify({ tool_name: ARQUIVAR, tool_input: { session_id: OUTRA } }),
      encoding: "utf8",
      env: { ...process.env, CLAUDE_PROJECT_DIR: projeto, ALTAIR_CONDUCAO_LOG_DIR: logs },
    });
    assert.strictEqual(r.status, 2, `${modo ?? "sem mode-file"}: ${r.stderr}`);
    assert.strictEqual(r.stdout, "");
    assert.match(fs.readFileSync(path.join(logs, "operaria-alcance-guard.log"), "utf8"), /"acao":"erro-interno"/);
  }
});
