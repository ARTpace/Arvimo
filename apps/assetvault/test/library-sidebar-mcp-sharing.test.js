import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read = file => readFileSync(new URL(`../src/library/${file}`, import.meta.url), 'utf8');

test('MCP and LAN sharing are direct settings sidebar entries', () => {
  const settings = read('settings-panel.js');
  assert.match(settings, /id:'mcp'/, 'MCP 必须是设置侧栏入口');
  assert.match(settings, /id:'sharing'/, '局域网分享必须是设置侧栏入口');
  assert.match(settings, /\['canvas','画布','cube'\],\['ai','AI','sparkle'\],\['mcp','MCP','sparkle2'\],\['sharing','局域网分享','share'\],\['plugins','插件','layers'\]/, '功能组必须按 AI / MCP / 局域网分享 / 插件 顺序显示');
  assert.match(settings, /\['功能',\['canvas','ai','mcp','sharing','plugins','software','platforms','extensions'\]\]/, '两个入口必须在功能组内直接显示');
  assert.doesNotMatch(settings, /\['连接',\['mcp','sharing'\]\]/, '不应出现额外连接分组');
  assert.doesNotMatch(settings, /\['extensions','扩展与连接','shapes'\],\['mcp'|\['extensions','扩展与连接','shapes'\],\['sharing'/, '两个入口不应下放到扩展与连接');
  assert.match(settings, /'builtin\.headless\.mcp'/, 'MCP 入口必须复用画布里的原面板');
  const html = read('index.html');
  const nav = html.match(/<nav aria-label="主要导航">([\s\S]*?)<\/nav>/)?.[1] || '';
  assert.doesNotMatch(nav, /id="mcp-entry"/, 'MCP 不应进入应用主侧栏');
  assert.doesNotMatch(nav, /id="sharing-entry"/, '局域网分享不应进入应用主侧栏');
});
