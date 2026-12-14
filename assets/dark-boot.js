// ページ読み込み直後にダークモードを即適用
(function(){
    const pref = localStorage.getItem('darkPref') || 'system';
    const sysDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const dark = pref === 'dark' || (pref === 'system' && sysDark);
    if (dark) document.documentElement.classList.add('dark');
})();
