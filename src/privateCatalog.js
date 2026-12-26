// Private GitHub catalogs: one key per repository, stored locally in this browser.
// Never include credentials in extension settings, exported catalogs, or URLs.
const keys = new Map();
const storageKey = repo => 'wardrobe_catalog.privateKey.v1:' + String(repo).trim().toLowerCase();
function getPrivateKey(repo) {
    if (!repo) return '';
    const id = storageKey(repo);
    if (keys.has(id)) return keys.get(id);
    try { return localStorage.getItem(id) || ''; } catch { return ''; }
}
export function privateRepo(value) {
    try {
        const u = new URL(String(value || '').trim());
        if (u.protocol === 'github:' && /^[\w.-]+$/.test(u.hostname) && /^\/[\w.-]+\/?$/.test(u.pathname)) return (u.hostname + u.pathname.replace(/\/$/, '')).toLowerCase();
        if (u.protocol !== 'https:' || u.hostname !== 'api.github.com' || u.port || u.username || u.password) return '';
        const m = /^\/repos\/([\w.-]+)\/([\w.-]+)\/contents(?:\/|$)/i.exec(u.pathname);
        return m ? (m[1] + '/' + m[2]).toLowerCase() : '';
    } catch { return ''; }
}
export function setPrivateKey(repo, value) {
    if (!repo) return false;
    const id = storageKey(repo);
    const key = String(value || '').trim();
    try {
        if (key) localStorage.setItem(id, key); else localStorage.removeItem(id);
        keys.delete(id);
        return true;
    } catch {
        // Keep working in the current session, but tell the user persistence failed.
        keys.set(id, key);
        return false;
    }
}
export function hasPrivateKey(repo) { return Boolean(getPrivateKey(repo)); }
export async function catalogRequest(url, options = {}) {
    const repo = privateRepo(url);
    if (!repo) return fetch(url, options);
    const token = getPrivateKey(repo);
    if (!token) throw new Error('Введи ключ доступа к закрытому каталогу в настройках расширения.');
    return fetch(url, { ...options, headers: { ...options.headers, Authorization: 'Bearer ' + token, Accept: 'application/vnd.github.raw+json' }, cache: 'no-store', referrerPolicy: 'no-referrer' });
}
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
export function catalogImageAttr(url) {
    return (privateRepo(url) ? 'data-wcat-private-src="' : 'src="') + esc(url) + '"';
}
let active=0;const queue=[];
async function load(url) {
    if(active>=6)await new Promise(r=>queue.push(r));
    active++;
    try {const response=await catalogRequest(url);if(!response.ok)throw new Error('HTTP '+response.status);return await response.blob();}
    finally{active--;queue.shift()?.();}
}
const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries=>{for(const e of entries)if(e.isIntersecting){observer.unobserve(e.target);hydrate(e.target);}}, {rootMargin:'240px'}) : null;
async function hydrate(img) {
    try {
        const blob=await load(img.dataset.wcatPrivateSrc);
        if(!img.isConnected)return;
        const url=URL.createObjectURL(blob);
        const release=()=>URL.revokeObjectURL(url);
        img.addEventListener('load',release,{once:true});img.addEventListener('error',release,{once:true});
        img.src=url;
    } catch(e) {img.alt='Изображение недоступно';img.title=String(e.message||e);}
}
export function hydratePrivateImages(root) {
    for(const img of root.querySelectorAll('img[data-wcat-private-src]:not([data-wcat-bound])')){
        img.dataset.wcatBound='1';
        if(observer)observer.observe(img);else hydrate(img);
    }
}
export function catalogSourceLink(url) {
    const repo=privateRepo(url);
    if(repo==='kiskasora/wardrobekiss')return 'https://kiskasora.github.io/wardrobe-gallery/';
    return repo ? 'https://github.com/'+repo : url;
}
