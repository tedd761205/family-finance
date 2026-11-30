# Current e-invoice production migration status — 2026-11-30

> **HOLD — do not dispatch the Production migration yet.** PR #137 updated the manual-only “Apply Alembic Migration” workflow to use live baseline `a8c4e2f6b1d3` and target `e2f4a6b8c0d1`. It still requires a fresh successful backup → restore → rehearsal chain and a separate explicit authorization. The Production database has not been migrated.

## Verified live state

- Production Neon project: `wild-credit-40100572`.
- Production branch: `br-jolly-breeze-b3mereg2` (`production`).
- Database: `neondb`.
- Live Alembic revision: `a8c4e2f6b1d3`.
- Required migration chain: `a8c4e2f6b1d3 → c9e1a4b6d8f0 → d1e3f5a7b9c2 → e2f4a6b8c0d1`.
- The `g01-restore-test` branch ID is `br-dry-bird-b3yvt07f`. Its existing data is old and must be replaced only by the guarded restore workflow.
- `g01-backup-check` is not a rehearsal target.

## New isolated rehearsal workflow

PR #136 and PR #137 are merged, and both the isolated rehearsal workflow and guarded Production workflow are available on `main`. Neither workflow has been executed for this rollout. Before continuing, use the following current backup candidate if it is still within the 24-hour window:
- Backup run: `46332435831` (successful scheduled run, 2026-11-30 01:02:11 UTC).
- Dump object: `production/family-finance-20261130T010224Z.dump`.
- Manifest object: `production/family-finance-20261130T010224Z.row-counts.tsv`.
- GitHub artifact: `family-finance-neon-backup-38`.

The backup predates PRs #135–#138, but the restore workflow now verifies that the backup commit is an ancestor of current `main` and that intervening changes are limited to the exact reviewed workflow/runbook allowlist. No application code, Alembic migration, dependency, or backup workflow changed after this backup. This allows the existing verified backup to be reused instead of creating another dump.

After confirming the backup is still within 24 hours:

1. Find the latest successful **Neon Database Backup** run from `main` completed within the last 24 hours. Reuse it if its private dump and manifest artifacts are available; only dispatch a new backup if no suitable recent run exists. Record its run ID and exact private dump object key.
2. In GitHub, open **Actions → Neon Restore Test → Run workflow**. Select branch `main`, then enter:
   - `backup_run_id`: `46332435831`
   - `backup_object_key`: `production/family-finance-20261130T010224Z.dump`
   - `target_confirmation`: exactly `g01-restore-test`
   Then click **Run workflow**. This will replace the public schema only on the isolated Neon branch `g01-restore-test`; it will not touch the Production branch or Render website. The restore workflow permits intervening commits only when changed files are limited to the explicitly reviewed migration-gate workflows and runbook/audit documents; application code, Alembic migrations, dependencies, and backup workflow changes invalidate the backup.
3. Record the successful restore workflow run ID.
4. Open **Actions → G-01-08 Restored Production Snapshot Migration Rehearsal → Run workflow** on branch `main`, then enter:
   - `target_confirmation`: exactly `g01-restore-test`
   - `restore_run_id`: the successful restore run ID completed within the last 24 hours.

The rehearsal validates the restore run and its provenance artifact, exact Neon project/branch identity, the baseline revision, the full three-revision parent chain, all six new e-invoice tables, indexes, foreign keys, check constraints, invoice-item category columns, role catalog, and row counts for every pre-existing public table. It upgrades only the isolated restore-test branch.

If no suitable backup remains available, a new backup writes a full dump and row-count manifest to the existing private Neon Object Storage bucket and consumes storage/transfer quota. Reuse a valid recent backup whenever possible; do not create a new bucket or paid resource for this rehearsal.

## Production release gate

PR #137 merged `.github/workflows/alembic-upgrade.yml` for the current baseline and target. The workflow is manual-only and has not been dispatched. It requires all of the following:

- Successful backup, restore, and rehearsal run IDs in chronological order.
- Backup no older than 24 hours.
- Restore provenance matching the exact isolated branch, project, and selected backup.
- Rehearsal artifact proving that the selected restore run was the one migrated from `a8c4e2f6b1d3` to `e2f4a6b8c0d1`.
- Migration source files unchanged since the rehearsal commit.
- Neon API confirmation of the exact Production project, branch, and read-write endpoint.
- Exact Production baseline and complete expected table set.
- Exact unchanged row counts for every existing public table before and after migration.
- Complete e-invoice table, index, foreign-key, unique-constraint, check-constraint, category-column, and role-catalog verification.

**No Production schema change is authorized by this runbook.** After PR #137 is merged and the fresh restore rehearsal succeeds, review all evidence artifacts and obtain separate explicit authorization before dispatching the production workflow with the exact target confirmation `family-finance-production`.

---

# G-01-08 Production Migration Runbook

## Historical status

The sections below document the previous guarded migration (`f5b7d9e1a3c5 → a8c4e2f6b1d3`) only. They are retained as historical audit material and are not current execution instructions.

## Required GitHub configuration

The existing repository secret `DATABASE_URL` must continue to point to the Neon **production** branch. Do not paste or print its value.

Add these repository variables:

- `NEON_PRODUCTION_HOST`: hostname only for the Neon production endpoint.
- `NEON_RESTORE_TEST_HOST`: hostname only for the `g01-restore-test` endpoint.
- `NEON_RESTORE_TEST_BRANCH_ID`: exact Neon branch ID for `g01-restore-test` (starts with `br-`).

Add this repository secret:

- `NEON_API_KEY`: a Neon API key with read access to the project and branch metadata. Do not paste it into chat or workflow files.

The project and production branch are pinned in the workflow to project `wild-credit-40100572` and production branch `br-jolly-breeze-b3mereg2`. Before connecting to PostgreSQL, the workflows call the Neon API and verify project ID, branch ID, and exact branch name (`production` or `g01-restore-test`). They also retrieve that branch's compute endpoints, require exactly one active read-write endpoint, and require the database URL hostname to match the API-reported endpoint host (direct or its documented pooler hostname form) as well as the configured hostname. The restore provenance records the verified project, branch, and endpoint identity; the production gate checks those fields before accepting the restore evidence.

Location: GitHub repository → Settings → Secrets and variables → Actions. Add secrets under **Secrets** and values under **Variables**.

## Evidence required at dispatch

Supply three successful GitHub Actions run IDs:

1. `Neon Database Backup` — completed successfully within the previous 24 hours, with its non-empty backup artifact still available.
2. `Neon Restore Test` — completed successfully after that backup, restoring into `g01-restore-test`.
3. `G-01-08 Restored Production Snapshot Migration Rehearsal` — completed successfully after the restore test, with its verification report still available.

The workflow verifies each run's repository, workflow path, branch, status, conclusion, chronology, and required artifacts. The restore workflow also records a provenance artifact containing the exact backup run ID and the `g01-restore-test` confirmation; the production gate downloads it and requires it to match the selected backup run. It also compares migration source files in the rehearsal commit with current `main`. Documentation-only or workflow-only commits do not force a needless rehearsal; changes to migration sources, dependencies, Alembic configuration, or the role-catalog validator do.

The restore provenance artifact is required for the production gate. Use a fresh backup, restore it to `g01-restore-test`, then rehearse from the restored `f5b7d9e1a3c5` baseline to `a8c4e2f6b1d3`. The restore test resets the isolated branch, so the rehearsal must run after it.

Latest successful evidence at the time this runbook was written:

| Evidence | Run ID |
|---|---:|
| Neon Database Backup | `44294415773` |
| Neon Restore Test | `44294853198` (pre-provenance; historical evidence only) |
| Restored-snapshot Migration Rehearsal | `44296697831` (historical evidence; rerun after the fresh restore) |

The backup evidence expires as a production gate after 24 hours. Generate a fresh backup and repeat restore/rehearsal if the evidence is no longer current or the restore branch has changed.

## Manual execution procedure

Do not start this workflow until a separate, explicit production-migration authorization has been given.

1. Open GitHub Actions → **Apply Alembic Migration**.
2. Select branch `main`.
3. Enter the three evidence run IDs.
4. Enter exactly `family-finance-production` in `target_confirmation`.
5. Start the workflow only after reviewing the target and evidence IDs.

Before running `alembic upgrade a8c4e2f6b1d3`, the workflow:

- Confirms the exact target phrase.
- Verifies successful backup, restore-test, and rehearsal runs and the available backup/rehearsal artifacts.
- Confirms the rehearsal's migration sources match the current `main`.
- Confirms the Neon API reports the pinned project ID and production branch ID/name, then independently matches the production endpoint hostname and database name `neondb`.
- Opens a read-only transaction and requires the exact production baseline revision `f5b7d9e1a3c5`.
- Requires the exact 35-table baseline at `f5b7d9e1a3c5`, including the already-deployed cross-currency bill-payment fields, and refuses unexpected public tables or a pre-existing `purchase_line_items` table.
- Captures selected existing row counts before migration.

After migration, it verifies Alembic revision `a8c4e2f6b1d3`, all existing finance tables, the four cross-currency bill-payment columns, the new `purchase_line_items` table, its family-safe transaction foreign key and creator foreign key, its nonblank-name/positive-quantity/nonnegative-price checks, its family/transaction index and family/id unique constraint, existing required indexes, bill-payment checks, category-scope triggers, unchanged selected existing row counts, and the role catalog. It uploads a report artifact.

## Failure and rollback policy

- Never use a blanket Alembic downgrade as the production rollback plan.
- In particular, the historical external-identity migration cannot be downgraded safely if Google-only users with NULL password hashes exist.
- If a migration step fails, do not blindly rerun the workflow. Inspect the run log and current Alembic revision first; earlier revisions may already have committed.
- Recovery must use the verified backup/Neon recovery procedure and a separately reviewed restore target. Do not restore over production without a separate explicit authorization.
- A successful schema migration does not by itself prove the Render application deployment, scheduled export worker, or end-to-end user flows are ready. Those remain separate rollout checks.

## Scope

This workflow is the only supported production migration entry point after this hardening change is merged. It does not change Render configuration, enable scheduled workers, or run automatically on deployment.
