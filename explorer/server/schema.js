// Barcode Reliability Explorer: D1 schema, as an ordered list of migrations. Each migration is a list of single
// statements (D1 runs them in one transactional batch). Applied only by the owner through
// POST /api/explorer/admin/migrate, which is audited. Migrations are forward-only: a schema change is a new entry,
// never an edit of an applied one (the API refuses to run if an applied migration's hash changed).
//
// Integrity rules enforced by the database itself:
//  * releases, release files and review cases are IMMUTABLE once imported (no UPDATE, no DELETE);
//  * reviews, acceptances and the audit log are APPEND-ONLY;
//  * a correction is a new review that names the one it supersedes;
//  * 'test' reviews never count toward an outcome (enforced in the API);
//  * an acceptance always targets a FUTURE release, never the one the case belongs to.

const noChange = (table, what) => [
  `CREATE TRIGGER ${table}_no_update BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT, '${what}'); END`,
  `CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table} BEGIN SELECT RAISE(ABORT, '${what}'); END`,
];

export const MIGRATIONS = [
  {
    id: '0001_release1',
    statements: [
      `CREATE TABLE schema_migrations (id TEXT PRIMARY KEY, sha256 TEXT NOT NULL, applied_at TEXT NOT NULL, applied_by TEXT NOT NULL)`,
      // An immutable evidence release produced offline by the engine (data contract bre-release/1).
      `CREATE TABLE releases (
         id TEXT PRIMARY KEY,
         contract TEXT NOT NULL,
         manifest_json TEXT NOT NULL,
         sha256_manifest TEXT NOT NULL,
         imported_at TEXT NOT NULL,
         imported_by TEXT NOT NULL)`,
      // The release's evidence files, stored byte-for-byte as exported (their SHA-256 must equal the manifest's).
      `CREATE TABLE release_files (
         release_id TEXT NOT NULL REFERENCES releases(id),
         name TEXT NOT NULL,
         sha256 TEXT NOT NULL,
         bytes INTEGER NOT NULL,
         content TEXT NOT NULL,
         PRIMARY KEY (release_id, name))`,
      `CREATE TABLE review_cases (
         id TEXT PRIMARY KEY,
         release_id TEXT NOT NULL REFERENCES releases(id),
         accession TEXT NOT NULL,
         kind TEXT NOT NULL CHECK (kind IN ('reference identity', 'boundary')),
         priority TEXT NOT NULL,
         evidence_json TEXT NOT NULL,
         evidence_sha256 TEXT NOT NULL)`,
      `CREATE TABLE reviewers (
         id INTEGER PRIMARY KEY,
         email TEXT NOT NULL UNIQUE COLLATE NOCASE,
         display_name TEXT NOT NULL,
         role TEXT NOT NULL CHECK (role IN ('owner', 'reviewer', 'observer')),
         formal_reviews_enabled INTEGER NOT NULL DEFAULT 0,
         active INTEGER NOT NULL DEFAULT 1,
         created_at TEXT NOT NULL)`,
      `CREATE TABLE reviews (
         id INTEGER PRIMARY KEY,
         case_id TEXT NOT NULL REFERENCES review_cases(id),
         reviewer_id INTEGER NOT NULL REFERENCES reviewers(id),
         mode TEXT NOT NULL CHECK (mode IN ('test', 'formal')),
         decision TEXT NOT NULL CHECK (decision IN ('accept name', 'other name', 'reject as reference', 'unresolved')),
         name_after_review TEXT,
         voucher_confirmed TEXT NOT NULL CHECK (voucher_confirmed IN ('yes', 'no', 'unknown')),
         identification_basis TEXT NOT NULL,
         boundary_interval TEXT,
         notes TEXT NOT NULL,
         supporting_references TEXT,
         evidence_sha256 TEXT NOT NULL,
         supersedes INTEGER REFERENCES reviews(id),
         created_at TEXT NOT NULL)`,
      `CREATE INDEX reviews_case ON reviews(case_id)`,
      `CREATE UNIQUE INDEX reviews_supersede_once ON reviews(supersedes) WHERE supersedes IS NOT NULL`,
      `CREATE TABLE acceptances (
         id INTEGER PRIMARY KEY,
         case_id TEXT NOT NULL REFERENCES review_cases(id),
         target_release TEXT NOT NULL,
         accepted_by INTEGER NOT NULL REFERENCES reviewers(id),
         basis_review_ids TEXT NOT NULL,
         decision TEXT NOT NULL,
         name_accepted TEXT,
         created_at TEXT NOT NULL,
         CHECK (target_release <> ''))`,
      `CREATE TABLE audit_events (
         id INTEGER PRIMARY KEY,
         actor TEXT NOT NULL,
         action TEXT NOT NULL,
         object TEXT NOT NULL,
         payload_sha256 TEXT NOT NULL,
         at TEXT NOT NULL)`,
      ...noChange('releases', 'releases are immutable'),
      ...noChange('release_files', 'release files are immutable'),
      ...noChange('review_cases', 'review cases are immutable; a changed case belongs in a new release'),
      ...noChange('reviews', 'reviews are append-only'),
      ...noChange('acceptances', 'acceptances are append-only'),
      ...noChange('audit_events', 'the audit log is append-only'),
      ...noChange('schema_migrations', 'applied migrations are permanent'),
      // An acceptance may never target the release its case belongs to.
      `CREATE TRIGGER acceptances_future_only BEFORE INSERT ON acceptances
         WHEN NEW.target_release = (SELECT release_id FROM review_cases WHERE id = NEW.case_id)
         BEGIN SELECT RAISE(ABORT, 'an acceptance must target a future release'); END`,
      // Test reviews can never be the basis of an acceptance: checked in the API, and a formal review can never
      // be superseded by a test review.
      `CREATE TRIGGER reviews_no_formal_to_test BEFORE INSERT ON reviews
         WHEN NEW.supersedes IS NOT NULL AND NEW.mode = 'test' AND (SELECT mode FROM reviews WHERE id = NEW.supersedes) = 'formal'
         BEGIN SELECT RAISE(ABORT, 'a formal review cannot be superseded by a test review'); END`,
    ],
  },
  {
    // Corroboration supplements (contract bre-supplement/1): hash-pinned, immutable additions to a release. A review
    // records which supplement it was written against and which corroborators it cites.
    id: '0002_supplements',
    statements: [
      `CREATE TABLE supplements (
         id TEXT PRIMARY KEY,
         release_id TEXT NOT NULL REFERENCES releases(id),
         kind TEXT NOT NULL,
         contract TEXT NOT NULL,
         header_json TEXT NOT NULL,
         sha256 TEXT NOT NULL UNIQUE,
         bytes INTEGER NOT NULL,
         imported_at TEXT NOT NULL,
         imported_by TEXT NOT NULL)`,
      `CREATE TABLE supplement_cases (
         supplement_id TEXT NOT NULL REFERENCES supplements(id),
         case_id TEXT NOT NULL REFERENCES review_cases(id),
         content_json TEXT NOT NULL,
         PRIMARY KEY (supplement_id, case_id))`,
      `ALTER TABLE reviews ADD COLUMN supplement_sha256 TEXT`,
      `ALTER TABLE reviews ADD COLUMN cited TEXT`,
      ...noChange('supplements', 'supplements are immutable'),
      ...noChange('supplement_cases', 'supplements are immutable'),
    ],
  },
  {
    // Genus review questions (contract bre-questions/1) and reviewers' decisions on them: the decision ledger.
    // Question sets and questions are immutable; decisions are append-only (a correction supersedes). Which genera
    // a reviewer may decide for is the one thing the owner can change (reviewer_genera; no rows = all genera).
    id: '0003_genus_decisions',
    statements: [
      `CREATE TABLE question_sets (
         id TEXT PRIMARY KEY,
         genus TEXT NOT NULL,
         snapshot TEXT NOT NULL,
         contract TEXT NOT NULL,
         header_json TEXT NOT NULL,
         sha256 TEXT NOT NULL UNIQUE,
         questions INTEGER NOT NULL,
         imported_at TEXT NOT NULL,
         imported_by TEXT NOT NULL)`,
      `CREATE TABLE questions (
         set_id TEXT NOT NULL REFERENCES question_sets(id),
         id TEXT NOT NULL,
         type TEXT NOT NULL,
         subject TEXT NOT NULL,
         reviewers_needed INTEGER NOT NULL CHECK (reviewers_needed IN (1, 2)),
         records_affected INTEGER NOT NULL,
         body_json TEXT NOT NULL,
         evidence_sha256 TEXT NOT NULL,
         PRIMARY KEY (set_id, id))`,
      `CREATE TABLE decisions (
         id INTEGER PRIMARY KEY,
         set_id TEXT NOT NULL,
         question_id TEXT NOT NULL,
         reviewer_id INTEGER NOT NULL REFERENCES reviewers(id),
         mode TEXT NOT NULL CHECK (mode IN ('test', 'formal')),
         choice TEXT NOT NULL,
         detail TEXT,
         rationale TEXT NOT NULL,
         citation TEXT,
         evidence_sha256 TEXT NOT NULL,
         supersedes INTEGER REFERENCES decisions(id),
         created_at TEXT NOT NULL,
         FOREIGN KEY (set_id, question_id) REFERENCES questions(set_id, id))`,
      `CREATE INDEX decisions_question ON decisions(set_id, question_id)`,
      `CREATE UNIQUE INDEX decisions_supersede_once ON decisions(supersedes) WHERE supersedes IS NOT NULL`,
      `CREATE TABLE reviewer_genera (
         reviewer_id INTEGER NOT NULL REFERENCES reviewers(id),
         genus TEXT NOT NULL,
         PRIMARY KEY (reviewer_id, genus))`,
      ...noChange('question_sets', 'question sets are immutable; a new report is a new set'),
      ...noChange('questions', 'questions are immutable; a new report is a new set'),
      ...noChange('decisions', 'decisions are append-only; a correction supersedes'),
      `CREATE TRIGGER decisions_no_formal_to_test BEFORE INSERT ON decisions
         WHEN NEW.supersedes IS NOT NULL AND NEW.mode = 'test' AND (SELECT mode FROM decisions WHERE id = NEW.supersedes) = 'formal'
         BEGIN SELECT RAISE(ABORT, 'a formal decision cannot be superseded by a test decision'); END`,
    ],
  },
  {
    // A question set can be WITHDRAWN (hidden from reviewers) when a corrected set replaces it, as long as nobody has
    // recorded a formal answer on it. Withdrawal is itself a permanent, attributed record; the set stays in the
    // database for the audit trail.
    id: '0004_question_set_withdrawals',
    statements: [
      `CREATE TABLE question_set_withdrawals (
         set_id TEXT PRIMARY KEY REFERENCES question_sets(id),
         replaced_by TEXT,
         reason TEXT NOT NULL,
         withdrawn_by TEXT NOT NULL,
         at TEXT NOT NULL)`,
      ...noChange('question_set_withdrawals', 'withdrawals are permanent'),
      `CREATE TRIGGER decisions_not_on_withdrawn BEFORE INSERT ON decisions
         WHEN EXISTS (SELECT 1 FROM question_set_withdrawals WHERE set_id = NEW.set_id)
         BEGIN SELECT RAISE(ABORT, 'this question set has been withdrawn'); END`,
    ],
  },
  {
    // Working sets (contract bre-workingset/1): the curated record set of each genus. A SNAPSHOT from the engine is
    // immutable; reviewers' CHANGES are append-only and keyed by genus and accession, so they carry over to newer
    // snapshots. An undo is a new change row that names the change it reverses. Changes come from decided genus
    // questions (source 'decision', decision_ref 'set/question') or from the owner's hand edits (source 'manual').
    id: '0005_working_sets',
    statements: [
      `CREATE TABLE ws_snapshots (
         id TEXT PRIMARY KEY,
         genus TEXT NOT NULL,
         contract TEXT NOT NULL,
         header_json TEXT NOT NULL,
         sha256 TEXT NOT NULL,
         records INTEGER NOT NULL,
         imported_at TEXT NOT NULL,
         imported_by TEXT NOT NULL)`,
      `CREATE INDEX ws_snapshots_genus ON ws_snapshots(genus, imported_at)`,
      `CREATE TABLE ws_records (
         snapshot_id TEXT NOT NULL REFERENCES ws_snapshots(id),
         accession TEXT NOT NULL,
         role TEXT NOT NULL,
         working_name TEXT NOT NULL,
         record_json TEXT NOT NULL,
         PRIMARY KEY (snapshot_id, accession))`,
      `CREATE TABLE ws_changes (
         id INTEGER PRIMARY KEY,
         genus TEXT NOT NULL,
         accession TEXT NOT NULL,
         field TEXT NOT NULL CHECK (field IN ('role', 'working_name', 'name_kind')),
         value TEXT,
         reason TEXT NOT NULL,
         source TEXT NOT NULL CHECK (source IN ('decision', 'manual')),
         decision_ref TEXT,
         undoes INTEGER REFERENCES ws_changes(id),
         actor TEXT NOT NULL,
         created_at TEXT NOT NULL)`,
      `CREATE INDEX ws_changes_genus ON ws_changes(genus, accession, field)`,
      `CREATE INDEX ws_changes_ref ON ws_changes(decision_ref)`,
      `CREATE UNIQUE INDEX ws_changes_undo_once ON ws_changes(undoes) WHERE undoes IS NOT NULL`,
      ...noChange('ws_snapshots', 'working-set snapshots are immutable; import a newer snapshot'),
      ...noChange('ws_records', 'working-set snapshots are immutable; import a newer snapshot'),
      ...noChange('ws_changes', 'working-set changes are append-only; an undo is a new change'),
    ],
  },
  {
    // "Beyond my expertise": a reviewer says a genus question is outside what they can judge, optionally saying what
    // would help (a specialist, full ITS of the types...). It is NOT an answer: it never counts toward an outcome,
    // never disputes one and is not in the decision ledger. Append-only; withdrawing is a new 'withdraw' row.
    id: '0006_question_passes',
    statements: [
      `CREATE TABLE question_passes (
         id INTEGER PRIMARY KEY,
         set_id TEXT NOT NULL,
         question_id TEXT NOT NULL,
         reviewer_id INTEGER NOT NULL REFERENCES reviewers(id),
         action TEXT NOT NULL CHECK (action IN ('pass', 'withdraw')),
         note TEXT,
         created_at TEXT NOT NULL,
         FOREIGN KEY (set_id, question_id) REFERENCES questions(set_id, id))`,
      `CREATE INDEX question_passes_question ON question_passes(set_id, question_id)`,
      ...noChange('question_passes', 'question passes are append-only; withdrawing is a new row'),
    ],
  },
  {
    // Placement jobs and paper files (placementjobs.js). A JOB is what a person submitted: immutable. Its progress is
    // an append-only list of events (no event = waiting); the current status is the newest event. A RESULT is written
    // once by the analysis computer and never changed. A PAPER FILE is stored in R2 (binding FILES); its row keeps the
    // citation and the SHA-256 of the bytes, and is immutable. Withdrawing a file is a new row, never a delete.
    id: '0007_placement_jobs',
    statements: [
      `CREATE TABLE placement_jobs (
         id INTEGER PRIMARY KEY,
         genus TEXT NOT NULL,
         title TEXT,
         contract TEXT NOT NULL,
         job_json TEXT NOT NULL,
         sha256 TEXT NOT NULL,
         queries INTEGER NOT NULL,
         submitted_by TEXT NOT NULL,
         submitted_at TEXT NOT NULL)`,
      `CREATE TABLE placement_job_events (
         id INTEGER PRIMARY KEY,
         job_id INTEGER NOT NULL REFERENCES placement_jobs(id),
         status TEXT NOT NULL CHECK (status IN ('claimed', 'running', 'done', 'failed', 'cancelled')),
         detail TEXT,
         actor TEXT NOT NULL,
         at TEXT NOT NULL)`,
      `CREATE INDEX placement_job_events_job ON placement_job_events(job_id, id)`,
      `CREATE TABLE placement_results (
         job_id INTEGER PRIMARY KEY REFERENCES placement_jobs(id),
         contract TEXT NOT NULL,
         result_json TEXT NOT NULL,
         sha256 TEXT NOT NULL,
         worker TEXT NOT NULL,
         created_at TEXT NOT NULL)`,
      `CREATE TABLE source_files (
         id TEXT PRIMARY KEY,
         genus TEXT NOT NULL,
         kind TEXT NOT NULL CHECK (kind IN ('tree', 'alignment', 'specimen_table', 'sequences', 'other')),
         filename TEXT NOT NULL,
         bytes INTEGER NOT NULL,
         sha256 TEXT NOT NULL UNIQUE,
         citation TEXT NOT NULL,
         doi TEXT,
         source_url TEXT,
         notes TEXT,
         summary_json TEXT NOT NULL,
         uploaded_by TEXT NOT NULL,
         uploaded_at TEXT NOT NULL)`,
      `CREATE INDEX source_files_genus ON source_files(genus, uploaded_at)`,
      `CREATE TABLE source_file_withdrawals (
         source_id TEXT PRIMARY KEY REFERENCES source_files(id),
         reason TEXT NOT NULL,
         actor TEXT NOT NULL,
         at TEXT NOT NULL)`,
      ...noChange('placement_jobs', 'placement jobs are immutable; submit a new job'),
      ...noChange('placement_job_events', 'job events are append-only'),
      ...noChange('placement_results', 'results are immutable; run the job again'),
      ...noChange('source_files', 'paper files are immutable; upload a corrected file and withdraw this one'),
      ...noChange('source_file_withdrawals', 'withdrawals are final'),
      `CREATE TRIGGER placement_events_after_end BEFORE INSERT ON placement_job_events
         WHEN EXISTS (SELECT 1 FROM placement_job_events WHERE job_id = NEW.job_id AND status IN ('done', 'failed', 'cancelled'))
         BEGIN SELECT RAISE(ABORT, 'this job has already ended'); END`,
    ],
  },
  {
    // Reviewer trees (contract mv-tree-review/1, treereview.js). A TREE FILE is one JSON from the placement engine:
    // the reference tree, its tips, and the tips that need review. Its bytes are stored in R2 (binding FILES) and its
    // row is immutable; a newer build is a new tree. ANSWERS are append-only: a reviewer's current answer about a tip
    // is their newest row. Withdrawing a tree is a new row, never a delete.
    id: '0008_tree_reviews',
    statements: [
      `CREATE TABLE review_trees (
         id TEXT PRIMARY KEY,
         genus TEXT NOT NULL,
         contract TEXT NOT NULL,
         title TEXT NOT NULL,
         sha256 TEXT NOT NULL UNIQUE,
         tree_sha256 TEXT NOT NULL,
         bytes INTEGER NOT NULL,
         tips INTEGER NOT NULL,
         needs_review INTEGER NOT NULL,
         header_json TEXT NOT NULL,
         uploaded_by TEXT NOT NULL,
         uploaded_at TEXT NOT NULL)`,
      `CREATE TABLE review_tree_withdrawals (
         tree_id TEXT PRIMARY KEY REFERENCES review_trees(id),
         reason TEXT NOT NULL,
         actor TEXT NOT NULL,
         at TEXT NOT NULL)`,
      `CREATE TABLE tree_answers (
         id INTEGER PRIMARY KEY,
         tree_id TEXT NOT NULL REFERENCES review_trees(id),
         tip TEXT NOT NULL,
         reviewer_id INTEGER NOT NULL REFERENCES reviewers(id),
         mode TEXT NOT NULL CHECK (mode IN ('test', 'formal')),
         choice TEXT NOT NULL CHECK (choice IN ('use', 'rename', 'exclude', 'unsure')),
         detail TEXT,
         note TEXT,
         batch TEXT,
         tree_sha256 TEXT NOT NULL,
         created_at TEXT NOT NULL)`,
      `CREATE INDEX tree_answers_tip ON tree_answers(tree_id, tip, reviewer_id, id)`,
      ...noChange('review_trees', 'tree files are immutable; upload a newer build and withdraw this one'),
      ...noChange('review_tree_withdrawals', 'withdrawals are final'),
      ...noChange('tree_answers', 'answers are append-only; a new answer replaces your earlier one'),
      `CREATE TRIGGER tree_answers_not_on_withdrawn BEFORE INSERT ON tree_answers
         WHEN EXISTS (SELECT 1 FROM review_tree_withdrawals WHERE tree_id = NEW.tree_id)
         BEGIN SELECT RAISE(ABORT, 'this tree has been withdrawn'); END`,
    ],
  },
  {
    // Tool members (members.js). People the owner lets use restricted tools, today the ITS Bin Comparator, WITHOUT
    // making them Explorer reviewers: a member sees none of the evidence, reviews or genus questions. Active
    // reviewers and observers can use the comparator too. kind records why someone is a member ('collaborator',
    // or 'neo-myco' for club members later). Members are never deleted: deactivate instead, so the history stays.
    id: '0009_tool_members',
    statements: [
      `CREATE TABLE members (
         id INTEGER PRIMARY KEY,
         email TEXT NOT NULL UNIQUE COLLATE NOCASE,
         display_name TEXT NOT NULL,
         kind TEXT NOT NULL CHECK (kind IN ('collaborator', 'neo-myco')),
         active INTEGER NOT NULL DEFAULT 1,
         created_at TEXT NOT NULL)`,
      `CREATE TRIGGER members_no_delete BEFORE DELETE ON members BEGIN SELECT RAISE(ABORT, 'members are never deleted; deactivate instead'); END`,
    ],
  },
  {
    // Profiles and personal shortcut bars (profile.js). A PROFILE has its own id and is not tied to one sign-in
    // method: profile_identities links sign-ins to it (today provider 'email' from Cloudflare Access; later others,
    // e.g. 'inat'), so changing how people sign in adds identity rows and keeps every profile and shortcut.
    // People may delete their own profile, so these tables are ordinary (not append-only).
    id: '0010_profiles',
    statements: [
      `CREATE TABLE profiles (
         id INTEGER PRIMARY KEY,
         display_name TEXT NOT NULL,
         inat_login TEXT,
         shortcuts_json TEXT NOT NULL DEFAULT '[]',
         created_at TEXT NOT NULL,
         updated_at TEXT NOT NULL)`,
      `CREATE TABLE profile_identities (
         provider TEXT NOT NULL,
         subject TEXT NOT NULL COLLATE NOCASE,
         profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
         created_at TEXT NOT NULL,
         PRIMARY KEY (provider, subject))`,
      `CREATE INDEX profile_identities_profile ON profile_identities(profile_id)`,
    ],
  },
  {
    // Taking back a tree answer (treereview.js). Answers stay append-only; a RETRACTION is a new row that names the
    // answer it takes back. A reviewer's current answer about a tip is their newest answer, unless that answer has been
    // retracted, in which case the tip is open again for them. The history keeps every answer and every retraction.
    id: '0011_tree_answer_retractions',
    statements: [
      `CREATE TABLE tree_answer_retractions (
         id INTEGER PRIMARY KEY,
         answer_id INTEGER NOT NULL UNIQUE REFERENCES tree_answers(id),
         tree_id TEXT NOT NULL REFERENCES review_trees(id),
         tip TEXT NOT NULL,
         reviewer_id INTEGER NOT NULL REFERENCES reviewers(id),
         note TEXT,
         created_at TEXT NOT NULL)`,
      `CREATE INDEX tree_answer_retractions_tree ON tree_answer_retractions(tree_id, answer_id)`,
      ...noChange('tree_answer_retractions', 'retractions are append-only; give a new answer instead'),
      `CREATE TRIGGER tree_answer_retractions_not_on_withdrawn BEFORE INSERT ON tree_answer_retractions
         WHEN EXISTS (SELECT 1 FROM review_tree_withdrawals WHERE tree_id = NEW.tree_id)
         BEGIN SELECT RAISE(ABORT, 'this tree has been withdrawn'); END`,
    ],
  },
  {
    // Personal versions of a reviewer tree (treeversions.js, contract/treeversion.js). A VERSION belongs to one person
    // and one tree series; it never changes the master tree or anyone's answers. SAVES are append-only: the newest
    // save is the version's state (tips dropped, renamed, outgroup), so every earlier state can be shown again; deleting
    // a version is a save of kind 'delete'. A REBUILD asks the analysis computer to re-infer the tree from the kept tips
    // of one save. Its events and result follow the placement-job pattern; the full result is stored in R2 (FILES,
    // rebuilds/<id>.json) and D1 keeps its fingerprint and a summary.
    id: '0012_tree_versions',
    statements: [
      `CREATE TABLE tree_versions (
         id INTEGER PRIMARY KEY,
         series TEXT NOT NULL,
         reviewer_id INTEGER NOT NULL REFERENCES reviewers(id),
         from_version INTEGER REFERENCES tree_versions(id),
         created_at TEXT NOT NULL)`,
      `CREATE INDEX tree_versions_owner ON tree_versions(reviewer_id, series)`,
      `CREATE TABLE tree_version_saves (
         id INTEGER PRIMARY KEY,
         version_id INTEGER NOT NULL REFERENCES tree_versions(id),
         tree_id TEXT NOT NULL REFERENCES review_trees(id),
         kind TEXT NOT NULL CHECK (kind IN ('save', 'delete')),
         name TEXT NOT NULL,
         state_json TEXT NOT NULL,
         sha256 TEXT NOT NULL,
         topology_sha256 TEXT NOT NULL,
         created_at TEXT NOT NULL)`,
      `CREATE INDEX tree_version_saves_version ON tree_version_saves(version_id, id)`,
      `CREATE TABLE tree_rebuilds (
         id INTEGER PRIMARY KEY,
         version_id INTEGER NOT NULL REFERENCES tree_versions(id),
         save_id INTEGER NOT NULL REFERENCES tree_version_saves(id),
         tree_id TEXT NOT NULL REFERENCES review_trees(id),
         contract TEXT NOT NULL,
         job_json TEXT NOT NULL,
         sha256 TEXT NOT NULL,
         topology_sha256 TEXT NOT NULL,
         requested_by INTEGER NOT NULL REFERENCES reviewers(id),
         requested_at TEXT NOT NULL)`,
      `CREATE INDEX tree_rebuilds_version ON tree_rebuilds(version_id, id)`,
      `CREATE TABLE tree_rebuild_events (
         id INTEGER PRIMARY KEY,
         rebuild_id INTEGER NOT NULL REFERENCES tree_rebuilds(id),
         status TEXT NOT NULL CHECK (status IN ('claimed', 'running', 'done', 'failed', 'cancelled')),
         detail TEXT,
         actor TEXT NOT NULL,
         at TEXT NOT NULL)`,
      `CREATE INDEX tree_rebuild_events_rebuild ON tree_rebuild_events(rebuild_id, id)`,
      `CREATE TABLE tree_rebuild_results (
         rebuild_id INTEGER PRIMARY KEY REFERENCES tree_rebuilds(id),
         contract TEXT NOT NULL,
         sha256 TEXT NOT NULL,
         bytes INTEGER NOT NULL,
         summary_json TEXT NOT NULL,
         worker TEXT NOT NULL,
         created_at TEXT NOT NULL)`,
      ...noChange('tree_versions', 'versions are never edited or deleted; save a new state instead'),
      ...noChange('tree_version_saves', 'saves are append-only; save a new state instead'),
      ...noChange('tree_rebuilds', 'rebuild requests are immutable; ask for a new one'),
      ...noChange('tree_rebuild_events', 'rebuild events are append-only'),
      ...noChange('tree_rebuild_results', 'rebuild results are immutable; ask for a new rebuild'),
      `CREATE TRIGGER tree_rebuild_events_after_end BEFORE INSERT ON tree_rebuild_events
         WHEN EXISTS (SELECT 1 FROM tree_rebuild_events WHERE rebuild_id = NEW.rebuild_id AND status IN ('done', 'failed', 'cancelled'))
         BEGIN SELECT RAISE(ABORT, 'this rebuild has already ended'); END`,
    ],
  },
  {
    // A placement job's title and iNaturalist observations, set when it is submitted or edited afterwards (people
    // often remember the observation only once the result is in). The job row stays immutable, since its fingerprint
    // covers what was run; this is an append-only list per job and the newest row is the current title and
    // observations. observations_json is a JSON array of observation numbers.
    id: '0013_placement_job_labels',
    statements: [
      `CREATE TABLE placement_job_labels (
         id INTEGER PRIMARY KEY,
         job_id INTEGER NOT NULL REFERENCES placement_jobs(id),
         title TEXT,
         observations_json TEXT NOT NULL DEFAULT '[]',
         actor TEXT NOT NULL,
         at TEXT NOT NULL)`,
      `CREATE INDEX placement_job_labels_job ON placement_job_labels(job_id, id)`,
      ...noChange('placement_job_labels', 'title changes are append-only; save a new title instead'),
    ],
  },
];
