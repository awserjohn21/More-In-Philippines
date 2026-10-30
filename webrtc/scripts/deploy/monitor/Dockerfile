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

RUN useradd --uid 10001 --home-dir /data/home --no-create-home monitor \
 && mkdir -p /data/home && chown -R 10001:10001 /data

COPY deploymon /app/deploymon
COPY static /app/static
WORKDIR /app
USER 10001
ENV HOME=/data/home PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
EXPOSE 8787
HEALTHCHECK --interval=60s --timeout=5s CMD curl -fsS http://127.0.0.1:8787/healthz || exit 1
CMD ["python3", "-m", "deploymon.server"]
