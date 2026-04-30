# finances-automation

Scrapers that pull monthly balances from Israeli banks, pension funds, and trading platforms into a single CLI run.

## What's automated, what isn't

| Source | Status |
|---|---|
| Hapoalim, Leumi (banks) | via `israeli-bank-scrapers` |
| Migdal (pension) | login + OTP automated via SMS forwarding |
| Menora, Meitav (provident funds) | login (OTP still manual) |
| BTB (P2P loans) | login (OTP still manual) |
| Exodus (crypto wallet) | broken — needs paid RPC API key |
| Blink (mobile-only trading app) | no web access; revisit later |

OTP automation is currently wired up for **Migdal only**. Other scrapers still pause for manual OTP entry. Adding them is mostly copy-paste once Migdal is proven.

## One-time setup (Linux host + Android phone)

### 1. Host machine

```bash
# Install Docker Engine + Compose (per your distro)
sudo apt install docker.io docker-compose-plugin   # or equivalent

# Install Tailscale and join your tailnet
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up

# Clone + install
git clone <your-repo-url>
cd finances-automation
npm install

# Copy and fill in credentials
cp .env.example .env
$EDITOR .env

# Start Postgres
docker compose up -d
```

Verify Postgres is healthy: `docker compose ps` should show `healthy` for the `db` service.

### 2. Phone (Android only)

1. Install **Tailscale** from the Play Store, sign in with the same account, toggle on.
2. Install **SMS Forwarder** (https://github.com/bogkonstantin/android_income_sms_gateway_webhook) or another forwarder of your choice.
3. In the forwarder:
   - **URL:** `http://<your-machine-name>:8080/sms` — the host's tailnet hostname (find it in Tailscale's machine list, e.g. `avi-desktop`)
   - **Method:** POST
   - **Content-Type:** `application/json`
   - **Body template:** produce the JSON shape:
     ```json
     {"sender":"<from>","body":"<text>","received_at":<unix-millis>}
     ```
     using whatever placeholder names your forwarder app uses (e.g. `%from%`, `%text%`, `%sentStamp%`).
   - **Sender filter:** only forward SMS from senders matching `Hapoalim|Leumi|Migdal|Menora|Meitav|BTB` (and Hebrew equivalents).

### 3. Verify the path

In one terminal:

```bash
npm run server
```

On the phone, send yourself a test SMS that matches your filter (e.g. ask a friend to send "Migdal: code 999"). Within seconds the server terminal should log `[sms] inserted ...`.

If nothing arrives:
- Check the forwarder app's own log/history page
- `docker compose logs db` for connection errors
- `tailscale status` on host and `tailscale ping <phone>` to confirm tailnet connectivity

## Daily/monthly use

```bash
# In one terminal (or use a process supervisor):
npm run server

# In another:
npm start                    # all scrapers
npm start migdal              # one scraper
```

For scrapers without OTP automation, you still type the SMS code into the visible browser. For Migdal, the OTP is filled automatically.

## Architecture

See `docs/superpowers/specs/2026-04-30-otp-via-sms-forwarding-design.md` for the OTP automation design and explicit list of deferred work (cross-platform packaging, scheduling, balance history, UI, etc.).

## Project structure

```
src/
  cli.ts                 # entrypoint that runs scrapers
  env.ts                 # requireEnv helper
  scrapers/              # one file per source
  server/                # Hono webhook + validation
  lib/
    db.ts                # Postgres pool
    otp.ts               # waitForOtp + extractOtp
db/init.sql              # schema, applied on first docker compose up
docker-compose.yml       # Postgres
docs/superpowers/specs/  # design docs
docs/superpowers/plans/  # implementation plans
```
