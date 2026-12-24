// 관리자 화면: 로그인은 Supabase Auth(서버)에서 검사하고, 데이터 권한은 DB 정책(admins 표)으로 막는다.
(function () {
  const { sb, SegmentPlayer, esc, fmtDate, fmtTime, copyText, toast, studentLink, commonLink } = window.LP;
  const $ = (id) => document.getElementById(id);
  const ID_DOMAIN = '@listening.test';
  const segPlayer = new SegmentPlayer();

  let audios = [];         // 음원 보관함
  let sets = [];           // 세트 목록
  let ed = null;           // 편집 중인 세트
  let active = 0;          // 편집 중인 문장 번호
  const urlCache = {};     // audio_id -> {url, exp}
  const waveCache = {};    // audio_id -> {samples, rate, duration}

  // ---------------- 인증 ----------------
  async function boot() {
    const { data } = await sb.auth.getSession();
    if (data.session && await checkAdmin(data.session.user)) showMain(data.session.user);
    else showLogin();
  }
  async function checkAdmin(user) {
    const { data, error } = await sb.from('admins').select('user_id').eq('user_id', user.id).maybeSingle();
    return !error && !!data;
  }
  function showLogin() { $('loginView').classList.remove('hidden'); $('mainView').classList.add('hidden'); }
  async function showMain(user) {
    $('loginView').classList.add('hidden'); $('mainView').classList.remove('hidden');
    $('whoami').textContent = user.email;
    showTab('sets');
    await Promise.all([loadAudios(), loadSets()]);
    showTab(curTab);
  }
  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('loginErr').textContent = ''; $('loginBtn').disabled = true;
    let id = $('loginId').value.trim().toLowerCase();
    if (!id.includes('@')) id += ID_DOMAIN;
    const { data, error } = await sb.auth.signInWithPassword({ email: id, password: $('loginPw').value });
    $('loginBtn').disabled = false;
    if (error) { $('loginErr').textContent = '아이디 또는 비밀번호가 맞지 않아요.'; return; }
    if (!(await checkAdmin(data.user))) { await sb.auth.signOut(); $('loginErr').textContent = '관리자 권한이 없는 계정이에요.'; return; }
    $('loginPw').value = '';
    showMain(data.user);
  });
  $('logoutBtn').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });
  $('pwBtn').addEventListener('click', () => $('pwCard').classList.toggle('hidden'));
  $('pwCancel').addEventListener('click', () => $('pwCard').classList.add('hidden'));
  $('pwSave').addEventListener('click', async () => {
    const a = $('pw1').value, b = $('pw2').value;
    if (a.length < 8) { $('pwErr').textContent = '8자 이상으로 입력해 주세요.'; return; }
    if (a !== b) { $('pwErr').textContent = '두 비밀번호가 달라요.'; return; }
    const { error } = await sb.auth.updateUser({ password: a });
    if (error) { $('pwErr').textContent = '변경하지 못했어요: ' + error.message; return; }
    $('pw1').value = $('pw2').value = ''; $('pwErr').textContent = '';
    $('pwCard').classList.add('hidden'); toast('비밀번호를 바꿨어요');
  });

  // ---------------- 탭 ----------------
  $('tabs').addEventListener('click', (e) => { const t = e.target.closest('[data-tab]'); if (t) showTab(t.dataset.tab); });
  let curTab = 'sets';
  function showTab(name) {
    curTab = name;
    segPlayer.stop(); stopPanel();
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === name));
    $('tabs').classList.toggle('hidden', name === 'editor');
    $('setsPanel').classList.toggle('hidden', name !== 'sets');
    $('audioPanel').classList.toggle('hidden', name !== 'audio');
    $('editorPanel').classList.toggle('hidden', name !== 'editor');
    if (name === 'sets') renderSets();
    if (name === 'audio') renderAudios();
  }

  // ---------------- 데이터 ----------------
  async function loadAudios() {
    const { data, error } = await sb.from('audio_files').select('*').order('created_at', { ascending: false });
    if (error) { toast('음원 목록을 불러오지 못했어요'); return; }
    audios = data;
  }
  async function loadSets() {
    const { data, error } = await sb.from('practice_sets').select('*, sentences(count)').order('set_date', { ascending: false });
    if (error) { toast('세트 목록을 불러오지 못했어요'); return; }
    sets = data;
  }
  async function signedUrl(audioId) {
    const c = urlCache[audioId];
    if (c && c.exp > Date.now() + 60000) return c.url;
    const a = audios.find((x) => x.id === audioId);
    if (!a) return null;
    const { data, error } = await sb.storage.from('audio').createSignedUrl(a.storage_path, 3600 * 3);
    if (error) return null;
    urlCache[audioId] = { url: data.signedUrl, exp: Date.now() + 3600 * 3 * 1000 };
    return data.signedUrl;
  }
  function audioTitle(id) { const a = audios.find((x) => x.id === id); return a ? a.title : '(없음)'; }

  // ---------------- 세트 목록 ----------------
  function renderSets() {
    const p = $('setsPanel');
    p.innerHTML = `
      <div class="card">
        <div class="row" style="justify-content:space-between">
          <div><h2 style="margin:0">세트</h2><p class="sub">공개한 세트만 학생에게 열려요. 세트 날짜가 빠른 것부터 차례로 열려요.</p></div>
          <button class="btn primary" id="newSet">＋ 새 세트 만들기</button>
        </div>
        <div class="link-box" style="margin-top:12px">
          <span class="grow"><b>학생 공통 주소</b> · 이 주소 하나로 아직 안 끝낸 세트가 차례로 열려요<br><span id="commonUrl">${esc(commonLink())}</span></span>
          <button class="btn sm primary" id="copyCommon">복사</button>
        </div>
      </div>
      <div class="card">
        ${sets.length ? sets.map((s) => `
          <div class="list-item">
            <div>
              <b>${esc(fmtDate(s.set_date))}</b> ${s.is_published ? '<span class="badge good">공개</span>' : '<span class="badge">비공개</span>'}
              <div class="small muted">${esc(s.title || '제목 없음')} · ${s.sentences?.[0]?.count ?? 0}문장</div>
            </div>
            <div class="row">
              ${s.is_published
                ? `<button class="btn sm" data-pubset="${s.id}" data-to="0">비공개로</button>`
                : `<button class="btn sm good" data-pubset="${s.id}" data-to="1">공개하기</button>`}
              <button class="btn sm" data-edit="${s.id}">편집</button>
              <button class="btn sm" data-preview="${esc(s.slug)}">미리보기</button>
              <button class="btn sm" data-copy="${esc(s.slug)}" data-pub="${s.is_published ? 1 : 0}">링크 복사</button>
            </div>
          </div>`).join('') : '<p class="muted" style="margin:0">아직 세트가 없어요. 먼저 음원 보관함에 MP3를 올린 뒤 세트를 만들어 주세요.</p>'}
      </div>`;
    $('newSet').addEventListener('click', () => openEditor(null));
    $('copyCommon').addEventListener('click', async () => toast((await copyText(commonLink())) ? '학생 공통 주소를 복사했어요' : '복사하지 못했어요'));
    p.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => openEditor(b.dataset.edit)));
    p.querySelectorAll('[data-preview]').forEach((b) => b.addEventListener('click', () => openPreview(b.dataset.preview)));
    p.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => copyLink(b.dataset.copy, b.dataset.pub === '1')));
    p.querySelectorAll('[data-pubset]').forEach((b) => b.addEventListener('click', async () => {
      const toPub = b.dataset.to === '1';
      if (!toPub && !confirm('비공개로 돌리면 학생 링크가 열리지 않아요. 계속할까요?')) return;
      b.disabled = true;
      const { error } = await sb.rpc('admin_set_published', { p_id: b.dataset.pubset, p_pub: toPub });
      if (error) { b.disabled = false; toast(error.message); return; }
      await loadSets(); renderSets();
      toast(toPub ? '공개했어요 · “링크 복사”로 학생에게 보내세요' : '비공개로 돌렸어요');
    }));
  }
  function openPreview(slug) { window.open(studentLink(slug) + '&preview=1', '_blank'); }
  async function copyLink(slug, published) {
    const ok = await copyText(studentLink(slug));
    toast(ok ? (published ? '학생용 링크를 복사했어요' : '복사했어요 · 아직 비공개라 학생은 열 수 없어요') : '복사하지 못했어요');
  }

  // ---------------- 음원 보관함 ----------------
  function renderAudios() {
    const p = $('audioPanel');
    p.innerHTML = `
      <div class="card">
        <h2>MP3 올리기</h2>
        <p class="sub" style="margin-bottom:12px">기존 듣기평가 MP3를 올려 두면 세트에서 문장 구간을 골라 쓸 수 있어요. (최대 50MB)</p>
        <div class="grid2">
          <label class="f">이름 (예: 2024 고1 3월 듣기)<input type="text" id="upTitle"></label>
          <label class="f">MP3 파일<input type="file" id="upFile" accept="audio/mpeg,audio/mp3,.mp3,audio/*"></label>
        </div>
        <div class="row" style="margin-top:10px"><button class="btn primary" id="upBtn">올리기</button><span class="small muted" id="upMsg"></span></div>
      </div>
      <div class="card">
        <h2>보관함</h2>
        ${audios.length ? audios.map((a) => `
          <div class="list-item">
            <div><b>${esc(a.title)}</b>
              <div class="small muted">${esc(a.original_name || '')} · ${a.duration_sec ? fmtTime(a.duration_sec) : '-'}</div></div>
            <div class="row">
              <button class="btn sm" data-play="${a.id}">▶ 듣기</button>
              <label class="btn sm">파일 교체<input type="file" class="hidden" data-replace="${a.id}" accept="audio/mpeg,audio/mp3,.mp3,audio/*"></label>
              <button class="btn sm danger" data-del="${a.id}">삭제</button>
            </div>
          </div>`).join('') : '<p class="muted" style="margin:0">아직 올린 음원이 없어요.</p>'}
        <p class="small muted" style="margin-bottom:0">“파일 교체”를 하면 이 음원을 쓰는 모든 세트가 새 파일을 재생해요. 교체 후에는 문장 시작·끝 시간을 다시 확인해 주세요.</p>
      </div>`;
    $('upFile').addEventListener('change', () => {
      const f = $('upFile').files[0];
      if (f && !$('upTitle').value) $('upTitle').value = f.name.replace(/\.[^.]+$/, '');
    });
    $('upBtn').addEventListener('click', uploadNew);
    p.querySelectorAll('[data-play]').forEach((b) => b.addEventListener('click', async () => {
      if (segPlayer.playing) { segPlayer.stop(); return; }
      const url = await signedUrl(b.dataset.play); if (!url) return toast('재생 URL을 만들지 못했어요');
      const a = audios.find((x) => x.id === b.dataset.play);
      segPlayer.play(url, 0, a.duration_sec || 99999).catch(() => toast('재생하지 못했어요'));
    }));
    p.querySelectorAll('[data-replace]').forEach((inp) => inp.addEventListener('change', () => replaceAudio(inp.dataset.replace, inp.files[0])));
    p.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => deleteAudio(b.dataset.del)));
  }
  function fileDuration(file) {
    return new Promise((res) => {
      const a = new Audio(); const u = URL.createObjectURL(file);
      a.preload = 'metadata'; a.src = u;
      a.onloadedmetadata = () => { res(isFinite(a.duration) ? a.duration : null); URL.revokeObjectURL(u); };
      a.onerror = () => { res(null); URL.revokeObjectURL(u); };
    });
  }
  async function putFile(file) {
    const ext = (file.name.match(/\.([a-z0-9]+)$/i)?.[1] || 'mp3').toLowerCase();
    const path = `${crypto.randomUUID()}.${ext}`;
    const { error } = await sb.storage.from('audio').upload(path, file, { contentType: file.type || 'audio/mpeg', upsert: false });
    if (error) throw error;
    return path;
  }
  async function uploadNew() {
    const f = $('upFile').files[0];
    const title = $('upTitle').value.trim();
    if (!f) return toast('MP3 파일을 골라 주세요');
    if (!title) return toast('이름을 적어 주세요');
    $('upBtn').disabled = true; $('upMsg').textContent = '올리는 중…';
    try {
      const dur = await fileDuration(f);
      const path = await putFile(f);
      const { error } = await sb.from('audio_files').insert({ title, storage_path: path, original_name: f.name, duration_sec: dur });
      if (error) { await sb.storage.from('audio').remove([path]); throw error; }
      await loadAudios(); renderAudios(); toast('올렸어요');
    } catch (e) {
      $('upMsg').textContent = '올리지 못했어요: ' + (e.message || e);
      $('upBtn').disabled = false;
    }
  }
  async function replaceAudio(id, file) {
    if (!file) return;
    const a = audios.find((x) => x.id === id);
    if (!confirm(`“${a.title}” 음원을 ${file.name} 파일로 바꿀까요?\n이 음원을 쓰는 세트는 새 파일을 재생해요.`)) { renderAudios(); return; }
    toast('교체하는 중…');
    try {
      const dur = await fileDuration(file);
      const path = await putFile(file);
      const { error } = await sb.from('audio_files').update({ storage_path: path, original_name: file.name, duration_sec: dur, updated_at: new Date().toISOString() }).eq('id', id);
      if (error) { await sb.storage.from('audio').remove([path]); throw error; }
      await sb.storage.from('audio').remove([a.storage_path]);
      delete urlCache[id]; delete waveCache[id];
      await loadAudios(); renderAudios(); toast('교체했어요 · 문장 시간을 확인해 주세요');
    } catch (e) { toast('교체하지 못했어요: ' + (e.message || e)); renderAudios(); }
  }
  async function deleteAudio(id) {
    const a = audios.find((x) => x.id === id);
    if (!confirm(`“${a.title}” 음원을 삭제할까요?`)) return;
    const { error } = await sb.from('audio_files').delete().eq('id', id);
    if (error) { toast(error.code === '23503' ? '이 음원을 쓰는 세트가 있어서 삭제할 수 없어요' : '삭제하지 못했어요'); return; }
    await sb.storage.from('audio').remove([a.storage_path]);
    await loadAudios(); renderAudios(); toast('삭제했어요');
  }

  // ---------------- 세트 편집 ----------------
  async function openEditor(id) {
    if (!audios.length) { toast('먼저 음원 보관함에 MP3를 올려 주세요'); showTab('audio'); return; }
    if (id) {
      const s = sets.find((x) => x.id === id);
      const { data, error } = await sb.from('sentences').select('*').eq('set_id', id).order('position');
      if (error) return toast('세트를 불러오지 못했어요');
      ed = { id: s.id, slug: s.slug, set_date: s.set_date, title: s.title, is_published: s.is_published,
        sentences: data.map((x) => ({ audio_id: x.audio_id, start_sec: Number(x.start_sec), end_sec: Number(x.end_sec),
          script_en: x.script_en, meaning_ko: x.meaning_ko, is_meaning_check: x.is_meaning_check })) };
    } else {
      const d = new Date(); const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      ed = { id: null, slug: null, set_date: today, title: '', is_published: false, sentences: [] };
      for (let i = 0; i < 5; i++) ed.sentences.push(blankSentence());
    }
    active = 0;
    view.audioId = null;
    showTab('editor');
    renderEditor();
  }
  function blankSentence() {
    const prev = ed && ed.sentences[ed.sentences.length - 1];
    const audio_id = prev ? prev.audio_id : audios[0].id;
    const start = prev ? Math.round((prev.end_sec + 0.3) * 100) / 100 : 0;
    return { audio_id, start_sec: start, end_sec: Math.round((start + 4) * 100) / 100, script_en: '', meaning_ko: '', is_meaning_check: false };
  }

  function renderEditor() {
    const p = $('editorPanel');
    const n = ed.sentences.length;
    p.innerHTML = `
      <div class="row" style="justify-content:space-between;margin-bottom:12px">
        <button class="btn sm" id="edBack">← 세트 목록</button>
        <span class="small muted">${ed.id ? '세트 수정' : '새 세트'}</span>
      </div>
      <div class="card">
        <div class="grid3">
          <label class="f">제목 (선택)<input type="text" id="edTitle" value="${esc(ed.title)}" placeholder="예: 2024 고1 3월 1~5번"></label>
          <label class="f">세트 날짜 (이 순서대로 열려요)<input type="date" id="edDate" value="${esc(ed.set_date)}"></label>
          <div class="f">공개 상태
            <div class="pub-state ${ed.is_published ? 'on' : ''}">${ed.is_published ? '● 공개 중 · 학생 링크로 열려요' : '○ 비공개 · 학생은 아직 못 열어요'}</div>
          </div>
        </div>
      </div>

      <div class="wave-panel" id="wavePanel">
        <div class="card" style="margin-bottom:8px;padding:12px 14px">
          <div class="row" style="justify-content:space-between;margin-bottom:8px">
            <div class="small"><b id="wvTitle"></b> · <span class="muted">편집 중: <b id="wvActive"></b>번 문장</span></div>
            <div class="small muted">재생 위치 <b id="wvPos">0:00.00</b> / <span id="wvDur">-</span></div>
          </div>
          <div class="wave-wrap"><canvas class="wave" id="wave"></canvas></div>
          <div class="row" style="margin-top:8px">
            <button class="btn sm primary" id="wvPlay">▶ 재생 위치부터 재생</button>
            <button class="btn sm" id="wvSetStart">재생 위치 → 시작</button>
            <button class="btn sm" id="wvSetEnd">재생 위치 → 끝</button>
            <button class="btn sm good" id="wvFind">🔍 문장 후보 찾기</button>
            <span class="grow"></span>
            <button class="btn sm" id="wvFit">선택 문장 확대</button>
            <button class="btn sm" id="wvAll">전체 보기</button>
            <button class="btn sm" id="wvLeft">◀</button>
            <button class="btn sm" id="wvRight">▶</button>
            <button class="btn sm" id="wvIn">＋</button>
            <button class="btn sm" id="wvOut">－</button>
          </div>
          <p class="small muted" style="margin:6px 0 0" id="wvHelp">파형을 <b>드래그</b>하면 편집 중인 문장의 시작·끝이 정해지고, <b>클릭</b>하면 재생 위치가 옮겨져요. <b>🔍 문장 후보 찾기</b>를 누르면 말소리 덩어리를 자동으로 표시해요.</p>
        </div>
      </div>

      <div id="sentList">
        ${ed.sentences.map((s, i) => sentHtml(s, i, n)).join('')}
      </div>
      <div class="row" style="margin-bottom:14px">
        <button class="btn" id="addSent" ${n >= 5 ? 'disabled' : ''}>＋ 문장 추가 (${n}/5)</button>
      </div>

      <div class="card">
        <div class="err" id="edErr"></div>
        <div class="row" style="margin-bottom:10px">
          <button class="btn primary" id="edSave">저장</button>
          ${ed.is_published
            ? '<button class="btn" id="edUnpub">비공개로 돌리기</button>'
            : '<button class="btn good" id="edPub">저장하고 공개하기</button>'}
          <span class="small muted">${ed.is_published ? '공개 중이에요. 고친 뒤 “저장”하면 학생 화면에 바로 반영돼요.' : '학생에게 보내려면 “저장하고 공개하기”를 누르세요.'}</span>
        </div>
        <div class="row">
          <button class="btn" id="edPreview" ${ed.slug ? '' : 'disabled'}>학생 화면 미리보기</button>
          <button class="btn" id="edCopy" ${ed.slug ? '' : 'disabled'}>학생용 링크 복사</button>
          <span class="grow"></span>
          ${ed.id ? '<button class="btn danger" id="edDelete">세트 삭제</button>' : ''}
        </div>
        ${ed.slug ? `<div class="link-box" style="margin-top:12px"><span class="grow" id="edLink">${esc(studentLink(ed.slug))}</span>${ed.is_published ? '<span class="badge good">공개</span>' : '<span class="badge">비공개</span>'}</div>` : '<p class="small muted" style="margin:10px 0 0">저장하면 학생용 링크가 만들어져요.</p>'}
      </div>`;
    bindEditor();
    loadWave();
  }

  function sentHtml(s, i, n) {
    return `
      <div class="sent ${i === active ? 'active' : ''}" data-i="${i}">
        <div class="sent-head">
          <span class="num">${i + 1}</span>
          <span class="small muted grow">듣고 나면 “무슨 뜻이었어?” → 핵심 뜻 확인 → 따라 말하기</span>
          <button class="btn sm" data-act="up" ${i === 0 ? 'disabled' : ''} title="위로">↑</button>
          <button class="btn sm" data-act="down" ${i === n - 1 ? 'disabled' : ''} title="아래로">↓</button>
          <button class="btn sm danger" data-act="del" title="삭제">✕</button>
        </div>
        <div class="grid3" style="margin-bottom:8px">
          <label class="f">음원
            <select data-f="audio_id">${audios.map((a) => `<option value="${a.id}" ${a.id === s.audio_id ? 'selected' : ''}>${esc(a.title)}</option>`).join('')}</select>
          </label>
          <label class="f">시작 (초)<input type="number" step="0.05" min="0" data-f="start_sec" value="${s.start_sec}"></label>
          <label class="f">끝 (초)<input type="number" step="0.05" min="0" data-f="end_sec" value="${s.end_sec}"></label>
        </div>
        <div class="row" style="margin-bottom:8px">
          <button class="btn sm primary" data-act="play">▶ 구간 듣기</button>
          <button class="btn sm" data-act="playEnd">끝부분 확인 (마지막 1.5초)</button>
          <span class="small muted" data-len>${fmtTime(s.start_sec)} ~ ${fmtTime(s.end_sec)} · ${(s.end_sec - s.start_sec).toFixed(2)}초</span>
        </div>
        <div class="grid2">
          <label class="f">영어 대본<textarea data-f="script_en" rows="2" placeholder="학생이 따라 말한 뒤에 보여 줄 영어 문장">${esc(s.script_en)}</textarea></label>
          <label class="f">핵심 한국어 뜻<textarea data-f="meaning_ko" rows="2" placeholder="학생이 스스로 확인할 핵심 뜻">${esc(s.meaning_ko)}</textarea></label>
        </div>
      </div>`;
  }

  function setActive(i) {
    if (i === active) return;
    active = i;
    document.querySelectorAll('.sent').forEach((el) => el.classList.toggle('active', Number(el.dataset.i) === i));
    loadWave();
  }
  function refreshLen(i) {
    const el = document.querySelector(`.sent[data-i="${i}"]`); if (!el) return;
    const s = ed.sentences[i];
    el.querySelector('[data-f=start_sec]').value = s.start_sec;
    el.querySelector('[data-f=end_sec]').value = s.end_sec;
    el.querySelector('[data-len]').textContent = `${fmtTime(s.start_sec)} ~ ${fmtTime(s.end_sec)} · ${(s.end_sec - s.start_sec).toFixed(2)}초`;
  }

  function bindEditor() {
    $('edBack').addEventListener('click', async () => { await loadSets(); showTab('sets'); });
    $('edTitle').addEventListener('input', (e) => { ed.title = e.target.value; });
    $('edDate').addEventListener('input', (e) => { ed.set_date = e.target.value; });
    if ($('edPub')) $('edPub').addEventListener('click', () => { ed.is_published = true; saveSet(true); });
    if ($('edUnpub')) $('edUnpub').addEventListener('click', () => {
      if (!confirm('비공개로 돌리면 학생 링크가 열리지 않아요. 계속할까요?')) return;
      ed.is_published = false; saveSet();
    });
    $('addSent').addEventListener('click', () => { if (ed.sentences.length < 5) { ed.sentences.push(blankSentence()); active = ed.sentences.length - 1; renderEditor(); } });
    $('edSave').addEventListener('click', saveSet);
    $('edPreview').addEventListener('click', () => ed.slug && openPreview(ed.slug));
    $('edCopy').addEventListener('click', () => ed.slug && copyLink(ed.slug, ed.is_published));
    if ($('edDelete')) $('edDelete').addEventListener('click', deleteSet);

    const list = $('sentList');
    list.addEventListener('focusin', (e) => { const c = e.target.closest('.sent'); if (c) setActive(Number(c.dataset.i)); });
    list.addEventListener('pointerdown', (e) => { const c = e.target.closest('.sent'); if (c) setActive(Number(c.dataset.i)); });
    list.addEventListener('input', (e) => {
      const c = e.target.closest('.sent'); const f = e.target.dataset.f; if (!c || !f) return;
      const i = Number(c.dataset.i); const s = ed.sentences[i];
      if (f === 'is_meaning_check') { ed.sentences.forEach((x, j) => { x.is_meaning_check = j === i; }); return; }
      if (f === 'start_sec' || f === 'end_sec') {
        const v = parseFloat(e.target.value); if (!isNaN(v)) s[f] = Math.round(v * 100) / 100;
        const el = c.querySelector('[data-len]');
        el.textContent = `${fmtTime(s.start_sec)} ~ ${fmtTime(s.end_sec)} · ${(s.end_sec - s.start_sec).toFixed(2)}초`;
        drawWave(); return;
      }
      s[f] = e.target.value;
      if (f === 'audio_id') { view.audioId = null; loadWave(); }
    });
    list.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const i = Number(b.closest('.sent').dataset.i); const s = ed.sentences[i];
      const act = b.dataset.act;
      if (act === 'up' || act === 'down') {
        const j = act === 'up' ? i - 1 : i + 1;
        [ed.sentences[i], ed.sentences[j]] = [ed.sentences[j], ed.sentences[i]];
        active = j; renderEditor(); return;
      }
      if (act === 'del') {
        if (!confirm(`${i + 1}번 문장을 지울까요?`)) return;
        ed.sentences.splice(i, 1); active = Math.max(0, Math.min(active, ed.sentences.length - 1));
        renderEditor(); return;
      }
      if (act === 'play' || act === 'playEnd') {
        stopPanel();
        if (segPlayer.playing) { segPlayer.stop(); return; }
        const url = await signedUrl(s.audio_id); if (!url) return toast('재생 URL을 만들지 못했어요');
        const st = act === 'play' ? s.start_sec : Math.max(s.start_sec, s.end_sec - 1.5);
        segPlayer.play(url, st, s.end_sec).catch(() => toast('재생하지 못했어요'));
      }
    });
  }

  function validate() {
    if (!ed.set_date) return '세트 날짜를 정해 주세요.';
    if (!ed.sentences.length) return '문장을 하나 이상 넣어 주세요.';
    for (let i = 0; i < ed.sentences.length; i++) {
      const s = ed.sentences[i];
      if (!s.audio_id) return `${i + 1}번 문장의 음원을 골라 주세요.`;
      if (!(s.end_sec > s.start_sec)) return `${i + 1}번 문장: 끝 시간이 시작 시간보다 뒤여야 해요.`;
      const a = audios.find((x) => x.id === s.audio_id);
      if (a && a.duration_sec && s.end_sec > Number(a.duration_sec) + 0.05) return `${i + 1}번 문장: 끝 시간이 음원 길이(${fmtTime(a.duration_sec)})를 넘어요.`;
      if (!s.script_en.trim()) return `${i + 1}번 문장의 영어 대본을 적어 주세요.`;
    }
    if (ed.is_published) {
      if (ed.sentences.length !== 5) return '공개하려면 문장이 5개여야 해요. (지금은 비공개로 저장할 수 있어요)';
      const empty = ed.sentences.findIndex((s) => !s.meaning_ko.trim());
      if (empty >= 0) return `${empty + 1}번 문장에 핵심 한국어 뜻을 적어 주세요. (모든 문장에서 “무슨 뜻이었어?” 뒤에 보여 줘요)`;
    }
    return '';
  }
  async function saveSet(publishing) {
    const msg = validate();
    $('edErr').textContent = msg;
    if (msg) { if (publishing === true) ed.is_published = false; return; }
    $('edSave').disabled = true;
    const payload = { id: ed.id, set_date: ed.set_date, title: ed.title.trim(), is_published: ed.is_published,
      sentences: ed.sentences.map((s, i) => ({ ...s, is_meaning_check: i === 0, script_en: s.script_en.trim(), meaning_ko: s.meaning_ko.trim() })) };
    const { data, error } = await sb.rpc('admin_save_set', { p: payload });
    $('edSave').disabled = false;
    if (error) { if (publishing === true) ed.is_published = false; $('edErr').textContent = '저장하지 못했어요: ' + error.message; return; }
    ed.id = data.id; ed.slug = data.slug;
    await loadSets();
    toast(publishing === true ? '공개했어요 · “학생용 링크 복사”로 보내세요' : (ed.is_published ? '저장했어요 · 학생 화면에 반영됐어요' : '저장했어요 (비공개)'));
    renderEditor();
  }
  async function deleteSet() {
    if (!confirm('이 세트를 삭제할까요? 학생 링크도 더 이상 열리지 않아요.')) return;
    const { error } = await sb.from('practice_sets').delete().eq('id', ed.id);
    if (error) return toast('삭제하지 못했어요');
    await loadSets(); showTab('sets'); toast('삭제했어요');
  }

  // ---------------- 파형 편집기 ----------------
  const view = { audioId: null, start: 0, end: 10, pos: 0, el: null, raf: 0, drag: null };
  const candCache = {}; // audio_id -> [{s, e}]  말소리 덩어리 후보
  let showCands = false;

  // 무음으로 나뉜 말소리 덩어리 찾기 (브라우저 안에서 계산)
  function findCandidates(w) {
    const sm = w.samples, rate = w.rate, hop = Math.round(rate * 0.02);
    const n = Math.floor(sm.length / hop), db = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let acc = 0; for (let j = i * hop; j < (i + 1) * hop; j++) acc += sm[j] * sm[j];
      db[i] = 10 * Math.log10(acc / hop + 1e-12);
    }
    const sorted = Array.from(db).sort((a, b) => a - b);
    const peak = sorted[Math.floor(n * 0.98)], floor = sorted[Math.floor(n * 0.10)];
    const thr = Math.max(peak - 32, floor + 8);
    const minSil = Math.round(0.30 / 0.02), out = [];
    let i = 0;
    while (i < n) {
      while (i < n && db[i] < thr) i++;
      if (i >= n) break;
      const st = i; let last = i, quiet = 0;
      while (i < n) { if (db[i] >= thr) { last = i; quiet = 0; } else if (++quiet >= minSil) break; i++; }
      const s0 = st * 0.02, e0 = (last + 1) * 0.02;
      if (e0 - s0 >= 0.45) out.push({ s: Math.max(0, +(s0 - 0.12).toFixed(2)), e: Math.min(w.duration, +(e0 + 0.15).toFixed(2)) });
    }
    return out;
  }
  function candAt(t) { return (showCands && candCache[view.audioId] || []).find((c) => t >= c.s && t <= c.e); }
  function snapT(t) {
    const cs = showCands && candCache[view.audioId]; if (!cs) return t;
    let best = t, bd = (view.end - view.start) * 0.015 + 0.05;
    for (const c of cs) for (const x of [c.s, c.e]) if (Math.abs(x - t) < bd) { bd = Math.abs(x - t); best = x; }
    return best;
  }

  async function loadWave() {
    const s = ed.sentences[active];
    if (!s) return;
    $('wvActive').textContent = active + 1;
    $('wvTitle').textContent = audioTitle(s.audio_id);
    if (view.audioId === s.audio_id && waveCache[s.audio_id]) { $('wvDur').textContent = fmtTime(waveCache[s.audio_id].duration); if (showCands) drawWave(); else fitActive(); return; }
    stopPanel();
    view.audioId = s.audio_id;
    showCands = false; if ($('wvFind')) $('wvFind').textContent = '🔍 문장 후보 찾기';
    const url = await signedUrl(s.audio_id);
    if (!url) { toast('음원을 불러오지 못했어요'); return; }
    view.el = new Audio(url); view.el.preload = 'auto';
    const a = audios.find((x) => x.id === s.audio_id);
    if (!waveCache[s.audio_id]) {
      waveCache[s.audio_id] = { samples: null, rate: 8000, duration: Number(a.duration_sec) || 0, loading: true };
      drawWave();
      try {
        const buf = await (await fetch(url)).arrayBuffer();
        const ctx = new OfflineAudioContext(1, 1, 8000);
        const decoded = await ctx.decodeAudioData(buf);
        waveCache[s.audio_id] = { samples: decoded.getChannelData(0), rate: decoded.sampleRate, duration: decoded.duration };
      } catch (e) {
        waveCache[s.audio_id].loading = false; waveCache[s.audio_id].failed = true;
      }
    }
    $('wvDur').textContent = fmtTime(waveCache[s.audio_id].duration);
    fitActive();
  }
  function dur() { const w = waveCache[view.audioId]; return (w && w.duration) || 10; }
  function fitActive() {
    const s = ed.sentences[active]; const d = dur();
    const pad = Math.max(1.5, (s.end_sec - s.start_sec) * 0.35);
    view.start = Math.max(0, s.start_sec - pad); view.end = Math.min(d, s.end_sec + pad);
    if (view.end - view.start < 2) { view.start = 0; view.end = d; }
    view.pos = s.start_sec;
    drawWave();
  }
  function showAll() { view.start = 0; view.end = dur(); drawWave(); }
  function zoom(f) {
    const d = dur(); const c = (view.start + view.end) / 2; let w = (view.end - view.start) * f;
    w = Math.max(1, Math.min(d, w));
    view.start = Math.max(0, c - w / 2); view.end = Math.min(d, view.start + w); view.start = Math.max(0, view.end - w);
    drawWave();
  }
  function pan(dir) {
    const d = dur(); const w = view.end - view.start; let st = view.start + dir * w * 0.5;
    st = Math.max(0, Math.min(d - w, st)); view.start = st; view.end = st + w; drawWave();
  }

  function drawWave() {
    const cv = $('wave'); if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const W = cv.clientWidth, H = cv.clientHeight;
    if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const span = view.end - view.start || 1;
    const X = (t) => ((t - view.start) / span) * W;
    // 말소리 덩어리 후보
    if (showCands && candCache[view.audioId]) {
      candCache[view.audioId].forEach((c) => {
        const x1 = X(c.s), x2 = X(c.e); if (x2 < 0 || x1 > W) return;
        g.fillStyle = 'rgba(180,83,9,.10)'; g.fillRect(x1, 18, x2 - x1, H - 36);
        g.strokeStyle = 'rgba(180,83,9,.55)'; g.setLineDash([3, 3]); g.strokeRect(x1 + .5, 18.5, x2 - x1 - 1, H - 37); g.setLineDash([]);
      });
    }
    // 문장 구간들
    ed.sentences.forEach((s, i) => {
      if (s.audio_id !== view.audioId) return;
      const x1 = X(s.start_sec), x2 = X(s.end_sec);
      if (x2 < 0 || x1 > W) return;
      g.fillStyle = i === active ? 'rgba(31,111,235,.18)' : 'rgba(26,127,75,.10)';
      g.fillRect(x1, 0, x2 - x1, H);
      g.fillStyle = i === active ? '#1f6feb' : '#1a7f4b';
      g.fillRect(x1, 0, 2, H); g.fillRect(x2 - 2, 0, 2, H);
      g.font = 'bold 12px sans-serif'; g.fillText(String(i + 1), Math.max(2, x1 + 5), 14);
    });
    // 드래그 중 선택
    if (view.drag && view.drag.moved) {
      const a = Math.min(view.drag.t0, view.drag.t1), b = Math.max(view.drag.t0, view.drag.t1);
      g.fillStyle = 'rgba(180,83,9,.18)'; g.fillRect(X(a), 0, X(b) - X(a), H);
    }
    // 파형
    const w = waveCache[view.audioId];
    g.fillStyle = '#5b6474';
    if (w && w.samples) {
      const sm = w.samples, rate = w.rate, mid = H / 2;
      for (let x = 0; x < W; x++) {
        const i0 = Math.floor((view.start + (x / W) * span) * rate);
        const i1 = Math.max(i0 + 1, Math.floor((view.start + ((x + 1) / W) * span) * rate));
        let mx = 0;
        const step = Math.max(1, Math.floor((i1 - i0) / 200));
        for (let i = i0; i < i1 && i < sm.length; i += step) { const v = Math.abs(sm[i]); if (v > mx) mx = v; }
        const h = Math.max(1, Math.min(1, mx * 1.6) * (H / 2 - 6));
        g.fillRect(x, mid - h, 1, h * 2);
      }
    } else {
      g.fillStyle = '#9aa1ad'; g.font = '13px sans-serif';
      g.fillText(w && w.failed ? '파형을 그리지 못했어요 (시간 입력과 구간 듣기로 맞춰 주세요)' : '파형 불러오는 중…', 12, H / 2 + 4);
    }
    // 눈금
    g.fillStyle = '#9aa1ad'; g.font = '10px sans-serif';
    const stepT = niceStep(span / 6);
    for (let t = Math.ceil(view.start / stepT) * stepT; t <= view.end; t += stepT) {
      const x = X(t); g.fillRect(x, H - 6, 1, 6);
      const m = Math.floor(t / 60), sec = t - m * 60;
      g.fillText(`${m}:${(stepT < 1 ? sec.toFixed(1) : String(Math.round(sec))).padStart(stepT < 1 ? 4 : 2, '0')}`, x + 2, H - 8);
    }
    // 재생 위치
    g.fillStyle = '#c2312b'; g.fillRect(X(view.pos) - 1, 0, 2, H);
    const posEl = $('wvPos'); if (posEl) posEl.textContent = fmtTime(view.pos);
  }
  function niceStep(x) { const c = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300]; return c.find((v) => v >= x) || 600; }

  function stopPanel() {
    if (view.el && !view.el.paused) view.el.pause();
    cancelAnimationFrame(view.raf);
    const b = $('wvPlay'); if (b) b.textContent = '▶ 재생 위치부터 재생';
  }
  function bindWave() {
    const cv = $('wave');
    const tAt = (e) => { const r = cv.getBoundingClientRect(); return view.start + ((e.clientX - r.left) / r.width) * (view.end - view.start); };
    cv.addEventListener('pointerdown', (e) => { cv.setPointerCapture(e.pointerId); view.drag = { t0: tAt(e), t1: tAt(e), x0: e.clientX, moved: false }; });
    cv.addEventListener('pointermove', (e) => {
      if (!view.drag) return; view.drag.t1 = tAt(e);
      if (Math.abs(e.clientX - view.drag.x0) > 4) view.drag.moved = true;
      drawWave();
    });
    cv.addEventListener('pointerup', (e) => {
      if (!view.drag) return; const d = view.drag; view.drag = null;
      const clamp = (t) => Math.max(0, Math.min(dur(), t));
      if (d.moved) {
        const s = ed.sentences[active];
        s.start_sec = Math.round(clamp(snapT(Math.min(d.t0, d.t1))) * 100) / 100;
        s.end_sec = Math.round(clamp(snapT(Math.max(d.t0, d.t1))) * 100) / 100;
        view.pos = s.start_sec; refreshLen(active);
      } else if (candAt(tAt(e))) {
        const c = candAt(tAt(e)); const s = ed.sentences[active];
        s.start_sec = c.s; s.end_sec = c.e; view.pos = c.s; refreshLen(active);
        toast(`${active + 1}번 문장에 넣었어요 · “구간 듣기”로 확인해 보세요`);
        if (active < ed.sentences.length - 1) { const nx = active + 1; drawWave(); setActive(nx); return; }
      } else {
        view.pos = clamp(tAt(e));
        if (view.el && !view.el.paused) view.el.currentTime = view.pos;
      }
      drawWave();
    });
    $('wvPlay').addEventListener('click', () => {
      if (!view.el) return;
      segPlayer.stop();
      if (!view.el.paused) { stopPanel(); return; }
      view.el.currentTime = view.pos;
      view.el.play().catch(() => toast('재생하지 못했어요'));
      $('wvPlay').textContent = '⏸ 멈춤';
      const tick = () => {
        if (!view.el || view.el.paused) { stopPanel(); return; }
        view.pos = view.el.currentTime;
        if (view.pos > view.end) { const w = view.end - view.start; view.start = Math.min(dur() - w, view.pos - w * 0.1); view.end = view.start + w; }
        drawWave(); view.raf = requestAnimationFrame(tick);
      };
      view.raf = requestAnimationFrame(tick);
    });
    $('wvSetStart').addEventListener('click', () => { const s = ed.sentences[active]; s.start_sec = Math.round(view.pos * 100) / 100; refreshLen(active); drawWave(); });
    $('wvSetEnd').addEventListener('click', () => { const s = ed.sentences[active]; s.end_sec = Math.round(view.pos * 100) / 100; refreshLen(active); drawWave(); });
    $('wvFind').addEventListener('click', () => {
      const w = waveCache[view.audioId];
      if (!w || !w.samples) { toast('파형을 다 불러온 뒤에 눌러 주세요'); return; }
      if (!candCache[view.audioId]) candCache[view.audioId] = findCandidates(w);
      showCands = !showCands;
      $('wvFind').textContent = showCands ? '후보 숨기기' : '🔍 문장 후보 찾기';
      $('wvHelp').innerHTML = showCands
        ? `점선 상자 ${candCache[view.audioId].length}개가 말소리 덩어리예요. <b>상자를 누르면</b> 편집 중인 문장에 바로 들어가고 다음 문장으로 넘어가요. 한 문장이 여러 상자로 나뉘었으면 <b>여러 상자를 드래그</b>해서 묶으세요. 경계에 자동으로 맞춰져요.`
        : '파형을 <b>드래그</b>하면 편집 중인 문장의 시작·끝이 정해지고, <b>클릭</b>하면 재생 위치가 옮겨져요.';
      if (showCands) showAll(); else drawWave();
    });
    $('wvFit').addEventListener('click', fitActive);
    $('wvAll').addEventListener('click', showAll);
    $('wvIn').addEventListener('click', () => zoom(0.5));
    $('wvOut').addEventListener('click', () => zoom(2));
    $('wvLeft').addEventListener('click', () => pan(-1));
    $('wvRight').addEventListener('click', () => pan(1));
  }
  // renderEditor 후 파형 이벤트 연결
  const _render = renderEditor;
  renderEditor = function () { _render(); bindWave(); if (showCands) { $('wvFind').textContent = '후보 숨기기'; } drawWave(); };
  window.addEventListener('resize', drawWave);

  boot();
})();
