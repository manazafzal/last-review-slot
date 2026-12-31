#!/usr/bin/env bash
# Disposable native recovery drill. No existing DB or external URL is accepted.
set -euo pipefail
cd "$(dirname "$0")/.."
bin="${PG_BIN_DIR:?Set PG_BIN_DIR to the local PostgreSQL tools}"
share="${PG_SHARE_DIR:?Set PG_SHARE_DIR to the local PostgreSQL share}"
tmp="$(mktemp -d /tmp/proof-restore.XXXXXX)"
port="$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1]);s.close()')"
cleanup() { "$bin/pg_ctl" -D "$tmp/data" -m fast -w stop >/dev/null 2>&1 || true; rm -rf "$tmp"; }
trap cleanup EXIT
"$bin/initdb" -D "$tmp/data" -L "$share" --locale=C.UTF-8 --encoding=UTF8 --auth=trust --username=proof_admin >/dev/null
"$bin/pg_ctl" -D "$tmp/data" -l "$tmp/log" -o "-h 127.0.0.1 -p $port -k ''" -w start >/dev/null
psql=("$bin/psql" -X -h 127.0.0.1 -p "$port" -U proof_admin -v ON_ERROR_STOP=1)
"${psql[@]}" -d postgres -c 'CREATE DATABASE proof_fixture;' >/dev/null
"${psql[@]}" -d proof_fixture -c 'CREATE ROLE proofweave_operator LOGIN; CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;' >/dev/null
"${psql[@]}" -d proof_fixture -f db/001_proofweave.sql >/dev/null
"${psql[@]}" -d proof_fixture -f db/002_curated_fixtures.sql >/dev/null
export PROOF_ADMIN="postgresql://proof_admin@127.0.0.1:$port/proof_fixture"
export PROOF_OPERATOR="postgresql://proofweave_operator@127.0.0.1:$port/proof_fixture"
export PROOF_RESTORE_WORK="$tmp"
node tests/restore.mjs
