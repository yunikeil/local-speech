import type { SpeechEvents } from './types.js';

type Handler<K extends keyof SpeechEvents> = (payload: SpeechEvents[K]) => void;

export class Events {
  private listeners = new Map<keyof SpeechEvents, Set<Handler<never>>>();

  on<K extends keyof SpeechEvents>(event: K, handler: Handler<K>): () => void {
    let set = this.listeners.get(event);
    if (!set) this.listeners.set(event, set = new Set());
    set.add(handler);
    return () => this.off(event, handler);
  }

  off<K extends keyof SpeechEvents>(event: K, handler: Handler<K>): void {
    this.listeners.get(event)?.delete(handler);
  }

  protected emit<K extends keyof SpeechEvents>(event: K, payload: SpeechEvents[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const handler of [...set]) {
      try { (handler as Handler<K>)(payload); }
      catch (error) { globalThis.reportError?.(error); }
    }
  }

  protected clear(): void { this.listeners.clear(); }
}
