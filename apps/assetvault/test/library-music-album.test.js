// 网易云专辑识别与匹配的纯逻辑测试：链接解析、归一化、打分、汇总。
// 不联网、不读真实资产库，全部用注入的假数据。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  albumIdOf,
  fetchNeteaseAlbum,
  matchAlbumTracks,
  normalizeSongText,
  scanAudioFolder,
  scoreCandidate,
  titleCandidatesOf,
} from '../server/music-album.mjs';

test('专辑链接：hash / query / path / 短链主机都能认，单曲链接返回空', () => {
  assert.equal(albumIdOf('https://music.163.com/#/album?id=32311'), '32311');
  assert.equal(albumIdOf('https://music.163.com/album?id=32311'), '32311');
  assert.equal(albumIdOf('https://music.163.com/#/album/32311'), '32311');
  assert.equal(albumIdOf('https://music.163.com/song?id=326696'), '');
  assert.equal(albumIdOf('https://y.music.163.com/m/album?id=32311'), '32311', '移动版专辑链接也认');
  assert.equal(albumIdOf('不是链接'), '');
});

test('歌名归一化：扩展名、码率、括号备注、序号、标点都抹掉', () => {
  assert.equal(normalizeSongText('01. 周杰伦 - 稻香 [320K].mp3'), '周杰伦稻香'); // 序号只去开头，歌手-歌名留给候选拆
  assert.equal(normalizeSongText('《稻香》(Live) 无损.flac'), '稻香');
  assert.equal(normalizeSongText('Ｓｏｎｇ　１２３'), 'song123');
});

test('文件名候选：整名与「歌手 - 歌名」拆出来的歌名都参与比对', () => {
  const keys = titleCandidatesOf('周杰伦 - 稻香.mp3');
  assert.ok(keys.includes(normalizeSongText('周杰伦 - 稻香')));
  assert.ok(keys.includes(normalizeSongText('稻香')));
});

test('打分：歌名+歌手+时长全对得高分；只有文件名里的歌名也能过线；时长差太多要扣分', () => {
  const track = { title: '稻香', artist: '周杰伦', duration: 223 };
  const exact = scoreCandidate(track, { name: '周杰伦 - 稻香.mp3', author: '周杰伦', duration: 223 });
  assert.ok(exact.confidence >= 0.9, `期望 >=0.9，实际 ${exact.confidence}`);
  assert.match(exact.reason, /歌名相同/);
  assert.match(exact.reason, /歌手相符/);

  const nameOnly = scoreCandidate(track, { name: '01. 稻香.mp3' });
  assert.ok(nameOnly.confidence >= 0.6);
  assert.ok(nameOnly.confidence < 0.95);

  const longVersion = scoreCandidate(track, { name: '稻香 (40分钟完整版).mp3', duration: 2400 });
  assert.ok(longVersion.confidence < 0.6, '同名但时长差 36 分钟，不该算同一首');

  assert.equal(scoreCandidate(track, { name: '晴天.mp3' }).confidence, 0);
});

test('匹配汇总：库里和文件夹各自认领，两边都没有算缺失', () => {
  const tracks = [
    { no: 1, title: '稻香', artist: '周杰伦', duration: 223 },
    { no: 2, title: '晴天', artist: '周杰伦', duration: 269 },
    { no: 3, title: '夜曲', artist: '周杰伦', duration: 226 },
  ];
  const library = [{ uid: 'u1', name: '稻香', duration: 223 }];
  const files = [{ file: 'D:/music/周杰伦 - 晴天.mp3', name: '周杰伦 - 晴天.mp3' }];
  const { tracks: matched, summary } = matchAlbumTracks({ tracks, library, files });
  assert.equal(summary.total, 3);
  assert.equal(summary.libraryMatched, 1);
  assert.equal(summary.fileMatched, 1);
  assert.equal(summary.missing, 1);
  assert.equal(matched[0].libraryMatch.uid, 'u1');
  assert.equal(matched[1].fileMatch.name, '周杰伦 - 晴天.mp3');
  assert.equal(matched[2].libraryMatch, null);
  assert.equal(matched[2].fileMatch, null);
});

test('文件夹扫描：只收音频扩展名，两层内能扫到，非音频忽略', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'music-album-'));
  try {
    await fs.mkdir(path.join(root, 'CD1'), { recursive: true });
    await fs.writeFile(path.join(root, '稻香.mp3'), '');
    await fs.writeFile(path.join(root, 'CD1', '晴天.flac'), '');
    await fs.writeFile(path.join(root, 'CD1', '封面.jpg'), '');
    await fs.writeFile(path.join(root, 'notes.txt'), '');
    const files = await scanAudioFolder(root, { depth: 1 });
    assert.deepEqual(files.map((item) => item.name).sort(), ['晴天.flac', '稻香.mp3']);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
  await assert.rejects(() => scanAudioFolder(''), /先选一个文件夹/);
});

test('专辑接口解析：曲目带序号、歌手、毫秒换算成秒；没有曲目就报错', async () => {
  const read = async () => ({
    status: 200,
    url: 'https://music.163.com/api/v1/album/32311',
    body: Buffer.from(JSON.stringify({
      code: 200,
      album: { id: 32311, name: '神的游戏', size: 2, picUrl: 'https://img/cover.jpg', artist: { name: '张悬' } },
      songs: [
        { id: 326696, name: '疯狂的阳光', dt: 235146, no: 2, ar: [{ name: '张悬' }], al: { name: '神的游戏' } },
        { id: 326697, name: '蓝天白云', dt: 240000, no: 3, ar: [{ name: '张悬' }], al: { name: '神的游戏' } },
      ],
    })),
  });
  const album = await fetchNeteaseAlbum({ url: 'https://music.163.com/#/album?id=32311', read });
  assert.equal(album.album.name, '神的游戏');
  assert.equal(album.album.artist, '张悬');
  assert.equal(album.tracks.length, 2);
  assert.equal(album.tracks[0].no, 2);
  assert.equal(album.tracks[0].artist, '张悬');
  assert.equal(album.tracks[0].duration, 235.1, '235146ms → 235.1s');
  assert.equal(album.tracks[0].thumb, 'https://img/cover.jpg');
  assert.match(album.tracks[0].pageUrl, /song\?id=326696/);

  const empty = async () => ({ status: 200, url: 'https://music.163.com/api/v1/album/1', body: Buffer.from(JSON.stringify({ code: 200, album: { id: 1, name: '空专辑' }, songs: [] })) });
  await assert.rejects(() => fetchNeteaseAlbum({ url: 'https://music.163.com/#/album?id=1', read: empty }), /没有返回曲目/);
});
