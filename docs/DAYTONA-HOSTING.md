# Hosting Grokbot on Daytona

Daytona (https://daytona.io) runs disposable Linux sandboxes in the cloud. Grokbot
is currently hosted there:

- **URL**: https://8787-c6e5ea01-54cb-40fc-968e-b2b7890c2d7a.daytonaproxy01.eu
- **Sandbox id**: `c6e5ea01-54cb-40fc-968e-b2b7890c2d7a`
- **Lifetime settings**: auto-stop off, auto-pause off, auto-archive off, auto-delete
  never, plus a restart loop, so it keeps running until you delete the sandbox.

## One-time setup

1. Get an API key at https://app.daytona.io (Settings → API keys).
2. On any machine:

   ```bash
   npm install @daytona/sdk
   DAYTONA_API_KEY=your-key node scripts/deploy-daytona.mjs
   ```

   It creates the sandbox, builds Grokbot and prints the public URL.

## Add your model key

The server starts without it, but a Bot can only answer once a model key is set.
Open the Daytona dashboard for the sandbox, start a terminal, and run:

```bash
cd /home/daytona/grokbot
sed -i 's|^LLM_API_KEY=.*|LLM_API_KEY=YOUR_KEY|' .env
pkill -f server/dist/index.js   # the restart loop brings it back with the new .env
```

`LLM_BASE_URL` and `LLM_MODEL` are in the same `.env` if you use a different provider.

## Update the hosted copy after new commits

In the sandbox terminal:

```bash
cd /home/daytona/grokbot && git pull && npm install && npm run build && pkill -f server/dist/index.js
```

Your data (database, files) lives in `/home/daytona/grokbot/data` and survives
updates. Copy it somewhere first if you want a backup.

## Notes

- The sandbox is a full Linux VM, so the free local computer runtime (Xvfb) works.
- The public URL is unauthenticated at the network level; Grokbot's own sign-in
  protects it.
- To stop paying for it, delete the sandbox in the Daytona dashboard (or
  `daytona.delete()` with its id).
