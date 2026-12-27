export { CodecError, isCodecError, formatCodecError } from './errors.ts';
export type { CodecErrorOptions } from './errors.ts';
export { UI_XML_ROOTS, decodeUiXml } from './decode.ts';
export type { DecodeUiXmlOptions, UiXmlForm, UiXmlRoot } from './decode.ts';
export { encodeUiXml, escapeXmlAttribute, escapeXmlText } from './encode.ts';
export type { EncodeUiXmlOptions } from './encode.ts';
export { LineIndex, XmlParser, isValidXmlName } from './parser.ts';
export type { LineColumn, XmlAttribute, XmlElement } from './parser.ts';

import { decodeUiXml } from './decode.ts';
import { encodeUiXml } from './encode.ts';

export const decode = decodeUiXml;
export const encode = encodeUiXml;
