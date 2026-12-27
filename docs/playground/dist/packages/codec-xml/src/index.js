export { CodecError, isCodecError, formatCodecError } from './errors.js';
export { UI_XML_ROOTS, decodeUiXml } from './decode.js';
export { encodeUiXml, escapeXmlAttribute, escapeXmlText } from './encode.js';
export { LineIndex, XmlParser, isValidXmlName } from './parser.js';
import { decodeUiXml } from './decode.js';
import { encodeUiXml } from './encode.js';
export const decode = decodeUiXml;
export const encode = encodeUiXml;
