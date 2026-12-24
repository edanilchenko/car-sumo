# Deploying Car Sumo Arena

Public addresses: https://carsumo.de/ and https://www.carsumo.de/.

## Runtime

The VPS runs Docker Compose and uses its existing host Nginx installation for
HTTP, HTTPS and WebSocket upgrades. Only Nginx needs public ports 80 and 443.
Compose publishes the game to 127.0.0.1:3001. Keep that port private.
Each match lives in one Node process. Use one replica. Replacing the container
ends all active rounds and clears in-memory rooms.

## Build and start

Copy the project to /var/www/carsumo.de on the server. Include the lockfile,
workspace sources and manifests, TypeScript configuration, GLB assets,
tests, deployment files and .dockerignore. Exclude .git, secrets, local
dependencies and build outputs. The VPS currently uses a source upload.
Its initially empty Git repository has no configured upstream.

From the project root on the VPS, as a user with Docker access:

```sh
docker compose up -d --build --wait --wait-timeout 100
docker compose ps
curl -fsS http://127.0.0.1:3001/healthz
```

The image build runs TypeScript checks, automated tests and both builds. The
runtime starts as the non-root node user. The health endpoint should return
`ok`. Check the logs with `docker compose logs --tail=80 game`.
To test the production build without Docker on macOS or Linux, use Node
22.18+ and run `npm ci`, `npm run build`, then `npm start` from the root.
The default host is loopback. The container sets HOST=0.0.0.0 internally.

## First-time domain setup

Point the A records for both names to the VPS. Only publish AAAA records
when the host actually serves IPv6. Confirm the host firewall permits
incoming HTTP and HTTPS, and install Nginx, Certbot and its Nginx plugin.

The Ubuntu template assumes an empty /etc/nginx/sites-available/carsumo.de
file with its matching sites-enabled symlink. Review deploy/nginx.conf
and deploy/enable-site.sh before installing. From the server project root:

```sh
sh deploy/enable-site.sh
```

This requires interactive sudo. The script checks the container, installs
the initial site, runs nginx -t, reloads Nginx and invokes Certbot to enable
HTTPS and redirects. Keep the resulting Certbot-managed configuration on
updates. If issuance fails after the HTTP site is installed, inspect DNS and
the Certbot error before retrying. Check renewal using
`systemctl is-active certbot.timer` and `sudo certbot renew --dry-run`.

## Verification

From a workstation with the project's dependencies installed:

```sh
curl -fsS https://carsumo.de/healthz
curl -fsS https://www.carsumo.de/healthz
npm run smoke -- https://carsumo.de
```

The smoke test loads the HTML, JS and three GLB files. Two independent
Socket.IO clients use WebSocket and HTTP polling respectively. They create
and join a private multiplayer room, ready up, start a match and verify
both vehicles move on both clients. Both sockets disconnect on exit.

For a manual test, open the public URL in two desktop browsers. Create a
room, share the six-character code, join it, then ready both players. The
host starts the round. Drive using WASD or the arrow keys.

## Updates and recovery

Before each deployment, commit the changes and push to origin/main. Verify
that the local HEAD matches the remote main branch and upload the source from
that commit. Schedule changes between games. Before replacing an existing image, tag it
for rollback. On this server the image is named car-sumo-game:latest.

```sh
cd /var/www/carsumo.de
docker image tag car-sumo-game:latest car-sumo-game:previous
```

Upload the updated source, then run the build and start commands above
and repeat the public smoke test. Keep the TLS configuration in place.
If the new version fails, restore the previous image:

```sh
docker image tag car-sumo-game:previous car-sumo-game:latest
docker compose up -d --no-build --force-recreate --wait game
```

A 502 response calls for checking the container health and proxy target.
For connection failures check the WebSocket upgrade headers and polling
requests at /socket.io/. Inspect resource usage with `docker stats --no-stream`.
The smoke test verifies functionality for two players. It does not establish
the concurrent match capacity of the VPS.
