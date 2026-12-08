import { admitPageContribution } from '../../plugins/sdk/plugin-page-contracts.mjs';
export class PageContractError extends Error {
}
export class CentralPageRegistry {
    #pages = new Map();
    #settings = new Map();
    #listeners = new Set();
    register(packageId, declared) {
        if (!Array.isArray(declared)) throw new PageContractError(`invalid page contributions from ${packageId}`);
        const admitted = Array.from(declared, admitPageContribution);
        if (admitted.some((x)=>!x || x.packageId !== packageId)) throw new PageContractError(`invalid page contribution from ${packageId}`);
        const next = admitted;
        if (new Set(next.map((x)=>x.pageId)).size !== next.length) throw new PageContractError('duplicate page id');
        for (const page of next){
            const owner = this.#pages.get(page.pageId);
            if (owner && owner.packageId !== packageId) throw new PageContractError(`page ${page.pageId} is owned by ${owner.packageId}`);
            for (const s of page.settings ?? []){
                const current = this.#settings.get(s.key);
                if (current && current.packageId !== packageId) throw new PageContractError(`setting ${s.key} is owned by ${current.packageId}`);
            }
        }
        const keys = next.flatMap((p)=>(p.settings ?? []).map((s)=>s.key));
        if (new Set(keys).size !== keys.length) throw new PageContractError('duplicate setting key');
        const before = new Map([
            ...this.#pages
        ].filter(([, p])=>p.packageId === packageId));
        const removed = this.#drop(packageId);
        for (const page of next){
            const old = before.get(page.pageId), same = old !== undefined && JSON.stringify(old) === JSON.stringify(page);
            this.#pages.set(page.pageId, same ? old : page);
            for (const setting of page.settings ?? []) this.#settings.set(setting.key, Object.freeze({
                packageId,
                pageId: page.pageId,
                title: setting.title
            }));
            if (same) removed.delete(page.pageId);
        }
        this.#emit(removed);
    }
    unregister(packageId) {
        this.#emit(this.#drop(packageId));
    }
    #drop(packageId) {
        const removed = new Set();
        for (const [id, page] of this.#pages)if (page.packageId === packageId) {
            this.#pages.delete(id);
            removed.add(id);
        }
        for (const [key, s] of this.#settings)if (s.packageId === packageId) this.#settings.delete(key);
        return removed;
    }
    #emit(removed) {
        if (!removed.size) return;
        for (const listener of [...this.#listeners]) {
            try { listener(new Set(removed)); } catch { /* Other pages must still release. */ }
        }
    }
    onRemoved(listener) {
        this.#listeners.add(listener);
        return ()=>{
            this.#listeners.delete(listener);
        };
    }
    get(pageId) {
        return this.#pages.get(pageId);
    }
    available(workspaceId) {
        if (!workspaceId) return [];
        return [
            ...this.#pages.values()
        ].filter((p)=>p.workspaces === 'all' || p.workspaces.includes(workspaceId));
    }
    settingOwner(key) {
        return this.#settings.get(key);
    }
    registeredSettings(workspaceId) {
        const visible = new Set(this.available(workspaceId).map(page => page.pageId));
        return [...this.#settings].filter(([, setting]) => visible.has(setting.pageId))
            .map(([key, setting]) => ({ key, ...setting }));
    }
}
export class PageLifecycleController {
    #registry;
    #loader;
    #grants;
    #newToken;
    #session;
    #state;
    #disposed = false;
    #listeners = new Set();
    #stopRemoved;
    constructor(registry, loader, grants, newToken = ()=>crypto.randomUUID()){
        this.#registry = registry;
        this.#loader = loader;
        this.#grants = grants;
        this.#newToken = newToken;
        this.#stopRemoved = registry.onRemoved((removed)=>{
            if (this.#session && removed.has(this.#session.page.pageId)) this.release();
        });
    }
    snapshot() {
        return this.#state;
    }
    subscribe(listener) {
        this.#listeners.add(listener);
        return ()=>{
            this.#listeners.delete(listener);
        };
    }
    #set(state) {
        this.#state = state;
        for (const listener of [...this.#listeners]) {
            try { listener(); } catch { /* A view observer cannot stop the lifecycle. */ }
        }
    }
    select(pageId, workspaceId) {
        if (this.#disposed) return;
        const s = this.#session;
        if (s && s.page.pageId === pageId && s.workspaceId === workspaceId && this.#registry.get(s.page.pageId) === s.page) return;
        this.release();
        if (this.#disposed || !pageId || !workspaceId) return;
        const page = this.#registry.get(pageId);
        if (!page || !this.#registry.available(workspaceId).includes(page)) {
            this.#set({
                status: 'error',
                pageId,
                workspaceId,
                error: 'unavailable'
            });
            return;
        }
        void this.#open(page, workspaceId);
    }
    #contexts = new Map();
    context() {
        return this.#session?.live ? this.#contexts.get(this.#session.token) : undefined;
    }
    reportViewError(message) {
        if (this.#session) this.#fail(this.#session, message);
    }
    #fail(session, error) {
        const { pageId } = session.page, { workspaceId } = session;
        this.release();
        this.#set({
            status: 'error',
            pageId,
            workspaceId,
            entry: session.page.entry,
            error
        });
    }
    release() {
        const s = this.#session;
        if (!s) return;
        this.#session = undefined;
        s.live = false;
        this.#contexts.delete(s.token);
        s.abort.abort();
        for (const d of s.disposers.splice(0).reverse()){
            try {
                d();
            } catch  {}
        }
        try {
            this.#grants.release(s.token);
        } catch  {}
        this.#set({
            status: 'released',
            pageId: s.page.pageId,
            workspaceId: s.workspaceId,
            entry: s.page.entry
        });
    }
    dispose() {
        if (this.#disposed) return;
        this.#disposed = true;
        this.release();
        this.#stopRemoved();
        this.#listeners.clear();
    }
    async #open(page, workspaceId) {
        const session = {
            token: this.#newToken(),
            page,
            workspaceId,
            abort: new AbortController(),
            disposers: [],
            live: true
        };
        this.#session = session;
        const current = () => this.#session === session && session.live && this.#registry.get(page.pageId) === page;
        this.#set({
            status: 'loading',
            pageId: page.pageId,
            workspaceId,
            entry: page.entry
        });
        if (!current()) return;
        try {
            const granted = await this.#grants.grant(page, workspaceId, session.token);
            if (!current()) {
                try {
                    this.#grants.release(session.token);
                } catch  {}
                return;
            }
            if (!granted) {
                this.#fail(session, 'denied');
                return;
            }
            const capabilities = Object.create(null);
            for (const permission of page.permissions) {
                const methods = Object.getOwnPropertyDescriptor(granted, permission)?.value;
                if (methods && typeof methods === 'object') capabilities[permission] = revocable(methods, current);
            }
            const module = await this.#loader(page);
            if (!current()) return;
            const context = Object.freeze({
                pageId: page.pageId,
                packageId: page.packageId,
                workspaceId,
                signal: session.abort.signal,
                capabilities: Object.freeze(capabilities),
                onDispose: (d)=>{
                    if (session.live) session.disposers.push(d);
                    else d();
                }
            });
            this.#contexts.set(session.token, context);
            this.#set({
                status: 'ready',
                pageId: page.pageId,
                workspaceId,
                entry: page.entry,
                view: module.default
            });
        } catch (error) {
            if (current()) this.#fail(session, error instanceof Error ? error.message : 'load failed');
        }
    }
}
function revocable(source, live) {
    const methods = Object.create(null);
    function ensureLive() {
        if (!live()) throw new PageContractError('page capability released');
    }
    for (const [name, field] of Object.entries(Object.getOwnPropertyDescriptors(source))) {
        if (!field.enumerable || typeof field.value !== 'function') continue;
        methods[name] = (...args) => {
            ensureLive();
            const result = Reflect.apply(field.value, source, args);
            if (result && typeof result.then === 'function') {
                return Promise.resolve(result).then(
                    value => { ensureLive(); return value; },
                    error => { ensureLive(); throw error; },
                );
            }
            ensureLive();
            return result;
        };
    }
    return Object.freeze(methods);
}
