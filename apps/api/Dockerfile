FROM node:20-alpine

RUN apk add --no-cache openssl wget

WORKDIR /app
COPY package*.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
RUN npm install --workspace=@speak-right/shared --workspace=@speak-right/api

COPY packages/shared ./packages/shared
COPY apps/api ./apps/api

RUN npm run build --workspace=@speak-right/shared && \
    npx prisma generate --schema=apps/api/prisma/schema.prisma && \
    npm run build --workspace=@speak-right/api

WORKDIR /app/apps/api
EXPOSE 4000
CMD ["node", "dist/server.js"]
