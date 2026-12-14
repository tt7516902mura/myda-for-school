// Service Worker の登録
if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
        navigator.serviceWorker.register('/sw.js').catch(function (err) {
            console.warn('Service Worker を登録できませんでした', err);
        });
    });
}
