import { EXPR_MAX_DEPTH, exprError } from './errors.js';
import { SAFE_FN_NAME_RE } from './function-names.js';
import { arityError, OPERATOR_NAMES } from './operators.js';
import { FORBIDDEN_SEGMENTS, INDEX_SIGILS, PATH_ROOTS } from './path.js';
export const TEXT_EXPRESSION_MAX_LENGTH = 4096;
export const TEXT_EXPRESSION_MAX_PARSE_NESTING = 256;
const MAX_LAMBDA_DEPTH = 2;
const LAMBDA_ARGUMENT_INDEX = 1;
const FORBIDDEN_KEYWORDS = new Set([
    'undefined',
    'typeof',
    'new',
    'this',
    'function',
    'let',
    'var',
    'const',
    'if',
    'else',
    'for',
    'while',
    'return',
    'export',
    'import',
    'eval',
    'NaN',
    'Infinity',
]);
const RESERVED_LAMBDA_PARAMS = new Set([
    'event',
    'value',
    'result',
    'route',
]);
const MULTI_CHAR_TOKENS = [
    '?.',
    '=>',
    '==',
    '!=',
    '>=',
    '<=',
    '&&',
    '||',
    '??',
];
const SINGLE_CHAR_TOKENS = new Set([
    '.',
    ',',
    '(',
    ')',
    '[',
    ']',
    '?',
    ':',
    '+',
    '-',
    '*',
    '/',
    '%',
    '>',
    '<',
    '!',
]);
const NUMBER_LITERAL_RE = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/;
const DIGITS_RE = /^[0-9]+$/;
const CANONICAL_PROPERTY_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
function syntaxError(message) {
    throw exprError('EXPR_TEXT_SYNTAX', message);
}
function pathMalformed(message) {
    throw exprError('EXPR_PATH_MALFORMED', message);
}
function isDigit(ch) {
    return ch !== undefined && ch >= '0' && ch <= '9';
}
function isIdentStart(ch) {
    return ch !== undefined && ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_');
}
function isIdentPart(ch) {
    return isIdentStart(ch) || isDigit(ch);
}
function isHexDigit(ch) {
    if (ch === undefined)
        return false;
    return ((ch >= '0' && ch <= '9') ||
        (ch >= 'a' && ch <= 'f') ||
        (ch >= 'A' && ch <= 'F'));
}
function allowsSignedNumber(previous) {
    if (previous === undefined)
        return true;
    if (previous.kind === 'number' ||
        previous.kind === 'string' ||
        previous.kind === 'ident' ||
        previous.kind === 'sigil') {
        return false;
    }
    if (previous.kind === 'punct' && (previous.value === ')' || previous.value === ']')) {
        return false;
    }
    return true;
}
function scanNumber(text, start, signed) {
    let i = start;
    if (signed)
        i += 1;
    const digitStart = i;
    while (isDigit(text[i]))
        i += 1;
    if (i === digitStart)
        syntaxError('Invalid number literal.');
    if (text[i] === '.') {
        i += 1;
        const fractionStart = i;
        while (isDigit(text[i]))
            i += 1;
        if (i === fractionStart)
            syntaxError('Invalid number literal.');
    }
    if (text[i] === 'e' || text[i] === 'E') {
        i += 1;
        if (text[i] === '+' || text[i] === '-')
            i += 1;
        const exponentStart = i;
        while (isDigit(text[i]))
            i += 1;
        if (i === exponentStart)
            syntaxError('Invalid number literal.');
    }
    return i;
}
function scanString(text, start) {
    const quote = text[start];
    let i = start + 1;
    let out = '';
    while (i < text.length) {
        const ch = text[i];
        if (ch === quote)
            return { value: out, end: i + 1 };
        if (ch === '\\') {
            i += 1;
            const esc = text[i];
            if (esc === undefined)
                syntaxError('Unterminated string literal.');
            if (esc === '"' || esc === "'" || esc === '\\' || esc === '/') {
                out += esc;
                i += 1;
                continue;
            }
            if (esc === 'b') {
                out += '\b';
                i += 1;
                continue;
            }
            if (esc === 'f') {
                out += '\f';
                i += 1;
                continue;
            }
            if (esc === 'n') {
                out += '\n';
                i += 1;
                continue;
            }
            if (esc === 'r') {
                out += '\r';
                i += 1;
                continue;
            }
            if (esc === 't') {
                out += '\t';
                i += 1;
                continue;
            }
            if (esc === 'u') {
                for (let j = 1; j <= 4; j += 1) {
                    if (!isHexDigit(text[i + j]))
                        syntaxError('Invalid unicode escape in string literal.');
                }
                const code = Number.parseInt(text.slice(i + 1, i + 5), 16);
                out += String.fromCharCode(code);
                i += 5;
                continue;
            }
            syntaxError(`Invalid escape sequence '\\${esc}' in string literal.`);
        }
        const code = text.charCodeAt(i);
        if (code < 0x20)
            syntaxError('Unescaped control character in string literal.');
        out += ch;
        i += 1;
    }
    return syntaxError('Unterminated string literal.');
}
function tokenize(text) {
    const tokens = [];
    let i = 0;
    let previous;
    const push = (token) => {
        tokens.push(token);
        previous = token;
    };
    while (i < text.length) {
        const ch = text[i];
        if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
            i += 1;
            continue;
        }
        if (ch === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) {
            syntaxError('Comments are not part of the expression text grammar.');
        }
        if (ch === '#')
            syntaxError('Comments are not part of the expression text grammar.');
        if (ch === '"' || ch === "'") {
            const scanned = scanString(text, i);
            push({ kind: 'string', value: scanned.value });
            i = scanned.end;
            continue;
        }
        if (isDigit(ch) || (ch === '-' && isDigit(text[i + 1]) && allowsSignedNumber(previous))) {
            const signed = ch === '-';
            const end = scanNumber(text, i, signed);
            push({ kind: 'number', value: text.slice(i, end) });
            i = end;
            continue;
        }
        if (isIdentStart(ch)) {
            let end = i + 1;
            while (isIdentPart(text[end]))
                end += 1;
            push({ kind: 'ident', value: text.slice(i, end) });
            i = end;
            continue;
        }
        if (ch === '$') {
            if (!isIdentStart(text[i + 1]))
                syntaxError("Expected a sigil name after '$'.");
            let end = i + 2;
            while (isIdentPart(text[end]))
                end += 1;
            push({ kind: 'sigil', value: text.slice(i, end) });
            i = end;
            continue;
        }
        const multi = MULTI_CHAR_TOKENS.find((op) => text.startsWith(op, i));
        if (multi !== undefined) {
            push({ kind: 'punct', value: multi });
            i += multi.length;
            continue;
        }
        if (SINGLE_CHAR_TOKENS.has(ch)) {
            push({ kind: 'punct', value: ch });
            i += 1;
            continue;
        }
        if (ch === '{')
            syntaxError('Object literals are not part of the text grammar.');
        if (ch === '}')
            syntaxError('Object literals are not part of the text grammar.');
        syntaxError(`Unexpected character '${ch}'.`);
    }
    push({ kind: 'eof', value: '' });
    return tokens;
}
const SELF_BINDING = { root: '$self', baseAccessors: [] };
function argsBinding(name) {
    return { root: 'args', baseAccessors: [{ kind: 'property', name }] };
}
const HIGHER_ORDER_SIGNATURES = {
    'array.map': {
        name: 'array.map',
        minParams: 1,
        maxParams: 2,
        primaryIndex: 0,
        paramBindings: [SELF_BINDING, argsBinding('index')],
    },
    'array.filter': {
        name: 'array.filter',
        minParams: 1,
        maxParams: 2,
        primaryIndex: 0,
        paramBindings: [SELF_BINDING, argsBinding('index')],
    },
    'array.find': {
        name: 'array.find',
        minParams: 1,
        maxParams: 2,
        primaryIndex: 0,
        paramBindings: [SELF_BINDING, argsBinding('index')],
    },
    'array.reduce': {
        name: 'array.reduce',
        minParams: 2,
        maxParams: 2,
        primaryIndex: 1,
        paramBindings: [argsBinding('acc'), SELF_BINDING],
    },
    'array.sort': {
        name: 'array.sort',
        minParams: 2,
        maxParams: 2,
        primaryIndex: 0,
        paramBindings: [SELF_BINDING, argsBinding('other')],
    },
};
class Parser {
    tokens;
    pos = 0;
    nesting = 0;
    constructor(tokens) {
        this.tokens = tokens;
    }
    peek(offset = 0) {
        return this.tokens[this.pos + offset] ?? { kind: 'eof', value: '' };
    }
    next() {
        const token = this.peek();
        if (token.kind !== 'eof')
            this.pos += 1;
        return token;
    }
    atValue(value) {
        return this.peek().value === value;
    }
    expectPunct(value, code = 'syntax') {
        const token = this.peek();
        if (token.kind !== 'punct' || token.value !== value) {
            const message = `Expected '${value}', got '${token.value === '' ? 'end of input' : token.value}'.`;
            if (code === 'path')
                pathMalformed(message);
            syntaxError(message);
        }
        return this.next();
    }
    parseRoot() {
        if (this.peek().kind === 'eof')
            syntaxError('Expression text is empty.');
        const node = this.parseExpression(false);
        if (this.peek().kind !== 'eof') {
            syntaxError(`Unexpected trailing token '${this.peek().value}'.`);
        }
        return node;
    }
    isLambdaStart() {
        const first = this.peek();
        if (first.kind === 'ident' && this.peek(1).kind === 'punct' && this.peek(1).value === '=>') {
            return true;
        }
        if (!(first.kind === 'punct' && first.value === '('))
            return false;
        let i = 1;
        if (this.peek(i).kind === 'punct' && this.peek(i).value === ')') {
            return this.peek(i + 1).kind === 'punct' && this.peek(i + 1).value === '=>';
        }
        if (this.peek(i).kind !== 'ident')
            return false;
        i += 1;
        while (this.peek(i).kind === 'punct' && this.peek(i).value === ',') {
            i += 1;
            if (this.peek(i).kind !== 'ident')
                return false;
            i += 1;
        }
        return (this.peek(i).kind === 'punct' &&
            this.peek(i).value === ')' &&
            this.peek(i + 1).kind === 'punct' &&
            this.peek(i + 1).value === '=>');
    }
    validateLambdaParams(params) {
        const seen = new Set();
        for (const param of params) {
            if (param === 'true' || param === 'false' || param === 'null') {
                syntaxError(`Invalid lambda parameter '${param}'.`);
            }
            if (FORBIDDEN_KEYWORDS.has(param)) {
                syntaxError(`Invalid lambda parameter '${param}'.`);
            }
            if (RESERVED_LAMBDA_PARAMS.has(param)) {
                syntaxError(`Lambda parameter '${param}' is reserved.`);
            }
            if (seen.has(param))
                syntaxError(`Duplicate lambda parameter '${param}'.`);
            seen.add(param);
        }
    }
    parseLambda() {
        const params = [];
        if (this.peek().kind === 'punct' && this.peek().value === '(') {
            this.next();
            if (this.peek().kind === 'punct' && this.peek().value === ')') {
                this.next();
            }
            else {
                for (;;) {
                    const token = this.peek();
                    if (token.kind !== 'ident')
                        syntaxError('Invalid lambda parameter list.');
                    params.push(this.next().value);
                    if (this.peek().kind === 'punct' && this.peek().value === ',') {
                        this.next();
                        continue;
                    }
                    break;
                }
                this.expectPunct(')');
            }
        }
        else {
            const token = this.peek();
            if (token.kind !== 'ident')
                syntaxError('Invalid lambda parameter.');
            params.push(this.next().value);
        }
        this.expectPunct('=>');
        this.validateLambdaParams(params);
        const body = this.parseExpression(false);
        return { kind: 'lambda', params, body };
    }
    parseExpression(allowLambda) {
        if (this.nesting > TEXT_EXPRESSION_MAX_PARSE_NESTING) {
            throw exprError('EXPR_TEXT_TOO_LONG', `Expression text nesting exceeds the parser limit of ${String(TEXT_EXPRESSION_MAX_PARSE_NESTING)}.`);
        }
        this.nesting += 1;
        try {
            if (this.isLambdaStart()) {
                if (!allowLambda) {
                    syntaxError('Lambdas are only valid as arguments to higher-order builtins; first-class lambdas are not supported.');
                }
                return this.parseLambda();
            }
            return this.parseTernary(allowLambda);
        }
        finally {
            this.nesting -= 1;
        }
    }
    parseTernary(allowLambda) {
        const test = this.parseCoalesce(allowLambda);
        if (!this.atValue('?'))
            return test;
        this.next();
        const thenNode = this.parseExpression(allowLambda);
        this.expectPunct(':');
        const elseNode = this.parseExpression(allowLambda);
        return { kind: 'if', test, then: thenNode, else: elseNode };
    }
    parseCoalesce(allowLambda) {
        const first = this.parseOr(allowLambda);
        if (!this.atValue('??'))
            return first;
        const args = [first];
        while (this.atValue('??')) {
            this.next();
            args.push(this.parseOr(allowLambda));
        }
        return { kind: 'op', op: 'coalesce', args };
    }
    parseOr(allowLambda) {
        const first = this.parseAnd(allowLambda);
        if (!this.atValue('||'))
            return first;
        const args = [first];
        while (this.atValue('||')) {
            this.next();
            args.push(this.parseAnd(allowLambda));
        }
        return { kind: 'op', op: 'or', args };
    }
    parseAnd(allowLambda) {
        const first = this.parseEquality(allowLambda);
        if (!this.atValue('&&'))
            return first;
        const args = [first];
        while (this.atValue('&&')) {
            this.next();
            args.push(this.parseEquality(allowLambda));
        }
        return { kind: 'op', op: 'and', args };
    }
    makeEquality(op, left, right) {
        const isNull = (node) => node.kind === 'literal' && node.value === null;
        let other;
        if (isNull(right))
            other = left;
        else if (isNull(left))
            other = right;
        if (other !== undefined) {
            const isNullCall = {
                kind: 'call',
                fn: 'types.isNull',
                args: [other],
            };
            if (op === '==')
                return isNullCall;
            return { kind: 'op', op: 'not', args: [isNullCall] };
        }
        return { kind: 'op', op: op === '==' ? 'eq' : 'ne', args: [left, right] };
    }
    parseEquality(allowLambda) {
        let left = this.parseComparison(allowLambda);
        while (this.atValue('==') || this.atValue('!=')) {
            const op = this.next().value === '==' ? '==' : '!=';
            left = this.makeEquality(op, left, this.parseComparison(allowLambda));
        }
        return left;
    }
    parseComparison(allowLambda) {
        let left = this.parseAdditive(allowLambda);
        while (this.atValue('>') ||
            this.atValue('>=') ||
            this.atValue('<') ||
            this.atValue('<=')) {
            const opToken = this.next().value;
            const op = opToken === '>'
                ? 'gt'
                : opToken === '>='
                    ? 'gte'
                    : opToken === '<'
                        ? 'lt'
                        : 'lte';
            left = { kind: 'op', op, args: [left, this.parseAdditive(allowLambda)] };
        }
        return left;
    }
    parseAdditive(allowLambda) {
        let left = this.parseMultiplicative(allowLambda);
        while (this.atValue('+') || this.atValue('-')) {
            const op = this.next().value === '+' ? 'add' : 'sub';
            left = { kind: 'op', op, args: [left, this.parseMultiplicative(allowLambda)] };
        }
        return left;
    }
    parseMultiplicative(allowLambda) {
        let left = this.parseUnary(allowLambda);
        while (this.atValue('*') || this.atValue('/') || this.atValue('%')) {
            const token = this.next().value;
            const op = token === '*' ? 'mul' : token === '/' ? 'div' : 'mod';
            left = { kind: 'op', op, args: [left, this.parseUnary(allowLambda)] };
        }
        return left;
    }
    parseUnary(allowLambda) {
        if (this.atValue('!')) {
            this.next();
            return { kind: 'op', op: 'not', args: [this.parseUnary(allowLambda)] };
        }
        if (this.atValue('-')) {
            this.next();
            return { kind: 'op', op: 'neg', args: [this.parseUnary(allowLambda)] };
        }
        return this.parsePostfixEntry(allowLambda);
    }
    isCallAt(offset) {
        let i = offset;
        if (this.peek(i).kind !== 'ident')
            return false;
        i += 1;
        while (this.peek(i).kind === 'punct' &&
            this.peek(i).value === '.' &&
            this.peek(i + 1).kind === 'ident') {
            i += 2;
        }
        return this.peek(i).kind === 'punct' && this.peek(i).value === '(';
    }
    checkPropertyName(name) {
        if (!CANONICAL_PROPERTY_RE.test(name))
            pathMalformed(`Invalid property segment '${name}'.`);
        if (FORBIDDEN_SEGMENTS.has(name))
            pathMalformed(`Forbidden property segment '${name}'.`);
    }
    parseBracketAccessor(node) {
        const token = this.peek();
        if (token.kind === 'string') {
            this.next();
            if (!CANONICAL_PROPERTY_RE.test(token.value)) {
                pathMalformed(`Quoted path key '${token.value}' cannot be represented in canonical path syntax.`);
            }
            if (FORBIDDEN_SEGMENTS.has(token.value)) {
                pathMalformed(`Forbidden property segment '${token.value}'.`);
            }
            this.expectPunct(']', 'path');
            node.accessors.push({ kind: 'property', name: token.value });
            return;
        }
        if (token.kind === 'number') {
            this.next();
            if (!DIGITS_RE.test(token.value)) {
                pathMalformed(`Invalid index '${token.value}'; text paths accept non-negative safe integers.`);
            }
            const value = Number(token.value);
            if (!Number.isSafeInteger(value) || value < 0) {
                pathMalformed(`Invalid index '${token.value}'; text paths accept non-negative safe integers.`);
            }
            this.expectPunct(']', 'path');
            node.accessors.push({ kind: 'index', value });
            return;
        }
        if (token.kind === 'sigil') {
            this.next();
            if (!INDEX_SIGILS.has(token.value)) {
                pathMalformed(`Invalid index sigil '${token.value}'.`);
            }
            this.expectPunct(']', 'path');
            node.accessors.push({ kind: 'index', value: token.value });
            return;
        }
        pathMalformed('Text path brackets accept only numeric indexes, index sigils or simple quoted keys.');
    }
    parsePostfix(node) {
        if (node.kind !== 'identPath') {
            const token = this.peek();
            if (token.kind === 'punct' &&
                (token.value === '.' ||
                    token.value === '?.' ||
                    token.value === '[' ||
                    token.value === '(')) {
                syntaxError('Postfix access is only valid on path expressions.');
            }
            return node;
        }
        for (;;) {
            const token = this.peek();
            if (token.kind === 'punct' && (token.value === '.' || token.value === '?.')) {
                const optionalAccess = token.value === '?.';
                this.next();
                const prop = this.peek();
                if (prop.kind !== 'ident') {
                    if (optionalAccess && prop.kind === 'punct' && prop.value === '(') {
                        syntaxError('Optional call syntax is not part of the text grammar.');
                    }
                    pathMalformed('Expected a property name after dot access.');
                }
                this.next();
                this.checkPropertyName(prop.value);
                if (optionalAccess)
                    node.optional = true;
                node.accessors.push({ kind: 'property', name: prop.value });
                continue;
            }
            if (token.kind === 'punct' && token.value === '[') {
                this.next();
                this.parseBracketAccessor(node);
                continue;
            }
            if (token.kind === 'punct' && token.value === '(') {
                syntaxError('Method calls on path values are not part of the text grammar.');
            }
            break;
        }
        return node;
    }
    parseCall() {
        const parts = [this.next().value];
        while (this.peek().kind === 'punct' &&
            this.peek().value === '.' &&
            this.peek(1).kind === 'ident') {
            this.next();
            parts.push(this.next().value);
        }
        const name = parts.join('.');
        if (!SAFE_FN_NAME_RE.test(name)) {
            syntaxError(`Invalid call name '${name}'.`);
        }
        this.expectPunct('(');
        const args = [];
        const higherOrder = Object.hasOwn(HIGHER_ORDER_SIGNATURES, name);
        if (!this.atValue(')')) {
            for (;;) {
                const allowLambda = higherOrder && args.length === LAMBDA_ARGUMENT_INDEX;
                args.push(this.parseExpression(allowLambda));
                if (this.atValue(',')) {
                    this.next();
                    continue;
                }
                break;
            }
        }
        this.expectPunct(')');
        if (parts.length === 1 && OPERATOR_NAMES.has(name)) {
            const message = arityError(name, args.length);
            if (message !== null)
                throw exprError('EXPR_OP_ARITY', message);
            return { kind: 'op', op: name, args };
        }
        return { kind: 'call', fn: name, args };
    }
    parsePrimary(allowLambda) {
        const token = this.peek();
        if (token.kind === 'number') {
            this.next();
            if (!NUMBER_LITERAL_RE.test(token.value)) {
                syntaxError(`Invalid number literal '${token.value}'.`);
            }
            const value = Number(token.value);
            if (!Number.isFinite(value))
                syntaxError(`Invalid number literal '${token.value}'.`);
            return { kind: 'literal', value: value === 0 ? 0 : value };
        }
        if (token.kind === 'string') {
            this.next();
            return { kind: 'literal', value: token.value };
        }
        if (token.kind === 'ident') {
            if (token.value === 'true') {
                this.next();
                return { kind: 'literal', value: true };
            }
            if (token.value === 'false') {
                this.next();
                return { kind: 'literal', value: false };
            }
            if (token.value === 'null') {
                this.next();
                return { kind: 'literal', value: null };
            }
            if (FORBIDDEN_KEYWORDS.has(token.value)) {
                syntaxError(`Keyword '${token.value}' is not part of the text grammar.`);
            }
            if (this.isCallAt(0))
                return this.parseCall();
            this.next();
            return { kind: 'identPath', base: token.value, accessors: [], optional: false };
        }
        if (token.kind === 'sigil') {
            this.next();
            return { kind: 'identPath', base: token.value, accessors: [], optional: false };
        }
        if (token.kind === 'punct' && token.value === '(') {
            this.next();
            const inner = this.parseExpression(allowLambda);
            this.expectPunct(')');
            return inner;
        }
        if (token.kind === 'punct' && token.value === '[') {
            syntaxError('Array literals are not part of the text grammar.');
        }
        return syntaxError(`Unexpected token '${token.value === '' ? 'end of input' : token.value}'.`);
    }
    parsePostfixEntry(allowLambda) {
        const primary = this.parsePrimary(allowLambda);
        return this.parsePostfix(primary);
    }
}
function canonicalize(node, ctx) {
    switch (node.kind) {
        case 'literal':
            return { kind: 'literal', value: node.value };
        case 'identPath':
            return canonicalizePath(node, ctx);
        case 'op':
            return {
                kind: 'op',
                op: node.op,
                args: node.args.map((arg) => canonicalize(arg, ctx)),
            };
        case 'if':
            return {
                kind: 'if',
                test: canonicalize(node.test, ctx),
                then: canonicalize(node.then, ctx),
                else: canonicalize(node.else, ctx),
            };
        case 'call':
            return canonicalizeCall(node, ctx);
        case 'lambda':
            syntaxError('Lambdas are only valid as arguments to higher-order builtins; first-class lambdas are not supported.');
    }
}
function canonicalizeCall(node, ctx) {
    const signature = Object.hasOwn(HIGHER_ORDER_SIGNATURES, node.fn)
        ? HIGHER_ORDER_SIGNATURES[node.fn]
        : undefined;
    const args = [];
    for (let i = 0; i < node.args.length; i += 1) {
        const arg = node.args[i];
        if (arg === undefined)
            continue;
        if (signature !== undefined &&
            i === LAMBDA_ARGUMENT_INDEX &&
            arg.kind === 'lambda') {
            args.push(canonicalizeLambda(arg, signature, ctx));
            continue;
        }
        args.push(canonicalize(arg, ctx));
    }
    return { kind: 'call', fn: node.fn, args };
}
function canonicalizeLambda(lambda, signature, ctx) {
    const newDepth = ctx.lambdaDepth + 1;
    if (newDepth > MAX_LAMBDA_DEPTH) {
        throw exprError('EXPR_TEXT_LAMBDA_DEPTH', `Lambda nesting depth ${String(newDepth)} exceeds maximum depth ${String(MAX_LAMBDA_DEPTH)}.`);
    }
    const count = lambda.params.length;
    if (count < signature.minParams || count > signature.maxParams) {
        const expected = signature.minParams === signature.maxParams
            ? String(signature.minParams)
            : `${String(signature.minParams)}..${String(signature.maxParams)}`;
        throw exprError('EXPR_CALL_ARG_TYPE', `${signature.name} lambda expects ${expected} parameter(s), got ${String(count)}.`);
    }
    const env = new Map();
    if (newDepth > 1 && ctx.primaryParam !== undefined) {
        env.set(ctx.primaryParam, { root: '$parent', baseAccessors: [] });
    }
    for (let i = 0; i < lambda.params.length; i += 1) {
        const param = lambda.params[i];
        const binding = signature.paramBindings[i];
        if (param === undefined || binding === undefined)
            continue;
        env.set(param, binding);
    }
    const primaryParam = lambda.params[signature.primaryIndex];
    const bodyCtx = {
        env,
        lambdaDepth: newDepth,
        primaryParam,
    };
    return canonicalize(lambda.body, bodyCtx);
}
function canonicalizePath(node, ctx) {
    let root;
    let baseAccessors = [];
    if (node.base.startsWith('$')) {
        if (node.base === '$index') {
            pathMalformed("'$index' is only usable as a bracket index, not as a path root.");
        }
        if (node.base === '$self' || node.base === '$parent' || node.base === '$root') {
            root = node.base;
        }
        else {
            pathMalformed(`Unknown path root '${node.base}'.`);
        }
    }
    else {
        const binding = ctx.env.get(node.base);
        if (binding !== undefined) {
            root = binding.root;
            baseAccessors = binding.baseAccessors;
        }
        else if (PATH_ROOTS.has(node.base)) {
            root = node.base;
        }
        else {
            pathMalformed(`Unknown path root '${node.base}'.`);
        }
    }
    const accessors = [...baseAccessors, ...node.accessors];
    let path = root;
    for (const accessor of accessors) {
        if (accessor.kind === 'property') {
            if (FORBIDDEN_SEGMENTS.has(accessor.name)) {
                pathMalformed(`Forbidden property segment '${accessor.name}'.`);
            }
            path += `.${accessor.name}`;
        }
        else {
            path += `[${String(accessor.value)}]`;
        }
    }
    const out = { kind: 'path', path };
    if (node.optional)
        out.optional = true;
    return out;
}
function astDepth(node, depth) {
    switch (node.kind) {
        case 'literal':
        case 'path':
            return depth;
        case 'op':
        case 'call': {
            let max = depth;
            for (const arg of node.args) {
                const childDepth = astDepth(arg, depth + 1);
                if (childDepth > max)
                    max = childDepth;
            }
            return max;
        }
        case 'if': {
            let max = depth;
            const children = [node.test, node.then, node.else];
            for (const child of children) {
                const childDepth = astDepth(child, depth + 1);
                if (childDepth > max)
                    max = childDepth;
            }
            return max;
        }
    }
}
export function parseExpressionText(text, options = {}) {
    if (typeof text !== 'string') {
        syntaxError('Expression text must be a string.');
    }
    const maxLength = typeof options.maxLength === 'number' &&
        Number.isFinite(options.maxLength) &&
        options.maxLength >= 0
        ? options.maxLength
        : TEXT_EXPRESSION_MAX_LENGTH;
    if (text.length > maxLength) {
        throw exprError('EXPR_TEXT_TOO_LONG', `Expression text length ${String(text.length)} exceeds the maximum of ${String(maxLength)} UTF-16 code units.`);
    }
    const tokens = tokenize(text);
    const parser = new Parser(tokens);
    const internal = parser.parseRoot();
    const canonical = canonicalize(internal, {
        env: new Map(),
        lambdaDepth: 0,
        primaryParam: undefined,
    });
    const depth = astDepth(canonical, 0);
    if (depth > EXPR_MAX_DEPTH) {
        throw exprError('EXPR_TEXT_TOO_LONG', `Canonical expression AST depth ${String(depth)} exceeds the maximum of ${String(EXPR_MAX_DEPTH)}.`);
    }
    return canonical;
}
