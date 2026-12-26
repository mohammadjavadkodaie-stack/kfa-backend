#!/bin/sh
# Stage 35: the TLS certificates the production stack speaks inside Docker.
#
# Production refuses a database URL without `sslmode=require` and a Redis URL
# that is not `rediss://`, so both services present a certificate. On a single
# host there is no public name for them: one private CA created here signs a
# certificate for the compose service names (`postgres`, `redis`), and the
# backend trusts that CA through NODE_EXTRA_CA_CERTS. Prisma's `sslmode=require`
# encrypts the database hop without verifying the issuer, ioredis verifies the
# Redis certificate against the CA it is handed.
#
# Run once on the server, from the repository root, as root:
#
#   ./deploy/make-certs.sh
#
# Everything lands in `deploy/certs` (ignored by git). Re-running replaces the
# certificates; restart postgres and redis afterwards.
set -eu

DIR="$(dirname "$0")/certs"
DAYS=3650

mkdir -p "$DIR/pg" "$DIR/redis"
chmod 700 "$DIR"

# 1. The deployment's own CA.
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
  -days "$DAYS" -subj "/CN=KFA internal CA" \
  -keyout "$DIR/ca.key" -out "$DIR/ca.crt" 2>/dev/null

# 2. One server certificate for both service names.
openssl req -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
  -subj "/CN=postgres" \
  -keyout "$DIR/server.key" -out "$DIR/server.csr" 2>/dev/null
cat > "$DIR/server.ext" <<'EOF'
subjectAltName = DNS:postgres, DNS:redis, DNS:localhost, IP:127.0.0.1
extendedKeyUsage = serverAuth
EOF
openssl x509 -req -in "$DIR/server.csr" -CA "$DIR/ca.crt" -CAkey "$DIR/ca.key" \
  -CAcreateserial -days "$DAYS" -extfile "$DIR/server.ext" \
  -out "$DIR/server.crt" 2>/dev/null
rm -f "$DIR/server.csr" "$DIR/server.ext"

# 3. Per-service copies with the ownership each image reads them with:
#    postgres runs as uid 70, redis as uid 999, the backend only needs ca.crt.
#    Redis is also given the CA: its mutual-TLS options take a CA file even when
#    `--tls-auth-clients no` turns client certificates off.
for service in pg redis; do
  cp "$DIR/server.crt" "$DIR/$service/server.crt"
  cp "$DIR/server.key" "$DIR/$service/server.key"
  cp "$DIR/ca.crt" "$DIR/$service/ca.crt"
done

if [ "$(id -u)" = 0 ]; then
  chown 70:70 "$DIR/pg/server.crt" "$DIR/pg/server.key"
  chown 999:999 "$DIR/redis/server.crt" "$DIR/redis/server.key"
fi
chmod 600 "$DIR/ca.key" "$DIR/server.key" "$DIR/pg/server.key" "$DIR/redis/server.key"
chmod 644 "$DIR/ca.crt" "$DIR/server.crt" \
  "$DIR/pg/server.crt" "$DIR/pg/ca.crt" \
  "$DIR/redis/server.crt" "$DIR/redis/ca.crt"

echo "certificates written to $DIR (valid $DAYS days)"