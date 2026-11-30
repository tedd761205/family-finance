from pathlib import Path


def test_migration_rehearsal_downloads_restore_artifact_with_official_action():
    workflow = Path(
        ".github/workflows/g01-08-restored-db-migration-rehearsal.yml"
    ).read_text(encoding="utf-8")

    download = workflow.split(
        "- name: Download restore provenance artifact", 1
    )[1].split("- name: Validate downloaded restore provenance", 1)[0]

    assert "uses: actions/download-artifact@v4" in download
    assert "name: neon-restore-test-provenance" in download
    assert "github-token: ${{ secrets.GITHUB_TOKEN }}" in download
    assert "repository: ${{ github.repository }}" in download
    assert "run-id: ${{ inputs.restore_run_id }}" in download
    assert "path: restore-provenance-download" in download


def test_migration_rehearsal_validates_downloaded_restore_provenance():
    workflow = Path(
        ".github/workflows/g01-08-restored-db-migration-rehearsal.yml"
    ).read_text(encoding="utf-8")

    validation = workflow.split(
        "- name: Validate downloaded restore provenance", 1
    )[1].split("- name: Set up Python", 1)[0]

    assert 'rglob("restore.txt")' in validation
    assert '"target_confirmation": "g01-restore-test"' in validation
    assert '"project_id": "wild-credit-40100572"' in validation
    assert '"branch_id": "br-dry-bird-b3yvt07f"' in validation
    assert '"branch_name": "g01-restore-test"' in validation
    assert 'values.get("endpoint_host")' in validation
    assert "backup_object_key" in validation
    assert "migration-rehearsal-artifacts/restore-provenance.txt" in validation
    assert 'if not re.fullmatch(r"[0-9]+", run_id)' in validation
    assert '"restore_run_id": run_id' in validation
    assert '"baseline_revision": "a8c4e2f6b1d3"' in validation
    assert '"target_revision": "e2f4a6b8c0d1"' in validation
    assert "Restore provenance conflicts with expected" in validation
    assert 'provenance_text += f"' in validation
    assert 'provenance_text += "' in validation
    assert "provenance_text" in validation


def test_migration_rehearsal_still_requires_fresh_restore_provenance():
    workflow = Path(
        ".github/workflows/g01-08-restored-db-migration-rehearsal.yml"
    ).read_text(encoding="utf-8")

    metadata = workflow.split(
        "- name: Verify fresh restore run and artifact metadata", 1
    )[1].split("- name: Download restore provenance artifact", 1)[0]

    assert 'run.get("conclusion") != "success"' in metadata
    assert 'run.get("head_branch") != "main"' in metadata
    assert 'timedelta(hours=24)' in metadata
    assert '"neon-restore-test-provenance"' in metadata
    assert "not artifact.get(\"expired\")" in metadata
