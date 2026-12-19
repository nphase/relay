#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
xcodebuild -project Relay.xcodeproj -scheme Relay -configuration Debug -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
out="$(mktemp -d)"
trap 'rm -f -- "$out/test"; rmdir "$out"' EXIT
xcrun swiftc -swift-version 5 Relay/Models.swift Relay/Client.swift Checks/Test.swift -o "$out/test"
"$out/test"
