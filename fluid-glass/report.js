// Report an error that the caller recovers from.
//
// Used instead of empty `catch {}` blocks so failures are visible in the
// journal (`journalctl --user -b | grep FluidGlass`). Each location is
// reported once per session, which keeps per-frame code from flooding the log.
//
// No imports on purpose: this module is shared by the shell process, the
// preferences window and the worker processes.

const reported = new Set();

export function reportError(where, error) {
    if (reported.has(where))
        return;
    reported.add(where);
    const detail = error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error);
    console.warn(`[FluidGlass] ${where}: ${detail}`);
}

