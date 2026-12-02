// Bundles our API code for Supabase Edge Functions (Deno) into supabase/functions/api/index.js.
// Third-party packages stay as pinned npm: imports that Supabase resolves at deploy time, so the
// uploaded file is only our own code. Any node: import fails the build: the edge code is Web APIs only.
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

const version = (pkg) => JSON.parse(readFileSync(`node_modules/${pkg}/package.json`, 'utf8')).version;
const NPM = { hono: version('hono'), zod: version('zod'), postgres: version('postgres'), 'hash-wasm': version('hash-wasm') };
const PACKAGE = /^(hono|zod|postgres|hash-wasm)(\/.*)?$/;

await build({
  entryPoints: ['src/server/deno.ts'],
  outfile: 'supabase/functions/api/index.js',
  bundle: true,
  platform: 'neutral',
  format: 'esm',
  target: 'es2022',
  minify: true,
  legalComments: 'none',
  plugins: [
    {
      name: 'npm-specifiers',
      setup(b) {
        b.onResolve({ filter: PACKAGE }, (args) => {
          const [, pkg, sub = ''] = PACKAGE.exec(args.path);
          return { path: `npm:${pkg}@${NPM[pkg]}${sub}`, external: true };
        });
        b.onResolve({ filter: /^node:/ }, (args) => {
          throw new Error(`${args.importer} imports ${args.path}: the edge build must use Web APIs only`);
        });
      },
    },
  ],
  logLevel: 'info',
});
