FROM node:20-slim
WORKDIR /app
# No dependencies — plain Node 20 (global fetch).
COPY package.json data.js seed.js ./
CMD ["node", "seed.js"]
