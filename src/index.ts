export * from './expressions/index.ts';
export * from './conformance/index.ts';
export * from './validation/index.ts';
export * from './components/index.ts';
export * from './style/index.ts';
export * from './profile/index.ts';
export * from './router/index.ts';
export * from './form/index.ts';
export * from './compiler/index.ts';
export * from './runtime/index.ts';
// Root keeps the compiler/form definitions for names shared with the runtime barrel.
export { isJsonValue } from './compiler/index.ts';
export type { ValidationMode } from './form/index.ts';

// `validateManifest` is the conformance manifest validator at the package root (existing contract).
// The component manifest validator is exported as `validateComponentManifest` from the root and as
// `validateManifest` from the `./components` subpath.
export { validateManifest } from './conformance/index.ts';
export { validateManifest as validateComponentManifest } from './components/index.ts';
