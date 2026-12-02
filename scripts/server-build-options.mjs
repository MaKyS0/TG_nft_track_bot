// esbuild options for the Node server bundle, shared by build-server.mjs and dev.mjs.
export const serverBuildOptions = {
  entryPoints: { node: 'src/server/node.ts', cli: 'src/server/cli.ts' },
  outdir: 'dist-server',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  legalComments: 'none',
  // some dependencies still call require() for Node built-ins
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'info',
};
