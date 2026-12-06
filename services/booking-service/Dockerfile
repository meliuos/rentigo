FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
ENV PORT=8083
EXPOSE 8083
USER node
CMD ["node", "src/server.js"]
