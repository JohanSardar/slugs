FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
COPY vendor/*.tgz vendor/
RUN npm ci --ignore-scripts --no-audit --no-fund && \
    npm rebuild $(ls -d node_modules/@embedded-postgres/*) --no-audit --no-fund
COPY apps/web apps/web
COPY packages packages
RUN ./node_modules/.bin/vite build apps/web && \
    npm prune --omit=dev --ignore-scripts --no-audit --no-fund

FROM docker:29-cli AS docker
FROM node:24-bookworm-slim
COPY --from=docker /usr/local/bin/docker /usr/local/bin/docker
WORKDIR /app
ENV NODE_ENV=production RINKIE_HOME=/home/node/.rinkie RINKIE_HOST=0.0.0.0
RUN install -d -m 700 -o node -g node /home/node/.rinkie
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/apps/web/dist apps/web/dist
COPY --from=build /app/packages packages
COPY package.json ./
COPY apps/start.ts apps/postgres.ts apps/
COPY apps/api apps/api
COPY apps/worker apps/worker
COPY scripts/pair.ts scripts/
RUN chmod -R a+rX apps packages scripts package.json
USER node
CMD ["node", "apps/start.ts"]
