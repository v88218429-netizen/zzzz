"""Resolve a pinned narrow Sanych deployment via existing Apps Script authorization."""
import json
import os
from pathlib import Path
import re
import sys

sys.path.append(str(Path(__file__).resolve().parents[1] / "sellmonitor_github_worker"))
from sanych_rnp_owner_auth import oauth, call


def find():
    explicit = os.environ.get("WEBAPP_DEPLOYMENT_ID", "").strip()
    if explicit:
        return explicit
    config_path = Path(__file__).resolve().parents[1] / ".github/workflows/sellmonitor-github-deploy.yml"
    text = config_path.read_text(encoding="utf-8")
    project = re.search(r'(?m)^\s+SCRIPT_ID: "([A-Za-z0-9_-]+)"$', text).group(1)
    stable = re.search(r"(?m)^\s+WEBAPP_DEPLOYMENT_ID: ([A-Za-z0-9_-]+)", text).group(1)
    token = oauth(json.loads(os.environ["CLASPRC_JSON"]))
    page_url = "https://script.googleapis.com/v1/projects/" + project + "/deployments"
    try:
        data = call(page_url, token=token)
    except OSError as error:
        raise RuntimeError("Scoped Apps Script deployment lookup unavailable") from error
    if data.get("nextPageToken"):
        raise RuntimeError("Unexpected deployment list pagination")
    candidates, bounded = [], []
    for deploy in data.get("deployments", ()):
        d_id = deploy.get("deploymentId")
        label = (deploy.get("deploymentConfig") or {}).get("description")
        if d_id and d_id != stable:
            if label == "Sanych RNP only authenticated cloud publishing":
                candidates.append(d_id)
            elif label == "Sanych RNP bounded v2 authenticated publishing":
                bounded.append(d_id)
    if bounded and os.environ.get('SANYCH_RNP_BOUNDED_ALIAS_VERIFIED') == '1':
        candidates = bounded
    if len(candidates) != 1:
        raise RuntimeError("Verified scoped Apps Script route not found uniquely")
    return candidates[0]
