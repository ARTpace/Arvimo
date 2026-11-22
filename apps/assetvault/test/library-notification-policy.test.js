import test from 'node:test';
import assert from 'node:assert/strict';
import {notificationMessage,legacyNotification} from '../src/library/notification-policy.js';
import {createAssistantMessages} from '../src/library/assistant-messages.js';

test('提示类型、长度、动作数与优先级由统一规范限制',()=>{
 const message=notificationMessage({kind:'error',category:'sync',source:'xiaohongshu',code:'read.failed',text:'错'.repeat(100),priority:999,duration:0,actions:[1,2,3].map(n=>({label:String(n),run(){}}))});
 assert.equal(message.priority,65);assert.equal(message.duration,8000);assert.equal(Array.from(message.text).length,36);assert.equal(message.title.length,100);assert.equal(message.actions.length,2);
 assert.equal(notificationMessage({text:'未知类型',kind:'oops',category:'other'}).kind,'info');assert.equal(notificationMessage({text:' '}),null);
});

test('任务进度更新同一槽位，平台隔离，万条提示内存仍有界且失败不被成功压住',()=>{
 let current;const q=createAssistantMessages({render:v=>current=v,setTimer:()=>0,clearTimer:()=>{}});
 const send=message=>q.publish(notificationMessage(message));
 for(let n=0;n<10000;n++)send({source:'xhs',category:'sync',taskId:'job',kind:'progress',text:`读取 ${n}`});
 assert.equal(q.inspect().length,1);send({source:'xhs',category:'sync',taskId:'job',kind:'success',text:'同步完成'});assert.equal(q.inspect().length,1);assert.equal(current.kind,'success');
 send({source:'pixiv',category:'sync',taskId:'job',kind:'error',text:'读取失败'});assert.equal(q.inspect().length,2);
 for(let n=0;n<10000;n++)send({source:'xhs',code:`done-${n}`,kind:'success',text:'操作完成'});
 assert.equal(q.inspect().length,16);assert.equal(current.kind,'error');q.dispose();
});

test('旧字符串入口仅在适配边界归类，成功反馈不覆盖错误槽位',()=>{
 assert.equal(legacyNotification('已取消小红书收藏').kind,'success');assert.equal(legacyNotification('请求超时').kind,'error');assert.notEqual(legacyNotification('已保存').id,legacyNotification('保存失败').id);
});
