# Secure Linux deployment

This guide prepares a single-VM deployment running **Node.js 24+** and **PostgreSQL**. It does not provision infrastructure, DNS, TLS, or Cloudflare resources on your behalf.

## Supported topologies

Choose **one** ingress topology before configuring `TRUST_PROXY`:

1. **Direct HTTPS (recommended for initial staging on a VM with a public IP)**
   - Path: `Public browser → Caddy HTTPS (ports 80/443) → 127.0.0.1:5000 Express`
   - Config template: [`deploy/Caddyfile.direct.example`](deploy/Caddyfile.direct.example)
   - `TRUST_PROXY`: `loopback` (Caddy terminates TLS directly and sets forwarded headers for the loopback Express upstream).
   - PostgreSQL must bind to `127.0.0.1` only. Keep ports `5000` and `5432` closed on the VM firewall.

2. **Cloudflare Tunnel + Access (invite-only demo topology)**
   - Path: `Public browser → Cloudflare → cloudflared → 127.0.0.1:80 Caddy → 127.0.0.1:5000 Express`
   - Config templates: [`deploy/Caddyfile`](deploy/Caddyfile) and [`deploy/cloudflared-config.example.yml`](deploy/cloudflared-config.example.yml)
   - Before trusting forwarded client IPs in Express, configure `trusted_proxies static 127.0.0.1` in Caddy's global block and verify the exact forwarding chain before setting `TRUST_PROXY` above `loopback`.
   - Keep ports `80`, `443`, `5000`, and `5432` closed on the VM firewall. Permit SSH only from the administrator's trusted network.
   - Configure one Cloudflare Access self-hosted application for the exact hostname with no path restriction so `/`, `/api/health`, and every `/api/*` route are covered. CORS is not authentication.

Do **not** set `TRUST_PROXY=true`. The backend rejects boolean `true` at startup; only `false`, `loopback`, or an integer hop count `1`–`3` is accepted.

## Production files

- [`deploy/Caddyfile.direct.example`](deploy/Caddyfile.direct.example) — direct HTTPS static hosting and API proxy template (`TRUST_PROXY=loopback`).
- [`deploy/Caddyfile`](deploy/Caddyfile) — loopback-only static hosting and API proxy for Cloudflare Tunnel.
- [`deploy/repomind-backend.service`](deploy/repomind-backend.service) — non-root systemd service ordered after `postgresql.service`, with write access limited to repository session storage.
- [`deploy/backend.env.example`](deploy/backend.env.example) — placeholders only; copy to `/etc/repomind/backend.env` on the VM and never commit secrets.
- [`deploy/cloudflared-config.example.yml`](deploy/cloudflared-config.example.yml) — named-tunnel route template with no tunnel credentials.

## Runtime requirements

- **Node.js 24+** (required for asynchronous `crypto.argon2` Argon2id password hashing).
- **PostgreSQL** reachable via `DATABASE_URL`. In `NODE_ENV=production`, `DATABASE_URL` is **mandatory** and the backend **fails closed** on startup if `DATABASE_URL` is unset, unreachable, or migrations fail. In-memory DB-unset fallback is development-only.
- **Git** available on `PATH` for public GitHub repository cloning.
- **Single backend instance only.** Do not scale horizontally or round-robin traffic across multiple Node processes without moving workspace sessions and rate-limit stores out of process memory.

## Environment variables

Core deployment values:

| Variable | Default / Value | Purpose |
| --- | --- | --- |
| `NODE_ENV` | `production` | Enables strict production checks (mandatory PostgreSQL, fail-closed startup, `Secure` cookies, production-safe error responses). |
| `HOST` | `127.0.0.1` | Loopback-only backend bind. |
| `PORT` | `5000` | Caddy upstream port. |
| `FRONTEND_ORIGIN` | Exact HTTPS origin (e.g. `https://staging.example.com`) | Exact credentialed CORS and CSRF `Origin` allowlist entry. CORS is not authentication. |
| `TRUST_PROXY` | `loopback` (direct Caddy) | Allowed: `false`, `loopback`, or integer `1`–`3`. Boolean `true` is forbidden at startup. |
| `SHUTDOWN_TIMEOUT_MS` | `10000` | Graceful shutdown timeout in ms. |
| `REPO_TEMP_DIR` | `/var/lib/repomind/sessions` | Writable private disk storage for cloned/extracted repositories. |
| `DATABASE_URL` | Required in production | PostgreSQL connection URL (keep bound to `127.0.0.1` or private network). |
| `DATABASE_POOL_MAX` | `5` | PostgreSQL pool max connections. |
| `DATABASE_CONNECT_TIMEOUT_MS` | `5000` | Database connection timeout in ms. |
| `DATABASE_SSL` | `false` | Set `true` for certificate-verified PostgreSQL TLS when not local. |
| `SESSION_TTL_MS` | `3600000` (60 min) | Authenticated repository workspace inactivity TTL. |
| `SESSION_CLEANUP_INTERVAL_MS` | `300000` (5 min) | Background sweep interval for expired workspace sessions and orphan directories. |
| `GEMINI_API_KEY` | Backend-only secret | Required for Gemini-backed AI chat, planning, and investigation. Never place in `VITE_*`. |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Configured Gemini model name. |

Authentication values (Beta v1):

| Variable | Default | Purpose |
| --- | --- | --- |
| `AUTH_COOKIE_NAME` | `repomind_session` | HttpOnly, `SameSite=Lax`, `Secure` (in prod) auth session cookie. |
| `AUTH_SESSION_IDLE_TTL_MS` | `86400000` (24h) | Authenticated login session idle timeout. |
| `AUTH_SESSION_ABSOLUTE_TTL_MS` | `604800000` (7d) | Authenticated login session absolute lifetime. |
| `BETA_INVITE_CODE` | Unset (optional) | High-entropy registration gate code. **Grants beta access only; it does NOT verify email ownership** (`email_verified_at` remains `NULL`). Never log or expose it. |
| `RATE_LIMIT_AUTH_WINDOW_MS` / `RATE_LIMIT_AUTH_MAX` | `900000` / `15` | Rate limit for login/registration/logout attempts. |

Anonymous public-GitHub preview values (no PostgreSQL persistence):

| Variable | Default | Purpose |
| --- | --- | --- |
| `ANON_COOKIE_NAME` | `repomind_anon_session` | HttpOnly, `SameSite=Lax`, `Secure` (in prod) cookie carrying a 32-byte random token (only its SHA-256 hash is kept server-side). |
| `ANON_SESSION_TTL_MS` | `1200000` (20 min) | Anonymous preview repository inactivity TTL. |
| `ANON_MAX_CHAT_QUESTIONS` | `5` | Maximum AI assistant questions per anonymous preview repository (enforced atomically server-side). |
| `ANON_MAX_ACTIVE_REPOS` | `1` | Maximum concurrent active preview repositories per anonymous browser session. |
| `RATE_LIMIT_ANON_INGESTION_WINDOW_MS` / `RATE_LIMIT_ANON_INGESTION_MAX` | `900000` / `3` | Anonymous public GitHub ingestion rate limit per client IP. |
| `RATE_LIMIT_ANON_ANALYSIS_WINDOW_MS` / `RATE_LIMIT_ANON_ANALYSIS_MAX` | `900000` / `10` | Anonymous repository analysis rate limit per client IP (separate from chat). |
| `RATE_LIMIT_ANON_AI_WINDOW_MS` / `RATE_LIMIT_ANON_AI_MAX` | `900000` / `6` | Anonymous AI assistant chat rate limit per client IP. |

Keep Flagsmith organisation/management credentials unset for the initial staging deployment unless you specifically intend to enable admin-only Flagsmith release controls. No MongoDB or `LLM_API_KEY` is required.

The frontend is built for same-origin API access by leaving `VITE_API_BASE_URL` unset. Never place secrets in `VITE_*` variables.

## Gemini privacy disclosure

When users ask questions in the Repository AI Assistant, generate change plans, or run Bug Investigator flows, relevant **repository code excerpts, graph metadata, and user prompts** are transmitted to Google's Gemini API using the backend's `GEMINI_API_KEY`. Users should be informed before submitting private or proprietary repositories via ZIP upload or public GitHub URLs.

## Provision and deploy commands

These commands assume Ubuntu/Debian, an administrator shell, Git, **Node.js 24+**, PostgreSQL, and Caddy are installed. Replace `<REPOSITORY_URL>` and placeholder hostnames. Commands are documentation only; no infrastructure was provisioned here.

```bash
# Confirm Node.js 24+ before installing dependencies.
node -v

# Create a dedicated service identity and directories.
sudo useradd --system --home-dir /var/lib/repomind --create-home --shell /usr/sbin/nologin repomind
sudo install -d -o root -g repomind -m 0750 /opt/repomind
sudo install -d -o repomind -g repomind -m 0700 /var/lib/repomind/sessions
sudo install -d -o root -g repomind -m 0750 /etc/repomind

# Fetch the application as an administrator.
sudo git clone <REPOSITORY_URL> /opt/repomind
sudo chown -R root:repomind /opt/repomind
sudo chmod -R u=rwX,g=rwX,o= /opt/repomind

# Install locked dependencies, build the frontend, and install backend runtime dependencies.
cd /opt/repomind/frontend
sudo -u repomind npm ci
sudo -u repomind npm run build
cd /opt/repomind/backend
sudo -u repomind npm ci --omit=dev
sudo chmod -R u=rwX,g=rX,o=rX /opt/repomind

# Install the backend environment file and systemd service.
sudo install -o root -g repomind -m 0640 /opt/repomind/deploy/backend.env.example /etc/repomind/backend.env
sudoedit /etc/repomind/backend.env
sudo install -o root -g root -m 0644 /opt/repomind/deploy/repomind-backend.service /etc/systemd/system/repomind-backend.service
sudo systemctl daemon-reload
sudo systemctl enable --now repomind-backend
```

### Option A: Direct HTTPS with Caddy

```bash
sudo install -o root -g root -m 0644 /opt/repomind/deploy/Caddyfile.direct.example /etc/caddy/Caddyfile
sudoedit /etc/caddy/Caddyfile   # replace staging.example.com with your real domain
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy

# Firewall: allow SSH (restricted), HTTP (80 for ACME redirect), and HTTPS (443). Keep 5000 and 5432 closed.
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow from <ADMIN_CIDR> to any port 22 proto tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
sudo ufw status verbose
```

Set `TRUST_PROXY=loopback` and `FRONTEND_ORIGIN=https://<YOUR_DOMAIN>` in `/etc/repomind/backend.env`.

### Option B: Cloudflare Tunnel + Access

```bash
sudo install -o root -g root -m 0644 /opt/repomind/deploy/Caddyfile /etc/caddy/Caddyfile
sudoedit /etc/caddy/Caddyfile   # replace hostname and configure trusted_proxies static 127.0.0.1 if forwarding real client IPs
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy

cloudflared tunnel login
cloudflared tunnel create repomind-demo
cloudflared tunnel route dns repomind-demo demo.example.com

sudo install -d -o root -g root -m 0700 /etc/cloudflared
sudo install -o root -g root -m 0600 "$HOME/.cloudflared/<TUNNEL_UUID>.json" \
  "/etc/cloudflared/<TUNNEL_UUID>.json"
sudo install -o root -g root -m 0600 /opt/repomind/deploy/cloudflared-config.example.yml \
  /etc/cloudflared/config.yml
sudoedit /etc/cloudflared/config.yml
sudo cloudflared service install
sudo systemctl enable --now cloudflared
```

For Cloudflare Tunnel, leave ports 80, 443, 5000, and 5432 closed on the VM firewall and allow only restricted SSH.

## Admin role promotion

All newly registered accounts default to role `user`. Only accounts with role `admin` may approve or execute shared Flagsmith feature-release actions. Promote an explicit operator account via PostgreSQL:

```sql
UPDATE users
SET role = 'admin'
WHERE lower(email) = lower('admin@example.com');
```

Replace `admin@example.com` with the exact registered email address.

## PostgreSQL backup and restore

Back up PostgreSQL regularly before upgrades or migrations (replace `<DB_NAME>` and `<DB_USER>`):

```bash
# Backup (custom format compressed archive)
pg_dump -U <DB_USER> -h 127.0.0.1 -Fc -f /var/backups/repomind-$(date +%F).dump <DB_NAME>

# Restore into an empty or target database
pg_restore -U <DB_USER> -h 127.0.0.1 -d <DB_NAME> --clean --if-exists /var/backups/repomind-YYYY-MM-DD.dump
```

Store backups outside the web root with restrictive permissions (`chmod 0600`). Do not commit database dumps.

## Permissions

- `/opt/repomind`: owned by `root:repomind`, readable by Caddy for `frontend/dist`.
- `/var/lib/repomind/sessions`: owned by `repomind:repomind`, mode `0700`.
- `/etc/repomind/backend.env`: owned by `root:repomind`, mode `0640`; never readable by other users.
- Cloudflare tunnel credentials/config (Option B): root-owned, mode `0600`.

## Health and verification

1. `sudo caddy validate --config /etc/caddy/Caddyfile`
2. `sudo systemd-analyze verify /etc/systemd/system/repomind-backend.service`
3. `curl --fail http://127.0.0.1:5000/api/health`
4. Confirm backend and PostgreSQL bind loopback only: `sudo ss -ltnp | grep -E ':(5000|5432)'`
5. Confirm from an external client that ports `5000` and `5432` are unreachable.
6. Smoke-test anonymous preview (public GitHub ingest → analyze → graph → source viewer → chat quota → Delete Preview & Reset), plus authenticated registration (with `BETA_INVITE_CODE` if configured), login, ZIP upload, and sign-out.
7. Verify logs have no secrets: `sudo journalctl -u repomind-backend -n 100 --no-pager`.

## Session lifecycle and restart limitations

- **PostgreSQL persists:** user accounts, authentication sessions, repository metadata records, and analysis run records.
- **In-memory only (lost on backend restart/redeploy):** active repository workspace sessions (both anonymous and authenticated), architecture graphs, analysis payloads, chat history, data-flow traces, bug investigations, Codebase Time Machine results, and release proposals.
- **TTLs:**
  - Anonymous preview repository sessions expire after **20 minutes** of inactivity (`ANON_SESSION_TTL_MS`).
  - Authenticated repository workspace sessions expire after **60 minutes** of inactivity (`SESSION_TTL_MS`).
- Repository directories on disk are not a recovery store; the cleanup sweeper removes expired/orphan directories.
- Run a single backend instance only.

## Rollback

1. Back up PostgreSQL using `pg_dump` before rolling back if a schema change is involved.
2. Stop the backend, check out the previous known-good SHA in `/opt/repomind`, reinstall locked dependencies, rebuild the frontend, and restart:

   ```bash
   sudo systemctl stop repomind-backend
   cd /opt/repomind
   sudo git checkout <PREVIOUS_GOOD_SHA>
   sudo chmod -R g+w /opt/repomind
   cd frontend && sudo -u repomind npm ci && sudo -u repomind npm run build
   cd ../backend && sudo -u repomind npm ci --omit=dev
   sudo chmod -R u=rwX,g=rX,o=rX /opt/repomind
   sudo systemctl start repomind-backend
   ```

3. Restore the previously saved Caddyfile if changed, validate it, and reload Caddy. Do not overwrite `/etc/repomind/backend.env` unless restoring a known-good config.
4. Re-run health checks. In-memory workspace sessions are reset on restart.

## Still requires manual configuration

- VM account, firewall, DNS hostname, and TLS/Cloudflare zone.
- Node.js 24+, PostgreSQL database/user creation, Caddy, and (if using Option B) Cloudflared installation.
- Actual hostname replacement in the Caddyfile and `/etc/repomind/backend.env`.
- `DATABASE_URL`, `GEMINI_API_KEY`, and optional `BETA_INVITE_CODE` entry in `/etc/repomind/backend.env`.
- Post-deployment smoke checks and monitoring of memory, disk usage, Gemini quota, and rate limits.
