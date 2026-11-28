# Skynet Countdown on Railway

[railway.ts](railway.ts) was imported from the `production` environment of `skynet-countdown`. The project ID is `f3eec9f8-397e-4889-b849-d3b8c7d6ee32`.

| Resource | Production setting |
| --- | --- |
| Dataset API | Built from this repository's `main` branch. Public domain `api.skynetcountdown.org`, readiness check `/health`. |
| SkynetDB | PostgreSQL 18 image. Private endpoint `skynetdb.railway.internal` on port 5432. |
| postgres-volume | 5,000 MB attached to SkynetDB at `/var/lib/postgresql/data`. |
| skynet-db-gateway | Receives TCP 5432 from the tailnet and forwards raw PostgreSQL traffic to SkynetDB. Its state volume holds the node identity. |

The initial import used `railway config pull --environment production --variables managed`. The specification tracks the API variable names and keeps their values on Railway with `preserve()`. On 28 November 2026, Railway CLI 5.71.0 evaluated the import with the pinned `railway` SDK 3.19.1. The production plan exited 0 with zero changes.

Install the repository's development dependencies with `npm ci` and run the preview from the repository root with an authenticated Railway CLI.

```sh
railway config plan --environment production --detailed-exit-code
```

An exit code of 2 indicates a proposed difference to review, including any change to the existing volume.

## n8n private bridge

The [n8n project partial](n8n/railway.ts) owns `skynet-db-link` and its state volume. Link the `.railway/n8n` directory to the n8n production environment before planning this partial. The repository root is linked to `skynet-countdown`.

```sh
cd .railway/n8n
railway link --project 5d0b5fe6-3101-45ac-9b63-b14c2395075e --environment production --service skynet-db-link
railway config plan --file railway.ts --environment production --detailed-exit-code
```

Both gateways run the digest-pinned official Tailscale image. The n8n project gives its gateway the private hostname `skynetdb.railway.internal`. Connections on port 5432 travel to the `skynet-db-gateway` tailnet machine and then to SkynetDB using the same database hostname. TLS is negotiated end to end with SkynetDB. The n8n project’s `postgres.railway.internal` serves its local database.

The [tailnet policy](tailscale-policy.json) grants only `tag:skynet-n8n` → `tag:skynet-db` on TCP 5432. Each service enrolls with a sealed, one-use, non-ephemeral tagged key and keeps its machine state under `/var/lib/tailscale`. A replacement identity volume needs a new enrollment key. Both gateways use a tunnel MTU of 1,230 bytes. During rehearsal a 4 MiB result stalled at the default MTU and passed with this setting. The deployed n8n version’s Postgres transport and chat-memory store also passed repeated writes over verified TLS. [Application cutover settings](../APP.md#private-postgresql-connections)

PostgreSQL’s server certificate was reissued for the bridge name before the DNS change. The [maintenance script](renew-skynetdb-leaf.sh) checks the service IDs and expected CA fingerprint, signs with the existing keys inside SkynetDB, and saves the previous public leaf on the volume. After a reissue, reload PostgreSQL and verify the certificate from each project. If the image later renews its root CA, distribute the new public root to the API and n8n before relying on new sessions.
