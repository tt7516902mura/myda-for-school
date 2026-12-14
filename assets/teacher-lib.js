/* 管理パネルとクラス画面で共通の、日付・集計・CSV の部品 */
const pad = n => String(n).padStart(2, '0');
export const fmtDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = s => new Date(s + 'T00:00:00');

// 午前4時までは前の日として数える。生徒側のアプリと同じ
export function todayStr(now = new Date()) {
    const n = new Date(now);
    if (n.getHours() < 4) n.setDate(n.getDate() - 1);
    return fmtDate(n);
}

export function addDays(s, n) {
    const d = parse(s);
    d.setDate(d.getDate() + n);
    return fmtDate(d);
}

function mondayOf(s) {
    return addDays(s, -((parse(s).getDay() + 6) % 7));
}

// week は今週の月曜から今日まで、lastweek は先週の月曜から日曜まで、month は今月1日から今日まで
export function rangeFor(kind, today) {
    let start, end;
    if (kind === 'week') { start = mondayOf(today); end = today; }
    else if (kind === 'lastweek') { const m = mondayOf(today); start = addDays(m, -7); end = addDays(m, -1); }
    else { start = today.slice(0, 8) + '01'; end = today; }
    const out = [];
    for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
    return out;
}

export const fmtHM = s => s > 0 ? `${Math.floor(s / 3600)}:${pad(Math.floor(s % 3600 / 60))}` : '－';

export function taskSeconds(t, nowMs = Date.now()) {
    if (t.isRunning && Number.isFinite(t.sessionStartTime))
        return (t.preSessionElapsed || 0) + Math.max(0, (nowMs - t.sessionStartTime) / 1000);
    return t.elapsedSeconds || 0;
}

export const sumSeconds = (tasks, nowMs) => tasks.reduce((s, t) => s + taskSeconds(t, nowMs), 0);

// 新しい日から数えて、記録のない日が何日続いているか
export function trailingEmptyDays(dates, secondsByDate) {
    let n = 0;
    for (let i = dates.length - 1; i >= 0; i--) {
        if ((secondsByDate[dates[i]] || 0) > 0) break;
        n++;
    }
    return n;
}

// 科目ごとの合計時間。多い順
export function breakdownByTag(daysMap, nowMs) {
    const m = new Map();
    for (const tasks of Object.values(daysMap)) {
        for (const t of tasks) {
            const k = t.tag || '未分類';
            m.set(k, (m.get(k) || 0) + taskSeconds(t, nowMs));
        }
    }
    return [...m].map(([tag, seconds]) => ({ tag, seconds })).filter(x => x.seconds > 0).sort((a, b) => b.seconds - a.seconds);
}

export function goalPercent(totalSeconds, goalMinutes) {
    if (!goalMinutes || goalMinutes <= 0) return null;
    return Math.round(totalSeconds / 60 / goalMinutes * 100);
}

export function daysUntil(dateStr, today) {
    return Math.round((parse(dateStr) - parse(today)) / 86400000);
}

// 先頭が = + - @ の文字は、表計算ソフトで式として実行されないように ' を付ける
export function csvCell(v) {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function buildCsv(rows) {
    return '\uFEFF' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
