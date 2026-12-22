import { describe, expect, it } from "bun:test";
import { withHeartbeat } from "./sse-heartbeat";

const event = (text: string) => new TextEncoder().encode(`data: ${text}\n\n`);

describe("withHeartbeat", () => {
  it("pings a quiet stream and keeps its events, status and headers", async () => {
    const quiet = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(event("a"));
        await Bun.sleep(40);
        controller.enqueue(event("b"));
        controller.close();
      },
    });
    const response = withHeartbeat(
      new Response(quiet, { status: 201, headers: { "x-run-id": "r" } }),
      10,
    );
    expect(response.status).toBe(201);
    expect(response.headers.get("x-run-id")).toBe("r");
    const text = await response.text();
    expect(text).toContain(": ping\n\n");
    expect(text.replaceAll(": ping\n\n", "")).toBe("data: a\n\ndata: b\n\n");
  });

  it("passes a disconnect on to the source", async () => {
    let canceled = false;
    const source = new ReadableStream<Uint8Array>({
      cancel: () => {
        canceled = true;
      },
    });
    await withHeartbeat(new Response(source)).body?.cancel();
    expect(canceled).toBe(true);
  });
});
