import type { Diagnostic } from '../expressions/errors.ts';
import type { EvaluateHost, Expression, ExpressionScope } from '../expressions/types.ts';
import type { NormalizedManifest, ProfileId } from '../components/manifest.ts';
import type { SanitizedRawHtml, RawHtmlAllowlist } from '../components/raw-html.ts';
import type { ResolvedStyle } from '../style/resolve.ts';
import type { CompiledValue } from './value.ts';

export type { CompiledValue };

export interface CompiledFlags {
  disabled: boolean;
  readOnly: boolean;
  required: boolean;
}

export interface CompiledBinding {
  prop: string;
  path: string;
  kind: 'bind' | 'forward';
  owner: string;
}

export interface CompiledA11y {
  labelKey?: string;
  descriptionKey?: string;
  labelParams?: Record<string, CompiledValue>;
  descriptionParams?: Record<string, CompiledValue>;
  role?: string;
  headingLevel?: number;
}

export interface CompiledSlotAcceptArg {
  type?: string;
  required?: boolean;
  default?: unknown;
}

export interface CompiledSlot {
  children: CompiledNode[];
  args?: Record<string, CompiledValue>;
  accept?: Record<string, CompiledSlotAcceptArg>;
}

export interface CompiledInputDeclaration {
  type?: string;
  required?: boolean;
  bindable?: boolean;
  default?: unknown;
}

export interface CompiledComponentNode {
  kind: 'component';
  key: string;
  type: string;
  version?: string;
  id?: string;
  props: Record<string, CompiledValue>;
  events: Record<string, unknown>;
  children: CompiledNode[];
  slots: Record<string, CompiledSlot>;
  a11y?: CompiledA11y;
  style?: ResolvedStyle;
  bindings: CompiledBinding[];
  flags: CompiledFlags;
  validationRules?: Array<Record<string, unknown>>;
  /** Field-level rules for a dynamic `name` (`$expr`/`$bind`); the field path is resolved per render/scope. */
  fieldRules?: Array<Record<string, unknown>>;
  rawHtml?: SanitizedRawHtml;
  dependencies?: string[];
  profiles: ProfileId[];
  inherits: string[];
  boundary?: true;
  callArgs?: Record<string, CompiledValue>;
  callInputs?: Record<string, CompiledInputDeclaration>;
  expansionState?: Record<string, CompiledValue>;
  callChildren?: CompiledNode[];
  sourcePath?: string;
}

export interface CompiledIfBranch {
  when: Expression;
  then: CompiledNode[];
}

export interface CompiledIfNode {
  kind: 'if';
  key: string;
  branches: CompiledIfBranch[];
  else?: CompiledNode[];
  sourcePath?: string;
}

export interface CompiledForNode {
  kind: 'for';
  key: string;
  items: Expression;
  where?: Expression;
  as: string;
  index: string;
  itemKey: Expression;
  children: CompiledNode[];
  empty?: CompiledNode[];
  frame: string;
  sourcePath?: string;
}

export interface CompiledSlotNode {
  kind: 'slot';
  key: string;
  name: string;
  args?: Record<string, CompiledValue>;
  fallback?: CompiledNode[];
  callChildren?: CompiledNode[];
  /** Boundary key that owns `callChildren` (used at render to select the caller scope). */
  callOwner?: string;
  accept?: Record<string, CompiledSlotAcceptArg>;
  required?: boolean;
  sourcePath?: string;
}

export interface CompiledFragmentNode {
  kind: 'fragment';
  key: string;
  children: CompiledNode[];
  sourcePath?: string;
}

export interface CompiledErrorNode {
  kind: 'error';
  key: string;
  diagnostics: Diagnostic[];
  sourcePath?: string;
}

export type CompiledNode =
  | CompiledComponentNode
  | CompiledIfNode
  | CompiledForNode
  | CompiledSlotNode
  | CompiledFragmentNode
  | CompiledErrorNode;

export interface CompiledDataSourceRequirement {
  key: string;
  source: string;
  kind?: string;
  params?: Record<string, CompiledValue>;
  when?: CompiledValue;
  onStart?: unknown;
  onSuccess?: unknown;
  onError?: unknown;
  onSettled?: unknown;
}

export interface CompiledRouteDataSourceRequirement {
  key: string;
  routeId: string;
  preload: string;
}

export interface CompiledRouteRequirements {
  guards: unknown[];
  head: Record<string, unknown>;
  preload: string;
  dataSources?: CompiledRouteDataSourceRequirement[];
}

export interface CompiledRequirements {
  dataSources: CompiledDataSourceRequirement[];
  route: CompiledRouteRequirements;
}

export interface CompiledComponentSummary {
  tier: 'composite' | 'native';
  version: string;
  profiles: string[];
}

export interface CompiledRawHtmlAllowlist {
  origins: string[];
  tags: string[];
  attributes: string[];
}

export interface CompiledLogicModule {
  computed: Record<string, unknown>;
  handlers: Record<string, unknown>;
}

export interface CompiledLogic {
  computed: Record<string, unknown>;
  handlers: Record<string, unknown>;
  /** External modules resolved from `uses` at compile time, keyed by alias. */
  modules: Record<string, CompiledLogicModule>;
}

export interface CompiledDocument {
  document: { name: string };
  profileSet: ProfileId[];
  root: CompiledNode;
  requirements: CompiledRequirements;
  components: Record<string, CompiledComponentSummary>;
  validation: Record<string, Array<Record<string, unknown>>>;
  rawHtmlAllowlist: CompiledRawHtmlAllowlist;
  diagnostics: Diagnostic[];
  state?: Record<string, CompiledValue>;
  inputs?: Record<string, CompiledInputDeclaration>;
  /** Inline document logic + resolved `uses` modules (WP-UJ-04 runtime input). */
  logic?: CompiledLogic;
}

export interface CompiledRouteRequirementsInput {
  guards?: unknown[];
  head?: Record<string, unknown>;
  preload?: string;
  dataSources?: CompiledRouteDataSourceRequirement[];
}

export interface CompileDocumentOptions {
  /** Profile id or capability manifest used for compile-time profile checks. Defaults to `web`. */
  profile?: unknown;
  /** Capability manifest (overrides `profile` when both are present). */
  profileManifest?: unknown;
  /** Manifest collection (array, flat map or nested `type -> version -> manifest` map). */
  manifests?: unknown;
  /** Composite component documents keyed by type, `type@version`, source path or document name. */
  documents?: Record<string, unknown>;
  /** Logic modules keyed by local path (`logic/pricing`). */
  modules?: Record<string, unknown>;
  /** Alias for `modules`. */
  logicModules?: Record<string, unknown>;
  tokens?: readonly string[] | ReadonlySet<string>;
  rawHtmlAllowlist?: RawHtmlAllowlist;
  routeRequirements?: CompiledRouteRequirementsInput;
}

export interface RenderFlagSet {
  disabled: boolean;
  readOnly: boolean;
  required: boolean;
}

export interface RenderElementNode {
  kind: 'element';
  key: string;
  type: string;
  props: Record<string, unknown>;
  flags: RenderFlagSet;
  bindings?: Record<string, { path: string; kind: 'bind' | 'forward'; owner: string }>;
  a11y?: Record<string, unknown>;
  style?: Record<string, unknown>;
  children?: RenderNode[];
  events?: Record<string, unknown>;
  inert?: boolean;
  version?: string;
  id?: string;
  rawHtml?: Record<string, unknown>;
  validationRules?: Array<Record<string, unknown>>;
  dependencies?: string[];
}

export interface RenderFragmentNode {
  kind: 'fragment';
  key: string;
  children: RenderNode[];
}

export interface RenderSlotNode {
  kind: 'slot';
  key: string;
  name: string;
  children?: RenderNode[];
  args?: Record<string, unknown>;
  fallback?: RenderNode[];
}

export interface RenderRepeatItem {
  key: string;
  index: number;
  node: RenderNode;
}

export interface RenderRepeatNode {
  kind: 'repeat';
  key: string;
  items: RenderRepeatItem[];
  empty?: RenderNode[];
}

export interface RenderErrorNode {
  kind: 'error';
  key: string;
  diagnostics: Diagnostic[];
}

export type RenderNode =
  | RenderElementNode
  | RenderFragmentNode
  | RenderSlotNode
  | RenderRepeatNode
  | RenderErrorNode;

export interface RouterPlanMetaInput {
  [key: string]: unknown;
}

export interface RenderPlanLogicOptions {
  /** Inline logic + resolved `uses` modules. Defaults to `CompiledDocument.logic`. */
  logic?: CompiledLogic;
  /** External module contents keyed by local path (re-resolved when `logic` is absent). */
  modules?: Record<string, unknown>;
}

export interface RenderPlanOptions {
  profile: string;
  profileManifest?: unknown;
  scope?: ExpressionScope;
  host?: EvaluateHost;
  router?: RouterPlanMetaInput;
  tokens?: readonly string[] | ReadonlySet<string>;
  i18nCatalog?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  rawHtmlAllowlist?: RawHtmlAllowlist;
  /** WP-UJ-04: evaluate document computed calls (`name(...)` / `alias.export(...)`) while rendering. */
  logicRuntime?: RenderPlanLogicOptions;
}

export interface RenderPlanResult {
  profile: string;
  root: RenderNode;
  diagnostics?: Diagnostic[];
  router?: Record<string, unknown>;
}

export interface CompileContext {
  registryManifest: NormalizedManifest | null;
}

export type { NormalizedManifest };
