const reported = new Set();

export function reportError(where, error) {
    if (reported.has(where))
        return;
    reported.add(where);
    const detail = error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error);
    console.warn(`[FluidGlass] ${where}: ${detail}`);
}
