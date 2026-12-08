# Staff attendance pilot foundation (staged)

Attendance is separate from cashier/courier cash shifts, payroll, and login. This change introduces no biometric, camera, geolocation, credentials, device fingerprints, automatic deductions, or customer data collection. It provides a gated employee self-service pilot on staff web.

## Gates and contracts

- Default is off. Both `MAZETTO_ATTENDANCE_ENABLED=true` in the backend runtime and the existing tenant feature record `STAFF_ATTENDANCE` with `isEnabled=true` are required. No tenant is opted in by the migration; do not enable production as part of dependency or UI releases.
- Both endpoints require a current tenant-bound staff session with active tenant membership, active employee and branch in that tenant, and at least one active restaurant role. No caller-controlled employee, branch, location, or timestamp is accepted. The endpoints never list other employees.
- `POST /api/v1/attendance/me/events`: send a new UUID v4 in `Idempotency-Key` and body `{"action":"START"}` (or `BREAK`, `RESUME`, `END`). Reuse the same key only to retry the exact action. A replay returns the saved event; a reused key with a different action or invalid transition returns 409. An employee row lock serializes writes across backend processes. The database stamps the event; the sequence, not the clock, defines order. Starting the workday and ending it may happen on different dates. Ending from a break is accepted without an invented resume.
- `GET /api/v1/attendance/me`: returns status, branch timezone and up to 50 newest events in the current branch. Send `?before=<nextBefore>` for the next page. A previous branch's unclosed clock-in returns `TRANSFER_REVIEW` with no other-branch history disclosed; do not automatically alter the old ledger.
- The additive migration stores only internal employee, tenant and branch references, action, sequence, server time, and UUID retry key. There are no API edits or deletions. Disabling the runtime/tenant gate stops use without deleting past records. This is not an immutable archive resistant to privileged database maintenance.

## Web pilot

Eligible employees see Davomat in the profile menu only after the live server confirms availability. The pilot exposes start, break, resume and end, current state, and own past events. It shows only confirmed records and retries an uncertain submission with the same UUID. The bundled Windows app remains explicitly excluded in this pilot because the pre-existing gateway can cache JSON; do not remove that exclusion until the dedicated gateway no-cache patch is integrated and verified.

## Not in this foundation

- Attended kiosk fallback, supervisor review/correction, old-branch closure workflow, exports and retention policy, official timecards and paid-break rules, offline and stale-event review, and external payroll integration.
- Do not activate the pilot for real staff until there is a supervised correction/review path, a defined retention/access policy and a way to pause without affecting payroll. Build manager corrections as separately permissioned, reasoned append-only records; do not rewrite original events. Branch transfers should close or review the active attendance interval before the pilot moves custody.
- For later device authentication, consider a transaction-bound challenge and personal device passkey with existing device verification; offer a non-biometric option. That validates a credential and does not identify colleagues via a shared camera or assert that a face was used. No image or facial templates should be captured or stored by Mazetto.

## Isolated test

Build backend with `pnpm --filter backend build`. Use a disposable PostgreSQL database named `mazetto_attendance` on 127.0.0.1 only. Run all migrations against that scratch DB, then from `apps/backend` run:

```text
node --test --import tsx test/attendance-policy.test.ts test/attendance-postgres.test.ts
```

Provide `ATTENDANCE_TEST_DATABASE_URL` pointing only at the scratch DB to enable the HTTP test. It starts loopback backend processes against synthetic fixtures and refuses a checkout with an inherited dotenv file. Never use a database with real staff or production data. Without the dedicated variable the database test is skipped.
