# KFA personal-data breach notification procedure

Status: draft for the pre-launch period. This document is process only; nothing
in it is automated, and no code path reads it.

> **Not legal advice.** The authors are not lawyers. Every statement with a legal
> meaning is a _proposal_ or a _question_ and is labelled **"to be confirmed by
> qualified counsel"**. Deadlines and forms in particular must be confirmed; the
> 72-hour figure below is cited as _commonly referenced_, not asserted as our duty.

## 1. Purpose

This procedure says how the KFA team decides whether a personal-data breach must
be notified, to whom, and with what content. It covers confidentiality
(disclosure), integrity (unauthorised alteration) and availability (loss of
access) of personal data.

It does **not** repeat the general incident handling steps — containment, who is
in charge, which tools exist, severity levels — which are in
**`docs/security/INCIDENT-RESPONSE.md`**. Read that document for containment; use
_this_ document only for the notification decision and its wording. In short:

- `docs/security/INCIDENT-RESPONSE.md` → detect, contain, recover, review.
- `docs/privacy/BREACH-NOTIFICATION-PROCEDURE.md` (this file) → decide whether
  personal data is involved, assess risk, and notify if required.

## 2. What counts as a personal-data breach

A breach is any event that leads to accidental or unlawful destruction, loss,
alteration, unauthorised disclosure of, or access to, personal data. Three
families, with KFA-specific examples:

| Family          | What it means                                        | KFA examples                                                                                                                                                                                                                                                                                                                         |
| --------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Confidentiality | Personal data reached someone who should not have it | An identity-document image is read without authorisation; the `users` table is leaked; a backup email with the encrypted dump is delivered to the wrong address and its key is also exposed; a document-view link is shared outside the intended staff; a key (`DOCUMENT_MASTER_KEY`, `BACKUP_ENCRYPTION_KEY`, `TOTP_ENC_KEY`) leaks |
| Integrity       | Personal data was altered without authority          | A profile or a competition result is changed by someone who should not; an audit row is found to be inconsistent with the chain                                                                                                                                                                                                      |
| Availability    | Personal data became inaccessible                    | The database or object storage is lost, deleted or encrypted (ransomware); a restore from backup fails                                                                                                                                                                                                                               |

For KFA specifically, the highest-impact events are an **identity-document
exposure** and a **leak of the key material that protects documents or backups**
(section 3).

## 3. Decision tree

**Who decides:** the **owner** decides whether a breach is notifiable, and signs
off the notification text. Admins gather the facts; counsel advises. This is the
same "owner decides" rule as the incident-response plan.

```
Event suspected
   |
   v
Is it contained?  --no--> contain first (INCIDENT-RESPONSE.md), then continue
   |yes
   v
Does it involve personal data?  --no--> LOG ONLY (internal note, no notification)
   |yes
   v
Assess risk to people (rights and freedoms)
   |
   +-- low risk  --> LOG + record; no external notification
   +-- risk / high risk --> NOTIFY
                             * authority  (if required)
                             * affected people (if high risk)
```

**Scoping the impact with tools that already exist** (all verified in code):

- **Audit log** — the app writes who did what, and it is append-only and
  hash-chained (`prisma/migrations/20261027195944_audit_log_append_only`,
  `20261028104500_audit_log_chain_integrity`). Useful events: `document.viewed`
  and `document.view_link_issued` (who opened which identity document, and when
  the link was minted — `src/documents/view/document-view.service.ts`),
  `admin.user.block`, `admin.user.unblock`, `admin.admin.grant`,
  `admin.admin.revoke`, `admin.totp.reset`, `admin.users.list`
  (`src/admin/admin-users.service.ts`), `auth.refresh.reused`
  (`src/auth/auth.service.ts`), `authz.denied`, and `security.alert`
  (`src/security-alerts/log-alert.sink.ts`). A gap: **site lock/unlock is not
  written to `audit_log`** — it only writes the structured log line
  `emergency_site_lock_changed` (`src/auth/emergency/emergency.controller.ts`).
- **Hash chain** — `audit_log.hash = sha256(prev_hash + canonical JSON of the
row)`, so tampering with history is detectable; walking the chain shows whether
  rows were removed or altered.
- **pino access logs** — request lines carry the method, path (query string
  stripped) and a raw client IP (`remoteAddress`) plus a request id
  (`src/logging/pino.config.ts`); they help reconstruct which requests hit which
  endpoint and from where.

**What a leak of each store actually exposes** (this is what makes some events
low risk and others high):

| Store leaked                                             | What the attacker gets                                                  | Effect                                                                                |
| -------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Object storage only (documents/photos)                   | AES-256-GCM **ciphertext** plus the opaque object key                   | **No plaintext data** without the master key; per-file encryption contains the damage |
| Object storage **and** `DOCUMENT_MASTER_KEY`             | Ciphertext **and** the key that unwraps each file's DEK                 | **Full exposure of identity documents and photos** — treat as high risk               |
| `identity_document` / `profile_photos` rows only (DB)    | The wrapped DEK envelope, IV, tag, digest and object key — **no bytes** | Metadata only, but it points at the blobs — treat carefully                           |
| Backups (local `.sql.gz`, or the emailed encrypted dump) | An **encrypted** dump; readable only with `BACKUP_ENCRYPTION_KEY`       | Ciphertext only — **unless** the key leaked too                                       |
| `TOTP_ENC_KEY` leak                                      | The encrypted TOTP secrets (`totp_credentials.secret_enc`)              | Enables second-factor bypass once decrypted — high risk                               |

## 4. The clock

- **Record the awareness time.** The moment the team has reasonable grounds to
  believe a breach has occurred is recorded in the breach register (section 7) as
  the "aware at" time. The deadline below is measured from _that_ moment, not from
  when the breach began.
- **72 hours.** KVKK (Turkey) and GDPR are both **commonly cited** as requiring
  notification of the supervisory authority within **72 hours** of awareness, and
  notification of affected people without undue delay when the risk to them is
  high. **To be confirmed by qualified counsel**, including exactly which regime
  applies to us, KVKK's exact process and notification form, and the precise
  trigger and deadline for notifying individuals.
- If the 72-hour point is reached before the facts are complete, the plan is to
  notify with what is known and supplement later — **subject to counsel's
  confirmation** that this staged approach is acceptable.

## 5. Notification content checklist

Use this checklist to draft both notices. Whether every element is legally
required is **to be confirmed by qualified counsel**; it is the widely expected
minimum.

- **Nature of the breach** — what happened, in plain language.
- **Categories and approximate numbers** — the kinds of personal data and the
  approximate number of people and records affected. Combine the table in
  section 3 with the data inventory
  (`docs/privacy/DATA-INVENTORY-AND-RETENTION.md`) to name the categories.
- **Likely consequences** — what a person might experience as a result.
- **Measures taken** — what we did to contain and correct it, and what we are
  doing to prevent a repeat.
- **Contact point** — where a person can ask questions (use the placeholder in
  section 8; never a real address in this document).

**Extra care when minors or identity documents are involved.** If the affected
records are minors' data, or identity documents, or both, treat the event as high
risk by default and involve counsel before any wording goes out. Whether extra
steps (such as a different notification route for minors, or notifying guardians)
are required is **to be confirmed by qualified counsel**.

## 6. Draft templates (English, placeholders only)

> Placeholders are in angle brackets, for example `<date>`, `<count>`,
> `<contact>`. **Translation into Turkish must be done by counsel or a qualified
> translator** (or produced under their review) before any notice is sent. Do not
> put real addresses, names or emails in this document.

### 6a. Authority notification (draft)

```
Subject: Personal-data breach notification — <organisation>

Reference: <internal-breach-id>
Aware-at: <date-time, zone>

1. Nature of the breach
   <what happened; which of confidentiality / integrity / availability>

2. Categories and approximate numbers
   Categories of data: <categories>
   Approximate number of people: <count>
   Approximate number of records: <count>

3. Likely consequences
   <likely consequences for the people affected>

4. Measures taken
   <containment and corrective measures, and prevention steps>

5. Contact point
   <contact placeholder>

This notification is based on information available at <date-time> and may be
supplemented as the investigation continues.
```

### 6b. Affected-person notice (draft)

```
Subject: Important information about an incident involving your data

Dear <name-or-generic-salutation>,

What happened: <plain-language description>
When we became aware: <date>
What data was involved: <categories>
What this might mean for you: <likely consequences>
What we have done: <measures>
What you can do: <recommended steps>
Questions: <contact placeholder>

We are sorry this happened. You can reach us at <contact placeholder>.
```

### 6c. Internal timeline entry (draft)

```
[<date-time>] <event: detected / contained / impact scoped / authority notified /
              users notified / closed>
  Who: <role>
  What: <what was done>
  Evidence: <audit_log query, request id, log range — no secret values here>
```

## 7. Breach register

One row per event. Left blank on purpose: this is a template.

| ID  | Discovered at | Aware at | Description | Data / people affected | Risk level | Authority notified (Y/N, time) | Users notified | Measures | Closed at |
| --- | ------------- | -------- | ----------- | ---------------------- | ---------- | ------------------------------ | -------------- | -------- | --------- |
|     |               |          |             |                        |            |                                |                |          |           |

## 8. Roles and contacts

| Role                     | Who                 | Contact                   |
| ------------------------ | ------------------- | ------------------------- |
| Decision maker (owner)   | Owner               | `<owner-email>`           |
| Emergency owner contact  | Owner               | `<owner-emergency-email>` |
| Admins (triage, contain) | Ad-hoc              | internal channel          |
| Legal counsel            | `<legal-counsel>`   | `<counsel-contact>`       |
| External helper          | `<external-helper>` | `<helper-contact>`        |

- `security@<domain>` and a `/.well-known/security.txt` are **pending** (the
  domain has not been bought yet); until then the owner mailboxes above are used,
  as in `docs/security/INCIDENT-RESPONSE.md`. The values behind
  `BACKUP_NOTIFY_EMAIL` and `BACKUP_NOTIFY_EMAIL_EMERGENCY` are never written into
  this document.
- **Drill and review:** run a breach decision drill **every 6 months**, together
  with the security incident drill, and review this procedure after any real
  event.

## 9. Known gaps that affect this procedure (from the code)

These are recorded gaps, not tasks done here:

- **Site lock/unlock is not written to `audit_log`** — it only logs the
  structured line `emergency_site_lock_changed`
  (`src/auth/emergency/emergency.controller.ts`), so a lock/unlock is not part of
  the tamper-evident trail.
- **No external alert sink** — the only sink is a log line plus an
  `audit_log` row (`src/security-alerts/log-alert.sink.ts`); whatever tone we
  choose, nothing pages a human outside the application today.
- **No object-storage backup** — `deploy/backup.sh` backs up PostgreSQL only, so
  the identity documents and photos have no backup; an availability breach there
  is unrecoverable from backup.
- **No stored consent records** — there is no table or field recording consent
  (see `docs/privacy/DATA-INVENTORY-AND-RETENTION.md`, section 7), so we cannot
  reconstruct from the system who had agreed to what.
