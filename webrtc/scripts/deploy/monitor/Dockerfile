# The page is built here and only its output is copied on: the running image has no node.
# The same node 22 major as the developers' machines; npm ci keeps package-lock's versions.
FROM node:22-bookworm AS web
WORKDIR /web
COPY web/package.json web/package-lock.json web/.npmrc ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

FROM debian:trixie-20261005-slim

# journalctl comes from the systemd package; trixie's matches the mini PC's
# systemd 257, so it reads the host's journal files.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 git ca-certificates openssl systemd tzdata curl \
 && rm -rf /var/lib/apt/lists/*

ARG NGIT_VERSION=v3.0.5
ARG NGIT_SHA256=5619aeeed9fa1c1f5c1809aeb549299c188aa85fa5649da2cf3d0efaf898d62c
RUN curl -fsSL -o /tmp/ngit.tgz \
      "https://github.com/DanConwayDev/ngit-cli/releases/download/${NGIT_VERSION}/ngit-${NGIT_VERSION}-x86_64-unknown-linux-gnu.2.17.tar.gz" \
 && echo "${NGIT_SHA256}  /tmp/ngit.tgz" | sha256sum -c - \
 && tar -xzf /tmp/ngit.tgz -C /usr/local/bin ngit git-remote-nostr \
 && rm /tmp/ngit.tgz

# The relay subscription behind the live CI view (deploymon/stream.py).
ARG NAK_VERSION=v0.20.7
ARG NAK_SHA256=ba918fafd1b030bc50958a5b218c6386f4c3a57c1e469562d3947e858e0ba56e
RUN curl -fsSL -o /usr/local/bin/nak \
      "https://github.com/fiatjaf/nak/releases/download/${NAK_VERSION}/nak-${NAK_VERSION}-linux-amd64" \
 && echo "${NAK_SHA256}  /usr/local/bin/nak" | sha256sum -c - \
 && chmod 755 /usr/local/bin/nak

RUN useradd --uid 10001 --home-dir /data/home --no-create-home monitor \
 && mkdir -p /data/home && chown -R 10001:10001 /data

COPY deploymon /app/deploymon
COPY --from=web /web/dist /app/static
WORKDIR /app
USER 10001
ENV HOME=/data/home PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
EXPOSE 8787
HEALTHCHECK --interval=60s --timeout=5s CMD curl -fsS http://127.0.0.1:8787/healthz || exit 1
CMD ["python3", "-m", "deploymon.server"]
