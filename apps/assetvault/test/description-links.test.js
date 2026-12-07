import test from 'node:test';
import assert from 'node:assert/strict';
import {linkifyDescription, extractReferences, mentionChips} from '../src/library/description-links.js';

// 属性里的 & 在 HTML 中是 &amp;，DOM 读取 dataset 时会还原，断言按还原后的值比对。
const hrefs = html => [...html.matchAll(/data-ref-url="([^"]+)"/g)].map(match => match[1].replace(/&amp;/g, '&'));
const icons = html => [...html.matchAll(/data-ref-icon="([^"]+)"/g)].map(match => match[1]);

test('GitHub 简写与 github.com 简写成可点链接', () => {
 const html = linkifyDescription('GitHub: Koimsurai/Arke 还有 github.com/foo/bar');
 assert.deepEqual(hrefs(html), ['https://github.com/Koimsurai/Arke', 'https://github.com/foo/bar']);
 assert.deepEqual(icons(html), ['github', 'github']);
});

test('平台简写各自拼出正确地址与图标', () => {
 const html = linkifyDescription('看 BV1GJ411x7h7、steam:app/1091500、ArtStation: some-user、YouTube: dQw4w9WgXcQ、短链 t.cn/A1b2c3');
 assert.deepEqual(hrefs(html), [
  'https://www.bilibili.com/video/BV1GJ411x7h7',
  'https://store.steampowered.com/app/1091500/',
  'https://www.artstation.com/some-user',
  'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  'https://t.cn/A1b2c3',
 ]);
 assert.deepEqual(icons(html), ['bilibili', 'steam', 'artstation', 'youtube', 'weibo']);
});

test('标准 URL 去掉句尾中文标点并按域名选图标', () => {
 const html = linkifyDescription('看 https://www.bilibili.com/video/BV1x。还有 https://example.com/a?q=1？');
 assert.deepEqual(hrefs(html), ['https://www.bilibili.com/video/BV1x', 'https://example.com/a?q=1']);
 assert.deepEqual(icons(html), ['bilibili', 'link']);
});

test('正文严格转义，不给原生 tooltip，也不再用箭头图标', () => {
 const html = linkifyDescription('<img src=x onerror=alert(1)> GitHub: a/b');
 assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
 assert.doesNotMatch(html, /<img/);
 assert.doesNotMatch(html, /title=/);
 assert.doesNotMatch(html, /↗/);
 assert.deepEqual(hrefs(html), ['https://github.com/a/b']);
});

test('空串、纯文本与小红书话题标记不被破坏', () => {
 assert.equal(linkifyDescription(''), '');
 assert.equal(linkifyDescription('普通 <b>文本</b>'), '普通 &lt;b&gt;文本&lt;/b&gt;');
 assert.equal(linkifyDescription('#建筑[话题]#'), '#建筑[话题]#');
});

test('结构化 referenceLinks 与渲染规则同源且按 URL 去重', () => {
 const refs = extractReferences('GitHub: Koimsurai/Arke 又 github.com/Koimsurai/Arke 还看 BV1GJ411x7h7');
 assert.deepEqual(refs, [
  {id: 'github', text: 'GitHub: Koimsurai/Arke', url: 'https://github.com/Koimsurai/Arke', label: 'Koimsurai/Arke', icon: 'github'},
  {id: 'bilibili', text: 'BV1GJ411x7h7', url: 'https://www.bilibili.com/video/BV1GJ411x7h7', label: 'BV1GJ411x7h7', icon: 'bilibili'},
 ]);
 assert.deepEqual(extractReferences('没有参考地址'), []);
});

test('裸工具名生成 GitHub 搜索胶囊，右键复制原名', () => {
 const html = linkifyDescription('工具 ai-video-generation 和 agent-browser，还有 day-to-day 这种普通短语');
 assert.deepEqual(hrefs(html), [
  'https://github.com/search?q=ai-video-generation&type=repositories',
  'https://github.com/search?q=agent-browser&type=repositories',
 ]);
 assert.deepEqual(icons(html), ['search', 'search']);
 assert.match(html, /data-pv-copy="ai-video-generation"/);
 assert.match(html, /data-ref-kind="search"/);
 assert.match(html, /day-to-day 这种普通短语/);
});

test('侧栏提及工具 chips 去重、按出现顺序、复制原名', () => {
 const chips = mentionChips('先用 ai-video-generation，再用 agent-browser，最后又提 ai-video-generation。');
 assert.equal((chips.match(/class="pv-mention"/g) || []).length, 2);
 assert.match(chips, /提及工具/);
 assert.match(chips, /data-pv-copy="ai-video-generation"/);
 assert.match(chips, /data-pv-copy="agent-browser"/);
 assert.ok(chips.indexOf('ai-video-generation') < chips.indexOf('agent-browser'));
 assert.equal(mentionChips('没有任何工具名'), '');
});

test('精确规则与标准 URL 优先于裸 slug，不重复生成搜索胶囊', () => {
 const html = linkifyDescription('ArtStation: some-user 还有 https://github.com/foo/ai-video-generation');
 assert.deepEqual(hrefs(html), [
  'https://www.artstation.com/some-user',
  'https://github.com/foo/ai-video-generation',
 ]);
 assert.deepEqual(icons(html), ['artstation', 'github']);
});

test('结构化 referenceLinks 同样带搜索入口，字段与渲染同源', () => {
 const refs = extractReferences('工具 ai-video-generation，GitHub: a/b');
 assert.deepEqual(refs, [
  {id: 'search', text: 'ai-video-generation', url: 'https://github.com/search?q=ai-video-generation&type=repositories', label: 'ai-video-generation', icon: 'search'},
  {id: 'github', text: 'GitHub: a/b', url: 'https://github.com/a/b', label: 'a/b', icon: 'github'},
 ]);
});
