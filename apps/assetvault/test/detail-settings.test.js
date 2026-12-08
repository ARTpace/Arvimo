// 高清画质开关：设置读写 + 编码档位进版本哈希（切换后旧缓存不串档）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createDetailSettings} from '../server/detail-settings.mjs';
import {setDetailEncoding, detailEncoding, imageDetailInfo} from '../server/image-detail.mjs';

const tmp = async label => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `detail-settings-${label}-`));
  return {dir, file: path.join(dir, 'detail-settings.json')};
};

test('默认无损，保存后落盘并能重新读回', async () => {
  const {dir, file} = await tmp('save');
  const settings = createDetailSettings(file);
  assert.deepEqual(settings.get(), {lossy: false});

  await settings.save({lossy: true});
  assert.deepEqual(settings.get(), {lossy: true});

  const reopened = createDetailSettings(file);
  assert.deepEqual(reopened.get(), {lossy: true});
  await fs.rm(dir, {recursive: true, force: true});
});

test('非法输入被拒绝，且不会改动已有设置', async () => {
  const {dir, file} = await tmp('reject');
  const settings = createDetailSettings(file);
  await settings.save({lossy: true});
  assert.throws(() => settings.save(null), /无效/);
  assert.throws(() => settings.save({lossy: 'yes'}), /无效/);
  assert.deepEqual(settings.get(), {lossy: true});
  await fs.rm(dir, {recursive: true, force: true});
});

test('切换档位会改变版本哈希，切回来还原同一个版本', async () => {
  const {dir, file} = await tmp('version');
  const source = path.join(dir, 'big.png');
  const {default: sharp} = await import('sharp');
  await sharp({create: {width: 64, height: 48, channels: 3, background: '#334455'}}).png().toFile(source);

  setDetailEncoding({lossy: false});
  const lossless = await imageDetailInfo(source, {prepare: false});
  assert.equal(detailEncoding(), 'lossless-v1');

  setDetailEncoding({lossy: true});
  const lossy = await imageDetailInfo(source, {prepare: false});
  assert.equal(detailEncoding(), 'lossy92-v1');
  assert.notEqual(lossy.version, lossless.version, '换档必须换版本，否则会读到上一档的缓存');

  setDetailEncoding({lossy: false});
  const again = await imageDetailInfo(source, {prepare: false});
  assert.equal(again.version, lossless.version, '切回无损应命中原来那份缓存');

  await fs.rm(dir, {recursive: true, force: true});
});
