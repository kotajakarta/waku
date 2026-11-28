# WhatsApp Web Clone (GOWA + Multi-User) Implementation Plan

> **For agentic workers:** Executed inline via `executing-plans` with TDD (`test-driven-development`).

**Goal:** Build a full-stack WhatsApp Web clone backed exclusively by the existing GOWA server, with PostgreSQL + Prisma multi-user authentication and role/device access control.

**Architecture:** Monorepo with `server/` (Express + TypeScript + Prisma + PostgreSQL + Vitest/Supertest) and `client/` (React + Vite + TypeScript + Tailwind CSS + Lucide icons). All WhatsApp operations proxy through Express to GOWA using `.env` credentials (`URL_API`, `SERVICE_USER_GOWA`, `SERVICE_PASSWORD_GOWA`, `DEVICE_ID`) after verifying JWT authentication and per-device access rights in PostgreSQL.

**Tech Stack:** Node.js 24, TypeScript, Express 5, Prisma 6, PostgreSQL, Zod, bcryptjs, jsonwebtoken, multer, React 19, Vite 6, Tailwind CSS 4, Lucide React, Vitest.

## Global Constraints
- Never expose `.env` credentials in logs, responses, or client bundle.
- Check PostgreSQL for existing data before any schema push/migration; never drop/reset tables with data.
- Strict TypeScript (`no any`, explicit return types on exported functions).
- Enforce IDOR protection: every `/api/wa/:deviceId/*` route verifies `UserDeviceAccess` (or `ADMIN` role) and `canSend` on write actions.
- Prevent SSRF on media proxy by allowing only `URL_API` origin and `pps.whatsapp.net`.

## Review Focus
- Non-admin user attempting to access/send on an unassigned `deviceId` must receive `403`.
- User with `canSend: false` attempting to send message/media/react/revoke must receive `403`.
- Invalid/expired JWT or deactivated user (`isActive: false`) must receive `401`.
- SSRF attempt via `/api/wa/:deviceId/media?url=http://169.254.169.254/...` must receive `400`.
- GOWA upstream errors (4xx/5xx/network) must return structured JSON error without leaking Basic Auth headers.

---

### Task 1: Project Scaffolding & Database Check + Prisma Schema
- Create root `package.json`, `server/` and `client/` TypeScript + Vite configs.
- Inspect PostgreSQL `wa-js` database (read-only) to ensure no existing data is harmed.
- Create `server/prisma/schema.prisma` (`User`, `Device`, `UserDeviceAccess`, `MessageLog`) and idempotent seed script `server/prisma/seed.ts`.
- Push schema non-destructively (`prisma db push`) and run seed.

### Task 2: Backend Auth & Multi-User Admin API (TDD)
- Write tests in `server/src/__tests__/auth.test.ts` and `server/src/__tests__/admin.test.ts`.
- Implement `server/src/lib/env.ts`, `server/src/lib/prisma.ts`, `server/src/lib/jwt.ts`, `server/src/middleware/auth.ts`, `server/src/routes/auth.ts`, `server/src/routes/admin.ts`.
- Verify RED → GREEN with Vitest.

### Task 3: Backend GOWA Client, Proxy Routes, Media Proxy & SSE (TDD)
- Write tests in `server/src/__tests__/gowa.test.ts` covering device access control (IDOR), `canSend` enforcement, SSRF media guard, chat/message proxy, send message, and webhook SSE broadcast.
- Implement `server/src/services/gowaClient.ts`, `server/src/services/sseHub.ts`, `server/src/routes/wa.ts`, `server/src/routes/webhook.ts`, `server/src/app.ts`, `server/src/index.ts`.
- Verify RED → GREEN with Vitest.

### Task 4: Frontend WhatsApp Web Clone (React + Vite + TypeScript)
- Build authentic WhatsApp Web UI (Dark & Light themes, doodle chat background, 3-pane layout):
  - `LoginPage`: clean WhatsApp Web login.
  - `NavRail`: Chats, Contacts/New Chat, Devices/QR, Admin Users (Admin only), Theme toggle, Logout.
  - `ChatSidebar`: Device switcher, connection status dot, search, filter chips (`All`, `Unread`, `Groups`), chat list with avatars & timestamps.
  - `ChatWindow`: Header, date-grouped message bubbles with tails, group sender colors, media preview & lightbox, reactions, hover menu (Reply, React, Revoke), reply bar, composer with image/file upload & emoji picker.
  - `DeviceModal`: QR code scan from GOWA, status, reconnect/logout, add device (Admin).
  - `AdminUsersModal`: Create/edit/toggle/delete users, assign devices & `canSend` permission.
  - `NewChatModal`: Pick GOWA contact or enter phone number.
- Real-time updates via SSE + smart polling fallback.

### Task 5: Full Verification & Security Review
- Run `tsc --noEmit` on server and client.
- Run `npm test` (server Vitest suite) and `npm run build` (server & client).
- Smoke-test live Express server against GOWA and PostgreSQL.
- Perform security review table and `git diff --stat`.
