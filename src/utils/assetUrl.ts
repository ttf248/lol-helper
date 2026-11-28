export const assetPlaceholder = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="8" fill="#334155"/><path d="m10 49 16-21 10 13 7-9 11 17" fill="#94a3b8"/></svg>');
type Category = "champion" | "item" | "spell" | "jade-spell" | "usericon" | "ability";
export const assetUrl = (category: Category, key?: string) => {
    if (!key) return assetPlaceholder;
    // WebView2 exposes custom protocols through an HTTP origin.
    const origin = /Windows/i.test(navigator.userAgent) ? "http://asset-cache.localhost" : "asset-cache://localhost";
    return `${origin}/${category}/${encodeURIComponent(key)}${navigator.onLine === false ? "?offline=1" : ""}`;
};
