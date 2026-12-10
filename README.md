# Quick App2API (`quick-app2api`)

Zero-dependency Node.js `>= 22` multi-account OpenAI-compatible & MCP gateway + standalone extensions/CLI for **AWS Quick** (`https://quick.aws.com/`), modeled after `gemini-app2api`.

> **Current Upstream Mode:** `quick-live` (real AWS Quick WebSocket) once a browser session is imported; otherwise profile-driven, or 100% offline against `src/quick-wire/synthetic-adapter.mjs`. See `docs/HANDOFF.md` §6.

## Features
- **OpenAI-Compatible API (`/v1/*`)**: `GET /v1/models`, `POST /v1/chat/completions` (JSON + incremental SSE, `stream_options.include_usage`), `POST /v1/responses` (JSON + SSE, `type: "namespace"` tools, function_call replay).
- **OpenAI-contract token accounting**: real upstream `turn_usage` (streamed, non-streamed and `/v1/responses`), cached tokens under `prompt_tokens_details.cached_tokens`, `total_tokens === prompt_tokens + completion_tokens`, `estimated: true` only when a local estimate is used (`docs/HANDOFF.md` §7.9).
- **Caller-Owned Tool Protocol & Structured Outputs**: Up to 256 tools, bounded ReDoS-safe JSON Schema validator, `auto`/`none`/`required`/named `tool_choice`, `parallel_tool_calls`, `json_object` & `json_schema` terminal validation.
- **Multimodal Image Pipeline**: Static PNG/JPEG/WebP magic-byte verification, opt-in SSRF-hardened remote image URLs, per-account in-memory attachment LRU cache.
- **Multi-Account Pool & Resilience**: Independent 4-axis account state, `2,048`-byte pre-commit prefix hold (zero stream splicing), single-flight `401` refresh coalescing, `403` WAF failover with proxy preference, bounded LRU+TTL sticky sessions, `RequestResumption` sharing + 60s RAM cache, and coalesced `QuotaRefreshJobs`.
- **Streamable HTTP MCP (`POST /mcp`) & stdio Bridge (`bin/quick-gateway mcp`)**: `ask_quick` (LFI-protected), `quick_research`, `quick_quota` (sanitized pool summary).
- **Session keeper sidecar (optional)**: `npm run keeper` owns a dedicated Chrome profile, harvests `cookie` + fresh `wsUrl` over CDP (HttpOnly cookies included), and refreshes reactively when a turn proves the session dead. The gateway never spawns a process — see `docs/HANDOFF.md` §12.
- **Admin Console v2 (`/admin/`)**: Separate `HttpOnly` cookie + `Origin`/`Host` + `X-CSRF-Token` boundary, Account/Key/Settings management, Playground (32k cap), zero-prompt Diagnostics, and a browser-session automation panel.
- **5 Standalone Packages (`extensions/`)**: `pi-quick-app`, `opencode-quick-app`, `openclaw-quick-app`, `mcp-quick-app`, `quick-app-cli`.

## Trạng thái & tiếp tục
Xem **[docs/HANDOFF.md](docs/HANDOFF.md)** — trạng thái hiện tại, protocol AWS Quick đã giải mã
(WebSocket → AWS EventStream → CBOR → JSON), và đúng 2 việc còn lại để chạy live.

## Quick Start
```bash
# Run offline lint + guarded test suite + extension checks
npm run test:prerelease

# Start local synthetic gateway (loopback with client key)
GATEWAY_API_KEY=qk_local_dev npm start
# Open Admin Console at [http://127.0.0.1:18990/admin/](http://127.0.0.1:18990/admin/)

# Verify the MCP surface end-to-end (auth → tools → pool → real AWS turn)
npm run mcp:smoke

# Optional: browser-session automation (opens Chrome only when you click, MFA stays manual)
npm run keeper:init
npm run keeper:armed
```

> Personal, local development use only. Not affiliated with or endorsed by AWS. The keeper captures
> **your own** authenticated browser session locally; do not share sessions across users, bypass MFA,
> or expose it to a network.
