import { expect, test } from '@playwright/test';
import { PublicIndexerStatusSchema } from '@primusscope/data/indexer-status';

test('production collector publishes fresh Finance and Network data', async ({ request }) => {
  test.setTimeout(60_000);
  const response = await request.get('/api/v1/status/indexer', { timeout: 40_000 });
  expect(response.status(), 'Indexer status HTTP response').toBe(200);
  const status = PublicIndexerStatusSchema.parse(await response.json());
  expect(status.storage, 'Production serving storage').toBe('hosted_blob');
  expect(status.publication, 'Retained publication availability').toBe('available');
  expect(status.recovery, 'Production should serve the active publication').toBeUndefined();
  expect(status.collectorFailure ?? null, 'Collector publication failure').toBeNull();
  expect(status.domains.map(domain => domain.domain).sort()).toEqual(['finance', 'network']);

  const unhealthy = status.domains.filter(domain => {
    const sourceLag = domain.sourceAsOf ? Date.parse(domain.sourceAsOf) - Date.parse(domain.toTime) : Infinity;
    return domain.stale || domain.quarantined || !domain.lastSuccessAt
      || domain.lastOutcome === 'failed' || sourceLag > 90 * 60_000;
  }).map(domain => ({
    domain: domain.domain,
    stale: domain.stale,
    quarantined: domain.quarantined,
    lastAttemptAt: domain.lastAttemptAt,
    coverageThrough: domain.toTime,
    knownFinalizedHeadAt: domain.sourceAsOf,
    lagBlocks: domain.lagBlocks,
    error: domain.lastErrorCode,
  }));
  expect(unhealthy, 'Check collector logs for the stale, failed or lagging source below').toEqual([]);
});
