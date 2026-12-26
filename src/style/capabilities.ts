export type StyleCapabilityFeature =
  | 'states'
  | 'breakpoints'
  | 'containerQueries'
  | 'transitions'
  | 'animations'
  | 'reactive';

export interface ProfileStyleDeclaration {
  reactive?: boolean;
  states?: string[];
  breakpoints?: string[];
  containerQueries?: boolean;
  transitions?: boolean;
  animations?: boolean;
  printBreaks?: boolean;
}

export interface StyleGate {
  profile: string | null;
  manifestProvided: boolean;
  declared: ProfileStyleDeclaration | null;
}

interface MatrixRow {
  states: boolean;
  breakpoints: boolean;
  containerQueries: boolean;
  transitions: boolean;
  animations: boolean;
  reactive: boolean;
  printBreaks: boolean;
}

const MATRIX: Readonly<Record<string, MatrixRow>> = {
  web: {
    states: true,
    breakpoints: true,
    containerQueries: true,
    transitions: true,
    animations: true,
    reactive: true,
    printBreaks: true,
  },
  'web-ssr': {
    states: true,
    breakpoints: true,
    containerQueries: true,
    transitions: true,
    animations: true,
    reactive: true,
    printBreaks: true,
  },
  flutter: {
    states: true,
    breakpoints: true,
    // Baseline is false-by-default with host opt-in (spec/profiles-v1.md §7, baseline.ts);
    // an explicit host manifest may still declare containerQueries: true.
    containerQueries: false,
    transitions: true,
    animations: true,
    reactive: true,
    printBreaks: false,
  },
  'react-native': {
    states: true,
    breakpoints: true,
    containerQueries: false,
    transitions: true,
    animations: true,
    reactive: true,
    printBreaks: false,
  },
  email: {
    states: false,
    breakpoints: false,
    containerQueries: false,
    transitions: false,
    animations: false,
    reactive: false,
    printBreaks: false,
  },
  print: {
    states: false,
    breakpoints: false,
    containerQueries: false,
    transitions: false,
    animations: false,
    reactive: false,
    printBreaks: true,
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === 'string');
}

export function parseStyleDeclaration(styles: unknown): ProfileStyleDeclaration | null {
  if (!isRecord(styles)) return null;
  const declaration: ProfileStyleDeclaration = {};
  if (typeof styles.reactive === 'boolean') declaration.reactive = styles.reactive;
  const states = stringList(styles.states);
  if (states !== undefined) declaration.states = states;
  const breakpoints = stringList(styles.breakpoints);
  if (breakpoints !== undefined) declaration.breakpoints = breakpoints;
  if (typeof styles.containerQueries === 'boolean') {
    declaration.containerQueries = styles.containerQueries;
  }
  if (typeof styles.transitions === 'boolean') declaration.transitions = styles.transitions;
  if (typeof styles.animations === 'boolean') declaration.animations = styles.animations;
  if (typeof styles.printBreaks === 'boolean') declaration.printBreaks = styles.printBreaks;
  return declaration;
}

export function styleGateFromManifest(manifest: unknown): StyleGate {
  if (!isRecord(manifest)) {
    return { profile: null, manifestProvided: false, declared: null };
  }
  const profile = typeof manifest.profile === 'string' ? manifest.profile : null;
  const capabilities = isRecord(manifest.capabilities) ? manifest.capabilities : null;
  if (capabilities === null) {
    return { profile, manifestProvided: false, declared: null };
  }
  return {
    profile,
    manifestProvided: true,
    declared: parseStyleDeclaration(capabilities.styles),
  };
}

export function styleGate(profile: string | null = null, manifest: unknown = null): StyleGate {
  if (manifest !== null && manifest !== undefined) return styleGateFromManifest(manifest);
  return { profile, manifestProvided: false, declared: null };
}

function matrixFor(profile: string | null): MatrixRow | null {
  if (profile === null) return null;
  return MATRIX[profile] ?? null;
}

export function profileSupportsFeature(profile: string | null, feature: StyleCapabilityFeature): boolean {
  const row = matrixFor(profile);
  if (row === null) return true;
  return row[feature];
}

export function featureSupported(
  gate: StyleGate,
  feature: StyleCapabilityFeature,
  name?: string,
): boolean {
  // Container queries are false-by-default on flutter/react-native (baseline), but a host
  // manifest may explicitly opt in (spec/profiles-v1.md §7). The matrix row is only the
  // default; an explicit manifest declaration wins for this feature (never on email/print,
  // where the profile matrix is normative).
  if (
    feature === 'containerQueries' &&
    gate.profile !== 'email' &&
    gate.profile !== 'print' &&
    gate.manifestProvided &&
    gate.declared !== null &&
    gate.declared.containerQueries === true
  ) {
    return true;
  }
  if (!profileSupportsFeature(gate.profile, feature)) return false;
  if (feature === 'reactive') {
    if (gate.manifestProvided && gate.declared !== null && gate.declared.reactive === false) {
      return false;
    }
    return true;
  }
  if (!gate.manifestProvided) return true;
  const declared = gate.declared;
  if (declared === null) return false;
  if (feature === 'states') {
    return Array.isArray(declared.states) && name !== undefined && declared.states.includes(name);
  }
  if (feature === 'breakpoints') {
    return (
      Array.isArray(declared.breakpoints) && name !== undefined && declared.breakpoints.includes(name)
    );
  }
  if (feature === 'containerQueries') return declared.containerQueries === true;
  if (feature === 'transitions') return declared.transitions === true;
  if (feature === 'animations') return declared.animations === true;
  return false;
}

export function statesSupported(gate: StyleGate): boolean {
  if (!profileSupportsFeature(gate.profile, 'states')) return false;
  if (!gate.manifestProvided) return true;
  return gate.declared !== null && Array.isArray(gate.declared.states);
}

export function breakpointsSupported(gate: StyleGate): boolean {
  if (!profileSupportsFeature(gate.profile, 'breakpoints')) return false;
  if (!gate.manifestProvided) return true;
  return gate.declared !== null && Array.isArray(gate.declared.breakpoints);
}

/** Break props follow the normative profile matrix; print honours an explicit false declaration. */
export function breakPropertiesSupported(gate: StyleGate): boolean {
  const row = matrixFor(gate.profile);
  if (row !== null) {
    if (!row.printBreaks) return false;
    if (gate.profile === 'print') {
      if (gate.manifestProvided && gate.declared !== null && gate.declared.printBreaks === false) {
        return false;
      }
    }
    return true;
  }
  if (!gate.manifestProvided) return true;
  return gate.declared?.printBreaks === true;
}

export function flexLayoutSupported(profile: string | null, prop: string): boolean {
  if (profile !== 'email') return true;
  return prop === 'display';
}

export function visibilitySupported(profile: string | null): boolean {
  return profile !== 'react-native' && profile !== 'email';
}

export function overflowSupported(profile: string | null): boolean {
  return profile !== 'email';
}

export function reactiveSupported(gate: StyleGate): boolean {
  if (gate.profile !== null) {
    const row = matrixFor(gate.profile);
    if (row !== null && !row.reactive) return false;
  }
  if (gate.manifestProvided && gate.declared !== null && gate.declared.reactive === false) {
    return false;
  }
  return true;
}
