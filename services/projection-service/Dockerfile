# Build context is the repo root (see docker-compose) so we can COPY the shared/ blocks.
FROM node:20-slim
WORKDIR /app
COPY services/projection-service/package*.json ./
RUN npm install --omit=dev
COPY shared ./shared
COPY services/projection-service/ ./
EXPOSE 3000
CMD ["node", "app.js"]
