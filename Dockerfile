# Multi-stage production Dockerfile for Render Web Service deployment
# Uses Node.js 22 (native node:sqlite + TypeScript type-stripping)

FROM node:22-bookworm-slim AS builder

WORKDIR /app

# Install dependencies first for optimal Docker layer caching
COPY package.json ./
COPY bun.lock* package-lock.json* ./
RUN npm install --legacy-peer-deps --no-audit --no-fund

# Copy source and build production Vite frontend bundle into /app/dist
COPY . .
RUN npm run build && npm prune --omit=dev --legacy-peer-deps

FROM node:22-bookworm-slim AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=10000
ENV DATA_DIR=/app/data

RUN apt-get update && apt-get install -y --no-install-recommends python3 && rm -rf /var/lib/apt/lists/*

# Copy production dependencies, built frontend, Python GBDT pipeline, and TypeScript Edge server
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/server.ts ./server.ts
COPY --from=builder /app/server ./server
COPY --from=builder /app/edge_python ./edge_python
COPY --from=builder /app/src/types ./src/types
COPY --from=builder /app/metadata.json ./metadata.json

RUN mkdir -p /app/data/models/datasets

EXPOSE 10000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "const p=process.env.PORT||10000;fetch('http://127.0.0.1:'+p+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.ts"]
