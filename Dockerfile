FROM node:22-slim
WORKDIR /app
# ffmpeg: converte os vídeos do Marketing para o formato que o Instagram aceita (H.264 30 fps + áudio)
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
# Banco de dados fica aqui — monte um volume persistente neste caminho
ENV DATA_DIR=/app/data
EXPOSE 3000
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
