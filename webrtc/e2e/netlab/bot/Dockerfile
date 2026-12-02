# Same Playwright version as the test runner (@playwright/test 1.64.1): a remote browser must match
# the client that drives it, and this image ships that version's Chromium.
FROM mcr.microsoft.com/playwright:v1.64.1-noble
RUN apt-get update \
 && apt-get install -y --no-install-recommends iproute2 libnss3-tools \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /bot
RUN npm init -y >/dev/null && npm install --no-audit --no-fund playwright-core@1.64.1
COPY bot-server.mjs natprobe.mjs entrypoint.sh /bot/
RUN chmod +x /bot/entrypoint.sh
ENTRYPOINT ["/bot/entrypoint.sh"]
