/**
 * Session TTL journal (review R32 / Neon P1-3).
 *
 * Why this exists at all: the keeper can only refresh a session *reactively* today, because nobody
 * knows how long an AWS Quick browser session actually lives. The plan for a proactive refresh
 * ("renew at T-10 min") is blocked on that number, and guessing it is actively harmful — too early
 * burns quota and looks more bot-like to the WAF, too late is useless.
 *
 * What makes the number hard: a turn only reveals the session is dead *sometime after* it died. The
 * honest measurement is an interval:
 *
 *     t0        = cookieHarvestedAt        (a cookie was imported)
 *     tLastOk   = last successful turn      (session was definitely alive here)
 *     tFail     = first auth failure        (session was definitely dead here)
 *
 * So `ttlLowerMin = tLastOk - t0` and `ttlUpperMin = tFail - t0`, and `blindGapMin = tFail - tLastOk`
 * says how much of that interval is actually unknown. Samples with a huge gap are the machine having
 * been idle for a day — they say nothing about the TTL and must not be mixed in (Neon's point).
 *
 * Append-only JSONL on purpose:
 *  - stdout log is truncated at every boot (>5 MB, `truncateOversizedLogs`), so samples would vanish
 *    exactly when there are enough of them to matter;
 *  - one line per event means a crash cannot corrupt earlier samples;
 *  - no secrets: accountId, timestamps and counts only. Never the cookie, never the wsUrl.
 */
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';

export const TTL_JOURNAL_FILE = 'ttl-events.jsonl';
/** Caps so a runaway loop cannot fill the disk; the journal is a measurement tool, not an audit log. */
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_SAMPLES_IN_MEMORY = 500;

/**
 * Where an auth failure was observed. Kept separate because they measure different things:
 * `ws` failures implicate the socket URL (`mbtc`), `http` failures implicate the cookie itself.
 * @typedef {'http' | 'ws'} AuthPhase
 */

/**
 * @param {{
 *   dataDir?: string|null,
 *   now?: () => number,
 *   appendFile?: (file: string, text: string) => Promise<void>,
 *   mkdir?: (dir: string, opts: object) => Promise<any>,
 *   stat?: (file: string) => Promise<{ size: number }>,
 *   readFile?: (file: string, enc: string) => Promise<string>,
 * }} [options]
 */
export function createTtlJournal({
  dataDir = null,
  now = Date.now,
  appendFile = (file, text) => fs.appendFile(file, text, { mode: 0o600 }),
  mkdir = (dir, opts) => fs.mkdir(dir, opts),
  stat = (file) => fs.stat(file),
  readFile = (file) => fs.readFile(file, 'utf8'),
  maxBytes = MAX_FILE_BYTES,
  // §25.7 (V5): the WRITE path is off by default and the gateway passes the operator's env decision.
  // It stays in the module (and default-on here) so the mechanism keeps its tests; only production
  // wiring defaults to "do not grow the file". See `readTtlJournalOptions` in `src/server.mjs`.
  enabled = true,
  disabledReason = null,
} = {}) {
  const file = dataDir ? path.join(dataDir, TTL_JOURNAL_FILE) : null;
  /** In-memory mirror so `/admin/api/models` can summarize without reading the file every time. */
  const samples = [];
  let writes = 0;
  let writeErrors = 0;
  let rotated = false;

  const minutes = (from, to) => {
    if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
    return Math.round(((to - from) / 60_000) * 10) / 10;
  };

  /**
   * Record one auth failure. `lastSuccessAt` must come from memory (the caller's runtime state) so
   * that recording an event never requires a disk write on the request path (Neon: no vault write
   * per request).
   *
   * @param {{
   *   accountId: string,
   *   phase: AuthPhase,
   *   errorStatus?: number|string|null,
   *   cookieHarvestedAt?: number|null,
   *   wsUpdatedAt?: number|null,
   *   lastSuccessAt?: number|null,
   *   firstAuthErrorAt?: number|null,
   * }} event
   * @returns {Promise<{written: boolean, sample: object|null}>}
   */
  async function recordAuthFailure({
    accountId,
    phase = 'http',
    errorStatus = null,
    cookieHarvestedAt = null,
    wsUpdatedAt = null,
    lastSuccessAt = null,
    firstAuthErrorAt = null,
  } = {}) {
    if (!accountId) return { written: false, sample: null };
    const at = now();
    const sample = {
      event: 'auth_failure',
      at,
      atIso: new Date(at).toISOString(),
      accountId: String(accountId).slice(0, 64),
      phase: phase === 'ws' ? 'ws' : 'http',
      errorStatus: errorStatus === null || errorStatus === undefined ? null : String(errorStatus).slice(0, 16),
      // t0: when the cookie that just failed was harvested.
      cookieHarvestedAt: Number.isFinite(cookieHarvestedAt) ? cookieHarvestedAt : null,
      // When the socket URL was last replaced — a ws failure right after a ws-only update is a
      // different story from a cookie that aged out.
      wsUpdatedAt: Number.isFinite(wsUpdatedAt) ? wsUpdatedAt : null,
      // Lower bound: the last turn that actually worked.
      lastSuccessAt: Number.isFinite(lastSuccessAt) ? lastSuccessAt : null,
      // Upper bound: the FIRST failure since this cookie (written once).
      firstAuthErrorAt: Number.isFinite(firstAuthErrorAt) ? firstAuthErrorAt : at,
      ttlLowerMin: minutes(cookieHarvestedAt, lastSuccessAt),
      ttlUpperMin: minutes(cookieHarvestedAt, Number.isFinite(firstAuthErrorAt) ? firstAuthErrorAt : at),
      // How much of the interval is blind: small ⇒ the sample pins the TTL down.
      blindGapMin: minutes(lastSuccessAt, Number.isFinite(firstAuthErrorAt) ? firstAuthErrorAt : at),
    };
    samples.push(sample);
    if (samples.length > MAX_SAMPLES_IN_MEMORY) samples.shift();

    // Memory-only when disabled: the sample is still visible for the current process, but nothing is
    // appended to disk. An existing file is NOT touched or removed — those rows are the historical
    // evidence that the upstream TTL question is still open (HANDOFF §25.7).
    if (!file || !enabled) return { written: false, sample };
    try {
      await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      // One rename at the ceiling instead of per-write bookkeeping: the journal is cheap, but an
      // unbounded file on a machine that runs for months is not.
      if (!rotated) {
        const info = await stat(file).catch(() => null);
        if (info && info.size > maxBytes) {
          await fs.rename(file, `${file}.1`).catch(() => {});
          rotated = true;
        }
      }
      await appendFile(file, `${JSON.stringify(sample)}\n`);
      writes += 1;
      return { written: true, sample };
    } catch {
      writeErrors += 1;
      return { written: false, sample };
    }
  }

  /**
   * Read samples back and summarize the TTL evidence. `maxBlindGapMin` filters out "the machine was
   * idle overnight" samples, which is the whole point of recording `blindGapMin` (Neon P1-3).
   */
  async function summarize({ maxBlindGapMin = 15, readLimit = 5_000 } = {}) {
    let rows = samples.slice();
    if (file) {
      const raw = await readFile(file).catch(() => '');
      const parsed = [];
      for (const line of String(raw).split('\n')) {
        const text = line.trim();
        if (!text) continue;
        try {
          parsed.push(JSON.parse(text));
        } catch {
          /* a torn line from a crash is expected; skip it */
        }
      }
      if (parsed.length > 0) rows = parsed.slice(-readLimit);
    }
    const usable = rows.filter((row) => typeof row.blindGapMin === 'number' && row.blindGapMin <= maxBlindGapMin);
    const lowers = usable.map((r) => r.ttlLowerMin).filter((v) => typeof v === 'number').sort((a, b) => a - b);
    const uppers = usable.map((r) => r.ttlUpperMin).filter((v) => typeof v === 'number').sort((a, b) => a - b);
    const pick = (arr, q) => (arr.length ? arr[Math.min(arr.length - 1, Math.floor(arr.length * q))] : null);
    return {
      file: file ? path.basename(file) : null,
      samples: rows.length,
      usableSamples: usable.length,
      excludedByGap: rows.length - usable.length,
      maxBlindGapMin,
      ttl: {
        lowerMin: { p50: pick(lowers, 0.5), p90: pick(lowers, 0.9), max: lowers.length ? lowers[lowers.length - 1] : null },
        upperMin: { p50: pick(uppers, 0.5), p90: pick(uppers, 0.9), max: uppers.length ? uppers[uppers.length - 1] : null },
      },
      // 10–15 usable samples is the bar Neon set before a proactive threshold can be chosen.
      enoughToDecide: usable.length >= 10,
      // Why 0 usable samples is expected rather than a bug (§25.7): `lastSuccessAt` lives in an
      // in-memory Map and resets on every restart, so `blindGapMin` is null and every sample is
      // filtered out. Until that is fixed (the proactive-refresh round), writing more rows only grows
      // a file nobody can read.
      writeEnabled: enabled,
      writeDisabledReason: enabled ? null : (disabledReason ?? 'TTL journal writes are disabled'),
      writes,
      writeErrors,
      recent: rows.slice(-10),
    };
  }

  return { recordAuthFailure, summarize, file, enabled, reset: () => { samples.length = 0; rotated = false; } };
}

export const __testing = { MAX_FILE_BYTES, MAX_SAMPLES_IN_MEMORY, fsSync };
