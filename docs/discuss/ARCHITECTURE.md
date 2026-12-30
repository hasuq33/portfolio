# Discuss Phase 1 — Architecture

Discuss is a private messaging module inside the existing Portfolio ERP. It reuses the ERP's authentication, company scoping, access groups, UI primitives, themes and realtime transport conventions. It does not modify the Project `communication` chatter module (business-record notes); the only change there is one guard line so the chatter gateway ignores `/discuss/live` WebSocket upgrades.

## 1. High-level components

```
Browser (Next.js 16 App Router, React 19)
  DiscussProvider (one per tab, in (portal)/layout.tsx)
    - context (available companies), company selection
    - single WebSocket to /discuss/live?companyId=...
    - conversations, per-conversation message map, unread, presence, typing
    - optimistic send + ack reconciliation + REST fallback
  /web/discuss (DiscussWorkspace + components/discuss/*)
  StatusBar / SearchStatusBar -> DiscussNotificationMenu (global unread menu)

Backend (NestJS 11, Mongoose 8, raw `ws`)
  DiscussModule (backend/src/discuss)
    ConversationController / DiscussDirectoryController   REST
    MessageController                                     REST
    ConversationService                                   conversations, members, summaries, unread
    MessageService                                        send/list/context/read, encryption at rest
    DiscussGateway                                        /discuss/live WebSocket endpoint
    DiscussAuthorizationService                           company context, Discuss access, roles, eligibility
    MessageEncryptionService                              AES-256-GCM key ring
    DiscussPresenceService                                in-memory presence + grace timers
    DiscussRateLimitService                               in-memory rate limiting
    DiscussNoStoreInterceptor                             Cache-Control: no-store on all Discuss REST
```

Both REST controllers and the WebSocket gateway call the same `ConversationService` / `MessageService` methods, so validation, authorization, encryption, idempotency, rate limiting and audit-relevant behavior are identical on both transports.

## 2. Data model

Collections use an explicit `discuss_` prefix. Model names are `DiscussConversation`, `DiscussConversationMember`, `DiscussMessage`.

### `discuss_conversations`

| Field | Type | Notes |
| --- | --- | --- |
| `type` | `direct` \| `group` | required |
| `name` | string | group only, trimmed, max 120 |
| `description` | string | group only, trimmed, max 500 |
| `companyId` | ObjectId → Company | required |
| `createdBy` | ObjectId → User | required |
| `directKey` | string | canonical `direct:<companyId>:<sortedUserA>:<sortedUserB>` |
| `lastMessageId` | ObjectId → DiscussMessage | optional denormalized pointer |
| `lastMessageAt` | Date | optional, used for sort |
| `isActive` | boolean | default `true` |
| timestamps | createdAt / updatedAt | Mongoose `timestamps: true` |

Indexes:
- `{ companyId: 1, isActive: 1, lastMessageAt: -1, _id: -1 }` — company-scoped recent sort.
- `{ directKey: 1 }` unique, partial (`directKey` is a string) — guarantees at most one direct conversation per pair per company.

### `discuss_conversation_members` (membership source of truth)

| Field | Type | Notes |
| --- | --- | --- |
| `conversationId` | ObjectId → DiscussConversation | required |
| `userId` | ObjectId → User | required |
| `role` | `owner` \| `admin` \| `member` | default `member` |
| `joinedAt` | Date | history visibility boundary |
| `lastReadMessageId` | ObjectId → DiscussMessage | optional read cursor |
| `lastReadAt` | Date | optional |
| `isMuted` | boolean | default `false` (reserved) |
| `isArchived` | boolean | default `false` (reserved) |
| `isActive` | boolean | default `true`; `false` after removal |
| timestamps | createdAt / updatedAt | |

Indexes:
- `{ conversationId: 1, userId: 1 }` unique — one membership row per user per conversation.
- `{ userId: 1, isActive: 1, conversationId: 1 }` — "my active conversations".

No unbounded arrays exist on conversations, messages or members (no `readBy` array, no embedded participant/message arrays).

### `discuss_messages`

| Field | Type | Notes |
| --- | --- | --- |
| `conversationId` | ObjectId → DiscussConversation | required |
| `senderId` | ObjectId → User | required |
| `clientMessageId` | string | 8–100 chars, `[A-Za-z0-9_-]`, idempotency key |
| `messageType` | `text` \| `system` | default `text`; only server code may create `system` |
| `encryptedContent` | string (base64) | `select: false` |
| `encryptionIv` | string (base64) | 12 random bytes, `select: false` |
| `encryptionAuthTag` | string (base64) | 16 bytes, `select: false` |
| `encryptionKeyVersion` | string | key-ring version, `select: false` |
| `replyToMessageId` | ObjectId → DiscussMessage | optional |
| timestamps | createdAt / updatedAt | |

Indexes:
- `{ conversationId: 1, createdAt: -1, _id: -1 }` — history pagination and latest page.
- `{ conversationId: 1, senderId: 1, clientMessageId: 1 }` unique, partial (`clientMessageId` is a string) — idempotency per sender per conversation.

There is no plaintext column and no preview column. Ciphertext fields are excluded from default queries (`select: false`) and only loaded for decryption in the service layer.

## 3. Encryption at rest

`MessageEncryptionService` implements server-side AES-256-GCM using Node `crypto` only:
- Key ring parsed from `DISCUSS_ENCRYPTION_KEYS` (`version:base64Key` entries, comma/space separated). Active version is `DISCUSS_ENCRYPTION_ACTIVE_KEY_VERSION` or the highest numeric version.
- Each message gets a fresh random 12-byte IV from `randomBytes(12)`.
- AAD is `buildAad(messageId, conversationId, senderId)` — binds ciphertext to stable metadata so ciphertext cannot be moved between messages, conversations or senders.
- Auth tag is verified with `setAuthTag` before decrypting; tampered ciphertext/tag/AAD throws 500 `InternalServerErrorException` (fail closed). Unknown key version or unconfigured key ring throws 503 `ServiceUnavailableException`.
- `encryptionKeyVersion` is stored per message so multiple versions can be decrypted during rotation.

This is **encryption at rest**, not end-to-end encryption. The server holds keys and decrypts for authorized members. Keys are separate from JWT secrets; production startup rejects missing keys and rejects keys equal to JWT secrets. See `docs/discuss/SECURITY.md` for key generation, rotation and backup.

## 4. Authorization model

`DiscussAuthorizationService` is invoked by every REST endpoint and every protected socket event.

- **Authentication:** existing `JwtAuthGuard` on REST (JWT in `access_token` cookie); gateway parses the same cookie. `AuthService.authenticateAccessToken` rejects missing/invalid/expired tokens, inactive users, and tokens whose `ver` does not match `user.authVersion`.
- **Discuss app access:** active, non-portal user, valid company scope, and `chat` menu access resolved by `AccessService.resolveUserAccess(user, companyId)` (active access group scoped to the company with menu id `chat`). The existing ERP menu key `chat` is reused as the Discuss permission key.
- **Company context:** `X-Company-Id` header (REST) or `companyId` query (socket). If omitted and the user has exactly one company in `companyIds`, it is inferred; otherwise 400. Invalid ObjectId 400. `allowedToAllCompanies` bypasses company membership but still requires Discuss access group in that company, and grants no access to private conversations.
- **Eligibility (user picker, direct/group membership):** active, non-portal, in the company, and holding `chat` access in that company. The list excludes the caller. Searches are company-scoped and regex-escaped.
- **Conversation access:** active membership row required. Conversations outside the caller's membership return **404** to avoid revealing existence; cross-company attempts are 403/404 depending on company context (company access check runs first). No privileged surveillance: neither admin status nor `allowedToAllCompanies` grants message access.
- **Group roles:** creator is `owner`. `owner` and `admin` can add members and remove members; owners cannot be removed; admins can only remove ordinary members; nobody can remove themselves via this API. Ordinary members get 403 on management endpoints. Group creation requires ≥1 other eligible member. Adding existing active members is a no-op; adding non-eligible users is 400.
- **History boundary:** all reads (list, context, replies, read receipts, summaries) only include messages with `createdAt >= member.joinedAt`. Newly added members see nothing from before they joined. Removed members lose access immediately (`isActive=false`, socket rooms revoked). Re-added members get a new `joinedAt` (new boundary) and a cleared read cursor.
- **Direct conversations:** exactly two distinct eligible users in the same company; canonical sorted `directKey`; concurrent creation is handled by atomic upsert + unique partial index; duplicate create returns the existing conversation.
- **No IDOR:** message ids, conversation ids, reply targets, read targets and member ids are validated for format and membership/scope; sender identity always comes from the authenticated session, never the request body/DTO (`whitelist` + `forbidNonWhitelisted` global pipe rejects extra fields such as `senderId` or `userId`).

## 5. REST API surface

Base path `/discuss` (no `/api` prefix, matching ERP conventions). All responses are JSON with `Cache-Control: no-store`. DTO allowlisting + `ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true })` are applied globally. See `docs/discuss/API.md` for request/response examples.

- `GET /discuss/context` → `{ available, companies, defaultCompanyId }` — companies where the user currently has Discuss access.
- `GET /discuss/users?q=` → eligible users (limit 25, `q` max 80). Requires company context.
- `GET /discuss/unread` → `{ total, conversations: [{ conversationId, unreadCount }] }`.
- `GET /discuss/conversations?q=` → summaries (recent first). `q` matches group name/description and other members' names.
- `POST /discuss/conversations/direct` `{ participantId }` → summary (201, idempotent).
- `POST /discuss/conversations/group` `{ name, description?, memberIds }` → summary (201).
- `GET /discuss/conversations/:id` → summary.
- `GET /discuss/conversations/:id/members` → member list (with role, joinedAt, read cursor, online).
- `POST /discuss/conversations/:id/members` `{ userIds }` → updated member list (201); owner/admin only.
- `DELETE /discuss/conversations/:id/members/:userId` → `{ removed: true }`; owner/admin only.
- `GET /discuss/conversations/:id/messages?limit=&before=&after=` → `{ messages, nextCursor, hasMore }` (chronological asc, default 30, max 100; `before` and `after` mutually exclusive).
- `GET /discuss/conversations/:id/messages/:messageId/context` → `{ messages, nextCursor, hasMore, hasNewer, targetMessageId }` (up to 20 before + target + messages after, max 40) for jump-to-replied-message.
- `POST /discuss/conversations/:id/messages` `{ content, clientMessageId, replyToMessageId? }` → `{ message, created }` (201; idempotent per sender + clientMessageId).
- `POST /discuss/conversations/:id/read` `{ messageId }` → `{ conversationId, userId, lastReadMessageId?, lastReadAt?, unreadCount }` (200; monotonic, cannot alter other members).

Message view shape: `{ id, conversationId, clientMessageId, messageType, content, sender: { id, name, login, jobTitle?, hasAvatar, updatedAt? }, replyTo?: { id, senderId?, senderName?, excerpt?, createdAt?, unavailable? }, createdAt, updatedAt }`.

Summary shape: `{ id, type, name? (group only), description?, companyId, createdBy, directKey?, lastMessage?: { id, senderId, senderName, preview, createdAt }, lastMessageAt?, members: [...], unreadCount, createdAt, updatedAt }`. Preview is truncated to 160 chars; reply excerpts to ~200.

## 6. Realtime (WebSocket)

- Transport: raw `ws` (`WebSocketServer({ noServer: true })`) attached to the Nest HTTP server's `upgrade` event, path `/discuss/live?companyId=<id>`. Reuses the existing ERP realtime pattern (no Socket.IO dependency).
- Upgrade gate: exact `Origin` match against the comma-separated `ALLOWED_URL` env value; `access_token` cookie required; JWT verified; Discuss/company access resolved. Any failure destroys the socket before upgrade. `CommunicationGateway` now returns early for `/discuss/live` so both gateways can coexist.
- After upgrade: socket is registered in per-user maps, presence connects, `discuss:ready` is sent. Each socket tracks joined conversation rooms, liveness and a per-sweep message budget (120 messages; excess closes with 1008; binary frames close with 1008).
- Client → server envelope: `{ event, payload?, requestId? }`. Events: `discuss:conversation:join`, `discuss:conversation:leave`, `discuss:message:send`, `discuss:message:read`, `discuss:typing:start`, `discuss:typing:stop`. Every protected event revalidates authorization for the target conversation (active membership, same company) and DTOs reject unknown fields. Identities are never read from payloads.
- Server → client envelope: `{ event, data }` (`{ event, requestId, data }` for `discuss:ack`; `{ event, requestId?, statusCode, message }` for `discuss:error`). Events: `discuss:ready`, `discuss:ack`, `discuss:error`, `discuss:message:created`, `discuss:conversation:updated`, `discuss:conversation:removed`, `discuss:message:read`, `discuss:typing:updated`, `discuss:presence:updated`, `discuss:unread:updated`.
- Persistence before broadcast: `discuss:message:send` calls `MessageService.sendMessage` (validate → rate limit → encrypt → persist → update conversation last message). Only after persistence does the gateway emit per-recipient `discuss:message:created` payloads. Each recipient's payload is built separately so reply previews are filtered by that recipient's `joinedAt` boundary (`unavailable: true` if the original is not visible to them).
- Message delivery targets: per-user private delivery via `clientsByUser` for users in the conversation's company; conversation rooms are used for typing events and membership checks. Users cannot subscribe to arbitrary rooms: `join`/`leave`/`send`/`read`/`typing` all run `assertConversationAccess`.
- Presence: `DiscussPresenceService` tracks active sockets per user in memory (multi-tab safe). On last socket disconnect a grace timer (`DISCUSS_PRESENCE_GRACE_MS`, default 5000) delays the offline broadcast to absorb reconnects/flaps. Presence updates go only to peers sharing an active conversation with the user. No database writes.
- Typing: server stores typing state in memory with a 5 s TTL, emits `discuss:typing:updated` to the conversation room, clears on send/leave/disconnect/stop. Not persisted. Rate limited (`DISCUSS_RATE_LIMIT_TYPING_PER_10_SECONDS`).
- Liveness and revocation: every 15 s the gateway pings sockets (terminates sockets that missed the previous pong) and revalidates auth + company access + every joined room. Lost rooms emit `discuss:conversation:removed` and clear typing; revoked sessions/closing sockets use close code `4001`. `removeMember` in `ConversationService` calls `gateway.revokeConversationAccess`, which drops the room and notifies the removed user immediately.
- Rate limiting: `DiscussRateLimitService` uses in-memory sliding/fixed windows keyed per user: messages per minute (60), conversations created per hour (20), typing starts per 10 seconds (20). Over-limit returns 429 on REST and `discuss:error` with 429 on the socket. Configurable via `DISCUSS_RATE_LIMIT_*` env vars.

## 7. Frontend architecture

- **Provider placement:** `frontend/src/app/(portal)/layout.tsx` wraps the portal with `DiscussProvider`, so one WebSocket per browser tab serves both `/web/discuss` and the global notification menu in `StatusBar` / `SearchStatusBar`. Provider state resets and socket closes when the ERP user logs out or switches account; switching company (`switchCompany`) closes the old socket, clears conversation/message/presence/typing state and reconnects with the new `companyId`.
- **Company selection:** `GET /discuss/context` → choose `user.access.currentCompanyId` if available, else `sessionStorage["discuss:companyId"]`, else `defaultCompanyId`, else first available. Only `sessionStorage` stores a company id; never decrypted messages or content.
- **REST client:** `frontend/src/lib/discuss.ts` wraps `apiFetch` with `X-Company-Id`, JSON handling, `suppressGlobalError`, the existing 401 refresh handling, and typed `DiscussApiError`. Socket URL is derived from `NEXT_PUBLIC_BACKEND_URL` (http→ws, https→wss) or `window.location.origin`, path `/discuss/live?companyId=...`.
- **Socket lifecycle:** connect on provider mount/company change; on unexpected close reconnect with exponential backoff (0.8 s base, max 15 s, jitter). Close code `4001` (revoked session) first attempts `POST /auth/refresh` with credentials and then reconnects; intentional teardown (logout, company switch, unmount) clears timers and does not reconnect. On reconnect/ready the client rejoins the selected conversation room, refreshes the conversation list/unread and delta-syncs loaded conversations via `after=<latest cursor>` for each loaded conversation, deduping by server id and own `clientMessageId`.
- **Optimistic send:** user message is appended with a temporary local id, `pending: true`, and a generated `clientMessageId`. Send goes over the socket with a 10 s ack timeout; on timeout or disconnected socket it falls back to REST `POST /conversations/:id/messages` with the same `clientMessageId` (idempotent server-side). Ack/broadcast with the matching sender + `clientMessageId` replaces the optimistic copy (pure helper `mergeMessageList`). Failed sends become `failed: true` with retry action.
- **Unread/read receipts:** `hasReadThrough` compares ObjectIds (monotonic). Read is marked only when a conversation is selected, the tab is visible (`document.visibilityState === "visible"`), and the viewport is near the bottom after latest messages are viewed; marking is monotonic on the server and broadcasts `discuss:message:read` + `discuss:unread:updated` to other tabs/members. Own messages show pending → single check (persisted/sent) → double check (all other members' read cursor reached the message). No "delivered" state is claimed.
- **Replies:** composer shows `ReplyPreview`; sending includes `replyToMessageId`; `MessageList` groups consecutive messages by sender and separates days; a reply preview click calls `jumpToMessage`, which first checks loaded messages and otherwise calls `GET .../messages/:messageId/context`, merges the context window, scrolls to and highlights the target. Unavailable previews are shown as "Original message unavailable" and are not clickable. No recursive rendering (previews show plain excerpt only, depth 1).
- **Copy:** `MessageActions` exposes Reply/Copy on hover, focus-within, keyboard focus and touch (always visible on touch layouts). Copy uses the Clipboard API (`discuss-clipboard.ts`, `navigator.clipboard.writeText` with `execCommand` fallback) on the visible decrypted text only; no ids/metadata; toast `"Message copied"` or an error message when the browser denies clipboard access.
- **Composer:** auto-resizing textarea (max height), Enter sends, Shift+Enter newline, IME composition guarded (`isComposing`/keyCode 229), empty/whitespace disabled, 8000 char backend limit enforced client-side (counter/turn-off), plain text only (rendered as text nodes, never HTML). Disabled future controls (Attach file, Add image, Add emoji) have `title="Coming soon"` tooltips. Reply cancel returns focus to the composer.
- **Layout responsiveness:** `DiscussWorkspace` uses a two-pane layout; on mobile (< md) it shows either the conversation list or the chat pane with a back button. `discuss.css` adds hover-only action visibility, touch-visible actions, typing dots, reduced-motion handling, slim scrollbars, and `main:has(.discuss-root){height:100dvh}` so the composer stays visible above mobile keyboards. No horizontal scroll; `min-w-0` and `break-words` on message content.
- **Accessibility:** landmark/heading structure, labeled icon buttons, `aria-current` on selected conversation, `role="log"`/`aria-live="polite"` message list, focus-visible rings, keyboard-reachable modals/menus from existing Radix primitives, reduced-motion CSS overrides, and existing theme tokens for light/dark.
- **Global integration:** `DiscussNotificationMenu` in `StatusBar` and `SearchStatusBar` shows a Discuss icon button with total unread badge; its dropdown lists up to 6 unread conversations with avatar, name, latest preview, timestamp, unread badge and `Open Discuss` action. Selecting an item navigates to `/web/discuss?c=<conversationId>` which opens that conversation. It updates live from the shared provider regardless of which ERP page is open.
- **Routing:** `/web/discuss` renders `DiscussWorkspace` inside a Suspense boundary with `discuss.css` imported at the `/web/discuss` segment layout. `/web/chats` redirects to `/web/discuss`. `navigation.ts` maps menu key `chat` to label `Discuss`, href `/web/discuss` (existing ERP app launcher/nav reads this configuration).
- **State management:** React state/context only (no Redux/Zustand). Per-conversation message maps keyed by conversation id plus a conversation array; refs mirror state for socket handlers. No decrypted content is written to localStorage/sessionStorage. Search inputs are debounced via `use-debounced-value.ts`.

## 8. Configuration

Environment variables (see `backend/.env.example`):

| Variable | Purpose | Default / notes |
| --- | --- | --- |
| `DISCUSS_ENCRYPTION_KEYS` | key ring `version:base64(32 bytes)` entries, comma/space separated | optional in non-production (runtime 503 if absent); **required in production** and validated at boot |
| `DISCUSS_ENCRYPTION_ACTIVE_KEY_VERSION` | active key version for new messages | defaults to highest numeric version |
| `DISCUSS_PRESENCE_GRACE_MS` | offline grace window after last socket closes | 5000 |
| `DISCUSS_RATE_LIMIT_MESSAGES_PER_MINUTE` | per-user message sends (REST + socket) | 60 |
| `DISCUSS_RATE_LIMIT_CONVERSATIONS_PER_HOUR` | per-user conversation creations | 20 |
| `DISCUSS_RATE_LIMIT_TYPING_PER_10_SECONDS` | per-user typing start events | 20 |

Existing ERP variables reused: `ALLOWED_URL` (comma-separated exact origins allowed for WebSocket Origin check), `MONGODB_URI`, `JWT_ACCESS_SECRET`/`JWT_REFRESH_SECRET`, and frontend `NEXT_PUBLIC_BACKEND_URL` (for REST/socket base URL).

## 9. Testing and verification

| Layer | Suite | Location |
| --- | --- | --- |
| Backend unit | AES-GCM key ring, rotation, unique IV, tamper/AAD failure, missing key, JWT-secret reuse rejection (6 tests) | `backend/src/discuss/encryption/message-encryption.service.spec.ts` |
| Backend integration (requires `PROJECT_TEST_MONGO_URI`) | Access/company scoping/users, direct idempotency + concurrency, groups + roles/membership, encryption at rest/replies/idempotency/validation, pagination + context, read/unread, joinedAt history boundaries + re-add, WebSocket auth/origin/rooms/typing/presence/read/revocation/rate/re-join (9 tests) | `backend/src/discuss/discuss.integration.spec.ts` |
| Frontend unit (Node) | Formatting helpers: cursor encode, read-through, ordering, optimistic merge/dedupe, previews, timestamps, typing summary, read state (9 tests) | `frontend/tests/discuss.test.cjs` |

## 10. Known architectural limitations

- Presence, typing, rate limiting and WebSocket fan-out are **in-process**. Multiple Nest instances require sticky sessions and a shared pub/sub adapter (Redis) plus shared presence/typing stores; the presence service is isolated behind `DISCUSS_PRESENCE_STORE` for that future swap.
- Encryption at rest only; the server can decrypt. Not E2EE.
- Key rotation is supported for decryption (old keys retained) and new encryption (active version), but there is no automatic background re-encryption job.
- No full-text message search (conversation/name search only), no edits/deletes, reactions, uploads, calls or push notifications — all out of Phase 1 scope.
- Lint tooling in this repository is partly broken independently of Discuss: `frontend` `next lint` no longer exists in Next.js 16 (`script` invalid), direct ESLint crashes on the legacy config; backend full lint has pre-existing unrelated errors. Scoped backend ESLint for `src/discuss` passes.
- Automated frontend tests cover pure helpers only; React component/E2E behavior is covered by the manual 21-step checklist (`docs/discuss/MANUAL_TEST_CHECKLIST.md`), which has not been executed by the implementer.
