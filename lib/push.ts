'use client';
// The notifications switch, for this device only.
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';

interface PushState {
  key: string;
  on: boolean;
}

export type PushResult = 'on' | 'off' | 'blocked' | 'failed';

export function pushSupported(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

/** Safe to call every time the app opens: the browser only updates it when the file changes. */
export function registerPushWorker(): void {
  if (pushSupported()) navigator.serviceWorker.register('/push-sw.js').catch(() => {});
}

function keyBytes(text: string): Uint8Array<ArrayBuffer> {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, '='));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function subscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  return (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()) ?? null;
}

const readState = async () => api.post<PushState>('/api/push/state', { endpoint: (await subscription())?.endpoint });

/** Signing out: this device must not keep getting the account's notifications. */
export async function forgetPush(): Promise<void> {
  const sub = await subscription();
  if (sub) await api.post('/api/push/off', { endpoint: sub.endpoint });
}

export function usePush(active: boolean) {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(() => readState().then(setState, () => setState(null)), []);
  useEffect(() => {
    if (active) void refresh();
  }, [active, refresh]);

  const set = async (on: boolean): Promise<PushResult> => {
    if (!state) return 'failed';
    setBusy(true);
    try {
      // First of all: iOS only asks for permission straight after a tap.
      if (on && (await Notification.requestPermission()) !== 'granted') return 'blocked';
      let next: PushState;
      if (on) {
        const { pushManager } = await navigator.serviceWorker.ready;
        await (await pushManager.getSubscription())?.unsubscribe(); // a fresh address: an old one may be dead
        const sub = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(state.key) });
        next = await api.post<PushState>('/api/push/on', { sub: sub.toJSON() });
      } else {
        next = await api.post<PushState>('/api/push/off', { endpoint: (await subscription())?.endpoint });
      }
      setState(next);
      return next.on ? 'on' : 'off';
    } catch {
      await refresh();
      return 'failed';
    } finally {
      setBusy(false);
    }
  };

  return { ready: state !== null && !busy, on: state?.on ?? false, set };
}
