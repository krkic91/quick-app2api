/**
 * Parse `DevTools → right-click a request → Copy → Copy as cURL (bash)`.
 *
 * Extracted from `scripts/live-acceptance.mjs` so it can be unit-tested offline:
 * copying a WS upgrade by hand is where the fresh `mbtc` gets lost, and a regex slip here is
 * invisible until AWS answers a generic 500.
 *
 * Handles the shapes Chrome/Edge/Safari actually emit:
 *   curl 'https://…' -H 'cookie: …' --compressed      (HTTPS view of a wss:// upgrade)
 *   curl "https://…" --header "cookie: …"             (double quotes, --header)
 *   curl … -b 'cookie: …'                             (-b / --cookie shorthand)
 */
export const MAX_CURL_BYTES = 256 * 1024;

const URL_SINGLE = /(?:^|\s)(?:curl\s+)?'((?:https?|wss?):\/\/[^']+)'/;
const URL_DOUBLE = /(?:^|\s)(?:curl\s+)?"((?:https?|wss?):\/\/[^"]+)"/;
const HEADER_PATTERNS = [
  /(?:-H|--header)\s+'([^:'"]+):\s*([^']*)'/g,
  /(?:-H|--header)\s+"([^:'"]+):\s*([^"]*)"/g,
];
const COOKIE_SINGLE = /(?:-b|--cookie)\s+'([^']*)'/;
const COOKIE_DOUBLE = /(?:-b|--cookie)\s+"([^"]*)"/;

/** Chrome prints the WS upgrade as `https://…`, the socket needs `wss://…`. */
export function normalizeWsUrl(raw) {
  if (!raw) return null;
  return String(raw).replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
}

/**
 * @param {string} text raw "Copy as cURL" payload
 * @returns {{ url: string|null, headers: Record<string, string>, warnings: string[] }}
 */
export function parseCurl(text) {
  const src = String(text ?? '');
  const warnings = [];

  const url = normalizeWsUrl(URL_SINGLE.exec(src)?.[1] ?? URL_DOUBLE.exec(src)?.[1] ?? null);
  if (!url) warnings.push('no URL found — copy the request again with "Copy as cURL"');

  const headers = {};
  for (const pattern of HEADER_PATTERNS) {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(src)) !== null) {
      const name = match[1].trim().toLowerCase();
      if (!name) continue;
      headers[name] = match[2].trim();
    }
  }

  // `-b 'cookie: …'` / `-b '…'`: accept both the prefix form and a bare value.
  if (!headers.cookie) {
    const rawCookie = COOKIE_SINGLE.exec(src)?.[1] ?? COOKIE_DOUBLE.exec(src)?.[1] ?? null;
    if (rawCookie) {
      headers.cookie = rawCookie.replace(/^\s*cookie:\s*/i, '').trim();
      warnings.push('cookie came from -b/--cookie');
    }
  }

  if (!headers.cookie) warnings.push('no cookie header found');
  if (!headers['x-amzn-csrf-token']) warnings.push('no x-amzn-csrf-token (optional, but AWS often wants it)');

  return { url, headers, warnings };
}

/** Guarded read: an accidental `--curl` on a huge file must not blow up the probe. */
export function readCurlFile(fs, file) {
  const stat = fs.statSync(file);
  if (stat.isDirectory()) {
    const err = new Error(`${file} is a directory`);
    err.code = 'CURL_FILE_INVALID';
    throw err;
  }
  if (stat.size > MAX_CURL_BYTES) {
    const err = new Error(`curl file is ${stat.size} bytes (limit ${MAX_CURL_BYTES})`);
    err.code = 'CURL_FILE_TOO_LARGE';
    throw err;
  }
  return fs.readFileSync(file, 'utf8');
}
