/**
 * Defines an own enumerable data property without invoking the `__proto__` setter.
 * Use for every object copy/assembly loop whose keys come from untrusted JSON.
 */
export function defineOwn(target, key, value) {
    Object.defineProperty(target, key, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
    });
}
