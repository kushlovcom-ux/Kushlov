import { SocketEvents } from '@kushlov/types';
import { api } from './api';

type EventBatch = { cursor: number; events: { _id: string; event: string; payload: unknown }[] };
// Keep the UI's existing event names, with a single authenticated request in flight per tab.
export class EventFeed {
  private listeners = new Map<string, Set<(payload: never) => void>>();
  private seen = new Map<string, number>();
  private cursor?: number;
  private liveId?: string;
  private focus?: string | null;
  private focusSent = 0;
  private tab = crypto.randomUUID().replaceAll('-', '').slice(0, 24);
  private timer?: number;
  private abort = new AbortController();
  private connected = false;
  private failures = 0;
  on<T>(name: string, handler: (payload: T) => void) {
    const set = this.listeners.get(name) ?? new Set<(payload: never) => void>();
    set.add(handler);
    this.listeners.set(name, set);
  }
  off<T>(name: string, handler: (payload: T) => void) {
    this.listeners.get(name)?.delete(handler);
  }
  private dispatch(name: string, payload?: unknown) {
    for (const handler of this.listeners.get(name) ?? []) {
      try {
        handler(payload as never);
      } catch {
        console.error('Failed to process event', name);
      }
    }
  }
  emit(name: string, body?: { liveId?: string; conversationId?: string }) {
    if (name === SocketEvents.LiveJoin) this.liveId = body?.liveId;
    if (name === SocketEvents.LiveLeave) this.liveId = undefined;
    if (name === SocketEvents.ChatFocus || name === SocketEvents.ChatBlur) {
      this.focus = body?.conversationId ?? null;
      this.focusSent = 0;
    }
  }
  start() {
    void this.poll();
  }
  disconnect() {
    window.clearTimeout(this.timer);
    this.abort.abort();
    this.listeners.clear();
  }
  private async poll() {
    const { signal } = this.abort;
    const focus = this.focus;
    const syncFocus = focus !== undefined && Date.now() - this.focusSent > 12000;
    try {
      const response = await api.post<{ data: EventBatch }>(
        '/events/poll',
        {
          since: this.cursor,
          liveId: this.liveId,
          ...(syncFocus ? { focus, tab: this.tab } : {}),
        },
        { signal, timeout: 10000 },
      );
      if (signal.aborted) return;
      const { cursor, events } = response.data.data;
      if (syncFocus && focus === this.focus) {
        this.focusSent = Date.now();
        if (focus === null) this.focus = undefined;
      }
      this.cursor = cursor;
      this.failures = 0;
      if (!this.connected) {
        this.connected = true;
        this.dispatch('connect');
      }
      for (const [id, stamp] of this.seen) if (cursor - stamp > 95000) this.seen.delete(id);
      for (const item of events) {
        if (this.seen.has(item._id)) continue;
        this.seen.set(item._id, cursor);
        this.dispatch(item.event, item.payload);
      }
    } catch {
      if (signal.aborted) return;
      this.failures++;
      if (this.connected) {
        this.connected = false;
        this.dispatch('disconnect');
      }
    }
    if (!signal.aborted)
      this.timer = window.setTimeout(
        () => void this.poll(),
        this.failures ? Math.min(30000, 2000 * 2 ** this.failures) : this.liveId ? 1500 : 3000,
      );
  }
}
