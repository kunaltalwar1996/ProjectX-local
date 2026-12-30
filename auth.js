import { supabase } from './lib/supabase.js';
import { getWishlistIds, setWishlistListing } from './lib/wishlist.js';
import { listingAgeBadgeMarkup } from './lib/listing-card-presentation.js';
import { attachMapRadiusSelection, distanceInMeters } from './lib/map-radius-selection.js';
import { initBrokerListingDeals, initEmployee1DealReview } from './lib/listing-deals.js';
import { ensureSharedFooter } from './lib/shared-footer.js';
import { formatListingPrice as formatListingPriceValue } from './lib/price-format.js';

const wishlistPending = new Set();

function paintWishlistButtons(ids = []) {
    const savedIds = new Set((ids || []).map(String));
    document.querySelectorAll('[data-wishlist-button]').forEach((button) => {
        const id = String(button.dataset.listingId || '');
        const saved = savedIds.has(id);
        const icon = button.querySelector('.material-symbols-outlined');
        button.setAttribute('aria-pressed', String(saved));
        button.setAttribute('aria-label', saved ? 'Remove from wishlist' : 'Add to wishlist');
        button.title = saved ? 'Remove from wishlist' : 'Add to wishlist';
        const label = button.querySelector('[data-wishlist-label]');
        if (label) label.textContent = saved ? 'Saved' : 'Save Listing';
        button.classList.toggle('text-rose-500', saved);
        button.classList.toggle('text-red-500', saved);
        button.classList.toggle('text-slate-400', !saved);
        if (icon) icon.style.fontVariationSettings = saved ? "'FILL' 1" : "'FILL' 0";
        button.disabled = wishlistPending.has(id);
        button.classList.toggle('opacity-60', button.disabled);
        button.classList.toggle('cursor-wait', button.disabled);
    });
}

window.refreshWishlistUI = async function({ refresh = true } = {}) {
    if (!document.querySelector('[data-wishlist-button]')) return;
    try {
        const ids = await getWishlistIds({ refresh });
        window.projectWishlistIds = ids;
        paintWishlistButtons(ids);
    } catch (error) {
        console.error('Unable to load wishlist:', error);
        showToast('Unable to load your wishlist. Please try again.', true);
    }
};

window.addEventListener('Dhundho:wishlist-changed', (event) => {
    const ids = event.detail?.ids || [];
    window.projectWishlistIds = ids;
    paintWishlistButtons(ids);
});

document.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-wishlist-button]');
    if (!button) return;

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    const id = String(button.dataset.listingId || '');
    if (!id || wishlistPending.has(id)) return;

    const isWishlisted = button.getAttribute('aria-pressed') === 'true';
    wishlistPending.add(id);
    button.disabled = true;
    button.classList.add('opacity-60', 'cursor-wait');
    try {
        const updatedIds = await setWishlistListing(id, !isWishlisted);
        window.projectWishlistIds = updatedIds;
        paintWishlistButtons(updatedIds);
        showToast(isWishlisted ? 'Removed from your wishlist.' : 'Added to your wishlist.');
    } catch (error) {
        if (error.code === 'AUTH_REQUIRED') {
            showToast(error.message, true);
        } else {
            console.error('Unable to update wishlist:', error);
            showToast('Unable to update your wishlist. Please try again.', true);
        }
        try {
            const ids = await getWishlistIds({ refresh: true });
            window.projectWishlistIds = ids;
            paintWishlistButtons(ids);
        } catch (_) {}
    } finally {
        wishlistPending.delete(id);
        paintWishlistButtons(window.projectWishlistIds || []);
    }
}, true);

const currentPath = window.location.pathname;
let currentPage = currentPath.split('/').pop() || 'index.html';
const isSharedFilterRoute = currentPath.includes('/shared-filter/') || currentPage === 'shared-filter';

if (isSharedFilterRoute) {
    currentPage = 'shared-filter.html';
} else if (!currentPage.includes('.')) {
    currentPage += '.html'; // Handle Vite-style paths without extensions
}

let appBasePath = currentPath.endsWith('/')
    ? currentPath
    : currentPath.slice(0, currentPath.lastIndexOf('/') + 1);

if (isSharedFilterRoute) {
    appBasePath = '/';
}

let userRole = localStorage.getItem('role');
let isLoginPage = currentPage === 'login.html' || currentPage === 'staff-login.html' || currentPage === 'signup.html';
let activeInquiryId = null;
let activeInquiryRecord = null;
let updateHeaderVisibility = null;
let verifiedHeaderRole = 'Guest';
let referrerId = null;
let uploadedMedia = [];
let listingEditSnapshot = null;

// Shared listing values used by buyer filters, listing forms, and result cards.
const PROPERTY_TYPE_OPTIONS = [
    'Apartment/ High Rise',
    'Builder Floor/ Low Rise',
    'Bungalow/ Villa',
    'Office/Commercial'
];

const BHK_OPTIONS = [
    { value: 0, label: 'Room/1RK' },
    { value: 1, label: '1BHK' },
    { value: 2, label: '2RK/2BHK' },
    { value: 3, label: '3BHK' },
    { value: 4, label: '4BHK' },
    { value: 5, label: '5BHK+' }
];

function formatBhk(value) {
    const numericValue = parseInt(value, 10) || 0;
    return BHK_OPTIONS.find(option => option.value === numericValue)?.label || `${numericValue}BHK`;
}

function normalizePropertyType(type) {
    if (!type) return type;
    const normalized = String(type).trim().toLowerCase().replace(/\s*\/\s*/g, '/');
    const aliases = {
        'apartment': 'Apartment/ High Rise',
        'high rise': 'Apartment/ High Rise',
        'apartment/high rise': 'Apartment/ High Rise',
        'penthouse': 'Apartment/ High Rise',
        'builder floor': 'Builder Floor/ Low Rise',
        'low rise': 'Builder Floor/ Low Rise',
        'builder floor/low rise': 'Builder Floor/ Low Rise',
        'villa': 'Bungalow/ Villa',
        'bungalow': 'Bungalow/ Villa',
        'house': 'Bungalow/ Villa',
        'bungalow/villa': 'Bungalow/ Villa',
        'office': 'Office/Commercial',
        'commercial': 'Office/Commercial',
        'office/commercial': 'Office/Commercial'
    };
    return aliases[normalized] || type;
}

const LISTING_LOCATION_STATE_NAMES = new Set(['haryana', 'maharashtra', 'delhi', 'uttar pradesh', 'rajasthan']);

function getListingCity(location) {
    const value = String(location || '').trim();
    const normalized = value.toLowerCase();
    if (normalized.includes('nashik')) return 'Nashik';
    if (normalized.includes('pune')) return 'Pune';
    if (normalized.includes('mumbai')) return 'Mumbai';
    if (normalized.includes('new delhi') || normalized.includes('delhi')) return 'Delhi';
    if (/\bgurgaon\b|\bgurugram\b|sector\s+\d|sohna road|golf course|dlf phase|palam vihar|udyog vihar|manesar/i.test(value)) return 'Gurgaon';
    const parts = value.split(',').map(part => part.trim()).filter(Boolean);
    return parts.reverse().find(part => !LISTING_LOCATION_STATE_NAMES.has(part.toLowerCase())) || value || 'Nearby';
}

function formatListingPrice(price, intent, options = {}) {
    return formatListingPriceValue(price, intent, options);
}

function normalizeBrokerageType(value) {
    return value === 'annually' ? 'annually' : 'one_time';
}

function syncListingPriceUnitForIntent(intent, unitField) {
    if (!unitField) return;
    if (intent === 'Rent') {
        unitField.value = 'k';
    } else if (unitField.value === 'k' || !['lac', 'cr'].includes(unitField.value)) {
        unitField.value = 'lac';
    }
}

function populateListingPriceFields(listing, displayField, unitField, hiddenField) {
    if (!listing || !displayField || !unitField || !hiddenField) return;
    const price = Number(listing.price) || 0;
    hiddenField.value = String(price);
    if (listing.intent === 'Rent') {
        unitField.value = 'k';
        displayField.value = String(price);
    } else if (price >= 100_000) {
        unitField.value = 'cr';
        displayField.value = String(Number((price / 10_000_000).toFixed(2)));
    } else if (price >= 1) {
        unitField.value = 'cr';
        displayField.value = String(price);
    } else {
        unitField.value = 'lac';
        displayField.value = String(Number((price * 100).toFixed(2)));
    }
}

window.formatBhk = formatBhk;
window.normalizePropertyType = normalizePropertyType;
window.formatListingPrice = formatListingPrice;

// Parse ref parameter on boot
try {
    const urlParamsForRef = new URLSearchParams(window.location.search);
    const refParam = urlParamsForRef.get('ref');
    if (refParam) {
        referrerId = refParam;
        localStorage.setItem('referred_by', refParam);
    }
} catch (e) {
    console.error('Failed to parse ref query parameter:', e);
}

function toAppUrl(page) {
    if (page.startsWith('http')) return page;
    if (page.startsWith('/')) return `${appBasePath}${page.replace(/^\/+/, '')}`;
    return `${appBasePath}${page}`;
}

window.toAppUrl = toAppUrl;

const GUEST_BUYER_MEGA_MENU_STYLE_ID = 'guest-buyer-mega-menu-style';
let megaMenuCloseTimer = null;

function normalizedCurrentRole() {
    const raw = localStorage.getItem('role') || 'Guest';
    return raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase();
}

function shouldUseGuestBuyerMegaMenu() {
    if (currentPage === 'index.html') return true;
    const role = normalizedCurrentRole();
    if (role === 'Buyer') return buyerPages.includes(currentPage);
    if (role === 'Guest') return guestPages.includes(currentPage);
    return false;
}

function ensureGuestBuyerMegaMenuStyle() {
    if (document.getElementById(GUEST_BUYER_MEGA_MENU_STYLE_ID)) return;
    const styleEl = document.createElement('style');
    styleEl.id = GUEST_BUYER_MEGA_MENU_STYLE_ID;
    // Sit above Map's mobile #list-pane (z-index: 1000) without changing other app layers.
    styleEl.textContent = `
        #mobile-menu-backdrop { z-index: 1100; }
        #mobile-menu { z-index: 1110; }
    `;
    document.head.appendChild(styleEl);
}

function removeGuestBuyerMegaMenuNodes() {
    document.querySelectorAll('[id="mobile-menu-backdrop"]').forEach(el => el.remove());
    document.querySelectorAll('[id="mobile-menu"]').forEach(el => el.remove());
}

function isMegaMenuOpen() {
    const menu = document.getElementById('mobile-menu');
    return !!(menu && !menu.classList.contains('translate-x-full'));
}

function toggleMobileMenu() {
    const menu = document.getElementById('mobile-menu');
    const backdrop = document.getElementById('mobile-menu-backdrop');
    const trigger = document.getElementById('hamburger-btn');
    if (!menu || !backdrop) return;

    if (megaMenuCloseTimer) {
        clearTimeout(megaMenuCloseTimer);
        megaMenuCloseTimer = null;
    }

    if (menu.classList.contains('translate-x-full')) {
        menu.classList.remove('translate-x-full');
        backdrop.classList.remove('hidden');
        setTimeout(() => backdrop.classList.remove('opacity-0'), 10);
        if (trigger) trigger.setAttribute('aria-expanded', 'true');
    } else {
        menu.classList.add('translate-x-full');
        backdrop.classList.add('opacity-0');
        megaMenuCloseTimer = setTimeout(() => {
            backdrop.classList.add('hidden');
            megaMenuCloseTimer = null;
        }, 300);
        if (trigger) trigger.setAttribute('aria-expanded', 'false');
    }
}

window.toggleMobileMenu = toggleMobileMenu;

function ensureHamburgerTrigger() {
    const nav = document.querySelector('body > nav');
    if (!nav) return null;

    const row = nav.querySelector(':scope > div') || nav;
    const candidates = Array.from(row.querySelectorAll('[id="hamburger-btn"], .mobile-menu-button'));
    let btn = candidates.find(el => el.id === 'hamburger-btn') || candidates[0] || null;

    candidates.forEach(el => {
        if (el !== btn) el.remove();
    });

    if (!btn) {
        btn = document.createElement('button');
        btn.innerHTML = '<svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M4 6h16M4 12h16M4 18h16" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
        row.appendChild(btn);
    }

    if (btn.tagName !== 'BUTTON') {
        const replacement = document.createElement('button');
        replacement.innerHTML = btn.innerHTML;
        btn.replaceWith(replacement);
        btn = replacement;
    }

    btn.type = 'button';
    btn.id = 'hamburger-btn';
    btn.className = 'lg:hidden flex items-center justify-center text-slate-900 hover:text-slate-600 transition-colors';
    btn.setAttribute('aria-label', 'Open menu');
    btn.setAttribute('aria-controls', 'mobile-menu');
    btn.setAttribute('aria-expanded', isMegaMenuOpen() ? 'true' : 'false');
    btn.style.touchAction = 'manipulation';
    btn.style.webkitTapHighlightColor = 'transparent';
    btn.style.cursor = 'pointer';
    btn.style.minWidth = '44px';
    btn.style.minHeight = '44px';

    if (btn.dataset.megaMenuBound !== '1') {
        btn.dataset.megaMenuBound = '1';
        btn.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            toggleMobileMenu();
        });
    }

    return btn;
}

function ensureMegaMenuDrawer() {
    removeGuestBuyerMegaMenuNodes();

    const backdrop = document.createElement('div');
    backdrop.id = 'mobile-menu-backdrop';
    backdrop.className = 'fixed inset-0 bg-slate-900/50 z-[60] hidden opacity-0 transition-opacity duration-300 lg:hidden';
    backdrop.addEventListener('click', toggleMobileMenu);

    const menu = document.createElement('nav');
    menu.id = 'mobile-menu';
    menu.className = 'fixed right-0 top-0 bottom-0 w-64 bg-white z-[70] shadow-2xl transform translate-x-full transition-transform duration-300 flex flex-col p-6 lg:hidden';
    menu.setAttribute('aria-label', 'Menu');
    menu.innerHTML = `
        <div class="flex items-center justify-between mb-8">
            <span class="text-xl font-black tracking-tighter text-slate-900">Menu</span>
            <button type="button" id="close-mobile-menu" class="text-slate-500 hover:text-slate-900" aria-label="Close menu">
                <span class="material-symbols-outlined text-[28px]">close</span>
            </button>
        </div>
        <div class="flex flex-col gap-6">
            <a class="text-sm font-bold text-slate-700 hover:text-slate-900 uppercase tracking-widest" href="${toAppUrl('map.html')}">Map View</a>
            <a class="text-sm font-bold text-slate-700 hover:text-slate-900 uppercase tracking-widest" href="${toAppUrl('brokers.html')}">Top Brokers</a>
        </div>
        <div class="mt-auto pt-8 border-t border-slate-100 flex flex-col gap-4" id="mobile-trailing-actions">
        </div>
    `;

    document.body.appendChild(backdrop);
    document.body.appendChild(menu);

    const closeBtn = document.getElementById('close-mobile-menu');
    if (closeBtn) closeBtn.addEventListener('click', toggleMobileMenu);
}

function initGuestBuyerMegaMenu() {
    if (!shouldUseGuestBuyerMegaMenu()) {
        removeGuestBuyerMegaMenuNodes();
        document.querySelectorAll('[id="hamburger-btn"], .mobile-menu-button').forEach(el => {
            el.classList.add('hidden');
        });
        return;
    }

    ensureGuestBuyerMegaMenuStyle();
    ensureHamburgerTrigger();
    ensureMegaMenuDrawer();

    const nav = document.querySelector('body > nav');
    const row = nav && nav.querySelector(':scope > div');
    if (row) {
        Array.from(row.children).forEach(child => {
            if (child.id === 'hamburger-btn') return;
            if (child.classList.contains('items-center') && child.classList.contains('gap-4')) {
                child.classList.add('hidden', 'lg:flex');
            }
        });
    }

    if (typeof updateHeaderVisibility === 'function') {
        updateHeaderVisibility();
    }
}

function requiresFreshDocument(url) {
    const pathname = new URL(url, window.location.href).pathname;
    return /\/(?:login|staff-login|signup|brokers|broker-profile|admin-panel|admin-listings|admin-listing-detail)(?:\.html)?\/?$/i.test(pathname);
}

function navigateTo(page) {
    const targetUrl = toAppUrl(page);
    // These pages rely on page-entry modules. A body swap cannot reliably rerun
    // an already-loaded module, so always enter them as fresh documents.
    if (requiresFreshDocument(targetUrl)) {
        window.location.assign(targetUrl);
        return;
    }
    if (window.ajaxLoadPage) {
        window.ajaxLoadPage(targetUrl, true);
    } else {
        window.location.replace(targetUrl);
    }
}
window.navigateTo = navigateTo;

function showToast(message, isError = false) {
    const existingToast = document.querySelector('.global-toast');
    if (existingToast) existingToast.remove();

    // Dynamically inject shake animations if they don't exist yet
    if (!document.getElementById('toast-shake-style')) {
        const style = document.createElement('style');
        style.id = 'toast-shake-style';
        style.innerHTML = `
            @keyframes toast-shake {
                0%, 100% { transform: translateX(0); }
                10%, 30%, 50%, 70%, 90% { transform: translateX(-8px); }
                20%, 40%, 60%, 80% { transform: translateX(8px); }
            }
            .toast-shake {
                animation: toast-shake 0.5s ease-in-out;
            }
        `;
        document.head.appendChild(style);
    }
    if (isError === 'profanity') {
        const overlay = document.createElement('div');
        overlay.className = 'fixed inset-0 z-[9999] flex flex-col items-center justify-center bg-red-950/95 backdrop-blur-md text-white animate-pulse';
        overlay.innerHTML = `
            <span class="material-symbols-outlined text-[120px] mb-6 text-red-500">warning</span>
            <h1 class="text-6xl font-black mb-4 tracking-tighter text-center uppercase text-red-500 drop-shadow-[0_0_15px_rgba(239,68,68,0.8)]">PROFANITY DETECTED</h1>
            <p class="text-2xl font-bold mb-8 text-center px-8 max-w-3xl leading-relaxed">${message}</p>
            <p class="text-lg font-medium mb-12 text-center text-red-300">Your action has been blocked. Repeated offenses will result in an immediate permanent ban.</p>
            <button onclick="this.parentElement.remove()" class="bg-black text-red-500 font-black px-12 py-5 rounded-2xl text-xl hover:bg-red-900 hover:text-white transition-all border-4 border-red-500 hover:scale-105 active:scale-95 shadow-[0_0_50px_rgba(239,68,68,0.5)] uppercase tracking-widest">I Understand and Will Comply</button>
        `;
        document.body.appendChild(overlay);
        return;
    }

    const toast = document.createElement('div');
    toast.className = 'global-toast fixed bottom-6 right-6 z-[250] text-white px-5 py-3.5 rounded-xl shadow-2xl text-sm font-bold flex items-center gap-3 transition-all duration-300 transform translate-y-0 opacity-100';
    
    let iconName = 'check_circle';
    let iconColor = 'text-green-400';
    
    if (isError) {
        toast.className += ' bg-red-600';
        iconName = 'error';
        iconColor = 'text-white';
    } else {
        toast.className += ' bg-slate-900';
    }
    
    toast.innerHTML = `<span class="material-symbols-outlined ${iconColor} text-[20px]">${iconName}</span><span>${message}</span>`;
    document.body.appendChild(toast);
    
    const displayDuration = isError === 'profanity' ? 3200 : 2200;
    
    setTimeout(() => {
        toast.classList.remove('opacity-100');
        toast.classList.add('opacity-0', 'translate-y-2');
        setTimeout(() => toast.remove(), 300);
    }, displayDuration);
}

window.showToast = showToast;

const DEFAULT_BROKER_AVATAR = 'https://images.unsplash.com/photo-1560250097-0b93528c311a?auto=format&fit=crop&w=400&q=80';

function resolveBrokerAvatarUrl(avatarUrl, userId) {
    if (avatarUrl) return avatarUrl;
    if (userId) {
        const cached = localStorage.getItem(`broker_avatar_${userId}`);
        if (cached) return cached;
    }
    return DEFAULT_BROKER_AVATAR;
}

function applyBrokerProfileDisplay({ name, avatarUrl, userId } = {}) {
    const displayName = name || localStorage.getItem('userName') || 'Broker';
    const resolvedAvatar = resolveBrokerAvatarUrl(avatarUrl, userId);

    ['broker-profile-img', 'mobile-broker-profile-img'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.src = resolvedAvatar;
    });

    const nameEl = document.getElementById('broker-company-name');
    if (nameEl) nameEl.textContent = displayName;

    const mobileNameEl = document.getElementById('mobile-broker-name');
    if (mobileNameEl) mobileNameEl.textContent = displayName;

    if (name) localStorage.setItem('userName', name);
    if (avatarUrl && userId) localStorage.setItem(`broker_avatar_${userId}`, avatarUrl);
}

function firstRpcRow(data) {
    if (!data) return null;
    return Array.isArray(data) ? (data[0] || null) : data;
}

async function fetchPublicBrokerIdentity(brokerId) {
    if (!brokerId) return null;
    const { data, error } = await supabase.rpc('get_public_broker_identity', { p_broker_id: brokerId });
    if (error) {
        console.warn('Public broker identity lookup failed:', error);
        return null;
    }
    return firstRpcRow(data);
}

async function fetchRelatedProfileIdentities(ids) {
    const unique = [...new Set((ids || []).filter(Boolean))];
    if (unique.length === 0) return [];
    const { data, error } = await supabase.rpc('get_related_profile_identities', { p_ids: unique });
    if (error) {
        console.warn('Related profile identity lookup failed:', error);
        return [];
    }
    return data || [];
}

function selfAssignableProfileRole(role) {
    return role === 'Buyer' || role === 'Broker' ? role : 'Buyer';
}

async function loadAndApplyBrokerProfileDisplay() {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) {
        applyBrokerProfileDisplay();
        return;
    }

    const userId = session.user.id;
    const { data: profile } = await supabase
        .from('profiles')
        .select('full_name, avatar_url')
        .eq('id', userId)
        .single();

    applyBrokerProfileDisplay({
        name: profile?.full_name,
        avatarUrl: profile?.avatar_url,
        userId
    });
}

function wireNominatimCitySearch(inputId, resultsId, options = {}) {
    const input = document.getElementById(inputId);
    const resultsDiv = document.getElementById(resultsId);
    if (!input || !resultsDiv) return;

    const cityOnly = options.cityOnly !== false;
    let debounceTimer;

    input.addEventListener('input', (e) => {
        clearTimeout(debounceTimer);
        const query = e.target.value.trim();
        if (query.length < 3) {
            resultsDiv.innerHTML = '';
            resultsDiv.classList.add('hidden');
            resultsDiv.classList.remove('flex');
            return;
        }
        debounceTimer = setTimeout(() => {
            fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&countrycodes=IN&limit=5`)
                .then(res => res.json())
                .then(data => {
                    resultsDiv.innerHTML = '';
                    if (data.length === 0) {
                        resultsDiv.innerHTML = '<div class="p-3 text-xs text-slate-500 font-medium bg-white">No locations found.</div>';
                    } else {
                        data.forEach(item => {
                            const div = document.createElement('div');
                            div.className = 'px-4 py-2 hover:bg-slate-50 cursor-pointer border-b border-slate-100 last:border-0 transition-colors flex items-center gap-2 text-slate-700 location-result-item';
                            div.innerHTML = `
                                <span class="material-symbols-outlined text-slate-400 text-[18px]">location_on</span>
                                <div class="flex flex-col min-w-0">
                                    <span class="text-xs font-semibold truncate text-slate-800">${item.display_name.split(',')[0]}</span>
                                    <span class="text-[9px] text-slate-400 truncate">${item.display_name}</span>
                                </div>
                            `;
                            div.onclick = () => {
                                input.value = cityOnly
                                    ? item.display_name.split(',')[0].trim()
                                    : item.display_name.split(',').slice(0, 3).map(p => p.trim()).join(', ');
                                resultsDiv.innerHTML = '';
                                resultsDiv.classList.add('hidden');
                                resultsDiv.classList.remove('flex');
                                if (typeof options.onSelect === 'function') options.onSelect(item, input.value);
                            };
                            resultsDiv.appendChild(div);
                        });
                    }
                    resultsDiv.classList.remove('hidden');
                    resultsDiv.classList.add('flex');
                })
                .catch(err => console.error('Autocomplete query failed:', err));
        }, 300);
    });

    document.addEventListener('click', (e) => {
        if (!input.contains(e.target) && !resultsDiv.contains(e.target)) {
            resultsDiv.classList.add('hidden');
        }
    });
}

window.applyBrokerProfileDisplay = applyBrokerProfileDisplay;
window.wireNominatimCitySearch = wireNominatimCitySearch;

window.addEventListener('brokerAvatarUpdated', (e) => {
    const { url, userId } = e.detail || {};
    applyBrokerProfileDisplay({ avatarUrl: url, userId });
});

window.addEventListener('brokerProfileUpdated', (e) => {
    const { name, avatarUrl, userId } = e.detail || {};
    applyBrokerProfileDisplay({ name, avatarUrl, userId });
});

const leetMap = {
    'a': '[a@44*]',
    'b': '[b8*]',
    'c': '[c(k*]',
    'd': '[d*]',
    'e': '[e3*]',
    'f': '[f*]',
    'g': '[g9*]',
    'h': '[h*]',
    'i': '[i1!*|]',
    'j': '[j*]',
    'k': '[k*]',
    'l': '[l1|*]',
    'm': '[m*]',
    'n': '[n*]',
    'o': '[o0*]',
    'p': '[p*]',
    'q': '[q*]',
    'r': '[r*]',
    'z': '[z*]',
    's': '[s$5*]',
    't': '[t7*]',
    'u': '[uv*]',
    'v': '[v*]',
    'w': '[w*]',
    'x': '[x*]',
    'y': '[y*]'
};

function makePattern(word, boundaryStart = false, boundaryEnd = false, notPrecededByS = false) {
    const parts = [];
    for (let i = 0; i < word.length; i++) {
        const char = word[i];
        const pattern = leetMap[char] || char;
        parts.push(pattern);
    }
    const separator = '[@*#%!$_\\-\\s.\\d]*';
    let innerPattern = parts.join(separator);
    
    if (notPrecededByS) {
        innerPattern = '(?<![sS])' + innerPattern;
    }
    
    let patternStr = innerPattern;
    if (boundaryStart) patternStr = '\\b' + patternStr;
    if (boundaryEnd) patternStr = patternStr + '\\b';
    
    return new RegExp(patternStr, 'i');
}

const substringWords = [
    'fuck', 'shit', 'bitch', 'cunt', 'pussy', 'whore', 'slut', 'faggot', 'bastard', 'chink', 'retard',
    'asshole', 'badass', 'dumbass', 'jackass'
];

const standaloneWords = [
    'ass', 'asses', 'dick', 'dicks'
];

const patterns = [
    ...substringWords.map(w => makePattern(w, false, false, w === 'nigger')),
    makePattern('nigger', false, false, true),
    ...standaloneWords.map(w => makePattern(w, true, true))
];

function hasProfanity(text) {
    if (!text) return false;
    const lowerText = text.toLowerCase();
    return patterns.some(regex => regex.test(lowerText));
}

window.hasProfanity = hasProfanity;


// ─── Route Maps ───────────────────────────────────────────────────────────────

const buyerPages = ['index.html', 'properties.html', 'map.html', 'search.html', 'property-details.html', 'brokers.html', 'broker-profile.html', 'profile.html', 'shared-filter.html', 'chats.html'];
const guestPages  = ['index.html', 'properties.html', 'map.html', 'search.html', 'property-details.html', 'brokers.html', 'broker-profile.html', 'shared-filter.html'];

const roleHomePage = {
    'Admin':    'admin-panel.html',
    'Employee 1': 'employee-1.html',
    'Employee 2': 'employee-2.html',
    'Broker':   'broker-dashboard.html',
    'Buyer':    'index.html',
    'Guest':    'index.html'
};

function renderDirectoryAccount(role, signedIn) {
    const content = document.getElementById('directory-account-content');
    if (!content) return;

    const link = (href, label) => `<a class="text-slate-700 transition hover:text-cyan-800" href="${window.toAppUrl(href)}">${label}<span class="float-right text-slate-400" aria-hidden="true">→</span></a>`;

    if (!signedIn) {
        content.innerHTML = `
            <p>Sign in or join Dhundho to get started.</p>
            <div class="mt-5 flex flex-col gap-2 border-t border-slate-100 pt-4 text-sm font-semibold">
                ${link('login.html', 'Sign in')}
                ${link('signup.html', 'Create account')}
            </div>`;
        return;
    }

    const dashboards = {
        'Broker': [['broker-dashboard.html', 'Broker dashboard']],
        'Admin': [['admin-panel.html', 'Admin dashboard'], ['admin-listings.html', 'Manage listings']],
        'Employee 1': [['employee-1.html', 'Employee 1 dashboard']],
        'Employee 2': [['employee-2.html', 'Employee 2 dashboard']]
    };

    const roleLabel = role === 'Employee 1' || role === 'Employee 2' ? role : role;
    const roleLinks = dashboards[role] || [];
    content.innerHTML = `
        <p class="font-semibold text-slate-600">Signed in as</p>
        <p class="mt-1 text-base font-extrabold text-[#022135]">${roleLabel}</p>
        ${roleLinks.length ? `<div class="mt-5 flex flex-col gap-2 border-t border-slate-100 pt-4 text-sm font-semibold">${roleLinks.map(([href, label]) => link(href, label)).join('')}</div>` : ''}`;
}

const roleAllowedPages = {
    'Admin':    ['admin-panel.html', 'admin-listings.html', 'admin-listing-detail.html', 'broker-dashboard.html', 'properties.html', 'map.html', 'search.html', 'property-details.html', 'brokers.html', 'broker-profile.html', 'profile.html', 'shared-filter.html'],
    'Employee 1': ['employee-1.html', 'properties.html', 'map.html', 'search.html', 'property-details.html', 'brokers.html', 'broker-profile.html', 'profile.html', 'shared-filter.html'],
    'Employee 2': ['employee-2.html', 'properties.html', 'map.html', 'search.html', 'property-details.html', 'brokers.html', 'broker-profile.html', 'profile.html', 'shared-filter.html'],
    'Broker':   ['broker-dashboard.html', 'properties.html', 'map.html', 'search.html', 'property-details.html', 'brokers.html', 'broker-profile.html', 'profile.html', 'shared-filter.html'],
    'Buyer':    buyerPages,
    'Guest':    guestPages
};

// ─── Global Auth Guard (synchronous) ──────────────────────────────────────────

// ─── Global Auth Guard (asynchronous) ──────────────────────────────────────────

isLoginPage = currentPage === 'login.html' || currentPage === 'staff-login.html' || currentPage === 'signup.html';

async function checkAuth() {
    const { data: { session } } = await supabase.auth.getSession();
    
    // For Guest access, we check if they have a 'Guest' role in localStorage
    // or if they are on a guest-allowed page.
    const localRole = localStorage.getItem('role');

    const isGuestPage = guestPages.includes(currentPage);

    if (!session && localRole !== 'Guest' && !isLoginPage) {
        if (isGuestPage) {
            // Allow guest access in-memory only — do NOT persist to localStorage
        } else {
            navigateTo('login.html');
            return;
        }
    }

    let role = localRole;
    if (!session && isGuestPage) {
        role = 'Guest';
        // A saved role without an active Supabase session is stale. Clear it
        // so public pages cannot render authenticated actions like Sign Out.
        localStorage.removeItem('role');
        localStorage.removeItem('employee_type');
    }

    if (session) {
        const { data: profile, error: profileError } = await supabase.from('profiles').select('role, employee_type').eq('id', session.user.id).maybeSingle();
        if (profileError || !profile?.role) {
            role = null;
            localStorage.removeItem('role');
            localStorage.removeItem('employee_type');
            if (!isLoginPage) {
                await supabase.auth.signOut();
                navigateTo('login.html');
                return;
            }
        } else {
            role = profile.role === 'Employee' ? profile.employee_type : profile.role;
            if (profile.role === 'Employee' && !['Employee 1', 'Employee 2'].includes(profile.employee_type)) {
                localStorage.removeItem('role');
                localStorage.removeItem('employee_type');
                localStorage.removeItem('userName');
                sessionStorage.setItem('authNotice', 'This Employee account has no Employee type assigned. Ask an Admin to reopen Create Staff Account with this same email and assign Employee 1 or Employee 2.');
                await supabase.auth.signOut();
                navigateTo('staff-login.html');
                return;
            }
            if (profile.role === 'Employee') localStorage.setItem('employee_type', profile.employee_type);
            const activeRole = localStorage.getItem('role');
            if (profile.role === 'Admin' && (activeRole === 'Broker' || activeRole === 'Admin')) {
                role = activeRole;
            } else {
                localStorage.setItem('role', role); // Sync for sync checks
            }

            // Load the persisted wishlist for this authenticated user.
            try {
                window.projectWishlistIds = await getWishlistIds({ refresh: true });
            } catch (wishlistError) {
                console.error('Unable to load authenticated wishlist:', wishlistError);
            }
        }
    }

    renderDirectoryAccount(role || 'Guest', Boolean(session && role));

    if (isLoginPage) {
        if (session && role) {
            navigateTo(roleHomePage[role] || 'index.html');
        }
    } else {
        const allowed = roleAllowedPages[role || 'Guest'];
        const wrongEmployeePage = (currentPage === 'employee-1.html' && role !== 'Employee 1') || (currentPage === 'employee-2.html' && role !== 'Employee 2');
        if (wrongEmployeePage || (allowed && !allowed.includes(currentPage))) {
            navigateTo(roleHomePage[role || 'Guest']);
        } else {
            if (typeof updateHeaderVisibility === 'function') {
                updateHeaderVisibility(role || 'Guest');
            }
        }
    }
}

checkAuth();

// ─── Exported functions ───────────────────────────────────────────────────────

window.login = async function(role, name, targetRole = null) {
    if (role === 'Guest') {
        localStorage.setItem('role', 'Guest');
        navigateTo(roleHomePage['Guest']);
        return;
    }
    // For other roles, we expect Supabase session to handle it
    // But we'll keep the role in localStorage for synchronous checks if needed
    localStorage.setItem('role', targetRole || role);
    if (role === 'Employee 1' || role === 'Employee 2') localStorage.setItem('employee_type', role);
    else localStorage.removeItem('employee_type');
    if (name) localStorage.setItem('userName', name);
    
    // Admin can bypass to different dashboards depending on selected role
    const destination = role === 'Admin' && targetRole && roleHomePage[targetRole]
        ? roleHomePage[targetRole]
        : (roleHomePage[role] || 'index.html');
    // Auth has just changed, so start the dashboard with a fresh document and
    // let its guard read the newly established Supabase session exactly once.
    window.location.replace(toAppUrl(destination));
};

window.logout = async function() {
    try {
        await supabase.auth.signOut();
    } finally {
        localStorage.removeItem('role');
        localStorage.removeItem('employee_type');
        localStorage.removeItem('userName');
        navigateTo('login.html');
    }
};

// Route logout controls on every page, including dashboard mobile sidebars, here.
document.addEventListener('click', (event) => {
    const control = event.target.closest('button, a');
    if (!control) return;
    const icon = control.querySelector('.material-symbols-outlined')?.textContent.trim();
    const label = `${control.textContent} ${control.getAttribute('aria-label') || ''} ${control.title || ''}`.toLowerCase();
    if (icon !== 'logout' && !label.includes('logout') && !label.includes('sign out')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    window.logout();
}, true);

// ─── DOM-ready handlers ───────────────────────────────────────────────────────

function initAppPage() {
    ensureSharedFooter();
    // Re-evaluate currentPage, userRole and isLoginPage context dynamically
    const currentPath = window.location.pathname;
    currentPage = currentPath.split('/').pop() || 'index.html';
    const isSharedFilterRoute = currentPath.includes('/shared-filter/') || currentPage === 'shared-filter';
    if (isSharedFilterRoute) {
        currentPage = 'shared-filter.html';
    } else if (!currentPage.includes('.')) {
        currentPage += '.html';
    }
    userRole = localStorage.getItem('role');
    isLoginPage = currentPage === 'login.html' || currentPage === 'staff-login.html' || currentPage === 'signup.html';

    normalizeInternalLinks();

    // ══════════════════════════════════════════════
    //  LOGIN PAGE
    // ══════════════════════════════════════════════
    // ── Login Page UI Logic ──
    if (isLoginPage) {
        const authNotice = sessionStorage.getItem('authNotice');
        if (authNotice) {
            sessionStorage.removeItem('authNotice');
            showToast(authNotice, true);
        }
        const roleButtons = document.querySelectorAll('#role-tabs button');
        const formTitle   = document.getElementById('form-title');
        const roleSelectionLabel = document.getElementById('role-selection-label');
        const nameField   = document.getElementById('name-field') || document.getElementById('broker-name-field');
        const nameLabel   = document.getElementById('name-label');
        const modeText    = document.getElementById('mode-text');
        const toggleBtn   = document.getElementById('toggle-mode-btn');
        const signInBtn   = document.getElementById('sign-in-btn');
        const forgotPasswordBtn = document.getElementById('forgot-password-open');
        const resetModal = document.getElementById('password-reset-modal');
        let selectedRole  = 'Buyer';
        const urlParams   = new URLSearchParams(window.location.search);
        let isSignUp      = (urlParams.get('mode') === 'signup') || (currentPage === 'signup.html');
        let referrerInfo  = null;

        function getInitials(name) {
            if (!name) return 'U';
            return name.split(' ')
                       .filter(Boolean)
                       .map(n => n[0])
                       .join('')
                       .toUpperCase()
                       .slice(0, 2);
        }

        function updateReferralBanner() {
            let banner = document.getElementById('referral-banner');
            if (isSignUp && referrerInfo) {
                if (!banner) {
                    banner = document.createElement('div');
                    banner.id = 'referral-banner';
                    banner.className = 'flex items-center gap-4 p-4 bg-slate-50 border border-slate-100 rounded-2xl mb-6';
                    
                    const form = document.querySelector('form');
                    if (form) {
                        form.parentNode.insertBefore(banner, form);
                    }
                }
                
                const initials = getInitials(referrerInfo.full_name);
                const avatarHtml = referrerInfo.avatar_url 
                    ? `<img src="${referrerInfo.avatar_url}" class="w-full h-full object-cover" alt="Referrer Avatar">`
                    : `<span>${initials}</span>`;
                
                banner.innerHTML = `
                    <div class="flex-shrink-0 w-12 h-12 rounded-full overflow-hidden bg-slate-900 text-white flex items-center justify-center font-bold text-lg">
                        ${avatarHtml}
                    </div>
                    <div class="flex-grow">
                        <p class="text-xs text-slate-500 font-bold uppercase tracking-wider">Special Invitation</p>
                        <p class="text-sm font-semibold text-slate-900">You've been invited by <span class="font-extrabold text-indigo-600">${referrerInfo.full_name}</span> to join EstatePro as a Broker</p>
                    </div>
                `;
                banner.style.display = 'flex';
            } else {
                if (banner) {
                    banner.style.display = 'none';
                }
            }
        }

        function updateUI() {
            const displayRole = selectedRole;
            const staffLoginOnly = currentPage === 'staff-login.html';
            const adminSignupAllowed = staffLoginOnly && selectedRole === 'Admin';
            if (staffLoginOnly && !adminSignupAllowed) isSignUp = false;
            if (roleSelectionLabel) {
                const staffAccess = currentPage === 'staff-login.html';
                roleSelectionLabel.textContent = `${staffAccess ? 'Selected access' : 'Selected account type'}: ${displayRole}`;
            }
            if (formTitle) {
                formTitle.textContent = isSignUp ? `Join as ${displayRole}` : `${displayRole} Sign In`;
            }
            if (signInBtn) {
                signInBtn.textContent = isSignUp ? 'Create Account' : 'Sign In';
            }
            if (forgotPasswordBtn) forgotPasswordBtn.classList.toggle('hidden', isSignUp);
            if (modeText) {
                modeText.innerHTML = staffLoginOnly && !adminSignupAllowed
                    ? 'Staff accounts are created by an Admin. Sign in with your assigned account.'
                    : staffLoginOnly && isSignUp
                    ? `Already have an account? <button id="toggle-mode-btn" type="button" class="font-bold text-slate-900 hover:underline ml-1">Sign In</button>`
                    : staffLoginOnly
                    ? `First Admin? <button id="toggle-mode-btn" type="button" class="font-bold text-slate-900 hover:underline ml-1">Create Account</button>`
                    : isSignUp
                    ? `Already have an account? <button id="toggle-mode-btn" type="button" class="font-bold text-slate-900 hover:underline ml-1">Sign In</button>`
                    : `Don't have an account? <button id="toggle-mode-btn" type="button" class="font-bold text-slate-900 hover:underline ml-1">Sign Up</button>`;
                
                // Re-bind click event since we replaced innerHTML
                const modeToggle = document.getElementById('toggle-mode-btn');
                if (modeToggle) modeToggle.onclick = (e) => {
                    e.preventDefault();
                    isSignUp = !isSignUp;
                    updateUI();
                };
            }
            if (nameField) {
                if (isSignUp) {
                    nameField.style.display = 'block';
                    if (nameLabel) nameLabel.textContent = selectedRole === 'Broker' ? 'Company/Full Name' : 'Full Name';
                } else {
                    nameField.style.display = 'none';
                }
            }
            updateReferralBanner();
        }

        // Password reset uses same-origin server endpoints. OTP values and
            const requestForm = document.getElementById('password-reset-request-form');
            const completeForm = document.getElementById('password-reset-complete-form');
            const emailInput = document.getElementById('password-reset-email');
            const otpInput = document.getElementById('password-reset-otp');
            const errorBox = document.getElementById('password-reset-error');
            const successBox = document.getElementById('password-reset-success');
            const sendBtn = document.getElementById('password-reset-send');
            const submitBtn = document.getElementById('password-reset-submit');
            const resendBtn = document.getElementById('password-reset-resend');
            const expiryLabel = document.getElementById('password-reset-expiry');
            let expiresAt = 0;
            let resendAt = 0;
            let resetTimer = null;
            let previousFocus = null;

            const setResetMessage = (kind, message = '') => {
                errorBox.textContent = '';
                successBox.textContent = '';
                errorBox.classList.add('hidden');
                successBox.classList.add('hidden');
                if (!message) return;
                const box = kind === 'error' ? errorBox : successBox;
                box.textContent = message;
                box.classList.remove('hidden');
            };
            const resetStage = () => {
                if (resetTimer) window.clearInterval(resetTimer);
                resetTimer = null;
                expiresAt = 0;
                resendAt = 0;
                requestForm.classList.remove('hidden');
                completeForm.classList.add('hidden');
                emailInput.disabled = false;
                otpInput.value = '';
                document.getElementById('password-reset-new-password').value = '';
                document.getElementById('password-reset-confirm-password').value = '';
                resendBtn.disabled = true;
                resendBtn.textContent = 'Resend code in 60s';
                expiryLabel.textContent = '03:00 remaining';
            };
            const updateResetTimers = () => {
                const now = Date.now();
                const secondsLeft = Math.max(0, Math.ceil((expiresAt - now) / 1000));
                expiryLabel.textContent = `${String(Math.floor(secondsLeft / 60)).padStart(2, '0')}:${String(secondsLeft % 60).padStart(2, '0')} remaining`;
                if (secondsLeft === 0) expiryLabel.textContent = 'Code expired';
                const resendSeconds = Math.max(0, Math.ceil((resendAt - now) / 1000));
                resendBtn.disabled = resendSeconds > 0;
                resendBtn.textContent = resendSeconds ? `Resend code in ${resendSeconds}s` : 'Resend code';
            };
            const openReset = () => {
                previousFocus = document.activeElement;
                emailInput.value = document.getElementById('input-email')?.value?.trim() || '';
                setResetMessage('');
                resetStage();
                resetModal.classList.remove('hidden');
                resetModal.classList.add('flex');
                window.setTimeout(() => emailInput.focus(), 0);
            };
            const closeReset = () => {
                resetModal.classList.add('hidden');
                resetModal.classList.remove('flex');
                if (resetTimer) window.clearInterval(resetTimer);
                resetTimer = null;
                previousFocus?.focus?.();
            };
            const postResetRequest = async (url, body) => {
                const response = await fetch(url, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
                    body: JSON.stringify(body),
                    credentials: 'same-origin'
                });
                const result = await response.json().catch(() => ({}));
                if (!response.ok) throw new Error(result.error || 'Something went wrong. Please try again.');
                return result;
            };
            const requestCode = async (isResend = false) => {
                const email = emailInput.value.trim().toLowerCase();
                if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:gmail\.com|googlemail\.com|outlook\.com|hotmail\.com|live\.com|yahoo\.com|yahoo\.co\.in)$/i.test(email)) {
                    setResetMessage('error', 'Use a valid Gmail, Outlook, Hotmail, Live, or Yahoo email address.');
                    emailInput.focus();
                    return;
                }
                setResetMessage('');
                sendBtn.disabled = true;
                resendBtn.disabled = true;
                if (isResend) resendBtn.textContent = 'Sending…';
                else sendBtn.textContent = 'Sending code…';
                try {
                    const result = await postResetRequest('/api/password-reset/request', { email });
                    emailInput.disabled = true;
                    requestForm.classList.add('hidden');
                    completeForm.classList.remove('hidden');
                    expiresAt = result.expiresAt ? new Date(result.expiresAt).getTime() : Date.now() + 180000;
                    resendAt = Date.now() + Number(result.resendAfter || 60) * 1000;
                    setResetMessage('success', `A verification code was sent to ${email}. Check your inbox and spam folder.`);
                    updateResetTimers();
                    if (resetTimer) window.clearInterval(resetTimer);
                    resetTimer = window.setInterval(updateResetTimers, 1000);
                    otpInput.focus();
                } catch (error) {
                    setResetMessage('error', error.message);
                    if (isResend) updateResetTimers();
                } finally {
                    sendBtn.disabled = false;
                    sendBtn.innerHTML = '<span class="material-symbols-outlined text-lg">mail</span>Send verification code';
                    if (!isResend) resendBtn.disabled = Date.now() < resendAt;
                }
            };

            forgotPasswordBtn?.addEventListener('click', openReset);
            document.getElementById('password-reset-close')?.addEventListener('click', closeReset);
            document.getElementById('password-reset-cancel')?.addEventListener('click', closeReset);
            resetModal?.addEventListener('click', event => { if (event.target === resetModal) closeReset(); });
            document.addEventListener('keydown', event => {
                if (event.key === 'Escape' && resetModal && !resetModal.classList.contains('hidden')) closeReset();
            });
            document.getElementById('password-reset-change-email')?.addEventListener('click', () => {
                resetStage();
                setResetMessage('');
                emailInput.focus();
            });
            requestForm?.addEventListener('submit', event => { event.preventDefault(); requestCode(false); });
            resendBtn?.addEventListener('click', () => requestCode(true));
            otpInput?.addEventListener('input', () => { otpInput.value = otpInput.value.replace(/\D/g, '').slice(0, 6); });
            completeForm?.addEventListener('submit', async event => {
                event.preventDefault();
                const email = emailInput.value.trim().toLowerCase();
                const otp = otpInput.value.trim();
                const password = document.getElementById('password-reset-new-password').value;
                const confirmation = document.getElementById('password-reset-confirm-password').value;
                if (Date.now() >= expiresAt) { setResetMessage('error', 'That code has expired. Request a new one to continue.'); return; }
                if (!/^\d{6}$/.test(otp)) { setResetMessage('error', 'Enter the 6-digit code from your email.'); otpInput.focus(); return; }
                if (password.length < 8 || password.length > 128) { setResetMessage('error', 'Use a password between 8 and 128 characters.'); return; }
                if (password !== confirmation) { setResetMessage('error', 'The passwords do not match.'); document.getElementById('password-reset-confirm-password').focus(); return; }
                submitBtn.disabled = true;
                submitBtn.innerHTML = '<span class="material-symbols-outlined text-lg animate-spin">progress_activity</span>Verifying code…';
                setResetMessage('');
                try {
                    await postResetRequest('/api/password-reset/complete', { email, otp, password });
                    if (resetTimer) window.clearInterval(resetTimer);
                    resetTimer = null;
                    closeReset();
                    document.getElementById('input-email').value = email;
                    document.getElementById('input-password').value = '';
                    showToast('Password reset successfully. Sign in with your new password.');
                } catch (error) {
                    setResetMessage('error', error.message);
                    if (/expired|too many/i.test(error.message)) {
                        resendAt = Math.min(resendAt || Date.now(), Date.now());
                        updateResetTimers();
                    }
                } finally {
                    submitBtn.disabled = false;
                    submitBtn.innerHTML = '<span class="material-symbols-outlined text-lg">verified_user</span>Verify code and reset password';
                }
            });

        function resetRoleTabs() {
            roleButtons.forEach(b => {
                b.className = 'flex-1 py-2.5 px-3 text-center text-[10px] font-black uppercase tracking-widest rounded-lg role-tab-inactive hover:text-slate-900 transition-colors';
                b.setAttribute('aria-pressed', 'false');
            });
        }

        function selectRole(role) {
            const inputRole = String(role || '').trim();
            const roleButton = Array.from(roleButtons).find(b =>
                (b.dataset.role || b.textContent.trim()).toLowerCase() === inputRole.toLowerCase()
            );
            const normalizedRole = roleButton?.dataset.role || (inputRole.charAt(0).toUpperCase() + inputRole.slice(1).toLowerCase());
            selectedRole = normalizedRole;
            resetRoleTabs();
            
            const btn = roleButton || Array.from(roleButtons).find(b => b.textContent.trim().toLowerCase() === normalizedRole.toLowerCase());
            if (btn) {
                btn.className = 'flex-1 py-2.5 px-3 text-center text-[10px] font-black uppercase tracking-widest rounded-lg role-tab-active font-bold scale-[1.02] transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400';
                btn.setAttribute('aria-pressed', 'true');
            }

            updateUI();
        }

        roleButtons.forEach(btn => {
            btn.onclick = () => selectRole(btn.dataset.role || btn.textContent.trim());
        });

        // Initialize toggle if it exists initially
        if (toggleBtn) {
            toggleBtn.onclick = (e) => {
                e.preventDefault();
                isSignUp = !isSignUp;
                updateUI();
            };
        }

        // Handle URL parameters for role selection
        const urlRole = urlParams.get('role');
        if (urlRole) selectRole(urlRole);
        else selectRole(currentPage === 'staff-login.html' ? 'Admin' : 'Buyer');

        // Fetch referrer details if ref is present
        const refParam = urlParams.get('ref') || referrerId || localStorage.getItem('referred_by');
        if (refParam) {
            referrerId = refParam;
            localStorage.setItem('referred_by', refParam);
            
            fetchPublicBrokerIdentity(refParam).then((data) => {
                if (data) {
                    referrerInfo = data;
                    updateReferralBanner();
                }
            });
        }

        // Handle Enter key in form — direct keydown listeners are more reliable
        // than form.onsubmit because sign-in-btn is type="button"
        ['input-email', 'input-password', 'input-name'].forEach(id => {
            const el = document.getElementById(id);
            if (el) {
                el.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter' && signInBtn && !signInBtn.disabled) {
                        e.preventDefault();
                        signInBtn.click();
                    }
                });
            }
        });

        // Sign In button
        if (signInBtn) {
            signInBtn.onclick = async (e) => {
                e.preventDefault();
                const email = document.getElementById('input-email')?.value?.trim();
                const password = document.getElementById('input-password')?.value?.trim();
                const name = document.getElementById('input-name')?.value?.trim() || '';
                
                if (!email || !password) {
                    showToast('Please enter both email and password.');
                    return;
                }

                const normalizedEmail = email.trim().toLowerCase();
                const allowedEmail = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:gmail\.com|googlemail\.com|outlook\.com|hotmail\.com|live\.com|yahoo\.com|yahoo\.co\.in)$/i.test(normalizedEmail);
                if (!allowedEmail) {
                    showToast('Use a valid Gmail, Outlook, Hotmail, Live, or Yahoo email address.');
                    return;
                }

                if (isSignUp && !name) {
                    showToast('Please enter your name to create an account.');
                    return;
                }

                if (isSignUp && password.length < 8) {
                    showToast('Password must be at least 8 characters.');
                    return;
                }

                signInBtn.disabled = true;
                signInBtn.textContent = 'Processing...';

                try {
                    if (isSignUp) {
                        if (selectedRole !== 'Buyer' && selectedRole !== 'Broker' && selectedRole !== 'Admin') {
                            throw new Error('Employee accounts are created by an Admin from Admin Panel → Create Staff Account.');
                        }
                        const { data, error } = await supabase.auth.signUp({
                            email: normalizedEmail,
                            password,
                            options: { data: { full_name: name } }
                        });
                        if (error) throw error;
                        
                        if (data.user) {
                            const profileData = {
                                id: data.user.id,
                                email,
                                full_name: name,
                                role: selectedRole === 'Admin' ? 'Admin' : selfAssignableProfileRole(selectedRole)
                            };
                            const referredBy = referrerId || localStorage.getItem('referred_by');
                            if (referredBy) {
                                profileData.referred_by = referredBy;
                                profileData.preferences = { ...(profileData.preferences || {}), referrer_id: referredBy };
                            }
                            if (data.session) {
                                const { error: profileError } = await supabase.from('profiles').insert(profileData);
                                if (profileError) throw profileError;
                                localStorage.removeItem('referred_by');
                            }
                        }

                        showToast(!data.session
                            ? `Account created. Confirm your email, then sign in here to open the ${selectedRole} panel.`
                            : 'Account created successfully!');
                        
                        if (data.session) {
                            // Automatically sign in if email confirmation is disabled
                            window.login(selectedRole, name);
                            return;
                        }

                        isSignUp = false;
                        updateUI();
                    } else {
                        const { data, error } = await supabase.auth.signInWithPassword({
                            email: normalizedEmail,
                            password
                        });
                        if (error) throw error;

                        // Fetch profile to get role
                        let { data: profile, error: profileError } = await supabase
                            .from('profiles')
                            .select('role, employee_type, full_name')
                            .eq('id', data.user.id)
                            .maybeSingle();
                        
                        if (profileError) throw profileError;

                        // Auto-create profile if missing (e.g. from a previously failed sign-up)
                        if (!profile) {
                            const profileData = {
                                id: data.user.id,
                                full_name: email.split('@')[0], // fallback name
                                role: selectedRole === 'Admin' && currentPage === 'staff-login.html'
                                    ? 'Admin'
                                    : selfAssignableProfileRole(selectedRole)
                            };
                            const { error: insertError } = await supabase.from('profiles').insert(profileData);
                            if (insertError) throw insertError;
                            profile = profileData;
                        }

                        // Recover Admin accounts created before Admin signup
                        // stopped falling back to Buyer. The database permits
                        // this only while no Admin profile exists.
                        if (currentPage === 'staff-login.html' && selectedRole === 'Admin'
                            && ['Buyer', 'Broker', 'Guest'].includes(profile.role)) {
                            const { data: promotedProfile, error: promotionError } = await supabase
                                .from('profiles')
                                .update({ role: 'Admin' })
                                .eq('id', data.user.id)
                                .select('role, full_name')
                                .maybeSingle();
                            if (promotionError || !promotedProfile) {
                                await supabase.auth.signOut();
                                throw new Error(promotionError?.message || 'Admin setup is already complete. Ask an Admin to create staff accounts.');
                            }
                            profile = promotedProfile;
                        }

                        const effectiveRole = profile.role === 'Employee' ? profile.employee_type : profile.role;
                        let matched = (effectiveRole === selectedRole);
                        if (!matched && profile.role === 'Admin' && (selectedRole === 'Broker' || selectedRole === 'Employee 1' || selectedRole === 'Employee 2' || selectedRole === 'Admin')) {
                            matched = true;
                        }
                        if (!matched) {
                            await supabase.auth.signOut();
                            if (profile.role === 'Employee' && !['Employee 1', 'Employee 2'].includes(profile.employee_type)) {
                                throw new Error('This Employee account has no Employee type assigned. Ask an Admin to open Create Staff Account and retry with this same email to assign Employee 1 or Employee 2.');
                            }
                            if (profile.role === 'Employee') {
                                throw new Error(`This account is assigned to ${profile.employee_type}. Select that Employee type to sign in.`);
                            }
                            throw new Error(`This account is registered as a ${profile.role}. Please select the correct role above.`);
                        }

                        window.login(effectiveRole, profile.full_name, selectedRole);
                    }
                } catch (err) {
                    console.error('Authentication error:', err);
                    // Detailed error message if available
                    let msg = err.message || 'Authentication failed.';
                    if (msg.includes('Cannot assign a privileged profile role')) {
                        msg = 'Admin signup is blocked by the database role guard. Apply the latest Supabase migration, then retry. If an Admin already exists, that Admin must create additional staff accounts.';
                    } else if (msg.includes('An Admin account already exists')) {
                        msg = 'An Admin account is already set up. Sign in with it or ask that Admin to create staff accounts.';
                    }
                    if (err.status === 400 && msg.toLowerCase().includes('invalid')) {
                        msg = 'Invalid email or password format. Please check your details.';
                    }
                    showToast(msg);
                } finally {
                    signInBtn.disabled = false;
                    signInBtn.textContent = isSignUp ? 'Create Account' : 'Sign In';
                }
            };
        }

        // Guest button
        const guestBtn = document.getElementById('guest-btn');
        if (guestBtn) {
            guestBtn.onclick = (e) => {
                e.preventDefault();
                window.login('Guest');
            };
        }

        return;
    }

    // ── Global Header Visibility ──
    updateHeaderVisibility = function(roleOverride) {
        if (roleOverride !== undefined) verifiedHeaderRole = roleOverride || 'Guest';
        let currentRoleRaw = verifiedHeaderRole;
        let currentRole = currentRoleRaw;
        if (currentRoleRaw) {
            currentRole = currentRoleRaw.charAt(0).toUpperCase() + currentRoleRaw.slice(1).toLowerCase();
        }
        const isStaff = ['Admin', 'Employee 1', 'Employee 2', 'Broker'].includes(currentRoleRaw);
        
        // Find all trailing actions containers
        const containers = [];
        const accountIcons = document.querySelectorAll('.material-symbols-outlined');
        accountIcons.forEach(el => {
            if (el.textContent.trim() === 'account_circle' || el.textContent.trim() === 'logout') {
                const c = el.closest('.header-trailing-actions')
                    || el.closest('.items-center.gap-4:not(nav)')
                    || el.closest('#mobile-trailing-actions');
                if (c && !containers.includes(c)) containers.push(c);
            }
        });
        
        // Fallback query if standard icon isn't found
        if (containers.length === 0) {
            const signInBtns = document.querySelectorAll('button, a');
            signInBtns.forEach(el => {
                if (el.textContent.trim().includes('Sign In') || el.textContent.trim().includes('Sign Up')) {
                    const c = el.closest('.header-trailing-actions')
                        || el.closest('.items-center.gap-4:not(nav)')
                        || el.closest('#mobile-trailing-actions');
                    if (c && !containers.includes(c)) containers.push(c);
                }
            });
        }
        
        // Also manually add the mobile container if empty
        const mobileContainer = document.getElementById('mobile-trailing-actions');
        if (mobileContainer && !containers.includes(mobileContainer)) containers.push(mobileContainer);

        containers.forEach(container => {
            const isMobileContainer = container.id === 'mobile-trailing-actions' || container.classList.contains('flex-col');
            
            if (currentRole === 'Guest') {
                if (isMobileContainer) {
                    container.innerHTML = `
                        <a href="${window.toAppUrl('login.html')}" class="w-full text-center border border-slate-200 text-slate-700 px-5 py-3 rounded-xl font-bold text-xs hover:bg-slate-50 transition-colors uppercase tracking-wider block">
                            Sign In
                        </a>
                        <a href="${window.toAppUrl('login.html?mode=signup')}" class="w-full text-center bg-slate-900 text-white px-5 py-3 rounded-xl font-bold text-xs hover:bg-slate-800 transition-colors uppercase tracking-wider shadow-sm block">
                            Sign Up
                        </a>
                    `;
                } else {
                    container.innerHTML = `
                        <a href="${window.toAppUrl('login.html')}" class="text-slate-600 hover:text-slate-900 transition-colors font-bold text-xs uppercase tracking-wider px-3 py-2 inline-block">
                            Sign In
                        </a>
                        <a href="${window.toAppUrl('login.html?mode=signup')}" class="bg-slate-900 text-white px-5 py-2.5 rounded-lg font-bold text-xs hover:bg-slate-800 transition-colors uppercase tracking-wider shadow-sm ml-2 inline-block">
                            Sign Up
                        </a>
                    `;
                }
            } else if (currentRole === 'Buyer') {
                if (isMobileContainer) {
                    container.innerHTML = `
                        <a id="buyer-chats-link-mobile" href="${window.toAppUrl('chats.html')}" class="hidden w-full text-center border border-slate-200 text-slate-700 px-5 py-3 rounded-xl font-bold text-xs hover:bg-slate-50 transition-colors uppercase tracking-wider items-center justify-center gap-2">
                            <span class="material-symbols-outlined text-[18px]">chat</span>
                            Chats
                        </a>
                        <a href="${window.toAppUrl('profile.html')}" class="w-full text-center border border-slate-200 text-slate-700 px-5 py-3 rounded-xl font-bold text-xs hover:bg-slate-50 transition-colors uppercase tracking-wider flex items-center justify-center gap-2">
                            <span class="material-symbols-outlined text-[18px]">account_circle</span>
                            Profile
                        </a>
                        <button type="button" onclick="window.logout()" class="w-full text-center bg-slate-100 text-slate-700 px-5 py-3 rounded-xl font-bold text-xs hover:bg-slate-200 transition-colors uppercase tracking-wider flex items-center justify-center gap-2">
                            <span class="material-symbols-outlined text-[18px]">logout</span>
                            Sign Out
                        </button>
                    `;
                } else {
                    container.innerHTML = `
                        <a id="buyer-chats-link" href="${window.toAppUrl('chats.html')}" class="text-slate-500 hover:text-slate-900 transition-colors flex items-center" aria-label="Chats" title="Chats">
                            <span class="material-symbols-outlined text-[24px]">chat</span>
                        </a>
                        <button onclick="window.location.href=window.toAppUrl('profile.html')" class="text-slate-500 hover:text-slate-900 transition-colors flex items-center" title="Signed in as Buyer — Go to Profile">
                            <span class="material-symbols-outlined text-[24px]">account_circle</span>
                        </button>
                        <button type="button" onclick="window.logout()" class="text-slate-500 hover:text-slate-900 transition-colors flex items-center ml-2" title="Sign Out">
                            <span class="material-symbols-outlined text-[24px]">logout</span>
                        </button>
                    `;
                }
            } else {
                if (isMobileContainer) {
                    container.innerHTML = `
                        <a href="${window.toAppUrl(roleHomePage[currentRole] || 'index.html')}" class="w-full text-center bg-slate-900 text-white px-5 py-3 rounded-xl font-bold text-xs hover:bg-slate-800 transition-colors uppercase tracking-wider shadow-sm flex items-center justify-center gap-2">
                            <span class="material-symbols-outlined text-[18px]">dashboard</span>
                            Dashboard
                        </a>
                        <button type="button" onclick="window.logout()" class="w-full text-center bg-slate-100 text-slate-700 px-5 py-3 rounded-xl font-bold text-xs hover:bg-slate-200 transition-colors uppercase tracking-wider flex items-center justify-center gap-2">
                            <span class="material-symbols-outlined text-[18px]">logout</span>
                            Sign Out
                        </button>
                    `;
                } else {
                    container.innerHTML = `
                        <a href="${window.toAppUrl(roleHomePage[currentRole] || 'index.html')}" class="bg-slate-900 text-white px-5 py-2 rounded-lg font-bold text-xs hover:bg-slate-800 transition-colors uppercase tracking-wider shadow-sm mr-2 flex items-center">
                            Dashboard
                        </a>
                        <button type="button" onclick="window.logout()" class="text-slate-500 hover:text-slate-900 transition-colors flex items-center" title="Signed in as ${currentRole} — Sign Out">
                            <span class="material-symbols-outlined text-[24px]">logout</span>
                        </button>
                    `;
                }
            }
        });
    }

    // Fix hover-only dropdowns for touch devices
    function initTouchDropdowns() {
        const dropdowns = document.querySelectorAll('.group > [class*="group-hover:visible"]');
        dropdowns.forEach(dropdown => {
            const trigger = dropdown.previousElementSibling;
            if (!trigger || !dropdown) return;

            trigger.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                const isVisible = dropdown.style.opacity === '1';
                // Close all
                dropdowns.forEach(d => {
                    d.style.opacity = '0';
                    d.style.visibility = 'hidden';
                    d.style.pointerEvents = 'none';
                });
                // Toggle this one
                if (!isVisible) {
                    dropdown.style.opacity = '1';
                    dropdown.style.visibility = 'visible';
                    dropdown.style.pointerEvents = 'auto';
                }
            });
        });

        // Close when the click lands outside the dropdown and its trigger.
        document.addEventListener('click', (e) => {
            const isDropdownClick = Array.from(dropdowns).some(dropdown =>
                dropdown.contains(e.target) || dropdown.previousElementSibling.contains(e.target)
            );
            if (!isDropdownClick) {
                dropdowns.forEach(d => {
                    d.style.opacity = '0';
                    d.style.visibility = 'hidden';
                    d.style.pointerEvents = 'none';
                });
            }
        });
    }

    // Call after DOM is ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initTouchDropdowns);
    } else {
        initTouchDropdowns();
    }

    updateHeaderVisibility('Guest');


    // ── Logout handled via account circle click ──

    if (currentPage === 'profile.html' && userRole === 'Broker' && !new URLSearchParams(window.location.search).has('id')) {
        const referralProgram = document.getElementById('broker-referral-program');
        if (referralProgram) {
            supabase.auth.getSession().then(async ({ data: { session } }) => {
                if (!session) return;

                const { data: accountProfile, error: profileError } = await supabase
                    .from('profiles')
                    .select('role')
                    .eq('id', session.user.id)
                    .maybeSingle();
                if (profileError) {
                    console.error('Unable to verify broker role for referral program:', profileError);
                    return;
                }
                if (accountProfile?.role !== 'Broker') return;

                referralProgram.classList.remove('hidden');
                const referralUrl = `${window.location.origin}/login.html?ref=${session.user.id}&role=broker`;
                const linkInput = document.getElementById('referral-link-input');
                if (linkInput) linkInput.value = referralUrl;

                const copyBtn = document.getElementById('copy-referral-btn');
                if (copyBtn) {
                    copyBtn.onclick = () => {
                        navigator.clipboard.writeText(referralUrl).then(() => {
                            showToast('Referral link copied to clipboard!');
                        }).catch(() => {
                            showToast('Failed to copy referral link.', true);
                        });
                    };
                }

                const { data: stats, error } = await supabase.rpc('get_own_referral_stats');
                const row = firstRpcRow(stats);
                if (error) {
                    console.error('Unable to load broker referral stats:', error);
                } else if (row) {
                    const invitedEl = document.getElementById('invited-count');
                    const activeEl = document.getElementById('active-referred-count');
                    if (invitedEl) invitedEl.textContent = row.invited_count ?? 0;
                    if (activeEl) activeEl.textContent = row.active_count ?? 0;
                }
            });
        }
    }

    // ── Broker Dashboard: populate name + wire listings manager ──
    if (userRole === 'Broker' && currentPage === 'broker-dashboard.html') {
        loadAndApplyBrokerProfileDisplay().then(() => {
            const brokerName = localStorage.getItem('userName');
            if (brokerName) {
                const greeting = document.querySelector('main header p');
                if (greeting) greeting.textContent = `Welcome back, ${brokerName}. Here is your portfolio performance.`;
            }
        });

        // Sidebar Logout
        const sidebarLogout = document.getElementById('sidebar-logout-btn');
        if (sidebarLogout) sidebarLogout.addEventListener('click', window.logout);

        // Sidebar Add Listing
        const sidebarAddBtn = document.getElementById('sidebar-add-listing-btn');
        if (sidebarAddBtn) sidebarAddBtn.addEventListener('click', () => openListingModal(null));

        // Sidebar & Mobile Navigation Interactivity
        const sidebarLinks = document.querySelectorAll('#broker-sidebar a');
        const mobileNavBtns = document.querySelectorAll('.mobile-nav-btn');
        
        const activateBrokerTab = (hash) => {
            if (!hash || !hash.startsWith('#')) return;
            // Settings hidden for MVP — redirect to overview if accessed via URL
            if (hash === '#settings-section') {
                hash = '#overview-section';
                history.replaceState(null, '', hash);
            }
            const targetLink = Array.from(sidebarLinks).find(l => l.getAttribute('href') === hash);
            if (!targetLink) return;

            // Active state management (Sidebar links)
            sidebarLinks.forEach(l => {
                l.classList.remove('bg-white', 'text-slate-900', 'shadow-sm', 'ring-1', 'ring-slate-200');
                l.classList.add('text-slate-500', 'hover:bg-slate-100', 'hover:text-slate-900');
                l.setAttribute('aria-selected', 'false');
            });
            targetLink.classList.add('bg-white', 'text-slate-900', 'shadow-sm', 'ring-1', 'ring-slate-200');
            targetLink.classList.remove('text-slate-500', 'hover:bg-slate-100', 'hover:text-slate-900');
            targetLink.setAttribute('aria-selected', 'true');

            // Active state management (Mobile Nav buttons)
            mobileNavBtns.forEach(btn => {
                if (btn.getAttribute('data-tab') === hash) {
                    btn.classList.add('active-mobile-tab');
                    btn.setAttribute('aria-selected', 'true');
                } else {
                    btn.classList.remove('active-mobile-tab');
                    btn.setAttribute('aria-selected', 'false');
                }
            });

            // Section handling
            const targetId = 'tab-' + hash.substring(1).replace('-section', '');
            
            // Hide all tabs
            document.querySelectorAll('.tab-content').forEach(tab => {
                tab.classList.add('hidden');
                tab.classList.remove('block', 'flex');
            });
            
            // Show target tab
            const targetEl = document.getElementById(targetId);
            if (targetEl) {
                targetEl.classList.remove('hidden');
                if (targetId === 'tab-messages') {
                    targetEl.classList.remove('chat-thread-open');
                    targetEl.classList.add('flex');
                    if (typeof initBrokerChat === 'function') initBrokerChat();
                } else if (targetId === 'tab-deals') {
                    initBrokerListingDeals();
                } else {
                    targetEl.classList.add('block');
                }
                window.scrollTo({ top: 0, behavior: 'smooth' });
            }
        };

        // Expose globally
        window.activateBrokerTab = activateBrokerTab;

        // Activate correct tab on load based on hash (default to overview)
        activateBrokerTab(window.location.hash || '#overview-section');

        // Sidebar link click listeners
        sidebarLinks.forEach(link => {
            link.addEventListener('click', (e) => {
                const href = link.getAttribute('href');
                if (href && href.startsWith('#')) {
                    e.preventDefault();
                    e.stopPropagation();
                    history.pushState(null, '', href);
                    activateBrokerTab(href);
                }
            });
        });

        // Mobile bottom nav button click listeners
        mobileNavBtns.forEach(btn => {
            btn.addEventListener('click', (e) => {
                const hash = btn.getAttribute('data-tab');
                if (hash && hash.startsWith('#')) {
                    e.preventDefault();
                    e.stopPropagation();
                    history.pushState(null, '', hash);
                    activateBrokerTab(hash);
                }
            });
        });

        // Listen for history popstate events (browser back/forward)
        window.addEventListener('popstate', () => {
            activateBrokerTab(window.location.hash || '#overview-section');
        });

        // Header Actions
        const downloadBtn = Array.from(document.querySelectorAll('header button')).find(b => 
            b.querySelector('.material-symbols-outlined')?.textContent.trim() === 'download'
        );
        if (downloadBtn) {
            downloadBtn.addEventListener('click', async () => {
                const { data: { user } } = await supabase.auth.getUser();
                let listings = await getListings();
                if (user) {
                    listings = listings.filter(l => l.broker_id === user.id);
                }
                const inquiries = await getInquiries();
                const brokerName = localStorage.getItem('userName') || 'Broker';
                const generatedAt = new Date().toLocaleString('en-IN');

                // Build Excel-compatible CSV content for two sheets via HTML table format
                // Using Excel XML Spreadsheet format for native .xls support
                const xmlHeader = `<?xml version="1.0"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
  xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">`;

                const xmlFooter = `</Workbook>`;

                const escXml = (val) => String(val ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');

                const makeSheet = (name, headers, rows) => `
  <Worksheet ss:Name="${escXml(name)}">
    <Table>
      <Row>${headers.map(h => `<Cell><Data ss:Type="String">${escXml(h)}</Data></Cell>`).join('')}</Row>
      ${rows.map(row => `<Row>${row.map(cell => `<Cell><Data ss:Type="String">${escXml(cell)}</Data></Cell>`).join('')}</Row>`).join('')}
    </Table>
  </Worksheet>`;

                const listingHeaders = ['ID', 'Title', 'Location', 'Price (Cr)', 'Intent', 'Type', 'Status', 'BHK', 'Baths', 'SqFt', 'Views', 'Listed On'];
                const listingRows = listings.map(l => [
                    l.id,
                    l.title,
                    l.location,
                    l.price,
                    l.intent,
                    l.type,
                    l.status,
                    l.beds,
                    l.baths,
                    l.sqft,
                    l.views || 0,
                    l.created_at ? new Date(l.created_at).toLocaleDateString('en-IN') : '—'
                ]);

                const inquiryHeaders = ['ID', 'Name', 'Message', 'Type', 'Read', 'Broker Reply', 'Received At'];
                const inquiryRows = inquiries.map(i => [
                    i.id,
                    i.name,
                    i.message,
                    i.type,
                    i.read ? 'Yes' : 'No',
                    i.broker_reply || '',
                    i.created_at ? new Date(i.created_at).toLocaleDateString('en-IN') : '—'
                ]);

                const summaryHeaders = ['Field', 'Value'];
                const summaryRows = [
                    ['Broker', brokerName],
                    ['Generated At', generatedAt],
                    ['Total Listings', listings.length],
                    ['Total Inquiries', inquiries.length],
                    ['Total Views', listings.reduce((sum, l) => sum + (l.views || 0), 0)],
                ];

                const xmlContent = [
                    xmlHeader,
                    makeSheet('Summary', summaryHeaders, summaryRows),
                    makeSheet('Listings', listingHeaders, listingRows),
                    makeSheet('Inquiries', inquiryHeaders, inquiryRows),
                    xmlFooter
                ].join('\n');

                const blob = new Blob([xmlContent], { type: 'application/vnd.ms-excel' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `estatepro-broker-report-${new Date().toISOString().slice(0,10)}.xls`;
                a.click();
                URL.revokeObjectURL(url);
                showToast('Portfolio report exported as Excel.');
            });
        }

        const dateFilter = document.querySelector('header .relative button');
        if (dateFilter) {
            const ranges = ['Last 7 Days', 'Last 30 Days', 'Last 90 Days'];
            let rangeIdx = 1;
            dateFilter.addEventListener('click', () => {
                rangeIdx = (rangeIdx + 1) % ranges.length;
                const textNodes = Array.from(dateFilter.childNodes).filter(n => n.nodeType === Node.TEXT_NODE);
                const rangeTextNode = textNodes.find(n => n.textContent.trim().length > 0);
                if (rangeTextNode) rangeTextNode.textContent = ` ${ranges[rangeIdx]} `;
                showToast(`Filter changed to ${ranges[rangeIdx]}`);
            });
        }

        // View All Buttons
        const viewAllListings = document.getElementById('view-all-listings-btn');
        if (viewAllListings) {
            viewAllListings.addEventListener('click', () => {
                history.pushState(null, '', '#listings-section');
                activateBrokerTab('#listings-section');
            });
        }

        const viewAllMessages = document.getElementById('view-all-messages-btn');
        if (viewAllMessages) {
            viewAllMessages.addEventListener('click', () => {
                history.pushState(null, '', '#messages-section');
                activateBrokerTab('#messages-section');
            });
        }

        const saveSettingsBtn = document.getElementById('save-settings-btn');
        if (saveSettingsBtn) {
            saveSettingsBtn.addEventListener('click', () => {
                showToast('Settings saved successfully.');
            });
        }

        // Init managers
        initListingsManager();
        initInquiriesManager();
        initCustomFiltersManager();
        initNotificationsManager();
        initBrokerListingDeals();

        // Global Real-time Message Listener for Broker Dashboard
        supabase.auth.getSession().then(({ data: { session } }) => {
            if (session && session.user) {
                const user = session.user;
                supabase.channel(`global_broker_chat_notification_${user.id}`)
                    .on('postgres_changes', {
                        event: 'INSERT',
                        schema: 'public',
                        table: 'messages',
                        filter: `broker_id=eq.${user.id}`
                    }, async (payload) => {
                        const msg = payload.new;
                        // Alert only on incoming messages from buyers (sender is not the broker themselves)
                        if (msg.sender_id !== user.id) {
                            // 1. Check if the broker is currently actively chatting in this exact viewport
                            const isActivelyChatting = currentChatConversation &&
                                String(currentChatConversation.buyerId) === String(msg.buyer_id) &&
                                String(currentChatConversation.brokerId) === String(msg.broker_id) &&
                                !document.getElementById('tab-messages').classList.contains('hidden');

                            if (!isActivelyChatting) {
                                // Fetch buyer name and listing title dynamically to construct a beautiful premium notification
                                const related = await fetchRelatedProfileIdentities([msg.buyer_id]);
                                const buyerProf = related[0];
                                const { data: listingData } = msg.listing_id
                                    ? await supabase.from('listings').select('title').eq('id', msg.listing_id).maybeSingle()
                                    : { data: null };
                                
                                const buyerName = buyerProf?.full_name || 'Buyer';
                                const propTitle = listingData?.title || 'Direct message';

                                activeChatNames[msg.buyer_id] = buyerName;

                                // Show a rich notification toast
                                showToast(`💬 New message from ${buyerName} regarding "${propTitle}": "${msg.content}"`);

                                // Mark conversation as unread
                                const key = String(msg.buyer_id);
                                unreadConversations.add(key);

                                // Update unread sidebar badge
                                updateSidebarMessagesBadge();

                                // If currently on the Messages tab, refresh the left conversations list
                                const listEl = document.getElementById('chat-list');
                                if (listEl && !document.getElementById('tab-messages').classList.contains('hidden')) {
                                    if (typeof initBrokerChat === 'function') initBrokerChat();
                                }
                            }
                        }
                    })
                    .on('postgres_changes', {
                        event: 'UPDATE', schema: 'public', table: 'conversations', filter: `broker_id=eq.${user.id}`
                    }, async (payload) => {
                        const listEl = document.getElementById('chat-list');
                        if (listEl && !document.getElementById('tab-messages').classList.contains('hidden')) {
                            const existingRow = Array.from(listEl.querySelectorAll('[data-conversation-id]'))
                                .find(row => row.dataset.conversationId === String(payload.new.id));
                            const newLastMessageAt = payload.new.last_message_at || '';
                            // Opening a thread updates broker_last_read_at only. Avoid
                            // rebuilding the conversation list for that read receipt.
                            if (!existingRow || existingRow.dataset.lastMessageAt !== newLastMessageAt) {
                                await window.initBrokerChat?.();
                            }
                        }
                    })
                    .subscribe();
            }
        });
    }

    if (userRole === 'Employee 1' && currentPage === 'employee-1.html') {
        injectListingModal();
        initEmployee1DealReview();
    }

    // ── Buyer Property Details ──
    if (currentPage === 'property-details.html') {
        // Handled in initBuyerPageInteractions
    }

    if (buyerPages.includes(currentPage)) {
        initBuyerPageInteractions();
    }

    if (userRole === 'Admin' && currentPage === 'admin-panel.html') {
        initAdminPanelInteractions();
    }

    if (userRole === 'Employee' && currentPage === 'employee-panel.html') {
        initEmployeePanelInteractions();
    }

    // Run the page's registered SPA initializer if it exists
    if (window.spaPageInit && window.spaPageInit[currentPage]) {
        try {
            window.spaPageInit[currentPage]();
        } catch (e) {
            console.error(`Error executing SPA page initializer for ${currentPage}:`, e);
        }
    }

    window.initAppPageHasRun = true;
}
document.addEventListener('DOMContentLoaded', initAppPage);

// ══════════════════════════════════════════════════════
//  BROKER LISTINGS MANAGER (localStorage-based CRUD)
// ══════════════════════════════════════════════════════

async function getListings() {
    const { data: { user } } = await supabase.auth.getUser();
    let query = supabase.from('listings').select('*').order('created_at', { ascending: false });
    if (user && userRole === 'Broker' && currentPage === 'broker-dashboard.html') {
        query = query.eq('broker_id', user.id);
    }
    const { data, error } = await query;
    if (error) {
        console.error('Error fetching listings:', error);
        return [];
    }
    return (data || []).map(listing => ({ ...listing, status: (listing.status || '').trim(), type: normalizePropertyType(listing.type) }));
}

function isBuyerVisibleListing(listing) {
    return listing?.status === 'Active' || (listing?.status === 'Rented' && Boolean(listing?.available_from));
}

function listingAvailabilityMarkup(listing) {
    if (listing?.status !== 'Rented' || !listing.available_from) return '';
    const availableDate = new Date(`${listing.available_from}T00:00:00`);
    const label = Number.isNaN(availableDate.getTime())
        ? 'Availability date pending'
        : availableDate <= new Date(new Date().toDateString())
            ? 'Available now'
            : `Available from ${availableDate.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}`;
    return `<span class="inline-flex items-center rounded-full bg-violet-50 px-2.5 py-1 text-[11px] font-bold text-violet-800">${escHtml(label)}</span>`;
}

async function saveListings(listings) {
    // This function is no longer needed in its old form as we save individual items
}

async function initListingsManager() {
    const filterInputs = [
        document.getElementById('broker-listing-filter-search'),
        document.getElementById('broker-listing-filter-status'),
        document.getElementById('broker-listing-filter-intent'),
        document.getElementById('broker-listing-filter-recent')
    ].filter(Boolean);
    filterInputs.forEach(input => input.addEventListener(input.type === 'search' ? 'input' : 'change', applyBrokerListingFilters));
    document.getElementById('broker-listing-filter-clear')?.addEventListener('click', () => {
        filterInputs.forEach(input => { input.value = input.type === 'search' ? '' : (input.id.endsWith('recent') ? '0' : ''); });
        applyBrokerListingFilters();
    });
    await renderListings();
    injectListingModal();
}

function applyBrokerListingFilters() {
    const query = document.getElementById('broker-listing-filter-search')?.value.trim().toLocaleLowerCase() || '';
    const status = document.getElementById('broker-listing-filter-status')?.value || '';
    const intent = document.getElementById('broker-listing-filter-intent')?.value || '';
    const recentDays = Number(document.getElementById('broker-listing-filter-recent')?.value || 0);
    const cutoff = recentDays ? Date.now() - recentDays * 86400000 : 0;
    const rows = Array.from(document.querySelectorAll('#listings-tbody-full tr[data-id]'));
    rows.forEach(row => {
        const listedAt = Date.parse(row.dataset.createdAt || '');
        const matches = (!query || `${row.dataset.title || ''} ${row.dataset.location || ''}`.toLocaleLowerCase().includes(query))
            && (!status || row.dataset.status === status)
            && (!intent || row.dataset.intent === intent)
            && (!recentDays || (Number.isFinite(listedAt) && listedAt >= cutoff));
        row.hidden = !matches;
    });
    const count = [Boolean(query), Boolean(status), Boolean(intent), recentDays > 0].filter(Boolean).length;
    const badge = document.getElementById('broker-listing-filter-count');
    if (badge) { badge.textContent = String(count); badge.classList.toggle('hidden', count === 0); }
}

function updateTrendBadge(items, elementId, dateField = 'created_at', valueField = null) {
    const el = document.getElementById(elementId);
    if (!el) return;

    const now = new Date();
    const startOfThisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const startOfLastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const endOfLastMonth = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);

    let current = 0;
    let previous = 0;

    items.forEach(item => {
        const date = new Date(item[dateField]);
        const val = valueField ? (item[valueField] || 0) : 1;
        if (date >= startOfThisMonth) {
            current += val;
        } else if (date >= startOfLastMonth && date <= endOfLastMonth) {
            previous += val;
        }
    });

    let percentage = 0;
    if (previous === 0) {
        percentage = current > 0 ? 100 : 0;
    } else {
        percentage = ((current - previous) / previous) * 100;
    }

    const isPositive = percentage >= 0;
    const absVal = Math.abs(percentage).toFixed(1);
    
    if (isPositive) {
        el.className = 'flex items-center text-secondary font-body-sm text-body-sm bg-secondary-container px-2 py-0.5 rounded-full';
        el.innerHTML = `<span class="material-symbols-outlined text-[14px] mr-1">trending_up</span>${absVal}%`;
    } else {
        el.className = 'flex items-center text-error font-body-sm text-body-sm bg-error-container px-2 py-0.5 rounded-full';
        el.innerHTML = `<span class="material-symbols-outlined text-[14px] mr-1">trending_down</span>${absVal}%`;
    }
}

async function renderListings() {
    const { data: { user } } = await supabase.auth.getUser();
    let listings = await getListings();
    
    // Filter listings so the broker only sees and manages their own listings
    if (user) {
        listings = listings.filter(l => l.broker_id === user.id);
    }
    
    const listingsCountEl = document.getElementById('stat-total-listings');
    if (listingsCountEl) {
        listingsCountEl.textContent = listings.length.toLocaleString();
    }
    
    // Update KPI trend badges
    updateTrendBadge(listings, 'stat-listings-trend', 'created_at');
    
    // Render widget (max 3)
    const tbodyWidget = document.getElementById('listings-tbody-widget');
    if (tbodyWidget) {
        tbodyWidget.innerHTML = generateListingsHTML(listings.slice(0, 3), true);
    }
    
    // Render full
    const tbodyFull = document.getElementById('listings-tbody-full');
    if (tbodyFull) {
        tbodyFull.innerHTML = generateListingsHTML(listings, true);
        applyBrokerListingFilters();
    }
}

function generateListingsHTML(listings, showViews) {
    if (!listings.length) return '<tr><td colspan="6" class="p-8 text-center text-slate-400">No listings found. Click "Add Listing" to start.</td></tr>';
    
    return listings.map(l => {
        let badgeClass = 'bg-surface-container-high text-on-surface-variant';
        if (l.status === 'Active') badgeClass = 'bg-secondary-fixed text-on-secondary-fixed-variant';
        else if (l.status === 'Pending') badgeClass = 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300';
        else if (l.status === 'Rejected') badgeClass = 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300';
        else if (l.status === 'Flagged') badgeClass = 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300';
        else if (l.status === 'Sold') badgeClass = 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-300';
        else if (l.status === 'Rented') badgeClass = 'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300';

        return `
        <tr class="border-b border-surface-variant hover:bg-surface-container transition-colors group" data-id="${l.id}" data-title="${escHtml(l.title || '')}" data-location="${escHtml(l.location || '')}" data-status="${escHtml(l.status || '')}" data-intent="${escHtml(l.intent || '')}" data-created-at="${escHtml(l.created_at || '')}">
          <td data-label="Property" class="p-4">
            <div class="listing-property-summary">
              <img src="${l.img || 'https://6ac22fbfae1f22aea6d0b3de.imgix.net/A-clean,-modern-living-room-inside-a-typical-Gurgaon-Sector-builder-floor-461740.png'}" alt="Property" class="listing-property-image w-12 h-12 rounded object-cover shadow-sm border border-outline-variant">
              <div class="listing-property-copy">
                <p class="listing-property-title font-medium text-primary" title="${escHtml(l.title || '')}">${escHtml(l.title)}</p>
                <p class="listing-property-location text-on-surface-variant text-xs" title="${escHtml(l.location || '')}">${escHtml(l.location)}</p>
              </div>
            </div>
          </td>
          <td data-label="Status" class="p-4">
            <span class="${badgeClass} px-2.5 py-1 rounded-full text-xs font-bold uppercase tracking-wider">${l.status}</span>
            ${l.status === 'Rejected' && l.rejection_reason ? `<p class="mt-2 max-w-xs whitespace-normal text-left text-xs font-medium text-rose-700"><strong>Reason:</strong> ${escHtml(l.rejection_reason)}</p>` : ''}
          </td>
          <td data-label="Price" class="p-4 font-medium">${formatListingPrice(l.price, l.intent)}</td>
          ${showViews ? `<td data-label="Views" class="p-4">${(l.views || 0).toLocaleString()}</td>` : ''}
          <td data-label="Listed" class="p-4">
            <div class="text-sm font-medium text-slate-900">${listingAge(l.created_at).date}</div>
            <div class="text-[10px] text-slate-500 font-bold uppercase tracking-wide">${listingAge(l.created_at).label}</div>
          </td>
          <td data-label="Actions" class="p-4 text-right">
            <div class="flex justify-end gap-2">
              <button onclick="shareListing(${l.id})" class="p-1.5 text-on-surface-variant hover:text-primary rounded hover:bg-surface-container" title="Share">
                <span class="material-symbols-outlined text-[20px]">share</span>
              </button>
              <button onclick="openListingModal(${l.id})" class="p-1.5 text-on-surface-variant hover:text-primary rounded hover:bg-surface-container" title="Edit">
                <span class="material-symbols-outlined text-[20px]">edit</span>
              </button>
              <button onclick="deleteListing(${l.id})" class="p-1.5 text-on-surface-variant hover:text-error rounded hover:bg-error-container" title="Delete">
                <span class="material-symbols-outlined text-[20px]">delete</span>
              </button>
            </div>
          </td>
        </tr>
        `;
    }).join('');
}

async function deleteListing(id) {
    if (!confirm('Delete this listing?')) return;
    const { error } = await supabase.from('listings').delete().eq('id', id);
    if (error) {
        showToast('Error deleting listing: ' + error.message);
    } else {
        showToast('Listing deleted.');
        await renderListings();
    }
}

window.deleteListing = deleteListing;

function shareListing(id) {
    const url = window.location.origin + '/property-details.html?id=' + id;
    navigator.clipboard.writeText(url).then(() => {
        showToast('Listing link copied to clipboard!');
    }).catch(() => {
        showToast('Failed to copy link.');
    });
}

window.shareListing = shareListing;

async function openListingModal(id) {
    userRole = localStorage.getItem('role') || userRole;
    if (!document.getElementById('listing-modal')) injectListingModal();
    const modal = document.getElementById('listing-modal');
    if (!modal) throw new Error('Listing form could not be initialized. Refresh the page and try again.');
    
    // Reset any validation warnings
    const errorBanner = document.getElementById('modal-validation-error');
    if (errorBanner) {
        errorBanner.classList.add('hidden');
        errorBanner.classList.remove('flex');
        const textSpan = errorBanner.querySelector('span:last-child');
        if (textSpan) textSpan.textContent = 'Please fill in all fields with valid information before saving.';
    }
    const inputsToReset = [
        'modal-prop-title', 'modal-location', 'modal-price', 
        'modal-price-display', 'modal-intent', 'modal-type', 'modal-status', 
        'modal-beds', 'modal-baths', 'modal-sqft', 
        'modal-lat', 'modal-lng', 'modal-brokerage', 'modal-brokerage-type', 'modal-deposit', 'modal-about-listing'
    ];
    inputsToReset.forEach(inputId => {
        const el = document.getElementById(inputId);
        if (el) {
            el.classList.remove('border-red-500', 'ring-2', 'ring-red-100');
            el.classList.add('border-outline-variant');
        }
    });
    const uploadZoneEl = document.getElementById('modal-upload-zone');
    if (uploadZoneEl) {
        uploadZoneEl.classList.remove('border-red-500', 'bg-red-50/20');
        uploadZoneEl.classList.add('border-slate-200');
    }

    let listing = null;
    if (id) {
        const { data, error } = await supabase.from('listings').select('*').eq('id', id).single();
        if (error) {
            showToast('Error fetching listing: ' + error.message);
            return;
        }
        listing = data;
    }

    // Reset media state for this modal session
    uploadedMedia = [];

    // Load existing media from listing_media when editing
    if (id) {
        const { data: mediaRows } = await supabase
            .from('listing_media')
            .select('*')
            .eq('listing_id', id)
            .order('sort_order', { ascending: true });
        if (mediaRows && mediaRows.length > 0) {
            uploadedMedia = mediaRows.map(row => ({
                url: row.url,
                media_type: row.media_type,
                is_cover: row.is_cover || false,
                alt_text: row.alt_text || null,
                thumbnail_url: row.thumbnail_url || null
            }));
        } else if (listing && listing.img) {
            // Fallback: listing has img but no listing_media rows — treat img as single cover image
            uploadedMedia = [{
                url: listing.img,
                media_type: 'image',
                is_cover: true,
                alt_text: null
            }];
        }
    }

    document.getElementById('modal-title').textContent   = listing ? 'Edit Listing' : 'Add New Listing';
    document.getElementById('modal-id').value            = listing ? listing.id : '';
    document.getElementById('modal-prop-title').value    = listing ? listing.title    : '';
    document.getElementById('modal-location').value      = listing ? listing.location  : '';
    // Populate price display field for editing
    const dispField = document.getElementById('modal-price-display');
    const unitField = document.getElementById('modal-price-unit');
    const priceHidden = document.getElementById('modal-price');
    if (listing) {
        populateListingPriceFields(listing, dispField, unitField, priceHidden);
    } else {
        if (dispField) dispField.value = '';
        if (priceHidden) priceHidden.value = '';
        syncListingPriceUnitForIntent('Buy', unitField);
    }
    document.getElementById('modal-intent').value        = listing ? listing.intent    : 'Buy';
    const brokerageEl = document.getElementById('modal-brokerage');
    const brokerageTypeEl = document.getElementById('modal-brokerage-type');
    const depositEl = document.getElementById('modal-deposit');
    if (brokerageEl) brokerageEl.value = listing ? (listing.brokerage ?? '') : '';
    if (brokerageTypeEl) brokerageTypeEl.value = listing ? normalizeBrokerageType(listing.brokerage_type) : 'one_time';
    if (depositEl) depositEl.value = listing ? (listing.deposit ?? '') : '';
    document.getElementById('modal-type').value          = listing ? normalizePropertyType(listing.type) : PROPERTY_TYPE_OPTIONS[0];
    listingEditSnapshot = null;
    const statusSelect = document.getElementById('modal-status');
    if (userRole === 'Broker' || userRole === 'Employee 1') {
        const brokerStatus = listing ? listing.status : 'Pending';
        if (statusSelect) statusSelect.value = brokerStatus;
        if (listing) {
            listingEditSnapshot = buildListingEditSnapshot(listing, uploadedMedia);
        }
    } else if (statusSelect && statusSelect.tagName === 'SELECT') {
        statusSelect.innerHTML = '';
        const allowedStatuses = ['Draft', 'Pending', 'Under Review', 'Active', 'Rejected', 'Suspended', 'Sold', 'Rented'];
        const currentStatus = listing ? listing.status : 'Active';
        const finalStatuses = [...allowedStatuses];
        if (!finalStatuses.includes(currentStatus)) {
            finalStatuses.push(currentStatus);
        }
        finalStatuses.forEach(s => {
            const opt = document.createElement('option');
            opt.value = s;
            opt.textContent = s === 'Active' ? 'Approved' : s;
            statusSelect.appendChild(opt);
        });
        statusSelect.value = currentStatus;
    }
    document.getElementById('modal-beds').value          = listing ? listing.beds      : '0';
    document.getElementById('modal-baths').value         = listing ? listing.baths     : '0';
    document.getElementById('modal-sqft').value          = listing ? listing.sqft      : '0';
    document.getElementById('modal-views').value         = listing ? listing.views     : '0';
    document.getElementById('modal-lat').value           = listing ? (listing.lat || '') : '';
    document.getElementById('modal-lng').value           = listing ? (listing.lng || '') : '';
    const aboutListingEl = document.getElementById('modal-about-listing');
    if (aboutListingEl) aboutListingEl.value = listing ? (listing.about_listing || '') : '';

    // Render the media grid (populated from listing_media or empty)
    renderMediaGrid();

    renderMediaGrid();

    setListingWizardStep(1);
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    modal.style.display = 'flex';
    modal.style.visibility = 'visible';
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('role', 'dialog');
}

window.openListingModal = openListingModal;

function closeListingModal() {
    const modal = document.getElementById('listing-modal');
    if (!modal) return;
    modal.classList.add('hidden');
    modal.classList.remove('flex');
    modal.style.display = 'none';
    modal.style.visibility = 'hidden';
    modal.removeAttribute('aria-modal');
}

window.closeListingModal = closeListingModal;

function buildListingEditSnapshot(listing, media) {
    return {
        title: (listing.title ?? '').trim(),
        location: (listing.location ?? '').trim(),
        price: parseFloat(listing.price) || 0,
        intent: listing.intent ?? '',
        type: listing.type ?? '',
        brokerage: parseFloat(listing.brokerage) || 0,
        brokerage_type: normalizeBrokerageType(listing.brokerage_type),
        deposit: parseFloat(listing.deposit) || 0,
        beds: parseInt(listing.beds, 10) || 0,
        baths: parseFloat(listing.baths) || 0,
        sqft: parseInt(listing.sqft, 10) || 0,
        lat: listing.lat != null && listing.lat !== '' ? parseFloat(listing.lat) : null,
        lng: listing.lng != null && listing.lng !== '' ? parseFloat(listing.lng) : null,
        media: JSON.parse(JSON.stringify(media || []))
    };
}

function listingMediaMeaningfullyChanged(baselineMedia, currentMedia) {
    const normalize = (items) => (items || []).map((m, idx) => ({
        url: m.url,
        media_type: m.media_type,
        is_cover: !!m.is_cover,
        idx
    }));
    const baseline = normalize(baselineMedia);
    const current = normalize(currentMedia);
    if (baseline.length !== current.length) return true;
    for (let i = 0; i < baseline.length; i++) {
        if (baseline[i].url !== current[i].url ||
            baseline[i].media_type !== current[i].media_type ||
            baseline[i].is_cover !== current[i].is_cover) {
            return true;
        }
    }
    return false;
}

function hasMeaningfulListingChanges(snapshot, current) {
    if (!snapshot) return true;
    if (snapshot.title !== current.title) return true;
    if (snapshot.location !== current.location) return true;
    if (snapshot.price !== current.price) return true;
    if (snapshot.intent !== current.intent) return true;
    if (snapshot.type !== current.type) return true;
    if (snapshot.brokerage !== current.brokerage) return true;
    if (snapshot.brokerage_type !== current.brokerage_type) return true;
    if (snapshot.deposit !== current.deposit) return true;
    if (snapshot.beds !== current.beds) return true;
    if (snapshot.baths !== current.baths) return true;
    if (snapshot.sqft !== current.sqft) return true;
    if (snapshot.lat !== current.lat) return true;
    if (snapshot.lng !== current.lng) return true;
    if (listingMediaMeaningfullyChanged(snapshot.media, current.media)) return true;
    return false;
}

function deriveBrokerStatusOnMeaningfulEdit(oldStatus, hasMeaningfulChange) {
    if (!hasMeaningfulChange) return oldStatus;
    if (oldStatus === 'Suspended') return 'Suspended';
    if (oldStatus === 'Sold') return 'Sold';
    if (oldStatus === 'Rented') return 'Rented';
    if (oldStatus === 'Active' || oldStatus === 'Pending' || oldStatus === 'Rejected') return 'Pending';
    return 'Pending';
}

async function saveListingForm() {
    const id       = document.getElementById('modal-id').value;
    const titleEl    = document.getElementById('modal-prop-title');
    const locationEl = document.getElementById('modal-location');
    const priceEl    = document.getElementById('modal-price');
    const intentEl   = document.getElementById('modal-intent');
    const typeEl     = document.getElementById('modal-type');
    const statusEl   = document.getElementById('modal-status');
    const bedsEl     = document.getElementById('modal-beds');
    const bathsEl    = document.getElementById('modal-baths');
    const sqftEl     = document.getElementById('modal-sqft');
    const latEl      = document.getElementById('modal-lat');
    const lngEl      = document.getElementById('modal-lng');
    const brokerageEl = document.getElementById('modal-brokerage');
    const brokerageTypeEl = document.getElementById('modal-brokerage-type');
    const depositEl = document.getElementById('modal-deposit');
    const aboutListingEl = document.getElementById('modal-about-listing');
    const brokerage = Number(brokerageEl?.value) || 0;
    const brokerage_type = normalizeBrokerageType(brokerageTypeEl?.value);
    const deposit = Number(depositEl?.value) || 0;
    const aboutListing = aboutListingEl?.value.trim() || '';
    const title    = titleEl.value.trim();
    const location = locationEl.value.trim();
    const price    = parseFloat(priceEl.value) || 0;
    const intent   = intentEl.value;
    const type     = typeEl.value;
    let status     = statusEl.value;
    const beds     = parseInt(bedsEl.value) || 0;
    const baths    = parseFloat(bathsEl.value) || 0;
    const sqft     = parseInt(sqftEl.value) || 0;
    const views    = parseInt(document.getElementById('modal-views').value) || 0;
    const lat      = parseFloat(latEl.value) || null;
    const lng      = parseFloat(lngEl.value) || null;
    // Compute cover image from uploadedMedia (first image marked as cover, or placeholder if no images)
    const coverItem = uploadedMedia.find(m => m.is_cover && m.media_type === 'image');
    const firstImage = uploadedMedia.find(m => m.media_type === 'image');
    const img = coverItem ? coverItem.url : (firstImage ? firstImage.url : MEDIA_PLACEHOLDER);

    // Reset styles
    [titleEl, locationEl, priceEl, intentEl, typeEl, statusEl, bedsEl, bathsEl, sqftEl, latEl, lngEl, brokerageEl, brokerageTypeEl, depositEl, aboutListingEl].forEach(el => {
        if (el) {
            el.classList.remove('border-red-500', 'ring-2', 'ring-red-100');
            el.classList.add('border-outline-variant');
        }
    });

    let hasErrors = false;
    function markInvalid(el) {
        if (el) {
            el.classList.remove('border-outline-variant');
            el.classList.add('border-red-500', 'ring-2', 'ring-red-100');
            hasErrors = true;
        }
    }

    if (title === '') markInvalid(titleEl);
    if (location === '') markInvalid(locationEl);
    // Media is optional — no image required validation
    if (priceEl.value.trim() === '' || price <= 0) markInvalid(priceEl);
    if (intent === '') markInvalid(intentEl);
    if (type === '') markInvalid(typeEl);
    if (status === '') markInvalid(statusEl);
    if (bedsEl.value.trim() === '' || beds < 0) markInvalid(bedsEl);
    if (bathsEl.value.trim() === '' || baths < 0) markInvalid(bathsEl);
    if (sqftEl.value.trim() === '' || sqft <= 0) markInvalid(sqftEl);
    if (brokerageEl && (brokerageEl.value.trim() === '' || brokerage < 0)) markInvalid(brokerageEl);
    if (depositEl && (depositEl.value.trim() === '' || deposit < 0)) markInvalid(depositEl);
    if (!aboutListing || aboutListing.length > 2000) markInvalid(aboutListingEl);
    if (latEl.value.trim() === '' || isNaN(lat) || lat < -90 || lat > 90) markInvalid(latEl);
    if (lngEl.value.trim() === '' || isNaN(lng) || lng < -180 || lng > 180) markInvalid(lngEl);

    let profanityFound = false;
    if (window.hasProfanity && (window.hasProfanity(title) || window.hasProfanity(location))) {
        profanityFound = true;
        if (window.hasProfanity(title)) markInvalid(titleEl);
        if (window.hasProfanity(location)) markInvalid(locationEl);
    }

    const errorBanner = document.getElementById('modal-validation-error');
    if (profanityFound) {
        if (errorBanner) {
            const textSpan = errorBanner.querySelector('span:last-child');
            if (textSpan) textSpan.textContent = 'WARNING: Swearing is strictly prohibited! Please remove all offensive language to proceed.';
            errorBanner.classList.remove('hidden');
            errorBanner.classList.add('flex');
            errorBanner.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
        showToast('WARNING: Swearing is strictly prohibited! Please remove all offensive language to proceed.', 'profanity');
        return;
    }

    if (hasErrors) {
        if (errorBanner) {
            const textSpan = errorBanner.querySelector('span:last-child');
            if (textSpan) textSpan.textContent = 'Please fill in all fields with valid information before saving.';
            errorBanner.classList.remove('hidden');
            errorBanner.classList.add('flex');
            errorBanner.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
        showToast('Please correct the highlighted fields before saving.');
        return;
    } else {
        if (errorBanner) {
            errorBanner.classList.add('hidden');
            errorBanner.classList.remove('flex');
        }
    }

    const { data: { user } } = await supabase.auth.getUser();

    let oldStatus = null;

    if (userRole === 'Broker' || userRole === 'Employee 1') {
        if (!id) {
            status = 'Pending';
        } else {
            const { data: originalListing, error: originalError } = await supabase
                .from('listings')
                .select('*')
                .eq('id', id)
                .single();

            if (originalError || !originalListing) {
                showToast('Error fetching listing: ' + (originalError?.message || 'Could not retrieve the existing listing.'));
                return;
            }

            oldStatus = originalListing.status;
            if (oldStatus == null || oldStatus === '') {
                showToast('Error fetching listing: Could not retrieve the existing listing.');
                return;
            }

            const currentFields = {
                title,
                location,
                price,
                intent,
                type,
                brokerage,
                brokerage_type,
                deposit,
                beds,
                baths,
                sqft,
                lat,
                lng,
                media: uploadedMedia
            };
            const meaningfulChange = hasMeaningfulListingChanges(listingEditSnapshot, currentFields);
            status = deriveBrokerStatusOnMeaningfulEdit(oldStatus, meaningfulChange);
        }
    } else if (id) {
        const { data: oldListing } = await supabase.from('listings').select('status').eq('id', id).single();
        if (oldListing) oldStatus = oldListing.status;
    }

    const isEmployeeListing = userRole === 'Employee 1';
    if (isEmployeeListing && !id) status = 'Under Review';
    const listingData = { 
        title, location, price, intent, type, status, beds, baths, sqft, views, lat, lng, img,
        about_listing: aboutListing,
        brokerage, brokerage_type, deposit,
        broker_id: isEmployeeListing ? null : (user ? user.id : null),
        ...(isEmployeeListing ? { created_by: user?.id } : {})
    };

    let result;
    if (id) {
        result = await supabase.from('listings').update(listingData).eq('id', id);
    } else {
        // Return the row created by this request. Looking up the newest listing
        // afterward can attach media/history to another user's concurrent insert.
        result = await supabase.from('listings').insert([listingData]).select('id,status').single();
    }

    if (result.error) {
        showToast('Error saving listing: ' + result.error.message);
    } else {
        // Resolve listing ID (for inserts we need to fetch the newly created row)
        let resolvedId = id || null;
        if (!id) {
            if (result.data) {
                resolvedId = result.data.id;
                status = result.data.status || status;
                await logListingStatusChange(resolvedId, null, status, 'Listing created.');
            }
        } else if (oldStatus !== status) {
            await logListingStatusChange(id, oldStatus, status, 'Status updated by owner.');
        }

        // Save listing media rows to listing_media table
        if (resolvedId) {
            await saveListingMedia(resolvedId, user ? user.id : null);
        }

        if (isEmployeeListing && window.refreshEmployee1Listings) {
            await window.refreshEmployee1Listings();
        } else {
            await renderListings();
        }
        closeListingModal();

        // Only show share popup for NEW listings (no id means it was an insert)
        if (!id) {
            const newId = resolvedId;
            const shareUrl = newId
                ? `${window.location.origin}/property-details.html?id=${newId}`
                : null;

            // Inject popup
            const overlay = document.createElement('div');
            overlay.id = 'listing-success-overlay';
            overlay.className = 'fixed inset-0 z-[300] flex items-center justify-center bg-black/50 backdrop-blur-sm';
            overlay.innerHTML = `
                <div class="bg-white rounded-2xl shadow-2xl w-full max-w-md mx-4 p-8 space-y-6 text-center">
                    <div class="w-14 h-14 rounded-full bg-emerald-100 flex items-center justify-center mx-auto">
                        <span class="material-symbols-outlined text-emerald-600 text-[28px]">check_circle</span>
                    </div>
                    <div>
                        <h3 class="text-xl font-black text-slate-900 tracking-tight">Listing Created!</h3>
                        <p class="text-sm text-slate-500 font-medium mt-1">Your listing <span class="font-black text-slate-900">#${newId || '—'}</span> has been submitted for review.</p>
                    </div>
                    ${shareUrl ? `
                    <div class="space-y-2 text-left">
                        <label class="text-[10px] font-black uppercase tracking-widest text-slate-400">Shareable Link</label>
                        <div class="flex gap-2">
                            <input 
                                type="text" 
                                value="${shareUrl}" 
                                readonly 
                                id="listing-share-input"
                                class="flex-1 px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-600 outline-none truncate"
                            />
                            <button id="listing-copy-btn" class="px-4 py-3 bg-slate-900 text-white rounded-xl text-xs font-black hover:bg-slate-800 transition-colors active:scale-95 flex items-center gap-1.5">
                                <span class="material-symbols-outlined text-[16px]">content_copy</span>
                                Copy
                            </button>
                        </div>
                    </div>
                    <div class="mt-4 pt-4 border-t border-slate-100 flex items-center justify-center gap-4">
                        <a href="https://api.whatsapp.com/send?text=${encodeURIComponent('Check out this property: ' + shareUrl)}" target="_blank" class="w-10 h-10 rounded-full bg-[#25D366]/10 text-[#25D366] flex items-center justify-center hover:bg-[#25D366]/20 transition-colors" title="Share on WhatsApp">
                            <svg class="w-5 h-5" fill="currentColor" viewBox="0 0 24 24"><path d="M12.031 0C5.385 0 0 5.385 0 12.031c0 2.127.555 4.195 1.613 6.015L.175 23.364l5.474-1.436c1.758.966 3.743 1.478 5.795 1.478 6.643 0 12.031-5.385 12.031-12.031S18.675 0 12.031 0zm3.844 17.202c-.174.492-.988.948-1.393 1.011-.34.053-.8.113-2.392-.511-1.926-.754-3.16-2.73-3.21-2.798-.052-.066-.766-1.02-.766-1.944 0-.923.483-1.378.653-1.564.168-.184.364-.23.485-.23.123 0 .245.006.353.012.115.005.27-.044.422.324.16.388.544 1.328.594 1.428.05.101.084.218.017.35-.067.133-.102.215-.203.334-.1.118-.21.258-.3.354-.102.108-.207.228-.09.431.115.203.513.85 1.101 1.377.758.681 1.402.893 1.603.993.203.102.321.084.441-.053.118-.135.513-.598.651-.803.138-.204.275-.17.46-.102.185.068 1.171.552 1.371.652.203.1.338.153.388.236.05.084.05.485-.124.977z"/></svg>
                        </a>
                        <a href="https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl)}" target="_blank" class="w-10 h-10 rounded-full bg-[#1877F2]/10 text-[#1877F2] flex items-center justify-center hover:bg-[#1877F2]/20 transition-colors" title="Share on Facebook">
                            <svg class="w-5 h-5" fill="currentColor" viewBox="0 0 24 24"><path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.469h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.469h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/></svg>
                        </a>
                        <a href="https://twitter.com/intent/tweet?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent('Check out this amazing property listing!')}" target="_blank" class="w-10 h-10 rounded-full bg-[#1DA1F2]/10 text-[#1DA1F2] flex items-center justify-center hover:bg-[#1DA1F2]/20 transition-colors" title="Share on X (Twitter)">
                            <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 22.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.005 4.15H5.059z"/></svg>
                        </a>
                        <a href="mailto:?subject=Check out this property listing&body=${encodeURIComponent('Here is a great property listing I thought you might like: ' + shareUrl)}" class="w-10 h-10 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center hover:bg-slate-200 transition-colors" title="Share via Email">
                            <span class="material-symbols-outlined text-[20px]">mail</span>
                        </a>
                    </div>
                    ` : ''}
                    <button id="listing-success-close" class="w-full bg-slate-900 text-white py-3.5 rounded-xl font-black text-xs uppercase tracking-widest hover:bg-slate-800 transition-colors active:scale-[0.98]">
                        Done
                    </button>
                </div>
            `;
            document.body.appendChild(overlay);

            // Copy button
            const copyBtn = overlay.querySelector('#listing-copy-btn');
            if (copyBtn) {
                copyBtn.addEventListener('click', () => {
                    navigator.clipboard.writeText(shareUrl).then(() => {
                        copyBtn.innerHTML = '<span class="material-symbols-outlined text-[16px]">check</span> Copied!';
                        copyBtn.classList.replace('bg-slate-900', 'bg-emerald-600');
                        setTimeout(() => {
                            copyBtn.innerHTML = '<span class="material-symbols-outlined text-[16px]">content_copy</span> Copy';
                            copyBtn.classList.replace('bg-emerald-600', 'bg-slate-900');
                        }, 2000);
                    });
                });
            }

            // Close button and backdrop
            const closePopup = () => overlay.remove();
            const closeBtn = overlay.querySelector('#listing-success-close');
            if (closeBtn) closeBtn.addEventListener('click', closePopup);
            overlay.addEventListener('click', (e) => { if (e.target === overlay) closePopup(); });
        } else {
            showToast('Listing updated successfully.');
        }
    }
}

window.saveListingForm = saveListingForm;

// ══════════════════════════════════════════════════════
//  LISTING MEDIA HELPERS
// ══════════════════════════════════════════════════════

const MEDIA_PLACEHOLDER = 'https://images.unsplash.com/photo-1600596542815-ffad4c1539a9?auto=format&fit=crop&w=800&q=80';

function renderMediaGrid() {
    const grid = document.getElementById('modal-media-grid');
    if (!grid) return;
    if (uploadedMedia.length === 0) {
        grid.innerHTML = '';
        grid.classList.add('hidden');
        const zone = document.getElementById('modal-upload-zone');
        if (zone) zone.classList.remove('hidden');
        return;
    }
    const zone = document.getElementById('modal-upload-zone');
    if (zone) zone.classList.remove('hidden');
    grid.classList.remove('hidden');
    grid.innerHTML = uploadedMedia.map((item, idx) => {
        const isImage = item.media_type === 'image';
        const isCover = item.is_cover;
        const thumbHtml = isImage
            ? `<img src="${escHtml(item.url)}" class="w-full h-full object-cover" alt="Media ${idx+1}">`
            : `<div class="w-full h-full flex flex-col items-center justify-center bg-slate-900 text-white gap-1">
                <span class="material-symbols-outlined text-[28px] text-slate-300">play_circle</span>
                <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Video</span>
               </div>`;
        const coverBadge = isCover
            ? `<span class="absolute top-1.5 left-1.5 bg-primary text-on-primary text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded-full">Cover</span>`
            : '';
        const setCoverBtn = isImage && !isCover
            ? `<button type="button" onclick="setCoverItem(${idx})" title="Set as Cover" class="p-1 bg-white/90 hover:bg-white rounded text-slate-700 transition-colors"><span class="material-symbols-outlined text-[14px]">star</span></button>`
            : '';
        return `
        <div class="relative rounded-lg overflow-hidden border-2 ${isCover ? 'border-primary' : 'border-outline-variant'} bg-slate-100 aspect-[4/3]">
            ${thumbHtml}
            ${coverBadge}
            <div class="absolute inset-0 bg-black/0 hover:bg-black/40 transition-all flex items-end justify-center pb-2 gap-1 opacity-0 hover:opacity-100">
                <button type="button" onclick="moveMediaItem(${idx},-1)" title="Move Left" class="p-1 bg-white/90 hover:bg-white rounded text-slate-700 transition-colors ${idx === 0 ? 'opacity-30 pointer-events-none' : ''}"><span class="material-symbols-outlined text-[14px]">arrow_back</span></button>
                ${setCoverBtn}
                <button type="button" onclick="removeMediaItem(${idx})" title="Remove" class="p-1 bg-red-600 hover:bg-red-700 rounded text-white transition-colors"><span class="material-symbols-outlined text-[14px]">delete</span></button>
                <button type="button" onclick="moveMediaItem(${idx},1)" title="Move Right" class="p-1 bg-white/90 hover:bg-white rounded text-slate-700 transition-colors ${idx === uploadedMedia.length-1 ? 'opacity-30 pointer-events-none' : ''}"><span class="material-symbols-outlined text-[14px]">arrow_forward</span></button>
            </div>
            <span class="absolute bottom-1 right-1 text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded-full ${isImage ? 'bg-slate-900/70 text-white' : 'bg-blue-600/90 text-white'}">${isImage ? 'IMG' : 'VID'}</span>
        </div>`;
    }).join('');
}

window.removeMediaItem = function(idx) {
    const wasCover = uploadedMedia[idx]?.is_cover;
    uploadedMedia.splice(idx, 1);
    if (wasCover && uploadedMedia.length > 0) {
        const firstImg = uploadedMedia.find(m => m.media_type === 'image');
        if (firstImg) firstImg.is_cover = true;
    }
    renderMediaGrid();
};

window.setCoverItem = function(idx) {
    uploadedMedia.forEach((m, i) => { m.is_cover = (i === idx); });
    renderMediaGrid();
};

window.moveMediaItem = function(idx, dir) {
    const newIdx = idx + dir;
    if (newIdx < 0 || newIdx >= uploadedMedia.length) return;
    [uploadedMedia[idx], uploadedMedia[newIdx]] = [uploadedMedia[newIdx], uploadedMedia[idx]];
    renderMediaGrid();
};

async function handleMultipleUploads(files, listingIdHint) {
    const progressEl = document.getElementById('modal-upload-progress');
    const uploadZone = document.getElementById('modal-upload-zone');
    if (progressEl) progressEl.classList.remove('hidden');
    if (uploadZone) uploadZone.classList.add('opacity-50', 'pointer-events-none');

    const folderName = listingIdHint ? `listing-media/${listingIdHint}` : `listing-media/temp-${Date.now()}`;

    for (const file of files) {
        const isImage = file.type.startsWith('image/');
        const isVideo = file.type.startsWith('video/');
        if (!isImage && !isVideo) {
            showToast(`Skipped unsupported file: ${file.name}`);
            continue;
        }
        try {
            const ext = file.name.split('.').pop().toLowerCase();
            const safeBase = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
            const filePath = `${folderName}/${Date.now()}-${safeBase}`;
            const { error: upErr } = await supabase.storage
                .from('properties')
                .upload(filePath, file, { cacheControl: '3600', upsert: true });
            if (upErr) throw upErr;
            const { data: { publicUrl } } = supabase.storage.from('properties').getPublicUrl(filePath);
            const hasNoCoverImage = !uploadedMedia.some(m => m.is_cover && m.media_type === 'image');
            uploadedMedia.push({
                url: publicUrl,
                media_type: isImage ? 'image' : 'video',
                is_cover: isImage && hasNoCoverImage,
                alt_text: file.name
            });
        } catch (err) {
            showToast(`Failed to upload ${file.name}: ${err.message}`, true);
        }
    }

    if (progressEl) progressEl.classList.add('hidden');
    if (uploadZone) uploadZone.classList.remove('opacity-50', 'pointer-events-none');
    renderMediaGrid();
}

async function saveListingMedia(listingId, brokerId) {
    // Delete existing rows for this listing
    await supabase.from('listing_media').delete().eq('listing_id', listingId);

    if (uploadedMedia.length === 0) return;

    const rows = uploadedMedia.map((item, idx) => ({
        listing_id: listingId,
        broker_id: brokerId,
        media_type: item.media_type,
        url: item.url,
        thumbnail_url: item.thumbnail_url || null,
        sort_order: idx,
        is_cover: item.is_cover || false,
        alt_text: item.alt_text || null
    }));

    const { error } = await supabase.from('listing_media').insert(rows);
    if (error) console.error('Error saving listing_media:', error.message);
}

function renderInteractiveGallery(container, mediaItems, fallbackImg) {
    if (!container) return;
    const PLACEHOLDER = MEDIA_PLACEHOLDER;

    // Build display items with fallback
    let items = mediaItems && mediaItems.length > 0 ? mediaItems : [];
    if (items.length === 0 && fallbackImg) {
        items = [{ url: fallbackImg, media_type: 'image', is_cover: true }];
    }
    if (items.length === 0) {
        items = [{ url: PLACEHOLDER, media_type: 'image', is_cover: true }];
    }

    let activeIdx = 0;

    function buildHtml() {
        const item = items[activeIdx];
        const isVideo = item.media_type === 'video';
        const mainMediaHtml = isVideo
            ? `<video src="${escHtml(item.url)}" controls playsinline class="w-full h-full object-contain bg-black"></video>`
            : `<img src="${escHtml(item.url)}" alt="Property media ${activeIdx + 1}" class="w-full h-full object-cover transition-all duration-500">`;

        const thumbsHtml = items.length > 1 ? `
        <div class="flex gap-2 overflow-x-auto py-2 px-1 mt-3 scrollbar-hide">
            ${items.map((m, i) => {
                const thumbIsVideo = m.media_type === 'video';
                const thumbContent = thumbIsVideo
                    ? `<div class="w-full h-full flex items-center justify-center bg-slate-900"><span class="material-symbols-outlined text-white text-[20px]">play_circle</span></div>`
                    : `<img src="${escHtml(m.url)}" class="w-full h-full object-cover" alt="Thumb ${i+1}">`;
                return `<button type="button" data-idx="${i}" class="gallery-thumb shrink-0 w-16 h-16 rounded-lg overflow-hidden border-2 transition-all ${i === activeIdx ? 'border-slate-900 scale-105' : 'border-transparent opacity-60 hover:opacity-100'}">${thumbContent}</button>`;
            }).join('')}
        </div>` : '';

        const counter = items.length > 1 ? `<span class="absolute bottom-3 left-1/2 -translate-x-1/2 bg-black/60 text-white text-xs font-bold px-3 py-1 rounded-full">${activeIdx + 1} / ${items.length}</span>` : '';
        const prevBtn = items.length > 1 && activeIdx > 0 ? `<button type="button" id="gallery-prev" class="absolute left-3 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center bg-white/80 hover:bg-white rounded-full shadow-lg transition-all"><span class="material-symbols-outlined text-slate-800 text-[20px]">arrow_back</span></button>` : '';
        const nextBtn = items.length > 1 && activeIdx < items.length - 1 ? `<button type="button" id="gallery-next" class="absolute right-3 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center bg-white/80 hover:bg-white rounded-full shadow-lg transition-all"><span class="material-symbols-outlined text-slate-800 text-[20px]">arrow_forward</span></button>` : '';

        container.innerHTML = `
        <div class="w-full">
            <div class="h-[320px] sm:h-[440px] lg:h-[600px] w-full overflow-hidden relative rounded-3xl bg-slate-100 shadow-sm">
                ${mainMediaHtml}
                ${prevBtn}
                ${nextBtn}
                ${counter}
            </div>
            ${thumbsHtml}
        </div>`;

        // Wire up events
        const prevEl = container.querySelector('#gallery-prev');
        const nextEl = container.querySelector('#gallery-next');
        if (prevEl) prevEl.onclick = () => { activeIdx--; buildHtml(); };
        if (nextEl) nextEl.onclick = () => { activeIdx++; buildHtml(); };
        container.querySelectorAll('.gallery-thumb').forEach(btn => {
            btn.onclick = () => { activeIdx = parseInt(btn.dataset.idx); buildHtml(); };
        });
    }

    buildHtml();
}

function validateListingWizardStep(step) {
    const errorBanner = document.getElementById('modal-validation-error');
    const fieldsByStep = {
        1: ['modal-prop-title', 'modal-location'],
        2: ['modal-price-display', 'modal-intent', 'modal-brokerage', 'modal-deposit'],
        3: ['modal-type', 'modal-sqft', 'modal-beds', 'modal-baths', 'modal-status', 'modal-about-listing']
    };
    const fields = (fieldsByStep[step] || []).map(id => document.getElementById(id)).filter(Boolean);

    fields.forEach(field => {
        field.classList.remove('border-red-500', 'ring-2', 'ring-red-100');
        field.classList.add('border-outline-variant');
    });

    let hasErrors = false;
    const markInvalid = field => {
        if (!field) return;
        field.classList.remove('border-outline-variant');
        field.classList.add('border-red-500', 'ring-2', 'ring-red-100');
        hasErrors = true;
    };

    if (step === 1) {
        const title = document.getElementById('modal-prop-title');
        const location = document.getElementById('modal-location');
        const lat = parseFloat(document.getElementById('modal-lat').value);
        const lng = parseFloat(document.getElementById('modal-lng').value);
        if (!title.value.trim()) markInvalid(title);
        if (!location.value.trim()) markInvalid(location);
        if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
            hasErrors = true;
        }
        const profanityFound = window.hasProfanity && (
            window.hasProfanity(title.value.trim()) || window.hasProfanity(location.value.trim())
        );
        if (profanityFound) {
            if (window.hasProfanity(title.value.trim())) markInvalid(title);
            if (window.hasProfanity(location.value.trim())) markInvalid(location);
            if (errorBanner) errorBanner.querySelector('span:last-child').textContent =
                'WARNING: Swearing is strictly prohibited! Please remove all offensive language to proceed.';
        }
    } else if (step === 2) {
        const price = document.getElementById('modal-price-display');
        const brokerage = document.getElementById('modal-brokerage');
        const deposit = document.getElementById('modal-deposit');
        const normalizedPrice = parseFloat(document.getElementById('modal-price').value);
        const brokerageValue = Number(brokerage.value);
        const depositValue = Number(deposit.value);
        if (!price.value.trim() || !Number.isFinite(normalizedPrice) || normalizedPrice <= 0) markInvalid(price);
        if (!brokerage.value.trim() || !Number.isFinite(brokerageValue) || brokerageValue < 0) markInvalid(brokerage);
        if (!deposit.value.trim() || !Number.isFinite(depositValue) || depositValue < 0) markInvalid(deposit);
        if (!document.getElementById('modal-intent').value) markInvalid(document.getElementById('modal-intent'));
    } else if (step === 3) {
        const sqft = document.getElementById('modal-sqft');
        const beds = document.getElementById('modal-beds');
        const baths = document.getElementById('modal-baths');
        const sqftValue = parseInt(sqft.value, 10);
        const bedsValue = parseInt(beds.value, 10);
        const bathsValue = parseFloat(baths.value);
        if (!document.getElementById('modal-type').value) markInvalid(document.getElementById('modal-type'));
        if (!sqft.value.trim() || !Number.isFinite(sqftValue) || sqftValue <= 0) markInvalid(sqft);
        if (!beds.value.trim() || !Number.isFinite(bedsValue) || bedsValue < 0) markInvalid(beds);
        if (!baths.value.trim() || !Number.isFinite(bathsValue) || bathsValue < 0) markInvalid(baths);
        if (!document.getElementById('modal-status').value) markInvalid(document.getElementById('modal-status'));
        const aboutListing = document.getElementById('modal-about-listing');
        if (!aboutListing.value.trim() || aboutListing.value.trim().length > 2000) markInvalid(aboutListing);
    }

    if (hasErrors) {
        if (errorBanner) {
            if (!(step === 1 && window.hasProfanity && (
                window.hasProfanity(document.getElementById('modal-prop-title').value.trim()) ||
                window.hasProfanity(document.getElementById('modal-location').value.trim())
            ))) {
                errorBanner.querySelector('span:last-child').textContent = step === 1
                    ? 'Enter a property title and location, then select a suggested location or use the map to set its coordinates.'
                    : 'Please fill in all fields on this step with valid information.';
            }
            errorBanner.classList.remove('hidden');
            errorBanner.classList.add('flex');
            errorBanner.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
        showToast('Please correct the highlighted fields before continuing.');
        return false;
    }

    if (errorBanner) {
        errorBanner.classList.add('hidden');
        errorBanner.classList.remove('flex');
    }
    return true;
}

function setListingWizardStep(step) {
    const modal = document.getElementById('listing-modal');
    if (!modal) return;
    const boundedStep = Math.max(1, Math.min(3, step));
    modal.dataset.currentStep = String(boundedStep);

    modal.querySelectorAll('.listing-form-step').forEach(panel => {
        panel.classList.toggle('hidden', Number(panel.dataset.step) !== boundedStep);
    });
    modal.querySelectorAll('.listing-step-indicator').forEach(indicator => {
        const indicatorStep = Number(indicator.dataset.step);
        indicator.classList.toggle('bg-primary', indicatorStep <= boundedStep);
        indicator.classList.toggle('bg-outline-variant', indicatorStep > boundedStep);
    });

    const stepLabel = document.getElementById('listing-step-label');
    const progressLabel = document.getElementById('listing-progress-label');
    const progressBar = document.getElementById('listing-progress-bar');
    const backButton = document.getElementById('listing-step-back');
    const nextButton = document.getElementById('listing-step-next');
    const saveButton = document.getElementById('listing-step-save');
    if (stepLabel) stepLabel.textContent = `Step ${boundedStep} of 3`;
    if (progressLabel) progressLabel.textContent = `${Math.round((boundedStep / 3) * 100)}%`;
    if (progressBar) progressBar.style.width = `${(boundedStep / 3) * 100}%`;
    if (backButton) backButton.classList.toggle('hidden', boundedStep === 1);
    if (nextButton) nextButton.classList.toggle('hidden', boundedStep === 3);
    if (saveButton) saveButton.classList.toggle('hidden', boundedStep !== 3);
}

function nextListingWizardStep() {
    const modal = document.getElementById('listing-modal');
    const currentStep = Number(modal?.dataset.currentStep || 1);
    if (validateListingWizardStep(currentStep)) setListingWizardStep(currentStep + 1);
}

function previousListingWizardStep() {
    const modal = document.getElementById('listing-modal');
    setListingWizardStep(Number(modal?.dataset.currentStep || 1) - 1);
}

function injectListingModal() {
    if (document.getElementById('listing-modal')) return;

    const modal = document.createElement('div');
    modal.id = 'listing-modal';
    modal.className = 'hidden fixed inset-0 z-[100] items-center justify-center bg-black/50 backdrop-blur-sm';
    modal.innerHTML = `
      <div class="bg-surface-container-lowest rounded-xl shadow-2xl w-full max-w-4xl mx-4 overflow-hidden border border-outline-variant">
        <div class="flex items-center justify-between px-6 py-4 border-b border-outline-variant bg-surface-container-low">
          <h3 id="modal-title" class="font-h3 text-h3 text-primary">Add New Listing</h3>
          <button onclick="closeListingModal()" class="text-slate-400 hover:text-slate-700 transition-colors">
            <span class="material-symbols-outlined text-[24px]">close</span>
          </button>
        </div>
        <div class="px-6 pt-4">
          <div class="flex items-center justify-between mb-2">
            <p id="listing-step-label" class="text-xs font-semibold text-on-surface-variant">Step 1 of 3</p>
            <p id="listing-progress-label" class="text-xs font-bold text-primary">33%</p>
          </div>
          <div class="h-1.5 rounded-full bg-surface-container overflow-hidden">
            <div id="listing-progress-bar" class="h-full rounded-full bg-primary transition-all duration-300" style="width: 33.333%"></div>
          </div>
          <div class="flex gap-1.5 mt-2">
            <div class="listing-step-indicator h-1 flex-1 rounded-full bg-primary" data-step="1"></div>
            <div class="listing-step-indicator h-1 flex-1 rounded-full bg-outline-variant" data-step="2"></div>
            <div class="listing-step-indicator h-1 flex-1 rounded-full bg-outline-variant" data-step="3"></div>
          </div>
        </div>
        <div class="p-6 overflow-y-auto max-h-[62vh]">
          <div id="modal-validation-error" class="hidden mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-red-700 text-xs font-medium flex items-center gap-2">
            <span class="material-symbols-outlined text-[18px]">warning</span>
            <span>Please fill in all fields with valid information before saving.</span>
          </div>
          <input type="hidden" id="modal-id"/>
          <input type="hidden" id="modal-views"/>
          <div class="listing-form-step" data-step="1">
          <div class="mb-4">
            <h4 class="text-base font-semibold text-primary">Property basics</h4>
            <p class="text-xs text-on-surface-variant mt-1">Add a clear title, location, and optional photos or videos.</p>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div class="md:col-span-2">
              <label class="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">Property Title *</label>
              <input id="modal-prop-title" type="text" placeholder="e.g. Fully Furnished 3BHK, Near Metro" class="w-full bg-surface-container-low border border-outline-variant rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-fixed focus:border-transparent"/>
            </div>
            <div class="md:col-span-2 relative">
              <label class="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">Location *</label>
              <div class="relative">
                <input id="modal-location" type="text" autocomplete="off" placeholder="e.g. Bandra West, Mumbai" class="w-full bg-surface-container-low border border-outline-variant rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-fixed focus:border-transparent"/>
                <div id="modal-location-results" class="absolute left-0 right-0 mt-1 bg-surface-container-lowest rounded-lg shadow-xl border border-outline-variant hidden flex-col max-h-60 overflow-y-auto z-50"></div>
              </div>
              <div class="flex gap-3 mt-3">
                <button type="button" id="listing-use-location-btn" class="flex-1 py-2 rounded-lg border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 transition-colors flex items-center justify-center gap-1.5">
                  <span class="material-symbols-outlined text-[16px]">my_location</span>
                  Use Current Location
                </button>
                <button type="button" id="listing-toggle-map-btn" class="flex-1 py-2 rounded-lg border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 transition-colors flex items-center justify-center gap-1.5">
                  <span class="material-symbols-outlined text-[16px]">map</span>
                  Choose on Map
                </button>
              </div>
              <div id="listing-modal-map" class="hidden"></div>
            </div>
            <div class="md:col-span-2">
              <label class="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">Property Media <span class="text-slate-400 font-normal normal-case">(Images &amp; Videos — optional)</span></label>
              <div id="modal-media-grid" class="hidden grid grid-cols-3 gap-2 mb-2"></div>
              <div id="modal-upload-zone" class="border-2 border-dashed border-slate-200 rounded-xl p-5 text-center cursor-pointer hover:border-primary hover:bg-slate-50/50 transition-all flex flex-col items-center justify-center gap-2 bg-surface-container-low">
                <span class="material-symbols-outlined text-[28px] text-slate-400">perm_media</span>
                <p class="text-sm font-medium text-slate-600">Drag &amp; drop images or videos, or <span class="text-primary font-bold">browse</span></p>
                <p class="text-xs text-slate-400">Supports PNG, JPG, JPEG, MP4, MOV, WEBM — multiple files allowed</p>
              </div>
              <input type="file" id="modal-file-input" class="hidden" accept="image/*,video/*" multiple />
              <div id="modal-upload-progress" class="hidden w-full bg-slate-100 rounded-full h-1.5 mt-2 overflow-hidden">
                <div class="bg-primary h-1.5 rounded-full animate-pulse" style="width: 100%"></div>
              </div>
              <input type="hidden" id="modal-img" />
            </div>
          </div>
          </div>
          <div class="listing-form-step hidden" data-step="2">
          <div class="mb-4">
            <h4 class="text-base font-semibold text-primary">Pricing and intent</h4>
            <p class="text-xs text-on-surface-variant mt-1">Set the price and financial terms for this property.</p>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>

              <label class="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">Price *</label>
              <div class="flex gap-2 min-w-0">
                <input id="modal-price-display" type="number" step="0.01" placeholder="e.g. 45" 
                  class="flex-1 min-w-0 bg-surface-container-low border border-outline-variant rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-fixed focus:border-transparent"/>
                <select id="modal-price-unit" 
                  class="shrink-0 min-w-[5.5rem] bg-surface-container-low border border-outline-variant rounded-lg px-2 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-fixed">
                  <option value="k">/mo (₹)</option>
                  <option value="lac">Lac (₹)</option>
                  <option value="cr">Cr (₹)</option>
                </select>
              </div>
              <input type="hidden" id="modal-price" />
              <p id="modal-price-preview" class="text-[10px] text-slate-400 font-medium mt-1"></p>
            </div>
            <div class="min-w-0">
              <label class="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">Intent *</label>
              <select id="modal-intent" 
                class="w-full bg-surface-container-low border border-outline-variant rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-fixed">
                <option value="Rent">Rent Out</option>
                <option value="Buy">Sell</option>
              </select>
            </div>
            <div class="min-w-0">
                <label class="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">Brokerage *</label>
            <div class="flex gap-2 min-w-0">
                <input 
                class="flex-1 min-w-0 bg-surface-container-low border border-outline-variant rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-fixed"
                id="modal-brokerage"
                type="number"
                min="0"
                placeholder="0"/>
                <select id="modal-brokerage-type" 
                    class="shrink-0 min-w-[6.5rem] bg-surface-container-low border border-outline-variant rounded-lg px-2 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-fixed">
                    <option value="one_time">One Time</option>
                    <option value="annually">Annually</option>
                </select>
            </div>
            </div>
            <div class="min-w-0">
                <label class="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">Deposit *</label>
            <input id="modal-deposit"
                type="number"
                min="0"
                placeholder="0"
                class="w-full bg-surface-container-low border border-outline-variant rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-fixed"/>
            </div>

          </div>
          </div>
          <div class="listing-form-step hidden" data-step="3">
          <div class="mb-4">
            <h4 class="text-base font-semibold text-primary">Property details</h4>
            <p class="text-xs text-on-surface-variant mt-1">Complete the property details, then save your listing.</p>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label class="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">Property Type *</label>
              <select id="modal-type" class="w-full bg-surface-container-low border border-outline-variant rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-fixed">
                ${PROPERTY_TYPE_OPTIONS.map(type => `<option value="${type}">${type}</option>`).join('')}
              </select>
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">Carpet Area in SqFt *</label>
              <input id="modal-sqft" type="number" placeholder="0" class="w-full bg-surface-container-low border border-outline-variant rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-fixed"/>
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">BHK *</label>
              <select id="modal-beds" class="w-full bg-surface-container-low border border-outline-variant rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-fixed">
                ${BHK_OPTIONS.map(option => `<option value="${option.value}">${option.label}</option>`).join('')}
              </select>
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">Bathrooms *</label>
              <input id="modal-baths" type="number" min="0" step="1" placeholder="0" class="w-full bg-surface-container-low border border-outline-variant rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-fixed"/>
            </div>
            <div class="md:col-span-2">
              <label for="modal-about-listing" class="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">About this home *</label>
              <textarea id="modal-about-listing" rows="5" maxlength="2000" required placeholder="Describe the home, its standout features, and what makes it a good fit. One or two paragraphs is enough." class="w-full resize-y bg-surface-container-low border border-outline-variant rounded-lg px-4 py-3 text-sm leading-6 focus:outline-none focus:ring-2 focus:ring-primary-fixed focus:border-transparent"></textarea>
              <p class="mt-1 text-xs text-on-surface-variant">Write 1–2 paragraphs, up to 2,000 characters.</p>
            </div>
            ${userRole === 'Broker' || userRole === 'Employee 1' ? `
            <div class="md:col-span-2">
              <input type="hidden" id="modal-status" value="Pending"/>
              <p class="text-xs text-on-surface-variant font-medium">All new listings and listing updates require approval before becoming visible.</p>
            </div>
            ` : `
            <div>
              <label class="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">Status *</label>
              <select id="modal-status" class="w-full bg-surface-container-low border border-outline-variant rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-fixed">
              </select>
            </div>
            `}
            
            <input type="hidden" id="modal-lat" value="" />
            <input type="hidden" id="modal-lng" value="" />
          </div>
          </div>
        </div>
        <div class="px-6 py-4 bg-surface-container-low border-t border-outline-variant flex items-center justify-between gap-3">
          <button id="listing-step-back" type="button" onclick="previousListingWizardStep()" class="hidden px-4 py-2 rounded-lg border border-outline-variant text-on-surface-variant text-sm font-medium hover:bg-surface-container transition-colors">Back</button>
          <div class="flex justify-end gap-3 ml-auto">
          <button onclick="closeListingModal()" class="px-5 py-2 rounded-lg border border-outline-variant text-on-surface-variant text-sm font-medium hover:bg-surface-container transition-colors">Cancel</button>
          <button id="listing-step-next" type="button" onclick="nextListingWizardStep()" class="px-5 py-2 rounded-lg bg-primary text-on-primary text-sm font-medium hover:opacity-90 transition-opacity">Next</button>
          <button id="listing-step-save" type="button" onclick="saveListingForm()" class="hidden px-5 py-2 rounded-lg bg-primary text-on-primary text-sm font-medium hover:opacity-90 transition-opacity">Save Listing</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
    window.nextListingWizardStep = nextListingWizardStep;
    window.previousListingWizardStep = previousListingWizardStep;
    setListingWizardStep(1);
    modal.addEventListener('click', (e) => { if (e.target === modal) closeListingModal(); });

    // Price auto-converter
    const priceDisplay = document.getElementById('modal-price-display');
    const priceUnit = document.getElementById('modal-price-unit');
    const priceHidden = document.getElementById('modal-price');
    const pricePreview = document.getElementById('modal-price-preview');

    function convertPrice() {
      const val = parseFloat(priceDisplay.value);
      const intent = document.getElementById('modal-intent')?.value || 'Buy';
      if (isNaN(val)) {
        priceHidden.value = '';
        pricePreview.textContent = '';
        return;
      }
      const unit = priceUnit.value;
      if (intent === 'Rent' || unit === 'k') {
        priceHidden.value = val;
        pricePreview.textContent = `→ ₹${val.toLocaleString('en-IN')}/mo stored`;
        return;
      }
      if (unit === 'cr') {
        priceHidden.value = val;
        pricePreview.textContent = `→ ₹${val} Crore${val !== 1 ? 's' : ''}`;
      } else if (unit === 'lac') {
        const crores = val / 100;
        priceHidden.value = crores;
        pricePreview.textContent = `→ ₹${val} Lac = ₹${crores.toFixed(4)} Cr stored`;
      }
    }

    priceDisplay.addEventListener('input', convertPrice);
    priceUnit.addEventListener('change', convertPrice);

    const intentSelect = document.getElementById('modal-intent');
    if (intentSelect) {
      intentSelect.addEventListener('change', () => {
        syncListingPriceUnitForIntent(intentSelect.value, priceUnit);
        convertPrice();
      });
    }

    // Multi-media upload event listeners
    const uploadZone = document.getElementById('modal-upload-zone');
    const fileInput = document.getElementById('modal-file-input');

    if (uploadZone && fileInput) {
        uploadZone.onclick = () => fileInput.click();

        uploadZone.ondragover = (e) => {
            e.preventDefault();
            uploadZone.classList.add('border-primary', 'bg-slate-50');
        };

        uploadZone.ondragleave = () => {
            uploadZone.classList.remove('border-primary', 'bg-slate-50');
        };

        uploadZone.ondrop = (e) => {
            e.preventDefault();
            uploadZone.classList.remove('border-primary', 'bg-slate-50');
            const files = Array.from(e.dataTransfer.files);
            if (files.length) handleMultipleUploads(files, document.getElementById('modal-id')?.value || null);
        };

        fileInput.onchange = (e) => {
            const files = Array.from(e.target.files);
            if (files.length) handleMultipleUploads(files, document.getElementById('modal-id')?.value || null);
            fileInput.value = '';
        };
    }

    // Location Autocomplete with OpenStreetMap (Nominatim)

    const modalLocationInput = document.getElementById('modal-location');
    const modalLocationResults = document.getElementById('modal-location-results');

    if (modalLocationInput && modalLocationResults) {
        let debounceTimer;
        modalLocationInput.addEventListener('input', (e) => {
            clearTimeout(debounceTimer);
            const query = e.target.value.trim();
            if (query.length < 3) {
                modalLocationResults.innerHTML = '';
                modalLocationResults.classList.add('hidden');
                modalLocationResults.classList.remove('flex');
                return;
            }
            debounceTimer = setTimeout(() => {
                fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&countrycodes=IN&limit=5`)
                    .then(res => res.json())
                    .then(data => {
                        modalLocationResults.innerHTML = '';
                        if (data.length === 0) {
                            modalLocationResults.innerHTML = '<div class="p-4 text-sm text-slate-500 font-medium bg-surface-container-lowest text-on-surface">No locations found.</div>';
                        } else {
                            data.forEach(item => {
                                const div = document.createElement('div');
                                div.className = 'px-4 py-2.5 hover:bg-slate-50 cursor-pointer border-b border-slate-100 last:border-0 transition-colors flex items-center gap-3 bg-white text-slate-700 text-left';
                                div.innerHTML = `
                                    <span class="material-symbols-outlined text-slate-400 text-[18px] shrink-0">location_on</span>
                                    <div class="flex flex-col min-w-0">
                                        <span class="text-sm font-semibold truncate text-slate-800">${item.display_name.split(',')[0]}</span>
                                        <span class="text-[10px] text-slate-400 truncate">${item.display_name}</span>
                                    </div>
                                `;
                                div.onclick = () => {
                                    modalLocationInput.value = formatNominatimAddress(item.display_name);
                                    updateListingLocationCoordinates(item.lat, item.lon, false);
                                    syncLocationMapView('listing-modal-map', item.lat, item.lon);

                                    modalLocationResults.innerHTML = '';
                                    modalLocationResults.classList.add('hidden');
                                    modalLocationResults.classList.remove('flex');
                                };
                                modalLocationResults.appendChild(div);
                            });
                        }
                        modalLocationResults.classList.remove('hidden');
                        modalLocationResults.classList.add('flex');
                    })
                    .catch(err => {
                        console.error('Error fetching locations:', err);
                    });
            }, 300);
        });

        // Hide results when clicking outside
        document.addEventListener('click', (e) => {
            if (!modalLocationInput.contains(e.target) && !modalLocationResults.contains(e.target)) {
                modalLocationResults.innerHTML = '';
                modalLocationResults.classList.add('hidden');
                modalLocationResults.classList.remove('flex');
            }
        });
    }

    wireUseCurrentLocationButton('listing-use-location-btn', {
        latInputId: 'modal-lat',
        lngInputId: 'modal-lng',
        labelInputId: 'modal-location',
        mapContainerId: 'listing-modal-map'
    });

    wireLocationMapToggleButton('listing-toggle-map-btn', 'listing-modal-map', {
        latInputId: 'modal-lat',
        lngInputId: 'modal-lng',
        labelInputId: 'modal-location'
    });
}

// ══════════════════════════════════════════════════════
//  BROKER INQUIRIES MANAGER
// ══════════════════════════════════════════════════════

async function getInquiries() {
    const { data, error } = await supabase.from('inquiries').select('*').order('created_at', { ascending: false });
    if (error) {
        console.error('Error fetching inquiries:', error);
        return [];
    }
    return data;
}

async function initInquiriesManager() {
    await renderInquiries();
    injectInquiryModal();
}

async function renderInquiries() {
    const { data: { user } } = await supabase.auth.getUser();
    let inquiries = await getInquiries();
    
    // Filter inquiries so the broker only sees and manages their own inquiries
    if (user) {
        inquiries = inquiries.filter(i => i.broker_id === user.id);
    }
    
    // Dynamically update total leads stats card
    const contactsEl = document.getElementById('stat-new-contacts');
    if (contactsEl) {
        contactsEl.textContent = inquiries.length.toLocaleString();
    }
    
    // Update KPI trend badge for leads
    updateTrendBadge(inquiries, 'stat-leads-trend', 'created_at');

    const unreadCount = inquiries.filter(i => !i.read).length;
    const badge = document.getElementById('new-inquiries-badge');
    
    if (badge) {
        if (unreadCount > 0) {
            badge.textContent = `${unreadCount} New`;
            badge.classList.remove('hidden');
        } else {
            badge.classList.add('hidden');
        }
    }

    const html = inquiries.length ? inquiries.map(i => `
        <div onclick="openInquiry(${i.id})" class="p-3 hover:bg-surface-container rounded-lg cursor-pointer transition-colors border-b border-surface-variant last:border-0 relative ${!i.read ? 'bg-primary-fixed/5' : ''}">
          ${!i.read ? '<div class="absolute left-2 top-4 w-2 h-2 rounded-full bg-primary animate-pulse"></div>' : ''}
          <div class="ml-4">
            <div class="flex justify-between items-start mb-1">
              <h4 class="font-body-md text-body-md ${!i.read ? 'font-bold' : 'font-semibold'} text-primary">${escHtml(i.name)}</h4>
              <span class="text-xs text-on-surface-variant">${new Date(i.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
            </div>
            <p class="font-body-sm text-body-sm text-on-surface-variant truncate mb-2">${escHtml(i.message)}</p>
            ${i.broker_reply ? `<p class="font-body-sm text-[12px] text-secondary truncate mb-2">Broker: ${escHtml(i.broker_reply)}</p>` : ''}
            <div class="flex items-center gap-2">
              <span class="text-[10px] font-bold uppercase tracking-wider ${i.type === 'Offer Intent' ? 'bg-secondary-fixed text-on-secondary-fixed-variant' : 'bg-surface-container text-on-surface-variant'} px-1.5 py-0.5 rounded">${i.type}</span>
            </div>
          </div>
        </div>
    `).join('') : '<div class="p-8 text-center text-slate-400 text-sm">No inquiries yet.</div>';
    
    const listWidget = document.getElementById('inquiries-list-widget');
    if (listWidget) listWidget.innerHTML = html;
    const listFull = document.getElementById('inquiries-list-full');
    if (listFull) listFull.innerHTML = html;
}

async function openInquiry(id) {
    const { data: inquiry, error } = await supabase.from('inquiries').select('*').eq('id', id).single();
    if (error || !inquiry) return;

    if (!inquiry.read) {
        await supabase.from('inquiries').update({ read: true }).eq('id', id);
        await renderInquiries();
    }

    const modal = document.getElementById('inquiry-details-modal');
    document.getElementById('inquiry-modal-name').textContent = inquiry.name;
    document.getElementById('inquiry-modal-type').textContent = inquiry.type;
    document.getElementById('inquiry-modal-message').textContent = inquiry.message;
    document.getElementById('inquiry-modal-time').textContent = new Date(inquiry.created_at).toLocaleTimeString();
    document.getElementById('inquiry-modal-reply').value = inquiry.broker_reply || '';
    activeInquiryId = id;
    activeInquiryRecord = inquiry;

    modal.classList.remove('hidden');
    modal.classList.add('flex');
}

window.openInquiry = openInquiry;

function closeInquiryModal() {
    const modal = document.getElementById('inquiry-details-modal');
    modal.classList.add('hidden');
    modal.classList.remove('flex');
}

window.closeInquiryModal = closeInquiryModal;

function injectInquiryModal() {
    if (document.getElementById('inquiry-details-modal')) return;

    const modal = document.createElement('div');
    modal.id = 'inquiry-details-modal';
    modal.className = 'hidden fixed inset-0 z-[100] items-center justify-center bg-black/50 backdrop-blur-sm';
    modal.innerHTML = `
      <div class="bg-surface-container-lowest rounded-xl shadow-2xl w-full max-w-md mx-4 overflow-hidden border border-outline-variant">
        <div class="flex items-center justify-between px-6 py-4 border-b border-outline-variant bg-surface-container-low">
          <h3 class="font-h3 text-h3 text-primary">Inquiry Details</h3>
          <button onclick="closeInquiryModal()" class="text-slate-400 hover:text-slate-700 transition-colors">
            <span class="material-symbols-outlined text-[24px]">close</span>
          </button>
        </div>
        <div class="p-6 space-y-4">
          <div class="flex justify-between items-start">
            <div>
              <h4 id="inquiry-modal-name" class="text-xl font-bold text-primary">Sarah Jenkins</h4>
              <p id="inquiry-modal-type" class="text-xs font-bold uppercase tracking-widest text-on-surface-variant mt-1">Viewing Request</p>
            </div>
            <span id="inquiry-modal-time" class="text-xs text-slate-400">10:42 AM</span>
          </div>
          <div class="bg-surface-container-low p-4 rounded-xl border border-outline-variant">
            <p id="inquiry-modal-message" class="text-sm text-slate-700 leading-relaxed italic">"Interested in viewing 123 Luxury Lane this weekend if possible."</p>
          </div>
          <div>
            <label class="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">Reply Message</label>
            <textarea id="inquiry-modal-reply" class="w-full bg-surface-container-low border border-outline-variant rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-fixed" rows="3" placeholder="Type broker reply..."></textarea>
          </div>
          <div class="flex flex-col gap-2 pt-2">
            <button id="reply-inquiry-btn" class="w-full bg-primary text-on-primary py-2.5 rounded-lg font-semibold hover:opacity-90 transition-opacity">Send Reply</button>
            <button id="schedule-viewing-btn" class="w-full border border-outline-variant text-on-surface-variant py-2.5 rounded-lg font-semibold hover:bg-surface-container transition-colors">Schedule Viewing</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
    modal.addEventListener('click', (e) => { if (e.target === modal) closeInquiryModal(); });

    // Allow Ctrl+Enter on the reply textarea to send
    const replyTextarea = document.getElementById('inquiry-modal-reply');
    if (replyTextarea) {
        replyTextarea.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                document.getElementById('reply-inquiry-btn')?.click();
            }
        });
    }

    const replyBtn = document.getElementById('reply-inquiry-btn');
    if (replyBtn) {
        replyBtn.addEventListener('click', async () => {
            const reply = document.getElementById('inquiry-modal-reply')?.value?.trim();
            if (!activeInquiryId || !reply) {
                showToast('Please enter a reply message.');
                return;
            }
            if (window.hasProfanity && window.hasProfanity(reply)) {
                showToast('WARNING: Swearing is strictly prohibited! Please remove all offensive language to proceed.', 'profanity');
                return;
            }
            const inquiry = activeInquiryRecord;
            const { data: { user: brokerUser } = {} } = await supabase.auth.getUser();
            if (!inquiry || !brokerUser) return showToast('Could not verify this inquiry. Please reopen it.');
            const { data: conversationId, error } = await supabase.rpc('broker_reply_to_inquiry', {
                p_inquiry_id: String(activeInquiryId),
                p_reply: reply
            });
            if (error) showToast('Could not send reply: ' + error.message);
            else {
                await renderInquiries();
                if (conversationId) await window.initBrokerChat?.();
                showToast(inquiry.buyer_id ? 'Reply sent. Chat is now available to the buyer.' : 'Reply saved to this guest inquiry.');
            }
        });
    }

    const scheduleBtn = document.getElementById('schedule-viewing-btn');
    if (scheduleBtn) {
        scheduleBtn.addEventListener('click', () => {
            showToast('Viewing request marked for scheduling.');
        });
    }
}

// ══════════════════════════════════════════════════════
//  BROKER CUSTOM FILTERS MANAGER (Supabase-based CRUD)
// ══════════════════════════════════════════════════════

let editFilterId = null;
const DEFAULT_MAP_CENTER = { lat: 19.0760, lng: 72.8777 };
const locationMaps = {};

function formatNominatimAddress(displayName) {
    const parts = displayName.split(',');
    return parts.slice(0, 3).map(p => p.trim()).join(', ');
}

function reverseGeocodeLocationLabel(lat, lng, labelInputId) {
    fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`)
        .then(res => res.json())
        .then(data => {
            if (data?.display_name) {
                const el = document.getElementById(labelInputId);
                if (el) el.value = formatNominatimAddress(data.display_name);
            }
        })
        .catch(err => console.error('Reverse geocoding failed:', err));
}

function updateLocationPickerFields({ lat, lng, latInputId, lngInputId, labelInputId, doGeocode = false }) {
    const latEl = document.getElementById(latInputId);
    const lngEl = document.getElementById(lngInputId);
    if (latEl) latEl.value = parseFloat(lat).toFixed(6);
    if (lngEl) lngEl.value = parseFloat(lng).toFixed(6);
    if (doGeocode && labelInputId) {
        reverseGeocodeLocationLabel(lat, lng, labelInputId);
    }
}

function syncLocationMapView(containerId, lat, lng, zoom = 15) {
    const entry = locationMaps[containerId];
    if (entry?.map && entry?.marker) {
        entry.map.setView([lat, lng], zoom);
        entry.marker.setLatLng([lat, lng]);
    }
}

function initLeafletPickerMap(containerId, lat, lng, onCoordinatesChange) {
    if (typeof L === 'undefined') {
        console.warn('Leaflet map framework not loaded on window');
        return null;
    }
    const container = document.getElementById(containerId);
    if (!container) return null;

    let entry = locationMaps[containerId];
    if (!entry) {
        const map = L.map(containerId).setView([lat, lng], 13);
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            attribution: '© OpenStreetMap contributors'
        }).addTo(map);
        const marker = L.marker([lat, lng], { draggable: true }).addTo(map);
        marker.on('dragend', () => {
            const pos = marker.getLatLng();
            onCoordinatesChange(pos.lat, pos.lng, true);
        });
        map.on('click', (e) => {
            marker.setLatLng(e.latlng);
            onCoordinatesChange(e.latlng.lat, e.latlng.lng, true);
        });
        entry = { map, marker };
        locationMaps[containerId] = entry;
        setTimeout(() => map.invalidateSize(), 150);
    } else {
        entry.map.setView([lat, lng], 13);
        entry.marker.setLatLng([lat, lng]);
        setTimeout(() => entry.map.invalidateSize(), 100);
    }
    return entry;
}

function wireUseCurrentLocationButton(buttonId, { latInputId, lngInputId, labelInputId, mapContainerId }) {
    const btn = document.getElementById(buttonId);
    if (!btn) return;
    btn.onclick = (e) => {
        e.preventDefault();
        if (!navigator.geolocation) {
            showToast('Geolocation is not supported by your browser.', true);
            return;
        }
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                const lat = pos.coords.latitude;
                const lng = pos.coords.longitude;
                updateLocationPickerFields({ lat, lng, latInputId, lngInputId, labelInputId, doGeocode: true });
                if (mapContainerId) syncLocationMapView(mapContainerId, lat, lng);
            },
            (err) => showToast('Failed to fetch location: ' + err.message, true)
        );
    };
}

function wireLocationMapToggleButton(buttonId, mapContainerId, { latInputId, lngInputId, labelInputId, onCoordinatesChange }) {
    const toggleMapBtn = document.getElementById(buttonId);
    const mapDiv = document.getElementById(mapContainerId);
    if (!toggleMapBtn || !mapDiv) return;

    const defaultLabel = toggleMapBtn.innerHTML;
    toggleMapBtn.onclick = (e) => {
        e.preventDefault();
        const isHidden = mapDiv.classList.contains('hidden');
        if (isHidden) {
            mapDiv.classList.remove('hidden');
            toggleMapBtn.textContent = 'Hide Map';

            let lat = parseFloat(document.getElementById(latInputId).value);
            let lng = parseFloat(document.getElementById(lngInputId).value);
            if (isNaN(lat) || isNaN(lng)) {
                lat = DEFAULT_MAP_CENTER.lat;
                lng = DEFAULT_MAP_CENTER.lng;
                updateLocationPickerFields({ lat, lng, latInputId, lngInputId, labelInputId, doGeocode: false });
            }
            initLeafletPickerMap(mapContainerId, lat, lng, (lat, lng, doGeocode) => {
                updateLocationPickerFields({ lat, lng, latInputId, lngInputId, labelInputId, doGeocode });
                if (onCoordinatesChange) onCoordinatesChange(lat, lng, doGeocode);
            });
        } else {
            mapDiv.classList.add('hidden');
            toggleMapBtn.innerHTML = defaultLabel;
        }
    };
}

function updateModalLocationCoordinates(lat, lng, doGeocode = false) {
    updateLocationPickerFields({
        lat,
        lng,
        latInputId: 'filter-center-lat',
        lngInputId: 'filter-center-lng',
        labelInputId: 'filter-center-label',
        doGeocode
    });
}

function updateListingLocationCoordinates(lat, lng, doGeocode = false) {
    updateLocationPickerFields({
        lat,
        lng,
        latInputId: 'modal-lat',
        lngInputId: 'modal-lng',
        labelInputId: 'modal-location',
        doGeocode
    });
}

function initModalLeafletMap(lat, lng) {
    initLeafletPickerMap('filter-modal-map', lat, lng, (lat, lng, doGeocode) => {
        updateModalLocationCoordinates(lat, lng, doGeocode);
    });
}

function updateFilterPriceLabels() {
    const intent = document.getElementById('filter-intent')?.value || 'Any';
    const minLabel = document.getElementById('filter-price-min-label');
    const maxLabel = document.getElementById('filter-price-max-label');
    const labelText = intent === 'Buy' ? 'PRICE MIN (Cr (₹))' : 'PRICE MIN (/mo (₹))';
    const labelTextMax = intent === 'Buy' ? 'PRICE MAX (Cr (₹))' : 'PRICE MAX ';
    if (minLabel) minLabel.textContent = labelText;
    if (maxLabel) maxLabel.textContent = labelTextMax;
}

async function initCustomFiltersManager() {
    await renderCustomFilters();
    injectCustomFilterModal();
}

async function renderCustomFilters() {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const tbody = document.getElementById('custom-filters-tbody');
    if (!tbody) return;

    const { data: filters, error } = await supabase
        .from('custom_filters')
        .select('*')
        .eq('broker_id', user.id)
        .order('created_at', { ascending: false });

    if (error) {
        console.error('Error fetching custom filters:', error);
        tbody.innerHTML = '<tr><td colspan="3" class="p-8 text-center text-slate-400">Error loading custom filters.</td></tr>';
        return;
    }

    if (!filters || filters.length === 0) {
        tbody.innerHTML = '<tr><td colspan="3" class="p-8 text-center text-slate-400 font-medium">No custom filters saved. Create one to share tailored lists with clients.</td></tr>';
        return;
    }

    tbody.innerHTML = filters.map(f => {
        const crit = f.criteria || {};
        const parts = [];
        if (crit.centerLabel) {
            const radStr = crit.radius ? ` (${crit.radius >= 1000 ? (crit.radius/1000).toFixed(1) + 'km' : crit.radius + 'm'})` : '';
            parts.push(`Near: ${escHtml(crit.centerLabel)}${radStr}`);
        }
        if (crit.type && crit.type !== 'Any') parts.push(`Type: ${normalizePropertyType(crit.type)}`);
        if (crit.intent && crit.intent !== 'Any') parts.push(`Intent: ${formatIntentLabel(crit.intent)}`);
        
        if (crit.bedsMin || crit.bedsMax) {
            const minB = crit.bedsMin || '1';
            const maxB = crit.bedsMax || '5+';
            parts.push(`BHK: ${formatBhk(minB)}-${formatBhk(maxB)}`);
        }
        if (crit.priceMin || crit.priceMax) {
            const priceIntent = crit.priceUnit === 'crore' || crit.intent === 'Buy' ? 'Buy' : 'Rent';
            parts.push(`Price: ${formatListingPriceRange(crit.priceMin, crit.priceMax, priceIntent)}`);
        }
        if (crit.sqftMin || crit.sqftMax) {
            const minS = crit.sqftMin ? `${crit.sqftMin}` : '0';
            const maxS = crit.sqftMax ? `${crit.sqftMax}` : '∞';
            parts.push(`Area: ${minS}-${maxS}sqft`);
        }

        const criteriaStr = parts.join(' | ') || 'All Active Inventory';
        const visibilityBadge = f.is_public !== false 
            ? '<span class="ml-2 px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-wider bg-emerald-50 text-emerald-700 rounded border border-emerald-200">Public</span>'
            : '<span class="ml-2 px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-wider bg-amber-50 text-amber-700 rounded border border-amber-200">Private</span>';

        return `
        <tr class="border-b border-surface-variant hover:bg-surface-container transition-colors" data-filter-id="${f.id}">
          <td class="p-4 font-semibold text-primary">
            <div class="flex items-center">
              ${escHtml(f.name)}
              ${visibilityBadge}
            </div>
          </td>
          <td class="p-4 text-on-surface-variant text-xs">${criteriaStr}</td>
          <td class="p-4 text-right">
            <div class="flex justify-end gap-2">
              <button onclick="openCustomFilterModal(${f.id})" class="p-1.5 text-on-surface-variant hover:text-primary rounded hover:bg-surface-container" title="Edit Filter">
                <span class="material-symbols-outlined text-[20px]">edit</span>
              </button>
              <button onclick="copyShareLink(${f.id})" class="p-1.5 text-on-surface-variant hover:text-primary rounded hover:bg-surface-container" title="Copy Shareable Link">
                <span class="material-symbols-outlined text-[20px]">content_copy</span>
              </button>
              <button onclick="testCustomFilter(${f.id})" class="p-1.5 text-on-surface-variant hover:text-primary rounded hover:bg-surface-container" title="Test Filter">
                <span class="material-symbols-outlined text-[20px]">open_in_new</span>
              </button>
              <button onclick="deleteCustomFilter(${f.id})" class="p-1.5 text-on-surface-variant hover:text-error rounded hover:bg-error-container" title="Delete">
                <span class="material-symbols-outlined text-[20px]">delete</span>
              </button>
            </div>
          </td>
        </tr>
        `;
    }).join('');
}

function injectCustomFilterModal() {
    if (document.getElementById('custom-filter-modal')) return;

    const modal = document.createElement('div');
    modal.id = 'custom-filter-modal';
    modal.className = 'hidden fixed inset-0 z-[100] items-center justify-center bg-black/50 backdrop-blur-sm';
    modal.innerHTML = `
      <div class="bg-surface-container-lowest rounded-xl shadow-2xl w-full max-w-xl mx-4 overflow-hidden border border-outline-variant flex flex-col max-h-[90vh]">
        <!-- Header -->
        <div class="flex items-center justify-between px-6 py-4 border-b border-outline-variant bg-surface-container-low shrink-0">
          <h3 id="filter-modal-title" class="font-h3 text-h3 text-primary">Create Custom Filter</h3>
          <button onclick="closeCustomFilterModal()" class="text-slate-400 hover:text-slate-700 transition-colors">
            <span class="material-symbols-outlined text-[24px]">close</span>
          </button>
        </div>
        
        <!-- Scrollable Form Content -->
        <div class="p-6 space-y-5 overflow-y-auto flex-1">
          <!-- Filter Name -->
          <div>
            <label class="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">Filter Name *</label>
            <input id="filter-name" type="text" placeholder="e.g. Bandra West Curated Properties" class="w-full bg-surface-container-low border border-outline-variant rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-fixed focus:border-transparent"/>
          </div>

          <!-- Type & Intent -->
          <div class="grid grid-cols-2 gap-4">
            <div>
              <label class="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">Property Type</label>
              <select id="filter-type" class="w-full bg-surface-container-low border border-outline-variant rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-fixed">
                <option value="Any">Any</option>
                ${PROPERTY_TYPE_OPTIONS.map(type => `<option value="${type}">${type}</option>`).join('')}
              </select>
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">Intent</label>
              <select id="filter-intent" class="w-full bg-surface-container-low border border-outline-variant rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-fixed">
                <option value="Any">Any</option>
                <option value="Rent">Rent</option>
                <option value="Buy">Sell</option>
              </select>
            </div>
          </div>

          <!-- Bedrooms Min / Max -->
          <div class="grid grid-cols-2 gap-4">
            <div>
              <label class="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">BHK Min</label>
              <select id="filter-beds-min" class="w-full bg-surface-container-low border border-outline-variant rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-fixed">
                <option value="">Any</option>
                <option value="1">1BHK</option>
                <option value="2">2BHK</option>
                <option value="3">3BHK</option>
                <option value="4">4BHK</option>
                <option value="5">5BHK+</option>
              </select>
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">BHK Max</label>
              <select id="filter-beds-max" class="w-full bg-surface-container-low border border-outline-variant rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-fixed">
                <option value="">Any</option>
                <option value="1">1BHK</option>
                <option value="2">2BHK</option>
                <option value="3">3BHK</option>
                <option value="4">4BHK</option>
                <option value="5+">5BHK+</option>
              </select>
            </div>
          </div>

          <!-- Price Min / Max --> <!-- Sqft Min / Max -->
          <div class="grid grid-cols-2 gap-4">
            <div class="hidden">
              <label id="filter-price-min-label" class="block text-xs font-semibold text-slate-500 tracking-wider mb-1">PRICE MIN (/mo (₹))</label>
              <input id="filter-price-min" type="number" step="1" placeholder="Min Price" class="w-full bg-surface-container-low border border-outline-variant rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-fixed focus:border-transparent"/>
            </div>
            <div>
              <label id="filter-price-max-label" class="block text-xs font-semibold text-slate-500 tracking-wider mb-1">PRICE MAX </label>
              <input id="filter-price-max" type="number" step="1" placeholder="Max Price" class="w-full bg-surface-container-low border border-outline-variant rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-fixed focus:border-transparent"/>
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">Area Min (sqft)</label>
              <input id="filter-sqft-min" type="number" step="50" placeholder="Min Area" class="w-full bg-surface-container-low border border-outline-variant rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-fixed focus:border-transparent"/>
            </div>
            
            <div class="hidden">
              <label class="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">Area Max (sqft)</label>
              <input id="filter-sqft-max" type="number" step="50" placeholder="Max Area" class="w-full bg-surface-container-low border border-outline-variant rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-fixed focus:border-transparent"/>
            </div>
          </div>

          

          <!-- Geospatial Location curation -->
          <div class="border-t border-slate-100 pt-3 space-y-3">
            <!-- <h4 class="text-sm font-bold text-slate-800">Geospatial Center & Radius</h4> -->
            
            <div class="relative">
              <label class="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">Location Center *</label>
              <input id="filter-center-label" type="text" placeholder="Search address or neighborhood..." class="w-full bg-surface-container-low border border-outline-variant rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-fixed focus:border-transparent"/>
              <div id="filter-location-results" class="absolute left-0 right-0 z-[1050] bg-white rounded-xl shadow-lg border border-slate-200 mt-1 hidden flex-col max-h-48 overflow-y-auto"></div>
            </div>

            <!-- Latitude & Longitude displays -->
            <div class="grid grid-cols-2 gap-4">
              <div>
                <!-- <label class="block text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">Center Latitude</label> -->
                <input type = 'hidden' id="filter-center-lat" type="number" readonly placeholder="Auto geocoded lat" class="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-500 cursor-not-allowed outline-none"/>
              </div>
              <div>
                <!-- <label class="block text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-1">Center Longitude</label> -->
                <input type = 'hidden' id="filter-center-lng" type="number" readonly placeholder="Auto geocoded lng" class="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-500 cursor-not-allowed outline-none"/>
              </div>
            </div>

            <!-- Quick Geolocation buttons -->
            <div class="flex gap-3">
              <button id="filter-use-location-btn" class="flex-1 py-2 rounded-lg border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 transition-colors flex items-center justify-center gap-1.5">
                <span class="material-symbols-outlined text-[16px]">my_location</span>
                Use Current Location
              </button>
              <button id="filter-toggle-map-btn" class="flex-1 py-2 rounded-lg border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 transition-colors flex items-center justify-center gap-1.5">
                <span class="material-symbols-outlined text-[16px]">map</span>
                Choose on Map
              </button>
            </div>

            <!-- Leaflet Map Wrapper -->
            <div id="filter-modal-map" class="hidden"></div>

            <!-- Radius slider -->
            <div>
              <div class="flex justify-between items-center mb-1">
                <label class="block text-xs font-semibold text-slate-500 uppercase tracking-wider">Search Radius</label>
                <span id="filter-radius-val" class="text-xs font-black text-slate-900 bg-slate-100 px-2 py-0.5 rounded">1.0 km</span>
              </div>
              <div class="relative w-full pt-1 pb-6 mt-2">
                <input id="filter-radius" type="range" min="250" max="10000" step="250" value="1000" class="w-full accent-primary h-1.5 bg-slate-200 rounded-lg cursor-pointer absolute top-0 left-0 z-10 m-0"/>
                
                <button type="button" data-radius="1000" aria-label="Set radius to 1 km" class="radius-marker-btn absolute top-1.5 -translate-x-1/2 flex flex-col items-center group z-20 focus:outline-none" style="left: 7.69%;">
                  <div class="h-2 w-[2px] bg-slate-300 group-hover:bg-primary transition-colors"></div>
                  <span class="text-[10px] font-medium text-slate-400 group-hover:text-slate-900 transition-colors mt-0.5 whitespace-nowrap">1 km</span>
                </button>
                <button type="button" data-radius="3000" aria-label="Set radius to 3 km" class="radius-marker-btn absolute top-1.5 -translate-x-1/2 flex flex-col items-center group z-20 focus:outline-none" style="left: 28.21%;">
                  <div class="h-2 w-[2px] bg-slate-300 group-hover:bg-primary transition-colors"></div>
                  <span class="text-[10px] font-medium text-slate-400 group-hover:text-slate-900 transition-colors mt-0.5 whitespace-nowrap">3 km</span>
                </button>
                <button type="button" data-radius="5000" aria-label="Set radius to 5 km" class="radius-marker-btn absolute top-1.5 -translate-x-1/2 flex flex-col items-center group z-20 focus:outline-none" style="left: 48.72%;">
                  <div class="h-2 w-[2px] bg-slate-300 group-hover:bg-primary transition-colors"></div>
                  <span class="text-[10px] font-medium text-slate-400 group-hover:text-slate-900 transition-colors mt-0.5 whitespace-nowrap">5 km</span>
                </button>
                <button type="button" data-radius="8000" aria-label="Set radius to 8 km" class="radius-marker-btn absolute top-1.5 -translate-x-1/2 flex flex-col items-center group z-20 focus:outline-none" style="left: 79.49%;">
                  <div class="h-2 w-[2px] bg-slate-300 group-hover:bg-primary transition-colors"></div>
                  <span class="text-[10px] font-medium text-slate-400 group-hover:text-slate-900 transition-colors mt-0.5 whitespace-nowrap">8 km</span>
                </button>
              </div>
            </div>
          </div>

          <!-- Public/Private visibility toggle -->
          <div class="border-t border-slate-100 pt-4">
            <label class="flex items-center justify-between bg-surface-container-low border border-outline-variant rounded-lg px-4 py-3 cursor-pointer select-none">
              <div>
                <p class="font-medium text-primary text-sm">Public Visibility</p>
                <p class="text-[11px] text-on-surface-variant">Allow clients with the link to view matching listings. Private filters are restricted to you.</p>
              </div>
              <input type="checkbox" id="filter-is-public" checked class="h-4 w-4 accent-primary" />
            </label>
          </div>

        </div>

        <!-- Footer -->
        <div class="px-6 py-4 bg-surface-container-low border-t border-outline-variant flex justify-end gap-3 shrink-0">
          <button onclick="closeCustomFilterModal()" class="px-5 py-2 rounded-lg border border-outline-variant text-on-surface-variant text-sm font-medium hover:bg-surface-container transition-colors">Cancel</button>
          <button onclick="saveCustomFilter()" class="px-5 py-2 rounded-lg bg-primary text-on-primary text-sm font-medium hover:opacity-90 transition-opacity">Save Filter</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
    modal.addEventListener('click', (e) => { if (e.target === modal) closeCustomFilterModal(); });

    // Autocomplete handling for location search
    const labelInput = document.getElementById('filter-center-label');
    const resultsDiv = document.getElementById('filter-location-results');
    let debounceTimer;

    if (labelInput && resultsDiv) {
        labelInput.addEventListener('input', (e) => {
            clearTimeout(debounceTimer);
            const query = e.target.value.trim();
            if (query.length < 3) {
                resultsDiv.innerHTML = '';
                resultsDiv.classList.add('hidden');
                return;
            }
            debounceTimer = setTimeout(() => {
                fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&countrycodes=IN&limit=5`)
                    .then(res => res.json())
                    .then(data => {
                        resultsDiv.innerHTML = '';
                        if (data.length === 0) {
                            resultsDiv.innerHTML = '<div class="p-3 text-xs text-slate-500 font-medium bg-white">No locations found.</div>';
                        } else {
                            data.forEach(item => {
                                const div = document.createElement('div');
                                div.className = 'px-4 py-2 hover:bg-slate-50 cursor-pointer border-b border-slate-100 last:border-0 transition-colors flex items-center gap-2 text-slate-700 location-result-item';
                                div.innerHTML = `
                                    <span class="material-symbols-outlined text-slate-400 text-[18px]">location_on</span>
                                    <div class="flex flex-col min-w-0">
                                        <span class="text-xs font-semibold truncate text-slate-800">${item.display_name.split(',')[0]}</span>
                                        <span class="text-[9px] text-slate-400 truncate">${item.display_name}</span>
                                    </div>
                                `;
                                div.onclick = () => {
                                    labelInput.value = item.display_name.split(',')[0];
                                    updateModalLocationCoordinates(item.lat, item.lon, false);
                                    resultsDiv.innerHTML = '';
                                    resultsDiv.classList.add('hidden');
                                    syncLocationMapView('filter-modal-map', item.lat, item.lon);
                                };
                                resultsDiv.appendChild(div);
                            });
                        }
                        resultsDiv.classList.remove('hidden');
                    })
                    .catch(err => console.error('Autocomplete query failed:', err));
            }, 300);
        });

        document.addEventListener('click', (e) => {
            if (!labelInput.contains(e.target) && !resultsDiv.contains(e.target)) {
                resultsDiv.classList.add('hidden');
            }
        });
    }

    wireUseCurrentLocationButton('filter-use-location-btn', {
        latInputId: 'filter-center-lat',
        lngInputId: 'filter-center-lng',
        labelInputId: 'filter-center-label',
        mapContainerId: 'filter-modal-map'
    });

    wireLocationMapToggleButton('filter-toggle-map-btn', 'filter-modal-map', {
        latInputId: 'filter-center-lat',
        lngInputId: 'filter-center-lng',
        labelInputId: 'filter-center-label'
    });

    const filterIntentSelect = document.getElementById('filter-intent');
    if (filterIntentSelect) {
        filterIntentSelect.addEventListener('change', updateFilterPriceLabels);
        updateFilterPriceLabels();
    }

    // Radius range slider updating text labels
    const radiusSlider = document.getElementById('filter-radius');
    const radiusText = document.getElementById('filter-radius-val');
    if (radiusSlider && radiusText) {
        const updateText = () => {
            const val = parseInt(radiusSlider.value);
            if (val >= 10000) {
                radiusText.textContent = '10.0 km+';
            } else if (val >= 1000) {
                radiusText.textContent = (val / 1000).toFixed(1) + ' km';
            } else {
                radiusText.textContent = val + ' m';
            }
        };
        radiusSlider.addEventListener('input', updateText);

        const markerBtns = document.querySelectorAll('.radius-marker-btn');
        markerBtns.forEach(btn => {
            btn.addEventListener('click', () => {
                const targetRadius = btn.getAttribute('data-radius');
                if (targetRadius) {
                    radiusSlider.value = targetRadius;
                    radiusSlider.dispatchEvent(new Event('input'));
                }
            });
        });
    }
}

window.openCustomFilterModal = async function(id) {
    injectCustomFilterModal();
    const modal = document.getElementById('custom-filter-modal');
    if (!modal) return;

    if (id) {
        // Edit flow
        editFilterId = id;
        document.getElementById('filter-modal-title').textContent = 'Edit Custom Filter';
        
        const { data: filter, error } = await supabase
            .from('custom_filters')
            .select('*')
            .eq('id', id)
            .single();

        if (error || !filter) {
            showToast('Failed to load filter details.', true);
            return;
        }

        document.getElementById('filter-name').value = filter.name || '';
        const crit = filter.criteria || {};
        document.getElementById('filter-type').value = crit.type && crit.type !== 'Any' ? normalizePropertyType(crit.type) : 'Any';
        document.getElementById('filter-intent').value = crit.intent || 'Any';
        document.getElementById('filter-beds-min').value = crit.bedsMin || '';
        document.getElementById('filter-beds-max').value = crit.bedsMax || '';
        document.getElementById('filter-price-min').value = crit.priceMin || '';
        document.getElementById('filter-price-max').value = crit.priceMax || '';
        document.getElementById('filter-sqft-min').value = crit.sqftMin || '';
        document.getElementById('filter-sqft-max').value = crit.sqftMax || '';
        document.getElementById('filter-center-label').value = crit.centerLabel || '';
        document.getElementById('filter-center-lat').value = crit.centerLat || '';
        document.getElementById('filter-center-lng').value = crit.centerLng || '';
        
        const radiusSlider = document.getElementById('filter-radius');
        if (radiusSlider) {
            radiusSlider.value = crit.radius || 1000;
            radiusSlider.dispatchEvent(new Event('input'));
        }

        document.getElementById('filter-is-public').checked = filter.is_public !== false;

        updateFilterPriceLabels();

        // Leaflet map refresh if not hidden
        const mapDiv = document.getElementById('filter-modal-map');
        if (mapDiv && !mapDiv.classList.contains('hidden')) {
            const lat = parseFloat(crit.centerLat);
            const lng = parseFloat(crit.centerLng);
            if (!isNaN(lat) && !isNaN(lng)) {
                initModalLeafletMap(lat, lng);
            }
        }
    } else {
        // Create flow
        editFilterId = null;
        document.getElementById('filter-modal-title').textContent = 'Create Custom Filter';
        
        document.getElementById('filter-name').value = '';
        document.getElementById('filter-type').value = 'Any';
        document.getElementById('filter-intent').value = 'Any';
        document.getElementById('filter-beds-min').value = '';
        document.getElementById('filter-beds-max').value = '';
        document.getElementById('filter-price-min').value = '';
        document.getElementById('filter-price-max').value = '';
        document.getElementById('filter-sqft-min').value = '';
        document.getElementById('filter-sqft-max').value = '';
        document.getElementById('filter-center-label').value = '';
        document.getElementById('filter-center-lat').value = '';
        document.getElementById('filter-center-lng').value = '';
        
        const radiusSlider = document.getElementById('filter-radius');
        if (radiusSlider) {
            radiusSlider.value = 1000;
            radiusSlider.dispatchEvent(new Event('input'));
        }
        document.getElementById('filter-is-public').checked = true;

        const mapDiv = document.getElementById('filter-modal-map');
        if (mapDiv) mapDiv.classList.add('hidden');
        const toggleMapBtn = document.getElementById('filter-toggle-map-btn');
        if (toggleMapBtn) toggleMapBtn.textContent = 'Choose on Map';
        updateFilterPriceLabels();
    }

    modal.classList.remove('hidden');
    modal.classList.add('flex');
};

window.closeCustomFilterModal = function() {
    const modal = document.getElementById('custom-filter-modal');
    if (modal) {
        modal.classList.add('hidden');
        modal.classList.remove('flex');
    }
};

async function saveCustomFilter() {
    const name = document.getElementById('filter-name').value.trim();
    const selectedType = document.getElementById('filter-type').value;
    const type = selectedType === 'Any' ? 'Any' : normalizePropertyType(selectedType);
    const intent = document.getElementById('filter-intent').value;
    const bedsMin = document.getElementById('filter-beds-min').value;
    const bedsMax = document.getElementById('filter-beds-max').value;
    const priceMin = document.getElementById('filter-price-min').value;
    const priceMax = document.getElementById('filter-price-max').value;
    const sqftMin = document.getElementById('filter-sqft-min').value;
    const sqftMax = document.getElementById('filter-sqft-max').value;
    const centerLabel = document.getElementById('filter-center-label').value.trim();
    const centerLat = document.getElementById('filter-center-lat').value;
    const centerLng = document.getElementById('filter-center-lng').value;
    const radius = document.getElementById('filter-radius').value;
    const is_public = document.getElementById('filter-is-public').checked;

    if (!name) {
        showToast('Please enter a filter name.', true);
        return;
    }
    if (!centerLabel || !centerLat || !centerLng) {
        showToast('Please specify a center location coordinates.', true);
        return;
    }

    if (window.hasProfanity && (window.hasProfanity(name) || window.hasProfanity(centerLabel))) {
        showToast('WARNING: Swearing is strictly prohibited! Please remove all offensive language to proceed.', 'profanity');
        return;
    }

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
        showToast('Error: No active user session.', true);
        return;
    }

    const filterData = {
        name,
        is_public,
        criteria: {
            type,
            intent,
            bedsMin,
            bedsMax,
            priceMin,
            priceMax,
            priceUnit: intent === 'Buy' ? 'crore' : 'monthly',
            sqftMin,
            sqftMax,
            centerLabel,
            centerLat,
            centerLng,
            radius
        }
    };

    let error = null;

    if (editFilterId) {
        // Edit mode - update and preserve slug
        const result = await supabase
            .from('custom_filters')
            .update(filterData)
            .eq('id', editFilterId);
        error = result.error;
    } else {
        // Create mode - insert new unique slug
        const uniqueSlug = Math.random().toString(36).substring(2, 6) + Math.random().toString(36).substring(2, 6);
        filterData.broker_id = user.id;
        filterData.slug = uniqueSlug;

        const result = await supabase
            .from('custom_filters')
            .insert([filterData]);
        error = result.error;
    }

    if (error) {
        // Supabase/PostgREST surfaces a missing column as PGRST204 ("schema cache miss").
        // Raw PostgreSQL code for "column does not exist" is 42703.
        // Detect both so the actionable migration hint fires for either path.
        const isSchemaMissing =
            error.code === 'PGRST204' ||
            error.code === '42703' ||
            (error.message && (
                error.message.toLowerCase().includes('column') ||
                error.message.toLowerCase().includes('schema cache')
            ));
        const msg = isSchemaMissing
            ? 'Database schema is outdated — the custom_filters table is missing required columns (slug, is_public). Please run scripts/migrations/custom_filters_v2.sql in your Supabase SQL Editor, then try again.'
            : 'Error saving filter: ' + error.message;
        showToast(msg, true);
    } else {
        showToast('Custom filter saved successfully.');
        closeCustomFilterModal();
        await renderCustomFilters();
    }
}

async function deleteCustomFilter(filterId) {
    if (!confirm('Are you sure you want to delete this custom filter?')) return;
    const { error } = await supabase.from('custom_filters').delete().eq('id', filterId);
    if (error) {
        showToast('Error deleting filter: ' + error.message, true);
    } else {
        showToast('Custom filter deleted.');
        await renderCustomFilters();
    }
}

async function copyShareLink(filterId) {
    const { data: filter, error } = await supabase
        .from('custom_filters')
        .select('*')
        .eq('id', filterId)
        .single();

    if (error || !filter) {
        showToast('Filter not found.', true);
        return;
    }

    const shareUrl = `${window.location.origin}/shared-filter/${filter.slug}`;

    navigator.clipboard.writeText(shareUrl).then(() => {
        showToast('Shareable link copied to clipboard!');
    }).catch(() => {
        showToast('Failed to copy link.', true);
    });
}

async function testCustomFilter(filterId) {
    const { data: filter, error } = await supabase
        .from('custom_filters')
        .select('*')
        .eq('id', filterId)
        .single();

    if (error || !filter) return;

    const shareUrl = `${window.location.origin}/shared-filter/${filter.slug}`;

    if (window.ajaxLoadPage) {
        window.ajaxLoadPage(shareUrl, false);
    } else {
        window.open(shareUrl, '_blank');
    }
}

window.saveCustomFilter = saveCustomFilter;
window.deleteCustomFilter = deleteCustomFilter;
window.copyShareLink = copyShareLink;
window.testCustomFilter = testCustomFilter;


function initBuyerPageInteractions() {
    wireCommonLinks();

    if (currentPage === 'chats.html') {
        initBuyerChatsPage();
    } else if (currentPage === 'index.html') {
        initGuestBuyerMegaMenu();
        initBuyerHomePage();
    } else if (currentPage === 'search.html') {
        initBuyerSearchPage();
    } else if (currentPage === 'properties.html') {
        initBuyerListingsPage();
    } else if (currentPage === 'map.html') {
        initBuyerMapPage();
    } else if (currentPage === 'property-details.html') {
        initBuyerDetailsPage();
    }
}

function wireCommonLinks() {
    const navMap = {
        'About Us': 'index.html',
        'Terms of Service': 'terms.html',
        'Privacy Policy': 'privacy.html',
        'Cookie Settings': 'privacy.html',
        'Contact Support': 'login.html',
        'Sitemap': 'index.html#site-directory'
    };

    document.querySelectorAll('a').forEach((a) => {
        const label = a.textContent.trim();
        if (navMap[label]) a.setAttribute('href', toAppUrl(navMap[label]));
    });
}

function normalizeInternalLinks() {
    document.querySelectorAll('a[href^="/"]').forEach((link) => {
        const href = link.getAttribute('href');
        if (!href || href === '/') {
            link.setAttribute('href', toAppUrl('index.html'));
            return;
        }
        link.setAttribute('href', toAppUrl(href));
    });
}

async function initBuyerHomePage() {
    const chatsLink = document.getElementById('buyer-chats-link');
    const chatsLinkMobile = document.getElementById('buyer-chats-link-mobile');
    const isBuyerSignedIn = localStorage.getItem('role') === 'Buyer';
    [chatsLink, chatsLinkMobile].forEach(link => {
        if (!link) return;
        link.classList.toggle('hidden', !isBuyerSignedIn);
        if (link === chatsLinkMobile) link.classList.toggle('flex', isBuyerSignedIn);
    });
    // ── [Search Bar Navigation] ──
    const searchInput = document.getElementById('location-search');
    const searchBtn = document.getElementById('search-btn');
    const resultsContainer = document.getElementById('search-results');
    let debounceTimer;

    const navigateHomeSearch = () => {
        if (!searchInput) return;
        const val = searchInput.value.trim();
        const selectedTypes = Array.from(document.querySelectorAll('#property-dropdown input[name="type"]:checked'))
            .map(input => normalizePropertyType(input.value));
        const params = new URLSearchParams();
        if (val) params.set('q', val);
        if (selectedTypes.length) params.set('type', selectedTypes.join(','));
        const maxPrice = Number(document.getElementById('home-price-range')?.value || 50);
        if (maxPrice < 50) params.set('priceMax', String(maxPrice));
        const query = params.toString();
        navigateTo(`search.html${query ? `?${query}` : ''}`);
    };

    if (searchBtn && searchInput) {
        searchBtn.onclick = () => navigateHomeSearch();
        searchInput.onkeypress = (e) => { if (e.key === 'Enter') searchBtn.click(); };

        if (resultsContainer) {
            searchInput.addEventListener('input', (e) => {
                clearTimeout(debounceTimer);
                const query = e.target.value.trim();
                if (query.length < 3) { resultsContainer.classList.add('hidden'); return; }
                debounceTimer = setTimeout(() => {
                    fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&countrycodes=IN&limit=5`)
                        .then(res => res.json())
                        .then(data => {
                            resultsContainer.innerHTML = '';
                            if (data.length === 0) {
                                resultsContainer.innerHTML = '<div class="p-4 text-sm text-slate-500 font-medium">No locations found.</div>';
                            } else {
                                data.forEach(item => {
                                    const div = document.createElement('div');
                                    div.className = 'px-6 py-4 hover:bg-slate-50 cursor-pointer border-b border-slate-100 last:border-0 flex items-center gap-3';
                                    div.innerHTML = `<span class="material-symbols-outlined text-slate-400 text-[20px]">location_on</span><span class="text-sm font-medium text-slate-700 truncate">${item.display_name}</span>`;
                                    div.onclick = () => {
                                        searchInput.value = item.display_name.split(',')[0];
                                        resultsContainer.classList.add('hidden');
                                        navigateTo(`search.html?lat=${item.lat}&lng=${item.lon}&q=${encodeURIComponent(item.display_name)}`);
                                    };
                                    resultsContainer.appendChild(div);
                                });
                            }
                            resultsContainer.classList.remove('hidden');
                            resultsContainer.classList.add('flex');
                        });
                }, 300);
            });
        }
    }

    // ── [Homepage listing carousels from Supabase] ──
    const homePropertyRails = document.getElementById('home-property-rails');
    if (homePropertyRails) {
        const listings = (await getListings()).filter(isBuyerVisibleListing);
        const cityByListingId = new Map(listings.map(listing => [String(listing.id), getListingCity(listing.location)]));
        const listingsByCity = new Map();
        listings.forEach(listing => {
            const city = cityByListingId.get(String(listing.id));
            if (!listingsByCity.has(city)) listingsByCity.set(city, []);
            listingsByCity.get(city).push(listing);
        });
        const categoryTitles = {
            'Apartment/ High Rise': 'Apartments & high-rises',
            'Builder Floor/ Low Rise': 'Builder floors',
            'Bungalow/ Villa': 'Bungalows & villas',
            'Office/Commercial': 'Commercial spaces'
        };
        const citySections = [...listingsByCity.entries()]
            .filter(([, cityListings]) => cityListings.length >= 6)
            .sort((a, b) => b[1].length - a[1].length)
            .slice(0, 3)
            .map(([city, cityListings]) => ({
                title: `Popular homes in ${city}`,
                description: `Explore homes and apartments in ${city}.`,
                city,
                listings: cityListings
            }));
        const intentSections = [
            { intent: 'Rent', title: 'Homes for rent' },
            { intent: 'Buy', title: 'Homes for sale' }
        ].map(section => ({
            ...section,
            description: `Explore verified properties available for ${section.intent === 'Rent' ? 'rent' : 'sale'}.`,
            listings: listings.filter(listing => listing.intent === section.intent)
        })).filter(section => section.listings.length >= 6);
        const typeSections = PROPERTY_TYPE_OPTIONS.map(type => ({
            title: categoryTitles[type] || type,
            description: 'Explore verified listings in this category.',
            type,
            listings: listings.filter(listing => normalizePropertyType(listing.type) === type)
        })).filter(section => section.listings.length >= 6);
        const sections = [...citySections, ...intentSections, ...typeSections].slice(0, 5);

        const uniqueListings = [...new Map(
            sections.flatMap(section => section.listings).map(listing => [String(listing.id), listing])
        ).values()];
        const imageByListing = new Map();
        if (uniqueListings.length) {
            try {
                const { data: mediaRows, error } = await supabase
                    .from('listing_media')
                    .select('listing_id, url, thumbnail_url, media_type, is_cover, sort_order')
                    .in('listing_id', uniqueListings.map(listing => listing.id))
                    .order('sort_order', { ascending: true });
                if (error) throw error;

                (mediaRows || []).filter(media => media.media_type?.toLowerCase() !== 'video').forEach(media => {
                    const current = imageByListing.get(media.listing_id);
                    if (!current || media.is_cover) {
                        imageByListing.set(media.listing_id, media.thumbnail_url || media.url);
                    }
                });
            } catch (error) {
                console.warn('Could not load homepage listing images:', error);
            }
        }

        const toPropertyImageUrl = source => {
            if (source && typeof source === 'object') source = source.url || source.src || source.path;
            if (typeof source !== 'string' || !source.trim()) return null;
            source = source.trim();
            if (/^(https?:|data:|blob:|\/)/i.test(source)) return source;
            return supabase.storage.from('properties').getPublicUrl(source).data.publicUrl;
        };

        const imageListings = new Map(uniqueListings.map(listing => [
            String(listing.id),
            {
                ...listing,
                img: [listing.img, listing.thumbnail_url, listing.image_url, listing.cover_image,
                    listing.image, listing.photo_url,
                    ...(Array.isArray(listing.images) ? listing.images : []),
                    ...(Array.isArray(listing.photos) ? listing.photos : []),
                    imageByListing.get(listing.id)]
                    .map(toPropertyImageUrl).find(Boolean) || null
            }
        ]));

        if (sections.length === 0) {
            homePropertyRails.innerHTML = '<p class="rounded-2xl border border-slate-200 bg-white px-5 py-8 text-center text-sm font-medium text-slate-500">No active properties are available right now.</p>';
            homePropertyRails.setAttribute('aria-busy', 'false');
        } else {
            homePropertyRails.innerHTML = sections.map((section, sectionIndex) => {
                const railId = `home-property-rail-${sectionIndex}`;
                const allLink = section.city
                    ? `/properties.html?city=${encodeURIComponent(section.city)}`
                    : section.intent
                        ? `/properties.html?intent=${encodeURIComponent(section.intent)}`
                        : `/properties.html?type=${encodeURIComponent(section.type)}`;
                const cards = section.listings.map((sourceListing, cardIndex) => {
                    const listing = imageListings.get(String(sourceListing.id)) || sourceListing;
                    const listingId = escHtml(listing.id);
                    const cityName = cityByListingId.get(String(listing.id)) || listing.location || 'Location unavailable';
                    const city = escHtml(cityName);
                    const propertyType = normalizePropertyType(listing.type || 'Property');
                    const title = escHtml(listing.title || `${propertyType} in ${cityName}`);
                    const listingUrl = `/property-details.html?id=${encodeURIComponent(String(listing.id))}`;
                    const intentLabel = listing.intent === 'Rent' ? 'Rent' : 'Sale';

                    return `
                      <article data-home-listing data-href="${escHtml(listingUrl)}" data-listing-card data-listing-id="${listingId}"
                        role="link" tabindex="0" aria-label="View listing: ${title}"
                        style="animation-delay:${Math.min(cardIndex * 35, 210)}ms"
                        class="home-listing-card group min-w-0 cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-slate-900">
                        <div class="relative aspect-square overflow-hidden rounded-[18px] bg-slate-100">
                          <img loading="lazy" src="${escHtml(listing.img || MEDIA_PLACEHOLDER)}"
                            onerror="this.onerror=null;this.src='${MEDIA_PLACEHOLDER}'"
                            alt="${title}" class="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]">
                          ${listingAgeBadgeMarkup(listing.created_at)}
                          <button type="button" data-wishlist-button data-listing-id="${listingId}" aria-pressed="false"
                            aria-label="Add to wishlist" class="absolute right-3 top-3 z-10 flex h-9 w-9 items-center justify-center rounded-full bg-white/95 text-slate-400 shadow-md transition-colors hover:text-rose-500">
                            <span class="material-symbols-outlined text-[20px]">favorite</span>
                          </button>
                        </div>
                        <div class="pt-2">
                          <h3 title="${title}" class="truncate text-sm font-semibold text-slate-900">${title}</h3>
                          <div class="mt-1 flex items-center justify-between gap-2">
                            <span title="${city}" class="truncate text-xs text-slate-500">${city}</span>
                            <span class="shrink-0 text-xs font-semibold text-slate-900">${formatListingPrice(listing.price, listing.intent, { html: true })}</span>
                          </div>
                          <p class="mt-1 truncate text-[11px] text-slate-500">${escHtml(propertyType)} · For ${intentLabel}</p>
                          <div class="mt-1 min-h-5">${listingAvailabilityMarkup(listing)}</div>
                          <div class="mt-1 flex items-center gap-2 text-[10px] font-medium text-slate-500">
                            <span>${formatBhk(listing.beds)}</span><span aria-hidden="true">·</span>
                            <span>${listing.baths ?? '—'} bath${Number(listing.baths) === 1 ? '' : 's'}</span><span aria-hidden="true">·</span>
                            <span>${(Number(listing.sqft) || 0).toLocaleString()} sqft</span>
                          </div>
                        </div>
                      </article>`;
                }).join('');

                return `
                  <section data-home-category aria-labelledby="${railId}-title">
                    <div class="mb-4 flex items-center justify-between gap-4">
                      <div class="min-w-0">
                        <h2 id="${railId}-title" class="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">${escHtml(section.title)}</h2>
                        <p class="mt-1 text-xs text-slate-500 sm:text-sm">${escHtml(section.description)}</p>
                      </div>
                      <div class="flex shrink-0 items-center gap-2">
                        <a href="${allLink}" class="hidden items-center gap-1 text-[10px] font-bold uppercase tracking-widest text-slate-500 transition-colors hover:text-slate-900 sm:inline-flex">
                          View all <span class="material-symbols-outlined text-[14px]">arrow_forward</span>
                        </a>
                        <button type="button" data-home-rail-control="-1" data-home-rail-id="${railId}" aria-label="Scroll ${escHtml(section.title)} left"
                          class="home-listing-arrow flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 shadow-sm transition-colors hover:bg-slate-50 disabled:cursor-not-allowed">
                          <span class="material-symbols-outlined text-lg">chevron_left</span>
                        </button>
                        <button type="button" data-home-rail-control="1" data-home-rail-id="${railId}" aria-label="Scroll ${escHtml(section.title)} right"
                          class="home-listing-arrow flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 shadow-sm transition-colors hover:bg-slate-50 disabled:cursor-not-allowed">
                          <span class="material-symbols-outlined text-lg">chevron_right</span>
                        </button>
                      </div>
                    </div>
                    <div id="${railId}" class="home-listing-rail" role="region" aria-label="${escHtml(section.title)} listings" tabindex="0">${cards}</div>
                  </section>`;
            }).join('');
            homePropertyRails.setAttribute('aria-busy', 'false');

            homePropertyRails.querySelectorAll('[data-home-listing]').forEach(card => {
                const openListing = () => {
                    window.location.href = card.dataset.href;
                };
                card.addEventListener('click', event => {
                    if (event.target.closest('button, a')) return;
                    openListing();
                });
                card.addEventListener('keydown', event => {
                    if (event.target !== card || (event.key !== 'Enter' && event.key !== ' ')) return;
                    event.preventDefault();
                    openListing();
                });
            });

            const updateRailControls = rail => {
                const maxScroll = rail.scrollWidth - rail.clientWidth;
                const section = rail.closest('[data-home-category]');
                section.querySelectorAll('[data-home-rail-control]').forEach(button => {
                    const direction = Number(button.dataset.homeRailControl);
                    button.disabled = direction < 0
                        ? rail.scrollLeft <= 1
                        : maxScroll <= 1 || rail.scrollLeft >= maxScroll - 1;
                });
            };
            homePropertyRails.querySelectorAll('.home-listing-rail').forEach(rail => {
                rail.addEventListener('scroll', () => updateRailControls(rail), { passive: true });
                updateRailControls(rail);
            });
            const railAnimations = new WeakMap();
            homePropertyRails.querySelectorAll('[data-home-rail-control]').forEach(button => {
                const rail = document.getElementById(button.dataset.homeRailId);
                button.addEventListener('click', () => {
                    if (!rail) return;
                    const direction = Number(button.dataset.homeRailControl);
                    const distance = Math.max(rail.clientWidth * 0.8, 300);
                    const start = rail.scrollLeft;
                    const target = Math.max(0, Math.min(
                        rail.scrollWidth - rail.clientWidth,
                        start + direction * distance
                    ));
                    if (target === start) return;

                    const activeAnimation = railAnimations.get(rail);
                    if (activeAnimation) cancelAnimationFrame(activeAnimation.frame);
                    const originalScrollBehavior = activeAnimation
                        ? activeAnimation.originalScrollBehavior
                        : rail.style.scrollBehavior;
                    rail.style.scrollBehavior = 'auto';

                    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                        rail.scrollLeft = target;
                        rail.style.scrollBehavior = originalScrollBehavior;
                        railAnimations.delete(rail);
                        return;
                    }

                    const startedAt = performance.now();
                    const animation = { frame: 0, originalScrollBehavior };
                    const animateScroll = () => {
                        const progress = Math.max(0, Math.min((performance.now() - startedAt) / 320, 1));
                        const easedProgress = 1 - Math.pow(1 - progress, 3);
                        rail.scrollLeft = start + (target - start) * easedProgress;
                        if (progress < 1) {
                            animation.frame = requestAnimationFrame(animateScroll);
                        } else {
                            rail.style.scrollBehavior = originalScrollBehavior;
                            railAnimations.delete(rail);
                        }
                    };
                    animation.frame = requestAnimationFrame(animateScroll);
                    railAnimations.set(rail, animation);
                });
            });
            if (window.refreshWishlistUI) window.refreshWishlistUI();
        }
    }
}

async function initBuyerListingsPage() {
    const propertyGrid = document.getElementById('property-grid');
    if (!propertyGrid) return;

    // ── [Fetch & Render from Supabase] ──
    const urlParams = new URLSearchParams(window.location.search);
    const brokerId = urlParams.get('brokerId');
    const intent = urlParams.get('intent');
    const cityFilter = urlParams.get('city');
    let activeIntent = intent?.toLowerCase() === 'all' || (cityFilter && !intent)
        ? 'all'
        : (intent || 'Rent').toLowerCase() === 'buy' ? 'Buy' : 'Rent';

    let listings = (await getListings()).filter(isBuyerVisibleListing);
    if (cityFilter) listings = listings.filter(listing => getListingCity(listing.location) === cityFilter);

    if (brokerId) {
        listings = listings.filter(l => l.broker_id === brokerId);
    }
    const availabilityFilter = document.getElementById('available-from-filter');
    const availabilityNote = document.getElementById('available-from-note');
    const hasAvailabilityDates = listings.some(listing => typeof listing.available_from === 'string' && !Number.isNaN(Date.parse(listing.available_from)));
    if (availabilityFilter) availabilityFilter.disabled = !hasAvailabilityDates;
    if (availabilityNote && hasAvailabilityDates) availabilityNote.classList.add('hidden');

    // Listing cards need their cover image as well as the listing row. Photos
    // are stored in listing_media, so populate the card image from the same
    // records used by the property detail gallery.
    if (listings.length) {
        try {
            const { data: mediaRows, error } = await supabase
                .from('listing_media')
                .select('listing_id, url, thumbnail_url, media_type, is_cover, sort_order')
                .in('listing_id', listings.map(listing => listing.id))
                .order('sort_order', { ascending: true });
            if (error) throw error;

            const imageByListing = new Map();
            (mediaRows || []).filter(media => media.media_type?.toLowerCase() !== 'video').forEach(media => {
                const current = imageByListing.get(media.listing_id);
                if (!current || media.is_cover) {
                    imageByListing.set(media.listing_id, media.thumbnail_url || media.url);
                }
            });

            const toPropertyImageUrl = source => {
                if (source && typeof source === 'object') source = source.url || source.src || source.path;
                if (typeof source !== 'string' || !source.trim()) return null;
                source = source.trim();
                if (/^(https?:|data:|blob:|\/)/i.test(source)) return source;
                return supabase.storage.from('properties').getPublicUrl(source).data.publicUrl;
            };

            listings = listings.map(listing => ({
                ...listing,
                img: [listing.img, listing.thumbnail_url, listing.image_url, listing.cover_image,
                    listing.image, listing.photo_url,
                    ...(Array.isArray(listing.images) ? listing.images : []),
                    ...(Array.isArray(listing.photos) ? listing.photos : []),
                    imageByListing.get(listing.id)]
                    .map(toPropertyImageUrl).find(Boolean) || null
            }));
        } catch (error) {
            console.warn('Could not load property card images:', error);
        }
    }
    
    propertyGrid.innerHTML = listings.map(l => `
        <div class="group cursor-pointer property-card bg-white rounded-3xl border border-slate-200 hover:shadow-xl overflow-hidden transition-all duration-300" 
             data-id="${l.id}" data-title="${escHtml(l.title)}" data-location="${escHtml(l.location)}" 
             data-type="${escHtml(l.type || '')}" data-beds="${l.beds}" data-baths="${l.baths}" data-price="${l.price}" data-date="${l.created_at}" data-available-from="${escHtml(l.available_from || '')}" data-intent="${escHtml(l.intent || '')}">
          <div class="aspect-[16/9] overflow-hidden relative bg-slate-100">
            <img loading="lazy" src="${escHtml(l.img || MEDIA_PLACEHOLDER)}" onerror="this.onerror=null;this.src='${MEDIA_PLACEHOLDER}'" alt="${escHtml(l.title || 'Property listing')}" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700">
              ${listingAgeBadgeMarkup(l.created_at)}
            <button aria-label="Save Property" class="save-property-btn absolute top-4 right-4 w-9 h-9 flex items-center justify-center bg-white/90 backdrop-blur rounded-full shadow text-slate-400 hover:text-error transition-colors" data-wishlist-button data-listing-id="${l.id}">
              <span class="material-symbols-outlined text-[20px]">favorite</span>
            </button>
            <button aria-label="Share Property" class="share-property-btn absolute top-4 right-[52px] w-9 h-9 flex items-center justify-center bg-white/90 backdrop-blur rounded-full shadow text-slate-400 hover:text-blue-500 transition-colors z-10" onclick="event.stopPropagation();">
              <span class="material-symbols-outlined text-[20px]">share</span>
            </button>
            <button aria-label="Report Property" class="report-property-btn absolute top-4 right-[100px] w-9 h-9 flex items-center justify-center bg-white/90 backdrop-blur rounded-full shadow text-slate-400 hover:text-red-500 transition-colors z-10" onclick="event.stopPropagation(); window.openReportModal('listing', '${l.id}', '${escHtml(l.title)}');">
              <span class="material-symbols-outlined text-[20px]">flag</span>
            </button>
          </div>
          <div class="p-5">
            <div class="mb-1">
              <h3 class="text-xl font-black text-slate-900">${formatListingPrice(l.price, l.intent, { html: true })}</h3>
              <p class="mt-1 text-xs font-semibold text-slate-500">${escHtml(normalizePropertyType(l.type || 'Property'))} <span class="font-medium text-slate-400">· For ${l.intent === 'Rent' ? 'Rent' : 'Sale'}</span></p>
            </div>
            <div class="mb-3 flex flex-wrap items-center gap-2">${listingAvailabilityMarkup(l)}</div>
            <p class="text-slate-500 text-sm font-medium mb-4 truncate">${escHtml(l.title)}, ${escHtml(l.location)}</p>
            <div class="flex flex-wrap items-center gap-y-2 gap-x-4 text-slate-400">
              <div class="flex items-center gap-1.5"><span class="material-symbols-outlined text-[18px]">bed</span><span class="text-xs font-black text-slate-900">${formatBhk(l.beds)}</span></div>
              <div class="flex items-center gap-1.5"><span class="material-symbols-outlined text-[18px]">bathtub</span><span class="text-xs font-black text-slate-900">${l.baths}</span></div>
              <div class="flex items-center gap-1.5"><span class="material-symbols-outlined text-[18px]">square_foot</span><span class="text-xs font-black text-slate-900">${(l.sqft || 0).toLocaleString()} <span class="font-normal text-slate-400">sqft</span></span></div>
            </div>
            <div class="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between">
              <span class="text-[10px] font-bold text-slate-400 uppercase tracking-widest flex items-center gap-1">
                <span class="material-symbols-outlined text-[14px]">schedule</span> Listed ${listingAge(l.created_at).date}
              </span>
            </div>
          </div>
        </div>
    `).join('');

    // ── [Data Initialization] ──
    let savedProperties = await getWishlistIds();

    const cards = Array.from(document.querySelectorAll('.property-card'));
    const countText = document.getElementById('listings-count-text');
    const pagination = document.getElementById('property-pagination');
    const paginationPages = pagination?.querySelector('[data-pagination-pages]');
    const pageSize = 12;
    let currentPage = 1;
    let filteredCards = [...cards];

    const renderPagination = () => {
        if (!pagination || !paginationPages) return;
        const pageCount = Math.ceil(filteredCards.length / pageSize);
        pagination.hidden = pageCount <= 1;
        pagination.style.display = pageCount <= 1 ? 'none' : 'flex';
        paginationPages.innerHTML = Array.from({ length: pageCount }, (_, index) => {
            const page = index + 1;
            const active = page === currentPage;
            return `<button type="button" data-pagination-page="${page}" aria-label="Page ${page}" aria-current="${active ? 'page' : 'false'}" class="flex h-11 min-w-11 items-center justify-center rounded-full px-3 text-sm font-bold transition-all ${active ? 'bg-slate-900 text-white' : 'border border-slate-200 text-slate-600 hover:border-slate-900 hover:text-slate-900'}">${page}</button>`;
        }).join('');
        const previous = pagination.querySelector('[data-pagination-prev]');
        const next = pagination.querySelector('[data-pagination-next]');
        if (previous) previous.disabled = currentPage <= 1;
        if (next) next.disabled = currentPage >= pageCount;
    };

    // ── [Helper: Update Visible Count] ──
    const updateCount = () => {
        const total = filteredCards.length;
        const start = total ? (currentPage - 1) * pageSize + 1 : 0;
        const end = Math.min(currentPage * pageSize, total);
        if (countText) countText.textContent = total ? `Showing ${start}–${end} of ${total} listings` : 'No listings match your filters';
    };

    // ── [Helper: Load Saved State] ──
    const syncSavedHearts = () => {
        cards.forEach(card => {
            const id = card.dataset.id;
            const btn = card.querySelector('.save-property-btn');
            const icon = btn?.querySelector('.material-symbols-outlined');
            if (savedProperties.includes(id)) {
                if (icon) icon.style.fontVariationSettings = "'FILL' 1";
                btn?.classList.add('text-error');
            } else {
                if (icon) icon.style.fontVariationSettings = "'FILL' 0";
                btn?.classList.remove('text-error');
            }
        });
    };
    syncSavedHearts();
    window.projectWishlistIds = savedProperties;
    if (window.refreshWishlistUI) window.refreshWishlistUI({ refresh: false });

    // ── [Search & Filter Logic] ──
    const applyFilters = () => {
        currentPage = 1;
        const query = document.getElementById('listing-search-input')?.value.toLowerCase() || '';
        const selectedTypes = Array.from(document.querySelectorAll('input[name="type"]:checked')).map(i => i.value);
        const minPrice = parseFloat(document.getElementById('price-min')?.value) || 0;
        const maxPrice = parseFloat(document.getElementById('price-max')?.value) || Infinity;
        
        const activeBeds = document.querySelector('button[data-filter="beds"].bg-primary')?.dataset.value || 0;
        const activeBaths = document.querySelector('button[data-filter="baths"].bg-primary')?.dataset.value || 0;
        const recentDays = Number(document.getElementById('recent-listings-filter')?.value || 0);
        const availableFrom = document.getElementById('available-from-filter')?.value || '';
        const recentCutoff = recentDays ? Date.now() - recentDays * 86400000 : 0;

        filteredCards = cards.filter(card => {
            const title = card.dataset.title.toLowerCase();
            const location = card.dataset.location.toLowerCase();
            const type = card.dataset.type;
            const beds = parseFloat(card.dataset.beds);
            const baths = parseFloat(card.dataset.baths);
            const price = parseFloat(card.dataset.price);

            const matchesIntent = activeIntent === 'all' || String(card.dataset.intent || '').toLowerCase() === activeIntent.toLowerCase();
            const matchesSearch = !query || title.includes(query) || location.includes(query);
            const matchesType = selectedTypes.length === 0 || selectedTypes.includes(type);
            const matchesBeds = beds >= parseFloat(activeBeds);
            const matchesBaths = baths >= parseFloat(activeBaths);
            const matchesPrice = price >= minPrice && price <= maxPrice;
            const matchesRecent = !recentDays || Date.parse(card.dataset.date || '') >= recentCutoff;
            const matchesAvailability = !availableFrom || (card.dataset.availableFrom && card.dataset.availableFrom >= availableFrom);

            return matchesIntent && matchesSearch && matchesType && matchesBeds && matchesBaths && matchesPrice && matchesRecent && matchesAvailability;
        });
        currentPage = Math.min(currentPage, Math.max(1, Math.ceil(filteredCards.length / pageSize)));
        const visibleCards = new Set(filteredCards.slice((currentPage - 1) * pageSize, currentPage * pageSize));
        cards.forEach(card => { card.style.display = visibleCards.has(card) ? '' : 'none'; });
        updateCount();
        renderPagination();
    };

    // ── [Sort Logic] ──
    const sortCards = () => {
        const sortVal = document.getElementById('sort-dropdown')?.value;
        const sortedCards = [...cards].sort((a, b) => {
            if (sortVal === 'price-low') return parseFloat(a.dataset.price) - parseFloat(b.dataset.price);
            if (sortVal === 'price-high') return parseFloat(b.dataset.price) - parseFloat(a.dataset.price);
            if (sortVal === 'newest' || sortVal === 'recommended') return new Date(b.dataset.date) - new Date(a.dataset.date);
            return 0; // recommended/default
        });
        
        if (propertyGrid) {
            propertyGrid.innerHTML = '';
            sortedCards.forEach(c => propertyGrid.appendChild(c));
            cards.splice(0, cards.length, ...sortedCards);
        }
        currentPage = 1;
        applyFilters();
    };

    // ── [Event Listeners] ──
    document.getElementById('find-homes-btn')?.addEventListener('click', applyFilters);
    document.getElementById('listing-search-input')?.addEventListener('keyup', (e) => {
        if (e.key === 'Enter') applyFilters();
    });

    document.querySelectorAll('input[name="type"], #price-min, #price-max, #recent-listings-filter, #available-from-filter').forEach(el => {
        el.addEventListener('change', () => {
            if (!document.getElementById('property-filters')?.classList.contains('mobile-open')) applyFilters();
        });
    });

    // Allow Enter key on price inputs to trigger filter
    ['price-min', 'price-max'].forEach(id => {
        document.getElementById(id)?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') applyFilters();
        });
    });

    document.querySelectorAll('button[data-filter]').forEach(btn => {
        btn.addEventListener('click', () => {
            const filterType = btn.dataset.filter;
            document.querySelectorAll(`button[data-filter="${filterType}"]`).forEach(b => {
                b.classList.remove('bg-primary', 'text-on-primary');
            });
            btn.classList.add('bg-primary', 'text-on-primary');
            if (!document.getElementById('property-filters')?.classList.contains('mobile-open')) applyFilters();
        });
    });

    document.getElementById('clear-all-filters')?.addEventListener('click', () => {
        document.getElementById('listing-search-input').value = '';
        document.querySelectorAll('input[name="type"]').forEach(i => i.checked = false);
        document.getElementById('price-min').value = '';
        document.getElementById('price-max').value = '';
        if (document.getElementById('recent-listings-filter')) document.getElementById('recent-listings-filter').value = '0';
        if (document.getElementById('available-from-filter')) document.getElementById('available-from-filter').value = '';
        document.querySelectorAll('button[data-filter]').forEach(b => b.classList.remove('bg-primary', 'text-on-primary'));
        applyFilters();
        showToast('All filters cleared.');
    });

    document.getElementById('sort-dropdown')?.addEventListener('change', sortCards);

    const intentButtons = Array.from(document.querySelectorAll('.intent-option'));
    const setListingIntent = (nextIntent) => {
        activeIntent = nextIntent;
        intentButtons.forEach(button => {
            const selected = button.dataset.intent === activeIntent;
            button.classList.toggle('is-active', selected);
            button.setAttribute('aria-pressed', String(selected));
        });
        applyFilters();
        const nextUrl = new URL(window.location.href);
        nextUrl.searchParams.set('intent', activeIntent);
        window.history.replaceState({}, '', nextUrl);
    };
    intentButtons.forEach(button => button.addEventListener('click', () => setListingIntent(button.dataset.intent)));
    setListingIntent(activeIntent);

    // ── [Grid/List Toggle] ──
    const gridBtn = document.getElementById('view-grid');
    const listBtn = document.getElementById('view-list');
    if (gridBtn && listBtn && propertyGrid) {
        gridBtn.onclick = () => {
            propertyGrid.className = 'grid grid-cols-1 md:grid-cols-2 gap-10';
            gridBtn.classList.add('bg-white', 'shadow-sm', 'text-primary');
            listBtn.classList.remove('bg-white', 'shadow-sm', 'text-primary');
            cards.forEach(c => c.classList.remove('flex', 'gap-6', 'items-center'));
            showToast('Switched to Grid View');
        };
        listBtn.onclick = () => {
            propertyGrid.className = 'grid grid-cols-1 gap-8';
            listBtn.classList.add('bg-white', 'shadow-sm', 'text-primary');
            gridBtn.classList.remove('bg-white', 'shadow-sm', 'text-primary');
            cards.forEach(c => c.classList.add('flex', 'gap-6', 'items-center'));
            showToast('Switched to List View');
        };
    }

    // ── [Card Interactions] ──
    cards.forEach(card => {
        card.addEventListener('click', (e) => {
            if (e.target.closest('.save-property-btn')) return;
            if (e.target.closest('.report-property-btn')) return;
            if (e.target.closest('.share-property-btn')) {
                const url = window.location.origin + '/property-details.html?id=' + (card.dataset.id || '');
                navigator.clipboard.writeText(url).then(() => {
                    showToast('Link copied to clipboard!');
                }).catch(() => {
                    showToast('Failed to copy link.');
                });
                return;
            }
            navigateTo(`property-details.html?id=${card.dataset.id}`);
        });

        const saveBtn = card.querySelector('.save-property-btn');
        saveBtn?.addEventListener('click', async (e) => {
            e.stopPropagation();
            const id = card.dataset.id;
            const shouldSave = !savedProperties.map(String).includes(String(id));
            try {
                savedProperties = await setWishlistListing(id, shouldSave);
                syncSavedHearts();
                showToast(shouldSave ? 'Added to your wishlist.' : 'Removed from your wishlist.');
            } catch (error) {
                showToast(error.code === 'AUTH_REQUIRED' ? error.message : 'Unable to update your wishlist.', true);
            }
        });
    });

    // ── [Pagination] ──
    pagination?.addEventListener('click', event => {
        const pageButton = event.target.closest('[data-pagination-page]');
        const previous = event.target.closest('[data-pagination-prev]');
        const next = event.target.closest('[data-pagination-next]');
        if (pageButton) currentPage = Number(pageButton.dataset.paginationPage);
        else if (previous) currentPage = Math.max(1, currentPage - 1);
        else if (next) currentPage = Math.min(Math.ceil(filteredCards.length / pageSize), currentPage + 1);
        else return;

        const visibleCards = new Set(filteredCards.slice((currentPage - 1) * pageSize, currentPage * pageSize));
        cards.forEach(card => { card.style.display = visibleCards.has(card) ? '' : 'none'; });
        updateCount();
        renderPagination();
        propertyGrid?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    // Handle initial search & filters from URL
    const q = urlParams.get('q');
    const minPrice = urlParams.get('minPrice');
    const maxPrice = urlParams.get('maxPrice');
    const typeParam = urlParams.get('type');
    const beds = urlParams.get('beds');
    const baths = urlParams.get('baths');
    const recentDays = urlParams.get('recentDays');
    const availableFrom = urlParams.get('availableFrom');

    let shouldApply = false;

    if (q) {
        const input = document.getElementById('listing-search-input');
        if (input) {
            input.value = q;
            shouldApply = true;
        }
    }
    if (minPrice) {
        const input = document.getElementById('price-min');
        if (input) {
            input.value = minPrice;
            shouldApply = true;
        }
    }
    if (maxPrice) {
        const input = document.getElementById('price-max');
        if (input) {
            input.value = maxPrice;
            shouldApply = true;
        }
    }
    if (typeParam) {
        const types = typeParam.split(',').map(normalizePropertyType);
        document.querySelectorAll('input[name="type"]').forEach(checkbox => {
            if (types.includes(checkbox.value)) {
                checkbox.checked = true;
                shouldApply = true;
            }
        });
    }
    if (beds) {
        const btn = document.querySelector(`button[data-filter="beds"][data-value="${beds}"]`);
        if (btn) {
            document.querySelectorAll('button[data-filter="beds"]').forEach(b => {
                b.classList.remove('bg-primary', 'text-on-primary');
            });
            btn.classList.add('bg-primary', 'text-on-primary');
            shouldApply = true;
        }
    }
    if (baths) {
        const btn = document.querySelector(`button[data-filter="baths"][data-value="${baths}"]`);
        if (btn) {
            document.querySelectorAll('button[data-filter="baths"]').forEach(b => {
                b.classList.remove('bg-primary', 'text-on-primary');
            });
            btn.classList.add('bg-primary', 'text-on-primary');
            shouldApply = true;
        }
    }
    if (recentDays && document.getElementById('recent-listings-filter')) {
        document.getElementById('recent-listings-filter').value = recentDays;
        shouldApply = true;
    }
    if (availableFrom && availabilityFilter && hasAvailabilityDates) {
        availabilityFilter.value = availableFrom;
        shouldApply = true;
    }
    if (shouldApply || brokerId || intent || activeIntent) {
        applyFilters();
    }
}

function formatMapPrice(price, intent) {
    return formatListingPrice(price, intent);
}

async function initBuyerSearchPage() {
    console.log('Initializing Search Page with Supabase and Leaflet...');
    const searchInput = document.getElementById('search-page-location');
    const searchBtn = document.getElementById('search-page-btn');
    const resultsContainer = document.getElementById('search-page-results');
    const gridContainer = document.getElementById('search-listings-grid');
    const countEl = document.getElementById('search-results-count');
    const titleEl = document.getElementById('search-results-title');
    const priceBtn = document.getElementById('price-filter-btn');
    const pricePopover = document.getElementById('price-filter-popover');
    const pricePopoverParent = pricePopover?.parentElement;
    const pricePopoverNextSibling = pricePopover?.nextSibling;
    const applyPriceBtn = document.getElementById('apply-price-filter');
    const resetPriceBtn = document.getElementById('reset-price-filter');
    const priceRange = document.getElementById('search-price-range');
    const priceRangeValue = document.getElementById('price-range-value');
    const priceLabel = document.getElementById('price-filter-label');

    const urlParams = new URLSearchParams(window.location.search);
    const qParam = urlParams.get('q') || '';
    const typeParam = urlParams.get('type') || '';
    const latParam = urlParams.get('lat');
    const lngParam = urlParams.get('lng');

    let currentQuery = qParam;
    let activeIntent = ['Buy', 'Rent'].includes(urlParams.get('intent')) ? urlParams.get('intent') : 'all';
    const validTypes = new Set(PROPERTY_TYPE_OPTIONS);
    let activeTypes = typeParam.split(',').map(type => normalizePropertyType(type.trim())).filter(type => validTypes.has(type));
    let priceMin = Number.isFinite(Number(urlParams.get('priceMin'))) && urlParams.has('priceMin') ? Number(urlParams.get('priceMin')) : 0;
    let priceMax = Number.isFinite(Number(urlParams.get('priceMax'))) && urlParams.has('priceMax') ? Number(urlParams.get('priceMax')) : 50;
    let bedsMin = Number(urlParams.get('beds')) || 0;
    let bathsMin = Number(urlParams.get('baths')) || 0;
    let recentDays = Number(urlParams.get('recentDays')) || 0;
    let availableFrom = urlParams.get('availableFrom') || '';
    let sortMode = urlParams.get('sort') || 'newest';

    if (searchInput && qParam) {
        searchInput.value = qParam;
    }
    if (activeTypes.length) {
        document.querySelectorAll('.type-pill').forEach(button => {
            const active = activeTypes.includes(button.dataset.type);
            button.classList.toggle('active', active);
            button.classList.toggle('bg-slate-900', active);
            button.classList.toggle('text-white', active);
            button.classList.toggle('border-slate-300', active);
            button.classList.toggle('border-slate-200', !active);
            button.classList.toggle('text-slate-600', !active);
        });
    }
    document.querySelectorAll('.search-filter-type').forEach(input => {
        input.checked = activeTypes.includes(normalizePropertyType(input.value));
    });
    const initialIntentOption = document.querySelector(`[data-search-filter-group="intent"][data-value="${activeIntent}"]`);
    if (initialIntentOption) {
        document.querySelectorAll('[data-search-filter-group="intent"]').forEach(option => option.setAttribute('aria-pressed', String(option === initialIntentOption)));
    }
    document.querySelectorAll('[data-search-filter-group="beds"], [data-search-filter-group="baths"]').forEach(button => {
        const active = Number(button.dataset.value) === (button.dataset.searchFilterGroup === 'beds' ? bedsMin : bathsMin);
        button.setAttribute('aria-pressed', String(active && Number(button.dataset.value) > 0));
    });
    const filterPriceMinInput = document.getElementById('search-filter-price-min');
    const filterPriceMaxInput = document.getElementById('search-filter-price-max');
    const filterSortInput = document.getElementById('search-filter-sort');
    if (urlParams.has('priceMin') && filterPriceMinInput) filterPriceMinInput.value = String(priceMin);
    if (urlParams.has('priceMax') && filterPriceMaxInput) filterPriceMaxInput.value = String(priceMax);
    if (filterSortInput && ['newest', 'price-low', 'price-high'].includes(sortMode)) filterSortInput.value = sortMode;
    const filterRecentInput = document.getElementById('search-filter-recent');
    const filterAvailableFromInput = document.getElementById('search-filter-available-from');
    if (filterRecentInput) filterRecentInput.value = String(recentDays);
    if (filterAvailableFromInput && availableFrom) filterAvailableFromInput.value = availableFrom;

    const mapContainer = document.getElementById('search-map');
    if (!mapContainer || typeof L === 'undefined') return;

    let center = [19.0760, 72.8777]; // Default Mumbai
    let zoom = 12;

    if (latParam && lngParam) {
        center = [parseFloat(latParam), parseFloat(lngParam)];
        zoom = 14;
    }

    const map = L.map('search-map', {
        center: center,
        zoom: zoom,
        zoomControl: false
    });

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors | Dhundo',
        maxZoom: 19
    }).addTo(map);

    const mapSizeObserver = new ResizeObserver(() => map.invalidateSize({ pan: false }));
    mapSizeObserver.observe(mapContainer);
    let radiusSelectionCenter = null;
    attachMapRadiusSelection(map, {
        onSelect(center) {
            radiusSelectionCenter = center;
            renderMapAndListings();
        }
    });

    function resolveCoords(l) {
        const lat = Number.parseFloat(l.lat);
        const lng = Number.parseFloat(l.lng);
        return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
    }

    // Fetch active listings from Supabase
    let rawListings = (await getListings()).filter(isBuyerVisibleListing);
    const hasAvailabilityDates = rawListings.some(listing => typeof listing.available_from === 'string' && !Number.isNaN(Date.parse(listing.available_from)));
    if (filterAvailableFromInput) filterAvailableFromInput.disabled = !hasAvailabilityDates;
    if (hasAvailabilityDates) document.getElementById('search-filter-availability-note')?.classList.add('hidden');
    else {
        availableFrom = '';
        if (filterAvailableFromInput) filterAvailableFromInput.value = '';
    }

    // Listing photos are stored in listing_media, while older listings may still
    // keep their cover URL directly on the listing row.
    if (rawListings.length && typeof supabase !== 'undefined') {
        try {
            const { data: mediaRows } = await supabase
                .from('listing_media')
                .select('listing_id, url, thumbnail_url, media_type, is_cover, sort_order')
                .in('listing_id', rawListings.map(listing => listing.id))
                .order('sort_order', { ascending: true });
            const imageByListing = new Map();
            (mediaRows || []).filter(media => media.media_type?.toLowerCase() !== 'video').forEach(media => {
                const current = imageByListing.get(media.listing_id);
                if (!current || media.is_cover) imageByListing.set(media.listing_id, media.thumbnail_url || media.url);
            });
            const toPropertyImageUrl = (source) => {
                if (source && typeof source === 'object') source = source.url || source.src || source.path;
                if (typeof source !== 'string' || !source.trim()) return null;
                source = source.trim();
                if (/^(https?:|data:|blob:|\/)/i.test(source)) return source;
                return supabase.storage.from('properties').getPublicUrl(source).data.publicUrl;
            };
            rawListings = rawListings.map(listing => ({
                ...listing,
                img: [listing.img, listing.thumbnail_url, listing.image_url, listing.cover_image, listing.image, listing.photo_url,
                    ...(Array.isArray(listing.images) ? listing.images : []),
                    ...(Array.isArray(listing.photos) ? listing.photos : []), imageByListing.get(listing.id)]
                    .map(toPropertyImageUrl).find(Boolean) || null
            }));
        } catch (error) {
            console.warn('Could not load listing thumbnails:', error);
        }
    }

    const listingsWithoutCoordinates = rawListings.filter(listing => !resolveCoords(listing)).length;
    let markersData = rawListings.flatMap(l => {
        const coords = resolveCoords(l);
        return coords ? [{ ...l, priceNum: parseFloat(l.price) || 0, lat: coords.lat, lng: coords.lng }] : [];
    });

    let mapMarkers = [];
    let activeCardId = null;

    function formatCardPrice(price, intent) {
        return formatListingPrice(price, intent, { html: true });
    }

    function formatPinPrice(price, intent) {
        return formatListingPriceValue(price, intent, { compact: true });
    }

    function getFilteredListings() {
        return markersData.filter(l => {
            if (radiusSelectionCenter && distanceInMeters(radiusSelectionCenter, l) > 5000) return false;
            if (activeIntent !== 'all' && l.intent !== activeIntent) return false;
            if (activeTypes.length && !activeTypes.includes(l.type)) return false;
            if (Number(l.beds || 0) < bedsMin) return false;
            if (Number(l.baths || 0) < bathsMin) return false;
            const listedAt = Date.parse(l.created_at || '');
            if (recentDays && (!Number.isFinite(listedAt) || listedAt < Date.now() - recentDays * 86400000)) return false;
            if (availableFrom && (!l.available_from || l.available_from < availableFrom)) return false;
            if (l.intent !== 'Rent') {
                if (priceMin !== null && !isNaN(priceMin) && l.priceNum < priceMin) return false;
                if (priceMax !== null && !isNaN(priceMax) && l.priceNum > priceMax) return false;
            }
            return true;
        }).sort((a, b) => {
            if (sortMode === 'price-low') return a.priceNum - b.priceNum;
            if (sortMode === 'price-high') return b.priceNum - a.priceNum;
            return new Date(b.created_at || 0) - new Date(a.created_at || 0);
        });
    }

    function renderListingCards(filtered) {
        if (!gridContainer) return;

        if (filtered.length === 0) {
            const missingCoordinatesNote = listingsWithoutCoordinates
                ? `<p class="text-xs text-slate-400">${listingsWithoutCoordinates} listing${listingsWithoutCoordinates === 1 ? ' is' : 's are'} missing map coordinates and can’t be placed in this area.</p>`
                : '';
            gridContainer.innerHTML = `
                <div class="col-span-full py-16 text-center text-slate-500 space-y-3">
                    <span class="material-symbols-outlined text-[48px] text-slate-300">search_off</span>
                    <p class="text-base font-bold text-slate-700">No properties match your search criteria</p>
                    <p class="text-xs text-slate-400">Try adjusting your filters or map area.</p>
                    ${missingCoordinatesNote}
                </div>`;
            return;
        }

        gridContainer.innerHTML = filtered.map(l => {
            const isSaved = false;
            const isRent = l.intent === 'Rent';
            return `
            <div id="search-card-${l.id}" class="search-card cursor-pointer bg-white rounded-3xl border border-slate-200 hover:border-slate-400 hover:shadow-xl transition-all duration-300 overflow-hidden flex flex-col group" onclick="window.location.href='property-details.html?id=${l.id}'" onmouseenter="window.hoverSearchCard(${l.id})" onmouseleave="window.unhoverSearchCard(${l.id})">
              <div class="aspect-[4/3] overflow-hidden relative bg-slate-100">
                <img loading="lazy" src="${l.img || 'https://6ac22fbfae1f22aea6d0b3de.imgix.net/A-clean,-modern-living-room-inside-a-typical-Gurgaon-Sector-builder-floor-461740.png'}" onerror="this.onerror=null;this.src='https://images.unsplash.com/photo-1560448204-e02f11c3d0e2?auto=format&fit=crop&w=800&q=80'" alt="${escHtml(l.title || 'Property listing')}" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500">
                ${listingAgeBadgeMarkup(l.created_at)}
                <div class="absolute top-3 right-3 bg-slate-900/80 backdrop-blur text-white px-2.5 py-1 rounded-full text-[10px] font-bold flex items-center gap-1"><span class="material-symbols-outlined text-[12px] text-amber-400" style="font-variation-settings: 'FILL' 1;">star</span> 5.0</div>
                <div class="absolute bottom-3 right-3 flex items-center gap-2">
                  <button class="w-8 h-8 rounded-full bg-white/90 backdrop-blur text-slate-400 hover:text-red-500 flex items-center justify-center shadow-md transition-colors" onclick="event.stopPropagation(); window.openReportModal('listing', ${l.id}, '${escHtml(l.title || '')}');" title="Report Listing"><span class="material-symbols-outlined text-[18px]">flag</span></button>
                  <button type="button" data-wishlist-button data-listing-id="${l.id}" aria-pressed="false" class="w-8 h-8 rounded-full bg-white/90 backdrop-blur text-slate-400 hover:text-rose-500 flex items-center justify-center shadow-md transition-colors"><span class="material-symbols-outlined text-[20px]">favorite</span></button>
                </div>
              </div>
              <div class="p-5 flex-1 flex flex-col justify-between">
                <div><h3 class="text-lg font-black text-slate-900">${formatCardPrice(l.priceNum, l.intent)}</h3><p class="mt-1 text-xs font-semibold text-slate-500">${escHtml(normalizePropertyType(l.type || 'Property'))} <span class="font-medium text-slate-400">· For ${isRent ? 'Rent' : 'Sale'}</span></p><div class="mt-2">${listingAvailabilityMarkup(l)}</div><h4 class="mt-2 text-sm font-bold text-slate-800 line-clamp-1 mb-1">${escHtml(l.title || 'Exceptional Property')}</h4><p class="text-xs font-medium text-slate-500 truncate mb-4">${escHtml(l.location || '')}</p></div>
                <div class="pt-3 border-t border-slate-100 flex items-center justify-between text-slate-600 text-xs font-medium"><div class="flex items-center gap-3"><span class="flex items-center gap-1"><span class="material-symbols-outlined text-[16px] text-slate-400">bed</span> ${formatBhk(l.beds)}</span><span class="flex items-center gap-1"><span class="material-symbols-outlined text-[16px] text-slate-400">bathtub</span> ${l.baths || 0} baths</span></div><span class="flex items-center gap-1 font-bold text-slate-700">${(l.sqft || 0).toLocaleString()} sqft</span></div>
              </div>
            </div>`;
        }).join('');
        if (window.refreshWishlistUI) window.refreshWishlistUI({ refresh: false });
    }

    function updateListingsForMapArea(filtered = getFilteredListings()) {
        const bounds = map.getBounds();
        const visible = radiusSelectionCenter
            ? filtered
            : filtered.filter(listing => bounds.contains([listing.lat, listing.lng]));
        if (titleEl) titleEl.textContent = currentQuery
            ? `Over ${visible.length} homes ${radiusSelectionCenter ? 'within 5 km of selected point' : `in ${currentQuery.split(',')[0]}`}`
            : radiusSelectionCenter
                ? `Properties within 5 km of selected point`
            : `Over ${visible.length} verified homes in this area`;
        if (countEl) countEl.textContent = `${visible.length} PROPERTIES FOUND`;
        renderListingCards(visible);
    }

    function renderMapAndListings() {
        mapMarkers.forEach(m => map.removeLayer(m.marker));
        mapMarkers = [];

        const filtered = getFilteredListings();

        const bounds = [];
        filtered.forEach(l => {
            if (l.lat === null || l.lng === null || isNaN(l.lat) || isNaN(l.lng)) return;

            const isRent = l.intent === 'Rent';
            const pinClass = isRent ? 'search-price-pin rent-pin' : 'search-price-pin';
            
            const icon = L.divIcon({
                className: 'search-pin-container',
                html: `<div id="search-pin-${l.id}" class="${pinClass}">${formatPinPrice(l.priceNum, l.intent)}</div>`,
                iconSize: [120, 44],
                iconAnchor: [60, 44]
            });

            const marker = L.marker([l.lat, l.lng], { icon }).addTo(map);
            bounds.push([l.lat, l.lng]);

            marker.bindPopup(`
                <div class="p-2 min-w-[160px] text-left">
                    <h4 class="font-bold text-sm text-slate-900">${formatCardPrice(l.priceNum, l.intent)}</h4>
                    <p class="text-xs font-medium text-slate-500 mt-0.5">${escHtml(l.title || '')}</p>
                    <div class="mt-1">${listingAvailabilityMarkup(l)}</div>
                    <button onclick="window.location.href='property-details.html?id=${l.id}'" class="mt-3 w-full bg-slate-900 text-white px-3 py-1.5 rounded-lg text-[10px] uppercase font-bold hover:bg-slate-800 transition-colors">View Property</button>
                </div>
            `, { closeButton: false, offset: [0, -20] });

            marker.on('click', () => {
                highlightCard(l.id);
            });

            mapMarkers.push({ id: l.id, marker, data: l });
        });

        if (bounds.length > 0 && !latParam && !radiusSelectionCenter) {
            map.fitBounds(bounds, { padding: [50, 50], maxZoom: 14 });
        }

        updateListingsForMapArea(filtered);
        return;

        if (!gridContainer) return;

        if (filtered.length === 0) {
            gridContainer.innerHTML = `
                <div class="col-span-full py-16 text-center text-slate-500 space-y-3">
                    <span class="material-symbols-outlined text-[48px] text-slate-300">search_off</span>
                    <p class="text-base font-bold text-slate-700">No properties match your search criteria</p>
                    <p class="text-xs text-slate-400">Try adjusting your filters or location search query.</p>
                </div>`;
            return;
        }

        const saved = window.projectWishlistIds || [];

        gridContainer.innerHTML = filtered.map(l => {
            const isSaved = saved.includes(l.id);
            const isRent = l.intent === 'Rent';
            return `
            <div id="search-card-${l.id}" 
              class="search-card cursor-pointer bg-white rounded-3xl border border-slate-200 hover:border-slate-400 hover:shadow-xl transition-all duration-300 overflow-hidden flex flex-col group"
              onclick="window.location.href='property-details.html?id=${l.id}'"
              onmouseenter="window.hoverSearchCard(${l.id})"
              onmouseleave="window.unhoverSearchCard(${l.id})">
              
              <div class="aspect-[4/3] overflow-hidden relative bg-slate-100">
                <img loading="lazy" src="${l.img || 'https://6ac22fbfae1f22aea6d0b3de.imgix.net/A-clean,-modern-living-room-inside-a-typical-Gurgaon-Sector-builder-floor-461740.png'}" onerror="this.onerror=null;this.src='https://images.unsplash.com/photo-1560448204-e02f11c3d0e2?auto=format&fit=crop&w=800&q=80'" alt="${escHtml(l.title || 'Property listing')}" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500">
                
                ${listingAgeBadgeMarkup(l.created_at)}
                
                <div class="absolute top-3 right-3 bg-slate-900/80 backdrop-blur text-white px-2.5 py-1 rounded-full text-[10px] font-bold flex items-center gap-1">
                  <span class="material-symbols-outlined text-[12px] text-amber-400" style="font-variation-settings: 'FILL' 1;">star</span> 5.0
                </div>

                <div class="absolute bottom-3 right-3 flex items-center gap-2">
                  <button class="w-8 h-8 rounded-full bg-white/90 backdrop-blur text-slate-400 hover:text-red-500 flex items-center justify-center shadow-md transition-colors"
                    onclick="event.stopPropagation(); window.openReportModal('listing', ${l.id}, '${escHtml(l.title || '')}');" title="Report Listing">
                    <span class="material-symbols-outlined text-[18px]">flag</span>
                  </button>
                  <button class="w-8 h-8 rounded-full bg-white/90 backdrop-blur ${isSaved ? 'text-red-500' : 'text-slate-400 hover:text-red-500'} flex items-center justify-center shadow-md transition-colors"
                    onclick="event.stopPropagation(); window.toggleSearchFavorite(event, ${l.id})">
                    <span class="material-symbols-outlined text-[20px]" style="font-variation-settings: 'FILL' ${isSaved ? '1' : '0'};">favorite</span>
                  </button>
                </div>
              </div>

              <div class="p-5 flex-1 flex flex-col justify-between">
                <div>
                  <h3 class="text-lg font-black text-slate-900">${formatCardPrice(l.priceNum, l.intent)}</h3>
                  <p class="mt-1 text-xs font-semibold text-slate-500">${escHtml(normalizePropertyType(l.type || 'Property'))} <span class="font-medium text-slate-400">· For ${isRent ? 'Rent' : 'Sale'}</span></p>
                  <h4 class="mt-2 text-sm font-bold text-slate-800 line-clamp-1 mb-1">${escHtml(l.title || 'Exceptional Property')}</h4>
                  <p class="text-xs font-medium text-slate-500 truncate mb-4">${escHtml(l.location || '')}</p>
                </div>

                <div class="pt-3 border-t border-slate-100 flex items-center justify-between text-slate-600 text-xs font-medium">
                  <div class="flex items-center gap-3">
                    <span class="flex items-center gap-1"><span class="material-symbols-outlined text-[16px] text-slate-400">bed</span> ${formatBhk(l.beds)}</span>
                    <span class="flex items-center gap-1"><span class="material-symbols-outlined text-[16px] text-slate-400">bathtub</span> ${l.baths || 0} baths</span>
                  </div>
                  <span class="flex items-center gap-1 font-bold text-slate-700">${(l.sqft || 0).toLocaleString()} sqft</span>
                </div>
              </div>
            </div>
            `;
        }).join('');
    }

    map.on('moveend', () => updateListingsForMapArea());

    function highlightCard(id) {
        activeCardId = id;
        document.querySelectorAll('.search-card').forEach(c => {
            c.classList.remove('ring-4', 'ring-slate-900', 'shadow-2xl');
        });
        const card = document.getElementById(`search-card-${id}`);
        if (card) {
            card.classList.add('ring-4', 'ring-slate-900', 'shadow-2xl');
            card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        
        mapMarkers.forEach(m => {
            const pinEl = document.getElementById(`search-pin-${m.id}`);
            if (pinEl) {
                if (m.id == id) {
                    pinEl.classList.add('active-pin');
                } else {
                    pinEl.classList.remove('active-pin');
                }
            }
        });
    }

    window.hoverSearchCard = function(id) {
        const pinEl = document.getElementById(`search-pin-${id}`);
        if (pinEl) pinEl.classList.add('active-pin');
    };

    window.unhoverSearchCard = function(id) {
        if (activeCardId == id) return;
        const pinEl = document.getElementById(`search-pin-${id}`);
        if (pinEl) pinEl.classList.remove('active-pin');
    };

    window.toggleSearchFavorite = async function(e, id) {
        e?.stopPropagation();
        try {
            const ids = await getWishlistIds();
            const updated = await setWishlistListing(id, !ids.map(String).includes(String(id)));
            window.projectWishlistIds = updated;
            renderMapAndListings();
            showToast('Wishlist updated.');
        } catch (error) {
            showToast(error.code === 'AUTH_REQUIRED' ? error.message : 'Unable to update your wishlist.', true);
        }
    };

    // View Mode Switcher (Split, List, Map)
    const listSection = document.getElementById('search-list-section');
    const mapSection = document.getElementById('search-map-section');

    document.querySelectorAll('.view-mode-pill').forEach(btn => {
        btn.onclick = () => {
            document.querySelectorAll('.view-mode-pill').forEach(b => {
                b.classList.remove('active', 'bg-slate-900', 'text-white');
                b.classList.add('text-slate-600');
            });
            btn.classList.add('active', 'bg-slate-900', 'text-white');
            btn.classList.remove('text-slate-600');

            const view = btn.dataset.view;
            if (view === 'split') {
                if (listSection) {
                    listSection.classList.remove('hidden', 'w-full');
                    listSection.classList.add('w-full', 'lg:w-[58%]', 'xl:w-[60%]');
                }
                if (mapSection) {
                    mapSection.classList.remove('hidden', 'w-full', 'h-[calc(100vh-140px)]');
                    mapSection.classList.add('w-full', 'lg:w-[42%]', 'xl:w-[40%]', 'h-[450px]', 'lg:h-[calc(100vh-140px)]');
                }
            } else if (view === 'list') {
                if (listSection) {
                    listSection.classList.remove('hidden', 'lg:w-[58%]', 'xl:w-[60%]');
                    listSection.classList.add('w-full');
                }
                if (mapSection) {
                    mapSection.classList.add('hidden');
                }
            } else if (view === 'map') {
                if (listSection) {
                    listSection.classList.add('hidden');
                }
                if (mapSection) {
                    mapSection.classList.remove('hidden', 'lg:w-[42%]', 'xl:w-[40%]', 'h-[450px]');
                    mapSection.classList.add('w-full', 'h-[calc(100vh-140px)]');
                }
            }
            setTimeout(() => { map.invalidateSize(); }, 100);
        };
    });

    // Location Search Autocomplete Handlers
    let debounceTimer;
    if (searchInput && resultsContainer) {
        searchInput.addEventListener('input', (e) => {
            clearTimeout(debounceTimer);
            const query = e.target.value.trim();
            if (query.length < 3) {
                resultsContainer.classList.add('hidden');
                resultsContainer.classList.remove('flex');
                return;
            }
            debounceTimer = setTimeout(() => {
                fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&countrycodes=IN&limit=5`)
                    .then(res => res.json())
                    .then(data => {
                        resultsContainer.innerHTML = '';
                        if (data.length === 0) {
                            resultsContainer.innerHTML = '<div class="p-4 text-xs text-slate-500 font-medium">No locations found.</div>';
                        } else {
                            data.forEach(item => {
                                const div = document.createElement('div');
                                div.className = 'px-4 py-3 hover:bg-slate-50 cursor-pointer border-b border-slate-100 last:border-0 flex items-center gap-3 transition-colors';
                                div.innerHTML = `<span class="material-symbols-outlined text-slate-400 text-[18px]">location_on</span><span class="text-xs font-bold text-slate-700 truncate">${item.display_name}</span>`;
                                div.onclick = () => {
                                    searchInput.value = item.display_name.split(',')[0];
                                    resultsContainer.classList.add('hidden');
                                    resultsContainer.classList.remove('flex');
                                    currentQuery = item.display_name.split(',')[0];
                                    map.flyTo([item.lat, item.lon], 14, { animate: true, duration: 1 });
                                    renderMapAndListings();
                                };
                                resultsContainer.appendChild(div);
                            });
                        }
                        resultsContainer.classList.remove('hidden');
                        resultsContainer.classList.add('flex');
                    });
            }, 300);
        });

        document.addEventListener('click', (e) => {
            if (!searchInput.contains(e.target) && !resultsContainer.contains(e.target)) {
                resultsContainer.classList.add('hidden');
                resultsContainer.classList.remove('flex');
            }
        });
    }

    if (searchBtn && searchInput) {
        searchBtn.onclick = () => {
            const val = searchInput.value.trim();
            currentQuery = val;
            if (val) {
                fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(val)}&countrycodes=IN&limit=1`)
                    .then(res => res.json())
                    .then(data => {
                        if (data.length > 0) {
                            map.flyTo([data[0].lat, data[0].lon], 14, { animate: true, duration: 1 });
                        }
                    });
            }
            renderMapAndListings();
        };
        searchInput.onkeypress = (e) => { if (e.key === 'Enter') searchBtn.click(); };
    }

    const filterPanel = document.getElementById('search-filter-panel');
    const filterBackdrop = document.getElementById('search-filter-backdrop');
    const closeSearchFilters = () => {
        filterPanel?.classList.remove('is-open');
        filterBackdrop?.classList.remove('is-open');
        filterPanel?.setAttribute('aria-hidden', 'true');
        filterBackdrop?.setAttribute('aria-hidden', 'true');
        document.body.classList.remove('overflow-hidden');
    };
    const openSearchFilters = () => {
        if (filterPanel) filterPanel.hidden = false;
        filterPanel?.classList.add('is-open');
        filterBackdrop?.classList.add('is-open');
        filterPanel?.setAttribute('aria-hidden', 'false');
        filterBackdrop?.setAttribute('aria-hidden', 'false');
        document.body.classList.add('overflow-hidden');
    };
    document.getElementById('search-filter-open-desktop')?.addEventListener('click', openSearchFilters);
    document.getElementById('search-filter-open-mobile')?.addEventListener('click', openSearchFilters);
    document.getElementById('search-filter-close')?.addEventListener('click', closeSearchFilters);
    filterBackdrop?.addEventListener('click', closeSearchFilters);
    document.addEventListener('keydown', event => { if (event.key === 'Escape') closeSearchFilters(); });
    filterPanel?.querySelectorAll('[data-search-filter-group]').forEach(button => {
        button.addEventListener('click', () => {
            const group = button.dataset.searchFilterGroup;
            filterPanel.querySelectorAll(`[data-search-filter-group="${group}"]`).forEach(option => option.setAttribute('aria-pressed', 'false'));
            button.setAttribute('aria-pressed', 'true');
        });
    });
    const applySearchFilterDraft = () => {
        activeIntent = filterPanel.querySelector('[data-search-filter-group="intent"][aria-pressed="true"]')?.dataset.value || 'all';
        activeTypes = Array.from(filterPanel.querySelectorAll('.search-filter-type:checked')).map(input => normalizePropertyType(input.value));
        bedsMin = Number(filterPanel.querySelector('[data-search-filter-group="beds"][aria-pressed="true"]')?.dataset.value || 0);
        bathsMin = Number(filterPanel.querySelector('[data-search-filter-group="baths"][aria-pressed="true"]')?.dataset.value || 0);
        const minValue = filterPriceMinInput?.value || '';
        const maxValue = filterPriceMaxInput?.value || '';
        priceMin = minValue === '' ? 0 : Math.max(0, Number(minValue));
        priceMax = maxValue === '' ? 50 : Math.max(0, Number(maxValue));
        if (priceMin > priceMax) {
            priceMax = priceMin;
            if (filterPriceMaxInput) filterPriceMaxInput.value = String(priceMax);
        }
        sortMode = filterSortInput?.value || 'newest';
        recentDays = Number(filterRecentInput?.value || 0);
        availableFrom = filterAvailableFromInput?.value || '';
        const activeCount = activeTypes.length + Number(bedsMin > 0) + Number(bathsMin > 0)
            + Number(activeIntent !== 'all') + Number(minValue !== '') + Number(maxValue !== '')
            + Number(recentDays > 0) + Number(availableFrom !== '');
        [document.getElementById('search-filter-count-mobile'), document.getElementById('search-filter-count-desktop')].forEach(badge => {
            if (badge) { badge.textContent = String(activeCount); badge.classList.toggle('hidden', activeCount === 0); }
        });
        const nextUrl = new URL(window.location.href);
        nextUrl.searchParams.set('intent', activeIntent);
        nextUrl.searchParams.set('type', activeTypes.join(','));
        if (bedsMin) nextUrl.searchParams.set('beds', String(bedsMin)); else nextUrl.searchParams.delete('beds');
        if (bathsMin) nextUrl.searchParams.set('baths', String(bathsMin)); else nextUrl.searchParams.delete('baths');
        if (minValue) nextUrl.searchParams.set('priceMin', String(priceMin)); else nextUrl.searchParams.delete('priceMin');
        if (maxValue) nextUrl.searchParams.set('priceMax', String(priceMax)); else nextUrl.searchParams.delete('priceMax');
        if (recentDays) nextUrl.searchParams.set('recentDays', String(recentDays)); else nextUrl.searchParams.delete('recentDays');
        if (availableFrom) nextUrl.searchParams.set('availableFrom', availableFrom); else nextUrl.searchParams.delete('availableFrom');
        nextUrl.searchParams.set('sort', sortMode);
        window.history.replaceState({}, '', nextUrl);
        renderMapAndListings();
        closeSearchFilters();
    };
    document.getElementById('search-filter-apply')?.addEventListener('click', applySearchFilterDraft);
    document.getElementById('search-filter-clear')?.addEventListener('click', () => {
        filterPanel.querySelectorAll('.search-filter-type').forEach(input => { input.checked = false; });
        filterPanel.querySelectorAll('[data-search-filter-group]').forEach(button => {
            button.setAttribute('aria-pressed', String(button.dataset.searchFilterGroup === 'intent' && button.dataset.value === 'all'));
        });
        if (filterPriceMinInput) filterPriceMinInput.value = '';
        if (filterPriceMaxInput) filterPriceMaxInput.value = '';
        if (filterRecentInput) filterRecentInput.value = '0';
        if (filterAvailableFromInput) filterAvailableFromInput.value = '';
        if (filterSortInput) filterSortInput.value = 'newest';
        applySearchFilterDraft();
    });

    document.querySelectorAll('.intent-pill').forEach(btn => {
        btn.onclick = () => {
            document.querySelectorAll('.intent-pill').forEach(b => {
                b.classList.remove('bg-slate-900', 'text-white', 'active');
                b.classList.add('text-slate-600');
            });
            btn.classList.add('bg-slate-900', 'text-white', 'active');
            btn.classList.remove('text-slate-600');
            activeIntent = btn.dataset.intent;
            renderMapAndListings();
        };
    });

    document.querySelectorAll('.type-pill').forEach(btn => {
        btn.onclick = () => {
            document.querySelectorAll('.type-pill').forEach(b => {
                b.classList.remove('bg-slate-900', 'text-white', 'border-slate-300', 'active');
                b.classList.add('border-slate-200', 'text-slate-600');
            });
            btn.classList.add('bg-slate-900', 'text-white', 'border-slate-300', 'active');
            btn.classList.remove('border-slate-200', 'text-slate-600');
            activeTypes = btn.dataset.type === 'all' ? [] : [btn.dataset.type];
            renderMapAndListings();
        };
    });

    // Price Filter Popover
    if (priceBtn && pricePopover) {
        const setPricePopoverOpen = (open) => {
            if (open && window.innerWidth < 1024 && pricePopover.parentElement !== document.body) {
                document.body.appendChild(pricePopover);
            }
            if (open) {
                pricePopover.classList.remove('hidden');
            } else {
                pricePopover.classList.add('hidden');
                if (pricePopover.parentElement === document.body && pricePopoverParent) {
                    pricePopoverParent.insertBefore(pricePopover, pricePopoverNextSibling);
                }
            }
        };
        priceBtn.onclick = (e) => {
            e.stopPropagation();
            setPricePopoverOpen(pricePopover.classList.contains('hidden'));
        };
        document.addEventListener('click', (e) => {
            if (!priceBtn.contains(e.target) && !pricePopover.contains(e.target)) {
                setPricePopoverOpen(false);
            }
        });
        pricePopover._close = () => setPricePopoverOpen(false);
    }

    // Mobile Bottom Sheet Drag & Floating Button Logic
    const dragHandle = document.getElementById('sheet-drag-handle');
    const floatingBtn = document.getElementById('floating-toggle-btn');
    const floatingIcon = document.getElementById('floating-toggle-icon');
    const floatingText = document.getElementById('floating-toggle-text');
    const dragTitle = document.getElementById('sheet-drag-title');

    let currentSheetState = 'half';

    function isMobileView() {
        return window.innerWidth < 1024;
    }

    function setSheetHeight(heightVh, animate = true) {
        if (!listSection || !isMobileView()) return;
        if (animate) {
            listSection.style.transition = 'height 0.3s cubic-bezier(0.32, 0.72, 0, 1)';
        } else {
            listSection.style.transition = 'none';
        }
        const clampedVh = Math.max(12, Math.min(96, heightVh));
        listSection.style.height = `${clampedVh}dvh`;
        listSection.classList.toggle('sheet-expanded', clampedVh >= 70);

        if (clampedVh <= 20) {
            currentSheetState = 'peek';
            if (floatingText) floatingText.textContent = 'Show List';
            if (floatingIcon) floatingIcon.textContent = 'view_list';
            if (dragTitle) dragTitle.textContent = 'Pull up to view listings';
        } else if (clampedVh >= 70) {
            currentSheetState = 'expanded';
            if (floatingText) floatingText.textContent = 'Show Map';
            if (floatingIcon) floatingIcon.textContent = 'map';
            if (dragTitle) dragTitle.textContent = 'Swipe down to show map';
        } else {
            currentSheetState = 'half';
            if (floatingText) floatingText.textContent = 'Show Map';
            if (floatingIcon) floatingIcon.textContent = 'map';
            if (dragTitle) dragTitle.textContent = 'Swipe to resize';
        }
        setTimeout(() => map.invalidateSize(), 350);
    }

    if (floatingBtn) {
        floatingBtn.onclick = () => {
            if (currentSheetState === 'peek') {
                setSheetHeight(44);
            } else {
                setSheetHeight(12);
            }
        };
    }

    if (dragHandle && listSection) {
        let startY = 0;
        let startHeight = 0;
        let isDragging = false;

        const onDragStart = (clientY) => {
            if (!isMobileView()) return;
            isDragging = true;
            startY = clientY;
            startHeight = listSection.offsetHeight;
            listSection.style.transition = 'none';
        };

        const onDragMove = (clientY) => {
            if (!isDragging || !isMobileView()) return;
            const deltaY = startY - clientY;
            const newHeightPx = startHeight + deltaY;
            const newHeightVh = (newHeightPx / window.innerHeight) * 100;
            const clampedVh = Math.max(12, Math.min(96, newHeightVh));
            listSection.style.height = `${clampedVh}dvh`;
        };

        const onDragEnd = () => {
            if (!isDragging || !isMobileView()) return;
            isDragging = false;
            const currentVh = (listSection.offsetHeight / window.innerHeight) * 100;
            if (currentVh < 25) {
                setSheetHeight(12);
            } else if (currentVh < 70) {
                setSheetHeight(44);
            } else {
                setSheetHeight(96);
            }
        };

        dragHandle.addEventListener('pointerdown', (e) => {
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            e.preventDefault();
            onDragStart(e.clientY);
            dragHandle.setPointerCapture(e.pointerId);
        });
        dragHandle.addEventListener('pointermove', (e) => {
            if (isDragging) onDragMove(e.clientY);
        });
        dragHandle.addEventListener('pointerup', (e) => {
            if (!isDragging) return;
            onDragEnd();
            if (dragHandle.hasPointerCapture(e.pointerId)) dragHandle.releasePointerCapture(e.pointerId);
        });
        dragHandle.addEventListener('pointercancel', onDragEnd);
    }

    function syncPriceRangeLabel() {
        if (!priceRange) return;
        const maxValue = Number(priceRange.value);
        if (priceRangeValue) priceRangeValue.textContent = `₹0 – ₹${maxValue} Cr`;
    }

    priceRange?.addEventListener('input', syncPriceRangeLabel);
    syncPriceRangeLabel();

    if (resetPriceBtn) {
        resetPriceBtn.onclick = () => {
            priceMin = 0;
            priceMax = 50;
            if (priceRange) priceRange.value = '50';
            syncPriceRangeLabel();
            if (priceLabel) priceLabel.textContent = '₹0 – ₹50 Cr';
            pricePopover?._close?.();
            renderMapAndListings();
        };
    }

    if (applyPriceBtn) {
        applyPriceBtn.onclick = () => {
            priceMin = 0;
            priceMax = Number(priceRange?.value ?? 50);
            syncPriceRangeLabel();
            if (priceLabel) priceLabel.textContent = `₹${priceMin} – ₹${priceMax} Cr`;

            pricePopover?._close?.();
            renderMapAndListings();
        };
    }

    renderMapAndListings();
}

async function initBuyerMapPage() {
    console.log('Initializing Map with Supabase data...');
    if (typeof L === 'undefined') {
        console.error('Leaflet is not loaded!');
        return;
    }

    const urlParams = new URLSearchParams(window.location.search);
    const latParam = urlParams.get('lat');
    const lngParam = urlParams.get('lng');
    const qParam = urlParams.get('q');
    
    let initialCenter = [28.4359133, 77.0584045]; // Sector 46, Gurugram
    let initialZoom = 13;

    if (latParam && lngParam) {
        initialCenter = [parseFloat(latParam), parseFloat(lngParam)];
        initialZoom = 15;
    }

    const map = L.map('map', {
        center: initialCenter,
        zoom: initialZoom,
        zoomControl: false
    });
    const mapContainer = map.getContainer();
    const mapSizeObserver = new ResizeObserver(() => map.invalidateSize({ pan: false }));
    mapSizeObserver.observe(mapContainer);
    requestAnimationFrame(() => requestAnimationFrame(() => map.invalidateSize({ pan: false })));
    
    if (qParam) {
        setTimeout(() => {
            if (typeof showToast === 'function') showToast(`Showing results near ${escHtml(qParam.split(',')[0])}`);
        }, 800);
    }
    
    L.control.zoom({ position: 'bottomright' }).addTo(map);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors | Dhundo',
        maxZoom: 19
    }).addTo(map);

    document.getElementById('map').style.background = '#ebebeb';

    // Load Listings from Supabase
    const listings = (await getListings()).filter(isBuyerVisibleListing);
    
    function resolveMapCoords(l) {
        const lat = Number.parseFloat(l.lat);
        const lng = Number.parseFloat(l.lng);
        return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
    }

    const withoutCoords = listings.filter(listing => !resolveMapCoords(listing));
    const markersData = listings.flatMap(l => {
        const coords = resolveMapCoords(l);
        return coords ? [{ ...l, lat: coords.lat, lng: coords.lng }] : [];
    });

    const markers = [];
    let activeListingId = null;
    let isProgrammaticMove = false;
    let navigatingToCluster = false;
    let lastValidBounds = null;
    let focusedClusterIds = null;
    let clusterRenderTimeout = null;
    const clusterLayer = L.layerGroup().addTo(map);

    function selectListing(id, fromMap = false) {
        activeListingId = id;
        focusedClusterIds = null;
        const markerObj = markers.find(m => m.data.id == id);
        
        if (!fromMap && markerObj) {
            isProgrammaticMove = true;
            map.flyTo([markerObj.data.lat, markerObj.data.lng], 15, { animate: true, duration: 0.5 });
            markerObj.marker.openPopup();
            setTimeout(() => { isProgrammaticMove = false; }, 600);
        }

        updateSidebar();
        
        // Reset all pins to default state
        document.querySelectorAll('.map-pin-wrapper').forEach(wrapper => {
            wrapper.style.boxShadow = '0 2px 8px rgba(0,0,0,0.12)';
            wrapper.style.transform = 'translate(-50%, -50%) scale(1)';
            wrapper.style.zIndex = '';
        });

        // Activate selected pin
        const pinEl = document.getElementById(`pin-${id}`);
        if (pinEl) {
            pinEl.style.boxShadow = '0 6px 20px rgba(0,0,0,0.25)';
            pinEl.style.transform = 'translate(-50%, -50%) scale(1.12)';
            pinEl.style.zIndex = '1000';
        }

        if (fromMap) {
            setTimeout(() => {
                const cardEl = document.getElementById(`card-${id}`);
                if (cardEl) {
                    cardEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
            }, 100);
        }
    }

    markersData.forEach(p => {
        const intentColor = p.intent === 'Rent' 
            ? { dot: '#059669', ring: '#d1fae5', text: '#065f46' }   // emerald for Rent
            : { dot: '#0f172a', ring: '#e2e8f0', text: '#0f172a' };  // slate for Buy

        const icon = L.divIcon({
            className: 'bg-transparent border-none',
            html: `
              <div id="pin-${p.id}" class="map-pin-wrapper" style="
                position: relative;
                transform: translate(-50%, -50%);
                display: inline-flex;
                align-items: center;
                gap: 5px;
                background: white;
                border: 2px solid ${p.intent === 'Rent' ? '#059669' : '#0f172a'};
                border-radius: 999px;
                padding: 4px 10px 4px 6px;
                box-shadow: 0 2px 8px rgba(0,0,0,0.12);
                cursor: pointer;
                transition: all 0.2s ease;
                white-space: nowrap;
              ">
                <div class="pin-dot" style="
                  width: 8px;
                  height: 8px;
                  background: ${p.intent === 'Rent' ? '#059669' : '#0f172a'};
                  border-radius: 50%;
                  flex-shrink: 0;
                  transition: all 0.2s ease;
                "></div>
                <span class="pin-label" style="
                  font-family: Outfit, sans-serif;
                  font-size: 12px;
                  font-weight: 800;
                  color: ${p.intent === 'Rent' ? '#059669' : '#0f172a'};
                  letter-spacing: 0.01em;
                ">${formatMapPrice(p.price, p.intent)}</span>
              </div>
            `,
            iconSize: [120, 44],
            iconAnchor: [60, 22]
        });

        const marker = L.marker([p.lat, p.lng], { icon }).addTo(map);
        
        marker.bindPopup(`
            <div class="p-2 min-w-[150px]">
                <h4 class="font-bold text-sm text-slate-900">${formatListingPrice(p.price, p.intent)}</h4>
                <p class="text-xs font-medium text-slate-500 mt-0.5">${escHtml(p.title)}</p>
                <div class="flex items-center gap-2 mt-2 text-slate-600 text-[10px] font-bold">
                    <span>${formatBhk(p.beds)}</span> &bull; <span>${p.baths} BATHS</span>
                </div>
                <button onclick="window.location.href='property-details.html?id=${p.id}'" class="mt-3 w-full bg-slate-900 text-white px-3 py-1.5 rounded text-[10px] uppercase font-bold hover:bg-slate-800 transition-colors">View Details</button>
            </div>
        `, { closeButton: false, offset: [0, -35] });

        marker.on('click', () => selectListing(p.id, true));
        marker.on('mouseover', () => {
            const wrapper = document.getElementById(`pin-${p.id}`);
            if (wrapper) {
                const tooltip = wrapper.querySelector('.pin-tooltip');
                if (tooltip) {
                    tooltip.style.opacity = '1';
                    tooltip.style.transform = 'translateX(-50%) translateY(0)';
                }
            }
        });
        marker.on('mouseout', () => {
            if (activeListingId == p.id) return;
            const wrapper = document.getElementById(`pin-${p.id}`);
            if (wrapper) {
                const tooltip = wrapper.querySelector('.pin-tooltip');
                if (tooltip) {
                    tooltip.style.opacity = '0';
                    tooltip.style.transform = 'translateX(-50%) translateY(4px)';
                }
            }
        });
        markers.push({ marker, data: p });
    });

    const sidebarContainer = document.querySelector('.overflow-y-auto.p-6');
    const matchesCountEl = document.querySelector('#map-listings-count');

    window.toggleMapFavorite = async function(e, id) {
        e?.stopPropagation();
        try {
            const ids = await getWishlistIds();
            const updated = await setWishlistListing(id, !ids.map(String).includes(String(id)));
            window.projectWishlistIds = updated;
            showToast('Wishlist updated.');
        } catch (error) {
            showToast(error.code === 'AUTH_REQUIRED' ? error.message : 'Unable to update your wishlist.', true);
        }
    };

    window.clickSidebarCard = function(id) {
        selectListing(id, false);
    };

    function updateSidebar() {
        if (isProgrammaticMove) return;

        let bounds = map.getBounds();
        const mapPane = document.getElementById('map-pane');
        const mapHeight = mapPane ? mapPane.offsetHeight : 0;
        if (window.innerWidth < 768) {
            if (mapHeight > 150) {
                lastValidBounds = bounds;
            } else if (lastValidBounds) {
                bounds = lastValidBounds;
            }
        }

        const visibleListings = markersData.filter(p => {
            const isFocusedClusterProperty = focusedClusterIds?.has(String(p.id));
            if (!isFocusedClusterProperty && !window._mapSelectionCenter && !bounds.contains([p.lat, p.lng])) return false;
            return matchesMapFilters(p);
        }).sort((a, b) => {
            const mode = window._mapSort || 'newest';
            if (mode === 'price-low') return Number(a.price) - Number(b.price);
            if (mode === 'price-high') return Number(b.price) - Number(a.price);
            return new Date(b.created_at || 0) - new Date(a.created_at || 0);
        });

        if (matchesCountEl) {
            matchesCountEl.textContent = `${visibleListings.length} MATCHES FOUND`;
        }

        if (!sidebarContainer) return;

        if (visibleListings.length === 0) {
            sidebarContainer.innerHTML = '<p class="text-slate-500 text-center mt-10">No properties found in this area.</p>';
            return;
        }

        const saved = window.projectWishlistIds || [];

        sidebarContainer.innerHTML = visibleListings.map(l => {
            const isSaved = saved.map(String).includes(String(l.id));
            const isActive = activeListingId == l.id;
            const activeClasses = isActive ? 'ring-4 ring-slate-900 shadow-2xl scale-[1.02]' : 'border-slate-100 hover:shadow-xl';
            
            return `
            <div id="card-${l.id}" class="listing-card cursor-pointer bg-white rounded-3xl border ${activeClasses} overflow-hidden transition-all duration-300" onclick="clickSidebarCard(${l.id})">
              <div class="aspect-[16/9] overflow-hidden relative bg-slate-100">
                <img loading="lazy" src="${l.img || 'https://images.unsplash.com/photo-1600596542815-ffad4c1539a9?auto=format&fit=crop&w=800&q=80'}" class="w-full h-full object-cover transition-transform duration-700 ${isActive ? '' : 'group-hover:scale-105'}">
                ${listingAgeBadgeMarkup(l.created_at)}
              </div>
              <div class="p-5">
                <div class="mb-1">
                  <h3 class="text-xl font-black text-slate-900">${formatListingPrice(l.price, l.intent, { html: true })}</h3>
                  <p class="mt-1 text-xs font-semibold text-slate-500">${escHtml(normalizePropertyType(l.type || 'Property'))} <span class="font-medium text-slate-400">· For ${l.intent === 'Rent' ? 'Rent' : 'Sale'}</span></p>
                  <div class="mb-2">${listingAvailabilityMarkup(l)}</div>
                  <div class="flex items-center gap-2">
                    <button class="transition-colors text-slate-200 hover:text-red-500 flex items-center justify-center" onclick="event.stopPropagation(); window.openReportModal('listing', ${l.id}, '${escHtml(l.title)}');" title="Report Listing">
                      <span class="material-symbols-outlined text-[20px]">flag</span>
                    </button>
                    <button type="button" data-wishlist-button data-listing-id="${l.id}" aria-pressed="${isSaved}" class="transition-colors text-slate-200 hover:text-rose-500"><span class="material-symbols-outlined text-[24px]">favorite</span></button>
                  </div>
                </div>
                <p class="text-slate-500 text-sm font-medium mb-4 truncate">${escHtml(l.title)}, ${escHtml(l.location)}</p>
                <div class="flex flex-wrap items-center gap-y-2 gap-x-4 text-slate-400">
                  <div class="flex items-center gap-1.5">
                    <span class="material-symbols-outlined text-[18px]">bed</span>
                    <span class="text-xs font-black text-slate-900">${formatBhk(l.beds)}</span>
                  </div>
                  <div class="flex items-center gap-1.5">
                    <span class="material-symbols-outlined text-[18px]">bathtub</span>
                    <span class="text-xs font-black text-slate-900">${l.baths}</span>
                  </div>
                  <div class="flex items-center gap-1.5">
                    <span class="material-symbols-outlined text-[18px]">square_foot</span>
                    <span class="text-xs font-black text-slate-900">${(l.sqft || 0).toLocaleString()} <span class="font-normal text-slate-400">sqft</span></span>
                  </div>
                </div>
                <div class="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between">
                  <span class="text-[10px] font-bold text-slate-400 uppercase tracking-widest flex items-center gap-1">
                    <span class="material-symbols-outlined text-[14px]">schedule</span> Listed ${listingAge(l.created_at).date}
                  </span>
                </div>
              </div>
            </div>
            `;
        }).join('');
        if (window.refreshWishlistUI) window.refreshWishlistUI({ refresh: false });

        document.querySelectorAll('.map-pin-wrapper').forEach(wrapper => {
            wrapper.style.boxShadow = '0 2px 8px rgba(0,0,0,0.12)';
            wrapper.style.transform = 'translate(-50%, -50%) scale(1)';
            wrapper.style.zIndex = '';
        });
        if (activeListingId) {
            const pinEl = document.getElementById(`pin-${activeListingId}`);
            if (pinEl) {
                pinEl.style.boxShadow = '0 6px 20px rgba(0,0,0,0.25)';
                pinEl.style.transform = 'translate(-50%, -50%) scale(1.12)';
                pinEl.style.zIndex = '1000';
            }
        }
    }

    function matchesMapFilters(p) {
        if (window._mapSelectionCenter && distanceInMeters(window._mapSelectionCenter, p) > 5000) return false;
        if (window._mapIntentFilter && p.intent !== window._mapIntentFilter) return false;
        const normalizedType = typeof normalizePropertyType === 'function' ? normalizePropertyType(p.type) : p.type;
        const selectedTypes = window._mapTypeFilters?.length ? window._mapTypeFilters : (window._mapTypeFilter ? [window._mapTypeFilter] : []);
        if (selectedTypes.length && !selectedTypes.includes(normalizedType)) return false;
        if (Number(p.beds || 0) < Number(window._mapBedsMin || 0)) return false;
        if (Number(p.baths || 0) < Number(window._mapBathsMin || 0)) return false;
        if (p.intent !== 'Rent' && (p.price < Number(window._mapPriceMin ?? 0) || p.price > Number(window._mapPriceMax ?? 50))) return false;
        return true;
    }

    function renderPinClusters() {
        clusterLayer.clearLayers();
        const bounds = map.getBounds();
        const visibleMarkers = markers.filter(({ data }) =>
            bounds.contains([data.lat, data.lng]) && matchesMapFilters(data)
        );
        const cellSize = 88;
        const clusterDistance = 76;
        const positions = visibleMarkers.map(({ data }) =>
            map.latLngToContainerPoint([data.lat, data.lng])
        );
        const parents = visibleMarkers.map((_, index) => index);
        const findRoot = index => {
            if (parents[index] !== index) parents[index] = findRoot(parents[index]);
            return parents[index];
        };
        const buckets = new Map();

        positions.forEach((point, index) => {
            const cellX = Math.floor(point.x / cellSize);
            const cellY = Math.floor(point.y / cellSize);
            for (let x = cellX - 1; x <= cellX + 1; x++) {
                for (let y = cellY - 1; y <= cellY + 1; y++) {
                    for (const neighborIndex of buckets.get(`${x}:${y}`) || []) {
                        const neighbor = positions[neighborIndex];
                        if (point.distanceTo(neighbor) <= clusterDistance) {
                            const root = findRoot(index);
                            parents[root] = findRoot(neighborIndex);
                        }
                    }
                }
            }
            const key = `${cellX}:${cellY}`;
            if (!buckets.has(key)) buckets.set(key, []);
            buckets.get(key).push(index);
        });

        const groups = new Map();
        visibleMarkers.forEach((entry, index) => {
            const root = findRoot(index);
            if (!groups.has(root)) groups.set(root, []);
            groups.get(root).push(entry);
        });
        const visibleMarkerSet = new Set(visibleMarkers.map(entry => entry.marker));
        markers.forEach(({ marker }) => {
            const visible = visibleMarkerSet.has(marker);
            marker.setOpacity(visible ? 1 : 0);
            const element = marker.getElement();
            if (element) element.style.pointerEvents = visible ? '' : 'none';
        });

        groups.forEach(group => {
            if (group.length < 2) return;
            group.forEach(({ marker }) => {
                marker.setOpacity(0);
                const element = marker.getElement();
                if (element) element.style.pointerEvents = 'none';
            });
            const center = L.latLng(
                group.reduce((sum, entry) => sum + entry.data.lat, 0) / group.length,
                group.reduce((sum, entry) => sum + entry.data.lng, 0) / group.length
            );
            const clusterMarker = L.marker(center, {
                icon: L.divIcon({
                    className: 'map-property-cluster-icon',
                    html: `<button type="button" class="map-property-cluster" aria-label="Show ${group.length} properties">${group.length} Properties</button>`,
                    iconSize: [100, 48],
                    iconAnchor: [50, 24]
                }),
                keyboard: true,
                zIndexOffset: 1000
            }).addTo(clusterLayer);
            clusterMarker.on('click', () => {
                focusedClusterIds = new Set(group.map(entry => String(entry.data.id)));
                updateSidebar();
                const clusterBounds = L.latLngBounds(group.map(entry => [entry.data.lat, entry.data.lng]));
                const targetZoom = Math.min(map.getBoundsZoom(clusterBounds, false, L.point(64, 64)), map.getZoom() + 3, 17);
                navigatingToCluster = targetZoom > map.getZoom()
                    || !map.getCenter().equals(clusterBounds.getCenter(), 1e-7);
                if (navigatingToCluster) {
                    map.once('moveend', () => { navigatingToCluster = false; });
                }
                map.flyToBounds(clusterBounds, {
                    padding: [64, 64],
                    maxZoom: targetZoom,
                    duration: 0.8
                });
            });
        });
    }

    function schedulePinClusterRender() {
        if (clusterRenderTimeout !== null) window.clearTimeout(clusterRenderTimeout);
        clusterRenderTimeout = window.setTimeout(() => {
            clusterRenderTimeout = null;
            renderPinClusters();
        }, 40);
    }

    window._refreshMapListings = () => {
        const wasProgrammaticMove = isProgrammaticMove;
        isProgrammaticMove = false;
        updateSidebar();
        isProgrammaticMove = wasProgrammaticMove;
        schedulePinClusterRender();
    };
    attachMapRadiusSelection(map, {
        onSelect(center) {
            focusedClusterIds = null;
            window._mapSelectionCenter = center;
            if (typeof window._applyMapFilters === 'function') window._applyMapFilters();
        }
    });
    const clearFocusedCluster = () => {
        if (navigatingToCluster || !focusedClusterIds) return;
        focusedClusterIds = null;
        updateSidebar();
    };
    map.on('zoomstart dragstart', clearFocusedCluster);
    map.on('moveend', updateSidebar);
    map.on('moveend zoomend', schedulePinClusterRender);
    setTimeout(updateSidebar, 100);
    setTimeout(schedulePinClusterRender, 100);

    // Geocode missing coordinates on the fly to support legacy listings
    withoutCoords.forEach((l, index) => {
        setTimeout(() => {
            fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(l.location)}&countrycodes=IN&limit=1`)
                .then(res => res.json())
                .then(data => {
                    if (data && data.length > 0) {
                        const item = data[0];
                        const lat = parseFloat(item.lat);
                        const lng = parseFloat(item.lon);
                        
                        const updatedListing = { ...l, lat, lng };
                        markersData.push(updatedListing);
                        
                        const icon = L.divIcon({
                            className: 'bg-transparent border-none',
                            html: `
                              <div id="pin-${l.id}" class="map-pin-wrapper" style="
                                position: relative;
                                transform: translate(-50%, -50%);
                                display: inline-flex;
                                align-items: center;
                                gap: 5px;
                                background: white;
                                border: 2px solid ${l.intent === 'Rent' ? '#059669' : '#0f172a'};
                                border-radius: 999px;
                                padding: 4px 10px 4px 6px;
                                box-shadow: 0 2px 8px rgba(0,0,0,0.12);
                                cursor: pointer;
                                transition: all 0.2s ease;
                                white-space: nowrap;
                              ">
                                <div class="pin-dot" style="
                                  width: 8px;
                                  height: 8px;
                                  background: ${l.intent === 'Rent' ? '#059669' : '#0f172a'};
                                  border-radius: 50%;
                                  flex-shrink: 0;
                                  transition: all 0.2s ease;
                                "></div>
                                <span class="pin-label" style="
                                  font-family: Outfit, sans-serif;
                                  font-size: 12px;
                                  font-weight: 800;
                                  color: ${l.intent === 'Rent' ? '#059669' : '#0f172a'};
                                  letter-spacing: 0.01em;
                                ">${formatMapPrice(l.price, l.intent)}</span>
                              </div>
                            `,
                            iconSize: [120, 44],
                            iconAnchor: [60, 22]
                        });
                        
                        const marker = L.marker([lat, lng], { icon }).addTo(map);
                        marker.bindPopup(`
                            <div class="p-2 min-w-[150px]">
                                <h4 class="font-bold text-sm text-slate-900">${formatListingPrice(l.price, l.intent)}</h4>
                                <p class="text-xs font-medium text-slate-500 mt-0.5">${escHtml(l.title)}</p>
                                <div class="flex items-center gap-2 mt-2 text-slate-600 text-[10px] font-bold">
                                    <span>${formatBhk(l.beds)}</span> &bull; <span>${l.baths} BATHS</span>
                                </div>
                                <button onclick="window.location.href='property-details.html?id=${l.id}'" class="mt-3 w-full bg-slate-900 text-white px-3 py-1.5 rounded text-[10px] uppercase font-bold hover:bg-slate-800 transition-colors">View Details</button>
                            </div>
                        `, { closeButton: false, offset: [0, -35] });
                        
                        marker.on('click', () => selectListing(l.id, true));
                        marker.on('mouseover', () => {
                            const wrapper = document.getElementById(`pin-${l.id}`);
                            if (wrapper) {
                                const tooltip = wrapper.querySelector('.pin-tooltip');
                                if (tooltip) {
                                    tooltip.style.opacity = '1';
                                    tooltip.style.transform = 'translateX(-50%) translateY(0)';
                                }
                            }
                        });
                        marker.on('mouseout', () => {
                            if (activeListingId == l.id) return;
                            const wrapper = document.getElementById(`pin-${l.id}`);
                            if (wrapper) {
                                const tooltip = wrapper.querySelector('.pin-tooltip');
                                if (tooltip) {
                                    tooltip.style.opacity = '0';
                                    tooltip.style.transform = 'translateX(-50%) translateY(4px)';
                                }
                            }
                        });
                        markers.push({ marker, data: updatedListing });
                        
                        updateSidebar();
                        schedulePinClusterRender();
                    }
                })
                .catch(err => console.error('On-the-fly geocoding failed:', err));
        }, index * 1000); // 1-second delay between requests to comply with Nominatim's strict rate limits
    });

    // Map Search
    const searchInput = document.getElementById('map-location-search');
    const searchBtn = document.getElementById('map-search-btn');
    const resultsContainer = document.getElementById('map-search-results');
    let debounceTimer;

    if (searchBtn && searchInput) {
        searchBtn.onclick = () => {
            const val = searchInput.value.trim();
            if (val) {
                 fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(val)}&countrycodes=IN&limit=1`)
                    .then(res => res.json())
                    .then(data => {
                        if (data.length > 0) {
                            const item = data[0];
                            map.flyTo([item.lat, item.lon], 15, { animate: true, duration: 1 });
                            showToast(`Showing results near ${item.display_name.split(',')[0]}`);
                        }
                    });
            }
        };
        searchInput.onkeypress = (e) => { if (e.key === 'Enter') searchBtn.click(); };

        if (resultsContainer) {
            searchInput.addEventListener('input', (e) => {
                clearTimeout(debounceTimer);
                const query = e.target.value.trim();
                if (query.length < 3) { resultsContainer.classList.add('hidden'); return; }
                
                debounceTimer = setTimeout(() => {
                    fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&countrycodes=IN&limit=5`)
                        .then(res => res.json())
                        .then(data => {
                            resultsContainer.innerHTML = '';
                            if (data.length === 0) {
                                resultsContainer.innerHTML = '<div class="p-4 text-sm text-slate-500 font-medium">No locations found.</div>';
                            } else {
                                data.forEach(item => {
                                    const div = document.createElement('div');
                                    div.className = 'px-4 py-3 hover:bg-slate-50 cursor-pointer border-b border-slate-100 last:border-0 transition-colors flex items-center gap-3';
                                    div.innerHTML = `<span class="material-symbols-outlined text-slate-400 text-[18px]">location_on</span><span class="text-xs font-medium text-slate-700 truncate" title="${item.display_name}">${item.display_name}</span>`;
                                    div.onclick = () => {
                                        searchInput.value = item.display_name.split(',')[0];
                                        resultsContainer.classList.add('hidden');
                                        map.flyTo([item.lat, item.lon], 15, { animate: true, duration: 1 });
                                        showToast(`Showing results near ${item.display_name.split(',')[0]}`);
                                    };
                                    resultsContainer.appendChild(div);
                                });
                            }
                            resultsContainer.classList.remove('hidden');
                            resultsContainer.classList.add('flex');
                        });
                }, 300);
            });
            document.addEventListener('click', (e) => {
                if (!searchInput.contains(e.target) && !resultsContainer.contains(e.target)) {
                    resultsContainer.classList.add('hidden');
                }
            });
        }
    }
}

function setupRecommendedListingsControls() {
    const track = document.getElementById('recommended-listings-track');
    const controls = document.getElementById('recommended-listings-controls');
    const previous = document.getElementById('recommended-listings-prev');
    const next = document.getElementById('recommended-listings-next');
    if (!track || !controls || !previous || !next) return;

    const update = () => {
        const canScroll = track.scrollWidth > track.clientWidth + 4;
        controls.classList.toggle('hidden', !canScroll);
        controls.classList.toggle('flex', canScroll);
        previous.disabled = track.scrollLeft <= 4;
        next.disabled = track.scrollLeft + track.clientWidth >= track.scrollWidth - 4;
    };
    previous.onclick = () => track.scrollBy({ left: -Math.max(240, track.clientWidth * 0.85), behavior: 'smooth' });
    next.onclick = () => track.scrollBy({ left: Math.max(240, track.clientWidth * 0.85), behavior: 'smooth' });
    track.onscroll = update;
    window.addEventListener('resize', update, { passive: true });
    requestAnimationFrame(update);
}

async function loadRecommendedListings(currentListing) {
    const track = document.getElementById('recommended-listings-track');
    const subtitle = document.getElementById('recommended-listings-subtitle');
    if (!track) return;
    try {
        const { data, error } = await supabase.rpc('get_recommended_listings', {
            p_listing_id: currentListing.id,
            p_limit: 6
        });
        if (error) throw error;
        const rows = (data || []).map(row => ({ ...(row.listing || {}), distance_km: row.distance_km }));
        if (!rows.length) {
            track.innerHTML = '<div class="w-full rounded-2xl border border-slate-100 bg-slate-50 px-5 py-8 text-center text-sm font-medium text-slate-500">No similar listings are available right now.</div>';
            if (subtitle) subtitle.textContent = 'We’ll show new matches here as they become available';
            setupRecommendedListingsControls();
            return;
        }
        track.innerHTML = rows.map(listing => {
            const id = encodeURIComponent(String(listing.id));
            const type = normalizePropertyType(listing.type || 'Property');
            const distance = Number.isFinite(Number(listing.distance_km)) ? `${Number(listing.distance_km).toFixed(1)} km away` : 'More homes to explore';
            const facts = [listing.beds !== null && listing.beds !== undefined ? formatBhk(listing.beds) : null,
                listing.sqft ? `${Number(listing.sqft).toLocaleString('en-IN')} sq ft` : null].filter(Boolean).join(' · ');
            return `<a href="property-details.html?id=${id}" class="group w-full shrink-0 snap-start overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-md sm:w-[calc(50%-8px)] xl:w-[calc(33.333%-11px)]">
                <div class="relative h-44 overflow-hidden bg-slate-100"><img loading="lazy" src="${escHtml(listing.img || MEDIA_PLACEHOLDER)}" onerror="this.onerror=null;this.src='${MEDIA_PLACEHOLDER}'" alt="${escHtml(listing.title || 'Recommended property')}" class="h-full w-full object-cover transition duration-500 group-hover:scale-105"><span class="absolute left-3 top-3 rounded-full bg-white/95 px-3 py-1 text-[10px] font-black uppercase tracking-wide text-slate-700">${escHtml(listing.intent === 'Rent' ? 'For Rent' : 'For Sale')}</span></div>
                <div class="p-4"><p class="text-xs font-bold text-slate-500">${escHtml(type)}</p><h4 class="mt-1 truncate text-base font-black text-slate-900">${escHtml(listing.title || 'Property listing')}</h4><p class="mt-1 truncate text-sm font-medium text-slate-500">${escHtml(listing.location || '')}</p><div class="mt-3 flex min-h-5 items-center justify-between gap-2 text-[11px] font-semibold text-slate-400"><span class="truncate">${escHtml(facts || distance)}</span>${facts ? `<span class="shrink-0">${escHtml(distance)}</span>` : ''}</div><p class="mt-3 text-lg font-black text-slate-900">${formatListingPrice(listing.price, listing.intent, { html: true })}</p></div>
            </a>`;
        }).join('');
        if (subtitle) subtitle.textContent = 'Similar homes nearby, matched by location, type, size and price';
        setupRecommendedListingsControls();
    } catch (error) {
        console.error('Could not load recommended listings:', error);
        track.innerHTML = '<div class="w-full rounded-2xl border border-slate-100 bg-slate-50 px-5 py-8 text-center text-sm font-medium text-slate-500">Recommended listings couldn’t be loaded. Please refresh to try again.</div>';
        if (subtitle) subtitle.textContent = 'Similar homes picked for you';
    }
}

async function initBuyerDetailsPage() {
    const id = new URLSearchParams(window.location.search).get('id');
    if (!id) return;

    // Fetch from Supabase
    const { data: l, error } = await supabase.from('listings').select('*').eq('id', id).single();
    if (error || !l) {
        showToast('Property not found.');
        return;
    }

    l.type = normalizePropertyType(l.type);

    const detailWishlistButton = document.getElementById('detail-wishlist-btn');
    if (detailWishlistButton) detailWishlistButton.dataset.listingId = String(l.id);
    if (window.refreshWishlistUI) await window.refreshWishlistUI();

    // Check if the user is authorized to view non-Active properties
    const { data: { session } } = await supabase.auth.getSession();
    const isOwner = session && session.user && session.user.id === l.broker_id;
    const { data: viewerProfile } = session
        ? await supabase.from('profiles').select('role').eq('id', session.user.id).maybeSingle()
        : { data: null };
    const actualViewerRole = viewerProfile?.role;
    const isStaff = ['Admin', 'Employee 1', 'Employee 2'].includes(actualViewerRole);
    const isAdminPreview = actualViewerRole === 'Admin' && new URLSearchParams(window.location.search).get('adminPreview') === '1';
    let isDealBuyer = false;
    if (actualViewerRole === 'Buyer' && !isBuyerVisibleListing(l)) {
        const { data: buyerDeal } = await supabase.from('listing_deals').select('id')
            .eq('listing_id', l.id).eq('buyer_id', session.user.id).eq('status', 'confirmed').maybeSingle();
        isDealBuyer = Boolean(buyerDeal);
    }
    if (!isBuyerVisibleListing(l) && !isOwner && !isStaff && !isAdminPreview && !isDealBuyer) {
        showToast('Property details are pending review or unavailable.', true);
        setTimeout(() => { window.location.href = 'properties.html'; }, 2000);
        return;
    }

    // Load recommendations independently so the detail page and its skeleton remain responsive.
    void loadRecommendedListings(l);

    // Render Moderation History timeline for owner or staff
    if (isOwner || isStaff) {
        const modHistorySec = document.getElementById('moderation-history-section');
        const modHistoryTimeline = document.getElementById('moderation-history-timeline');
        if (modHistorySec && modHistoryTimeline) {
            try {
                const { data: logs, error: logsError } = await supabase
                    .from('listing_status_history')
                    .select('*, profiles(full_name, role)')
                    .eq('listing_id', id)
                    .order('created_at', { ascending: false });

                if (logsError) throw logsError;

                modHistorySec.classList.remove('hidden');

                if (!logs || logs.length === 0) {
                    modHistoryTimeline.innerHTML = `<div class="text-xs text-slate-400 italic">No moderation history logged yet.</div>`;
                } else {
                    modHistoryTimeline.innerHTML = logs.map(log => {
                        const dateStr = log.created_at ? new Date(log.created_at).toLocaleString('en-IN') : '—';
                        const newStatusVal = log.new_status === 'Active' ? 'Approved' : log.new_status;
                        const oldStatusVal = log.old_status ? (log.old_status === 'Active' ? 'Approved' : log.old_status) : 'None';
                        
                        let dotColor = 'bg-slate-400';
                        if (log.new_status === 'Active') dotColor = 'bg-emerald-500 ring-4 ring-emerald-100';
                        else if (log.new_status === 'Rejected') dotColor = 'bg-rose-500 ring-4 ring-rose-100';
                        else if (log.new_status === 'Suspended') dotColor = 'bg-slate-700 ring-4 ring-slate-200';
                        else if (log.new_status === 'Under Review') dotColor = 'bg-blue-500 ring-4 ring-blue-100';
                        else if (log.new_status === 'Pending') dotColor = 'bg-amber-500 ring-4 ring-amber-100';

                        return `
                            <div class="relative">
                                <!-- Timeline Dot -->
                                <div class="absolute left-0 top-1.5 w-3 h-3 rounded-full -translate-x-[30.5px] ${dotColor}"></div>
                                <div class="flex flex-col gap-1 font-sans">
                                    <div class="flex items-center gap-2">
                                        <span class="text-xs font-bold text-slate-800">
                                            ${oldStatusVal} ➔ ${newStatusVal}
                                        </span>
                                        <span class="text-[10px] text-slate-400 font-semibold">• ${dateStr}</span>
                                    </div>
                                    <p class="text-xs text-slate-600 font-medium">
                                        Changed by: <span class="font-bold text-slate-700">${log.profiles?.full_name || 'System'}</span> 
                                        (${log.profiles?.role || 'System'})
                                    </p>
                                    <div class="text-xs bg-slate-50 border border-slate-100 rounded-lg p-2.5 mt-1 text-slate-500 italic font-medium">
                                        "${log.reason}"
                                    </div>
                                </div>
                            </div>
                        `;
                    }).join('');
                }
            } catch (err) {
                console.error("Failed to load moderation history:", err);
            }
        }
    }

    // Update top status badge dynamically
    const statusBadge = document.getElementById('detail-status-badge');
    if (statusBadge) {
        statusBadge.textContent = l.status === 'Rented' && l.available_from
            ? `${l.status} · ${listingAvailabilityMarkup(l).replace(/<[^>]*>/g, '')}`
            : (l.status || '—');
        const statusTone = {
            Active: 'bg-emerald-100 text-emerald-800',
            Pending: 'bg-amber-100 text-amber-800',
            'Under Review': 'bg-blue-100 text-blue-800',
            Flagged: 'bg-rose-100 text-rose-800',
            Rejected: 'bg-rose-100 text-rose-800',
            Suspended: 'bg-slate-200 text-slate-800',
            Sold: 'bg-slate-200 text-slate-800',
            Rented: 'bg-violet-100 text-violet-800'
        };
        statusBadge.className = `rounded-full px-3 py-1 text-[10px] font-bold uppercase tracking-widest ${statusTone[l.status] || 'bg-slate-100 text-slate-700'}`;
    }

    if (isAdminPreview) {
        const banner = document.createElement('div');
        banner.id = 'admin-preview-banner';
        banner.className = 'fixed top-0 left-0 right-0 z-[999] bg-amber-500 text-amber-950 text-center text-xs font-black uppercase tracking-widest py-2 flex items-center justify-center gap-2';
        banner.innerHTML = `<span class="material-symbols-outlined text-[16px]">admin_panel_settings</span> Admin Preview Mode — Status: ${l.status} — Changes made here are live`;
        document.body.prepend(banner);
        document.body.style.paddingTop = '96px';

        // Push down the fixed navigation bar
        const navBar = document.querySelector('nav');
        if (navBar) {
            navBar.style.top = '32px';
        }

        // Hide buyer navigation links (Search your home, Services)
        const navContainer = document.querySelector('nav .hidden.md\\:flex');
        if (navContainer) {
            navContainer.style.setProperty('display', 'none', 'important');
        }

        // Append "Admin Preview" tag next to logo
        const logoContainer = Array.from(document.querySelectorAll('a')).find(a => a.textContent === 'Dhundho')?.parentElement;
        if (logoContainer && !document.getElementById('admin-preview-tag')) {
            const adminTag = document.createElement('span');
            adminTag.id = 'admin-preview-tag';
            adminTag.className = 'bg-slate-900 text-white px-2.5 py-1 rounded-md text-[10px] font-black tracking-widest uppercase ml-2';
            adminTag.textContent = 'Admin Preview';
            logoContainer.appendChild(adminTag);
        }

        // Hide profile button in nav
        const rightContainer = document.querySelector('nav .flex.items-center.gap-4');
        if (rightContainer) {
            const profileBtn = Array.from(rightContainer.querySelectorAll('button')).find(btn => btn.querySelector('span')?.textContent === 'account_circle');
            if (profileBtn) {
                profileBtn.style.setProperty('display', 'none', 'important');
            }
        }

        // Hide buyer actions
        const inquiryForm = document.getElementById('buyer-inquiry-form');
        const chatSection = document.getElementById('buyer-chat-section');
        const reportBtn = document.getElementById('report-listing-btn');
        if (inquiryForm) inquiryForm.classList.add('hidden');
        if (chatSection) chatSection.classList.add('hidden');
        if (reportBtn) reportBtn.classList.add('hidden');

        // Create Moderation Panel
        const modPanel = document.createElement('div');
        modPanel.id = 'admin-moderation-panel';
        modPanel.className = 'space-y-6 mt-6 pt-6 border-t border-slate-100';
        
        let statusBadgeClass = 'bg-slate-100 text-slate-800';
        if (l.status === 'Active') statusBadgeClass = 'bg-emerald-100 text-emerald-800';
        else if (l.status === 'Pending') statusBadgeClass = 'bg-amber-100 text-amber-800';
        else if (l.status === 'Flagged') statusBadgeClass = 'bg-rose-100 text-rose-800';
        else if (l.status === 'Sold') statusBadgeClass = 'bg-slate-100 text-slate-800';
        else if (l.status === 'Rented') statusBadgeClass = 'bg-violet-100 text-violet-800';

        const updateButtonsVisibility = (status) => {
            const showApprove = status !== 'Active';
            const showFlag = status !== 'Flagged' && status !== 'Sold' && status !== 'Rented';
            
            const approveBtn = modPanel.querySelector('#mod-approve-btn');
            const flagBtn = modPanel.querySelector('#mod-flag-btn');
            
            if (approveBtn) {
                if (showApprove) approveBtn.classList.remove('hidden');
                else approveBtn.classList.add('hidden');
            }
            if (flagBtn) {
                if (showFlag) flagBtn.classList.remove('hidden');
                else flagBtn.classList.add('hidden');
            }
        };

        modPanel.innerHTML = `
            <div>
                <h4 class="text-sm font-bold uppercase tracking-widest text-slate-400 mb-2">Moderation Console</h4>
                <div class="flex items-center gap-2 mb-4 bg-slate-50 p-3 rounded-2xl border border-slate-100">
                    <span class="text-xs font-bold text-slate-500">Current Status:</span>
                    <span class="px-2.5 py-1 rounded text-xs font-bold uppercase tracking-wider ${statusBadgeClass}" id="mod-status-badge">
                        ${l.status}
                    </span>
                </div>
            </div>
            <div class="flex flex-col gap-3">
                <button id="mod-approve-btn" class="w-full flex items-center justify-center gap-2 py-3.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-2xl font-bold text-sm transition-colors shadow-sm ${l.status === 'Active' ? 'hidden' : ''}">
                    <span class="material-symbols-outlined text-[20px]">check_circle</span>
                    Approve Listing
                </button>
                <button id="mod-flag-btn" class="w-full flex items-center justify-center gap-2 py-3.5 bg-amber-500 hover:bg-amber-600 text-white rounded-2xl font-bold text-sm transition-colors shadow-sm ${(l.status === 'Flagged' || l.status === 'Sold' || l.status === 'Rented') ? 'hidden' : ''}">
                    <span class="material-symbols-outlined text-[20px]">flag</span>
                    Flag Listing
                </button>
                <button id="mod-delete-btn" class="w-full flex items-center justify-center gap-2 py-3.5 bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-100 rounded-2xl font-bold text-sm transition-colors">
                    <span class="material-symbols-outlined text-[20px]">delete</span>
                    Delete Listing
                </button>
            </div>
        `;

        if (inquiryForm && inquiryForm.parentElement) {
            inquiryForm.parentElement.appendChild(modPanel);
        }

        // Bind handler functions
        const approveBtn = modPanel.querySelector('#mod-approve-btn');
        if (approveBtn) {
            approveBtn.onclick = async () => {
                if (confirm(`Are you sure you want to approve "${l.title}"?`)) {
                    const { error } = await supabase.from('listings').update({ status: 'Active' }).eq('id', l.id);
                    if (error) {
                        showToast(error.message, true);
                    } else {
                        showToast('✓ Listing approved successfully');
                        l.status = 'Active';
                        const badge = document.getElementById('mod-status-badge');
                        if (badge) {
                            badge.textContent = 'Active';
                            badge.className = 'px-2.5 py-1 rounded text-xs font-bold uppercase tracking-wider bg-emerald-100 text-emerald-800';
                        }
                        if (statusBadge) {
                            statusBadge.textContent = 'Active';
                            statusBadge.className = 'bg-emerald-100 text-emerald-800 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-widest';
                        }
                        const topBanner = document.getElementById('admin-preview-banner');
                        if (topBanner) {
                            topBanner.innerHTML = `<span class="material-symbols-outlined text-[16px]">admin_panel_settings</span> Admin Preview Mode — Status: Active — Changes made here are live`;
                        }
                        updateButtonsVisibility('Active');
                    }
                }
            };
        }

        const flagBtn = modPanel.querySelector('#mod-flag-btn');
        if (flagBtn) {
            flagBtn.onclick = async () => {
                if (confirm(`Are you sure you want to flag "${l.title}"?`)) {
                    const { error } = await supabase.from('listings').update({ status: 'Flagged' }).eq('id', l.id);
                    if (error) {
                        showToast(error.message, true);
                    } else {
                        showToast('✓ Listing flagged successfully');
                        l.status = 'Flagged';
                        const badge = document.getElementById('mod-status-badge');
                        if (badge) {
                            badge.textContent = 'Flagged';
                            badge.className = 'px-2.5 py-1 rounded text-xs font-bold uppercase tracking-wider bg-rose-100 text-rose-800';
                        }
                        if (statusBadge) {
                            statusBadge.textContent = 'Flagged';
                            statusBadge.className = 'bg-rose-100 text-rose-800 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-widest';
                        }
                        const topBanner = document.getElementById('admin-preview-banner');
                        if (topBanner) {
                            topBanner.innerHTML = `<span class="material-symbols-outlined text-[16px]">admin_panel_settings</span> Admin Preview Mode — Status: Flagged — Changes made here are live`;
                        }
                        updateButtonsVisibility('Flagged');
                    }
                }
            };
        }

        const deleteBtn = modPanel.querySelector('#mod-delete-btn');
        if (deleteBtn) {
            deleteBtn.onclick = async () => {
                if (confirm(`Are you sure you want to permanently delete "${l.title}"? This cannot be undone.`)) {
                    const { error } = await supabase.from('listings').delete().eq('id', l.id);
                    if (error) {
                        showToast(error.message, true);
                    } else {
                        showToast('✓ Listing deleted successfully');
                        setTimeout(() => {
                            window.close();
                        }, 1000);
                    }
                }
            };
        }
    }

    // Increment view count — but only if the viewer is NOT the listing owner
    if (!isOwner) {
        await supabase.rpc('increment_listing_views', { listing_id: id });
        l.views = (l.views || 0) + 1;
    }

    // Fetch and populate actual broker profile from Supabase
    let brokerName = 'Listing contact';
    let brokerRole = 'Contact for this property';
    let brokerImg = MEDIA_PLACEHOLDER;
    
    if (l.broker_id) {
        const brokerProfile = await fetchPublicBrokerIdentity(l.broker_id);
        if (brokerProfile) {
            if (brokerProfile.full_name) {
                brokerName = brokerProfile.full_name;
            }
            brokerRole = brokerProfile.role || 'Broker, Dhundho';
            brokerImg = brokerProfile.avatar_url || MEDIA_PLACEHOLDER;
        }
    }
    
    const brokerNameEl = document.getElementById('detail-broker-name');
    if (brokerNameEl) {
        if (l.broker_id) {
            brokerNameEl.innerHTML = `<a href="/profile.html?id=${l.broker_id}" target="_blank" class="hover:text-slate-600 hover:underline flex items-center gap-1 transition-colors">
                ${escHtml(brokerName)}
                <span class="material-symbols-outlined text-[16px] inline-block font-normal">open_in_new</span>
            </a>`;
        } else {
            brokerNameEl.textContent = brokerName;
        }
    }
    
    const brokerRoleEl = document.getElementById('detail-broker-role');
    if (brokerRoleEl) brokerRoleEl.textContent = brokerRole;

    const brokerImgEl = document.getElementById('detail-broker-img');
    if (brokerImgEl) {
        brokerImgEl.src = brokerImg;
        if (l.broker_id) {
            brokerImgEl.classList.add('cursor-pointer', 'hover:opacity-95', 'transition-opacity');
            brokerImgEl.onclick = () => {
                window.open(`/profile.html?id=${l.broker_id}`, '_blank');
            };
        }
    }

    // Update page title
    document.title = `${l.title} — EstatePro`;

    // Property gallery from listing_media
    const galleryContainer = document.getElementById('property-gallery-container');
    if (galleryContainer) {
        const { data: mediaRows } = await supabase
            .from('listing_media')
            .select('url, media_type, sort_order, is_cover')
            .eq('listing_id', id)
            .order('sort_order', { ascending: true });
        const mediaItems = (mediaRows || []).map(row => ({
            url: row.url,
            media_type: row.media_type,
            is_cover: row.is_cover
        }));
        renderInteractiveGallery(galleryContainer, mediaItems, l.img);
    } else {
        const heroImg = document.querySelector('.hero-img');
        if (heroImg) heroImg.src = l.img || MEDIA_PLACEHOLDER;
    }

    // Price
    const priceEl = document.getElementById('detail-price');
    if (priceEl) priceEl.innerHTML = formatListingPrice(l.price, l.intent, { html: true });

    // Title & address
    const titleEl = document.getElementById('detail-title');
    if (titleEl) titleEl.textContent = l.title;
    const addrEl = document.getElementById('detail-address');
    if (addrEl) addrEl.innerHTML = `<span class="material-symbols-outlined text-[20px]">location_on</span><span>${escHtml(l.location || 'Location unavailable')}</span>`;

    // Stats
    const bedsEl = document.getElementById('detail-beds');
    if (bedsEl) bedsEl.textContent = formatBhk(l.beds);
    const bathsEl = document.getElementById('detail-baths');
    if (bathsEl) bathsEl.textContent = l.baths;
    const sqftEl = document.getElementById('detail-sqft');
    if (sqftEl) {
        const sqft = Number(l.sqft);
        sqftEl.textContent = l.sqft == null || !Number.isFinite(sqft) ? '—' : sqft.toLocaleString('en-IN');
    }
    const typeEl = document.getElementById('detail-type');
    if (typeEl) typeEl.textContent = l.type;
    const listedDateEl = document.getElementById('detail-listed-date');
    const daysOldEl = document.getElementById('detail-days-old');
    if (listedDateEl && daysOldEl) {
        const age = listingAge(l.created_at);
        listedDateEl.textContent = age.date;
        daysOldEl.textContent = age.label || 'Listed Date';
    }

    const viewsEl = document.getElementById('detail-views');
    if (viewsEl) viewsEl.textContent = (l.views || 0).toLocaleString('en-IN');

    const intentLabel = l.intent === 'Rent' ? 'For Rent' : 'For Sale';
    const intentEl = document.getElementById('detail-intent');
    if (intentEl) {
        intentEl.textContent = intentLabel;
        intentEl.classList.remove('hidden');
    }
    const termsIntentEl = document.getElementById('detail-terms-intent');
    if (termsIntentEl) {
        termsIntentEl.textContent = intentLabel;
    }
    const depositEl = document.getElementById('detail-deposit');
    if (depositEl) {
        const deposit = Number(l.deposit);
        depositEl.textContent = l.deposit == null || l.deposit === '' || !Number.isFinite(deposit)
            ? 'Not specified'
            : `₹${deposit.toLocaleString('en-IN')}`;
    }
    const brokerageEl = document.getElementById('detail-brokerage');
    if (brokerageEl) {
        const brokerage = Number(l.brokerage);
        const brokerageType = normalizeBrokerageType(l.brokerage_type) === 'annually' ? 'Annually' : 'One Time';
        brokerageEl.textContent = l.brokerage == null || l.brokerage === '' || !Number.isFinite(brokerage)
            ? 'Not specified'
            : `${brokerage.toLocaleString('en-IN')} · ${brokerageType}`;
    }
    const descriptionSection = document.getElementById('listing-description-section');
    const descriptionEl = document.getElementById('detail-description');
    const description = typeof l.about_listing === 'string' ? l.about_listing.trim() : '';
    if (descriptionSection && descriptionEl) {
        descriptionEl.textContent = description;
        descriptionSection.classList.toggle('hidden', !description);
    }

    const reportBtn = document.getElementById('report-listing-btn');
    if (reportBtn) {
        reportBtn.onclick = () => {
            window.openReportModal('listing', l.id, l.title);
        };
    }

    // ── [Photo Overlay Toast] ──
    const photoBtn = Array.from(document.querySelectorAll('span, div')).find((s) => s.textContent.includes('View All 24 Photos'))?.closest('div');
    if (photoBtn) {
        photoBtn.classList.add('cursor-pointer');
        photoBtn.addEventListener('click', () => showToast('Additional photos are demo-only in this build.'));
    }

    // Inquiry vs Chat logic
    const { data: { user } } = await supabase.auth.getUser();
    const role = localStorage.getItem('role');
    
    const form = document.getElementById('buyer-inquiry-form');
    const submitBtn = document.getElementById('contact-agent-btn');
    // First contact remains an inquiry for both signed-in buyers and guests.
    // Chat is opened after the broker replies and creates a conversation.
    if (form && submitBtn) {
            if (user && role === 'Buyer') {
                const { data: buyerProfile } = await supabase.from('profiles').select('full_name,email,phone').eq('id', user.id).maybeSingle();
                const nameParts = (buyerProfile?.full_name || '').trim().split(/\s+/);
                const first = document.getElementById('buyer-first-name');
                const last = document.getElementById('buyer-last-name');
                const emailInput = document.getElementById('buyer-email');
                const phoneInput = document.getElementById('buyer-phone');
                if (first && !first.value) first.value = nameParts[0] || '';
                if (last && !last.value) last.value = nameParts.slice(1).join(' ');
                if (emailInput && !emailInput.value) emailInput.value = buyerProfile?.email || user.email || '';
                if (phoneInput && !phoneInput.value) phoneInput.value = buyerProfile?.phone || '';
            }
            // Allow Enter key on text inputs (not textarea) to trigger submit
            ['buyer-first-name', 'buyer-last-name', 'buyer-email', 'buyer-phone'].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.addEventListener('keydown', (e) => { if (e.key === 'Enter') submitBtn.click(); });
            });

            submitBtn.onclick = async (e) => {
                e.preventDefault();
                const firstName = document.getElementById('buyer-first-name')?.value?.trim();
                const email = document.getElementById('buyer-email')?.value?.trim();
                const message = document.getElementById('buyer-message')?.value?.trim();

                if (!firstName || !email || !message) {
                    showToast('Please fill in required fields: First Name, Email, and Message.');
                    return;
                }

                const lastName = document.getElementById('buyer-last-name')?.value?.trim() || '';
                const fullName = `${firstName} ${lastName}`.trim();
                if (window.hasProfanity && (window.hasProfanity(firstName) || window.hasProfanity(fullName) || window.hasProfanity(message))) {
                    showToast('WARNING: Swearing is strictly prohibited! Please remove all offensive language to proceed.', 'profanity');
                    return;
                }

                const phone = document.getElementById('buyer-phone')?.value?.trim();
                const type = document.getElementById('inquiry-type')?.value || 'Inquiry';
                const finalMessage = phone ? `${message} (Contact: ${phone})` : message;

                const { error } = await supabase.from('inquiries').insert([{
                    name: fullName,
                    message: finalMessage,
                    type: type,
                    read: false,
                    listing_id: l.id,
                    broker_id: l.broker_id,
                    buyer_id: user && role === 'Buyer' ? user.id : null
                }]);

                if (error) {
                    showToast('Error submitting inquiry: ' + error.message);
                } else {
                    showToast('Inquiry submitted successfully. Broker will contact you soon.');
                    form.reset();
                }
            };
    }
}

let buyerChatChannel = null;
async function initBuyerChat(buyerId, brokerId, listingId, brokerName = 'Broker') {
    activeChatNames[buyerId] = localStorage.getItem('userName') || 'You';
    activeChatNames[brokerId] = brokerName;

    const msgsEl = document.getElementById('buyer-chat-messages');
    const input = document.getElementById('buyer-chat-input');
    const sendBtn = document.getElementById('buyer-chat-send');

    if (!msgsEl || !input || !sendBtn) return;

    if (!buyerId || !brokerId || !listingId) {
        msgsEl.innerHTML = '<div class="text-center text-slate-400 font-medium my-auto absolute inset-0 flex items-center justify-center">Chat is unavailable for this listing (missing broker/buyer details).</div>';
        input.disabled = true;
        sendBtn.disabled = true;
        return;
    }

    msgsEl.innerHTML = '<div class="text-center text-slate-500 my-auto">Loading...</div>';

    const { data: conversationId, error: conversationError } = await supabase.rpc('start_direct_broker_chat', { p_broker_id: brokerId });
    if (conversationError || !conversationId) {
        msgsEl.innerHTML = `<div class="text-error">Could not open this chat: ${escHtml(conversationError?.message || 'Conversation unavailable')}</div>`;
        input.disabled = true;
        sendBtn.disabled = true;
        return;
    }

    const fetchMsgs = async () => {
        const { data: msgs, error } = await supabase
            .from('messages')
            .select('*')
            .eq('buyer_id', buyerId)
            .eq('broker_id', brokerId)
            .order('created_at', { ascending: true });

        if (error) {
            msgsEl.innerHTML = `<div class="text-error">${error.message}</div>`;
            return;
        }

        msgsEl.innerHTML = '';
        if (msgs.length === 0) {
            msgsEl.innerHTML = '<div class="text-center text-slate-400 font-medium my-auto absolute inset-0 flex items-center justify-center">Start a conversation!</div>';
        } else {
            msgs.forEach(m => window.renderMessage(m, buyerId, msgsEl));
            msgsEl.scrollTop = msgsEl.scrollHeight;
        }
    };

    await fetchMsgs();

    sendBtn.onclick = async () => {
        const content = input.value.trim();
        if (!content) return;
        if (window.hasProfanity && window.hasProfanity(content)) {
            showToast('WARNING: Swearing is strictly prohibited! Please remove all offensive language to proceed.', 'profanity');
            return;
        }
        input.value = '';
        input.disabled = true;
        sendBtn.disabled = true;

        const { error } = await supabase.from('messages').insert([{
            buyer_id: buyerId,
            broker_id: brokerId,
            listing_id: listingId,
            sender_id: buyerId,
            content: content
        }]);

        if (error) showToast('Failed to send message: ' + error.message);

        input.disabled = false;
        sendBtn.disabled = false;
        input.focus();
    };

    input.onkeypress = (e) => {
        if (e.key === 'Enter') sendBtn.click();
    };

    if (buyerChatChannel) supabase.removeChannel(buyerChatChannel);
    buyerChatChannel = supabase.channel(`buyer_chat_${conversationId}`)
        .on('postgres_changes', {
            event: 'INSERT', schema: 'public', table: 'messages', filter: `buyer_id=eq.${buyerId}`
        }, payload => {
            if (payload.new.buyer_id === buyerId && payload.new.broker_id === brokerId) {
                if (msgsEl.innerHTML.includes('Start a conversation!')) msgsEl.innerHTML = '';
                window.renderMessage(payload.new, buyerId, msgsEl);
                msgsEl.scrollTop = msgsEl.scrollHeight;
            }
        })
        .subscribe();
}

function mergeConversationRowsByPartner(rows, partnerField) {
    const ordered = [...(rows || [])].sort((a, b) => {
        const createdOrder = new Date(a.created_at || 0) - new Date(b.created_at || 0);
        return createdOrder || String(a.id).localeCompare(String(b.id));
    });
    const merged = new Map();
    ordered.forEach(row => {
        const key = String(row[partnerField]);
        const firstStarted = merged.get(key);
        if (!firstStarted) {
            merged.set(key, { ...row });
            return;
        }
        if (row.last_message_at && (!firstStarted.last_message_at || new Date(row.last_message_at) > new Date(firstStarted.last_message_at))) {
            firstStarted.last_message_at = row.last_message_at;
            firstStarted.last_message_preview = row.last_message_preview;
        }
        for (const readField of ['buyer_last_read_at', 'broker_last_read_at']) {
            if (row[readField] && (!firstStarted[readField] || new Date(row[readField]) > new Date(firstStarted[readField]))) {
                firstStarted[readField] = row[readField];
            }
        }
    });
    return [...merged.values()].sort((a, b) =>
        new Date(b.last_message_at || b.created_at || 0) - new Date(a.last_message_at || a.created_at || 0));
}

function attachChatDeleteMenu(chatRow, conversationId, onDeleted) {
    chatRow.addEventListener('contextmenu', event => {
        event.preventDefault();
        document.querySelector('[data-chat-context-menu]')?.remove();
        const menu = document.createElement('div');
        menu.dataset.chatContextMenu = 'true';
        menu.className = 'fixed z-[1000] min-w-40 rounded-lg border border-slate-200 bg-white p-1.5 shadow-xl';
        menu.style.left = `${Math.max(8, Math.min(event.clientX, window.innerWidth - 176))}px`;
        menu.style.top = `${Math.max(8, Math.min(event.clientY, window.innerHeight - 56))}px`;
        menu.innerHTML = '<button type="button" data-delete-chat class="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm font-semibold text-rose-700 hover:bg-rose-50"><span class="material-symbols-outlined text-lg">delete</span>Delete chat</button>';
        document.body.appendChild(menu);
        const dismissOutside = event => {
            if (menu.contains(event.target)) return;
            menu.remove();
            document.removeEventListener('keydown', dismissEscape);
        };
        const dismissEscape = event => {
            if (event.key !== 'Escape') return;
            menu.remove();
            document.removeEventListener('pointerdown', dismissOutside);
        };
        document.addEventListener('pointerdown', dismissOutside);
        document.addEventListener('keydown', dismissEscape);
        menu.querySelector('[data-delete-chat]').addEventListener('click', async () => {
            const button = menu.querySelector('[data-delete-chat]');
            button.disabled = true;
            button.textContent = 'Deleting…';
            const { error } = await supabase.rpc('archive_conversation_for_self', { p_conversation_id: conversationId });
            menu.remove();
            document.removeEventListener('pointerdown', dismissOutside);
            document.removeEventListener('keydown', dismissEscape);
            if (error) {
                showToast(`Could not delete chat: ${error.message}`);
                return;
            }
            onDeleted?.();
            showToast('Chat deleted from your list. The other participant keeps their chat history.');
        });
    });
}

let buyerChatsChannel = null;
async function initBuyerChatsPage() {
    const list = document.getElementById('buyer-conversation-list');
    const layout = document.getElementById('buyer-chat-layout');
    const messagesEl = document.getElementById('buyer-chat-messages');
    const header = document.getElementById('buyer-chat-header');
    const input = document.getElementById('buyer-chat-page-input');
    const send = document.getElementById('buyer-chat-page-send');
    if (!list || !layout) return;
    const { data: { user } = {} } = await supabase.auth.getUser();
    if (!user || localStorage.getItem('role') !== 'Buyer') { location.replace('/login.html'); return; }
    list.innerHTML = '<div class="p-5 text-sm text-slate-500">Loading chats…</div>';
    const { data: conversationRows, error } = await supabase.from('conversations')
        .select('id,buyer_id,broker_id,listing_id,created_at,last_message_at,last_message_preview,buyer_last_read_at')
        .eq('buyer_id', user.id).order('last_message_at', { ascending: false, nullsFirst: false });
    if (error) { list.innerHTML = `<div class="p-5 text-sm text-red-600">Could not load chats: ${escHtml(error.message)}</div>`; return; }
    const conversations = mergeConversationRowsByPartner(conversationRows, 'broker_id');
    const brokerIds = [...new Set(conversations.map(c => c.broker_id))];
    const listingIds = [...new Set(conversations.map(c => c.listing_id).filter(Boolean))];
    const [brokers, listings] = conversations.length ? await Promise.all([
        fetchRelatedProfileIdentities(brokerIds),
        listingIds.length ? supabase.from('listings').select('id,title,location').in('id', listingIds).then(r => r.data || []) : Promise.resolve([])
    ]) : [[], []];
    const brokerById = new Map((brokers || []).map(broker => [broker.id, broker]));
    const listingById = new Map(listings.map(listing => [String(listing.id), listing]));
    let active = null;
    const open = async (c, broker, listing) => {
        active = c;
        list.querySelectorAll('[data-conversation-id]').forEach(row => {
            const selected = row.dataset.conversationId === String(c.id);
            row.setAttribute('aria-current', selected ? 'true' : 'false');
            row.classList.toggle('bg-indigo-50', selected);
            row.classList.toggle('ring-1', selected);
            row.classList.toggle('ring-inset', selected);
            row.classList.toggle('ring-indigo-200', selected);
        });
        const activeItem = list.querySelector(`[data-conversation-id="${CSS.escape(String(c.id))}"]`);
        activeItem?.querySelector('.buyer-conversation-status')?.remove();
        layout.classList.add('thread-open');
        header.innerHTML = `<button type="button" id="buyer-chat-back" class="buyer-chat-back hidden mr-1 text-slate-500 items-center" aria-label="Back to conversations"><span class="material-symbols-outlined">arrow_back</span></button><div class="min-w-0"><div class="font-semibold text-sm truncate">${escHtml(broker?.full_name || 'Broker')}</div><div class="text-xs text-slate-500 truncate">${listing ? `${escHtml(listing.title || 'Property')} · ${escHtml(listing.location || '')}` : 'Direct message'}</div></div>`;
        document.getElementById('buyer-chat-back')?.addEventListener('click', () => layout.classList.remove('thread-open'));
        activeChatNames[user.id] = 'You'; activeChatNames[c.broker_id] = broker?.full_name || 'Broker';
        messagesEl.innerHTML = '<div class="text-center text-slate-500 mt-8">Loading messages…</div>';
        input.disabled = true; send.disabled = true;
        const { data: msgs, error: msgError } = await supabase.from('messages').select('*')
            .eq('buyer_id', user.id).eq('broker_id', c.broker_id).order('created_at', { ascending: true });
        messagesEl.innerHTML = '';
        if (msgError) messagesEl.innerHTML = `<div class="text-red-600 text-sm">Could not load messages: ${escHtml(msgError.message)}</div>`;
        else if (!msgs?.length) messagesEl.innerHTML = '<div class="text-center text-slate-400 mt-8">No messages yet.</div>';
        else msgs.forEach(m => window.renderMessage(m, user.id, messagesEl));
        await window.renderListingDealCards?.(c.id, user.id, messagesEl, { buyerId: user.id, brokerId: c.broker_id });
        messagesEl.scrollTop = messagesEl.scrollHeight;
        input.disabled = false; send.disabled = false; input.focus();
        c.buyer_last_read_at = new Date().toISOString();
        await supabase.from('conversations').update({ buyer_last_read_at: c.buyer_last_read_at }).eq('id', c.id);
    };
    const renderConversation = c => {
        const broker = brokerById.get(c.broker_id);
        const listing = c.listing_id ? listingById.get(String(c.listing_id)) : null;
        const item = document.createElement('button');
        item.type = 'button'; item.dataset.conversationId = c.id; item.dataset.brokerId = c.broker_id; item.dataset.listingId = c.listing_id || ''; item.className = 'w-full text-left px-4 py-3 border-b border-slate-200 hover:bg-white focus:bg-white transition-colors';
        const title = broker?.full_name || 'Broker';
        const unread = c.last_message_at && (!c.buyer_last_read_at || new Date(c.last_message_at) > new Date(c.buyer_last_read_at));
        const status = unread ? 'New' : (!c.last_message_at ? 'New chat' : '');
        item.innerHTML = `<div class="flex items-center gap-3"><div class="w-10 h-10 rounded-full bg-slate-900 text-white flex items-center justify-center font-bold">${escHtml(title.charAt(0).toUpperCase())}</div><div class="min-w-0 flex-1"><div class="flex items-center gap-2"><div class="buyer-conversation-name font-semibold text-sm truncate">${escHtml(title)}</div>${status ? `<span class="buyer-conversation-status shrink-0 rounded-full ${unread ? 'bg-indigo-600 text-white' : 'bg-slate-200 text-slate-600'} px-2 py-0.5 text-[10px] font-bold">${status}</span>` : ''}</div><div class="text-xs text-slate-500 truncate">${escHtml(listing?.title || 'Direct message')}</div><div class="buyer-chat-preview text-xs text-slate-400 truncate mt-1">${escHtml(c.last_message_preview || 'Conversation started')}</div></div></div>`;
        item.addEventListener('click', () => open(c, broker, listing));
        attachChatDeleteMenu(item, c.id, () => {
            item.remove();
            if (active?.id === c.id) {
                active = null;
                layout.classList.remove('thread-open');
                header.innerHTML = '<div class="font-semibold text-sm">Select a conversation</div>';
                messagesEl.innerHTML = '<div class="text-center text-slate-500 mt-8">Select a chat to view messages.</div>';
                input.disabled = true; send.disabled = true;
            }
            if (!list.querySelector('[data-conversation-id]')) list.innerHTML = '<div class="buyer-chat-empty p-6 text-center text-sm text-slate-500">No conversations yet.</div>';
        });
        return item;
    };
    list.innerHTML = '';
    if (conversations.length) conversations.forEach(c => list.appendChild(renderConversation(c)));
    else list.innerHTML = '<div class="buyer-chat-empty p-6 text-center text-sm text-slate-500">No conversations yet. Contact a broker from a property or broker profile to start a chat.</div>';
    const initialConversation = new URLSearchParams(location.search).get('conversation');
    if (initialConversation) list.querySelector(`[data-conversation-id="${CSS.escape(initialConversation)}"]`)?.click();
    const sendMessage = async () => {
        if (!active) return;
        const content = input.value.trim();
        if (!content || content.length > 4000) return;
        if (window.hasProfanity && window.hasProfanity(content)) return showToast('Please remove offensive language before sending.', 'profanity');
        input.disabled = true; send.disabled = true;
        const { data: sentMessage, error: sendError } = await supabase.from('messages')
        .insert({ buyer_id: user.id, broker_id: active.broker_id, listing_id: active.listing_id, sender_id: user.id, content })
            .select('*').single();
        if (sendError) showToast('Message could not be sent: ' + sendError.message);
        else {
            input.value = '';
            active.buyer_last_read_at = new Date().toISOString();
            await supabase.from('conversations').update({ buyer_last_read_at: active.buyer_last_read_at }).eq('id', active.id);
            if (!messagesEl.querySelector('[data-chat-message]')) messagesEl.innerHTML = '';
            window.renderMessage(sentMessage, user.id, messagesEl);
            messagesEl.scrollTop = messagesEl.scrollHeight;
            const item = list.querySelector(`[data-conversation-id="${active.id}"]`);
            const preview = item?.querySelector('.buyer-chat-preview');
            if (preview) preview.textContent = content.slice(0, 160);
            if (item) list.prepend(item);
        }
        input.disabled = false; send.disabled = false; input.focus();
    };
    document.getElementById('buyer-chat-form')?.addEventListener('submit', e => { e.preventDefault(); sendMessage(); });
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); sendMessage(); } });
    if (buyerChatsChannel) supabase.removeChannel(buyerChatsChannel);
    buyerChatsChannel = supabase.channel(`buyer_chats_${user.id}`)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'conversations', filter: `buyer_id=eq.${user.id}` }, async payload => {
            const c = payload.new;
            if (list.querySelector(`[data-broker-id="${CSS.escape(String(c.broker_id))}"]`)) return;
            const [newBrokers, listingResult] = await Promise.all([
                fetchRelatedProfileIdentities([c.broker_id]),
                c.listing_id ? supabase.from('listings').select('id,title,location').eq('id', c.listing_id).maybeSingle() : Promise.resolve({ data: null })
            ]);
            const broker = newBrokers?.find(p => p.id === c.broker_id);
            if (broker) brokerById.set(broker.id, broker);
            if (listingResult.data) listingById.set(String(listingResult.data.id), listingResult.data);
            if (list.querySelector(`[data-conversation-id="${c.id}"]`)) return;
            const item = renderConversation(c);
            list.querySelector('.buyer-chat-empty')?.remove();
            list.prepend(item);
        })
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'conversations', filter: `buyer_id=eq.${user.id}` }, async payload => {
            const conversation = payload.new;
            let item = list.querySelector(`[data-conversation-id="${CSS.escape(String(conversation.id))}"]`);
            if (conversation.buyer_archived_at) {
                item?.remove();
                if (active?.id === conversation.id) {
                    active = null;
                    layout.classList.remove('thread-open');
                    header.innerHTML = '<div class="font-semibold text-sm">Select a conversation</div>';
                    messagesEl.innerHTML = '<div class="text-center text-slate-500 mt-8">Select a chat to view messages.</div>';
                    input.disabled = true; send.disabled = true;
                }
                if (!list.querySelector('[data-conversation-id]')) list.innerHTML = '<div class="buyer-chat-empty p-6 text-center text-sm text-slate-500">No conversations yet.</div>';
                return;
            }
            if (!item) {
                let broker = brokerById.get(conversation.broker_id);
                if (!broker) {
                    const identities = await fetchRelatedProfileIdentities([conversation.broker_id]);
                    broker = identities?.find(profile => profile.id === conversation.broker_id);
                    if (broker) brokerById.set(broker.id, broker);
                }
                item = renderConversation(conversation);
                list.querySelector('.buyer-chat-empty')?.remove();
                list.prepend(item);
            }
            const preview = item.querySelector('.buyer-chat-preview');
            if (preview) preview.textContent = conversation.last_message_preview || 'Conversation started';
            list.prepend(item);
        })
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `buyer_id=eq.${user.id}` }, async payload => {
            const message = payload.new;
            const isActiveConversation = active?.broker_id === message.broker_id;
            if (isActiveConversation) {
                if (!messagesEl.querySelector('[data-chat-message]')) messagesEl.innerHTML = '';
                window.renderMessage(message, user.id, messagesEl);
                messagesEl.scrollTop = messagesEl.scrollHeight;
            }
            let conversationItem = list.querySelector(`[data-broker-id="${CSS.escape(String(message.broker_id))}"]`);
            if (!conversationItem) {
                const { data: conversationRows, error: conversationError } = await supabase.from('conversations')
                    .select('id,buyer_id,broker_id,listing_id,created_at,last_message_at,last_message_preview,buyer_last_read_at')
                    .eq('buyer_id', user.id).eq('broker_id', message.broker_id).order('created_at', { ascending: true });
                const conversation = mergeConversationRowsByPartner(conversationRows, 'broker_id')[0];
                if (conversationError || !conversation) return;
                let broker = brokerById.get(conversation.broker_id);
                if (!broker) {
                    const identities = await fetchRelatedProfileIdentities([conversation.broker_id]);
                    broker = identities?.find(profile => profile.id === conversation.broker_id);
                    if (broker) brokerById.set(broker.id, broker);
                }
                conversationItem = renderConversation(conversation);
                list.querySelector('.buyer-chat-empty')?.remove();
            }
            const preview = conversationItem.querySelector('.buyer-chat-preview');
            if (preview) preview.textContent = message.content.slice(0, 160);
            if (message.sender_id !== user.id && !isActiveConversation && !conversationItem.querySelector('.buyer-conversation-status')) {
                const nameRow = conversationItem.querySelector('.buyer-conversation-name')?.parentElement;
                if (nameRow) nameRow.insertAdjacentHTML('beforeend', '<span class="buyer-conversation-status shrink-0 rounded-full bg-indigo-600 text-white px-2 py-0.5 text-[10px] font-bold">New</span>');
            }
            list.prepend(conversationItem);
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'listing_deals', filter: `buyer_id=eq.${user.id}` }, async payload => {
            if (active && payload.new.buyer_id === user.id && payload.new.broker_id === active.broker_id) {
                await window.renderListingDealCards?.(active.id, user.id, messagesEl, { buyerId: user.id, brokerId: active.broker_id });
                messagesEl.scrollTop = messagesEl.scrollHeight;
            }
        })
        .subscribe();
}

function initAdminPanelInteractions() {
    document.querySelectorAll('button').forEach((button) => {
        const text = button.textContent.trim();
        if (text === 'Load More Queue Items') {
            button.addEventListener('click', () => showToast('All queue items are currently loaded.'));
        } else if (text.includes('View All Users')) {
            button.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
        } else if (text.includes('Export')) {
            button.addEventListener('click', () => showToast('Admin report prepared for export.'));
        } else if (text.includes('Invite')) {
            button.addEventListener('click', () => showToast('Invite workflow opened.'));
        }
    });
}

function initEmployeePanelInteractions() {
    document.querySelectorAll('button').forEach((button) => {
        const text = button.textContent.trim();
        if (text === 'Approve') {
            button.addEventListener('click', () => {
                button.closest('article, div')?.classList.add('opacity-60');
                showToast('Listing approved.');
            });
        } else if (text === 'Flag') {
            button.addEventListener('click', () => showToast('Listing flagged for review.'));
        } else if (text === 'Remove') {
            button.addEventListener('click', () => {
                button.closest('article, div')?.remove();
                showToast('Listing removed from queue.');
            });
        } else if (text === 'View All') {
            button.addEventListener('click', () => showToast('All assigned items are visible.'));
        }
    });
}

function escHtml(str) {
    if (!str) return '';
    return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function listingAge(createdAt) {
    if (!createdAt) return { date: '—', days: null, label: '' };
    const created = new Date(createdAt);
    const diffTime = Date.now() - created.getTime();
    const days = Math.max(0, Math.floor(diffTime / 86400000));
    const date = created.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
    const label = days === 0 ? 'Today' : days === 1 ? '1 day old' : `${days} days old`;
    return { date, days, label };
}

// ─── Global Navbar Search ─────────────────────────────────────────────────────
document.querySelectorAll('input[placeholder="Search..."]').forEach(input => {
    input.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') {
            const query = e.target.value.trim();
            if (query) {
                // If we are already on properties page, just fill the local search and trigger click
                if (window.location.pathname.includes('properties.html')) {
                    const pageSearch = document.getElementById('listing-search-input');
                    const btn = document.getElementById('find-homes-btn');
                    if (pageSearch && btn) {
                        pageSearch.value = query;
                        btn.click();
                        return;
                    }
                }
                // Otherwise navigate to properties page
                navigateTo(`properties.html?q=${encodeURIComponent(query)}`);
            }
        }
    });

    // ── Global Buyer Welcome Modal ──
    if (userRole === 'Buyer' && !isLoginPage) {
        const showWelcome = localStorage.getItem('showWelcome');
        if (showWelcome) {
            // Clear immediately so it never appears again, even if user navigates away without clicking
            localStorage.removeItem('showWelcome');

            const modal = document.createElement('div');
            modal.className = 'fixed inset-0 z-[999] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4 opacity-0 transition-opacity duration-500';
            modal.innerHTML = `
                <div class="bg-white rounded-3xl p-8 max-w-md w-full shadow-2xl transform scale-95 transition-transform duration-500 text-center">
                    <div class="w-20 h-20 bg-green-100 text-green-600 rounded-full flex items-center justify-center mx-auto mb-6">
                        <span class="material-symbols-outlined text-4xl">celebration</span>
                    </div>
                    <h2 class="text-3xl font-black text-slate-900 mb-2 tracking-tight">Welcome, ${showWelcome}!</h2>
                    <p class="text-slate-500 mb-8 font-medium">Your buyer account is ready. Explore premium properties, save your favorites, and contact top brokers instantly.</p>
                    <button id="close-welcome" class="w-full bg-slate-900 text-white py-4 rounded-xl font-black uppercase tracking-widest text-xs hover:bg-slate-800 transition-colors shadow-lg active:scale-[0.98]">
                        Start Exploring
                    </button>
                </div>
            `;
            document.body.appendChild(modal);
            
            // Small delay so CSS transition plays correctly on first paint
            requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                    modal.classList.remove('opacity-0');
                    modal.querySelector('div').classList.remove('scale-95');
                });
            });

            document.getElementById('close-welcome').onclick = () => {
                modal.classList.add('opacity-0');
                modal.querySelector('div').classList.add('scale-95');
                setTimeout(() => modal.remove(), 400);
            };
        }
    }
});

// ─── Realtime Chat Logic ─────────────────────────────────────────────────────
const unreadConversations = new Set();

function updateSidebarMessagesBadge() {
    const badge = document.getElementById('unread-messages-badge');
    if (badge) {
        const count = unreadConversations.size;
        if (count > 0) {
            badge.textContent = count;
            badge.classList.remove('hidden');
            badge.classList.add('inline-block');
        } else {
            badge.classList.add('hidden');
            badge.classList.remove('inline-block');
        }
    }
}

let currentChatConversation = null;
let chatChannel = null;
let activeChatNames = {};

window.initBrokerChat = async function initBrokerChat() {
    const listEl = document.getElementById('chat-list');
    if (!listEl) return;
    listEl.innerHTML = '<div class="p-4 text-center text-slate-500 font-medium">Loading conversations...</div>';

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const { data: conversations, error } = await supabase
        .from('conversations')
        .select('id,buyer_id,broker_id,listing_id,created_at,last_message_at,last_message_preview')
        .eq('broker_id', user.id)
        .order('last_message_at', { ascending: false, nullsFirst: false });

    if (error) {
        listEl.innerHTML = `<div class="p-4 text-error">${error.message}</div>`;
        return;
    }

    const uniqueConversations = mergeConversationRowsByPartner(conversations, 'buyer_id');

    if (uniqueConversations.length === 0) {
        listEl.innerHTML = '<div class="p-4 text-center text-slate-500 font-medium">No conversations yet.</div>';
        return;
    }

    // Fetch listing titles and buyer profiles
    const buyerIds = [...new Set(uniqueConversations.map(c => c.buyer_id))];
    const listingIds = [...new Set(uniqueConversations.map(c => c.listing_id).filter(Boolean))];

    const [profiles, listingsResult, inquiriesResult] = await Promise.all([
        fetchRelatedProfileIdentities(buyerIds),
        listingIds.length ? supabase.from('listings').select('id, title').in('id', listingIds) : Promise.resolve({ data: [], error: null }),
        listingIds.length ? supabase.from('inquiries')
            .select('buyer_id,broker_id,listing_id,name,created_at')
            .eq('broker_id', user.id)
            .in('buyer_id', buyerIds)
            .in('listing_id', listingIds)
            .order('created_at', { ascending: false }) : Promise.resolve({ data: [], error: null })
    ]);
    if (listingsResult.error) console.warn('Chat listing lookup failed:', listingsResult.error);
    if (inquiriesResult.error) console.warn('Chat inquiry name lookup failed:', inquiriesResult.error);
    const listings = listingsResult.data || [];
    const inquiryNameByConversation = new Map();
    (inquiriesResult.data || []).forEach(inquiry => {
        const key = `${inquiry.buyer_id}-${inquiry.listing_id}`;
        if (!inquiryNameByConversation.has(key) && inquiry.name?.trim()) {
            inquiryNameByConversation.set(key, inquiry.name.trim());
        }
    });

    profiles?.forEach(p => {
        activeChatNames[p.id] = p.full_name;
    });
    activeChatNames[user.id] = localStorage.getItem('userName') || 'You';

    listEl.innerHTML = '';
    uniqueConversations.forEach(c => {
        const buyer = profiles?.find(p => p.id === c.buyer_id);
        const listing = listings?.find(l => l.id === c.listing_id);
        const name = buyer?.full_name || inquiryNameByConversation.get(`${c.buyer_id}-${c.listing_id}`) || 'Buyer';
        const letter = name.charAt(0).toUpperCase();
        
        // Premium HSL matching palette
        const colors = [
            'bg-slate-900 text-white',
            'bg-indigo-900 text-indigo-100',
            'bg-blue-900 text-blue-100',
            'bg-emerald-900 text-emerald-100',
            'bg-teal-900 text-teal-100'
        ];
        const colorIdx = (name.charCodeAt(0) || 0) % colors.length;
        const colorClass = colors[colorIdx];

        const conversationKey = String(c.buyer_id);
        const isUnread = unreadConversations.has(conversationKey);

        const div = document.createElement('div');
        div.dataset.conversationId = c.id;
        div.dataset.buyerId = c.buyer_id;
        div.dataset.listingId = c.listing_id || '';
        div.dataset.lastMessageAt = c.last_message_at || '';
        div.tabIndex = 0;
        div.setAttribute('role', 'button');
        div.setAttribute('aria-current', 'false');
        div.className = `p-4 border-b border-slate-100 hover:bg-slate-50 cursor-pointer transition-all flex items-center gap-3 group relative ${isUnread ? 'bg-red-50/20' : ''}`;
        div.innerHTML = `
            <div class="w-10 h-10 rounded-full flex items-center justify-center font-bold text-sm ${colorClass} shrink-0 shadow-sm group-hover:scale-105 transition-transform duration-200">
                ${letter}
            </div>
            <div class="min-w-0 flex-1">
                <div class="flex items-center gap-2">
                    <div class="font-bold text-slate-800 text-sm truncate group-hover:text-slate-900 transition-colors">${escHtml(name)}</div>
                    ${isUnread ? `<span class="w-2 h-2 rounded-full bg-red-500 animate-pulse shrink-0" title="Unread message"></span>` : ''}
                </div>
                <div class="text-xs text-slate-400 font-medium mt-0.5 truncate flex items-center gap-1">
                    <span class="material-symbols-outlined text-[14px] text-slate-300">domain</span>
                    ${escHtml(listing?.title || 'Direct message')}
                </div>
                <div class="chat-preview text-xs text-slate-500 mt-1 truncate">${escHtml(c.last_message_preview || 'Conversation started')} · ${escHtml(formatMsgTime(c.last_message_at))}</div>
            </div>
            <span class="material-symbols-outlined text-slate-300 text-[16px] opacity-0 group-hover:opacity-100 group-hover:translate-x-1 transition-all duration-300">chevron_right</span>
        `;
        div.onclick = () => {
            listEl.querySelectorAll('[data-conversation-id]').forEach(row => {
                row.setAttribute('aria-current', row === div ? 'true' : 'false');
            });
            unreadConversations.delete(conversationKey);
            updateSidebarMessagesBadge();
            div.classList.remove('bg-red-50/20');
            const dot = div.querySelector('.bg-red-500');
            if (dot) dot.remove();
        window.loadChatMessages(c.buyer_id, user.id, c.listing_id, name, listing?.title || 'Direct message', c.id);
        };
        attachChatDeleteMenu(div, c.id, () => {
            div.remove();
            if (currentChatConversation?.conversationId === c.id) {
                currentChatConversation = null;
                if (chatChannel) { supabase.removeChannel(chatChannel); chatChannel = null; }
                document.getElementById('chat-header').innerHTML = '<div class="font-semibold text-sm">Select a conversation</div>';
                document.getElementById('chat-messages').innerHTML = '<div class="text-center text-slate-500 mt-8">Select a chat to view messages.</div>';
                document.getElementById('chat-input').disabled = true;
                document.getElementById('chat-send-btn').disabled = true;
            }
            if (!listEl.querySelector('[data-conversation-id]')) listEl.innerHTML = '<div class="p-4 text-center text-slate-500 font-medium">No conversations yet.</div>';
        });
        listEl.appendChild(div);
    });
};

window.loadChatMessages = async function loadChatMessages(buyerId, brokerId, listingId, buyerName, listingTitle, conversationId = null) {
    currentChatConversation = { buyerId, brokerId, listingId, conversationId };
    activeChatNames[buyerId] = buyerName;
    activeChatNames[brokerId] = localStorage.getItem('userName') || 'You';
    
    document.getElementById('chat-header').innerHTML = `
        <div class="flex items-center justify-between gap-4 w-full min-w-0">
            <a href="/profile.html?id=${buyerId}" target="_blank" class="text-base font-bold text-slate-900 hover:text-slate-600 transition-colors flex items-center gap-1.5 hover:underline">
                ${escHtml(buyerName)}
                <span class="material-symbols-outlined text-[18px]">open_in_new</span>
            </a>
            ${listingId ? `<a href="/property-details.html?id=${encodeURIComponent(listingId)}" target="_blank" rel="noopener noreferrer"
               class="min-w-0 text-right text-xs font-medium text-slate-500 hover:text-slate-900 transition-colors">
                <span class="block text-[10px] uppercase tracking-wide text-slate-400">About this listing</span>
                <span class="inline-flex max-w-full items-center justify-end gap-1 font-semibold">
                    <span class="truncate">${escHtml(listingTitle)}</span>
                    <span class="material-symbols-outlined text-[16px] shrink-0">open_in_new</span>
                </span>
            </a>` : '<span class="text-xs font-medium text-slate-500">Direct message</span>'}
        </div>
    `;
    if (!document.querySelector('#chat-header .broker-chat-back')) {
        const back = document.createElement('button');
        back.type = 'button'; back.className = 'broker-chat-back mr-2 text-slate-500 flex items-center lg:hidden';
        back.setAttribute('aria-label', 'Back to conversations');
        back.innerHTML = '<span class="material-symbols-outlined text-[20px]">arrow_back</span>';
        back.onclick = () => {
            document.getElementById('tab-messages')?.classList.remove('chat-thread-open');
        };
        document.getElementById('chat-header').prepend(back);
    }

    const msgsEl = document.getElementById('chat-messages');

    if (!buyerId || !brokerId) {
        msgsEl.innerHTML = '<div class="text-center text-error mt-4 font-medium">Invalid chat details (missing broker or buyer).</div>';
        return;
    }

    msgsEl.innerHTML = '<div class="text-center text-slate-500 mt-4 font-medium">Loading messages...</div>';

    const { data: { user } } = await supabase.auth.getUser();

    const fetchMsgs = async () => {
        const messageQuery = supabase.from('messages').select('*').eq('buyer_id', buyerId).eq('broker_id', brokerId);
        const { data: msgs, error } = await messageQuery.order('created_at', { ascending: true });

        if (error) {
            msgsEl.innerHTML = `<div class="text-error">Error: ${error.message}</div>`;
            return;
        }

        msgsEl.innerHTML = '';
        if (msgs.length === 0) {
            msgsEl.innerHTML = '<div class="text-center text-slate-400 mt-10 font-medium">No messages yet. Say hi!</div>';
        } else {
            msgs.forEach(m => window.renderMessage(m, user.id, msgsEl));
            msgsEl.scrollTop = msgsEl.scrollHeight;
        }
    };

    await fetchMsgs();
    await window.renderListingDealCards?.(conversationId, user.id, msgsEl, { buyerId, brokerId });
    if (conversationId) await supabase.from('conversations').update({ broker_last_read_at: new Date().toISOString() }).eq('id', conversationId);

    // Enable input
    const input = document.getElementById('chat-input');
    const sendBtn = document.getElementById('chat-send-btn');
    input.disabled = false;
    sendBtn.disabled = false;

    sendBtn.onclick = async () => {
        const content = input.value.trim();
        if (!content) return;
        if (window.hasProfanity && window.hasProfanity(content)) {
            showToast('WARNING: Swearing is strictly prohibited! Please remove all offensive language to proceed.', 'profanity');
            return;
        }
        input.disabled = true;
        sendBtn.disabled = true;

        const { data: sentMessage, error } = await supabase.from('messages').insert([{
            buyer_id: buyerId,
            broker_id: brokerId,
            listing_id: listingId,
            sender_id: user.id,
            content: content
        }]).select('*').single();

        if (error) showToast('Failed to send message: ' + error.message);
        else {
            input.value = '';
            if (!msgsEl.querySelector('[data-chat-message]')) msgsEl.innerHTML = '';
            window.renderMessage(sentMessage, user.id, msgsEl);
            msgsEl.scrollTop = msgsEl.scrollHeight;
            const row = Array.from(document.querySelectorAll('#chat-list [data-conversation-id]'))
                .find(item => item.dataset.conversationId === String(conversationId));
            const preview = row?.querySelector('.chat-preview');
            if (preview) preview.textContent = `${content.slice(0, 160)} · ${formatMsgTime(sentMessage.created_at)}`;
            if (row) row.parentElement.prepend(row);
        }

        input.disabled = false;
        sendBtn.disabled = false;
        input.focus();
    };

    input.onkeypress = (e) => {
        if (e.key === 'Enter') sendBtn.click();
    };

    // Set up real-time listener
    if (chatChannel) supabase.removeChannel(chatChannel);

    const messageSubscription = {
        event: 'INSERT', schema: 'public', table: 'messages',
        filter: `buyer_id=eq.${buyerId}`
    };
    chatChannel = supabase.channel(`chat_${conversationId || `${buyerId}_${brokerId}`}`)
        .on('postgres_changes', messageSubscription, payload => {
            if (payload.new.buyer_id === buyerId && payload.new.broker_id === brokerId) {
                // If it was the first message, clear the "No messages yet" text
                if (msgsEl.innerHTML.includes('No messages yet')) msgsEl.innerHTML = '';
                window.renderMessage(payload.new, user.id, msgsEl);
                msgsEl.scrollTop = msgsEl.scrollHeight;
                const row = Array.from(document.querySelectorAll('#chat-list [data-conversation-id]'))
                    .find(item => item.dataset.conversationId === String(conversationId));
                if (row) {
                    row.dataset.lastMessageAt = payload.new.created_at || new Date().toISOString();
                    const preview = row.querySelector('.chat-preview');
                    if (preview) preview.textContent = `${String(payload.new.content || '').slice(0, 160)} · ${formatMsgTime(payload.new.created_at)}`;
                    row.parentElement.prepend(row);
                }
            }
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'listing_deals', filter: `broker_id=eq.${brokerId}` }, async payload => {
            if (payload.new.buyer_id === buyerId && payload.new.broker_id === brokerId) {
                await window.renderListingDealCards?.(payload.new.conversation_id || conversationId, user.id, msgsEl, { buyerId, brokerId });
                msgsEl.scrollTop = msgsEl.scrollHeight;
            }
        })
        .subscribe();
};

function formatMsgTime(dateStr) {
    if (!dateStr) return 'Just now';
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return 'Just now';
    
    const now = new Date();
    const diffMs = now - d;
    if (diffMs < 30000) return 'Just now'; // less than 30s
    
    const timeOptions = { hour: '2-digit', minute: '2-digit', hour12: true };
    const dateOptions = { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true };
    
    if (d.toDateString() === now.toDateString()) {
        return d.toLocaleTimeString([], timeOptions);
    }
    
    return d.toLocaleDateString([], dateOptions);
}

window.renderMessage = function renderMessage(m, currentUserId, container) {
    if (m.id != null && Array.from(container.querySelectorAll('[data-chat-message-id]'))
        .some(message => message.dataset.chatMessageId === String(m.id))) return;
    const isMe = m.sender_id === currentUserId;
    const senderName = isMe ? 'You' : (activeChatNames[m.sender_id] || 'Buyer');
    const timeStr = formatMsgTime(m.created_at);

    const msgWrapper = document.createElement('div');
    msgWrapper.dataset.chatMessage = 'true';
    if (m.id != null) msgWrapper.dataset.chatMessageId = String(m.id);
    msgWrapper.className = `flex flex-col gap-1 w-full ${isMe ? 'items-end' : 'items-start'}`;

    // Premium header
    const header = document.createElement('div');
    header.className = 'flex items-center gap-1.5 px-2 text-[10px] font-bold text-slate-400 uppercase tracking-widest';
    
    let senderHTML = `<span>${escHtml(senderName)}</span>`;
    if (!isMe && m.sender_id) {
        senderHTML = `<a href="/profile.html?id=${m.sender_id}" target="_blank" class="hover:text-slate-800 hover:underline flex items-center gap-0.5 transition-colors">
            ${escHtml(senderName)}
            <span class="material-symbols-outlined text-[10px] inline-block font-normal">open_in_new</span>
        </a>`;
    }
    
    header.innerHTML = `${senderHTML}<span class="text-[8px] text-slate-300">•</span><span>${timeStr}</span>`;

    // Bubble
    const bubble = document.createElement('div');
    bubble.className = `max-w-[75%] px-4 py-3 rounded-2xl text-sm font-medium shadow-sm transition-all duration-200 hover:shadow-md ${
        isMe 
        ? 'bg-slate-900 text-white rounded-tr-none border border-slate-800' 
        : 'bg-white border border-slate-200 text-slate-800 rounded-tl-none'
    }`;
    bubble.textContent = m.content;

    msgWrapper.appendChild(header);
    msgWrapper.appendChild(bubble);
    container.appendChild(msgWrapper);
};

// ─── AJAX Single Page Application (SPA) Router ──────────────────────────────

// Dynamic CSS injection for transitions
const style = document.createElement('style');
style.id = 'spa-transition-style';
style.innerHTML = `
    body {
        opacity: 1;
    }
    body.spa-fade {
        transition: opacity 0.15s ease-in-out;
    }
    body.spa-hidden {
        opacity: 0 !important;
    }
`;
document.head.appendChild(style);

let isNavigating = false;

// Global page initialization registry for SPA pages
window.spaPageInit = window.spaPageInit || {};
window.initAppPageHasRun = false;
window.registerPageInit = function(pageName, initFn) {
    window.spaPageInit[pageName] = initFn;
    
    // Resolve current computed page to match pageName
    const currentPath = window.location.pathname;
    let computedPage = currentPath.split('/').pop() || 'index.html';
    const isSharedFilterRoute = currentPath.includes('/shared-filter/') || computedPage === 'shared-filter';
    if (isSharedFilterRoute) {
        computedPage = 'shared-filter.html';
    } else if (!computedPage.includes('.')) {
        computedPage += '.html';
    }
    
    // If the main initAppPage has already run for this page, execute immediately
    if (window.initAppPageHasRun && computedPage === pageName) {
        try {
            initFn();
        } catch (e) {
            console.error(`Error running SPA page initializer for ${pageName}:`, e);
        }
    }
};

async function ajaxLoadPage(url, replaceState = false) {
    if (isNavigating) return;
    isNavigating = true;
    window.initAppPageHasRun = false;

    // Create or find Progress Bar
    let progressBar = document.getElementById('spa-progress-bar');
    if (!progressBar) {
        progressBar = document.createElement('div');
        progressBar.id = 'spa-progress-bar';
        progressBar.style.cssText = 'position:fixed;top:0;left:0;height:3px;background:linear-gradient(90deg, #0f172a, #3b82f6, #0f172a);z-index:99999;width:0%;transition:width 0.2s ease, opacity 0.2s ease;';
        document.body.appendChild(progressBar);
    }
    progressBar.style.opacity = '1';
    progressBar.style.width = '0%';
    setTimeout(() => { if (isNavigating) progressBar.style.width = '30%'; }, 50);
    setTimeout(() => { if (isNavigating) progressBar.style.width = '60%'; }, 200);

    // Fade out current body
    document.body.classList.add('spa-fade', 'spa-hidden');

    try {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`Fetch failed: ${response.status}`);

        const htmlText = await response.text();

        // Parse HTML
        const parser = new DOMParser();
        const parsedDoc = parser.parseFromString(htmlText, 'text/html');

        // Progress update
        progressBar.style.width = '90%';

        // Wait a tiny bit for the fade-out transition to finish
        await new Promise(resolve => setTimeout(resolve, 150));

        // Sync head elements (CSS and scripts, wait for scripts to load)
        await syncHead(parsedDoc);

        // Swap body classes and content
        document.body.className = parsedDoc.body.className;
        document.body.innerHTML = parsedDoc.body.innerHTML;

        // Update title and history
        document.title = parsedDoc.title || document.title;
        if (replaceState) {
            history.replaceState({ url }, '', url);
        } else {
            history.pushState({ url }, '', url);
        }

        // Force execution of script tags in the new body
        executeScripts(document.body);

        // Re-run the page initialization lifecycle
        initAppPage();

        // Scroll management
        if (url.includes('#')) {
            const hash = url.substring(url.indexOf('#'));
            const targetEl = document.querySelector(hash);
            if (targetEl) {
                targetEl.scrollIntoView({ behavior: 'smooth' });
            } else {
                window.scrollTo(0, 0);
            }
        } else {
            window.scrollTo(0, 0);
        }

        // Finish progress bar
        progressBar.style.width = '100%';
        setTimeout(() => {
            progressBar.style.opacity = '0';
            setTimeout(() => { progressBar.style.width = '0%'; }, 200);
        }, 150);

    } catch (error) {
        console.error('SPA navigation failed, reloading page natively:', error);
        window.location.href = url;
    } finally {
        isNavigating = false;
        // Fade in new body
        requestAnimationFrame(() => {
            document.body.classList.remove('spa-hidden');
            // Remove spa-fade after transition completes to prevent hover lag or side effects
            setTimeout(() => {
                document.body.classList.remove('spa-fade');
            }, 150);
        });
    }
}

async function syncHead(parsedDoc) {
    const currentHead = document.head;
    const newHead = parsedDoc.head;
    const loadPromises = [];

    // Sync stylesheets before revealing the incoming page. Without waiting here,
    // the new body can paint once with only the previous page's CSS.
    const newStylesheets = Array.from(newHead.querySelectorAll('link[rel="stylesheet"]'));
    newStylesheets.forEach(link => {
        const href = link.getAttribute('href');
        const existingLink = href && Array.from(currentHead.querySelectorAll('link[rel="stylesheet"]'))
            .find(currentLink => currentLink.getAttribute('href') === href);
        if (existingLink && !existingLink.sheet) {
            loadPromises.push(new Promise(resolve => {
                existingLink.addEventListener('load', resolve, { once: true });
                existingLink.addEventListener('error', resolve, { once: true });
            }));
        } else if (href && !existingLink) {
            const newLink = document.createElement('link');
            Array.from(link.attributes).forEach(attr => {
                newLink.setAttribute(attr.name, attr.value);
            });
            const promise = new Promise(resolve => {
                newLink.addEventListener('load', resolve, { once: true });
                newLink.addEventListener('error', resolve, { once: true });
            });
            loadPromises.push(promise);
            currentHead.appendChild(newLink);
        }
    });

    // Page-level styles are part of the fetched document too. Replace only the
    // tagged page styles, preserving app-wide styles injected by auth.js.
    currentHead.querySelectorAll('style[data-page-styles]').forEach(style => style.remove());
    newHead.querySelectorAll('style[data-page-styles]').forEach(style => {
        currentHead.appendChild(style.cloneNode(true));
    });

    // Load and wait for external scripts in the head (excluding auth.js)
    const newScripts = Array.from(newHead.querySelectorAll('script[src]'));

    newScripts.forEach(script => {
        const src = script.getAttribute('src');
        if (src) {
            if (src.includes('auth.js')) return; // ignore auth.js
            
            // If it's not already loaded
            if (!currentHead.querySelector(`script[src="${src}"]`)) {
                const newScript = document.createElement('script');
                Array.from(script.attributes).forEach(attr => {
                    newScript.setAttribute(attr.name, attr.value);
                });

                const promise = new Promise((resolve) => {
                    newScript.onload = () => resolve();
                    newScript.onerror = () => {
                        console.warn(`Failed to load script: ${src}`);
                        resolve(); // Resolve to avoid hanging the app
                    };
                });
                loadPromises.push(promise);
                currentHead.appendChild(newScript);
            }
        }
    });

    // 3. Run inline head scripts
    const inlineHeadScripts = Array.from(newHead.querySelectorAll('script:not([src])'));
    inlineHeadScripts.forEach(script => {
        const newScript = document.createElement('script');
        newScript.textContent = script.textContent;
        currentHead.appendChild(newScript);
    });

    if (loadPromises.length > 0) {
        await Promise.all(loadPromises);
    }
}

function executeScripts(container) {
    const scripts = Array.from(container.querySelectorAll('script'));
    scripts.forEach(oldScript => {
        const src = oldScript.getAttribute('src');
        if (src && src.includes('auth.js')) return; // ignore auth.js
        
        const newScript = document.createElement('script');
        Array.from(oldScript.attributes).forEach(attr => {
            newScript.setAttribute(attr.name, attr.value);
        });

        if (oldScript.src) {
            newScript.src = oldScript.src;
        } else {
            newScript.textContent = oldScript.textContent;
        }

        oldScript.parentNode.replaceChild(newScript, oldScript);
    });
}

// Global Click Interception
document.addEventListener('click', (e) => {
    const link = e.target.closest('a');
    if (!link) return;

    // Ignore special clicks
    if (e.button !== 0 || e.ctrlKey || e.shiftKey || e.metaKey || e.altKey) return;

    const href = link.getAttribute('href');
    if (!href) return;

    // Ignore javascript, mailto, tel, and same-page anchor tags
    if (href.startsWith('javascript:') || href.startsWith('mailto:') || href.startsWith('tel:')) return;
    if (href.startsWith('#')) return;
    if (link.getAttribute('target') === '_blank') return;
    if (link.hasAttribute('download') || link.hasAttribute('data-no-ajax') || href.startsWith('blob:')) return;

    // Verify it is an internal page
    const targetUrl = new URL(href, window.location.href);
    if (targetUrl.origin !== window.location.origin) return;

    // These pages use page-specific head styles and module entry points. Load
    // them as full documents so their styles and data scripts get normal browser lifecycle.
    if (requiresFreshDocument(targetUrl.href)) return;

    e.preventDefault();
    ajaxLoadPage(targetUrl.href);
});

// History popstate handling
window.addEventListener('popstate', (e) => {
    const targetUrl = e.state?.url || window.location.href;
    if (requiresFreshDocument(targetUrl)) {
        window.location.reload();
        return;
    }
    if (e.state && e.state.url) {
        ajaxLoadPage(e.state.url, true);
    } else {
        ajaxLoadPage(window.location.href, true);
    }
});

// Initialize first history state
if (!history.state) {
    history.replaceState({ url: window.location.href }, '', window.location.href);
}

// Expose loader to global window scope
window.ajaxLoadPage = ajaxLoadPage;

// ─── Reporting & Flagging System ──────────────────────────────────────────────
function injectReportModal() {
    if (document.getElementById('report-modal')) return;

    const modal = document.createElement('div');
    modal.id = 'report-modal';
    modal.className = 'hidden fixed inset-0 z-[100] items-center justify-center bg-black/50 backdrop-blur-sm';
    modal.innerHTML = `
      <div class="bg-white rounded-[32px] shadow-2xl w-full max-w-md mx-4 overflow-hidden border border-slate-100 font-sans">
        <div class="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50">
          <div>
            <h3 class="text-lg font-black text-slate-900">Report Issue</h3>
            <p class="text-xs text-slate-500 mt-0.5">Help us maintain platform integrity.</p>
          </div>
          <button onclick="closeReportModal()" class="w-8 h-8 flex items-center justify-center text-slate-400 hover:text-slate-900 rounded-full hover:bg-slate-100 transition-colors">
            <span class="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>
        <div class="p-6 space-y-4">
          <input type="hidden" id="report-target-type"/>
          <input type="hidden" id="report-target-id"/>
          
          <div>
            <span class="text-[10px] font-black uppercase tracking-widest text-slate-400">Target Item</span>
            <p id="report-target-name" class="text-sm font-bold text-slate-900 mt-1 truncate">—</p>
          </div>
          
          <div>
            <label class="block text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1.5">Reason for Report *</label>
            <select id="report-reason" class="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-900 outline-none focus:border-slate-900 transition-all">
              <option value="" disabled selected>Select a reason...</option>
              <option value="Fraudulent/Misleading Content">Fraudulent/Misleading Content</option>
              <option value="Inappropriate/Offensive Content">Inappropriate/Offensive Content</option>
              <option value="Spam or Harassment">Spam or Harassment</option>
              <option value="Abusive Behavior">Abusive Behavior</option>
              <option value="Other">Other</option>
            </select>
          </div>
          
          <div>
            <label class="block text-[10px] font-black uppercase tracking-widest text-slate-400 mb-1.5">Additional Details *</label>
            <textarea id="report-description" placeholder="Please describe the issue in detail..." rows="4" class="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-900 outline-none focus:border-slate-900 focus:ring-1 focus:ring-slate-900 transition-all resize-none"></textarea>
          </div>
          
          <button onclick="submitReportForm()" id="submit-report-btn" class="w-full bg-slate-900 text-white py-3.5 rounded-xl font-black text-xs uppercase tracking-widest hover:bg-slate-800 transition-colors mt-2">
            Submit Report
          </button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
    modal.addEventListener('click', (e) => { if (e.target === modal) closeReportModal(); });
}

window.closeReportModal = function() {
    const modal = document.getElementById('report-modal');
    if (modal) {
        modal.classList.add('hidden');
        modal.classList.remove('flex');
    }
};

window.openReportModal = async function(targetType, targetId, targetName) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
        showToast('Please sign in to file a report.', true);
        window.location.href = '/login.html';
        return;
    }
    
    injectReportModal();
    
    document.getElementById('report-target-type').value = targetType;
    document.getElementById('report-target-id').value = targetId;
    document.getElementById('report-target-name').textContent = targetName;
    document.getElementById('report-reason').value = '';
    document.getElementById('report-description').value = '';
    
    const modal = document.getElementById('report-modal');
    modal.classList.remove('hidden');
    modal.classList.add('flex');
};

window.submitReportForm = async function() {
    const targetType = document.getElementById('report-target-type').value;
    const targetId = document.getElementById('report-target-id').value;
    const reason = document.getElementById('report-reason').value;
    const description = document.getElementById('report-description').value.trim();
    const btn = document.getElementById('submit-report-btn');

    if (!reason) {
        showToast('Please select a reason for your report.', true);
        return;
    }
    if (!description) {
        showToast('Please provide some details for the report.', true);
        return;
    }

    btn.disabled = true;
    btn.textContent = 'Submitting...';

    try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) throw new Error('Not authenticated.');

        const { error } = await supabase.from('reports').insert([{
            reporter_id: user.id,
            target_type: targetType,
            target_id: targetId,
            reason: reason,
            description: description
        }]);

        if (error) throw error;

        showToast('✓ Thank you. Your report has been submitted.');
        closeReportModal();
    } catch (err) {
        console.error(err);
        showToast(err.message || 'Failed to submit report.', true);
    } finally {
        btn.disabled = false;
        btn.textContent = 'Submit Report';
    }
};

async function logListingStatusChange(listingId, oldStatus, newStatus, reason) {
    try {
        const { data: { session } } = await supabase.auth.getSession();
        const userId = session && session.user ? session.user.id : null;
        const { error } = await supabase.from('listing_status_history').insert([{
            listing_id: listingId,
            changed_by: userId,
            old_status: oldStatus,
            new_status: newStatus,
            reason: reason || 'No remarks provided.'
        }]);
        if (error) console.error('Error logging status change:', error.message);
    } catch (err) {
        console.error('Failed to log listing status change:', err);
    }
}

async function sendBrokerNotification(brokerId, listingTitle, oldStatus, newStatus, reason) {
    try {
        if (!brokerId) return;
        const msg = `Your listing "${listingTitle}" status has been updated from "${oldStatus || 'None'}" to "${newStatus === 'Active' ? 'Approved' : newStatus}".${reason ? ` Reason: ${reason}` : ''}`;
        const { error } = await supabase.from('notifications').insert([{
            user_id: brokerId,
            title: 'Listing Status Update',
            message: msg,
            read: false
        }]);
        if (error) console.error('Error sending broker notification:', error.message);
    } catch (err) {
        console.error('Failed to send broker notification:', err);
    }
}

async function updateSidebarNotificationsBadge() {
    const badge = document.getElementById('unread-notifications-badge');
    const mobileBadge = document.getElementById('mobile-unread-notifications-badge');
    try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session || !session.user) return;
        const { count, error } = await supabase
            .from('notifications')
            .select('*', { count: 'exact', head: true })
            .eq('user_id', session.user.id)
            .eq('read', false);
        
        if (error) {
            console.error('Error fetching unread notification count:', error.message);
            return;
        }

        if (badge) {
            if (count > 0) {
                badge.textContent = count;
                badge.classList.remove('hidden');
                badge.classList.add('inline-block');
            } else {
                badge.classList.add('hidden');
                badge.classList.remove('inline-block');
            }
        }
        if (mobileBadge) {
            if (count > 0) {
                mobileBadge.textContent = count;
                mobileBadge.classList.remove('hidden');
                mobileBadge.classList.add('flex');
            } else {
                mobileBadge.classList.add('hidden');
                mobileBadge.classList.remove('flex');
            }
        }
    } catch (err) {
        console.error('Failed to update notifications badge:', err);
    }
}

async function initNotificationsManager() {
    const listContainer = document.getElementById('notifications-list-container');
    if (!listContainer) return;

    const markAllReadBtn = document.getElementById('mark-all-read-btn');
    
    const renderNotifications = async () => {
        try {
            const { data: { session } } = await supabase.auth.getSession();
            if (!session || !session.user) return;
            const userId = session.user.id;

            const { data: notifications, error } = await supabase
                .from('notifications')
                .select('*')
                .eq('user_id', userId)
                .order('created_at', { ascending: false });

            if (error) {
                listContainer.innerHTML = `<div class="text-error font-medium py-4 text-center">Error loading notifications: ${error.message}</div>`;
                return;
            }

            if (!notifications || notifications.length === 0) {
                listContainer.innerHTML = `
                    <div class="text-center text-slate-400 py-10 font-medium flex flex-col items-center gap-2">
                        <span class="material-symbols-outlined text-[40px] text-slate-300">notifications_off</span>
                        <span>No notifications yet.</span>
                    </div>`;
                return;
            }

            listContainer.innerHTML = notifications.map(notif => {
                const dateStr = notif.created_at ? new Date(notif.created_at).toLocaleString('en-IN') : '—';
                const unreadClass = notif.read ? 'bg-white opacity-80 border-slate-100' : 'bg-slate-50/70 border-primary-container border-l-4 ring-1 ring-primary-container/20';
                return `
                    <div class="p-4 rounded-xl border transition-all ${unreadClass} flex flex-col md:flex-row justify-between items-start md:items-center gap-4" data-id="${notif.id}">
                        <div class="flex-1">
                            <div class="flex items-center gap-2 mb-1">
                                <span class="material-symbols-outlined text-[18px] text-primary">${notif.read ? 'notifications' : 'notifications_active'}</span>
                                <h4 class="font-bold text-slate-900 text-sm">${notif.title || 'Notification'}</h4>
                                ${notif.read ? '' : '<span class="bg-primary text-on-primary text-[9px] font-bold px-1.5 py-0.5 rounded-full uppercase tracking-wider">New</span>'}
                            </div>
                            <p class="text-xs md:text-sm text-slate-600 font-medium">${notif.message || ''}</p>
                            <span class="text-[10px] text-slate-400 font-normal mt-2 block">${dateStr}</span>
                        </div>
                        ${notif.read ? '' : `
                            <button class="mark-single-read-btn text-xs font-semibold text-primary hover:underline flex items-center gap-1 whitespace-nowrap bg-surface-container-low px-3 py-1.5 rounded-lg border border-outline-variant hover:bg-surface-container-high transition-colors" data-id="${notif.id}">
                                <span class="material-symbols-outlined text-[14px]">done</span>
                                Mark read
                            </button>
                        `}
                    </div>
                `;
            }).join('');

            // Wire up single read buttons
            listContainer.querySelectorAll('.mark-single-read-btn').forEach(btn => {
                btn.onclick = async () => {
                    const id = btn.dataset.id;
                    const { error } = await supabase.from('notifications').update({ read: true }).eq('id', id);
                    if (error) {
                        showToast('Error marking notification as read: ' + error.message, true);
                    } else {
                        await renderNotifications();
                        await updateSidebarNotificationsBadge();
                    }
                };
            });

        } catch (err) {
            console.error('Failed to render notifications:', err);
            listContainer.innerHTML = `<div class="text-error font-medium py-4 text-center">Failed to load notifications.</div>`;
        }
    };

    if (markAllReadBtn) {
        markAllReadBtn.onclick = async () => {
            try {
                const { data: { session } } = await supabase.auth.getSession();
                if (!session || !session.user) return;
                const { error } = await supabase
                    .from('notifications')
                    .update({ read: true })
                    .eq('user_id', session.user.id)
                    .eq('read', false);

                if (error) {
                    showToast('Error marking notifications as read: ' + error.message, true);
                } else {
                    showToast('All notifications marked as read.');
                    await renderNotifications();
                    await updateSidebarNotificationsBadge();
                }
            } catch (err) {
                console.error(err);
            }
        };
    }

    await renderNotifications();
    await updateSidebarNotificationsBadge();

    // Set up realtime channel for new notifications
    const { data: { session } } = await supabase.auth.getSession();
    if (session && session.user) {
        supabase.channel(`broker_notifications_${session.user.id}`)
            .on('postgres_changes', {
                event: '*',
                schema: 'public',
                table: 'notifications',
                filter: `user_id=eq.${session.user.id}`
            }, async () => {
                const notifTab = document.getElementById('tab-notifications');
                if (notifTab && !notifTab.classList.contains('hidden')) {
                    await renderNotifications();
                } else {
                    await updateSidebarNotificationsBadge();
                }
            })
            .subscribe();
    }
}

window.logListingStatusChange = logListingStatusChange;
window.sendBrokerNotification = sendBrokerNotification;
window.updateSidebarNotificationsBadge = updateSidebarNotificationsBadge;
window.initNotificationsManager = initNotificationsManager;
