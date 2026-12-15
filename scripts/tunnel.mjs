/* global setTimeout */
// Starts the PC stack's quick tunnel and prints its public address. Usage: pnpm tunnel [stop]
import { spawnSync } from 'node:child_process';

const compose = (...args) =>
  spawnSync('docker', ['compose', '--profile', 'tunnel', ...args], { encoding: 'utf8' });

if (process.argv[2] === 'stop') {
  compose('stop', 'tunnel');
  console.log('Tunnel stopped. The old address no longer works.');
  process.exit(0);
}

const up = compose('up', '-d');
if (up.status !== 0) {
  console.error(up.stderr || up.stdout);
  process.exit(1);
}

for (let i = 0; i < 30; i++) {
  const logs = compose('logs', 'tunnel');
  const url = (logs.stdout + logs.stderr).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0];
  if (url) {
    console.log(`Public address (anyone with it can play): ${url}`);
    console.log('Stop publishing with: pnpm tunnel stop');
    process.exit(0);
  }
  await new Promise((resolve) => setTimeout(resolve, 2000));
}
console.error('No address after 60 s. Check: docker compose --profile tunnel logs tunnel');
process.exit(1);
