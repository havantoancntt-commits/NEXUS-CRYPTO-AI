/**
 * Coordinates Web Locks API (`navigator.locks`) leader election across open PWA / browser tabs
 * so only one active tab holds duplicate exchange WebSockets while follower tabs receive ticks
 * via BroadcastChannel and automatically take over if the leader tab closes.
 */

export interface TabLeaderSubscription {
  release: () => void;
}

export function subscribeStreamLeadership(
  lockName: string,
  onLeadershipChange: (isLeader: boolean) => void
): TabLeaderSubscription {
  if (
    typeof navigator === 'undefined' ||
    !('locks' in navigator) ||
    typeof navigator.locks?.request !== 'function'
  ) {
    // Environments without Web Locks operate independently
    onLeadershipChange(true);
    return {
      release: () => {
        onLeadershipChange(false);
      },
    };
  }

  let released = false;
  let releaseLockResolve: (() => void) | null = null;
  const abortController = typeof AbortController !== 'undefined' ? new AbortController() : null;

  // Start assuming follower until lock is acquired (usually < 1ms when sole tab)
  onLeadershipChange(false);

  const lockOptions: LockOptions = abortController
    ? { mode: 'exclusive', signal: abortController.signal }
    : { mode: 'exclusive' };

  navigator.locks
    .request(lockName, lockOptions, async () => {
      if (released) return;
      onLeadershipChange(true);
      await new Promise<void>((resolve) => {
        releaseLockResolve = resolve;
      });
    })
    .catch(() => {
      // AbortError on unmount or unsupported browser option: cleanly ensure released
      if (!released) {
        onLeadershipChange(true);
      }
    });

  return {
    release: () => {
      if (released) return;
      released = true;
      onLeadershipChange(false);
      if (releaseLockResolve) {
        releaseLockResolve();
        releaseLockResolve = null;
      } else if (abortController) {
        try {
          abortController.abort();
        } catch {
          // Ignore AbortError
        }
      }
    },
  };
}
