FROM golang:1.24-alpine AS singbox_builder
ARG TARGETOS=linux
ARG TARGETARCH=amd64
WORKDIR /src
COPY ./tools/clash2singbox/ ./
RUN CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} go build -ldflags="-s -w" -o /out/clash2singbox .

FROM node:22-alpine AS builder
RUN corepack enable && corepack prepare pnpm@10.22.0 --activate
WORKDIR /app
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY server/package.json ./server/
COPY admin/package.json ./admin/
RUN pnpm install --frozen-lockfile
COPY server/ ./server/
COPY admin/ ./admin/
RUN pnpm build
RUN pnpm --filter proxy-manager-server --prod --legacy deploy /app/prod-server

FROM node:22-alpine AS runtime
ARG TARGETARCH=amd64
ARG MIHOMO_VERSION=v1.19.11
RUN apk add --no-cache curl ca-certificates openssh-client \
    && mkdir -p /app/bin \
    && curl -fsSL -o /tmp/mihomo.gz "https://github.com/MetaCubeX/mihomo/releases/download/${MIHOMO_VERSION}/mihomo-linux-${TARGETARCH}-${MIHOMO_VERSION}.gz" \
    && gunzip /tmp/mihomo.gz \
    && mv /tmp/mihomo /app/bin/mihomo \
    && chmod 0755 /app/bin/mihomo

WORKDIR /app
COPY --from=singbox_builder /out/clash2singbox /app/bin/clash2singbox
COPY --from=builder /app/prod-server/node_modules ./node_modules
COPY --from=builder /app/server/dist ./server
COPY --from=builder /app/admin/dist ./admin

RUN chown -R node:node /app
USER node

ENV NODE_ENV=production
ENV PORT=3020
EXPOSE 3020

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:3020/api/health || exit 1

CMD ["node", "server/main.js"]
