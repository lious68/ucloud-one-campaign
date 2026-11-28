FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json server.mjs database.mjs google.mjs ./
COPY public ./public
USER node
ENV LISTEN_HOST=0.0.0.0 PORT=3000 DB_PATH=/data/campaign.sqlite
EXPOSE 3000
CMD ["node", "server.mjs"]
