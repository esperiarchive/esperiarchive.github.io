'use strict';

function smoothLoginMusicLoop(buffer, track) {
  if (!track.loopEnd) return;
  const start = Math.round(track.loopStart * buffer.sampleRate), end = Math.round(track.loopEnd * buffer.sampleRate);
  // Studio's timeline clock is millisecond-based. A short join avoids a click
  // from that quantization (or ambient layers) without replaying the introduction.
  const count = Math.min(Math.round(.03 * buffer.sampleRate), start, Math.floor((end - start) / 2));
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const pcm = buffer.getChannelData(channel);
    for (let i = 0; i < count; i++) {
      const weight = (i + 1) / count;
      pcm[end - count + i] = pcm[end - count + i] * (1 - weight) + pcm[start - count + i] * weight;
    }
  }
}

// Optional audio has no requests or decoding cost until the viewer enables it.
class LoginSceneMusic {
  constructor({base, catalogueUrl = base + 'scenes/music.json', scene, language, buttons, status, text = s => s,
    storage = localStorage, AudioContext = window.AudioContext || window.webkitAudioContext, request = (...args) => fetch(...args)}) {
    Object.assign(this, {base, catalogueUrl, scene, language, buttons, status, text, storage, AudioContext, request});
    this.enabled = false;
    this.pending = false;
    this.revision = 0;
    this.offset = 0;
    this.holds = new Set();
    for (const button of buttons) button.onclick = () => this.setEnabled(!this.enabled);
    this.visibility = () => this.hold('hidden', document.hidden);
    document.addEventListener('visibilitychange', this.visibility);
    this.visibility();
    this.update();
    let saved = false;
    try { saved = storage.getItem('afkReader.sceneMusic') === 'on'; } catch {}
    if (saved) this.setEnabled(true);
  }

  update(message = '') {
    for (const button of this.buttons) {
      button.textContent = this.text(this.enabled ? 'Music on' : 'Music off');
      button.setAttribute('aria-pressed', String(this.enabled));
    }
    this.status.textContent = this.text(message);
  }

  stop() {
    if (!this.source) return;
    this.offset += this.context.currentTime - this.started;
    if (this.track.loopEnd && this.offset >= this.track.loopEnd)
      this.offset = this.track.loopStart + (this.offset - this.track.loopStart) % (this.track.loopEnd - this.track.loopStart);
    this.source.onended = null;
    this.source.stop();
    this.source.disconnect();
    this.source = null;
  }

  start() {
    if (this.disposed || !this.enabled || this.holds.size || !this.buffer || this.source) return;
    const source = this.context.createBufferSource();
    source.buffer = this.buffer;
    source.loop = !!this.track.loopEnd;
    if (source.loop) { source.loopStart = this.track.loopStart; source.loopEnd = this.track.loopEnd; }
    source.connect(this.gain);
    this.started = this.context.currentTime;
    this.source = source;
    source.onended = () => {
      if (this.source !== source) return;
      this.source = null; this.offset = 0; this.enabled = false; this.update();
    };
    source.start(0, this.offset);
  }

  async setEnabled(enabled) {
    if (this.disposed) return;
    const revision = ++this.revision;
    this.enabled = enabled;
    try { this.storage.setItem('afkReader.sceneMusic', enabled ? 'on' : 'off'); } catch {}
    this.abort?.abort();
    this.stop();
    if (!enabled) { this.pending = false; this.update(); return; }
    this.pending = true;
    this.update('Loading music…');
    const abort = this.abort = new AbortController();
    let timer;
    try {
      if (!this.context) {
        this.context = new this.AudioContext();
        this.gain = this.context.createGain();
        this.gain.gain.value = .5;
        this.gain.connect(this.context.destination);
      }
      // Resume during the click, before the asynchronous download. A saved preference
      // must still respect browsers that require another gesture after navigation.
      await Promise.race([this.context.resume(), new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('gesture')), 2000);
      })]);
      clearTimeout(timer);
      if (this.disposed || revision !== this.revision) return;
      if (!this.buffer) {
        const indexResponse = await this.request(this.catalogueUrl, {signal: abort.signal});
        if (!indexResponse.ok) throw new Error('catalogue');
        const index = await indexResponse.json(), entry = index.scenes[this.scene];
        const track = index.tracks[entry?.languages?.[this.language] || entry?.track];
        if (!track) throw new Error('track');
        const response = await this.request(new URL(track.url, new URL(this.catalogueUrl, location.href)), {signal: abort.signal});
        if (!response.ok) throw new Error('audio');
        const buffer = await this.context.decodeAudioData(await response.arrayBuffer());
        if (this.disposed || revision !== this.revision) return;
        if (track.loopEnd && !(track.loopStart >= 0 && track.loopEnd > track.loopStart && track.loopEnd <= buffer.duration))
          throw new Error('loop');
        smoothLoginMusicLoop(buffer, track);
        this.track = track; this.buffer = buffer;
      }
      this.pending = false; this.update(); this.start();
    } catch (error) {
      if (this.disposed || revision !== this.revision) return;
      this.enabled = this.pending = false;
      this.update(error.name === 'NotAllowedError' || error.message === 'gesture' ? 'Press Music to play.' : 'Music unavailable. Try again.');
    } finally { clearTimeout(timer); }
  }

  hold(reason, held) {
    if (held) { this.holds.add(reason); this.stop(); }
    else { this.holds.delete(reason); this.start(); }
  }

  dispose() {
    this.disposed = true; ++this.revision;
    this.abort?.abort(); this.stop(); this.buffer = null;
    this.context?.close().catch(() => {});
    document.removeEventListener('visibilitychange', this.visibility);
  }
}
