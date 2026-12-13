# CRM: records, sales teams and pipeline

## What changed

The active CRM already shared the `crm_leads` collection for leads and
opportunities. Previously, conversion accepted only an empty body and could
inherit an inactive salesperson. The HTTP regression reproduced a successful
201 response for that case. The board also chose its company and filters
independently of the list view, so opening Opportunities could show a different
company from the converted record's company.

Conversion still updates that same document. It checks company, read/write
scope, active lead type, assignment and an applicable open stage, then updates
the type, version, timestamps and embedded audit event in one conditional write.
The CRM document, its original ID and any external references to it stay intact.
The stage reservation prevents a referenced stage from being deleted or having
its eligibility changed during assignment. It has no effect on an opportunity
if conversion fails. A repeat or stale write returns 409 if the record is still
visible; no transaction or replica set is required for conversion.

The unified schema adds team, optional currency code, version, active flag,
stage/closure timestamps, structured loss reason, internal notes and history.
`CrmSalesTeam` and `CrmLostReason` are company-owned documents. Team membership
uses existing users, with the leader implicitly eligible. Stages can apply to
specific teams, or to all teams in their company when the team array is empty.
Company ownership is immutable. A team administrator cannot remove an assignee from the
roster while they have open records in that team. Archived teams cannot receive
new assignments. Existing records retain historical references to archived
teams and stages.

## Access and daily use

- Use the existing CRM menu and `leads` CRUD permissions. The active
  `Administrator` group makes CRM configuration and company-wide assignments
  available only in companies covered by company membership and the matching
  action permission.
- Other salespeople can see and qualify their own leads and opportunities. To
  open a managed team's records, give the team leader a company-scoped
  `CRM (Managed team records)` read grant in Groups. Write on that grant adds
  managed-team edits/assignments when CRM write is also granted. This neither
  grants company administration nor allows access to unrelated teams.
- Find **Leads**, **Opportunities**, and **Sales Teams** under CRM. Configure
  stages, tags and loss reasons under **Configuration**. Stages are reordered by
  sequence; a referenced stage's applicability or Won designation is protected.
- Opportunities and teams support Kanban/List via `?view=kanban` or
  `?view=list`. Record browsing preserves company, team, search, and filters.
  A team board shows shared and dedicated stages even when empty. The all-teams
  board shows shared stages and a separate lane for other stages.
- Moving into a Won stage or using Mark Won records 100% probability and
  closure. Mark Lost hides the deal from default results; use the Lost filter
  and Reopen to restore it. Past loss reasons and notes remain in history.
- Board columns are paginated and fetch their cards when visible. Counts and
  amounts come from MongoDB queries using the same authorization as record
  reads. Currency totals are separate; legacy currency-neutral values are
  labelled separately and no exchange rates are assumed. Sales teams show
  visible open pipeline value and won revenue for the current UTC month.

## Chatter and activities

The Activities column and Kanban cards show the earliest planned activity plus
overdue, today and upcoming counts in the viewer's timezone. Click the clock to
schedule the first activity, or open the counts for details, scheduling,
rescheduling and completion. Leads use the standard card grid; opportunities
keep the stage pipeline. The collection fetches up to 100 visible IDs per
request via `POST /communication/activities/CrmLead/summary` with X-Company-Id.
Opening the widget fetches only the authorized activity context. The CRM live
collection subscription is limited to authorized activity invalidations.

Saved Leads and Opportunities use the shared discussion panel. Conversion preserves
the same `/communication/thread/CrmLead/:id` history, followers and scheduled work.
Existing CRM workflow history remains in Recent changes.

In Settings → Technical Settings → Communication → Activity Types, choose **CRM Leads**,
**CRM Opportunities** or both under Applies to. These correspond to `CrmLead` and
`CrmOpportunity` respectively. An empty selection applies to all supported models.
The server reads the current CRM type when scheduling; changing type does not
rewrite existing activities.

Record access also governs followers, mentions, uploaded files and live subscriptions.
Posting notes and scheduling require CRM write access. Managers with assignment
rights can assign activities to other eligible users. Sending external email additionally
requires Create on `crm_email` in the record's company. It is independent of Projects
and Technical Settings permissions. Scheduling an email does not send it.

## API

The standard `/api/:model` CRUD/search routes serve `CrmLead`, `CrmStage`,
`CrmTag`, `CrmSalesTeam`, and `CrmLostReason`. Archiving applies to stages,
teams and loss reasons with `PUT { active: false }`. The generic CRUD layer
requires an authenticated CRM context. `POST /api/:model/access` exposes
configuration capabilities for the scoped company.

| Route                                        | Request / behaviour                                                                                                                                     |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /crm/leads/:id/convert`                | Optional `salesTeamId`, `userId`, `stageId`, `version`; omitted fields preserve valid assignments or resolve an open stage                              |
| `POST /crm/opportunities/:id/stage`          | `stageId`, `updatedAt`, optional `version`; the same workflow also runs on form updates                                                                 |
| `POST /crm/opportunities/:id/status`         | `status: won \| lost \| open`, optional `lostReasonId`, `notes`, `version`; legacy text `lostReason` remains accepted                                   |
| `POST /crm/pipeline/search`                  | Company header, optional `salesTeamId`, allowlisted search/domain/order; omit `lane` for totals or request paginated rows by stage ID / `null` fallback |
| `POST /crm/teams/overview`                   | Scoped paginated team summaries with backend-calculated metrics                                                                                         |
| `POST /crm/lookups/:kind/search` and `/read` | Minimal company/user/stage selectors; users and stages accept a team filter                                                                             |
| `POST /crm/inquiries`                        | Public, validated `name`, `email`, `phone?`, `message`; returns only `{ received: true }`                                                               |

## Deploy and check existing data

1. Back up the database before rollout. The active CRM needs **no collection
   migration**. Existing records may lack a team/currency or version and remain
   readable; version starts at zero. Seed identities preserve existing stage
   customizations. No example teams are seeded.
2. The old prototype `lead` collection is retained untouched and closed to
   generic CRM requests. If it contains meaningful records, export it
   read-only, review company/owner mappings and external references before
   planning a separate import. It lacks company ownership, so do not guess or
   merge by email. Verify old Won stages and closure statuses manually instead
   of inferring historical wins from old stage names.
3. Set `NEXT_PUBLIC_BACKEND_URL` and allow the public frontend in `ALLOWED_URL`.
   Set `CRM_CONTACT_COMPANY_CODE` when multiple companies are active. With
   exactly one active company, omitting it uses that company. Optionally set
   `CRM_CONTACT_SALES_TEAM_ID`; an absent or invalid team falls back to an
   unassigned website lead. An active opportunity-only team routes to a valid
   open stage. Initial intake is unassigned; admins or authorized leaders
   triage it. Add a shared gateway rate limit for multi-instance production;
   Nest's enquiry limit is per process.
4. Test login, role visibility, conversion, reporting and website intake in
   staging. The existing Partner model has no company ownership, so the CRM
   keeps the supplied contact fields instead of creating or linking Partner
   records. There is no CRM-specific attachment/activities workflow in this
   release; it does not rewrite any existing attachments.

For verification, run Nest's build, the frontend production build, and frontend
`node --test 'tests/*.test.cjs'`. To run the HTTP CRM suite, set
`CRM_TEST_MONGO_URI` to a **dedicated test** server and use
`npm test -- --runInBand crm.integration`. The suite creates and drops only
its uniquely named test database.
