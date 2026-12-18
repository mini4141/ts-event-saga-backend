# One image for every TypeScript service (orders, payments, ledger, analytics-sink, card-mock);
# the container picks its service with the working directory and command.
FROM node:22.22-bookworm-slim AS build
WORKDIR /app
RUN npm i -g pnpm@12.3.4 >/dev/null 2>&1 && apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY libs ./libs
COPY services ./services
RUN pnpm install --frozen-lockfile --config.store-dir=/tmp/store && PRISMA_HIDE_UPDATE_MESSAGE=1 pnpm build

FROM node:22.22-bookworm-slim AS deps
WORKDIR /app
# openssl must be present so Prisma's postinstall fetches the openssl-3 engines the runtime image needs
RUN npm i -g pnpm@12.3.4 >/dev/null 2>&1 && apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY libs/messaging/package.json libs/messaging/
COPY libs/auth/package.json libs/auth/
COPY services/orders/package.json services/orders/
COPY services/payments/package.json services/payments/
COPY services/ledger/package.json services/ledger/
COPY services/analytics-sink/package.json services/analytics-sink/
COPY services/card-mock/package.json services/card-mock/
RUN pnpm install --prod --frozen-lockfile --config.store-dir=/tmp/store && rm -rf /tmp/store /app/.local

FROM node:22.22-bookworm-slim
ENV NODE_ENV=production PRISMA_HIDE_UPDATE_MESSAGE=1
WORKDIR /app
RUN apt-get update && apt-get upgrade -y --no-install-recommends && apt-get install -y --no-install-recommends openssl \
 && rm -rf /var/lib/apt/lists/* /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
COPY --from=deps /app ./
COPY --from=build /app/libs/messaging/dist libs/messaging/dist
COPY --from=build /app/libs/auth/dist libs/auth/dist
COPY --from=build /app/services/orders/dist services/orders/dist
COPY --from=build /app/services/orders/generated services/orders/generated
COPY --from=build /app/services/orders/prisma services/orders/prisma
COPY --from=build /app/services/payments/dist services/payments/dist
COPY --from=build /app/services/payments/generated services/payments/generated
COPY --from=build /app/services/payments/prisma services/payments/prisma
COPY --from=build /app/services/ledger/dist services/ledger/dist
COPY --from=build /app/services/ledger/generated services/ledger/generated
COPY --from=build /app/services/ledger/prisma services/ledger/prisma
COPY --from=build /app/services/analytics-sink/dist services/analytics-sink/dist
COPY --from=build /app/services/card-mock/dist services/card-mock/dist
USER node
WORKDIR /app/services/orders
CMD ["node", "dist/main.js"]
