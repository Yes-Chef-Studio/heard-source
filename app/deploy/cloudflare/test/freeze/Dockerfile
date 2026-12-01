# Stands in for the App container: something that answers on the same two ports.
FROM oven/bun:1.3.5-alpine
COPY server.mjs /server.mjs
EXPOSE 3000 3001
CMD ["bun", "/server.mjs"]
