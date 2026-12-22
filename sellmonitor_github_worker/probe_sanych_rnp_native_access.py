"""One dedicated Apps Script deployment. No Sheets writes are made by this release."""
import hashlib
import json
import os
from pathlib import Path
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, date
from zoneinfo import ZoneInfo

ROOT = Path("sellmonitor_github_worker")


def call(url, method="GET", token=None, payload=None, form=None):
    data = None
    headers = {"Accept":"application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    if payload is not None:
        data = json.dumps(payload).encode()
        headers["Content-Type"] = "application/json"
    if form is not None:
        data = urllib.parse.urlencode(form).encode()
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    request = urllib.request.Request(url, data=data, method=method, headers=headers)
    with urllib.request.urlopen(request, timeout=30) as resp:
        return json.load(resp)


def oauth(config):
    def pick(value, *names):
        if isinstance(value, dict):
            for name in names:
                if isinstance(value.get(name), str) and value[name]:
                    return value[name]
        return ""
    tokens = config.get("tokens") or {}
    pool = list(tokens.values()) if isinstance(tokens, dict) else list(tokens)
    settings = list((config.get("oauthClients") or {}).values()) if isinstance(config.get("oauthClients"),dict) else []
    default_oauth = config.get("oauthClientSettings") or config.get("oauth2ClientSettings") or {}
    installed_oauth = ((config.get("credentials") or {}).get("installed") or {})
    for item in pool:
        refresh = pick(item,"refresh_token","refreshToken")
        source = [item, item.get("oauthClientSettings") or {}, default_oauth, installed_oauth, config, *settings]
        ids = [(pick(x,"client_id","clientId"),pick(x,"client_secret","clientSecret")) for x in source]
        for client, secret in dict.fromkeys(ids):
            if refresh and client and secret:
                try:
                    result = call("https://oauth2.googleapis.com/token", "POST", form={
                        "grant_type":"refresh_token","client_id":client,"client_secret":secret,"refresh_token":refresh,
                    })
                    if result.get("access_token"):
                        return result["access_token"]
                except (OSError, ValueError):
                    pass
        access = pick(item,"access_token","accessToken")
        if access:
            return access
    raise RuntimeError("CLASPRC_ACCESS_TOKEN_UNAVAILABLE")


def main():
    phase="oauth"
    try:
        config=json.loads(os.environ["CLASPRC_JSON"])
        credential=oauth(config)
        phase="sheets"
        worker=(ROOT/"SELLMONITOR_GITHUB_WORKER.gs").read_text(encoding="utf-8")
        book=re.search(r"sanych_wb:\{name:'Саныч',id:'([A-Za-z0-9_-]+)'\}",worker).group(1)
        got=call("https://sheets.googleapis.com/v4/spreadsheets/"+book+"?fields=spreadsheetId",token=credential)
        if got.get("spreadsheetId")!=book:
            raise RuntimeError("invalid scope verification")
        print("::notice title=Native Sheets direct access::READ_PROBE_PASS",flush=True)
    except urllib.error.HTTPError as error:
        print(f"::error title=Native Sheets direct access::{phase}:HTTP_{error.code}",flush=True)
        raise SystemExit(1) from None
    except Exception as error:
        print(f"::error title=Native Sheets direct access::{phase}:{type(error).__name__}",flush=True)
        raise SystemExit(1) from None

if __name__=="__main__":
    main()
