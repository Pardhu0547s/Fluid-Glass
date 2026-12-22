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
