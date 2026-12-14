// Token bucket: allows a burst of `burst` actions, refilled at one every `refillMs`.
// (No imports, so the tests can bundle it on its own.)
export class RateLimiter {
    private tokens: number;
    private last: number;

    constructor(private readonly burst: number, private readonly refillMs: number, now = Date.now()) {
        this.tokens = burst;
        this.last = now;
    }

    take(now = Date.now()): boolean {
        this.tokens = Math.min(this.burst, this.tokens + Math.max(0, now - this.last) / this.refillMs);
        this.last = Math.max(this.last, now);
        if (this.tokens < 1) return false;
        this.tokens -= 1;
        return true;
    }
}

// Moves: one tile each, on average no more than one every 60 ms (a run is about one every 200 ms).
// A short burst is allowed because moves sent apart can arrive together: a WebSocket is one TCP
// stream, so a delayed message holds back the ones behind it.
export const moveRateLimiter = () => new RateLimiter(3, 60);
