import { UserRoleSchema } from '@rayrecords/shared';
import { loadConfig } from '../config';
import { connectDatabase } from '../db/client';

/**
 * Changes the role of an existing user, without touching its password or its sessions.
 *   pnpm --filter @rayrecords/api set-role <username> <admin|user>
 *   docker compose exec api node dist/cli/set-role.js <username> <admin|user>
 */
async function main() {
  const [username, rawRole] = process.argv.slice(2);
  const role = UserRoleSchema.safeParse(rawRole);
  if (!username?.trim() || !role.success) {
    throw new Error(`Usage: set-role <username> <${UserRoleSchema.options.join('|')}>`);
  }

  const database = await connectDatabase(loadConfig());
  try {
    const result = await database.collections.users.updateOne(
      { username: username.trim() },
      { $set: { role: role.data } },
    );
    if (!result.matchedCount) throw new Error(`There is no user "${username}".`);
    console.log(`User "${username}" is now ${role.data}.`);
  } finally {
    await database.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
