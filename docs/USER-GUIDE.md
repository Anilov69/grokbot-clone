# User guide: finding your way around

A one-page tour of the app at `http://localhost:8787`. No technical knowledge needed.

## The screen at a glance

```
+----------------+---------------------------+------------------+
|                |                           |                  |
|   Sidebar      |        Chat                |  Details panel   |
|  (your bots)   |  (talk to a bot here)      | (bot settings,   |
|                |                           |  computer, files)|
|                |                           |                  |
+----------------+---------------------------+------------------+
|              Message box (type here, press Enter)              |
+----------------------------------------------------------------+
```

- **Sidebar (left):** your list of bots. Each row is one bot with a tiny preview
  of its latest message. A dot shows what it is doing:
  - grey/blue dot: unread activity
  - animated dot: the bot is working
  - orange dot: the bot needs your answer

  Buttons at the top: **search** (magnifier), **new bot** (plus), and **collapse**
  the sidebar (the panel icon).
- **Chat (middle):** the conversation with the selected bot. Scroll up to read
  older messages.
- **Details panel (right):** everything about the selected bot: its settings,
  its computer screen, files it made, memory, and skills.
- **Message box (bottom):** type and press **Enter** to send. Shift+Enter starts
  a new line.

## The first things to do

1. **Create an account** on the sign-in screen (email and a password you choose).
2. Your first bot already exists. Click it in the sidebar.
3. Type a request in plain English, for example:
   > Make me a simple to-do web page and save it as a file.
4. Watch the chat: the bot shows what it is doing ("Using a tool…", "Working…").
5. If a card asks **Approve / Deny**, the bot wants to do something outside your
   own computer (like send an email). Read it, then choose.

## Making more bots
Click the **+** at the top of the sidebar. Give the bot:
- a **name**,
- **instructions** (how it should behave, in plain English: "You are my
  accountant. Be brief and always show numbers as a table."),
- optionally a **picture** and a different model.

Bots can talk to each other: in a group chat, write `@BotName` to address one.

## Where things live
- **Chats:** in the sidebar, grouped under each bot.
- **Files a bot made:** the "Library" section of the details panel. Pages the
  bot publishes become links like `http://localhost:8787/p/abc123`.
- **The bot's computer:** the screen view in the details panel. You can watch,
  and take over with mouse and keyboard when a bot is stuck.
- **Settings:** the gear / menu at the bottom of the sidebar (your account,
  connect apps, log out).
- **Scheduled tasks ("routines"):** the tasks area (list icon) shows recurring
  jobs, like "every morning, summarize my inbox". You can also just ask a bot:
  "Every day at 8, send me a summary."

## Talking instead of typing
Use the microphone button in the message box (dictation) or start a voice call
from the voice bar. A call runs the same bot, just spoken.

## Useful phrases to ask your bot
- "What can you do?" to see its tools.
- "Remember that my timezone is Africa/Kampala." (it keeps this for later chats)
- "Make a dashboard page of my tasks." (creates a shareable page)
- "Schedule a check-in every Monday at 9." (creates a routine)
- "Search my earlier chats for the invoice I mentioned." (it keeps history)

## Tips
- **Ctrl/Cmd + K** opens search.
- **Ctrl/Cmd + B** collapses the sidebar (more space on a phone).
- Bots work in the background: you can switch to another bot while one is busy.
- If a bot seems stuck, open its computer view, see what is on screen, and type
  a correction like "Stop, close that window and try the simpler page."
