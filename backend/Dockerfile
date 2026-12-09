# ---- build ----
FROM node:20-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install

COPY tsconfig.json ./
COPY src ./src

RUN npm run build

# ---- runtime ----
FROM node:20-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8000

RUN apk add --no-cache wget \
  && mkdir -p /app/secrets \
  && chown -R node:node /app

COPY package.json package-lock.json* ./
RUN npm install --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist
# Platform admin allowlist (emails) — deploy with image; override via env if needed
COPY config ./config
# Built-in India threatened-species snapshot (GBIF + OSM)
COPY datasets ./datasets
RUN chown -R node:node /app

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8000/api/health || exit 1

USER node

CMD ["node", "dist/index.js"]
