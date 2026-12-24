# Keyed projection experiment — isolated, dry-only

This is a pure CommonJS library and synthetic test suite. It is not imported
by any production worker, does not call APIs or spreadsheets, does not read
credentials, and has no deployment or scheduler. No real account identifiers,
sheet locators, business facts, or private fixtures are included.

Run:

    node --test wb_worker/keyed_projection.test.cjs

## Model and adapter contract

* The adapter must supply business dates in explicit ISO YYYY-MM-DD form,
  normalized in the marketplace's agreed timezone before calling this module.
  No implicit wall clock, locale date parsing, or shifting a date by UTC offset.
  Periods are Monday-based calendar weeks and calendar months. An explicit
  lastClosed business date bounds current closed-period calculations; current
  intraday facts are not silently mixed with a closed period.
* An actual observation key is
  (marketplace, store, level, SKU-or-null, business date, metric).
  Store totals and SKU observations are separate. A SKU's orders cannot be
  added across SKU to infer unique store orders. Group unique-order counts
  likewise require an independently proved denominator; this module does not
  invent one.
* Values are observed finite numbers or explicit null with coverage missing.
  A confirmed zero is a number. Actual count and monetary source observations
  are safe integers; currency uses minor units with an explicit ISO currency
  code. Ratios are not additive. The adapter must use exact provider amounts
  where available; do not silently convert noisy spreadsheet floats or
  unsupported precision into canonical source money. Use an explicit verified
  currency conversion policy and independent parity tolerance for native readback.
* Every actual observation has immutable normalized source identity, a monotonic
  nonnegative sequence, and UTC observedAt with milliseconds. The same source
  version means the same payload. Sequence is assigned by the source ingestion
  manifest, not by generating a new timestamp on each retry. A source change
  for the same key requires a reviewed adapter migration, not automatic fallback.
  Persist BOTH accepted observations and returned watermarks atomically. The
  highest seen version can be a rejected partial result: this prevents an older
  delayed version from being accepted afterwards. A missing row is not a
  deletion. A new incomplete observation cannot replace a prior complete one;
  any explicit invalidation/correction to missing belongs to a separately
  reviewed policy. Forecasts/estimates do not enter the actual fact store.
* Call buildProjectionIndex once per accepted snapshot and reuse it across
  all metric/entity/date-window queries. Buckets are indexed by exact scope and
  metric, sorted by business date, then searched by lower bound. No repeated
  normalization or unrelated scope scan in the indexed path. Aggregate
  additive amounts only. complete-only requires every expected day complete;
  observed allows a partial observed sum and emits coverage/day counts.
* costPerOrder requires observed_ad_spend (minor_currency, observed policy)
  and all_unique_orders (count, complete-only policy) with identical scope
  and window. The expense and denominator are exposed alongside coverage.
  Advertising-attributed orders are rejected as denominator. Missing/zero-order
  denominators return null; observed zero spend with real orders yields zero.
  The exact minor-per-order ratio and explicit rounded display amount are
  separate. The module does not pretend to calculate all-cart or actual
  buyout/cohort costs when their source is unavailable.
* Manual plan inputs are typed blank, number, or formula with its exact
  expression and an optional evaluated number. The adapter reads user-entered
  cells, not effective values alone. Never overwrite manual formula, blank, zero,
  input note, validation, or provenance. The pure plan projection implements
  the reviewed multiplication-only contract: weekly orders = daily plan ×
  period days; sales = orders × plan buyout; order revenue = orders × price;
  sales revenue = sales × price; COGS = sales × unit cost; profit =
  sales revenue × plan margin. Arrival and DRR input retained unchanged.
  Other financial metrics, cohort rules, margins with a different definition,
  group weighting, logistics and fees require their own exact adapter rules.
* Use diffPlans and mergeObservations to derive changed keys. Version-only
  advancement is metadata, not permission to rewrite a view. affectedPeriods
  identifies the same entity/metric's day, week and month. The adapter expands
  known, explicit dependencies (for example spend/orders to cost) without
  assuming a SKU aggregate is a store aggregate. Omitted rows are retained;
  no deletion or broad clear operation is provided.

## Adapter parity gate before any live integration

1. Read-only snapshot the exact currently used native key maps, period headers,
   current-versus-closed dates, source contracts and all protected manual input
   userEnteredValue objects. Preserve formats, notes, validations, groups,
   merged/frozen dimensions, item order, permissions, and archival history.
   Keep current books and routing unchanged.
2. Run pure projection on a private transient shadow. Compare every supported
   metric, level, SKU and matched date/period key with independently read native
   results; compare value, currency, denominator, coverage/missingness, source
   version, and explicit observed versus complete status. No blanket summing
   non-additive ratios. Do not copy data between stores. Unknowns stay unknown.
   Currency tolerances apply only to native float readback, not source minor
   unit storage. Use full parity for all production metrics, not just cost.
3. Identify the exact cells whose semantic value changed. No changes to
   unrelated keys or manual values. Verify readback after dry-run, duplicate
   repeat with zero dirty keys, delayed source/stale version, partial finance,
   late correction, current-day/closed-date boundary, SKU added, manual formula
   edit, legitimate zero, missing source and duplicate-key rejection.
4. Benchmark same-source input before/after: request count, bytes, computed
   output cells, p50/p95 collection+publication latency, timeout/retry behavior,
   source freshness, and grid allocation. Test at least two autonomous
   schedules, including date rollover, before proposing a route change.
5. No live cutover until full keyed parity and manual/format invariants are
   reviewed. One writer per store. Reconcile ambiguous write responses by
   native readback before retry. Keep original route available for rollback.
   No archive deletion or grid shrinking is implied by this experiment.

The synthetic suite covers these deterministic primitives, not the live source
adapters, identity maps, completeness of real financial data or full RNP
publication. A future adapter must prove those separately.
