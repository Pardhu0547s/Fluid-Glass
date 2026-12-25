// One store shared by every widget that shows its data: made for the first
// user, destroyed after the last one.
export class SharedStore {
    constructor(create) {
        this._create = create;
        this._store = null;
        this._users = 0;
    }

    acquire(...args) {
        this._store ??= this._create(...args);
        this._users++;
        return this._store;
    }

    // Ignores a store that shutdown() already destroyed.
    release(store) {
        if (store === this._store && --this._users <= 0)
            this.shutdown();
    }

    shutdown() {
        this._store?.destroy();
        this._store = null;
        this._users = 0;
    }
}
