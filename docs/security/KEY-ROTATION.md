# KFA key rotation plan

Status: process only. Nothing here is automated; no script in this repository
performs a rotation.

## 1. Purpose and schedule

This document lists every secret the backend uses, what breaks when it is rotated,
and how the special cases are handled. It exists so that a rotation is a routine,
rehearsed action rather than an improvisation during an incident.

- **Scheduled rotation:** every **6 months**.
- **Immediate rotation:** on any suspected exposure, and after a machine or
  environment that held the secret is compromised.
- **Process, no automation:** the owner keeps a recurring **6-month calendar
  reminder**. There is no scheduler, job or migration that rotates anything.

Related documents: [`INCIDENT-RESPONSE.md`](./INCIDENT-RESPONSE.md) for the
emergency path, [`../../deploy/restore.md`](../../deploy/restore.md) for restores.

### Rotation log

| Date (UTC) | Secrets rotated | By whom | Result / notes |
| ---------- | --------------- | ------- | -------------- |
|            |                 |         |                |
|            |                 |         |                |

## 2. Pre-launch rule (all secrets are currently considered exposed)

The development `.env` was shared in a zip. **Any value that was in that zip must be
treated as exposed**, so every provider and application secret must be rotated before
public launch, regardless of the 6-month schedule.

Checklist - all boxes must be checked before opening to the public:

- [ ] `ACCESS_TOKEN_SECRET`
- [ ] `AUDIT_HMAC_KEY`
- [ ] `RATE_LIMIT_HMAC_KEY`
- [ ] `EMAIL_CODE_HMAC_KEY`
- [ ] `TOTP_ENC_KEY`
- [ ] `DOCUMENT_MASTER_KEY` (and `_ID`)
- [ ] `DOCUMENT_VIEW_TOKEN_SECRET`
- [ ] `BACKUP_ENCRYPTION_KEY`
- [ ] `EMERGENCY_TOKEN_SECRET`
- [ ] `EMERGENCY_CODE_A_SHA256` / `EMERGENCY_CODE_B_SHA256` (regenerate the paper codes)
- [ ] `RESEND_API_KEY`
- [ ] `TURNSTILE_SECRET_KEY`
- [ ] `DATABASE_URL` password and `MIGRATION_DATABASE_URL` password
- [ ] `REDIS_URL` password
- [ ] `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`
- [ ] `NOWPAYMENTS_API_KEY` / `NOWPAYMENTS_IPN_SECRET`
- [ ] `PAYPAL_CLIENT_ID` / `PAYPAL_CLIENT_SECRET` / `PAYPAL_WEBHOOK_ID`
- [ ] `BACKUP_NOTIFY_EMAIL` / `BACKUP_NOTIFY_EMAIL_EMERGENCY` (mailbox passwords, kept outside this repo)

There is **no password pepper** in this application: a repository-wide search for
`pepper` finds nothing, so password hashing depends only on the per-user salt in the
stored hash. Nothing to rotate there, and nothing that makes a database leak worse
through a shared pepper.

## 3. Inventory

"Supports two keys at once?" means the code can hold the old value and the new value
together. Where it says "no", rotation is a **hard cutover**: the old value stops
working the moment the new one is loaded.

| Name                                                              | Used for (file)                                                                                                                                        | Supports two keys at once?                                              | Rotation impact                                                                                                                                                                         | Procedure                                                                          | Frequency               |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ----------------------- |
| `ACCESS_TOKEN_SECRET`                                             | Signs access tokens (`src/auth/token/access-token.ts`; used by `src/auth/auth.service.ts`, `src/auth/guards/auth.guard.ts`)                            | No                                                                      | Every access token minted with the old secret stops verifying at once (401 until the client refreshes); server-side sessions and refresh cookies are a separate mechanism               | Generate 32+ chars, update env, restart, smoke-test sign-in + refresh              | 6 months                |
| `AUDIT_HMAC_KEY`                                                  | HMAC of the client IP for `audit_log.ip_hash` (`src/audit/audit.service.ts`)                                                                           | No                                                                      | `ip_hash` values change, so old and new rows cannot be correlated by IP. The audit hash chain is **not** affected (it does not use this key)                                            | Generate 32+ chars, update env, restart                                            | 6 months                |
| `RATE_LIMIT_HMAC_KEY`                                             | HMAC of rate-limit identifiers (`src/rate-limit/rate-limit.service.ts`) and alert counters                                                             | No                                                                      | All Redis counter keys change, so active windows effectively reset (a brief rate-limit reset); missing key answers 503 (fail-closed)                                                    | Generate 32+ chars, update env, restart                                            | 6 months                |
| `EMAIL_CODE_HMAC_KEY`                                             | Derives the email-code and email-proof keys by HKDF (`src/auth/email/email-keys.ts`)                                                                   | No                                                                      | In-flight email codes and email proofs become invalid; users must request a new code                                                                                                    | Generate 32+ chars, update env, restart                                            | 6 months                |
| `TOTP_ENC_KEY`                                                    | AES-256-GCM encryption of TOTP secrets at rest (`src/auth/totp/totp-secret-box.ts`)                                                                    | No (no key id, single key)                                              | Every stored TOTP secret becomes undecryptable, so all enrolled staff lose their second factor until the owner resets it                                                                | See 4.2 - hard cutover, requires re-enrolment                                      | 6 months / on suspicion |
| `DOCUMENT_MASTER_KEY` (+ `_ID`, `_PREVIOUS`, `_PREVIOUS_ID`)      | Wraps the per-document data keys (`src/documents/env-key-wrapper.ts`)                                                                                  | Yes: current + one previous, previous is unwrap-only                    | New documents wrap under the new key; old documents stay readable while the old key is configured as previous. Removing the previous key while blobs still use it makes them unreadable | See 4.1                                                                            | 6 months                |
| `DOCUMENT_VIEW_TOKEN_SECRET`                                      | Signs single-use document view links (`src/documents/view/view-token.ts`)                                                                              | No                                                                      | Outstanding view links (60-second TTL) become invalid - negligible impact                                                                                                               | Generate 32+ chars, update env, restart                                            | 6 months                |
| `BACKUP_ENCRYPTION_KEY`                                           | AES-256-GCM encryption of the nightly dump (`src/scripts/run-backup.ts`)                                                                               | No (single key)                                                         | New dumps need the new key; old dumps need the **old** key to be restored                                                                                                               | See 4.3 - keep the old key for old dumps                                           | 6 months                |
| `EMERGENCY_CODE_A_SHA256` / `EMERGENCY_CODE_B_SHA256`             | SHA-256 digests of the two owner codes (`src/auth/emergency/emergency-codes.ts`)                                                                       | No (all-or-none with the token secret)                                  | The old codes stop working; the owner must carry the newly printed codes                                                                                                                | See 4.4 - regenerate codes, store only digests                                     | 6 months / on suspicion |
| `RESEND_API_KEY`                                                  | Email delivery (`src/auth/email/resend-email.provider.ts`)                                                                                             | Provider-dependent: create the new key, switch, then revoke the old one | A wrong key stops all email (codes, notices); in-flight email codes are tied to `EMAIL_CODE_HMAC_KEY`, not this key                                                                     | Rotate at Resend, update env, restart, send a test email                           | 6 months                |
| `TURNSTILE_SECRET_KEY`                                            | Captcha verification (`src/auth/captcha/turnstile.provider.ts`)                                                                                        | Provider-dependent: Cloudflare allows overlapping keys                  | A wrong key makes sign-up/sign-in captcha fail; production also requires `TURNSTILE_EXPECTED_HOSTNAME`                                                                                  | Rotate at Cloudflare, update env, restart, solve a challenge                       | 6 months                |
| `DATABASE_URL` password / `MIGRATION_DATABASE_URL` password       | Runtime (`kfa_app`) and migration (`kfa_migrator`) connections; `MIGRATION_DATABASE_URL` is the Prisma `directUrl` used by the one-off migrate command | Postgres holds one password per role at a time (no overlap)             | The API and/or the migrate job cannot connect until the env is updated and the process restarted                                                                                        | `ALTER ROLE ... PASSWORD` for each role, update env, restart, run `migrate deploy` | 6 months                |
| `REDIS_URL` password                                              | Shared rate-limit and alert-counter store; production requires `rediss://` with a password                                                             | Provider-dependent                                                      | With a wrong password the shared store is unreachable and rate-limited requests answer 503 (fail-closed)                                                                                | Rotate at the provider, update env, restart                                        | 6 months                |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`                       | Object-store credentials for encrypted documents (`src/documents/documents.module.ts`, `src/documents/s3-document-storage.ts`)                         | Provider-dependent: create new credentials, switch, then delete the old | Document upload/view fails while the pair is wrong; all-or-nothing with `S3_ENDPOINT` and `S3_BUCKET`                                                                                   | Rotate at the provider, update env, restart, upload+view a document                | 6 months                |
| `NOWPAYMENTS_API_KEY` / `NOWPAYMENTS_IPN_SECRET`                  | Checkout client (`src/billing/providers/nowpayments.client.ts`) and IPN verification (`.../nowpayments.verifier.ts`)                                   | Provider-dependent                                                      | Wrong IPN secret makes every webhook look forged (nothing is stored); wrong API key fails checkout                                                                                      | Rotate at the NOWPayments dashboard, update env, restart, send a test IPN          | 6 months                |
| `PAYPAL_CLIENT_ID` / `PAYPAL_CLIENT_SECRET` / `PAYPAL_WEBHOOK_ID` | Checkout + API (`src/billing/providers/paypal.client.ts`, `.../paypal.api.ts`) and webhook verification (`.../paypal.verifier.ts`)                     | Provider-dependent                                                      | A wrong secret breaks the API calls; a wrong `PAYPAL_WEBHOOK_ID` makes every webhook fail verification                                                                                  | Rotate at PayPal, update env, restart, send a test webhook                         | 6 months                |
| `EMERGENCY_TOKEN_SECRET`                                          | Signs HS256 emergency owner tokens (`src/auth/emergency/emergency-token.ts`)                                                                           | No                                                                      | Active emergency tokens (15-minute TTL) become invalid; the owner signs in again                                                                                                        | Generate 32+ chars, update env, restart                                            | 6 months                |

## 4. Detailed procedures for the special cases

### 4.1 `DOCUMENT_MASTER_KEY` (current + previous)

The wrapper keeps every usable label in a map, current key first: `wrap` always uses
the current key, `unwrap` accepts the current or the previous label. The label is
authenticated (AAD `kfa:document-dek:<keyId>`), so a blob relabelled to another
version fails to decrypt.

Steps:

1. Keep the old key as `DOCUMENT_MASTER_KEY_PREVIOUS` and its label as
   `DOCUMENT_MASTER_KEY_PREVIOUS_ID`.
2. Put the new key in `DOCUMENT_MASTER_KEY` with a new `DOCUMENT_MASTER_KEY_ID` (the
   two ids must differ, and each previous value requires an id).
3. Restart. New uploads wrap under the new key; documents written under the old label
   still decrypt.
4. **Before removing the previous key**, every document whose stored `keyId` still
   equals the old label must be re-wrapped onto the new key. There is **no re-wrap
   script** in `src/scripts/` (only `bootstrap-owner`, `gen-emergency-codes`,
   `run-backup`, `seed-emergency-owner`); the code only comments that rotating the
   master key "only re-wraps small keys". Whether a manual re-wrap is possible with
   the current code is **UNVERIFIED** - treat removing the previous key as unsafe
   until a re-wrap tool exists.

### 4.2 `TOTP_ENC_KEY`

`totp-secret-box.ts` encrypts each TOTP secret with AES-256-GCM and a `v1` format
prefix. There is no key id and no second key, so rotation is a **hard cutover**:
after loading a new key, every stored secret fails to decrypt and every staff member
loses their second factor.

To rotate without locking staff out (not implemented today) you would need:

1. a decrypt path that still accepts the old key (a `v2` format, as the code comment
   anticipates), and
2. a re-encrypt tool that decrypts each user's stored secret with the old key and
   rewrites it under the new key.

Neither exists. Until then, a rotation means the owner resets each admin's factor
(`POST /admin/users/:id/totp/reset`) and each member re-enrols at next sign-in.

### 4.3 `BACKUP_ENCRYPTION_KEY`

`run-backup.ts` encrypts the nightly `pg_dump` with AES-256-GCM (random IV), decrypts
it again to prove the on-disk file is a real archive, then emails it to both owner
mailboxes.

- Keep the **old key** for as long as you may need to restore a dump it produced.
- Because a dump does not carry a key label (**UNVERIFIED** - confirm before relying
  on it), maintain a list of which backups were encrypted with which key so a restore
  months later is still possible.
- Restore path: see [`../../deploy/restore.md`](../../deploy/restore.md).

### 4.4 Emergency codes

1. Run `pnpm build && pnpm emergency:gen`; it prints both codes and their SHA-256
   digests exactly once and writes nothing to disk.
2. Put only the digests in the environment (`EMERGENCY_CODE_A_SHA256`,
   `EMERGENCY_CODE_B_SHA256`); write the codes on paper and keep them off the server.
3. Rotate `EMERGENCY_TOKEN_SECRET` in the same sitting, then restart.
4. The three settings move together (all-or-none): with none of them set, emergency
   login is off.

### 4.5 Payment provider secrets

1. Rotate at the provider dashboard, update the environment, restart.
2. Verify the webhook still verifies (PayPal via its API; NOWPayments via
   HMAC-SHA512 over the key-sorted body) - see `INCIDENT-RESPONSE.md` 7.4.
3. `PAYPAL_WEBHOOK_ID` changes only if the webhook endpoint is recreated at PayPal.

## 5. Generic safe sequence

For any secret that does not need the special handling above:

1. **Generate the new value offline** on a trusted machine (for keys that must be a
   fixed size, respect the shape the env validator requires - e.g. base64url of
   exactly 32 bytes for the AES keys).
2. **Update the server environment** (the production env file, mode `600`; never
   commit it).
3. **Restart** the API container/process so the new value is loaded.
4. **Smoke-test:** sign in, refresh a token, open a document view link, deliver a test
   webhook, and run the nightly backup (`run-backup`).
5. **Revoke the old value** at the provider/dashboard, or delete it from any copy you
   were keeping.
6. **Record it** in the Rotation log at the top of this document.

**Rollback note:** because most secrets here are single-key (hard cutover), rolling
back means restoring the previous value in the environment and restarting. Keep the
old value available (offline) until step 4 passes, otherwise a bad rotation cannot be
reversed. For `DOCUMENT_MASTER_KEY` a rollback is also possible by swapping the
current and previous entries back.

## 6. Rapid revocation (emergency)

When you must cut an attacker off as fast as possible, in this order:

1. **Site lock** - through the emergency owner login
   (`POST /emergency/site/lock`): the whole API answers `503` except `/health`,
   `POST /auth/signin` and `/emergency/*`. This stops traffic immediately. See
   [`INCIDENT-RESPONSE.md`](./INCIDENT-RESPONSE.md) 6a.
2. **Revoke all sessions** - `POST /auth/logout-all` per account, or admin block
   (`POST /admin/users/:id/block`) for a specific account, which revokes sessions
   first. See `INCIDENT-RESPONSE.md` 6b/6c.
3. **Rotate `ACCESS_TOKEN_SECRET`** - every access token minted with the old value
   stops verifying at once (see 3, `ACCESS_TOKEN_SECRET`). Do this when you believe a
   token or the secret itself leaked.

The site lock depends on the `site_state` row and the emergency login, so verify both
are configured (section 4.4) before you need them.

## 7. Known gaps and future work (suggestions only)

Implemented state:

- Only `DOCUMENT_MASTER_KEY` has key ids, and only it can hold a previous key.
- `TOTP_ENC_KEY`, `BACKUP_ENCRYPTION_KEY` and every HMAC key
  (`AUDIT_HMAC_KEY`, `RATE_LIMIT_HMAC_KEY`, `EMAIL_CODE_HMAC_KEY`) and
  `ACCESS_TOKEN_SECRET`, `DOCUMENT_VIEW_TOKEN_SECRET`, `EMERGENCY_TOKEN_SECRET` are
  **single-key**: rotation is a hard cutover.
- There is **no re-encrypt/re-wrap tooling** anywhere in `src/scripts/`.

Suggestions only (nothing below is implemented):

- A document re-wrap CLI, so `DOCUMENT_MASTER_KEY_PREVIOUS` can be removed safely.
- A `v2` TOTP format plus a re-encrypt migration, so `TOTP_ENC_KEY` can rotate
  without locking staff out.
- Key-id labels on backups, so an old dump can be matched to the key that opened it.
- A dual-key window (accept old and new) for the HMAC/HMAC-like secrets, so a rotation
  does not invalidate in-flight values.
- An audit-chain verification CLI (see `INCIDENT-RESPONSE.md` section 9).
