import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword,
         sendPasswordResetEmail, sendEmailVerification, onAuthStateChanged, signOut, reload }
    from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";

import { getFirestore, doc, getDoc } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import { firebaseConfig } from "/assets/firebase-config.js";

const app  = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db   = getFirestore(app);

// 先生と校長は管理パネル、それ以外は学習ログへ
async function goHome(user) {
    let dest = '/dash/index.html';
    try {
        await user.getIdToken(true);
        const s = await getDoc(doc(db, 'staff', (user.email || '').toLowerCase()));
        if (s.exists()) dest = '/teacher/index.html';
    } catch (e) { console.warn('staff check skipped', e); }
    location.href = dest;
}

// ログイン状態を監視
onAuthStateChanged(auth, user => {
    if (!user) return; // 未ログインは何もしない
    if (user.emailVerified) {
        // メール認証済み → アプリへ
        goHome(user);
    } else {
        // 未認証 → メール確認画面へ
        showVerifyScreen(user.email);
    }
});

function showVerifyScreen(email) {
    document.querySelectorAll('.form-section').forEach(f => f.classList.remove('active'));
    document.getElementById('form-verify').classList.add('active');
    document.getElementById('subtitle').textContent = 'Verify your email';
    const el = document.getElementById('verify-email-display');
    if (el) el.textContent = email || '';
}

function errMsg(code) {
    const m = {
        'auth/invalid-email':         'メールアドレスの形式が正しくありません',
        'auth/user-not-found':        'アカウントが見つかりません',
        'auth/wrong-password':        'パスワードが正しくありません',
        'auth/invalid-credential':    'メールアドレスまたはパスワードが正しくありません',
        'auth/email-already-in-use':  'このメールアドレスはすでに使用されています',
        'auth/weak-password':         'パスワードは6文字以上にしてください',
        'auth/too-many-requests':     'しばらく時間をおいてから再試行してください',
        'auth/network-request-failed':'ネットワークエラー。接続を確認してください',
        'auth/unauthorized-domain':   'このドメインはログインが許可されていません',
        'auth/operation-not-allowed': 'このログイン方法は現在利用できません',
        'auth/user-disabled':         'このアカウントは無効化されています',
    };
    return m[code] || 'エラーが発生しました';
}

function setLoading(btnId, loading, label) {
    const btn = document.getElementById(btnId);
    if (!btn) return;
    btn.disabled = loading;
    btn.innerHTML = loading ? '<span class="spinner"></span>' : label;
}

window.show = (page) => {
    document.querySelectorAll('.form-section').forEach(f => f.classList.remove('active'));
    document.getElementById('form-' + page).classList.add('active');
    document.getElementById('subtitle').textContent =
        page === 'login' ? 'Sign in to your account' : 'Create your account';
    ['l-err','r-err','v-err'].forEach(id => {
        const el = document.getElementById(id);
        if (el) { el.textContent = ''; el.style.color = '#dc2626'; }
    });
};

window.doLogin = async () => {
    const email = document.getElementById('l-email').value.trim();
    const pass  = document.getElementById('l-pass').value;
    const errEl = document.getElementById('l-err');
    errEl.textContent = ''; errEl.style.color = '#dc2626';
    setLoading('l-btn', true, 'サインイン');
    try {
        const cred = await signInWithEmailAndPassword(auth, email, pass);
        if (!cred.user.emailVerified) {
            // 未認証ならメール確認画面へ
            showVerifyScreen(email);
            setLoading('l-btn', false, 'サインイン');
        }
        // 認証済みならonAuthStateChangedがリダイレクト
    } catch(e) {
        errEl.textContent = errMsg(e.code);
        setLoading('l-btn', false, 'サインイン');
    }
};

window.doRegister = async () => {
    const email = document.getElementById('r-email').value.trim();
    const pw1   = document.getElementById('r-pass').value;
    const pw2   = document.getElementById('r-pass2').value;
    const errEl = document.getElementById('r-err');
    errEl.textContent = '';
    if (pw1 !== pw2) { errEl.textContent = 'パスワードが一致しません'; return; }
    if (pw1.length < 6) { errEl.textContent = 'パスワードは6文字以上にしてください'; return; }
    setLoading('r-btn', true, 'アカウント作成');
    try {
        const cred = await createUserWithEmailAndPassword(auth, email, pw1);
        // 認証メールを送信
        await sendEmailVerification(cred.user);
        showVerifyScreen(email);
    } catch(e) {
        errEl.textContent = errMsg(e.code);
        setLoading('r-btn', false, 'アカウント作成');
    }
};

// 認証済みか確認ボタン
window.checkVerified = async () => {
    const errEl = document.getElementById('v-err');
    errEl.textContent = ''; errEl.style.color = '#dc2626';
    setLoading('v-btn', true, '認証済みを確認');
    try {
        await reload(auth.currentUser);
        if (auth.currentUser.emailVerified) {
            await goHome(auth.currentUser);
        } else {
            errEl.textContent = 'まだ認証が完了していません。メールのリンクをクリックしてください。';
            setLoading('v-btn', false, '認証済みを確認');
        }
    } catch(e) {
        errEl.textContent = 'エラーが発生しました。再度お試しください。';
        setLoading('v-btn', false, '認証済みを確認');
    }
};

// 認証メール再送
window.resendVerification = async () => {
    const errEl = document.getElementById('v-err');
    const btn   = document.getElementById('resend-btn');
    try {
        await sendEmailVerification(auth.currentUser);
        errEl.style.color = '#16a34a';
        errEl.textContent = '認証メールを再送しました。迷惑メールフォルダもご確認ください。';
        btn.disabled = true;
        setTimeout(() => { btn.disabled = false; }, 60000); // 1分クールダウン
    } catch(e) {
        errEl.style.color = '#dc2626';
        errEl.textContent = e.code === 'auth/too-many-requests'
            ? 'しばらく時間をおいてから再試行してください'
            : 'エラーが発生しました';
    }
};

// 別アカウントでログイン
window.doSignOutFromVerify = async () => {
    await signOut(auth);
    show('login');
};

window.doReset = async () => {
    const email = document.getElementById('l-email').value.trim();
    const errEl = document.getElementById('l-err');
    if (!email) { errEl.textContent = 'メールアドレスを入力してください'; return; }
    try {
        await sendPasswordResetEmail(auth, email);
        errEl.style.color = '#16a34a';
        errEl.textContent = 'リセットメールを送信しました。迷惑メールフォルダもご確認ください';
    } catch(e) {
        errEl.style.color = '#dc2626';
        errEl.textContent = errMsg(e.code);
    }
};

// Enterキー対応
document.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    const active = document.querySelector('.form-section.active')?.id;
    if (active === 'form-login')    window.doLogin();
    if (active === 'form-register') window.doRegister();
    if (active === 'form-verify')   window.checkVerified();
});

// Service Worker 無効化済み
