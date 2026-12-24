import { afterAll, beforeAll, expect, test } from "bun:test";
import { isOk } from "@onrails/result";
import { ConversationRepository } from "../repositories/conversation";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "../test-helpers";

const repo = new ConversationRepository();
let workspaceId = "";

beforeAll(async () => {
  await setupTestDatabase();
  workspaceId = await createTestWorkspace("conversation");
});
afterAll(teardownTestDatabase);

test("create + listForWorkspace returns conversations newest-first", async () => {
  const c1 = await repo.create({ workspaceId, title: "first" });
  expect(isOk(c1)).toBe(true);
  await new Promise((r) => setTimeout(r, 5));
  const c2 = await repo.create({ workspaceId, title: "second" });
  expect(isOk(c2)).toBe(true);

  const list = await repo.listForWorkspace(workspaceId);
  expect(isOk(list)).toBe(true);
  if (isOk(list)) {
    expect(list.value.length).toBe(2);
    expect(list.value[0]?.title).toBe("second");
    expect(list.value[1]?.title).toBe("first");
  }
});

test("takeUnused hands out only a plain conversation without messages", async () => {
  const own = await createTestWorkspace("conversation-unused");
  const other = await createTestWorkspace("conversation-unused-other");
  const take = async () => {
    const taken = await repo.takeUnused(own);
    return isOk(taken) ? taken.value : taken.error;
  };
  await repo.create({ workspaceId: other });
  await repo.create({ workspaceId: own, title: "named" });
  await repo.create({ workspaceId: own, agentMode: "eval-reviewer" });
  expect(await take()).toBeNull();

  const blank = await repo.create({ workspaceId: own });
  if (!isOk(blank)) throw blank.error;
  await new Promise((r) => setTimeout(r, 5));
  await repo.create({ workspaceId: own, title: "newer" });
  expect(await take()).toMatchObject({ id: blank.value.id });
  const list = await repo.listForWorkspace(own);
  expect(isOk(list) && list.value[0]?.id).toBe(blank.value.id);

  await repo.appendMessage({
    conversationId: blank.value.id,
    workspaceId: own,
    role: "user",
    content: "hello",
    status: "completed",
  });
  expect(await take()).toBeNull();
});

test("listForWorkspace marks a chat whose newest message waits for approval", async () => {
  const created = await repo.create({ workspaceId, title: "approval" });
  expect(isOk(created)).toBe(true);
  if (!isOk(created)) return;
  const conversationId = created.value.id;
  const isAwaiting = async () => {
    const list = await repo.listForWorkspace(workspaceId);
    return isOk(list)
      ? list.value.find((c) => c.id === conversationId)?.awaitingApproval
      : undefined;
  };

  expect(await isAwaiting()).toBe(false);
  await repo.appendMessage({
    conversationId,
    workspaceId,
    role: "assistant",
    content: "",
    status: "awaiting_approval",
  });
  expect(await isAwaiting()).toBe(true);
  await repo.appendMessage({
    conversationId,
    workspaceId,
    role: "user",
    content: "never mind",
    status: "completed",
  });
  expect(await isAwaiting()).toBe(false);
});

test("appendMessage assigns monotonic positions and bumps conversation updatedAt", async () => {
  const created = await repo.create({ workspaceId, title: "ordering" });
  expect(isOk(created)).toBe(true);
  if (!isOk(created)) return;
  const conversationId = created.value.id;

  const m1 = await repo.appendMessage({
    conversationId,
    workspaceId,
    role: "user",
    content: "hello",
    status: "completed",
  });
  expect(isOk(m1)).toBe(true);
  const m2 = await repo.appendMessage({
    conversationId,
    workspaceId,
    role: "assistant",
    content: "hi",
    status: "completed",
  });
  expect(isOk(m2)).toBe(true);

  if (isOk(m1) && isOk(m2)) {
    expect(m2.value.position).toBeGreaterThan(m1.value.position);
  }

  const withMessages = await repo.getWithMessages(conversationId, workspaceId);
  expect(isOk(withMessages)).toBe(true);
  if (isOk(withMessages)) {
    expect(withMessages.value).not.toBeNull();
    expect(withMessages.value?.messages.length).toBe(2);
    expect(withMessages.value?.messages[0]?.role).toBe("user");
    expect(withMessages.value?.messages[1]?.role).toBe("assistant");
  }
});

test("appendMessage persists traceId for correlation with query_traces", async () => {
  const created = await repo.create({ workspaceId, title: "trace-id" });
  expect(isOk(created)).toBe(true);
  if (!isOk(created)) return;
  const conversationId = created.value.id;

  const placeholder = await repo.appendMessage({
    conversationId,
    workspaceId,
    role: "assistant",
    content: "",
    status: "streaming",
    traceId: "test-trace-id-123",
  });
  expect(isOk(placeholder)).toBe(true);
  if (isOk(placeholder)) {
    expect(placeholder.value.traceId).toBe("test-trace-id-123");
  }

  const withMessages = await repo.getWithMessages(conversationId, workspaceId);
  expect(isOk(withMessages)).toBe(true);
  if (isOk(withMessages)) {
    expect(withMessages.value?.messages[0]?.traceId).toBe("test-trace-id-123");
  }
});

test("finalizeAssistant writes content + tool_calls + status in one update", async () => {
  const created = await repo.create({ workspaceId, title: "finalize" });
  expect(isOk(created)).toBe(true);
  if (!isOk(created)) return;
  const conversationId = created.value.id;

  const placeholder = await repo.appendMessage({
    conversationId,
    workspaceId,
    role: "assistant",
    status: "streaming",
  });
  expect(isOk(placeholder)).toBe(true);
  if (!isOk(placeholder)) return;
  const messageId = placeholder.value.id;

  const updated = await repo.finalizeAssistant({
    messageId,
    conversationId,
    workspaceId,
    content: "final answer",
    toolCalls: [
      { id: "call-1", name: "artifact_search", arguments: { query: "x" } },
    ],
    status: "completed",
  });
  expect(isOk(updated)).toBe(true);

  const refreshed = await repo.getWithMessages(conversationId, workspaceId);
  if (isOk(refreshed) && refreshed.value) {
    const stored = refreshed.value.messages.find((m) => m.id === messageId);
    expect(stored?.content).toBe("final answer");
    expect(stored?.status).toBe("completed");
    expect(stored?.toolCalls?.[0]?.name).toBe("artifact_search");
  }
});

test("resolveApproval flips status pending→rejected on deny", async () => {
  const created = await repo.create({ workspaceId, title: "approval" });
  expect(isOk(created)).toBe(true);
  if (!isOk(created)) return;
  const conversationId = created.value.id;

  const placeholder = await repo.appendMessage({
    conversationId,
    workspaceId,
    role: "assistant",
    status: "awaiting_approval",
  });
  if (!isOk(placeholder)) return;
  const messageId = placeholder.value.id;

  const denied = await repo.resolveApproval({
    messageId,
    conversationId,
    workspaceId,
    approved: false,
  });
  expect(isOk(denied)).toBe(true);
  if (isOk(denied)) {
    expect(denied.value.status).toBe("rejected");
  }
});

test("delete cascades to messages", async () => {
  const created = await repo.create({ workspaceId, title: "delete" });
  if (!isOk(created)) return;
  const conversationId = created.value.id;
  await repo.appendMessage({
    conversationId,
    workspaceId,
    role: "user",
    content: "anything",
    status: "completed",
  });

  const deleted = await repo.delete(conversationId, workspaceId);
  expect(isOk(deleted)).toBe(true);

  const after = await repo.getWithMessages(conversationId, workspaceId);
  expect(isOk(after)).toBe(true);
  if (isOk(after)) {
    expect(after.value).toBeNull();
  }
});

test("setTitle updates conversation title", async () => {
  const created = await repo.create({ workspaceId, title: "old" });
  if (!isOk(created)) return;
  const conversationId = created.value.id;

  const updated = await repo.setTitle({
    conversationId,
    workspaceId,
    title: "new title",
  });
  expect(isOk(updated)).toBe(true);
  if (isOk(updated)) {
    expect(updated.value.title).toBe("new title");
  }
});

/**
 * Status guards: the only state no later writer may overwrite is a delivered
 * answer. Previously every write matched on id alone, so whichever call landed
 * last won — a late failure path could retract an answer the user already had.
 */
test("finalizeAssistant refuses to overwrite a completed message", async () => {
  const created = await repo.create({ workspaceId, title: "guard-finalize" });
  if (!isOk(created)) return;
  const conversationId = created.value.id;

  const placeholder = await repo.appendMessage({
    conversationId,
    workspaceId,
    role: "assistant",
    status: "streaming",
  });
  if (!isOk(placeholder)) return;
  const messageId = placeholder.value.id;

  const first = await repo.finalizeAssistant({
    messageId,
    conversationId,
    workspaceId,
    content: "the real answer",
    status: "completed",
  });
  expect(isOk(first)).toBe(true);

  // A second finalize (duplicate POST, racing callback) must not win.
  const second = await repo.finalizeAssistant({
    messageId,
    conversationId,
    workspaceId,
    content: "clobbered",
    status: "completed",
  });
  // Not an error: the caller learns the state that won.
  expect(isOk(second)).toBe(true);
  if (isOk(second)) {
    expect(second.value.content).toBe("the real answer");
  }

  const refreshed = await repo.getWithMessages(conversationId, workspaceId);
  if (isOk(refreshed) && refreshed.value) {
    const stored = refreshed.value.messages.find((m) => m.id === messageId);
    expect(stored?.content).toBe("the real answer");
  }
});

test("finalizeAssistant still errors when the row genuinely does not exist", async () => {
  const created = await repo.create({ workspaceId, title: "guard-missing" });
  if (!isOk(created)) return;

  const result = await repo.finalizeAssistant({
    messageId: crypto.randomUUID(),
    conversationId: created.value.id,
    workspaceId,
    content: "x",
    status: "completed",
  });
  expect(isOk(result)).toBe(false);
});

test("markFailed cannot retract a completed answer", async () => {
  const created = await repo.create({ workspaceId, title: "guard-failed" });
  if (!isOk(created)) return;
  const conversationId = created.value.id;

  const placeholder = await repo.appendMessage({
    conversationId,
    workspaceId,
    role: "assistant",
    status: "completed",
    content: "delivered",
  });
  if (!isOk(placeholder)) return;

  const failed = await repo.markFailed({
    messageId: placeholder.value.id,
    conversationId,
    workspaceId,
    error: "late failure",
  });
  expect(isOk(failed)).toBe(true);

  const refreshed = await repo.getWithMessages(conversationId, workspaceId);
  if (isOk(refreshed) && refreshed.value) {
    const stored = refreshed.value.messages[0];
    expect(stored?.status).toBe("completed");
    expect(stored?.content).toBe("delivered");
  }
});

test("markFailed still applies to a streaming row", async () => {
  const created = await repo.create({ workspaceId, title: "guard-streaming" });
  if (!isOk(created)) return;
  const conversationId = created.value.id;

  const placeholder = await repo.appendMessage({
    conversationId,
    workspaceId,
    role: "assistant",
    status: "streaming",
  });
  if (!isOk(placeholder)) return;

  await repo.markFailed({
    messageId: placeholder.value.id,
    conversationId,
    workspaceId,
    error: "boom",
  });

  const refreshed = await repo.getWithMessages(conversationId, workspaceId);
  if (isOk(refreshed) && refreshed.value) {
    expect(refreshed.value.messages[0]?.status).toBe("failed");
    expect(refreshed.value.messages[0]?.error).toBe("boom");
  }
});

test("markFailed keeps the first failure and ignores the cascade", async () => {
  const created = await repo.create({ workspaceId, title: "guard-first-fail" });
  if (!isOk(created)) return;
  const conversationId = created.value.id;

  const placeholder = await repo.appendMessage({
    conversationId,
    workspaceId,
    role: "assistant",
    status: "streaming",
  });
  if (!isOk(placeholder)) return;
  const ref = {
    messageId: placeholder.value.id,
    conversationId,
    workspaceId,
  };

  // A generic follow-up failure must not bury the first one, the root cause.
  const first = await repo.markFailed({
    ...ref,
    error: "prompt schema invalid",
  });
  const second = await repo.markFailed({
    ...ref,
    error:
      "The model stopped mid-tool-call without producing a final response.",
  });
  expect(isOk(first)).toBe(true);
  // Not an error — a skipped guard means a more specific writer already won.
  expect(isOk(second)).toBe(true);

  const refreshed = await repo.getWithMessages(conversationId, workspaceId);
  if (isOk(refreshed) && refreshed.value) {
    expect(refreshed.value.messages[0]?.status).toBe("failed");
    expect(refreshed.value.messages[0]?.error).toBe("prompt schema invalid");
  }
});

test("markStreaming reopens a resumed row but never a completed one", async () => {
  const created = await repo.create({ workspaceId, title: "guard-reopen" });
  if (!isOk(created)) return;
  const conversationId = created.value.id;

  const paused = await repo.appendMessage({
    conversationId,
    workspaceId,
    role: "assistant",
    status: "rejected",
  });
  const done = await repo.appendMessage({
    conversationId,
    workspaceId,
    role: "assistant",
    status: "completed",
  });
  if (!isOk(paused) || !isOk(done)) return;

  await repo.markStreaming({
    messageId: paused.value.id,
    conversationId,
    workspaceId,
  });
  await repo.markStreaming({
    messageId: done.value.id,
    conversationId,
    workspaceId,
  });

  const refreshed = await repo.getWithMessages(conversationId, workspaceId);
  if (isOk(refreshed) && refreshed.value) {
    const byId = new Map(refreshed.value.messages.map((m) => [m.id, m.status]));
    expect(byId.get(paused.value.id)).toBe("streaming");
    expect(byId.get(done.value.id)).toBe("completed");
  }
});

test("markStreaming reports whether the reopen actually landed", async () => {
  const created = await repo.create({ workspaceId, title: "guard-reports" });
  if (!isOk(created)) return;
  const conversationId = created.value.id;

  const paused = await repo.appendMessage({
    conversationId,
    workspaceId,
    role: "assistant",
    status: "rejected",
  });
  const done = await repo.appendMessage({
    conversationId,
    workspaceId,
    role: "assistant",
    status: "completed",
  });
  if (!isOk(paused) || !isOk(done)) return;

  const reopened = await repo.markStreaming({
    messageId: paused.value.id,
    conversationId,
    workspaceId,
  });
  // A settled row is not an error to ask about — it just did not reopen, and
  // the caller has to be able to tell that apart from success.
  const skipped = await repo.markStreaming({
    messageId: done.value.id,
    conversationId,
    workspaceId,
  });

  expect(isOk(reopened) && reopened.value).toBe(true);
  expect(isOk(skipped) && skipped.value).toBe(false);
});

test("reapOrphanedStreaming fails only streaming rows older than the threshold", async () => {
  const created = await repo.create({ workspaceId, title: "reaper" });
  if (!isOk(created)) return;
  const conversationId = created.value.id;

  const fresh = await repo.appendMessage({
    conversationId,
    workspaceId,
    role: "assistant",
    status: "streaming",
  });
  if (!isOk(fresh)) return;

  // A threshold far above the row's age leaves an in-flight turn alone —
  // the reaper keys off creation time, i.e. turn start.
  const none = await repo.reapOrphanedStreaming({ olderThanMs: 60_000 });
  expect(isOk(none)).toBe(true);
  if (isOk(none)) expect(none.value).toBe(0);

  // A future cutoff: with 0, a row created in the same millisecond survives,
  // since Postgres stores microseconds and the cutoff is a ms Date.
  const some = await repo.reapOrphanedStreaming({ olderThanMs: -1_000 });
  expect(isOk(some)).toBe(true);
  if (isOk(some)) expect(some.value).toBeGreaterThanOrEqual(1);

  const refreshed = await repo.getWithMessages(conversationId, workspaceId);
  if (isOk(refreshed) && refreshed.value) {
    const stored = refreshed.value.messages.find(
      (m) => m.id === fresh.value.id,
    );
    expect(stored?.status).toBe("failed");
  }
});

test("reapOrphanedStreaming skips conversations with a live run", async () => {
  const created = await repo.create({ workspaceId, title: "live" });
  if (!isOk(created)) throw created.error;
  const conversationId = created.value.id;
  await repo.appendMessage({
    conversationId,
    workspaceId,
    role: "assistant",
    status: "streaming",
  });

  await repo.reapOrphanedStreaming({
    olderThanMs: -1_000,
    exceptConversationIds: [conversationId],
  });
  const found = await repo.getWithMessages(conversationId, workspaceId);
  expect(isOk(found) && found.value?.messages[0]?.status).toBe("streaming");
});

test("deleteMessagesAfter keeps the message and refuses another conversation", async () => {
  const a = await repo.create({ workspaceId, title: "a" });
  const b = await repo.create({ workspaceId, title: "b" });
  if (!isOk(a) || !isOk(b)) throw new Error("no conversation");
  const add = (conversationId: string, role: "user" | "assistant") =>
    repo.appendMessage({ conversationId, workspaceId, role, content: "x" });
  const question = await add(a.value.id, "user");
  await add(a.value.id, "assistant");
  await add(b.value.id, "assistant");
  if (!isOk(question)) throw question.error;
  const count = async (id: string) => {
    const found = await repo.getWithMessages(id, workspaceId);
    return isOk(found) ? found.value?.messages.length : undefined;
  };
  const rewind = async (conversationId: string) => {
    const messageId = question.value.id;
    const result = await repo.deleteMessagesAfter({
      messageId,
      conversationId,
      workspaceId,
    });
    return isOk(result) && result.value;
  };

  expect(await rewind(b.value.id)).toBe(false);
  expect(await count(a.value.id)).toBe(2);
  expect(await rewind(a.value.id)).toBe(true);
  expect(await count(a.value.id)).toBe(1);
  expect(await count(b.value.id)).toBe(1);
});
