export { CodecError, isCodecError, formatCodecError } from './errors.js';
export { decodeYaml } from './decode.js';
export { encodeYaml } from './encode.js';
export { classifyCoreScalar, computeLineColumn, encodeYamlString, needsYamlQuotes, } from './scalar.js';
import { decodeYaml } from './decode.js';
import { encodeYaml } from './encode.js';
export const decode = decodeYaml;
export const encode = encodeYaml;
