#!/bin/bash
set -euo pipefail
swiftc -frontend -parse -target arm64-apple-ios17.0 Relay/*.swift
swiftc -swift-version 5 Relay/Models.swift Relay/Client.swift Checks/Test.swift -o /tmp/test
/tmp/test
swiftc -swift-version 5 Relay/Models.swift Relay/Client.swift Checks/Integration.swift -o /tmp/integration
node Checks/HTTPS.mjs &
pid=$!
trap 'kill "$pid" || true' EXIT
for n in {1..30}; do
  if [[ -f /tmp/listening ]]; then break; fi
  sleep 0.2
done
SSL_CERT_FILE=/certs/test.crt /tmp/integration
