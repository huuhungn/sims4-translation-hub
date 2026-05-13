import { getGameKnowledgeStats, processEmbeddingBatch } from '@/services/game-knowledge.service';

export type SyncEvent =
  | { type: 'idle'; total: number; pending: number }
  | { type: 'init'; total: number; pending: number; batchSize: number }
  | { type: 'progress'; processed: number; failed: number; target: number; rate: string; etaSeconds: string; batchElapsed: string }
  | { type: 'done'; processed: number; failed: number; duration: string; message?: string }
  | { type: 'error'; message: string };

type Listener = (event: SyncEvent) => void;

class KnowledgeSyncManager {
  private _isRunning = false;
  private isStopping = false;
  private listeners: Set<Listener> = new Set();

  // State
  private lastInitEvent: SyncEvent | null = null;
  private lastProgressEvent: SyncEvent | null = null;

  get isRunning() {
    return this._isRunning;
  }

  subscribe(listener: Listener) {
    this.listeners.add(listener);

    // Send immediate state to the new subscriber
    if (this._isRunning) {
      if (this.lastInitEvent) listener(this.lastInitEvent);
      if (this.lastProgressEvent) listener(this.lastProgressEvent);
    } else {
      // Fetch latest stats if idle
      getGameKnowledgeStats().then(stats => {
        if (!this._isRunning) {
          listener({ type: 'idle', total: stats.total, pending: stats.unembedded });
        }
      }).catch(err => {
        console.error('Failed to get stats for idle state:', err);
      });
    }

    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: SyncEvent) {
    if (event.type === 'init') this.lastInitEvent = event;
    if (event.type === 'progress') this.lastProgressEvent = event;
    if (event.type === 'done' || event.type === 'error' || event.type === 'idle') {
      this.lastInitEvent = null;
      this.lastProgressEvent = null;
    }

    for (const listener of this.listeners) {
      listener(event);
    }
  }

  async start(batchSize: number = 50) {
    if (this._isRunning) return;
    this._isRunning = true;
    this.isStopping = false;

    try {
      let stats = await getGameKnowledgeStats();
      const target = stats.unembedded;
      let embeddedSession = 0;
      let failedSession = 0;
      const startTime = Date.now();

      this.emit({
        type: 'init',
        total: stats.total,
        pending: stats.unembedded,
        batchSize
      });

      if (stats.unembedded === 0) {
        this.emit({ type: 'done', processed: 0, failed: 0, duration: '0', message: 'All entries are embedded.' });
        this._isRunning = false;
        return;
      }

      while (stats.unembedded > 0 && !this.isStopping) {
        const batchStart = Date.now();
        const { processed, failed } = await processEmbeddingBatch(batchSize);
        const batchElapsed = (Date.now() - batchStart) / 1000;

        if (processed === 0 && failed === 0) {
          break; // No more items or total failure
        }

        embeddedSession += processed;
        failedSession += failed;

        const elapsed = (Date.now() - startTime) / 1000;
        const rate = embeddedSession / elapsed;
        const remaining = target - embeddedSession - failedSession;
        const eta = rate > 0 ? remaining / rate : 0;

        this.emit({
          type: 'progress',
          processed: embeddedSession,
          failed: failedSession,
          target,
          rate: rate.toFixed(1),
          etaSeconds: eta.toFixed(0),
          batchElapsed: batchElapsed.toFixed(2)
        });

        stats = await getGameKnowledgeStats();
      }

      if (this.isStopping) {
        this.emit({ type: 'error', message: 'Sync process was halted by operator.' });
      } else {
        this.emit({
          type: 'done',
          processed: embeddedSession,
          failed: failedSession,
          duration: ((Date.now() - startTime) / 1000).toFixed(1)
        });
      }

    } catch (error: unknown) {
      console.error('Knowledge Sync Error:', error);
      const err = error as Error;
      this.emit({ type: 'error', message: err.message || 'Unknown error occurred' });
    } finally {
      this._isRunning = false;
      this.isStopping = false;

      // Broadcast final idle state after a short delay so UI can reset
      setTimeout(() => {
        getGameKnowledgeStats().then(stats => {
          if (!this._isRunning) {
            this.emit({ type: 'idle', total: stats.total, pending: stats.unembedded });
          }
        }).catch(() => {});
      }, 2000);
    }
  }

  stop() {
    this.isStopping = true;
  }
}

// Global singleton to survive Next.js HMR
const globalForSync = global as unknown as { syncManager: KnowledgeSyncManager };
export const syncManager = globalForSync.syncManager || new KnowledgeSyncManager();
if (process.env.NODE_ENV !== 'production') globalForSync.syncManager = syncManager;
