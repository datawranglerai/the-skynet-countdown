#!/bin/sh

set -eu
umask 077

required_hosts='localhost postgres.railway.internal skynetdb.railway.internal'
leaf_days=${SKYNETDB_LEAF_DAYS:-365}

status() {
  printf '%s\n' "$1"
}

fail() {
  printf 'SkynetDB certificate renewal failed: %s\n' "$1" >&2
  exit 1
}

if [ "${RAILWAY_PROJECT_ID:-}" != 'f3eec9f8-397e-4889-b849-d3b8c7d6ee32' ] ||
   [ "${RAILWAY_ENVIRONMENT_ID:-}" != '83de55c5-2e91-4b04-a872-1d5fe7bfdf44' ] ||
   [ "${RAILWAY_SERVICE_ID:-}" != '0dd76e4c-92cf-436e-ab02-d0c8ea60f005' ]; then
  fail 'this script may run only on the production SkynetDB service'
fi

if [ "$#" -ne 2 ]; then
  fail 'usage: renew-skynetdb-leaf.sh CERT_DIRECTORY EXPECTED_CA_SHA256'
fi

cert_dir=$1
expected_fingerprint=$(printf '%s' "$2" | tr -d ':[:space:]' | tr '[:lower:]' '[:upper:]')

case "$expected_fingerprint" in
  *[!0-9A-F]*|'') fail 'the expected CA fingerprint is invalid' ;;
esac
[ "${#expected_fingerprint}" -eq 64 ] || fail 'the expected CA fingerprint is invalid'

case "$leaf_days" in
  *[!0-9]*|'') fail 'SKYNETDB_LEAF_DAYS must be a positive integer' ;;
esac
[ "$leaf_days" -ge 1 ] || fail 'SKYNETDB_LEAF_DAYS must be a positive integer'
[ "$leaf_days" -le 397 ] || fail 'SKYNETDB_LEAF_DAYS must not exceed 397'

[ -d "$cert_dir" ] || fail 'the certificate directory does not exist'
ca_cert=$cert_dir/root.crt
ca_key=$cert_dir/root.key
server_cert=$cert_dir/server.crt
server_key=$cert_dir/server.key
rollback_cert=$cert_dir/server.crt.pre-skynetdb-san
lock_dir=$cert_dir/.renew-skynetdb-leaf.lock

for required_file in "$ca_cert" "$ca_key" "$server_cert" "$server_key"; do
  [ -f "$required_file" ] || fail 'a required certificate file is missing'
done

command -v openssl >/dev/null 2>&1 || fail 'openssl is required'
command -v mktemp >/dev/null 2>&1 || fail 'mktemp is required'

mkdir "$lock_dir" 2>/dev/null || fail 'another certificate renewal is in progress'
temporary_csr=
temporary_cert=
temporary_extensions=
temporary_backup=

cleanup() {
  [ -z "$temporary_csr" ] || rm -f "$temporary_csr"
  [ -z "$temporary_cert" ] || rm -f "$temporary_cert"
  [ -z "$temporary_extensions" ] || rm -f "$temporary_extensions"
  [ -z "$temporary_backup" ] || rm -f "$temporary_backup"
  rmdir "$lock_dir" 2>/dev/null || true
}
trap cleanup 0
trap 'exit 1' HUP INT TERM

openssl x509 -in "$ca_cert" -noout >/dev/null 2>&1 || fail 'the CA certificate is invalid'
openssl pkey -in "$ca_key" -noout >/dev/null 2>&1 || fail 'the CA private key is invalid'
openssl x509 -in "$server_cert" -noout >/dev/null 2>&1 || fail 'the server certificate is invalid'
openssl pkey -in "$server_key" -noout >/dev/null 2>&1 || fail 'the server private key is invalid'

actual_fingerprint=$(openssl x509 -in "$ca_cert" -noout -fingerprint -sha256 2>/dev/null | sed 's/^[^=]*=//' | tr -d ':[:space:]' | tr '[:lower:]' '[:upper:]')
[ "$actual_fingerprint" = "$expected_fingerprint" ] || fail 'the CA fingerprint does not match'

key_digest() {
  openssl pkey -in "$1" -pubout -outform DER 2>/dev/null |
    openssl dgst -sha256 2>/dev/null |
    sed 's/^[^=]*= *//'
}

cert_digest() {
  openssl x509 -in "$1" -pubkey -noout 2>/dev/null |
    openssl pkey -pubin -outform DER 2>/dev/null |
    openssl dgst -sha256 2>/dev/null |
    sed 's/^[^=]*= *//'
}

[ "$(key_digest "$ca_key")" = "$(cert_digest "$ca_cert")" ] || fail 'the CA key does not match its certificate'
[ "$(key_digest "$server_key")" = "$(cert_digest "$server_cert")" ] || fail 'the server key does not match its certificate'
openssl verify -no_check_time -CAfile "$ca_cert" "$ca_cert" >/dev/null 2>&1 || fail 'the expected CA certificate is not self-trusted'
openssl verify -no_check_time -purpose sslserver -CAfile "$ca_cert" "$server_cert" >/dev/null 2>&1 || fail 'the existing server certificate is not trusted by the expected CA'

certificate_has_required_names() {
  candidate_cert=$1
  for required_host in $required_hosts; do
    openssl verify -purpose sslserver -CAfile "$ca_cert" -verify_hostname "$required_host" "$candidate_cert" >/dev/null 2>&1 || return 1
  done
}

if openssl verify -purpose sslserver -CAfile "$ca_cert" "$server_cert" >/dev/null 2>&1 &&
   certificate_has_required_names "$server_cert"; then
  status 'SkynetDB certificate already covers all required private names.'
  exit 0
fi

guard_seconds=$((leaf_days * 86400 + 86400))
openssl x509 -in "$ca_cert" -noout -checkend "$guard_seconds" >/dev/null 2>&1 || fail 'the CA expires too soon to issue the requested leaf certificate'

temporary_csr=$(mktemp "$cert_dir/.skynetdb-csr.XXXXXX") || fail 'could not create a temporary CSR'
temporary_cert=$(mktemp "$cert_dir/.skynetdb-leaf.XXXXXX") || fail 'could not create a temporary certificate'
temporary_extensions=$(mktemp "$cert_dir/.skynetdb-extensions.XXXXXX") || fail 'could not create a temporary extension file'

cat >"$temporary_extensions" <<'EOF'
[v3_server]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = DNS:localhost,DNS:postgres.railway.internal,DNS:skynetdb.railway.internal
EOF

openssl req -new -sha256 -key "$server_key" -subj '/CN=skynetdb.railway.internal' -out "$temporary_csr" >/dev/null 2>&1 || fail 'could not create the server CSR'
serial_number=$(openssl rand -hex 16 2>/dev/null) || fail 'could not generate a certificate serial number'
openssl x509 -req -sha256 -in "$temporary_csr" -CA "$ca_cert" -CAkey "$ca_key" \
  -set_serial "0x$serial_number" -days "$leaf_days" -extfile "$temporary_extensions" \
  -extensions v3_server -out "$temporary_cert" >/dev/null 2>&1 || fail 'could not issue the server certificate'

openssl x509 -in "$temporary_cert" -noout >/dev/null 2>&1 || fail 'the issued server certificate is invalid'
[ "$(key_digest "$server_key")" = "$(cert_digest "$temporary_cert")" ] || fail 'the issued certificate does not match the existing server key'
openssl verify -purpose sslserver -CAfile "$ca_cert" "$temporary_cert" >/dev/null 2>&1 || fail 'the issued certificate failed CA verification'
certificate_has_required_names "$temporary_cert" || fail 'the issued certificate is missing a required private name'

if [ ! -e "$rollback_cert" ]; then
  temporary_backup=$(mktemp "$cert_dir/.skynetdb-rollback.XXXXXX") || fail 'could not prepare the rollback certificate'
  cp -p "$server_cert" "$temporary_backup" || fail 'could not preserve the rollback certificate'
  mv "$temporary_backup" "$rollback_cert" || fail 'could not preserve the rollback certificate'
  temporary_backup=
fi

# The Railway Postgres image uses GNU coreutils. Match the existing public
# leaf's ownership and mode before replacing it on the volume.
chown --reference="$server_cert" "$temporary_cert" || fail 'could not preserve certificate ownership'
chmod --reference="$server_cert" "$temporary_cert" || fail 'could not preserve certificate permissions'
mv "$temporary_cert" "$server_cert" || fail 'could not replace the server certificate'
temporary_cert=

status 'SkynetDB certificate renewed for all required private names.'
