# Projects and shared record communication

## Start and configure

Use the existing backend and frontend startup commands and JWT cookie configuration. Install the backend lockfile dependencies (including ws) and use MongoDB 5.0 or newer for the board's windowed query. The frontend's NEXT_PUBLIC_BACKEND_URL and the backend's ALLOWED_URL must agree with the actual deployment, including scheme and port. Proxy WebSocket upgrades for /communication/live; use HTTPS/WSS in production.

After a backend restart with an active company, WorkSeeder inserts the four missing access group templates and six missing activity types. It does not assign users to the template groups. Existing Administrator groups gain missing project/technical grants. Assign ordinary users through the existing Settings group and company controls. Templates are initialized with currently active companies; review the scope before assigning and explicitly add new companies later. Project and task stage templates are initialized per company on stage lookup or creation. Reorder a stage or activity type by editing its sequence (lower first); archive instead of deleting.

| Group | Default scope |
| --- | --- |
| Project Administrator | All projects in granted companies, configuration including global stages and tags, external email |
| Project Manager | Creates projects, manages own projects and their rosters and project-specific task stages |
| Project User | Reads accessible projects, creates tasks as a member, can take unassigned work and edit own assigned tasks |
| Technical Settings | Global activity type administration only; no project, task or SMTP rights |

Permissions are additive and company-scoped through the existing active groups. The technical configuration itself is global. A grant in a company therefore allows editing defaults used throughout the installation. The separate project_email create permission is required for external mail. Following, starring and knowing a URL never grant business access.

## Navigation and API boundaries

- /web/projects: cards or list. Open a card for its tasks or use its menu for the form. /web/projects/new and /web/projects/:id use the shared form.
- /web/projects/my-tasks and /web/projects/tasks: board or list, with /new and /:id. Use the grip for drag and drop or the card menu to move. Manual order is per project and stage. Only stage grouping can be moved by drag; other groupings are read-only projections. Group counts for tags and assignees include each matching membership; the overall count counts each record once. Saved searches are local to this browser, user and section (one snapshot each).
- /web/projects/configuration/{project-stages,task-stages,tags}: shared ModelWorkspace, with independent server permissions. Empty project scope on a task stage means shared across that company. A used stage cannot be archived or redefined as a completion stage; move its records first.
- /web/settings/technical/communication/activity-types: Settings → Technical Settings → Communication → Activity Types. Only the technical APIs under /communication/types permit administration. Empty applicability means all registered models. The six stable seed codes are todo, email, call, meeting, follow_up and review; upserts never overwrite customizations or reactivate archived types.
- /work/records/{Project,ProjectTask}: POST create, GET /:id, PUT /:id, POST /search, PUT /:id/favorite. Workflow actions go through POST /work/tasks/:id/action. Company, roster, stage, parent hierarchy and optimistic version checks live in the services, not in browser filters. On conflict reload the saved record before reapplying changes.
- /work/opportunity/:id: GET returns creation/link information; POST explicitly creates or reuses a project. The CRM read scope and project creation scope must both allow it. Customer is the CRM customer/contact name; there is no new customer master. No automatic won trigger.
- /communication/thread/:model/:id resolves an authorized record before history, files, followers, notes, email or activity operations. The registered threads are Project, ProjectTask and CrmLead. Both CRM forms share the CrmLead thread; CrmOpportunity is an activity applicability value, not a separate thread. Extending this requires a registry resolver, participant policy and schema/model allowlist, not a new mail store. No generic model names from requests are passed through to MongoDB.

## MongoDB data dictionary

Schemas and indexes are defined in work.schemas.ts and ../communication/communication.schemas.ts. Normal collections use Mongoose timestamps. Relationships use ObjectIds, not embedded copies of users. Calendar dates are YYYY-MM-DD in the acting user's timezone (UTC fallback); event timestamps are instants.

| Collection | Fields, relationships and invariants |
| --- | --- |
| projects | name, unique reference, companyId, description, managerId, memberIds, customerName, optional unique opportunityId, stageId, visibility (members/company), startDate, deadline, estimatedHours, tagIds, color, active, createdBy, version. Progress is derived from active tasks. |
| project_tasks | Shared name/reference/company/description/dates/hours/tags/audit fields plus projectId, parentTaskId (same project, acyclic), assigneeIds, stageId, priority 0–3, isUrgent, taskType, sequence, startedAt, completedAt. Indexes cover pipeline, assignee, urgency, deadline and parent paths. |
| project_stages, task_stages | name, companyId, sequence, fold, isDone, seedKey, active, createdBy, version. Task stages also have projectIds and isWorking. Start uses a working stage, Done a completion stage, and reopening clears completedAt. These are workflow actions, not timers. |
| project_tags | companyId, name (case-insensitive unique per company), color, active, version, createdBy. Shared by projects and tasks. |
| work_favorites | Unique userId + resModel + resId with companyId. Not shared priority or urgency. |
| mail_activity_types | Unique permanent code, name, description, category, allowlisted icon, sequence, defaultSummary, defaultNote, delayCount, delayUnit, defaultUserId, resModels, active, isSystem, version, creator/editor. |
| mail_activities | Thread key (companyId, resModel, resId), typeId, snapshot typeName/icon, assignedTo, summary, description, dueDate, status (planned/done/cancelled), feedback, completedAt, createdBy, version. Changed defaults never rewrite scheduled work. |
| mail_messages | Thread key, authorId/name, note/system/email, body, changes (field, before, after), mentionedIds, attachmentIds. Unique authorId + requestId for user submissions. Email also stores explicit recipients, subject, delivery, attempts, attemptedAt, providerId and failure. System history is server-generated. |
| mail_followers | Unique thread key + userId, notify. Opt-in; no automatic subscription of all company users. |
| mail_notifications | Thread key, userId, sourceId, kind, seen. Unique user/source/kind. Unread state is displayed on the record. |
| mail_files | Private thread-bound image bytes, owner, name and draft expiration. Up to three images per message, 2 MB each. Never use public blog media URLs for private uploads. |
| project_write_leases, mail_live_events | Short company leases serialize cross-document workflow validation. Optional TTL events support multi-instance invalidation. Neither is a business ledger. |

## Operations and limitations

The web client multiplexes subscriptions over one connection. The server checks an authenticated cookie, exact Origin and current access, and emits typed invalidations after saving. Clients read canonical records over authorized HTTP. History loads 30 messages at a time, deduplicates by persistent ID and reconciles on reconnect. A dirty form is not replaced by incoming changes. If deploying multiple backend instances against the same database, enable ERP_SHARED_EVENTS=true on each. The best-effort relay polls every second and expires old signals; it is not a durable message queue. Reopening a record always reads MongoDB.

Use the existing SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD and MAIL_FROM settings. Only Send Email sends externally. Notes, mentions, following and scheduling an Email or Meeting do not send anything to customers or create calendar events. The persisted message doubles as the outbox. A worker claims queued mail and rechecks permissions. Accepted means SMTP acceptance, not inbox delivery. Retry is limited to two retries after definite failures. For ambiguous or partial sends check the provider before sending manually. No inbound mail sync.

Business writes, history and notification inserts are separate operations on standalone MongoDB, not an all-or-nothing transaction. A database failure between writes can require reconciliation. Validate multi-instance rollout, backup/restore and real SMTP delivery in staging. Rich-text descriptions disable public editor media; use private Chatter images. Subtasks and manual timesheets are opt-in in Project Settings. See [Employees and manual project time](../hr/README.md) for permissions, historical data and deployment.

## File map

| Area | Implementation |
| --- | --- |
| Backend projects | backend/src/projects: model registration, work schemas, validation, policy, stage and tag configuration, search/aggregation, workflows, controllers, initialization, integration tests. ProjectsModule is imported by backend/src/app.module.ts. |
| Backend communication | backend/src/communication: thread and activity schemas, record registry, type management, thread service, authenticated live gateway and controllers. The existing mail service supplies SMTP transport. The backend package lock includes ws and its types. |
| Shared access | backend/src/access/access.constants.ts and frontend/src/config/navigation.ts define groups' selectable menu and model permissions. AuthService and UserContext expose the existing timezone. |
| Routes | frontend/src/app/(portal)/web/projects replaces the placeholder with the shell and shared optional route. The Settings layout and technical/communication/activity-types routes host the global configuration. The CRM record route adds OpportunityProjectAction. |
| View components | frontend/src/components/core/views/projects, frontend/src/config/project-models.ts, frontend/src/components/communication and frontend/src/lib/record-api.ts hold the collection, board, form, record signals and discussion client. Shared FormView, ModelWorkspace, ListView, KanbanView, model-view-config, SideBar, widget registry/types, HTML widget and portal theme selectors were extended for these views. |
| Tests | backend/src/projects/projects.integration.spec.ts and frontend/tests/projects.test.cjs cover this module. Test-only type annotations for the existing CRM, group and user fixtures support the full TypeScript check. The opt-in blog fixture provides the common controller's CRM dependency. |

## Verification commands

Run npm run build in each app. In backend, set PROJECT_TEST_MONGO_URI to a dedicated disposable MongoDB server and run npx jest --runInBand projects.integration. The suite creates a randomized test database, uses simulated mail transport and drops only its own test database. Without that variable external integration tests are skipped. In frontend run node --test tests/projects.test.cjs. Test browser sessions with distinct users, including one without administration rights.
