import { AsyncLocalStorage } from 'node:async_hooks';

export type OllamaChatSlotWaiter = {
  label: string;
  priority?: LocalAiPriority;
  resolve: (release: () => void) => void;
  reject: (error: unknown) => void;
  signal?: AbortSignal;
  timeout: NodeJS.Timeout | null;
  abort: () => void;
};

/**
 * interactive: a person is waiting on the result (a single workspace suggestion).
 * background: bulk translation, evaluation, indexing and other queued work.
 */
export type LocalAiPriority = 'interactive' | 'background';

const localAiPriorityStorage = new AsyncLocalStorage<LocalAiPriority>();

/** Runs `task` so that every local Ollama chat or embedding call inside it waits in the given lane. */
export function runWithLocalAiPriority<T>(priority: LocalAiPriority, task: () => Promise<T>): Promise<T> {
  return localAiPriorityStorage.run(priority, task);
}

export function getLocalAiPriority(): LocalAiPriority {
  return localAiPriorityStorage.getStore() ?? 'background';
}

/** Interactive waiters go ahead of every queued background waiter; each lane stays first-come, first-served. */
export function enqueueLocalAiWaiter(waiters: OllamaChatSlotWaiter[], waiter: OllamaChatSlotWaiter): void {
  if (waiter.priority !== 'interactive') {
    waiters.push(waiter);
    return;
  }
  const firstBackgroundIndex = waiters.findIndex((queued) => queued.priority !== 'interactive');
  waiters.splice(firstBackgroundIndex < 0 ? waiters.length : firstBackgroundIndex, 0, waiter);
}
