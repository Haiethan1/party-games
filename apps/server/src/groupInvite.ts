import { AuthService, type SqlExecutor } from '@party-games/platform';

/** An invite for the group with this name, making the group only if there is none. */
export async function inviteToGroup(
  db: SqlExecutor,
  name: string,
): Promise<{ groupId: string; invite: string }> {
  const auth = new AuthService(db);
  const found = await db.query<{ id: string }>(
    'SELECT id FROM groups WHERE name = $1 ORDER BY created_at LIMIT 1',
    [name.trim()],
  );
  const groupId = found.rows[0]?.id;
  if (groupId === undefined) return await auth.createGroup(name);
  return { groupId, invite: await auth.createInvite(groupId, null) };
}
