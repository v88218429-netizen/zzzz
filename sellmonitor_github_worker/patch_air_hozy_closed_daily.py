"""Offline-only opt-in replay patch for AIR/Hozy WB Inner Finance.

Produces candidate source on stdout; never reads OAuth, writes Google Sheets,
deploys Apps Script, modifies HEAD, or enables the two flags. Exact live
worker version needs independent matching before deployment review.
"""
from pathlib import Path
import argparse
import re
import sys

MARK = "WB_AIR_HOZY_CLOSED_DAILY_REPLAY_V1"
ENTRY = "function sellmonitorGithubMaybeSyncInnerFinance_(cfg,cc) {"
ROUTE = r"""  /* WB_AIR_HOZY_CLOSED_DAILY_REPLAY_V1 */
  var airReplayIdentity = cfg.storeId === 'air_wb' && String(cfg.accountId) === '9562' && cfg.shopKey === 'aa';
  var hozyReplayIdentity = cfg.storeId === 'hozyayushka_wb' && String(cfg.accountId) === '27179' && cfg.shopKey === 'yv';
  var exactClosedReplay = (airReplayIdentity && props.getProperty('SMC_AIR_INNER_CLOSED_DAILY_REPLAY_V1') === 'true') ||
    (hozyReplayIdentity && props.getProperty('SMC_HOZY_INNER_CLOSED_DAILY_REPLAY_V1') === 'true');
  function wbScopedInnerReportDueAtMs_(d) {
    // ISO date keys are in Moscow; this is 00:00 of the following local day.
    // Leave the incumbent rule unchanged for open or disallowed dates/stores.
    if (exactClosedReplay && /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= cutoff) {
      return Date.parse(d + 'T21:00:00Z');
    }
    return sellmonitorGithubInnerWeeklyReportDueAtMs_(d);
  }
"""
STRICT_FRESHNESS = """    if (exactClosedReplay && !partial) {
      // Never mark an incomplete response FACTUAL merely because its HTTP call succeeded.
      var requiredClosedCategories = ['products','orders','postaggregated_orders','stocks',
        'financial_operations','financial_report_rows','wb_expenses','postaggregated_expenses'];
      partial = dateKey > cutoff || !requiredClosedCategories.every(function(name) {
        return sellmonitorGithubInnerCategoryFresh_(freshness,name);
      });
    }
"""


def substitute_one(body, old, new, name):
    if body.count(old) != 1:
        raise ValueError(f"{name}: expected one anchor, found {body.count(old)}")
    return body.replace(old, new, 1)


def candidate(source):
    if source.count(ENTRY) != 1:
        raise ValueError("unexpected worker function count")
    start = source.index(ENTRY)
    next_fn = re.search(r"^function\s+", source[start + len(ENTRY):], flags=re.M)
    if not next_fn:
        raise ValueError("could not isolate exact replay function")
    stop = start + len(ENTRY) + next_fn.start()
    original = source[start:stop]
    if MARK in original:
        if original.count(MARK) != 1 or original.count("var exactClosedReplay =") != 1:
            raise ValueError("ambiguous existing patch")
        return source
    cutoff = "  var cutoff = Utilities.formatDate(new Date(Date.now() - 86400000),'Europe/Moscow','yyyy-MM-dd');"
    per_date = "var sanychPerDate = cfg.storeId === 'sanych_wb';"
    freshness = "    var productsFresh = sellmonitorGithubInnerCategoryFresh_(freshness,'products');"
    due_name = "sellmonitorGithubInnerWeeklyReportDueAtMs_("
    due_count = original.count(due_name)
    if due_count < 4 or due_count > 8:
        raise ValueError(f"unexpected report due helper count: {due_count}")
    pattern = r"var partialReplayIntervalMs = ([^;\n]+);"
    hits = re.findall(pattern, original)
    if len(hits) != 1 or not re.fullmatch(r"[a-zA-Z0-9_ ?:=.'()*+\-|&]+", hits[0]):
        raise ValueError("unexpected partial retry interval expression")
    incumbent = hits[0]
    # Normalize only function-local call sites. Helper inserts the original default.
    body = original.replace(due_name, "wbScopedInnerReportDueAtMs_(")
    body = substitute_one(body, cutoff, cutoff + "\n" + ROUTE.rstrip(), "CLOSED_DATE")
    body = substitute_one(body, per_date, "var sanychPerDate = cfg.storeId === 'sanych_wb' || exactClosedReplay;", "PER_DATE")
    body = substitute_one(body, "var partialReplayIntervalMs = " + incumbent + ";",
        "var partialReplayIntervalMs = exactClosedReplay ? 30 * 60000 : (" + incumbent + ");", "INTERVAL")
    body = substitute_one(body, freshness, STRICT_FRESHNESS + freshness, "FRESHNESS")
    if body.count(due_name) != 1:
        raise ValueError("unexpected non-scoped due calls after transform")
    return source[:start] + body + source[stop:]



PAUSE_MARK = "WB_AIR_LEGACY_CLIENT_PAUSE_V1"
PAUSE = """  /* WB_AIR_LEGACY_CLIENT_PAUSE_V1 */
  var air = SMC_INNER_FINANCE_STORES.air_wb;
  if (String(storeId || '').trim() === 'air_wb' && air &&
      air.storeId === 'air_wb' && String(air.accountId) === '9562' && air.shopKey === 'aa' &&
      String(spreadsheetId || '') === String(air.spreadsheetId || '') &&
      PropertiesService.getScriptProperties().getProperty('SMC_AIR_LEGACY_CLIENT_WRITES_PAUSED_V1') === 'true') {
    // Do not disable Clients.enabled: the OAuth callback still requires it.
    // This is reached only by the generic legacy queue, not the partition tick.
    return {
      status:'EXTERNAL_PARTITIONS_PARTIAL',state:'ACTIVE',qcStatus:'BLOCKED',
      error:'AIR legacy queue is paused for write capacity. Independent finance partitions and authorizations remain active.'
    };
  }
"""


def pause_candidate(source):
    if PAUSE_MARK in source:
        if source.count(PAUSE_MARK) != 1 or source.count("sellmonitorGithubExternalDataPlaneInfo_(item.storeId,item.spreadsheetId)") != 1:
            raise ValueError("ambiguous existing legacy-queue patch")
        return source
    caller = "sellmonitorGithubExternalDataPlaneInfo_(item.storeId)"
    callee = "function sellmonitorGithubExternalDataPlaneInfo_(storeId) {"
    source = substitute_one(source, caller,
        "sellmonitorGithubExternalDataPlaneInfo_(item.storeId,item.spreadsheetId)", "AIR_LEGACY_CALLER")
    return substitute_one(source, callee,
        "function sellmonitorGithubExternalDataPlaneInfo_(storeId,spreadsheetId) {\n" + PAUSE.rstrip(),
        "AIR_LEGACY_CALLEE")


def complete_candidate(source):
    return pause_candidate(candidate(source))

def self_test(source):
    result = complete_candidate(source)
    assert complete_candidate(result) == result
    assert result.count(PAUSE_MARK) == 1
    assert 'SMC_AIR_LEGACY_CLIENT_WRITES_PAUSED_V1' in result
    assert result.count(MARK) == 1
    assert result.count("exactClosedReplay ? 30 * 60000") == 1
    assert "cfg.storeId === 'sanych_wb' || exactClosedReplay" in result
    assert "dateKey > cutoff || !requiredClosedCategories.every" in result
    assert "String(cfg.accountId) === '9562' && cfg.shopKey === 'aa'" in result
    assert "String(cfg.accountId) === '27179' && cfg.shopKey === 'yv'" in result
    if MARK not in source:
        for bad in (source + ENTRY, source.replace("var sanychPerDate", "var preflightMissing")):
            try:
                candidate(bad)
            except ValueError:
                continue
            raise AssertionError("an unsupported source incorrectly passed")
    return "PASS: exact source, isolation/idempotency, disabled-by-default identity and freshness anchors"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Local verified immutable worker source, read-only")
    parser.add_argument("--self-test", action="store_true", help="Run offline transformation checks only")
    args = parser.parse_args()
    source = args.source.read_text(encoding="utf-8")
    if args.self_test:
        print(self_test(source))
    else:
        sys.stdout.write(complete_candidate(source))


if __name__ == "__main__":
    main()
