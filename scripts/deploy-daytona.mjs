// Deploy Grokbot to a Daytona sandbox (https://daytona.io).
//
//   npm install @daytona/sdk
//   DAYTONA_API_KEY=... node scripts/deploy-daytona.mjs
//
// Creates one always-on sandbox (no auto-stop/pause/archive), clones the repo,
// builds it, writes .env, starts the server under a restart loop and prints the
// public preview URL.
import { Daytona } from '@daytona/sdk';
import { randomBytes } from 'node:crypto';

const REPO = process.env.GROKBOT_REPO ?? 'https://github.com/Anilov69/grokbot-clone';
const DIR = '/home/daytona/grokbot';
const PORT = Number(process.env.PORT ?? 8787);

const daytona = new Daytona();
const sandbox = await daytona.create({ labels: { app: 'grokbot' }, autoStopInterval: 0, autoPauseInterval: 0 });
await sandbox.setAutoArchiveInterval(0);
console.log('sandbox:', sandbox.id);

async function run(cmd, timeout = 900) {
  const r = await sandbox.process.executeCommand(cmd, undefined, undefined, timeout);
  if (r.exitCode !== 0) throw new Error(`exit ${r.exitCode}: ${cmd}\n${r.result}`);
  return r.result;
}

await sandbox.setPublic(true);
const url = (await sandbox.getPreviewLink(PORT)).url;

console.log(await run(`git clone --depth 1 ${REPO} ${DIR}`));
console.log(await run(`cd ${DIR} && npm install --no-audit --no-fund 2>&1 | tail -3`, 1200));
console.log(await run(`cd ${DIR} && npm run build 2>&1 | tail -3`, 600));
await run(`cd ${DIR} && cat > .env <<'ENVEOF'
PORT=${PORT}
HOST=0.0.0.0
APP_URL=${url}
SERVER_URL=${url}
SESSION_SECRET=${randomBytes(32).toString('hex')}
LLM_BASE_URL=https://api.x.ai/v1
LLM_API_KEY=
LLM_MODEL=grok-4.7
LLM_API=auto
COMPUTER_RUNTIME=local
ENVEOF
echo written`);

// The server must outlive the command that starts it: a Daytona session plus a
// restart loop keeps it up (and brings it back if it ever crashes).
await sandbox.process.createSession('grokbot-keepalive');
await sandbox.process.executeSessionCommand('grokbot-keepalive', {
  command: `cd ${DIR} && nohup sh -c 'while true; do node --env-file=.env server/dist/index.js >> server.log 2>&1; sleep 3; done' > keepalive.log 2>&1`,
  runAsync: true,
});
await new Promise((r) => setTimeout(r, 8000));
console.log(await run(`curl -s -m 5 http://localhost:${PORT}/api/health`));
console.log('url:', url);
console.log('sandbox id:', sandbox.id);
console.log(`next: put your model key in ${DIR}/.env (LLM_API_KEY) and restart the server`);
