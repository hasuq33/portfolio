# Discuss Phase 1 — Security & Operations

This document describes the security model, threat mitigations, configuration requirements (including message-encryption key management), and operational notes for Discuss.

## 1. Encryption at rest (server-side, not E2EE)

- **Algorithm:** AES-256-GCM via Node's built-in `crypto` module only. No third-party crypto libraries.
- **Key material:** 32 random bytes per key, supplied as base64 in `DISCUSS_ENCRYPTION_KEYS` using `version:base64` entries, e.g. `1:<base64>,2:<base64>`. Generate with:

  ```bash
  node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
  ```

- **Active key:** `DISCUSS_ENCRYPTION_ACTIVE_KEY_VERSION` (must reference a configured version; defaults to the highest numeric version for purely numeric version sets; non-numeric versions require the explicit active variable).
- **Per-message randomness:** every message generates a fresh 12-byte IV via `crypto.randomBytes(12)`. Even identical plaintexts produce unrelated ciphertexts and tags.
- **Authenticated metadata (AAD):** `buildAad(messageId, conversationId, senderId)` binds each ciphertext to its message id, conversation id and sender id. Decryption with a different AAD fails authentication, preventing ciphertext swapping/replay into another message, conversation or sender.
- **Storage:** `discuss_messages` stores only `encryptedContent` (base64 ciphertext), `encryptionIv` (base64, 12 bytes), `encryptionAuthTag` (base64, 16 bytes) and `encryptionKeyVersion`. There is no plaintext or preview column. Ciphertext fields are `select: false` in the schema and loaded only explicitly by the message service. Conversation previews are decrypted on demand for authorized members and never persisted in plaintext.
- **Fail closed:** decryption verifies the GCM auth tag (and AAD) before returning plaintext. Tampered ciphertext/tag/AAD → `InternalServerErrorException` (500) with a generic message; missing key ring or unknown key version → `ServiceUnavailableException` (503); invalid key configuration at boot → startup validation error in production. Plaintext is never returned partially or as fallback.
- **Keys are secret:** `DISCUSS_ENCRYPTION_KEYS` must never be committed, logged, returned by any endpoint, or exposed to the frontend. `.env.example` contains placeholders only. Backend startup validation rejects a key equal to the first 32 bytes of `JWT_ACCESS_SECRET`/`JWT_REFRESH_SECRET` (and the unit tests cover this). Discuss keys are separate from JWT secrets.
- **Production requirement:** `validateEnvironment()` throws `DISCUSS_ENCRYPTION_KEYS is required in production.` when `NODE_ENV=production` and no keys are configured. Outside production the app can boot without keys, but message operations return 503 until keys are configured.
- **Not E2EE:** the server holds the keys and decrypts messages to render them for authorized members. This protects data at rest (database dumps, backups, accidental log/query exposure) but not against a compromised application server. Do not describe Discuss as end-to-end encrypted.

### Key rotation

1. Generate a new 32-byte key and append it with a new version: `DISCUSS_ENCRYPTION_KEYS=1:<old>,2:<new>`.
2. Set `DISCUSS_ENCRYPTION_ACTIVE_KEY_VERSION=2` (or rely on highest numeric version).
3. Deploy. New messages are encrypted with version 2; existing messages with version 1 remain decryptable because both keys stay in the ring.
4. Keep old keys in the ring as long as any stored message references their version. Removing a needed version makes those messages unreadable (503 fail-closed).
5. Optional future work: a background re-encryption job to migrate old messages to the active key so old keys can be retired. Phase 1 has no automatic re-encryption.

### Backup and recovery

- Back up the key ring **separately** from MongoDB backups (e.g. secret manager / encrypted vault). A database backup without the matching keys cannot be decrypted. Losing a key permanently loses the messages encrypted with that version.
- Include all versions still referenced by stored messages in the secret, not just the active version.
- Restoring a database backup requires the key ring version(s) that were active when the backed-up messages were written. Ensure rotation history is retained for at least the backup retention period.
- Never log key material, plaintext messages, decrypted previews or auth cookies. Error messages returned to clients are generic.

## 2. Authentication and authorization

- **Reuses ERP auth:** JWT access token in the `access_token` cookie; `JwtAuthGuard` on all REST controllers; `AuthService.authenticateAccessToken` verifies token signature/expiry, user status (`active`), and `authVersion` (revocation).
- **Discuss access:** active internal (non-portal) user + company scope + `chat` menu permission via active company-scoped access groups (`AccessService.resolveUserAccess`). Portal/inactive users are denied by default. `GET /discuss/context` lists only companies where the user currently has this access.
- **Company isolation:** `X-Company-Id` (REST) / `companyId` query (socket) must be a company the user can access with Discuss permission. Conversations are company-scoped; the same pair in another company is a distinct direct conversation. Foreign/cross-company access is denied (403/404) and integration tests cover cross-company direct/detail/history access.
- **No privileged surveillance:** ERP admin status, `allowedToAllCompanies`, or access to other ERP modules never grants access to private conversations. Every conversation/message read requires an active membership row.
- **Membership is the source of truth:** every service method and socket event resolves the caller's active membership for the target conversation. Non-members receive 404 (existence not disclosed). Removed members lose access immediately: REST rejects them, the gateway drops their room and emits `discuss:conversation:removed`, and periodic sweeps revoke any residual rooms.
- **Group roles:** only `owner`/`admin` can add/remove members; owner cannot be removed; admins can only remove ordinary members; self-removal is rejected. The owner row is created atomically with the group, so a group always retains an authorized owner.
- **History boundary:** `createdAt >= member.joinedAt` is enforced on message lists, context windows, reply targets/previews and read receipts. New members and re-added members cannot read content from before they joined. Reply previews for other recipients are filtered server-side per recipient.
- **No IDOR / spoofing:** sender identity comes exclusively from the authenticated session. Global `ValidationPipe` uses `whitelist: true` and `forbidNonWhitelisted: true`; socket payloads go through allowlisted DTO validation. Extra fields like `senderId`, `userId` or `messageType` are rejected with 400 (covered by tests). Read operations validate message belongs to the conversation and is within the caller's history boundary. Reply targets must exist in the same conversation and be accessible to the sender.
- **Input validation:** ObjectId checks for all ids; `clientMessageId` regex `^[A-Za-z0-9_-]{8,100}$`; message content 1–8000 chars with at least one non-whitespace character; group name 1–120 trimmed; description ≤500; member arrays bounded and unique (group creation 1–99, add members 1–50); pagination limit 1–100 (default 30) and cursor schema/length validation; `q` search max 80 chars with regex escaping (`.`/`.*` wildcard injection tested); unknown query/body fields rejected.

## 3. Transport and browser security

- **Origin verification:** WebSocket upgrade requires an `Origin` header that exactly equals an entry in the comma-separated `ALLOWED_URL` list. Wildcards, missing Origin or mismatched origins are rejected before upgrade. Integration tests cover evil origin, missing cookie, invalid token, unauthorized users and wrong company.
- **Cookie auth on WebSocket:** the access token is read from the `access_token` cookie on the upgrade request; tokens are never accepted from query strings or message payloads. This relies on browser cookie semantics; production must be HTTPS/WSS so the JWT cookie cannot be sniffed. A malicious same-origin script is outside the threat model (same as the rest of the ERP), so XSS prevention is important.
- **No subprotocol tricks:** payloads are JSON text frames only; binary frames close the socket (1008). Malformed JSON returns an error event without crashing. Per-connection message budget (120 per 15 s sweep) limits abuse.
- **XSS:** message content is plain text. React renders it as text children (no `dangerouslySetInnerHTML`), whitespace is preserved via CSS (`whitespace-pre-wrap break-words`), and HTML/`<script>` payloads are stored/returned only as inert text (integration test asserts `<script>` text is preserved as text and not as markup; React escapes on render). Composers send plain text; rich text is not supported.
- **CSRF:** REST state-changing calls rely on the existing ERP cookie/JWT + CORS conventions. Discuss adds no new cookie-authenticated cross-site form endpoints; all requests are JSON with `X-Company-Id` via `fetch` and the backend's existing CORS policy applies. Production should keep the existing strict CORS allowlist (`ALLOWED_URL`), not wildcard credentialed origins. The WebSocket upgrade additionally enforces Origin. (If stricter CSRF tokens are required by deployment policy, add them at the ERP proxy/middleware layer consistently for all APIs.)
- **No-store and no local persistence:** all Discuss REST responses carry `Cache-Control: no-store` (interceptor). The frontend keeps decrypted messages only in memory. `sessionStorage` stores only the selected company id (`discuss:companyId`); no message text, previews, tokens or keys are stored in localStorage/sessionStorage/IndexedDB. State and the socket are torn down when the ERP user logs out/switches account, and company switch clears old messages/subscriptions.
- **Secrets/config in frontend:** only `NEXT_PUBLIC_BACKEND_URL` is exposed; encryption keys, JWT secrets and internal IDs of other companies are never sent to the client. Discuss APIs only return users/conversations in the active company for the authenticated user.
- **Clipboard:** copying uses the visible, authorized decrypted text only; no ids or metadata. Clipboard API failures fall back gracefully and show an error toast; no silent data leakage.

## 4. Rate limiting and abuse resistance

In-memory per-user limits (configurable):
- `DISCUSS_RATE_LIMIT_MESSAGES_PER_MINUTE` (default 60) — REST and socket message sends.
- `DISCUSS_RATE_LIMIT_CONVERSATIONS_PER_HOUR` (default 20) — direct/group creation.
- `DISCUSS_RATE_LIMIT_TYPING_PER_10_SECONDS` (default 20) — socket typing starts.

Limits return 429 (REST) / `discuss:error` with 429 (socket). Message size ≤8000 chars, page size ≤100, bounded arrays, per-socket 120 messages/15 s budget, socket liveness ping and sweep, and Presence/Typing state in memory with TTLs. Limits are per process; multi-instance deployments need a shared limiter (see `FUTURE_FEATURES.md`).

## 5. Realtime revocation and revalidation

- Every protected socket event runs authorization for the target conversation (membership, company, Discuss access) using the socket's authenticated identity; expired/revoked tokens fail via `authenticateAccessToken`.
- Every 15 s: ping sockets, terminate dead ones, revalidate token + company access + each joined room. Lost rooms emit `discuss:conversation:removed`; lost auth closes with code `4001`. Removed members are also revoked immediately by the membership service.
- Client handles a 4001 close by attempting `POST /auth/refresh` then reconnecting with backoff; other unexpected closes reconnect with backoff (0.8 s → 15 s, jitter) and rejoin/resync rooms after `discuss:ready`.
- Presence broadcasts are limited to peers who share an active conversation; presence is memory-only (no DB writes, no coordinates/last-seen persisted). Periodic pings do not write to the database.

## 6. Logging and privacy

- No plaintext messages, decrypted previews, keys, tokens or cookies are logged by Discuss code. Gateway logs only a generic unexpected error message; HTTP errors return generic messages (e.g. "The message failed its integrity check.").
- Database records contain ciphertext and metadata (sender, conversation, timestamps, clientMessageId, key version). Metadata is not encrypted in Phase 1; protect database access accordingly.
- No message content is sent to third-party analytics or pushes.

## 7. Production deployment checklist

- [ ] Serve backend and frontend over HTTPS only; WebSocket uses WSS automatically when `NEXT_PUBLIC_BACKEND_URL` is `https://...` or the page origin is HTTPS. Terminate TLS at a reverse proxy that forwards `Upgrade`/`Connection` headers for `/discuss/live` and has an idle timeout above the 15 s ping interval.
- [ ] Set `DISCUSS_ENCRYPTION_KEYS` with at least the active key (base64 32 bytes), and `DISCUSS_ENCRYPTION_ACTIVE_KEY_VERSION`. Store in a secret manager; back it up separately from MongoDB.
- [ ] Confirm `DISCUSS_ENCRYPTION_KEYS` differs from JWT secrets (startup rejects equal keys).
- [ ] Set `ALLOWED_URL` to exact production frontend origin(s), comma-separated. No wildcards. Ensure CORS uses the same allowlist.
- [ ] Tune `DISCUSS_RATE_LIMIT_*` and `DISCUSS_PRESENCE_GRACE_MS` as needed.
- [ ] Review `Cache-Control: no-store` at any proxy/CDN layer so Discuss responses are not cached; do not cache `/discuss/*` or `/discuss/live`.
- [ ] Restrict MongoDB network access and backups; database dumps contain ciphertext plus metadata, and keys must not live in the same backup.
- [ ] Single-instance deployment for in-memory presence/typing/rate limits, or add a shared adapter and sticky WebSocket routing before scaling horizontally.
- [ ] Monitor failed decryption (500/503) and authorization failures without logging message content.
- [ ] Rotate keys using a two-version ring; keep old versions until messages are re-encrypted or deleted.

## 8. Verified security test coverage

Backend integration tests (`backend/src/discuss/discuss.integration.spec.ts`, 9 tests) cover:
- Discuss access/company scoping, portal/inactive denial, `allowedToAllCompanies` still requiring company Discuss access, eligible user filtering.
- Direct conversation validation, duplicate prevention (opposite direction and concurrent), canonical direct key uniqueness.
- Private group validation, non-member isolation (404, not in search), owner/admin/member permission enforcement, removal rules, eligibility checks for add.
- Encryption at rest assertions (no plaintext in stored document, ciphertext/IV/tag/keyVersion present, 12-byte IV, 16-byte tag, unique IV/ciphertext per message), unknown key version → 503, tampered auth tag → 500, AAD binding via unit tests.
- Idempotent `clientMessageId` across REST/socket and concurrent paths, sender identity not spoofable, unknown fields rejected.
- Reply validation (cross-conversation, nonexistent, system message, pre-join original → 400), per-recipient reply filtering.
- Pagination cursor validation and context windows.
- Read cursor monotonicity, own messages not unread, cannot mark foreign/non-member messages, other members untouched.
- JoinedAt history boundaries for newly added and re-added members.
- WebSocket upgrade rejection (bad origin, missing/invalid cookie, unauthorized roles/companies), room subscription denial for non-members, private event isolation, typing, presence (peers only, grace), read receipts, revocation on auth version bump (4001) and member removal (`discuss:conversation:removed`, further send/join rejected, re-add regains access with new boundary).
- Unit tests additionally verify key-ring parsing/validation, rotation (decrypt old version), fresh IV per encryption, tamper/AAD failure, missing key 503, invalid key format, and key reuse of JWT secret rejection.
