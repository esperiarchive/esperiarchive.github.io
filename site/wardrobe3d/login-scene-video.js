'use strict';

const LoginSceneVideo = {
  async configurations(heights, fps, maxWidth) {
    const supported = new Map();
    if (!window.VideoEncoder || !window.VideoFrame) return supported;
    for (const height of heights) {
      const width = Math.round(height * 16 / 18) * 2;
      if (width > maxWidth) continue;
      const blocks = Math.ceil(width / 16) * Math.ceil(height / 16);
      // H.264 limits both picture size and macroblocks per second (1080p60 needs
      // level 4.2; 4K60 needs 5.2). Keep the existing resolution choices available.
      const level = [[8192,245760,'28'],[8704,522240,'2A'],[22080,589824,'32'],[36864,983040,'33'],[36864,2073600,'34']]
        .find(([picture,rate])=>blocks<=picture && blocks*fps<=rate)?.[2];
      if(!level)continue;
      for (const profile of ['6400', '4D00', '42E0']) {
        const config = {codec: 'avc1.' + profile + level, width, height, framerate: fps,
          bitrate: Math.round(width * height * fps * .25), avc: {format: 'avc'}, latencyMode: 'quality'};
        try {
          if ((await VideoEncoder.isConfigSupported(config)).supported) {
            supported.set(height, config);
            break;
          }
        } catch { /* Try the next H.264 profile. */ }
      }
    }
    return supported;
  },

  // Capture the title at the same position and scale as the preview, including in full screen.
  async captureSource(canvas, logo, width, height) {
    if (logo.hidden) return () => canvas;
    await logo.decode();
    const frame = document.createElement('canvas');
    frame.width = width;
    frame.height = height;
    const ctx = frame.getContext('2d', {alpha: false});
    const picture = canvas.getBoundingClientRect(), mark = logo.getBoundingClientRect();
    const x = (mark.left - picture.left) * width / picture.width;
    const y = (mark.top - picture.top) * height / picture.height;
    const w = mark.width * width / picture.width, h = mark.height * height / picture.height;
    return () => {
      ctx.drawImage(canvas, 0, 0, width, height);
      ctx.drawImage(logo, x, y, w, h);
      return frame;
    };
  },

  async encode(config, count, render, progress, finishing, signal) {
    const fps = config.framerate;
    const writer = new Mp4Writer({width: config.width, height: config.height, fps});
    let failure;
    const encoder = new VideoEncoder({output: (chunk, info) => writer.add(chunk, info), error: e => { failure = e; }});
    const close = () => { if (encoder.state !== 'closed') encoder.close(); };
    const check = () => { signal.throwIfAborted(); if (failure) throw failure; };
    const yieldToBrowser = ms => new Promise(resolve => setTimeout(resolve, ms));
    signal.addEventListener('abort', close, {once: true});
    try {
      check();
      encoder.configure(config);
      for (let i = 0; i < count; i++) {
        check();
        const canvas = await render(i);
        check();
        const timestamp = Math.round(i * 1e6 / fps);
        const frame = new VideoFrame(canvas, {timestamp, duration: Math.round((i + 1) * 1e6 / fps) - timestamp});
        try { encoder.encode(frame, {keyFrame: i % (2 * fps) === 0}); } finally { frame.close(); }
        while (encoder.encodeQueueSize > 2) { check(); await yieldToBrowser(8); }
        if (i % 4 === 0 || i + 1 === count) {
          progress(i + 1);
          await yieldToBrowser(0);
        }
      }
      check();
      finishing();
      await encoder.flush();
      check();
      return writer.finish();
    } finally {
      signal.removeEventListener('abort', close);
      close();
    }
  }
};
