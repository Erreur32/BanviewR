#!/bin/sh
# CI only: a real first install of the binary agent (npm run build:agent first), then the modes of
# the files it leaves. It writes into /etc, /opt and systemd: made for a machine thrown away after.
# The release key is never on GitHub, so the installer runs as a copy that trusts a key made here,
# the only line that differs. A small server plays the central, for the agent to enrol and stay up.
set -eu

[ "${CI:-}" = "true" ] || { echo "This installs the agent for real: CI only" >&2; exit 1; }
[ ! -e /etc/banviewr-agent ] || { echo "An agent is already here: not a first install" >&2; exit 1; }

root=$(cd "$(dirname "$0")/.." && pwd)
bin="$root/dist-agent/banviewr-agent"
version=$("$bin" --version)
case "$(uname -m)" in
  x86_64) file="banviewr-agent-linux-amd64" ;;
  aarch64) file="banviewr-agent-linux-arm64" ;;
  *) echo "No agent for $(uname -m)" >&2; exit 1 ;;
esac
work=$(mktemp -d)
central=""
trap '[ -z "$central" ] || kill "$central" 2>/dev/null || true; rm -rf "$work"' EXIT

# A release signed as scripts/sign-release.mjs does
cp "$bin" "$work/$file"
(cd "$work" && sha256sum "$file" >SHA256SUMS)
openssl genpkey -algorithm ed25519 -out "$work/key.pem"
{ printf 'BanviewR release %s\n' "$version" && cat "$work/SHA256SUMS"; } >"$work/signed"
openssl pkeyutl -sign -inkey "$work/key.pem" -rawin -in "$work/signed" | openssl base64 -A >"$work/SHA256SUMS.sig"
key=$(openssl pkey -in "$work/key.pem" -pubout -outform DER | openssl base64 -A)
sed "s|^RELEASE_KEYS=.*|RELEASE_KEYS=\"$key\"|" "$root/scripts/install-agent.sh" >"$work/install-agent.sh"

# The installer only asks that fail2ban's client exists
if ! command -v fail2ban-client >/dev/null 2>&1; then
  printf '#!/bin/sh\nexit 1\n' >"$work/fail2ban-client"
  sudo install -m 755 "$work/fail2ban-client" /usr/local/bin/fail2ban-client
fi

node -e '
  const body = JSON.stringify({ success: true, result: { ok: true, hostId: 1, secret: "ci-only" } });
  require("node:http").createServer((_req, res) => res.setHeader("content-type", "application/json").end(body))
    .listen(0, "127.0.0.1", function () { require("node:fs").writeFileSync(process.argv[1], String(this.address().port)); });
' "$work/port" &
central=$!
tries=0
while [ ! -s "$work/port" ] && [ "$tries" -lt 20 ]; do
  sleep 0.5
  tries=$((tries + 1))
done
[ -s "$work/port" ] || { echo "The test central did not start" >&2; exit 1; }

# The usual umask of a root shell: the modes must come from the installer
umask 022
sudo sh "$work/install-agent.sh" --version "$version" --file "$work/$file" \
  --central "http://127.0.0.1:$(cat "$work/port")" --insecure --code bvre_ci

bad=0
check_mode() {
  mode=$(sudo stat -c %a "$2")
  if [ "$mode" = "$1" ]; then
    echo "ok: $2 is $mode"
  else
    echo "::error::$2 is $mode after a first install, $1 expected"
    bad=1
  fi
}
# Readable by all, or systemd warns about it each time it reads the file; no secret in it
check_mode 644 /etc/systemd/system/banviewr-agent.service
# Holds the enrolment code: root only
check_mode 600 /etc/banviewr-agent/agent.env
exit "$bad"
