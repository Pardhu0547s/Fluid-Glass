#!/usr/bin/env python3
"""Summarise a glass audit run (FG_TEST_AUDIT=1 with FG_TEST_SHOTS=<dir>).

    tests/audit-report.py <shell log> <shots dir>

For every surface: whether it got glass, how it opened, how far the glass
trailed the content, and how readable its text is. Text contrast is measured
against a screenshot taken with the text hidden: for each label, the contrast
between the text colour and the background behind it, both typical (median)
and at the worst spot (5th/95th percentile).
"""
import json
import warnings
import re
import sys

from PIL import Image

warnings.filterwarnings('ignore', category=DeprecationWarning)


def lum(rgb):
    def chan(c):
        c = c / 255.0
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    r, g, b = rgb[:3]
    return 0.2126 * chan(r) + 0.7152 * chan(g) + 0.0722 * chan(b)


def contrast(a, b):
    hi, lo = max(a, b), min(a, b)
    return (hi + 0.05) / (lo + 0.05)


def label_contrast(fg, bg, label):
    """Contrast of one label. The text colour is measured from the pixels that
    change when the text is hidden (so it is what is really drawn), the
    background from the screenshot without text."""
    x, y, w, h = label['x'], label['y'], label['w'], label['h']
    box = (max(0, x), max(0, y), max(1, x + w), max(1, y + h))
    back = [lum(p) for p in bg.crop(box).getdata()]
    front = [lum(p) for p in fg.crop(box).getdata()]
    if not back:
        return None
    diffs = [abs(f - b) for f, b in zip(front, back)]
    peak = max(diffs)
    if peak < 0.02:
        text = lum((label['r'], label['g'], label['b']))
    else:
        core = sorted(f for f, d in zip(front, diffs) if d >= peak * 0.6)
        text = core[len(core) // 2]
    back.sort()
    median = back[len(back) // 2]
    worst = back[int(len(back) * 0.95)] if text > median else back[int(len(back) * 0.05)]
    return contrast(text, median), contrast(text, worst)


def main(log_path, shots):
    log = open(log_path, errors='replace').read()
    audits = {}
    for m in re.finditer(r'AUDIT (\S.*?)\s+glass=(\S+)\s+motion=(.+?)(?: lag=([\d.]+)px)?$', log, re.M):
        audits[m.group(1).strip()] = (m.group(2), m.group(3), m.group(4))
    labels = {}
    for m in re.finditer(r'LABELS (\S+) (\[.*\])', log):
        labels[m.group(1)] = json.loads(m.group(2))

    print(f"{'surface':30} {'glass':8} {'motion':22} {'lag':>6}  {'text':>5} {'median':>7} {'worst':>6}  hard to read")
    for name, (glass, motion, lag) in audits.items():
        row = f"{name:30} {glass:8} {motion:22} {lag or '-':>6}"
        found = labels.get(name)
        if found:
            safe = re.sub(r'[^a-z0-9]+', '-', name, flags=re.I)
            try:
                bg = Image.open(f'{shots}/audit-{safe}.bg.png').convert('RGB')
                fg = Image.open(f'{shots}/audit-{safe}.png').convert('RGB')
            except OSError:
                bg = fg = None
            results = []
            for label in found:
                c = label_contrast(fg, bg, label) if bg else None
                if c:
                    results.append((c, label['text']))
            if results:
                med = min(c[0] for c, _ in results)
                worst = min(c[1] for c, _ in results)
                bad = [t for (m_, w_), t in results if m_ < 4.5 or w_ < 3.0]
                row += f"  {len(results):5} {med:7.1f} {worst:6.1f}  " + (', '.join(repr(t) for t in bad[:4]) + (' …' if len(bad) > 4 else '') if bad else 'none')
        print(row)


if __name__ == '__main__':
    main(*sys.argv[1:3])
