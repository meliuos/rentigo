FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
ENV PORT=8084
EXPOSE 8084
USER node
HEALTHCHECK --interval=5s --retries=20 CMD wget -qO- http://127.0.0.1:8084/health || exit 1
CMD ["node", "src/server.js"]
