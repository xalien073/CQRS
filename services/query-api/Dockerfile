# Build context is the repo root (see docker-compose), consistent with the other services.
FROM node:20-slim
WORKDIR /app
COPY services/query-api/package*.json ./
RUN npm install --omit=dev
COPY services/query-api/ ./
EXPOSE 3000
CMD ["node", "app.js"]
