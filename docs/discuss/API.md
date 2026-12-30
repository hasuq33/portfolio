# Discuss Phase 1 — API Reference

Base URL: the existing NestJS backend origin (no `/api` prefix for Discuss routes). All REST responses are JSON with `Cache-Control: no-store`. Errors use Nest's standard shape `{ statusCode, message, error? }`; the app's global `ValidationPipe` exception factory returns `400 { statusCode: 400, error: "Validation Error", message: "The submitted data is invalid.", errors: [{ field, message }] }` for DTO validation failures.

## Phase 1.1 additions

All message routes below use the prefix `/discuss/conversations/:id/messages`.

- `PATCH /:messageId` accepts `{ content, revision }`. Only the sender may edit a visible text message. Legacy records start at revision zero; an outdated revision returns 409.
- `DELETE /:messageId` returns a tombstone with the original ID and timestamp. The active document no longer contains the encrypted body or its encryption metadata. Existing backups may retain earlier versions.
- `POST /:messageId/reaction` accepts `{ emoji, active }` for 👍 ❤️ 😂 😮 🎉 👏. Repeated requests set the same state, rather than toggling or duplicating a reaction.
- `POST /:messageId/star` accepts `{ active }`. The flag is private to the authenticated user. `GET /discuss/starred?before=<cursor>` returns only still-visible originals in the selected company.
- `POST /snapshot` accepts `{ ids }` (up to 100) and returns only messages the current member can read. It is used to reconcile edits, deletions, reactions and stars without replacing the active scroll window.
- `PATCH /discuss/conversations/:id/preferences` accepts any of `isPinned`, `isMuted`, and `markedUnread` as booleans. These affect only the caller. Manual unread does not move the shared read cursor backwards. Muted conversations still receive messages and count as unread in Discuss, but are omitted from the ERP notification menu.

The message/reaction WebSocket notifications contain IDs, not message text. Star and preference notifications target only the affected user's company-scoped sessions.

## Authentication and company context

- **REST:** JWT access token in the `access_token` cookie (same as the rest of the ERP). Every Discuss endpoint requires a valid, active, non-portal user with Discuss access (`chat` menu permission via an active access group scoped to the company).
- **Company selection:** send `X-Company-Id: <companyId>` on every Discuss REST request. If omitted and the user has exactly one company in `companyIds`, it is inferred. If the user has Discuss access in multiple companies and no header is sent, the request fails with 400. `GET /discuss/context` does not require the header.
- **WebSocket:** `ws(s)://<backend>/discuss/live?companyId=<companyId>` with the same `access_token` cookie and an `Origin` header that exactly matches one of the comma-separated values in backend `ALLOWED_URL`.

Common error statuses:

| Status | Meaning |
| --- | --- |
| 400 | Validation/DTO failure, invalid company or cursor, non-eligible user, invalid reply target, owner/self removal rules |
| 401 | Missing, invalid or expired access token; inactive user; auth version revoked |
| 403 | Portal user on non-portal route, missing Discuss/company access, insufficient group role |
| 404 | Conversation/message not found **or** caller is not an active member (non-membership is hidden) |
| 409 | Rare direct-conversation creation race that could not be resolved by retry |
| 429 | Rate limit exceeded |
| 500 | Decryption integrity check failed (tampered ciphertext/tag/AAD) or unexpected server error |
| 503 | Discuss encryption key ring not configured, unknown key version needed to decrypt a message, or production config error |

## REST endpoints

### `GET /discuss/context`

Returns the companies where the signed-in user currently has Discuss access. Used by the frontend to show the company switcher and decide whether to render the workspace.

```json
{
  "available": true,
  "companies": [{ "id": "<companyId>", "name": "Acme", "code": "ACME" }],
  "defaultCompanyId": "<companyId>"
}
```

`available: false` with empty `companies` and `defaultCompanyId: null` when the user has no Discuss access anywhere (still 200). Portal/inactive users get 403/401 respectively.

### `GET /discuss/users?q=`

Eligible users for starting conversations or adding to groups, scoped to the current company. Active, non-portal, holding Discuss access in this company; excludes the caller. Returns up to 25 users; `q` is trimmed, max 80 chars, case-insensitive match on name/login/jobTitle (regex-escaped).

```json
[
  { "id": "<userId>", "name": "Bob", "login": "bob", "jobTitle": "Engineer", "hasAvatar": false, "updatedAt": "2026-01-01T00:00:00.000Z" }
]
```

### `GET /discuss/unread`

Unread totals for the current company (excluding the caller's own messages and messages before the member's `joinedAt`).

```json
{
  "total": 3,
  "conversations": [{ "conversationId": "<id>", "unreadCount": 3 }]
}
```

### `GET /discuss/conversations?q=`

Conversation summaries for the caller, most recent activity first (`lastMessageAt desc, updatedAt desc, _id desc`). `q` (trimmed, max 80) filters by group name/description and other direct/group members' names/login (regex-escaped, not full-text message search).

```json
[
  {
    "id": "<conversationId>",
    "type": "group",
    "name": "Launch Team",
    "description": "Private launch",
    "companyId": "<companyId>",
    "createdBy": "<userId>",
    "lastMessage": {
      "id": "<messageId>",
      "senderId": "<userId>",
      "senderName": "Alice",
      "preview": "Second message",
      "createdAt": "2026-01-01T10:00:00.000Z"
    },
    "lastMessageAt": "2026-01-01T10:00:00.000Z",
    "members": [
      {
        "id": "<userId>",
        "name": "Alice",
        "login": "alice",
        "jobTitle": "PM",
        "hasAvatar": false,
        "role": "owner",
        "joinedAt": "2026-01-01T09:00:00.000Z",
        "lastReadMessageId": "<messageId>",
        "lastReadAt": "2026-01-01T10:01:00.000Z",
        "online": true
      }
    ],
    "unreadCount": 1,
    "createdAt": "2026-01-01T09:00:00.000Z",
    "updatedAt": "2026-01-01T10:00:00.000Z"
  }
]
```

Notes: direct summaries omit `name`/`description`; the preview is the decrypted last message truncated to 160 chars; `unreadCount` excludes own messages and pre-join messages.

### `POST /discuss/conversations/direct`

Body: `{ "participantId": "<userId>" }` (MongoId; must be another eligible user in the company). Returns **201** with the conversation summary. Idempotent: creating a direct conversation with the same pair in either direction or concurrently returns the same conversation. Canonical key `direct:<companyId>:<sortedA>:<sortedB>`.

Errors: 400 self/ineligible/foreign participant, 403 no Discuss access.

### `POST /discuss/conversations/group`

Body:

```json
{
  "name": "Launch Team",
  "description": "Optional, max 500",
  "memberIds": ["<userId>", "<userId>"]
}
```

- `name`: required, trimmed, 1–120 chars (whitespace-only rejected).
- `description`: optional string ≤ 500, trimmed.
- `memberIds`: 1–99 unique MongoIds; each must be an eligible user in the company (portal/inactive/no-Discuss/foreign users rejected with 400). The creator is automatically added as `owner`; listing yourself is ignored (but if no other eligible member remains → 400).

Returns **201** with the group summary. Group is private: non-members get 404 on conversation endpoints and never see it in lists/search; other users' requests return 400 for ineligible members.

### `GET /discuss/conversations/:id`

Conversation summary for an active member (404 for non-members and unknown ids).

### `GET /discuss/conversations/:id/members`

Array of members for an active member: `{ id, name, login, jobTitle?, hasAvatar, updatedAt?, role, joinedAt, lastReadMessageId?, lastReadAt?, online }`.

### `POST /discuss/conversations/:id/members`

Owner/admin only (403 for ordinary members). Body: `{ "userIds": ["<userId>"] }` (1–50 unique MongoIds, all eligible in the company).

- Already-active members are silently ignored.
- New members get `joinedAt = now`; they only see messages created at/after that time. Previously removed members are re-activated with a new `joinedAt` and cleared read cursor (their history boundary resets).
- Returns **201** with the full updated member list.
- Non-members get 404; role violations 403; ineligible/duplicate/invalid ids 400.

### `DELETE /discuss/conversations/:id/members/:userId`

Owner/admin only. Rules: cannot remove yourself (400), cannot remove the owner (400), admins can only remove ordinary members (400 when targeting owner/admin), target must be an active member (404). Removed members are immediately revoked: REST returns 404, socket rooms are dropped, `discuss:conversation:removed` is emitted, and their typing state is cleared. Returns **200** `{ "removed": true }`.

### `GET /discuss/conversations/:id/messages`

Query: `limit` (int 1–100, default 30), `before` (cursor), `after` (cursor). Sending both `before` and `after` is 400. Cursors are opaque `base64url(JSON({ createdAt, id }))` strings produced by previous responses; malformed cursors are 400.

Response (messages chronological ascending; only messages with `createdAt >= member.joinedAt`):

```json
{
  "messages": [
    {
      "id": "<messageId>",
      "conversationId": "<conversationId>",
      "clientMessageId": "client_msg_0001",
      "messageType": "text",
      "content": "Hello",
      "sender": { "id": "<userId>", "name": "Alice", "login": "alice", "jobTitle": "PM", "hasAvatar": false, "updatedAt": "..." },
      "replyTo": {
        "id": "<messageId>",
        "senderId": "<userId>",
        "senderName": "Alice",
        "excerpt": "Original text (max ~200 chars)",
        "createdAt": "2026-01-01T09:59:00.000Z"
      },
      "createdAt": "2026-01-01T10:00:00.000Z",
      "updatedAt": "2026-01-01T10:00:00.000Z"
    }
  ],
  "nextCursor": "<cursor or null>",
  "hasMore": true
}
```

- Default/before pagination loads the newest `limit` messages (or those older than `before`); `nextCursor` is the oldest returned message's cursor, `hasMore` indicates older messages exist. `nextCursor` is `null` when there are no more pages.
- `after` loads messages newer than the cursor (used for reconnect delta sync); `nextCursor` is the newest returned message's cursor when more newer messages exist, otherwise `null` (so `hasMore` indicates whether paging again is useful).
- `replyTo` for messages whose original is before the viewer's `joinedAt` or is a system message: `{ "id": "<replyTargetId>", "unavailable": true }`.
- Decryption failure (tampered data) returns 500; unknown key version or missing key ring returns 503. No ciphertext fields are ever returned.

### `GET /discuss/conversations/:id/messages/:messageId/context`

Jump-to-message window for an active member. Returns up to 20 messages immediately before the target, the target, and enough following messages to fill a 40-message window (or all newer ones if fewer). Target must exist in the conversation and satisfy the member's `joinedAt` boundary, otherwise 404. Invalid id 400.

```json
{
  "messages": [ /* chronological asc */ ],
  "nextCursor": "<cursor to fetch older messages before the window, or null>",
  "hasMore": true,
  "hasNewer": true,
  "targetMessageId": "<messageId>"
}
```

`nextCursor` feeds `GET .../messages?before=...` to load older history; `hasNewer` tells the client newer messages exist beyond the window.

### `POST /discuss/conversations/:id/messages`

Body:

```json
{
  "content": "Plain text, 1-8000 chars, at least one non-whitespace char",
  "clientMessageId": "unique_id_8_to_100_chars",
  "replyToMessageId": "<optional MongoId>"
}
```

- `clientMessageId` must match `^[A-Za-z0-9_-]{8,100}$`; it is the idempotency key per `(conversation, sender)`. Re-sending the same id (including concurrent REST/socket races) returns the original message with `created: false` and does not create a duplicate or re-broadcast.
- Content is stored as plain text, encrypted at rest. HTML is never interpreted on output.
- `replyToMessageId` must exist in the same conversation, be a `text` message, be at/after the sender's `joinedAt`, and be visible to the sender; otherwise 400.
- Body is allowlisted: unknown fields (e.g. `senderId`, `messageType`) are rejected with 400.
- Returns **201** `{ "message": { ...message view... }, "created": true }`.
- Rate limited (`DISCUSS_RATE_LIMIT_MESSAGES_PER_MINUTE`, default 60/min) → 429.

### `POST /discuss/conversations/:id/read`

Body: `{ "messageId": "<MongoId>" }`. Marks the caller's read cursor for the conversation.

- The message must exist in that conversation and be within the caller's history boundary (else 404); invalid id → 400.
- Monotonic: if the supplied message is older than the current `lastReadMessageId`, the cursor is not moved backwards; the response reflects the existing cursor.
- Modifies only the caller's own membership row; cannot mark messages read for other members.
- Returns **200**:

```json
{
  "conversationId": "<id>",
  "userId": "<callerId>",
  "lastReadMessageId": "<messageId>",
  "lastReadAt": "2026-01-01T10:05:00.000Z",
  "unreadCount": 0
}
```

## WebSocket protocol — `/discuss/live?companyId=<id>`

### Connection

- Headers: `Cookie: access_token=<jwt>`; `Origin` must exactly match an entry in `ALLOWED_URL`. Query `companyId` is required unless the user has exactly one company.
- On failed origin/cookie/auth/company/Discuss access: the HTTP upgrade is destroyed (client sees a handshake failure, no WebSocket established).
- On success the server sends:

```json
{ "event": "discuss:ready", "data": { "userId": "<id>", "companyId": "<id>", "online": true } }
```

- Close codes: `1008` for binary frames or exceeding 120 client messages within a 15 s sweep window; `4001` when session/company/Discuss access is revoked (revalidate on every protected event and every 15 s sweep). WebSocket ping frames are sent every 15 s; sockets that fail to pong are terminated.

### Client → server events

Envelope: `{ "event": "<name>", "payload": { ... }, "requestId": "<optional id>" }`. `requestId` is echoed on `discuss:ack` / `discuss:error` when provided.

| Event | Payload | Ack `data` | Notes |
| --- | --- | --- | --- |
| `discuss:conversation:join` | `{ conversationId }` | `{ conversationId }` | Adds socket to conversation room for typing/receipt events; requires active membership (404 otherwise). |
| `discuss:conversation:leave` | `{ conversationId }` | `{ conversationId }` | Leaves room; clears own typing state for that conversation. |
| `discuss:message:send` | `{ conversationId, content, clientMessageId, replyToMessageId? }` | `{ message, created }` | Same validation/encryption/idempotency/rate limit as REST. Persisted before broadcast. |
| `discuss:message:read` | `{ conversationId, messageId }` | `{ conversationId, userId, lastReadMessageId?, lastReadAt?, unreadCount }` | Monotonic per-member read cursor. |
| `discuss:typing:start` | `{ conversationId }` | `{ conversationId }` | In-memory only, server TTL 5 s, rate limited (`DISCUSS_RATE_LIMIT_TYPING_PER_10_SECONDS`). |
| `discuss:typing:stop` | `{ conversationId }` | `{ conversationId }` | Clears typing state. |

All payloads are validated with allowlisted DTOs (`forbidNonWhitelisted`); extra fields such as `senderId` or `userId` are rejected (400). Malformed JSON → `discuss:error` (`Invalid JSON payload.`); unsupported event → 400. Every event revalidates authorization using the socket's authenticated identity (never payload identities).

### Server → client events

Envelope: `{ "event": "<name>", "data": { ... } }`; ack: `{ "event": "discuss:ack", "requestId": "<id>", "data": { ... } }`; error: `{ "event": "discuss:error", "requestId": "<id>", "statusCode": 400, "message": "..." }`.

| Event | Data | When / recipients |
| --- | --- | --- |
| `discuss:ready` | `{ userId, companyId, online: true }` | Immediately after upgrade to that socket. |
| `discuss:ack` | Request-specific (table above) | Success ack for an event with `requestId`. |
| `discuss:error` | `{ requestId?, statusCode, message }` | Invalid JSON, validation/auth/rate-limit/not-found errors. |
| `discuss:message:created` | `{ message }` (message view with `replyTo` filtered for the recipient) | Sent after persistence to all active members of the conversation in that company (per-user private delivery; the sender also receives it to reconcile its optimistic copy). |
| `discuss:conversation:updated` | `{ conversationId, reason: "created" \| "members" }` | To affected users when a conversation is created or membership changes (e.g. added to a group) so clients refresh summaries. |
| `discuss:conversation:removed` | `{ conversationId }` | To a user removed from a group, or a socket whose room access was revoked during a sweep. |
| `discuss:message:read` | `{ conversationId, userId, lastReadMessageId?, lastReadAt? }` | To joined room members (incl. other tabs) when a member advances their read cursor; emitted after `markRead`. |
| `discuss:unread:updated` | `{ conversationId, unreadCount }` | To the reading user's sockets so other tabs update badges/unread counts. |
| `discuss:typing:updated` | `{ conversationId, userId, name, typing, expiresAt? }` | To the conversation room on start/stop/expiry/leave/disconnect. `typing: true` includes `expiresAt` ISO timestamp. |
| `discuss:presence:updated` | `{ userId, online }` | To peers sharing an active conversation with that user, on connect (first socket) and after the disconnect grace timer (`DISCUSS_PRESENCE_GRACE_MS`). Never leaks presence of non-peers. |

Presence is multi-tab: a user goes offline only after their last socket has been closed for the grace period. No presence or typing data is persisted in MongoDB.

## Idempotency and concurrency summary

- **Direct conversations:** canonical `directKey` + unique partial index + retry-on-duplicate-key lookup; concurrent opposite-direction creates resolve to one conversation.
- **Messages:** unique partial index on `(conversationId, senderId, clientMessageId)`. Duplicate REST or socket sends return `{ message: existing, created: false }`; concurrent inserts that hit E11000 are caught and resolved to the existing message. Broadcast happens only for `created: true`.
- **Read cursors:** single atomic update guarded by "only advance if newer" so stale/out-of-order read events cannot move the cursor backwards or touch another member's row.
