#!/bin/sh
set -eu

# The agent socket and askpass scratch files live only in container tmpfs.
umask 077
mkdir -p /run/spi-agent/app /run/spi-runtime/app /app/database
chmod 700 /run/spi-agent/app /run/spi-runtime/app

export SSH_AUTH_SOCK="${SPI_HPC_AGENT_SOCKET:-/run/spi-agent/app/agent.sock}"
mkdir -p "$(dirname "$SSH_AUTH_SOCK")"

# Run the SSH agent in the foreground as a child of this entrypoint. Its socket
# disappears with the container because /run/spi-agent is a tmpfs mount.
ssh-agent -D -a "$SSH_AUTH_SOCK" >/dev/null 2>&1 &
agent_pid=$!

ready=0
attempt=0
while [ "$attempt" -lt 50 ]; do
  if [ -S "$SSH_AUTH_SOCK" ]; then
    ready=1
    break
  fi
  if ! kill -0 "$agent_pid" 2>/dev/null; then
    break
  fi
  attempt=$((attempt + 1))
  sleep 0.1
done

if [ "$ready" -ne 1 ]; then
  echo "SPI could not start its internal OpenSSH agent." >&2
  kill "$agent_pid" 2>/dev/null || true
  exit 1
fi

exec "$@"
