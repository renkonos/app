import { beforeEach, describe, expect, it, mock } from "bun:test";
import { isOk } from "@onrails/result";
import type { McpClientConfig } from "@renkonos/core";

class FakeClient {
  static connectCount = 0;
  static shouldFail = false;
  closed = false;

  async connect(): Promise<void> {
    FakeClient.connectCount++;
    if (FakeClient.shouldFail) {
      throw new Error("connect boom");
    }
  }

  async close(): Promise<void> {
    this.closed = true;
  }
}

// `mock.module` is process-global and outlives this file, so the stub spreads
// the real namespace and overrides only `Client`. A hand-listed subset would
// break an unrelated spec that imports an export the subset omits.
const realClientModule = await import("@modelcontextprotocol/client");
mock.module("@modelcontextprotocol/client", () => ({
  ...realClientModule,
  Client: FakeClient,
}));

const { closeAllMcpClients, getMcpClient, resetMcpClientRegistry } =
  await import("./registry");

const config: McpClientConfig = {
  transport: "stdio",
  command: "true",
  args: [],
  allowWrites: [],
};

describe("mcp-client registry", () => {
  beforeEach(() => {
    resetMcpClientRegistry();
    FakeClient.connectCount = 0;
    FakeClient.shouldFail = false;
  });

  it("connects once and caches the connection across calls", async () => {
    const first = await getMcpClient("a", config);
    const second = await getMcpClient("a", config);

    expect(isOk(first)).toBe(true);
    expect(isOk(second)).toBe(true);
    if (!isOk(first) || !isOk(second)) return;
    expect(first.value).toBe(second.value);
    expect(FakeClient.connectCount).toBe(1);
  });

  it("reconnects after resetMcpClientRegistry", async () => {
    await getMcpClient("a", config);
    resetMcpClientRegistry();
    await getMcpClient("a", config);

    expect(FakeClient.connectCount).toBe(2);
  });

  it("evicts a failed connection so the next call retries", async () => {
    FakeClient.shouldFail = true;
    const failed = await getMcpClient("a", config);
    expect(isOk(failed)).toBe(false);

    FakeClient.shouldFail = false;
    const retried = await getMcpClient("a", config);
    expect(isOk(retried)).toBe(true);
    expect(FakeClient.connectCount).toBe(2);
  });

  it("closeAllMcpClients closes every cached client and clears the cache", async () => {
    const result = await getMcpClient("a", config);
    expect(isOk(result)).toBe(true);
    if (!isOk(result)) return;

    await closeAllMcpClients();

    expect((result.value as unknown as FakeClient).closed).toBe(true);
    expect(FakeClient.connectCount).toBe(1);
    await getMcpClient("a", config);
    expect(FakeClient.connectCount).toBe(2);
  });
});
