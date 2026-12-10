FROM node:22-slim

WORKDIR /app
COPY package.json ./
COPY bin ./bin
COPY src ./src
COPY extensions ./extensions
COPY docs ./docs

RUN mkdir -p /data && chown -R node:node /app /data && chmod 700 /data
USER node

ENV NODE_ENV=production
ENV GATEWAY_HOST=0.0.0.0
ENV GATEWAY_PORT=18990
ENV GATEWAY_DATA_DIR=/data

EXPOSE 18990
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.GATEWAY_PORT || 18990) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "src/server.mjs"]
