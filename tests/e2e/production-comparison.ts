import { readFile } from 'node:fs/promises';
import { expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import type { ComparisonGroup } from '@primusscope/data';
import { parseCsv } from './csv';

export function rawDecimal(value: string) {
  expect(value, 'Exact decimal value').toMatch(/^-?\d+(\.\d{1,18})?$/);
  const [whole, fraction = ''] = value.replace(/^-/, '').split('.');
  return (value.startsWith('-') ? -1n : 1n) * (BigInt(whole!) * 10n ** 18n + BigInt(fraction.padEnd(18, '0')));
}

export async function assertProductionComparisonCsv(
  page: Page, panel: Locator, title: string, apiSnapshot: string, groups: ComparisonGroup[], testInfo: TestInfo,
) {
  const dashboard = page.locator('.analytics-dashboard');
  const pageSnapshot = await dashboard.getAttribute('data-snapshot-id');
  expect(pageSnapshot).toMatch(/^[a-f0-9]{64}$/);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    panel.getByRole('button', { name: 'Export comparison CSV for ' + title, exact: true }).click(),
  ]);
  const [header, ...rows] = parseCsv(await readFile((await download.path())!, 'utf8'));
  const metrics = new Map(groups.flatMap(group => group.metrics.map(metric => [
    metric.label, { metric, basis: metric.basis ?? group.basis ?? 'period_totals' },
  ] as const)));
  expect(rows).toHaveLength(metrics.size);
  const field = (row: string[], name: string) => {
    const index = header.indexOf(name);
    expect(index, name + ' column').toBeGreaterThanOrEqual(0);
    return row[index]!;
  };
  const exportSnapshot = field(rows[0]!, 'snapshot_id');
  // An hourly publication can become visible in another Vercel instance between
  // the API read and page render. Check exact equality only on the same revision.
  expect([pageSnapshot, await dashboard.getAttribute('data-snapshot-id')]).toContain(exportSnapshot);
  const sameSnapshot = exportSnapshot === apiSnapshot;
  if (!sameSnapshot) testInfo.annotations.push({
    type: 'publication-rollover',
    description: 'API and page used different snapshots. Each was checked against its own values.',
  });
  const seen = new Set<string>();
  let paired = 0;
  for (const row of rows) {
    const label = field(row, 'metric');
    expect(seen.has(label), label + ' exported once').toBe(false);
    seen.add(label);
    const expected = metrics.get(label);
    expect(expected, label + ' registered metric').toBeDefined();
    const { metric, basis } = expected!;
    const current = field(row, 'current'), previous = field(row, 'previous'), delta = field(row, 'absolute_change');
    expect(field(row, 'snapshot_id')).toBe(exportSnapshot);
    expect(field(row, 'comparison_basis')).toBe(basis);
    expect(field(row, 'current_complete')).toBe('true');
    expect(field(row, 'previous_complete')).toBe('true');
    const article = panel.locator('[data-metric="' + metric.key + '"]');
    await expect(article).toHaveCount(1);
    for (const [value, selector] of [[current, '.strategy-value-current'], [previous, '.strategy-value-prior']] as const) {
      const digits = value.includes('.') ? metric.key === 'nav' ? 6 : 2 : 0;
      const display = value === '' ? metric.emptyValueLabel : new Intl.NumberFormat('en-US', {
        minimumFractionDigits: digits, maximumFractionDigits: digits, signDisplay: 'negative',
      }).format(digits ? Number(value) : BigInt(value));
      expect(display, label + ' display value').toBeDefined();
      await expect(article.locator(selector + ' strong')).toHaveText(display!);
    }
    if (current !== '' && previous !== '') {
      paired++;
      expect(rawDecimal(delta)).toBe(rawDecimal(current) - rawDecimal(previous));
    } else {
      expect(metric.emptyValueLabel, label + ' is only blank for an empty cohort').toBeDefined();
      expect(delta).toBe('');
    }
    if (sameSnapshot) {
      expect([current, previous, delta], label + ' matches API measurements').toEqual([
        metric.current ?? '', metric.previous ?? '', metric.delta ?? '',
      ]);
    }
  }
  return paired;
}
