// Bundles the Node server and CLI into dist-server/ (no node_modules needed at runtime).
import { build } from 'esbuild';
import { serverBuildOptions } from './server-build-options.mjs';

await build(serverBuildOptions);
