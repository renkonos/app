import { describe, expect, it } from "bun:test";
import {
  cancelLiveRun,
  interruptLiveRuns,
  liveRunId,
  RUN_INTERRUPTED,
  startLiveRun,
} from "./live-runs";

describe("live runs", () => {
  it("allows one run per conversation until it is released", () => {
    const id = crypto.randomUUID();
    const run = startLiveRun(id, "a");
    expect(startLiveRun(id, "b")).toBeNull();
    expect(liveRunId(id)).toBe("a");
    run?.release();
    expect(liveRunId(id)).toBeNull();
  });

  it("does not let a canceled run release the one after it", () => {
    const id = crypto.randomUUID();
    const first = startLiveRun(id, "a");
    expect(cancelLiveRun(id)).toBe(true);
    const second = startLiveRun(id, "b");
    first?.release();
    expect(liveRunId(id)).toBe("b");
    second?.release();
  });

  it("interrupts every run and waits for its release", async () => {
    const run = startLiveRun(crypto.randomUUID(), "a");
    let saved = false;
    run?.signal.addEventListener("abort", async () => {
      await Bun.sleep(20);
      saved = true;
      run.release();
    });
    await interruptLiveRuns();
    expect(saved).toBe(true);
    expect(run?.signal.reason).toBe(RUN_INTERRUPTED);
  });
});
