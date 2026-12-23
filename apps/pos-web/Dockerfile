FROM node:24-alpine AS base

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"

RUN corepack enable && corepack prepare pnpm@11.19.0 --activate

WORKDIR /app

FROM base AS deps

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
COPY apps/backend/package.json ./apps/backend/package.json
COPY apps/customer-web/package.json ./apps/customer-web/package.json
COPY apps/pos-web/package.json ./apps/pos-web/package.json
COPY apps/platform-web/package.json ./apps/platform-web/package.json
COPY apps/print-agent/package.json ./apps/print-agent/package.json
COPY apps/telegram-bot/package.json ./apps/telegram-bot/package.json

RUN pnpm install --frozen-lockfile

FROM base AS builder

ARG NEXT_PUBLIC_API_BASE_URL
ARG NEXT_PUBLIC_MEDIA_URL
ARG NEXT_PUBLIC_MAZETTO_TV_APK_URL=https://media.mazettofood.uz/tv6.apk?v=106
ENV NEXT_PUBLIC_API_BASE_URL=$NEXT_PUBLIC_API_BASE_URL
ENV NEXT_PUBLIC_MEDIA_URL=$NEXT_PUBLIC_MEDIA_URL
ENV NEXT_PUBLIC_MAZETTO_TV_APK_URL=$NEXT_PUBLIC_MAZETTO_TV_APK_URL

COPY --from=deps /app/node_modules ./node_modules
COPY . .

RUN pnpm exec turbo run build --filter=pos-web

FROM node:24-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs

COPY --from=builder --chown=nextjs:nodejs /app/apps/pos-web/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/apps/pos-web/.next/static ./apps/pos-web/.next/static
COPY --from=builder --chown=nextjs:nodejs /app/apps/pos-web/public ./apps/pos-web/public

USER nextjs

EXPOSE 3000

CMD ["node", "apps/pos-web/server.js"]
