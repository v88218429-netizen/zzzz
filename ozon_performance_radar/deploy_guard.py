"""Decide whether a successful common worker deployment changed Ozon Performance.
Manual/scheduled runs bypass this guard in the workflow. No credentials needed.
"""
import argparse
import pathlib
import subprocess

WORKER = "sellmonitor_github_worker/SELLMONITOR_GITHUB_WORKER.gs"
BEGIN = "// BEGIN OZON_LIGHT_PERFORMANCE_V1"
END = "// END OZON_LIGHT_PERFORMANCE_V1"
RELEVANT = {
    "ozon_performance_radar/worker.py",
    "sellmonitor_github_worker/patch_ozon_sku_stats.py",
    ".github/workflows/ozon-performance-probe.yml",
}

def section(source):
    if BEGIN not in source and END not in source:
        return None
    if source.count(BEGIN) != 1 or source.count(END) != 1 or source.index(BEGIN) >= source.index(END):
        raise ValueError("ambiguous Ozon Performance section")
    return source.split(BEGIN, 1)[1].split(END, 1)[0]

def dispatch(source):
    return tuple(line.strip() for line in source.splitlines()
                 if "ozPerfLightPublish_(body," in line or
                 ("action === 'publish_ozon_performance_daily'" in line and "action === 'publish_ozon_performance_sku_daily'" in line))

def relevant(paths, before, after, message):
    if "[ozon-performance]" in message.lower():
        return True
    if set(paths) & RELEVANT:
        return True
    if WORKER not in paths:
        return False
    return section(before) != section(after) or dispatch(before) != dispatch(after)

def git(*args):
    return subprocess.check_output(["git", *args], text=True, stderr=subprocess.DEVNULL)

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--head", default="HEAD")
    args = parser.parse_args()
    try:
        # Merge commits are compared against previous default-branch state.
        parent = git("rev-parse", args.head + "^1").strip()
        paths = git("diff", "--name-only", parent, args.head).splitlines()
        message = git("show", "-s", "--format=%B", args.head)
        before = git("show", parent + ":" + WORKER) if WORKER in paths else ""
        after = git("show", args.head + ":" + WORKER) if WORKER in paths else ""
        print("true" if relevant(paths, before, after, message) else "false")
    except (subprocess.CalledProcessError, ValueError):
        # Fail closed for unrelated/unknown deploy; normal schedule remains.
        print("false")

if __name__ == "__main__":
    main()
