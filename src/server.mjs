import http from 'node:http';
import { handleRequest } from './app-handler.mjs';
import { loadDotEnv } from './config.mjs';

loadDotEnv();

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT || 4301);
const SERVER_URL = `http://${HOST}:${PORT}`;

const server = http.createServer((req, res) => {
  handleRequest(req, res, { serverUrl: SERVER_URL });
});

server.listen(PORT, HOST, () => {
  console.log(`Reel Studio v1 running at ${SERVER_URL} (localhost only)`);
});
