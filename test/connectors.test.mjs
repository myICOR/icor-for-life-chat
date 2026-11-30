import test from 'node:test';
import assert from 'node:assert/strict';
import { connectorSlug, secretIdFor, connectorProblem, configFor, parseConnectors, connectorWhere } from './build/pure.mjs';

const http = { name: 'Todo List', kind: 'http', url: 'https://mcp.example.com/mcp', key: { place: 'bearer' }, addedAt: 1 };
const local = { name: 'Notes Tool', kind: 'stdio', command: 'npx', args: ['-y', 'notes-mcp'], key: { place: 'env', name: 'NOTES_KEY' }, addedAt: 1 };

test('a connector key lives under the plugin id in the keychain, never in the config', () => {
  assert.equal(connectorSlug('Todo List!'), 'todo-list');
  assert.equal(secretIdFor('Todo List'), 'icor-for-life-chat-connector-todo-list');
  assert.ok(secretIdFor('x'.repeat(200)).length <= 64);
  const saved = JSON.stringify({ connectors: [http, local] });
  assert.doesNotMatch(saved, /Bearer|sk-/);
  assert.equal(parseConnectors(saved).length, 2);
  assert.deepEqual(parseConnectors('not json'), []);
});

test('the key goes where the connector says, and a connector without its key is left out', () => {
  assert.deepEqual(configFor(http, 'k1'), { type: 'http', url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer k1' } });
  assert.deepEqual(configFor({ ...http, key: { place: 'header', name: 'X-API-Key' } }, 'k2'), { type: 'http', url: 'https://mcp.example.com/mcp', headers: { 'X-API-Key': 'k2' } });
  assert.deepEqual(configFor(local, 'k3'), { type: 'stdio', command: 'npx', args: ['-y', 'notes-mcp'], env: { NOTES_KEY: 'k3' } });
  assert.equal(configFor(http, ''), null);
  assert.deepEqual(configFor({ ...http, key: { place: 'none' } }, null), { type: 'http', url: 'https://mcp.example.com/mcp' });
  assert.equal(connectorWhere(local), 'npx -y notes-mcp');
});

test('a connector that cannot work is refused in words', () => {
  assert.equal(connectorProblem(http), null);
  assert.equal(connectorProblem(local), null);
  assert.match(connectorProblem({ ...http, url: 'http://evil.example/mcp' }), /https/);
  assert.equal(connectorProblem({ ...http, url: 'http://localhost:3000/mcp' }), null);
  assert.match(connectorProblem({ ...http, name: 'Obsidian' }), /taken/);
  assert.match(connectorProblem(http, ['todo list']), /already/);
  assert.match(connectorProblem({ ...local, key: { place: 'bearer' } }), /online/);
  assert.match(connectorProblem({ ...http, key: { place: 'header' } }), /Name the header/);
});

import { serviceKey, domainFor, codexConnectorNames } from './build/pure.mjs';

test('a connector logo comes only from the service itself, never from a guess', () => {
  assert.equal(serviceKey('plugin:vercel:vercel'), 'vercel');
  assert.equal(serviceKey('claude_ai_Gmail'), 'gmail');
  assert.equal(domainFor('Todoist'), 'todoist.com');
  assert.equal(domainFor('plugin:data:hex'), 'hex.tech');
  assert.equal(domainFor('Anything', 'https://mcp.notes.example.org/mcp'), 'notes.example.org');
  assert.equal(domainFor('Some Unknown Tool'), null);
  assert.equal(serviceKey('claude.ai Notion'), 'notion');
  assert.equal(domainFor('claude.ai Todoist Automations'), 'todoist.com');
  assert.equal(domainFor('Local', 'http://localhost:3000/mcp'), null);
  assert.deepEqual(codexConnectorNames('[model]\nx=1\n[mcp_servers.node_repl]\ncommand="node"\n[mcp_servers.node_repl.env]\nA="b"\n[mcp_servers."computer-use"]\n'), ['node_repl', 'computer-use']);
});

import { codexKey, codexServerConfig } from './build/pure.mjs';

test('a connector reaches a Codex chat in Codex\'s own config words', () => {
  assert.equal(codexKey('Todo List'), 'Todo_List');
  assert.equal(codexKey('***'), 'connector');
  assert.deepEqual(codexServerConfig({ type: 'http', url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer k' } }), { url: 'https://mcp.example.com/mcp', http_headers: { Authorization: 'Bearer k' } });
  assert.deepEqual(codexServerConfig({ type: 'stdio', command: 'npx', args: ['-y', 'x'], env: { K: 'v' } }), { command: 'npx', args: ['-y', 'x'], env: { K: 'v' } });
  assert.deepEqual(codexServerConfig({ type: 'http', url: 'https://a.example/mcp' }), { url: 'https://a.example/mcp' });
});
