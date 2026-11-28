export class Lru<K, V> {
    private entries = new Map<K, V>();
    constructor(private limit: number) {}
    get(key: K) {
        const value = this.entries.get(key);
        if (value !== undefined) {
            this.entries.delete(key);
            this.entries.set(key, value);
        }
        return value;
    }
    set(key: K, value: V) {
        this.entries.delete(key);
        this.entries.set(key, value);
        if (this.entries.size > this.limit) this.entries.delete(this.entries.keys().next().value as K);
    }
    get size() { return this.entries.size; }
    keys() { return this.entries.keys(); }
    delete(key: K) { return this.entries.delete(key); }
    clear() { this.entries.clear(); }
}
