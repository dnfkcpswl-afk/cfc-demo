// layer: engine
/**
 * PNG 에 tEXt 청크를 넣고 읽는다 — 내보낸 파일만으로 출처·출력 픽셀을 확인할 수 있게 한다.
 *
 * 왜 필요한가: 화면·매니페스트·Contact Sheet 가 출처(REAL/AI/PROCEDURAL/UNKNOWN)를 표기하는데
 * 내보낸 PNG 에는 아무 표기가 없었다(검수 지적: 정직성 4곳 중 내보내기가 빠짐).
 * tEXt 는 PNG 1.2 표준 보조 청크라 뷰어·편집기 호환성에 영향이 없고, IDAT 앞에 넣으면 무결하다.
 *
 * 값은 전부 ASCII 로 제한한다(tEXt 는 Latin-1 만 담는다 — 한글 키·값은 넣지 않는다).
 */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes, start = 0, end = bytes.length) {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** ASCII 안전 문자열로 — tEXt 는 Latin-1 만 허용한다. */
export function asciiSafe(value) {
  return String(value == null ? '' : value).replace(/[^\x20-\x7e]/g, '?');
}

function textChunk(keyword, text) {
  const kw = asciiSafe(keyword).slice(0, 79);
  const tx = asciiSafe(text).slice(0, 1024);
  const data = new Uint8Array(kw.length + 1 + tx.length);
  for (let i = 0; i < kw.length; i++) data[i] = kw.charCodeAt(i) & 0xff;
  data[kw.length] = 0;
  for (let i = 0; i < tx.length; i++) data[kw.length + 1 + i] = tx.charCodeAt(i) & 0xff;
  const chunk = new Uint8Array(12 + data.length);
  const dv = new DataView(chunk.buffer);
  dv.setUint32(0, data.length);
  chunk[4] = 0x74; // t
  chunk[5] = 0x45; // E
  chunk[6] = 0x58; // X
  chunk[7] = 0x74; // t
  chunk.set(data, 8);
  dv.setUint32(8 + data.length, crc32(chunk, 4, 8 + data.length));
  return chunk;
}

/**
 * PNG 바이트에 tEXt 청크를 IHDR 뒤에 삽입한다.
 * @param {Uint8Array} bytes PNG 원본
 * @param {Array<{keyword:string,text:string}>} entries
 * @returns {Uint8Array}
 */
export function addTextChunks(bytes, entries) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIG[i]) throw new Error('PNG 시그니처가 아닙니다');
  }
  const firstLen = dv.getUint32(8);
  const insertAt = 8 + 12 + firstLen; // IHDR 다음
  const chunks = entries.map((e) => textChunk(e.keyword, e.text));
  const total = bytes.length + chunks.reduce((a, c) => a + c.length, 0);
  const out = new Uint8Array(total);
  out.set(bytes.subarray(0, insertAt), 0);
  let at = insertAt;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  out.set(bytes.subarray(insertAt), at);
  return out;
}

/** Blob → 메타데이터가 붙은 새 Blob. entries 가 비면 원본을 그대로 돌려준다. */
export async function blobWithTextChunks(blob, entries) {
  if (!entries || !entries.length) return blob;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const out = addTextChunks(bytes, entries);
  return new Blob([out], { type: 'image/png' });
}

/** tEXt 키워드 목록을 만든다 — 값은 전부 ASCII. */
export function cfcTextEntries(manifest, extra = {}) {
  const m = manifest || {};
  const engine = m.engine || {};
  const source = m.source || {};
  const rig = m.rig || {};
  const ops = Array.isArray(m.ops) ? m.ops : [];
  const halation = ops.find((o) => o.op === 'halation');
  const entries = [
    { keyword: 'Software', text: `CFC ${m.pipeline_version || 'cfc-js/2.1.0'}` },
    { keyword: 'cfc-capture-type', text: m.capture_type || 'UNKNOWN' },
    { keyword: 'cfc-capture-source', text: m.capture_source || 'UNKNOWN' },
    { keyword: 'cfc-output-type', text: m.output_capture_type || 'UNKNOWN' },
    { keyword: 'cfc-output-px', text: engine.output_px ? `${engine.output_px[0]}x${engine.output_px[1]}` : 'unknown' },
    { keyword: 'cfc-film', text: rig.film || '' },
    { keyword: 'cfc-process', text: rig.process || '' },
    { keyword: 'cfc-rig', text: `${rig.body || ''}+${rig.lens || ''}` },
    { keyword: 'cfc-source-name', text: source.name || '' },
    { keyword: 'cfc-source-px', text: source.width && source.height ? `${source.width}x${source.height}` : 'unknown' },
    { keyword: 'cfc-simulated', text: 'SIMULATED-APPROXIMATION' },
    { keyword: 'cfc-gps', text: 'not-collected' },
    { keyword: 'cfc-schema', text: m.schema || '' },
  ];
  if (halation) {
    entries.push({
      keyword: 'cfc-halation',
      text: `${halation.params && halation.params.applied ? 'applied' : 'blocked'}:${halation.evidence_grade}`,
    });
  }
  if (extra.negativePx) entries.push({ keyword: 'cfc-negative-px', text: `${extra.negativePx[0]}x${extra.negativePx[1]}` });
  if (extra.upscaleFrom) entries.push({ keyword: 'cfc-upscale-from', text: `${extra.upscaleFrom[0]}x${extra.upscaleFrom[1]}` });
  if (extra.note) entries.push({ keyword: 'Comment', text: extra.note });
  return entries;
}
