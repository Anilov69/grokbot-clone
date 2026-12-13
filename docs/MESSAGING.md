# Telegram, Slack and Discord

Talk to your bot from a chat app. Incoming text becomes a normal user message;
the bot's replies are forwarded back to the same chat.

## Telegram

1. In Telegram, message **@BotFather**, send `/newbot`, pick a name, and copy the token.
2. On the server, add the token to `.env` and restart:

   ```bash
   echo 'TELEGRAM_BOT_TOKEN=123456:ABC...' >> /opt/grokbot/.env
   systemctl restart grokbot
   ```

3. Pair your chat. Either:
   - **Single-user server**: just send `/start` to your bot, or
   - **Any server**: call `POST /api/messaging/telegram/code` while signed in, then send
     `/start <CODE>` to the bot.

No public webhook is needed: the server long-polls Telegram (works behind any firewall).

## Slack

1. Create an app at <https://api.slack.com/apps> and add a **Bot** with the
   `chat:write`, `channels:history` and `im:history` scopes.
2. Under **Event Subscriptions**, set the Request URL to `https://YOUR-DOMAIN/api/slack/events`
   and subscribe to `message.channels` and `message.im`. Slack verifies the URL instantly.
3. Add to `.env` and restart:

   ```bash
   echo 'SLACK_BOT_TOKEN=xoxb-...' >> /opt/grokbot/.env
   echo 'SLACK_SIGNING_SECRET=...' >> /opt/grokbot/.env
   systemctl restart grokbot
   ```

4. Call `POST /api/messaging/slack/code` while signed in, then send `/start <CODE>` in the
   channel or DM where you want the bot.

Requests are authenticated with Slack's request signature (5-minute replay window),
not a cookie.

## Discord

1. Create a bot at <https://discord.com/developers/applications> (**New Application**
   → **Bot**), copy its token, and invite it to your server with the `bot` scope and
   the **Send Messages** and **Read Message History** permissions.
2. On the server, add the token and the channel it should work in (right-click a
   channel → **Copy Channel ID**, with Developer Mode on), and restart:

   ```bash
   echo 'DISCORD_BOT_TOKEN=...' >> /opt/grokbot/.env
   echo 'DISCORD_CHANNEL_ID=1234567890' >> /opt/grokbot/.env
   systemctl restart grokbot
   ```

3. Pair the channel: call `POST /api/messaging/discord/code` while signed in, then
   send `/start <CODE>` in that channel.

Discord has no simple long-poll, so the server checks that one channel every few
seconds over its REST API. Messages from bots (including your own) are ignored.

## Notes

- One link per chat. `/start <CODE>` again to move a chat to another account.
- The bot runs turns serially per bot, so a busy chat may take a moment to reply.
- Files and images from chat apps are not forwarded yet; text only.
