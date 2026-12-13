const { test, afterEach, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
const { JSDOM } = require("jsdom");
const dom = new JSDOM("<html><body></body></html>", {
  url: "http://localhost/",
  pretendToBeVisual: true,
});
for (const key of [
  "window",
  "document",
  "Node",
  "NodeFilter",
  "Element",
  "HTMLElement",
  "HTMLInputElement",
  "HTMLButtonElement",
  "HTMLFormElement",
  "HTMLSelectElement",
  "MutationObserver",
  "CustomEvent",
  "Event",
  "DocumentFragment",
])
  global[key] = key === "window" ? dom.window : dom.window[key];
global.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
global.requestAnimationFrame = (callback) => callback();
global.IS_REACT_ACT_ENVIRONMENT = true;
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
  if (request.startsWith("@/"))
    request = path.resolve(__dirname, "../src", request.slice(2));
  return resolve.call(this, request, ...args);
};
for (const extension of [".ts", ".tsx"])
  require.extensions[extension] = (mod, filename) =>
    mod._compile(
      ts.transpileModule(fs.readFileSync(filename, "utf8"), {
        fileName: filename,
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
          esModuleInterop: true,
        },
      }).outputText,
      filename,
    );
require.extensions[".css"] = () => {};
const React = require("react"),
  { act } = React,
  { createRoot } = require("react-dom/client");
const {
  crmLeadConfig,
  crmOpportunityConfig,
  crmConfigs,
} = require("../src/config/crm-models.ts");
let form, list, calls, routes, user, api;
const noop = () => {};
const search = {
  state: { query: "", filters: [], searchField: null },
  configure: noop,
  reset: noop,
};
const router = {
  push: (url) => routes.push(url),
  replace: (url) => routes.push(url),
};
function mock(file, exports) {
  const resolved = require.resolve(file);
  require.cache[resolved] = {
    id: resolved,
    filename: resolved,
    loaded: true,
    exports,
  };
}
mock("next/navigation", { useRouter: () => router });
mock("next/link", {
  __esModule: true,
  default: ({ children, ...props }) =>
    React.createElement("a", props, children),
});
mock("../src/context/UserContext.tsx", {
  useUser: () => ({ user, loading: false }),
});
mock("../src/context/ViewSearchContext.tsx", { useViewSearch: () => search });
mock("../src/components/communication/live.ts", { useLive: () => {} });
const discussion = {messages:[], people:[], followers:[], activities:[], types:[],
  permissions:{comment:true, schedule:true, email:false}, today:"2026-12-13"};
mock("../src/hooks/useDebouncedValue.ts", {
  useDebouncedValue: (value) => value,
});
mock("../src/lib/orm_service.ts", {
  apiFetch: async (options) => {
    calls.push(options);
    if (options.url.startsWith("/communication/thread/")) return reply(discussion);
    return api(options);
  },
});
mock("../src/components/core/views/shared/FormView.tsx", {
  FormView: (props) => {
    form = props;
    return React.createElement(
      "div",
      null,
      props.actions,
      props.formError &&
        React.createElement("p", { role: "alert" }, props.formError),
    );
  },
  FormViewSkeleton: () => React.createElement("div", null, "Loading"),
  resolveFormField: (field) => field,
});
mock("../src/components/core/views/shared/ListView.tsx", {
  ListView: (props) => {
    list = props;
    return React.createElement(
      "div",
      null,
      ...props.records.map((record) =>
        React.createElement("div", { key: record._id }, record.name),
      ),
    );
  },
});
const {
  ModelWorkspace,
} = require("../src/components/core/views/shared/ModelWorkspace.tsx");
const { TextWidget } = require("../src/components/core/widgets/text.tsx");
const company = "aaaaaaaaaaaaaaaaaaaaaaaa",
  id = "bbbbbbbbbbbbbbbbbbbbbbbb";
const reply = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
let root, container;
async function render(config, recordId, record = {}) {
  calls = [];
  routes = [];
  form = undefined;
  list = undefined;
  user = {
    _id: "cccccccccccccccccccccccc",
    companyIds: [company],
    access: {
      modelAccess: {
        leads: { read: true, create: true, write: true, delete: true },
      },
      currentCompanyId: null,
    },
  };
  api = (options) => {
    if (options.url.endsWith("/access")) return reply({ read: true, create: true, write: true, delete: true });
    if (options.url.endsWith("/search")) return reply(
      options.url === `/api/${config.model}/search` ? { records: [], total: 0, limit: 24, offset: 0 } : [],
    );
    return reply({ _id: id, ...config.form.defaults, ...record });
  };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(React.createElement(ModelWorkspace, { config, recordId })),
  );
}
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  root = undefined;
  container?.remove();
  document.documentElement.className = "";
});
after(() => dom.window.close());
const button = (label) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent === label);
async function click(element) {
  assert.ok(element, "button exists");
  await act(async () => element.click());
}

const sourceStage = "dddddddddddddddddddddddd";
const targetStage = "eeeeeeeeeeeeeeeeeeeeeeee";
const pipelineCard = {
  _id: id,
  name: "Renewal opportunity",
  companyName: "Northwind",
  expectedRevenue: 75,
  probability: 25,
  priority: "high",
  status: "open",
  updatedAt: "2026-11-07T01:00:00.000Z",
  canMove: true,
  tagIds: [{ _id: "tag", name: "Renewal", color: "#22c55e" }],
};
async function renderPipeline({
  admin = false,
  canMove = true,
  onMove = () => reply({}, 200),
  foldTarget = false,
  onCreate = () => reply({}, 201),
} = {}) {
  await render(crmOpportunityConfig);
  const {
    OpportunityPipeline,
  } = require("../src/components/core/views/crm/OpportunityPipeline.tsx");
  let currentStage = sourceStage;
  let priority = pipelineCard.priority;
  api = async (options) => {
    if (options.url === "/crm/lookups/companies/search")
      return reply([{ _id: company, name: "Northwind workspace" }]);
    assert.equal(options.headers["X-Company-Id"], company);
    const payload = JSON.parse(options.payload);
    if (options.url === "/api/CrmLead") return onCreate(payload);
    if (options.url === `/api/CrmLead/${id}` && options.method === "PUT") {
      priority = payload.priority;
      return reply({ priority });
    }
    if (options.url === `/crm/opportunities/${id}/stage`) {
      const response = await onMove(payload);
      if (response.ok) currentStage = payload.stageId;
      return response;
    }
    if (Object.hasOwn(payload, "lane"))
      return reply({
        records:
          payload.lane === currentStage
            ? [{ ...pipelineCard, canMove, priority }]
            : [],
        hasMore: false,
      });
    return reply({
      stages: [
        [sourceStage, "New"],
        [targetStage, "Proposal"],
      ].map(([_id, name]) => ({
        _id,
        name,
        fold: _id === targetStage && foldTarget,
        count: Number(_id === currentStage),
        revenue: _id === currentStage ? 75 : 0,
      })),
      fallback: null,
      admin,
      canCreate: true,
      canManage: admin,
      canCreateStage: admin,
      canEditStage: admin,
    });
  };
  await act(async () => root.render(React.createElement(OpportunityPipeline, { companyId: company })));
}

test("empty stage headers are visible and quick create saves in the selected stage", async () => {
  let created;
  await renderPipeline({
    onCreate: (payload) => {
      created = payload;
      return reply({}, 201);
    },
  });
  assert.match(lane(targetStage).textContent, /Proposal/);
  await click(
    lane(targetStage).querySelector(
      '[aria-label="Add opportunity to Proposal"]',
    ),
  );
  const form = lane(targetStage).querySelector(
    'form[aria-label="Quick create opportunity"]',
  );
  form.querySelector('[name="name"]').value = "New contract";
  await act(async () =>
    form.dispatchEvent(
      new dom.window.Event("submit", { bubbles: true, cancelable: true }),
    ),
  );
  assert.equal(created.stageId, targetStage);
  assert.equal(created.companyId, company);
  assert.equal(created.type, "opportunity");
  assert.equal(created.name, "New contract");
  assert.equal(lane(targetStage).querySelector("form"), null);
});

test("stored folded stages expand and priority stars save through the CRM API", async () => {
  await renderPipeline({ foldTarget: true });
  const unfold = lane(targetStage).querySelector(
    '[aria-label="Unfold Proposal"]',
  );
  assert.ok(unfold);
  await click(unfold);
  assert.ok(lane(targetStage).querySelector("h2"));
  await click(cardIn(sourceStage).querySelector('[aria-label="Low priority"]'));
  const save = calls.find(
    (request) =>
      request.url === `/api/CrmLead/${id}` && request.method === "PUT",
  );
  assert.deepEqual(JSON.parse(save.payload), { priority: "low" });
  assert.equal(
    cardIn(sourceStage)
      .querySelector('[aria-label="Low priority"]')
      .getAttribute("aria-pressed"),
    "true",
  );
});
const lane = (stage) => document.querySelector(`[data-lane="${stage}"]`);
const cardIn = (stage) => lane(stage).querySelector("article");
async function moveThroughMenu() {
  const trigger = document.querySelector(
    '[aria-label="Move Renewal opportunity to stage"]',
  );
  assert.ok(trigger);
  await act(async () => {
    trigger.focus();
    trigger.dispatchEvent(
      new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
  });
  await click(
    [...document.querySelectorAll('[role="menuitem"]')].find(
      (item) => item.textContent === "Proposal",
    ),
  );
}

test("pipeline rolls back card and totals when a keyboard menu move conflicts", async () => {
  let finish;
  await renderPipeline({
    onMove: (payload) => {
      assert.deepEqual(payload, {
        stageId: targetStage,
        updatedAt: pipelineCard.updatedAt,
      });
      return new Promise((resolve) => {
        finish = resolve;
      });
    },
  });
  assert.ok(cardIn(sourceStage));
  await moveThroughMenu();
  assert.equal(cardIn(sourceStage), null);
  assert.ok(cardIn(targetStage));
  assert.match(lane(targetStage).textContent, /75 expected/);
  assert.ok(
    document.querySelector('[aria-label="Move Renewal opportunity to stage"]')
      .disabled,
  );
  await act(async () =>
    finish(reply({ message: "This opportunity changed." }, 409)),
  );
  assert.ok(cardIn(sourceStage));
  assert.equal(cardIn(targetStage), null);
  assert.match(lane(targetStage).textContent, /0 expected/);
  assert.match(
    document.querySelector('[role="alert"]').textContent,
    /This opportunity changed/,
  );
});

test("pipeline confirms a saved move and refetches affected lanes", async () => {
  await renderPipeline({ admin: true });
  assert.ok(document.querySelector(`a[href="/web/crm/stages?company=${company}"]`));
  assert.equal(
    cardIn(sourceStage).querySelector("a").getAttribute("href"),
    `/web/crm/opportunities/${id}`,
  );
  await moveThroughMenu();
  assert.equal(cardIn(sourceStage), null);
  assert.ok(cardIn(targetStage));
  assert.match(
    document.querySelector('[role="status"]').textContent,
    /Moved Renewal opportunity to Proposal/,
  );
});

for (const theme of ["light", "dark"])
  test(`pipeline renders ${theme} with mobile stage navigation and read-only permissions`, async () => {
    document.documentElement.className = theme;
    await renderPipeline({ canMove: false });
    assert.ok(document.querySelector('[aria-label="Jump to stage"]'));
    assert.equal(
      document.querySelector(
        '[aria-label="Move Renewal opportunity to stage"]',
      ),
      null,
    );
    assert.equal(document.querySelector('a[href="/web/crm/stages"]'), null);
    assert.match(
      cardIn(sourceStage).querySelector('[aria-label="Tags"] li').style
        .backgroundColor,
      /rgb\(34, 197, 94\)/,
    );
    assert.match(cardIn(sourceStage).className, /bg-card/);
  });

test("both record types share one model and opportunities enable the List/Kanban switcher", () => {
  assert.equal(crmLeadConfig.model, "CrmLead");
  assert.equal(crmOpportunityConfig.model, "CrmLead");
  assert.deepEqual(crmLeadConfig.baseDomain, [["type", "=", "lead"]]);
  assert.deepEqual(crmOpportunityConfig.baseDomain, [
    ["type", "=", "opportunity"],
  ]);
  assert.equal(crmOpportunityConfig.search.defaultView, "kanban");
  assert.deepEqual(
    crmOpportunityConfig.search.viewOptions.map((option) => option.value),
    ["list", "kanban"],
  );
  assert.equal(crmConfigs.stages.model, "CrmStage");
  assert.equal(crmConfigs.tags.model, "CrmTag");
  assert.equal(crmConfigs["sales-teams"].model, "CrmSalesTeam");
  assert.ok(!crmLeadConfig.writableFields.includes("status"));
});
test("list requests include the permanent type domain, pagination, search and sorting", async () => {
  await render(crmOpportunityConfig);
  const body = JSON.parse(calls.find((c) => c.url.endsWith("/search")).payload);
  assert.deepEqual(body.domain, [["type", "=", "opportunity"]]);
  assert.equal(body.withCount, true);
  assert.equal(body.limit, 24);
  assert.equal(body.order, "createdAt desc");
  assert.equal(body.fields.includes("activities"),false);
  for(const config of [crmLeadConfig,crmOpportunityConfig]){
    assert.ok(config.list.fields.some(field=>field.kind==="activity"));
    assert.deepEqual(config.search.viewOptions.map(option=>option.value),["list","kanban"]);
  }
  assert.deepEqual(body.search.fields, [
    "name",
    "contactName",
    "companyName",
    "email",
    "phone",
  ]);
});
test("activity widgets batch mounted IDs, display counts and prevent scheduling on readonly rows",async()=>{
  await render(crmLeadConfig);
  const {ActivityFeed}=require("../src/components/communication/ActivityFeed.tsx");
  const {ActivityWidget}=require("../src/components/communication/ActivityWidget.tsx");
  const other="eeeeeeeeeeeeeeeeeeeeeeee";
  calls=[];
  api=()=>reply([
    {_id:id,canSchedule:true,overdue:2,today:1,upcoming:3,next:{summary:"Call back",icon:"phone",dueDate:"2026-01-01"}},
    {_id:other,canSchedule:false,overdue:0,today:0,upcoming:0},
  ]);
  await act(async()=>root.render(React.createElement(ActivityFeed,{model:"CrmLead",companyId:company},
    ...[id,other].map(recordId=>React.createElement(ActivityWidget,{key:recordId,recordId,name:"Deal"})))));
  await act(async()=>new Promise(resolve=>setTimeout(resolve,85)));
  assert.equal(calls.length,1);
  assert.equal(calls[0].url,"/communication/activities/CrmLead/summary");
  assert.deepEqual(JSON.parse(calls[0].payload).ids,[id,other]);
  assert.equal(calls[0].headers["X-Company-Id"],company);
  assert.match(container.textContent,/Call back/);
  assert.match(container.textContent,/2 overdue/);
  assert.match(container.textContent,/1 today/);
  assert.match(container.textContent,/3 upcoming/);
  assert.ok(container.querySelector('button[aria-label="No planned activities for Deal"]').disabled);
});
test("new form uses company and salesperson defaults; save includes create-only type", async () => {
  await render(crmLeadConfig, "new");
  assert.equal(container.querySelector('[aria-label="Chatter"]'),null);
  assert.equal(calls.some(c=>c.url.startsWith("/communication/")),false);
  assert.equal(form.data.companyId, company);
  assert.equal(form.data.userId, user._id);
  assert.equal(form.dirty, false);
  await act(async () => form.onChange("name", "New requirement"));
  assert.equal(form.dirty, true);
  api = (options) => reply({ _id: id, ...JSON.parse(options.payload) }, 201);
  await act(async () => form.onSave());
  const body = JSON.parse(calls.find((c) => c.url === "/api/CrmLead").payload);
  assert.equal(body.type, "lead");
  assert.equal(body.name, "New requirement");
  assert.ok(!("status" in body));
  assert.equal(form.dirty, false);
  assert.deepEqual(routes, ["/web/crm/leads/" + id]);
});
for (const config of [crmLeadConfig,crmOpportunityConfig]) {
  test(config.title+" uses the saved CRM record thread and preserves dirty form values",async()=>{
    await render(config,id,{name:"Initial",version:3,_access:{write:true}});
    assert.ok(container.querySelector('[aria-label="Chatter"]'));
    assert.match(container.textContent,/Log Note/);
    assert.match(container.textContent,/Schedule Activity/);
    assert.doesNotMatch(container.textContent,/Send Email/);
    await act(async()=>form.onChange("name","Draft"));
    assert.equal(form.dirty,true);
    assert.equal(form.data.name,"Draft");
    assert.deepEqual(calls.filter(c=>c.url.startsWith("/communication/")).map(c=>c.url),["/communication/thread/CrmLead/"+id]);
  });
}
test("readonly CRM records retain the thread without composition controls",async()=>{
  await render(crmLeadConfig,id,{_access:{write:false}});
  assert.ok(container.querySelector('[aria-label="Chatter"]'));
  assert.doesNotMatch(container.textContent,/Log Note|Schedule Activity|Send Email/);
});
test("ordinary updates never submit conversion or status fields, and date input is normalized", async () => {
  await render(crmOpportunityConfig, id, {
    name: "Deal",
    companyId: company,
    dateDeadline: "2026-12-01T00:00:00.000Z",
  });
  assert.equal(form.data.dateDeadline, "2026-12-01");
  await act(async () => form.onChange("expectedRevenue", 25000));
  api = (options) =>
    reply({
      _id: id,
      ...crmOpportunityConfig.form.defaults,
      ...JSON.parse(options.payload),
    });
  await act(async () => form.onSave());
  const body = JSON.parse(calls.find((c) => c.method === "PUT").payload);
  assert.equal(body.expectedRevenue, 25000);
  assert.ok(!("type" in body));
  assert.ok(!("status" in body));
  assert.ok(!("convertedAt" in body));
});
test("invalid numeric fields block save and report field errors", async () => {
  await render(crmOpportunityConfig, id, { name: "Deal", companyId: company });
  await act(async () => form.onChange("probability", 101));
  await act(async () => form.onSave());
  assert.ok(form.errors.probability);
  assert.ok(!calls.some((c) => c.method === "PUT"));
});
test("dirty changes disable conversion, and Discard restores the original data", async () => {
  await render(crmLeadConfig, id, { name: "Lead", companyId: company });
  assert.equal(button("Convert to Opportunity").disabled, false);
  await act(async () => form.onChange("name", "Changed"));
  assert.equal(button("Convert to Opportunity").disabled, true);
  await act(async () => form.onDiscard());
  assert.equal(form.data.name, "Lead");
  assert.equal(form.dirty, false);
  assert.equal(button("Convert to Opportunity").disabled, false);
});
test("conversion requires confirmation, keeps field failures in the dialog and redirects with the owning company", async () => {
  await render(crmLeadConfig, id, { name: "Lead", companyId: company, version: 2, userId: "cccccccccccccccccccccccc" });
  await click(button("Convert to Opportunity"));
  assert.ok(document.querySelector('[role="dialog"]'));
  assert.ok(!calls.some((c) => c.url.includes("/convert")));
  const confirm = () => [
    ...document.querySelector('[role="dialog"]').querySelectorAll("button"),
  ].find((b) => b.textContent === "Convert to Opportunity");
  api = () => reply({ message: "Fix the assigned salesperson.", errors: [{ field: "userId", message: "Salesperson is inactive." }] }, 400);
  await click(confirm());
  assert.match(document.querySelector('[role="dialog"]').textContent, /Salesperson is inactive/);
  assert.equal(routes.length, 0);
  const submitted = JSON.parse(calls.find((c) => c.url.includes("/convert")).payload);
  assert.equal(submitted.version, 2);
  assert.equal(submitted.userId, user._id);
  api = () =>
    reply({
      _id: id,
      ...crmOpportunityConfig.form.defaults,
      name: "Lead",
      companyId: company,
    });
  await click(confirm());
  assert.deepEqual(routes, ["/web/crm/opportunities/" + id + "?company=" + company]);
  assert.equal(calls.filter((c) => c.url.includes("/convert")).length, 2);
});
test("closed opportunity offers Reopen, and lost reason remains read-only metadata", async () => {
  await render(crmOpportunityConfig, id, {
    name: "Closed deal",
    companyId: company,
    status: "lost",
    lostReason: "Budget",
  });
  assert.ok(button("Reopen"));
  assert.ok(!button("Mark Won"));
  assert.ok(!button("Mark Lost"));
  const audit = crmOpportunityConfig.form.notebooks.find(
    (n) => n.id === "history",
  );
  assert.equal(
    audit.sections[0].fields.find((f) => f.name === "lostReason").readonly,
    true,
  );
});
test("company-specific read-only access hides mutation actions despite unioned user rights", async () => {
  await render(crmLeadConfig, id, {
    name: "Read only",
    companyId: company,
    _access: { read: true, write: false, delete: false },
  });
  assert.equal(form.readonly, true);
  assert.ok(!button("Convert to Opportunity"));
  assert.ok(!button("Delete"));
});
test("opening an old lead URL after conversion resolves to the opportunity form", async () => {
  await render(crmLeadConfig, id, {
    name: "Converted",
    companyId: company,
    type: "opportunity",
  });
  assert.deepEqual(routes, ["/web/crm/opportunities/" + id + "?company=" + company]);
});

test("CRM URL state preserves validated filters while switching views", () => {
  const { readViewSearch, writeViewSearch } = require("../src/components/web/view-search-url.ts");
  const { crmDomain } = require("../src/components/core/views/crm/crm-workspace-query.ts");
  const params = new URLSearchParams({ company, team: id, view: "kanban", q: "Northwind", seller: "unassigned",
    from: "2026-12-01", to: "2026-02-31", filter: "lost" });
  params.append("filter", "$untrusted");
  const config = crmOpportunityConfig.search;
  const state = readViewSearch(params, config);
  assert.equal(state.view, "kanban");
  assert.deepEqual(state.filters.map((item) => item.id), ["lost"]);
  writeViewSearch(params, { ...state, view: "list" });
  assert.equal(params.get("view"), "list");
  assert.equal(params.get("q"), "Northwind");
  assert.deepEqual(crmDomain(params, company, id, true), [
    ["companyId", "=", company], ["salesTeamId", "=", id], ["userId", "=", null],
    ["dateDeadline", ">=", "2026-12-01T00:00:00.000Z"],
  ]);
});
test("number widget exposes native numeric constraints and accessible labels", async () => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      React.createElement(TextWidget, {
        field: {
          name: "probability",
          label: "Probability",
          widget: "number",
          min: 0,
          max: 100,
          step: 1,
        },
        value: 25,
      }),
    ),
  );
  const input = document.getElementById("probability");
  assert.equal(input.type, "number");
  assert.equal(input.min, "0");
  assert.equal(input.max, "100");
  assert.equal(input.step, "1");
  assert.equal(
    document.querySelector('label[for="probability"]').textContent,
    "Probability",
  );
});
