# KFA incident response plan

Status: draft for the pre-launch period. This document is process only; nothing in
it is automated, and no code path reads it.

## 1. Purpose, scope, and contacts

This plan says what the KFA team does when a security incident is suspected:
who decides, how fast, which tools already exist in this repository, and how the
incident is recorded afterwards. It covers the backend API in this repository, its
PostgreSQL database, Redis, the object-store documents and the third-party
providers the API talks to.

### Contact addresses (pending)

- A dedicated `security@<domain>` mailbox and a `/.well-known/security.txt` file
  are **pending**: the domain has not been bought yet, so at the time of writing
  neither exists.
- Until then the contact addresses are the owner mailboxes used by the nightly
  backup flow: `<owner-email>` and `<owner-emergency-email>` (the values behind
  `BACKUP_NOTIFY_EMAIL` and `BACKUP_NOTIFY_EMAIL_EMERGENCY`; the values themselves
  are never written into this document).

## 2. Roles

| Role            | Responsibility                                                                  | Notes                                                             |
| --------------- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Owner           | Decides for the whole incident; the only person allowed to use emergency access | Emergency owner login is the owner-only break-glass path (see 6a) |
| Admins          | Triage, gather evidence, contain within their tools                             | Staff actions require a fresh second factor (`@RequireStepUp()`)  |
| External helper | Ad-hoc second pair of hands for forensics or provider escalation                | Placeholder: `<external-helper>`                                  |
| Legal counsel   | Advises on user/regulator notification                                          | Placeholder: `<legal-counsel>`                                    |

The permission model is enforced in code: only the `OWNER` role may promote or
demote admins and reset another admin's second factor
(`src/auth/policy/access-policy.service.ts`); every admin route also passes
through the staff gate and a step-up check.

## 3. Severity levels and target response times

| Level | Meaning                                                                       | First action target                                |
| ----- | ----------------------------------------------------------------------------- | -------------------------------------------------- |
| SEV1  | Confirmed or highly likely data exposure, or an active attacker in the system | Acknowledge within 15 minutes; contain immediately |
| SEV2  | Suspected compromise of one account or one key                                | Acknowledge within 1 hour; contain same day        |
| SEV3  | Anomaly that may become an incident (unexplained alert, unusual traffic)      | Triage next business day; escalate if it repeats   |

These targets are a policy choice, not something the code enforces.

## 4. Detection sources (verified in code)

### 4.1 Audit log events

`audit_log` is append-only (UPDATE/DELETE/TRUNCATE are rejected by database
triggers). The events worth watching, as written by the code:

- `authz.denied` — a refused ADMIN/OWNER action (`src/auth/policy/access-policy.service.ts`,
  `src/auth/policy/resource-ownership.service.ts`) and a refused document view
  (`src/documents/view/document-view.service.ts`).
- `auth.refresh.reused` — a refresh token was replayed; every session of that user
  is revoked first (`src/auth/auth.service.ts`).
- `admin.user.block`, `admin.user.unblock`, `admin.admin.grant`, `admin.admin.revoke`,
  `admin.totp.reset`, `admin.users.list` — `src/admin/admin-users.service.ts`.
- `document.view_link_issued` and `document.viewed` — who opened which identity
  document, and when the link was minted (`src/documents/view/document-view.service.ts`).
- `security.alert` — every security alert row (`src/security-alerts/log-alert.sink.ts`).

### 4.2 Alert rules

The closed set of alert kinds is `LOGIN_NEW_COUNTRY`, `EMAIL_CODE_SURGE`,
`DOCUMENT_VIEW_SURGE`, `FAILED_LOGIN_IP_SURGE`
(`src/security-alerts/alert-kinds.ts`). Defaults (`src/security-alerts/security-alert.service.ts`):

| Kind                    | Trigger                                        | Window                       |
| ----------------------- | ---------------------------------------------- | ---------------------------- |
| `LOGIN_NEW_COUNTRY`     | A login from a country the user has never used | Repeat suppressed for 3600 s |
| `EMAIL_CODE_SURGE`      | Global email-code requests reach 50            | 600 s                        |
| `DOCUMENT_VIEW_SURGE`   | One actor opens 20 documents                   | 600 s                        |
| `FAILED_LOGIN_IP_SURGE` | Six failed sign-ins from one IP address        | 900 s                        |

Delivery, exactly as implemented in `src/security-alerts/log-alert.sink.ts`:

- every alert writes one structured `pino` warn line (`event: security_alert`) and
  one `audit_log` row with action `security.alert`;
- **only** `FAILED_LOGIN_IP_SURGE` additionally creates an in-app notification and
  sends a notice email, and only to users whose role is `OWNER` or `ADMIN` and whose
  email is set.

The nightly backup CLI emails a `backup_failed` alert to both owner mailboxes when a
run cannot deliver its dump (`src/scripts/run-backup.ts`).

There is **no external alert sink today** (no Telegram, no SMS): `LogAlertSink` is
the only sink wired (`src/security-alerts/security-alerts.module.ts`). A channel
failure in an alert is swallowed after a debug line, so a missing alert does not
prove "no event".

## 5. First-hour checklist

1. **Confirm.** Check the `security.alert` rows in `audit_log`, the matching
   `security_alert` pino lines, and the affected account.
2. **Classify.** Set SEV1/SEV2/SEV3 (section 3) and name one decision-maker.
3. **Contain** with the tools in section 6 - the smallest action that stops damage.
4. **Preserve evidence.** Do not wipe or rebuild the server:
   - copy the pino logs off the host before anything rotates them;
   - export the relevant `audit_log` rows;
   - check the hash chain (section 9) so you can later prove the trail was intact.
5. **Record a timeline.** One row per action with timestamps (section 9 table).
6. **Communicate** per section 8.

## 6. Containment tools that exist today

### a) Site lock (emergency owner login)

Mechanism, exactly as implemented:

1. The owner signs in through the ordinary form `POST /auth/signin`, typing
   **code A** into the email field and **code B** into the password field. When both
   match the configured SHA-256 digests, the answer is `{ emergencyToken, expiresAt }`
   - no cookie, no session, and `Cache-Control: no-store`. The token lives 900
     seconds (15 minutes) (`src/auth/emergency/emergency-token.ts`,
     `src/auth/email-auth/email-auth.service.ts`).
2. That token opens the emergency surface only:
   `GET /emergency/ping`, `GET /emergency/site`, `POST /emergency/site/lock`,
   `POST /emergency/site/unlock` (`src/auth/emergency/emergency.controller.ts`).
3. While the lock is on, an ordinary request is refused **before** its body is read
   or any token is verified: status `503`, body `{"error":"service_unavailable"}`,
   header `Retry-After: 300`, and `Cache-Control: no-store`
   (`src/site-lock/site-lock.middleware.ts`).
4. What stays reachable while locked:
   - `GET /health` (exact path);
   - `POST /auth/signin` (the only ordinary route, so the owner can still get in);
   - the whole `/emergency` prefix (still behind `EmergencyGuard`).
5. The lock is a single row in `site_state` and survives a restart
   (`prisma/migrations/20261201120000_site_lock`, `src/site-lock/prisma-site-lock.repository.ts`).

If the emergency feature is unconfigured (none of `EMERGENCY_CODE_A_SHA256`,
`EMERGENCY_CODE_B_SHA256`, `EMERGENCY_TOKEN_SECRET` set) it is off and
`POST /auth/signin` behaves normally.

### b) Block a user

- `POST /admin/users/:id/block` (roles `ADMIN`/`OWNER`, `@RequireStepUp()`, a
  required `reason` in the body, answers `204`). It **revokes all of the target's
  sessions first**, then blocks and writes `admin.user.block` in one transaction
  (`src/admin/admin-users.service.ts`).
- `POST /admin/users/:id/unblock` is the reverse (`admin.user.unblock`); the
  sessions the account lost stay lost.

### c) Revoke sessions

- `POST /auth/logout-all` - revokes every session of the caller, including the
  current one; audit row `auth.logout_all` (`src/auth/auth.controller.ts`).
- `DELETE /auth/sessions/:sessionId` - revokes one of the caller's own sessions.
- `DELETE /admin/users/:id/admin` (revoke-admin) and
  `POST /admin/users/:id/totp/reset` both revoke the target's sessions as part of
  the action.
- A replayed refresh token writes `auth.refresh.reused` and revokes every session of
  that user automatically.

### d) Key rotation

Rapid revocation steps and the full procedure are in
[`KEY-ROTATION.md`](./KEY-ROTATION.md) (its section 6 covers the emergency path).

## 7. Playbooks

### 7.1 Compromised admin account

1. Block the account: `POST /admin/users/:id/block` with a reason (this revokes its
   sessions first).
2. If the account is an `OWNER`, promote a second owner first or use emergency access
   (6a) - an admin cannot demote an owner.
3. Reset the account's second factor: `POST /admin/users/:id/totp/reset`.
4. Review `audit_log` for everything that account did (`admin.*`, `document.viewed`,
   `authz.denied`) and decide what to roll back.
5. Treat every value the account could reach (7.4-7.6) as suspect.

### 7.2 Access/refresh token or signing-key leak

1. Rotate `ACCESS_TOKEN_SECRET` ([`KEY-ROTATION.md`](./KEY-ROTATION.md)); every access
   token minted with the old secret stops verifying.
2. Revoke sessions where needed: `POST /auth/logout-all` per account, or admin block
   for a specific account.
3. Check for `auth.refresh.reused` rows: reuse already revokes all of that user's
   sessions.
4. If the whole server environment leaked, assume every secret in it is exposed and
   rotate all of them.

### 7.3 Identity-document exposure

1. Rotate `DOCUMENT_MASTER_KEY` with the current/previous pair so old blobs stay
   readable during the re-wrap window; rotate `DOCUMENT_VIEW_TOKEN_SECRET` too (view
   links live only 60 seconds, so this is cheap).
2. Determine who viewed what from `audit_log`: `document.viewed` (actor and target)
   and `document.view_link_issued`.
3. Treat the affected documents as disclosed; the object store holds only ciphertext,
   so a stolen blob alone is not readable without the master key.
4. Decide whether to re-upload affected documents under new data keys.

### 7.4 Payment webhook forgery / provider-key leak

1. Rotate the provider secrets at the provider dashboard and update the environment
   (PayPal: `PAYPAL_CLIENT_ID`/`PAYPAL_CLIENT_SECRET`/`PAYPAL_WEBHOOK_ID`;
   NOWPayments: `NOWPAYMENTS_API_KEY`/`NOWPAYMENTS_IPN_SECRET`).
2. Verify the webhook still verifies: PayPal confirms a signature through its own
   `verify-webhook-signature` API; NOWPayments by HMAC-SHA512 over the key-sorted body
   (`src/billing/providers/paypal.verifier.ts`,
   `src/billing/providers/nowpayments.verifier.ts`). A provider with no configured
   verifier answers `404` and stores nothing.
3. Reconcile payment/subscription rows created while the leak was open against the
   provider's own records.

### 7.5 Email provider (Resend) key leak

1. Rotate `RESEND_API_KEY` at Resend (`src/auth/email/resend-email.provider.ts`) and
   confirm `EMAIL_FROM`'s domain is still verified.
2. Keep in mind in-flight email codes and proofs derive from `EMAIL_CODE_HMAC_KEY`,
   which is a separate secret - see [`KEY-ROTATION.md`](./KEY-ROTATION.md) before
   touching it.
3. Watch the Resend dashboard for abusive sends from the compromised key.

### 7.6 Database or server compromise

1. Assume the secrets in that server's environment are exposed; rotate all of them
   ([`KEY-ROTATION.md`](./KEY-ROTATION.md)).
2. Rotate the database role passwords (`DATABASE_URL`, `MIGRATION_DATABASE_URL`) and
   the Redis password (`REDIS_URL`).
3. Use `audit_log` (the runtime role cannot modify it) to reconstruct what happened.
4. Rebuild from a clean image rather than cleaning an infected host.

### 7.7 Ransomware or data loss

1. Restore PostgreSQL from the encrypted dump following
   [`../../deploy/restore.md`](../../deploy/restore.md) (decrypt with
   `BACKUP_ENCRYPTION_KEY`, then restore into an empty database).
2. Documents: `deploy/backup.sh` does **not** cover them; recover from the object
   provider's own versioning/backup (see 10).
3. After restore, rotate `BACKUP_ENCRYPTION_KEY` and note which key opened which old
   dump.

### 7.8 Suspected insider

1. Preserve evidence first; do not tip off the suspect through shared channels.
2. Limit access: block the account and revoke sessions (6b/6c).
3. Review `admin.users.list`, `admin.user.block`, `document.viewed` and `authz.denied`
   for that actor id.
4. Handle with `<legal-counsel>`; keep this document free of personal judgments.

## 8. Communication

- The **owner decides** what is communicated, to whom, and when. No other role speaks
  for the incident externally.
- **User notification:** if personal data is affected, notify affected users about
  what was exposed and what to do; the owner decides the wording.
- **Regulator notification (to be confirmed with legal counsel in stage 13):**
  - KVKK (Turkey) requirements apply;
  - GDPR requires notifying a supervisory authority within **72 hours** of becoming
    aware of a personal-data breach, where GDPR applies.
- This document gives no legal advice beyond these pointers; the exact obligations
  depend on where users are and must be confirmed with `<legal-counsel>`.

## 9. Recovery and post-incident review

### Hash-chain check

The audit trail is a SHA-256 hash chain: each row's `hash` is
`sha256(prev_hash || canonical JSON of the immutable fields)`, and `prev_hash`
points at the previous row; a database trigger forbids changing any row. To check the
chain today, recompute it with `computeAuditHash(prevHash, row)` from
`src/audit/audit-canonical.ts` - the e2e test `test/db/audit-log-hash-chain.e2e-spec.ts`
does exactly this. There is no operator CLI for it yet (see 10), so a one-off script
or a database-side query is required. Note that `AUDIT_HMAC_KEY` is not part of the
chain; it only salts the `ip_hash` column.

### Post-incident review template

Fill this in within a week of closing an incident:

| Field             | Content |
| ----------------- | ------- |
| What happened     |         |
| Root cause        |         |
| What worked       |         |
| What to fix       |         |
| Owner of each fix |         |
| Due date          |         |

### Incident log (blank)

| Time (UTC) | Actor | Action / decision | Evidence link | Status |
| ---------- | ----- | ----------------- | ------------- | ------ |
|            |       |                   |               |        |
|            |       |                   |               |        |

## 10. Known gaps (from the current code)

- **Site lock/unlock is not in `audit_log`.** A lock change writes only a structured
  pino line (`emergency_site_lock_changed`, `locked: true|false`) and no database row
  - by design, because the database may be exactly what is unavailable
    (`src/auth/emergency/emergency.controller.ts`). Capture those log lines manually.
- **No real alert sink.** Only `LogAlertSink` exists; Telegram/SMS appears in a
  comment as a future replacement, not implemented.
- **Alerts are thin by channel.** Only `FAILED_LOGIN_IP_SURGE` also sends an email and
  an in-app notification; the other three kinds are log + audit only.
- **No backup in a separate cloud account.** `deploy/backup.sh` keeps the dump on the
  same host; `src/scripts/run-backup.ts` emails the encrypted dump to the two owner
  mailboxes. Neither covers documents: `deploy/backup.sh` states documents live in the
  object store and are not backed up here, and `deploy/restore.md` repeats that they
  must be protected/versioned by the provider.
- **`OwnerNotifier` default is log-only.** `OWNER_NOTIFIER` is bound to
  `LogOwnerNotifier` (`src/admin/admin-users.module.ts`), which writes one log line;
  no email is sent to the owner when admin access is granted.
- **No audit-chain verification CLI** (section 9 has to be done by hand today).

## 11. Drills

- Run a tabletop exercise of this plan **before public launch**.
- Repeat **every 6 months**, and after any SEV1 incident.
- Include at least: a lock/unlock using the emergency login, a user block, a session
  revoke, and a test restore from an encrypted backup on a non-production host.
