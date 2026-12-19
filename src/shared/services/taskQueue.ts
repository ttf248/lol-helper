/** 每个窗口独立限流。优先级数值小的任务先执行，同级按入队顺序执行。 */
export class TaskQueue {
  private active = 0;
  private pending: { priority: number; run: () => void }[] = [];
  constructor(private readonly limit: number) {
    if (!Number.isInteger(limit) || limit < 1) throw new RangeError("Invalid concurrency");
  }

  schedule<T>(priority: number, work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      signal?.throwIfAborted();
      const cancel = () => {
        this.pending = this.pending.filter(entry => entry !== task);
        reject(signal?.reason);
      };
      const task = { priority, run: () => {
        signal?.removeEventListener("abort", cancel);
        this.active++;
        Promise.resolve().then(() => {
          signal?.throwIfAborted();
          return work();
        }).then(resolve, reject).finally(() => { this.active--; this.drain(); });
      }};
      signal?.addEventListener("abort", cancel, { once: true });
      this.pending.push(task);
      this.pending.sort((a,b) => a.priority - b.priority);
      this.drain();
    });
  }

  private drain() {
    while (this.active < this.limit && this.pending.length) this.pending.shift()!.run();
  }
}

export const historyTasks = new TaskQueue(5);
