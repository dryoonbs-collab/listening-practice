// 학생 화면: 로그인 없이 공개 세트를 열고, 기록은 이 기기의 이 브라우저(localStorage)에만 저장한다.
(function () {
  const { sb, SegmentPlayer, esc, fmtDate, toast } = window.LP;
  const app = document.getElementById('app');
  const params = new URLSearchParams(location.search);
  const slug = (params.get('s') || '').trim();
  const preview = params.get('preview') === '1';
  const KEY = (s) => 'lp:v1:' + s;
  const player = new SegmentPlayer();

  let set = null;          // 서버에서 받은 공개 세트
  let urls = {};           // audio_path -> 재생 URL
  let rec = null;          // 이 기기의 기록
  let idx = 0;             // 현재 문장 (0부터)
  let phase = 'listen';    // listen | meaning-ask | meaning-shown | shadow | check
  let showEn = false, showKo = false;
  let memoryStore = {};    // 미리보기 모드에서는 저장하지 않음

  function loadRec(s) {
    if (preview) return memoryStore[s] || null;
    try { return JSON.parse(localStorage.getItem(KEY(s)) || 'null'); } catch (e) { return null; }
  }
  function saveRec() {
    if (preview) { memoryStore[slug] = rec; return; }
    try { localStorage.setItem(KEY(slug), JSON.stringify(rec)); } catch (e) { toast('이 브라우저에는 기록을 저장할 수 없어요'); }
  }
  function allRecs() {
    const out = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('lp:v1:')) {
        try { const r = JSON.parse(localStorage.getItem(k)); if (r) out.push({ slug: k.slice(6), ...r }); } catch (e) {}
      }
    }
    return out.sort((a, b) => String(b.set_date).localeCompare(String(a.set_date)));
  }

  // ---------- 화면: 링크 없이 열었을 때 (내 기록 목록) ----------
  function renderHome() {
    const recs = allRecs();
    app.innerHTML = `
      <div class="topbar"><span class="brand">고등 듣기평가 연습</span></div>
      <div class="card">
        <h1>내 연습 기록</h1>
        <p class="sub">선생님이 보내 준 링크를 누르면 그날의 5문장이 열려요.</p>
      </div>
      <div class="card">
        ${recs.length ? recs.map((r) => `
          <a class="list-item" style="text-decoration:none;color:inherit" href="?s=${encodeURIComponent(r.slug)}">
            <div><b>${esc(fmtDate(r.set_date))}</b><div class="small muted">${esc(r.title || '')}</div></div>
            <div class="row">
              <span class="badge ${r.done.length >= r.total ? 'good' : 'blue'}">${r.done.length}/${r.total} 문장</span>
              ${r.meaningChecked ? '<span class="badge warn">뜻 확인 ✓</span>' : ''}
            </div>
          </a>`).join('') : '<p class="muted" style="margin:0">아직 이 브라우저에 저장된 기록이 없어요.</p>'}
      </div>
      <p class="small muted" style="text-align:center">기록은 이 폰의 이 브라우저에만 저장돼요.</p>`;
  }

  function renderMessage(title, body) {
    app.innerHTML = `
      <div class="topbar"><span class="brand">고등 듣기평가 연습</span></div>
      <div class="card"><h2>${esc(title)}</h2><p class="sub">${esc(body)}</p></div>
      <p style="text-align:center"><a href="./" class="small muted">내 기록 보기</a></p>`;
  }

  // ---------- 화면: 연습 ----------
  function cur() { return set.sentences[idx]; }

  function dotsHtml() {
    return `<div class="dots">${set.sentences.map((s, i) => {
      const done = rec.done.includes(s.position);
      return `<button class="dot ${done ? 'done' : ''} ${i === idx ? 'cur' : ''}" data-go="${i}" aria-label="${i + 1}번 문장">${done ? '✓' : i + 1}</button>`;
    }).join('')}</div>`;
  }

  function renderPractice() {
    const s = cur();
    const total = set.sentences.length;
    const isLast = idx === total - 1;
    const playing = player.playing;
    let body = '';

    if (phase === 'listen') {
      body = `
        <div class="step-label">${idx + 1} / ${total} · 듣기</div>
        <p class="prompt">한 문장을 통째로 들어요</p>
        <p class="hint">원래 속도로 <b>한 번</b> 재생하고 멈춰요. 끝까지 잘 들어 보세요.</p>
        <button class="listen-btn ${playing ? 'playing' : ''}" id="listen" ${playing ? 'disabled' : ''}>
          <span class="ico">${playing ? '🔊' : '▶'}</span>${playing ? '듣는 중…' : '듣기'}
        </button>`;
    } else if (phase === 'meaning-ask') {
      body = `
        <div class="step-label">${idx + 1} / ${total} · 뜻 잡기</div>
        <div class="meaning-box">
          <p class="prompt">무슨 뜻이었어?</p>
          <p class="hint" style="margin-bottom:0">방금 들은 문장의 뜻을 <b>한국어로 한 줄</b> 소리 내어 말해 보세요. 다 말했으면 핵심 뜻을 열어 스스로 확인해요.</p>
        </div>
        <div class="stack">
          <button class="btn big primary" id="revealMeaning">말해 봤어요 · 핵심 뜻 보기</button>
          <button class="btn" id="replay" ${playing ? 'disabled' : ''}>${playing ? '🔊 듣는 중…' : '🔁 한 번 더 듣기'}</button>
        </div>`;
    } else if (phase === 'meaning-shown') {
      body = `
        <div class="step-label">${idx + 1} / ${total} · 뜻 잡기</div>
        <p class="prompt">내가 말한 뜻과 비교해 보세요</p>
        <div class="reveal ko"><span class="tag">핵심 뜻</span>${esc(s.meaning_ko || '(뜻이 등록되지 않았어요)')}</div>
        <p class="hint">비슷했나요? 이제 영어 문장을 따라 말해 볼 차례예요.</p>
        <button class="btn big primary" id="toShadow">따라 말하기로 →</button>`;
    } else if (phase === 'shadow') {
      body = `
        <div class="step-label">${idx + 1} / ${total} · 따라 말하기</div>
        <p class="prompt">들은 문장 전체를 따라 말해 보세요</p>
        <p class="hint">끊지 말고 처음부터 끝까지 소리 내어. 기억이 안 나면 다시 들어도 괜찮아요.</p>
        <div class="stack">
          <button class="btn big good" id="said">따라 말했어요 ✓</button>
          <button class="btn" id="replay" ${playing ? 'disabled' : ''}>${playing ? '🔊 듣는 중…' : '🔁 다시 듣기'}</button>
        </div>`;
    } else if (phase === 'check') {
      body = `
        <div class="step-label">${idx + 1} / ${total} · 확인</div>
        <p class="prompt">대본으로 확인해 보세요</p>
        <p class="hint">들리지 않았던 부분이 있으면 다시 듣고 한 번 더 따라 말해 보세요.</p>
        ${showEn ? `<div class="reveal en"><span class="tag">영어 대본</span>${esc(s.script_en)}</div>` : ''}
        ${showKo ? `<div class="reveal ko"><span class="tag">핵심 뜻</span>${esc(s.meaning_ko || '(뜻이 등록되지 않았어요)')}</div>` : ''}
        <div class="grid2" style="margin-bottom:10px">
          <button class="btn" id="toggleEn">${showEn ? '대본 숨기기' : '📄 대본 보기'}</button>
          <button class="btn" id="toggleKo" ${s.meaning_ko ? '' : 'disabled'}>${showKo ? '뜻 숨기기' : '💡 뜻 보기'}</button>
        </div>
        <div class="stack">
          <button class="btn" id="replay" ${playing ? 'disabled' : ''}>${playing ? '🔊 듣는 중…' : '🔁 다시 듣기'}</button>
          <button class="btn big primary" id="next">${isLast ? '완료하기' : '다음 문장 →'}</button>
        </div>`;
    }

    app.innerHTML = `
      <div class="topbar">
        <span class="brand">고등 듣기평가 연습</span>
        <span class="small muted">${esc(fmtDate(set.set_date))}</span>
      </div>
      ${preview ? `<div class="banner">미리보기 모드 · ${set.is_published ? '공개 중인 세트' : '아직 비공개 세트'} · 기록은 저장되지 않아요</div>` : ''}
      ${dotsHtml()}
      <div class="card">${body}</div>`;
    bindPractice();
  }

  async function playCurrent() {
    const s = cur();
    try {
      const p = player.play(urls[s.audio_path], s.start_sec, s.end_sec);
      renderPractice();
      return await p;
    } catch (e) {
      toast('소리를 재생하지 못했어요. 새로고침 후 다시 눌러 주세요.');
      renderPractice();
      return false;
    }
  }

  function goTo(i) {
    player.stop();
    idx = Math.max(0, Math.min(set.sentences.length - 1, i));
    phase = 'listen'; showEn = false; showKo = false;
    rec.current = idx; saveRec();
    renderPractice();
    window.scrollTo(0, 0);
  }

  function bindPractice() {
    app.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => goTo(Number(b.dataset.go))));
    const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
    on('listen', async () => {
      const ok = await playCurrent();
      if (ok === false && !player.playing) { renderPractice(); return; }
      phase = cur().is_meaning_check ? 'meaning-ask' : 'shadow';
      renderPractice();
    });
    on('replay', async () => { await playCurrent(); renderPractice(); });
    on('revealMeaning', () => {
      player.stop();
      phase = 'meaning-shown';
      rec.meaningChecked = true; saveRec();
      renderPractice();
    });
    on('toShadow', () => { phase = 'shadow'; renderPractice(); });
    on('said', () => {
      player.stop();
      const pos = cur().position;
      if (!rec.done.includes(pos)) rec.done.push(pos);
      saveRec();
      phase = 'check'; showEn = false; showKo = false;
      renderPractice();
    });
    on('toggleEn', () => { showEn = !showEn; renderPractice(); });
    on('toggleKo', () => { showKo = !showKo; renderPractice(); });
    on('next', () => {
      if (idx < set.sentences.length - 1) { goTo(idx + 1); return; }
      player.stop();
      rec.completedAt = rec.completedAt || new Date().toISOString();
      rec.current = 0; saveRec();
      renderDone();
    });
  }

  // ---------- 화면: 완료 ----------
  function renderDone() {
    const total = set.sentences.length;
    const n = rec.done.length;
    const hasCheck = set.sentences.some((s) => s.is_meaning_check);
    const when = rec.completedAt ? new Date(rec.completedAt) : null;
    const whenTxt = when ? `${when.getMonth() + 1}/${when.getDate()} ${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}` : '-';
    app.innerHTML = `
      <div class="topbar"><span class="brand">고등 듣기평가 연습</span></div>
      ${preview ? '<div class="banner">미리보기 모드 · 기록은 저장되지 않아요</div>' : ''}
      <div class="card done-card">
        <div class="done-big">${n >= total ? '🎉' : '📝'}</div>
        <h1>${n >= total ? '오늘 연습 완료!' : '연습 기록'}</h1>
        <p class="sub">수업 때 이 화면을 선생님께 보여 주세요.</p>
        <div class="stat-grid">
          <div class="stat"><span>세트 날짜</span><b>${esc(fmtDate(set.set_date))}</b></div>
          <div class="stat"><span>완료한 문장</span><b class="${n >= total ? 'ok' : ''}">${n} / ${total}</b></div>
          <div class="stat"><span>뜻 확인</span><b class="${rec.meaningChecked ? 'ok' : 'no'}">${hasCheck ? (rec.meaningChecked ? '했어요 ✓' : '아직 안 했어요') : '-'}</b></div>
          <div class="stat"><span>완료 시각</span><b>${esc(whenTxt)}</b></div>
        </div>
        <button class="btn big" id="again">처음부터 다시 연습하기</button>
      </div>
      <p class="small muted" style="text-align:center">기록은 이 폰의 이 브라우저에만 저장돼요.<br>다음에도 같은 방법(카톡 링크)으로 열어 주세요.</p>`;
    document.getElementById('again').addEventListener('click', () => { goTo(0); });
  }

  // ---------- 시작 ----------
  async function start() {
    if (!slug) { renderHome(); return; }
    let data, error;
    try { ({ data, error } = await sb.rpc('get_public_set', { p_slug: slug })); }
    catch (e) { error = e; }
    if (error) { renderMessage('연결이 원활하지 않아요', '인터넷 연결을 확인하고 새로고침해 주세요.'); return; }
    if (!data || !data.sentences || !data.sentences.length) {
      renderMessage('열 수 없는 링크예요', '아직 공개되지 않았거나 없는 세트예요. 선생님께 링크를 다시 받아 주세요.');
      return;
    }
    set = data;
    document.title = `${fmtDate(set.set_date)} · 고등 듣기평가 연습`;

    // 음원 재생 URL 준비 (비공개 저장소의 서명 URL)
    const paths = [...new Set(set.sentences.map((s) => s.audio_path))];
    for (const p of paths) {
      const { data: u, error: e } = await sb.storage.from('audio').createSignedUrl(p, 60 * 60 * 6);
      if (e || !u) { renderMessage('음원을 불러오지 못했어요', '잠시 후 새로고침해 주세요.'); return; }
      urls[p] = u.signedUrl;
      player.preload(u.signedUrl);
    }

    rec = loadRec(slug) || { done: [], meaningChecked: false, current: 0, completedAt: null };
    rec.set_date = set.set_date; rec.title = set.title; rec.total = set.sentences.length;
    rec.done = rec.done.filter((p) => set.sentences.some((s) => s.position === p));
    saveRec();
    player.onstate = () => { /* 상태 변화는 각 동작에서 다시 그린다 */ };

    if (rec.completedAt && !preview) { renderDone(); return; }
    idx = Math.min(rec.current || 0, set.sentences.length - 1);
    renderPractice();
  }
  start();
})();
