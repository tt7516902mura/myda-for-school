import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import { getFirestore, doc, getDocFromServer, getDoc, setDoc, collection, addDoc, getDocs, getDocsFromServer, updateDoc, deleteDoc, query, orderBy } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

import { firebaseConfig } from "/assets/firebase-config.js";
const app  = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db   = getFirestore(app);

/* ── アクセス制御 ──
   未ログイン・メール未認証 → ログイン画面へ
   isAdmin !== true       → アプリ本体へ
   Firestore の読み取りに失敗した場合も拒否側に倒す*/
let currentUser = null;

onAuthStateChanged(auth, async user => {
    if (!user || !user.emailVerified) {
        location.replace('/index.html');
        return;
    }
    let admin = false;
    try {
        const snap = await getDocFromServer(doc(db, 'users', user.uid));
        admin = snap.exists() && snap.data().isAdmin === true;
    } catch (e) {
        console.error('admin check failed', e);
    }
    if (!admin) {
        location.replace('/dash/index.html');
        return;
    }
    currentUser = user;
    document.getElementById('who').textContent = user.email || '';
    document.getElementById('gate').remove();
    document.getElementById('app').classList.remove('hidden');
    initTool();
    initStudyEditor();
});

/* ── ランダム生成ツール ── */
let randomGeneratedEntries = null; // 登録ボタンを押すまで Firestore には書き込まない
let randWeekendDays = new Set([0, 6]);
let randDayFilter = 'all';                                // 'all' | 'weekday' | 'weekend'
let randFields = new Set(['wake', 'sleep', 'screen']);    // 登録する項目
let randCurrentTab = 'weekday';

// 画面に出す文字列は必ずこれを通す
function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function fmtDate(d) {
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
function fmtScreenTime(mins) {
    if (mins == null || mins === '') return '未記録';
    const m = parseInt(mins);
    if (isNaN(m)) return '未記録';
    const h = Math.floor(m / 60);
    const rem = m % 60;
    if (h > 0 && rem > 0) return `${h}時間${rem}分 (${m}分)`;
    if (h > 0) return `${h}時間 (${m}分)`;
    return `${rem}分`;
}
function showToast(msg) {
    const t = document.createElement('div');
    t.className = 'toast-animate fixed left-1/2 bg-slate-900 text-white text-xs font-bold px-5 py-3 rounded-2xl shadow-lg';
    t.style.cssText = 'bottom:calc(2rem + env(safe-area-inset-bottom)); transform:translate(-50%,0); z-index:90;';
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 2600);
}
function parseTimeToMinutes(timeStr) {
    if (!timeStr) return null;
    const [h, m] = timeStr.split(':').map(Number);
    if (isNaN(h) || isNaN(m)) return null;
    return h * 60 + m;
}
function minutesToTimeStr(totalMin) {
    const h = Math.floor(totalMin / 60) % 24;
    const m = totalMin % 60;
    return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}`;
}
function parseDurationToSeconds(str) {
    if (!str || !str.trim()) return null;
    const parts = str.trim().split(':').map(Number);
    if (parts.some(isNaN)) return null;
    let h = 0, m = 0, s = 0;
    if (parts.length === 3) { [h, m, s] = parts; }
    else if (parts.length === 2) { [h, m] = parts; }
    else if (parts.length === 1) { [h] = parts; }
    else return null;
    return h*3600 + m*60 + s;
}
function secondsToDurationStr(totalSec) {
    const h = Math.floor(totalSec/3600);
    const m = Math.floor((totalSec%3600)/60);
    const s = totalSec % 60;
    return `${h}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
}
function randomIntInRange(min, max) {
    if (min > max) [min, max] = [max, min];
    return Math.floor(Math.random() * (max - min + 1)) + min;
}
function enumerateDateRange(startStr, endStr) {
    const dates = [];
    const start = new Date(startStr + 'T00:00:00');
    const end   = new Date(endStr   + 'T00:00:00');
    if (isNaN(start) || isNaN(end) || start > end) return dates;
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) dates.push(fmtDate(d));
    return dates;
}

function renderRandWeekendDayButtons() {
    document.querySelectorAll('.rand-day-btn').forEach(btn => {
        const isWeekend = randWeekendDays.has(parseInt(btn.dataset.day));
        btn.className = `rand-day-btn flex-1 py-2 text-xs font-bold rounded-xl border-2 transition-all ${
            isWeekend ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-500 border-slate-100'
        }`;
    });
}

function setRandTab(tab) {
    randCurrentTab = tab;
    document.getElementById('rand-panel-weekday').classList.toggle('hidden', tab !== 'weekday');
    document.getElementById('rand-panel-weekend').classList.toggle('hidden', tab !== 'weekend');
    document.getElementById('rand-tab-weekday').className = `flex-1 py-2.5 text-xs font-bold rounded-2xl transition-all ${tab==='weekday'?'bg-slate-900 text-white':'bg-slate-100 text-slate-500'}`;
    document.getElementById('rand-tab-weekend').className = `flex-1 py-2.5 text-xs font-bold rounded-2xl transition-all ${tab==='weekend'?'bg-slate-900 text-white':'bg-slate-100 text-slate-500'}`;
}

// 現在の「登録する日」設定で入力が必要な範囲の種類
function neededKinds() {
    return randDayFilter === 'all' ? ['weekday', 'weekend'] : [randDayFilter];
}

const CHIP_ON  = 'bg-slate-900 text-white border-slate-900';
const CHIP_OFF = 'bg-white text-slate-500 border-slate-100';

function renderOptionButtons() {
    document.querySelectorAll('.rand-filter-btn').forEach(btn => {
        btn.className = `rand-filter-btn flex-1 py-2 text-xs font-bold rounded-xl border-2 transition-all ${btn.dataset.filter === randDayFilter ? CHIP_ON : CHIP_OFF}`;
    });
    document.querySelectorAll('.rand-field-btn').forEach(btn => {
        btn.className = `rand-field-btn flex-1 py-2 text-xs font-bold rounded-xl border-2 transition-all ${randFields.has(btn.dataset.fieldChip) ? CHIP_ON : CHIP_OFF}`;
    });
}

// 選択内容に合わせて、入力欄の表示を切り替える
function refreshRangeInputs() {
    const kinds = neededKinds();
    document.getElementById('rand-tab-weekday').classList.toggle('hidden', !kinds.includes('weekday'));
    document.getElementById('rand-tab-weekend').classList.toggle('hidden', !kinds.includes('weekend'));
    document.getElementById('rand-tabs').classList.toggle('hidden', kinds.length < 2);
    if (!kinds.includes(randCurrentTab)) randCurrentTab = kinds[0];
    setRandTab(randCurrentTab);
    document.querySelectorAll('[data-field]').forEach(el => {
        el.classList.toggle('hidden', !randFields.has(el.dataset.field));
    });
    renderOptionButtons();
}

function generateRandomLifeLog() {
    const errEl = document.getElementById('rand-generate-err');
    errEl.textContent = '';

    const startDate = document.getElementById('randStartDate').value;
    const endDate   = document.getElementById('randEndDate').value;
    if (!startDate || !endDate) { errEl.textContent = '対象期間を入力してください'; return; }
    const allDates = enumerateDateRange(startDate, endDate);
    if (!allDates.length) { errEl.textContent = '期間の指定が正しくありません（開始日は終了日より前にしてください）'; return; }
    if (allDates.length > 366) { errEl.textContent = '一度に指定できるのは366日分までです'; return; }
    if (!randFields.size) { errEl.textContent = '登録する項目を1つ以上選んでください'; return; }

    // 「登録する日」で絞り込み
    const isWeekendDate = ds => randWeekendDays.has(new Date(ds + 'T00:00:00').getDay());
    const dates = allDates.filter(ds => {
        if (randDayFilter === 'weekday') return !isWeekendDate(ds);
        if (randDayFilter === 'weekend') return isWeekendDate(ds);
        return true;
    });
    if (!dates.length) {
        const which = randDayFilter === 'weekday' ? '平日' : '休日';
        errEl.textContent = `期間内に${which}の日がありません。期間や「休日として扱う曜日」を確認してください`;
        return;
    }

    // 必要な範囲だけ読み取り・検証
    const ranges = {};
    for (const kind of neededKinds()) {
        const K = kind === 'weekday' ? 'Weekday' : 'Weekend';
        const label = kind === 'weekday' ? '平日' : '休日';
        const r = {};
        if (randFields.has('wake')) {
            const mn = parseTimeToMinutes(document.getElementById(`rand${K}WakeMin`).value);
            const mx = parseTimeToMinutes(document.getElementById(`rand${K}WakeMax`).value);
            if (mn === null || mx === null) { errEl.textContent = `起床時間の範囲（${label}）を入力してください`; return; }
            r.wake = [mn, mx];
        }
        if (randFields.has('sleep')) {
            const mn = parseTimeToMinutes(document.getElementById(`rand${K}SleepMin`).value);
            const mx = parseTimeToMinutes(document.getElementById(`rand${K}SleepMax`).value);
            if (mn === null || mx === null) { errEl.textContent = `就寝時間の範囲（${label}）を入力してください`; return; }
            r.sleep = [mn, mx];
        }
        if (randFields.has('screen')) {
            const mn = parseDurationToSeconds(document.getElementById(`rand${K}ScreenMin`).value);
            const mx = parseDurationToSeconds(document.getElementById(`rand${K}ScreenMax`).value);
            if (mn === null || mx === null) { errEl.textContent = `スクリーンタイムの範囲（${label}）は「時:分:秒」の形式で入力してください（例: 4:00:00）`; return; }
            r.screen = [mn, mx];
        }
        ranges[kind] = r;
    }

    // 選んだ項目だけを持つエントリを作る
    const entries = dates.map(dateStr => {
        const isWeekend = isWeekendDate(dateStr);
        const r = ranges[isWeekend ? 'weekend' : 'weekday'];
        const e = { date: dateStr, isWeekend };
        if (r.wake)   e.wakeTime   = minutesToTimeStr(randomIntInRange(r.wake[0], r.wake[1]));
        if (r.sleep)  e.sleepTime  = minutesToTimeStr(randomIntInRange(r.sleep[0], r.sleep[1]));
        if (r.screen) e.screenTime = Math.round(randomIntInRange(r.screen[0], r.screen[1]) / 60);
        return e;
    });

    randomGeneratedEntries = entries;

    const weekdayLabels = ['日','月','火','水','木','金','土'];
    document.getElementById('rand-result-list').innerHTML = entries.map(e => {
        const [, m, d] = e.date.split('-');
        const dow = weekdayLabels[new Date(e.date + 'T00:00:00').getDay()];
        const badge = e.isWeekend
            ? '<span class="px-1.5 py-0.5 text-[9px] font-bold rounded-full bg-orange-50 text-orange-500 shrink-0">休日</span>'
            : '<span class="px-1.5 py-0.5 text-[9px] font-bold rounded-full bg-slate-100 text-slate-400 shrink-0">平日</span>';
        const parts = [];
        if (e.wakeTime   !== undefined) parts.push(`起床 ${e.wakeTime}`);
        if (e.sleepTime  !== undefined) parts.push(`就寝 ${e.sleepTime}`);
        if (e.screenTime !== undefined) parts.push(fmtScreenTime(e.screenTime));
        return `<div class="flex items-center gap-2 p-3 bg-slate-50 rounded-2xl border border-slate-100 text-xs font-bold">
            <span class="text-slate-500 shrink-0 w-14">${m}/${d}(${dow})</span>
            ${badge}
            <span class="text-slate-700 flex-1 text-right">${parts.join(' ／ ')}</span>
        </div>`;
    }).join('');
    document.getElementById('rand-result-count').textContent = `${entries.length}日分`;
    document.getElementById('rand-result').classList.remove('hidden');
    document.getElementById('rand-apply-err').textContent = '';
    document.getElementById('rand-result').scrollIntoView({ behavior:'smooth', block:'nearest' });
}

async function applyRandomLifeLog() {
    if (!randomGeneratedEntries || !randomGeneratedEntries.length || !currentUser) return;
    const btn = document.getElementById('rand-apply-btn');
    const errEl = document.getElementById('rand-apply-err');
    errEl.textContent = '';
    btn.disabled = true;

    try {
        let done = 0;
        for (const entry of randomGeneratedEntries) {
            done++;
            btn.textContent = `登録中... (${done}/${randomGeneratedEntries.length})`;
            // 生成時に選んだ項目だけを書き込む
            const payload = {};
            if (entry.wakeTime   !== undefined) payload.wakeTime   = entry.wakeTime;
            if (entry.sleepTime  !== undefined) payload.sleepTime  = entry.sleepTime;
            if (entry.screenTime !== undefined) payload.screenTime = entry.screenTime;
            await setDoc(doc(db, 'users', currentUser.uid, 'days', entry.date), payload, { merge: true });
        }
        showToast(`${randomGeneratedEntries.length}日分の生活ログを登録しました`);
        randomGeneratedEntries = null;
        document.getElementById('rand-result').classList.add('hidden');
    } catch (e) {
        console.error('applyRandomLifeLog error', e);
        errEl.textContent = '登録中にエラーが発生しました。時間をおいて再度お試しください';
    } finally {
        btn.textContent = 'この内容で登録する';
        btn.disabled = false;
    }
}

/* ── 学習ログ編集ツール ── */
const DEFAULT_STUDY_TAGS = ['国語', '数学', '英語', '社会', '理科', 'その他'];
let studyTags = [...DEFAULT_STUDY_TAGS];
let studyAddRowId = 0;
let studyTasksCache = []; // 現在表示中の日の {id, ...data}
let studyDeleteTargetId = null;
let studyEditingId = null; // インライン編集中のタスクID

function studyTasksCol(dateStr) { return collection(db, 'users', currentUser.uid, 'days', dateStr, 'tasks'); }
function studyTaskDocRef(dateStr, id) { return doc(db, 'users', currentUser.uid, 'days', dateStr, 'tasks', id); }

function fmtDurationLabel(totalSeconds) {
    const h = Math.floor(totalSeconds / 3600);
    const m = Math.floor((totalSeconds % 3600) / 60);
    if (h > 0 && m > 0) return `${h}時間${m}分`;
    if (h > 0) return `${h}時間`;
    return `${m}分`;
}

async function loadStudyTags() {
    try {
        const snap = await getDoc(doc(db, 'users', currentUser.uid));
        const customs = snap.exists() ? (snap.data().customSubjects || []) : [];
        studyTags = [...DEFAULT_STUDY_TAGS, ...customs.filter(c => !DEFAULT_STUDY_TAGS.includes(c))];
    } catch (e) {
        console.error('loadStudyTags error', e);
        studyTags = [...DEFAULT_STUDY_TAGS];
    }
    const sel = document.getElementById('studyTagInput');
    sel.innerHTML = studyTags.map(t => `<option value="${esc(t)}">${esc(t)}</option>`).join('');
}

// ── 時間帯の行 ──
function buildStudyAddRows() {
    document.getElementById('study-add-range-rows').innerHTML = '';
    studyAddRowId = 0;
    addStudyAddRow();
}
function addStudyAddRow(container = document.getElementById('study-add-range-rows'), prefill = null) {
    const id = studyAddRowId++;
    const row = document.createElement('div');
    row.className = 'flex items-end gap-2 study-range-row';
    row.dataset.rowId = id;
    row.innerHTML = `
        <div class="flex-1">
            <label class="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">開始</label>
            <input type="time" class="study-range-start w-full px-3 py-2.5 rounded-2xl border-2 border-slate-100 bg-slate-50 font-bold text-slate-700 focus:outline-none focus:border-slate-900 transition-all text-sm" value="${prefill ? prefill.start : ''}">
        </div>
        <span class="font-extrabold text-slate-300 pb-2.5">〜</span>
        <div class="flex-1">
            <label class="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">終了</label>
            <input type="time" class="study-range-end w-full px-3 py-2.5 rounded-2xl border-2 border-slate-100 bg-slate-50 font-bold text-slate-700 focus:outline-none focus:border-slate-900 transition-all text-sm" value="${prefill ? prefill.end : ''}">
        </div>
        <button aria-label="この行を削除" type="button" class="study-remove-row-btn p-2.5 bg-slate-50 text-slate-300 hover:text-red-400 rounded-2xl transition-all shrink-0">
            <svg width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" viewBox="0 0 24 24"><path d="M18 6L6 18M6 6l12 12"/></svg>
        </button>`;
    row.querySelector('.study-remove-row-btn').addEventListener('click', () => {
        row.remove();
        updateStudyRemoveButtonsVisibility(container);
        if (container.id === 'study-add-range-rows') updateStudyAddPreview();
    });
    row.querySelectorAll('input[type="time"]').forEach(inp => inp.addEventListener('change', () => {
        if (container.id === 'study-add-range-rows') updateStudyAddPreview();
    }));
    container.appendChild(row);
    updateStudyRemoveButtonsVisibility(container);
    return row;
}
function updateStudyRemoveButtonsVisibility(container) {
    const rows = container.querySelectorAll('.study-range-row');
    rows.forEach(row => {
        const btn = row.querySelector('.study-remove-row-btn');
        if (btn) btn.style.visibility = rows.length > 1 ? 'visible' : 'hidden';
    });
}
function readRangeRows(container) {
    // 各行の {start, end, seconds} を返す。不正な行は null
    const rows = container.querySelectorAll('.study-range-row');
    const entries = [];
    rows.forEach(row => {
        const start = row.querySelector('.study-range-start')?.value;
        const end = row.querySelector('.study-range-end')?.value;
        if (!start || !end) { entries.push(null); return; }
        const sMin = parseTimeToMinutes(start), eMin = parseTimeToMinutes(end);
        entries.push({ start, end, seconds: (eMin - sMin) * 60 });
    });
    return entries;
}
// 時間帯どうしが重なっていないか確認する
function hasOverlappingRanges(entries) {
    const sorted = entries
        .map(e => ({ s: parseTimeToMinutes(e.start), e: parseTimeToMinutes(e.end) }))
        .sort((a, b) => a.s - b.s);
    for (let i = 1; i < sorted.length; i++) {
        if (sorted[i].s < sorted[i - 1].e) return true;
    }
    return false;
}
function updateStudyAddPreview() {
    const preview = document.getElementById('study-add-preview');
    const entries = readRangeRows(document.getElementById('study-add-range-rows'));
    if (!entries.length || entries.some(e => e === null)) { preview.textContent = ''; return; }
    if (entries.some(e => e.seconds <= 0)) { preview.textContent = '終了時刻は開始時刻より後にしてください'; return; }
    if (hasOverlappingRanges(entries)) { preview.textContent = '時間帯が重なっています'; return; }
    const total = entries.reduce((s, e) => s + e.seconds, 0);
    preview.textContent = entries.length > 1
        ? `合計 ${fmtDurationLabel(total)}（${entries.length}件の時間帯）`
        : `合計 ${fmtDurationLabel(total)}`;
}
// entries([{start,end,seconds}]) → laps配列＋ 合計秒数
function entriesToLapsAndTotal(entries) {
    const laps = entries.slice()
        .sort((a, b) => a.start.localeCompare(b.start))
        .reverse()
        .map(e => ({ start: e.start, end: e.end, duration: e.seconds }));
    const totalSeconds = entries.reduce((s, e) => s + e.seconds, 0);
    const earliestStart = entries.slice().sort((a, b) => a.start.localeCompare(b.start))[0].start;
    return { laps, totalSeconds, earliestStart };
}

let studyLoadToken = 0;      // 読み込みのたびに増やし、古い読み込み結果を捨てるための番号
let studyLoadedDate = null;  // 画面に表示中のタスクが属する日付

async function loadStudyTasksForDate() {
    const myToken = ++studyLoadToken;
    const dateStr = document.getElementById('studyEditDate').value;
    const listEl = document.getElementById('study-task-list');
    const emptyEl = document.getElementById('study-task-empty');
    const loadingEl = document.getElementById('study-task-loading');
    studyEditingId = null;
    listEl.innerHTML = '';
    emptyEl.classList.add('hidden');

    if (!dateStr) { loadingEl.textContent = '対象日を選んでください'; loadingEl.classList.remove('hidden'); studyTasksCache = []; return; }

    loadingEl.textContent = '読み込み中...';
    loadingEl.classList.remove('hidden');
    // 読み込みが固まって「読み込み中...」のまま戻ってこなくならないよう、
    // 一定時間で諦めてエラー表示に切り替えるタイムアウトを付ける
    const withTimeout = (promise, ms) => Promise.race([
        promise,
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))
    ]);
    try {
        const q = query(studyTasksCol(dateStr), orderBy('createdAt', 'asc'));
        let snap;
        try {
            snap = await withTimeout(getDocsFromServer(q), 12000);
        } catch (serverErr) {
            console.warn('getDocsFromServer failed/timed out, falling back to getDocs', serverErr);
            snap = await withTimeout(getDocs(q), 12000);
        }
        if (myToken !== studyLoadToken) return; // 読み込み中に日付が変わった → 古い結果は表示しない
        studyTasksCache = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        studyLoadedDate = dateStr;
    } catch (e) {
        if (myToken !== studyLoadToken) return;
        console.error('loadStudyTasksForDate error', e);
        loadingEl.innerHTML = '読み込みに失敗しました。<button type="button" id="study-task-retry-btn" class="underline font-extrabold">もう一度読み込む</button>';
        const retryBtn = document.getElementById('study-task-retry-btn');
        if (retryBtn) retryBtn.addEventListener('click', loadStudyTasksForDate);
        studyTasksCache = [];
        return;
    }
    loadingEl.classList.add('hidden');
    if (!studyTasksCache.length) { emptyEl.classList.remove('hidden'); return; }
    renderStudyTaskList();
}

function rangeSummaryForTask(t) {
    if (Array.isArray(t.laps) && t.laps.length) {
        return t.laps.slice().reverse().map(l => `${esc(l.start)}〜${esc(l.end)}`).join(' / ');
    }
    return t.startTime ? `${esc(t.startTime)}〜（時間帯未記録）` : '時間帯未記録';
}

function renderStudyTaskList() {
    const listEl = document.getElementById('study-task-list');
    listEl.innerHTML = studyTasksCache.map(t => {
        if (studyEditingId === t.id) return renderStudyEditRow(t);
        return `<div class="p-3.5 bg-slate-50 rounded-2xl border border-slate-100" data-task-row="${esc(t.id)}">
            <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                    <div class="flex items-center gap-1.5 mb-1">
                        <span class="px-2 py-0.5 text-[10px] font-bold rounded-full bg-white border border-slate-200 text-slate-500 shrink-0">${esc(t.tag || 'その他')}</span>
                        <span class="text-xs font-bold text-slate-900 truncate">${esc(t.name || '(無題)')}</span>
                    </div>
                    <p class="text-[11px] font-bold text-slate-400">${rangeSummaryForTask(t)} ・ 合計 ${fmtDurationLabel(t.elapsedSeconds || 0)}</p>
                </div>
                <div class="flex gap-1.5 shrink-0">
                    <button type="button" class="study-edit-btn px-3 py-2 bg-white hover:bg-slate-100 text-slate-500 font-bold rounded-xl border border-slate-200 transition-all text-[11px]" data-id="${esc(t.id)}">編集</button>
                    <button type="button" class="study-delete-btn px-3 py-2 bg-white hover:bg-red-50 text-red-400 font-bold rounded-xl border border-slate-200 transition-all text-[11px]" data-id="${esc(t.id)}">削除</button>
                </div>
            </div>
        </div>`;
    }).join('');
    listEl.querySelectorAll('.study-edit-btn').forEach(b => b.addEventListener('click', () => { studyEditingId = b.dataset.id; renderStudyTaskList(); }));
    listEl.querySelectorAll('.study-delete-btn').forEach(b => b.addEventListener('click', () => openStudyDeleteModal(b.dataset.id)));
    if (studyEditingId) wireStudyEditRow(studyEditingId);
}

function renderStudyEditRow(t) {
    const tagOptions = studyTags.map(tag => `<option value="${esc(tag)}"${tag === t.tag ? ' selected' : ''}>${esc(tag)}</option>`).join('');
    return `<div class="p-3.5 bg-white rounded-2xl border-2 border-slate-900" data-task-row="${esc(t.id)}">
        <input type="text" class="study-edit-name w-full mb-2 px-3 py-2.5 rounded-xl border-2 border-slate-100 bg-slate-50 font-bold text-sm focus:outline-none focus:border-slate-900" value="${esc(t.name || '')}">
        <select class="study-edit-tag w-full mb-2 px-3 py-2.5 rounded-xl border-2 border-slate-100 bg-slate-50 font-bold text-slate-700 text-sm appearance-none cursor-pointer">${tagOptions}</select>
        <div class="study-edit-range-rows space-y-2 mb-2"></div>
        <button type="button" class="study-edit-add-row-btn w-full py-2 mb-2 bg-slate-50 hover:bg-slate-100 text-slate-500 font-bold rounded-xl transition-all text-[11px]">＋ 時間帯を追加</button>
        <p class="study-edit-preview text-[11px] font-bold text-slate-400 text-center min-h-[16px] mb-2"></p>
        <div class="flex gap-2">
            <button type="button" class="study-edit-cancel-btn flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-500 font-bold rounded-xl transition-all text-[11px]">キャンセル</button>
            <button type="button" class="study-edit-save-btn flex-1 py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-xl transition-all text-[11px]">保存する</button>
        </div>
        <div class="study-edit-err text-[11px] font-bold text-red-500 mt-2 min-h-[16px] text-center"></div>
    </div>`;
}

function wireStudyEditRow(id) {
    const t = studyTasksCache.find(x => x.id === id);
    const row = document.querySelector(`[data-task-row="${CSS.escape(id)}"]`);
    if (!t || !row) return;
    const rowsContainer = row.querySelector('.study-edit-range-rows');
    const existing = (Array.isArray(t.laps) && t.laps.length)
        ? t.laps.slice().reverse().map(l => ({ start: l.start, end: l.end }))
        : [{ start: '', end: '' }];
    existing.forEach(pref => addStudyAddRow(rowsContainer, pref));
    // 追加した行にも change リスナーを付ける
    const updatePreview = () => {
        const preview = row.querySelector('.study-edit-preview');
        const entries = readRangeRows(rowsContainer);
        if (!entries.length || entries.some(e => e === null)) { preview.textContent = ''; return; }
        if (entries.some(e => e.seconds <= 0)) { preview.textContent = '終了時刻は開始時刻より後にしてください'; return; }
        if (hasOverlappingRanges(entries)) { preview.textContent = '時間帯が重なっています'; return; }
        const total = entries.reduce((s, e) => s + e.seconds, 0);
        preview.textContent = `合計 ${fmtDurationLabel(total)}`;
    };
    rowsContainer.querySelectorAll('input[type="time"]').forEach(inp => inp.addEventListener('change', updatePreview));
    updatePreview();

    row.querySelector('.study-edit-add-row-btn').addEventListener('click', () => {
        addStudyAddRow(rowsContainer, null);
        rowsContainer.lastElementChild.querySelectorAll('input[type="time"]').forEach(inp => inp.addEventListener('change', updatePreview));
    });
    row.querySelector('.study-edit-cancel-btn').addEventListener('click', () => { studyEditingId = null; renderStudyTaskList(); });
    row.querySelector('.study-edit-save-btn').addEventListener('click', async () => {
        const errEl = row.querySelector('.study-edit-err');
        errEl.textContent = '';
        const name = row.querySelector('.study-edit-name').value.trim();
        const tag = row.querySelector('.study-edit-tag').value;
        if (!name) { errEl.textContent = '内容を入力してください'; return; }
        const entries = readRangeRows(rowsContainer);
        if (!entries.length || entries.some(e => e === null)) { errEl.textContent = '開始・終了時刻を入力してください'; return; }
        if (entries.some(e => e.seconds <= 0)) { errEl.textContent = '終了時刻は開始時刻より後にしてください'; return; }
        if (hasOverlappingRanges(entries)) { errEl.textContent = '時間帯が重なっています。重ならないように修正してください'; return; }

        const { laps, totalSeconds, earliestStart } = entriesToLapsAndTotal(entries);
        const btn = row.querySelector('.study-edit-save-btn');
        btn.disabled = true;
        try {
            const dateStr = studyLoadedDate || document.getElementById('studyEditDate').value;
            await updateDoc(studyTaskDocRef(dateStr, id), {
                name, tag, startTime: earliestStart, elapsedSeconds: totalSeconds,
                isRunning: false, sessionStartTime: null, preSessionElapsed: 0, laps
            });
            showToast('保存しました');
            studyEditingId = null;
            await loadStudyTasksForDate();
        } catch (e) {
            console.error('study edit save error', e);
            errEl.textContent = '保存に失敗しました';
        } finally {
            btn.disabled = false;
        }
    });
}

function openStudyDeleteModal(id) {
    const t = studyTasksCache.find(x => x.id === id);
    studyDeleteTargetId = id;
    document.getElementById('study-delete-target-label').textContent = t ? `「${t.name || '(無題)'}」を削除します。この操作は取り消せません。` : 'この操作は取り消せません。';
    document.getElementById('studyDeleteModal').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
}
function closeStudyDeleteModal() {
    document.getElementById('studyDeleteModal').classList.add('hidden');
    document.body.style.overflow = '';
    studyDeleteTargetId = null;
}
async function confirmStudyDelete() {
    if (!studyDeleteTargetId) return;
    const dateStr = studyLoadedDate || document.getElementById('studyEditDate').value;
    try {
        await deleteDoc(studyTaskDocRef(dateStr, studyDeleteTargetId));
        showToast('削除しました');
        closeStudyDeleteModal();
        await loadStudyTasksForDate();
    } catch (e) {
        console.error('confirmStudyDelete error', e);
        showToast('削除に失敗しました');
    }
}

async function addStudyTask() {
    const errEl = document.getElementById('study-add-err');
    errEl.textContent = '';
    const dateStr = document.getElementById('studyEditDate').value;
    if (!dateStr) { errEl.textContent = '対象日を選んでください'; return; }
    const name = document.getElementById('studyNameInput').value.trim();
    if (!name) { errEl.textContent = '学習内容を入力してください'; return; }
    const tag = document.getElementById('studyTagInput').value;
    const entries = readRangeRows(document.getElementById('study-add-range-rows'));
    if (!entries.length || entries.some(e => e === null)) { errEl.textContent = '開始・終了時刻を入力してください'; return; }
    if (entries.some(e => e.seconds <= 0)) { errEl.textContent = '終了時刻は開始時刻より後にしてください'; return; }
    if (hasOverlappingRanges(entries)) { errEl.textContent = '時間帯が重なっています。重ならないように修正してください'; return; }

    const { laps, totalSeconds, earliestStart } = entriesToLapsAndTotal(entries);
    const btn = document.getElementById('study-add-btn');
    btn.disabled = true;
    try {
        await setDoc(doc(db, 'users', currentUser.uid, 'days', dateStr), {}, { merge: true });
        await addDoc(studyTasksCol(dateStr), {
            name, tag, startTime: earliestStart, elapsedSeconds: totalSeconds,
            isRunning: false, sessionStartTime: null, preSessionElapsed: 0, laps, createdAt: Date.now()
        });
        showToast('追加しました');
        document.getElementById('studyNameInput').value = '';
        buildStudyAddRows();
        updateStudyAddPreview();
        await loadStudyTasksForDate();
    } catch (e) {
        console.error('addStudyTask error', e);
        errEl.textContent = '追加に失敗しました';
    } finally {
        btn.disabled = false;
    }
}

function initStudyEditor() {
    loadStudyTags();
    buildStudyAddRows();
    const today = new Date();
    document.getElementById('studyEditDate').value = fmtDate(today);
    document.getElementById('studyEditDate').addEventListener('change', loadStudyTasksForDate);
    document.getElementById('study-add-range-row-btn').addEventListener('click', () => addStudyAddRow());
    document.getElementById('study-add-btn').addEventListener('click', addStudyTask);
    document.getElementById('study-delete-cancel-btn').addEventListener('click', closeStudyDeleteModal);
    document.getElementById('study-delete-confirm-btn').addEventListener('click', confirmStudyDelete);
    document.getElementById('studyDeleteModal').addEventListener('click', (ev) => { if (ev.target.id === 'studyDeleteModal') closeStudyDeleteModal(); });
    loadStudyTasksForDate();
}

function initTool() {
    document.querySelectorAll('.rand-day-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const day = parseInt(btn.dataset.day);
            if (randWeekendDays.has(day)) randWeekendDays.delete(day);
            else randWeekendDays.add(day);
            renderRandWeekendDayButtons();
        });
    });
    document.querySelectorAll('.rand-filter-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            randDayFilter = btn.dataset.filter;
            refreshRangeInputs();
        });
    });
    document.querySelectorAll('.rand-field-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const k = btn.dataset.fieldChip;
            if (randFields.has(k)) randFields.delete(k); else randFields.add(k);
            refreshRangeInputs();
        });
    });
    document.getElementById('rand-tab-weekday').addEventListener('click', () => setRandTab('weekday'));
    document.getElementById('rand-tab-weekend').addEventListener('click', () => setRandTab('weekend'));
    document.getElementById('rand-generate-btn').addEventListener('click', generateRandomLifeLog);
    document.getElementById('rand-apply-btn').addEventListener('click', applyRandomLifeLog);
    renderRandWeekendDayButtons();
    refreshRangeInputs();
}
