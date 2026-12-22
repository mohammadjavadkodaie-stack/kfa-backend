# KFA lawyer brief - DRAFT v0.1

**Not legal advice.** This brief was written by the KFA engineering team to help
a qualified lawyer understand the service, what the software already does, what
it does not do yet, and what we need answered. Every legal statement in it is a
question or a proposal and is **to be confirmed by qualified counsel**.

Companion documents in the same folder:
[`DATA-INVENTORY-AND-RETENTION.md`](./DATA-INVENTORY-AND-RETENTION.md),
[`BREACH-NOTIFICATION-PROCEDURE.md`](./BREACH-NOTIFICATION-PROCEDURE.md),
[`PRIVACY-POLICY-DRAFT.md`](./PRIVACY-POLICY-DRAFT.md) (the master text we propose
to publish). Security drafts live in [`../security/`](../security/).

## 1. What the service is, in plain language

KFA is an online platform for combat-sports (martial arts) athletes, organizers
and companies. In one page:

- An athlete creates an account with an email address and goes through an
  email-code sign-in; they may also have a password and, for staff, a second
  factor. The account holds a public-facing profile: legal first and last name,
  date of birth, gender, nationality, country of residence, city, club, weight
  and height.
- To be verified and to enter the ranking, the athlete uploads **identity
  documents** - an image of a national identity document, or of a medal or a
  certificate - which staff review by hand. The images are encrypted before they
  reach storage and only staff with a second factor can open them, through
  single-use links.
- Verified athletes appear in a **public ranking**. Anonymous visitors see only a
  profile id and two numbers (total points, rank) - not the athlete's name.
- Athletes may post **profile photos**; each photo is reviewed by staff and only
  an approved photo is publicly reachable, by id.
- **Companies** (organizers, sponsors, partners) exist as cards: a public card
  with display name, country, kind, description and website, plus staff-only
  legal identity data (legal name, trade registry, MERSIS, tax numbers/office,
  chamber, NACE, address, contact email).
- Subscriptions are paid through **PayPal** (cards/wallet) or **NOWPayments**
  (USDT/crypto).
- **Staff** (admins and the owner) review documents, photos, company data and
  athlete profiles; every accountable action is written to an append-only,
  hash-chained audit log, and admin actions need a fresh second factor.
- Public forms are protected by **Cloudflare Turnstile**; email (sign-in codes,
  notices, nightly encrypted database backup delivery) is sent through
  **Resend**. A nightly job emails an **encrypted** PostgreSQL dump; neither the
  frontend nor the object storage is backed up.

Launch status: **not yet public**. No lawyer has reviewed any of this yet, and
the site languages are Turkish, English, Persian and Arabic (English text is the
current master; there is no Turkish text yet).

## 2. Key facts for counsel

| Fact                             | Value                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Controller                       | KFA - legal entity name, address and registration country to be supplied by the owner (`<KFA legal entity name>`, `<registered address>`, `<registration country>`). Not decided/documented yet.                                                                                                                                                                               |
| Where the servers are            | Hosting was bought in **Iran**; the database, Redis, object storage and backups are hosted there (owner statement). The repository documents do **not** state a physical region - see the UNVERIFIED note in section 3.                                                                                                                                                        |
| Domain                           | A `.com` domain, registered in **Iran** (owner statement; the domain is not in this repository).                                                                                                                                                                                                                                                                               |
| Where competitions and users are | Competitions and most users are in **Turkey**.                                                                                                                                                                                                                                                                                                                                 |
| Minors                           | Users under 18 exist. The code computes "minor" at read time (`ADULT_AGE_YEARS = 18` in `src/athlete/profile/athlete-age.ts`) and accepts profile birth dates from **age 5** (`MIN_AGE_YEARS = 5` in `src/athlete/profile/athlete-age.ts`, enforced in `src/athlete/dto/athlete-profile.dto.ts`). No guardian-consent flow exists or is planned (owner decision, section 4.D). |
| Languages                        | Turkish, English, Persian, Arabic on the site; only English text exists today.                                                                                                                                                                                                                                                                                                 |
| Lawyer                           | None yet - this brief is the first approach.                                                                                                                                                                                                                                                                                                                                   |
| Launch                           | Not public yet; the platform is pre-launch.                                                                                                                                                                                                                                                                                                                                    |
| Payments                         | PayPal (card/wallet) and NOWPayments (USDT/crypto); no card data is handled by our code - the provider holds it.                                                                                                                                                                                                                                                               |
| Identity documents               | Images, staff-reviewed by hand, encrypted at rest, opened through single-use links.                                                                                                                                                                                                                                                                                            |

Nothing in this table is a legal assessment. Which of these facts matter
legally, in which country, and what they require from us, is **to be confirmed
by qualified counsel**.

## 3. What exists technically, and what does not

Short version of `DATA-INVENTORY-AND-RETENTION.md`. "Exists" means the code in
this repository does it today; "does not exist" is the gap list counsel should
advise on.

### 3.1 Exists today

| Area                                                                                                                            | Status                                                                |
| ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Accounts, sessions, email codes, password reset, staff second factor                                                            | Implemented                                                           |
| Athlete profile with name, date of birth, gender, nationality, residence, city, club, weight, height                            | Implemented; minor status derived at read time                        |
| Identity-document upload with encryption at rest and staff review                                                               | Implemented (server-side AES-256-GCM per file; single-use view links) |
| Profile photos with staff review and a public surface for approved photos only                                                  | Implemented                                                           |
| Ranking, public ranking surface (profile id + points + rank)                                                                    | Implemented                                                           |
| Companies: public card plus staff-only legal identity data                                                                      | Implemented                                                           |
| Subscriptions with PayPal and NOWPayments                                                                                       | Implemented                                                           |
| Append-only, hash-chained audit log; HMAC-hashed IP; admin step-up                                                              | Implemented                                                           |
| Rate limiting (Redis-backed, fails closed) and request hardening (helmet, CORS allowlist, body limits)                          | Implemented                                                           |
| Password hashing (scrypt with per-password salt), opaque refresh tokens stored only as SHA-256, host-only strict refresh cookie | Implemented                                                           |
| Nightly encrypted PostgreSQL backup delivered by email                                                                          | Implemented                                                           |
| Breach-response and key-rotation procedures                                                                                     | Written as drafts; process only, not automated                        |

### 3.2 Does not exist yet (gaps to advise on)

| #   | Gap                                                                  | Note                                                                                                |
| --- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 1   | Account deletion / erasure (including deleting encrypted blobs)      | No delete route; a user with documents cannot even be deleted (foreign key is `ON DELETE RESTRICT`) |
| 2   | Scheduled retention / purge job                                      | Nothing in the code can delete on a schedule; nothing expires                                       |
| 3   | Consent records (including guardian consent for minors)              | No consent is stored at all                                                                         |
| 4   | Data export / access tooling                                         | No export route exists                                                                              |
| 5   | Purge of notifications, sessions, refresh tokens                     | Rows accumulate                                                                                     |
| 6   | Backup of object storage                                             | Only PostgreSQL is backed up                                                                        |
| 7   | Recorded, stable hosting region                                      | See the UNVERIFIED note below                                                                       |
| 8   | Consent withdrawal mechanism, restriction, objection                 | Manual only, if at all                                                                              |
| 9   | Published privacy notice, terms of service, cookie notice            | Not written/approved yet                                                                            |
| 10  | Named data-protection contact / representative, processor agreements | Not in place                                                                                        |

**UNVERIFIED.** The physical location of the database, Redis, object storage and
the backup mailboxes is **not stated** anywhere in this repository (owner says
Iran; the documents do not record it). The region must be confirmed by the owner
and written down before transfer analysis is possible.

Nothing in this section is a legal assessment; which gaps must be closed before
launch, and in which order, is **to be confirmed by qualified counsel**.

## 4. Questions for counsel

Grouped, numbered, each awaiting an answer. Nothing here is answered in this
brief.

### A. Controller status and registration in Turkey

1. Who is the controller in our setup, and does the entity need to be
   established in Turkey, or to appoint a representative there?
2. Does a data-controllers registry (VERBIS) duty apply to us, if so from when,
   and what must be registered?
3. Which of the parties in section 1 of the privacy draft are processors, and
   what must the contracts with them contain?

### B. Cross-border transfers (Turkey, and the EU if it appears)

4. Servers and the domain are in Iran while the competitions and most users are
   in Turkey. Under KVKK Article 9 (as amended), what condition or safeguard
   must we rely on for a transfer from Turkey to Iran-hosted infrastructure -
   explicit consent, an adequacy decision, appropriate safeguards, a binding
   corporate commitment, or something else?
5. If we cannot rely on such a mechanism, what are the practical options (moving
   hosting, a local region, splitting the data, or a consent-based model)?
6. If EU users appear, does GDPR Chapter V apply to the same flows, and which
   mechanism would we need in addition?
7. Are there notification, record-keeping or prior-consultation duties attached
   to the chosen transfer mechanism?

### C. Operating with Iran-based hosting while using PayPal, Cloudflare, Resend and Turnstile

8. Does the combination of Iran-based hosting and Iran-registered domain
   registration with PayPal, Cloudflare, Resend and Turnstile create
   sanctions, export-control or contractual (terms-of-service) exposure?
9. **Scope note:** this is probably outside a data-protection lawyer's remit. It
   should be assessed by (a) a sanctions/export-control specialist and (b) the
   providers' own compliance teams, and reviewed again before any paid traffic
   starts.

### D. Minors without a guardian consent flow

10. Users under 18 exist; the code accepts profile birth dates from age 5 and
    computes "minor" at read time. The owner's recorded decision is that **no
    guardian-consent flow is planned**. Counsel must confirm whether that is
    acceptable.
11. If guardian consent is required: for which data and from what age; in what
    form; how must it be evidenced, verified and withdrawn; and what must happen
    to accounts that already exist without it?
12. Do minors' photos and minors' identity documents need extra limits (for
    example no public photos below a certain age)?

### E. Legal basis and retention for identity documents and photos

13. Is explicit consent the correct basis for uploading an identity document, and
    must it be separate from the general notice and from any terms of service?
14. How long may we keep identity-document images and photos after review, and
    after rejection, in each case? (`DATA-INVENTORY-AND-RETENTION.md` proposes
    periods; all are `<TBD by counsel>` today.)
15. Is it required or recommended to delete the encrypted blob immediately when a
    document is replaced or a photo is withdrawn?

### F. Payment records and tax duties in Turkey

16. Which payment and subscription records must we keep, in what form, and for
    how long, under Turkish tax and commercial law?
17. Where must those records be kept (Turkey or elsewhere), and do PayPal /
    NOWPayments statements satisfy the requirement?
18. Do we need invoices or e-invoice/e-archive documents, and does that change
    what personal data we must store?

### G. Breach notification to the Turkish authority

19. What are the exact breach-notification duties and deadlines (to the KVKK
    authority, and to data subjects), and what forms are used?
20. Which facts must the notification contain, and who must sign it?
21. Do the same events trigger GDPR Article 33/34 duties for EU users, and would
    a single procedure suffice?
    (Our internal draft: `BREACH-NOTIFICATION-PROCEDURE.md`.)

### H. Mandatory languages and format of the privacy notice

22. Is a Turkish-language privacy notice mandatory for our service, and does the
    notice have to be presented in a specific format or at a specific moment
    (for example before signup)?
23. May the English text be the master, with Turkish, Persian and Arabic
    translations, or must one language prevail? What must the translation note
    say?

### I. Public ranking and public profiles

24. What basis may we rely on to publish a ranking entry (profile id, points,
    rank) and, for approved photos, the image and its caption?
25. Do we need an opt-out for public display, and does the answer change for
    minors?

### J. Which other documents are needed

26. Do we need terms of service, a cookie notice, a separate notice for staff,
    a data-processing agreement with companies, or a record-of-processing
    document? Which are mandatory before launch and which are recommended?
27. Are there specific rules for sports platforms, competitions or minors that
    apply to us?

### K. Handling data-subject requests

28. Which rights must be self-service and which may be handled by hand, and what
    is the required response time?
29. How should an erasure request interact with the append-only audit log and
    with already-taken backups? (Account deletion is not implemented yet; until
    it is, this would be manual work by the team.)
30. What identity checks may we require before acting on a request, especially
    from a minor or from a guardian?

### L. Is the consent text for identity documents adequate?

31. Is the draft `CONSENT_IDENTITY_DOCS` text in
    `PRIVACY-POLICY-DRAFT.md` (Annex A) adequate: separate, specific,
    unambiguous, freely given, and with a workable withdrawal route?
32. Do we need a separate consent for cross-border transfer
    (`CONSENT_CROSS_BORDER`), or is it unnecessary/harmful in our case?
33. Is the acknowledgement text `CONSENT_PRIVACY_NOTICE_ACK` useful, or does it
    create an unwanted impression that consent to the notice is required?

## 5. Documents to hand over

In `docs/privacy/`:

| File                               | What it is                                                                                               |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `PRIVACY-POLICY-DRAFT.md`          | The draft privacy notice (English master) plus Annex A consent texts; the document we propose to publish |
| `LAWYER-BRIEF.md`                  | This brief: facts, gaps and the numbered questions                                                       |
| `DATA-INVENTORY-AND-RETENTION.md`  | Data inventory, what the code retains today, proposed retention table, third parties, clawback questions |
| `BREACH-NOTIFICATION-PROCEDURE.md` | Internal draft of the breach response procedure and notification content                                 |

In `docs/security/`:

| File                   | What it is                                                                                               |
| ---------------------- | -------------------------------------------------------------------------------------------------------- |
| `INCIDENT-RESPONSE.md` | Incident response plan: roles, severity, detection sources, containment tools, playbooks, communications |
| `KEY-ROTATION.md`      | Key/secret inventory and rotation procedures, including the pre-launch "assume exposed" rule             |

Also useful if requested: `docs/DEPLOY.md` (deployment and infrastructure
description) and `db/roles.sql` (database privilege model). They are written for
engineers, not for lawyers.

## 6. Choosing counsel

- Look for a **Turkish-qualified lawyer with data-protection (KVKK)
  experience** - Turkish law is the operative frame for us. Prior experience
  with **sports federations/platforms, online marketplaces, or user-generated
  content** is a plus, because of minors, photos and public profiles.
- Ask for a **fixed-fee review of this pack** (the four documents in
  `docs/privacy/`), delivered as written answers to the numbered questions, so
  the output is directly usable.
- Ask explicitly whether they can cover **both KVKK and GDPR**; if they cannot,
  ask them to say which parts need a second opinion.
- Mention that we need **Turkish** as the operative language and are happy to
  pay for Turkish drafting; Persian and Arabic translations are secondary.
- Ask for a short written scope: what they reviewed, what they did not, and
  which questions remain open.

## 7. Sign-off

To be completed by counsel. Nothing here is filled in yet.

| Item                                   | Counsel name | Date | Scope | Status |
| -------------------------------------- | ------------ | ---- | ----- | ------ |
| Controller status and registration (A) |              |      |       |        |
| Cross-border transfers (B)             |              |      |       |        |
| Sanctions / provider terms (C)         |              |      |       |        |
| Minors and guardian consent (D)        |              |      |       |        |
| Legal basis and retention (E)          |              |      |       |        |
| Payments and tax records (F)           |              |      |       |        |
| Breach notification (G)                |              |      |       |        |
| Languages and format of the notice (H) |              |      |       |        |
| Public ranking and profiles (I)        |              |      |       |        |
| Other required documents (J)           |              |      |       |        |
| Data-subject requests (K)              |              |      |       |        |
| Consent texts (L)                      |              |      |       |        |
| Whole pack reviewed                    |              |      |       |        |
