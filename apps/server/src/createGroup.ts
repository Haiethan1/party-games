import { AuthService, createPgExecutor, migrate } from '@party-games/platform';

// Usage: DATABASE_URL=... pnpm --filter @party-games/server create-group "Group name"
// Prints an invite token (10 uses, 7 days). Share it as <site>/join/<token>.
const name = process.argv[2];
const url = process.env['DATABASE_URL']?.trim();
if (!name || !url) {
  console.error('Usage: DATABASE_URL=postgres://... create-group "<group name>"');
  process.exit(2);
}
const db = createPgExecutor(url, (err) => console.error('pg error:', err.message));
try {
  await migrate(db);
  const { groupId, invite } = await new AuthService(db).createGroup(name);
  console.log(`group ${groupId}\ninvite path: /join/${invite}`);
} finally {
  await db.close?.();
}
