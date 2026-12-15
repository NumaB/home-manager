FROM node:24-bookworm-slim
ENV PORT=8080
USER node
EXPOSE 8080
CMD ["node", "-e", "require('node:http').createServer((_request, response) => response.writeHead(200).end('Setup only')).listen(Number(process.env.PORT), '0.0.0.0')"]
