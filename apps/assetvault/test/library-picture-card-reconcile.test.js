import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {reconcilePictureCards} from '../src/library/picture-card-reconcile.js';

const entry=(key,title=key)=>({key,html:`<figure><img class="thumbnail" src="${key}.jpg" data-title="${title}"><span>${title}</span></figure>`});
const root=()=>parseHTML('<html><body><div id="cards"></div></body></html>').document.querySelector('#cards');

test('增量刷新保留未变化的卡片、图片和事件，仅增删与重排变化条目',()=>{
 const host=root();reconcilePictureCards(host,[entry('a'),entry('b'),entry('c')]);
 const [a,b,c]=host.children;const image=b.querySelector('img');let clicks=0;image.addEventListener('click',()=>clicks++);
 reconcilePictureCards(host,[entry('d'),entry('b'),entry('a')]);
 assert.equal(host.children.length,3);assert.equal(host.children[1],b);assert.equal(host.children[2],a);
 assert.equal(c.isConnected,false);assert.equal(b.querySelector('img'),image);image.click();assert.equal(clicks,1);
});

test('仅修改标题或专辑标签时复用同一张图片，不重新设置src',()=>{
 const host=root();reconcilePictureCards(host,[entry('a')]);const image=host.querySelector('img');
 reconcilePictureCards(host,[entry('a','新标题')]);
 assert.equal(host.querySelector('img'),image);assert.equal(image.dataset.title,'新标题');assert.equal(host.querySelector('span').textContent,'新标题');
});

test('空筛选恢复时移除空态节点，不留下重复内容',()=>{
 const host=root();host.innerHTML='<p>没有结果</p>';
 reconcilePictureCards(host,[entry('a')]);assert.equal(host.children.length,1);
 reconcilePictureCards(host,[]);assert.equal(host.children.length,0);
});
