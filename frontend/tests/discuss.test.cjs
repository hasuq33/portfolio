const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

const file = path.resolve(__dirname, "../src/lib/discuss-format.ts");
const compiled = new Module(file, module);
compiled.filename = file;
compiled.paths = module.paths;
compiled._compile(
  ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      lib: ["lib.es2022.d.ts", "lib.dom.d.ts"],
    },
  }).outputText,
  file,
);
const format = compiled.exports;

const msg = (overrides) => ({
  id: overrides.id ?? "000000000000000000000001",
  clientMessageId: overrides.clientMessageId ?? "client_msg_0001",
  sender: { id: overrides.senderId ?? "u1" },
  createdAt: overrides.createdAt ?? "2026-01-01T10:00:00.000Z",
  ...(overrides.pending ? { pending: true } : {}),
  ...(overrides.failed ? { failed: true } : {}),
  ...(overrides.revision ? { revision: overrides.revision } : {}),
});

test("unread boundary excludes own and optimistic messages and handles truncated history", () => {
  const messages = [
    msg({ id: "a", senderId: "other" }),
    msg({ id: "b" }),
    msg({ id: "c", senderId: "other" }),
    msg({ id: "d", senderId: "other", pending: true }),
  ];
  assert.equal(format.firstUnreadMessage(messages, "u1", 0), undefined);
  assert.equal(format.firstUnreadMessage(messages, "u1", 1), "c");
  assert.equal(format.firstUnreadMessage(messages, "u1", 8), "a");
});

test("marking a chat unread is a personal badge, not an extra unread message", () => {
  assert.equal(format.conversationUnreadCount({ unreadCount: 0, markedUnread: true }), 1);
  assert.equal(format.conversationUnreadCount({ unreadCount: 4, markedUnread: true }), 4);
  assert.equal(format.conversationUnreadCount({ unreadCount: 0 }), 0);
});

test("stale history cannot overwrite a newer message revision", () => {
  const current = msg({ revision: 3 });
  assert.equal(format.mergeMessageList([current], msg({ revision: 1 }))[0], current);
});

test("cursor encoding mirrors the backend base64url JSON shape", () => {
  const cursor = format.encodeDiscussCursor({
    id: "65a0b1c2d3e4f5a6b7c8d9e0",
    createdAt: "2026-01-02T03:04:05.000Z",
  });
  assert.equal(cursor.includes("+"), false);
  assert.equal(cursor.includes("/"), false);
  assert.equal(cursor.includes("="), false);
  const json = Buffer.from(
    cursor.replace(/-/g, "+").replace(/_/g, "/"),
    "base64",
  ).toString("utf8");
  assert.deepEqual(JSON.parse(json), {
    createdAt: "2026-01-02T03:04:05.000Z",
    id: "65a0b1c2d3e4f5a6b7c8d9e0",
  });
});

test("read-through uses monotonic ObjectId ordering and rejects non-ids", () => {
  assert.equal(
    format.hasReadThrough("0000000000000000000000aa", "0000000000000000000000aa"),
    true,
  );
  assert.equal(
    format.hasReadThrough("0000000000000000000000bb", "0000000000000000000000aa"),
    true,
  );
  assert.equal(
    format.hasReadThrough("0000000000000000000000aa", "0000000000000000000000bb"),
    false,
  );
  assert.equal(format.hasReadThrough(undefined, "0000000000000000000000aa"), false);
  assert.equal(format.hasReadThrough("not-an-id", "0000000000000000000000aa"), false);
});

test("compareMessages orders chronologically and breaks ties by id", () => {
  const items = [
    msg({ id: "b", createdAt: "2026-01-01T10:00:02.000Z" }),
    msg({ id: "a", createdAt: "2026-01-01T10:00:01.000Z" }),
    msg({ id: "c", createdAt: "2026-01-01T10:00:02.000Z" }),
  ];
  const sorted = [...items].sort(format.compareMessages);
  assert.deepEqual(sorted.map((item) => item.id), ["a", "b", "c"]);
});

test("mergeMessageList replaces optimistic copies by client message id and sender", () => {
  const optimistic = msg({
    id: "local-1",
    clientMessageId: "client_msg_0001",
    senderId: "u1",
    createdAt: "2026-01-01T10:00:05.000Z",
    pending: true,
  });
  const server = msg({
    id: "000000000000000000000009",
    clientMessageId: "client_msg_0001",
    senderId: "u1",
    createdAt: "2026-01-01T10:00:05.000Z",
  });
  const other = msg({
    id: "000000000000000000000002",
    clientMessageId: "client_msg_0002",
    senderId: "u2",
    createdAt: "2026-01-01T10:00:03.000Z",
  });
  const afterServer = format.mergeMessageList([optimistic, other], server);
  assert.deepEqual(afterServer.map((item) => item.id), [other.id, server.id]);
  assert.equal(afterServer.some((item) => item.pending), false);

  // Duplicate broadcast of the same server id never doubles the list.
  const duplicate = format.mergeMessageList(afterServer, server);
  assert.equal(duplicate.length, 2);

  // Same client id from a different sender is not the same message.
  const sameKeyOtherSender = msg({
    id: "000000000000000000000010",
    clientMessageId: "client_msg_0001",
    senderId: "u2",
    createdAt: "2026-01-01T10:00:06.000Z",
  });
  const both = format.mergeMessageList(afterServer, sameKeyOtherSender);
  assert.equal(both.length, 3);

  // A failed optimistic copy is replaced by the retried server copy.
  const failed = msg({
    id: "local-2",
    clientMessageId: "client_msg_0003",
    senderId: "u1",
    failed: true,
  });
  const retried = msg({
    id: "000000000000000000000011",
    clientMessageId: "client_msg_0003",
    senderId: "u1",
    createdAt: "2026-01-01T10:00:07.000Z",
  });
  const retriedList = format.mergeMessageList([failed], retried);
  assert.deepEqual(retriedList.map((item) => item.id), [retried.id]);
});

test("mergeMessageList accepts batches and keeps chronological order", () => {
  const batch = [
    msg({ id: "3", clientMessageId: "batch_msg_03", createdAt: "2026-01-01T10:00:03.000Z" }),
    msg({ id: "1", clientMessageId: "batch_msg_01", createdAt: "2026-01-01T10:00:01.000Z" }),
  ];
  const merged = format.mergeMessageList(
    [msg({ id: "2", clientMessageId: "batch_msg_02", createdAt: "2026-01-01T10:00:02.000Z" })],
    batch,
  );
  assert.deepEqual(merged.map((item) => item.id), ["1", "2", "3"]);
});

test("previews and excerpts collapse whitespace and truncate safely", () => {
  assert.equal(format.formatMessagePreview("  hello\n\n  world  "), "hello world");
  assert.equal(format.formatMessageExcerpt("a\tb   c"), "a b c");
  assert.equal(format.formatMessagePreview("x".repeat(300)).length, 160);
  assert.equal(format.formatMessagePreview("x".repeat(300)).endsWith("…"), true);
  assert.equal(format.formatMessageExcerpt("x".repeat(300)).length, 200);
  const emoji = "😀".repeat(50);
  assert.equal(format.formatMessagePreview(emoji, 10).length <= 12, true);
});

test("day and list timestamps separate today, yesterday and older dates", () => {
  assert.equal(
    format.formatDaySeparator("2026-03-10T09:00:00", "2026-03-10T18:00:00"),
    "Today",
  );
  assert.equal(
    format.formatDaySeparator("2026-03-09T23:00:00", "2026-03-10T01:00:00"),
    "Yesterday",
  );
  const olderDay = format.formatDaySeparator(
    "2025-12-31T12:00:00",
    "2026-03-10T01:00:00",
  );
  assert.equal(olderDay.includes("2025"), true);
  assert.equal(olderDay.includes("Today"), false);
  assert.equal(olderDay.includes("Yesterday"), false);
  assert.equal(
    format.formatConversationTimestamp(undefined, "2026-03-10T01:00:00"),
    "",
  );
  assert.equal(
    format.formatConversationTimestamp("not-a-date", "2026-03-10T01:00:00"),
    "",
  );
  assert.equal(
    format.formatConversationTimestamp(
      "2026-03-09T12:00:00",
      "2026-03-10T01:00:00",
    ),
    "Yesterday",
  );
  assert.notEqual(
    format.formatConversationTimestamp(
      "2026-03-10T12:00:00",
      "2026-03-10T01:00:00",
    ),
    "Yesterday",
  );
  const olderConversation = format.formatConversationTimestamp(
    "2025-12-31T12:00:00",
    "2026-03-10T01:00:00",
  );
  assert.equal(olderConversation.includes("2025"), true);
  assert.equal(olderConversation.includes("Yesterday"), false);
  assert.equal(format.formatMessageTime("not-a-date"), "");
  assert.equal(
    format.isSameCalendarDay("2026-03-10T00:01:00", "2026-03-10T23:59:00"),
    true,
  );
  assert.equal(
    format.isSameCalendarDay("2026-03-10T23:59:00", "2026-03-11T00:01:00"),
    false,
  );
});

test("typing summary compacts multiple names and dedupes", () => {
  assert.equal(format.typingSummary([]), "");
  assert.equal(format.typingSummary(["", "Alice"]), "Alice is typing...");
  assert.equal(
    format.typingSummary(["Alice", "Bob"]),
    "Alice and Bob are typing...",
  );
  assert.equal(
    format.typingSummary(["Alice", "Bob", "Alice", "Carol"]),
    "Several people are typing...",
  );
});

test("own message read state requires every other member to have read through", () => {
  const id = "000000000000000000000050";
  const earlier = "000000000000000000000010";
  const later = "000000000000000000000099";
  const members = (one, two) => [
    { id: "me", lastReadMessageId: id },
    { id: "other-a", lastReadMessageId: one },
    { id: "other-b", lastReadMessageId: two },
  ];
  assert.equal(format.ownMessageReadState(id, "me", members(later, later)), "read");
  assert.equal(format.ownMessageReadState(id, "me", members(later, earlier)), "sent");
  assert.equal(format.ownMessageReadState(id, "me", members(undefined, later)), "sent");
  assert.equal(
    format.ownMessageReadState(id, "me", [{ id: "me", lastReadMessageId: id }]),
    "sent",
  );
});
