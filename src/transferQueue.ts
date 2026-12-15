export function checkTransfer(cancelled: boolean, online: boolean | undefined) {
  if (cancelled) throw new Error("传输已取消");
  if (!online) throw new Error("原会话已断开，请重新连接后重试");
}

export class TransferQueue<T extends { key: string; id: string }> {
  private active = new Set<string>();
  private waiting: T[] = [];

  prioritize(id: string) {
    const index = this.waiting.findIndex(item => item.id === id);
    if (index >= 0) {
      const item = this.waiting[index];
      const first = this.waiting.findIndex(job => job.key === item.key);
      this.waiting.splice(index, 1);
      this.waiting.splice(first, 0, item);
    }
    return [...this.waiting];
  }

  clearWaiting(key: string, ids: string[]) {
    const selected = new Set(ids);
    this.waiting = this.waiting.filter(item => item.key !== key || !selected.has(item.id));
    return [...this.waiting];
  }

  remove(id: string) {
    this.waiting = this.waiting.filter(item => item.id !== id);
    return [...this.waiting];
  }

  async submit(item: T, run: (job: T) => Promise<void>, publish: (jobs: T[]) => void, idle: () => void,
    report: (job: T, error: unknown) => void = (_, error) => console.error(error)) {
    const { key } = item;
    if (this.active.has(key)) {
      this.waiting.push(item);
      publish([...this.waiting]);
      return;
    }
    this.active.add(key);
    try {
      // Keep ownership across handoffs. The worker records failures in history.
      while (true) {
        try {
          await run(item);
        } catch (error) {
          report(item, error);
        }
        const index = this.waiting.findIndex(job => job.key === key);
        if (index < 0) break;
        [item] = this.waiting.splice(index, 1);
        publish([...this.waiting]);
      }
    } finally {
      this.active.delete(key);
      idle();
    }
  }
}

export function remainingJob<J extends { targets: unknown[] }>(job: J, completed: number): J {
  return { ...job, targets: job.targets.slice(completed) };
}
