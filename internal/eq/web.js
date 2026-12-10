// gozStudio in-webview equalizer, effects and spectrum (Windows).
//
// WebView2 runs this in every document, child frames included. The deck audio
// plays inside the cross-origin YouTube frame, where the page cannot reach it,
// but this script runs inside that frame too, so it can route the <video>
// through Web Audio there. The graph mirrors the PipeWire filter-chain of
// engine.go / fx.go:
//
//   video -> preamp -> 10 peaking bands -> LP -> HP -> trans gate -+-> dry ----------------> out
//                                                                  +-> echo (4 taps, tone) -> out
//                                                                  +-> reverb (hall IR) ----> out
//                                                                  +-> flanger (swept comb) -> out
//   out -> speakers, and -> analyser -> spectrum bars
//
// Roles, by document:
//   app page (top)    relays Params from Go ("dsp:params") down to every frame and turns
//                     the frames' bars into "gozdsp:spectrum" DOM events for the UI.
//   player frames     YouTube embeds and the deck page (its TikTok <video id="media">).
(function () {
  'use strict';
  if (window.__gozdsp) return;
  var status = (window.__gozdsp = { role: 'none', hooked: 0, ctx: '', params: false, error: '' });
  var TAG = '__gozdsp';
  var NUM_BARS = 96;

  if (window === window.top) {
    status.role = 'app';
    runApp();
    return;
  }
  var host = location.hostname;
  var path = location.pathname;
  var youtube = /(^|\.)youtube(-nocookie)?\.com$/.test(host) && path.indexOf('/embed/') === 0;
  var deck = host === '127.0.0.1' && path.indexOf('/deck/') === 0;
  if (!youtube && !deck) return;
  status.role = youtube ? 'youtube' : 'deck';
  runPlayer();

  // ---------------------------------------------------------------- app page

  function runApp() {
    var params = null;
    var sources = {};
    var flushTimer = null;
    var showing = false;

    function eachFrame(win, fn) {
      var n = 0;
      try { n = win.length; } catch (err) { return; }
      for (var i = 0; i < n; i++) {
        var child;
        try { child = win[i]; } catch (err) { continue; }
        if (!child) continue;
        fn(child);
        eachFrame(child, fn);
      }
    }

    function send(target) {
      try { target.postMessage({ __gozdsp: 'params', params: params }, '*'); } catch (err) { /* frame gone */ }
    }

    function setParams(p) {
      if (!p || typeof p !== 'object') return;
      params = p;
      status.params = true;
      eachFrame(window, send);
    }

    var tries = 0;
    function connect() {
      var app = window.go && window.go.main && window.go.main.App;
      var rt = window.runtime;
      if (!app || typeof app.DSPParams !== 'function' || !rt || typeof rt.EventsOn !== 'function') {
        if (++tries < 300) setTimeout(connect, 200);
        return;
      }
      rt.EventsOn('dsp:params', setParams);
      app.DSPParams().then(setParams, function (err) { status.error = String(err); });
    }
    connect();

    function flush() {
      flushTimer = null;
      var now = performance.now();
      var out = null;
      for (var id in sources) {
        var s = sources[id];
        if (now - s.at > 250) { delete sources[id]; continue; }
        if (!out) { out = s.bars.slice(); continue; }
        for (var i = 0; i < NUM_BARS; i++) if (s.bars[i] > out[i]) out[i] = s.bars[i];
      }
      if (out) {
        showing = true;
        window.dispatchEvent(new CustomEvent('gozdsp:spectrum', { detail: out }));
        flushTimer = setTimeout(flush, 33);
      } else if (showing) {
        // Every deck went quiet: drop the bars instead of freezing the last frame.
        showing = false;
        window.dispatchEvent(new CustomEvent('gozdsp:spectrum', { detail: new Array(NUM_BARS).fill(0) }));
      }
    }

    window.addEventListener('message', function (event) {
      var data = event.data;
      if (!data || typeof data !== 'object' || !data[TAG]) return;
      if (data[TAG] === 'hello') {
        if (params && event.source) send(event.source);
      } else if (data[TAG] === 'bars' && typeof data.id === 'string' && Array.isArray(data.bars) && data.bars.length === NUM_BARS) {
        var bars = new Array(NUM_BARS);
        for (var i = 0; i < NUM_BARS; i++) {
          var v = +data.bars[i];
          bars[i] = v > 0 ? (v < 1 ? v : 1) : 0;
        }
        sources[data.id] = { at: performance.now(), bars: bars };
        if (!flushTimer) flushTimer = setTimeout(flush, 0);
      }
    });
  }

  // ----------------------------------------------------------- player frames

  function runPlayer() {
    var FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
    var ctx = null;
    var g = null; // graph nodes
    var params = null;
    var videos = [];
    var id = Math.random().toString(36).slice(2) + Date.now().toString(36);

    function db(v) { return Math.pow(10, v / 20); }
    // Web Audio takes low/high-pass Q in dB; PipeWire's biquads take it as a plain ratio.
    function qdb(q) { return 20 * Math.log10(q); }
    function to(param, value) {
      if (!isFinite(value)) return;
      param.setTargetAtTime(value, ctx.currentTime, 0.015);
    }

    function curve(n, fn) {
      var c = new Float32Array(n);
      for (var i = 0; i < n; i++) c[i] = fn(-1 + (2 * i) / (n - 1));
      return c;
    }

    // Same hall as writeReverbIR: 25 ms pre-delay, noise darkening as it decays by 60 dB over 2.4 s, unit energy.
    function hallIR() {
      var rate = ctx.sampleRate, seconds = 2.4, n = Math.floor(rate * seconds);
      var buffer = ctx.createBuffer(1, n, rate);
      var d = buffer.getChannelData(0);
      var seed = 7;
      function rnd() { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; }
      var low = 0, energy = 0;
      for (var i = Math.floor(0.025 * rate); i < n; i++) {
        var t = i / rate;
        var a = 0.15 + 0.75 * Math.exp(-t * 2.5);
        low += a * (rnd() * 2 - 1 - low);
        var v = low * Math.pow(10, (-3 * t) / seconds);
        d[i] = v;
        energy += v * v;
      }
      var scale = 1 / Math.sqrt(energy || 1);
      for (var j = 0; j < n; j++) d[j] *= scale;
      return buffer;
    }

    function build() {
      ctx = new AudioContext({ latencyHint: 'interactive' });
      var n = {};
      n.input = ctx.createGain();
      n.preamp = ctx.createGain();
      n.input.connect(n.preamp);
      var prev = n.preamp;
      n.bands = FREQS.map(function (f) {
        var b = ctx.createBiquadFilter();
        b.type = 'peaking';
        b.frequency.value = f;
        b.Q.value = 1.41;
        b.gain.value = 0;
        prev.connect(b);
        prev = b;
        return b;
      });

      n.lp = ctx.createBiquadFilter();
      n.lp.type = 'lowpass';
      n.lp.frequency.value = 20000;
      n.lp.Q.value = qdb(0.707);
      n.hp = ctx.createBiquadFilter();
      n.hp.type = 'highpass';
      n.hp.frequency.value = 10;
      n.hp.Q.value = qdb(0.707);
      prev.connect(n.lp);
      n.lp.connect(n.hp);

      // Trans: gain = 1 - depth + depth * clamp(3 * sin + 0.5).
      n.trans = ctx.createGain();
      n.trans.gain.value = 1;
      n.transLfo = ctx.createOscillator();
      n.transLfo.frequency.value = 4;
      var shape = ctx.createWaveShaper();
      shape.curve = curve(2049, function (x) { return Math.min(1, Math.max(0, 3 * x + 0.5)); });
      n.transDepth = ctx.createGain();
      n.transDepth.gain.value = 0;
      n.transLfo.connect(shape);
      shape.connect(n.transDepth);
      n.transDepth.connect(n.trans.gain);
      n.transLfo.start();
      n.hp.connect(n.trans);
      var main = n.trans;

      n.out = ctx.createGain();
      main.connect(n.out); // dry

      // Echo: tap k is delayed k * time and scaled by feedback^(k-1), then darkened.
      n.echoTone = ctx.createBiquadFilter();
      n.echoTone.type = 'lowpass';
      n.echoTone.frequency.value = 3500;
      n.echoTone.Q.value = qdb(0.707);
      n.echoWet = ctx.createGain();
      n.echoWet.gain.value = 0;
      n.echoDelays = [];
      n.echoTaps = [];
      prev = main;
      for (var k = 0; k < 4; k++) {
        var d = ctx.createDelay(1);
        d.delayTime.value = 0.375;
        var tap = ctx.createGain();
        prev.connect(d);
        d.connect(tap);
        tap.connect(n.echoTone);
        n.echoDelays.push(d);
        n.echoTaps.push(tap);
        prev = d;
      }
      n.echoTone.connect(n.echoWet);
      n.echoWet.connect(n.out);

      // Reverb: only fed while it is on, so an idle convolver costs nothing.
      n.reverb = ctx.createConvolver();
      n.reverb.normalize = false;
      n.reverb.buffer = hallIR();
      n.reverbWet = ctx.createGain();
      n.reverbWet.gain.value = 0;
      n.reverbFed = false;
      n.main = main;
      n.reverb.connect(n.reverbWet);
      n.reverbWet.connect(n.out);

      // Flanger: one delay swept geometrically from 0.25 ms to 4 ms, like the comb taps in fx.go.
      n.flanger = ctx.createDelay(0.01);
      n.flanger.delayTime.value = 0;
      n.flangerLfo = ctx.createOscillator();
      n.flangerLfo.frequency.value = 0.25;
      var sweep = ctx.createWaveShaper();
      sweep.curve = curve(2049, function (x) { return 0.00025 * Math.pow(16, (x + 1) / 2); });
      n.flangerLfo.connect(sweep);
      sweep.connect(n.flanger.delayTime);
      n.flangerLfo.start();
      n.flangerWet = ctx.createGain();
      n.flangerWet.gain.value = 0;
      main.connect(n.flanger);
      n.flanger.connect(n.flangerWet);
      n.flangerWet.connect(n.out);

      n.analyser = ctx.createAnalyser();
      n.analyser.fftSize = 4096;
      n.out.connect(ctx.destination);
      n.out.connect(n.analyser);
      g = n;
      if (params) apply(params);
    }

    function unit(fx, name) {
      var u = fx && fx[name];
      return u && u.params ? u : { on: false, params: {} };
    }

    function apply(p) {
      params = p;
      status.params = true;
      if (!g) return;
      to(g.preamp.gain, db(+p.preamp || 0));
      for (var i = 0; i < g.bands.length; i++) to(g.bands[i].gain, +(p.gains && p.gains[i]) || 0);

      var fx = p.fx || {};
      var lp = 20000, hp = 10, lpQ = 0.707, hpQ = 0.707;
      var f = unit(fx, 'filter');
      if (f.on) {
        var s = +f.params.sweep || 0, q = +f.params.resonance || 0.707;
        if (s < -0.02) { lp = 20000 * Math.pow(100 / 20000, -s); lpQ = q; }
        else if (s > 0.02) { hp = 20 * Math.pow(8000 / 20, s); hpQ = q; }
      }
      to(g.lp.frequency, lp);
      to(g.lp.Q, qdb(lpQ));
      to(g.hp.frequency, hp);
      to(g.hp.Q, qdb(hpQ));

      var t = unit(fx, 'trans');
      var depth = t.on ? (+t.params.depth || 0) / 100 : 0;
      to(g.transLfo.frequency, +t.params.rate || 4);
      to(g.transDepth.gain, depth);
      to(g.trans.gain, 1 - depth);

      var e = unit(fx, 'echo');
      var time = (+e.params.time || 375) / 1000;
      var feedback = (+e.params.feedback || 0) / 100;
      for (var k = 0; k < g.echoDelays.length; k++) {
        to(g.echoDelays[k].delayTime, time);
        to(g.echoTaps[k].gain, Math.pow(feedback, k));
      }
      to(g.echoWet.gain, e.on ? (+e.params.mix || 0) / 100 : 0);

      var r = unit(fx, 'reverb');
      var reverbWet = r.on ? (+r.params.mix || 0) / 100 : 0;
      to(g.reverbWet.gain, reverbWet);
      if (reverbWet > 0 && !g.reverbFed) {
        g.main.connect(g.reverb);
        g.reverbFed = true;
      } else if (reverbWet === 0 && g.reverbFed) {
        // Let the tail ring out before the convolver stops being fed.
        setTimeout(function () {
          if (g.reverbFed && params && !unit(params.fx, 'reverb').on) {
            try { g.main.disconnect(g.reverb); } catch (err) { /* already apart */ }
            g.reverbFed = false;
          }
        }, 3000);
      }

      var fl = unit(fx, 'flanger');
      to(g.flangerLfo.frequency, +fl.params.speed || 0.25);
      to(g.flangerWet.gain, fl.on ? (+fl.params.depth || 0) / 100 : 0);
    }

    // A video is only routed through the graph once the context runs: a source node
    // on a suspended context would silence the deck, so then the video stays untouched.
    function hook(video) {
      if (videos.indexOf(video) >= 0) return;
      try {
        if (!ctx) build();
      } catch (err) {
        status.error = 'build: ' + err;
        return;
      }
      if (ctx.state !== 'running') {
        ctx.resume().catch(function () {});
        return;
      }
      try {
        ctx.createMediaElementSource(video).connect(g.input);
        videos.push(video);
        status.hooked = videos.length;
      } catch (err) {
        status.error = 'hook: ' + err;
        videos.push(video); // never retry an element the browser refused
      }
    }

    function scan() {
      if (deck) {
        var media = document.getElementById('media');
        if (media) hook(media);
      } else {
        var list = document.getElementsByTagName('video');
        for (var i = 0; i < list.length; i++) hook(list[i]);
      }
      if (ctx) status.ctx = ctx.state;
    }
    setInterval(scan, 500);

    window.addEventListener('message', function (event) {
      if (event.source !== window.top) return;
      var data = event.data;
      if (data && typeof data === 'object' && data[TAG] === 'params' && data.params && typeof data.params === 'object') {
        apply(data.params);
      }
    });
    try { window.top.postMessage({ __gozdsp: 'hello' }, '*'); } catch (err) { /* no app page */ }

    // ---- spectrum: the same analysis as spectrum.go, so the visualizer looks the same.
    var N = 4096, MIN_F = 20, MAX_F = 20000, FLOOR_DB = -80, TOP_DB = -10;
    var re = new Float64Array(N), im = new Float64Array(N), hann = new Float64Array(N);
    var rev = new Uint32Array(N), cosT = new Float64Array(N / 2), sinT = new Float64Array(N / 2);
    var samples = new Float32Array(N);
    (function () {
      for (var i = 0; i < N; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
      for (var k = 0; k < N / 2; k++) { cosT[k] = Math.cos((2 * Math.PI * k) / N); sinT[k] = -Math.sin((2 * Math.PI * k) / N); }
      for (var a = 0, b = 0; a < N; a++) {
        rev[a] = b;
        var bit = N >> 1;
        while (b & bit) { b ^= bit; bit >>= 1; }
        b ^= bit;
      }
    })();

    function fft() {
      for (var i = 0; i < N; i++) {
        var j = rev[i];
        if (i < j) {
          var t = re[i]; re[i] = re[j]; re[j] = t;
          t = im[i]; im[i] = im[j]; im[j] = t;
        }
      }
      for (var size = 2; size <= N; size <<= 1) {
        var half = size >> 1, step = N / size;
        for (var start = 0; start < N; start += size) {
          for (var k = 0; k < half; k++) {
            var wr = cosT[k * step], wi = sinT[k * step];
            var a = start + k, b = a + half;
            var tr = re[b] * wr - im[b] * wi;
            var ti = re[b] * wi + im[b] * wr;
            re[b] = re[a] - tr; im[b] = im[a] - ti;
            re[a] += tr; im[a] += ti;
          }
        }
      }
    }

    function mag(k) {
      if (k < 0 || k >= N / 2) return 0;
      return (Math.sqrt(re[k] * re[k] + im[k] * im[k]) * 4) / N;
    }

    function bars() {
      g.analyser.getFloatTimeDomainData(samples);
      for (var i = 0; i < N; i++) { re[i] = samples[i] * hann[i]; im[i] = 0; }
      fft();
      var binHz = ctx.sampleRate / N;
      var out = new Array(NUM_BARS);
      for (var b = 0; b < NUM_BARS; b++) {
        var lo = (MIN_F * Math.pow(MAX_F / MIN_F, b / NUM_BARS)) / binHz;
        var hi = (MIN_F * Math.pow(MAX_F / MIN_F, (b + 1) / NUM_BARS)) / binHz;
        var first = Math.ceil(lo), last = Math.ceil(hi) - 1, m = 0;
        if (first > last) {
          var c = (lo + hi) / 2, k = Math.floor(c);
          m = mag(k) * (1 - (c - k)) + mag(k + 1) * (c - k);
        } else {
          for (var q = first; q <= last; q++) m = Math.max(m, mag(q));
        }
        var level = (20 * Math.log10(m + 1e-12) - FLOOR_DB) / (TOP_DB - FLOOR_DB);
        out[b] = Math.round(Math.min(1, Math.max(0, level)) * 1000) / 1000;
      }
      return out;
    }

    setInterval(function () {
      if (!g || ctx.state !== 'running') return;
      var playing = false;
      for (var i = 0; i < videos.length; i++) if (!videos[i].paused) playing = true;
      if (!playing || document.hidden) return;
      try { window.top.postMessage({ __gozdsp: 'bars', id: id, bars: bars() }, '*'); } catch (err) { /* no app page */ }
    }, 33);
  }
})();
