# Placement tool and paper files

Two restricted Explorer pages, behind the same Cloudflare Access sign-in and the same reviewer list as the rest of
the Explorer:

* `/explorer/placement/`: reviewers (and the owner) paste ITS sequences of provisional species; the analysis computer
  places them and returns a verdict for each, with its evidence. Observers can look but not submit.
* `/explorer/sources/`: the library of files from published studies (trees, alignments, specimen tables), each kept
  with its citation. Everyone signed in can list and download; only the owner adds or withdraws.

The analysis itself runs in the placement engine, [donnbialik/mycoview-placement](https://github.com/donnbialik/mycoview-placement),
on the analysis computer (Donn's Mac Studio for now). Code: `explorer/server/placementjobs.js`, contracts in
`explorer/contract/placement.js`, tests in `explorer/tests/placementjobs.test.mjs`.

## How a job travels

1. A person submits a job. It is stored in D1 and never changed (table `placement_jobs`).
2. The analysis computer asks the website for work (`POST /api/explorer/worker/jobs/claim`) about once a minute. It
   only calls out: nothing on the internet can reach into the Mac, so jobs need no tunnel and no open port.
3. It downloads the paper files for the job's genus, runs the engine, and posts the result
   (`POST /api/explorer/worker/jobs/<id>/result`), or a failure with a reason (`.../failed`).
4. The website **refuses** a result unless every verdict shows its evidence, every nearest reference name says where
   the name comes from, names with no independent evidence (`sequence_derived`, `unknown`) are not counted as
   support, and the methods and programs used are credited with versions and citations.

Progress is an append-only list of events; once a job is done, failed or cancelled, the database refuses further
events. Results are immutable: to change options, submit the job again.

A job's **title and iNaturalist observations** can be set when it is submitted or added and changed at any time
afterwards (`POST /api/explorer/placement/jobs/<id>/label` with `{ title, observations }`, by the person who submitted
it or the owner). They are bookkeeping, not part of what was run, so the job row, its fingerprint and its result do
not change: each change is a new row in `placement_job_labels` (append-only, newest wins, audited), and the job page
lists the changes. Needs the `0013_placement_job_labels` database update; without it, jobs show their submitted title
and saving a change says the update is needed.

## Security

* People: same as the rest of the Explorer (Access JWT verified in the Function, reviewer roles in D1, same-origin
  JSON writes, audit log).
* The analysis computer signs in with a Cloudflare Access **service token**. The Function accepts it only on
  `/api/explorer/worker/*`, only if the token's Client ID equals `WORKER_CLIENT_ID`, and refuses everything when that
  variable is missing. A service token can never use the reviewer endpoints, and a person can never use the worker
  endpoints.
* Paper files: bytes in R2 (binding `FILES`), never in `public/` or `dist/`. The browser computes a SHA-256 before
  sending; the Function recomputes it and refuses a mismatch or a duplicate. Rows are immutable; a wrong file is
  withdrawn with a reason (`source_file_withdrawals`) and stays listed. Downloads are audited.

## One-time set-up in Cloudflare (owner)

Everything below is in the Cloudflare dashboard (dash.cloudflare.com). The pages already sit behind the existing
Access application, so no new sign-in rule is needed for people.

1. **Apply the database update.** After this is deployed, open `/explorer/admin/` and press the button to apply the
   database schema. It adds `0007_placement_jobs`.
2. **Create the file storage.** R2 Object Storage → Create bucket → name `mycoview-paper-files` → Create. (R2 has a
   free allowance of 10 GB; Cloudflare may ask you to add a payment method before the first bucket.)
3. **Connect it to the website.** Workers & Pages → `mycogeeky-website` → Settings → Bindings → Add → R2 bucket →
   variable name `FILES`, bucket `mycoview-paper-files`. Do this for Production (and Preview if you test there).
   Then Deployments → the latest deployment → Retry, so the binding takes effect.
4. **Make a machine login for the Mac** (only when the engine is ready to collect jobs). Zero Trust → Access controls →
   Service credentials → Service Tokens → Create → name `mycoview-mac-studio`. Copy the **Client ID** and the
   **Client Secret** right away (the secret is shown once). Keep them on the Mac only, never in a repository.
5. **Let that login through.** Zero Trust → Access controls → Applications → the Explorer application (the one
   covering `/explorer` and `/api/explorer`) → Policies → add a policy: action **Service Auth**, include **Service
   Token** `mycoview-mac-studio`. People's email policy stays as it is. An Access policy can't be limited to a path
   inside its application, and it doesn't need to be: the Function accepts the token only on
   `/api/explorer/worker/*`, and every people endpoint refuses a token without an e-mail. (A separate Access
   application for the worker path would not work: its tokens carry a different audience tag than `ACCESS_AUD`.)
6. **Tell the website which login is the Mac.** Workers & Pages → `mycogeeky-website` → Settings → Variables and
   Secrets → Add → `WORKER_CLIENT_ID` = the Client ID from step 4. Retry the deployment.

On the Mac: `bash ~/mycoview/mycoview-placement/scripts/install_worker_mac.sh` asks for the Client ID and Secret and
checks the sign-in (engine repository, `docs/worker.md`).

Until steps 2-3 are done, the library page says storage is not switched on and uploads are refused. Until steps 4-6
are done, jobs simply wait.

## Worker protocol (for the engine)

Every request carries `CF-Access-Client-Id` and `CF-Access-Client-Secret`; Cloudflare Access turns them into a
signed token for the Function.

| Request | Answer |
|---|---|
| `POST /api/explorer/worker/jobs/claim` `{"engine": "mycoview-placement 0.4.0"}` | `204` nothing waiting, or `{id, sha256, job, sources}`: `job` is `mv-placement-job/1` (genus, title, queries [{label, sequence}], options), `sources` the genus's active paper files |
| `GET /api/explorer/worker/sources/<id>/file` | the file bytes; header `x-sha256` to check them |
| `POST /api/explorer/worker/jobs/<id>/running` `{"note": "..."}` | progress note (optional) |
| `POST /api/explorer/worker/jobs/<id>/failed` `{"reason": "..."}` | ends the job as failed |
| `POST /api/explorer/worker/jobs/<id>/result` (an `mv-placement-result/1` object) | `201` stored, or `400` with the list of problems |

`mv-placement-result/1`: `contract`, `engine {name, version}`, `reference_set {genus, version}`,
`methods [{name, version, citation}]`, and `queries [{label, verdict, verdict_reason, evidence [{method, result,
explanation_url?}], nearest [{name, accession, provenance, counts_as_support}]}]`, one per submitted sequence.
Verdicts: `matches_known`, `merge_with_provisional`, `new_candidate`, `unresolved`. Provenance:
`type_material`, `published`, `expert_vouchered`, `expert_unvouchered`, `sequence_derived`, `unknown`.
