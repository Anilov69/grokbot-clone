# Importing an agent

You can bring an existing agent into Grokbot from a file, instead of retyping it.

## Formats

1. **Grokbot agent JSON** (recommended). An optional envelope plus the agent fields:

   ```json
   {
     "format": "grokbot.agent",
     "version": 1,
     "name": "Research Buddy",
     "label": "Research",
     "description": "Reads sources and writes briefs.",
     "instructions": "You are a meticulous research assistant...",
     "effort": "medium",
     "mode": "personal",
     "avatarShape": "blob",
     "avatarColor": "blue"
   }
   ```

2. **Bare JSON**: the same fields without `format`/`version`.
3. **Markdown** (`.md`): optional front matter, with the rest of the file as the instructions:

   ```md
   ---
   name: Research Buddy
   effort: high
   avatarColor: violet
   ---
   You are a meticulous research assistant...
   ```

   Without front matter, the file name becomes the bot name.

## Rules

- `name` is required (1-60 characters). Instructions are capped at 8000 characters.
- `effort` is one of `low`, `medium`, `high`, `xhigh`. `mode` is `personal` or `teammate`.
- `model` is accepted but ignored with a warning: the model is a provider setting shared by all your Bots.
- Identity fields (`id`, `isPrimary`, `hidden`, `parentBotId`, ...) are never imported.
- Files over 256 KB are rejected.
- A Bot with the same name already exists: you are asked before importing a duplicate.

## How to import

In the app, open **New Bot** and click **Import agent...**, then pick the file. In the API:

```bash
curl -X POST https://your-server/api/bots/import \
  -H 'Content-Type: application/json' \
  -H 'Cookie: <your session cookie>' \
  -d '{"filename":"research.md","content":"---\nname: Research\n---\nRead sources."}'
```
