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
