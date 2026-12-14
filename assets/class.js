/* 生徒用：クラスへの参加、共有範囲、お知らせと課題 */
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, deleteDoc, deleteField, collection, getDocs, query, orderBy, limit } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import { firebaseConfig } from "/assets/firebase-config.js";
import { todayStr, daysUntil } from "/assets/teacher-lib.js";

const app  = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db   = getFirestore(app);
const $ = id => document.getElementById(id);
const setMsg = s => { $('msg').textContent = s || ''; };
const md = d => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;

function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
}

let user = null, userRef = null, classId = null, member = null;

onAuthStateChanged(auth, async (u) => {
    if (!u || !u.emailVerified) { location.href = '/index.html'; return; }
    user = u; userRef = doc(db, 'users', u.uid);
    try { await u.getIdToken(true); } catch (e) { /* 取れなくても続ける */ }
    try {
        const s = await getDoc(doc(db, 'staff', (u.email || '').toLowerCase()));
        $('teacher-link').classList.toggle('hidden', !s.exists());
    } catch (e) { /* 先生でなければ読めない */ }
    await render();
    $('gate').classList.add('hidden');
    $('app').classList.remove('hidden');
});

async function clearMembership(message) {
    try { await setDoc(userRef, { classId: deleteField() }, { merge: true }); } catch (e) { console.error(e); }
    classId = null;
    ['joined', 'notice-card', 'assign-card'].forEach(id => $(id).classList.add('hidden'));
    $('join-form').classList.remove('hidden');
    if (message) setMsg(message);
}

async function render() {
    let d = {};
    try { const s = await getDoc(userRef); d = s.exists() ? s.data() : {}; } catch (e) { console.error(e); }
    classId = d.classId || null;
    $('joined').classList.toggle('hidden', !classId);
    $('join-form').classList.toggle('hidden', !!classId);
    ['notice-card', 'assign-card'].forEach(id => $(id).classList.add('hidden'));
    if (!classId) return;

    let cls = null;
    try { const c = await getDoc(doc(db, 'classes', classId)); if (c.exists()) cls = c.data(); } catch (e) { console.error(e); }
    if (!cls) { await clearMembership('このクラスは削除されました。別のクラスコードで参加できます'); return; }
    member = null;
    try { const m = await getDoc(doc(db, 'classes', classId, 'members', user.uid)); if (m.exists()) member = m.data(); } catch (e) { console.error(e); }
    if (!member) { await clearMembership('このクラスから外されています。別のクラスコードで参加できます'); return; }

    $('current-name').textContent = cls.name;
    $('current-as').textContent = member.name;
    $('share-select').value = member.share || 'all';

    const ex = $('exam-line');
    ex.classList.add('hidden');
    if (cls.examDate) {
        const n = daysUntil(cls.examDate, todayStr());
        if (n >= 0) { ex.textContent = `${cls.examName || '試験'}まで　${n === 0 ? '今日' : `あと${n}日`}`; ex.classList.remove('hidden'); }
    }
    loadNotices(); loadAssignments();
}

async function loadNotices() {
    try {
        const s = await getDocs(query(collection(db, 'classes', classId, 'notices'), orderBy('createdAt', 'desc'), limit(5)));
        const box = $('notice-list'); box.replaceChildren();
        s.docs.forEach(d => {
            const n = d.data(), row = el('div');
            row.appendChild(el('p', 'text-xs font-bold text-slate-700 whitespace-pre-wrap break-words', n.text));
            row.appendChild(el('p', 'text-[10px] font-bold text-slate-300 mt-1', `${n.by}　${new Date(n.createdAt).toLocaleDateString('ja-JP')}`));
            box.appendChild(row);
        });
        $('notice-card').classList.toggle('hidden', !s.size);
    } catch (e) { console.error(e); }
}

async function loadAssignments() {
    try {
        const s = await getDocs(query(collection(db, 'classes', classId, 'assignments'), orderBy('due'), limit(30)));
        const today = todayStr(), box = $('assign-list'); box.replaceChildren();
        let n = 0;
        s.docs.forEach(d => {
            const a = d.data();
            if (a.due < today) return;
            n++;
            const row = el('div');
            row.appendChild(el('p', 'text-xs font-extrabold text-slate-900', a.title));
            row.appendChild(el('p', 'text-[11px] font-bold text-slate-400', [a.subject, a.targetMinutes ? `${a.targetMinutes}分` : '', `期限 ${md(a.due)}`].filter(Boolean).join('　')));
            box.appendChild(row);
        });
        $('assign-card').classList.toggle('hidden', !n);
    } catch (e) { console.error(e); }
}

$('join-btn').addEventListener('click', async () => {
    setMsg('');
    const code = $('code').value.trim().toUpperCase();
    const name = $('display-name').value.trim();
    if (!code || !name) { setMsg('クラスコードと表示名を入力してください'); return; }
    try {
        const c = await getDoc(doc(db, 'classes', code));
        if (!c.exists()) { setMsg('そのクラスコードは見つかりません'); return; }
        await setDoc(doc(db, 'classes', code, 'members', user.uid), { name, joinedAt: Date.now(), share: $('join-share').value });
        await setDoc(userRef, { classId: code }, { merge: true });
        $('code').value = ''; $('display-name').value = '';
        await render();
    } catch (e) {
        console.error('join error', e);
        setMsg('参加できませんでした。通信状況とクラスコードを確認してください');
    }
});

$('save-share-btn').addEventListener('click', async () => {
    setMsg('');
    if (!classId || !member) return;
    try {
        await setDoc(doc(db, 'classes', classId, 'members', user.uid), { name: member.name, joinedAt: member.joinedAt, share: $('share-select').value });
        member.share = $('share-select').value;
        setMsg('保存しました');
    } catch (e) { console.error(e); setMsg('保存できませんでした'); }
});

$('leave-btn').addEventListener('click', async () => {
    setMsg('');
    if (!classId || !confirm('このクラスから抜けますか？')) return;
    try {
        const t = await getDocs(collection(db, 'classes', classId, 'members', user.uid, 'totals'));
        await Promise.all(t.docs.map(d => deleteDoc(d.ref)));
        await deleteDoc(doc(db, 'classes', classId, 'members', user.uid));
        await setDoc(userRef, { classId: deleteField() }, { merge: true });
        await render();
    } catch (e) { console.error('leave error', e); setMsg('抜けられませんでした。通信状況を確認してください'); }
});
