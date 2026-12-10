// Easing curves used by the dock animator.
//
// Linear/Bounce use the Penner signature (t, b, c, d): time, begin, change,
// duration. The *EaseOut functions map progress p in [0, 1] to [0, 1].

export const Linear = {
    easeNone: (t, b, c, d) => (c * t) / d + b,
};

export const Bounce = {
    easeOut: (t, b, c, d) => {
        t /= d;
        if (t < 1 / 2.75)
            return c * (7.5625 * t * t) + b;
        if (t < 2 / 2.75) {
            t -= 1.5 / 2.75;
            return c * (7.5625 * t * t + 0.75) + b;
        }
        if (t < 2.5 / 2.75) {
            t -= 2.25 / 2.75;
            return c * (7.5625 * t * t + 0.9375) + b;
        }
        t -= 2.625 / 2.75;
        return c * (7.5625 * t * t + 0.984375) + b;
    },
};

export const QuadraticEaseOut = p => -(p * (p - 2));

export const CubicEaseOut = p => {
    const f = p - 1;
    return f * f * f + 1;
};
