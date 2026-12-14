/* 先生と校長の管理パネル */
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getAuth, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, addDoc, updateDoc, deleteDoc, deleteField, collection, getDocs, query, where, orderBy, limit } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import { firebaseConfig } from "/assets/firebase-config.js";
import { todayStr, rangeFor, fmtHM, sumSeconds, breakdownByTag, trailingEmptyDays, goalPercent, buildCsv } from "/assets/teacher-lib.js";

const app  = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db   = getFirestore(app);
const $ = id => document.getElementById(id);

let me = null, myEmail = '', staff = null, isPrincipal = false;
let staffList = [], classes = [], current = null, members = [], period = 'week';
const cache = new Map();

function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
}
function setMsg(text, ok = false) {
    const m = $('msg');
    m.textContent = text || '';
    m.classList.toggle('text-red-500', !ok);
    m.classList.toggle('text-slate-500', ok);
}
const byName = (a, b) => (a.name || '').localeCompare(b.name || '', 'ja');
const md = d => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;
const roleName = () => isPrincipal ? '校長' : '先生';
const ownName = () => (staff && staff.name) || roleName();

async function pool(items, n, fn) {
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
        while (i < items.length) { const k = i++; await fn(items[k]); }
    }));
}
function genCode() {
    const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', b = new Uint8Array(8);
    crypto.getRandomValues(b);
    return Array.from(b, x => a[x % a.length]).join('');
}

/* ───── 起動 ───── */
onAuthStateChanged(auth, async (u) => {
    if (!u || !u.emailVerified) { location.href = '/index.html'; return; }
    me = u; myEmail = (u.email || '').toLowerCase();
    try { await u.getIdToken(true); } catch (e) { /* 取れなくても続ける */ }
    let snap = null;
    try { snap = await getDoc(doc(db, 'staff', myEmail)); } catch (e) { console.error(e); }
    if (!snap || !snap.exists()) {
        const g = $('gate-msg');
        g.replaceChildren(el('span', '', '管理パネルを使えるアカウントではありません。'));
        const back = el('a', 'underline', '学習ログへ');
        back.href = '/dash/index.html';
        g.appendChild(back);
        return;
    }
    staff = snap.data();
    isPrincipal = staff.role === 'principal';
    renderProfile();
    $('classes-title').textContent = isPrincipal ? 'クラス' : '担当クラス';
    if (isPrincipal) { $('principal-area').classList.remove('hidden'); await loadStaffList(); }
    await loadClasses();
    $('gate').classList.add('hidden');
    $('app').classList.remove('hidden');
});

function renderProfile() {
    $('my-name').value = staff.name || '';
    $('who').textContent = `${staff.name || ''}　${roleName()}　${myEmail}`.trim();
}

$('logout-btn').addEventListener('click', async () => {
    try { await signOut(auth); } finally { location.href = '/index.html'; }
});

$('save-name-btn').addEventListener('click', async () => {
    const name = $('my-name').value.trim();
    if (!name) { setMsg('表示名を入力してください'); return; }
    try {
        await updateDoc(doc(db, 'staff', myEmail), { name });
        staff.name = name; renderProfile(); setMsg('保存しました', true);
    } catch (e) { console.error(e); setMsg('保存できませんでした'); }
});

/* ───── 校長：先生の管理 ───── */
async function loadStaffList() {
    const snap = await getDocs(collection(db, 'staff'));
    staffList = snap.docs.map(d => ({ email: d.id, ...d.data() }))
        .sort((a, b) => (a.role === 'principal' ? -1 : 0) - (b.role === 'principal' ? -1 : 0) || byName(a, b));
    const box = $('staff-list');
    box.replaceChildren();
    staffList.forEach(s => {
        const row = el('div', 'flex items-center gap-2');
        const info = el('div', 'flex-1 min-w-0');
        info.appendChild(el('p', 'text-sm font-extrabold text-slate-900 truncate', `${s.name || ''}${s.role === 'principal' ? '　校長' : ''}`));
        info.appendChild(el('p', 'text-[11px] font-bold text-slate-400 truncate', s.email));
        row.appendChild(info);
        const rn = el('button', 'px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-500 font-bold rounded-2xl transition-all text-xs shrink-0', '名前');
        rn.type = 'button';
        rn.addEventListener('click', () => renameStaff(s));
        row.appendChild(rn);
        if (s.role === 'teacher') {
            const del = el('button', 'px-3 py-2 bg-slate-100 hover:bg-red-50 text-slate-500 hover:text-red-500 font-bold rounded-2xl transition-all text-xs shrink-0', '削除');
            del.type = 'button';
            del.addEventListener('click', () => removeStaff(s));
            row.appendChild(del);
        }
        box.appendChild(row);
    });
}

$('add-staff-btn').addEventListener('click', async () => {
    const email = $('staff-email').value.trim().toLowerCase();
    const name = $('staff-name').value.trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !name) { setMsg('メールアドレスと表示名を入力してください'); return; }
    try {
        const ref = doc(db, 'staff', email);
        if ((await getDoc(ref)).exists()) { setMsg('そのメールアドレスはすでに登録されています'); return; }
        await setDoc(ref, { role: 'teacher', name, addedAt: Date.now() });
        $('staff-email').value = ''; $('staff-name').value = '';
        setMsg('追加しました', true);
        await loadStaffList();
        if (current) renderTeacherChecks();
    } catch (e) { console.error(e); setMsg('追加できませんでした'); }
});

async function renameStaff(s) {
    const name = (prompt('表示名', s.name || '') || '').trim();
    if (!name || name === s.name) return;
    try { await updateDoc(doc(db, 'staff', s.email), { name }); await loadStaffList(); }
    catch (e) { console.error(e); setMsg('変更できませんでした'); }
}

async function removeStaff(s) {
    if (!confirm(`${s.name || s.email} さんを先生から外しますか？`)) return;
    try { await deleteDoc(doc(db, 'staff', s.email)); await loadStaffList(); if (current) renderTeacherChecks(); }
    catch (e) { console.error(e); setMsg('削除できませんでした'); }
}

/* ───── クラス ───── */
async function loadClasses(selectId) {
    const list = $('class-list');
    list.replaceChildren();
    try {
        const snap = isPrincipal
            ? await getDocs(collection(db, 'classes'))
            : await getDocs(query(collection(db, 'classes'), where('teacherEmails', 'array-contains', myEmail)));
        classes = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort(byName);
        classes.forEach(c => {
            const b = el('button', 'px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-2xl transition-all text-xs', c.name);
            b.type = 'button';
            b.addEventListener('click', () => openClass(c));
            list.appendChild(b);
        });
        if (isPrincipal) fillClassSelects();
        const target = classes.find(c => c.id === selectId);
        if (target) await openClass(target);
    } catch (e) { console.error(e); setMsg('クラスを読み込めませんでした'); }
}

function fillClassSelects() {
    ['move-from', 'move-to'].forEach(id => {
        const s = $(id), prev = s.value;
        s.replaceChildren();
        classes.forEach(c => { const o = el('option', '', c.name); o.value = c.id; s.appendChild(o); });
        if (classes.some(c => c.id === prev)) s.value = prev;
    });
}

$('create-class-btn').addEventListener('click', async () => {
    const name = $('new-class-name').value.trim();
    if (!name) { setMsg('クラス名を入力してください'); return; }
    const id = genCode();
    try {
        await setDoc(doc(db, 'classes', id), { name, teacherEmails: [myEmail], createdAt: Date.now() });
        $('new-class-name').value = ''; setMsg('');
        await loadClasses(id);
    } catch (e) { console.error(e); setMsg('クラスを作成できませんでした'); }
});

async function openClass(c) {
    current = c; cache.clear(); setMsg('');
    ['class-detail', 'notice-card', 'assign-card'].forEach(id => $(id).classList.remove('hidden'));
    $('student-detail').classList.add('hidden');
    $('class-title').textContent = c.name;
    $('class-code').textContent = c.id;
    $('goal-hours').value = c.goalMinutes ? c.goalMinutes / 60 : '';
    $('exam-name').value = c.examName || '';
    $('exam-date').value = c.examDate || '';
    $('assign-teachers').classList.toggle('hidden', !isPrincipal);
    if (isPrincipal) renderTeacherChecks();
    paintPeriod();
    await Promise.all([loadMembers(), loadNotices(), loadAssignments()]);
}

function renderTeacherChecks() {
    const box = $('teacher-checks');
    box.replaceChildren();
    staffList.forEach(s => {
        const lab = el('label', 'flex items-center gap-2 text-xs font-bold text-slate-700');
        const cb = document.createElement('input');
        cb.type = 'checkbox'; cb.value = s.email;
        cb.checked = (current.teacherEmails || []).includes(s.email);
        lab.appendChild(cb);
        lab.appendChild(el('span', '', s.name || s.email));
        box.appendChild(lab);
    });
}

$('save-teachers-btn').addEventListener('click', async () => {
    const emails = [...$('teacher-checks').querySelectorAll('input:checked')].map(i => i.value);
    if (!emails.length) { setMsg('担任の先生を1人以上選んでください'); return; }
    try {
        await updateDoc(doc(db, 'classes', current.id), { teacherEmails: emails });
        current.teacherEmails = emails; setMsg('保存しました', true);
    } catch (e) { console.error(e); setMsg('保存できませんでした'); }
});

$('save-settings-btn').addEventListener('click', async () => {
    const hours = parseFloat($('goal-hours').value);
    const upd = {
        goalMinutes: Number.isFinite(hours) && hours > 0 ? Math.round(hours * 60) : deleteField(),
        examName: $('exam-name').value.trim() || deleteField(),
        examDate: $('exam-date').value || deleteField(),
    };
    try {
        await updateDoc(doc(db, 'classes', current.id), upd);
        const s = await getDoc(doc(db, 'classes', current.id));
        current = { id: current.id, ...s.data() };
        classes = classes.map(c => c.id === current.id ? current : c);
        renderTable(); setMsg('保存しました', true);
    } catch (e) { console.error(e); setMsg('保存できませんでした'); }
});

$('rename-btn').addEventListener('click', async () => {
    const name = (prompt('新しいクラス名', current.name) || '').trim();
    if (!name || name === current.name) return;
    try { await updateDoc(doc(db, 'classes', current.id), { name }); await loadClasses(current.id); }
    catch (e) { console.error(e); setMsg('クラス名を変えられませんでした'); }
});

async function removeMember(classId, uid) {
    const t = await getDocs(collection(db, 'classes', classId, 'members', uid, 'totals'));
    await Promise.all(t.docs.map(d => deleteDoc(d.ref)));
    await deleteDoc(doc(db, 'classes', classId, 'members', uid));
}

async function moveStudent(m, fromId, toId) {
    const to = await getDoc(doc(db, 'classes', toId));
    if (!to.exists()) throw new Error('移動先のクラスがありません');
    const newRef = doc(db, 'classes', toId, 'members', m.uid);
    await setDoc(newRef, { name: m.name, joinedAt: Date.now(), share: m.share });
    try { await updateDoc(doc(db, 'users', m.uid), { classId: toId }); }
    catch (e) { await deleteDoc(newRef).catch(() => {}); throw e; }
    await removeMember(fromId, m.uid);
}

$('delete-class-btn').addEventListener('click', async () => {
    if (!confirm(`クラス「${current.name}」を削除しますか？\n生徒の登録、お知らせ、課題も消えます。`)) return;
    try {
        const id = current.id;
        const ms = await getDocs(collection(db, 'classes', id, 'members'));
        await pool(ms.docs, 5, m => removeMember(id, m.id));
        for (const sub of ['notices', 'assignments']) {
            const s = await getDocs(collection(db, 'classes', id, sub));
            await Promise.all(s.docs.map(d => deleteDoc(d.ref)));
        }
        await deleteDoc(doc(db, 'classes', id));
        current = null;
        ['class-detail', 'student-detail', 'notice-card', 'assign-card'].forEach(x => $(x).classList.add('hidden'));
        await loadClasses();
    } catch (e) { console.error(e); setMsg('クラスを削除できませんでした'); }
});

$('copy-code-btn').addEventListener('click', async () => {
    if (!current) return;
    const b = $('copy-code-btn');
    try { await navigator.clipboard.writeText(current.id); b.textContent = 'コピーしました'; }
    catch (e) { b.textContent = '長押しでコピー'; }
    setTimeout(() => { b.textContent = 'コピー'; }, 1800);
});

/* ───── 校長：年度替わり ───── */
$('move-all-btn').addEventListener('click', async () => {
    const from = $('move-from').value, to = $('move-to').value;
    if (!from || !to || from === to) { setMsg('移動元と移動先に別のクラスを選んでください'); return; }
    if (!confirm('移動元の生徒を全員、移動先のクラスへ移しますか？')) return;
    try {
        const ms = (await getDocs(collection(db, 'classes', from, 'members'))).docs
            .map(d => ({ uid: d.id, name: d.data().name, share: d.data().share || 'all' }));
        let done = 0;
        for (const m of ms) { await moveStudent(m, from, to); setMsg(`移動中 ${++done} / ${ms.length}`, true); }
        setMsg(`${ms.length}人を移動しました`, true);
        if (current) await openClass(current);
    } catch (e) { console.error(e); setMsg('移動の途中で止まりました。もう一度実行すると、残りの生徒を移せます'); }
});

$('clear-all-btn').addEventListener('click', async () => {
    const from = $('move-from').value;
    if (!from || !confirm('移動元の生徒を全員、クラスから外しますか？')) return;
    try {
        const ms = await getDocs(collection(db, 'classes', from, 'members'));
        await pool(ms.docs, 5, m => removeMember(from, m.id));
        setMsg(`${ms.size}人を外しました`, true);
        if (current) await openClass(current);
    } catch (e) { console.error(e); setMsg('外せませんでした'); }
});

/* ───── 生徒の一覧と学習時間 ───── */
async function loadMembers() {
    $('member-count').textContent = '読み込み中...';
    try {
        const ms = await getDocs(collection(db, 'classes', current.id, 'members'));
        members = ms.docs.map(m => ({ uid: m.id, name: m.data().name || '（名前なし）', share: m.data().share || 'all' })).sort(byName);
        await loadPeriodData();
        $('member-count').textContent = `生徒 ${members.length} 人`;
        renderTable();
    } catch (e) { console.error(e); $('member-count').textContent = '読み込めませんでした'; }
}

async function fetchDay(m, date) {
    const key = `${m.uid}|${date}`;
    if (cache.has(key)) return;
    try {
        if (m.share === 'total') {
            const s = await getDoc(doc(db, 'classes', current.id, 'members', m.uid, 'totals', date));
            cache.set(key, { seconds: s.exists() ? (s.data().seconds || 0) : 0 });
        } else {
            const s = await getDocs(collection(db, 'users', m.uid, 'days', date, 'tasks'));
            cache.set(key, { tasks: s.docs.map(x => x.data()) });
        }
    } catch (e) { cache.set(key, { tasks: [] }); }
}

async function loadPeriodData() {
    const dates = rangeFor(period, todayStr());
    const jobs = [];
    members.forEach(m => dates.forEach(d => jobs.push([m, d])));
    await pool(jobs, 10, ([m, d]) => fetchDay(m, d));
}

function secondsOf(m, date) {
    const v = cache.get(`${m.uid}|${date}`);
    if (!v) return 0;
    return v.seconds !== undefined ? v.seconds : sumSeconds(v.tasks || []);
}

function rowStats(m, dates) {
    const byDate = {};
    let total = 0;
    dates.forEach(d => { byDate[d] = secondsOf(m, d); total += byDate[d]; });
    return { byDate, total };
}

function renderTable() {
    const t = $('week-table');
    t.replaceChildren();
    const dates = rangeFor(period, todayStr());
    const showDays = period !== 'month';
    const goal = current && current.goalMinutes;
    const showGoal = !!goal && period !== 'month';
    const head = el('tr', 'text-slate-400');
    head.appendChild(el('th', 'text-left py-2 pr-3', '名前'));
    if (showDays) dates.forEach(d => head.appendChild(el('th', 'py-2 px-2 text-center', md(d))));
    head.appendChild(el('th', 'py-2 pl-3 text-right', '合計'));
    if (showGoal) head.appendChild(el('th', 'py-2 pl-3 text-right', '目標'));
    t.appendChild(head);
    if (!members.length) {
        const r = el('tr'); const c = el('td', 'py-4 text-slate-300', 'まだ生徒がいません');
        c.colSpan = 4 + dates.length; r.appendChild(c); t.appendChild(r);
        return;
    }
    members.forEach(m => {
        const { byDate, total } = rowStats(m, dates);
        const row = el('tr', 'border-t border-slate-100');
        const th = el('th', 'text-left py-3 pr-3');
        const btn = el('button', 'font-extrabold text-slate-900 underline decoration-slate-300 text-left', m.name);
        btn.type = 'button';
        btn.addEventListener('click', () => showStudent(m));
        th.appendChild(btn);
        if (m.share === 'total') th.appendChild(el('span', 'ml-2 text-[10px] text-slate-300', '合計のみ'));
        if (period !== 'lastweek') {
            const n = trailingEmptyDays(dates, byDate);
            if (n >= 3) th.appendChild(el('span', 'ml-2 text-[10px] text-red-500', `${n}日記録なし`));
        }
        row.appendChild(th);
        if (showDays) dates.forEach(d => row.appendChild(el('td', 'py-3 px-2 text-center ' + (byDate[d] > 0 ? '' : 'text-slate-300'), fmtHM(byDate[d]))));
        row.appendChild(el('td', 'py-3 pl-3 text-right font-extrabold', fmtHM(total)));
        if (showGoal) {
            const p = goalPercent(total, goal);
            row.appendChild(el('td', 'py-3 pl-3 text-right ' + (p >= 100 ? 'text-emerald-600 font-extrabold' : 'text-slate-400'), `${p}%`));
        }
        t.appendChild(row);
    });
}

function paintPeriod() {
    ['week', 'lastweek', 'month'].forEach(k => {
        const b = $('period-' + k), on = k === period;
        b.classList.toggle('bg-slate-900', on); b.classList.toggle('text-white', on);
        b.classList.toggle('bg-slate-100', !on); b.classList.toggle('text-slate-500', !on);
    });
}
['week', 'lastweek', 'month'].forEach(k => $('period-' + k).addEventListener('click', async () => {
    if (!current || k === period) return;
    period = k; paintPeriod();
    $('student-detail').classList.add('hidden');
    $('member-count').textContent = '読み込み中...';
    await loadPeriodData();
    $('member-count').textContent = `生徒 ${members.length} 人`;
    renderTable();
}));
$('reload-btn').addEventListener('click', () => { if (current) { cache.clear(); loadMembers(); } });

$('csv-btn').addEventListener('click', () => {
    if (!current) return;
    const dates = rangeFor(period, todayStr());
    const rows = [['名前', '共有', ...dates, '合計（分）']];
    members.forEach(m => {
        const { byDate, total } = rowStats(m, dates);
        rows.push([m.name, m.share === 'total' ? '合計のみ' : '全部', ...dates.map(d => Math.round(byDate[d] / 60)), Math.round(total / 60)]);
    });
    const blob = new Blob([buildCsv(rows)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${current.name}_${dates[0]}_${dates[dates.length - 1]}.csv`.replace(/[\\/:*?"<>|]/g, '_');
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
});

/* ───── 生徒の詳細 ───── */
let shown = null;
function showStudent(m) {
    shown = m;
    $('student-detail').classList.remove('hidden');
    $('student-title').textContent = `${m.name} さん`;
    const dates = rangeFor(period, todayStr());
    const { byDate } = rowStats(m, dates);
    const log = $('student-log');
    log.replaceChildren();

    const max = Math.max(1, ...dates.map(d => byDate[d]));
    const bars = el('div', 'space-y-1');
    dates.forEach(d => {
        const r = el('div', 'flex items-center gap-2 text-[11px] font-bold text-slate-500');
        r.appendChild(el('span', 'w-10 shrink-0', md(d)));
        const track = el('div', 'flex-1 h-2 bg-slate-100 rounded-full');
        const fill = el('div', 'h-2 bg-slate-900 rounded-full');
        fill.style.width = `${Math.round(byDate[d] / max * 100)}%`;
        track.appendChild(fill); r.appendChild(track);
        r.appendChild(el('span', 'w-10 text-right shrink-0', fmtHM(byDate[d])));
        bars.appendChild(r);
    });
    log.appendChild(bars);

    if (m.share === 'total') {
        log.appendChild(el('p', 'text-xs font-bold text-slate-400', '合計時間だけ共有されています'));
    } else {
        const daysMap = Object.fromEntries(dates.map(d => [d, (cache.get(`${m.uid}|${d}`) || {}).tasks || []]));
        const bd = breakdownByTag(daysMap);
        const sum = bd.reduce((s, x) => s + x.seconds, 0) || 1;
        if (bd.length) {
            const box = el('div', 'space-y-1');
            bd.forEach(x => {
                const r = el('div', 'flex items-center gap-2 text-[11px] font-bold text-slate-500');
                r.appendChild(el('span', 'w-16 shrink-0 truncate', x.tag));
                const track = el('div', 'flex-1 h-2 bg-slate-100 rounded-full');
                const fill = el('div', 'h-2 bg-slate-400 rounded-full');
                fill.style.width = `${Math.round(x.seconds / sum * 100)}%`;
                track.appendChild(fill); r.appendChild(track);
                r.appendChild(el('span', 'w-14 text-right shrink-0', `${fmtHM(x.seconds)} ${Math.round(x.seconds / sum * 100)}%`));
                box.appendChild(r);
            });
            log.appendChild(box);
        }
        dates.slice(-7).reverse().forEach(d => {
            const tasks = daysMap[d];
            if (!tasks.length) return;
            const box = el('div');
            box.appendChild(el('p', 'text-[11px] font-bold text-slate-400 mb-1', `${md(d)}　合計 ${fmtHM(sumSeconds(tasks))}`));
            tasks.forEach(tk => {
                const ranges = (tk.laps || []).filter(l => /^\d\d:\d\d$/.test(l.start)).map(l => `${l.start}〜${l.end}`).join('，');
                box.appendChild(el('p', 'text-xs font-bold text-slate-700 py-1', `${tk.name || '（無題）'}${tk.tag ? `（${tk.tag}）` : ''}　${fmtHM(sumSeconds([tk]))}${ranges ? `　${ranges}` : ''}`));
            });
            log.appendChild(box);
        });
    }

    $('student-move-wrap').classList.toggle('hidden', !isPrincipal);
    if (isPrincipal) {
        const s = $('student-move-to');
        s.replaceChildren();
        classes.filter(c => c.id !== current.id).forEach(c => { const o = el('option', '', c.name); o.value = c.id; s.appendChild(o); });
    }
    $('student-detail').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

$('remove-btn').addEventListener('click', async () => {
    if (!shown || !confirm(`${shown.name} さんをこのクラスから外しますか？`)) return;
    try { await removeMember(current.id, shown.uid); $('student-detail').classList.add('hidden'); await loadMembers(); }
    catch (e) { console.error(e); setMsg('外せませんでした'); }
});

$('student-move-btn').addEventListener('click', async () => {
    const to = $('student-move-to').value;
    if (!shown || !to) return;
    try { await moveStudent(shown, current.id, to); $('student-detail').classList.add('hidden'); setMsg('移しました', true); await loadMembers(); }
    catch (e) { console.error(e); setMsg('移せませんでした'); }
});

/* ───── お知らせ ───── */
async function loadNotices() {
    const box = $('notice-list');
    box.replaceChildren();
    try {
        const s = await getDocs(query(collection(db, 'classes', current.id, 'notices'), orderBy('createdAt', 'desc'), limit(10)));
        s.docs.forEach(d => {
            const n = d.data(), row = el('div', 'flex items-start gap-2');
            const body = el('div', 'flex-1 min-w-0');
            body.appendChild(el('p', 'text-xs font-bold text-slate-700 whitespace-pre-wrap break-words', n.text));
            body.appendChild(el('p', 'text-[10px] font-bold text-slate-300 mt-1', `${n.by}　${new Date(n.createdAt).toLocaleDateString('ja-JP')}`));
            row.appendChild(body);
            const del = el('button', 'px-3 py-2 bg-slate-100 hover:bg-red-50 text-slate-500 hover:text-red-500 font-bold rounded-2xl transition-all text-xs shrink-0', '削除');
            del.type = 'button';
            del.addEventListener('click', async () => { try { await deleteDoc(d.ref); await loadNotices(); } catch (e) { console.error(e); setMsg('削除できませんでした'); } });
            row.appendChild(del);
            box.appendChild(row);
        });
    } catch (e) { console.error(e); }
}

$('post-notice-btn').addEventListener('click', async () => {
    const text = $('notice-text').value.trim();
    if (!text) return;
    try {
        await addDoc(collection(db, 'classes', current.id, 'notices'), { text, by: ownName(), createdAt: Date.now() });
        $('notice-text').value = ''; await loadNotices();
    } catch (e) { console.error(e); setMsg('投稿できませんでした'); }
});

/* ───── 課題 ───── */
async function loadAssignments() {
    const box = $('assign-list');
    box.replaceChildren();
    try {
        const s = await getDocs(query(collection(db, 'classes', current.id, 'assignments'), orderBy('due'), limit(30)));
        s.docs.forEach(d => {
            const a = d.data(), row = el('div', 'flex items-center gap-2');
            const meta = [a.subject, a.targetMinutes ? `${a.targetMinutes}分` : '', `期限 ${md(a.due)}`].filter(Boolean).join('　');
            const body = el('div', 'flex-1 min-w-0');
            body.appendChild(el('p', 'text-xs font-extrabold text-slate-900 truncate', a.title));
            body.appendChild(el('p', 'text-[11px] font-bold text-slate-400', meta));
            row.appendChild(body);
            const del = el('button', 'px-3 py-2 bg-slate-100 hover:bg-red-50 text-slate-500 hover:text-red-500 font-bold rounded-2xl transition-all text-xs shrink-0', '削除');
            del.type = 'button';
            del.addEventListener('click', async () => { try { await deleteDoc(d.ref); await loadAssignments(); } catch (e) { console.error(e); setMsg('削除できませんでした'); } });
            row.appendChild(del);
            box.appendChild(row);
        });
    } catch (e) { console.error(e); }
}

$('post-assign-btn').addEventListener('click', async () => {
    const title = $('as-title').value.trim(), due = $('as-due').value;
    if (!title || !due) { setMsg('課題名と期限を入力してください'); return; }
    const data = { title, due, createdAt: Date.now() };
    const subject = $('as-subject').value.trim();
    const minutes = parseInt($('as-minutes').value, 10);
    if (subject) data.subject = subject;
    if (Number.isFinite(minutes) && minutes > 0) data.targetMinutes = Math.min(minutes, 1440);
    try {
        await addDoc(collection(db, 'classes', current.id, 'assignments'), data);
        ['as-title', 'as-subject', 'as-minutes', 'as-due'].forEach(i => { $(i).value = ''; });
        await loadAssignments();
    } catch (e) { console.error(e); setMsg('追加できませんでした'); }
});
