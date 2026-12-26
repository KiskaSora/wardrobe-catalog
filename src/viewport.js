// Keep mobile overlays inside the actual visible browser viewport.
export function mountCatalogOverlay(overlay) {
    document.body.appendChild(overlay);
    if (!window.matchMedia('(max-width: 700px), (pointer: coarse)').matches) {
        return () => overlay.remove();
    }
    overlay.classList.add('wcat-viewport-overlay');
    // Top layer escapes transformed/scrolling theme containers. Manual popovers
    // preserve our own close buttons, outside click and nested window behavior.
    if (typeof overlay.showPopover === 'function') {
        try {
            overlay.setAttribute('popover', 'manual');
            overlay.showPopover();
        } catch {
            overlay.removeAttribute('popover');
        }
    }
    const viewport = window.visualViewport;
    function sync() {
        overlay.style.setProperty('--wcat-vv-top', (viewport?.offsetTop ?? 0) + 'px');
        overlay.style.setProperty('--wcat-vv-left', (viewport?.offsetLeft ?? 0) + 'px');
        overlay.style.setProperty('--wcat-vv-width', (viewport?.width ?? window.innerWidth) + 'px');
        overlay.style.setProperty('--wcat-vv-height', (viewport?.height ?? window.innerHeight) + 'px');
    }
    sync();
    viewport?.addEventListener('resize', sync);
    viewport?.addEventListener('scroll', sync);
    window.addEventListener('resize', sync);
    return () => {
        viewport?.removeEventListener('resize', sync);
        viewport?.removeEventListener('scroll', sync);
        window.removeEventListener('resize', sync);
        overlay.remove();
    };
}
