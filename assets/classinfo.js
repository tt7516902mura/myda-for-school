/* 学習ログ画面：クラスの試験日・お知らせ・課題の表示と、合計時間だけ共有する生徒の日ごとの合計の書き込み */
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, collection, getDocs, onSnapshot, query, orderBy, limit } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import { firebaseConfig } from "/assets/firebase-config.js";
import { todayStr, daysUntil, sumSeconds } from "/assets/teacher-lib.js";

const app  = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db   = getFirestore(app);

function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
}
const md = d => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;

onAuthStateChanged(auth, async (u) => {
    if (!u || !u.emailVerified) return;
    try {
        const us = await getDoc(doc(db, 'users', u.uid));
        const classId = us.exists() ? us.data().classId : null;
        if (!classId) return;
        const cs = await getDoc(doc(db, 'classes', classId));
        if (!cs.exists()) return;
        const ms = await getDoc(doc(db, 'classes', classId, 'members', u.uid));
        if (!ms.exists()) return;
        startTotals(u.uid, classId);
        await showCard(classId, cs.data());
    } catch (e) { console.warn('class info skipped', e); }
});

// 今日の学習時間の合計を、クラスの側にも書いておく
function startTotals(uid, classId) {
    const date = todayStr();
    let last = null, timer = null;
    onSnapshot(collection(db, 'users', uid, 'days', date, 'tasks'), snap => {
        const seconds = Math.min(86400, Math.round(sumSeconds(snap.docs.map(d => d.data()))));
        if (seconds === last) return;
        clearTimeout(timer);
        timer = setTimeout(async () => {
            try { await setDoc(doc(db, 'classes', classId, 'members', uid, 'totals', date), { seconds }); last = seconds; }
            catch (e) { console.warn('totals skipped', e); }
        }, 3000);
    }, () => {});
}

async function showCard(classId, cls) {
    const page = document.getElementById('page-log');
    if (!page) return;
    const lines = [];
    if (cls.examDate) {
        const n = daysUntil(cls.examDate, todayStr());
        if (n >= 0) lines.push(el('p', 'text-sm font-extrabold text-slate-900', `${cls.examName || '試験'}まで　${n === 0 ? '今日' : `あと${n}日`}`));
    }
    const ns = await getDocs(query(collection(db, 'classes', classId, 'notices'), orderBy('createdAt', 'desc'), limit(1)));
    ns.docs.forEach(d => {
        const n = d.data();
        const box = el('div');
        box.appendChild(el('p', 'text-xs font-bold text-slate-700 whitespace-pre-wrap break-words', n.text));
        box.appendChild(el('p', 'text-[10px] font-bold text-slate-300 mt-1', n.by));
        lines.push(box);
    });
    const as = await getDocs(query(collection(db, 'classes', classId, 'assignments'), orderBy('due'), limit(20)));
    const today = todayStr();
    as.docs.map(d => d.data()).filter(a => a.due >= today).slice(0, 3).forEach(a => {
        const row = el('div');
        row.appendChild(el('p', 'text-xs font-extrabold text-slate-900', a.title));
        row.appendChild(el('p', 'text-[11px] font-bold text-slate-400', [a.subject, a.targetMinutes ? `${a.targetMinutes}分` : '', `期限 ${md(a.due)}`].filter(Boolean).join('　')));
        lines.push(row);
    });
    if (!lines.length) return;
    const card = el('div', 'bg-white rounded-3xl p-6 border border-slate-200 shadow-sm mb-5 space-y-3');
    card.appendChild(el('h2', 'text-xs font-extrabold text-slate-400 uppercase tracking-widest', cls.name));
    lines.forEach(l => card.appendChild(l));
    page.prepend(card);
}
