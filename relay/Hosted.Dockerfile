FROM node:24-alpine
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080 TOUCHLINK_WEB_ROOT=/app/web
WORKDIR /app
COPY relay/package.json relay/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY relay/*.mjs ./
COPY extension/ ./web/
USER node
EXPOSE 8080
CMD ["node", "server.mjs"]
