# WISAM SHARE Signaling and Accounts Backend

This service provides account registration/login, user search, and WebRTC signaling. It does **not** receive or store file contents. Files travel between clients through WebRTC DataChannels. The queue stores request metadata only, not file contents. For a recipient who is offline, the sender must keep the source files available and reconnect before transfer can begin. A TURN relay is still required for some restrictive NAT/firewall combinations.

## Deploy on Cloudflare

Run these commands from this `server` directory with Node.js and Wrangler installed. Sign in with `npx wrangler login`.

1. Create the D1 database:

   ```bash
   npx wrangler d1 create wisam-share-users
   ```

   Copy the returned database ID into `database_id` in `wrangler.toml`.

2. Create the account and queued-transfer tables (safe to run again; existing accounts are retained):

   ```bash
   npx wrangler d1 execute wisam-share-users --remote --file=./schema.sql
   ```

3. Set a long random signing secret (at least 32 random bytes):

   ```bash
   npx wrangler secret put AUTH_SECRET
   ```

4. Deploy the Worker and Durable Object:

   ```bash
   npx wrangler deploy
   ```

5. Copy the deployed Worker URL (for example, `https://wisam-share-signal.<your-subdomain>.workers.dev`) into the **عنوان خادم WISAM SHARE** field in the Windows app.

## API

- `POST /api/register` — create an account. Username: 3-24 lowercase English letters, digits, or underscore. Password: 10-128 characters.
- `POST /api/login` — sign in and receive a 30-day bearer token.
- `GET /api/users?q=...` — search users (requires bearer token).
- `POST /api/transfers` — create queued requests for up to 20 recipients; only file names and sizes are stored.\n- `GET /api/transfers?box=inbox|outbox` — list pending and accepted requests.\n- `POST /api/transfers/respond` — accept or decline a queued request.\n- `POST /api/transfers/claim` — sender claims an accepted request before starting WebRTC.\n- `GET /ws?token=...` — authenticated WebSocket signaling channel.
- `GET /health` — health check.

Passwords are salted and derived with PBKDF2-SHA-256. The account token is HMAC-SHA-256 signed. Use HTTPS/WSS only.

## Important networking note

The desktop client currently uses Google's public STUN service. STUN is enough for many peer-to-peer connections, but it cannot guarantee connectivity through every carrier-grade NAT, symmetric NAT, corporate firewall, or restricted network. Configure a trusted TURN service and add its credentials to the desktop ICE server configuration before promising universal connectivity. If a TURN relay is used, encrypted WebRTC traffic passes through it temporarily; the service does not store files.

## Local test

```bash
npx wrangler dev
```

Use the local Worker URL shown by Wrangler in the app. For a local D1 database, initialize it with:

```bash
npx wrangler d1 execute wisam-share-users --local --file=./schema.sql
```
