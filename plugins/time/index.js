/**
 * Example plugin: the current time in a timezone.
 * Copy this folder as a starting point for your own plugins.
 */
export const tools = [
  {
    name: 'now_in_zone',
    description: 'Get the current date and time in an IANA timezone, e.g. Africa/Kampala or America/New_York.',
    label: 'Checking the time',
    parameters: {
      type: 'object',
      properties: { timezone: { type: 'string', description: 'IANA timezone name.' } },
      required: ['timezone'],
      additionalProperties: false,
    },
    run: async (args) => {
      const timezone = String(args.timezone ?? 'UTC');
      let text;
      try {
        text = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, dateStyle: 'full', timeStyle: 'long' }).format(new Date());
      } catch {
        return { output: `Unknown timezone "${timezone}". Use an IANA name like Africa/Kampala.` };
      }
      return { output: `It is ${text}.`, summary: timezone };
    },
  },
];
