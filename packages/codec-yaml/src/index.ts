export { CodecError, isCodecError, formatCodecError } from './errors.ts';
export type { CodecErrorOptions } from './errors.ts';
export { decodeYaml } from './decode.ts';
export { encodeYaml } from './encode.ts';
export {
  classifyCoreScalar,
  computeLineColumn,
  encodeYamlString,
  needsYamlQuotes,
} from './scalar.ts';
export type { CoreScalarKind } from './scalar.ts';

import { decodeYaml } from './decode.ts';
import { encodeYaml } from './encode.ts';

export const decode = decodeYaml;
export const encode = encodeYaml;
