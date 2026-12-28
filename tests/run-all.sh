#!/usr/bin/env bash
# Run every check for the project.
#
#   tests/run-all.sh            all checks, including the headless GNOME Shell run
#   tests/run-all.sh --quick    skip the headless shell run (~2 minutes)
set -uo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
EXT="${REPO}/fluid-glass"
QUICK=false
[[ "${1:-}" == "--quick" ]] && QUICK=true

TMP="$(mktemp -d -t fluid-glass-checks.XXXXXX)"
trap 'rm -rf "${TMP}"' EXIT
failed=()
step() { printf '\n\033[1m== %s\033[0m\n' "$1"; }
run() {
    local name="$1"; shift
    if "$@"; then echo "PASS: ${name}"; else echo "FAIL: ${name}"; failed+=("${name}"); fi
}

# The headless shells are separate sandboxes that mostly wait, so they run side
# by side with the other checks (one after another on machines under 6 cores);
# their results are printed at the end.
declare -A shell_pid=()
CONTRAST_RUNS=("white,black-"{dark,light} "grey,browser-"{dark,light} "terminal,colors-"{dark,light})
start_shell() {
    local job="$1"; shift
    "$@" >"${TMP}/${job}.out" 2>&1 &
    shell_pid[${job}]=$!
    (( $(nproc) >= 6 )) || wait "${shell_pid[${job}]}"
}
if ! ${QUICK}; then
    start_shell stress env FG_TEST_PART=stress "${REPO}/tests/run-headless.sh" 30
    start_shell ui env FG_TEST_PART=ui "${REPO}/tests/run-headless.sh" 30
    for contrast in "${CONTRAST_RUNS[@]}"; do
        start_shell "contrast-${contrast}" env FG_TEST_PART=contrast FG_TEST_BACKDROPS="${contrast%-*}" FG_TEST_STYLE="${contrast#*-}" "${REPO}/tests/run-headless.sh" 30
    done
    start_shell audit env FG_TEST_AUDIT=1 FG_TEST_UBUNTU=1 "${REPO}/tests/run-headless.sh" 200
    start_shell login "${REPO}/tests/run-login-screen.sh"
fi

step "JavaScript syntax"
syntax() {
    local bad=0 f
    while IFS= read -r -d '' f; do
        node --experimental-default-type=module --check "$f" 2>"${TMP}/err" || { echo "  ${f#"${REPO}/"}"; head -3 "${TMP}/err"; bad=1; }
    done < <(find "${EXT}" "${REPO}/tests" -name '*.js' -print0)
    return "${bad}"
}
if command -v node >/dev/null; then run "syntax" syntax; else echo "SKIP: node not installed"; fi

step "Imports and runtime assets resolve (source tree)"
command -v node >/dev/null && run "imports (source)" node "${REPO}/tests/check-imports.mjs" "${EXT}"

step "Names used without being imported"
run "names imported" python3 "${REPO}/tests/check-names.py" "${EXT}"

step "GSettings schemas"
run "schemas compile --strict" glib-compile-schemas --strict --targetdir="${TMP}" "${EXT}/schemas"

step "Shell scripts"
run "bash -n" bash -c "for f in '${REPO}'/*.sh '${REPO}'/scripts/*.sh '${EXT}'/login/*.sh '${REPO}'/tests/*.sh; do bash -n \"\$f\" || exit 1; done"

step "Linters (ESLint, ShellCheck)"
# ESLint comes from `npm ci` (package.json); ShellCheck from the system.
# Missing tools are skipped locally; CI sets FG_REQUIRE_LINT=1 to fail instead.
missing_lint() {
    if [[ "${FG_REQUIRE_LINT:-}" == "1" ]]; then echo "FAIL: $1 not installed"; failed+=("$1"); else echo "SKIP: $1 not installed ($2)"; fi
}
if [[ -x "${REPO}/node_modules/.bin/eslint" ]]; then
    run "eslint" bash -c "cd '${REPO}' && node_modules/.bin/eslint fluid-glass tests eslint.config.js"
else
    missing_lint "eslint" "run npm ci"
fi
if command -v shellcheck >/dev/null; then
    run "shellcheck" bash -c "cd '${REPO}' && shellcheck install.sh scripts/*.sh tests/*.sh fluid-glass/login/*.sh"
else
    missing_lint "shellcheck" "install the shellcheck package"
fi

step "Unit tests"
run "unit tests" env GSETTINGS_BACKEND=memory gjs -m "${REPO}/tests/unit.js"

step "Login screen snapshot (exportGreeterSnapshot, in a temporary config folder)"
mkdir -p "${TMP}/config" "${TMP}/shell-schemas"
glib-compile-schemas --strict --targetdir="${TMP}/shell-schemas" "${REPO}/tests/schemas"
run "greeter snapshot" env GSETTINGS_SCHEMA_DIR="${TMP}/shell-schemas" XDG_CONFIG_HOME="${TMP}/config" GSETTINGS_BACKEND=memory gjs -m "${REPO}/tests/greeter-snapshot.js"

step "Unit-test coverage (information, never fails)"
"${REPO}/tests/coverage.sh" "${TMP}/coverage" 2>/dev/null | grep '^Unit-test coverage' || echo "  (gjs coverage unavailable)"

step "Login screen sync (sync-gdm.sh in a throwaway root)"
run "login screen sync" "${REPO}/tests/run-gdm-sync.sh"

step "Extension package contains everything it imports"
package_check() {
    cp -r "${EXT}" "${TMP}/pkg-src"
    bash "${REPO}/scripts/pack-extension.sh" "${TMP}/pkg-src" >/dev/null || return 1
    mkdir "${TMP}/pkg" && (cd "${TMP}/pkg" && unzip -q "${TMP}"/pkg-src/*.shell-extension.zip) || return 1
    node "${REPO}/tests/check-imports.mjs" "${TMP}/pkg"
}
if command -v gnome-extensions >/dev/null && command -v node >/dev/null; then
    run "package completeness" package_check
else
    echo "SKIP: gnome-extensions or node not installed"
fi

if ! ${QUICK}; then
    for job in stress ui "${CONTRAST_RUNS[@]/#/contrast-}" audit login; do
        case "${job}" in
            stress) step "Headless GNOME Shell: settings stress and enable/disable cycles" ;;
            ui) step "Headless GNOME Shell: surfaces and features" ;;
            contrast-*) step "Measured text contrast on every surface over ${job#contrast-}" ;;
            audit) step "Glass and open animation on every surface" ;;
            login) step "Headless login screen (GDM mode)" ;;
        esac
        shell_result() {
            wait "${shell_pid[${job}]}"; local rc=$?
            case "${job}" in
                stress|ui|contrast-*) "${REPO}/tests/summarize.sh" "${REPO}/tests/last-run-${job//,/-}.log" ;;
                audit) grep -E 'AUDIT|FAIL' "${TMP}/audit.out" | sed 's/.*\[FG-TEST\] //' ;;
                login) (( rc == 0 )) || tail -20 "${TMP}/login.out" ;;
            esac
            return "${rc}"
        }
        run "headless ${job}" shell_result
    done
fi

echo
if (( ${#failed[@]} )); then
    echo "FAILED: ${failed[*]}"
    # On GitHub, name the failed checks on the run's summary page.
    [[ "${GITHUB_ACTIONS:-}" == "true" ]] && printf '::error title=Failed check::%s\n' "${failed[@]}"
    exit 1
fi
echo "All checks passed."
