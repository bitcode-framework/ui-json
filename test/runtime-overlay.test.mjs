import test from 'node:test';
import assert from 'node:assert/strict';
import { OverlayManager } from '../src/runtime/index.ts';

test('overlay: focus trap, restore bookkeeping and focus events follow the LIFO stack (M15)', () => {
  const events = [];
  const overlays = new OverlayManager({ onFocusChange: (event) => events.push(event) });

  overlays.open('modal', 'modal.title', { triggerId: 'open-modal', focusTargetId: 'modal-input' });
  assert.deepEqual(overlays.layers(), [
    {
      id: 'modal',
      depth: 0,
      topmost: true,
      accessibleNameKey: 'modal.title',
      focusTargetId: 'modal-input',
      previousFocusId: 'open-modal',
    },
  ]);
  assert.deepEqual(events, [
    { type: 'focus', layerId: 'modal', targetId: 'modal-input', previousFocusId: 'open-modal' },
  ]);
  assert.equal(overlays.trapFocus(), 'modal-input');
  assert.equal(overlays.focusTarget('modal'), 'modal-input');
  assert.equal(overlays.previousFocus(), 'open-modal');
  assert.equal(overlays.scrollLocked, true);

  overlays.open('confirm', 'confirm.title', { triggerId: 'modal-save', focusTargetId: 'confirm-ok' });
  assert.equal(overlays.topmost(), 'confirm');
  assert.deepEqual(overlays.layers().map((layer) => [layer.id, layer.depth, layer.topmost]), [
    ['modal', 0, false],
    ['confirm', 1, true],
  ]);
  assert.equal(overlays.trapFocus('modal'), null, 'non-topmost layers are not focusable');
  assert.equal(overlays.trapFocus(), 'confirm-ok');
  assert.deepEqual(overlays.focusSnapshot(), [
    { layerId: 'modal', focusTargetId: 'modal-input', previousFocusId: 'open-modal' },
    { layerId: 'confirm', focusTargetId: 'confirm-ok', previousFocusId: 'modal-save' },
  ]);

  assert.equal(overlays.requestFocus('outside'), false);
  assert.equal(events.length, 2);
  assert.equal(overlays.requestFocus('confirm-ok'), true);
  assert.deepEqual(events[2], {
    type: 'focus',
    layerId: 'confirm',
    targetId: 'confirm-ok',
    previousFocusId: 'modal-save',
  });
  assert.equal(overlays.requestFocusRestore('confirm'), 'modal-save');
  assert.deepEqual(events[3], {
    type: 'restore',
    layerId: 'confirm',
    targetId: 'modal-save',
    previousFocusId: 'confirm-ok',
  });

  assert.equal(overlays.requestDismiss(), 'confirm');
  overlays.close('confirm');
  assert.equal(overlays.topmost(), 'modal');
  assert.equal(overlays.scrollLocked, true);
  assert.deepEqual(events[4], {
    type: 'restore',
    layerId: 'confirm',
    targetId: 'modal-save',
    previousFocusId: 'confirm-ok',
  });

  overlays.close('modal');
  assert.equal(overlays.topmost(), null);
  assert.equal(overlays.scrollLocked, false);
  assert.deepEqual(events[5], {
    type: 'restore',
    layerId: 'modal',
    targetId: 'open-modal',
    previousFocusId: 'modal-input',
  });
  assert.equal(overlays.requestDismiss(), null);
  assert.equal(overlays.trapFocus(), null);
});

test('overlay: opener-less layers chain focus restore through the prior top layer', () => {
  const events = [];
  const overlays = new OverlayManager({ onFocusChange: (event) => events.push(event) });
  overlays.open('first');
  overlays.open('second');
  assert.equal(overlays.previousFocus('first'), null);
  assert.equal(overlays.previousFocus('second'), 'first');
  assert.equal(overlays.trapFocus(), 'second');
  overlays.close('second');
  assert.deepEqual(events.at(-1), {
    type: 'restore',
    layerId: 'second',
    targetId: 'first',
    previousFocusId: 'second',
  });
  assert.equal(overlays.trapFocus(), 'first');
  overlays.close('first');
  assert.deepEqual(events.at(-1), {
    type: 'restore',
    layerId: 'first',
    targetId: null,
    previousFocusId: 'first',
  });
});

test('overlay: duplicate open is ignored, reset clears the stack, disabled fails loud, SSR is inert', () => {
  const events = [];
  const overlays = new OverlayManager({ onFocusChange: (event) => events.push(event) });
  overlays.open('a');
  overlays.open('a');
  assert.equal(overlays.layers().length, 1);
  assert.equal(events.length, 1);
  assert.equal(overlays.scrollLocked, true);
  overlays.reset();
  assert.deepEqual(overlays.layers(), []);
  assert.equal(overlays.scrollLocked, false);
  assert.equal(overlays.requestFocus('a'), false);
  assert.equal(overlays.requestFocusRestore('a'), null);

  const disabled = new OverlayManager({ enabled: false });
  assert.throws(() => disabled.open('a'), (error) => error.code === 'PROFILE_OVERLAY_UNSUPPORTED');

  const ssrEvents = [];
  const ssr = new OverlayManager({ ssr: true, onFocusChange: (event) => ssrEvents.push(event) });
  ssr.open('a', 'a.title', { triggerId: 'trigger' });
  assert.deepEqual(ssr.layers(), []);
  assert.equal(ssr.trapFocus(), null);
  assert.equal(ssr.requestFocus('a'), false);
  assert.equal(ssr.requestFocusRestore('a'), null);
  assert.equal(ssr.requestDismiss(), null);
  assert.equal(ssr.scrollLocked, false);
  assert.deepEqual(ssrEvents, []);
});
