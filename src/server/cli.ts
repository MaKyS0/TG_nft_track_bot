/**
 * Maintenance commands:
 *   node dist-server/cli.js migrate
 *   node dist-server/cli.js create-admin <email> [password]   (password from ADMIN_PASSWORD if omitted;
 *                                                             also resets the password of an existing owner
 *                                                             and signs that account out everywhere)
 *   node dist-server/cli.js disable-2fa <email>                (turns off two-step sign-in when the phone is lost;
 *                                                             also signs that account out everywhere)
 *   node dist-server/cli.js hash-password <password>           (prints a hash for manual SQL inserts)
 */
import { createAdmin, hashPassword, resetTwoFactor } from './auth';
import { createSql, migrate } from './db';
import { redact } from './log';

const [command, ...args] = process.argv.slice(2);

async function withDb<T>(fn: (sql: ReturnType<typeof createSql>) => Promise<T>): Promise<T> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const sql = createSql(url, 1);
  try {
    await migrate(sql);
    return await fn(sql);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

try {
  if (command === 'migrate') {
    await withDb(async () => console.log('migrations applied'));
  } else if (command === 'create-admin') {
    const [email, password = process.env.ADMIN_PASSWORD] = args;
    if (!email || !password || password.length < 8) throw new Error('usage: create-admin <email> <password of 8+ characters>');
    await withDb(async (sql) => {
      const id = await createAdmin(sql, email, password);
      await sql`delete from app.sessions where admin_id = ${id}`;
    });
    console.log(`owner account ready: ${email} (signed out on every device)`);
  } else if (command === 'disable-2fa') {
    const [email] = args;
    if (!email) throw new Error('usage: disable-2fa <email>');
    const found = await withDb((sql) => resetTwoFactor(sql, email));
    if (!found) throw new Error(`no owner account ${email}`);
    console.log(`two-step sign-in is off for ${email}; sign in with the password and turn it on again`);
  } else if (command === 'hash-password') {
    if (!args[0]) throw new Error('usage: hash-password <password>');
    console.log(await hashPassword(args[0]));
  } else {
    console.log('commands: migrate | create-admin <email> [password] | disable-2fa <email> | hash-password <password>');
    process.exitCode = command ? 1 : 0;
  }
} catch (e) {
  console.error(redact((e as Error).message));
  process.exitCode = 1;
}
