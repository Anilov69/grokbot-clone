# Beginner setup guide (Windows, Linux, Android)

This guide assumes you know nothing about servers. Follow the section for your
computer, top to bottom. Nothing here costs money except an AI key you get in
step 4.

**What you are setting up:** Grokbot is two pieces that run together on one
computer:
- a **server** (does the thinking and stores your chats), and
- a **web page** (the app you see) at `http://localhost:8787`.

You only install it on one machine. Your phone (Android) then opens it in the
browser from step "Android".

---

## Windows

### 1. Install Node.js
1. Go to https://nodejs.org and click the big **LTS** button.
2. Open the downloaded `.msi` file and click **Next** until it says **Install**.
3. When it finishes, click **Finish**.

### 2. Install Git
1. Go to https://git-scm.com/download/win and download **64-bit Git for Windows Setup**.
2. Run it, keep clicking **Next** (the defaults are fine) and click **Install**.

### 3. Open a terminal
Press the **Windows key**, type `powershell`, and press **Enter**. A blue window opens.
Paste each block of commands below and press **Enter**.

### 4. Get the app and install it
```powershell
cd $HOME
git clone https://github.com/Anilov69/grokbot-clone
cd grokbot-clone
npm install
```

### 5. Create your settings file
Download `.env.example` from the repository page, rename it to `.env`, and open it in
Notepad. Fill in at least:

```
LLM_API_KEY=your-key-here
SESSION_SECRET=any-long-random-words
```

(Optional) If you want your Bots to use apps like Gmail or Slack, also add
`COMPOSIO_API_KEY=your-composio-key`. Without it everything else works fine.

Where to get the keys:
- **LLM_API_KEY**: from https://console.x.ai (create an API key).
- **COMPOSIO_API_KEY** (optional): from https://app.composio.dev (settings, API keys).
- **SESSION_SECRET**: just type a long random phrase, e.g. `purple-otter-rain-42-mango-window`.

Save the file in the `grokbot-clone` folder.

### 6. Start it
```powershell
npm run build
npm start
```
You should see a line with `http://localhost:8787`.

### 7. Open it
Open your browser and go to **http://localhost:8787**. Create an account, then chat.

> **Note:** the "computer" feature (a bot controlling a desktop) needs Linux.
> On Windows everything else works. If you want that feature too, install
> [WSL2](https://learn.microsoft.com/windows/wsl/install) with Ubuntu and follow
> the Linux section inside it.

To stop the app: click in the PowerShell window and press **Ctrl + C**.

---

## Linux (Ubuntu)

If you have a server (VPS), connect to it first: on Windows use the built-in
**SSH** (`ssh user@your-server-ip`) or the **PuTTY** app.

### 1. Install Node.js and Git
```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs git
node --version
```
The last line should print `v22` or higher.

### 2. Get the app and install it
```bash
cd ~
git clone https://github.com/Anilov69/grokbot-clone
cd grokbot-clone
npm install
```

### 3. Create your settings file
```bash
cp .env.example .env
nano .env
```
Fill in `LLM_API_KEY` and `SESSION_SECRET` (see the Windows section for where to
get each). Add `COMPOSIO_API_KEY` too only if you want app connections. Save with **Ctrl + O**, **Enter**, then exit with
**Ctrl + X**.

### 4. Start it
```bash
npm run build
npm start
```
Open your browser at **http://localhost:8787** (on a VPS, replace `localhost`
with the server's IP address).

### 5. Optional: the "computer" feature (free)
Bots can control a desktop on the same machine. Install the packages once:
```bash
sudo apt install -y xvfb x11vnc openbox xdotool scrot imagemagick chromium xauth
```
Then in `.env` add:
```
COMPUTER_RUNTIME=local
```
and restart with `npm start`.

### 6. Keep it running after you disconnect (optional)
```bash
sudo npm install -g pm2
pm2 start "npm start" --name grokbot
pm2 save
```

---

## Android

Your phone is a **screen**, not the server: the app runs on your PC or VPS and the
phone opens it. Two ways:

### A. Browser (simplest)
1. Connect the phone to the same Wi-Fi as the computer running Grokbot.
2. Find the computer's local IP: on Windows run `ipconfig` and look for
   `IPv4 Address` (like `192.168.1.20`); on Linux run `hostname -I`.
3. In Chrome on the phone open `http://192.168.1.20:8787`.

If it does not load, allow the port through the firewall:
- Windows: allow Node.js when a popup asks, or add a rule for port 8787.
- Linux: `sudo ufw allow 8787` (only on your home network, never the whole internet),
  or on a VPS use the server's public address with `sudo ufw allow 8787`.

### B. Install it like an app (no APK needed)
1. Open the address in Chrome on the phone.
2. Tap the **three dots** (top right) and choose **Add to Home screen**.
3. An icon appears on your home screen. Open it like any app.

The repo also has an optional Android APK (a thin wrapper around the same web
app): see `android/README.md`.

---

## First run checklist
- [ ] The page at `http://localhost:8787` opens.
- [ ] You can create an account and send a message.
- [ ] (Optional) a bot can take a screenshot when `COMPUTER_RUNTIME=local` is set.

## Common problems
| Problem | Fix |
| --- | --- |
| `node: command not found` | Node.js is not installed: repeat step 1. |
| `npm install` errors | Check your internet connection, then run it again. |
| Page does not open | Make sure `npm start` is still running (do not close the terminal). |
| Phone cannot reach the PC | Same Wi-Fi? Firewall port 8787 open? Use the PC's IP, not `localhost`. |
| `Missing env: SESSION_SECRET` | Add a line like `SESSION_SECRET=purple-otter-rain-42` to `.env`. |
