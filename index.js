import { mountCatalogOverlay } from './src/viewport.js';
import { privateRepo, setPrivateKey, hasPrivateKey, catalogImageAttr, hydratePrivateImages } from './src/privateCatalog.js';
/**
 * Каталог образов — отдельная расширка.
 * Вынесено из Novarakk (wardrobeCatalog + wardrobeCatalogUi), без генератора картинок.
 * Читает сайты-гардеробы в формате wardrobe.json ({ chars, cats, items }).
 * Можно держать несколько каталогов и переключаться между ними.
 */

import { openWardrobeCatalog, fetchCatalogImageBlob } from './src/catalogUi.js';
import { openLooks } from './src/looksUi.js';
import { DEFAULT_TEMPLATE } from './src/extblocks.js';
import { addToWardrobe, addedFromWardrobe, wardrobeInstalled, findImportedOutfit, updateImportedOutfit } from './src/target.js';
import { outfitText } from './src/catalog.js';

const KEY = 'wardrobe_catalog';

const defaults = () => ({
    catalogs: [],
    index: 0,
    target: 'bot',
    promptMode: 'nai',
    taken: {},
    looksUrl: '',
    ebBlockName: 'nai_imagen',
    ebBlockRef: '',
    lookTemplate: '',
});

function ctx() { return SillyTavern.getContext(); }
function save() { ctx().saveSettingsDebounced(); }
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function getSettings(keepEmpty = false) {
    const store = ctx().extensionSettings;
    if (!store[KEY]) store[KEY] = defaults();
    const s = store[KEY];
    if (!Array.isArray(s.catalogs)) s.catalogs = [];
    s.catalogs = s.catalogs.filter(c => c && typeof c.url === 'string' && (keepEmpty || c.url.trim()));
    if (!Number.isInteger(s.index) || s.index < 0 || s.index >= s.catalogs.length) s.index = 0;
    if (!['bot', 'user', 'download'].includes(s.target)) s.target = 'bot';
    if (!['nai', 'desc'].includes(s.promptMode)) s.promptMode = 'nai';
    if (!s.taken || typeof s.taken !== 'object') s.taken = {};
    if (typeof s.looksUrl !== 'string') s.looksUrl = '';
    if (typeof s.ebBlockName !== 'string' || !s.ebBlockName.trim()) s.ebBlockName = 'nai_imagen';
    if (typeof s.ebBlockRef !== 'string') s.ebBlockRef = '';
    if (typeof s.lookTemplate !== 'string') s.lookTemplate = '';
    return s;
}

// ── «Взять образ»: скачать картинку + скопировать описание ──

async function copyText(text) {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed;opacity:0;left:-999px';
        document.body.appendChild(ta);
        ta.select();
        let ok = false;
        try { ok = document.execCommand('copy'); } catch { /* ignore */ }
        ta.remove();
        return ok;
    }
}

function fileNameFor(outfit, blob) {
    const ext = (blob.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg').replace(/[^a-z0-9]/gi, '');
    const base = String(outfit.name || 'outfit').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'outfit';
    return `${base}.${ext || 'jpg'}`;
}

async function downloadImage(outfit) {
    const blob = await fetchCatalogImageBlob(outfit.img);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileNameFor(outfit, blob);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function markTaken(dataUrl, id) {
    const s = getSettings();
    const list = s.taken[dataUrl] || (s.taken[dataUrl] = []);
    if (!list.includes(id)) { list.push(id); save(); }
}

async function takeOutfit(outfit, c, mode = getSettings().promptMode) {
    const s = getSettings();
    const destination = s.target;
    const selected = outfitText(outfit, mode);
    if (s.target === 'download' || (!wardrobeInstalled() && s.target !== 'download')) {
        const copied = selected.text ? await copyText(selected.text) : false;
        await downloadImage(outfit);
        markTaken(c.dataUrl, outfit.id);
        toastr.success(copied ? 'Картинка скачана, текст скопирован' : 'Картинка скачана', 'Каталог образов', { timeOut: 2500 });
        return;
    }
    const blob = await fetchCatalogImageBlob(outfit.img);
    const res = await addToWardrobe(destination, outfit, blob, c, mode);
    if (selected.fallback) toastr.info('Выбранного формата нет — использован доступный текст.', 'Каталог образов');
    toastr.success(`«${outfit.name}» добавлен в гардероб (${destination === 'user' ? 'юзер' : 'бот'}, общий)`, 'Каталог образов', { timeOut: 2500 });
    if (res.warn) toastr.info(res.warn, 'Каталог образов', { timeOut: 5000 });
}

let closeDetail = null;
function showDetail(outfit, c, onChange = () => {}) {
    closeDetail?.();
    const ov = document.createElement('div');
    ov.id = 'wcat-detail-overlay';
    ov.className = 'wcat-detail-overlay';
    let mode = getSettings().promptMode;
    if (outfitText(outfit, mode).fallback) mode = outfit.naiPrompt ? 'nai' : 'desc';
    ov.innerHTML = `
        <div class="wcat-detail" role="dialog" aria-modal="true" aria-label="Образ">
            <div class="wcat-detail-head"><div><b>${esc(outfit.name)}</b><small>${esc([outfit.charName, outfit.catName].filter(Boolean).join(' · '))}</small></div>
            <button type="button" class="menu_button" data-a="close" aria-label="Закрыть"><i class="fa-solid fa-xmark"></i></button></div>
            <div class="wcat-detail-main">
                <img ${catalogImageAttr(outfit.img)} alt="">
                <div class="wcat-detail-panel">
                    <div class="wcat-detail-tabs"><button type="button" class="menu_button" data-mode="desc">Описание</button><button type="button" class="menu_button" data-mode="nai">NovelAI</button></div>
                    <div class="wcat-detail-text" data-text></div>
                    ${outfit.tags?.length ? '<div class="wcat-detail-tags">' + outfit.tags.map(t => '<span>' + esc(t) + '</span>').join('') + '</div>' : ''}
                    <button type="button" class="menu_button" data-a="copy"><i class="fa-solid fa-copy"></i> Копировать</button>
                </div>
            </div>
            <div class="wcat-detail-actions">
                <small data-status></small>
                <button type="button" class="menu_button" data-a="take"><i class="fa-solid fa-plus"></i> Взять</button>
                <button type="button" class="menu_button" data-a="update" hidden><i class="fa-solid fa-rotate"></i> Обновить текст</button>
            </div>
        </div>`;
    const q = sel => ov.querySelector(sel);
    const close = () => { document.removeEventListener('keydown', onKey, true); unmountOverlay(); if (closeDetail === close) closeDetail = null; };
    const onKey = e => { if (e.key === 'Escape') { e.stopImmediatePropagation(); close(); } };
    closeDetail = close;
    document.addEventListener('keydown', onKey, true);
    ov.addEventListener('click', e => { if (e.target === ov) close(); });
    for (const t of ['click', 'mousedown', 'pointerdown', 'pointerup']) ov.addEventListener(t, e => e.stopPropagation());
    q('[data-a="close"]').addEventListener('click', close);
    let busy = false;
    function refresh() {
        const s = getSettings();
        const raw = mode === 'nai' ? outfit.naiPrompt : outfit.desc;
        const selected = outfitText(outfit, mode);
        const existing = s.target !== 'download' && findImportedOutfit(s.target, outfit, c);
        ov.querySelectorAll('[data-mode]').forEach(b => {
            b.classList.toggle('active', b.dataset.mode === mode);
            b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
        });
        q('[data-text]').textContent = raw || (mode === 'nai' ? 'NovelAI Prompt пока не заполнен.' : 'Художественного описания пока нет.');
        q('[data-a="copy"]').disabled = !raw;
        q('[data-a="copy"]').innerHTML = '<i class="fa-solid fa-copy"></i> ' + (mode === 'nai' ? 'Копировать NovelAI' : 'Копировать описание');
        q('[data-status]').textContent = (s.target === 'download' || !wardrobeInstalled() ? 'Скачать' : s.target === 'user' ? 'Гардероб юзера' : 'Гардероб бота') + ' · ' + (selected.text ? (selected.fallback ? 'Запасной формат' : mode === 'nai' ? 'NovelAI' : 'Описание') : 'Без текста');
        q('[data-a="take"]').innerHTML = '<i class="fa-solid fa-plus"></i> ' + (existing ? 'Добавить копию' : 'Взять');
        q('[data-a="take"]').disabled = busy;
        q('[data-a="update"]').hidden = !existing;
        q('[data-a="update"]').disabled = busy || !raw;
    }
    ov.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => { mode = b.dataset.mode; refresh(); }));
    q('[data-a="copy"]').addEventListener('click', async () => {
        const raw = mode === 'nai' ? outfit.naiPrompt : outfit.desc;
        if (!raw) return;
        const ok = await copyText(raw);
        ok ? toastr.success('Скопировано', 'Каталог образов') : toastr.error('Не удалось скопировать', 'Каталог образов');
    });
    q('[data-a="take"]').addEventListener('click', async () => {
        if (busy) return;
        busy = true; refresh();
        try { await takeOutfit(outfit, c, mode); onChange(); }
        catch (e) { toastr.error('Не удалось: ' + String(e.message || e), 'Каталог образов'); }
        finally { busy = false; refresh(); }
    });
    q('[data-a="update"]').addEventListener('click', () => {
        if (busy) return;
        try {
            if (updateImportedOutfit(getSettings().target, outfit, c, mode)) {
                toastr.success('Текст обновлён. При необходимости перевыбери активный наряд.', 'Каталог образов');
                onChange(); refresh();
            }
        } catch (e) { toastr.error('Не удалось обновить: ' + String(e.message || e), 'Каталог образов'); }
    });
    const unmountOverlay = mountCatalogOverlay(ov);
    hydratePrivateImages(ov);
    refresh();
}

// ── Открытие каталога ──

export function openCatalog({ side } = {}) {
    const s = getSettings();
    if (side === 'bot' || side === 'user') { s.target = side; save(); }
    if (!s.catalogs.length) { toastr.info('Добавь адрес каталога в Расширения → «Каталог образов»', 'Каталог образов'); return; }
    openWardrobeCatalog({
        catalogs: s.catalogs,
        index: s.index,
        onIndex: (i) => { s.index = i; save(); },
        addedIds: dataUrl => s.target === 'download' || !wardrobeInstalled()
            ? new Set(s.taken[dataUrl] || []) : addedFromWardrobe(dataUrl, s.target),
        promptMode: () => s.promptMode,
        onPromptMode: v => { s.promptMode = v; save(); },
        copyPrompt: async outfit => {
            if (!outfit.naiPrompt) return;
            const ok = await copyText(outfit.naiPrompt);
            ok ? toastr.success('NovelAI Prompt скопирован', 'Каталог образов') : toastr.error('Не удалось скопировать', 'Каталог образов');
        },
        target: () => s.target,
        onTarget: (v) => { s.target = v; save(); },
        quickAdd: (outfit, c) => takeOutfit(outfit, c),
        pick: (outfit, c, onChange) => showDetail(outfit, c, onChange),
        openLooks: () => openLooksWindow(),
    });
}

// ── Внешности → Context Builder (ExtBlocks) ──

export function openLooksWindow() {
    const s = getSettings();
    const looksUrl = s.looksUrl.trim() || s.catalogs[s.index]?.url;
    if (!looksUrl) { toastr.info('Укажи ссылку на сайт с внешностями или добавь каталог', 'Каталог образов'); return; }
    openLooks({
        url: looksUrl,
        getBlockRef: () => s.ebBlockRef,
        getBlockName: () => s.ebBlockName,
        onBlock: (ref) => { s.ebBlockRef = ref || ''; save(); },
        getTemplate: () => s.lookTemplate || DEFAULT_TEMPLATE,
        onTemplate: (text) => { s.lookTemplate = text || ''; save(); },
        copy: copyText,
    });
}

// ── Настройки (список каталогов) ──

function renderSettings(root) {
    const s = getSettings(true);
    const rows = s.catalogs.map((c, i) => `
        <div class="wcat-list-row" data-i="${i}">
            <input type="text" class="text_pole wcat-name" value="${esc(c.name)}" placeholder="Название">
            <input type="text" class="text_pole wcat-url" value="${esc(c.url)}" placeholder="https://…/wardrobe/">
            <div class="menu_button menu_button_icon wcat-del" title="Убрать"><i class="fa-solid fa-trash"></i></div>
        </div>`).join('');
    root.innerHTML = `
        ${rows}
        <div class="flex-container">
            <div class="menu_button wcat-add"><i class="fa-solid fa-plus"></i> Добавить каталог</div>
            <div class="menu_button wcat-open"><i class="fa-solid fa-globe"></i> Открыть каталог</div>
        </div>
        <label class="wcat-target-row">Куда добавлять «+»:
            <select class="text_pole wcat-target-set">
                <option value="bot">В гардероб бота (общий)</option>
                <option value="user">В гардероб юзера (общий)</option>
                <option value="download">Только скачать картинку и скопировать описание</option>
            </select>
        </label>
        <label class="wcat-target-row">Текст при быстром добавлении:
            <select class="text_pole wcat-prompt-set"><option value="nai">NovelAI Prompt (если есть)</option><option value="desc">Художественное описание</option></select>
        </label>
        <small>Адрес сайта, wardrobe.json или github://владелец/репозиторий.</small>
        <div class="flex-container"><button type="button" class="menu_button wcat-private-add"><i class="fa-solid fa-lock"></i> Подключить закрытый каталог</button></div>
        <div class="wcat-private-keys"></div>
        <small>Используй ключи только на чтение. Для каждого закрытого каталога ключ сохраняется отдельно в этом браузере, в том числе после перезагрузки. В экспорт настроек ключи не попадают.</small>
        <hr>
        <b><i class="fa-solid fa-face-smile"></i> Внешности персонажей</b>
        <label class="wcat-target-row">Ссылка на сайт с внешностями:
            <input type="text" class="text_pole wcat-looks-url" placeholder="https://…/wardrobe/">
        </label>
        <label class="wcat-target-row">Блок ExtBlocks (его Context Builder):
            <input type="text" class="text_pole wcat-eb-name" placeholder="nai_imagen">
        </label>
        <div class="flex-container">
            <div class="menu_button wcat-looks-open"><i class="fa-solid fa-face-smile"></i> Открыть внешности</div>
        </div>
        <small>Раздел «Внешности» с сайта (wardrobe.json → looks). Кнопка в окне отправляет описание в Context Builder выбранного блока.</small>`;
    root.querySelectorAll('.wcat-list-row[data-i]').forEach((row) => {
        const i = Number(row.dataset.i);
        row.querySelector('.wcat-name').addEventListener('input', e => { s.catalogs[i].name = e.target.value; save(); });
        row.querySelector('.wcat-url').addEventListener('input', e => { s.catalogs[i].url = e.target.value.trim(); save(); });
        row.querySelector('.wcat-del').addEventListener('click', () => {
            s.catalogs.splice(i, 1);
            if (s.index >= s.catalogs.length) s.index = 0;
            save(); renderSettings(root);
        });
    });
    const privateBox=root.querySelector('.wcat-private-keys');
    function renderKeys(){
        const repos=[...new Set([...s.catalogs.map(c=>privateRepo(c.url)),privateRepo(s.looksUrl)].filter(Boolean))];
        privateBox.replaceChildren();
        for(const repo of repos){
            const label=document.createElement('label');label.className='wcat-target-row';
            const name=document.createElement('span');name.textContent=repo;
            const field=document.createElement('input');field.className='text_pole';field.type='password';field.autocomplete='off';field.placeholder=hasPrivateKey(repo)?'Ключ сохранён (ввести новый)':'Ключ доступа GitHub';
            const set=document.createElement('button');set.type='button';set.className='menu_button';set.textContent='Применить';
            const clear=document.createElement('button');clear.type='button';clear.className='menu_button';clear.textContent='Забыть';
            set.onclick=()=>{if(!field.value.trim())return;const saved=setPrivateKey(repo,field.value);field.value='';renderKeys();if(saved)toastr.success('Ключ сохранён в этом браузере','Каталог образов');else toastr.warning('Браузер запретил сохранение. Ключ действует только до перезагрузки.','Каталог образов');};
            clear.onclick=()=>{const removed=setPrivateKey(repo,'');if(!removed)toastr.warning('Не удалось удалить ключ из хранилища браузера. Очисти данные сайта, чтобы удалить его полностью.','Каталог образов');document.getElementById('wcat-c-overlay')?.querySelector('.wcat-c-close')?.click();document.getElementById('wcat-l-overlay')?.querySelector('.wcat-l-close')?.click();document.getElementById('wcat-detail-overlay')?.querySelector('[data-a="close"]')?.click();renderKeys();};
            label.append(name,field,set,clear);privateBox.append(label);
        }
    }
    renderKeys();
    root.querySelectorAll('.wcat-url').forEach(el=>el.addEventListener('change',renderKeys));
    root.querySelector('.wcat-private-add').addEventListener('click',()=>{const repo=prompt('Введи владелец/репозиторий', '');if(!repo)return;const url='github://'+repo.trim();if(!privateRepo(url))return toastr.error('Неверный адрес репозитория','Каталог образов');s.catalogs.push({name:'Личный гардероб',url});s.index=s.catalogs.length-1;save();renderSettings(root);});
    const tsel = root.querySelector('.wcat-target-set');
    tsel.value = s.target;
    tsel.addEventListener('change', e => { s.target = e.target.value; save(); });
    const ps = root.querySelector('.wcat-prompt-set');
    ps.value = s.promptMode;
    ps.addEventListener('change', e => { s.promptMode = e.target.value; save(); });
    const lu = root.querySelector('.wcat-looks-url');
    lu.value = s.looksUrl;
    lu.addEventListener('input', e => { s.looksUrl = e.target.value.trim(); save(); });
    lu.addEventListener('change', renderKeys);
    const en = root.querySelector('.wcat-eb-name');
    en.value = s.ebBlockName;
    en.addEventListener('input', e => { s.ebBlockName = e.target.value.trim(); s.ebBlockRef = ''; save(); });
    root.querySelector('.wcat-looks-open').addEventListener('click', () => openLooksWindow());
    root.querySelector('.wcat-add').addEventListener('click', () => {
        s.catalogs.push({ name: 'Новый каталог', url: '' });
        save(); renderSettings(root);
    });
    root.querySelector('.wcat-open').addEventListener('click', () => {
        const hasEmpty = s.catalogs.some(c => !c.url.trim());
        if (hasEmpty) toastr.info('У одного из каталогов пустой адрес — он пропущен', 'Каталог образов');
        openCatalog();
        if (hasEmpty) renderSettings(root);
    });
}

function addSettingsPanel() {
    if (document.getElementById('wcat_settings')) return;
    const host = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
    if (!host) return;
    const wrap = document.createElement('div');
    wrap.id = 'wcat_settings';
    wrap.className = 'extension_container';
    wrap.innerHTML = `
        <div class="inline-drawer">
            <div class="inline-drawer-toggle inline-drawer-header">
                <b>Каталог образов</b>
                <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
            </div>
            <div class="inline-drawer-content"><div id="wcat_settings_body"></div></div>
        </div>`;
    host.appendChild(wrap);
    renderSettings(wrap.querySelector('#wcat_settings_body'));
}

function addMenuButton() {
    if (document.getElementById('wcat_menu_button')) return;
    const menu = document.getElementById('extensionsMenu');
    if (!menu) return;
    const btn = document.createElement('div');
    btn.id = 'wcat_menu_button';
    btn.className = 'list-group-item flex-container flexGap5';
    btn.innerHTML = '<div class="fa-solid fa-globe extensionsMenuExtensionButton"></div><span>Каталог образов</span>';
    btn.addEventListener('click', () => openCatalog());
    menu.appendChild(btn);

    if (document.getElementById('wcat_looks_menu_button')) return;
    const btn2 = document.createElement('div');
    btn2.id = 'wcat_looks_menu_button';
    btn2.className = 'list-group-item flex-container flexGap5';
    btn2.innerHTML = '<div class="fa-solid fa-face-smile extensionsMenuExtensionButton"></div><span>Внешности персонажей</span>';
    btn2.addEventListener('click', () => openLooksWindow());
    menu.appendChild(btn2);
}

(function init() {
    const c = ctx();
    getSettings();
    window.WardrobeCatalog = { open: openCatalog, openLooks: openLooksWindow };
    c.eventSource.on(c.event_types.APP_READY, () => {
        // Пункт меню добавляем независимо от панели настроек: сбой в одном не должен ломать другое.
        try { addMenuButton(); } catch (e) { console.error('[WCAT] menu button', e); }
        try { addSettingsPanel(); } catch (e) { console.error('[WCAT] settings panel', e); }
    });
    console.log('[WCAT] Каталог образов загружен');
})();
