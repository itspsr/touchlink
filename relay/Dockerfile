FROM node:24-alpine
LABEL org.opencontainers.image.source="https://github.com/itspsr/touchlink"
LABEL org.opencontainers.image.description="In-memory WebSocket relay for TouchLink"
LABEL org.opencontainers.image.licenses="MIT"
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY server.mjs messages.mjs contacts.mjs web.mjs ./
USER node
EXPOSE 8080
CMD ["node", "server.mjs"]
