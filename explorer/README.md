# Barcode Reliability Explorer: release 1 (restricted reviewer release)

Release 1 is a **restricted evidence-exploration and human-review application**. It displays immutable evidence
releases computed offline by the engine (private repository `barcode-reliability-explorer`) and records human
reviews. The server performs no sequence analysis (that is release 2) and the Explorer is **not** an identification service.
One exception runs in the reviewer's browser only: the working-set page can *place* one pasted sequence among the
working set's records (see below); nothing is sent to the server and no name is chosen.

| Path | What it is |
|---|---|
| `src/pages/investigate/explorer.astro` | **Public** page: purpose, limits, validation status of each part. No data. |
| `src/pages/explorer/**` | Restricted page shells (records, record, review cases, case + review form, owner set-up). No data. |
| `src/scripts/explorer/*.js`, `src/styles/explorer.css` | Client code and styles, using the site design system. |
| `functions/api/explorer/[[path]].js` | Cloudflare Pages Function: the only way evidence and reviews leave the database. |
| `explorer/server/` | API (`api.js`) and D1 schema migrations (`schema.js`). |
| `explorer/contract/` | Data contract `bre-release/1` between engine and website. |
| `explorer/tests/` | Unit tests, end-to-end tests on the Cloudflare runtime, and the static leak scan. |

## What is public and what is restricted (condition A)

| Information | Where it lives | Who can read it |
|---|---|---|
| Purpose, methods, limitations, validation status, data contract, this code | public site and this **public** repository | everyone |
| Explorer page shells (HTML/JS/CSS without data) | static site | everyone in principle; behind Access in practice |
| Evidence releases: records, review cases, sequences as compiled, flags, review priorities, provenance as compiled | **D1 only** (`releases`, `release_files`, `review_cases`) | signed-in, active reviewers |
| Reviews, reviewer names and e-mails, acceptances, audit log | **D1 only** | reviewers (own reviews; others after their own review); owner (all) |
| Owner e-mail, Access audience and team domain; the Access-group API token (secret) | Cloudflare environment variables | Cloudflare account only |

Evidence is restricted even though it derives from public GenBank records: it is unreviewed computational
curation, and publishing it could present it as validated. **No evidence file is ever placed in `public/` or
generated into `dist/`**; `npm run explorer:scan` fails the build check if one is.

## Security model

1. **Cloudflare Access** in front of the Explorer (edge): unauthenticated visitors never reach the pages or the API.
2. **Server-side JWT verification** in the Function (defence in depth): every request must carry a valid Access
   token (RS256 signature against the team's keys, audience, expiry, issuer). Missing configuration fails closed.
3. **Authorization in D1**: the owner is `OWNER_EMAIL`; everyone else must be an active reviewer the owner added.
   Roles: owner, reviewer, observer (read-only). Deactivation takes effect immediately.
4. **Writes** must be same-origin JSON (no cross-site form posts).
5. **Integrity enforced by the database** (triggers): releases, release files and cases are immutable; reviews,
   acceptances, migrations and the audit log are append-only; an acceptance can only target a future release; a
   formal review cannot be superseded by a test review.
6. **Review rules** (API): every review is a *test* review until the owner enables formal reviews for that
   person; test reviews never count; the outcome is derived from current formal reviews only; priority-A cases need
   two agreeing formal reviews; reviews are pinned to the SHA-256 of the evidence shown; others' decisions are hidden
   until you have reviewed (an owner reveal is audited); nothing becomes an accepted reference without an explicit
   owner acceptance into a **future** release.

## Working sets: iNaturalist records and sequence placement

* **iNaturalist records.** A working set may contain records `iNat<observation id>` (engine `fetch_inat.py`): iNaturalist
  observations with a 'DNA Barcode ITS' field; a further ITS field of the same observation is `iNat<id>-2` (ITS #2) or
  `-A` / `-B` (sequence variants), one specimen. They link to the observation and carry a pill; "name from sequence?" marks
  an observation whose name may have been inferred from that very sequence (Species Name Override or Barcode Inferred
  Species field). They start as *Included*, never as references. The contract accepts both id forms.
* **Place a sequence** (tab on `/explorer/working-set/`, `src/scripts/explorer/placement.js`). A reviewer pastes one ITS
  sequence; the page loads the working set's sequences through the existing FASTA export (audited as an export),
  aligns the sequence in the browser against every type and working reference plus the 40 most similar other records,
  and lists the nearest working names and records with distance, differences and how much of the sequence each
  comparison covers. References covering under half of it are marked partial and ranked last. No threshold, no name
  chosen, nothing stored; the method is stated on the page. Distances are plain pairwise distances and can differ
  slightly from the engine's.

## Placement tool and paper files

The full placement tool (`/explorer/placement/`, jobs run by the placement engine on the analysis computer) and the
library of files from published studies (`/explorer/sources/`) are described in [PLACEMENT.md](PLACEMENT.md), with
the one-time Cloudflare set-up.

## Reviewer trees (tree review)

`/explorer/tree/` shows a genus's reference tree from the MycoView placement tool, drawn with the Dikarya tree viewer
(Alan Rockefeller, MIT; files and licences in `public/vendor/dikarya/`). Tips in **red** need review: GenBank records whose
name rests on nothing independent (provenance "unknown"), so the tool cannot tell whether they are useful. Clicking a tip
opens why it was flagged, what its part of the tree holds, the nearest documented sequence, and links (GenBank, iNaturalist,
UNITE, a literature search). The reviewer answers *use it*, *the name is wrong (give the name)*, *don't use it* or *not sure*;
clicking an inner node answers for every red tip in that clade at once (with a note saying why). `?id=<tree>&tip=<tip>`
links straight to one tip, so a link can be sent to a specialist.

* The engine exports one file per tree (`scripts/export_tree_review.py` in mycoview-placement, contract `mv-tree-review/1`,
  `explorer/contract/treereview.js`). The owner uploads it on the set-up page; the page checks it and the bytes go to R2
  (binding `FILES`, key `trees/<id>`). The server never parses the file (Workers Free CPU limit); it checks the SHA-256.
* Answers are append-only (migration `0008_tree_reviews`); a reviewer's newest answer about a tip is their current one.
  They are test answers until the owner enables formal reviews for that person; others' answers about a tip stay hidden
  until you answer it. The owner downloads all current answers (contract `mv-tree-answers/1`) for the engine.
* A tree file is immutable: a rebuilt or re-exported tree is a new upload, a new **revision** of its **series**.
* **Series and revisions** (no migration): every tree belongs to a series, its permanent name (`pluteus`; from the upload's
  `series`, or `seriesOfId` for older ids). `/explorer/tree/?id=<series>` opens the newest revision that is not withdrawn,
  and an exact revision id still opens that revision. **Answers carry forward**: on a revision, a reviewer's current answer
  about a tip is their newest one on it or any earlier revision of the series (nothing is copied; each answer keeps the
  revision it was given on). Answers, history, take-back and the ledger all span the revisions. The viewer compares
  each earlier revision's tree with the open one (`movedTips` in `explorer/contract/treeposition.js`: the tip's nearest
  neighbours among the tips both trees share, the same whatever the root) and marks a carried answer whose tip moved in
  gold, asking the reviewer to look again. Superseded revisions need not be withdrawn.
* **Publisher** (`/api/explorer/publish/`, `TR.publisherRequest`): `scripts/publish_trees.py` in mycoview-placement, run by
  GitHub after each change on main, uploads new revisions with its own Cloudflare Access service token (env
  `PUBLISHER_CLIENT_ID`; refused without it, for people and for every other token). It can only add revisions
  (`PUT publish/trees`) and ask which revision of a series is newest (`GET publish/trees/<series>`). A revision whose
  `content_sha256` equals the newest one's is refused (409). Setup: mycoview-placement `docs/publishing-trees.md`.
* **Changing your mind** (migration `0011_tree_answer_retractions`): a new answer replaces the old one, and a reviewer can
  also *take an answer back* (a retraction row naming the answer), so the tip is open again for them. Nothing is deleted:
  `GET trees/<id>/history?tip=<tip>` lists your answers and retractions (the owner sees everyone's), and the tip panel
  shows them. Until 0011 is applied, answering works as before and "take it back" says the update is needed.
* **My version** (migration `0012_tree_versions`, `explorer/server/treeversions.js`, contract `explorer/contract/treeversion.js`):
  anyone who can open a tree can keep their own versions of it: tips dropped, tips renamed, their own outgroup, a note.
  A version belongs to one person and one series; nobody else sees it (the owner included) and it never changes the
  master tree or anyone's answers. Saves are append-only (`GET trees/<id>/versions/<v>/saves` lists them). Endpoints:
  `GET|POST trees/<id>/versions`, `POST …/versions/<v>/save {state, name, base}` (409 when `base` is not the newest save),
  `POST …/versions/<v>/delete`. The page draws and exports a version at once as **pruned, not rebuilt** (master branch
  lengths and support). `POST …/versions/<v>/rebuild` asks the analysis computer to infer the tree again from the kept
  tips (`mv-rebuild-job/1`; own queue `worker/rebuilds/claim`, so an engine that does not know rebuilds never sees one;
  the engine reads the tree file and its embedded alignment from `worker/trees/<id>/file`). The result
  (`mv-rebuild-result/1`, refused without model, support, the alignment analysed, methods and credits) is stored in R2 as
  `rebuilds/<id>.json`; the page then draws it and exports it as **rebuilt**. A rename never needs a rebuild; dropping
  tips or changing the outgroup does. One person can have 3 rebuilds waiting at once.
* **Alignment inside the tree file** (exporter 0.14+, `alignment.data_gz_base64`): the viewer reads it from the tree file,
  so there is nothing to add. Older trees keep the separate file:
* **Alignment** (R2 key `trees/<id>/alignment`): the exporter writes `<id>.alignment.fasta.gz` beside the tree file (the
  MAFFT alignment before trimAl) and names its SHA-256 in the tree file (`alignment`). The owner adds it on the set-up
  page (*add alignment*); it is checked against the tree and stored once. Older tree files without the field can still
  get one: the set-up page then checks that every tip has an aligned sequence. Select tips (drag a box) and press
  *Alignment* or `A`, or right-click a tip or branching point, *Show alignment*: the Dikarya Alignment Viewer
  (Alan Rockefeller, MIT, `public/vendor/dikarya/alignment_viewer.js`, one marked change) opens on those rows.
* **Adding sequences** (`+ Add sequences`): FASTA, iNaturalist or GenBank numbers become an ordinary placement job that
  names the tree (`review_tree` in the job; the server fills in its genus and fingerprint). When the result comes back
  with a `tree_position` (engine 0.13+; `explorer/contract/treeposition.js`), the viewer grafts the sequence onto the
  branch EPA-ng chose (matched by the tips on one side, so the rooting does not matter) and draws it as a magenta ★ tip;
  its row joins the alignment view. `GET trees/<id>/added` lists your jobs for the tree (the owner sees all). The
  reference tree itself never changes.

## Genus decisions (question sets and the decision ledger)

A genus review report (engine: `harness/genus/genus_report.py`) raises questions: which sequence fixes what a name means
(D1, D2), which types ITS cannot tell apart (D3), misapplied-name patterns (D4), unnamed groups (D5), record problems (D6),
short type sequences (D7), herbarium types under another name (D8) and type sequences NCBI files under another genus (D9).

* The engine exports them as `questions.json` (contract `bre-questions/1`, `explorer/contract/questions.js`); the owner
  imports it on the set-up page. Question sets cannot be edited; importing a corrected set withdraws earlier sets of the
  same genus that have no answers (migration `0004_question_set_withdrawals`), while answered sets stay as older versions.
* Reviewers answer at `/explorer/decisions/`. Answers are append-only (a correction supersedes), test until the owner
  enables formal reviews for that person, pinned to the question's SHA-256, and hidden from other reviewers until they
  answer. D3, D4, D5, D8 and D9 need two reviewers giving the same answer; different answers leave the question disputed.
* The owner can limit a reviewer to some genera (no genera = every genus). Observers read only.
* A later report of the same genus shows each question's earlier decided answer and whether its evidence changed.
* The owner downloads a report's decision ledger (contract `bre-ledger/1`); the engine reads it on its next run
  (`harness/genus/ledger.py`).

Inviting someone: add them on the set-up page (the page then shows an invitation to copy into an e-mail). With the
automatic sign-in list switched on (below), adding them also admits their e-mail in Cloudflare Access, and the page
says whether that worked. Without it, their e-mail must be added to the Explorer's Access policy by hand.

## Automatic sign-in list (Cloudflare Access group)

Cloudflare Access only sends a one-time code to e-mails its policy admits, and that list is separate from the
reviewers and members in D1. In December 2026 a reviewer was added on the set-up page and got no code, because their
e-mail was not yet in the Access policy. `explorer/server/accesssync.js` closes that gap:

* The site owns one Access group, **MycoView Explorer people**. After every add, deactivate or reactivate of a
  reviewer, observer or comparator member, it rewrites the group's e-mail rules to exactly: the owner, every active
  reviewer and observer, and every active member. Other rule kinds in the group (for example an e-mail domain) are
  kept. The answer to the change carries `access`, and the set-up page shows it in green or red.
* `GET /api/explorer/access-sync` compares without writing; `POST` brings the group in step ("Sync now"; this is also
  the one-time sync for people added before this existed). Owner only; each sync is in the audit log.
* The site never edits an Access policy or application. The owner adds the group to the Explorer's policy once. The
  owner's own e-mail stays in the policy directly, so a failed sync can never lock the owner out, and the Mac
  worker's Service Auth policy is untouched.
* Removal: a deactivated person is refused by the API at once (D1); taking them out of the group also stops new
  sign-in codes. A session they already have lasts until the application's session duration ends.
* Free plan: Zero Trust Free counts up to 50 users.

Switching it on (owner, once):

1. **API token.** dash.cloudflare.com → My Profile → API Tokens → Create Token → Create Custom Token. Name
   `mycoview-access-sync`. Permissions: Account · **Access: Groups** · Edit, and (optional, lets the page confirm the
   policy uses the group) Account · **Access: Apps and Policies** · Read. Account resources: include your account.
   Create, then copy the token (shown once). If the list has no "Access: Groups", use "Access: Organizations,
   Identity Providers, and Groups" · Edit.
2. **Account ID.** Any zone's Overview page, right column, "Account ID" (or the URL after `dash.cloudflare.com/`).
3. **Secrets.** Workers & Pages → `mycogeeky-website` → Settings → Variables and Secrets → Add (Production):
   `CF_API_TOKEN` as type **Secret**, `CF_ACCOUNT_ID` as text. Then Deployments → latest → Retry deployment.
4. **First sync.** Open `/explorer/admin/` → "Who can sign in" → **Sync now**. This creates the group with
   everyone who should be in it.
5. **Use the group.** Zero Trust → Access controls → Policies → the Explorer's policy ("Explorer owner only") →
   Edit → Include → Add → Selector **Access groups** → value **MycoView Explorer people** → Save. Keep your own
   e-mail there. Then remove the other individual e-mails from that policy (they are in the group now; left there,
   removing someone on the set-up page would not stop their sign-in). "Check again" should then say **In step**.

Optional: `ACCESS_GROUP_ID` (text variable) makes the site use an existing group by id instead of the named one.

## ITS Bin Comparator (restricted tool, members)

The comparator lives at `/explorer/comparator/` (`public/explorer/comparator/`), inside the Explorer's Access
application, so sign-in is the same one-time PIN. `functions/explorer/comparator/_middleware.js` then checks every
request for the page and its files (`explorer/server/members.js`): the owner, active reviewers and observers, and
active **members** may use it; anyone else gets a "not on the list" page. `/investigate/its-bin-comparator/` is the
public page saying what the tool is and how to get access; its methods page stays public.

* **Members** (migration `0009_tool_members`) are people the owner adds for tool access only: they are refused by every
  `/api/explorer/` endpoint, so they see no evidence, reviews or genus questions. Kind is `collaborator` or `neo-myco`.
  Add, deactivate or reactivate them on the set-up page; members are never deleted, so the record stays.
* Before a member can sign in, Access must admit their e-mail: the automatic sign-in list (above) does this when it is
  switched on; otherwise add the e-mail to the Access policy by hand.
* Limits: Cloudflare Zero Trust Free counts up to 50 users. If NEO Myco members get the comparator, check the seat
  count first; past 50, sign-in needs either paid seats or a different sign-in method, while the members table and
  the middleware stay as they are.
* The page's code is in this public repository, so the restriction controls use of the hosted tool, not who can
  read the code.

## Profiles and the shortcut bar

Signed-in people (owner, active reviewers and observers, active members) have a **profile**: a name, an optional
iNaturalist username and up to 12 **shortcuts**, shown as a sticky bar under the site header and under the tool bar
of every standalone tool (`public/shared/hotbar.js`). "+ Pin" adds the page, or the headed section being read
(`#id`). `/account/` edits, reorders and removes shortcuts and deletes the profile. API: `/api/profile`
(`explorer/server/profile.js`); migration `0010_profiles`.

* **Signing in from anywhere.** `/explorer/signin/?next=<path>` sits inside the Access application, so reaching it
  signs the person in; it sends them back. On public pages the server verifies Access's `CF_Authorization` cookie,
  which Access issues for the whole host (this needs the application's *Cookie Path Attribute* setting **off**,
  the default).
* **No cost for visitors.** The bar asks `/api/profile` only when the `mv_si=1` hint cookie is present (set while
  someone is signed in, cleared otherwise) or on `/explorer/` and `/account/`. Anonymous visitors make no request.
* **Moving to another sign-in later (NEO Myco).** Profiles are found through `profile_identities`
  (provider + subject), never by e-mail directly. A new sign-in method (iNaturalist, e-mail codes, a paid identity
  service) is added in one place, `signedIn()` in `members.js`, and links its identities to existing profiles (same
  e-mail, or a one-time "link your account" step). Profiles, shortcuts, members and reviews are D1 rows and are
  unaffected by changing Cloudflare plans.
* Shortcuts may only point to paths on this site (not `/api/`); names are 1–40 characters.

## Tests

```bash
npm run explorer:test      # shared suite in-process (node:sqlite stands in for D1), plus placement unit tests
npm run build && npm run explorer:e2e   # the same suite over HTTP on the real Cloudflare runtime (wrangler: workerd + local D1)
npm run explorer:scan      # the built site contains no evidence
```

The suite uses a **synthetic** release (invented accessions) and real RS256 tokens signed by test keys. The owner's
set-up page also has **production readiness checks** that run against the live deployment from the owner's browser.

## Setting up the restricted preview (owner, Cloudflare dashboard)

No secret is ever needed in this repository or in chat.

1. **Pages project.** Workers & Pages → Create → Pages → Connect to Git → `mycogeeky-website`.
   Build command `npm run build`, output directory `dist`, environment variable `NODE_VERSION` = `22`.
   Production branch stays `main`. Every branch and pull request then gets its own preview URL.
2. **D1 database.** Storage & Databases → D1 → Create `explorer-preview`. In the Pages project → Settings →
   Bindings → add a **D1 binding** named `DB` for the **Preview** environment. (Production gets its own database
   later, only after approval.)
3. **Access.** Zero Trust (Free plan, up to 50 users) → Access → Applications → Add → Self-hosted.
   Domain `*.mycogeeky-website.pages.dev` and a second destination `mycogeeky-website.pages.dev`; policy Allow →
   Emails → your e-mail address; login method one-time PIN. Copy the application's **Audience (AUD) tag**, and note
   your team domain (`<team>.cloudflareaccess.com`).
4. **Variables** (Pages → Settings → Variables, Preview environment): `ACCESS_AUD`, `ACCESS_TEAM_DOMAIN`,
   `OWNER_EMAIL` (and, for the automatic sign-in list, `CF_API_TOKEN` and `CF_ACCOUNT_ID`, see above). Then retry the latest preview deployment.
5. Open `https://<preview>/explorer/admin/`, sign in, **Apply the database schema**, **import** `laetiporus-v1`
   (`release.json`, `records.json`, `cases.json` from the engine repository), then **Run the checks**.

When the site moves to `mycogeeky.com`, the Access application is narrowed to the paths `/explorer` and
`/api/explorer` on that domain, and production gets its own D1 database. Both need owner approval.

## Backups, migrations and rollback

* **Backups.** D1 Time Travel restores a database to any minute in the last 7 days (Free) or 30 days (Paid). Before
  each schema change or release import, also export a copy: `npx wrangler d1 export explorer-preview --remote --output backup.sql`.
* **Migrations** are forward-only and applied only by the owner (audited). An applied migration is never edited; a
  change to one is detected and refused.
* **Rollback of the site.** Pages → Deployments → choose an earlier deployment → Rollback. Code rollbacks never touch
  D1 data. A data rollback uses Time Travel (`wrangler d1 time-travel restore`), which is an owner decision.

## Plan limits that matter here (checked 11 November 2026)

D1 Free: 50 queries per Worker invocation (a `batch()` counts as one, so a release import is one batch), 100 bound
parameters per statement, 2 MB per row (records.json is about 1.1 MB), 500 MB per database, Time Travel 7 days.
Workers Free: 10 ms CPU per request; the API never parses the records file on the server. Zero Trust Free: up to 50
users. These are planning facts, re-checked before any paid change.
