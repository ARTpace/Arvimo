// “复制给 AI”交接文本：只允许启动所需公开字段；不能把凭证、账号或令牌塞进客户端配置。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const {buildAssetVaultMcpHandoff} = await import('../server/mcp-config.mjs');

test('MCP 交接文本带本机启动配置、注册步骤和安全边界', () => {
  const text = buildAssetVaultMcpHandoff({
    serverPath: 'H:/AI-Tools/Arvimo/apps/assetvault/server/ai-mcp.mjs',
    command: 'C:/Program Files/nodejs/node.exe',
  });

  const block = text.match(/```json\n([\s\S]*?)\n```/)?.[1];
  assert.ok(block, '复制内容必须带可识别的 JSON 配置块');
  const config = JSON.parse(block);
  assert.deepEqual(config, {
    mcpServers: {
      arvimo: {
        command: 'C:/Program Files/nodejs/node.exe',
        args: ['H:/AI-Tools/Arvimo/apps/assetvault/server/ai-mcp.mjs'],
      },
    },
  });

  assert.match(text, /交给 AI 客户端|粘贴给你的 AI 客户端|粘贴给 AI/);
  assert.match(text, /注册/);
  assert.match(text, /先启动 Arvimo/);
  assert.match(text, /get_capabilities/);
  assert.match(text, /不能.*注册|无法.*注册/);
  assert.match(text, /客户端配置文件|设置里的 MCP/);
  assert.doesNotMatch(text, /Bearer|Authorization|apiKey|api_key|token|密码|账号/i);
});

test('服务端接口返回本机 MCP 交接文本，且只对本地请求开放', async t => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-handoff-'));
  const {createLibraryServer} = await import('../server/library.mjs');
  const server = createLibraryServer({
    cacheDir: dataDir,
    downloads: {dataDir, jobs: [], snapshot: () => ({jobs: []})},
    collect: false,
    backup: false,
    lanSharing: {handle: async () => false},
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => { server.closeAllConnections(); server.close(resolve); });
    await fs.rm(dataDir, {recursive: true, force: true});
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  const forbidden = await fetch(base + '/api/local/mcp-handoff');
  assert.equal(forbidden.status, 403);

  const response = await fetch(base + '/api/local/mcp-handoff', { headers: {'x-sfx-local': '1'} });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.match(body.text, /get_capabilities/);
  assert.deepEqual(body.config.mcpServers.arvimo, {
    command: process.execPath,
    args: [fileURLToPath(new URL('../server/ai-mcp.mjs', import.meta.url)).replace(/\\/g, '/')],
  });
});
