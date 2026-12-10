FROM node:24-slim
WORKDIR /app
COPY package.json ./
COPY server.js ./
COPY lib ./lib
COPY data ./data
COPY public ./public
RUN mkdir -p /app/storage
ENV PORT=3000
ENV DB_DIR=/app/storage
EXPOSE 3000
CMD ["node", "server.js"]
