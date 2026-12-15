FROM node:24-bookworm-slim@sha256:dc26ae92c9fb15cf6b1d63e20f0944b2efe0f115b20e00be48fb23fceb061c54 AS build
WORKDIR /app/design-prototype
COPY design-prototype/package.json design-prototype/package-lock.json ./
RUN npm ci
COPY design-prototype ./
RUN npm run build

FROM node:24-bookworm-slim@sha256:dc26ae92c9fb15cf6b1d63e20f0944b2efe0f115b20e00be48fb23fceb061c54
WORKDIR /app/design-prototype
RUN install -d -o node -g node -m 0700 /data
COPY --from=build --chown=node:node /app/RadioMTS-design.html /app/RadioMTS-design.html
COPY --from=build --chown=node:node /app/design-prototype/editor ./editor
COPY --from=build --chown=node:node /app/design-prototype/assets ./assets
COPY --from=build --chown=node:node /app/design-prototype/media-config.mjs ./media-config.mjs
COPY --from=build --chown=node:node /app/design-prototype/content.js ./content.js
COPY --from=build --chown=node:node /app/design-prototype/story-text.mjs ./story-text.mjs
COPY --from=build --chown=node:node /app/design-prototype/node_modules/nodemailer ./node_modules/nodemailer
COPY --from=build --chown=node:node /app/design-prototype/node_modules/russia-cities-data ./node_modules/russia-cities-data
ENV NODE_ENV=production PORT=8080 RADIO_LOCAL_DIR=/data
USER node
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=4s --start-period=10s --retries=3 \
  CMD node -e "require('node:http').get({hostname:'127.0.0.1',port:8080,path:'/healthz',headers:{host:new URL(process.env.MTS_PUBLIC_ORIGIN).host}},r=>{r.resume();process.exitCode=r.statusCode===200?0:1}).on('error',()=>{process.exitCode=1})"
CMD ["node", "editor/server.mjs"]
