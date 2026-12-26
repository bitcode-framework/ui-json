export { compileDocument } from './compile.ts';
export { renderPlan } from './render-plan.ts';
export { compileValue, canonicalizeExpression, cloneJson, isJsonValue } from './value.ts';
export {
  compileActionItem,
  compileActionItemOrList,
  compileEffect,
  compileEffectList,
  compiledValueToPlanValue,
  descriptorToPlan,
} from './actions.ts';
export { collectNodeDependencies, EMPTY_COMPUTED_LOOKUP } from './dependencies.ts';
export type { CompiledValue } from './value.ts';
export type {
  CompileDocumentOptions,
  CompiledA11y,
  CompiledBinding,
  CompiledComponentNode,
  CompiledDataSourceRequirement,
  CompiledDocument,
  CompiledErrorNode,
  CompiledFlags,
  CompiledForNode,
  CompiledFragmentNode,
  CompiledIfBranch,
  CompiledIfNode,
  CompiledInputDeclaration,
  CompiledNode,
  CompiledRequirements,
  CompiledRouteRequirements,
  CompiledRouteRequirementsInput,
  CompiledSlot,
  CompiledSlotAcceptArg,
  CompiledSlotNode,
  CompiledComponentSummary,
  RenderElementNode,
  RenderErrorNode,
  RenderFlagSet,
  RenderFragmentNode,
  RenderNode,
  RenderPlanOptions,
  RenderPlanResult,
  RenderRepeatItem,
  RenderRepeatNode,
  RenderSlotNode,
  RouterPlanMetaInput,
} from './types.ts';
