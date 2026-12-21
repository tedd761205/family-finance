from pathlib import Path


def test_neon_restore_workflow_exports_actual_host_for_python_guard():
    workflow = Path(".github/workflows/neon-restore-test.yml").read_text(
        encoding="utf-8"
    )
    validation_step = workflow.split(
        "- name: Validate test database connection and branch endpoint", 1
    )[1].split("- name: Reset public schema on verified test branch", 1)[0]

    assert 'ACTUAL_HOST="$(python3 -c' in validation_step
    assert "export ACTUAL_HOST" in validation_step
    assert validation_step.index("export ACTUAL_HOST") < validation_step.index(
        "python3 - <<'PY'"
    )
    assert 'actual_host = os.environ["ACTUAL_HOST"].strip().lower()' in validation_step
    assert "if actual_host not in allowed_hosts:" in validation_step


def test_neon_restore_resets_schema_only_after_branch_identity_guard():
    workflow = Path(".github/workflows/neon-restore-test.yml").read_text(
        encoding="utf-8"
    )
    guard = workflow.index(
        "- name: Validate test database connection and branch endpoint"
    )
    reset = workflow.index("- name: Reset public schema on verified test branch")
    restore = workflow.index("- name: Restore dump into test branch")

    assert guard < reset < restore
    reset_step = workflow[reset:restore]
    assert "DROP SCHEMA public CASCADE" in reset_step
    assert "CREATE SCHEMA public AUTHORIZATION CURRENT_USER" in reset_step
    assert "GRANT USAGE ON SCHEMA public TO PUBLIC" in reset_step


def test_neon_restore_does_not_use_pg_restore_clean_after_schema_reset():
    workflow = Path(".github/workflows/neon-restore-test.yml").read_text(
        encoding="utf-8"
    )
    restore_step = workflow.split(
        "- name: Restore dump into test branch", 1
    )[1].split("- name: Verify restored schema and data", 1)[0]

    assert "pg_restore" in restore_step
    assert "--no-owner --no-acl --exit-on-error" in restore_step
    assert "--clean" not in restore_step
    assert "--if-exists" not in restore_step


def test_neon_restore_baseline_matches_current_production_schema():
    workflow = Path(".github/workflows/neon-restore-test.yml").read_text(
        encoding="utf-8"
    )
    validation = workflow.split(
        "- name: Verify restored baseline revision and exact schema", 1
    )[1].split("- name: Upload restore provenance", 1)[0]

    assert 'if [ "$REVISION" != "b3c5d7e9f1a2" ]; then' in validation
    assert "Expected restored Production baseline b3c5d7e9f1a2" in validation
    assert "purchase_line_items" in validation
    assert "42-table Production baseline at b3c5d7e9f1a2" in validation
    table_block = validation.split(
        "cat > /tmp/expected-public-tables.txt <<'TABLES'", 1
    )[1].split("\n          TABLES", 1)[0]
    actual_tables = {line.strip() for line in table_block.splitlines() if line.strip()}
    expected_tables = {
        "accounts",
        "alembic_version",
        "attachments",
        "audit_logs",
        "bank_import_batches",
        "bank_import_rows",
        "bill_payments",
        "bills",
        "categories",
        "credit_card_payments",
        "einvoice_category_rules",
        "einvoice_import_batches",
        "einvoice_items",
        "einvoice_payments",
        "einvoice_postings",
        "einvoices",
        "export_runs",
        "export_schedules",
        "export_template_versions",
        "export_templates",
        "families",
        "family_invitations",
        "family_members",
        "member_roles",
        "notifications",
        "ocr_tasks",
        "password_reset_tokens",
        "permissions",
        "purchase_line_items",
        "reconciliation_exclusions",
        "reconciliation_issues",
        "reconciliation_matches",
        "reconciliation_sessions",
        "recurring_bills",
        "revoked_tokens",
        "role_data_scopes",
        "role_permissions",
        "roles",
        "transactions",
        "transfers",
        "user_identities",
        "users",
    }
    assert actual_tables == expected_tables
    assert "f5b7d9e1a3c5" not in validation


def test_restore_allows_only_reviewed_post_backup_workflow_and_test_changes():
    workflow = Path(".github/workflows/neon-restore-test.yml").read_text(
        encoding="utf-8"
    )
    allowlist = workflow.split(
        "allowed_post_backup_changes = {", 1
    )[1].split("\n              }", 1)[0]

    assert ".github/workflows/agent-database-operation-dispatch.yml" in allowlist
    assert ".github/workflows/neon-backup.yml" in allowlist
    assert "tests/test_agent_database_dispatch_workflow.py" in allowlist
    assert "tests/test_g01_08_migration_rehearsal_workflow.py" in allowlist
    assert "tests/test_neon_restore_workflow.py" in allowlist
    assert "app/" not in allowlist
    assert "alembic/versions/" not in allowlist
