FROM node:20-slim
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY . .
# Copy events directly into shared folder during build
RUN mkdir -p shared && cp events.js shared/events.js 2>/dev/null || echo "events.js not found, using inline" 
EXPOSE 3000
CMD ["npm", "start"]