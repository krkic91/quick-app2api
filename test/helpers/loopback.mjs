/**
 * Loopback rendezvous helpers — HANDOFF §31.1 item 3 (the flaky suite), fixed under §33.
 *
 * THE FLAKE, AS MEASURED (§30.8)
 * The suite was red ~1 run in 6, always the same 4 tests, always:
 *
 *     TypeError: fetch failed  →  connect ETIMEDOUT 127.0.0.1:60069
 *
 * `ECONNREFUSED` would have been the honest answer from a closed Windows port (refused immediately).
 * `ETIMEDOUT` means the SYN went nowhere: the client gave up 310 ms – 5.4 s later. Every one of those
 * tests did the same thing — `server.listen(0, '127.0.0.1', resolve)` and then `fetch()` on the very
 * next line. The `listening` event means "bound and queued", not "the accept path is warm"; when the
 * whole suite runs in parallel (node --test spawns one process per file) it was sometimes still
 * catching up, and a full accept backlog on this platform drops the SYN instead of refusing it.
 *
 * THE FIX (exactly what §30.8 proposed, nothing more)
 *   1. `listenLocal()` does not hand out a URL until a real TCP connect has succeeded (bounded
 *      budget, short per-attempt timeout). "The port answers" becomes a precondition, not a hope.
 *   2. `fetchLoopback()` retries **once** on a connect-phase failure. Only connect-phase: if a
 *      response was in flight the request may have had effects, so it is re-thrown untouched.
 *      That is what makes the retry safe even on `POST` (a dropped SYN never reached the server).
 *
 * WHAT WAS DELIBERATELY NOT DONE: no timeout was raised. 5.4 s was already the timeout; making the
 * suite slower to fail hides the same bug. See §30.8 for the two hypotheses that measurement killed
 * (port exclusion range, hardcoded ports) so they are not re-opened.
 */
import net from 'node:net';

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * Retryable = "the connection never got made, and the port might still be fine". Narrow on purpose:
 *
 *   - `ECONNREFUSED` is an ANSWER (nothing is listening) → retrying cannot make a closed port open, it
 *     only slows down every fixture that simulates an unreachable keeper (`http://127.0.0.1:1`).
 *   - `ECONNRESET` / `EPIPE` happen *after* the handshake (server crashed mid-request, handler threw,
 *     keep-alive race). Retrying those would hide a real gateway failure and, on a `POST`, deliver the
 *     same request twice. They were in the first draft; two independent reviews (§33.8) rejected them
 *     and they are gone. `ETIMEDOUT` is the only "no answer at all" signature — that is §30.8.
 */
const RETRYABLE_CODES = new Set(['ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);

/**
 * Every retry is RECORDED, never silent. A deadline-based retry that nobody counts is a rug: the suite
 * would go green while the same flake still happens underneath. Two independent reviews asked for this
 * (§33.8), and it is also how the next session proves the OS-level cause is gone instead of masked.
 */
export const loopbackStats = { attempts: 0, retries: 0, byCode: Object.create(null) };

function recordRetry(code, url, attempt) {
  loopbackStats.retries += 1;
  loopbackStats.byCode[code] = (loopbackStats.byCode[code] ?? 0) + 1;
  console.error(`[test] fetchLoopback retried (${code}) attempt ${attempt + 1}: ${url}`);
}

function errorCode(error) {
  return error?.cause?.code ?? error?.code ?? null;
}

/** One connect attempt with a short leash: a dropped SYN must cost 200 ms, not the client's timeout. */
function connectOnce(port, host, timeoutMs) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ port, host });
    const timer = setTimeout(() => {
      socket.destroy();
      reject(Object.assign(new Error(`connect timeout after ${timeoutMs} ms`), { code: 'ETIMEDOUT' }));
    }, timeoutMs);
    const done = (error) => {
      clearTimeout(timer);
      socket.removeAllListeners();
      socket.destroy();
      if (error) reject(error); else resolve();
    };
    socket.once('connect', () => done(null));
    socket.once('error', (error) => done(error));
  });
}

/**
 * Wait until the listening socket really accepts. Bounded: if the server never answers, this throws
 * with the last measured error instead of pretending the fixture is ready.
 */
export async function waitForAccepting(port, host = '127.0.0.1', { budgetMs = 2_000, attemptMs = 200 } = {}) {
  const deadline = Date.now() + budgetMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      await connectOnce(port, host, attemptMs);
      return port;
    } catch (error) {
      lastError = error;
      await sleep(20);
    }
  }
  throw new Error(`[test] ${host}:${port} never accepted a connection within ${budgetMs} ms `
    + `(last error: ${errorCode(lastError) ?? lastError?.message ?? 'unknown'}) — this is a broken fixture, not the §30.8 flake`);
}

/**
 * `listen(0, host)` + rendezvous. Returns the port and the base URL so a test cannot accidentally
 * build the URL from a stale port, and cannot fetch before the server answers.
 *
 * @returns {Promise<{port: number, url: string}>}
 */
export async function listenLocal(server, { host = '127.0.0.1', budgetMs = 2_000 } = {}) {
  await new Promise((resolve, reject) => {
    const onError = (error) => { server.removeListener('listening', onListening); reject(error); };
    const onListening = () => { server.removeListener('error', onError); resolve(); };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(0, host);
  });
  const { port } = server.address();
  await waitForAccepting(port, host, { budgetMs });
  return { port, url: `http://${host}:${port}` };
}

/**
 * `fetch()` that survives the §30.8 flake, with a hard deadline.
 *
 * MEASURED, NOT ASSUMED (§33.3): a single retry was tried first, exactly as §30.8 proposed, and it
 * was NOT enough — one run in ~15 still failed with `connect ETIMEDOUT` on the *retry too*, which
 * rules out the simple "accept backlog was briefly full" story: the port had already answered a
 * rendezvous milliseconds earlier. So retrying is not enough on its own; the retry has to be bounded
 * by TIME (a SYN retransmit costs 300–5000 ms, not 50) and it has to re-check that the port answers.
 *
 * Rules, in order:
 *   - a non-connect error, an HTTP status, or an aborted signal is re-thrown untouched (never retried);
 *   - `ECONNREFUSED` is definitive → re-thrown (retrying cannot make a closed port open);
 *   - any other connect-phase failure → wait, re-verify the port with a real connect, try again;
 *   - the loop stops at `deadlineMs` (3 s) so a genuinely dead fixture still fails, just later.
 *
 * A retry is only ever made when the request provably never reached the server, so it is safe for
 * `POST` too (a dropped SYN has no side effects).
 */
export async function fetchLoopback(url, init = {}, { deadlineMs = 3_000 } = {}) {
  const started = Date.now();
  let lastError = null;
  let delayMs = 25;
  for (let attempt = 0; ; attempt += 1) {
    loopbackStats.attempts += 1;
    try {
      // The deadline must also cap ONE attempt: undici's own connect timeout is 10 s, so a single
      // `fetch` could otherwise outlive the deadline it is supposed to respect (review §33.8).
      const remaining = Math.max(1, deadlineMs - (Date.now() - started));
      const signal = init.signal
        ? AbortSignal.any([init.signal, AbortSignal.timeout(remaining)])
        : AbortSignal.timeout(remaining);
      return await fetch(url, { ...init, signal });
    } catch (error) {
      lastError = error;
      const code = errorCode(error);
      if (!RETRYABLE_CODES.has(code)) throw error;
      if (Date.now() - started + delayMs > deadlineMs) throw lastError;
      recordRetry(code, String(url), attempt);
      await sleep(delayMs);
      delayMs = Math.min(delayMs * 2, 400);
      // Best-effort: if the port genuinely stops accepting, let the next attempt fail on its own
      // rather than burning the rest of the deadline in the rendezvous.
      try {
        const { hostname, port } = new URL(String(url));
        await waitForAccepting(Number(port), hostname, { budgetMs: 500 });
      } catch {
        /* fall through: the fetch itself is the arbiter */
      }
    }
  }
}
