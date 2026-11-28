import { handleRequest } from '../src/app-handler.mjs';

export default async function handler(req, res) {
  const proto = req.headers['x-forwarded-proto'] || 'https';
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost';
  await handleRequest(req, res, { serverUrl: `${proto}://${host}` });
}
