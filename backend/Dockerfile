FROM node:20-alpine

# Install build tools needed for better-sqlite3 native compilation
RUN apk add --no-cache python3 make g++

WORKDIR /app

COPY package*.json ./
RUN npm ci --production

COPY . .

# /data is the volume mount point for the SQLite file
RUN mkdir -p /data

ENV PORT=3001
ENV DB_PATH=/data/fieldbrief.db
ENV JWT_SECRET=change-this-in-production
ENV ALLOWED_ORIGIN=*

EXPOSE 3001

CMD ["node", "server.js"]
