import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkForUpdate, compareVersions, getCurrentVersion } from '../src/core/update.ts';

function cachePathInTemp(): string {
  return join(mkdtempSync(join(tmpdir(), 'casemanager-update-')), 'update-check.json');
}

test('compareVersions orders releases and prereleases', () => {
  assert.equal(compareVersions('0.1.0', '0.1.0'), 0);
  assert.ok(compareVersions('0.1.1', '0.1.0') > 0);
  assert.ok(compareVersions('0.1.0', '0.2.0') < 0);
  assert.ok(compareVersions('1.0.0', '0.99.99') > 0);
  assert.ok(compareVersions('1.0.0-alpha', '1.0.0') < 0);
  assert.ok(compareVersions('1.0.0', '1.0.0-alpha') > 0);
  assert.ok(compareVersions('1.0.0-alpha.1', '1.0.0-alpha.beta') < 0);
  assert.equal(compareVersions('1.0.0+build5', '1.0.0'), 0);
  assert.ok(compareVersions('0.1', '0.1.0') === 0);
});

test('checkForUpdate fetches fresh, reports availability and writes the cache', async () => {
  const cachePath = cachePathInTemp();
  const now = new Date('2026-12-14T10:00:00.000Z');
  let calls = 0;
  const result = await checkForUpdate({
    cachePath,
    now,
    force: true,
    fetchLatest: async () => {
      calls += 1;
      return '99.0.0';
    },
  });
  assert.equal(calls, 1);
  assert.equal(result.currentVersion, getCurrentVersion());
  assert.equal(result.latestVersion, '99.0.0');
  assert.equal(result.updateAvailable, true);
  assert.equal(result.fromCache, false);
  assert.ok(existsSync(cachePath));
  assert.deepEqual(JSON.parse(readFileSync(cachePath, 'utf8')), { checkedAt: '2026-12-14T10:00:00.000Z', latestVersion: '99.0.0' });
});

test('checkForUpdate uses a fresh cache without fetching', async () => {
  const cachePath = cachePathInTemp();
  writeFileSync(cachePath, JSON.stringify({ checkedAt: '2026-12-14T09:00:00.000Z', latestVersion: '99.0.0' }), 'utf8');
  let calls = 0;
  const result = await checkForUpdate({
    cachePath,
    now: new Date('2026-12-14T10:00:00.000Z'),
    maxAgeMs: 24 * 60 * 60 * 1000,
    fetchLatest: async () => {
      calls += 1;
      return '1.0.0';
    },
  });
  assert.equal(calls, 0);
  assert.equal(result.fromCache, true);
  assert.equal(result.latestVersion, '99.0.0');
  assert.equal(result.updateAvailable, true);
});

test('checkForUpdate falls back to a stale cache when the registry is unreachable', async () => {
  const cachePath = cachePathInTemp();
  writeFileSync(cachePath, JSON.stringify({ checkedAt: '2026-12-01T09:00:00.000Z', latestVersion: '88.0.0' }), 'utf8');
  const result = await checkForUpdate({
    cachePath,
    now: new Date('2026-12-14T10:00:00.000Z'),
    fetchLatest: async () => {
      throw new Error('network down');
    },
  });
  assert.equal(result.fromCache, true);
  assert.equal(result.latestVersion, '88.0.0');
  assert.equal(result.updateAvailable, true);
  assert.match(result.error ?? '', /network down/);
});

test('checkForUpdate reports no latest version (but does not throw) when offline without a cache', async () => {
  const result = await checkForUpdate({
    cachePath: cachePathInTemp(),
    fetchLatest: async () => {
      throw new Error('offline');
    },
  });
  assert.equal(result.latestVersion, null);
  assert.equal(result.updateAvailable, false);
  assert.match(result.error ?? '', /offline/);
});
