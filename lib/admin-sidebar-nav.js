const navItems = Array.from(document.querySelectorAll('[data-admin-nav]'));

if (navItems.length) {
  const activeClasses = [
    'bg-surface-container-lowest',
    'bg-white',
    'dark:bg-slate-900',
    'text-slate-900',
    'dark:text-white',
    'shadow-sm',
    'ring-1',
    'ring-slate-200',
    'dark:ring-slate-800'
  ];
  const inactiveClasses = [
    'text-slate-500',
    'dark:text-slate-400',
    'hover:bg-slate-100',
    'dark:hover:bg-slate-900',
    'dark:hover:bg-slate-800'
  ];
  const hashNavItems = {
    overview: 'overview',
    users: 'users',
    'listings-moderation-list': 'workflow',
    'broker-verification-card': 'verification'
  };

  function setActiveNavItem(activeKey) {
    navItems.forEach((item) => {
      item.classList.remove(...activeClasses, ...inactiveClasses);
      if (item.dataset.adminNav === activeKey) {
        item.classList.add(...activeClasses);
        item.setAttribute('aria-current', 'page');
      } else {
        item.classList.add(...inactiveClasses);
        item.removeAttribute('aria-current');
      }
    });
  }

  function syncActiveNavItem() {
    const hashKey = hashNavItems[window.location.hash.slice(1)];
    const isOverview = /\/admin-panel(?:\.html)?\/?$/i.test(window.location.pathname);
    setActiveNavItem(hashKey || (isOverview ? 'overview' : 'listings'));
  }

  navItems.forEach((item) => {
    item.addEventListener('click', (event) => {
      const targetHash = item.getAttribute('href');
      if (!targetHash?.startsWith('#')) {
        setActiveNavItem(item.dataset.adminNav);
        return;
      }

      const target = document.getElementById(targetHash.slice(1));
      if (!target) return;

      event.preventDefault();
      const targetUrl = new URL(targetHash, window.location.href);
      window.history.replaceState(
        { ...(window.history.state || {}), url: targetUrl.href },
        '',
        targetUrl.href
      );
      setActiveNavItem(item.dataset.adminNav);
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  window.addEventListener('hashchange', syncActiveNavItem);
  syncActiveNavItem();
}
