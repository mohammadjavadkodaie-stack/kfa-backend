# KFA privacy notice - DRAFT v0.1

**DRAFT - NOT LEGAL ADVICE.** This text was written by the KFA engineering team,
not by a lawyer. It is a _draft master text_ prepared for review by qualified
counsel. Every statement that carries a legal meaning is a proposal or a
question, and every such statement is labelled **"to be confirmed by qualified
counsel"**. Do not publish, rely on or translate this text before that review is
complete.

| Item           | Value                                                                                                                                                                                           |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Document       | KFA privacy notice (draft)                                                                                                                                                                      |
| Draft version  | 0.1 - `<POLICY_VERSION>` (placeholder)                                                                                                                                                          |
| Effective date | `<EFFECTIVE_DATE>` (not set)                                                                                                                                                                    |
| Last updated   | `<LAST_UPDATED>` (not set)                                                                                                                                                                      |
| Controller     | `<KFA legal entity name>`, `<registered address>`, `<registration country>`                                                                                                                     |
| Contact        | `<contact email>`                                                                                                                                                                               |
| Languages      | English (this master text); Turkish (to be produced and finalised by counsel); Persian and Arabic (translation only after counsel approval). Site languages: Turkish, English, Persian, Arabic. |
| Status         | Pre-launch draft; the service is not publicly launched.                                                                                                                                         |

## How to read this draft

- The English text below is the **master text**. Counsel should produce or
  approve a Turkish version first, because the service and most of its users are
  in Turkey, and that version - not this one - should be the binding one.
  Whether a Turkish version is legally mandatory, and in what format, is **to be
  confirmed by qualified counsel** (see `LAWYER-BRIEF.md`, question H).
- This draft describes **only what the code in this repository does today**.
  Anything not implemented is marked `[TO BE ENABLED BEFORE LAUNCH]` or is
  handled manually "by request via `<contact email>`".
- Facts about the data we hold come from
  [`DATA-INVENTORY-AND-RETENTION.md`](./DATA-INVENTORY-AND-RETENTION.md) and
  [`../security/`](../security/). Both are drafts for the same pre-launch period.
- Where a fact could not be verified in the code or in those documents it is
  marked **UNVERIFIED**.

## 1. Who we are

The controller of your personal data is `<KFA legal entity name>`, a company
registered in `<registration country>`, registered address
`<registered address>` ("KFA", "we", "us"). Its exact legal form, registration
number and the country in which it is actually established are **to be confirmed
by qualified counsel** and must be filled in before publication. Which parties
in our setup are controllers and which are processors is also **to be confirmed
by qualified counsel**.

You can reach us about anything in this notice at `<contact email>`. Whether we
must additionally name a data-protection contact, a representative or a
data-controllers-registry entry (for example under the Turkish data-protection
law, KVKK) is **to be confirmed by qualified counsel**.

## 2. What data we collect

We collect the categories below. The field lists come from
`DATA-INVENTORY-AND-RETENTION.md`, section 2. Which of these categories are
"special categories" of personal data or their local equivalent - in particular
identity documents, and any data of minors - is **to be confirmed by qualified
counsel**.

| #    | Category                    | What it contains                                                                                                                                                                                                                                                                                                   | Where it lives                                                                                                                  | Visible without signing in?                             |
| ---- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| 2.1  | Account data                | `email`, `phone` (optional), `username`, `role`, `status`, verifier flags, password (stored only as a scrypt hash, never in clear)                                                                                                                                                                                 | Postgres, plain text except the password hash                                                                                   | No                                                      |
| 2.2  | Athlete profile             | `legal_first_name`, `legal_last_name`, `date_of_birth`, `gender`, `nationality`, `country_of_residence`, `city`, `club_name`, `weight_kg`, `height_cm`                                                                                                                                                             | Postgres, plain text                                                                                                            | No - no public route returns these fields (section 2.9) |
| 2.3  | Identity documents          | One image per upload: `kind` (`NATIONAL_ID` / `MEDAL` / `CERTIFICATE`), jpeg or png, size, sha256, opaque object key, encrypted key envelope, status                                                                                                                                                               | Image encrypted in object storage (AES-256-GCM, per-file key); only the wrapped envelope, IV, tag and an opaque key in Postgres | No - staff review only                                  |
| 2.4  | Photos                      | Encrypted image, `caption`, content type, size, digests, status                                                                                                                                                                                                                                                    | Same envelope encryption as 2.3                                                                                                 | Partly - see 2.9                                        |
| 2.5  | Social activity             | Follows, likes, photo abuse reports (`reason`, `note` up to 200 characters)                                                                                                                                                                                                                                        | Postgres, plain text                                                                                                            | Only a like count; never who liked or who reported      |
| 2.6  | Company data                | Public card: `display_name`, `country`, `kind`, `description`, `website_url`. Staff-only: `legal_name`, trade registry number, MERSIS, tax number/office, chamber, NACE, address, contact email, created/updated-by                                                                                                | Postgres, plain text                                                                                                            | Only the six card fields                                |
| 2.7  | Payments and subscription   | Payment amount, currency, network and the provider's order/payment id; subscription status                                                                                                                                                                                                                         | Held mainly by PayPal / NOWPayments; our own subscription state in Postgres                                                     | No                                                      |
| 2.8  | Security and technical data | Request id, client IP (kept in the audit log only as an HMAC-SHA256 `ip_hash`), a short device label, session rows (refresh token stored only as SHA-256), rate-limit counters (HMAC-hashed identifiers, in Redis), the `cf-ipcountry` country header when enabled, sign-in country used for a "new country" alert | Postgres and Redis                                                                                                              | No                                                      |
| 2.9  | Notifications               | In-app notifications; sign-in codes and notices sent by email through Resend                                                                                                                                                                                                                                       | Postgres, plus the email provider while sending                                                                                 | No                                                      |
| 2.10 | Public display              | The public surfaces listed in section 2.11 below                                                                                                                                                                                                                                                                   | Postgres / object storage, served by the API                                                                                    | Yes                                                     |

### 2.11 What is visible without signing in (verified in code)

Default-deny is the rule: only routes explicitly marked `@Public()` are reachable
without a session. The complete unauthenticated read surface today is:

- `GET /health` - liveness only, no personal data.
- `GET /public/ranking` and `GET /public/ranking/:athleteProfileId` - approved
  athletes only. Each entry contains **only** `athleteProfileId`, `totalPoints`
  and `rank` (`src/ranking/public-ranking.service.ts`, `PublicRankingItem`): no
  name, no date of birth, no city, no email, no account id
  (`src/ranking/public-ranking.controller.ts`).
- `GET /public/companies` and `GET /public/companies/:slug` - only `slug`,
  `displayName`, `country`, `kind`, `description`, `websiteUrl`
  (`src/company/public-company.service.ts`, `PublicCompanyItem`). Company legal
  identity, tax numbers and contact email are never returned by these routes.
- `GET /public/photos/:photoId` - the bytes of **one approved** profile photo;
  it stops being served the moment the photo is no longer APPROVED
  (`src/athlete/photos/public-profile-photos.controller.ts`,
  `src/athlete/photos/profile-photo-view.service.ts`).
- `GET /public/athlete-profiles/:athleteProfileId/photos` - metadata of that
  profile's approved photos: `id`, `caption`, `contentType`, `sizeBytes`,
  `createdAt` (`ApprovedPhotoView`).
- `GET /public/photos/:photoId/likes/count` - an engagement number only.
- Two one-time view-link routes (`GET /documents/view/:token` and the profile
  photo view link): the signed, single-use token is the credential; they are
  `@Public()` only because a browser cannot attach an authorization header to an
  image request.
- The authentication endpoints (`POST /auth/*`: signup, signin, email-code
  start/verify, password-reset start/complete, refresh, logout) are reachable
  without an existing session by necessity.

Everything else in this repository requires a session. In particular there is
**no public athlete-profile endpoint**: no route returns an athlete's name, date
of birth, nationality, city, club or account identifier to an anonymous caller
(verified: the only controllers under a public path are the three above plus the
view-link routes). If a public profile page is added later, the lawful basis for
it - and, for minors, any extra condition - is **to be confirmed by qualified
counsel** (see `LAWYER-BRIEF.md`, question I).

An approved photo shows a person's image and its caption, and the public listing
ties a photo to a profile id. Whether that combination is "public display of
personal data", and whether minors' photos need extra protection, is **to be
confirmed by qualified counsel**.

## 3. Why we use your data, and on what basis

The purposes below are what the software actually does. The "proposed basis"
column is our suggestion **for counsel to confirm or replace**; we are not
lawyers and we do not assert that any of these bases is correct.

| #    | Purpose                                                                                                                          | Data used                                                | Proposed basis (for counsel)                                                                                                                                                                                                                               |
| ---- | -------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3.1  | Create and operate your account, sign you in, keep you signed in, reset your password                                            | Account data, session data, device label                 | Performance of a contract / steps prior to it                                                                                                                                                                                                              |
| 3.2  | Build and display the athlete profile you asked for                                                                              | Athlete profile data                                     | Contract; and, for anything shown publicly, the basis for that display (see 3.10)                                                                                                                                                                          |
| 3.3  | Verify your identity and achievements by staff review                                                                            | Identity documents, profile data                         | **Explicit consent**, taken separately from this notice, in the text in Annex A (`CONSENT_IDENTITY_DOCS`). Whether explicit consent is the right basis for an identity document, or a different basis applies, is **to be confirmed by qualified counsel** |
| 3.4  | Review, approve or reject your photos; show approved photos publicly                                                             | Photos, caption                                          | Contract plus explicit consent for public display; the right basis is **to be confirmed by qualified counsel**                                                                                                                                             |
| 3.5  | Compute and publish the ranking                                                                                                  | Profile id, points, rank                                 | Contract; public display basis **to be confirmed by qualified counsel**                                                                                                                                                                                    |
| 3.6  | Follows, likes, abuse reporting and moderation                                                                                   | Social activity, reports                                 | Contract (your action) and legitimate interest in a safe platform, as applicable; **to be confirmed by qualified counsel**                                                                                                                                 |
| 3.7  | Company cards, including staff-only legal identity data                                                                          | Company data                                             | Contract with the company; which fields are necessary is **to be confirmed by qualified counsel**                                                                                                                                                          |
| 3.8  | Take, record and reconcile subscription payments                                                                                 | Payment and subscription data                            | Contract; any tax/accounting retention duty **to be confirmed by qualified counsel** (see section 6 and question F in the brief)                                                                                                                           |
| 3.9  | Keep the service secure: rate limiting, fraud and abuse prevention, "new country" sign-in alerts, audit trail, incident handling | Security and technical data                              | Legitimate interest in securing the service, or a legal duty; **to be confirmed by qualified counsel**                                                                                                                                                     |
| 3.10 | Notify you (in-app and by email), including sign-in codes and account notices                                                    | Notification data                                        | Contract                                                                                                                                                                                                                                                   |
| 3.11 | Back up the database so data can be restored                                                                                     | Everything in the database, encrypted in the backup file | Legitimate interest in resilience; **to be confirmed by qualified counsel**                                                                                                                                                                                |

Where a basis above is "legitimate interest", counsel must decide whether that
basis is available in the relevant market, what the balancing test says, and
whether an objection mechanism is required.

## 4. Who receives your data

The API sends data to the providers below. Contract details (processor
agreements, sub-processors, retention at the provider) and whether each party is
a processor or an independent controller are **to be confirmed by qualified
counsel**. The table matches `DATA-INVENTORY-AND-RETENTION.md`, section 8.

| Recipient                               | What it receives                                                                                                   | Why                                     |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------- |
| Resend (email service)                  | Recipient email address, message content; for the nightly backup, the **encrypted** database dump as an attachment | Sign-in codes, notices, backup delivery |
| Cloudflare Turnstile                    | The captcha token and the user's IP, checked server-side                                                           | Bot protection on public forms          |
| Cloudflare (country header)             | The `cf-ipcountry` value, read only when `TRUST_CF_COUNTRY_HEADER` is on (`src/common/client-country.ts`)          | "New country" sign-in alert             |
| PayPal                                  | Payment amount, currency, provider order/payment id                                                                | Card and wallet payments                |
| NOWPayments                             | Payment amount, currency, network, provider order/payment id                                                       | Crypto (USDT) payments                  |
| Object-storage provider (S3-compatible) | AES-256-GCM **ciphertext** and an opaque object key - no plaintext, no file name, no URL                           | Identity documents and photos           |
| Hosting provider(s)                     | The database, Redis and object storage themselves                                                                  | Hosting                                 |
| KFA staff (admins, owner)               | Whatever the review screens show, including documents and photos                                                   | Verification, moderation, support       |

We do **not** sell personal data. The backend code configures no advertising or
analytics provider: the only integrations present are the ones in the table
above (source: `DATA-INVENTORY-AND-RETENTION.md`, section 8). Whether the
separate frontend application loads any third-party script is **UNVERIFIED** -
the frontend is not part of this repository.

## 5. Where your data goes (international transfers)

Facts only; no assurance is given.

- **Hosting and domain registration are in Iran** (owner statement). The
  database, Redis, object storage and the encrypted backups live on that
  hosting.
- **The domain is a `.com`** registered in Iran.
- **Competitions and most users are in Turkey.**
- Several providers in section 4 are outside both Turkey and Iran (email,
  captcha, payments, country header).
- The repository does **not** record the physical region of the database,
  Redis, object storage or the backup mailboxes. **UNVERIFIED** - the owner must
  confirm and record it.

> **Section 5 is for counsel - KVKK Article 9 / GDPR Chapter V analysis
> pending.** Whether any transfer above is lawful, which mechanism it needs, and
> whether safeguards, notifications, records or prior consultations are required
> under Turkish law and (if EU users appear) GDPR Chapter V, is **to be confirmed
> by qualified counsel**. No assurance is given, and this section must not be
> published in its current form.

## 6. How long we keep your data

Today the code has **no deletion path and no scheduled purge**: nothing expires
on its own. The concrete per-table picture is in
`DATA-INVENTORY-AND-RETENTION.md` (sections 2 to 4). Summary:

| Data                                    | What the code does today                                                                                                          | Proposed (decision needed)                                                                                                               |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Account and profile rows                | Kept indefinitely; no deletion route                                                                                              | Keep while the account is active; delete on an accepted erasure request - period and exceptions `<TBD by counsel>`                       |
| Identity documents                      | Kept indefinitely. `DELETE /athlete/documents/:id` is a **soft** delete (`status = DELETED`); the encrypted file stays in storage | Delete the stored file on an accepted erasure request, and after a defined period following rejection or inactivity - `<TBD by counsel>` |
| Photos                                  | No delete path; a photo is taken down by status only, the file stays                                                              | Age limit for minors' photos and for withdrawn photos - `<TBD by counsel>`                                                               |
| Photo abuse reports                     | Never deleted                                                                                                                     | Keep as evidence of the complaint for a bounded period - `<TBD by counsel>`                                                              |
| Sessions, refresh tokens, notifications | Rows accumulate; no expiry-based purge                                                                                            | Purge job - `<TBD by counsel>`                                                                                                           |
| Audit log                               | Append-only; the application cannot update or delete rows                                                                         | Which entries may be pseudonymised, and when - `<TBD by counsel>`                                                                        |
| Backups                                 | Nightly encrypted dump delivered by email; older copies are removed by the backup flow's own retention                            | Backup retention, and how an erasure request interacts with existing backups - `<TBD by counsel>`                                        |

Because nothing is automated, shortening any period above means manual work until
a purge job exists. Account deletion, data export and consent records are **not
implemented** - `[TO BE ENABLED BEFORE LAUNCH]`.

## 7. How we protect your data (only what is in place)

Only the measures below are claimed; anything not listed is not claimed. Each
row says where it was verified.

| Measure                       | What it does                                                                                                                                                                          | Where verified                                                                                                      |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Password hashing              | Passwords are stored only as scrypt hashes with a per-password random salt; the plaintext is never stored                                                                             | `src/auth/password/password.service.ts` (code)                                                                      |
| Session tokens                | The refresh token is a 256-bit random value; the database stores only its SHA-256; replaying one token logs the whole user out                                                        | `src/auth/token/refresh-token.ts`, `src/auth/auth.service.ts` (code)                                                |
| Session cookie                | One cookie, `__Host-kfa_rt`: HttpOnly, Secure, SameSite=Strict, Path=/, no Domain attribute; lifetime is the shorter of the refresh TTL and the rest of the session                   | `src/auth/token/refresh-token.ts` (code)                                                                            |
| Identity documents and photos | AES-256-GCM under a per-file key that is wrapped by a master key; Postgres holds only the wrapped key envelope, IV, tag and an opaque object key - no file name, no URL, no plaintext | `DATA-INVENTORY-AND-RETENTION.md` section 2 (documented; the encryption code itself was not re-read for this draft) |
| Viewing documents and photos  | Signed, single-use links; the stored status is re-checked on every request; every refusal is the same generic 404                                                                     | `src/athlete/photos/profile-photo-view.service.ts`, `src/athlete/photos/public-profile-photos.controller.ts` (code) |
| Staff access control          | Default-deny authorization; staff routes need a role plus a fresh second factor; only the owner may grant or revoke admin                                                             | `docs/security/INCIDENT-RESPONSE.md`, `DATA-INVENTORY-AND-RETENTION.md` (documented)                                |
| Audit trail                   | `audit_log` is append-only (database triggers reject UPDATE/DELETE/TRUNCATE); the client IP is stored only as an HMAC-SHA256 hash; sensitive metadata keys are redacted               | `src/audit/audit.service.ts` (code)                                                                                 |
| Rate limiting                 | Redis-backed and fails closed (a Redis failure refuses requests with a generic 503); identifiers are HMAC-hashed                                                                      | `docs/DEPLOY.md`, `README.md` (documented)                                                                          |
| Request hardening             | Helmet defaults, explicit CORS allowlist with credentials, global body limits, stricter per-route upload limits, request-id propagation, `X-Powered-By` disabled, trusted-proxy count | `src/app.setup.ts` (code)                                                                                           |
| Input validation              | Global whitelist validation that rejects unknown properties, plus per-route parsing of ids and query keys                                                                             | `src/app.setup.ts` (code)                                                                                           |
| Bot protection                | Cloudflare Turnstile checked server-side on public forms                                                                                                                              | `DATA-INVENTORY-AND-RETENTION.md` section 8 (documented)                                                            |
| Backups                       | A nightly **encrypted** PostgreSQL dump emailed to the owner mailboxes                                                                                                                | `docs/security/KEY-ROTATION.md` (documented)                                                                        |
| Database privileges           | The API runs as a least-privilege role without DDL rights; migrations run as a separate role                                                                                          | `db/roles.sql` (documented)                                                                                         |
| Transport                     | A TLS-terminating reverse proxy in front of the API; production Redis must be `rediss://` (TLS)                                                                                       | `deploy/Caddyfile` (partially read), `src/config/env.ts` (code)                                                     |

**Limits we state openly:** no purge job exists, so retention is not enforced;
object storage is not covered by the backup job; third-party providers process
data under their own terms, which counsel has not yet reviewed with us. The
physical location of the servers is not recorded (section 5) - **UNVERIFIED**.

## 8. Your rights and how to exercise them

Subject to counsel's confirmation of the exact list and its limits, you have: to
be informed; to access your data; to have it corrected; to have it erased; to
have processing restricted; to object to processing; to withdraw consent; and to
complain to the competent authority. Which of these apply, under which law, and
with which exceptions (for example records we must keep by law) is **to be
confirmed by qualified counsel**.

| Right                      | What the code can do today                                                                                                             | What we will do in the meantime                                                                                                                                                                                                                 |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Access / copy of your data | **Not implemented** - there is no export route                                                                                         | `[TO BE ENABLED BEFORE LAUNCH]`. Until then, by request via `<contact email>`: staff assemble the data by hand                                                                                                                                  |
| Correction                 | Partial: athlete profile fields can be edited in the app; other account data has no self-service path                                  | By request via `<contact email>`                                                                                                                                                                                                                |
| Erasure                    | **Not implemented** - there is no account-deletion route, and a user with documents cannot even be deleted at the database level today | `[TO BE ENABLED BEFORE LAUNCH]`. Until then, by request via `<contact email>`; handling is manual and may be incomplete by design, so counsel must be involved                                                                                  |
| Restriction of processing  | **Not implemented** (blocking an account is not the same thing)                                                                        | By request via `<contact email>`; counsel must say whether a mechanism is required                                                                                                                                                              |
| Objection                  | **Not implemented**                                                                                                                    | By request via `<contact email>`                                                                                                                                                                                                                |
| Withdrawal of consent      | **Not implemented** - no consent is recorded anywhere, so there is nothing to flag as withdrawn                                        | `[TO BE ENABLED BEFORE LAUNCH]`. Until then, by request via `<contact email>`; withdrawing means we stop the consent-based processing (for example we stop using the identity document for verification and may have to close the verification) |
| Complaint to the authority | N/A - you may always complain to the competent supervisory authority                                                                   | We will cooperate; which authority is competent is **to be confirmed by qualified counsel**                                                                                                                                                     |

We may need to verify your identity before acting on a request, and requests
from a minor or a guardian may need extra care - what is exactly required is
**to be confirmed by qualified counsel**.

## 9. Children and minors

- **Users under 18 exist.** The code computes "minor" from the date of birth at
  read time (18 is the adult age in `src/athlete/profile/athlete-age.ts`), stores
  no minor flag, and a missing or unreadable birth date is treated as a minor
  there.
- **Age sanity window: 5 to 100 years** (`MIN_AGE_YEARS = 5`,
  `MAX_AGE_YEARS = 100`; enforced in `src/athlete/dto/athlete-profile.dto.ts`).
  So a profile for a five-year-old is accepted today.
- **No guardian consent flow exists and none is planned** (recorded owner
  decision). Nothing in the code asks a guardian to agree before a minor's
  profile, photos or identity documents are accepted, and no guardian consent is
  recorded.
- **OPEN - counsel must confirm** whether this is acceptable; whether guardian
  consent is required (and from what age, in what form, how it is evidenced,
  verified and withdrawn); whether minors' photos or documents need extra limits;
  and what must happen to accounts that already exist without such consent.
  Until counsel answers, we do not claim that our handling of minors' data is
  lawful.
- Where we rely on consent for a minor, that consent would have to come from the
  guardian; because the flow does not exist, `[TO BE ENABLED BEFORE LAUNCH]`
  applies to any such requirement.

## 10. Cookies and similar storage

Verified in the backend code: the API sets exactly **one** cookie:

| Cookie          | Purpose                                                                                                | Attributes                                                                                           | Lifetime                                                                                                                                                                                              |
| --------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `__Host-kfa_rt` | Keeps you signed in (opaque refresh token, single use per refresh; the server stores only its SHA-256) | HttpOnly, Secure, SameSite=Strict, Path=/, no Domain attribute; value is a 43-character random token | The shorter of the refresh-token lifetime and the remaining absolute session lifetime (`REFRESH_TTL_DAYS`, `SESSION_ABSOLUTE_DAYS`); cleared on logout, on logout-all, and when a refresh is rejected |

The backend sets **no** analytics, advertising, preference or consent cookie, and
there is no cookie banner in this repository (`Set-Cookie` appears in the code
only for this one cookie; the reverse-proxy configuration strips the incoming
`Cookie` header where required). Whether the separate **frontend** application or
any CDN adds cookies or local storage is **UNVERIFIED** - the frontend is not in
this repository. If cookies beyond the strictly necessary one are added, a
consent mechanism may be required; that is **to be confirmed by qualified
counsel** (question J in the brief).

## 11. Changes to this notice

We will version this notice. Each published version carries a version number and
a "last updated" date; placeholder for this draft: `<POLICY_VERSION>`,
`<LAST_UPDATED>`. Where a change materially affects you, we intend to tell you in
the app or by email before it takes effect - which changes require notice, and
whether a new consent is needed, is **to be confirmed by qualified counsel**.
Retention of consent versions is not implemented today (`[TO BE ENABLED BEFORE
LAUNCH]`); until then, the version a user accepted is not recorded anywhere.

## 12. Contact

Questions, requests and complaints: `<contact email>`. Do not use any other
address, and never send identity documents by email - we do not accept them that
way.

---

## Annex A - Consent texts (drafts for counsel)

Each text below is meant to be shown **separately**, at the moment it is needed,
with its own record. They are drafts: the wording, the number of texts, and
whether any of them is legally required at all are **to be confirmed by
qualified counsel**. Consent must be specific, unambiguous, freely given and not
bundled with other acceptances; if counsel does not require one of these texts,
it should be dropped rather than published.

**Honest note about withdrawal everywhere below:** withdrawal is **not
implemented** in the code today - no consent is recorded, and there is no
withdrawal button. `[TO BE ENABLED BEFORE LAUNCH]`. Until then, withdrawal is
handled manually, by request via `<contact email>`, and may require the team to
stop verification or remove content by hand.

### A.1 `CONSENT_IDENTITY_DOCS` - identity and achievement documents

**Text (draft, English):**

> I agree that KFA may process the identity or achievement document I am
> uploading (an image of my national identity document, or of a medal or
> certificate) together with my athlete profile data, for the single purpose of
> verifying my identity or my achievements. I understand that:
>
> - staff of KFA will look at this image to review my application;
> - the image is transmitted to and stored on KFA's servers, which are located
>   outside my country (`<TBD by counsel>` in the published version);
> - the image is stored encrypted, and staff open it through single-use links;
> - I can withdraw this consent at any time by writing to `<contact email>`;
>   after that, KFA stops using the document for verification and may have to
>   close my verification or remove it;
> - this consent is separate from any other agreement I have accepted.
>
> Required statement for the published version: **to be confirmed by qualified
> counsel** (including whether explicit consent is the right basis, what must be
> said about cross-border transfer, and whether a different formulation is
> required in Turkish).

**On withdrawal (today):** the withdrawal button does not exist
(`[TO BE ENABLED BEFORE LAUNCH]`). The request arrives by email, and staff must
handle it by hand: they stop the verification and arrange removal of the
encrypted file. Because the code has no delete path and no purge job, removal is
manual and must be tracked outside the system.

### A.2 `CONSENT_PRIVACY_NOTICE_ACK` - acknowledgement of this notice

**Text (draft, English):**

> I confirm that I have been shown the KFA privacy notice (version
> `<POLICY_VERSION>`, in `<LANGUAGE>`) and that I was told what data KFA
> processes and why, before I created my account.
>
> This acknowledgement is not consent to any optional processing, and it does not
> affect the rights described in the notice, which I can exercise at any time.

**Note for counsel:** whether an acknowledgement is legally useful at all, or
whether it wrongly suggests that agreeing to the notice is a condition, is **to
be confirmed by qualified counsel**. If counsel says it is not needed, we will
remove it rather than publish it.

**On withdrawal (today):** an acknowledgement is a record that the notice was
shown; withdrawing it has no effect on our processing. If you believe the notice
was not properly shown, or you want your account removed, use `<contact email>` -
and note that account deletion itself is **not implemented** today
(`[TO BE ENABLED BEFORE LAUNCH]`).

### A.3 `CONSENT_CROSS_BORDER` - transfer outside your country (only if counsel requires it)

**Status: do not publish unless counsel requires it.** Which legal mechanism
applies to each transfer (KVKK Article 9 and, for EU users, GDPR Chapter V), and
whether a separate consent is needed or would be inappropriate, is **to be
confirmed by qualified counsel**. If counsel decides that a transfer must rely on
explicit consent, the draft text is:

> I agree that my personal data may be transferred to and processed on KFA's
> servers, which are located outside my country (`<TBD by counsel>`: state the
> destination and the recipients in the published version), and may be disclosed
> to the service providers needed to run the platform
> (`<TBD by counsel>`: name them, or point to the section of the notice that
> names them). I understand that the destination country may not offer the same
> level of protection as my country, that other countries' authorities may be
> able to access the data, and that I can withdraw this consent at any time by
> writing to `<contact email>`, after which KFA will stop the processing that
> depends on it - which may mean I can no longer use the service.
>
> This consent is separate from the privacy notice and from the consent to
> process my identity document.

**On withdrawal (today):** withdrawal is not implemented in the code
(`[TO BE ENABLED BEFORE LAUNCH]`); it is handled manually via `<contact email>`,
and because the service cannot run without the transfer, withdrawal in practice
means the account can no longer be used.

### A.4 Proposed consent record shape (design suggestion, NOT implemented)

Nothing stores consent today: no table, no column, no flag records that a user
saw a notice, accepted one, or withdrew. The shape below is a **design
suggestion for future code, not implemented** - counsel's input is needed before
it is built (what must be recorded, for how long, and how withdrawal is
expressed).

| Field            | Type (suggestion)   | Meaning                                                                                                                          |
| ---------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `id`             | UUID                | Primary key of the recorded event                                                                                                |
| `user_id`        | UUID                | The account the consent belongs to                                                                                               |
| `consent_type`   | enum                | Which text: `IDENTITY_DOCS`, `PRIVACY_NOTICE_ACK`, `CROSS_BORDER`, (later: `GUARDIAN`, ...)                                      |
| `policy_version` | text                | The notice/consent version shown (`<POLICY_VERSION>` style)                                                                      |
| `language`       | text                | Language of the text actually shown (e.g. `tr`, `en`, `fa`, `ar`)                                                                |
| `granted_at`     | timestamp           | When it was given (server time)                                                                                                  |
| `withdrawn_at`   | timestamp, nullable | When it was withdrawn; null while active                                                                                         |
| `evidence`       | json, suggested     | Optional technical context (for example the app version or the route that showed the text) - contents to be decided with counsel |

Notes: one row per event (append-only) is easier to audit than a mutable flag;
`withdrawn_at` must never be cleared; and a guardian's consent for a minor would
need at least one more field (who the guardian is, and how the relationship was
verified) - **to be confirmed by qualified counsel**.

---

_End of draft v0.1. Every legal statement in this document is to be confirmed by
qualified counsel before publication._
