export const Linear = {
    easeNone: (t, b, c, d) => {
        return (c * t) / d + b;
    },
    easeIn: (t, b, c, d) => {
        return (c * t) / d + b;
    },
    easeOut: (t, b, c, d) => {
        return (c * t) / d + b;
    },
    easeInOut: (t, b, c, d) => {
        return (c * t) / d + b;
    },
};

export const Bounce = {
    easeIn: (t, b, c, d) => {
        return c - Bounce.easeOut(d - t, 0, c, d) + b;
    },

    easeOut: (t, b, c, d) => {
        if ((t /= d) < 1 / 2.75) {
            return c * (7.5625 * t * t) + b;
        } else if (t < 2 / 2.75) {
            let postFix = (t -= 1.5 / 2.75);
            return c * (7.5625 * postFix * t + 0.75) + b;
        } else if (t < 2.5 / 2.75) {
            let postFix = (t -= 2.25 / 2.75);
            return c * (7.5625 * postFix * t + 0.9375) + b;
        } else {
            let postFix = (t -= 2.625 / 2.75);
            return c * (7.5625 * postFix * t + 0.984375) + b;
        }
    },

    easeInOut: (t, b, c, d) => {
        if (t < d / 2) return Bounce.easeIn(t * 2, 0, c, d) * 0.5 + b;
        else return Bounce.easeOut(t * 2 - d, 0, c, d) * 0.5 + c * 0.5 + b;
    },
};

export const QuadraticEaseOut = function (p) {
    return -(p * (p - 2));
};

export const CubicEaseOut = function (p) {
    const f = p - 1;
    return f * f * f + 1;
};

export const BounceEaseOut = function (p) {
    if (p < 4 / 11) {
        return (121 * p * p) / 16;
    } else if (p < 8 / 11) {
        return (363 / 40) * p * p - (99 / 10) * p + 17 / 5;
    } else if (p < 9 / 10) {
        return (4356 / 361) * p * p - (35442 / 1805) * p + 16061 / 1805;
    } else {
        return (54 / 5) * p * p - (513 / 25) * p + 268 / 25;
    }
};

