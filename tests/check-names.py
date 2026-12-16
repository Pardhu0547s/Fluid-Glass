#!/usr/bin/env python3
"""Finds names a file uses but never imports or defines, when the name is
exported by one of the extension's own modules (e.g. calling reportError()
without importing it). Such a mistake only fails when that line runs, which
tests may never reach, so it is checked statically here."""
import glob, os, re, sys

ext = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), '..', 'fluid-glass')
files = glob.glob(os.path.join(ext, '**', '*.js'), recursive=True)

# Comments and string literals, matched in one left-to-right pass so that
# `//` inside a string (a URL) is not taken for a comment, nor a quote inside a
# comment for a string.
TOKENS = re.compile(r"/\*.*?\*/|//[^\n]*|'(?:\\.|[^'\\\n])*'|\"(?:\\.|[^\"\\\n])*\"|`(?:\\.|[^`\\])*`", re.S)


def strip(code):
    return TOKENS.sub(lambda m: '' if m.group(0).startswith('/') else "''", code)

exported = set()
for f in files:
    for m in re.finditer(r'^export\s+(?:async\s+)?(?:function\*?|class|const|let)\s+(\w+)', open(f).read(), re.M):
        exported.add(m.group(1))

bad = 0
for f in files:
    raw = open(f).read()
    code = strip(re.sub(r'^(?:import\s[^;]*|export\s*\{[^}]*\}[^;\n]*);', '', raw, flags=re.M | re.S))
    known = set(re.findall(r'\b(?:const|let|var|function\*?|class)\s+(\w+)', code))
    for m in re.findall(r'import\s*\{([^}]*)\}', raw):
        known |= {x.split(' as ')[-1].strip() for x in m.split(',') if x.strip()}
    known |= set(re.findall(r'import\s+(?:\*\s+as\s+)?(\w+)\s+from', raw))
    for m in re.findall(r'(?:const|let|var)\s*[\[{]([^\]}=]*)[\]}]\s*=', code):
        known |= {x.split(':')[-1].split('=')[0].strip().lstrip('.') for x in m.split(',')}
    params = set(re.findall(r'(\w+)\s*(?:=>|[,)])', code))
    # class fields and methods of the same name are the file's own
    known |= set(re.findall(r'^\s+(?:static\s+|async\s+|get\s+|set\s+)*(\w+)\s*(?:\([^)]*\)\s*\{|;|=)', code, re.M))
    for name in sorted(exported):
        if name in known or name in params:
            continue
        if re.search(r'(?<![.\w$])' + name + r'\b(?!\s*:)', code):
            print(f'{os.path.relpath(f, ext)}: uses {name} without importing it')
            bad += 1
# Methods called on `this` that nothing in the extension defines (e.g. a helper
# deleted while a caller in a shared base class still uses it). Every file
# counts, because methods are often added from other files (mixins,
# Object.assign, base classes).
defined = set()
for f in files:
    # Definitions are read with only comments removed: template literals with
    # ${...} can confuse strip() and hide the code after them.
    code = re.sub(r'//[^\n]*', '', re.sub(r'/\*.*?\*/', '', open(f).read(), flags=re.S))
    defined |= set(re.findall(r'^\s+(?:static\s+|async\s+|get\s+|set\s+)*(_\w+)\s*\(', code, re.M))
    defined |= set(re.findall(r'(_\w+)\s*[:=]', code))
for f in files:
    code = strip(open(f).read())
    for name in sorted(set(re.findall(r'\bthis\.(_\w+)\s*\(', code)) - defined):
        print(f'{os.path.relpath(f, ext)}: calls this.{name}() but nothing defines it')
        bad += 1
sys.exit(1 if bad else 0)
