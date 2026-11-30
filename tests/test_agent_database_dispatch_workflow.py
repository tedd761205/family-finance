from pathlib import Path


def test_neon_backup_has_no_daily_schedule():
    workflow = Path(".github/workflows/neon-backup.yml").read_text(encoding="utf-8")
    trigger = workflow.split("permissions:", 1)[0]
    assert "workflow_dispatch:" in trigger
    assert "schedule:" not in trigger
    assert "cron:" not in trigger


def test_agent_dispatch_is_limited_to_one_time_request_branches():
    workflow = Path(
        ".github/workflows/agent-database-operation-dispatch.yml"
    ).read_text(encoding="utf-8")
    assert '"ops/authorized-action-*"' in workflow
    assert "actions: write" in workflow
    assert "contents: read" in workflow
    assert "parents[0].get(\"sha\") != main_sha" in workflow
    assert 'comparison.get("ahead_by") != 1' in workflow
    assert "changed != [expected_path]" in workflow


def test_agent_dispatch_allowlist_supports_production_migration_with_exact_inputs():
    workflow = Path(
        ".github/workflows/agent-database-operation-dispatch.yml"
    ).read_text(encoding="utf-8")
    allowlist = workflow.split("allowed = {", 1)[1].split("\n          }", 1)[0]
    assert ".github/workflows/neon-backup.yml" in allowlist
    assert ".github/workflows/neon-restore-test.yml" in allowlist
    assert ".github/workflows/g01-08-restored-db-migration-rehearsal.yml" in allowlist
    assert '".github/workflows/alembic-upgrade.yml": {' in allowlist
    assert '"backup_run_id", "restore_run_id", "rehearsal_run_id", "target_confirmation"' in allowlist
    assert 'inputs["target_confirmation"] != "g01-restore-test"' in workflow
    assert 'inputs["target_confirmation"] != "family-finance-production"' in workflow
    assert 'not re.fullmatch(r"[0-9]+", str(inputs["backup_run_id"]))' in workflow
    assert 'not re.fullmatch(r"[0-9]+", str(inputs["restore_run_id"]))' in workflow
    assert 'not re.fullmatch(r"[0-9]+", str(inputs["rehearsal_run_id"]))' in workflow


def test_agent_dispatch_ignores_branch_creation_until_request_commit():
    workflow = Path(
        ".github/workflows/agent-database-operation-dispatch.yml"
    ).read_text(encoding="utf-8")
    assert "WORKFLOW_CREATED: ${{ github.event.created }}" in workflow
    assert 'os.environ.get("WORKFLOW_CREATED", "").lower() == "true"' in workflow
    assert 'output.write("request_ready=false" + chr(10))' in workflow
    assert 'output.write("request_ready=true" + chr(10))' in workflow
    assert "if: steps.request.outputs.request_ready == 'true'" in workflow


def test_agent_dispatch_uses_workflow_filename_not_repository_path():
    workflow = Path(
        ".github/workflows/agent-database-operation-dispatch.yml"
    ).read_text(encoding="utf-8")
    assert 'workflow_filename = workflow_path.rsplit("/", 1)[-1]' in workflow
    assert 'workflow = urllib.parse.quote(workflow_filename, safe="")' in workflow
