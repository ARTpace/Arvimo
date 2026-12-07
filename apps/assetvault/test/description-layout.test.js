import assert from 'node:assert/strict';
import test from 'node:test';
import {layoutDescription} from '../src/library/description-layout.js';

const render = text => text;

test('序号与短横线拆成有序列表和嵌套项目符号', () => {
 const raw = '说明文字。 1. 盘点：列出文档： - 重复代码（删除） - 可机械强制执行（转换） 2. 精简并强制执行： - 移入 CI/int 测试 3. 报告评分卡';
 const html = layoutDescription(raw, render);
 assert.match(html, /<p>说明文字。<\/p>/);
 assert.match(html, /<ol class="pv-rich-list pv-rich-ol">/);
 assert.match(html, /<li>盘点：列出文档：<ul class="pv-rich-list pv-rich-ul">/);
 assert.match(html, /<li>重复代码（删除）<\/li>/);
 assert.match(html, /<li>精简并强制执行：<ul/);
 assert.match(html, /<li>报告评分卡<\/li>/);
 assert.doesNotMatch(html, /1\. 盘点/);
});

test('空行分段，单换行保留为换行', () => {
 const html = layoutDescription('第一段第一行\n第一段第二行\n\n第二段', render);
 assert.match(html, /第一段第一行<br>第一段第二行/);
 assert.match(html, /<p>第一段第一行<br>第一段第二行<\/p><p>第二段<\/p>/);
});

test('日期、小数和版本号不会被误判成序号', () => {
 const html = layoutDescription('发布于 2026年12月4日，版本 v1.2，运行 3 次实验。', render);
 assert.doesNotMatch(html, /<ol/);
 assert.match(html, /<p>发布于 2026年12月4日，版本 v1\.2，运行 3 次实验。<\/p>/);
});

test('中文序号和括号序号也能识别', () => {
 const html = layoutDescription('① 第一项 ② 第二项 （3）第三项', render);
 assert.match(html, /<li>第一项<\/li>/);
 assert.match(html, /<li>第二项<\/li>/);
 assert.match(html, /<li>第三项<\/li>/);
});

test('renderText 回调仍负责转义和话题按钮', () => {
 const html = layoutDescription('#话题# 2. 保留<script> 3. 结尾', text => text.replaceAll('<', '&lt;').replaceAll('>', '&gt;').replace(/#([^#]+)#/, '[$1]'));
 assert.match(html, /\[话题\]/);
 assert.match(html, /保留&lt;script&gt;/);
 assert.doesNotMatch(html, /<script>/);
});
