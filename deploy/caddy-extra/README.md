# Extra Caddy site blocks

Every `*.caddy` file in this directory is imported at the top level of the
site's Caddyfile (the directory is mounted read-only at `/etc/caddy/extra`).
Nothing here is required: with no file, Caddy only logs
`No files matching import glob pattern` and serves `SITE_DOMAIN` alone.

The usual reason to add one is a `www` host. Create `www.caddy` next to this
file (and point the `www` DNS record at the same server):

```caddyfile
www.example.com {
    redir https://example.com{uri} permanent
}
```

Then reload the web server:

```sh
docker compose --env-file deploy/.env.production -f deploy/docker-compose.prod.yml up -d caddy
```
