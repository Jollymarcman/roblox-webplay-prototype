FROM node:24-trixie-slim

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN node --test && node -e "import('@fails-components/webtransport-transport-http3-quiche')"

ENV NODE_ENV=production
CMD ["node", "server.js"]
