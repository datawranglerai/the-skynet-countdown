#!/bin/sh
set -eu

containerboot_pid=""
listener_pid=""

stop_children() {
  trap - HUP INT TERM
  [ -z "${listener_pid}" ] || kill "${listener_pid}" 2>/dev/null || true
  [ -z "${containerboot_pid}" ] || kill "${containerboot_pid}" 2>/dev/null || true
  [ -z "${listener_pid}" ] || wait "${listener_pid}" 2>/dev/null || true
  [ -z "${containerboot_pid}" ] || wait "${containerboot_pid}" 2>/dev/null || true
}

handle_signal() {
  stop_children
  exit 0
}

trap handle_signal HUP INT TERM

/usr/local/bin/containerboot &
containerboot_pid=$!

until /usr/local/bin/tailscale ip -4 >/dev/null 2>&1; do
  if ! kill -0 "${containerboot_pid}" 2>/dev/null; then
    stop_children
    exit 1
  fi
  sleep 1
done

/usr/bin/nc -ll -p 5432 -e /usr/local/bin/tailscale nc skynet-db-gateway 5432 &
listener_pid=$!

while kill -0 "${containerboot_pid}" 2>/dev/null && kill -0 "${listener_pid}" 2>/dev/null; do
  sleep 1
done

stop_children
exit 1
