FROM node:24-bookworm-slim@sha256:dc26ae92c9fb15cf6b1d63e20f0944b2efe0f115b20e00be48fb23fceb061c54 AS build
WORKDIR /app/design-prototype
COPY design-prototype/package.json design-prototype/package-lock.json ./
RUN npm ci
COPY design-prototype ./
RUN npm run build:public && node editor/build.cjs

FROM build AS dependencies
RUN npm prune --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:24-bookworm-slim@sha256:dc26ae92c9fb15cf6b1d63e20f0944b2efe0f115b20e00be48fb23fceb061c54
WORKDIR /app/design-prototype
RUN install -d -o node -g node -m 0700 /data
COPY --from=build --chown=node:node /app/design-prototype/dist ./dist
COPY --from=build --chown=node:node /app/design-prototype/editor ./editor
COPY --from=build --chown=node:node /app/design-prototype/assets/fonts ./assets/fonts
COPY --from=build --chown=node:node /app/design-prototype/assets/img/kv/mts-logo.webp ./assets/img/kv/mts-logo.webp
COPY --from=build --chown=node:node /app/design-prototype/assets/snd/v1.mp3 ./assets/snd/v1.mp3
COPY --from=build --chown=node:node /app/design-prototype/assets/img/p13/radio.webp ./assets/img/p13/radio.webp
COPY --from=build --chown=node:node /app/design-prototype/media-config.mjs ./media-config.mjs
COPY --from=build --chown=node:node /app/design-prototype/content.js ./content.js
COPY --from=build --chown=node:node /app/design-prototype/map-geography.mjs /app/design-prototype/map-city-markers.json ./
COPY --from=build --chown=node:node /app/design-prototype/story-text.mjs ./story-text.mjs
COPY --from=build --chown=node:node /app/design-prototype/star-game.mjs /app/design-prototype/pairs-game.mjs ./
COPY --from=build --chown=node:node /app/design-prototype/confetti-rules.mjs /app/design-prototype/warm-rules.mjs /app/design-prototype/globe-rules.mjs ./
COPY --from=dependencies --chown=node:node /app/design-prototype/node_modules ./node_modules
ENV NODE_ENV=production PORT=8080 RADIO_LOCAL_DIR=/data
USER node
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=4s --start-period=10s --retries=3 \
  CMD node -e "require('node:http').get({hostname:'127.0.0.1',port:8080,path:'/healthz',headers:{host:new URL(process.env.MTS_PUBLIC_ORIGIN).host}},r=>{r.resume();process.exitCode=r.statusCode===200?0:1}).on('error',()=>{process.exitCode=1})"
CMD ["node", "editor/server.mjs"]
