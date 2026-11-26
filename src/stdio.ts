#!/usr/bin/env node
// Box Of Synths MCP over stdio: the shape Claude Desktop, Claude Code and every other local MCP
// client speak. One process per client, the same buildServer() the HTTP transport uses.
//
//   claude mcp add box-of-synths -- node /path/to/mcp-box-of-synths/dist/stdio.js
//
// Nothing is written to stdout but MCP frames; logs go to stderr. The two flags below are the
// exception, and both exit before any transport is opened, so they can never interleave with
// a session.
import { fileURLToPath } from 'node:url';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { buildServer } from './lib/mcpServer.js';
import { serverVersion } from './lib/capabilities.js';
import { STANDALONE } from './lib/paths.js';

// The self-contained program is its own command: no Node, no script path.
const SELF = STANDALONE ? process.execPath : fileURLToPath(import.meta.url);
const argv = process.argv.slice(2);

if (argv.includes('--version') || argv.includes('-v')) {
  console.log(serverVersion());
  process.exit(0);
}

// Whatever ends up writing the client config -- the installer, or James by hand today --
// needs the absolute path to this file. Printing it here means there is exactly one place
// that knows the shape, and it is the file being pointed at.
if (argv.includes('--config') || argv.includes('--print-config')) {
  const entry = STANDALONE ? { command: SELF, args: [] as string[] } : { command: process.execPath, args: [SELF] };
  const line = STANDALONE ? `"${SELF}"` : `${process.execPath} ${SELF}`;
  console.log(
    [
      'Claude Desktop -- add to the mcpServers object in claude_desktop_config.json:',
      '',
      JSON.stringify({ mcpServers: { 'box-of-synths': entry } }, null, 2),
      '',
      'Claude Code -- run:',
      '',
      `  claude mcp add box-of-synths -- ${line}`,
      '',
      ...(STANDALONE
        ? []
        : [
            'Note: "command" above is the Node binary running right now. On a machine where Node is',
            'managed by a version switcher (fnm, nvm, volta) that path moves when the version does.',
            '',
          ]),
    ].join('\n'),
  );
  process.exit(0);
}

if (argv.includes('--help') || argv.includes('-h')) {
  console.log(
    [
      'box-of-synths-mcp: the Box Of Synths MCP server, over stdio.',
      '',
      '  (no arguments)   speak MCP on stdin/stdout -- how a client launches it',
      '  --config         print the client config entry for this install',
      '  --version        print the server version',
      '',
      'Environment:',
      '  BOSYN_PRESET_DIR  the preset library (default ~/Music/Box of Rules/Synths)',
      '  BOSYN_BINARY      the built BoSynTest, for render_patch',
      '',
    ].join('\n'),
  );
  process.exit(0);
}

// No top-level await: the self-contained program is bundled as CommonJS, which has none.
const server = buildServer();
const transport = new StdioServerTransport();
server.connect(transport).then(
  () => console.error('box-of-synths-mcp: stdio transport up'),
  (err: unknown) => { console.error('box-of-synths-mcp: could not start:', err); process.exit(1); },
);
