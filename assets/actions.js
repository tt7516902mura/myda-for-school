/* 画面操作の振り分け
 *
 *   data-action="関数名"    クリックしたとき window[関数名](...引数) を呼ぶ
 *   data-args='["@id", 1]'  引数。"@名前" は、その要素の data-名前 の値に置き換わる
 *   data-stop               ここより外側の data-action にクリックを渡さない
 *   data-change="関数名"    change イベントのとき window[関数名](event) を呼ぶ
 *   data-counter="要素ID"   入力のたびに「文字数 / 上限」をその要素に表示する
 *
 * こうしておくと Content-Security-Policy で 'unsafe-inline'が要らなくなる。
*/
(function () {
    'use strict';

    var builtin = {
        reload: function () { location.reload(); },
        clickById: function (id) { var el = document.getElementById(id); if (el) el.click(); }
    };

    function resolveArgs(el) {
        var raw = el.getAttribute('data-args');
        if (!raw) return [];
        var arr;
        try { arr = JSON.parse(raw); } catch (err) { console.error('data-args が不正です:', raw); return []; }
        if (!Array.isArray(arr)) return [];
        return arr.map(function (a) {
            return (typeof a === 'string' && a.charAt(0) === '@') ? el.dataset[a.slice(1)] : a;
        });
    }

    function run(name, args, el) {
        var own = Object.prototype.hasOwnProperty.call(builtin, name);
        var fn = own ? builtin[name] : window[name];
        // 呼べるのはこのアプリ自身の関数だけ。window.open や eval などブラウザ組み込みの関数は、
        // HTML を差し込まれても data-action から呼べないようにする
        if (!own && typeof fn === 'function' && /\{\s*\[native code\]\s*\}\s*$/.test(Function.prototype.toString.call(fn))) {
            console.error('ブラウザ組み込みの関数は呼べません:', name); return;
        }
        if (typeof fn !== 'function') { console.error('対応する関数がありません:', name, el); return; }
        try {
            var r = fn.apply(null, args);
            if (r && typeof r.catch === 'function') r.catch(function (err) { console.error(name, err); });
        } catch (err) { console.error(name, err); }
    }

    document.addEventListener('click', function (e) {
        for (var el = e.target; el && el.nodeType === 1; el = el.parentElement) {
            if (el.hasAttribute('data-action')) { run(el.getAttribute('data-action'), resolveArgs(el), el); return; }
            if (el.hasAttribute('data-stop')) return;
        }
    });

    document.addEventListener('change', function (e) {
        var el = e.target && e.target.closest ? e.target.closest('[data-change]') : null;
        if (el) run(el.getAttribute('data-change'), [e], el);
    });

    document.addEventListener('input', function (e) {
        var el = e.target;
        if (!el || !el.hasAttribute || !el.hasAttribute('data-counter')) return;
        var out = document.getElementById(el.getAttribute('data-counter'));
        if (out) out.textContent = el.value.length + ' / ' + (el.getAttribute('maxlength') || 1000);
    });
})();
