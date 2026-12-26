import { RuntimeError } from './errors.ts';

export type KeepAlivePolicy = 'LRU' | 'FIFO';

export interface KeepAliveRouteEntry {
  /** Route instance key (path/name). */
  key: string;
  /** Opaque instance state preserved across deactivate/activate. */
  state: unknown;
  /** Mount sequence (for FIFO/LRU ordering). */
  seq: number;
  /** Last activation sequence (for LRU). */
  lastUsed: number;
}

export interface KeepAliveOptions {
  maxEntries?: number;
  policy?: KeepAlivePolicy;
}

export type RouteLifecycleEvent =
  | { type: 'mount'; key: string }
  | { type: 'activate'; key: string }
  | { type: 'deactivate'; key: string }
  | { type: 'unmount'; key: string; reason: 'evicted' | 'tornDown' | 'navigated' };

/**
 * Reference keep-alive route instance cache (runtime §8, router §4):
 * `mount -> activate -> deactivate` for keep-alive routes (state/dataSources/pending/
 * validation preserved); `mount -> unmount` for non-keep-alive routes (in-flight work
 * cancelled and instance state torn down). Eviction follows `maxEntries` with LRU
 * (least-recently-activated) or FIFO (oldest mount) policy.
 */
export class KeepAliveCache {
  private readonly maxEntries: number;
  private readonly policy: KeepAlivePolicy;
  private readonly entries = new Map<string, KeepAliveRouteEntry>();
  private readonly activeKeys = new Set<string>();
  private seqCounter = 0;
  private readonly listeners: Array<(event: RouteLifecycleEvent) => void> = [];

  constructor(options: KeepAliveOptions = {}) {
    this.maxEntries = options.maxEntries ?? 0;
    this.policy = options.policy ?? 'LRU';
  }

  onEvent(listener: (event: RouteLifecycleEvent) => void): void {
    this.listeners.push(listener);
  }

  private emit(event: RouteLifecycleEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  get size(): number {
    return this.entries.size;
  }

  keys(): string[] {
    return [...this.entries.keys()];
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  isActive(key: string): boolean {
    return this.activeKeys.has(key);
  }

  /**
   * Mounts (or reuses a deactivated) route instance.
   * - keep-alive + existing entry: `activate` (state preserved)
   * - otherwise: `mount` then `activate`; non-keep-alive instances are never cached
   *   beyond the active slot (unmount on deactivate).
   */
  mount(key: string, keepAlive: boolean, initialState?: unknown): { state: unknown; reused: boolean } {
    const existing = this.entries.get(key);
    if (existing !== undefined) {
      existing.lastUsed = ++this.seqCounter;
      this.activeKeys.add(key);
      this.emit({ type: 'activate', key });
      return { state: existing.state, reused: true };
    }
    this.seqCounter += 1;
    const entry: KeepAliveRouteEntry = { key, state: initialState ?? null, seq: this.seqCounter, lastUsed: this.seqCounter };
    this.emit({ type: 'mount', key });
    this.activeKeys.add(key);
    if (keepAlive) {
      this.entries.set(key, entry);
      this.evictIfNeeded(key);
    }
    this.emit({ type: 'activate', key });
    return { state: entry.state, reused: false };
  }

  /**
   * Deactivates an active route instance.
   * - keep-alive: `deactivate` (state preserved in cache)
   * - non-keep-alive: `unmount` (state torn down)
   */
  deactivate(key: string, keepAlive: boolean): void {
    if (!this.activeKeys.has(key)) return;
    this.activeKeys.delete(key);
    if (keepAlive) {
      this.emit({ type: 'deactivate', key });
    } else {
      this.entries.delete(key);
      this.emit({ type: 'unmount', key, reason: 'navigated' });
    }
  }

  /** Updates the preserved state of a cached entry (no-op for non-cached keys). */
  setState(key: string, state: unknown): void {
    const entry = this.entries.get(key);
    if (entry !== undefined) entry.state = state;
  }

  getState(key: string): unknown {
    return this.entries.get(key)?.state;
  }

  /** Unmounts a single cached entry immediately. */
  unmount(key: string, reason: 'evicted' | 'tornDown' | 'navigated' = 'tornDown'): void {
    if (this.activeKeys.has(key)) this.activeKeys.delete(key);
    if (this.entries.delete(key)) this.emit({ type: 'unmount', key, reason });
  }

  /** Tears down all cached entries (document teardown). */
  teardownAll(): void {
    for (const key of [...this.entries.keys()]) this.unmount(key, 'tornDown');
    this.activeKeys.clear();
  }

  private evictIfNeeded(protectedKey: string): void {
    if (this.maxEntries <= 0) return;
    while (this.entries.size > this.maxEntries) {
      const candidates = [...this.entries.values()].filter((e) => e.key !== protectedKey && !this.activeKeys.has(e.key));
      if (candidates.length === 0) return;
      candidates.sort((a, b) =>
        this.policy === 'LRU' ? a.lastUsed - b.lastUsed : a.seq - b.seq,
      );
      const victim = candidates[0] as KeepAliveRouteEntry;
      this.entries.delete(victim.key);
      this.emit({ type: 'unmount', key: victim.key, reason: 'evicted' });
    }
  }
}

export function assertKeepAlivePolicy(policy: string): KeepAlivePolicy {
  if (policy === 'LRU' || policy === 'FIFO') return policy;
  throw new RuntimeError('UI_SCHEMA_INVALID', `Unknown keep-alive policy '${policy}'.`);
}
