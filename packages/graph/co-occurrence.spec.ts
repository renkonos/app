import { describe, expect, test } from "bun:test";
import { singleFlightPerKey } from "./co-occurrence";

// Lets a finished run's drain loop advance to its next pass.
const flush = (): Promise<void> => Bun.sleep(0);

type Gate = { open: () => void; wait: Promise<void> };

const gate = (): Gate => {
  let open = () => {};
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, wait };
};

/** Task whose every run blocks on its own gate, recording run order. */
const gatedTask = () => {
  const runs: string[] = [];
  const gates: Gate[] = [];
  const task = (key: string): Promise<void> => {
    runs.push(key);
    const g = gate();
    gates.push(g);
    return g.wait;
  };
  return { task, runs, gates };
};

describe("singleFlightPerKey", () => {
  test("a lone call runs once", async () => {
    const { task, runs, gates } = gatedTask();
    const run = singleFlightPerKey(task);
    const done = run("ws");
    gates[0]?.open();
    await done;
    expect(runs).toEqual(["ws"]);
  });

  test("calls during a run coalesce into exactly one trailing re-run", async () => {
    const { task, runs, gates } = gatedTask();
    const run = singleFlightPerKey(task);
    const first = run("ws");
    const joined = Array.from({ length: 50 }, () => run("ws"));
    expect(runs).toEqual(["ws"]);
    gates[0]?.open();
    await flush();
    expect(runs).toEqual(["ws", "ws"]);
    gates[1]?.open();
    await Promise.all([first, ...joined]);
    expect(runs).toEqual(["ws", "ws"]);
  });

  test("a call during the trailing run schedules one more", async () => {
    const { task, runs, gates } = gatedTask();
    const run = singleFlightPerKey(task);
    const done = run("ws");
    run("ws");
    gates[0]?.open();
    await flush();
    run("ws");
    gates[1]?.open();
    await flush();
    gates[2]?.open();
    await done;
    expect(runs).toHaveLength(3);
  });

  test("keys are independent, and a finished key starts fresh", async () => {
    const { task, runs, gates } = gatedTask();
    const run = singleFlightPerKey(task);
    const a = run("a");
    const b = run("b");
    expect(runs).toEqual(["a", "b"]);
    for (const g of gates) g.open();
    await Promise.all([a, b]);
    const again = run("a");
    gates[2]?.open();
    await again;
    expect(runs).toEqual(["a", "b", "a"]);
  });

  test("a rejecting task releases the key", async () => {
    let calls = 0;
    const run = singleFlightPerKey(async () => {
      calls += 1;
      if (calls === 1) throw new Error("boom");
    });
    await expect(run("ws")).rejects.toThrow("boom");
    await run("ws");
    expect(calls).toBe(2);
  });
});
