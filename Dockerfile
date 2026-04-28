# Imagen de producción: Node + app estática y API Express
FROM node:20-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .

ENV NODE_ENV=production

# Render inyecta PORT en tiempo de ejecución
EXPOSE 3000

CMD ["node", "server.js"]
