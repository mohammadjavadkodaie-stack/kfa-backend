# KFA production deployment

This guide targets an Ubuntu 24.04 VPS with Docker Compose and Caddy. Run commands from the backend repository unless stated otherwise.

## Before you start

- Point DNS A and AAAA records for the apex domain (and optional `www`) to the VPS.
- Allow only SSH, HTTP, and HTTPS: `sudo ufw default deny incoming && sudo ufw allow OpenSSH && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw allow 443/udp && sudo ufw enable`.
- Use SSH keys only; disable password SSH login after confirming key access.
- Install Docker Engine and the Compose plugin from Docker's official Ubuntu instructions, then add the operator to the `docker` group and re-login.

Clone both repositories side by side, for example `~/KFA/KFA-backend` and `~/KFA/KFA-frontend`. The default frontend build context is `../../KFA-frontend`; override `FRONTEND_CONTEXT` if your layout differs.

## Configure and boot

```sh
cd ~/KFA/KFA-backend
cp deploy/.env.production.example deploy/.env.production
chmod 600 deploy/.env.production
# Edit every placeholder; do not commit deploy/.env.production.

./deploy/make-certs.sh
# Writes deploy/certs (ignored by git): a private CA plus the certificate
# postgres and redis present on the internal network. Production requires TLS
# on both hops, so up it comes before the first `compose up`.

docker compose --env-file deploy/.env.production -f deploy/docker-compose.prod.yml up -d postgres redis
# Wait until those two services report healthy.
docker compose --env-file deploy/.env.production -f deploy/docker-compose.prod.yml --profile tools run --rm migrate
docker compose --env-file deploy/.env.production -f deploy/docker-compose.prod.yml up -d
```

The database roles are created once, by the superuser, before the first
migration: run the statements of `db/roles.sql` (with real passwords) through
`docker compose ... exec -T postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"`.
`DATABASE_URL` then connects as `kfa_app` and `MIGRATION_DATABASE_URL` as
`kfa_migrator`; the owner-protection trigger keys on those exact role names.

ClamAV is not part of `deploy/docker-compose.prod.yml` any more (stage 35): the
daemon needs about 2 GiB of RAM and only guards document uploads, which need the
S3 store that is still unconfigured. A host with room for it adds the service
back and sets `CLAMAV_HOST` and `CLAMAV_PORT` on the backend.

The migration command is deliberately a one-off and is not run on app startup. Caddy is the only service publishing ports. The backend is reachable only on Docker networks.

## Verify and first owner

Check `https://$SITE_DOMAIN/health`, then load the site, complete sign-up with a real email, and confirm Turnstile succeeds.

The identity flow is email only: `/auth/otp/*`, `/auth/register`, `/auth/login` and `/auth/phone-change/*` no longer exist and answer the same generic 404 as any unknown route, and no SMS provider is configured. Sign-up, login, password reset and email change run through the email flow.

### Bootstrap the first OWNER

The first staff account signs up like any other user through the email flow. Promote it exactly once, from the host, after the stack is healthy:

```sh
docker compose --env-file deploy/.env.production -f deploy/docker-compose.prod.yml exec backend node dist/scripts/bootstrap-owner.js --email ops@example.com --confirm
```

What the command guarantees:

- Without `--confirm` it prints usage and exits 2 without touching the database.
- The account must already exist; unknown or unusable addresses are refused generically (exit 1) and nothing is written.
- It refuses with a non-zero exit when any OWNER already exists, so it is safe to re-run after a failed attempt.
- The role change goes through the application's compare-and-set repository path (no raw SQL) and appends one audit row: action `owner.bootstrapped`, actor `system:bootstrap-cli`, masked email, previous and new role.
- The database trigger only lets a role other than the runtime role create the OWNER, so the command connects with `MIGRATION_DATABASE_URL`, which the backend container already receives. Without that URL it falls back to the runtime URL and fails closed.
- The promoted account still enrolls its own TOTP second factor at first staff sign-in; the CLI never bypasses the staff gate.
- Emergency owner login (stage 12.4, optional): with `EMERGENCY_CODE_A_SHA256`, `EMERGENCY_CODE_B_SHA256` and `EMERGENCY_TOKEN_SECRET` all set (generate once with `pnpm emergency:gen` and keep the two codes on paper), the owner signs in by typing code A into the email field and code B into the password field; the answer is a 15-minute token that opens `/emergency/*` only and creates no session. With none of the three names set the feature is off and nothing is required.

### Demo content (stage 24, optional)

The public pages read the calendar, the stats bar, the standings and the athlete directory from the database. To fill them with the invented demo rows (never real people, events or sponsors), run the seed once after the migrations:

```sh
docker compose --env-file deploy/.env.production -f deploy/docker-compose.prod.yml exec backend node dist/scripts/seed-demo-content.js --confirm
```

What the command guarantees:

- Without `--confirm` it prints usage and exits 2 without touching the database.
- It is safe to re-run: every row it owns is found by a stable key (account username, company slug, fixed event id, the singleton slot), so a second run updates instead of duplicating.
- The accounts it creates have no password hash, so nobody can sign in as a seeded athlete.
- The standings are recomputed from the seeded results with the same rule the API uses, so the points, the ranks and the resumes agree with the database.
- It writes only the demo rows: the events are six fixed ids, the stats row is the singleton the migration created, and the champion is the same one slot the panel writes.

### Sponsor companies (stage 25, optional)

The five sponsor companies and their contact channels and logos are written by their own import script, separate from the demo seed:

```sh
docker compose --env-file deploy/.env.production -f deploy/docker-compose.prod.yml exec backend node dist/scripts/import-sponsors.js --confirm
```

What the command guarantees:

- Without `--confirm` it prints usage and exits 2 without touching the database.
- Safe to re-run: every company is found by its immutable slug, its channels are replaced as one list and its logo is upserted, so a second run changes nothing twice.
- Each channel value is checked against its kind's pattern (handle, address, international number) before a row is written; a value that would not become a working link fails the whole run.
- It retires the six placeholder partners of the demo seed (`deleted_at`), keeping the rows for the trail, and never deletes a row.
- The logo is served at `GET /public/companies/:slug/logo` with an ETag and an hour-long public lifetime; the company payload carries `logoUrl` and `contacts`.

### KFA board members (stage 30)

The five members of the KFA board - the president, the vice president, two board members and the media officer - with their role in four languages, the president's biography and every portrait, are written by their own import script:

```sh
docker compose --env-file deploy/.env.production -f deploy/docker-compose.prod.yml exec backend node dist/scripts/import-members.js --confirm
```

What the command guarantees:

- Without `--confirm` it prints usage and exits 2 without touching the database.
- Safe to re-run: every member is found by their full name, so a second run updates the same row instead of adding a twin, and the portraits are upserted by member id.
- Every text is checked against the same rules as the panel (name and role 1-120 characters, biography up to 4000, plain text) before any row is written.
- It never deletes a member: a member removed in the panel stays removed.
- The portraits are served at `GET /public/members/:id/photo` with an ETag and an hour-long public lifetime; the member payload carries `photoUrl`.

### Real athletes (stage 31)

A real athlete the owner sent - the account, the approved profile, her results,
the career highlights and every picture - is written by her own import script:

```sh
docker compose --env-file deploy/.env.production -f deploy/docker-compose.prod.yml exec backend node dist/scripts/import-athlete.js --confirm
```

What the command guarantees:

- Without `--confirm` it prints usage and exits 2 without touching the database.
- Need the document master key and the private bucket: without `DOCUMENT_MASTER_KEY`
  and `S3_ENDPOINT` / `S3_BUCKET` it stops before writing anything, so a picture
  is never stored unencrypted or without a store.
- Safe to re-run: the athlete is found by the account name, her results and
  highlights are replaced by the fixture list, and a picture already stored is
  recognised by the digest of its sanitized bytes - it is never uploaded twice
  and a picture a reviewer removed or rejected stays that way.
- Every text is checked against the panel limits before any row is written.
- The pictures travel through the same pipeline as a user upload (size, format
  from the magic bytes, metadata stripping), are encrypted before they reach the
  bucket, and are written APPROVED with the import account as the reviewer. The
  portrait is the profile's main photo (`is_main`), the other pictures are its
  posts; both appear on `/athletes/<id>` and the portrait also on `/athletes`.
- The standings are recomputed with the same rule the API uses, so the athlete
  lands in `/ranking` at the place her points give her.

## Updates and rollback

```sh
git pull --ff-only
docker compose --env-file deploy/.env.production -f deploy/docker-compose.prod.yml build
docker compose --env-file deploy/.env.production -f deploy/docker-compose.prod.yml --profile tools run --rm migrate
docker compose --env-file deploy/.env.production -f deploy/docker-compose.prod.yml up -d
```

For rollback, check out the previously deployed commit, rebuild, run only migrations compatible with that version, and bring the stack up. Do not roll back across irreversible migrations without a tested database restore plan.

View logs with `docker compose --env-file deploy/.env.production -f deploy/docker-compose.prod.yml logs -f --tail=200 backend caddy`. Run `deploy/backup.sh` from the repository; example cron (daily at 02:15 UTC):

```cron
15 2 * * * cd /home/ubuntu/KFA/KFA-backend && BACKUP_DIR=/var/backups/kfa KEEP=14 ./deploy/backup.sh >>/var/log/kfa-backup.log 2>&1
```

The backup script covers PostgreSQL only. Documents are encrypted in the private S3-compatible bucket and require provider-side versioning/backup.

### Nightly encrypted backup with integrity check and email delivery

`deploy/backup.sh` keeps one compressed dump on the host. `scripts/run-backup.js` is the copy that leaves the host: it dumps the database in custom format with `pg_dump`, encrypts the dump with `BACKUP_ENCRYPTION_KEY` (AES-256-GCM, random IV), decrypts it again to prove that the file on disk is a real archive, and mails the encrypted file to both owner mailboxes. Working files live in the container's `/tmp` and are deleted only after at least one delivery succeeded; a failed run keeps them and sends a plain alert instead.

```cron
0 0 * * * cd /home/ubuntu/KFA/KFA-backend && docker compose --env-file deploy/.env.production -f deploy/docker-compose.prod.yml exec -T backend node dist/scripts/run-backup.js >>/var/log/kfa-backup-encrypted.log 2>&1
```

00:00 UTC, deliberately separate from the 02:15 UTC `deploy/backup.sh` job above, so the two never compete for the database.

- Three production variables are required: `BACKUP_ENCRYPTION_KEY` (base64url of exactly 32 bytes, unique from the other secrets), `BACKUP_NOTIFY_EMAIL` and `BACKUP_NOTIFY_EMAIL_EMERGENCY`. Both addresses receive the same attachment, so one failing delivery cannot lose the backup; the API refuses to boot in production when any of the three is missing.
- The exit code is `0` only when the dump was verified and at least one mail was accepted. Any failure exits `1`, logs one structured line, and emails a `backup_failed` alert without an attachment; a run that cannot encrypt or deliver writes no dump at all.
- Restore: decrypt the attachment with `BACKUP_ENCRYPTION_KEY`, then `pg_restore` the result into an empty database.
- The provider rejects oversized attachments (Resend caps a message at roughly 40 MB, and base64 adds a third), so alert on a dump that approaches that size.

## Pre-launch checklist

- [ ] Every secret is unique, generated securely, rotated from placeholders, and stored with mode 600.
- [ ] `EMAIL_FROM` domain is verified in Resend, with SPF and DKIM configured.
- [ ] Turnstile hostname is the real apex hostname.
- [ ] `TRUSTED_PROXY_COUNT=1` matches the actual single Caddy proxy.
- [ ] ClamAV is healthy and signatures have updated successfully.
- [ ] S3 bucket is private and encryption/versioning/least-privilege credentials are enabled.
- [ ] No fake/development provider remains enabled (email, captcha), and the removed phone/OTP routes answer a generic 404.
- [ ] The first OWNER is bootstrapped once with `bootstrap-owner.js --confirm`, and its TOTP second factor is enrolled.
- [ ] Backups and a restore have been tested.
- [ ] Owner/admin is informed of rate-limit and captcha behavior.

UNSURE items: Alpine is selected because Prisma 6 supports the musl runtime used by `node:24-alpine`; validate against the generated Prisma engine in CI. The frontend context defaults to the sibling `../../KFA-frontend` path; its environment contract is runtime `APP_URL`, `SESSION_SECRET`, `LOG_LEVEL`, `CAPTCHA_PROVIDER`, `TURNSTILE_SITE_KEY`, `NODE_ENV` and `TRUSTED_PROXY_COUNT` (pinned to 1 in the compose file), plus the `BACKEND_INTERNAL_URL` build argument defaulting to `http://backend:3001`. S3 provider is intentionally generic because `env.ts` defines an S3-compatible interface.
