FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
RUN mkdir -p logs && chown node:node logs
ENV PORT=8082
EXPOSE 8082
USER node
HEALTHCHECK --interval=5s --timeout=3s --retries=10 CMD wget -qO- http://localhost:8082/health || exit 1
CMD ["node", "src/server.js"]
