import { AuthService, createPgExecutor, migrate } from '@party-games/platform';

// Usage: DATABASE_URL=... node --import tsx src/resetPassword.ts "Username"
// Prints a temporary password; the player changes it in the app.
const name = process.argv[2];
const url = process.env['DATABASE_URL']?.trim();
if (!name || !url) {
  console.error('Usage: DATABASE_URL=postgres://... reset-password "<username>"');
  process.exit(2);
}
const db = createPgExecutor(url, (err) => console.error('pg error:', err.message));
try {
  await migrate(db);
  const password = await new AuthService(db).resetPassword(name);
  if (password === null) {
    console.error(`No account named "${name}"`);
    process.exitCode = 1;
  } else {
    console.log(`temporary password: ${password}`);
  }
} finally {
  await db.close?.();
}
