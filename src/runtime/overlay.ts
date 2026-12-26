import { RuntimeError } from './errors.ts';

export interface OverlayLayer {
  /** Logical node id of the overlay component. */
  id: string;
  /** Deterministic stack position (mount order, 0-based). */
  depth: number;
  /** Whether this layer is the topmost (interactive) overlay. */
  topmost: boolean;
  /** Accessible name source (`labelKey`/`titleKey`), when declared. */
  accessibleNameKey?: string;
}

export interface OverlayManagerOptions {
  /** When false, overlay components are rejected fail-loud (`PROFILE_OVERLAY_UNSUPPORTED`). */
  enabled?: boolean;
}

/**
 * Reference host overlay manager (spec §7.1): LIFO stack in mount order, scroll lock
 * reference-counted per open overlay, topmost-only dismiss, SSR-inert (no stack).
 *
 * Platform adapters own focus trapping, backdrop hit-testing and ARIA presentation; this
 * reference manager owns the deterministic stack/scroll-lock bookkeeping and returns the
 * dismiss target so the host can map Escape/backdrop input to the controlled `open` binding.
 */
export class OverlayManager {
  private readonly enabled: boolean;
  private readonly stack: string[] = [];
  private readonly nameKeys = new Map<string, string>();
  private scrollLockCount = 0;
  private readonly ssr: boolean;

  constructor(options: OverlayManagerOptions & { ssr?: boolean } = {}) {
    this.enabled = options.enabled ?? true;
    this.ssr = options.ssr ?? false;
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  get isSsr(): boolean {
    return this.ssr;
  }

  /** Opens (pushes) an overlay layer. SSR: no-op (inert, no stack). */
  open(id: string, accessibleNameKey?: string): void {
    if (this.ssr) return;
    if (!this.enabled) {
      throw new RuntimeError('PROFILE_OVERLAY_UNSUPPORTED', 'The current profile does not support overlays.');
    }
    if (this.stack.includes(id)) return;
    this.stack.push(id);
    if (accessibleNameKey !== undefined) this.nameKeys.set(id, accessibleNameKey);
    this.scrollLockCount += 1;
  }

  /** Closes (removes) one layer; restores the prior top layer. SSR: no-op. */
  close(id: string): void {
    if (this.ssr) return;
    const index = this.stack.indexOf(id);
    if (index < 0) return;
    this.stack.splice(index, 1);
    this.nameKeys.delete(id);
    this.scrollLockCount = Math.max(0, this.scrollLockCount - 1);
  }

  /** Whether body/background scrolling is locked (reference-counted). */
  get scrollLocked(): boolean {
    return this.scrollLockCount > 0;
  }

  /** Current stack, bottom -> top. */
  layers(): OverlayLayer[] {
    return this.stack.map((id, depth) => ({
      id,
      depth,
      topmost: depth === this.stack.length - 1,
      ...(this.nameKeys.has(id) ? { accessibleNameKey: this.nameKeys.get(id) } : {}),
    }));
  }

  topmost(): string | null {
    return this.stack.length === 0 ? null : (this.stack[this.stack.length - 1] as string);
  }

  isOpen(id: string): boolean {
    return this.stack.includes(id);
  }

  /**
   * Dismiss input (Escape key / backdrop click) targets only the topmost overlay.
   * Returns the dismiss target id, or null when no overlay is open. The host maps the
   * result to the component's controlled `open` binding / close event; the document
   * decides whether to actually close (controlled semantics).
   */
  requestDismiss(): string | null {
    if (this.ssr) return null;
    return this.topmost();
  }

  /** Snapshot for tests/hydration parity. */
  snapshot(): { stack: string[]; scrollLockCount: number } {
    return { stack: [...this.stack], scrollLockCount: this.scrollLockCount };
  }

  /** Resets the stack (route teardown without keep-alive). */
  reset(): void {
    this.stack.length = 0;
    this.nameKeys.clear();
    this.scrollLockCount = 0;
  }
}
