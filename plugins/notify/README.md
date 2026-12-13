# Notify plugin

Sends a short plain-text message to a Slack or Discord incoming webhook. The
webhook URL is read from the server environment and is never shown in output.

## Tools

| Tool | Writes? | What it does |
| --- | --- | --- |
| `send_message` | yes | Posts `message` (up to 2000 characters) to the configured webhook. Asks for approval each call. |

## Environment

- `SLACK_WEBHOOK_URL` - Slack incoming webhook URL.
- `DISCORD_WEBHOOK_URL` - Discord webhook URL.

Set one or both. If both are set, pass `service` to choose; if only one is set it
is used automatically. Create webhooks in Slack (Apps → Incoming Webhooks) or in
Discord (Channel settings → Integrations → Webhooks).

Treat these URLs like passwords: anyone with the URL can post to the channel.

## Example

```
plugin__notify__send_message { "message": "Build finished on main." }
plugin__notify__send_message { "message": "Deploy is done.", "service": "discord" }
```
