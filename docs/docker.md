# Deploy the MCP server with Docker

Requires Docker Engine with BuildKit and Docker Compose v2. Build from a
checkout of a release tag for local builds. `compose.yaml` builds locally;
production operators can instead pull the stable release channel:

```sh
docker pull git.void.cold.at/ai-factory/wze-websearch:latest
```

`latest` means the newest passing stable release, never arbitrary `main` or
prerelease commits. Version tags use `vX.Y.Z`; pin a digest for rollback.
The baseline platform is `linux/amd64` (x86_64). No ARM image is promised.
Image access follows the existing public ai-factory package namespace; anonymous
pulls must be verified during rollout, or use a package-read-only Forgejo token.
Never give a deployment the CI publishing token.

For automatic updates, ops must replace the local-build image reference with the
registry channel and configure a host-owned pull/recreate watcher. Neither
Compose's restart policy nor the application self-updater pulls new images.
This repository publishes the channel; it does not install a watcher or modify
NAS/Tailscale policy. Preserve the existing loopback binding and session volume.

## Compose

Create a `.env` file beside `compose.yaml` (do not commit it):

```dotenv
SEARXNG_URL=https://search.example.com
# Optional host port; the container always listens on 3000.
MCP_PORT=3000
```

The SearXNG instance must enable JSON responses. Its URL must be reachable from
inside the container: `localhost` means the container, not the Docker host.
For a host service on Docker Desktop, use `host.docker.internal` instead.
SearXNG is managed separately; this stack does not deploy it.

```sh
docker compose up -d --build
docker compose ps
docker compose logs -f mcp
```

Connect a Streamable HTTP MCP client to `http://localhost:3000/mcp` (adjust for
`MCP_PORT`). The health check expects HTTP 404 from a sessionless GET `/mcp`;
it checks the HTTP listener, not SearXNG availability. A browser GET is not an
MCP initialization request.

**Security:** the server has no built-in authentication and allows CORS.
Compose publishes only on IPv4 loopback. Do not expose it directly to the
internet. For remote clients, use an authenticated TLS reverse proxy and
restrict network access. Do not share a deployment between untrusted users.

Sessions persist in the named `sessions` volume under
`/data/wze-websearch/sessions`. The process runs as UID/GID 1000, with a
read-only root filesystem and no Linux capabilities. Treat saved search data
as sensitive. Back up the volume as needed.

```sh
docker compose down       # keep saved sessions
docker compose up -d --build  # rebuild after checking out a newer release
# Destructive: remove saved sessions too
# docker compose down --volumes
```

Updates use an image rebuild and container recreation, not the self-updater.
Active MCP transport sessions are lost on restart; clients must reconnect.

## Image without Compose

```sh
docker build -t wze-websearch-mcp:local .
docker run -d --name wze-websearch-mcp --init \
  -p 127.0.0.1:3000:3000 \
  -e SEARXNG_URL=https://search.example.com \
  -v wze-websearch-sessions:/data \
  wze-websearch-mcp:local
```

The multi-stage image uses a digest-pinned Node.js base and the integrity-pinned
npm lockfile. Only compiled code and production dependencies enter the runtime
image. The build context allowlist excludes `.env`, credentials, local sessions,
and development artifacts. Optional deployment settings can be passed explicitly
as environment variables; Compose's `.env` file is used for interpolation, not
loaded wholesale into the container.
