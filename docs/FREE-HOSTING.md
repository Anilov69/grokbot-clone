# Hosting it online for free (so anyone can use it from a browser)

Grokbot needs one small server running somewhere 24/7. You do not need to buy
anything: Oracle Cloud gives a free Linux server forever ("Always Free").
After this, you and anyone you invite only need a browser, or the Android app.

> **Why a server is needed:** chats, bots and their memory live in a database on
> the machine running the app. A static website host (like Vercel or Netlify)
> cannot run it.

Time needed: about 30 minutes.

## Step 1: Create your free server (Oracle Cloud)

1. Go to https://www.oracle.com/cloud/free and click **Start for free**. Sign up
   (a credit card is asked to verify you, but the Always Free services are not charged).
2. After signing in, choose **Compute > Instances > Create instance**.
3. **Image:** click **Edit** and pick **Canonical Ubuntu 22.04**.
4. **Shape:** click **Change shape**, choose **Ampere > VM.Standard.A1.Flex**
   and set **2 OCPUs** and **4 GB** memory. (If it says "out of capacity", pick
   region nearby or use `VM.Standard.E2.1.Micro` instead; that one is smaller but
   also free.)
5. **SSH keys:** choose **Generate a key pair for me** and download the
   **private key** file. Keep it safe, you need it to connect.
6. Click **Create**. Wait until the instance says **Running**, then copy its
   **Public IP address**.

## Step 2: Connect to your server

On Windows: open **PowerShell** and run (replace `YOUR.IP.ADDRESS`):

```powershell
ssh -i $HOME\Downloads\ssh-key-*.key ubuntu@YOUR.IP.ADDRESS
```

If it asks `Are you sure you want to continue connecting?`, type `yes` and press Enter.

On Linux/Mac:

```bash
ssh -i ~/Downloads/ssh-key-*.key ubuntu@YOUR.IP.ADDRESS
```

You are now "inside" your free server. Every command below runs there.

## Step 3: Install Grokbot (copy-paste)

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt update && sudo apt install -y nodejs git xvfb x11vnc openbox xdotool scrot imagemagick chromium xauth
cd ~ && git clone https://github.com/Anilov69/grokbot-clone
cd grokbot-clone && npm install
cp .env.example .env
nano .env
```

In the editor, fill in `LLM_API_KEY`, `COMPOSIO_API_KEY`, `SESSION_SECRET`
(any long random words) and add these two lines at the end:

```
COMPUTER_RUNTIME=local
PORT=8787
```

Save with **Ctrl + O**, **Enter**, then **Ctrl + X**. Then build and start:

```bash
npm run build
npm start
```

Your app is now at `http://YOUR.IP.ADDRESS:8787`.

## Step 4: Open the port (one time)

Oracle blocks ports by default:

1. In Oracle Cloud, open your instance -> **Primary VNIC** -> the **Subnet** ->
   **Security Lists** -> the default list -> **Add Ingress Rules**.
2. Source type `CIDR`, Source `0.0.0.0/0`, IP protocol `TCP`,
   Destination port range `8787`. Click **Add Ingress Rules**.
3. On the server, also run:
   ```bash
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 8787 -j ACCEPT
   sudo netfilter-persistent save
   ```

Now anyone can open `http://YOUR.IP.ADDRESS:8787` in their browser.

## Step 5: Keep it running and look nicer (recommended)

```bash
sudo npm install -g pm2
pm2 start "npm start" --name grokbot
pm2 save
pm2 startup     # run the command it prints
```

**A name instead of an IP + HTTPS (free):** register a free subdomain at
https://www.duckdns.org (point it at your IP), then:

```bash
sudo apt install -y caddy
sudo caddy reverse-proxy --from yourname.duckdns.org --to localhost:8787
```

Now use `https://yourname.duckdns.org` (also on phones; the Android app accepts it).

## Step 6: Invite people

- Share the link. Each person creates their own account on the sign-in page.
- Each account gets its own bots, chats and memory.
- To restrict who can join, stop public sign-ups after your friends register
  (ask your bot: "disable sign-ups" or edit the setting in the app's Settings).

## Free alternatives (with trade-offs)

| Where | Free? | Caveat |
| --- | --- | --- |
| Oracle Cloud Always Free | yes, forever | setup is a bit long (above) |
| Render.com free web service | yes | sleeps after inactivity; disk resets, chats can be lost |
| Railway / Fly.io | trial credit | stops when credit runs out |
| Your own PC + phone on the same Wi-Fi | yes | only works while the PC is on |

## Is it really free?
The server is. You still pay for AI usage through your own API key (some
providers give a few dollars of free credit when you sign up). For a few users
light usage is often a few dollars a month.
