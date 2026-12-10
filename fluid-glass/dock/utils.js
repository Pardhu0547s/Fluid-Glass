'use strict';

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

// Generated stylesheets live in the user's private runtime directory
// (/run/user/<uid>), not the shared /tmp where other users could read or
// replace them.
export const tempPath = (path) => {
  const dir = GLib.build_filenamev([GLib.get_user_runtime_dir(), 'fluid-glass']);
  GLib.mkdir_with_parents(dir, 0o700);
  return GLib.build_filenamev([dir, path]);
};

export const get_distance_sqr = (pos1, pos2) => {
  let a = pos1[0] - pos2[0];
  let b = pos1[1] - pos2[1];
  return a * a + b * b;
};

export const isOverlapRect = (r1, r2) => {
  let [r1x, r1y, r1w, r1h] = r1;
  let [r2x, r2y, r2w, r2h] = r2;
  if (
    r1x + r1w >= r2x &&
    r1x <= r2x + r2w &&
    r1y + r1h >= r2y &&
    r1y <= r2y + r2h
  ) {
    return true;
  }
  return false;
};

export const isInRect = (r, p, pad) => {
  let [x1, y1, w, h] = r;
  let x2 = x1 + w;
  let y2 = y1 + h;
  let [px, py] = p;
  return px + pad >= x1 && px - pad < x2 && py + pad >= y1 && py - pad < y2;
};

export const trySpawnCommandLine = function (cmd) {
  return new Promise((resolve, reject) => {
    try {
      GLib.spawn_command_line_async(cmd);
      resolve();
    } catch (err) {
      reject(err);
    }
  });
};

export const loadFile = function (fn) {
  return new Promise((resolve, reject) => {
    if (typeof fn == 'string') {
      fn = Gio.File.new_for_path(fn);
    }
    if (fn.query_exists(null)) {
      fn.load_contents_async(null, (f, res) => {
        let [ok, contents] = f.load_contents_finish(res);
        if (!ok) {
          reject('unable to load file');
        }
        const decoder = new TextDecoder();
        let contentsString = decoder.decode(contents);
        resolve(contentsString);
      });
    } else {
      reject('file not found');
    }
  });
};

// Quote one argument for a .desktop Exec line. Desktop files have two escape
// layers (Desktop Entry spec, "Exec key"): the Exec quoting rule (wrap in
// double quotes, backslash-escape " ` $ \) is applied first, then the key
// file string rule doubles every backslash. A literal % is written %%.
export function execArg(value) {
  const quoted = String(value)
    .replace(/[\\"`$]/g, (c) => `\\${c}`)
    .replace(/%/g, '%%');
  return `"${quoted.replace(/\\/g, '\\\\')}"`;
}
