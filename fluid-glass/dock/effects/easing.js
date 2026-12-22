// Easing curves for the dock's animations. The Linear and Bounce functions
// take (time, start, change, duration) and return the value at `time`; the
// others take progress from 0 to 1 and return eased progress from 0 to 1.
export const Linear = {
    easeNone: (time, start, change, duration) => {
        return (change * time) / duration + start;
    },
    easeIn: (time, start, change, duration) => {
        return (change * time) / duration + start;
    },
    easeOut: (time, start, change, duration) => {
        return (change * time) / duration + start;
    },
    easeInOut: (time, start, change, duration) => {
        return (change * time) / duration + start;
    },
};

export const Bounce = {
    easeIn: (time, start, change, duration) => {
        return change - Bounce.easeOut(duration - time, 0, change, duration) + start;
    },

    easeOut: (time, start, change, duration) => {
        if ((time /= duration) < 1 / 2.75) {
            return change * (7.5625 * time * time) + start;
        } else if (time < 2 / 2.75) {
            let postFix = (time -= 1.5 / 2.75);
            return change * (7.5625 * postFix * time + 0.75) + start;
        } else if (time < 2.5 / 2.75) {
            let postFix = (time -= 2.25 / 2.75);
            return change * (7.5625 * postFix * time + 0.9375) + start;
        } else {
            let postFix = (time -= 2.625 / 2.75);
            return change * (7.5625 * postFix * time + 0.984375) + start;
        }
    },

    easeInOut: (time, start, change, duration) => {
        if (time < duration / 2) return Bounce.easeIn(time * 2, 0, change, duration) * 0.5 + start;
        else return Bounce.easeOut(time * 2 - duration, 0, change, duration) * 0.5 + change * 0.5 + start;
    },
};

export const QuadraticEaseOut = function (progress) {
    return -(progress * (progress - 2));
};

export const CubicEaseOut = function (progress) {
    const shifted = progress - 1;
    return shifted * shifted * shifted + 1;
};

export const BounceEaseOut = function (progress) {
    if (progress < 4 / 11) {
        return (121 * progress * progress) / 16;
    } else if (progress < 8 / 11) {
        return (363 / 40) * progress * progress - (99 / 10) * progress + 17 / 5;
    } else if (progress < 9 / 10) {
        return (4356 / 361) * progress * progress - (35442 / 1805) * progress + 16061 / 1805;
    } else {
        return (54 / 5) * progress * progress - (513 / 25) * progress + 268 / 25;
    }
};

