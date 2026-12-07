// V12：图内文字（OCR）索引。
//
// 为什么是 assets 的一列，而不是另一张侧表：
//   检索有三条路径 —— SQL 下推（query-sql-search）、FTS 预筛（assets_fts）、内存兜底（fieldText）。
//   做成列，三处各加一个 COALESCE 就同义；做成侧表，三条路径都要 JOIN，而 fieldText 拿不到
//   那段文字，queryAssets 会把「只在图里命中」的行全部判为不匹配 —— 候选取到了，结果又没了。
//
// ocr_jobs 只存「这轮扫描走到哪」：进度可丢弃，不参与任何查询语义，也不进导出快照。
export const V12_SQL = `
ALTER TABLE assets ADD COLUMN ocr_text TEXT NOT NULL DEFAULT '';
CREATE TABLE ocr_jobs (
  id TEXT PRIMARY KEY,
  state TEXT NOT NULL,
  cursor INTEGER NOT NULL DEFAULT 0,
  scanned INTEGER NOT NULL DEFAULT 0,
  indexed INTEGER NOT NULL DEFAULT 0,
  skipped INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  model TEXT,
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
`;
