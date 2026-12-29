FROM node:22-alpine
WORKDIR /app
COPY service/server.mjs .
COPY site/index.html /site/index.html
USER 65534:65534
CMD ["node", "server.mjs"]
