const WEEK = 7 * 86400000;
export function weekBuckets(now: number) {
    return Array.from({length: 4}, (_, i) => ({ start: now - (4-i)*WEEK, end: now - (3-i)*WEEK, last: i === 3 }));
}
export function inBucket(time: number, bucket: ReturnType<typeof weekBuckets>[number]) {
    return time >= bucket.start && (time < bucket.end || (bucket.last && time === bucket.end));
}

export function nodePoint(index: number, count: number, top: boolean) {
    const step = Math.min(220, 920 / Math.max(1, count - 1));
    return { x: 525 + (index - (count - 1) / 2) * step, y: top ? 115 : 225, index };
}
export function edgePath(a: ReturnType<typeof nodePoint>, b: ReturnType<typeof nodePoint>) {
    const x = (a.x + b.x)/2;
    if (a.y !== b.y) return `M${a.x},${a.y} C${a.x},170 ${b.x},170 ${b.x},${b.y}`;
    const offset = 24 + Math.max(0, Math.abs(a.index - b.index) - 1) * 18;
    const y = a.y === 115 ? Math.max(16,a.y-offset) : Math.min(304,a.y+offset);
    return `M${a.x},${a.y} Q${x},${y} ${b.x},${b.y}`;
}

export function describeStreak(result: string, snapshot: {streakType: string; streakCount: number} | null) {
    if (result !== "all") return "筛选结果不计算连续场次";
    if (!snapshot || snapshot.streakType === "none" || snapshot.streakCount <= 0) return "暂无连续结果";
    return `${snapshot.streakCount} 场${snapshot.streakType === "win" ? "连胜" : "连败"}`;
}
