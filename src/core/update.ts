import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const PACKAGE_NAME = '@alexlaway/casemanager';
export const INSTALL_COMMAND = `npm install -g ${PACKAGE_NAME}`;

export function getCurrentVersion(): string {
  try {
    const raw = readFileSync(new URL('../../package.json', import.meta.url), 'utf8');
    return (JSON.parse(raw) as { version?: string }).version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

/** Minimal semver comparison for dotted versions with an optional prerelease suffix. Returns <0, 0, >0 like a comparator. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const [core, prerelease] = v.split('+')[0]!.split('-', 2);
    return {
      parts: core!.split('.').map((p) => Number.parseInt(p, 10) || 0),
      prerelease: prerelease ? prerelease.split('.') : null,
    };
  };
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.parts.length, pb.parts.length);
  for (let i = 0; i < len; i += 1) {
    const diff = (pa.parts[i] ?? 0) - (pb.parts[i] ?? 0);
    if (diff !== 0) return diff;
  }
  // Equal cores: a plain release outranks a prerelease of the same version.
  if (pa.prerelease === null && pb.prerelease === null) return 0;
  if (pa.prerelease === null) return 1;
  if (pb.prerelease === null) return -1;
  const plen = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < plen; i += 1) {
    const xa = pa.prerelease[i];
    const xb = pb.prerelease[i];
    if (xa === undefined) return -1;
    if (xb === undefined) return 1;
    const na = /^\d+$/.test(xa) ? Number(xa) : null;
    const nb = /^\d+$/.test(xb) ? Number(xb) : null;
    if (na !== null && nb !== null && na !== nb) return na - nb;
    if (na !== null && nb === null) return -1;
    if (na === null && nb !== null) return 1;
    if (na === null && nb === null && xa !== xb) return xa < xb ? -1 : 1;
  }
  return 0;
}

export interface UpdateCache {
  checkedAt: string;
  latestVersion: string;
}

export function defaultCachePath(): string {
  return process.env.CASEMANAGER_UPDATE_CACHE ?? join(homedir(), '.casemanager', 'update-check.json');
}

function readCache(cachePath: string): UpdateCache | null {
  try {
    if (!existsSync(cachePath)) return null;
    const parsed = JSON.parse(readFileSync(cachePath, 'utf8')) as Partial<UpdateCache>;
    if (typeof parsed.checkedAt !== 'string' || typeof parsed.latestVersion !== 'string') return null;
    if (Number.isNaN(Date.parse(parsed.checkedAt))) return null;
    return { checkedAt: parsed.checkedAt, latestVersion: parsed.latestVersion };
  } catch {
    return null;
  }
}

function writeCache(cachePath: string, cache: UpdateCache): void {
  try {
    mkdirSync(dirname(cachePath), { recursive: true });
    writeFileSync(cachePath, `${JSON.stringify(cache, null, 2)}\n`, 'utf8');
  } catch {
    // Cache is best-effort: a read-only home dir must not break the tool.
  }
}

async function fetchLatestFromRegistry(): Promise<string> {
  const url =
    process.env.CASEMANAGER_UPDATE_REGISTRY_URL ?? `https://registry.npmjs.org/${encodeURIComponent(PACKAGE_NAME)}/latest`;
  const response = await fetch(url, {
    signal: AbortSignal.timeout(3000),
    headers: { accept: 'application/json', connection: 'close' },
  });
  if (!response.ok) throw new Error(`Registry responded ${response.status}`);
  const body = (await response.json()) as { version?: unknown };
  if (typeof body.version !== 'string' || body.version.length === 0) {
    throw new Error('Registry response had no version');
  }
  return body.version;
}

export type FetchLatestVersion = () => Promise<string>;

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  checkedAt: string | null;
  fromCache: boolean;
  error: string | null;
}

/**
 * Check the npm registry for a newer version. Results are cached on disk
 * (default ~/.casemanager/update-check.json); with maxAgeMs the cache is used
 * while fresh, with force it is always re-fetched. Network failures never
 * throw - they fall back to whatever the cache holds.
 */
export async function checkForUpdate(
  opts: {
    fetchLatest?: FetchLatestVersion;
    cachePath?: string;
    now?: Date;
    maxAgeMs?: number;
    force?: boolean;
  } = {},
): Promise<UpdateCheckResult> {
  const currentVersion = getCurrentVersion();
  const cachePath = opts.cachePath ?? defaultCachePath();
  const now = opts.now ?? new Date();
  const maxAgeMs = opts.maxAgeMs ?? 24 * 60 * 60 * 1000;
  const cache = readCache(cachePath);

  const fromCache = (c: UpdateCache): UpdateCheckResult => ({
    currentVersion,
    latestVersion: c.latestVersion,
    updateAvailable: compareVersions(c.latestVersion, currentVersion) > 0,
    checkedAt: c.checkedAt,
    fromCache: true,
    error: null,
  });

  if (cache && !opts.force && now.getTime() - Date.parse(cache.checkedAt) <= maxAgeMs) {
    return fromCache(cache);
  }

  try {
    const latestVersion = await (opts.fetchLatest ?? fetchLatestFromRegistry)();
    const fresh: UpdateCache = { checkedAt: now.toISOString(), latestVersion };
    writeCache(cachePath, fresh);
    return {
      currentVersion,
      latestVersion,
      updateAvailable: compareVersions(latestVersion, currentVersion) > 0,
      checkedAt: fresh.checkedAt,
      fromCache: false,
      error: null,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (cache) return { ...fromCache(cache), error: message };
    return {
      currentVersion,
      latestVersion: null,
      updateAvailable: false,
      checkedAt: null,
      fromCache: false,
      error: message,
    };
  }
}
