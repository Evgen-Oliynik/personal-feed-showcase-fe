# Build the frontend
FROM node:22

WORKDIR /app

COPY . /app

RUN npm ci
RUN npm run build
