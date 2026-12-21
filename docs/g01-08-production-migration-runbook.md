# Current monthly-budget Production migration status — 2026-12-21

> **COMPLETED — Production migration applied.** The guarded **Apply Alembic Migration** workflow run [#20](https://github.com/tedd761205/family-finance/actions/runs/50740039023) successfully applied revision `c8d0e2f4a6b8` to the Neon Production branch. Its later verification step encountered a Python syntax error in the workflow script; the database migration itself completed and was confirmed by direct read-only checks. PR [#314](https://github.com/tedd761205/family-finance/pull/314) repairs that workflow typo. No migration rerun is required.

## Verified live state

- Neon project: `wild-credit-40100572`.
- Production branch: `br-jolly-breeze-b3mereg2` (`production`).
- Database: `neondb`.
- Previous live Alembic revision: `b3c5d7e9f1a2`.
- Current live Alembic revision: `c8d0e2f4a6b8`.
- Production now has 42 original public tables plus `monthly_budgets`, for 43 public tables total.
- The new `monthly_budgets` table currently has 0 rows, 15 columns, 5 indexes, 5 foreign keys and 5 check constraints.
- All 42 pre-existing public tables' row counts match the migration preflight report exactly; no differences were found.
- Existing public triggers remain at 8. The active `reconciliation.update` permission exists and the three checked system roles have no missing grants.
- Feature flag `MONTHLY_BUDGETS_ENABLED` is not configured on Render and remains off by default. The budget feature is not yet enabled for users.
- The isolated rehearsal succeeded in [G-01-08 run #21](https://github.com/tedd761205/family-finance/actions/runs/50738754893), following [Neon Restore Test #34](https://github.com/tedd761205/family-finance/actions/runs/50738381751) and backup run `50724545454`.

## Migration execution record

- Production migration workflow: `50740039023`.
- Backup workflow: `50724545454`.
- Restore Test workflow: `50738381751`.
- Isolated migration rehearsal: `50738754893`.
- Migration: `b3c5d7e9f1a2 -> c8d0e2f4a6b8`.
- The post-migration workflow verification command was blocked by a duplicated `expected_tables` Python assignment. The database state was then independently checked read-only, including all 42 prior table row counts, new-table structure and role permission checks. Do not rerun the production migration to address the workflow typo.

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
