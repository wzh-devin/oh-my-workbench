FROM node:22-alpine
WORKDIR /app
COPY public ./public
COPY server ./server
USER 65534:65534
EXPOSE 8080
CMD ["node", "server/index.mjs"]
