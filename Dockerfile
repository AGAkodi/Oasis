# Oasis MCP server (Streamable HTTP) + settler, for Railway.
# Secrets come from the host's environment variables, never from the image.
FROM node:22-slim AS build
WORKDIR /app
RUN corepack enable
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY server/package.json server/
COPY web/package.json web/
COPY programs/oasis/package.json programs/oasis/
RUN pnpm install --frozen-lockfile --filter @oasis/server...
COPY packages/shared packages/shared
COPY server server
RUN pnpm --filter @oasis/shared build && pnpm --filter @oasis/server build
RUN pnpm deploy --filter @oasis/server --prod --legacy /out \
  && cp -r server/dist server/drizzle /out/

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /out /app
EXPOSE 3000
CMD ["node", "dist/mcp/main.js", "--http"]
