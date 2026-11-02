/** Any recording or audio file the browser can play, as Whisper wants it: one channel, 16 kHz, float samples. */
export async function toSpeech(blob: Blob): Promise<{ pcm: Float32Array; seconds: number }> {
  const ctx = new AudioContext();
  try {
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * 16000)), 16000); // mixes down to mono
    const src = off.createBufferSource();
    src.buffer = decoded;
    src.connect(off.destination);
    src.start();
    return { pcm: (await off.startRendering()).getChannelData(0), seconds: decoded.duration };
  } finally {
    void ctx.close();
  }
}

/** Microphone recording with a live level (0..1) for the button's ring. */
export async function startRecording(onLevel: (level: number) => void): Promise<() => Promise<Blob>> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const rec = new MediaRecorder(stream);
  const parts: Blob[] = [];
  rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
  const ctx = new AudioContext();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 512;
  ctx.createMediaStreamSource(stream).connect(analyser);
  const buf = new Uint8Array(analyser.fftSize);
  let raf = 0;
  const tick = () => {
    analyser.getByteTimeDomainData(buf);
    let peak = 0;
    for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
    onLevel(Math.min(1, peak / 64));
    raf = requestAnimationFrame(tick);
  };
  tick();
  rec.start(1000);
  return () => new Promise<Blob>((done) => {
    rec.onstop = () => {
      cancelAnimationFrame(raf);
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
      done(new Blob(parts, { type: rec.mimeType || 'audio/webm' }));
    };
    rec.stop();
  });
}
