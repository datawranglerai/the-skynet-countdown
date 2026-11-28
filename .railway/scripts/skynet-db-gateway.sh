#!/bin/sh
set -eu
umask 077

cat >"${TS_SERVE_CONFIG}" <<'JSON'
{
  "TCP": {
    "5432": {
      "TCPForward": "skynetdb.railway.internal:5432"
    }
  }
}
JSON

exec /usr/local/bin/containerboot
