# Current monthly-budget Production migration status — 2026-12-21

> **HOLD — do not dispatch the Production migration yet.** Production is currently at `b3c5d7e9f1a2`. The proposed migration adds only `monthly_budgets` and targets `c8d0e2f4a6b8`. No Production DDL, backup, restore or rehearsal has been executed for this change.

## Verified live state

- Neon project: `wild-credit-40100572`.
- Production branch: `br-jolly-breeze-b3mereg2` (`production`).
- Database: `neondb`.
- Live Alembic revision: `b3c5d7e9f1a2` (read-only verified on 2026-12-21).
- New revision: `c8d0e2f4a6b8`, whose parent is exactly `b3c5d7e9f1a2`.
- The Production baseline has 41 application tables (including the existing e-invoice tables) plus `alembic_version`, for 42 public tables total. The new revision creates only `monthly_budgets`; existing financial tables and rows are not rewritten.
- Feature flag `MONTHLY_BUDGETS_ENABLED` remains off by default. The UI and API are unavailable until the migration has been reviewed, applied and the flag is explicitly enabled.
- The old restore-test branch and November 30 backup records are not evidence of a fresh restore from a current backup.

## Isolated rehearsal gate

The updated **G-01-08 Restored Production Snapshot Migration Rehearsal** workflow validates:
- A successful, recent restore run and its provenance artifact.
- Exact Neon project, isolated branch and endpoint identity.
- Restored baseline revision `b3c5d7e9f1a2` and migration parent `c8d0e2f4a6b8`.
- All 42 pre-existing public tables and their row counts (41 application tables plus `alembic_version`).
- Creation of `monthly_budgets`, its indexes, foreign keys and check constraints.
- No changes to the pre-existing tables' row counts.

The rehearsal upgrades only the isolated `g01-restore-test` branch. It must use a fresh restore from a fresh Production backup; do not reuse old November 30 artifacts. A new backup writes a full dump and row-count manifest to the existing private Neon Object Storage bucket and consumes storage/transfer quota. Do not dispatch a backup or create storage resources without the user's explicit go-ahead.

## Production release gate

The manual-only **Apply Alembic Migration** workflow now expects:
- Successful backup, restore and rehearsal run IDs in chronological order.
- Backup no older than 24 hours and its private dump/manifest artifacts still available.
- Restore provenance matching the exact isolated branch, project and selected backup.
- Rehearsal evidence proving migration from `b3c5d7e9f1a2` to `c8d0e2f4a6b8`.
- Migration source files unchanged since the rehearsal commit.
- Neon API confirmation of the exact Production project, branch and read-write endpoint.
- Exact Production baseline and complete expected table set.
- Unchanged row counts for all pre-existing public tables.
- Verification of the new budget table's indexes, foreign keys and constraints.

**No Production schema change is authorized by this runbook.** After a fresh backup → restore → rehearsal chain succeeds, review the artifacts and obtain separate explicit authorization before dispatching the Production workflow with exact target confirmation `family-finance-production`.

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
