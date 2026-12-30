# Discuss Phase 1 — Progress & Handoff

## Phase 1.1 upgrade

- Stage 1: added the unread filter, collapsible conversation sections, in-memory drafts, initial unread positioning, prepend anchoring, and reduced-motion-aware scrolling. Existing reply, copy, retry, idempotency and authentication paths were reused. Frontend TypeScript and 10 Discuss helper tests passed.
- Stage 2: added conditional edits with existing encryption, body-free tombstones, private-room reaction invalidations, a targeted snapshot endpoint for reconnects, and a lazy composer emoji picker. Frontend TypeScript and helper tests passed. The targeted two-user backend test passed (ownership, stale revision, fresh IV, idempotent reactions, deleted replies).
- Stage 3: added private starred messages, pin and mute preferences, manual unread markers, and muted-conversation filtering in the global notification menu. The two-user, multi-tab privacy test passed.
- Stage 4 backend: Nest production build and scoped ESLint passed. The full Discuss/encryption run passed 17/17 tests (11 MongoDB/HTTP/WebSocket integration, 6 encryption unit) using a temporary local database. The sandboxed Windows test process was terminated; the isolated approved rerun passed.
- Stage 4 frontend: all 103 frontend tests passed, including all 12 Discuss helper tests. The isolated browser build used an offline font fixture for the sandbox. The final normal Next.js Turbopack production build and TypeScript passed with the project's normal fonts and backend configuration. Frontend ESLint is still blocked by the existing legacy-config circular JSON error.
- Stage 4 browser: isolated Chrome sessions verified live send, reply focus and copy; edit, private stars and jump-to-message; tombstones and deleted reply previews; draft switching and emoji insertion; pin, mute and unread preferences; pagination, no scroll jump on incoming messages, a second tab and socket reconnect. A separate 390 px dark touch-viewport run passed composer visibility, no page overflow, and Back navigation. Physical-device soft keyboard behavior and production-scale load were not tested.

### Phase 1.1 storage and API

- Existing collections: message records have an optional revision, edit timestamp, and tombstone metadata; membership records have optional pin, mute and manual-unread preferences. Existing records default to no preferences and revision zero. Optimistic sends still use the original client message ID.
- New collections: `discuss_message_reactions` (unique message/user/emoji) and `discuss_message_stars` (unique user/message). A star stores identifiers, never a copy of message content.
- New endpoints: `PATCH/DELETE /discuss/conversations/:id/messages/:messageId`; `POST …/messages/snapshot`, `…/:messageId/reaction`, and `…/:messageId/star`; `GET /discuss/starred`; `PATCH /discuss/conversations/:id/preferences`.
- Message mutations broadcast identifiers only. The client re-fetches authorized messages in batches (100 IDs maximum), including on reconnect. Star and preference events go only to the owning user's sessions.
- Deletion removes the encrypted body, IV, authentication tag and key version from the active record and preserves a tombstone. Existing backups may still retain previously stored ciphertext. The system does not claim deletion from backups or end-to-end encryption.
- Composer drafts are memory-only, scoped to the signed-in provider and conversation, and cleared on company/session change or when a conversation disappears from the authorized list. The retry bubble retains failed submissions and their idempotency key.
- Main changes: `backend/src/discuss/{conversations,messages,authorization}`, Discuss controllers/types, `frontend/src/components/discuss`, `frontend/src/context/DiscussContext.tsx`, the Discuss API and formatting helpers, and the Discuss tests. No changes to other ERP apps.

The original Phase 1 handoff below is historical. Its out-of-scope list reflects Phase 1 before this upgrade.

Status: **Implementation complete (Stages A–F)**; all build/typecheck and automated tests listed below were executed and passed. Manual browser checklist is provided but not executed by the implementer. Nothing has been committed or pushed.

## Stage status

| Stage | Scope | Status |
| --- | --- | --- |
| A | Repo analysis, docs skeleton, module registration, schemas/indexes, env validation, `.env.example` | Done |
| B | Encryption service, authorization service, conversation/message services, REST controllers/DTOs, backend unit + integration tests | Done (unit 6/6, integration 9/9) |
| C | WebSocket gateway `/discuss/live`, presence, typing, read receipts, unread sync, revocation sweep | Done (covered by integration suite) |
| D/E | Discuss UI (`/web/discuss`), all components, modals, replies, copy, global notification menu, light/dark responsive styling | Done; typecheck + production build pass |
| F | Verification, security/perf review, docs, final report | Done (see limitations below) |

## Files added / changed

### Backend (changed existing files)

- `backend/src/app.module.ts` — registers `DiscussModule`.
- `backend/src/config/environment.validation.ts` — validates `DISCUSS_ENCRYPTION_KEYS` key ring, rejects keys equal to JWT secrets, requires keys in production.
- `backend/.env.example` — Discuss env placeholders and generation hint.
- `backend/src/communication/communication.gateway.ts` — one-line skip for `/discuss/live` upgrade path so the existing chatter gateway does not destroy Discuss sockets (no chatter logic changed).

### Backend (new, `backend/src/discuss/`)

- `discuss.module.ts`
- `enums/discuss.enums.ts` — conversation types, roles, message types, limits (30/100/8000).
- `interfaces/discuss.types.ts` — shared service/payload types.
- `conversations/conversation.schema.ts` — `DiscussConversation` (`discuss_conversations`), indexes.
- `conversations/conversation-member.schema.ts` — `DiscussConversationMember` (`discuss_conversation_members`), indexes.
- `messages/message.schema.ts` — `DiscussMessage` (`discuss_messages`), indexes, ciphertext fields `select: false`.
- `conversations/dto/conversation.dto.ts`, `messages/dto/message.dto.ts` — validation DTOs for REST and socket.
- `encryption/message-encryption.service.ts` — AES-256-GCM key ring, AAD, rotation, fail-closed errors.
- `authorization/discuss-authorization.service.ts` — company context, Discuss access (`chat`), roles, eligibility, presence peers.
- `common/discuss-rate-limit.service.ts`, `common/discuss-no-store.interceptor.ts`.
- `presence/presence.service.ts` — in-memory multi-socket presence with grace timers behind `DISCUSS_PRESENCE_STORE`.
- `conversations/conversation.service.ts`, `conversations/conversation.controller.ts` — conversations, members, context/users/unread routes.
- `messages/message.service.ts`, `messages/message.controller.ts` — send/list/context/read with encryption and idempotency.
- `gateway/discuss.gateway.ts` — raw `ws` gateway at `/discuss/live`.
- `encryption/message-encryption.service.spec.ts` — backend unit tests (6).
- `discuss.integration.spec.ts` — backend integration tests (9) against real MongoDB when `PROJECT_TEST_MONGO_URI` is set.

### Frontend (changed existing files)

- `frontend/src/app/(portal)/layout.tsx` — wraps portal in `DiscussProvider`.
- `frontend/src/app/(portal)/web/chats/page.tsx` — redirects to `/web/discuss`.
- `frontend/src/config/navigation.ts` — `chat` menu key label `Discuss`, href `/web/discuss`.
- `frontend/src/components/web/StatusBar.tsx`, `SearchStatusBar.tsx` — render `DiscussNotificationMenu`.
- `frontend/package.json` — added `test:discuss` script (no dependency changes anywhere).

### Frontend (new files)

- `frontend/src/lib/discuss.ts` — typed REST client, socket URL builder, `clientMessageId` generator, types.
- `frontend/src/lib/discuss-format.ts` — pure formatting/merge/read-state helpers.
- `frontend/src/lib/discuss-clipboard.ts` — Clipboard API copy with fallback.
- `frontend/src/context/DiscussContext.tsx` — single per-tab socket, company selection, state, optimistic send, reconnect/delta sync, read logic, typing/presence, toasts.
- `frontend/src/components/discuss/`: `DiscussAvatar.tsx`, `PresenceIndicator.tsx`, `UnreadBadge.tsx`, `ReplyPreview.tsx`, `TypingIndicator.tsx`, `MessageActions.tsx`, `MessageBubble.tsx`, `ConversationListItem.tsx`, `ConversationList.tsx`, `ConversationHeader.tsx`, `EmptyConversationState.tsx`, `ConversationSidebar.tsx`, `MessageComposer.tsx`, `MessageList.tsx`, `use-debounced-value.ts`, `NewConversationModal.tsx`, `CreateGroupModal.tsx`, `GroupMembersDialog.tsx`, `DiscussNotificationMenu.tsx`, `DiscussWorkspace.tsx`.
- `frontend/src/app/(portal)/web/discuss/`: `layout.tsx`, `page.tsx`, `discuss.css`.
- `frontend/tests/discuss.test.cjs` — Node unit tests for helpers (9).

### Docs

- `docs/discuss/IMPLEMENTATION_PLAN.md`
- `docs/discuss/ARCHITECTURE.md`
- `docs/discuss/API.md`
- `docs/discuss/SECURITY.md`
- `docs/discuss/FUTURE_FEATURES.md`
- `docs/discuss/PROGRESS.md` (this file)
- `docs/discuss/MANUAL_TEST_CHECKLIST.md`

## Key decisions

- **Realtime:** reuse the ERP's raw `ws` pattern with a dedicated `/discuss/live` gateway rather than adding Socket.IO. No new runtime dependencies were added in backend or frontend.
- **Permissions:** `chat` menu permission key reused as the Discuss app permission; label changed to "Discuss"; route `/web/discuss` matches the `/web/*` ERP convention. Portal/inactive users denied by default; group roles gate membership management.
- **Company scope:** `X-Company-Id` (REST) / `companyId` query (socket); infer when the user has one company; `GET /discuss/context` drives the frontend company switcher and availability. `allowedToAllCompanies` still requires Discuss access in that company and never bypasses conversation membership.
- **Collections:** `discuss_conversations`, `discuss_conversation_members`, `discuss_messages` (models `DiscussConversation`, `DiscussConversationMember`, `DiscussMessage`).
- **Encryption:** `DISCUSS_ENCRYPTION_KEYS` = `version:base64key` entries; AES-256-GCM; random 12-byte IV per message; AAD = messageId + conversationId + senderId; `encryptionKeyVersion` stored per message; active version from `DISCUSS_ENCRYPTION_ACTIVE_KEY_VERSION` or highest numeric. Required in production. Tampered data → 500, missing key/version/config → 503, fail closed.
- **Message history visibility:** `createdAt >= member.joinedAt`; removed members revoked immediately; re-added members get a new `joinedAt` and cleared read cursor.
- **Direct conversations:** canonical `directKey = direct:<companyId>:<sortedIds>`, unique partial index, concurrent-safe upsert; duplicate creates return the same conversation with 201.
- **Idempotency:** `clientMessageId` + unique partial index `(conversationId, senderId, clientMessageId)` for REST and socket; duplicate returns existing message with `created: false`, E11000 race resolved to existing row; broadcast only on `created: true`.
- **Read receipts:** per-member monotonic `lastReadMessageId`; atomic conditional update so out-of-order calls cannot move backwards or affect other members; own messages never unread.
- **Gateway security:** exact Origin match against `ALLOWED_URL`, cookie auth, DTO allowlists, per-event revalidation, 15 s ping + re-auth/room sweep, close `4001` on revoked auth, 120 messages per 15 s per socket, immediate room removal on membership removal.
- **Frontend state:** React context/state only; one socket per tab in the portal layout; optimistic messages keyed by `clientMessageId`; delta sync with `after` cursor on reconnect; decrypted content kept in memory only; `sessionStorage` stores only selected company id.
- **Frontend UI:** existing `ui` primitives (Button, Dialog, DropdownMenu, Avatar, Input, Textarea, Sheet) and theme tokens; disabled future composer controls show "Coming soon"; custom toast rendered by provider (no toast library existed).

## Commands executed and results

| Command (working dir) | Result |
| --- | --- |
| `npx jest src/discuss/encryption/message-encryption.service.spec.ts --runInBand` (`backend`) | **Pass** — 6/6 tests |
| `$env:PROJECT_TEST_MONGO_URI='mongodb://127.0.0.1:27017/discuss_test'; npx jest src/discuss/discuss.integration.spec.ts --runInBand` (`backend`) | **Pass** — 9/9 tests (~23.6 s), real local MongoDB |
| `npm run build` (`backend`) | **Pass** — `nest build` exit 0 |
| `npx eslint src/discuss src/communication/communication.gateway.ts` (`backend`) | **Pass** — exit 0, 0 errors/warnings for these paths |
| `npx tsc --noEmit` (`frontend`) | **Pass** — exit 0 |
| `npm run build` (`frontend`) | **Pass** — Next.js 16.1.6 production build, 33 static pages generated; `/web/discuss` and `/web/chats` present |
| `npm run test:discuss` (`frontend`) | **Pass** — 9/9 Node tests |
| `npm run lint` (`frontend`) | **Not usable** — script `next lint` fails with `Invalid project directory ...\frontend\lint` because Next.js 16 removed `next lint`; direct `npx eslint` crashes on the repo's legacy ESLint config (`Converting circular structure to JSON`). Pre-existing repo tooling issue, unrelated to Discuss. |
| `npm run lint` (`backend`, full repo) | **Pre-existing failures** in unrelated files; scoped lint for Discuss passes. |

## Known limitations / open items

- **Manual browser verification not executed.** `MANUAL_TEST_CHECKLIST.md` (21 steps) must be run by a human in a real browser with live accounts; automated frontend tests only cover pure helper functions (`discuss-format.ts`). Component behavior (clipboard, IME, mobile keyboard, scroll restoration, notifications menu, themes) was validated by typecheck/build/code review only.
- **Frontend lint unavailable** due to broken repo ESLint setup (Next 16 `next lint` removal + legacy config crash). Not fixed to avoid unrelated tooling refactor.
- **Single-instance realtime:** presence, typing state, rate limits and socket fan-out are in-process. Horizontal scaling needs Redis pub/sub + shared stores + sticky connections; presence injection token is reserved for that.
- **Encryption at rest only**, not E2EE. No automatic re-encryption job for old key versions; rotation requires retaining old keys until messages are migrated.
- **Test isolation note:** integration tests use a dedicated database (`codex_discuss_test_<uuid>`), connect through an overridden Mongoose connection, and drop that database after the run; they are skipped when `PROJECT_TEST_MONGO_URI` is unset.
- **Scope exclusions intentionally unimplemented:** uploads/media, calls/voice, AI, reactions, edit/delete, public channels, full-text message search, external users, push notifications, system-message creation UI, mute/archive UI, delivery receipts. Composer toolbar placeholders are disabled with "Coming soon".
- **Rate limiters are per process**, not per cluster, and reset on restart.
- **Pre-existing modified files:** the working tree contained many unrelated modified files (e.g. access, attachments, auth, blogs, common, schemas, seeder) before/alongside this work; Discuss changes did not touch them except the four backend files and six frontend files listed above.

## Resumption notes

- To run all Discuss checks from a clean shell:
  - Backend: `npm run build`; `npx jest src/discuss/encryption/message-encryption.service.spec.ts --runInBand`; with MongoDB running set `PROJECT_TEST_MONGO_URI='mongodb://127.0.0.1:27017/discuss_test'` and run `npx jest src/discuss/discuss.integration.spec.ts --runInBand`; `npx eslint src/discuss`.
  - Frontend: `npx tsc --noEmit`; `npm run test:discuss`; `npm run build`.
- For local manual testing, set `DISCUSS_ENCRYPTION_KEYS=1:<base64 32 bytes>` in `backend/.env`, `ALLOWED_URL=http://localhost:3000` (or the actual frontend origin), and ensure test users have an active group containing the `chat` menu item for the company.
- No commits were made; review `git diff` / untracked files before committing. Do not commit real `.env` values or encryption keys.
