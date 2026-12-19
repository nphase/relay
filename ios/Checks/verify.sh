#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
test -f ../server.mjs || { echo "Run inside the ios directory of the Relay server repository."; exit 1; }
keys=$(mktemp -d)
trap 'rm -f -- "$keys/test.crt" "$keys/test.key"; rmdir "$keys"' EXIT
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -keyout "$keys"/test.key -out "$keys"/test.crt -subj '/CN=127.0.0.1' -addext 'subjectAltName=IP:127.0.0.1' 2>/dev/null
docker run -v "$keys:/certs:ro" -v "$keys/test.crt:/etc/ssl/certs/ca-certificates.crt:ro"  --rm --network none --user "$(id -u):$(id -g)" -e HOME=/tmp -v "$(command -v node):/usr/local/bin/node:ro" -v "$PWD/..:/app:ro" -w /app/ios swift:6.1-bookworm bash Checks/run-linux.sh
