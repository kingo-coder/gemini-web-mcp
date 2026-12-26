/**
 * Keyed FIFO async mutex so concurrent requests targeting the same Gemini chat
 * serialize cleanly, while requests to different chats execute in parallel.
 */
export class KeyedMutex {
  private readonly tails = new Map<string, Promise<void>>();
  private readonly activeCounts = new Map<string, number>();

  activeKeys(): string[] {
    return Array.from(this.activeCounts.keys());
  }

  async runExclusive<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });

    const tail = prev.then(() => current);
    this.tails.set(key, tail);
    this.activeCounts.set(key, (this.activeCounts.get(key) ?? 0) + 1);

    await prev;
    try {
      return await fn();
    } finally {
      release();
      const remaining = (this.activeCounts.get(key) ?? 1) - 1;
      if (remaining <= 0) {
        this.activeCounts.delete(key);
        if (this.tails.get(key) === tail) {
          this.tails.delete(key);
        }
      } else {
        this.activeCounts.set(key, remaining);
      }
    }
  }
}
