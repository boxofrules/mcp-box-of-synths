import { readFileSync } from 'node:fs';
import express from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

import { buildServer } from './lib/mcpServer.js';
import { SERVER_CARD_PATH } from './lib/paths.js';

const PORT = Number(process.env.PORT ?? 8788);
const PUBLIC_URL = process.env.PUBLIC_URL ?? 'https://mcp-synths.boxofrules.com';

const app = express();
app.use(express.json({ limit: '2mb' }));

// Stateless streamable HTTP: a fresh server + transport per request, so any number of
// instances can sit behind a load balancer with no session state -- same shape as
// mcp-box-of-rules.
app.post('/mcp', async (req, res) => {
  const server = buildServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });

  res.on('close', () => {
    void transport.close();
    void server.close();
  });

  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});

// Stateless mode has no long-lived sessions to GET or DELETE.
app.get('/mcp', (_req, res) => {
  res.status(405).json({
    jsonrpc: '2.0',
    error: { code: -32000, message: 'Method not allowed. POST JSON-RPC to /mcp.' },
  });
});

app.get('/up', (_req, res) => res.json({ ok: true }));

app.get('/.well-known/mcp/server-card.json', (_req, res) => {
  const card = JSON.parse(readFileSync(SERVER_CARD_PATH, 'utf8'));
  card.transport = { type: 'streamable-http', endpoint: `${PUBLIC_URL}/mcp` };
  res.set('Access-Control-Allow-Origin', '*').json(card);
});

app.get('/', (_req, res) => {
  res.type('text/plain').send(
    'Box Of Synths MCP server. POST JSON-RPC (MCP streamable HTTP) to /mcp. Card: /.well-known/mcp/server-card.json',
  );
});

app.listen(PORT, () => {
  console.log(`box-of-synths-mcp listening on :${PORT}`);
});
