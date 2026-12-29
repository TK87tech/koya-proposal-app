// npm run local
// Starts the app on this computer with its own real Postgres database. Nothing leaves this computer:
// drafts and emails are simulated, and .env.local is not used for the database, the keys or the accounts.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const folder = join(root, '.local-db'), saved = join(folder, 'settings.json'), data = join(folder, 'data');
/** The database package prints a long technical notice on exit. It means nothing here. */
const quiet = () => { console.error = () => {}; };
mkdirSync(folder, { recursive: true });

const isFree = (port) => new Promise((ok) => { const s = createServer().once('error', () => ok(false)).listen(port, 'localhost', () => s.close(() => ok(true))); });
async function freePort(from) { for (let p = from; p < from + 50; p++) if (await isFree(p)) return p; throw new Error(`No free port from ${from}.`); }
const secret = (n) => randomBytes(n).toString('base64url');

// Made once on this computer and never uploaded, because .local-db is in .gitignore.
if (!existsSync(saved)) writeFileSync(saved, JSON.stringify({ database: secret(18), session: secret(36), sales: `sales-${secret(6)}`, approver: `approver-${secret(6)}` }, null, 2));
const mine = JSON.parse(readFileSync(saved, 'utf8'));

const dbPort = await freePort(54329), port = await freePort(Number(process.env.PORT) || 3000);
const db = new EmbeddedPostgres({ databaseDir: data, port: dbPort, user: 'postgres', password: mine.database, persistent: true, initdbFlags: ['--encoding=UTF8', '--locale=C'], postgresFlags: ['-c', 'listen_addresses=127.0.0.1'], onLog: () => {}, onError: () => {} });
console.log('Starting the local database. The first time takes a little longer.');
try {
  if (!existsSync(join(data, 'PG_VERSION'))) await db.initialise();
  await db.start();
} catch (e) {
  console.error(`The local database could not start${e ? `: ${e.message ?? e}` : ''}.\nIf the app is already running in another window, use that one, or stop it there with Ctrl+C first.`);
  quiet();
  process.exit(1);
}
const address = (name) => `postgres://postgres:${mine.database}@127.0.0.1:${dbPort}/${name}`;
async function query(name, sql) { const c = new pg.Client({ connectionString: address(name) }); await c.connect(); try { return (await c.query(sql)).rows; } finally { await c.end(); } }
if (!(await query('postgres', "select 1 from pg_database where datname = 'koya'")).length) await query('postgres', 'create database koya');
await query('koya', readFileSync(join(root, 'schema.sql'), 'utf8'));

const url = `http://localhost:${port}`;
const accounts = [['Salesperson', 'sales@example.com', mine.sales], ['Approver', 'approver@example.com', mine.approver]];
const app = spawn(process.execPath, [join(root, 'node_modules', 'next', 'dist', 'bin', 'next'), 'dev', '-H', 'localhost', '-p', String(port)], {
  stdio: ['ignore', 'pipe', 'inherit'],
  env: {
    ...process.env, NEXT_TELEMETRY_DISABLED: '1', DATABASE_URL: address('koya'), DATABASE_CA_CERT: '', SESSION_SECRET: mine.session, APP_URL: url, APP_TIMEZONE: 'Africa/Lagos',
    AI_MODE: 'fake', EMAIL_MODE: 'simulated', ANTHROPIC_API_KEY: '', GMAIL_USER: '', GMAIL_APP_PASSWORD: '', DAILY_GENERATION_LIMIT: '200', DAILY_EMAIL_LIMIT: '200', ALLOW_FAILURE_TESTS: 'true',
    DEMO_SALES_NAME: 'Sam Lee', DEMO_SALES_EMAIL: accounts[0][1], DEMO_SALES_PASSWORD: mine.sales, DEMO_APPROVER_NAME: 'Bola Ade', DEMO_APPROVER_EMAIL: accounts[1][1], DEMO_APPROVER_PASSWORD: mine.approver,
  },
});
let told = false;
app.stdout.on('data', (d) => {
  process.stdout.write(d);
  if (told || !/Ready/i.test(String(d))) return;
  told = true;
  console.log(`\n  Open this address in your browser:  ${url}\n\n${accounts.map(([who, mail, pass]) => `  ${who.padEnd(12)} ${mail.padEnd(22)} password: ${pass}`).join('\n')}\n\n  These accounts only work on this computer. Drafts and emails are simulated.\n  To stop, press Ctrl+C.\n`);
});
let stopping = false;
async function stop(code) { if (stopping) return; stopping = true; app.kill(); await db.stop().catch(() => {}); quiet(); process.exit(code); }
app.on('exit', (code) => stop(code ?? 0));
for (const s of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) process.on(s, () => stop(0));
