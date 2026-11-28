FROM node:24-alpine

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY server ./server
COPY src/lib ./src/lib
COPY scripts/check-postgres.ts ./scripts/check-postgres.ts

USER node
EXPOSE 3000
CMD ["node", "server/index.ts"]
