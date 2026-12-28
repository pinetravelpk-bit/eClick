/**
 * Grants, removes or lists platform administrators: the people who run the installation and can see
 * every organization's plan and invoices in /admin. This can only be done here, on the server.
 *
 *   npm run admin -- grant someone@example.com
 *   npm run admin -- revoke someone@example.com
 *   npm run admin -- list
 *
 * The person must already have an account. In production they also need two-step sign-in switched on
 * before /admin opens for them.
 */
import { closeDb } from '../src/server/db/client';
import { listPlatformAdmins, setPlatformAdmin } from '../src/server/platform';

async function main() {
  const [command, email] = process.argv.slice(2);
  if (command === 'list') {
    const admins = await listPlatformAdmins();
    if (!admins.length) console.log('There are no platform administrators.');
    for (const admin of admins) console.log(`${admin.email}  (${admin.name})  two-step sign-in: ${admin.twoFactor ? 'on' : 'OFF'}`);
    return;
  }
  if ((command !== 'grant' && command !== 'revoke') || !email) {
    console.log('Usage: npm run admin -- grant <email> | revoke <email> | list');
    process.exitCode = 1;
    return;
  }
  const user = await setPlatformAdmin(email, command === 'grant');
  if (!user) {
    console.log(`No account uses ${email}. The person has to register first.`);
    process.exitCode = 1;
    return;
  }
  console.log(command === 'grant' ? `${user.email} is now a platform administrator.` : `${user.email} is no longer a platform administrator.`);
  if (command === 'grant' && !user.twoFactor) console.log('Note: this account has two-step sign-in OFF. In production /admin stays closed for it until that is switched on (Settings → Sign-in security).');
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
