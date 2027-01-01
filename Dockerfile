# Debian, not Alpine: argon2 and sharp ship prebuilt glibc binaries.
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY nest-cli.json tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

FROM node:24-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

FROM node:24-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
# A new named volume takes the owner of this folder; the storage marker is created by hand (README).
RUN mkdir -p storage/results storage/tmp && chown -R node:node storage
USER node
EXPOSE 3007
# node itself, not npm: it has to receive SIGTERM for the graceful shutdown.
CMD ["node", "--require", "./dist/instrumentation.js", "dist/main"]
