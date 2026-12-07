import assert from 'node:assert/strict';
import test from 'node:test';
import {modelSuggestions} from '../src/library/model-groups.js';

const file = rel => ({root: 'D:/素材', rel});

test('单个模型文件夹：主文件成组，贴图与封面都是附件', () => {
  const [group] = modelSuggestions([
    file('Chair/Chair.fbx'), file('Chair/Textures/Chair_BaseColor.png'),
    file('Chair/Textures/Chair_Normal.png'), file('Chair/preview.jpg'), file('Chair/readme.txt'),
  ]);
  assert.equal(group.name, 'Chair');
  assert.equal(group.main.rel, 'Chair/Chair.fbx');
  assert.equal(group.cover.rel, 'Chair/preview.jpg');
  assert.deepEqual(group.files.map(item => item.rel).sort(), [
    'Chair/Chair.fbx', 'Chair/Textures/Chair_BaseColor.png', 'Chair/Textures/Chair_Normal.png', 'Chair/preview.jpg', 'Chair/readme.txt',
  ]);
});

test('同名多格式与 LOD 合并为一个模型，glb 优先当主文件', () => {
  const [group] = modelSuggestions([
    file('Chair.fbx'), file('Chair.glb'), file('Chair_LOD1.fbx'), file('Chair.bin'),
  ]);
  assert.equal(group.main.rel, 'Chair.glb');
  assert.deepEqual(group.variants.map(item => item.rel).sort(), ['Chair.fbx', 'Chair_LOD1.fbx']);
  assert.ok(group.files.some(item => item.rel === 'Chair.bin'));
});

test('模型合集按各自目录拆组，附件不串组', () => {
  const groups = modelSuggestions([
    file('Pack/Chair/Chair.fbx'), file('Pack/Chair/wood.png'),
    file('Pack/Table/Table.obj'), file('Pack/Table/metal.png'),
    file('Pack/shared.txt'),
  ]);
  assert.deepEqual(groups.map(group => group.name), ['Chair', 'Table']);
  assert.ok(groups[0].files.some(item => item.rel.endsWith('wood.png')));
  assert.ok(groups[1].files.some(item => item.rel.endsWith('metal.png')));
  assert.ok(!groups.some(group => group.files.some(item => item.rel.endsWith('shared.txt'))));
});

test('同目录多模型靠文件名词干分附件，无主文件不成组', () => {
  const groups = modelSuggestions([
    file('Chair.fbx'), file('Table.fbx'), file('Chair_BaseColor.png'), file('wood.png'),
  ]);
  assert.equal(groups.length, 2);
  assert.ok(groups[0].files.some(item => item.rel === 'Chair_BaseColor.png'));
  assert.ok(!groups.some(group => group.files.some(item => item.rel === 'wood.png')));
  assert.deepEqual(modelSuggestions([file('Stone_Color.png'), file('Stone_Normal.png')]), []);
});
