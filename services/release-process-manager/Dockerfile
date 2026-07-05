# Build context is the repo root (see docker-compose) so we can COPY the shared/ blocks.
FROM node:20-slim

# Toolchain for better-sqlite3 native build (falls back to source if no prebuilt binary).
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY services/release-process-manager/package*.json ./
RUN npm install --omit=dev
COPY shared ./shared
COPY services/release-process-manager/ ./

EXPOSE 3000
CMD ["node", "app.js"]
