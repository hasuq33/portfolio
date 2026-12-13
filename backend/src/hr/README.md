# Employees and manual project time

## Rollout

1. Deploy the backend before the frontend. On startup, WorkSeeder inserts missing group templates for the active companies and extends the existing Administrator group with missing HR/time grants. It does not assign users to groups, overwrite edited template grants, create employees, link accounts or send invitations. Check company lists if companies were added after the groups were first seeded. Review Administrator membership.
2. Confirm the Mongoose indexes in hr.schemas.ts exist (create them in the deployment's index migration if automatic index creation is disabled). New collections do not need data backfills. Existing logins without accountType continue to be internal. Projects without either flag behave as disabled. Review projects with existing child tasks: the relationships remain, but new links require enabling Allow Subtasks. There is no automatic conversion from Users or existing project estimates.
3. Assign **HR Administrator** in Settings → Groups for the relevant companies. Add **Employee Account Provisioning** only to staff who manage links and portal access. **Internal Account Provisioning** is an additional requirement for internal grants and links. No HR grant supplies project permissions. Check FRONTEND_URL, SMTP settings and the existing password-reset expiry before sending invitations.
4. In **Employees** (`/web/employees`), create a profile and save it. A work email is optional until provisioning. On the saved profile, use **Account access** to confirm a matching user or grant access. Verify identity independently before confirming; matching a name or email alone is not approval. If needed, give the internal login **Project User** and **Timesheet User** in its companies. Users may need to reload their application grid after a group or link change.
5. As a project creator who manages the project, open **Projects → project → Settings**, enable **Allow Timesheets** and/or **Allow Subtasks**, and save. Make the employee's User a project member and assign the task. Use **Task → Timesheets → Log time** or **Employees → profile → Timesheets → Log time**. A project manager is a member but still requires an active employee and assignment to log time.

## Permissions

All endpoints require the existing authenticated cookie. The server intersects active company membership, company-scoped active group grants, record visibility and ownership. No HR or time model is registered with the unrestricted generic CRUD renderer. Existing FormView, ListView, KanbanView, widgets and URL search are used on the client.

| Grant | Scope |
| --- | --- |
| hr_admin | Read directory and employee history; Create profiles, Write employment fields and managers, Delete = archive/restore. No hard deletion. |
| hr_email | Create enables external mail in Employee Chatter for an authorized HR editor. CRM/Project mail grants do not apply. |
| hr_accounts | Requires HR read/write. Read previews, Create grants portal access, Write links an existing User, Delete revokes an employee link. |
| hr_internal | Create also required for internal grants, links or setup retries. No implicit business groups. |
| timesheets | Read own history via the exact linked employee. Create, Write and Delete govern logging, editing and voiding one's own entries. Requires project/task access, membership, active employee/project/task, assignment and enabled feature for changes. |
| projects / project_tasks | Existing record scope. Project managers with time read can see aggregate time on managed projects/tasks, not other employees' rows. Only project managers with Create and Write for that project can change its settings. |

Without HR rights, an internal linked user sees only their own profile; only photo, mobile and work phone are editable. Archive preserves history and login associations. Revocation removes the employee/user and contact links, retaining audit references. Only a dedicated login created for this employee without groups, other companies or employee links can be suspended. Existing/shared users keep independent business roles. No portal HR self-service: portal identities have an isolated landing page at `/web/portal`, no ERP grants and cannot join internal live rooms.

## Create an employee from an existing User

Open **Settings → Users → a saved user → Create Employee**. Save or discard edits before starting. Eligible companies require Users Read, HR administration Read/Create/Write, and Employee Account Provisioning Read/Write together in the same company. Linking an internal account also needs Internal Account Provisioning Create. The target must be active and allowed in the company. The first eligible company in the user's saved company order is preselected (otherwise the first eligible company alphabetically).

The wizard copies the saved profile, optional avatar and explicit Partner relationship. A Contact is optional; missing links are not inferred from email or name. No User or Contact is created or modified. There is no invitation, password change, company or group assignment. Timesheet eligibility is unchanged. **Employees** opens a single profile or a scoped list including archived links. Existing archived links block creation; authorized HR users can restore the same employee.

## Employee Chatter and activity types

Save an employee to open the shared Chatter panel. The discussion (including attachments, activity details, and sent email history) is visible to authorized company HR readers and the currently linked internal employee. It is **not** a private HR audit log. Linking a different account changes who can see this history. The separate employee audit collection is not published to Chatter.

On active profiles HR editors can manage followers and assign activities to eligible participants. A linked employee can post notes and schedule or complete their own activities. Following does not grant access. Archived records keep the discussion and planned activities without posting or scheduling.

In **Settings → Technical Settings → Communication → Activity Types**, select **Employees** in **Applies to → Business records**. Leave the selection empty for a global type. The **Applies to employees** filter includes both. Changing a type affects future scheduling, not existing activities. An ineligible default responsible user falls back to the scheduler.

The shared thread API and live rooms use `Employee` and the saved employee ID (`/communication/thread/Employee/:id`). Activity types use `resModels: ["Employee"]`. No additional collections or backfill are needed.

## Data and invariants

- **employees**: companyId, name, employeeCode (uppercase; automatic if blank), optional userId and contactId (User and existing Partner), managerId (Employee), workEmail, workPhone, mobile, department and jobPosition (text), joiningDate, active, image (private WebP), hasImage, invitation. A unique (companyId, employeeCode) and a partial unique (companyId, userId) for ObjectIds protect multiple unlinked profiles and one profile per user per company. Manager must be in the same company, active for new links, not self or a descendant.
- **timesheets**: employeeId, projectId, taskId, companyId, date, description, durationMinutes, requestId, voidedAt and voidedBy. Indexes on each reference plus descending date and _id, and unique (createdBy, requestId). Each entry is 1–1440 whole minutes; that is an entry bound, not a daily cap. Date-only YYYY-MM-DD; today, Monday–Sunday weeks and calendar months use the user's timezone (UTC fallback). Audit timestamps are instants.
- Both collections have createdBy, updatedBy (User), timestamps and optimistic version. **employee_audit** stores companyId, employeeId, optional timesheetId, actorId, action, before/after and timestamps. Protect this collection as HR data.
- **users**: accountType (internal/portal), private provisionedEmployeeId. **projects**: allowTimesheets and allowSubtasks booleans, both false by default. Active logged time prevents moving a task to another project. Totals sum non-voided documents once, never a parent roll-up plus its children. Task totals are direct entries. Estimates are converted to minutes, separate from completion progress.

## API

All paths below are relative to the NestJS base URL. Use the existing cookie client and POST JSON unless noted. A version mismatch returns 409. Record access may return 404 for an unavailable record. Field validation returns the existing errors array.

| Route | Contract |
| --- | --- |
| GET /hr/options | Permitted employee companies with per-company admin/create flags. |
| GET /hr/users/:id/employees | Authorized count, singleId for one result, restore options with version, eligible companies, and saved defaults when creation is possible. |
| POST /hr/users/:id/employees | companyId and optional name, department, jobPosition, managerId and joiningDate. Identity is resolved server-side. Returns the Employee; duplicate links (including archived) return 409. The directory's /hr/employees/search accepts userId for the scoped list. |
| /hr/employees/search | q, companyId, filters (active by default, archived, mine, linked, unlinked), order (name, employeeCode, department, jobPosition, joiningDate, recent), groupBy (companyId, department, jobPosition, managerId), offset, limit. Returns records and total. |
| /hr/employees | companyId and name required; optional employeeCode, department, jobPosition, workEmail, workPhone, mobile, joiningDate, managerId. No access fields. |
| GET /hr/employees/:id | Profile and _access. Includes minutes only if permitted. |
| PUT /hr/employees/:id | version and changed profile fields, or only version and active for archive/restore. Company cannot be moved. |
| /hr/managers/search and /hr/managers/read | Existing relation selector contract with X-Company-Id. |
| GET /hr/employees/:id/image | Protected WebP. POST multipart file and version to the same route (2 MB limit); POST /hr/employees/:id/remove-image with version as text to clear. |
| GET /hr/employees/:id/account | Preview the saved work email, eligible user and contact. Conflicts require administrator review. |
| /hr/employees/:id/account | action: portal, internal, link, revoke or resend; version; confirmEmail except on revoke; userId for link/revoke/resend and contactId when a candidate exists. New accounts start without groups. Existing-account links never email a password reset. New or explicitly reactivated dedicated accounts use the existing hashed, one-time reset token. Accepted means submitted to mail transport, not confirmed receipt. Retry only failed sends. |
| GET /hr/time/options/:employeeId | Eligible project/task pairs for the caller's own profile. |
| /hr/time/search | Exactly one of employeeId or taskId; optional q, offset, limit (1–200), period (all, today, week, month, custom with inclusive from/to), order (newest, oldest, longest, shortest, description), groupBy (date, projectId, taskId). Returns records with allowed actions, total count, minutes across all matches, today, employeeName and canCreate. Task view lists only the caller's entries. HR history hides titles/IDs without project and task access. |
| /hr/time | taskId, date, description, durationMinutes, requestId (UUID v4, reuse for a retry of the same submission). No client-supplied owner, project, company or audit fields. Returns _id and version. |
| PUT /hr/time/:id | version and changes to date, description or durationMinutes, or version and void: true. Owner, project and task cannot be changed. |
| GET /hr/time/budget/:model/:id | EmployeeTime returns authorized minutes. TaskTime and ProjectTime return minutes, estimatedMinutes, managed and enabled. |
| /work/records/Project and PUT /work/records/Project/:id | Existing Project API with allowTimesheets and allowSubtasks. Existing ProjectTask.parentTaskId for child tasks. |

Time writes use the same company write lease as project configuration, check current relationships and store the change before notifying subscribers. The existing /communication/live socket accepts EmployeeTime, TaskTime and ProjectTime **record** subscriptions only. On timesheets.updated, reload authorized rows/totals; no entry text or employee data is sent to project watchers. Authorization is checked on subscribe, delivery and periodic checks. On reconnect clients reread the record's time data. For multiple instances use ERP_SHARED_EVENTS as documented in [Projects](../projects/README.md).

## File map

| Area | Main changes |
| --- | --- |
| NestJS HR | New `backend/src/hr/`: schemas, module registration, shared policy, employee and timesheet controllers/services, explicit account actions. Registered in `app.module.ts`. |
| Identity | `schemas/user.schema.ts`, `users/users.service.ts`, `users/users.module.ts`, `auth/auth.service.ts`, `auth/auth.controller.ts`, `auth/jwt-auth.guard.ts`, `mail/mail.service.ts`: account origin, portal boundary, setup and session handling. |
| Projects and live updates | `access/access.constants.ts`, `projects/work.{schemas,policy,service,seeder}.ts`, `projects/work-search.service.ts`, `communication/communication.{module,gateway}.ts`, `communication/record-registry.ts`: scoped grants, project switches, time room authorization and invalidations. |
| Next.js | `app/(portal)/web/{employees,portal}`, portal layout, `context/UserContext.tsx` and `config/navigation.ts`: routes, account boundary, app grid and group editor. |
| ERP views | `components/core/views/employees/`, `components/core/views/projects/{WorkForm.tsx,types.ts}`, `config/project-models.ts`: directory, profiles, settings, shared history and budgets. `components/core/widgets/{duration.tsx,registry.ts}`, `components/types/config.ts` and `lib/duration.ts`: reusable elapsed time input/display. |
| Tests | `backend/src/projects/projects.integration.spec.ts` and `frontend/tests/projects.test.cjs`. |

## Verification and limits

- Run the backend Jest suite with PROJECT_TEST_MONGO_URI pointing to an isolated MongoDB. The Projects integration fixture uses random databases, test users and a mail stub. The frontend duration tests are in frontend/tests/projects.test.cjs.
- Standalone MongoDB writes across collections (including audits, links, setup mail status and notifications) are not a single transaction. Reconcile interrupted operations before retrying a pending setup; check mail transport and use the existing password-reset flow when appropriate. Live invalidations are best effort.
- Group headings apply to the loaded page; the duration total covers the full filtered result. Assignment choices currently load as one list. No timers, payroll, attendance, billing, approvals, department masters or self-service portal were added.
