// 공통: Supabase 클라이언트, 구간 재생기, 작은 도우미들
(function () {
  const cfg = window.LP_CONFIG;
  const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: 'lp-admin-auth' },
  });

  // 한 MP3의 [start, end] 구간만 원속도로 한 번 재생하고 멈춘다.
  class SegmentPlayer {
    constructor() {
      this.els = new Map();
      this.timer = null;
      this.cur = null;
      this._resolve = null;
      this.onstate = null; // (playing:boolean) => void
    }
    el(url) {
      if (!this.els.has(url)) {
        const a = new Audio();
        a.preload = 'auto';
        a.setAttribute('playsinline', '');
        a.src = url;
        this.els.set(url, a);
      }
      return this.els.get(url);
    }
    preload(url) { this.el(url); }
    _finish(ok) {
      clearInterval(this.timer);
      this.timer = null;
      if (this.cur) { this.cur.pause(); this.cur.muted = false; }
      const r = this._resolve;
      this._resolve = null;
      if (this.onstate) this.onstate(false);
      if (r) r(ok);
    }
    stop() { this._finish(false); }
    get playing() { return !!this._resolve; }
    // 사용자의 탭(클릭) 안에서 호출해야 모바일에서 소리가 난다.
    play(url, start, end) {
      this.stop();
      const a = this.el(url);
      this.cur = a;
      start = Number(start); end = Number(end);
      return new Promise((resolve, reject) => {
        this._resolve = resolve;
        if (this.onstate) this.onstate(true);
        const begin = () => {
          a.muted = false;
          try { a.currentTime = start; } catch (e) { /* 일부 브라우저는 seek 지연 */ }
          const p = a.play();
          if (p && p.catch) p.catch((err) => { this._resolve = null; this._finish(false); reject(err); });
          let seen = false;
          clearInterval(this.timer);
          this.timer = setInterval(() => {
            const t = a.currentTime;
            if (!seen) {
              if (!a.paused && t >= start - 0.3 && t < end) seen = true;
              else { if (!a.paused && t < start - 0.3) { try { a.currentTime = start; } catch (e) {} } return; }
            }
            if (t >= end || a.ended) this._finish(true);
          }, 20);
        };
        if (a.readyState >= 1) begin();
        else {
          // 아직 메타데이터가 없으면: 탭 제스처 안에서 음소거 재생으로 잠금 해제 → 로드되면 구간으로 이동
          a.muted = true;
          const p = a.play();
          if (p && p.catch) p.catch(() => {});
          a.addEventListener('loadedmetadata', () => { a.pause(); begin(); }, { once: true });
          a.addEventListener('error', () => { this._finish(false); reject(new Error('음원을 불러오지 못했어요')); }, { once: true });
        }
      });
    }
  }

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function fmtDate(d) {
    if (!d) return '';
    const [y, m, day] = String(d).split('-').map(Number);
    const w = ['일', '월', '화', '수', '목', '금', '토'][new Date(y, m - 1, day).getDay()];
    return `${y}년 ${m}월 ${day}일 (${w})`;
  }
  function fmtTime(sec) {
    sec = Math.max(0, Number(sec) || 0);
    const m = Math.floor(sec / 60);
    const s = (sec - m * 60).toFixed(2).padStart(5, '0');
    return `${m}:${s}`;
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch (e2) {}
      ta.remove(); return ok;
    }
  }
  function toast(msg) {
    let t = document.getElementById('toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
    t.textContent = msg; t.classList.add('show');
    clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2200);
  }
  function studentLink(slug) {
    return new URL('./?s=' + encodeURIComponent(slug), location.href).href;
  }

  function commonLink() { return new URL('./', location.href).href; }

  window.LP = { sb, SegmentPlayer, esc, fmtDate, fmtTime, copyText, toast, studentLink, commonLink };
})();
