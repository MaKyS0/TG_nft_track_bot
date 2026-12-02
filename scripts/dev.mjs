// Local development: the API (rebuilt and restarted on every change) plus the Vite dev server,
// which proxies /api to it. Open http://localhost:5173 (customers) and http://localhost:5173/admin/.
// DATABASE_URL defaults to a local Postgres database "cleaning_dev" (create it once: createdb cleaning_dev).
import { spawn } from 'node:child_process';
import { context } from 'esbuild';
import { serverBuildOptions } from './server-build-options.mjs';

const env = {
  ...process.env,
  PORT: '8787',
  DATABASE_URL: process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/cleaning_dev',
  ADMIN_EMAIL: process.env.ADMIN_EMAIL ?? 'owner@example.kz',
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD ?? 'dev-password-1',
};

let server;
function restart() {
  server?.kill();
  server = spawn(process.execPath, ['--enable-source-maps', 'dist-server/node.js'], { env, stdio: 'inherit' });
}

const ctx = await context({
  ...serverBuildOptions,
  logLevel: 'warning',
  plugins: [{ name: 'restart', setup: (b) => b.onEnd((r) => r.errors.length === 0 && restart()) }],
});
await ctx.watch();
const vite = spawn('npx', ['vite'], { stdio: 'inherit', env: process.env });

const stop = () => {
  server?.kill();
  vite.kill();
  void ctx.dispose().then(() => process.exit(0));
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
