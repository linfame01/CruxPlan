FROM node:24-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/ui/package.json packages/ui/
COPY apps/coach/package.json apps/coach/
COPY apps/client/package.json apps/client/
COPY server/package.json server/
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:24-alpine
ENV NODE_ENV=production DATA_DIR=/data WEB_DIR=/app/web PORT=8080 TZ=Europe/Paris
RUN apk add --no-cache tzdata
WORKDIR /app
COPY --from=build /src/server/dist/main.js ./main.mjs
COPY --from=build /src/apps/client/dist ./web/client
COPY --from=build /src/apps/coach/dist ./web/coach
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=1m --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:8080/api/health || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "main.mjs"]
