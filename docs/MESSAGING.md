# Telegram and Slack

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

## Notes

- One link per chat. `/start <CODE>` again to move a chat to another account.
- The bot runs turns serially per bot, so a busy chat may take a moment to reply.
- Files and images from chat apps are not forwarded yet; text only.
