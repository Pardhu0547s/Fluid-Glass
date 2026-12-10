// Verify every relative import / dynamic import / worker script reference in
// an extension tree resolves to a file inside that tree.
//
//   node tests/check-imports.mjs <extension-dir>
//
// Dependency-free on purpose (regex based), so it runs anywhere node does.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.argv[2] ?? 'fluid-glass');
const files = [];
(function walk(dir) {
    for (const e of fs.readdirSync(dir, {withFileTypes: true})) {
        const p = path.join(dir, e.name);
        if (e.isDirectory())
            walk(p);
        else if (p.endsWith('.js'))
            files.push(p);
    }
})(root);

const IMPORT = /(?:^|[\s;])(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|(?:^|[\s;])import\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/gm;
let problems = 0;
for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(IMPORT)) {
        const spec = m[1] ?? m[2] ?? m[3];
        if (!spec.startsWith('.'))
            continue;
        const target = path.resolve(path.dirname(file), spec);
        if (!fs.existsSync(target)) {
            problems++;
            console.log(`MISSING ${path.relative(root, file)} -> ${spec}`);
        }
    }
    // Files located from the extension root at runtime: shaders, workers…
    for (const m of src.matchAll(/`\$\{_?extension_?[pP]ath\}\/([^`$]+)`/g)) {
        if (!fs.existsSync(path.join(root, m[1]))) {
            problems++;
            console.log(`MISSING ASSET ${path.relative(root, file)} -> ${m[1]}`);
        }
    }
    const shaderList = src.match(/SHADER_FILES = \[([^\]]+)\]/);
    for (const name of shaderList?.[1].match(/'([^']+)'/g) ?? []) {
        if (!fs.existsSync(path.join(root, 'shaders', name.slice(1, -1)))) {
            problems++;
            console.log(`MISSING SHADER ${name}`);
        }
    }
}
console.log(`${files.length} modules checked, ${problems} unresolved import(s)`);
process.exit(problems ? 1 : 0);
