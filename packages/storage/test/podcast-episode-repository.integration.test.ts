import { afterAll, beforeAll, expect, test } from "bun:test";
import { isOk } from "@onrails/result";
import { ConversationRepository } from "../repositories/conversation";
import { PodcastEpisodeRepository } from "../repositories/podcast-episode";
import {
  createTestWorkspace,
  setupTestDatabase,
  teardownTestDatabase,
} from "../test-helpers";

const repo = new PodcastEpisodeRepository();
const conversations = new ConversationRepository();
let workspaceId = "";

beforeAll(async () => {
  await setupTestDatabase();
  workspaceId = await createTestWorkspace("podcast-episode");
});
afterAll(teardownTestDatabase);

const startEpisode = (title: string, conversationId: string | null = null) =>
  repo.createRunning({
    workspaceId,
    conversationId,
    title,
    focus: null,
    lengthPreset: "default",
    turnsTotal: 12,
  });

/** Every test shares one workspace, and the lock is per-workspace — so each
 * one clears the in-flight row it created before the next starts. */
const clearRunning = async () => {
  const running = await repo.findRunning(workspaceId);
  if (isOk(running) && running.value) {
    await repo.finish({ id: running.value.id, status: "failed" });
  }
};

test("create → progress → script → finish round-trips", async () => {
  const created = await startEpisode("round trip");
  expect(isOk(created)).toBe(true);
  if (!isOk(created) || !created.value) return;
  const { id } = created.value;
  expect(created.value.status).toBe("running");
  expect(created.value.stage).toBe("searching");
  expect(created.value.contextOrigin).toBe("search");

  expect(
    isOk(
      await repo.updateProgress({
        id,
        stage: "rendering",
        turnsDone: 3,
        turnsTotal: 6,
      }),
    ),
  ).toBe(true);

  const script = [
    { speaker: "host" as const, text: "welcome" },
    { speaker: "guest" as const, text: "glad to be here" },
  ];
  expect(
    isOk(
      await repo.attachScript({
        id,
        script,
        sources: [{ artifactId: crypto.randomUUID(), title: "a source" }],
        contextOrigin: "conversation",
      }),
    ),
  ).toBe(true);

  expect(
    isOk(await repo.finish({ id, status: "succeeded", durationMs: 42_000 })),
  ).toBe(true);

  const found = await repo.findById(id, workspaceId);
  expect(isOk(found)).toBe(true);
  if (!isOk(found) || !found.value) return;
  expect(found.value.status).toBe("succeeded");
  expect(found.value.script).toEqual(script);
  expect(found.value.sources?.[0]?.title).toBe("a source");
  expect(found.value.contextOrigin).toBe("conversation");
  // attachScript trues up turnsTotal to the script the model actually returned.
  expect(found.value.turnsTotal).toBe(2);
  expect(found.value.durationMs).toBe(42_000);
  expect(found.value.finishedAt).not.toBeNull();
});

test("a second running episode for the same workspace is refused", async () => {
  const first = await startEpisode("holds the lock");
  expect(isOk(first)).toBe(true);
  if (!isOk(first) || !first.value) return;

  const second = await startEpisode("wants the lock");
  expect(isOk(second)).toBe(true);
  // Null, not an error: the partial unique index turned the insert into a
  // no-op, which callers read as "already running".
  if (isOk(second)) expect(second.value).toBeNull();

  const running = await repo.findRunning(workspaceId);
  expect(isOk(running)).toBe(true);
  if (isOk(running)) expect(running.value?.id).toBe(first.value.id);

  // Finishing the first frees the slot.
  await repo.finish({ id: first.value.id, status: "succeeded" });
  const third = await startEpisode("gets the lock");
  expect(isOk(third)).toBe(true);
  if (isOk(third)) expect(third.value).not.toBeNull();

  await clearRunning();
});

test("concurrent starts elect exactly one winner", async () => {
  const attempts = await Promise.all([
    startEpisode("race a"),
    startEpisode("race b"),
    startEpisode("race c"),
  ]);
  const winners = attempts.filter((a) => isOk(a) && a.value !== null);
  expect(winners.length).toBe(1);

  await clearRunning();
});

test("reapOrphanedRunning fails stranded rows and frees the lock", async () => {
  const stranded = await startEpisode("stranded");
  expect(isOk(stranded)).toBe(true);
  if (!isOk(stranded) || !stranded.value) return;

  const reaped = await repo.reapOrphanedRunning();
  expect(isOk(reaped)).toBe(true);
  if (isOk(reaped)) expect(reaped.value).toBeGreaterThanOrEqual(1);

  const found = await repo.findById(stranded.value.id, workspaceId);
  expect(isOk(found)).toBe(true);
  if (isOk(found)) {
    expect(found.value?.status).toBe("failed");
    expect(found.value?.error).toContain("orphaned");
  }

  const after = await startEpisode("after reap");
  expect(isOk(after)).toBe(true);
  if (isOk(after)) expect(after.value).not.toBeNull();

  await clearRunning();
});

test("listForConversation scopes to the originating conversation", async () => {
  const conversation = await conversations.create({
    workspaceId,
    title: "podcast source chat",
  });
  expect(isOk(conversation)).toBe(true);
  if (!isOk(conversation)) return;
  const conversationId = conversation.value.id;

  const attached = await startEpisode("from chat", conversationId);
  expect(isOk(attached)).toBe(true);
  if (!isOk(attached) || !attached.value) return;
  await repo.finish({ id: attached.value.id, status: "succeeded" });

  const detached = await startEpisode("standalone");
  expect(isOk(detached)).toBe(true);
  if (isOk(detached) && detached.value) {
    await repo.finish({ id: detached.value.id, status: "succeeded" });
  }

  const scoped = await repo.listForConversation(conversationId, workspaceId);
  expect(isOk(scoped)).toBe(true);
  if (isOk(scoped)) {
    expect(scoped.value.length).toBe(1);
    expect(scoped.value[0]?.title).toBe("from chat");
  }
});

test("findById is workspace-scoped; findByIdUnscoped is not", async () => {
  const otherWorkspaceId = await createTestWorkspace("podcast-episode-other");
  const episode = await startEpisode("scoping");
  expect(isOk(episode)).toBe(true);
  if (!isOk(episode) || !episode.value) return;
  const { id } = episode.value;

  const wrongWorkspace = await repo.findById(id, otherWorkspaceId);
  expect(isOk(wrongWorkspace)).toBe(true);
  if (isOk(wrongWorkspace)) expect(wrongWorkspace.value).toBeNull();

  const unscoped = await repo.findByIdUnscoped(id);
  expect(isOk(unscoped)).toBe(true);
  if (isOk(unscoped)) expect(unscoped.value?.workspaceId).toBe(workspaceId);

  await clearRunning();
});
