/* A minimal MP4 file for one H.264 track encoded by WebCodecs (VideoEncoder with avc: {format: 'avc'}).
   The samples follow the moov box in one chunk, so players can start before the whole file is read. */
'use strict';
class Mp4Writer {
  constructor({ width, height, fps }) {
    this.width = width; this.height = height; this.fps = fps;
    this.timescale = 90000; this.delta = Math.round(90000 / fps);
    this.samples = []; this.times = []; this.sync = []; this.bytes = 0; this.avcC = null;
  }
  // VideoEncoder output callback: (chunk, metadata).
  add(chunk, metadata) {
    const description = metadata?.decoderConfig?.description;
    if (description) this.avcC = description instanceof ArrayBuffer ? new Uint8Array(description.slice(0)) :
      new Uint8Array(description.buffer.slice(description.byteOffset, description.byteOffset + description.byteLength));
    const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data);
    this.samples.push(data); this.times.push(chunk.timestamp); this.bytes += data.byteLength;
    if (chunk.type === 'key') this.sync.push(this.samples.length);
  }
  finish() {
    if (!this.avcC) throw Error('The video encoder gave no H.264 configuration.');
    if (this.bytes + 8 > 0xffffffff) throw Error('The video is too large for one file. Choose a lower resolution.');
    const text = new TextEncoder(), n = this.samples.length, D = this.delta, ts = this.timescale;
    const box = (type, ...parts) => {
      const size = parts.reduce((s, p) => s + p.length, 8), out = new Uint8Array(size);
      new DataView(out.buffer).setUint32(0, size); out.set(text.encode(type), 4);
      let at = 8; for (const p of parts) { out.set(p, at); at += p.length; }
      return out;
    };
    const full = (type, version, flags, ...parts) => box(type, new Uint8Array([version, flags >>> 16 & 255, flags >>> 8 & 255, flags & 255]), ...parts);
    const words = (values, bytes = 4) => {
      const out = new Uint8Array(bytes * values.length), view = new DataView(out.buffer);
      values.forEach((v, i) => bytes === 4 ? view.setUint32(4 * i, v >>> 0) : view.setUint16(2 * i, v));
      return out;
    };
    const u32 = (...v) => words(v), u16 = (...v) => words(v, 2);
    const matrix = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);
    const milliseconds = Math.round(n * 1000 / this.fps);
    // Composition offsets, needed only if the encoder reordered frames.
    const offsets = this.times.map((t, i) => Math.round(t * ts / 1e6) - i * D);
    const shift = Math.max(0, -Math.min(...offsets)), reordered = offsets.some(o => o !== 0);
    const table = [];
    for (const o of offsets) {
      const last = table[table.length - 1];
      if (last && last[1] === o + shift) last[0]++; else table.push([1, o + shift]);
    }
    const sampleTable = offset => box('stbl',
      full('stsd', 0, 0, u32(1), box('avc1', new Uint8Array(6), u16(1), u16(0, 0), u32(0, 0, 0), u16(this.width, this.height),
        u32(0x480000, 0x480000, 0), u16(1), new Uint8Array(32), u16(0x18, 0xffff), box('avcC', this.avcC))),
      full('stts', 0, 0, u32(1, n, D)),
      full('stss', 0, 0, words([this.sync.length, ...this.sync])),
      ...(reordered ? [full('ctts', 0, 0, words([table.length, ...table.flat()]))] : []),
      full('stsc', 0, 0, u32(1, 1, n, 1)),
      full('stsz', 0, 0, words([0, n, ...this.samples.map(s => s.byteLength)])),
      full('stco', 0, 0, u32(1, offset)));
    const movie = offset => box('moov',
      full('mvhd', 0, 0, u32(0, 0, 1000, milliseconds, 0x10000), u16(0x100, 0), u32(0, 0), matrix, u32(0, 0, 0, 0, 0, 0, 2)),
      box('trak',
        full('tkhd', 0, 3, u32(0, 0, 1, 0, milliseconds, 0, 0), u16(0, 0, 0, 0), matrix, u32(this.width * 0x10000, this.height * 0x10000)),
        ...(reordered ? [box('edts', full('elst', 0, 0, u32(1, milliseconds, shift, 0x10000)))] : []),
        box('mdia',
          full('mdhd', 0, 0, u32(0, 0, ts, n * D), u16(0x55c4, 0)),
          full('hdlr', 0, 0, u32(0), text.encode('vide'), u32(0, 0, 0), text.encode('Video\0')),
          box('minf', full('vmhd', 0, 1, u16(0, 0, 0, 0)), box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))), sampleTable(offset)))));
    const type = box('ftyp', text.encode('isom'), u32(0x200), text.encode('isomiso2avc1mp41'));
    const size = movie(0).length, moov = movie(type.length + size + 8);
    return new Blob([type, moov, u32(this.bytes + 8), text.encode('mdat'), ...this.samples], { type: 'video/mp4' });
  }
}
window.Mp4Writer = Mp4Writer;
