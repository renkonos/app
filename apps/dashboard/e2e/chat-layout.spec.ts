import { expect, test } from "@playwright/test";

const NAMESPACED_CHAT_URL = /\/w\/[^/]+\/chat/;

test("legacy /chat URL redirects into the workspace-namespaced route", async ({
  page,
}) => {
  await page.goto("/chat");
  await expect(page).toHaveURL(NAMESPACED_CHAT_URL);
});

/** /chat with no conversation selected either shows the start screen (no history)
 * or auto-opens the most recent conversation. Both share the same sidebar/
 * scroll chain, so this catches page-level-scroll and sidebar-visibility
 * regressions without seeding the database. */
test.describe("chat layout — empty or most-recent", () => {
  test("loads without console errors and without page-level scroll", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    page.on("pageerror", (err) => errors.push(err.message));

    await page.goto("/chat");
    await expect(page).toHaveURL(NAMESPACED_CHAT_URL);
    const openedMostRecent = /[?&]conversation=/.test(page.url());
    if (!openedMostRecent) {
      await expect(
        page.getByRole("heading", { name: "What do you want to know?" }),
      ).toBeVisible();
    }

    const pageScrolls = await page.evaluate(
      () => document.documentElement.scrollHeight > window.innerHeight + 1,
    );
    expect(
      pageScrolls,
      "the document itself should never scroll — only its internal panes should",
    ).toBe(false);

    expect(
      errors,
      `unexpected console/page errors: ${errors.join("; ")}`,
    ).toEqual([]);
  });

  test("desktop shows the conversation history sidebar", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/chat");
    await expect(page.getByTestId("conversation-list")).toBeVisible();
  });

  test("mobile hides the sidebar without page-level scroll", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/chat");
    await expect(page.getByTestId("conversation-list")).toBeHidden();

    const pageScrolls = await page.evaluate(
      () => document.documentElement.scrollHeight > window.innerHeight + 1,
    );
    expect(pageScrolls).toBe(false);
  });
});

test.describe("chat layout — active conversation", () => {
  test("starting a new conversation keeps the composer within the viewport", async ({
    page,
  }) => {
    await page.goto("/chat");
    await page.getByRole("button", { name: "New conversation" }).click();
    await page.waitForURL(/conversation=/);

    const composer = page.getByRole("textbox", { name: "Message" });
    await expect(composer).toBeVisible();

    const box = await composer.boundingBox();
    const viewport = page.viewportSize();
    if (!box || !viewport) {
      throw new Error("composer bounding box or viewport unavailable");
    }
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);

    // Clean up the conversation this test created so smoke runs don't pile
    // up empty conversations in the database.
    const conversationId = new URL(page.url()).searchParams.get("conversation");
    const row = page
      .getByTestId("conversation-list")
      .getByRole("listitem")
      .filter({
        has: page.locator(`a[href*="conversation=${conversationId}"]`),
      });
    await row.hover();
    await row.getByRole("button", { name: /^Delete / }).click();
    await expect(row).toHaveCount(0);
  });
});
