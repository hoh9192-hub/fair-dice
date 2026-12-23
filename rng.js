// All randomness in this extension comes from randomInt() below.
export function randomInt(min, max) {
    if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) ||
        max < min || max - min >= 2 ** 32) {
        throw new RangeError('Invalid range');
    }
    const size = max - min + 1;
    const limit = Math.floor(2 ** 32 / size) * size;
    const buf = new Uint32Array(1);
    do {
        crypto.getRandomValues(buf); // operating system secure generator
    } while (buf[0] >= limit); // discard to avoid bias
    return min + (buf[0] % size);
}

// Accepts "d20", "2d6+3", "1-100", "37 512", "-5 to 5"
export function parseSpec(text) {
    const s = String(text).trim().toLowerCase();
    let m = s.match(/^(\d*)\s*d\s*(\d+)\s*(?:([+-])\s*(\d+))?$/);
    if (m) {
        const count = Number(m[1] || 1);
        const sides = Number(m[2]);
        const mod = m[3] ? Number(m[3] + m[4]) : 0;
        if (count < 1 || count > 100 || sides < 2 || sides > 1000000 ||
            Math.abs(mod) > 1000000) {
            throw new RangeError('Dice out of limits');
        }
        const tail = mod ? (mod > 0 ? '+' : '') + mod : '';
        return { type: 'dice', count, sides, mod, label: `${count}d${sides}${tail}` };
    }
    m = s.match(/^(-?\d+)(?:\s*(?:to|\.\.|-)\s*|\s+)(-?\d+)$/);
    if (m) {
        const min = Number(m[1]);
        const max = Number(m[2]);
        if (Math.abs(min) > 1e9 || Math.abs(max) > 1e9 || max < min) {
            throw new RangeError('Range out of limits (min must not exceed max)');
        }
        return { type: 'range', min, max, label: `${min} to ${max}` };
    }
    throw new Error('Use a range like 1-100 or dice like 2d6+3');
}

export function rollSpec(spec) {
    if (spec.type === 'range') {
        const total = randomInt(spec.min, spec.max);
        return { total, parts: [total] };
    }
    const parts = Array.from({ length: spec.count }, () => randomInt(1, spec.sides));
    return { total: parts.reduce((a, b) => a + b, spec.mod), parts };
}
