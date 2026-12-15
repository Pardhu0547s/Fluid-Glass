// The extension's one logging helper. Every line starts with [Fluid Glass].
//
//   log.debug(...)   only when "output-logs" (glass settings) is on
//   log.info(...)    always
//   log.warn(...)    always
//   log.error(...)   always; Error arguments are printed with their stack
//
//   reportError(where, e)          a warning, once per `where` (for code that
//                                  can fail repeatedly, e.g. on every change)
//   reportFrameLoopError(tag, e)   an error at most every 5 s per tag (for
//                                  code that runs every frame)
//
// `logger` is the same thing as an object, for code that is handed a logger
// (logger.log is debug-level, like the old Logger class).
//
// No imports: prefs.js and the login screen use this too.

const TAG = '[Fluid Glass]';
let debugEnabled = false;

// Where lines go. GJS's console methods are read-only, so tests replace this
// instead (setLogOutputForTests).
const consoleOutput = {
    log: (...args) => console.log(...args),
    warn: (...args) => console.warn(...args),
    error: (...args) => console.error(...args),
};
let out = consoleOutput;

export function setLogOutputForTests(output) {
    out = output ?? consoleOutput;
}

export function setDebugLogging(enabled) {
    debugEnabled = !!enabled;
}

function fmt(arg) {
    if (arg instanceof Error)
        return arg.stack ? `${arg.message}\n${arg.stack}` : arg.message;
    return arg;
}

export const log = {
    debug(...args) {
        if (debugEnabled)
            out.log(TAG, ...args.map(fmt));
    },
    info(...args) {
        out.log(TAG, ...args.map(fmt));
    },
    warn(...args) {
        out.warn(TAG, ...args.map(fmt));
    },
    error(...args) {
        out.error(TAG, ...args.map(fmt));
    },
};

export const logger = {
    get enabled() {
        return debugEnabled;
    },
    log: log.debug,
    debug: log.debug,
    warn: log.warn,
    error: log.error,
};

const reported = new Set();

export function reportError(where, error) {
    if (reported.has(where))
        return;
    reported.add(where);
    log.warn(`${where}:`, error instanceof Error ? error : String(error));
}

const frameLoopLastLogged = new Map();
const FRAME_LOOP_ERROR_LOG_INTERVAL_MS = 5000;

export function reportFrameLoopError(tag, error) {
    const now = Date.now();
    const last = frameLoopLastLogged.get(tag) ?? 0;
    if (now - last < FRAME_LOOP_ERROR_LOG_INTERVAL_MS)
        return;
    frameLoopLastLogged.set(tag, now);
    log.error(`exception in ${tag} frame sync:`, error);
}
