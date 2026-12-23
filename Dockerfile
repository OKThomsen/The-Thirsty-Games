# One image for the whole app: the Fastify API also serves the built React frontend.

FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci
COPY tsconfig.base.json ./
COPY packages packages
COPY apps apps
RUN npm run build -w @thirsty/core \
 && npm run build -w @thirsty/server \
 && npm run build -w @thirsty/web

FROM node:24-alpine AS runtime
# ffmpeg converts filmed battles to MP4 and makes the recap videos; the fonts are for their icons.
RUN apk add --no-cache ffmpeg font-noto-emoji font-dejavu
ENV NODE_ENV=production \
    PORT=3000 \
    WEB_DIST=/app/apps/web/dist \
    RECAPS_DIR=/data/recaps \
    PHOTOS_DIR=/data/photos
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
# Only the server's runtime dependencies: the web app is already built into apps/web/dist.
RUN npm ci --omit=dev --workspace=@thirsty/server && npm cache clean --force
COPY --from=build /app/packages/core/dist packages/core/dist
COPY --from=build /app/apps/server/dist apps/server/dist
COPY --from=build /app/apps/server/drizzle apps/server/drizzle
COPY --from=build /app/apps/web/dist apps/web/dist
# Owned by node, so the volumes mounted here are writable.
RUN mkdir -p /data/recaps /data/photos && chown node:node /data/recaps /data/photos
USER node
EXPOSE 3000
CMD ["node", "apps/server/dist/index.js"]
