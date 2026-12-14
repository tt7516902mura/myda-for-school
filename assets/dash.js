import { initializeApp }    from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getAuth, signOut, onAuthStateChanged, deleteUser, reauthenticateWithCredential, EmailAuthProvider } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import { getFirestore, initializeFirestore, persistentLocalCache, persistentMultipleTabManager, writeBatch, serverTimestamp, collection, addDoc, updateDoc, deleteDoc, doc, getDoc, getDocFromServer, setDoc, query, orderBy, where, onSnapshot, getDocs, getDocsFromServer } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

import { firebaseConfig } from "/assets/firebase-config.js";
const app  = initializeApp(firebaseConfig);
const auth = getAuth(app);
// オフラインでも記録・閲覧できるよう、端末内にキャッシュを持つ。
// 使えない環境では従来どおりのメモリキャッシュに戻す。
let db;
try {
    db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
} catch (e) {
    console.warn('永続キャッシュを使えないため、メモリキャッシュで動作します', e);
    db = getFirestore(app);
}

/* ── Constants ── */
const DEFAULT_TAG_CONFIG = {
    '国語': { text:'text-red-600',    bar:'bg-red-500',    hex:'#ef4444', bg:'bg-red-50'    },
    '数学': { text:'text-blue-600',   bar:'bg-blue-500',   hex:'#3b82f6', bg:'bg-blue-50'   },
    '英語': { text:'text-green-600',  bar:'bg-green-500',  hex:'#22c55e', bg:'bg-green-50'  },
    '社会': { text:'text-orange-600', bar:'bg-orange-500', hex:'#f97316', bg:'bg-orange-50' },
    '理科': { text:'text-purple-600', bar:'bg-purple-500', hex:'#a855f7', bg:'bg-purple-50' },
    'その他':{ text:'text-slate-600',  bar:'bg-slate-400',  hex:'#94a3b8', bg:'bg-slate-50'  }
};
// カスタム科目用カラーパレット
const CUSTOM_COLORS = [
    { text:'text-pink-600',    bar:'bg-pink-500',    hex:'#ec4899', bg:'bg-pink-50'    },
    { text:'text-cyan-600',    bar:'bg-cyan-500',    hex:'#06b6d4', bg:'bg-cyan-50'    },
    { text:'text-yellow-600',  bar:'bg-yellow-500',  hex:'#eab308', bg:'bg-yellow-50'  },
    { text:'text-indigo-600',  bar:'bg-indigo-500',  hex:'#6366f1', bg:'bg-indigo-50'  },
    { text:'text-teal-600',    bar:'bg-teal-500',    hex:'#14b8a6', bg:'bg-teal-50'    },
    { text:'text-rose-600',    bar:'bg-rose-500',    hex:'#f43f5e', bg:'bg-rose-50'    },
    { text:'text-amber-600',   bar:'bg-amber-500',   hex:'#f59e0b', bg:'bg-amber-50'   },
    { text:'text-lime-600',    bar:'bg-lime-500',    hex:'#84cc16', bg:'bg-lime-50'    },
];
// 科目名が __proto__ や constructor でも安全なように、プロトタイプを持たないオブジェクトにする
let TAG_CONFIG = Object.assign(Object.create(null), DEFAULT_TAG_CONFIG);
let TAGS = Object.keys(TAG_CONFIG);
const DEFAULT_TAGS = Object.keys(DEFAULT_TAG_CONFIG);

/* ── State ── */
let currentUser  = null;
let tasks        = [];
let currentFilter = 'すべて';
let taskUnsub    = null;
let calYear, calMonth;
let historyCache = {};
let historyLifeCache = {}; // 生活ログキャッシュ
let selectedCalDate = null;
let syncTimer;

/* ── Auth gate ── */
onAuthStateChanged(auth, user => {
    if (!user) { location.href = '../index.html'; return; }
    if (!user.emailVerified) {
        // 未認証ユーザーはログイン画面に戻す
        location.href = '../index.html';
        return;
    }
    currentUser = user;
    // 先生と校長は学習ログではなく管理パネルへ
    redirectIfTeacher(user).then(moved => { if (!moved) initApp(); });
});

async function redirectIfTeacher(user) {
    try {
        const s = await getDoc(doc(db, 'staff', (user.email || '').toLowerCase()));
        if (s.exists()) { location.replace('/teacher/index.html'); return true; }
    } catch (e) { console.warn('staff check skipped', e); }
    return false;
}

async function initApp() {
    const now = new Date();
    document.getElementById('dateDisplay').innerText =
        now.toLocaleDateString('ja-JP', { month:'short', day:'numeric', weekday:'short' });
    const today = new Date();
    calYear  = today.getFullYear();
    calMonth = today.getMonth();
    buildFilterBar();
    renderSummary();
    await loadCustomSubjects();
    buildTimeSelects();
    subscribeToday();
    subscribeLifeLog();
    initLifeFormDirtyWatch();
    await loadUserProfile();
    subscribeFeedback();
    subscribeTodos();
    renderSubjectList();
    await loadTaskTemplates();
    renderTemplates();

    if (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
        (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1)) {
        const s = document.createElement('style');
        s.textContent = '.font-extrabold,.font-black{font-weight:600!important}.font-bold{font-weight:500!important}';
        document.head.appendChild(s);
    }
}

/* ── User profile (nickname) ── */
// 管理者判定は Firestore の users/{uid} ドキュメントの isAdmin フィールドで行います。
// 管理者にしたいユーザーの Firestore ドキュメントに
// 手動で { isAdmin: true } を追加してください。
// コード上にメールアドレスを書く必要はありません。
let isAdmin = false;
let myNickname = '';

async function loadUserProfile() {
    try {
        const userDocRef = doc(db, 'users', currentUser.uid);
        const snap = await getDoc(userDocRef);
        const data = snap.exists() ? snap.data() : {};
        const nickname = data.nickname || '';
        const email = currentUser.email || '';
        isAdmin = data.isAdmin === true;
        myNickname = nickname;

        // ヘッダーのユーザーバッジ
        const badge = document.getElementById('user-badge');
        badge.textContent = nickname || email;
        badge.classList.remove('hidden');

        // アカウントページ
        const displayName = nickname || email;
        document.getElementById('account-display-name').textContent = displayName;
        document.getElementById('account-email').textContent = email;
        document.getElementById('nicknameInput').value = nickname;

        // アバター頭文字
        const avatarChar = (nickname || email || '?')[0].toUpperCase();
        document.getElementById('account-avatar').textContent = avatarChar;

        // テーマ設定をFirestoreから読み込み、localStorageに同期
        const savedDarkPref = data.darkPref;
        if (savedDarkPref) {
            localStorage.setItem('darkPref', savedDarkPref);
        }
        syncDarkToggle();
    } catch(e) {
        console.error('loadUserProfile error', e);
    }
}

/* ── Life log ── */
let lifeUnsub = null;
let lifeFormDirty = false;

function buildTimeSelects() {
    ['lifeWakeH','lifeSleepH'].forEach(id => {
        const el = document.getElementById(id); if (!el) return;
        el.innerHTML = '<option value="">--</option>' +
            Array.from({length:24},(_,i)=>i).map(h=>`<option value="${String(h).padStart(2,'0')}">${String(h).padStart(2,'0')}</option>`).join('');
    });
    ['lifeWakeM','lifeSleepM'].forEach(id => {
        const el = document.getElementById(id); if (!el) return;
        el.innerHTML = '<option value="">--</option>' +
            Array.from({length:60},(_,i)=>i).map(m=>`<option value="${String(m).padStart(2,'0')}">${String(m).padStart(2,'0')}</option>`).join('');
    });
    buildScreenTimeSelects('lifeScreenH','lifeScreenM');
}

// スクリーンタイムの時・分セレクトを生成
function buildScreenTimeSelects(hId, mId) {
    const hEl = document.getElementById(hId);
    const mEl = document.getElementById(mId);
    if (hEl) hEl.innerHTML = '<option value="">--</option>' +
        Array.from({length:24},(_,i)=>i).map(h=>`<option value="${h}">${h}</option>`).join('');
    if (mEl) mEl.innerHTML = '<option value="">--</option>' +
        Array.from({length:60},(_,i)=>i).map(m=>`<option value="${m}">${String(m).padStart(2,'0')}</option>`).join('');
}

function setScreenTimeSelects(hId, mId, totalMinutes) {
    const hEl = document.getElementById(hId);
    const mEl = document.getElementById(mId);
    if (totalMinutes == null) {
        if (hEl) hEl.value = '';
        if (mEl) mEl.value = '';
        return;
    }
    if (hEl) hEl.value = Math.floor(totalMinutes / 60);
    if (mEl) mEl.value = totalMinutes % 60;
}

function getScreenTimeMinutes(hId, mId) {
    const hRaw = document.getElementById(hId)?.value;
    const mRaw = document.getElementById(mId)?.value;
    // 時・分がどちらも未選択なら「未入力」として null を返す
    if (hRaw === '' && mRaw === '') return null;
    const h = parseInt(hRaw);
    const m = parseInt(mRaw);
    return (isNaN(h) ? 0 : h) * 60 + (isNaN(m) ? 0 : m);
}

function setTimeSelects(prefix, timeStr) {
    const parts = (timeStr || '').split(':');
    const h = parts[0] || ''; const m = parts[1] || '';
    const hEl = document.getElementById(prefix+'H');
    const mEl = document.getElementById(prefix+'M');
    if (hEl) hEl.value = h;
    if (mEl) mEl.value = m;
}

function getTimeFromSelects(prefix) {
    const h = document.getElementById(prefix+'H')?.value || '';
    const m = document.getElementById(prefix+'M')?.value || '';
    if (!h || !m) return null;
    return `${h}:${m}`;
}

function subscribeLifeLog() {
    if (lifeUnsub) lifeUnsub();
    const dayRef = doc(db, 'users', currentUser.uid, 'days', todayStr());
    lifeUnsub = onSnapshot(dayRef, snap => {
        if (lifeFormDirty) return;
        if (snap.exists()) {
            const data = snap.data();
            setTimeSelects('lifeWake',  data.wakeTime  || '');
            setTimeSelects('lifeSleep', data.sleepTime || '');
            setScreenTimeSelects('lifeScreenH','lifeScreenM', data.screenTime);
        } else {
            setTimeSelects('lifeWake',  '');
            setTimeSelects('lifeSleep', '');
            setScreenTimeSelects('lifeScreenH','lifeScreenM', null);
        }
    }, err => { console.error('subscribeLifeLog error', err); });
}

function initLifeFormDirtyWatch() {
    ['lifeWakeH','lifeWakeM','lifeSleepH','lifeSleepM','lifeScreenH','lifeScreenM'].forEach(id => {
        const el = document.getElementById(id); if (!el) return;
        el.addEventListener('focus',  () => { lifeFormDirty = true; });
        el.addEventListener('blur',   () => { lifeFormDirty = false; });
        el.addEventListener('change', () => { lifeFormDirty = true; });
    });
}

/* ── Helpers ── */
// 画面に出す文字列は必ずこれを通す。属性値にも使える
function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
// 標準の confirm() の代わりに使う確認ダイアログ。true / false を返す Promise。
function askConfirm(message, okLabel = '削除する') {
    return new Promise(resolve => {
        const prev = document.activeElement;
        const wrap = document.createElement('div');
        wrap.className = 'fixed inset-0 z-[300] flex items-center justify-center p-6 bg-slate-900/50';
        wrap.setAttribute('role', 'alertdialog');
        wrap.setAttribute('aria-modal', 'true');
        wrap.setAttribute('aria-label', message);
        const box = document.createElement('div');
        box.className = 'w-full max-w-xs bg-white rounded-3xl p-6 shadow-2xl';
        const msg = document.createElement('p');
        msg.className = 'text-sm font-bold text-slate-800 mb-5 whitespace-pre-wrap break-words';
        msg.textContent = message;
        const row = document.createElement('div');
        row.className = 'flex gap-2';
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'flex-1 py-3 bg-slate-100 text-slate-600 font-bold rounded-2xl text-xs';
        cancel.textContent = 'キャンセル';
        const ok = document.createElement('button');
        ok.type = 'button';
        ok.className = 'flex-1 py-3 bg-red-500 text-white font-bold rounded-2xl text-xs';
        ok.textContent = okLabel;
        row.append(cancel, ok);
        box.append(msg, row);
        wrap.append(box);
        const finish = (v) => {
            document.removeEventListener('keydown', onKey, true);
            wrap.remove();
            if (prev && typeof prev.focus === 'function') prev.focus();
            resolve(v);
        };
        const onKey = (e) => {
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
            else if (e.key === 'Tab') {   // フォーカスをダイアログ内に留める
                e.preventDefault();
                (document.activeElement === cancel ? ok : cancel).focus();
            }
        };
        document.addEventListener('keydown', onKey, true);
        wrap.addEventListener('click', e => { if (e.target === wrap) finish(false); });
        cancel.addEventListener('click', () => finish(false));
        ok.addEventListener('click', () => finish(true));
        document.body.append(wrap);
        cancel.focus();
    });
}
function todayStr() {
    const now = new Date();
    if (now.getHours() < 4) now.setDate(now.getDate() - 1);
    return fmtDate(now);
}
function fmtDate(d) {
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
function fmtTime(sec) {
    const s = Math.max(0, Math.floor(sec));
    return [Math.floor(s/3600), Math.floor((s%3600)/60), s%60].map(v=>String(v).padStart(2,'0')).join(':');
}
function fmtHM(sec) {
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s/3600), m = Math.floor((s%3600)/60);
    const totalMin = Math.floor(s/60);
    return h > 0 ? `${h}h ${m}m (${totalMin}m)` : `${m}m`;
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
function tasksCol(dateStr) { return collection(db,'users',currentUser.uid,'days',dateStr,'tasks'); }
function taskDocRef(dateStr,id) { return doc(db,'users',currentUser.uid,'days',dateStr,'tasks',id); }

/* ── Sync UI ── */
function setSyncState(state) {
    const wrap = document.getElementById('sync-wrap');
    const txt  = document.getElementById('sync-txt');
    wrap.className = 'flex items-center gap-1.5 text-[10px] font-bold text-slate-400 sync-' + state;
    txt.textContent = {syncing:'同期中',ok:'同期済み',err:'エラー'}[state]||'';
    clearTimeout(syncTimer);
    if (state==='ok') syncTimer = setTimeout(()=>{ txt.textContent=''; },2500);
}

/* ── Realtime today ── */
// いま画面に表示しているタスクの日付。
// 計測の開始・停止・削除は必ずこの日付のドキュメントに対して行う
let tasksDate = null;

function subscribeToday() {
    if (taskUnsub) taskUnsub();
    tasks.forEach(t => { if (t.intervalId) clearInterval(t.intervalId); });
    tasks = [];
    const subDate = todayStr();
    tasksDate = subDate;
    setSyncState('syncing');
    taskUnsub = onSnapshot(
        query(tasksCol(subDate), orderBy('createdAt','asc')),
        snap => {
            if (subDate !== tasksDate) return; // 古い購読の結果は無視
            const newTasks = snap.docs.map(d => {
                const existing = tasks.find(t => t.id===d.id);
                return { ...d.data(), id:d.id, intervalId: existing?.intervalId ?? null };
            });
            newTasks.forEach(task => {
                if (task.isRunning && !task.intervalId && task.sessionStartTime) {
                    task.elapsedSeconds = task.preSessionElapsed + (Date.now()-task.sessionStartTime)/1000;
                    startTaskInterval(task);
                }
            });
            tasks = newTasks;
            historyCache[subDate] = tasks;
            renderAll();
            setSyncState('ok');
        },
        err => { console.error(err); setSyncState('err'); }
    );
}

// 4時を過ぎて日付が変わったら、表示するタスクと生活ログを新しい日に切り替える。
// 計測中のタスクがあるあいだは切り替えない
function checkDayRollover() {
    if (!currentUser || !tasksDate || deletingAccount) return;
    if (todayStr() === tasksDate) return;
    if (tasks.some(t => t.isRunning)) return;
    subscribeToday();
    subscribeLifeLog();
}
setInterval(checkDayRollover, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkDayRollover(); });

/* ── Timer ── */
function startTaskInterval(task) {
    if (task.intervalId) clearInterval(task.intervalId);
    task.intervalId = setInterval(() => {
        task.elapsedSeconds = task.preSessionElapsed + (Date.now()-task.sessionStartTime)/1000;
        const el = document.getElementById('display-'+task.id);
        if (el) el.innerText = fmtTime(task.elapsedSeconds);
        updateSummaryLive();
    }, 250);
}

/* ── Render ── */
function renderAll() { renderSummary(); renderTasks(); }

function renderSummary() {
    const c = document.getElementById('summaryContainer'); if (!c) return;
    c.innerHTML = TAGS.map(tag => `
        <div class="bg-slate-50 p-4 rounded-2xl border border-slate-100">
            <div class="flex justify-between items-center mb-2">
                <span class="text-[10px] font-extrabold ${TAG_CONFIG[tag].text} uppercase tracking-widest">${esc(tag)}</span>
                <span id="summary-time-${esc(tag)}" class="text-xs font-bold text-slate-900">00:00:00</span>
            </div>
            <div class="w-full bg-slate-200 h-1.5 rounded-full overflow-hidden">
                <div id="summary-bar-${esc(tag)}" class="h-full ${TAG_CONFIG[tag].bar} rounded-full" style="width:0%;transition:width 0.4s ease;"></div>
            </div>
        </div>
    `).join('');
    updateSummaryLive();
}

function updateSummaryLive() {
    let grand = 0;
    const totals = {};
    TAGS.forEach(t => totals[t]=0);
    tasks.forEach(t => { if(totals[t.tag]!==undefined) totals[t.tag]+=t.elapsedSeconds; grand+=t.elapsedSeconds; });
    const td = document.getElementById('totalDisplay');
    if (td) td.textContent = fmtTime(grand);
    TAGS.forEach(tag => {
        const te = document.getElementById('summary-time-'+tag);
        const be = document.getElementById('summary-bar-'+tag);
        if (te) te.textContent = fmtTime(totals[tag]);
        if (be) be.style.width = (grand>0?(totals[tag]/grand)*100:0)+'%';
    });
}

function buildFilterBar() {
    const bar = document.getElementById('filterBar'); if (!bar) return;
    bar.innerHTML = '';
    ['すべて',...TAGS].forEach(tag => {
        const btn = document.createElement('button');
        btn.className = 'px-5 py-2 rounded-full text-xs font-bold transition-all whitespace-nowrap border ' +
            (currentFilter===tag ? 'bg-slate-900 text-white border-slate-900':'bg-white text-slate-500 border-slate-100');
        btn.textContent = tag;
        btn.onclick = () => { currentFilter=tag; buildFilterBar(); renderTasks(); };
        bar.appendChild(btn);
    });
}

function renderTasks() {
    const list  = document.getElementById('taskList');
    const empty = document.getElementById('emptyMessage');
    if (!list||!empty) return;
    const filtered = currentFilter==='すべて' ? tasks : tasks.filter(t=>t.tag===currentFilter);
    if (!filtered.length) { list.innerHTML=''; empty.classList.remove('hidden'); return; }
    empty.classList.add('hidden');
    list.innerHTML = filtered.map(task => {
        const cfg = TAG_CONFIG[task.tag]||TAG_CONFIG['その他'];
        return `
            <div class="stopwatch-card bg-white rounded-2xl border-2 border-slate-100 overflow-hidden ${task.isRunning?'active-glow':''}">
                <div class="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div class="flex-1 min-w-0">
                        <div class="flex items-center gap-2 mb-1">
                            <span class="px-2 py-0.5 text-[9px] font-bold rounded-full ${cfg.bg} ${cfg.text}">${esc(task.tag)}</span>
                            <h3 class="font-bold text-slate-800 text-sm truncate">${esc(task.name)}</h3>
                        </div>
                        <div class="text-[10px] font-bold text-slate-400">作成: ${esc(task.startTime)}</div>
                    </div>
                    <div class="flex items-center justify-between sm:justify-end gap-4 border-t sm:border-0 border-slate-50 pt-3 sm:pt-0">
                        <div id="display-${esc(task.id)}" class="font-bold text-2xl text-slate-900 tracking-tight min-w-[90px]">${fmtTime(task.elapsedSeconds)}</div>
                        <div class="flex gap-2">
                            <button type="button" class="task-toggle-btn px-5 py-2.5 text-xs font-extrabold rounded-xl text-white transition-all ${task.isRunning?'bg-red-500 hover:bg-red-600':'bg-slate-900 hover:bg-slate-800'}" data-id="${esc(task.id)}">
                                ${task.isRunning?'停止':'開始'}
                            </button>
                            <button aria-label="この記録をリセット" type="button" class="task-reset-btn p-2.5 bg-slate-50 text-slate-300 hover:text-slate-600 rounded-xl transition-all" data-id="${esc(task.id)}">
                                <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="3" viewBox="0 0 24 24"><path d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/></svg>
                            </button>
                            <button aria-label="この記録を削除" type="button" class="task-delete-btn p-2.5 bg-slate-50 text-slate-200 hover:text-red-500 rounded-xl transition-all" data-id="${esc(task.id)}">
                                <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="3" viewBox="0 0 24 24"><path d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
                            </button>
                        </div>
                    </div>
                </div>
                ${task.laps&&task.laps.length?`
                    <div class="bg-slate-50/50 px-5 py-3 border-t border-slate-50 max-h-24 overflow-y-auto no-scrollbar">
                        ${task.laps.map(lap=>`
                            <div class="flex justify-between text-[10px] font-bold text-slate-400 mb-1 last:mb-0">
                                <span>${esc(lap.start)} - ${esc(lap.end)}</span>
                                <span class="text-slate-600">+${fmtTime(lap.duration)}</span>
                            </div>
                        `).join('')}
                    </div>
                `:''}
            </div>
        `;
    }).join('');
    list.querySelectorAll('.task-toggle-btn').forEach(b => b.addEventListener('click', () => toggleTask(b.dataset.id)));
    list.querySelectorAll('.task-reset-btn').forEach(b => b.addEventListener('click', () => resetTask(b.dataset.id)));
    list.querySelectorAll('.task-delete-btn').forEach(b => b.addEventListener('click', () => deleteTask(b.dataset.id)));
}

/* ── Calendar ── */
async function loadMonthHistory() {
    if (!currentUser) return;
    const daysInMonth = new Date(calYear, calMonth+1, 0).getDate();
    const promises = [];
    let failed = 0; // 読み込みに失敗した件数
    for (let d = 1; d <= daysInMonth; d++) {
        const ds = `${calYear}-${String(calMonth+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
        if (historyCache[ds] !== undefined) continue;
        promises.push(
            getDocs(collection(db,'users',currentUser.uid,'days',ds,'tasks'))
                .then(snap => { historyCache[ds] = snap.docs.map(d=>d.data()); })
                .catch(e => { failed++; console.error('loadMonthHistory tasks', ds, e); })
        );
        // 生活ログも取得
        if (historyLifeCache[ds] === undefined) {
            promises.push(
                getDoc(doc(db,'users',currentUser.uid,'days',ds))
                    .then(snap => { historyLifeCache[ds] = snap.exists() ? snap.data() : {}; })
                    .catch(e => { failed++; console.error('loadMonthHistory life', ds, e); })
            );
        }
    }
    await Promise.all(promises);
    renderCalendar();
    renderMonthSummary();
    if (failed) showToast('一部の記録を読み込めませんでした。もう一度開くと再読み込みします');
}

function renderCalendar() {
    const grid  = document.getElementById('cal-grid');
    const label = document.getElementById('cal-month-label');
    if (!grid||!label) return;
    label.textContent = `${calYear}年 ${calMonth+1}月`;

    const todayS   = fmtDate(new Date());
    const firstDay = new Date(calYear, calMonth, 1).getDay();
    const daysInM  = new Date(calYear, calMonth+1, 0).getDate();

    let maxSec = 0;
    for (let d=1; d<=daysInM; d++) {
        const ds = `${calYear}-${String(calMonth+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
        const total = (historyCache[ds]||[]).reduce((s,t)=>s+t.elapsedSeconds,0);
        if (total > maxSec) maxSec = total;
    }

    grid.innerHTML = '';
    for (let i=0; i<firstDay; i++) {
        const blank = document.createElement('div');
        blank.className = 'cal-day other-month';
        grid.appendChild(blank);
    }
    for (let d=1; d<=daysInM; d++) {
        const ds = `${calYear}-${String(calMonth+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
        const dayTasks = historyCache[ds]||[];
        const totalSec = dayTasks.reduce((s,t)=>s+t.elapsedSeconds,0);
        const isToday  = ds===todayS;
        const isSelected = ds===selectedCalDate;
        const hasData  = totalSec>0;

        const subTotals = {};
        TAGS.forEach(t=>subTotals[t]=0);
        dayTasks.forEach(t=>{ if(subTotals[t.tag]!==undefined) subTotals[t.tag]+=t.elapsedSeconds; });

        const barsHtml = hasData
            ? `<div class="cal-bar-wrap">${TAGS.filter(t=>subTotals[t]>0).map(t=>{
                const h = Math.max(3, Math.round((subTotals[t]/maxSec)*12));
                return `<div class="cal-bar" style="background:${TAG_CONFIG[t].hex};height:${h}px"></div>`;
              }).join('')}</div>` : '';
        const totalLabel = hasData
            ? `<div class="cal-total">${Math.floor(totalSec/3600)>0?Math.floor(totalSec/3600)+'h':Math.floor((totalSec%3600)/60)+'m'}</div>` : '';

        const cell = document.createElement('div');
        cell.className = `cal-day ${isToday?'today':''} ${hasData&&!isToday?'has-data':''} ${isSelected?'selected':''}`;
        cell.innerHTML = `<span style="font-size:11px;font-weight:${isToday?'800':'700'};line-height:1;">${d}</span>${barsHtml}${totalLabel}`;
        cell.addEventListener('click', ()=>showDayDetail(ds));
        grid.appendChild(cell);
    }
}

function renderMonthSummary() {
    const totalEl = document.getElementById('month-total');
    const barsEl  = document.getElementById('month-subject-bars');
    if (!totalEl||!barsEl) return;

    const daysInM = new Date(calYear,calMonth+1,0).getDate();
    let grand = 0;
    const sub = {};
    TAGS.forEach(t=>sub[t]=0);
    for (let d=1; d<=daysInM; d++) {
        const ds = `${calYear}-${String(calMonth+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
        (historyCache[ds]||[]).forEach(t=>{ if(sub[t.tag]!==undefined) sub[t.tag]+=t.elapsedSeconds; grand+=t.elapsedSeconds; });
    }
    totalEl.textContent = fmtHM(grand);
    barsEl.innerHTML = TAGS.filter(t=>sub[t]>0).map(tag=>{
        const pct = grand>0?(sub[tag]/grand)*100:0;
        return `
            <div class="flex items-center gap-3">
                <span class="text-[10px] font-bold ${TAG_CONFIG[tag].text} w-8 text-right shrink-0">${esc(tag)}</span>
                <div class="flex-1 bg-slate-100 h-2 rounded-full overflow-hidden">
                    <div class="h-full ${TAG_CONFIG[tag].bar} rounded-full" style="width:${pct.toFixed(1)}%;transition:width 0.5s ease;"></div>
                </div>
                <span class="text-[10px] font-bold text-slate-500 w-12 shrink-0">${fmtHM(sub[tag])}</span>
            </div>`;
    }).join('') || '<p class="text-xs font-bold text-slate-300 text-center py-2">この月はデータがありません</p>';
}

async function showDayDetail(dateStr) {
    selectedCalDate = dateStr;
    renderCalendar();
    const panel    = document.getElementById('detail-panel');
    const dayTasks = historyCache[dateStr]||[];
    const totalSec = dayTasks.reduce((s,t)=>s+t.elapsedSeconds,0);
    const [y,m,d]  = dateStr.split('-').map(Number);
    document.getElementById('detail-date').textContent =
        new Date(y,m-1,d).toLocaleDateString('ja-JP',{year:'numeric',month:'long',day:'numeric',weekday:'short'});
    document.getElementById('detail-total').textContent = '合計 ' + fmtHM(totalSec);

    // 生活記録セクション
    let lifeData = historyLifeCache[dateStr];
    let emptyLabel = '未記録';
    if (lifeData === undefined) {
        try {
            const snap = await getDoc(doc(db,'users',currentUser.uid,'days',dateStr));
            lifeData = snap.exists() ? snap.data() : {};
            historyLifeCache[dateStr] = lifeData;
        } catch(e) {
            console.error('showDayDetail life', e);
            lifeData = {};
            emptyLabel = '読み込めませんでした'; // 失敗を「未記録」と取り違えないようにする
        }
    }
    if (selectedCalDate !== dateStr) return; // 読み込み中に別の日を選んだ場合は古い結果を表示しない
    const lifeContent = document.getElementById('detail-life-content');
    const wakeVal  = lifeData.wakeTime  || null;
    const sleepVal = lifeData.sleepTime || null;
    const screenVal = lifeData.screenTime != null ? lifeData.screenTime : null;
    lifeContent.innerHTML = `
        <div class="flex items-center gap-2">
            <span class="text-[10px] font-extrabold text-slate-400 uppercase tracking-widest">起床</span>
            <span class="text-sm font-bold text-slate-700">${esc(wakeVal || emptyLabel)}</span>
        </div>
        <div class="flex items-center gap-2">
            <span class="text-[10px] font-extrabold text-slate-400 uppercase tracking-widest">就寝</span>
            <span class="text-sm font-bold text-slate-700">${esc(sleepVal || emptyLabel)}</span>
        </div>
        <div class="flex items-center gap-2">
            <span class="text-[10px] font-extrabold text-slate-400 uppercase tracking-widest">スクリーン</span>
            <span class="text-sm font-bold text-slate-700">${screenVal !== null ? esc(fmtScreenTime(screenVal)) : emptyLabel}</span>
        </div>
    `;

    const sub = {};
    TAGS.forEach(t=>sub[t]=0);
    dayTasks.forEach(t=>{ if(sub[t.tag]!==undefined) sub[t.tag]+=t.elapsedSeconds; });

    document.getElementById('detail-subject-bars').innerHTML =
        (totalSec > 0 ? TAGS.filter(t=>sub[t]>0).map(tag=>{
            const pct = totalSec>0?(sub[tag]/totalSec)*100:0;
            return `<div class="flex items-center gap-3">
                <span class="text-[10px] font-bold ${TAG_CONFIG[tag].text} w-8 text-right shrink-0">${esc(tag)}</span>
                <div class="flex-1 bg-slate-100 h-2 rounded-full overflow-hidden">
                    <div class="h-full ${TAG_CONFIG[tag].bar} rounded-full" style="width:${pct.toFixed(1)}%;"></div>
                </div>
                <span class="text-[10px] font-bold text-slate-500 w-12 shrink-0">${fmtHM(sub[tag])}</span>
            </div>`;
        }).join('') : '<p class="text-xs font-bold text-slate-300 text-center py-2">この日はまだ記録がありません</p>');

    document.getElementById('detail-task-list').innerHTML =
        !dayTasks.length
            ? '<p class="text-xs font-bold text-slate-300 text-center py-4">記録なし</p>'
            : [...dayTasks].sort((a,b)=>b.elapsedSeconds-a.elapsedSeconds).map(t=>{
                const cfg = TAG_CONFIG[t.tag]||TAG_CONFIG['その他'];
                const lapsHtml = (t.laps && t.laps.length)
                    ? `<div class="mt-2 flex flex-wrap gap-1.5">
                        ${[...t.laps].reverse().map(lap=>
                            `<span class="text-[10px] font-bold text-slate-400 bg-slate-100 px-2 py-0.5 rounded-full">
                                ${esc(lap.start)}〜${esc(lap.end)}
                                <span class="text-slate-500">(${fmtTime(lap.duration)})</span>
                            </span>`
                        ).join('')}
                       </div>` : '';
                return `<div class="p-3 bg-slate-50 rounded-2xl border border-slate-100">
                    <div class="flex items-center gap-3">
                        <span class="px-2 py-0.5 text-[9px] font-bold rounded-full ${cfg.bg} ${cfg.text} shrink-0">${esc(t.tag)}</span>
                        <span class="flex-1 text-xs font-bold text-slate-700 truncate">${esc(t.name)}</span>
                        <span class="text-xs font-extrabold text-slate-900 shrink-0">${fmtTime(t.elapsedSeconds)}</span>
                    </div>
                    ${lapsHtml}
                </div>`;
              }).join('');

    panel.classList.remove('hidden');
    setTimeout(()=>panel.scrollIntoView({behavior:'smooth',block:'nearest'}),50);
}

/* ── Register all implementations ── */
_registerImpl('switchPage', (pageId) => {
    document.querySelectorAll('.page-content').forEach(p=>p.classList.remove('active'));
    document.getElementById('page-'+pageId).classList.add('active');
    document.querySelectorAll('.bnav-item').forEach(item=>{
        item.classList.toggle('active', item.getAttribute('data-tab')===pageId);
    });
    if (pageId==='history') loadMonthHistory();
    if (pageId==='account') { renderSubjectList(); syncDarkToggle(); markRepliesRead(); }
});

_registerImpl('doSignOut', async () => {
    tasks.forEach(t=>{ if(t.intervalId) clearInterval(t.intervalId); });
    if (taskUnsub) taskUnsub();
    if (feedbackUnsub) feedbackUnsub();
    if (adminFeedbackUnsub) adminFeedbackUnsub();
    if (todosUnsub) todosUnsub();
    await signOut(auth);
});

/* ── データバックアップ ──*/

let exportCancelRequested = false;

// opts.cancellable が true のときだけ、進捗モーダルにキャンセルボタンを出す
// opts.percent に 0〜100 の数値を渡すと、バーがその割合まで埋まる。
// 割合がまだわからない段階は percent を省略すると、
// バー全体がシマーになる
function showBackupProgress(title, text, opts) {
    opts = opts || {};
    document.getElementById('backup-progress-title').textContent = title;
    document.getElementById('backup-progress-text').textContent = text;
    document.getElementById('backupProgressModal').classList.remove('hidden');
    const cancelBtn = document.getElementById('backup-progress-cancel-btn');
    if (opts.cancellable) {
        cancelBtn.classList.remove('hidden');
        cancelBtn.disabled = false;
        cancelBtn.textContent = 'キャンセル';
    } else {
        cancelBtn.classList.add('hidden');
    }
    const track = document.getElementById('backup-progress-track');
    const bar = document.getElementById('backup-progress-bar');
    if (typeof opts.percent === 'number' && isFinite(opts.percent)) {
        track.classList.remove('is-indeterminate');
        bar.style.width = Math.max(0, Math.min(100, opts.percent)) + '%';
    } else {
        track.classList.add('is-indeterminate');
    }
}
function hideBackupProgress() {
    document.getElementById('backupProgressModal').classList.add('hidden');
}
// エクスポート中にキャンセルボタンが押されたら、以降の取得を止めるためのフラグを立てるだけ。
// 既に投げてしまったFirestoreへのリクエスト自体は途中で止められないが、
// 次のチェックポイントで処理を打ち切り、ファイルの生成・ダウンロードまでは進まないようにする。
_registerImpl('cancelBackupExport', () => {
    exportCancelRequested = true;
    const cancelBtn = document.getElementById('backup-progress-cancel-btn');
    if (cancelBtn) {
        cancelBtn.disabled = true;
        cancelBtn.textContent = 'キャンセルしています...';
    }
});

_registerImpl('exportBackupData', async () => {
    if (!currentUser) return;
    const btn = document.getElementById('export-backup-btn');
    if (btn) btn.disabled = true;
    exportCancelRequested = false;
    showBackupProgress('記録を集めています...', '少々お待ちください', { cancellable: true });

    // キャンセルされていたら、進捗モーダルを閉じてトーストを出し、以降の処理を打ち切る
    function bailIfCancelled() {
        if (!exportCancelRequested) return false;
        hideBackupProgress();
        showToast('キャンセルしました');
        return true;
    }

    try {
        // users/{uid} 直下のプロフィール情報
        const userSnap = await getDocFromServer(doc(db, 'users', currentUser.uid));
        if (bailIfCancelled()) return;
        const userData = userSnap.exists() ? userSnap.data() : {};

        // days コレクション
        // getDocs はローカルキャッシュを優先して返すことがあり、
        // 作成したばかりの日付が反映されないことがあるため、
        // 必ずサーバーから最新の一覧を取得する
        let daysSnap;
        try {
            daysSnap = await getDocsFromServer(collection(db, 'users', currentUser.uid, 'days'));
        } catch (e) {
            console.warn('getDocsFromServer for days failed, falling back to getDocs', e);
            daysSnap = await getDocs(collection(db, 'users', currentUser.uid, 'days'));
        }
        if (bailIfCancelled()) return;
        const days = {};
        const knownDates = new Set(daysSnap.docs.map(d => d.id));

        // 生活ログを一度も保存していない日にタスクだけ記録すると、
        // days/{date} という親ドキュメントが実体として作られず、
        // 上の一覧取得にその日付が出てこないことがある。
        // そこで、確認済みの日付の最も古い日〜今日までの範囲を、
        // 抜けがないか念のため直接スキャンして補う。
        let scanDates = [];
        if (knownDates.size) {
            const sortedKnown = [...knownDates].sort();
            const earliest = new Date(sortedKnown[0] + 'T00:00:00');
            const today = new Date();
            for (let d = new Date(earliest); d <= today; d.setDate(d.getDate() + 1)) {
                scanDates.push(fmtDate(d));
            }
        } else {
            // 記録が一件もない場合は直近30日だけ確認する
            const today = new Date();
            for (let i = 0; i < 30; i++) {
                const d = new Date(today); d.setDate(today.getDate() - i);
                scanDates.push(fmtDate(d));
            }
        }
        const missingDates = scanDates.filter(ds => !knownDates.has(ds));

        const allDates = [...knownDates, ...missingDates];
        let dayCount = 0;
        const totalDays = allDates.length;
        const dayDataMap = {};
        daysSnap.docs.forEach(d => { dayDataMap[d.id] = d.data(); });
        const failedDates = [];

        // 1日ずつ順番に取得すると日数が多いほど遅くなるため、
        // 同時に進める件数を絞りつつ並列で取得する。
        // tasksの各ドキュメントは lapsを含めてそのまま
        // 保存するので、並列化してもバックアップの中身は変わらない。
        const CONCURRENCY = 8;
        let nextIndex = 0;
        async function fetchOneDay(dateStr) {
            const dayData = dayDataMap[dateStr] || {};
            let dayTasks = [];
            try {
                const tasksSnap = await getDocsFromServer(collection(db, 'users', currentUser.uid, 'days', dateStr, 'tasks'));
                dayTasks = tasksSnap.docs.map(t => ({ id: t.id, ...t.data() }));
            } catch (innerErr) {
                // getDocsFromServer が失敗しても他の日の収集を止めないよう、
                // 通常の getDocsにフォールバックする
                console.warn('getDocsFromServer failed for', dateStr, innerErr);
                try {
                    const fallbackSnap = await getDocs(collection(db, 'users', currentUser.uid, 'days', dateStr, 'tasks'));
                    dayTasks = fallbackSnap.docs.map(t => ({ id: t.id, ...t.data() }));
                } catch (fallbackErr) {
                    console.error('fallback getDocs also failed for', dateStr, fallbackErr);
                    failedDates.push(dateStr);
                }
            }
            dayCount++;
            showBackupProgress('記録を集めています...', `${dayCount} / ${totalDays} 日分`,
                { cancellable: true, percent: (dayCount / totalDays) * 100 });
            // タスクも生活ログも一切ない日はバックアップに含めない
            if (!dayTasks.length && !dayData.wakeTime && !dayData.sleepTime && dayData.screenTime == null && !dayData.diary) {
                return;
            }
            days[dateStr] = {
                wakeTime:   dayData.wakeTime   ?? null,
                sleepTime:  dayData.sleepTime  ?? null,
                screenTime: dayData.screenTime ?? null,
                diary:      dayData.diary      ?? null,
                tasks: dayTasks // lapsを含むタスクをそのまま保存
            };
        }
        async function worker() {
            while (nextIndex < allDates.length) {
                if (exportCancelRequested) return;
                const dateStr = allDates[nextIndex++];
                await fetchOneDay(dateStr);
            }
        }
        await Promise.all(Array.from({ length: Math.min(CONCURRENCY, allDates.length) }, worker));
        if (bailIfCancelled()) return;

        console.log('[export] knownDates:', [...knownDates].sort());
        console.log('[export] missingDates (scanned separately):', missingDates);
        console.log('[export] final days included:', Object.keys(days).sort());
        if (failedDates.length) {
            console.error('[export] failed to fetch these dates:', failedDates);
        }

        const backup = {
            appName: '学習ログ',
            backupVersion: 1,
            exportedAt: new Date().toISOString(),
            profile: {
                nickname: userData.nickname || '',
                customSubjects: userData.customSubjects || [],
                darkPref: userData.darkPref || 'system'
            },
            days
        };

        showBackupProgress('ファイルを作っています...', 'もうすぐ完成します'); // この段階は一瞬で終わるためキャンセル不可
        const dataJson = JSON.stringify(backup, null, 2);

        const blob = new Blob([dataJson], { type: 'application/json' });
        const url  = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const todayLabel = fmtDate(new Date());
        a.href = url;
        a.download = `学習の記録_${todayLabel}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        hideBackupProgress();
        if (failedDates.length) {
            showToast(`保存しました（${failedDates.length}日分は取得できませんでした）`);
        } else {
            showToast('保存しました');
        }
    } catch(e) {
        console.error('exportBackupData error', e);
        hideBackupProgress();
        showToast('うまく保存できませんでした');
    } finally {
        if (btn) btn.disabled = false;
    }
});

/* ── データ復元 ──*/
let pendingRestoreData = null;

const BACKUP_MAX_BYTES = 20 * 1024 * 1024; // 20MB
const BACKUP_MAX_DAYS  = 4000;
const BACKUP_MAX_TASKS_PER_DAY = 500;
const BACKUP_MAX_LAPS  = 300;

function isValidDateKey(k) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) return false;
    const d = new Date(k + 'T00:00:00');
    return !isNaN(d) && fmtDate(d) === k;
}
function isNumIn(v, min, max) { return typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max; }
function isHM(v) { return typeof v === 'string' && /^([01]?\d|2[0-3]):[0-5]\d$/.test(v); }
function cleanStr(v, max) { return typeof v === 'string' ? v.trim().slice(0, max) : ''; }

// バックアップの中身を1件ずつ検査し、使える形だけを新しいオブジェクトに詰め直して返す。
// 型や範囲がおかしい項目は取り込まず、その件数を skipped に数える。
// 形式そのものが違う場合は例外を投げる
function sanitizeBackup(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)
        || !data.days || typeof data.days !== 'object' || Array.isArray(data.days)) {
        throw new Error('invalid-format');
    }
    const dayKeys = Object.keys(data.days);
    if (dayKeys.length > BACKUP_MAX_DAYS) throw new Error('too-many-days');

    const out = { profile: {}, days: {}, dayCount: 0, taskCount: 0, skipped: 0 };

    const pr = (data.profile && typeof data.profile === 'object') ? data.profile : {};
    const nick = cleanStr(pr.nickname, 20);
    if (nick) out.profile.nickname = nick;
    if (['light', 'dark', 'system'].includes(pr.darkPref)) out.profile.darkPref = pr.darkPref;
    if (Array.isArray(pr.customSubjects)) {
        const seen = new Set(DEFAULT_TAGS);
        const list = [];
        for (const raw of pr.customSubjects) {
            const name = cleanStr(raw, 10);
            if (!name || seen.has(name)) continue;
            if (seen.size >= 14) break;
            seen.add(name); list.push(name);
        }
        if (list.length) out.profile.customSubjects = list;
    }

    for (const ds of dayKeys) {
        const info = data.days[ds];
        if (!isValidDateKey(ds) || !info || typeof info !== 'object') { out.skipped++; continue; }
        const day = { fields: {}, tasks: [] };
        if (isHM(info.wakeTime))  day.fields.wakeTime  = info.wakeTime;
        if (isHM(info.sleepTime)) day.fields.sleepTime = info.sleepTime;
        if (info.screenTime != null) {
            if (isNumIn(info.screenTime, 0, 1440)) day.fields.screenTime = Math.round(info.screenTime);
            else out.skipped++;
        }
        const diary = cleanStr(info.diary, 5000);
        if (diary) day.fields.diary = diary;

        const rawTasks = Array.isArray(info.tasks) ? info.tasks.slice(0, BACKUP_MAX_TASKS_PER_DAY) : [];
        if (Array.isArray(info.tasks) && info.tasks.length > BACKUP_MAX_TASKS_PER_DAY) out.skipped++;
        rawTasks.forEach((t, i) => {
            const name = cleanStr(t && t.name, 100);
            const tag  = cleanStr(t && t.tag, 30);
            if (!t || typeof t !== 'object' || !name || !tag || !isNumIn(t.elapsedSeconds, 0, 7 * 86400)) { out.skipped++; return; }
            const laps = [];
            if (Array.isArray(t.laps)) {
                for (const l of t.laps.slice(0, BACKUP_MAX_LAPS)) {
                    const ls = cleanStr(l && l.start, 10), le = cleanStr(l && l.end, 10);
                    if (l && typeof l === 'object' && ls && le && isNumIn(l.duration, 0, 7 * 86400)) {
                        laps.push({ start: ls, end: le, duration: l.duration });
                    }
                }
            }
            const createdAt = isNumIn(t.createdAt, 0, 8.64e15) ? t.createdAt : Date.now() + i;
            // 元のIDがあればそれを、なければ位置と作成時刻から決めたIDを使う。
            // 同じバックアップを何度戻しても同じIDになり、記録が重複しない
            const id = (typeof t.id === 'string' && /^[A-Za-z0-9_-]{1,60}$/.test(t.id)) ? t.id : `restored_${i}_${Math.floor(createdAt)}`;
            day.tasks.push({ id, data: {
                name, tag,
                startTime: cleanStr(t.startTime, 10),
                elapsedSeconds: t.elapsedSeconds,
                isRunning: false, sessionStartTime: null, preSessionElapsed: 0,
                laps, createdAt
            }});
        });

        if (!Object.keys(day.fields).length && !day.tasks.length) { out.skipped++; continue; }
        out.days[ds] = day;
        out.dayCount++;
        out.taskCount += day.tasks.length;
    }
    if (!out.dayCount) throw new Error('no-valid-days');
    return out;
}

_registerImpl('handleBackupFileSelect', (event) => {
    const file = event.target.files[0];
    event.target.value = ''; // 同じファイルを連続選択できるようリセット
    if (!file) return;
    if (file.size > BACKUP_MAX_BYTES) { showToast('ファイルが大きすぎます（20MBまで）'); return; }

    const reader = new FileReader();
    reader.onerror = () => showToast('ファイルの読み込みに失敗しました');
    reader.onload = (e) => {
        try {
            let data;
            try { data = JSON.parse(e.target.result); }
            catch (_) { showToast('このファイルは学習の記録ファイルではないようです'); return; }
            let clean;
            try { clean = sanitizeBackup(data); }
            catch (err) {
                showToast(err.message === 'too-many-days' ? '記録の日数が多すぎるため戻せません'
                        : err.message === 'no-valid-days' ? '戻せる記録が見つかりませんでした'
                        : 'このファイルは学習の記録ファイルではないようです');
                return;
            }
            pendingRestoreData = clean;
            const exportedLabel = (data.exportedAt && !isNaN(new Date(data.exportedAt)))
                ? new Date(data.exportedAt).toLocaleString('ja-JP') : '不明';
            const summaryEl = document.getElementById('restore-summary-text');
            summaryEl.textContent =
                `${clean.dayCount}日分・${clean.taskCount}件の記録が入っています。` +
                `保存した日時: ${exportedLabel}` +
                (clean.skipped ? `（形式が正しくない${clean.skipped}件は取り込みません）` : '') +
                ' 同じファイルを何度戻しても、記録は重複しません。';
            document.getElementById('restore-err').textContent = '';
            document.getElementById('restoreConfirmModal').classList.remove('hidden');
        } catch(err) {
            console.error('parse backup file error', err);
            showToast('ファイルの読み込みに失敗しました');
        }
    };
    reader.readAsText(file);
});

_registerImpl('closeRestoreConfirm', () => {
    document.getElementById('restoreConfirmModal').classList.add('hidden');
    pendingRestoreData = null;
});

_registerImpl('confirmRestoreBackup', async () => {
    if (!pendingRestoreData || !currentUser) return;
    const errEl = document.getElementById('restore-err');
    const btn = document.getElementById('restore-confirm-btn');
    errEl.textContent = '';
    btn.disabled = true;

    document.getElementById('restoreConfirmModal').classList.add('hidden');
    showBackupProgress('記録を戻しています...', '準備中');

    try {
        const data = pendingRestoreData; // sanitizeBackup() を通した安全な形

        // プロフィール情報の復元
        if (Object.keys(data.profile).length) {
            await setDoc(doc(db, 'users', currentUser.uid), data.profile, { merge: true });
        }

        // days の復元
        const dateKeys = Object.keys(data.days);
        let done = 0;
        for (const dateStr of dateKeys) {
            done++;
            showBackupProgress('記録を戻しています...', `${done} / ${dateKeys.length} 日分`,
                { percent: (done / dateKeys.length) * 100 });
            const dayInfo = data.days[dateStr];

            // 日の親ドキュメントは、生活ログが無くても必ず作る
            await setDoc(doc(db, 'users', currentUser.uid, 'days', dateStr), dayInfo.fields, { merge: true });

            // タスクはIDを指定して書き込む。同じ記録は上書きになるので、繰り返し戻しても重複しない
            for (const t of dayInfo.tasks) {
                await setDoc(doc(db, 'users', currentUser.uid, 'days', dateStr, 'tasks', t.id), t.data);
            }
        }

        hideBackupProgress();
        pendingRestoreData = null;
        showToast('記録を戻しました');

        // キャッシュをクリアして最新状態を反映
        historyCache = {};
        historyLifeCache = {};
        if (document.getElementById('page-history').classList.contains('active')) {
            loadMonthHistory();
        }
    } catch(e) {
        console.error('confirmRestoreBackup error', e);
        hideBackupProgress();
        showToast('記録を戻せませんでした。途中まで戻っている場合がありますが、もう一度実行しても重複しません');
        historyCache = {};
        historyLifeCache = {};
    } finally {
        btn.disabled = false;
    }
});

_registerImpl('createTask', async () => {
    const inp = document.getElementById('taskNameInput');
    const name = inp.value.trim();
    if (!name) { showToast('内容を入力してください'); return; }
    const tag = document.getElementById('taskTagInput').value;
    const duplicate = tasks.find(t => t.name === name && t.tag === tag);
    if (duplicate) { showToast(`「${name}」は既に存在します`); return; }
    setSyncState('syncing');
    const today = tasksDate || todayStr();
    try {
    // days/{date} の親ドキュメントが存在しないと、生活ログを一度も保存していない日に
    // タスクだけ記録しても、その日付が一覧取得で拾われなくなる。
    // そのため空でも必ず親ドキュメントを作成しておく。
    await setDoc(doc(db, 'users', currentUser.uid, 'days', today), {}, { merge: true });
    await addDoc(tasksCol(today), {
        name, tag: document.getElementById('taskTagInput').value,
        startTime: new Date().toLocaleTimeString('ja-JP',{hour:'2-digit',minute:'2-digit'}),
        elapsedSeconds:0, isRunning:false, sessionStartTime:null, preSessionElapsed:0, laps:[],
        createdAt: Date.now()
    });
    inp.value = '';
    setSyncState('ok');
    } catch (e) {
        console.error('createTask error', e);
        setSyncState('err');
        showToast('追加できませんでした。通信状況を確認してください');
    }
});

_registerImpl('toggleTask', async (id) => {
    const task = tasks.find(t=>t.id===id);
    if (!task) return;
    const date = tasksDate || todayStr(); // 表示中のタスクが属する日付
    const wasRunning = task.isRunning;
    try {
        if (wasRunning) {
            const total = task.preSessionElapsed + (Date.now()-task.sessionStartTime)/1000;
            clearInterval(task.intervalId); task.intervalId=null;
            const newLap = {
                start: new Date(task.sessionStartTime).toLocaleTimeString('ja-JP',{hour:'2-digit',minute:'2-digit'}),
                end:   new Date().toLocaleTimeString('ja-JP',{hour:'2-digit',minute:'2-digit'}),
                duration: total - task.preSessionElapsed
            };
            setSyncState('syncing');
            await updateDoc(taskDocRef(date,id), {
                isRunning:false, elapsedSeconds:total,
                sessionStartTime:null, preSessionElapsed:0,
                laps:[newLap,...(task.laps||[])]
            });
            setSyncState('ok');
            checkDayRollover();
        } else {
            setSyncState('syncing');
            await updateDoc(taskDocRef(date,id), {
                isRunning:true, preSessionElapsed:task.elapsedSeconds||0, sessionStartTime:Date.now()
            });
            setSyncState('ok');
        }
    } catch (e) {
        console.error('toggleTask error', e);
        setSyncState('err');
        // 停止に失敗した場合、記録上はまだ計測中なので、画面のタイマーも動かし直す
        if (wasRunning && task.sessionStartTime) startTaskInterval(task);
        showToast(wasRunning ? '停止を保存できませんでした。もう一度押してください' : '開始できませんでした');
    }
});

_registerImpl('resetTask', async (id) => {
    const task = tasks.find(t=>t.id===id);
    if (!task) return;
    if (task.intervalId) clearInterval(task.intervalId);
    setSyncState('syncing');
    try {
        await updateDoc(taskDocRef(tasksDate || todayStr(),id), {
            elapsedSeconds:0, isRunning:false, sessionStartTime:null, preSessionElapsed:0, laps:[]
        });
        setSyncState('ok');
        checkDayRollover();
    } catch (e) {
        console.error('resetTask error', e);
        setSyncState('err');
        if (task.isRunning && task.sessionStartTime) startTaskInterval(task);
        showToast('リセットできませんでした');
    }
});

_registerImpl('deleteTask', async (id) => {
    const task = tasks.find(t=>t.id===id);
    if (task?.intervalId) clearInterval(task.intervalId);
    setSyncState('syncing');
    try {
        await deleteDoc(taskDocRef(tasksDate || todayStr(),id));
        setSyncState('ok');
        checkDayRollover();
    } catch (e) {
        console.error('deleteTask error', e);
        setSyncState('err');
        if (task?.isRunning && task.sessionStartTime) startTaskInterval(task);
        showToast('削除できませんでした');
    }
});

let manualMode = 'duration';

let manualRangeRowId = 0;

function buildManualTimeSelects() {
    // デフォルトは現在時刻を終了、1時間前を開始に。最初の1行を作る
    document.getElementById('manual-range-rows').innerHTML = '';
    manualRangeRowId = 0;
    addManualRangeRow();
}

function addManualRangeRow() {
    const now = new Date();
    const endH = now.getHours(), endM = now.getMinutes();
    let startH = endH - 1;
    if (startH < 0) startH += 24;
    const pad = n => String(n).padStart(2,'0');
    const startVal = `${pad(startH)}:${pad(endM)}`;
    const endVal   = `${pad(endH)}:${pad(endM)}`;

    const id = manualRangeRowId++;
    const container = document.getElementById('manual-range-rows');
    const row = document.createElement('div');
    row.className = 'flex items-end gap-2 manual-range-row';
    row.dataset.rowId = id;
    row.innerHTML = `
        <div class="flex-1">
            <label class="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-2">開始</label>
            <input type="time" class="manual-start-time w-full px-3 py-3 rounded-2xl border-2 border-slate-100 bg-slate-50 font-bold text-slate-700 focus:outline-none focus:border-slate-900 transition-all text-sm"
                   style="min-width:0;max-width:100%;" value="${startVal}" data-change="updateManualRangePreview">
        </div>
        <span class="font-extrabold text-slate-300 pb-3">〜</span>
        <div class="flex-1">
            <label class="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-2">終了</label>
            <input type="time" class="manual-end-time w-full px-3 py-3 rounded-2xl border-2 border-slate-100 bg-slate-50 font-bold text-slate-700 focus:outline-none focus:border-slate-900 transition-all text-sm"
                   style="min-width:0;max-width:100%;" value="${endVal}" data-change="updateManualRangePreview">
        </div>
        <button aria-label="この行を削除" type="button" data-action="removeManualRangeRow" data-args="[${id}]" class="remove-range-row-btn p-3 bg-slate-50 text-slate-300 hover:text-red-400 rounded-2xl transition-all shrink-0">
            <svg width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" viewBox="0 0 24 24"><path d="M18 6L6 18M6 6l12 12"/></svg>
        </button>
    `;
    container.appendChild(row);
    updateRemoveButtonsVisibility();
    updateManualRangePreview();
}
_registerImpl('addManualRangeRow', addManualRangeRow);

function removeManualRangeRow(id) {
    const row = document.querySelector(`.manual-range-row[data-row-id="${id}"]`);
    if (row) row.remove();
    updateRemoveButtonsVisibility();
    updateManualRangePreview();
}
_registerImpl('removeManualRangeRow', removeManualRangeRow);

function updateRemoveButtonsVisibility() {
    const rows = document.querySelectorAll('.manual-range-row');
    rows.forEach(row => {
        const btn = row.querySelector('.remove-range-row-btn');
        if (btn) btn.style.visibility = rows.length > 1 ? 'visible' : 'hidden';
    });
}

function getManualRangeEntries() {
    // 各行の {startVal, endVal, seconds} を返す。不正な行は null を含む
    const rows = document.querySelectorAll('.manual-range-row');
    const entries = [];
    rows.forEach(row => {
        const startVal = row.querySelector('.manual-start-time')?.value;
        const endVal   = row.querySelector('.manual-end-time')?.value;
        if (!startVal || !endVal) { entries.push(null); return; }
        const [sh, sm] = startVal.split(':').map(Number);
        const [eh, em] = endVal.split(':').map(Number);
        const seconds = ((eh*60+em) - (sh*60+sm)) * 60;
        entries.push({ startVal, endVal, seconds });
    });
    return entries;
}

// 時間帯どうしが重なっていないか確認する
function hasOverlappingRanges(entries) {
    const toMin = v => { const [h, m] = v.split(':').map(Number); return h * 60 + m; };
    const sorted = entries.map(e => ({ s: toMin(e.startVal), e: toMin(e.endVal) })).sort((a, b) => a.s - b.s);
    for (let i = 1; i < sorted.length; i++) {
        if (sorted[i].s < sorted[i - 1].e) return true;
    }
    return false;
}

// 時刻を変えたときに呼ばれる
_registerImpl('updateManualRangePreview', () => updateManualRangePreview());
function updateManualRangePreview() {
    const preview = document.getElementById('manual-range-preview');
    if (!preview) return;
    const entries = getManualRangeEntries();
    if (!entries.length || entries.some(e => e === null)) { preview.textContent = ''; return; }
    if (entries.some(e => e.seconds <= 0)) { preview.textContent = '終了時刻は開始時刻より後にしてください'; return; }
    if (hasOverlappingRanges(entries)) { preview.textContent = '時間帯が重なっています'; return; }
    const total = entries.reduce((s,e) => s + e.seconds, 0);
    preview.textContent = entries.length > 1
        ? `合計学習時間: ${fmtTime(total)}（${entries.length}件）`
        : `学習時間: ${fmtTime(total)}`;
}

_registerImpl('setManualMode', (mode) => {
    manualMode = mode;
    document.getElementById('manual-panel-duration').classList.toggle('hidden', mode !== 'duration');
    document.getElementById('manual-panel-range').classList.toggle('hidden', mode !== 'range');
    document.getElementById('manual-mode-duration').className = `flex-1 py-2.5 text-xs font-bold rounded-2xl transition-all ${mode==='duration'?'bg-slate-900 text-white':'bg-slate-100 text-slate-500'}`;
    document.getElementById('manual-mode-range').className    = `flex-1 py-2.5 text-xs font-bold rounded-2xl transition-all ${mode==='range'?'bg-slate-900 text-white':'bg-slate-100 text-slate-500'}`;
    if (mode === 'range') updateManualRangePreview();
});

_registerImpl('addManualTask', async () => {
    const now = new Date();
    const name = document.getElementById('taskNameInput').value.trim();
    const tag  = document.getElementById('taskTagInput').value;
    const today = tasksDate || todayStr();

    try {
    if (manualMode === 'duration') {
        const h = parseInt(document.getElementById('manualHoursInput').value)   || 0;
        const m = parseInt(document.getElementById('manualMinutesInput').value) || 0;
        const s = parseInt(document.getElementById('manualSecondsInput').value) || 0;
        const totalSeconds = h*3600 + m*60 + s;
        if (totalSeconds <= 0) { showToast('時間を入力してください'); return; }

        // 開始時刻が入っていれば、終了時刻を計算して「開始〜終了」の形で残す
        const startVal = document.getElementById('manualStartTimeInput')?.value || '';
        const nowStr = now.toLocaleTimeString('ja-JP',{hour:'2-digit',minute:'2-digit'});
        let lapStart = '手入力', lapEnd = '完了', taskStart = nowStr;
        if (startVal) {
            const [sh, sm] = startVal.split(':').map(Number);
            const endMin = sh*60 + sm + Math.round(totalSeconds/60);
            if (endMin > 24*60 - 1) { showToast('終了が24時を過ぎます。開始時刻か時間を見直してください'); return; }
            const pad = n => String(n).padStart(2,'0');
            lapStart = startVal;
            lapEnd = `${pad(Math.floor(endMin/60))}:${pad(endMin%60)}`;
            taskStart = startVal;
        }

        setSyncState('syncing');
        // days/{date} の親ドキュメントが無いと、生活ログを保存していない日に
        // タスクだけ記録した場合バックアップ一覧に出てこなくなるため、必ず作っておく
        await setDoc(doc(db, 'users', currentUser.uid, 'days', today), {}, { merge: true });
        await addDoc(tasksCol(today), {
            name, tag,
            startTime: taskStart,
            elapsedSeconds: totalSeconds, isRunning:false, sessionStartTime:null, preSessionElapsed:0,
            laps:[{start: lapStart, end: lapEnd, duration: totalSeconds}],
            createdAt: Date.now()
        });
        setSyncState('ok');
    } else {
        const entries = getManualRangeEntries();
        if (!entries.length || entries.some(e => e === null)) { showToast('開始・終了時刻を入力してください'); return; }
        if (entries.some(e => e.seconds <= 0)) { showToast('終了時刻は開始時刻より後にしてください'); return; }
        if (hasOverlappingRanges(entries)) { showToast('時間帯が重なっています。重ならないように修正してください'); return; }

        setSyncState('syncing');
        await setDoc(doc(db, 'users', currentUser.uid, 'days', today), {}, { merge: true });
        // 複数の時間帯をまとめて1件のタスクとして保存
        const totalSeconds = entries.reduce((s,e) => s + e.seconds, 0);
        const laps = entries
            .slice()
            .sort((a,b) => a.startVal.localeCompare(b.startVal))
            .reverse()
            .map(e => ({ start: e.startVal, end: e.endVal, duration: e.seconds }));
        await addDoc(tasksCol(today), {
            name, tag,
            startTime: now.toLocaleTimeString('ja-JP',{hour:'2-digit',minute:'2-digit'}),
            elapsedSeconds: totalSeconds, isRunning:false, sessionStartTime:null, preSessionElapsed:0,
            laps,
            createdAt: Date.now()
        });
        setSyncState('ok');
    }

    closeManualModal();
    document.getElementById('taskNameInput').value='';
    document.getElementById('manualHoursInput').value='';
    document.getElementById('manualMinutesInput').value='';
    document.getElementById('manualSecondsInput').value='';
    const _st = document.getElementById('manualStartTimeInput'); if (_st) _st.value='';
    } catch (e) {
        console.error('addManualTask error', e);
        setSyncState('err');
        showToast('追加できませんでした。通信状況を確認してください');
    }
});

_registerImpl('openManualModal', () => {
    if (!document.getElementById('taskNameInput').value.trim()) { showToast('学習内容を入力してください'); return; }
    buildManualTimeSelects();
    const _st = document.getElementById('manualStartTimeInput'); if (_st) _st.value='';
    setManualMode('duration');
    document.getElementById('manualModal').classList.remove('hidden');
});
_registerImpl('closeManualModal', () => document.getElementById('manualModal').classList.add('hidden'));

_registerImpl('moveMonth', async (delta) => {
    calMonth += delta;
    if (calMonth>11){calMonth=0;calYear++;}
    if (calMonth<0) {calMonth=11;calYear--;}
    selectedCalDate = null;
    document.getElementById('detail-panel').classList.add('hidden');
    await loadMonthHistory();
});

_registerImpl('closeDetail', () => {
    selectedCalDate = null;
    document.getElementById('detail-panel').classList.add('hidden');
    renderCalendar();
});

_registerImpl('saveLifeLog', async () => {
    if (!currentUser) return;
    const wakeTime   = getTimeFromSelects('lifeWake');
    const sleepTime  = getTimeFromSelects('lifeSleep');
    const screenTime = getScreenTimeMinutes('lifeScreenH','lifeScreenM');

    const payload = {};
    if (wakeTime   !== null) payload.wakeTime   = wakeTime;
    if (sleepTime  !== null) payload.sleepTime  = sleepTime;
    if (screenTime !== null) payload.screenTime = screenTime;

    if (!Object.keys(payload).length) { showToast('入力してから保存してください'); return; }

    try {
        lifeFormDirty = false;
        setSyncState('syncing');
        await setDoc(doc(db,'users',currentUser.uid,'days',todayStr()), payload, { merge: true });
        historyLifeCache[todayStr()] = { ...(historyLifeCache[todayStr()]||{}), ...payload };
        setSyncState('ok');
        showToast('生活ログを保存しました');
    } catch(e) {
        console.error('saveLifeLog error', e);
        lifeFormDirty = false;
        setSyncState('err');
        showToast('保存に失敗しました');
    }
});

/* ── 過去の生活ログ編集 ── */
let lifeEditTargetDate = null;

function buildLifeEditSelects() {
    ['lifeEditWakeH','lifeEditSleepH'].forEach(id => {
        const el = document.getElementById(id); if (!el) return;
        el.innerHTML = '<option value="">--</option>' +
            Array.from({length:24},(_,i)=>i).map(h=>`<option value="${String(h).padStart(2,'0')}">${String(h).padStart(2,'0')}</option>`).join('');
    });
    ['lifeEditWakeM','lifeEditSleepM'].forEach(id => {
        const el = document.getElementById(id); if (!el) return;
        el.innerHTML = '<option value="">--</option>' +
            Array.from({length:60},(_,i)=>i).map(m=>`<option value="${String(m).padStart(2,'0')}">${String(m).padStart(2,'0')}</option>`).join('');
    });
    buildScreenTimeSelects('lifeEditScreenH','lifeEditScreenM');
}

_registerImpl('openLifeEditModal', async () => {
    if (!selectedCalDate) return;
    lifeEditTargetDate = selectedCalDate;
    buildLifeEditSelects();
    document.getElementById('life-edit-err').textContent = '';
    const [y,m,d] = selectedCalDate.split('-').map(Number);
    const label = new Date(y,m-1,d).toLocaleDateString('ja-JP',{month:'long',day:'numeric',weekday:'short'});
    document.getElementById('life-edit-date-label').textContent = label;

    // 既存データを読み込む
    let lifeData = {};
    try {
        const snap = await getDocFromServer(doc(db,'users',currentUser.uid,'days',selectedCalDate));
        lifeData = snap.exists() ? snap.data() : {};
        historyLifeCache[selectedCalDate] = lifeData;
    } catch(e) {
        // オフライン等でサーバー取得できない場合はキャッシュを使う
        lifeData = historyLifeCache[selectedCalDate] || {};
    }

    const setSelect = (hId, mId, timeStr) => {
        const [h,m] = (timeStr||'').split(':');
        const hEl = document.getElementById(hId); const mEl = document.getElementById(mId);
        if (hEl) hEl.value = h||''; if (mEl) mEl.value = m||'';
    };
    setSelect('lifeEditWakeH','lifeEditWakeM', lifeData.wakeTime||'');
    setSelect('lifeEditSleepH','lifeEditSleepM', lifeData.sleepTime||'');
    setScreenTimeSelects('lifeEditScreenH','lifeEditScreenM', lifeData.screenTime);

    document.getElementById('lifeEditModal').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
});

_registerImpl('closeLifeEditModal', () => {
    document.getElementById('lifeEditModal').classList.add('hidden');
    document.body.style.overflow = '';
    lifeEditTargetDate = null;
});

_registerImpl('saveLifeEditModal', async () => {
    if (!lifeEditTargetDate || !currentUser) return;
    const errEl = document.getElementById('life-edit-err');
    const btn   = document.getElementById('life-edit-save-btn');
    errEl.textContent = '';

    const getTime = (hId, mId) => {
        const h = document.getElementById(hId)?.value;
        const m = document.getElementById(mId)?.value;
        return (h && m) ? `${h}:${m}` : null;
    };
    const wakeTime   = getTime('lifeEditWakeH','lifeEditWakeM');
    const sleepTime  = getTime('lifeEditSleepH','lifeEditSleepM');
    const screenTime = getScreenTimeMinutes('lifeEditScreenH','lifeEditScreenM');

    const payload = {};
    if (wakeTime)  payload.wakeTime  = wakeTime;
    if (sleepTime) payload.sleepTime = sleepTime;
    if (screenTime !== null) payload.screenTime = screenTime;

    if (!Object.keys(payload).length) { errEl.textContent = '入力してから保存してください'; return; }

    btn.disabled = true;
    try {
        setSyncState('syncing');
        await setDoc(doc(db,'users',currentUser.uid,'days',lifeEditTargetDate), payload, { merge: true });
        historyLifeCache[lifeEditTargetDate] = { ...(historyLifeCache[lifeEditTargetDate]||{}), ...payload };
        setSyncState('ok');
        // 詳細パネルの生活記録を更新
        showDayDetail(lifeEditTargetDate);
        document.getElementById('lifeEditModal').classList.add('hidden');
        document.body.style.overflow = '';
        showToast('保存しました');
    } catch(e) {
        console.error('saveLifeEditModal error', e);
        setSyncState('err');
        errEl.textContent = '保存に失敗しました';
    } finally {
        btn.disabled = false;
    }
});

_registerImpl('saveNickname', async () => {
    if (!currentUser) return;
    const nickname = document.getElementById('nicknameInput').value.trim();
    if (!nickname) { showToast('ニックネームを入力してください'); return; }
    try {
        setSyncState('syncing');
        await setDoc(doc(db,'users',currentUser.uid), { nickname }, { merge: true });
        myNickname = nickname;
        setSyncState('ok');
        // UIリフレッシュ
        document.getElementById('account-display-name').textContent = nickname;
        document.getElementById('account-avatar').textContent = nickname[0].toUpperCase();
        document.getElementById('user-badge').textContent = nickname;
        showToast('ニックネームを保存しました');
    } catch(e) {
        console.error('saveNickname error', e);
        setSyncState('err');
        showToast('保存に失敗しました');
    }
});

/* ── Custom Subjects ── */
async function loadCustomSubjects() {
    if (!currentUser) return;
    try {
        const snap = await getDoc(doc(db,'users',currentUser.uid));
        const data = snap.exists() ? snap.data() : {};
        const customs = data.customSubjects || [];
        customs.forEach((name, i) => {
            if (!TAG_CONFIG[name]) {
                TAG_CONFIG[name] = CUSTOM_COLORS[i % CUSTOM_COLORS.length];
            }
        });
        TAGS = Object.keys(TAG_CONFIG);
    } catch(e) { console.error('loadCustomSubjects', e); }
}

function renderSubjectList() {
    const el = document.getElementById('subject-list'); if (!el) return;
    el.innerHTML = TAGS.map(tag => {
        const cfg = TAG_CONFIG[tag];
        const isDefault = DEFAULT_TAGS.includes(tag);
        return `<div class="flex items-center gap-1.5 px-3 py-1.5 rounded-full border ${isDefault?'border-slate-100 bg-slate-50':'border-slate-200 bg-white'}">
            <div class="w-2 h-2 rounded-full shrink-0" style="background:${cfg.hex}"></div>
            <span class="text-xs font-bold text-slate-700">${esc(tag)}</span>
            ${!isDefault ? `<button data-name="${esc(tag)}" data-action="removeSubject" data-args="[&quot;@name&quot;]" class="text-slate-300 hover:text-red-400 transition-all ml-0.5 text-xs font-bold leading-none">x</button>` : ''}
        </div>`;
    }).join('');
    // タスク追加セレクトを更新
    const sel = document.getElementById('taskTagInput');
    if (sel) {
        const cur = sel.value;
        sel.innerHTML = TAGS.map(t=>`<option value="${esc(t)}"${t===cur?' selected':''}>${esc(t)}</option>`).join('');
    }
    // テンプレート登録セレクトも更新
    renderTemplateTagOptions();
}

_registerImpl('addSubject', async () => {
    const inp = document.getElementById('newSubjectInput');
    const name = inp.value.trim();
    if (!name) { showToast('科目名を入力してください'); return; }
    if (TAG_CONFIG[name]) { showToast('その科目は既に存在します'); return; }
    if (Object.keys(TAG_CONFIG).length >= 14) { showToast('科目は最大14個までです'); return; }
    const customIdx = TAGS.length - DEFAULT_TAGS.length;
    TAG_CONFIG[name] = CUSTOM_COLORS[customIdx % CUSTOM_COLORS.length];
    TAGS = Object.keys(TAG_CONFIG);
    const customs = TAGS.filter(t => !DEFAULT_TAGS.includes(t));
    try {
        await setDoc(doc(db,'users',currentUser.uid), { customSubjects: customs }, { merge: true });
        inp.value = '';
        renderSubjectList();
        renderSummary();
        buildFilterBar();
        showToast(`「${name}」を追加しました`);
    } catch(e) {
        delete TAG_CONFIG[name];
        TAGS = Object.keys(TAG_CONFIG);
        showToast('保存に失敗しました');
    }
});

_registerImpl('removeSubject', async (name) => {
    if (DEFAULT_TAGS.includes(name)) return;
    delete TAG_CONFIG[name];
    TAGS = Object.keys(TAG_CONFIG);
    const customs = TAGS.filter(t => !DEFAULT_TAGS.includes(t));
    try {
        await setDoc(doc(db,'users',currentUser.uid), { customSubjects: customs }, { merge: true });
        renderSubjectList();
        renderSummary();
        buildFilterBar();
        showToast(`「${name}」を削除しました`);
    } catch(e) {
        showToast('削除に失敗しました');
    }
});

let taskTemplates = [];

async function loadTaskTemplates() {
    if (!currentUser) return;
    try {
        const snap = await getDoc(doc(db,'users',currentUser.uid));
        const data = snap.exists() ? snap.data() : {};
        taskTemplates = Array.isArray(data.taskTemplates) ? data.taskTemplates : [];
    } catch(e) { console.error('loadTaskTemplates', e); }
}

function renderTemplateTagOptions() {
    const sel = document.getElementById('newTemplateTagInput');
    if (!sel) return;
    const cur = sel.value;
    sel.innerHTML = TAGS.map(t=>`<option value="${esc(t)}"${t===cur?' selected':''}>${esc(t)}</option>`).join('');
}

let templateEditMode = false;

function renderTemplateManageList() {
    const el = document.getElementById('template-manage-list');
    const empty = document.getElementById('template-manage-empty');
    if (!el) return;
    const bar = document.getElementById('template-edit-bar');
    if (taskTemplates.length < 2) templateEditMode = false;
    if (bar) { bar.classList.toggle('hidden', taskTemplates.length < 2); bar.classList.toggle('flex', taskTemplates.length >= 2); }
    const sortRow = document.getElementById('template-sort-row');
    if (sortRow) { sortRow.classList.toggle('hidden', !templateEditMode); sortRow.classList.toggle('flex', templateEditMode); }
    const editBtn = document.getElementById('template-edit-btn');
    if (editBtn) editBtn.textContent = templateEditMode ? '完了' : '編集';
    if (!taskTemplates.length) {
        el.innerHTML = '';
        if (empty) empty.classList.remove('hidden');
        return;
    }
    if (empty) empty.classList.add('hidden');
    const last = taskTemplates.length - 1;
    const arrow = (dir, i, ok) => `<button data-id="${esc(taskTemplates[i].id)}" data-action="moveTemplate" data-args="[&quot;@id&quot;,${dir}]" ${ok ? '' : 'disabled'} aria-label="${dir < 0 ? '上へ' : '下へ'}" class="w-8 h-8 shrink-0 flex items-center justify-center rounded-xl bg-white border border-slate-200 text-slate-500 ${ok ? 'hover:bg-slate-100 active:scale-95' : 'opacity-30'} transition-all"><svg width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><path d="${dir < 0 ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'}"/></svg></button>`;
    el.innerHTML = taskTemplates.map((tpl, i) => {
        const cfg = TAG_CONFIG[tpl.tag] || TAG_CONFIG['その他'];
        return `<div class="flex items-center gap-2 px-3 py-2.5 rounded-2xl border border-slate-100 bg-slate-50">
            <div class="w-2 h-2 rounded-full shrink-0" style="background:${cfg.hex}"></div>
            <span class="flex-1 text-xs font-bold text-slate-700 truncate">${esc(tpl.name)}</span>
            <span class="text-[10px] font-extrabold ${cfg.text} uppercase tracking-widest shrink-0">${esc(tpl.tag)}</span>
            ${templateEditMode ? arrow(-1, i, i > 0) + arrow(1, i, i < last) : ''}
            <button data-id="${esc(tpl.id)}" data-action="removeTaskTemplate" data-args="[&quot;@id&quot;]" class="text-slate-300 hover:text-red-400 transition-all ml-1 text-xs font-bold leading-none shrink-0">x</button>
        </div>`;
    }).join('');
}

async function saveTemplateOrder(next, failMsg) {
    const prev = taskTemplates;
    taskTemplates = next;
    renderTemplates();
    try {
        await setDoc(doc(db,'users',currentUser.uid), { taskTemplates }, { merge: true });
    } catch(e) {
        console.error('template order error', e);
        taskTemplates = prev;
        renderTemplates();
        showToast(failMsg);
    }
}

function renderTemplateChipsOnLog() {
    const row = document.getElementById('template-chip-row');
    if (!row) return;
    if (!taskTemplates.length) {
        row.classList.add('hidden');
        row.innerHTML = '';
        return;
    }
    row.classList.remove('hidden');
    row.innerHTML = taskTemplates.map(tpl => {
        const cfg = TAG_CONFIG[tpl.tag] || TAG_CONFIG['その他'];
        return `<button data-id="${esc(tpl.id)}" data-action="startTaskFromTemplate" data-args="[&quot;@id&quot;]"
            class="flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-slate-200 bg-white hover:bg-slate-50 transition-all shrink-0 active:scale-95">
            <div class="w-1.5 h-1.5 rounded-full shrink-0" style="background:${cfg.hex}"></div>
            <span class="text-[11px] font-bold text-slate-700 whitespace-nowrap">${esc(tpl.name)}</span>
        </button>`;
    }).join('');
}

function renderTemplates() {
    const cnt = document.getElementById('insight-template-count');
    if (cnt) cnt.textContent = taskTemplates.length ? `${taskTemplates.length}件` : '';
    renderTemplateTagOptions();
    renderTemplateManageList();
    renderTemplateChipsOnLog();
}

_registerImpl('addTaskTemplate', async () => {
    const inp = document.getElementById('newTemplateNameInput');
    const name = inp.value.trim();
    if (!name) { showToast('学習内容を入力してください'); return; }
    const tag = document.getElementById('newTemplateTagInput').value;
    if (taskTemplates.find(t => t.name === name && t.tag === tag)) {
        showToast(`「${name}」は既に登録されています`); return;
    }
    if (taskTemplates.length >= 12) { showToast('登録できるのは12個までです'); return; }
    const newTpl = { id: 'tpl' + Date.now() + Math.random().toString(36).slice(2,6), name, tag };
    const prev = taskTemplates;
    taskTemplates = [...taskTemplates, newTpl];
    try {
        await setDoc(doc(db,'users',currentUser.uid), { taskTemplates }, { merge: true });
        inp.value = '';
        renderTemplates();
        showToast(`「${name}」を登録しました`);
    } catch(e) {
        taskTemplates = prev;
        showToast('保存に失敗しました');
    }
});

_registerImpl('toggleTemplateEdit', () => {
    templateEditMode = !templateEditMode;
    renderTemplateManageList();
});
_registerImpl('moveTemplate', (id, dir) => {
    const i = taskTemplates.findIndex(t => t.id === id);
    const j = i + (dir < 0 ? -1 : 1);
    if (i < 0 || j < 0 || j >= taskTemplates.length) return;
    const next = [...taskTemplates];
    [next[i], next[j]] = [next[j], next[i]];
    return saveTemplateOrder(next, '並び替えの保存に失敗しました');
});
_registerImpl('sortTemplates', (kind) => {
    const next = [...taskTemplates];
    if (kind === 'tag') {
        const order = t => { const k = TAGS.indexOf(t.tag); return k < 0 ? 999 : k; };
        next.sort((a, b) => order(a) - order(b));   // 同じ科目の中は今の順番のまま
    } else {
        next.sort((a, b) => a.name.localeCompare(b.name, 'ja'));
    }
    if (next.every((t, i) => t.id === taskTemplates[i].id)) { showToast('すでにその順番です'); return; }
    return saveTemplateOrder(next, '並び替えの保存に失敗しました');
});

_registerImpl('removeTaskTemplate', async (id) => {
    const prev = taskTemplates;
    const target = taskTemplates.find(t => t.id === id);
    taskTemplates = taskTemplates.filter(t => t.id !== id);
    try {
        await setDoc(doc(db,'users',currentUser.uid), { taskTemplates }, { merge: true });
        renderTemplates();
        if (target) showToast(`「${target.name}」を削除しました`);
    } catch(e) {
        taskTemplates = prev;
        showToast('削除に失敗しました');
    }
});

_registerImpl('startTaskFromTemplate', async (id) => {
    const tpl = taskTemplates.find(t => t.id === id);
    if (!tpl) return;
    const today = tasksDate || todayStr();
    const existing = tasks.find(t => t.name === tpl.name && t.tag === tpl.tag);
    setSyncState('syncing');
    try {
        if (existing) {
            if (existing.isRunning) {
                setSyncState('ok');
                showToast(`「${tpl.name}」は既に計測中です`);
                return;
            }
            await updateDoc(taskDocRef(today, existing.id), {
                isRunning:true, preSessionElapsed:existing.elapsedSeconds||0, sessionStartTime:Date.now()
            });
        } else {
            await setDoc(doc(db, 'users', currentUser.uid, 'days', today), {}, { merge: true });
            await addDoc(tasksCol(today), {
                name: tpl.name, tag: tpl.tag,
                startTime: new Date().toLocaleTimeString('ja-JP',{hour:'2-digit',minute:'2-digit'}),
                elapsedSeconds:0, isRunning:true, sessionStartTime:Date.now(), preSessionElapsed:0, laps:[],
                createdAt: Date.now()
            });
        }
        setSyncState('ok');
        showToast(`「${tpl.name}」を開始しました`);
    } catch(e) {
        console.error('startTaskFromTemplate', e);
        setSyncState('err');
        showToast('開始できませんでした');
    }
});

/* ── やることリスト ──
   users/{uid}/todos/{id} に1件ずつ保存する*/
let todosUnsub = null;
let todos = [];
const TODO_MAX = 100;

function sortTodos(list) {
    const undone = list.filter(t => !t.done).sort((a, b) => {
        if (a.due && b.due) return a.due.localeCompare(b.due) || (a.createdAt || 0) - (b.createdAt || 0);
        if (a.due) return -1;
        if (b.due) return 1;
        return (a.createdAt || 0) - (b.createdAt || 0);
    });
    const done = list.filter(t => t.done).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
    return [...undone, ...done];
}

function subscribeTodos() {
    if (!currentUser) return;
    if (todosUnsub) todosUnsub();
    todosUnsub = onSnapshot(
        collection(db, 'users', currentUser.uid, 'todos'),
        snap => {
            todos = sortTodos(snap.docs.map(d => ({ id: d.id, ...d.data() })));
            renderTodos();
        },
        err => { console.error('todos error', err); showToast('やることリストを読み込めませんでした'); }
    );
}

function todoDueLabel(t) {
    if (!t.due || !/^\d{4}-\d{2}-\d{2}$/.test(t.due)) return null;
    const today = todayStr();
    const [, m, d] = t.due.split('-');
    const md = `${Number(m)}/${Number(d)}`;
    if (t.done) return { text: `期限 ${md}`, overdue: false };
    if (t.due < today)  return { text: `期限切れ（${md}）`, overdue: true };
    if (t.due === today) return { text: '今日が期限', overdue: false, soon: true };
    return { text: `期限 ${md}`, overdue: false };
}

function renderTodos() {
    const list = document.getElementById('todo-list');
    if (!list) return;
    const doneCount = todos.filter(t => t.done).length;
    const openCount = todos.length - doneCount;
    document.getElementById('todo-summary').textContent = todos.length ? `未完了 ${openCount}件` : '';
    document.getElementById('insight-task-count').textContent = openCount ? `未完了 ${openCount}件` : '';
    document.getElementById('todo-empty').classList.toggle('hidden', todos.length > 0);
    document.getElementById('todo-clear-btn').classList.toggle('hidden', doneCount === 0);
    list.innerHTML = todos.map(t => {
        const due = todoDueLabel(t);
        const check = t.done
            ? '<svg width="12" height="12" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>'
            : '';
        return `<div class="flex items-center gap-3 px-3 py-2.5 rounded-2xl border border-slate-100 bg-slate-50 ${t.done ? 'opacity-60' : ''}">
            <button data-id="${esc(t.id)}" data-action="toggleTodo" data-args="[&quot;@id&quot;]" aria-label="${t.done ? '未完了に戻す' : '完了にする'}"
                    class="shrink-0 w-6 h-6 rounded-full border-2 flex items-center justify-center transition-all active:scale-90 ${t.done ? 'bg-slate-900 border-slate-900' : 'bg-white border-slate-300 hover:border-slate-500'}">${check}</button>
            <div class="flex-1 min-w-0">
                <div class="text-xs font-bold break-words ${t.done ? 'line-through text-slate-400' : 'text-slate-800'}">${esc(t.title)}</div>
                ${due ? `<div class="text-[10px] font-bold ${due.overdue ? 'text-red-500' : due.soon ? 'text-amber-600' : 'text-slate-400'}">${esc(due.text)}</div>` : ''}
            </div>
            <button data-id="${esc(t.id)}" data-action="deleteTodo" data-args="[&quot;@id&quot;]" aria-label="削除" class="shrink-0 text-slate-300 hover:text-red-400 transition-all text-xs font-bold leading-none p-1">x</button>
        </div>`;
    }).join('');
}

_registerImpl('openTodos', () => {
    document.getElementById('todoModal').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
});
_registerImpl('closeTodos', () => {
    document.getElementById('todoModal').classList.add('hidden');
    document.body.style.overflow = '';
});
document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !document.getElementById('todoModal').classList.contains('hidden')) window.closeTodos();
});

_registerImpl('openTemplates', () => {
    document.getElementById('templateModal').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
});
_registerImpl('closeTemplates', () => {
    templateEditMode = false;
    renderTemplateManageList();
    document.getElementById('templateModal').classList.add('hidden');
    document.body.style.overflow = '';
});
document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !document.getElementById('templateModal').classList.contains('hidden')) window.closeTemplates();
});

_registerImpl('addTodo', async () => {
    if (!currentUser) return;
    const inp = document.getElementById('todoTitleInput');
    const dueEl = document.getElementById('todoDueInput');
    const title = inp.value.trim();
    if (!title) { showToast('やることを入力してください'); return; }
    if (title.length > 50) { showToast('50文字以内で入力してください'); return; }
    if (todos.length >= TODO_MAX) { showToast(`登録できるのは${TODO_MAX}件までです。完了したものを削除してください`); return; }
    const due = /^\d{4}-\d{2}-\d{2}$/.test(dueEl.value) ? dueEl.value : null;
    if (todos.some(t => !t.done && t.title === title && (t.due || null) === due)) { showToast('同じやることが既にあります'); return; }
    try {
        await addDoc(collection(db, 'users', currentUser.uid, 'todos'), {
            title, due, done: false, createdAt: Date.now(), doneAt: null
        });
        inp.value = ''; dueEl.value = '';
    } catch (e) {
        console.error('addTodo error', e);
        showToast('追加できませんでした。通信状況を確認してください');
    }
});
document.getElementById('todoTitleInput')?.addEventListener('keydown', e => { if (e.key === 'Enter') window.addTodo(); });

_registerImpl('toggleTodo', async (id) => {
    if (!currentUser) return;
    const t = todos.find(x => x.id === id);
    if (!t) return;
    try {
        await updateDoc(doc(db, 'users', currentUser.uid, 'todos', id), t.done ? { done: false, doneAt: null } : { done: true, doneAt: Date.now() });
    } catch (e) {
        console.error('toggleTodo error', e);
        showToast('更新できませんでした');
    }
});

_registerImpl('deleteTodo', async (id) => {
    if (!currentUser) return;
    try {
        await deleteDoc(doc(db, 'users', currentUser.uid, 'todos', id));
    } catch (e) {
        console.error('deleteTodo error', e);
        showToast('削除できませんでした');
    }
});

_registerImpl('clearDoneTodos', async () => {
    if (!currentUser) return;
    const doneList = todos.filter(t => t.done);
    if (!doneList.length) return;
    if (!(await askConfirm(`完了した${doneList.length}件を削除しますか？（取り消せません）`))) return;
    try {
        await runLimited(doneList.map(t => () => deleteDoc(doc(db, 'users', currentUser.uid, 'todos', t.id))), 5);
        showToast('削除しました');
    } catch (e) {
        console.error('clearDoneTodos error', e);
        showToast('削除できませんでした。もう一度お試しください');
    }
});

/* ── ご意見箱 ──
   ・利用者: ご意見を feedback コレクションに送り、自分のご意見と管理者の返信を見る
   ・管理者: 全員のご意見を受け取り、返信・削除できる
   ・返信が届いた/ 未返信のご意見があるときは、アカウントのアイコンに赤い点を出す*/
let feedbackUnsub = null;
let adminFeedbackUnsub = null;
let myFeedback = [];
let adminFeedback = [];
const adminReplyDrafts = {};   // 管理者が入力中の返信
let lastFeedbackSentAt = 0;

function fmtFeedbackDate(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    if (isNaN(d)) return '';
    return d.toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function updateAccountBadge() {
    const el = document.getElementById('account-badge');
    if (!el) return;
    const unreadReplies = myFeedback.some(f => f.reply && f.replyRead !== true);
    const unanswered    = isAdmin && adminFeedback.some(f => !f.reply);
    el.classList.toggle('show', unreadReplies || unanswered);
}

function subscribeFeedback() {
    if (!currentUser) return;
    if (feedbackUnsub) feedbackUnsub();
    if (adminFeedbackUnsub) { adminFeedbackUnsub(); adminFeedbackUnsub = null; }

    // 自分のご意見と返信
    feedbackUnsub = onSnapshot(
        query(collection(db, 'feedback'), where('uid', '==', currentUser.uid)),
        snap => {
            myFeedback = snap.docs.map(d => ({ id: d.id, ...d.data() }))
                .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
            renderMyFeedback();
            updateAccountBadge();
            // アカウントページを開いているあいだに届いた返信は、その場で既読にする
            if (document.getElementById('page-account')?.classList.contains('active')) markRepliesRead();
        },
        err => { console.error('feedback (mine) error', err); }
    );

    const adminCard = document.getElementById('admin-feedback-card');
    if (adminCard) adminCard.classList.toggle('hidden', !isAdmin);
    if (isAdmin) {
        adminFeedbackUnsub = onSnapshot(
            query(collection(db, 'feedback'), orderBy('createdAt', 'desc')),
            snap => {
                adminFeedback = snap.docs.map(d => ({ id: d.id, ...d.data() }));
                renderAdminFeedback();
                updateAccountBadge();
            },
            err => { console.error('feedback (admin) error', err); showToast('ご意見を読み込めませんでした'); }
        );
    }
}

function renderMyFeedback() {
    const el = document.getElementById('feedback-mine');
    if (!el) return;
    if (!myFeedback.length) { el.innerHTML = ''; return; }
    el.innerHTML = '<div class="text-[10px] font-extrabold text-slate-400 uppercase tracking-widest">送ったご意見</div>' +
        myFeedback.slice(0, 20).map(f => `
        <div class="p-3.5 bg-slate-50 rounded-2xl border border-slate-100">
            <div class="text-[10px] font-bold text-slate-400 mb-1">${esc(fmtFeedbackDate(f.createdAt))}</div>
            <div class="text-xs font-bold text-slate-700 whitespace-pre-wrap break-words">${esc(f.message)}</div>
            ${f.reply ? `
            <div class="mt-3 p-3 bg-white rounded-xl border border-slate-200">
                <div class="text-[10px] font-extrabold text-slate-400 mb-1">管理者からの返信${f.repliedAt ? '（' + esc(fmtFeedbackDate(f.repliedAt)) + '）' : ''}</div>
                <div class="text-xs font-bold text-slate-700 whitespace-pre-wrap break-words">${esc(f.reply)}</div>
            </div>` : '<div class="mt-2 text-[10px] font-bold text-slate-300">返信をお待ちください</div>'}
        </div>`).join('');
}

function renderAdminFeedback() {
    const el = document.getElementById('admin-feedback-list');
    if (!el) return;
    // 入力途中の返信を保持してから描き直す
    el.querySelectorAll('textarea[data-fb-reply]').forEach(t => { adminReplyDrafts[t.dataset.fbReply] = t.value; });
    const unanswered = adminFeedback.filter(f => !f.reply).length;
    document.getElementById('admin-feedback-summary').textContent =
        adminFeedback.length ? `全${adminFeedback.length}件（未返信 ${unanswered}件）` : 'まだご意見は届いていません';
    el.innerHTML = adminFeedback.map(f => {
        const who = f.nickname ? `${esc(f.nickname)}` : '（ニックネームなし）';
        const draft = adminReplyDrafts[f.id] !== undefined ? adminReplyDrafts[f.id] : (f.reply || '');
        return `
        <div class="p-3.5 bg-slate-50 rounded-2xl border ${f.reply ? 'border-slate-100' : 'border-red-200'}">
            <div class="flex items-start justify-between gap-2 mb-1">
                <div class="min-w-0">
                    <div class="text-xs font-extrabold text-slate-900 truncate">${who}${f.reply ? '' : ' <span class="text-[9px] font-bold text-red-500">未返信</span>'}</div>
                    <div class="text-[10px] font-bold text-slate-400 truncate">${esc(f.email || '')} ・ ${esc(fmtFeedbackDate(f.createdAt))}</div>
                </div>
                <button data-id="${esc(f.id)}" data-action="deleteFeedback" data-args="[&quot;@id&quot;]" class="shrink-0 text-[10px] font-bold text-slate-300 hover:text-red-500 transition-all">削除</button>
            </div>
            <div class="text-xs font-bold text-slate-700 whitespace-pre-wrap break-words mb-2">${esc(f.message)}</div>
            <textarea data-fb-reply="${esc(f.id)}" rows="2" maxlength="1000" placeholder="返信を入力"
                      class="w-full px-3 py-2.5 rounded-xl border-2 border-slate-100 bg-white font-bold placeholder:text-slate-300 focus:outline-none focus:border-slate-900 transition-all text-xs resize-none">${esc(draft)}</textarea>
            <button data-id="${esc(f.id)}" data-action="replyFeedback" data-args="[&quot;@id&quot;]" class="mt-2 w-full py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-xl transition-all text-xs active:scale-95">${f.reply ? '返信を更新する' : '返信する'}</button>
        </div>`;
    }).join('');
}

// 未読の返信を既読にする
function markRepliesRead() {
    if (!currentUser) return;
    myFeedback.filter(f => f.reply && f.replyRead !== true).forEach(f => {
        updateDoc(doc(db, 'feedback', f.id), { replyRead: true })
            .catch(e => console.warn('markRepliesRead failed', e));
    });
}

_registerImpl('sendFeedback', async () => {
    if (!currentUser) return;
    const inp = document.getElementById('feedbackInput');
    const btn = document.getElementById('feedback-send-btn');
    const message = inp.value.trim();
    if (!message) { showToast('内容を入力してください'); return; }
    if (message.length > 1000) { showToast('1000文字以内で入力してください'); return; }
    if (Date.now() - lastFeedbackSentAt < 60000) { showToast('少し時間をおいて（1分ほど）送信してください'); return; }
    btn.disabled = true;
    try {
        // ご意見の本文と「最後に送った時刻」を1回の書き込みにまとめる。
        // Firestoreルール側が rateLimits/{uid} を見て、60秒に1回までに制限する。
        const batch = writeBatch(db);
        batch.set(doc(collection(db, 'feedback')), {
            uid: currentUser.uid,
            email: (currentUser.email || '').toLowerCase(),
            nickname: myNickname || '',
            message,
            createdAt: Date.now(),
            reply: null,
            repliedAt: null,
            replyRead: true
        });
        batch.set(doc(db, 'rateLimits', currentUser.uid), { lastFeedbackAt: serverTimestamp() });
        await batch.commit();
        lastFeedbackSentAt = Date.now();
        inp.value = '';
        document.getElementById('feedback-count').textContent = '0 / 1000';
        showToast('送信しました。ありがとうございます');
    } catch (e) {
        console.error('sendFeedback error', e);
        showToast(e && e.code === 'permission-denied' ? '続けて送信できません。1分ほど待ってから送ってください' : '送信できませんでした。通信状況を確認してください');
    } finally {
        btn.disabled = false;
    }
});

_registerImpl('replyFeedback', async (id) => {
    if (!isAdmin) return;
    const ta = [...document.querySelectorAll('textarea[data-fb-reply]')].find(t => t.dataset.fbReply === id);
    if (!ta) return;
    const reply = ta.value.trim();
    if (!reply) { showToast('返信を入力してください'); return; }
    try {
        await updateDoc(doc(db, 'feedback', id), { reply: reply.slice(0, 1000), repliedAt: Date.now(), replyRead: false });
        delete adminReplyDrafts[id];
        showToast('返信しました');
    } catch (e) {
        console.error('replyFeedback error', e);
        showToast('返信できませんでした');
    }
});

_registerImpl('deleteFeedback', async (id) => {
    if (!isAdmin) return;
    if (!(await askConfirm('このご意見を削除しますか？（取り消せません）'))) return;
    try {
        await deleteDoc(doc(db, 'feedback', id));
        delete adminReplyDrafts[id];
        showToast('削除しました');
    } catch (e) {
        console.error('deleteFeedback error', e);
        showToast('削除できませんでした');
    }
});

/* ── アカウント削除 ──
   本人確認→ データ削除 → アカウント削除 の順に行う。
   データ削除は途中で失敗しても、もう一度実行すれば続きから消せる*/
let deletingAccount = false;

function stopAllListeners() {
    tasks.forEach(t => { if (t.intervalId) clearInterval(t.intervalId); });
    if (taskUnsub) taskUnsub();
    if (lifeUnsub) lifeUnsub();
    if (feedbackUnsub) feedbackUnsub();
    if (adminFeedbackUnsub) adminFeedbackUnsub();
    if (todosUnsub) todosUnsub();
    taskUnsub = null; lifeUnsub = null; feedbackUnsub = null; adminFeedbackUnsub = null; todosUnsub = null;
}

// fnsを、同時に n 件ずつ実行する
async function runLimited(fns, n) {
    let i = 0;
    const worker = async () => { while (i < fns.length) { const f = fns[i++]; await f(); } };
    await Promise.all(Array.from({ length: Math.min(n, fns.length) }, worker));
}

async function deleteAllUserData(uid) {
    // 自分が送ったご意見
    try {
        const fb = await getDocs(query(collection(db, 'feedback'), where('uid', '==', uid)));
        await runLimited(fb.docs.map(d => () => deleteDoc(doc(db, 'feedback', d.id))), 5);
    } catch (e) { console.warn('delete feedback skipped', e); }
    // ご意見の連投制限用の記録
    try { await deleteDoc(doc(db, 'rateLimits', uid)); } catch (e) { console.warn('delete rateLimits skipped', e); }

    // daysと、その下の tasks
    const daysSnap = await getDocsFromServer(collection(db, 'users', uid, 'days'));
    const known = new Set(daysSnap.docs.map(d => d.id));
    // 生活ログの無い日は親の days ドキュメントが無いことがあるため、最も古い日〜今日を直接スキャンして補う
    const dates = new Set(known);
    const start = known.size ? new Date([...known].sort()[0] + 'T00:00:00') : (() => { const d = new Date(); d.setDate(d.getDate() - 30); return d; })();
    const end = new Date();
    if (!isNaN(start)) for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) dates.add(fmtDate(d));

    await runLimited([...dates].map(ds => async () => {
        const tasksSnap = await getDocsFromServer(collection(db, 'users', uid, 'days', ds, 'tasks'));
        await runLimited(tasksSnap.docs.map(t => () => deleteDoc(doc(db, 'users', uid, 'days', ds, 'tasks', t.id))), 10);
        if (known.has(ds)) await deleteDoc(doc(db, 'users', uid, 'days', ds));
    }), 8);

    // やることリスト
    const todoSnap = await getDocsFromServer(collection(db, 'users', uid, 'todos'));
    await runLimited(todoSnap.docs.map(t => () => deleteDoc(doc(db, 'users', uid, 'todos', t.id))), 10);

    await deleteDoc(doc(db, 'users', uid));
}

function deleteAccountErrMsg(e, step) {
    const code = e && e.code;
    if (step === 'auth') {
        if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') return 'パスワードが違います';
        if (code === 'auth/too-many-requests') return 'しばらく時間をおいてから再試行してください';
        if (code === 'auth/network-request-failed') return 'ネットワークエラー。接続を確認してください';
        return '本人確認に失敗しました。もう一度お試しください';
    }
    if (step === 'data') return 'データの削除に失敗しました。通信状況を確認して、もう一度お試しください（途中まで削除されている場合があります）';
    return 'アカウントの削除に失敗しました。ログインし直してから、もう一度お試しください';
}

_registerImpl('openDeleteAccount', () => {
    document.getElementById('delete-pass-input').value = '';
    document.getElementById('delete-err').textContent = '';
    document.getElementById('deleteAccountModal').classList.remove('hidden');
});

_registerImpl('closeDeleteAccount', () => {
    if (deletingAccount) return; // 削除の途中では閉じさせない
    document.getElementById('deleteAccountModal').classList.add('hidden');
    document.getElementById('delete-pass-input').value = '';
    document.getElementById('delete-err').textContent = '';
});

_registerImpl('doDeleteAccount', async () => {
    if (!currentUser || deletingAccount) return;
    const user = currentUser;
    const errEl = document.getElementById('delete-err');
    const btn = document.getElementById('delete-confirm-btn');
    errEl.style.color = ''; errEl.textContent = '';
    let step = 'auth';
    let stopped = false;
    deletingAccount = true;
    btn.disabled = true;
    try {
        // 1. 本人確認
        const pass = document.getElementById('delete-pass-input').value;
        if (!pass) { errEl.textContent = 'パスワードを入力してください'; return; }
        btn.textContent = '確認中...';
        await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, pass));
        // 2. データの削除
        step = 'data';
        btn.textContent = '削除中...';
        stopAllListeners(); stopped = true;
        await deleteAllUserData(user.uid);
        // 3. アカウントの削除
        step = 'account';
        await deleteUser(user);
        location.href = '../index.html';
    } catch (e) {
        console.error('doDeleteAccount error', step, e);
        errEl.textContent = deleteAccountErrMsg(e, step);
        if (stopped) { // 画面の更新を元に戻す
            subscribeToday(); subscribeLifeLog(); subscribeFeedback(); subscribeTodos();
        }
    } finally {
        deletingAccount = false;
        btn.disabled = false;
        btn.textContent = '削除する';
    }
});
document.getElementById('delete-pass-input')?.addEventListener('keydown', e => { if (e.key === 'Enter') window.doDeleteAccount(); });

function applyDarkMode(dark) {
    const html = document.documentElement;
    if (dark) html.classList.add('dark');
    else      html.classList.remove('dark');
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = dark ? '#0f172a' : '#f8fafc';
}

function syncDarkToggle() {
    const pref   = localStorage.getItem('darkPref') || 'system';
    const sysDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const isDark  = pref === 'dark' || (pref === 'system' && sysDark);
    applyDarkMode(isDark);

    // ボタンUIを更新
    const labels  = { system:'システムに従う', light:'ライトモード', dark:'ダークモード' };
    const labelEl = document.getElementById('dark-label');
    if (labelEl) labelEl.textContent = labels[pref] || labels.system;

    ['system','light','dark'].forEach(p => {
        const btn = document.getElementById('dark-btn-' + p);
        if (!btn) return;
        const active = p === pref;
        btn.className = `flex-1 py-2.5 text-xs font-bold rounded-2xl border-2 transition-all active:scale-95 ${
            active ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-500 border-slate-100'
        }`;
    });
}

_registerImpl('setDarkPref', async (pref) => {
    localStorage.setItem('darkPref', pref);
    syncDarkToggle();
    // Firestoreに保存
    if (currentUser) {
        try {
            await setDoc(doc(db,'users',currentUser.uid), { darkPref: pref }, { merge: true });
        } catch(e) {
            console.error('setDarkPref save error', e);
        }
    }
});

// OSのダークモード変更をリアルタイム検知
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    const pref = localStorage.getItem('darkPref') || 'system';
    if (pref === 'system') {
        syncDarkToggle();
    }
});


function showToast(msg) {
    const old = document.getElementById('_toast'); if(old) old.remove();
    const t = document.createElement('div');
    t.id='_toast';
    t.className='fixed bottom-24 left-1/2 -translate-x-1/2 bg-slate-900 text-white px-6 py-3 rounded-2xl shadow-xl z-[100] text-xs font-bold toast-animate whitespace-nowrap';
    t.innerText=msg; document.body.appendChild(t);
    setTimeout(()=>t.remove(),3000);
}
_registerImpl('showToast', showToast);

document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('#bottom-nav .bnav-item').forEach(item => {
        item.setAttribute('role', 'button');
        item.addEventListener('click', () => {
            const pageId = item.getAttribute('data-tab');
            if (pageId && typeof window.switchPage === 'function') {
                window.switchPage(pageId);
            }
        });
    });
});

// Service Worker 無効化済み
