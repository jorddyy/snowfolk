import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { Plugin } from 'vite';

/**
 * Writes dist/sw.js after a build: a service worker that keeps a copy of every built file,
 * so the installed game also starts without internet. Its template is sw.template.js.
 */
export function offline(): Plugin {
  let out = 'dist';
  return {
    name: 'snowfolk-offline',
    apply: 'build',
    configResolved(config) {
      out = join(config.root, config.build.outDir);
    },
    closeBundle() {
      const files = readdirSync(out, { recursive: true, withFileTypes: true })
        .filter((f) => f.isFile() && f.name !== 'sw.js')
        .map((f) => relative(out, join(f.parentPath, f.name)).split(sep).join('/'))
        .sort();
      const hash = createHash('sha256');
      for (const f of files) hash.update(f).update(readFileSync(join(out, f)));
      const list = files.map((f) => (f === 'index.html' ? './' : f));
      const template = readFileSync(new URL('./sw.template.js', import.meta.url), 'utf8');
      const code = template.replace("'%VERSION%'", JSON.stringify(hash.digest('hex').slice(0, 12))).replace("'%FILES%'", JSON.stringify(list));
      writeFileSync(join(out, 'sw.js'), code);
    },
  };
}
