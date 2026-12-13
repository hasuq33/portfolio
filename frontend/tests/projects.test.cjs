const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const Module = require("node:module");
const ts = require("typescript");
const { JSDOM } = require("jsdom");
const dom = new JSDOM("<body><main></main></body>");
global.window = dom.window;
global.document = window.document;
global.IS_REACT_ACT_ENVIRONMENT = true;
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
  if (request.startsWith("@/"))
    request = path.resolve(__dirname, "../src", request.slice(2));
  return resolve.call(this, request, ...args);
};
for (const ext of [".ts", ".tsx"])
  require.extensions[ext] = (mod, fileName) =>
    mod._compile(
      ts.transpileModule(fs.readFileSync(fileName, "utf8"), {
        fileName,
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
          esModuleInterop: true,
        },
      }).outputText,
      fileName,
    );
const React = require("react");
const { act } = React;
const { createRoot } = require("react-dom/client");
const {
  shift,
  accepts,
} = require("../src/components/core/views/projects/board-state");
const {
  UrgencyWidget,
  FavoriteWidget,
  PriorityWidget,
} = require("../src/components/core/widgets/work-signals");
const {
  readViewSearch,
  writeViewSearch,
} = require("../src/components/web/view-search-url");
const { taskSearch, projectSearch } = require("../src/config/project-models");
const { parseDuration, formatDuration } = require("../src/lib/duration");
const { DurationWidget } = require("../src/components/core/widgets/duration");

test("timesheet durations parse elapsed HH:MM, not a clock or decimal hours", () => {
  for (const [text, minutes] of [["00:01", 1], ["00:30", 30], ["01:15", 75], ["02:30", 150], ["08:00", 480], ["24:00", 1440]]) {
    assert.equal(parseDuration(text), minutes);
    assert.equal(formatDuration(minutes), text);
  }
  for (const text of ["", "00:00", "-1:30", "1.25", "01:60", "24:01", "75", "1:5"]) {
    assert.equal(parseDuration(text), null);
  }
  assert.equal(formatDuration(6045), "100:45");
});

test("duration widget labels errors, emits integer minutes and renders a compact readonly total", async () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const field = { widget: "duration", name: "durationMinutes", label: "Duration", required: true };
  let value;
  function TestField() {
    const [draft, setDraft] = React.useState("");
    return React.createElement(DurationWidget, { field, value: draft, onChange: next => { value = next; setDraft(next); } });
  }
  await act(async () => root.render(React.createElement(TestField)));
  const input = host.querySelector("input");
  assert.equal(host.querySelector("label").htmlFor, input.id);
  const type = async (v) => act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(input, v);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
    input.dispatchEvent(new window.FocusEvent("focusout", { bubbles: true }));
  });
  await type("00:00");
  assert.ok(host.querySelector('[role="alert"]'));
  await type("01:15");
  assert.equal(value, 75);
  assert.equal(host.querySelector('[role="alert"]'), null);
  await act(async () => root.render(React.createElement(DurationWidget, { field, value: 1800, readonly: true, inline: true })));
  assert.equal(host.textContent, "30:00");
  assert.equal(host.querySelector("input"), null);
  await act(async () => root.unmount());
  host.remove();
});

test("a rejected board preview can be discarded without mutating the saved lanes or double-counting urgent tasks", () => {
  const row = {
    _id: "r",
    stageId: "ready",
    companyId: "c",
    projectId: "a",
    active: true,
    isUrgent: true,
    _access: { write: true },
  };
  const destination = {
    _id: "doing",
    name: "Doing",
    companyId: "c",
    restricted: true,
    projectIds: ["a"],
  };
  const original = {
    groups: [
      { key: "ready", count: 1, urgent: 1 },
      { key: "doing", count: 1, urgent: 0 },
    ],
    records: [{ ...row, _id: "b", stageId: "doing" }, row],
  };
  assert(accepts(destination, row));
  for (const change of [
    { active: false },
    { companyId: "other" },
    { projectId: "other" },
    { _access: { write: false } },
  ])
    assert.equal(accepts(destination, { ...row, ...change }), false);
  const next = shift(original, { row, destination, before: "b" });
  assert.equal(next.records[0]._id, "r");
  assert.equal(next.records[0].stageId, "doing");
  assert.deepEqual(
    next.groups.map((g) => [g.count, g.urgent]),
    [
      [0, 0],
      [2, 1],
    ],
  );
  assert.equal(original.records[1].stageId, "ready");
  assert.equal(original.groups[0].count, 1);
  const reorder = shift(next, { row: next.records[0], destination });
  assert.equal(reorder.records[1]._id, "r");
  assert.deepEqual(reorder.groups, next.groups);
});

test("URL search retains the selected project, view, filters and grouping and rejects unrelated options", () => {
  const params = new URLSearchParams(
    "project=abc&view=list&filter=urgent&filter=mine&group=assigneeIds&q=scope",
  );
  const state = readViewSearch(params, taskSearch);
  assert.deepEqual(state.filters.map((f) => f.id).sort(), ["mine", "urgent"]);
  writeViewSearch(params, { ...state, view: "kanban" });
  assert.equal(params.get("project"), "abc");
  assert.deepEqual(readViewSearch(params, taskSearch), {
    ...state,
    view: "kanban",
  });
  const projects = readViewSearch(params, projectSearch);
  assert.equal(projects.groupBy, null);
  assert.deepEqual(
    projects.filters.map((f) => f.id),
    ["mine"],
  );
});

test("urgency and favorites roll back failed writes; priority is independent and honors readonly", async () => {
  const root = createRoot(document.querySelector("main"));
  for (const Component of [UrgencyWidget, FavoriteWidget]) {
    let reject,
      calls = 0;
    const onChange = () => {
      calls++;
      return new Promise((_, fail) => (reject = fail));
    };
    await act(() =>
      root.render(React.createElement(Component, { value: false, onChange })),
    );
    const button = document.querySelector("button");
    await act(() => button.click());
    assert.equal(button.getAttribute("aria-pressed"), "true");
    assert(button.disabled);
    await act(() => button.click());
    assert.equal(calls, 1);
    await act(async () => reject(Error("Version conflict")));
    assert.equal(button.getAttribute("aria-pressed"), "false");
    assert.equal(
      document.querySelector("[role=alert]").textContent,
      "Version conflict",
    );
  }
  await act(() =>
    root.render(
      React.createElement(PriorityWidget, {
        value: 2,
        readonly: true,
        onChange: () => assert.fail(),
      }),
    ),
  );
  assert.equal(
    document.querySelector("button[aria-pressed=true]").ariaLabel,
    "High priority",
  );
  for (const btn of document.querySelectorAll("button")) assert(btn.disabled);
  await act(() => root.unmount());
  dom.window.close();
});
