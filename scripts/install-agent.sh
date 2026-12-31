#!/bin/sh
# BanviewR agent without Docker: one binary and a systemd service, on a machine that runs fail2ban.
# The agent opens the connection to the central itself: nothing listens here, no port to open.
#
#   install-agent.sh --version X.Y.Z --central https://banviewr.example.org --code bvre_...
#   install-agent.sh --version X.Y.Z --upgrade      new binary, settings and secret kept
#   install-agent.sh --uninstall                    service and binary removed, settings set aside
#   --file <binary>   installs a binary already on this machine (no Internet access here): copy
#                     the one of this machine's platform, SHA256SUMS and SHA256SUMS.sig from the same
#                     release page into one folder, nothing is downloaded; the same checks are made
#   --sums <file>     the SHA256SUMS of that release (and its .sig), when not next to the binary
#   --write --config read|write --blocklists --logs
#                     turn these rights on in agent.env (AGENT_WRITE, AGENT_CONFIG, AGENT_BLOCKLISTS,
#                     AGENT_LOGS). Left out, a right keeps its current value: off on a first install
#   --fingerprint AB:CD:...
#                     a central reached by IP in https on its AGENT_TLS_PORT: the SHA-256 of its own
#                     certificate (CENTRAL_FINGERPRINT), the only one the agent then trusts
#   --insecure        accepts an http:// --central (AGENT_ALLOW_INSECURE), refused otherwise: the code,
#                     the secret and the bans then cross the network in clear. A LAN or a VPN only
#   --auto-update | --no-auto-update
#                     lets the central update this agent to its own version (AGENT_AUTO_UPDATE): the
#                     agent then downloads and checks that release itself, as this script does
#
# The central's Instances page ("Add an agent", Binary) writes the first line for you, rights included.
# Without --file, it downloads the binary of that exact version from the project's GitHub releases and checks it
# against the SHA256SUMS file of the same release, whose signature must come from one of the keys below
# (OpenSSL 3 needed). Never an older version than the one installed. It updates by itself only with --auto-update.
set -eu

REPO="https://github.com/Erreur32/BanviewR"
# Its own folder, which the service may write only with --auto-update; a link keeps the command at
# its old place (before 0.42.0 the binary itself was there)
BIN_DIR="/opt/banviewr-agent"
BIN="$BIN_DIR/banviewr-agent"
LINK="/usr/local/bin/banviewr-agent"
ETC="/etc/banviewr-agent"
ENV_FILE="$ETC/agent.env"
STATE="/var/lib/banviewr-agent"
UNIT="/etc/systemd/system/banviewr-agent.service"
SERVICE="banviewr-agent.service"
# Public keys that sign releases (Ed25519), the same as server/releaseKeys.json
RELEASE_KEYS="MCowBQYDK2VwAyEAhIJ+PnO3dFlFtzDLuPo0E64udJlX71iWqNlZV7rqekY="

VERSION=""
CENTRAL=""
CODE=""
FILE=""
SUMS=""
FINGERPRINT=""
INSECURE=""
ACTION="install"
# Rights asked on the command line, "KEY=value" lines; empty = leave agent.env as it is
RIGHTS=""

fail() {
  echo "Error: $*" >&2
  exit 1
}

# The signature covers the version and SHA256SUMS ($1 version, $2 folder holding both files)
check_signature() {
  [ -n "$RELEASE_KEYS" ] || fail "this installer carries no release key: take the one of a published release"
  command -v openssl >/dev/null 2>&1 || fail "openssl is needed to check the release's signature"
  openssl pkeyutl -help 2>&1 | grep -q -e '-rawin' ||
    fail "$(openssl version) cannot check this release's signature (OpenSSL 3 needed): use the Docker agent"
  { printf 'BanviewR release %s\n' "$1" && cat "$2/SHA256SUMS"; } >"$2/signed"
  openssl base64 -d -A -in "$2/SHA256SUMS.sig" -out "$2/signature" 2>/dev/null || return 1
  for key in $RELEASE_KEYS; do
    printf -- '-----BEGIN PUBLIC KEY-----\n%s\n-----END PUBLIC KEY-----\n' "$key" >"$2/key.pem"
    if openssl pkeyutl -verify -pubin -inkey "$2/key.pem" -rawin -in "$2/signed" -sigfile "$2/signature" >/dev/null 2>&1; then
      return 0
    fi
  done
  return 1
}

while [ $# -gt 0 ]; do
  case "$1" in
    --version) VERSION="${2:-}"; shift 2 ;;
    --central) CENTRAL="${2:-}"; shift 2 ;;
    --code) CODE="${2:-}"; shift 2 ;;
    --fingerprint) FINGERPRINT="${2:-}"; shift 2 ;;
    --insecure) INSECURE=1; shift ;;
    --file) FILE="${2:-}"; shift 2 ;;
    --sums) SUMS="${2:-}"; shift 2 ;;
    --write) RIGHTS="$RIGHTS AGENT_WRITE=true"; shift ;;
    --config)
      case "${2:-}" in
        read) RIGHTS="$RIGHTS AGENT_CONFIG=read" ;;
        write) RIGHTS="$RIGHTS AGENT_CONFIG=true" ;;
        *) fail "--config takes read or write" ;;
      esac
      shift 2 ;;
    --blocklists) RIGHTS="$RIGHTS AGENT_BLOCKLISTS=true"; shift ;;
    --logs) RIGHTS="$RIGHTS AGENT_LOGS=true"; shift ;;
    --auto-update) RIGHTS="$RIGHTS AGENT_AUTO_UPDATE=true"; shift ;;
    --no-auto-update) RIGHTS="$RIGHTS AGENT_AUTO_UPDATE=false"; shift ;;
    --upgrade) ACTION="upgrade"; shift ;;
    --uninstall) ACTION="uninstall"; shift ;;
    -h | --help) sed -n '2,27p' "$0" 2>/dev/null | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) fail "unknown option $1" ;;
  esac
done

[ "$(id -u)" -eq 0 ] || fail "run this as root (fail2ban's socket and the firewall are root-only)"
[ -d /run/systemd/system ] || fail "systemd is not running here: this installer only knows systemd"

stamp() { date +%Y%m%d_%H%M%S; }

uninstall() {
  if systemctl list-unit-files "$SERVICE" >/dev/null 2>&1; then
    systemctl disable --now "$SERVICE" >/dev/null 2>&1 || true
  fi
  # The blocklists the central loaded here: nobody would keep them up to date any more
  agent_bin="$BIN"
  [ -x "$agent_bin" ] || agent_bin="$LINK"
  if [ -x "$agent_bin" ] && [ -f "$ENV_FILE" ]; then
    (
      set -a
      # shellcheck disable=SC1090 # the agent's own settings, root-only
      . "$ENV_FILE"
      set +a
      "$agent_bin" --drop-blocklists
    ) || echo "Could not remove the blocklists (ipsets bvr-ag-*): check the firewall by hand" >&2
  fi
  # The earlier binaries (.bak) stay in $BIN_DIR
  rm -f "$UNIT" "$BIN" "$BIN.new" "$LINK"
  systemctl daemon-reload
  # Set aside, never erased: the settings and the agent's secret
  aside=$(stamp)
  if [ -d "$ETC" ]; then mv "$ETC" "$ETC.removed.$aside"; fi
  if [ -d "$STATE" ]; then mv "$STATE" "$STATE.removed.$aside"; fi
  echo "BanviewR agent removed. Settings and secret set aside with the suffix .removed.$aside"
  echo "On the central, delete this instance (Instances page) so that its secret stops being valid."
}

if [ "$ACTION" = "uninstall" ]; then
  uninstall
  exit 0
fi

# grep reads line by line: a value holding a line break would pass on its first line, then write
# lines of its own into agent.env
for value in "$VERSION" "$CENTRAL" "$CODE" "$FINGERPRINT"; do
  [ "$(printf '%s' "$value" | wc -l)" -eq 0 ] || fail "an option holds a line break"
done
echo "$VERSION" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || fail "--version X.Y.Z is required (the central's version)"
if [ "$ACTION" = "upgrade" ] && [ ! -f "$ENV_FILE" ]; then
  fail "no agent installed here ($ENV_FILE is missing): nothing to upgrade"
fi
if [ "$ACTION" = "install" ] && [ ! -f "$ENV_FILE" ] && { [ -z "$CENTRAL" ] || [ -z "$CODE" ]; }; then
  fail "--central and --code are required for a first install"
fi
if [ -n "$CENTRAL" ]; then
  echo "$CENTRAL" | grep -Eq '^https?://[][A-Za-z0-9._:/-]+$' || fail "--central is not an http(s) address"
  # Plain http is a choice (an IP on a LAN, a VPN, a filtered port), never taken from the address
  # alone: the central's page adds --insecure when it is made there; https turns it off again
  case "$CENTRAL" in
    http://*)
      [ -n "$INSECURE" ] || fail "--central is plain http: the code, the agent's secret and the bans would cross the network in clear. Use https, or add --insecure to accept it"
      RIGHTS="$RIGHTS AGENT_ALLOW_INSECURE=true" ;;
    *) RIGHTS="$RIGHTS AGENT_ALLOW_INSECURE=false" ;;
  esac
  # A new address comes with its own pin, or none: an old one would refuse the new central
  RIGHTS="$RIGHTS CENTRAL_FINGERPRINT=$FINGERPRINT"
fi
if [ -n "$INSECURE" ]; then
  case "$CENTRAL" in http://*) ;; *) fail "--insecure goes with an http:// --central" ;; esac
fi
if [ -n "$FINGERPRINT" ]; then
  [ -n "$CENTRAL" ] || fail "--fingerprint goes with --central"
  echo "$FINGERPRINT" | grep -Eq '^([0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2}$' || fail "--fingerprint is not a SHA-256 fingerprint (AB:CD:...)"
  case "$CENTRAL" in https://*) ;; *) fail "--fingerprint needs an https:// --central" ;; esac
fi
if [ -n "$CODE" ]; then
  echo "$CODE" | grep -Eq '^bvre_[A-Za-z0-9_-]+$' || fail "--code is not an enrolment code (bvre_...)"
fi

case "$(uname -m)" in
  x86_64 | amd64) ARCH="amd64" ;;
  aarch64 | arm64) ARCH="arm64" ;;
  *) fail "no binary for $(uname -m) (amd64 and arm64 only): use the Docker agent" ;;
esac

# The binary is Node's official build: glibc 2.28 or later (Debian 10, Ubuntu 20.04, RHEL 8)
libc=$(getconf GNU_LIBC_VERSION 2>/dev/null | awk '{print $2}') || libc=""
[ -n "$libc" ] || fail "this system does not use glibc (Alpine?): use the Docker agent"
if [ "$(printf '%s\n2.28\n' "$libc" | sort -V | head -n 1)" != "2.28" ]; then
  fail "glibc $libc is too old (2.28 needed): use the Docker agent"
fi

command -v fail2ban-client >/dev/null 2>&1 || fail "fail2ban-client not found: the agent serves an installed fail2ban"

# A genuine older release holds holes fixed since: going back is done by hand, from the .bak kept in $BIN_DIR
if [ -x "$BIN" ]; then
  installed=$("$BIN" --version 2>/dev/null) || installed=""
  if echo "$installed" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' && [ "$installed" != "$VERSION" ] &&
    [ "$(printf '%s\n%s\n' "$installed" "$VERSION" | sort -V | tail -n 1)" = "$installed" ]; then
    fail "version $installed is installed here, newer than $VERSION"
  fi
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
file="banviewr-agent-linux-$ARCH"
if [ -n "$FILE" ]; then
  [ -f "$FILE" ] || fail "--file $FILE: no such file"
  # Checked as a download is: a binary run as root must be the one the release lists
  [ -n "$SUMS" ] || SUMS="$(dirname "$FILE")/SHA256SUMS"
  [ -f "$SUMS" ] || fail "no SHA256SUMS next to $FILE: copy it from the same release page (or pass --sums)"
  cp "$FILE" "$tmp/$file"
  [ -f "$SUMS.sig" ] || fail "no $SUMS.sig: copy SHA256SUMS.sig from the same release page"
  cp "$SUMS" "$tmp/SHA256SUMS"
  cp "$SUMS.sig" "$tmp/SHA256SUMS.sig"
  check_signature "$VERSION" "$tmp" || fail "$SUMS is not signed for version $VERSION"
  (cd "$tmp" && grep " $file\$" SHA256SUMS | sha256sum -c - >/dev/null 2>&1) ||
    fail "$FILE is not the $file of that SHA256SUMS (another version or platform, or altered)"
elif [ -n "$SUMS" ]; then
  fail "--sums goes with --file"
else
  if command -v curl >/dev/null 2>&1; then
    fetch() {
      url=$1
      target=$2
      curl -fsSL --proto '=https' --tlsv1.2 -o "$target" "$url"
    }
  elif command -v wget >/dev/null 2>&1; then
    fetch() {
      url=$1
      target=$2
      wget -q --https-only -O "$target" "$url"
    }
  else
    fail "curl or wget is needed to download the binary (or copy it here and pass --file)"
  fi
  base="$REPO/releases/download/v$VERSION"
  fetch "$base/SHA256SUMS" "$tmp/SHA256SUMS" || fail "download failed: $base/SHA256SUMS"
  fetch "$base/SHA256SUMS.sig" "$tmp/SHA256SUMS.sig" || fail "download failed: $base/SHA256SUMS.sig (a release before signatures?)"
  check_signature "$VERSION" "$tmp" || fail "the signature of release $VERSION is not valid: nothing installed"
  echo "Downloading $file $VERSION"
  fetch "$base/$file" "$tmp/$file" || fail "download failed: $base/$file"
  (cd "$tmp" && grep " $file\$" SHA256SUMS | sha256sum -c - >/dev/null 2>&1) || fail "checksum mismatch for $file"
fi
chmod 755 "$tmp/$file"
got=$("$tmp/$file" --version 2>/dev/null) || fail "the binary does not run on this machine"
[ "$got" = "$VERSION" ] || fail "the binary says version $got, $VERSION expected"

mkdir -p "$BIN_DIR"
chmod 755 "$BIN_DIR"
if [ -f "$BIN" ]; then
  cp -p "$BIN" "$BIN.bak.$(stamp)"
fi
# Before 0.42.0: the binary itself at the link's place, set aside next to the new one
if [ -f "$LINK" ] && [ ! -L "$LINK" ]; then
  mv "$LINK" "$BIN.bak.$(stamp)"
fi
install -m 755 "$tmp/$file" "$BIN"
ln -sfn "$BIN" "$LINK"

mkdir -p "$ETC"
chmod 700 "$ETC"
if [ ! -f "$ENV_FILE" ]; then
  umask 077
  cat >"$ENV_FILE" <<EOF
# BanviewR agent settings, read by systemd (banviewr-agent.service). Root only: after a change,
#   systemctl restart banviewr-agent
#CENTRAL_URL=https://banviewr.example.org
# One-time code, valid 15 minutes, only needed for the first start: this script takes it out once used
#ENROLL_CODE=bvre_...
DATA_DIR=$STATE

# Lets the central ban, unban and start, stop or reload jails here, each change written in this
# agent's log (journalctl -u banviewr-agent). Only this machine decides it, never the central.
#AGENT_WRITE=true
# Lets the central read fail2ban's files here (secrets masked) and, with AGENT_WRITE, change jail
# settings and the .local files of jail.d and filter.d. "read" shows the files only, never a change.
# The service may write these folders only when both are on: after changing either one by hand, run
# install-agent.sh --version X.Y.Z --upgrade again, a restart is not enough.
#AGENT_CONFIG=true
# Lets the central load its blocklists into this machine's firewall (ipsets bvr-ag-*), with
# AGENT_WRITE. Every entry is checked again here: never this machine's LAN, its DNS servers or
# the central. Off again, the agent removes them at its next start.
#AGENT_BLOCKLISTS=true
# Lets the central read fail2ban's own log here (Log page, attempts in progress, log lines of an
# address). Off by default: the log names addresses and users.
#AGENT_LOGS=true
# Lets the central update this agent to its own version: the agent downloads that release from the
# project's GitHub releases and checks it against SHA256SUMS. Set by install-agent.sh --auto-update,
# which also lets the service write $BIN_DIR (run it again to change this).
#AGENT_AUTO_UPDATE=true
# Set by this script with --insecure, for an http:// --central (an IP on a LAN, a VPN, a filtered port): the secret
# and the bans then cross the network in clear
#AGENT_ALLOW_INSECURE=true
# Set by this script with --fingerprint: the central's own certificate (reached by IP in https), the
# only one the agent trusts
#CENTRAL_FINGERPRINT=
# A central with a self-signed certificate: its CA, in PEM
#NODE_EXTRA_CA_CERTS=$ETC/central-ca.pem
EOF
elif [ -n "$CENTRAL$CODE$RIGHTS" ]; then
  cp -p "$ENV_FILE" "$ENV_FILE.bak.$(stamp)"
fi
# Sets KEY=value in agent.env: in place of its line, commented or not, else at the end. Only what
# was asked changes; the values were checked above and hold no quote, backslash or line break.
set_key() {
  awk -v key="$1" -v value="$2" '
    !done && ($0 ~ "^#?" key "=") { print key "=" value; done = 1; next }
    $0 ~ "^" key "=" { next }
    { print }
    END { if (!done) print key "=" value }
  ' "$ENV_FILE" >"$tmp/agent.env"
  cat "$tmp/agent.env" >"$ENV_FILE"
}
if [ -n "$CENTRAL" ]; then set_key CENTRAL_URL "$CENTRAL"; fi
if [ -n "$CODE" ]; then set_key ENROLL_CODE "$CODE"; fi
for right in $RIGHTS; do
  set_key "${right%%=*}" "${right#*=}"
done
chmod 600 "$ENV_FILE"

# Is this right on in agent.env? Read as the agent reads it (any spelling of true), last line wins
is_on() {
  key=$1
  grep "^$key=" "$ENV_FILE" | tail -n 1 |
    grep -Eiq "^$key=[\"']?(true|1|yes|on|y|enabled)[\"']?[[:space:]]*\$"
}
# Only then may the service write its own folder: to put a new binary there
WRITABLE_BIN=""
if is_on AGENT_AUTO_UPDATE; then WRITABLE_BIN="ReadWritePaths=$BIN_DIR"; fi
# And fail2ban's files, only when this machine lets the central change them: both rights are needed
WRITABLE_CONF=""
if is_on AGENT_CONFIG && is_on AGENT_WRITE; then
  WRITABLE_CONF="ReadWritePaths=-/etc/fail2ban/jail.d -/etc/fail2ban/filter.d -/etc/fail2ban/fail2ban.d"
fi

# The one-time code goes once it has served: nothing reads it again
clear_code() {
  sed 's/^ENROLL_CODE=.*/#ENROLL_CODE=bvre_.../' "$ENV_FILE" >"$tmp/agent.env"
  cat "$tmp/agent.env" >"$ENV_FILE"
}
SECRET_FILE="$STATE/agent-secret"
# Left by an earlier version of this script
if [ -z "$CODE" ] && [ -s "$SECRET_FILE" ]; then clear_code; fi

# Root, because fail2ban's socket and the firewall are root-only, but held in: the whole system is
# read-only for this service (/home included: fail2ban checks that every jail's log exists, some live
# there) except its own folder, fail2ban's run folder, the firewall lock and
# fail2ban's three config folders when AGENT_CONFIG=true and AGENT_WRITE=true.
cat >"$UNIT" <<EOF
[Unit]
Description=BanviewR agent (serves this machine's fail2ban to a central BanviewR)
Documentation=$REPO
After=network-online.target fail2ban.service
Wants=network-online.target

[Service]
Type=simple
EnvironmentFile=$ENV_FILE
ExecStart=$BIN
Restart=always
RestartSec=5
User=root
StateDirectory=banviewr-agent
StateDirectoryMode=0700
WorkingDirectory=$STATE

NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=read-only
PrivateTmp=yes
PrivateDevices=yes
ReadWritePaths=-/run/fail2ban -/run/xtables.lock
$WRITABLE_CONF
$WRITABLE_BIN
# NET_ADMIN and NET_RAW read and change the firewall, DAC_READ_SEARCH reads the logs of other
# services (fail2ban's client checks that every jail's log exists)
CapabilityBoundingSet=CAP_NET_ADMIN CAP_NET_RAW CAP_DAC_READ_SEARCH
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK
RestrictNamespaces=yes
RestrictRealtime=yes
RestrictSUIDSGID=yes
LockPersonality=yes
ProtectClock=yes
ProtectHostname=yes
ProtectControlGroups=yes
ProtectKernelLogs=yes
ProtectKernelTunables=yes
SystemCallArchitectures=native
# Other processes are hidden: the agent only talks to fail2ban through its socket
ProtectProc=invisible
# The usual system calls of a service, no more: a refused one fails with EPERM, the agent stays up.
# Left out on purpose: ProtectKernelModules (ipset and iptables load their modules on first use)
# and MemoryDenyWriteExecute (Node's JIT needs it).
SystemCallFilter=@system-service
SystemCallErrorNumber=EPERM

[Install]
WantedBy=multi-user.target
EOF

# No secret in it (they are in agent.env). A first install wrote it 600, and systemd warns about
# that each time it reads the file
chmod 644 "$UNIT"
systemctl daemon-reload
systemctl enable "$SERVICE" >/dev/null 2>&1
secret_sum() { sha256sum "$SECRET_FILE" 2>/dev/null || true; }
before=$(secret_sum)
systemctl restart "$SERVICE"
sleep 2
# A new secret says that the code was used
if [ -n "$CODE" ]; then
  tries=0
  while [ "$(secret_sum)" = "$before" ] && [ "$tries" -lt 15 ]; do
    sleep 1
    tries=$((tries + 1))
  done
  if [ "$(secret_sum)" != "$before" ]; then
    clear_code
  else
    echo "The enrolment code was not used yet: it stays in $ENV_FILE and expires 15 minutes after it was made" >&2
  fi
fi
if systemctl is-active --quiet "$SERVICE"; then
  echo "BanviewR agent $VERSION is running."
else
  echo "BanviewR agent $VERSION is installed but did not stay up:" >&2
  journalctl -u "$SERVICE" -n 15 --no-pager >&2 || true
  exit 1
fi
if [ -n "$WRITABLE_BIN" ]; then
  echo "  Updates:  by the central (AGENT_AUTO_UPDATE=true)"
else
  echo "  Updates:  by hand (install-agent.sh --version X.Y.Z --upgrade), or run again with --auto-update"
fi
if [ -n "$WRITABLE_CONF" ]; then
  echo "  Config:   fail2ban's files may be changed by the central (AGENT_CONFIG=true, AGENT_WRITE=true)"
else
  echo "  Config:   fail2ban's files are read-only for this service"
fi
echo "  Settings: $ENV_FILE (then: systemctl restart banviewr-agent)"
echo "  Log:      journalctl -u banviewr-agent -f"
