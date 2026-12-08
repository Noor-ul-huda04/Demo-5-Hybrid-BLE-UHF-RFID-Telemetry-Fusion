import { existsSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { DatabaseSync } from 'node:sqlite';
import { Writable } from 'node:stream';
import { hashPasswordScrypt } from '../server/ml/password.ts';

async function resetPassword(): Promise<void> {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email || process.argv.length !== 3) {
    throw new Error('Usage: npm run reset-admin-password -- <admin-email>');
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('Run this command in an interactive terminal to enter the password privately.');
  }

  const databasePath = path.resolve(process.env.DATA_DIR || 'data', 'demo5_telemetry.db');
  if (!existsSync(databasePath)) {
    throw new Error('Local SQLite database not found. Run this command in the app folder with the same DATA_DIR as the server.');
  }

  const lookup = new DatabaseSync(databasePath, { readOnly: true });
  let operator: { operatorId: string } | undefined;
  try {
    lookup.exec('PRAGMA busy_timeout = 5000');
    operator = lookup.prepare(`
      SELECT operator_id AS operatorId FROM ml_operators
      WHERE email = ? AND role = 'ADMIN' AND password_hash IS NOT NULL
    `).get(email) as { operatorId: string } | undefined;
  } finally {
    lookup.close();
  }
  if (!operator) throw new Error('No local Admin account matched that email.');

  const input = createInterface({
    input: process.stdin,
    output: new Writable({ write(_chunk, _encoding, done) { done(); } }),
    terminal: true,
    historySize: 0,
  });
  const cancel = new AbortController();
  input.once('SIGINT', () => cancel.abort());
  let password: string;
  try {
    process.stdout.write('New password (input hidden): ');
    password = await input.question('', { signal: cancel.signal });
    process.stdout.write('\n');
    if (password.length < 6) throw new Error('The password must be at least 6 characters.');
    process.stdout.write('Confirm new password (input hidden): ');
    const confirmation = await input.question('', { signal: cancel.signal });
    process.stdout.write('\n');
    if (password !== confirmation) throw new Error('The passwords did not match.');
  } finally {
    input.close();
  }

  const passwordHash = hashPasswordScrypt(password);
  const db = new DatabaseSync(databasePath);
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    db.exec('BEGIN IMMEDIATE');
    try {
      const updated = db.prepare(`
        UPDATE ml_operators SET password_hash = ?, updated_at = ?
        WHERE operator_id = ? AND email = ? AND role = 'ADMIN' AND password_hash IS NOT NULL
      `).run(passwordHash, new Date().toISOString(), operator.operatorId, email);
      if (updated.changes !== 1) throw new Error('The local Admin account could no longer be updated.');
      db.prepare('DELETE FROM ml_sessions WHERE operator_id = ?').run(operator.operatorId);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  } finally {
    db.close();
  }
  console.log(`Password reset for ${email}. Previous sessions for this account were signed out.`);
}

resetPassword().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Password reset failed.');
  process.exitCode = 1;
});
