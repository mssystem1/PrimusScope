# Production analytics QA

The November 28 Network audit found that fixture UI checks had passed while
production retained only November 17 onward. A 7-day comparison needs two
adjacent 7-day windows; a 30-day comparison needs two adjacent 30-day windows.
Those production data requirements were missing from the earlier release checks.

## Release checks

| Layer | What is checked |
| --- | --- |
| Unit | Equal adjacent windows, coverage gating, ten Network metrics, case-insensitive task identity, cohort cutoffs, percentage-point changes, empty cohorts, and per-event source provenance |
| Fixture E2E | Shared Finance/Network comparison layout, loading feedback, keyboard and mobile flows, CSV values and accessibility |
| Production collector | Active Blob publication, successful runs, healthy source status and coverage within 90 minutes of the last known finalized head for both domains |
| Production Network E2E | Complete current and prior 7D/30D coverage; ten metrics; cohort/rate/latency reconciliation; raw archive CSV provider identity; comparison CSV calculation basis; desktop/mobile accessibility |
| Production Finance E2E | Complete 7D/30D route, flow and stock history; APY lookbacks without gaps; exact current/prior/delta arithmetic; eight shared-strategy metric rows and CSV values; U/eU and USDT/eUSDT routes; desktop/mobile accessibility |
| Historical reference | An October 1 task and its exact transaction, log position and block hash, verified against Sentio and PublicNode |
| Capacity | Real recovered dataset through publication encoding/decoding and the hosted collector; shared frozen web reads and a 4 GB collector allocation |

The read-only [Production analytics QA workflow](../.github/workflows/production-qa.yml)
runs after successful application checks, every 12 hours, and on manual dispatch.
Failures retain Playwright screenshots, traces and reports for seven days. It
uses public endpoints and requires no application credential or paid data API.

Run against production:

```sh
E2E_DATA_MODE=blob E2E_BASE_URL=https://primus-scope.vercel.app \
  npx playwright test tests/e2e/production-health.spec.ts \
    tests/e2e/network-production.spec.ts tests/e2e/finance-production.spec.ts
```

The collector check reports each affected source, its coverage and error code.
The browser checks still run when collection is stale. They reconcile each CSV
with the page that exported it, check exact decimal arithmetic and compare
against API values when the snapshot IDs agree. A publication between the API
and page reads can legitimately change the numbers.

## Archive admission

The Network backfill covers contiguous, non-truncated 1,000-block RPC windows.
Every retained event is decoded with the registered ABI, has a source identity,
and passes range, timestamp, duplicate and block-hash consistency checks.
Every window has verified boundary headers. Each nonempty window has a
deterministic sampled transaction checked against its receipt and block header;
the initial recovery pass also checked receipts for 2,988 events individually.
This is sampled receipt auditing, not receipt verification of every archived event
or a cryptographic completeness proof of the RPC provider.

The October 8 implementation change at blocks 52,333,881–52,334,017 was examined
separately. Unfiltered logs for the interval contain its upgrade events and no
task events. Boundary storage slots and code hashes establish the rollback to
the pinned implementation at block 52,334,018. Upgrade receipts are checked
individually. Coverage is not advanced past an unexplained implementation change.

The fenced publisher rejects gaps, conflicting observations, incomplete overlap,
wrong contracts and unregistered sources. It preserves Finance, SDK data,
existing Network identities and the current collector head. The archive source
must explicitly declare Base chain ID 8453. No Neon read or export is involved.

See the [historical reference](../data/quality/network-history-canary.json),
[history reducer](../apps/worker/src/network-history.ts),
[production checks](../tests/e2e/network-production.spec.ts), and
[Blob architecture](BLOB_RECOVERY.md).

The recovered dataset has approximately 240,000 Network events, 140 MB expanded
and 25 MB of compressed archive parts. Its full collector profile peaked at
2.32 GiB RSS, so the collector uses Vercel's 4 GB performance allocation on the
existing plan. Web rendering shares frozen validated snapshots and normalized
repository rows to avoid copying the complete history for concurrent requests.
Ordinary mutable library readers still receive isolated copies. Blob's bounded
processing guard is 256 MB with at most 400,000 Network events; these are
application guards, separate from the provider's storage quota.

The December 11 QA failures exposed both stale collection and comparison tests
that sometimes read different snapshots. Vercel killed hourly collectors for
memory exhaustion while the retained publication was still within its byte and
event limits. The in-memory SQLite reducer now stages only this run's new
events. The collector appends them to the leased history and validates the
complete publication before updating the Blob manifest. A replay with
239,975 retained Network events completed in 24 seconds at 1.31 GiB peak RSS
with simulated chain reads and Blob transport. Phase timing and RSS now appear
in the hosted collector logs.

Blob lease admission retries one failed cold archive read before any lease or
domain work is committed. Verified immutable parts can be reused on that retry;
there is no retry of already committed domain work. A regression test checks
that both domains run once and the publication is written once.

## Measurement meaning

Network comparisons group traffic, request coverage, first-report latency and
protocol activity. Cohort statistics use requests created inside each window
and matching reports observed by that window's end. Late reports do not
retroactively improve the preceding period. A report is not a native SUCCESS
state or a cryptographic verification result. A request without a report is
not an established failure. Empty cohorts display their missing sample reason;
covered zero activity remains zero.

Comparison CSVs identify event totals, request-cohort statistics and latency
distributions separately. Raw event CSVs link each row to the provider recorded
on that event. Supplemental archive sources identify the combined scopes they
contribute to; those scopes do not claim independently measured coverage or
freshness for the archive provider.
