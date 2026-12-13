# Plugins

Plugins add your own tools to Grokbot without touching its code. Each plugin is
a folder with a small manifest and a JavaScript module.

## Where plugins live

`plugins/` in the repository root (next to `server/` and `web/`), or the folder
named by `GROKBOT_PLUGINS_DIR`. Each subfolder is one plugin:

```
plugins/
  time/
    plugin.json
    index.js
```

## plugin.json

```json
{
  "name": "time",
  "title": "Time",
  "description": "Tells the current time in any timezone.",
  "version": "1.0.0",
  "main": "index.js"
}
```

- `name` must match the folder name.
- `title` and `description` are shown in Settings → Plugins and in the tool
  descriptions the model sees.
- `main` defaults to `index.js`.

## index.js

An ES module exporting a `tools` array (and optionally `deactivate()`):

```js
export const tools = [
  {
    name: 'now_in_zone',
    description: 'Get the current time in an IANA timezone.',
    label: 'Checking the time',        // shown in the chat while it runs
    needsApproval: false,              // true = the user approves each call
    parameters: {
      type: 'object',
      properties: { timezone: { type: 'string' } },
      required: ['timezone'],
      additionalProperties: false
    },
    // args matches the schema; ctx is { userId, botId }.
    // Return { output, summary? } (output: a string or a content array) or a string.
    run: async (args, ctx) => ({ output: `It is ${new Date().toLocaleString('en-GB', { timeZone: args.timezone })}.` })
  }
];

export async function deactivate() {
  // Optional cleanup, called on rescan.
}
