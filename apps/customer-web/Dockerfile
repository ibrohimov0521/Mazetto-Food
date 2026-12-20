FROM node:24-alpine AS base

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"

RUN corepack enable && corepack prepare pnpm@11.19.0 --activate

WORKDIR /app

FROM base AS deps

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
COPY packages/ui/package.json ./packages/ui/package.json
COPY apps/backend/package.json ./apps/backend/package.json
COPY apps/customer-web/package.json ./apps/customer-web/package.json
COPY apps/pos-web/package.json ./apps/pos-web/package.json
COPY apps/platform-web/package.json ./apps/platform-web/package.json
COPY apps/print-agent/package.json ./apps/print-agent/package.json
COPY apps/telegram-bot/package.json ./apps/telegram-bot/package.json

RUN pnpm install --frozen-lockfile

FROM base AS builder

COPY --from=deps /app/node_modules ./node_modules
COPY . .

ARG NEXT_PUBLIC_API_BASE_URL
ARG NEXT_PUBLIC_MEDIA_URL
ARG NEXT_PUBLIC_MAP_TILE_URL
ARG NEXT_PUBLIC_MAZETTO_MAP_ARCHIVE

ENV NEXT_PUBLIC_API_BASE_URL=$NEXT_PUBLIC_API_BASE_URL
ENV NEXT_PUBLIC_MEDIA_URL=$NEXT_PUBLIC_MEDIA_URL
ENV NEXT_PUBLIC_MAP_TILE_URL=$NEXT_PUBLIC_MAP_TILE_URL
ENV NEXT_PUBLIC_MAZETTO_MAP_ARCHIVE=$NEXT_PUBLIC_MAZETTO_MAP_ARCHIVE

RUN pnpm exec turbo run build --filter=customer-web

FROM node:24-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV PORT=3000
ENV CUSTOMER_SEO_API_URL=http://mazetto-food-backend-pdslpm:4000/api/v1

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs

COPY --from=builder --chown=nextjs:nodejs /app/apps/customer-web/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/apps/customer-web/.next/static ./apps/customer-web/.next/static
COPY --from=builder --chown=nextjs:nodejs /app/apps/customer-web/public ./apps/customer-web/public

USER nextjs

EXPOSE 3000

CMD ["node", "apps/customer-web/server.js"]
