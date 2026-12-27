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
  /** Element id that receives focus when this layer becomes topmost. */
  focusTargetId?: string;
  /** Element id to restore focus to when this layer closes. */
  previousFocusId?: string | null;
}

export interface OverlayFocusOptions {
  /** Element that triggered the open; focus is restored here on close. */
  triggerId?: string | null;
  /** Element inside the overlay that receives focus on open (defaults to the layer id). */
  focusTargetId?: string;
}

export interface OverlayFocusEvent {
  type: 'focus' | 'restore';
  layerId: string;
  /** Element that receives focus (open: focus target; close: restore target). */
  targetId: string | null;
  /** Element that had focus before this transition. */
  previousFocusId: string | null;
}

export interface OverlayFocusBookkeeping {
  layerId: string;
  focusTargetId: string;
  previousFocusId: string | null;
}

export interface OverlayManagerOptions {
  /** When false, overlay components are rejected fail-loud (`PROFILE_OVERLAY_UNSUPPORTED`). */
  enabled?: boolean;
  /** SSR: overlays are inert (no stack, no focus events). */
  ssr?: boolean;
  /** Host sink for real focus changes (DOM/GlobalKey). */
  onFocusChange?: (event: OverlayFocusEvent) => void;
}

/**
 * Reference host overlay manager (spec §7.1): LIFO stack in mount order, scroll lock
 * reference-counted per open overlay, topmost-only dismiss and focus trap, SSR-inert
 * (no stack, no focus events).
 *
 * Focus trap/restore contract (no DOM): each layer records the element to focus inside
 * it (`focusTargetId`) and the opener element to restore on close (`previousFocusId`).
 * The host receives `focus`/`restore` events through `onFocusChange` and performs the
 * real DOM/GlobalKey focus call. Backdrop hit-testing and ARIA presentation remain host
 * responsibilities.
 */
export class OverlayManager {
  private readonly enabled: boolean;
  private readonly stack: string[] = [];
  private readonly nameKeys = new Map<string, string>();
  private readonly focusByLayer = new Map<string, OverlayFocusBookkeeping>();
  private scrollLockCount = 0;
  private readonly ssr: boolean;
  private readonly onFocusChange: ((event: OverlayFocusEvent) => void) | undefined;

  constructor(options: OverlayManagerOptions = {}) {
    this.enabled = options.enabled ?? true;
    this.ssr = options.ssr ?? false;
    this.onFocusChange = options.onFocusChange;
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  get isSsr(): boolean {
    return this.ssr;
  }

  /** Opens (pushes) an overlay layer. SSR: no-op (inert, no stack). */
  open(id: string, accessibleNameKey?: string, focusOptions?: OverlayFocusOptions): void {
    if (this.ssr) return;
    if (!this.enabled) {
      throw new RuntimeError('PROFILE_OVERLAY_UNSUPPORTED', 'The current profile does not support overlays.');
    }
    if (this.stack.includes(id)) return;
    const priorTop = this.topmost();
    const previousFocusId = focusOptions?.triggerId !== undefined
      ? focusOptions.triggerId
      : priorTop !== null
        ? (this.focusByLayer.get(priorTop)?.focusTargetId ?? priorTop)
        : null;
    const focusTargetId = focusOptions?.focusTargetId ?? id;
    this.stack.push(id);
    if (accessibleNameKey !== undefined) this.nameKeys.set(id, accessibleNameKey);
    this.focusByLayer.set(id, { layerId: id, focusTargetId, previousFocusId });
    this.scrollLockCount += 1;
    this.emitFocus({ type: 'focus', layerId: id, targetId: focusTargetId, previousFocusId });
  }

  /** Closes (removes) one layer; restores focus to its opener. SSR: no-op. */
  close(id: string): void {
    if (this.ssr) return;
    const index = this.stack.indexOf(id);
    if (index < 0) return;
    this.stack.splice(index, 1);
    this.nameKeys.delete(id);
    this.scrollLockCount = Math.max(0, this.scrollLockCount - 1);
    const bookkeeping = this.focusByLayer.get(id);
    this.focusByLayer.delete(id);
    if (bookkeeping !== undefined) {
      const nextTop = this.topmost();
      const restoreTarget = bookkeeping.previousFocusId
        ?? (nextTop !== null ? (this.focusByLayer.get(nextTop)?.focusTargetId ?? nextTop) : null);
      this.emitFocus({
        type: 'restore',
        layerId: id,
        targetId: restoreTarget,
        previousFocusId: bookkeeping.focusTargetId,
      });
    }
  }

  /** Whether body/background scrolling is locked (reference-counted). */
  get scrollLocked(): boolean {
    return this.scrollLockCount > 0;
  }

  /** Current stack, bottom -> top. */
  layers(): OverlayLayer[] {
    return this.stack.map((id, depth) => {
      const bookkeeping = this.focusByLayer.get(id);
      return {
        id,
        depth,
        topmost: depth === this.stack.length - 1,
        ...(this.nameKeys.has(id) ? { accessibleNameKey: this.nameKeys.get(id) } : {}),
        ...(bookkeeping !== undefined
          ? { focusTargetId: bookkeeping.focusTargetId, previousFocusId: bookkeeping.previousFocusId }
          : {}),
      };
    });
  }

  topmost(): string | null {
    return this.stack.length === 0 ? null : (this.stack[this.stack.length - 1] as string);
  }

  isOpen(id: string): boolean {
    return this.stack.includes(id);
  }

  /**
   * Focus trap (spec §7.1): only the topmost overlay is focusable: its focus target is
   * returned. Non-top layers and SSR return null.
   */
  trapFocus(layerId?: string): string | null {
    if (this.ssr) return null;
    const top = this.topmost();
    if (top === null) return null;
    if (layerId !== undefined && layerId !== top) return null;
    return this.focusByLayer.get(top)?.focusTargetId ?? top;
  }

  /** Alias for the topmost focus target (returns null when no overlay is open). */
  focusTarget(layerId?: string): string | null {
    return this.trapFocus(layerId);
  }

  /** Element id that will receive focus when the layer closes (topmost by default). */
  previousFocus(layerId?: string): string | null {
    const id = layerId ?? this.topmost();
    if (id === null) return null;
    return this.focusByLayer.get(id)?.previousFocusId ?? null;
  }

  /**
   * Requests focus inside the topmost overlay. A target outside the topmost layer is
   * trapped (returns false) without emitting an event. SSR / no open overlay -> false.
   */
  requestFocus(targetId: string): boolean {
    if (this.ssr) return false;
    const top = this.topmost();
    if (top === null) return false;
    const bookkeeping = this.focusByLayer.get(top);
    if (bookkeeping === undefined) return false;
    const allowed = targetId === bookkeeping.focusTargetId || targetId === top;
    if (!allowed) return false;
    this.emitFocus({ type: 'focus', layerId: top, targetId, previousFocusId: bookkeeping.previousFocusId });
    return true;
  }

  /** Host-driven focus restore for a layer (normally happens automatically on close). */
  requestFocusRestore(layerId?: string): string | null {
    if (this.ssr) return null;
    const id = layerId ?? this.topmost();
    if (id === null) return null;
    const bookkeeping = this.focusByLayer.get(id);
    if (bookkeeping === undefined) return null;
    const target = bookkeeping.previousFocusId;
    if (target === null) return null;
    this.emitFocus({ type: 'restore', layerId: id, targetId: target, previousFocusId: bookkeeping.focusTargetId });
    return target;
  }

  /** Snapshot of per-layer focus bookkeeping, bottom -> top. */
  focusSnapshot(): OverlayFocusBookkeeping[] {
    return this.stack
      .map((id) => this.focusByLayer.get(id))
      .filter((entry): entry is OverlayFocusBookkeeping => entry !== undefined)
      .map((entry) => ({ ...entry }));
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
    this.focusByLayer.clear();
    this.scrollLockCount = 0;
  }

  private emitFocus(event: OverlayFocusEvent): void {
    this.onFocusChange?.(event);
  }
}
