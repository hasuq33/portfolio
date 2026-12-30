# Discuss — Future Features & Phase 2 Roadmap

Phase 1 intentionally stays inside the agreed scope: direct messages, private groups, encrypted-at-rest text history, replies, copy, typing, presence, read receipts, unread counters, conversation/user search, global unread menu, and responsive light/dark UI. The following ideas are **out of Phase 1 scope** and are listed with the extension points already reserved in the code.

## Horizontal scaling & infrastructure

- **Shared realtime fan-out:** replace in-process WebSocket/room maps with Redis pub/sub (or an adapter) so multiple Nest instances can deliver events across nodes. Sticky WebSocket sessions or a shared connection registry are prerequisites. Extension points: `DiscussGateway` (`clientsByUser`, `emitToUsers`, room emission) and `DISCUSS_PRESENCE_STORE` token.
- **Shared presence/typing/rate-limit stores:** move `DiscussPresenceService`, gateway typing map and `DiscussRateLimitService` to Redis so presence, typing TTLs and limits are consistent across instances. The presence store is already injected through `DISCUSS_PRESENCE_STORE`; rates are isolated in one service.
- **Push notifications / email digests:** web push or email for offline users using existing SMTP configuration. No push infrastructure exists in Phase 1.
- **Presence "last seen":** optional persisted last-active timestamp (explicitly avoided in Phase 1 to keep presence memory-only).

## Messaging features

- **Message editing and deletion** (soft delete/tombstones, audit trail, re-encryption for edit history, UI actions). The hook point is `MessageService` and `MessageActions` (only Reply/Copy are enabled; a "more" actions area is reserved).
- **Emoji reactions / threads / forwarding.** No schema fields exist yet; add separate collections rather than unbounded arrays on messages.
- **Attachments, images, voice notes and calls.** The composer already shows disabled Attach/Image/Emoji buttons with "Coming soon" tooltips; adding uploads requires an attachment pipeline (likely reusing or adapting the existing ERP attachments module) and encryption for file bytes.
- **Rich text / markdown** with safe sanitized rendering. Phase 1 is deliberately plain text to eliminate HTML/XSS risk.
- **Full-text message search.** Phase 1 search covers conversation names and participant names only because message content is encrypted at rest; a future design needs a deliberate tradeoff (searchable encrypted index or explicit plaintext index with separate consent).
- **Server-authored system messages UI:** schema and `messageType: 'system'` exist and are decrypted for display, but there is no creation path/UI yet (member added/removed notices, etc.).
- **Mute / archive / pin / favorites:** `isMuted` and `isArchived` flags exist on membership rows but are not exposed in the UI/API yet.
- **Delivery receipts:** not implemented by design (only pending → sent/single check → read/double check). Adding "delivered" requires a per-recipient delivery tracking design (avoid unbounded `readBy` arrays).
- **Group management depth:** leaving a group voluntarily, role changes (promote/demote admin), group rename/description edit/archive, group avatars. Current API covers create, add, remove (self-removal and owner removal are blocked).
- **Unread notifications per message / mentions (@mentions)** with badges and highlighting.

## Encryption & key management

- **Background re-encryption job:** migrate old-key-version messages to the active key so retired keys can be removed from the ring. Current code supports multi-version decryption and active-key encryption only.
- **KMS / secret manager integration:** load the key ring from AWS KMS/GCP KMS/Vault with envelope encryption and key-version metadata instead of env strings. `MessageEncryptionService` already parses a versioned key ring and stores `encryptionKeyVersion` per message.
- **Per-conversation data keys / envelope encryption:** reduces blast radius of a single key and makes crypto-shredding per conversation possible.
- **Database field-level encryption for metadata** (conversation names, descriptions) if metadata protection becomes a requirement.
- **Audit logging** of security events (access changes, key rotations) without logging message content.

## Frontend & UX

- **Component/E2E automated tests** (React Testing Library or Playwright) for the workspace, composer IME behavior, reply jump, copy fallback, mobile panes, theme contrast and keyboard navigation. Phase 1 includes Node unit tests for pure helpers plus a manual 21-step checklist.
- **Virtualized message list** if measurements show long histories cause issues (currently plain windowed DOM + pagination; virtualization intentionally deferred until measured).
- **Browser/desktop notifications** and unread favicon/title badges (the global in-app `DiscussNotificationMenu` is Phase 1).
- **Link detection/preview cards** with safe external-link handling (needs URL parsing + noopener + no auto-fetch of arbitrary URLs without SSRF protection).
- **Draft persistence per conversation** (currently in-memory only, cleared on conversation switch/unmount).
- **Accessibility audit with real screen readers** and high-contrast theme verification.
- **Localization** (all strings are currently English; date formatting uses the runtime locale).
- **Frontend lint repair:** the repo's `next lint` script is outdated for Next.js 16 and direct ESLint crashes on the legacy configuration; moving to ESLint 9 flat config (with Next.js ESLint config) would restore frontend lint coverage for the whole app, not just Discuss.

## Process / platform

- **Gateway event schema versioning** and typed shared contracts between backend and frontend.
- **Metrics and health checks** for socket counts, presence size, message throughput, decryption failures and rate-limit hits.
- **Retention & compliance tooling:** configurable retention, legal hold, export (with decryption) and deletion workflows.
- **External/guest users** with scoped access (explicitly out of scope; the current eligibility model excludes portal accounts from Discuss by default).
