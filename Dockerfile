# Versions are pinned, and match Spar's. The Playwright tag must match package.json.
FROM node:26.15.1-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# Checks and scripts. compose.yaml mounts the source over /app.
FROM deps AS dev
COPY . .

FROM dev AS build
RUN npm run build

# Tests of the whole app in a browser.
FROM mcr.microsoft.com/playwright:v1.66.1-noble AS e2e
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .

# The coach. Keep this stage last so it is the default target.
FROM node:26.15.1-alpine AS prod
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
# The coach doesn't run as root, so it needs a folder it can save reviews in.
RUN mkdir -p private/reviews && chown node private/reviews
USER node
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s CMD wget -q --spider http://127.0.0.1:8080/ || exit 1
CMD ["node", "dist/server/main.js"]
