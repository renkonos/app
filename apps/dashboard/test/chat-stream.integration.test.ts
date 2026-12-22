/**
 * The chat's stream over real HTTP and Postgres, with the real client and a
 * scripted model: what a refresh, a second tab, Stop and Regenerate leave
 * behind. A "tab" is one client; dropping one is what closing a page does.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { isErr, okAsync } from "@onrails/result";
import { SettingsSchema } from "@renkonos/core";
import { ConversationRepository } from "@renkonos/storage";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "@renkonos/storage/test-helpers";
import { fakeText } from "@tanstack/ai/testing";
import type { ChatClient } from "@tanstack/ai-client";
import {
  createChatClient,
  syncChatSession,
} from "~/features/chat/chat-session-cache";
import { randomUuid } from "~/lib/random-uuid";
import { createChatCancelHandler } from "~/routes/api/chat/cancel";
import {
  createChatHydrateHandler,
  createChatStreamHandler,
} from "~/routes/api/chat/stream";
import { interruptLiveRuns, liveRunId } from "~/server/agent/live-runs";
import type { RouteServices } from "~/server/agent/route-services";
import { type AgentTurnDeps, runAgentTurn } from "~/server/agent/turn";

const LONG = "one two three four five six seven eight nine ten eleven twelve";
const repo = new ConversationRepository();
const realFetch = globalThis.fetch;
let workspaceId = "";
let server: ReturnType<typeof Bun.serve>;
let model = fakeText();
let turns = 0;
let confirmMutations = false;

const deps = (): AgentTurnDeps => ({
  settings: SettingsSchema.parse({
    agent: { maxIterations: 3, confirmMutations },
  }),
  toolServices: {
    artifactRepo: { distinctTypes: () => okAsync([]) },
    workspaceRepo: { findById: () => okAsync(null) },
    settings: SettingsSchema.parse({}),
  } as unknown as AgentTurnDeps["toolServices"],
  conversationRepo: repo,
  model: { adapter: model } as AgentTurnDeps["model"],
  llmModelRepo: {} as AgentTurnDeps["llmModelRepo"],
});

const services = {
  getSessionUserId: async () => "user",
  getDashboardServices: async () => ({ conversationRepo: repo }),
  runAgentTurn: (opts: Parameters<typeof runAgentTurn>[0]) => {
    turns += 1;
    return runAgentTurn(opts, deps());
  },
} as unknown as RouteServices;

beforeAll(async () => {
  await setupTestDatabase();
  workspaceId = await createTestWorkspace("chat-stream");
  const post = createChatStreamHandler(services);
  const get = createChatHydrateHandler(services);
  const cancel = createChatCancelHandler(services);
  server = Bun.serve({
    port: 0,
    idleTimeout: 0,
    fetch: (request) =>
      new URL(request.url).pathname === "/api/chat/cancel"
        ? cancel({ request })
        : request.method === "GET"
          ? get({ request })
          : post({ request }),
  });
  // The browser resolves the client's relative URLs; here the test does.
  globalThis.fetch = ((input: string, init?: RequestInit) =>
    realFetch(new URL(input, server.url), init)) as typeof fetch;
});

afterAll(async () => {
  globalThis.fetch = realFetch;
  await server.stop(true);
  await teardownTestDatabase();
});

type Answers = Parameters<typeof model.setResponses>[0];

const newConversation = async (answers: Answers): Promise<string> => {
  model = fakeText({ tokensPerSecond: 30 });
  model.setResponses(answers);
  turns = 0;
  confirmMutations = false;
  const created = await repo.create({ workspaceId, title: "t" });
  if (isErr(created)) throw created.error;
  return created.value.id;
};

const openTab = (conversationId: string): ChatClient => {
  const client = createChatClient({
    conversationId,
    workspaceId,
    initialMessages: [],
  });
  syncChatSession(client);
  return client;
};

const say = (client: ChatClient, content: string) =>
  client.sendMessage({ content, id: randomUuid() });

const until = async (what: string, ready: () => boolean): Promise<void> => {
  const deadline = Date.now() + 5_000;
  while (!ready()) {
    if (Date.now() > deadline) throw new Error(`timed out: ${what}`);
    await Bun.sleep(5);
  }
};

const textOf = (client: ChatClient): string =>
  client
    .getMessages()
    .filter(({ role }) => role === "assistant")
    .flatMap(({ parts }) => parts)
    .map((part) => (part.type === "text" ? part.content : ""))
    .join("");

const partTypes = (client: ChatClient): string[] =>
  client
    .getMessages()
    .at(-1)
    ?.parts.map(({ type }) => type) ?? [];

const rows = async (conversationId: string) => {
  const found = await repo.getWithMessages(conversationId, workspaceId);
  if (isErr(found)) throw found.error;
  return found.value?.messages ?? [];
};

const summary = async (conversationId: string): Promise<string[]> =>
  (await rows(conversationId)).map(
    ({ role, status, content }) => `${role} ${status} ${content}`,
  );

test("a refresh joins the run and the answer is saved once", async () => {
  const id = await newConversation([{ text: LONG }]);
  const tab = openTab(id);
  void say(tab, "q");
  await until("first words", () => textOf(tab).includes("three"));
  tab.dispose();

  const refreshed = openTab(id);
  await until("joined", () => textOf(refreshed).includes("three"));
  expect(refreshed.getIsLoading()).toBe(true);
  await until("done", () => !refreshed.getIsLoading());
  expect(textOf(refreshed)).toBe(LONG);
  expect(await summary(id)).toEqual([
    "user completed q",
    `assistant completed ${LONG}`,
  ]);
  expect(turns).toBe(1);
});

test("a closed tab does not stop the run", async () => {
  const id = await newConversation([{ text: LONG }]);
  const tab = openTab(id);
  void say(tab, "q");
  await until("first words", () => textOf(tab).includes("two"));
  tab.dispose();
  await until("run ended", () => liveRunId(id) === null);
  expect((await summary(id)).at(-1)).toBe(`assistant completed ${LONG}`);
});

test("Stop in one tab ends the run in both and keeps the partial text", async () => {
  const id = await newConversation([{ text: LONG }, { text: "again" }]);
  const tab = openTab(id);
  void say(tab, "q");
  await until("first words", () => textOf(tab).includes("two"));
  const other = openTab(id);
  await until("joined", () => textOf(other).includes("two"));

  tab.stop();
  await until("other tab settles", () => !other.getIsLoading());
  expect(textOf(other)).toContain("two");
  expect(other.getSnapshot().error?.message).toContain("Canceled");
  const saved = (await rows(id)).at(-1);
  expect(saved?.status).toBe("failed");
  expect(saved?.content).toContain("two");
  expect(saved?.content).not.toContain("twelve");
  expect(turns).toBe(1);

  // The conversation is free at once.
  await tab.reload();
  expect(await summary(id)).toEqual([
    "user completed q",
    "assistant completed again",
  ]);
});

test("Regenerate replaces the answer and keeps one question", async () => {
  const id = await newConversation([
    { text: "first" },
    { text: "second" },
    { text: "third" },
  ]);
  const tab = openTab(id);
  await say(tab, "q");
  await tab.reload();
  expect(await summary(id)).toEqual([
    "user completed q",
    "assistant completed second",
  ]);

  // From a loaded page the ids come from the rows.
  const refreshed = openTab(id);
  await until("loaded", () => textOf(refreshed) === "second");
  await refreshed.reload();
  expect(await summary(id)).toEqual([
    "user completed q",
    "assistant completed third",
  ]);
});

test("a refresh during a run resumed after an approval keeps the tool card", async () => {
  const id = await newConversation([
    {
      toolCalls: [{ name: "memory_remember", input: { text: "x" }, id: "c1" }],
    },
    { text: LONG },
  ]);
  confirmMutations = true;
  const tab = openTab(id);
  await say(tab, "remember x");
  expect((await rows(id)).at(-1)?.status).toBe("awaiting_approval");

  const [call] = (await rows(id)).at(-1)?.toolCalls ?? [];
  await repo.resolveCurrentAwaitingApproval({
    conversationId: id,
    workspaceId,
    approved: true,
  } as Parameters<typeof repo.resolveCurrentAwaitingApproval>[0]);
  expect(call?.approvalId).toBeDefined();
  tab.resolveInterrupts((interrupt) => {
    if (interrupt.kind === "server-tool-approval") {
      interrupt.resolveInterrupt(true);
    }
  });
  await until("resumed", () => textOf(tab).includes("three"));

  const refreshed = openTab(id);
  await until("joined", () => textOf(refreshed).includes("three"));
  expect(partTypes(refreshed)).toContain("tool-call");
  await until("done", () => !refreshed.getIsLoading());
  expect(partTypes(refreshed)).toContain("tool-call");
  expect(textOf(refreshed)).toBe(LONG);
});

test("a stopping server saves the partial answer and names the reason", async () => {
  const id = await newConversation([{ text: LONG }]);
  const tab = openTab(id);
  void say(tab, "q");
  await until("first words", () => textOf(tab).includes("two"));
  await interruptLiveRuns();
  const saved = (await rows(id)).at(-1);
  expect(saved?.status).toBe("failed");
  expect(saved?.content).toContain("two");
  expect(saved?.error).toContain("server restarted");
  tab.dispose();
});
