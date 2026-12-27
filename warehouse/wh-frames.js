/* Fangs Warehouse: pull still photos out of a short phone video of a part, in the browser.
   Nothing leaves the phone until staff pick the frames they want and add them as photos,
   which then go through the normal upload (original kept, listing copy without GPS/EXIF). */
(function (root) {
  'use strict';

  // Sharpness: variance of the Laplacian over a grayscale image. Blurry frames score low.
  function sharpness(gray, w, h) {
    let n = 0, sum = 0, sum2 = 0;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const v = 4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - w] - gray[i + w];
        sum += v; sum2 += v * v; n++;
      }
    }
    if (!n) return 0;
    const mean = sum / n;
    return sum2 / n - mean * mean;
  }

  function toGray(rgba, w, h) {
    const g = new Float32Array(w * h);
    for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
    return g;
  }

  // Keep the sharpest `keep` frames, shown in the order they appear in the video.
  function pickFrames(frames, keep) {
    return frames.slice().sort((a, b) => b.score - a.score).slice(0, keep).sort((a, b) => a.time - b.time);
  }

  const once = (el, ev) => new Promise((res, rej) => {
    const ok = () => { el.removeEventListener('error', bad); res(); };
    const bad = () => { el.removeEventListener(ev, ok); rej(new Error('This video could not be read here. Try a shorter MP4 or MOV.')); };
    el.addEventListener(ev, ok, { once: true }); el.addEventListener('error', bad, { once: true });
  });

  async function extractFrames(file, { samples = 16, keep = 8, maxSide = 1600 } = {}) {
    const url = URL.createObjectURL(file);
    try {
      const v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
      await once(v, 'loadedmetadata');
      let d = v.duration;
      if (d === Infinity) {  // videos recorded in the browser often report no length until read to the end
        v.currentTime = 1e9; await once(v, 'seeked'); d = v.duration; v.currentTime = 0; await once(v, 'seeked');
      }
      if (!Number.isFinite(d) || d <= 0) throw new Error('This video has no length the browser can read.');
      const scale = Math.min(1, maxSide / Math.max(v.videoWidth, v.videoHeight));
      const W = Math.round(v.videoWidth * scale), H = Math.round(v.videoHeight * scale);
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      const sw = Math.min(320, W), sh = Math.round(H * sw / W);
      const small = document.createElement('canvas'); small.width = sw; small.height = sh;
      const sctx = small.getContext('2d', { willReadFrequently: true });
      const out = [];
      for (let i = 0; i < samples; i++) {
        v.currentTime = Math.min(d - 0.05, d * (i + 0.5) / samples);
        await once(v, 'seeked');
        ctx.drawImage(v, 0, 0, W, H);
        sctx.drawImage(c, 0, 0, sw, sh);
        const score = sharpness(toGray(sctx.getImageData(0, 0, sw, sh).data, sw, sh), sw, sh);
        const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
        if (blob) out.push({ time: v.currentTime, score, blob });
      }
      return pickFrames(out, keep);
    } finally { URL.revokeObjectURL(url); }
  }

  // Record in the page with the rear camera. The video stays in memory: nothing is written
  // to the phone's camera roll or gallery.
  function recordingType() {
    const R = root.MediaRecorder;
    if (!R) return '';
    return ['video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(t => R.isTypeSupported && R.isTypeSupported(t)) || '';
  }
  async function startRecorder(previewEl) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !root.MediaRecorder) throw new Error('This browser cannot record here. Use "Choose a video" instead.');
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
    previewEl.srcObject = stream; previewEl.muted = true; previewEl.playsInline = true; await previewEl.play().catch(() => {});
    const type = recordingType();
    const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const chunks = [];
    rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.start(500);
    const stopTracks = () => { stream.getTracks().forEach(t => t.stop()); previewEl.srcObject = null; };
    return {
      stop: () => new Promise(res => {
        rec.onstop = () => {
          stopTracks();
          const base = (rec.mimeType || type || 'video/webm').split(';')[0];
          res(new File([new Blob(chunks, { type: base })], `part-video.${base === 'video/mp4' ? 'mp4' : 'webm'}`, { type: base }));
        };
        rec.stop();
      }),
      cancel: () => { try { rec.stop(); } catch (e) { /* already stopped */ } stopTracks(); },
    };
  }

  root.WhFrames = { sharpness, toGray, pickFrames, extractFrames, startRecorder, recordingType };
})(typeof window !== 'undefined' ? window : globalThis);
