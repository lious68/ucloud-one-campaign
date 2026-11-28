FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY server.mjs database.mjs google.mjs ./
COPY deploy/migrate-sqlite.mjs ./
COPY public ./public
USER node
ENV LISTEN_HOST=0.0.0.0 PORT=3000
EXPOSE 3000
CMD ["node", "server.mjs"]
