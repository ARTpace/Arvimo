import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {rangeSelectionArea} from '../src/library/range-select.js';

/**
 * 2026-12 交互口径：空白判定按「黑名单」——只排除固定工具条、抽屉、页脚外框与真控件；
 * 卡片之间、卡片包裹层、分组标题、容器内边距、最后一排下方空白一律算资产区空白。
 */
test('固定栏下方的整条内边距都能起框，不再卡网格顶边',()=>{
  const {document}=parseHTML('<main><div class="search-sticky"></div><div id="grid"><article class="model-card"></article></div></main>');
  const grid=document.getElementById('grid'),sticky=document.querySelector('.search-sticky');
  sticky.getBoundingClientRect=()=>({bottom:250});
  grid.getBoundingClientRect=()=>({top:260});
  assert.equal(rangeSelectionArea(grid,grid,255),true,'固定栏底边到第一排之间的内边距');
  assert.equal(rangeSelectionArea(grid,grid,600),true,'网格下方空白');
  assert.equal(rangeSelectionArea(grid,grid,240),false,'固定栏自身区域仍不允许');
});

test('卡片、真控件拒绝起框；Alt 可以从卡片上起框',()=>{
  const {document}=parseHTML('<main><div id="grid"><article class="model-card"><img class="cover"></article><button class="tool">按钮</button></div></main>');
  const grid=document.getElementById('grid'),card=document.querySelector('.model-card'),cover=document.querySelector('.cover'),button=document.querySelector('.tool');
  card.getBoundingClientRect=()=>({});
  assert.equal(rangeSelectionArea(cover,grid,100),false);
  assert.equal(rangeSelectionArea(cover,grid,100,true),true,'Alt 拖 = 从卡片上起框');
  assert.equal(rangeSelectionArea(button,grid,100),false);
  assert.equal(rangeSelectionArea(button,grid,100,true),false,'Alt 也不能从按钮上起框');
});

test('包裹层与分组标题不再是禁区，卡片周围的缝隙可以起框',()=>{
  const {document}=parseHTML('<main><div id="grid"><div class="group-heading" data-action="collapse"><span>分组</span></div><div class="card-wrapper"><article class="model-card"></article></div></div></main>');
  const grid=document.getElementById('grid');
  grid.getBoundingClientRect=()=>({top:0});
  assert.equal(rangeSelectionArea(document.querySelector('.group-heading'),grid,100),true,'分组标题空白原是禁区');
  assert.equal(rangeSelectionArea(document.querySelector('.group-heading span'),grid,100),true);
  assert.equal(rangeSelectionArea(document.querySelector('.card-wrapper'),grid,100),true,'卡片包裹层（卡片之间的缝）');
  assert.equal(rangeSelectionArea(document.querySelector('.model-card'),grid,100),false,'卡片本体仍然是拖动');
});

test('新的卡型也算卡片：带 data-file / data-package / board-card 的节点不能起框',()=>{
  const {document}=parseHTML('<main><div id="grid"><article class="board-card"></article><article data-file="x"></article><article data-package="y"></article></div></main>');
  const grid=document.getElementById('grid');
  grid.getBoundingClientRect=()=>({top:0});
  for(const node of grid.children)assert.equal(rangeSelectionArea(node,grid,100),false,node.outerHTML.slice(0,40));
});
