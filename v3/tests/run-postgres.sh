#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
: "${PG_BIN_DIR:=/tmp/gateway-pg-binaries/root/usr/lib/postgresql/17/bin}"
: "${PG_SHARE_DIR:=/tmp/gateway-pg-binaries/root/usr/share/postgresql/17}"
bin="$PG_BIN_DIR"; tmp="$(mktemp -d /tmp/proofweave-v3-db.XXXXXX)"
port="$(python - <<'PY'
import socket
with socket.socket() as s:
 s.bind(('127.0.0.1',0));print(s.getsockname()[1])
PY
)"
trap '"$bin/pg_ctl" -D "$tmp/data" -m fast -w stop >/dev/null 2>&1 || true; rm -rf "$tmp"' EXIT
"$bin/initdb" -D "$tmp/data" -L "$PG_SHARE_DIR" --locale=C.UTF-8 --encoding=UTF8 --auth=trust --username=proof_admin >/dev/null
"$bin/pg_ctl" -D "$tmp/data" -l "$tmp/log" -o "-h 127.0.0.1 -p $port -k ''" -w start >/dev/null
psql=("$bin/psql" -X -h 127.0.0.1 -p "$port" -U proof_admin -v ON_ERROR_STOP=1)
"${psql[@]}" -d postgres -c 'CREATE DATABASE proof_fixture;' >/dev/null
"${psql[@]}" -d proof_fixture -c 'CREATE ROLE proofweave_operator LOGIN; CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;' >/dev/null
"${psql[@]}" -d proof_fixture -f db/001_proofweave.sql >/dev/null
"${psql[@]}" -d proof_fixture -f db/002_curated_fixtures.sql >/dev/null
PROOF_ADMIN="postgresql://proof_admin@127.0.0.1:$port/proof_fixture" PROOF_OPERATOR="postgresql://proofweave_operator@127.0.0.1:$port/proof_fixture" node --test tests/postgres.test.mjs
PROOF_ADMIN="postgresql://proof_admin@127.0.0.1:$port/proof_fixture" node tests/contention.mjs
