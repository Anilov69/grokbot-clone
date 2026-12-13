/**
 * Notify plugin.
 *
 * Sends a short message to a Slack or Discord incoming webhook. The webhook URL
 * comes from the server environment (SLACK_WEBHOOK_URL or DISCORD_WEBHOOK_URL)
 * and is treated as a secret: it is never echoed, logged, or included in output.
 */
const TIMEOUT_MS = 15000;
const MAX_MESSAGE = 2000;

/** Pick the webhook for a service, or the only configured one. */
function webhookFor(service) {
  const slack = (process.env.SLACK_WEBHOOK_URL ?? '').trim();
  const discord = (process.env.DISCORD_WEBHOOK_URL ?? '').trim();
  const chosen = service || (slack && discord ? '' : slack ? 'slack' : discord ? 'discord' : '');
  if (!chosen) {
    if (slack && discord) throw new Error('both Slack and Discord webhooks are configured; pass service "slack" or "discord".');
    throw new Error('no webhook is configured. Set SLACK_WEBHOOK_URL or DISCORD_WEBHOOK_URL on the server.');
  }
  const url = chosen === 'slack' ? slack : discord;
  if (!url) throw new Error(`the ${chosen} webhook is not configured. Set ${chosen === 'slack' ? 'SLACK_WEBHOOK_URL' : 'DISCORD_WEBHOOK_URL'} on the server.`);
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`the ${chosen} webhook URL is not a valid URL.`);
  }
  if (!['https:', 'http:'].includes(parsed.protocol)) throw new Error(`the ${chosen} webhook URL must be http(s).`);
  return { service: chosen, url };
}

export const tools = [
  {
    name: 'send_message',
    description:
      'Send a short notification message to the Slack or Discord webhook configured on the server. The message is plain text; the user approves each call.',
    label: 'Sending a notification',
    needsApproval: true,
    parameters: {
      type: 'object',
      properties: {
        message: { type: 'string', description: `Message text, 1-${MAX_MESSAGE} characters.` },
        service: { type: 'string', enum: ['slack', 'discord'], description: 'Which webhook to use. Optional when only one is configured.' },
      },
      required: ['message'],
      additionalProperties: false,
    },
    run: async (args) => {
      try {
        const message = String(args.message ?? '').trim();
        if (!message) return { output: 'Notify: message is required.' };
        if (message.length > MAX_MESSAGE) return { output: `Notify: message must be ${MAX_MESSAGE} characters or fewer.` };
        if (args.service !== undefined && !['slack', 'discord'].includes(args.service)) {
          return { output: 'Notify: service must be "slack" or "discord".' };
        }
        const { service, url } = webhookFor(args.service);
        const payload = service === 'slack' ? { text: message } : { content: message };
        let res;
        try {
          res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'User-Agent': 'grokbot-notify-plugin' },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(TIMEOUT_MS),
          });
        } catch (e) {
          throw new Error(`could not reach the ${service} webhook (${e?.message ?? e}).`);
        }
        if (!res.ok) {
          let detail = '';
          try {
            const text = (await res.text()).slice(0, 200);
            if (text) detail = ` ${text.replace(/\s+/g, ' ')}`;
          } catch {
            // No readable error body.
          }
          throw new Error(`the ${service} webhook returned ${res.status}.${detail}`);
        }
        return { output: `Sent to ${service === 'slack' ? 'Slack' : 'Discord'}.`, summary: service };
      } catch (e) {
        return { output: `Notify: ${e?.message ?? e}` };
      }
    },
  },
];
