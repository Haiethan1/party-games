/* global setTimeout */
// Starts the PC stack's quick tunnel and prints its public address. Usage: pnpm tunnel [stop]
import { spawnSync } from 'node:child_process';

const fail = (r) => {
  console.error(r.error?.message || r.stderr || r.stdout || 'docker failed. Is Docker running?');
  process.exit(1);
};
const compose = (...args) =>
  spawnSync('docker', ['compose', '--profile', 'tunnel', ...args], { encoding: 'utf8' });

if (process.argv[2] === 'stop') {
  // rm, not stop: a removed container's old address cannot be mistaken for a live one later
  const stop = compose('rm', '-sf', 'tunnel');
  if (stop.status !== 0) fail(stop);
  console.log('Tunnel stopped. The old address no longer works.');
  process.exit(0);
}

compose('rm', '-sf', 'tunnel'); // a fresh container, so old logs cannot show a dead address
const up = compose('up', '-d');
if (up.status !== 0) fail(up);

for (let i = 0; i < 30; i++) {
  const logs = compose('logs', 'tunnel');
  // api.trycloudflare.com shows up in error lines and is not a tunnel address
  const urls = (logs.stdout + logs.stderr)
    .match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/g)
    ?.filter((u) => u !== 'https://api.trycloudflare.com');
  const url = urls?.at(-1); // the newest one, if the container restarted
  if (url) {
    console.log(`Public address (anyone with it can play): ${url}`);
    console.log('Stop publishing with: pnpm tunnel stop');
    process.exit(0);
  }
  await new Promise((resolve) => setTimeout(resolve, 2000));
}
console.error('No address after 60 s. Check: docker compose --profile tunnel logs tunnel');
process.exit(1);
