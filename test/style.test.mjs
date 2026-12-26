import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STYLE_STATES,
  STYLE_BREAKPOINTS,
  STYLE_BREAKPOINT_NAMES,
  STYLE_RESERVED_KEYS,
  STYLE_ANIMATIONS,
  STYLE_INFINITE_ANIMATIONS,
  STYLE_EASINGS,
  STYLE_REDUCED_MOTION_MODES,
  STYLE_ANIMATION_DIRECTIONS,
  STYLE_BREAK_PROPERTIES,
  STYLE_TOKEN_NAMESPACES,
  STYLE_PROPERTY_NAMES,
  STYLE_UTILITY_SCALES,
  STYLE_COLOR_NAMES,
  TOKEN_REF_RE,
  PERCENT_VALUE_RE,
  SHORTHAND_EXPANSIONS,
  isStylePropertyName,
  isReservedStyleKey,
  tokenNamespaceForProperty,
  styleGate,
  styleGateFromManifest,
  profileSupportsFeature,
  featureSupported,
  statesSupported,
  breakpointsSupported,
  breakPropertiesSupported,
  flexLayoutSupported,
  visibilitySupported,
  overflowSupported,
  reactiveSupported,
  parseClassName,
  classNameToStyle,
  validateStyleNode,
  validateContainer,
  validateTransition,
  validateAnimation,
  resolveStyle,
  styleCapabilityChecks,
  baselineProfiles,
} from '../src/index.ts';

const codes = (diagnostics) => diagnostics.map((diagnostic) => diagnostic.code);

test('style catalog exposes the normative v1 property, state, breakpoint, token and animation sets', () => {
  assert.deepEqual(STYLE_STATES, [
    'hover',
    'focus',
    'focusVisible',
    'active',
    'disabled',
    'selected',
    'invalid',
  ]);
  assert.deepEqual(STYLE_BREAKPOINTS, [
    ['sm', 640],
    ['md', 768],
    ['lg', 1024],
    ['xl', 1280],
  ]);
  assert.deepEqual(STYLE_BREAKPOINT_NAMES, ['sm', 'md', 'lg', 'xl']);
  assert.deepEqual(STYLE_RESERVED_KEYS, [
    'states',
    'breakpoints',
    'containerBreakpoints',
    'container',
    'transition',
    'animation',
  ]);
  assert.deepEqual(STYLE_ANIMATIONS, [
    'fadeIn',
    'fadeOut',
    'slideInUp',
    'slideInDown',
    'slideInLeft',
    'slideInRight',
    'scaleIn',
    'pulse',
    'spin',
  ]);
  assert.deepEqual([...STYLE_INFINITE_ANIMATIONS], ['pulse', 'spin']);
  assert.deepEqual(STYLE_EASINGS, ['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out']);
  assert.deepEqual(STYLE_REDUCED_MOTION_MODES, ['disable', 'ignore']);
  assert.deepEqual(STYLE_ANIMATION_DIRECTIONS, ['normal', 'reverse', 'alternate', 'alternate-reverse']);
  assert.deepEqual(STYLE_BREAK_PROPERTIES, ['breakBefore', 'breakAfter', 'breakInside']);
  assert.deepEqual(STYLE_TOKEN_NAMESPACES, ['color', 'space', 'radius', 'font']);
  assert.equal(STYLE_PROPERTY_NAMES.length, 49);
  assert.ok(STYLE_PROPERTY_NAMES.includes('backgroundColor'));
  assert.ok(STYLE_PROPERTY_NAMES.includes('breakInside'));
  assert.deepEqual(STYLE_UTILITY_SCALES, ['0', '1', '2', '3', '4', '5', '6', '8', '10', '12']);
  assert.deepEqual(STYLE_COLOR_NAMES, [
    'background',
    'foreground',
    'primary',
    'card',
    'destructive',
    'accent',
    'border',
  ]);
  assert.ok(TOKEN_REF_RE.test('color.primary'));
  assert.ok(TOKEN_REF_RE.test('space.4'));
  assert.ok(!TOKEN_REF_RE.test('size.4'));
  assert.ok(PERCENT_VALUE_RE.test('100%'));
  assert.ok(PERCENT_VALUE_RE.test('50.5%'));
  assert.ok(!PERCENT_VALUE_RE.test('150%'));
  assert.deepEqual(SHORTHAND_EXPANSIONS.paddingX, ['paddingLeft', 'paddingRight']);
  assert.equal(isStylePropertyName('padding'), true);
  assert.equal(isStylePropertyName('nope'), false);
  assert.equal(isReservedStyleKey('states'), true);
  assert.equal(isReservedStyleKey('padding'), false);
  assert.equal(tokenNamespaceForProperty('backgroundColor'), 'color');
  assert.equal(tokenNamespaceForProperty('padding'), 'space');
});

test('style gates express the profile capability matrix and manifest declarations', () => {
  const web = styleGate('web');
  const email = styleGate('email');
  const print = styleGate('print');
  const flutter = styleGate('flutter');
  const reactNative = styleGate('react-native');
  assert.deepEqual(web, { profile: 'web', manifestProvided: false, declared: null });
  assert.deepEqual(email, { profile: 'email', manifestProvided: false, declared: null });

  for (const feature of ['states', 'breakpoints', 'containerQueries', 'transitions', 'animations', 'reactive']) {
    assert.equal(profileSupportsFeature('web', feature), true, feature);
    assert.equal(profileSupportsFeature('email', feature), false, feature);
  }
  assert.equal(featureSupported(web, 'states', 'hover'), true);
  assert.equal(featureSupported(email, 'states', 'hover'), false);
  assert.equal(statesSupported(web), true);
  assert.equal(statesSupported(email), false);
  assert.equal(breakpointsSupported(web), true);
  assert.equal(breakpointsSupported(email), false);
  assert.equal(breakPropertiesSupported(web), true);
  assert.equal(breakPropertiesSupported(print), true);
  assert.equal(breakPropertiesSupported(flutter), false);
  assert.equal(breakPropertiesSupported(reactNative), false);
  assert.equal(breakPropertiesSupported(email), false);
  assert.equal(flexLayoutSupported('web', 'gap'), true);
  assert.equal(flexLayoutSupported('email', 'gap'), false);
  assert.equal(flexLayoutSupported('email', 'display'), true);
  assert.equal(visibilitySupported('web'), true);
  assert.equal(visibilitySupported('react-native'), false);
  assert.equal(visibilitySupported('email'), false);
  assert.equal(overflowSupported('web'), true);
  assert.equal(overflowSupported('email'), false);
  assert.equal(reactiveSupported(web), true);
  assert.equal(reactiveSupported(email), false);

  const manifestGate = styleGateFromManifest({
    profile: 'web',
    capabilities: { styles: { reactive: false, states: ['hover'], printBreaks: false } },
  });
  assert.deepEqual(manifestGate, {
    profile: 'web',
    manifestProvided: true,
    declared: { reactive: false, states: ['hover'], printBreaks: false },
  });
  assert.deepEqual(styleGateFromManifest({ profile: 'web' }), {
    profile: 'web',
    manifestProvided: false,
    declared: null,
  });
  assert.deepEqual(styleGateFromManifest(null), {
    profile: null,
    manifestProvided: false,
    declared: null,
  });
  assert.equal(styleGate('web', { profile: 'web', capabilities: { styles: { reactive: false } } }).manifestProvided, true);

  // Checklist B F5: container queries are false-by-default on flutter/react-native
  // (baseline + spec/profiles-v1.md §7); a host manifest may explicitly opt in.
  assert.equal(profileSupportsFeature('flutter', 'containerQueries'), false);
  assert.equal(profileSupportsFeature('react-native', 'containerQueries'), false);
  assert.equal(profileSupportsFeature('web', 'containerQueries'), true);
  assert.equal(featureSupported(styleGate('flutter'), 'containerQueries'), false);
  assert.equal(featureSupported(styleGate('react-native'), 'containerQueries'), false);
  const flutterOptIn = styleGate('flutter', {
    profile: 'flutter',
    capabilities: {
      styles: {
        reactive: true,
        states: ['hover', 'focus', 'focusVisible', 'active', 'disabled', 'selected', 'invalid'],
        breakpoints: ['sm', 'md', 'lg', 'xl'],
        containerQueries: true,
        transitions: true,
        animations: true,
        printBreaks: false,
      },
    },
  });
  assert.equal(featureSupported(flutterOptIn, 'containerQueries'), true);
  const flutterPlain = parseClassName('cq-md:p-4', 'root.className', styleGate('flutter'));
  assert.deepEqual(codes(flutterPlain.diagnostics), ['PROFILE_STYLE_UNSUPPORTED']);
  const flutterHost = parseClassName('cq-md:p-4', 'root.className', flutterOptIn);
  assert.deepEqual(flutterHost.diagnostics, []);
  assert.deepEqual(flutterHost.layers.containerBreakpoints, { md: { padding: { $token: 'space.4' } } });
  // Email/print never opt in: the normative matrix veto still applies.
  const emailOptIn = styleGate('email', {
    profile: 'email',
    capabilities: { styles: { containerQueries: true } },
  });
  assert.equal(featureSupported(emailOptIn, 'containerQueries'), false);
});

test('parseClassName splits base, state, breakpoint and container layers with token values', () => {
  const parsed = parseClassName('p-4 bg-primary hover:opacity-50 md:flex cq-sm:p-2', 'root.className', styleGate('web'));
  assert.deepEqual(parsed.diagnostics, []);
  assert.deepEqual(parsed.layers, {
    base: {
      padding: { $token: 'space.4' },
      backgroundColor: { $token: 'color.primary' },
    },
    states: { hover: { opacity: 0.5 } },
    breakpoints: { md: { display: 'flex' } },
    containerBreakpoints: { sm: { padding: { $token: 'space.2' } } },
  });

  const breakParsed = parseClassName('break-before-page', 'root.className', styleGate('web'));
  assert.deepEqual(breakParsed.layers.base, { breakBefore: 'page' });
  assert.deepEqual(breakParsed.diagnostics, []);

  const stateNames = parseClassName(
    'hover:opacity-50 focus:opacity-25 focus-visible:opacity-50 active:opacity-25 disabled:opacity-25 selected:opacity-50 invalid:opacity-50',
    'root.className',
    styleGate('web'),
  );
  assert.deepEqual(Object.keys(stateNames.layers.states), ['hover', 'focus', 'focusVisible', 'active', 'disabled', 'selected', 'invalid']);
});

test('parseClassName reports unknown, combined, duplicate-conflict, whitespace and profile errors', () => {
  const unknown = parseClassName('nope p-4', 'root.className', styleGate('web'));
  assert.deepEqual(codes(unknown.diagnostics), ['STYLE_CLASS_UNKNOWN']);
  assert.equal(unknown.diagnostics[0].path, 'root.className');
  assert.deepEqual(unknown.layers.base, { padding: { $token: 'space.4' } });

  const combined = parseClassName('hover:md:p-4', 'root.className', styleGate('web'));
  assert.deepEqual(codes(combined.diagnostics), ['STYLE_CLASS_UNKNOWN']);

  const conflict = parseClassName('p-2 p-4', 'root.className', styleGate('web'));
  assert.deepEqual(codes(conflict.diagnostics), ['STYLE_VALUE_INVALID']);
  assert.equal(conflict.diagnostics[0].path, 'root.className.p-4');
  assert.deepEqual(conflict.layers.base, { padding: { $token: 'space.2' } });

  const duplicateSame = parseClassName('p-2 p-2', 'root.className', styleGate('web'));
  assert.deepEqual(duplicateSame.diagnostics, []);

  const scaleUnknown = parseClassName('p-999', 'root.className', styleGate('web'));
  assert.deepEqual(codes(scaleUnknown.diagnostics), ['STYLE_CLASS_UNKNOWN']);

  const empty = parseClassName('', 'root.className', styleGate('web'));
  assert.deepEqual(codes(empty.diagnostics), ['STYLE_CLASS_UNKNOWN']);
  const nonString = parseClassName(123, 'root.className', styleGate('web'));
  assert.deepEqual(codes(nonString.diagnostics), ['STYLE_CLASS_UNKNOWN']);
  const newline = parseClassName('p-4\nbg-primary', 'root.className', styleGate('web'));
  assert.deepEqual(codes(newline.diagnostics), ['STYLE_CLASS_UNKNOWN']);

  const emailState = parseClassName('hover:opacity-50 p-4', 'root.className', styleGate('email'));
  assert.deepEqual(codes(emailState.diagnostics), ['PROFILE_STYLE_UNSUPPORTED']);
  assert.equal(emailState.diagnostics[0].path, 'root.className.hover:opacity-50');

  const emailBreakpoint = parseClassName('md:flex p-4', 'root.className', styleGate('email'));
  assert.deepEqual(codes(emailBreakpoint.diagnostics), ['PROFILE_STYLE_UNSUPPORTED']);
  assert.equal(emailBreakpoint.diagnostics[0].path, 'root.className.md:flex');
});

test('classNameToStyle converts parsed layers and returns null for empty or non-string input', () => {
  assert.deepEqual(classNameToStyle('p-4 hover:opacity-50 md:flex cq-sm:p-2', 'root.className', styleGate('web')), {
    padding: { $token: 'space.4' },
    states: { hover: { opacity: 0.5 } },
    breakpoints: { md: { display: 'flex' } },
    containerBreakpoints: { sm: { padding: { $token: 'space.2' } } },
  });
  assert.equal(classNameToStyle('', 'root.className', styleGate('web')), null);
  assert.equal(classNameToStyle(null, 'root.className', styleGate('web')), null);
});

test('validateStyleNode validates properties, tokens, expressions, state/breakpoint layers and break properties', () => {
  const web = styleGate('web');
  const email = styleGate('email');
  assert.deepEqual(
    validateStyleNode({ padding: 8, backgroundColor: { $token: 'color.primary' } }, 'root.style', { gate: web }),
    [],
  );
  assert.deepEqual(codes(validateStyleNode({ nope: 1 }, 'root.style', { gate: web })), ['STYLE_UNKNOWN_PROPERTY']);
  assert.equal(validateStyleNode({ nope: 1 }, 'root.style', { gate: web })[0].path, 'root.style.nope');
  assert.deepEqual(codes(validateStyleNode({}, 'root.style', { gate: web })), ['STYLE_VALUE_INVALID']);
  assert.deepEqual(codes(validateStyleNode('x', 'root.style', { gate: web })), ['STYLE_VALUE_INVALID']);
  assert.deepEqual(
    codes(validateStyleNode({ backgroundColor: { $token: 'color.nope' } }, 'root.style', { gate: web })),
    ['STYLE_TOKEN_UNKNOWN'],
  );
  assert.deepEqual(
    codes(validateStyleNode({ padding: { $token: 'color.primary' } }, 'root.style', { gate: web })),
    ['STYLE_VALUE_INVALID'],
  );
  assert.deepEqual(
    codes(validateStyleNode({ backgroundColor: { $token: 'color.primary', x: 1 } }, 'root.style', { gate: web })),
    ['STYLE_VALUE_INVALID'],
  );
  assert.deepEqual(
    validateStyleNode(
      { opacity: { $expr: 'values.o' }, width: { $expr: 'values.w' } },
      'root.style',
      { gate: web },
    ),
    [],
  );
  assert.deepEqual(
    codes(validateStyleNode({ opacity: { $expr: 'values.o', x: 1 } }, 'root.style', { gate: web })),
    ['STYLE_VALUE_INVALID'],
  );
  const emailExpr = validateStyleNode({ opacity: { $expr: 'values.o' } }, 'root.style', { gate: email });
  assert.deepEqual(codes(emailExpr), ['PROFILE_STYLE_UNSUPPORTED']);
  assert.equal(emailExpr[0].path, 'root.style.opacity.$expr');

  assert.deepEqual(codes(validateStyleNode({ opacity: 2, gap: -1 }, 'root.style', { gate: web })), [
    'STYLE_VALUE_INVALID',
    'STYLE_VALUE_INVALID',
  ]);
  assert.deepEqual(codes(validateStyleNode({ display: 'nope', fontWeight: 'ultra' }, 'root.style', { gate: web })), [
    'STYLE_VALUE_INVALID',
    'STYLE_VALUE_INVALID',
  ]);
  assert.deepEqual(codes(validateStyleNode({ padding: { foo: 1 } }, 'root.style', { gate: web })), [
    'STYLE_VALUE_INVALID',
  ]);
  assert.deepEqual(codes(validateStyleNode({ width: '50%', height: '150%' }, 'root.style', { gate: web })), [
    'STYLE_VALUE_INVALID',
  ]);
  assert.equal(validateStyleNode({ width: '50%', height: '150%' }, 'root.style', { gate: web })[0].path, 'root.style.height');

  const emailStates = validateStyleNode({ states: { hover: { opacity: 0.5 } } }, 'root.style', { gate: email });
  assert.deepEqual(codes(emailStates), ['PROFILE_STYLE_UNSUPPORTED', 'PROFILE_STYLE_UNSUPPORTED']);
  assert.deepEqual(emailStates.map((diagnostic) => diagnostic.path), [
    'root.style.states',
    'root.style.states.hover',
  ]);
  assert.deepEqual(validateStyleNode({ states: { hover: { opacity: 0.5 } } }, 'root.style', { gate: web }), []);
  const badState = validateStyleNode({ states: { hovered: { opacity: 0.5 } } }, 'root.style', { gate: web });
  assert.deepEqual(codes(badState), ['STYLE_STATE_UNKNOWN']);
  assert.equal(badState[0].path, 'root.style.states.hovered');

  assert.deepEqual(
    codes(validateStyleNode({ breakpoints: { md: { display: 'flex' } } }, 'root.style', { gate: email })),
    ['PROFILE_STYLE_UNSUPPORTED', 'PROFILE_STYLE_UNSUPPORTED'],
  );
  assert.deepEqual(
    codes(validateStyleNode({ containerBreakpoints: { sm: { padding: 4 } } }, 'root.style', { gate: email })),
    ['PROFILE_STYLE_UNSUPPORTED', 'PROFILE_STYLE_UNSUPPORTED'],
  );

  assert.deepEqual(
    validateStyleNode({ container: { name: 'card', type: 'inline-size' } }, 'root.style', { gate: web }),
    [],
  );
  const badContainer = validateStyleNode({ container: { name: '1bad', type: 'size', extra: 1 } }, 'root.style', { gate: web });
  assert.deepEqual(codes(badContainer), [
    'STYLE_CONTAINER_INVALID',
    'STYLE_CONTAINER_INVALID',
    'STYLE_CONTAINER_INVALID',
  ]);
  assert.deepEqual(
    codes(validateStyleNode({ container: { name: 'card' } }, 'root.style', { gate: email })),
    ['PROFILE_STYLE_UNSUPPORTED'],
  );

  assert.deepEqual(validateStyleNode({ breakBefore: 'page' }, 'root.style', { gate: web }), []);
  assert.deepEqual(validateStyleNode({ breakBefore: 'page' }, 'root.style', { gate: styleGate('print') }), []);
  assert.deepEqual(codes(validateStyleNode({ breakBefore: 'page' }, 'root.style', { gate: email })), [
    'PROFILE_STYLE_UNSUPPORTED',
  ]);
  assert.deepEqual(codes(validateStyleNode({ breakBefore: 'page' }, 'root.style', { gate: styleGate('flutter') })), [
    'PROFILE_STYLE_UNSUPPORTED',
  ]);

  assert.deepEqual(codes(validateStyleNode({ display: 'flex', gap: 8 }, 'root.style', { gate: email })), [
    'PROFILE_STYLE_UNSUPPORTED',
  ]);
  assert.deepEqual(
    codes(validateStyleNode({ visibility: 'visible' }, 'root.style', { gate: styleGate('react-native') })),
    ['PROFILE_STYLE_UNSUPPORTED'],
  );
});

test('validateContainer validates key set, name, type and profile container-query support', () => {
  const web = styleGate('web');
  assert.deepEqual(validateContainer({ name: 'card', type: 'inline-size' }, 'root.style.container', web), []);
  const bad = validateContainer({ name: '1bad', type: 'size', extra: 1 }, 'root.style.container', web);
  assert.deepEqual(codes(bad), ['STYLE_CONTAINER_INVALID', 'STYLE_CONTAINER_INVALID', 'STYLE_CONTAINER_INVALID']);
  assert.deepEqual(
    bad.map((diagnostic) => diagnostic.path),
    [
      'root.style.container.extra',
      'root.style.container.name',
      'root.style.container.type',
    ],
  );
  assert.deepEqual(codes(validateContainer('x', 'root.style.container', web)), ['STYLE_CONTAINER_INVALID']);
  assert.deepEqual(
    codes(validateContainer({ name: 'card' }, 'root.style.container', styleGate('email'))),
    ['PROFILE_STYLE_UNSUPPORTED'],
  );
});

test('validateTransition validates keys, properties, duration, easing, delay, reducedMotion and profile gating', () => {
  const web = styleGate('web');
  assert.deepEqual(
    validateTransition(
      { properties: ['opacity'], duration: 200, easing: 'ease', delay: 0, reducedMotion: 'disable' },
      'root.style.transition',
      web,
    ),
    [],
  );
  assert.deepEqual(validateTransition({ properties: 'all', duration: 0 }, 'root.style.transition', web), []);

  const bad = validateTransition(
    { properties: ['opacity', 'opacity'], duration: -1, easing: 'bounce', delay: -1, reducedMotion: 'x', extra: 1 },
    'root.style.transition',
    web,
  );
  assert.deepEqual(codes(bad), Array(6).fill('STYLE_TRANSITION_INVALID'));
  assert.deepEqual(bad.map((diagnostic) => diagnostic.path), [
    'root.style.transition.extra',
    'root.style.transition.properties',
    'root.style.transition.duration',
    'root.style.transition.easing',
    'root.style.transition.delay',
    'root.style.transition.reducedMotion',
  ]);
  assert.deepEqual(codes(validateTransition('x', 'root.style.transition', web)), ['STYLE_TRANSITION_INVALID']);

  const email = validateTransition({ properties: 'all', duration: 0 }, 'root.style.transition', styleGate('email'));
  assert.deepEqual(codes(email), ['PROFILE_STYLE_UNSUPPORTED']);
  assert.equal(email[0].path, 'root.style.transition');
});

test('validateAnimation validates keys, names, durations, infinite iterations, easing, direction and profile gating', () => {
  const web = styleGate('web');
  assert.deepEqual(
    validateAnimation(
      {
        name: 'fadeIn',
        duration: 200,
        easing: 'ease',
        delay: 0,
        iterations: 2,
        direction: 'normal',
        reducedMotion: 'ignore',
      },
      'root.style.animation',
      web,
    ),
    [],
  );
  assert.deepEqual(
    validateAnimation({ name: 'spin', duration: 200, iterations: 'infinite' }, 'root.style.animation', web),
    [],
  );
  assert.deepEqual(
    codes(validateAnimation({ name: 'fadeIn', duration: 200, iterations: 'infinite' }, 'root.style.animation', web)),
    ['STYLE_ANIMATION_INVALID'],
  );

  const bad = validateAnimation(
    {
      name: 'nope',
      duration: 0,
      easing: 'x',
      delay: -1,
      iterations: 0,
      direction: 'x',
      reducedMotion: 'x',
      extra: 1,
    },
    'root.style.animation',
    web,
  );
  assert.deepEqual(codes(bad), Array(8).fill('STYLE_ANIMATION_INVALID'));
  assert.deepEqual(
    bad.map((diagnostic) => diagnostic.path),
    [
      'root.style.animation.extra',
      'root.style.animation.name',
      'root.style.animation.duration',
      'root.style.animation.easing',
      'root.style.animation.delay',
      'root.style.animation.iterations',
      'root.style.animation.direction',
      'root.style.animation.reducedMotion',
    ],
  );
  assert.deepEqual(codes(validateAnimation('x', 'root.style.animation', web)), ['STYLE_ANIMATION_INVALID']);

  const email = validateAnimation({ name: 'fadeIn', duration: 200 }, 'root.style.animation', styleGate('email'));
  assert.deepEqual(codes(email), ['PROFILE_STYLE_UNSUPPORTED']);
  assert.equal(email[0].path, 'root.style.animation');
});

test('resolveStyle merges className and explicit style with explicit properties winning', () => {
  assert.deepEqual(resolveStyle({}), { style: null, diagnostics: [] });

  const merged = resolveStyle({
    className: 'p-2 bg-primary',
    style: { padding: 12, gap: { $token: 'space.2' } },
    profile: 'web',
  });
  assert.deepEqual(merged.diagnostics, []);
  assert.deepEqual(merged.style, {
    base: {
      padding: 12,
      backgroundColor: { $token: 'color.primary' },
      gap: { $token: 'space.2' },
    },
  });

  const shorthand = resolveStyle({ style: { paddingX: 8, marginY: 4 }, profile: 'web' });
  assert.deepEqual(shorthand.style, {
    base: { paddingLeft: 8, paddingRight: 8, marginTop: 4, marginBottom: 4 },
  });

  const asIs = resolveStyle({ style: { padding: 8, margin: 4 }, profile: 'web' });
  assert.deepEqual(asIs.style, { base: { padding: 8, margin: 4 } });

  const layered = resolveStyle({
    className: 'hover:opacity-50 md:flex cq-sm:p-2',
    style: { states: { hover: { opacity: 0.25 } } },
    profile: 'web',
  });
  assert.deepEqual(layered.style, {
    states: { hover: { opacity: 0.25 } },
    breakpoints: { md: { display: 'flex' } },
    containerBreakpoints: { sm: { padding: { $token: 'space.2' } } },
  });

  const extras = resolveStyle({
    style: {
      container: { name: 'card', type: 'inline-size' },
      transition: { properties: 'all', duration: 200 },
      animation: { name: 'fadeIn', duration: 100 },
    },
    profile: 'web',
  });
  assert.deepEqual(extras.style, {
    container: { name: 'card', type: 'inline-size' },
    transition: { properties: 'all', duration: 200 },
    animation: { name: 'fadeIn', duration: 100 },
  });
});

test('resolveStyle evaluates $expr style values unless deferred, rejects invalid results and profiles', () => {
  const evaluated = resolveStyle({
    style: { opacity: { $expr: 'values.o' } },
    profile: 'web',
    scope: { values: { o: 0.5 } },
  });
  assert.deepEqual(evaluated.diagnostics, []);
  assert.deepEqual(evaluated.style, { base: { opacity: 0.5 } });

  const deferred = resolveStyle({
    style: { opacity: { $expr: 'values.o' } },
    profile: 'web',
    scope: { values: { o: 0.5 } },
    deferExpr: true,
  });
  assert.deepEqual(deferred.diagnostics, []);
  assert.deepEqual(deferred.style, { base: { opacity: { $expr: 'values.o' } } });

  const invalid = resolveStyle({
    style: { opacity: { $expr: 'values.o' } },
    profile: 'web',
    scope: { values: { o: 5 } },
  });
  assert.equal(invalid.style, null);
  assert.deepEqual(codes(invalid.diagnostics), ['STYLE_VALUE_INVALID']);
  assert.equal(invalid.diagnostics[0].path, 'root.style.base.opacity');

  const missing = resolveStyle({
    style: { opacity: { $expr: 'values.missing' } },
    profile: 'web',
    scope: { values: {} },
  });
  assert.equal(missing.style, null);
  assert.equal(missing.diagnostics.length, 1);
  assert.equal(missing.diagnostics[0].path, 'root.style.base.opacity');

  const email = resolveStyle({
    style: { opacity: { $expr: 'values.o' } },
    profile: 'email',
    scope: { values: { o: 0.5 } },
  });
  assert.equal(email.style, null);
  assert.ok(codes(email.diagnostics).every((code) => code === 'PROFILE_STYLE_UNSUPPORTED'));
});

test('resolveStyle reports validation diagnostics and supports custom token sets and manifest gates', () => {
  const invalid = resolveStyle({ style: { nope: 1, opacity: 5 }, profile: 'web' });
  assert.deepEqual(codes(invalid.diagnostics), ['STYLE_UNKNOWN_PROPERTY', 'STYLE_VALUE_INVALID']);
  assert.deepEqual(invalid.style, { base: { opacity: 5 } });

  const nonObject = resolveStyle({ style: 'x', profile: 'web' });
  assert.equal(nonObject.style, null);
  assert.deepEqual(codes(nonObject.diagnostics), ['STYLE_VALUE_INVALID']);

  const customTokens = resolveStyle({
    style: { backgroundColor: { $token: 'color.brand' } },
    profile: 'web',
    tokens: ['color.brand'],
  });
  assert.deepEqual(customTokens.diagnostics, []);
  assert.deepEqual(customTokens.style, { base: { backgroundColor: { $token: 'color.brand' } } });

  const objectTokens = resolveStyle({
    style: { backgroundColor: { $token: 'color.brand' } },
    profile: 'web',
    tokens: { 'color.brand': '#123' },
  });
  assert.deepEqual(objectTokens.diagnostics, []);

  const unknownToken = resolveStyle({
    style: { backgroundColor: { $token: 'color.brand' } },
    profile: 'web',
  });
  assert.deepEqual(codes(unknownToken.diagnostics), ['STYLE_TOKEN_UNKNOWN']);

  const baseline = resolveStyle({
    style: { breakBefore: 'page' },
    profile: 'web',
    manifest: baselineProfiles().web,
  });
  assert.deepEqual(baseline.diagnostics, []);
  assert.deepEqual(baseline.style, { base: { breakBefore: 'page' } });

  const stricterManifest = resolveStyle({
    style: { states: { hover: { opacity: 0.5 } } },
    profile: 'web',
    manifest: { profile: 'web', capabilities: { styles: { states: [] } } },
  });
  assert.deepEqual(codes(stricterManifest.diagnostics), ['PROFILE_STYLE_UNSUPPORTED']);

  const emailStates = resolveStyle({ style: { states: { hover: { opacity: 0.5 } } }, profile: 'email' });
  assert.deepEqual(codes(emailStates.diagnostics), ['PROFILE_STYLE_UNSUPPORTED', 'PROFILE_STYLE_UNSUPPORTED']);

  const emailClassName = resolveStyle({ className: 'hover:opacity-50 p-4', profile: 'email' });
  assert.deepEqual(codes(emailClassName.diagnostics), ['PROFILE_STYLE_UNSUPPORTED']);
  assert.deepEqual(emailClassName.style, {
    base: { padding: { $token: 'space.4' } },
    states: { hover: { opacity: 0.5 } },
  });

  assert.deepEqual(Object.keys(styleCapabilityChecks), [
    'statesSupported',
    'breakpointsSupported',
    'breakPropertiesSupported',
    'flexLayoutSupported',
    'visibilitySupported',
    'overflowSupported',
    'featureSupported',
    'reactiveSupported',
  ]);
});
