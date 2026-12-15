# BanviewR, external mode: drives the host's fail2ban through its socket and database.
# Embedded mode (v0.2, in progress): runs its own fail2ban-server when the host has none.
# Debian trixie ships fail2ban 1.1, the client must speak the same protocol as the host server.

FROM node:22-trixie AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# The built web app is the same on every platform: built natively, not under emulation
FROM --platform=$BUILDPLATFORM node:22-trixie AS web
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-trixie-slim AS runtime
# External mode uses fail2ban-client only. fail2ban-server runs only in embedded mode, started from
# the UI when EMBEDDED_ALLOWED=true. iptables, ipset and nftables read the firewall for the audit.
# upgrade: the Debian fixes published since the base image was built (it lags by weeks).
# npm, npx and corepack come with the Node image and are never run here: gone, with their own
# dependencies (tar, cross-spawn...) and their advisories.
RUN apt-get update \
  && apt-get upgrade -y \
  && apt-get install -y --no-install-recommends fail2ban iptables ipset nftables \
  && apt-get clean \
  && rm -rf /var/lib/apt/lists \
  && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
WORKDIR /app
ENV NODE_ENV=production HOST=127.0.0.1 PORT=3025 DATA_DIR=/data
COPY --from=deps /app/node_modules ./node_modules
# Node strips the types itself: tsx is not installed, only an empty module under its name for
# compose files that still run "node --import tsx" (agents set up before 0.54.2)
COPY docker/tsx-compat ./node_modules/tsx
COPY --from=web /app/dist ./dist
COPY package.json ./
COPY server ./server
COPY shared ./shared
VOLUME /data
EXPOSE 3025
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD ["node", "server/healthcheck.mjs"]
CMD ["node", "server/index.ts"]
