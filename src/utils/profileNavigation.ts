export interface ProfileTarget {
    puuid?: string;
    summonerId?: number;
    summonerName?: string;
    navigationId?: string;
}

const key = "pendingSummoner";
export function queueProfile(target: ProfileTarget): ProfileTarget {
    const request = { ...target, navigationId: crypto.randomUUID() };
    localStorage.setItem(key, JSON.stringify(request));
    return request;
}

export function takeProfile(event?: ProfileTarget): ProfileTarget | undefined {
    const raw = localStorage.getItem(key);
    if (!raw) return event?.navigationId ? undefined : event;
    let pending: ProfileTarget;
    try {
        pending = JSON.parse(raw);
    } catch {
        localStorage.removeItem(key);
        return;
    }
    if (event?.navigationId && pending?.navigationId !== event.navigationId) return;
    localStorage.removeItem(key);
    return pending?.puuid || pending?.summonerId ? pending : undefined;
}
