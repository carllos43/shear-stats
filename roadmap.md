# Historical financial import

## SaaS error review
- [x] Sync normal appointments without requiring the absent is_historical database column; verified with intercepted requests, including service edits.
- [x] Clamp worked time to the current time; two regression tests passed.
- [x] Preserve service links during edits and stable focus in open sheets; verified in the running app with simulated data.
- [x] Refresh dates after midnight, pause hidden AI requests, and reduce timer renders; verified navigation and midnight rollover.
- [x] Run regression tests and desktop/mobile browser checks with simulated service responses.
- [ ] Verify real account persistence, offline resend, and PDF download; waits on access to an authenticated real account. No real records were modified during checks.

- [x] Read the import requirements and verify the supplied weekly totals.
- [x] Check available database access: the existing external connection is not accessible through database tools or managed credentials.
- [x] Resolve August's R$ 5.00 discrepancy with the user before any financial writes. (Usando valores consolidados informados; nota registrada.)
- [x] Confirm August and October week periods, or explicitly retain month/week granularity without invented dates. (Migrado para períodos mensais consolidados.)
- [ ] Obtain access to the existing database and identify the correct account and any existing equivalent records; do not provision a replacement database.
- [x] Implement only the necessary historical aggregate storage and integrations after confirming the existing live schema; do not fabricate appointments or payment methods.
  - Criada tabela `historical_periods` (idempotente, RLS).
  - Importador reescrito: não cria appointments fictícios.
  - Upsert idempotente dos períodos ago/set/out 2026.
- [ ] Import idempotently and verify persisted monthly totals; blocked by the data discrepancy and unavailable database access.
  - Código de upsert + soma de conferência implementado. Verificação no banco depende de acesso real.
