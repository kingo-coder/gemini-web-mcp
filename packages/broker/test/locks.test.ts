import { describe, expect, it } from "vitest";
import { KeyedMutex } from "../src/locks.js";

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

describe("KeyedMutex", () => {
  it("serializes operations on the same key in FIFO order", async () => {
    const mutex = new KeyedMutex();
    const events: string[] = [];

    const p1 = mutex.runExclusive("chat:a", async () => {
      events.push("start-1");
      await delay(40);
      events.push("end-1");
      return 1;
    });

    const p2 = mutex.runExclusive("chat:a", async () => {
      events.push("start-2");
      await delay(10);
      events.push("end-2");
      return 2;
    });

    const results = await Promise.all([p1, p2]);
    expect(results).toEqual([1, 2]);
    expect(events).toEqual(["start-1", "end-1", "start-2", "end-2"]);
    expect(mutex.activeKeys()).toEqual([]);
  });

  it("runs operations on distinct keys concurrently", async () => {
    const mutex = new KeyedMutex();
    const events: string[] = [];

    const p1 = mutex.runExclusive("chat:a", async () => {
      events.push("start-a");
      await delay(40);
      events.push("end-a");
    });

    const p2 = mutex.runExclusive("chat:b", async () => {
      events.push("start-b");
      await delay(10);
      events.push("end-b");
    });

    await Promise.all([p1, p2]);
    // Both start before A ends, and B ends before A ends
    expect(events.indexOf("start-b")).toBeLessThan(events.indexOf("end-a"));
    expect(events.indexOf("end-b")).toBeLessThan(events.indexOf("end-a"));
  });
});
