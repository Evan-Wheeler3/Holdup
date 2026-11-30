FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && apt-get clean
RUN corepack enable
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile && pnpm --filter @holdup/web build
ENV NODE_ENV=production
EXPOSE 8787
CMD ["pnpm", "--filter", "@holdup/server", "start"]
