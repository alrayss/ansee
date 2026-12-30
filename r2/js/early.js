// runs before the first paint, so the page does not flash the wrong theme or direction
(function () {
    const root = document.documentElement;
    try {
        const theme = localStorage.getItem('ency_theme');
        if (theme) root.dataset.theme = theme;
        else if (root.dataset.fixedTheme === undefined && matchMedia('(prefers-color-scheme: light)').matches) root.dataset.theme = 'light';
        const lang = localStorage.getItem('ency_lang') || 'en';
        root.lang = lang;
        root.dir = lang === 'ar' ? 'rtl' : 'ltr';
    } catch (e) {}
})();
