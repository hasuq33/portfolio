# Discuss Phase 1 — Implementation Plan

## Repository findings (verified)

- Frontend: Next.js 16 App Router, React 19, TypeScript, Tailwind v4, shadcn-style UI in `frontend/src/components/ui`, existing light/dark tokens via `data-workspace` / `data-crm-workspace`.
- Backend: NestJS 11, Mongoose 8, JWT access/refresh cookies (`access_token`, `refresh_token`), `JwtAuthGuard`, `AccessService`, `User`, `Group`, `Company` schemas.
- ERP navigation: `frontend/src/config/navigation.ts` (`chat` menu key -> `/web/chats`, currently a stub), app grid, `StatusBar`, `SearchStatusBar`.
- Realtime: existing `ws` gateway at `/communication/live` using cookie auth, origin checks, per-socket revalidation. No Socket.IO dependency; reuse the same raw `ws` pattern with a dedicated `/discuss/live` endpoint.
- Multi-company: `allowedToAllCompanies` + `companyIds`, group access filtered by company; `AccessService.resolveUserAccess(user, companyId)` validates company membership and returns menu/model permissions.
- Logging/activity: existing `communication` module is business-record chatter; do not modify it. Discuss is isolated and can reuse services later.

## Architecture

- `backend/src/discuss` Nest module:
  - `conversations/`: conversation + membership schemas, service, controller, DTOs.
  - `messages/`: message schema, service, controller, DTOs.
  - `gateway/`: `DiscussGateway` on `/discuss/live` (raw `ws`, cookie-auth, per-room membership checks).
  - `presence/`: in-memory presence store behind an interface, grace-period disconnects.
  - `encryption/`: AES-256-GCM keyring, versioned keys, AAD metadata, base64 ciphertext/IV/tag.
  - `authorization/`: company context, Discuss access (`chat` menu), membership, eligible users, role checks.
  - `common/`: rate limiter, no-store middleware, socket DTO validator.
- Permissions adapt existing conventions:
  - Discuss application access = active internal user + authorized company + group menu permission `chat`.
  - Send messages / create private groups = same `chat` access.
  - Manage group membership = group role `owner` or `admin` (owner cannot be removed; admin cannot remove owners/admins).
- Direct conversations: canonical `directKey = direct:<companyId>:<sortedUserIds>`, unique partial index, atomic upsert, exactly two eligible users.
- Group membership: `joinedAt` is the visibility boundary; messages before a member's join are not returned and cannot be replied to. Removal sets `isActive=false`, evicts sockets immediately.
- Messages: ciphertext only in MongoDB (`select:false` on encryption fields), idempotent `(conversationId, senderId, clientMessageId)`, cursor pagination by `(createdAt, _id)`.
- Realtime: user room implicit via `clientsByUser`; explicit validated conversation rooms; typing/read events in rooms; message payloads emitted to authorized user rooms with per-member reply filtering. Periodic 15s sweep revalidates JWT, company access, `chat` permission and joined rooms.
- Frontend:
  - `DiscussProvider` in portal layout owns one WebSocket per tab, conversation list, unread, presence, typing, optimistic messages, retries, selected conversation.
  - `/web/discuss` page + reusable components under `frontend/src/components/discuss`.
  - Global `DiscussNotificationMenu` in `StatusBar` and `SearchStatusBar`.
  - Reuse existing `ui` primitives (Button, Dialog, DropdownMenu, Avatar, Input, Textarea, Sheet).
- Security: DTO allowlisting, origin validation on WS, no-store responses, rate limits (message/group creation/typing), no plaintext logs, no client-trusted identities, production HTTPS/WSS assumed behind reverse proxy.

## Stages

- Stage A: docs, module registration, schemas/indexes, env/encryption config.
- Stage B: encryption, authz, conversation/message services, REST controllers, backend tests.
- Stage C: WS gateway, presence, typing, read/unread sync.
- Stage D/E: Discuss UI, creation modals, replies, copy, global menu, responsive/themes.
- Stage F: validation (lint, typecheck, build, tests), security/perf review, final docs/report.
