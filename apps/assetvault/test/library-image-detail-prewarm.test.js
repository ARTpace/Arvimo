// 预建队列的行为边界：只排队、不抛错、不重复排队、非图片一律拒绝。
// 真正的金字塔构建由 library-image-detail.test.js 覆盖，这里不重复跑构建。
import test from 'node:test';
import assert from 'node:assert/strict';
import {scheduleDetailPrewarm,detailPrewarmState} from '../server/image-detail-prewarm.mjs';

test('只接受图片文件，其余静默拒绝',()=>{
 assert.equal(scheduleDetailPrewarm(null),false);
 assert.equal(scheduleDetailPrewarm({}),false);
 assert.equal(scheduleDetailPrewarm({filePath:''}),false);
 assert.equal(scheduleDetailPrewarm({filePath:'C:/lib/scene.blend'}),false);
 assert.equal(scheduleDetailPrewarm({filePath:'C:/lib/model.fbx'}),false);
});

test('同一文件只排队一次',()=>{
 const asset={filePath:'C:/lib/prewarm-dedupe.png'};
 const first=scheduleDetailPrewarm(asset);
 const second=scheduleDetailPrewarm(asset);
 assert.equal(second,false);
 // 重复调用不能让队列变长
 const before=detailPrewarmState().queued;
 scheduleDetailPrewarm(asset);
 assert.equal(detailPrewarmState().queued,before);
 if(first)assert.ok(detailPrewarmState().pending.includes(asset.filePath));
});

test('队列有上限，超出的直接放弃而不是无限堆积',()=>{
 let accepted=0;
 for(let i=0;i<200;i+=1){
  if(scheduleDetailPrewarm({filePath:`C:/lib/prewarm-cap-${i}.jpg`}))accepted+=1;
 }
 const state=detailPrewarmState();
 assert.ok(state.queued<=24,'队列不应超过上限');
 assert.ok(accepted<=24);
});
