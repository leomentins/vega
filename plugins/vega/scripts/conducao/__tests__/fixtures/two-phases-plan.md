---
cycle: TESTE-37-ensaio
opened: 2026-12-01
---

## 1. Goal

Ciclo de mentira do ensaio por script (VEGA-38 T37): duas fases que não dependem uma da outra. O ensaio
escolhe quais tasks entram em cada caso; a fase de uma task é a do cabeçalho em que ela está.

**Largura do ciclo:** 4

## 3. Tasks

### F1 — primeira fase (**Modelo:** sonnet)

#### T1 — código da primeira fase

- **Objetivo:** um módulo da primeira fase
- **satisfies:** [AC-TESTE37-1]
- **Inputs:** `README.md`
- **Outputs:** `src/t1.mjs` (create) · `src/t1.test.mjs` (create)
- **Estação:** servidor
- **Independente:** sim
- **Steps:** faz
- **Verificação:** `node --check src/t1.mjs`.
- **Esperado:** exit 0.
- **Falha-se:** exit diferente de 0.
- **Commit:** `TESTE-37-ensaio-F1/T1 — código da primeira fase`

#### T3 — banco da primeira fase

- **Objetivo:** a mudança de banco da primeira fase
- **satisfies:** [AC-TESTE37-1]
- **Inputs:** `README.md`
- **Outputs:** `db/migrations/20260101000001_t3.sql` (create)
- **Estação:** servidor
- **Independente:** sim
- **Publicação:** db push
- **Steps:** faz
- **Verificação:** `test -f db/migrations/20260101000001_t3.sql`.
- **Esperado:** exit 0.
- **Falha-se:** exit diferente de 0.
- **Commit:** `TESTE-37-ensaio-F1/T3 — banco da primeira fase`

#### T6 — quem usa o módulo comum

- **Objetivo:** um módulo que confere o módulo comum
- **satisfies:** [AC-TESTE37-1]
- **Inputs:** `README.md`
- **Outputs:** `src/t6.mjs` (create)
- **Estação:** servidor
- **Independente:** sim
- **Steps:** faz
- **Verificação:** `node src/t6.mjs`.
- **Esperado:** exit 0.
- **Falha-se:** exit diferente de 0.
- **Commit:** `TESTE-37-ensaio-F1/T6 — quem usa o módulo comum`

### F2 — segunda fase (**Modelo:** sonnet)

#### T2 — código da segunda fase

- **Objetivo:** um módulo da segunda fase
- **satisfies:** [AC-TESTE37-1]
- **Inputs:** `README.md`
- **Outputs:** `src/t2.mjs` (create)
- **Estação:** servidor
- **Independente:** sim
- **Steps:** faz
- **Verificação:** `node --check src/t2.mjs`.
- **Esperado:** exit 0.
- **Falha-se:** exit diferente de 0.
- **Commit:** `TESTE-37-ensaio-F2/T2 — código da segunda fase`

#### T4 — banco da segunda fase

- **Objetivo:** a mudança de banco da segunda fase
- **satisfies:** [AC-TESTE37-1]
- **Inputs:** `README.md`
- **Outputs:** `db/migrations/20260101000002_t4.sql` (create)
- **Estação:** servidor
- **Independente:** sim
- **Publicação:** db push
- **Steps:** faz
- **Verificação:** `test -f db/migrations/20260101000002_t4.sql`.
- **Esperado:** exit 0.
- **Falha-se:** exit diferente de 0.
- **Commit:** `TESTE-37-ensaio-F2/T4 — banco da segunda fase`

#### T5 — quem depende da publicação

- **Objetivo:** um módulo que só entra depois do banco da primeira fase publicado
- **satisfies:** [AC-TESTE37-1]
- **Inputs:** T3 (usa o banco publicado)
- **Outputs:** `src/t5.mjs` (create)
- **Estação:** servidor
- **Independente:** sim
- **Steps:** faz
- **Verificação:** `node --check src/t5.mjs`.
- **Esperado:** exit 0.
- **Falha-se:** exit diferente de 0.
- **Commit:** `TESTE-37-ensaio-F2/T5 — quem depende da publicação`

#### T7 — mudança no módulo comum

- **Objetivo:** o módulo comum muda de valor
- **satisfies:** [AC-TESTE37-1]
- **Inputs:** `README.md`
- **Outputs:** `src/shared.mjs` (modify)
- **Estação:** servidor
- **Independente:** sim
- **Steps:** faz
- **Verificação:** `node --check src/shared.mjs`.
- **Esperado:** exit 0.
- **Falha-se:** exit diferente de 0.
- **Commit:** `TESTE-37-ensaio-F2/T7 — mudança no módulo comum`

## 4. Pronto

As tasks escolhidas conferidas e o ramo mesclado.
