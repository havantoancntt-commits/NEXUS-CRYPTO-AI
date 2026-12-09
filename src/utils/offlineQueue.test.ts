import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearOfflineQueue,
  enqueueOfflineMutation,
  readOfflineQueue,
  replayOfflineQueue,
} from './offlineQueue';

test('offlineQueue queues safe settings/alert actions, deduplicates by key, and refuses unsafe trading actions', async () => {
  clearOfflineQueue();

  // Unsafe trading / live execution / signal locks must be refused offline
  const blockedLive = enqueueOfflineMutation({
    kind: 'LIVE_EXECUTION',
    endpoint: '/api/execution/preview',
    method: 'POST',
    body: { symbol: 'BTCUSDT' },
  });
  assert.equal(blockedLive.queued, false);
  assert.equal(blockedLive.reason, 'REFUSED_UNSAFE_OFFLINE');

  const blockedLock = enqueueOfflineMutation({
    kind: 'SIGNAL_LOCK',
    endpoint: '/api/signals/lock',
    method: 'POST',
    body: { symbol: 'BTCUSDT', timeframe: '1h' },
  });
  assert.equal(blockedLock.queued, false);
  assert.equal(blockedLock.reason, 'REFUSED_UNSAFE_OFFLINE');

  // Safe mutations queue properly and deduplicate matching dedupeKey
  enqueueOfflineMutation({
    kind: 'RISK_SETTINGS_SAVE',
    endpoint: '/api/risk/settings',
    method: 'POST',
    body: { maxDailyLossPct: 4 },
    dedupeKey: 'RISK_SETTINGS_SAVE',
    nowMs: 1000,
  });
  enqueueOfflineMutation({
    kind: 'RISK_SETTINGS_SAVE',
    endpoint: '/api/risk/settings',
    method: 'POST',
    body: { maxDailyLossPct: 2.5 },
    dedupeKey: 'RISK_SETTINGS_SAVE',
    nowMs: 2000,
  });
  enqueueOfflineMutation({
    kind: 'ALERT_ACK',
    endpoint: '/api/alerts/ack',
    method: 'POST',
    body: { id: 'ALT-1' },
    dedupeKey: 'ALERT_ACK:ALT-1',
    nowMs: 3000,
  });

  const pending = readOfflineQueue();
  assert.equal(pending.length, 2);
  assert.equal((pending[0].body as { maxDailyLossPct: number }).maxDailyLossPct, 2.5);

  // Replay handles partial failure by retaining only the failed item
  const replayedEndpoints: string[] = [];
  const res = await replayOfflineQueue(async (item) => {
    replayedEndpoints.push(item.endpoint);
    if (item.kind === 'ALERT_ACK') {
      throw new Error('Transient 502');
    }
  });
  assert.equal(res.processed, 2);
  assert.equal(res.succeeded, 1);
  assert.equal(res.failed, 1);
  assert.equal(res.remaining, 1);

  const afterPartial = readOfflineQueue();
  assert.equal(afterPartial.length, 1);
  assert.equal(afterPartial[0].kind, 'ALERT_ACK');
  assert.equal(afterPartial[0].attempts, 1);

  clearOfflineQueue();
});
