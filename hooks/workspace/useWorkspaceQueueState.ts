import { useCallback, useEffect, useRef, useState } from 'react';

type WorkspaceQueueStatusResponse = {
  success: boolean;
  data?: {
    activeIds: number[];
    totalActive: number;
    totalWaiting: number;
  };
};

export type QueueSnapshotState = {
  activeIds: number[];
  totalActive: number;
  totalWaiting: number;
};

function areNumberArraysEqual(left: number[], right: number[]): boolean {
  if (left.length !== right.length) {
    return false;
  }

  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) {
      return false;
    }
  }

  return true;
}

function areQueueSnapshotsEqual(left: QueueSnapshotState, right: QueueSnapshotState): boolean {
  return (
    left.totalActive === right.totalActive &&
    left.totalWaiting === right.totalWaiting &&
    areNumberArraysEqual(left.activeIds, right.activeIds)
  );
}

export function useWorkspaceQueueState() {
  const [processingIds, setProcessingIds] = useState<number[]>([]);
  const [queueSnapshot, setQueueSnapshot] = useState<QueueSnapshotState>({
    activeIds: [],
    totalActive: 0,
    totalWaiting: 0,
  });
  const [isPolling, setIsPolling] = useState(false);
  const intervalRef = useRef<number | null>(null);
  const queueSnapshotRef = useRef<QueueSnapshotState>({
    activeIds: [],
    totalActive: 0,
    totalWaiting: 0,
  });

  const stopPolling = useCallback(() => {
    if (intervalRef.current !== null) {
      window.clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    setIsPolling(false);
  }, []);

  const poll = useCallback(async () => {
    try {
      const response = await fetch('/api/workspace/queue-status', {
        cache: 'no-store',
      });
      const payload = (await response.json()) as WorkspaceQueueStatusResponse;
      if (!response.ok || !payload.success || !payload.data) {
        return;
      }

      const nextSnapshot: QueueSnapshotState = payload.data;
      const currentSnapshot = queueSnapshotRef.current;
      const isIdle =
        nextSnapshot.activeIds.length === 0 &&
        nextSnapshot.totalActive === 0 &&
        nextSnapshot.totalWaiting === 0;

      if (!areQueueSnapshotsEqual(currentSnapshot, nextSnapshot)) {
        queueSnapshotRef.current = nextSnapshot;
        setQueueSnapshot(nextSnapshot);
        setProcessingIds(nextSnapshot.activeIds);
      }

      if (isIdle) {
        stopPolling();
      }
    } catch {
      // Fail softly for queue polling.
    }
  }, [stopPolling]);

  const resumePolling = useCallback(() => {
    if (intervalRef.current === null) {
      intervalRef.current = window.setInterval(() => {
        void poll();
      }, 2500);
    }

    setIsPolling(true);
    void poll();
  }, [poll]);

  useEffect(
    () => () => {
      stopPolling();
    },
    [stopPolling]
  );

  return {
    processingIds,
    setProcessingIds,
    queueSnapshot,
    isPolling,
    resumePolling,
    stopPolling,
  };
}
