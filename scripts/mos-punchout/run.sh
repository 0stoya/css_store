#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
test -f scripts/mos-punchout/server.mjs
node -e 'require("node:sqlite");require("saxes");require("typescript")'
NODE_ENV=production node --test tests/punchout*.test.mjs
echo MOS_PUNCHOUT_LOCAL_CHECK_PASS
case "${1:-check}" in
  check) exit 0 ;;
  fixture) exec node scripts/mos-punchout/server.mjs fixture ;;
  mos) exec node scripts/mos-punchout/server.mjs mos ;;
  *) echo "Expected check, fixture or mos" >&2; exit 2 ;;
esac
