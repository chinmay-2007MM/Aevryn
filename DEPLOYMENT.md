# Secure Linux deployment

This guide prepares a single-VM deployment. It does not provision infrastructure or configure Cloudflare on your behalf. The application becomes invite-only only after the Cloudflare Access application and allow policy have been configured and tested.

## Architecture and security boundaries

- Caddy serves `frontend/dist` and reverse proxies `/api/*` to `127.0.0.1:5000`.
- The backend runs as the `repomind` system user. `HOST=127.0.0.1` prevents direct network access to the API port.
- Cloudflared connects outbound to Cloudflare and routes the one demo hostname to Caddy on loopback. Do not open ports 80, 443, or 5000 on the VM firewall. Permit SSH only from the administrator's trusted network.
- Configure one Cloudflare Access self-hosted application for the exact hostname `demo.example.com`, with an allow policy limited to invited identities. Apply it to the hostname without a path restriction so `/`, `/api/health`, and every other `/api/*` route are covered. CORS is not authentication.
- Keep Flagsmith organisation/management credentials unset. Gemini credentials belong only in `/etc/repomind/backend.env`.

The Caddy listener is explicitly loopback-only. The backend also binds loopback. Cloudflare Tunnel is the intended external path; Access must be verified before sharing the hostname. The Caddy and systemd configs use the example hostname and paths below; replace the hostname consistently before activation.

## Production files

- [`deploy/Caddyfile`](deploy/Caddyfile) — loopback-only static hosting and API proxy.
- [`deploy/repomind-backend.service`](deploy/repomind-backend.service) — non-root systemd service with filesystem write access limited to repository session storage.
- [`deploy/backend.env.example`](deploy/backend.env.example) — placeholders only; the populated file belongs on the VM and is not committed.
- [`deploy/cloudflared-config.example.yml`](deploy/cloudflared-config.example.yml) — named-tunnel route template with no tunnel credentials.

## Environment variables

Required deployment values:

| Variable | Value/purpose |
| --- | --- |
| `NODE_ENV` | `production`; enables production-safe error responses. |
| `HOST` | `127.0.0.1`; loopback-only backend bind. |
| `PORT` | `5000`; Caddy upstream port. |
| `FRONTEND_ORIGIN` | Exact demo origin, `https://demo.example.com`. CORS is not an access control. |
| `REPO_TEMP_DIR` | `/var/lib/repomind/sessions`; writable session/repository storage. |
| `DATABASE_URL` | PostgreSQL connection URL. Keep PostgreSQL on the VM's local/private interface and keep this value in the backend environment file. Empty preserves in-memory compatibility mode during the persistence rollout. |
| `DATABASE_POOL_MAX` | Optional pool size; defaults to `5`. |
| `DATABASE_CONNECT_TIMEOUT_MS` | Optional database connection timeout; defaults to `5000`. |
| `DATABASE_SSL` | Optional; `true` enables certificate-verified PostgreSQL TLS, defaults to `false` for a local VM database. |
| `GEMINI_API_KEY` | Backend-only secret for Gemini-backed features. Do not put it in a `VITE_*` variable. |

`SHUTDOWN_TIMEOUT_MS` and `GEMINI_MODEL` are optional; the template gives the current defaults. Existing ingestion and rate-limit settings have safe positive defaults in `backend/src/config/env.js`; tune them only from measured resource use. No MongoDB or `LLM_API_KEY` is needed for the current demo path. The generic LLM service remains a placeholder implementation.

The frontend is built for same-origin API access by leaving `VITE_API_BASE_URL` unset. If a separate API origin is intentionally used, set that public URL at frontend build time and update `FRONTEND_ORIGIN`; never set a secret there. If `DATABASE_URL` is configured, connectivity and all checked-in migrations must succeed before the backend starts listening. PostgreSQL is not exposed through Caddy or the public tunnel. This stage persists repository metadata only; full session and analysis payload persistence remains future work.

## Provision and deploy commands

These commands assume Ubuntu/Debian, an administrator shell, Git, a supported Node.js LTS runtime, Caddy, and Cloudflared are available. Replace `<REPOSITORY_URL>` and the demo hostname. Commands are documentation only; no infrastructure was provisioned during preparation.

```bash
# Create a dedicated service identity and directories.
sudo useradd --system --home-dir /var/lib/repomind --create-home --shell /usr/sbin/nologin repomind
sudo install -d -o root -g repomind -m 0750 /opt/repomind
sudo install -d -o repomind -g repomind -m 0700 /var/lib/repomind/sessions
sudo install -d -o root -g repomind -m 0750 /etc/repomind

# Fetch the application as an administrator; the service account gets read-only code.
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

# Install the service and an environment template. Edit the resulting file on the VM.
sudo install -o root -g repomind -m 0640 /opt/repomind/deploy/backend.env.example /etc/repomind/backend.env
sudoedit /etc/repomind/backend.env
sudo install -o root -g root -m 0644 /opt/repomind/deploy/repomind-backend.service /etc/systemd/system/repomind-backend.service
sudo systemctl daemon-reload
sudo systemctl enable --now repomind-backend

# Install Caddy config after replacing demo.example.com with the chosen hostname.
sudo install -o root -g root -m 0644 /opt/repomind/deploy/Caddyfile /etc/caddy/Caddyfile
sudoedit /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

For a named Cloudflare Tunnel, run the following as the administrator who completes Cloudflare's browser authorization. Replace the hostname and UUID placeholders; the credential JSON is generated by Cloudflare and must not be committed or pasted into chat:

```bash
cloudflared tunnel login
cloudflared tunnel create repomind-demo
cloudflared tunnel route dns repomind-demo demo.example.com

# After the create command reports its UUID:
sudo install -d -o root -g root -m 0700 /etc/cloudflared
sudo install -o root -g root -m 0600 "$HOME/.cloudflared/<TUNNEL_UUID>.json" \
  "/etc/cloudflared/<TUNNEL_UUID>.json"
sudo install -o root -g root -m 0600 /opt/repomind/deploy/cloudflared-config.example.yml \
  /etc/cloudflared/config.yml
sudoedit /etc/cloudflared/config.yml
sudo cloudflared service install
sudo systemctl enable --now cloudflared
```

The tunnel config must route only the chosen hostname to `http://127.0.0.1:80`, set `httpHostHeader` to the same hostname, and end with a catch-all `http_status:404`. Then create the Access application for the entire hostname and apply the invite allow policy. Do not use a quick tunnel for the actual invite-only deployment.

In Cloudflare Access, create a self-hosted application whose domain is exactly `demo.example.com` with no path suffix. Apply an allow policy for the invited people or identities, and ensure there is no broader bypass policy. Save the policy before testing. Access configuration remains manual and is not represented as active by these files.

For the VM firewall, replace `<ADMIN_CIDR>` with the administrator's real trusted SSH source range before running these commands. Do not apply a deny policy until the SSH allow rule is correct:

```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow from <ADMIN_CIDR> to any port 22 proto tcp
sudo ufw enable
sudo ufw status verbose
```

This leaves HTTP, HTTPS, and backend port 5000 closed to inbound network connections; Cloudflared reaches Caddy over loopback.

Do not copy a tunnel token into shell history or this repository. A named tunnel can be managed with the Cloudflare dashboard or the `cloudflared tunnel` CLI; use Cloudflare's current installation instructions for the VM distribution and install its systemd service after placing the protected tunnel config under `/etc/cloudflared/`.

## Permissions

- `/opt/repomind`: owned by `root:repomind`, directories `0755`, files typically `0644`; the application source is public and contains no deployment secrets. This lets both the service account and Caddy read/traverse the built frontend. The backend environment file is kept separately under `/etc` with restrictive permissions.
- During the documented build/install step, grant the `repomind` group write access temporarily so `npm ci` can create `node_modules`; remove group write access immediately afterward with `chmod -R g-w`.
- `/var/lib/repomind/sessions`: owned by `repomind:repomind`, mode `0700`.
- `/etc/repomind/backend.env`: owned by `root:repomind`, mode `0640`; never readable by other users.
- Cloudflare tunnel credentials/config: root-owned; credential file mode `0600`.
- Caddy needs read and traverse permission on the frontend `dist` path, not write permission.

## Health and verification

1. Validate configuration before starting/reloading: `sudo caddy validate --config /etc/caddy/Caddyfile` and `sudo systemd-analyze verify /etc/systemd/system/repomind-backend.service`.
2. Check the local backend directly on the VM: `curl --fail http://127.0.0.1:5000/api/health`.
3. Check the local Caddy route with the correct host: `curl --fail -H 'Host: demo.example.com' http://127.0.0.1/api/health`.
4. Through the public hostname, confirm an unauthenticated browser/private window receives the Access login/deny response, then authenticate as an invited test identity and verify the frontend and `/api/health` work. Repeat for a direct API path such as `/api/repos/ingest/github`; no API path may bypass the Access policy.
5. Confirm the backend is not listening on a public interface: `sudo ss -ltnp | grep ':5000'` should show `127.0.0.1:5000`, not `0.0.0.0:5000` or `[::]:5000`. From an external network, verify the VM IP cannot reach ports 80, 443, or 5000.
6. With a small public test repository, exercise GitHub ingestion, analysis, graph/source viewing, and one Gemini-backed flow. Test a valid ZIP and confirm oversized/traversal ZIPs are rejected. These are post-deployment checks, not checks performed while preparing these files.
7. Check logs with `sudo journalctl -u repomind-backend -n 100 --no-pager` and `sudo journalctl -u caddy -n 100 --no-pager`; verify no secret values are logged.

## Security checklist

- [ ] Backend systemd environment has `HOST=127.0.0.1`; `ss` confirms there is no wildcard listener on port 5000.
- [ ] Caddy binds to `127.0.0.1`; the VM firewall has no public 80/443/5000 allow rules.
- [ ] Cloudflared is a named tunnel with only the expected hostname route and a catch-all 404.
- [ ] Cloudflare Access protects the whole hostname, including `/api/*`, with an invite-only allow policy and no broader bypass.
- [ ] Access denial is verified for both the page and direct API paths from an unauthenticated client.
- [ ] `/etc/repomind/backend.env` is root-owned mode `0640`, contains only backend secrets, and is outside the Git checkout and static web root.
- [ ] No Flagsmith organisation/management key is configured for the initial demo.
- [ ] `REPO_TEMP_DIR` is owned by `repomind` mode `0700`; upload, ZIP traversal, and oversized archive protections remain enabled.
- [ ] One backend instance only; users are told that restart/redeploy invalidates sessions.
- [ ] Gemini usage, backend memory, disk capacity, logs, and rate-limit responses are monitored.

**Invite-only is not implemented until the actual Cloudflare Access policy has been configured and the unauthenticated/API-path checks above pass.** Tunnel connectivity alone does not provide identity authorization.

## Session and restart behavior

Repository session metadata and analysis/chat/release state live in backend memory. A backend restart loses those sessions and their IDs become unusable. Repository directories on the configured disk are not a recovery store; the cleanup service removes expired orphan directories. Keep one backend instance. Do not scale horizontally or use round-robin routing without redesigning session storage and ownership.

## Rollback

1. Keep the previously deployed Git SHA and previous Caddy/systemd/env configuration outside the repository.
2. Stop the backend, check out the previous known-good SHA in `/opt/repomind`, reinstall that revision's locked dependencies, rebuild the frontend, then restart the service:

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

3. Restore the previously saved Caddyfile if the proxy config changed, validate it, and reload Caddy. Do not overwrite `/etc/repomind/backend.env` unless deliberately restoring the previous known-good backend configuration.
4. Confirm health and Access behavior again. Existing in-memory sessions are lost on the restart; do not promise session continuity during rollback.

## Still requires manual configuration

- VM account, network/firewall, DNS hostname, and TLS/Cloudflare zone.
- Node.js, Caddy, and Cloudflared installation for the chosen Linux distribution.
- Actual hostname replacement in the Caddyfile and backend environment.
- Gemini API key entry in the VM-only environment file.
- Named Cloudflare Tunnel creation, protected credentials, hostname route, and system service.
- Cloudflare Access application and invite allow policy for the whole hostname.
- External-network verification that the VM origin is unreachable except through the intended tunnel path.
- Post-deployment smoke checks and monitoring of VM memory, temporary-disk capacity, Gemini usage, and rate-limit behavior.

No infrastructure was provisioned, no credentials were requested or handled, and no claim is made that Cloudflare Access is active.
