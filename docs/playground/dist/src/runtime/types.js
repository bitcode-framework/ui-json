/** Creates a fresh abort controller (signal + abort) without ambient globals. */
export function createAbortController() {
    const listeners = [];
    let aborted = false;
    const signal = {
        get aborted() { return aborted; },
        addEventListener(_type, listener) { if (!aborted)
            listeners.push(listener); },
        removeEventListener(_type, listener) {
            const index = listeners.indexOf(listener);
            if (index >= 0)
                listeners.splice(index, 1);
        },
    };
    return {
        signal,
        abort() {
            if (aborted)
                return;
            aborted = true;
            for (const listener of [...listeners])
                listener();
        },
    };
}
