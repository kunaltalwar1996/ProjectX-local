const PAGES_WITHOUT_FOOTER = new Set([
    'admin-panel.html',
    'admin-listings.html',
    'admin-listing-detail.html',
    'broker-dashboard.html',
    'employee-panel.html',
    'employee-1.html',
    'employee-2.html',
    'login.html',
    'signup.html',
    'staff-login.html'
]);

export function ensureSharedFooter() {
    const path = window.location.pathname.split('/').filter(Boolean).pop()?.toLowerCase() || 'index.html';
    const page = path.endsWith('.html') ? path : `${path}.html`;
    if (PAGES_WITHOUT_FOOTER.has(page) || !document.body) return;

    if (!document.getElementById('site-footer-styles')) {
        const styles = document.createElement('style');
        styles.id = 'site-footer-styles';
        styles.textContent = `
            #site-footer {
                box-sizing: border-box;
                width: 100%;
                margin-top: auto;
                border-top: 2px solid rgba(34, 211, 238, 0.65);
                background: #102a43;
                color: #fff;
                font-family: inherit;
            }
            #site-footer .site-footer-inner {
                box-sizing: border-box;
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 24px;
                width: min(100%, 1280px);
                min-height: 158px;
                margin: 0 auto;
                padding: 24px;
            }
            #site-footer .site-footer-brand {
                display: inline-flex;
                align-items: center;
                gap: 12px;
                color: #fff;
                text-decoration: none;
            }
            #site-footer .site-footer-mark {
                display: grid;
                width: 40px;
                height: 40px;
                place-items: center;
                border-radius: 12px;
                background: rgba(255, 255, 255, 0.1);
                color: #67e8f9;
            }
            #site-footer .site-footer-brand-copy {
                display: flex;
                flex-direction: column;
                gap: 4px;
            }
            #site-footer .site-footer-brand-copy strong {
                font-size: 18px;
                line-height: 1.1;
                letter-spacing: -0.02em;
            }
            #site-footer .site-footer-brand-copy small {
                color: #cbd5e1;
                font-size: 12px;
                font-weight: 500;
            }
            #site-footer nav {
                display: flex;
                flex-wrap: wrap;
                gap: 12px 20px;
            }
            #site-footer nav a {
                color: #e2e8f0;
                font-size: 12px;
                font-weight: 700;
                text-decoration: none;
                transition: color 150ms ease;
            }
            #site-footer nav a:hover,
            #site-footer nav a:focus-visible {
                color: #67e8f9;
            }
            #site-footer .site-footer-copyright {
                color: #94a3b8;
                font-size: 12px;
                font-weight: 500;
                white-space: nowrap;
            }
            @media (max-width: 767px) {
                #site-footer .site-footer-inner {
                    min-height: 0;
                    flex-direction: column;
                    align-items: flex-start;
                    padding: 28px 20px;
                }
            }
        `;
        document.head.append(styles);
    }

    if (document.getElementById('site-footer')) return;

    const footer = document.createElement('footer');
    footer.id = 'site-footer';
    footer.innerHTML = `
        <div class="site-footer-inner">
            <a class="site-footer-brand" href="/index.html">
                <span aria-hidden="true" class="site-footer-mark">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                        <path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1V10Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
                    </svg>
                </span>
                <span class="site-footer-brand-copy">
                    <strong>Dhundo</strong>
                    <small>Find a place to call home.</small>
                </span>
            </a>
            <nav aria-label="Footer">
                <a href="/properties.html">Properties</a>
                <a href="/map.html">Map search</a>
                <a href="/brokers.html">Find a broker</a>
                <a href="/terms.html">Terms</a>
                <a href="/privacy.html">Privacy</a>
            </nav>
            <span class="site-footer-copyright">© ${new Date().getFullYear()} Dhundo India</span>
        </div>
    `;
    if (page === 'setup.html') {
        document.body.style.flexWrap = 'wrap';
        footer.style.flex = '0 0 100%';
    }
    document.body.append(footer);
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', ensureSharedFooter, { once: true });
} else {
    ensureSharedFooter();
}
