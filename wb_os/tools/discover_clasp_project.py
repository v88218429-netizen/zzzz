#!/usr/bin/env python3
import json
import os
import pathlib
import sys
import tempfile

EXPECTED_SCRIPT_ID = "15tH3jwOa5hKJFahIyPX5AIXO7KRf1O4jusfDfPIdX6KeH_GqMUC71hNT"


def fail(message):
    print("WB_OS_DISCOVERY_FAILED: " + message, file=sys.stderr)
    sys.exit(2)


configured_id = os.environ.get("WB_OS_K2_SCRIPT_ID", EXPECTED_SCRIPT_ID).strip()
if configured_id != EXPECTED_SCRIPT_ID:
    fail("configured Script ID does not match the bound stock workbook")

base_value = os.environ.get("RUNNER_TEMP") or tempfile.gettempdir()
base = pathlib.Path(base_value).expanduser().resolve()
try:
    base.mkdir(parents=True, exist_ok=True)
    project_dir = pathlib.Path(tempfile.mkdtemp(prefix="wb-os-k2-live-", dir=str(base)))
    clasp_file = project_dir / ".clasp.json"
    clasp_file.write_text(
        json.dumps({"scriptId": EXPECTED_SCRIPT_ID, "rootDir": "."}),
        encoding="utf-8",
    )
    config = json.loads(clasp_file.read_text(encoding="utf-8"))
except Exception as error:
    fail("could not prepare a clean clasp project: " + str(error))

if config.get("scriptId") != EXPECTED_SCRIPT_ID:
    fail("prepared clasp project points at a different Script ID")

print(str(project_dir))
