# MCP tools

The agent can use tools from any [Model Context Protocol](https://modelcontextprotocol.io)
server you configure. Only stdio servers are supported (the server is started as a
child process of the bot server).

## Configure

Create `data/mcp.json` (or point `MCP_CONFIG` at a file elsewhere):

```json
{
  "servers": {
    "files": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/home/me/work"]
    },
    "notes": {
      "command": "node",
      "args": ["/opt/my-mcp-server/index.js"],
      "env": { "API_KEY": "..." },
      "cwd": "/opt/my-mcp-server"
    }
  }
}
```

- `command` (required), `args`, `env`, `cwd`, and `disabled: true` per server.
- Restart nothing: the config is read on the next agent turn.
- Each tool appears as `mcp__<server>__<tool>`, e.g. `mcp__files__read_file`.

## Notes

- MCP servers inherit the bot server's environment (they are trusted programs
  you install yourself), so keep secrets out of `env` unless the server needs them.
- A server's tools are listed once per process; if a server crashes it is
  restarted on next use.
- MCP tools are allowed without an approval card, like the bot's own tools.
