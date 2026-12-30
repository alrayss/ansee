// Shared helpers for the customer site, the confirm page and the admin panel.

// ---- text safety ----
// anything that came from the database or a form goes through esc() before innerHTML
function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// only http(s) links are allowed in href
function safeUrl(u, fallback) {
    return /^https?:\/\//i.test(u || '') ? u : fallback;
}

const SALON_MAP_URL = 'https://maps.app.goo.gl/UVvAZWYMD4hHtUmM7';

// ---- salon calendar ----
// "today" is always the day in Khorfakkan, not the day of the device or UTC
const Venue = {
    tz: 'Asia/Dubai',

    today(now = new Date()) {
        const p = {};
        new Intl.DateTimeFormat('en-US', { timeZone: this.tz, year: 'numeric', month: '2-digit', day: '2-digit' })
            .formatToParts(now).forEach(x => { p[x.type] = x.value; });
        return `${p.year}-${p.month}-${p.day}`;
    },

    isDate(s) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return false;
        const d = new Date(s + 'T00:00:00Z');
        return !isNaN(d) && d.toISOString().slice(0, 10) === s;
    },

    add(ds, n) {
        const d = new Date(ds + 'T00:00:00Z');
        d.setUTCDate(d.getUTCDate() + n);
        return d.toISOString().slice(0, 10);
    },

    weekday(ds) { return new Date(ds + 'T00:00:00Z').getUTCDay(); },

    clock(now = new Date()) {
        return new Intl.DateTimeFormat('en-GB', { timeZone: this.tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
    }
};

// days a customer can pick, from the saved settings
function bookableDates(settings, today = Venue.today()) {
    const closed = (settings.blackout_dates || '').split(',').map(d => d.trim()).filter(Boolean);
    let start = today, count = parseInt(settings.booking_days_ahead) || 14, end = null;

    if (settings.booking_mode === 'custom') {
        if (Venue.isDate(settings.custom_range_start) && settings.custom_range_start > today) start = settings.custom_range_start;
        end = Venue.isDate(settings.custom_range_end) ? settings.custom_range_end : today;
        count = Infinity;
    }

    const out = [];
    for (let i = 0, d = start; i < count && out.length < (end ? 60 : 366) && (!end || d <= end); i++, d = Venue.add(d, 1)) {
        if (!closed.includes(d)) out.push(d);
    }
    return out;
}

// ---- one result shape for every database call ----
// ok:true  -> the server confirmed it
// kind 'network'   -> no answer, we do not know what happened
// kind 'refused'   -> the server said no
// kind 'unchanged' -> no error, but no row was changed
const Api = {
    async read(query) {
        try {
            const r = await query;
            if (r.error) return this.fail(r.error, r.status);
            return { ok: true, status: r.status, data: r.data, count: r.count };
        } catch (e) {
            return this.fail(e, 0);
        }
    },

    // the query must end with .select() so we can see the rows that really changed
    async change(query, expected = 1) {
        const r = await this.read(query);
        if (!r.ok) return r;
        const n = Array.isArray(r.data) ? r.data.length : (r.data ? 1 : 0);
        return n === expected ? r : { ok: false, kind: 'unchanged', message: '', data: r.data };
    },

    // procedures that answer { success: true, ... }
    async rpc(name, args) {
        const r = await this.read(db.rpc(name, args));
        if (!r.ok) return r;
        if (r.data?.success) return r;
        return { ok: false, kind: 'refused', message: r.data?.error || '', data: r.data };
    },

    fail(error, status) {
        console.error('Request failed:', error);
        // a 5xx without a database code comes from the gateway, the change may still have happened
        const answered = status && (status < 500 || error?.code);
        return { ok: false, status, kind: answered ? 'refused' : 'network', code: error?.code || '', message: '', detail: error?.message || '' };
    },

    // text for the person on the screen
    text(r) {
        if (r.message) return r.message;
        return I18n.t(r.kind === 'network' ? 'errNetwork' : r.kind === 'unchanged' ? 'errUnchanged' : 'errRefused');
    }
};

// ---- icons ----
const Icons = {
    paths: {
        globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9S14.5 18.4 12 21c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/>',
        moon: '<path d="M20 13.5A8.5 8.5 0 1110.5 4 6.8 6.8 0 0020 13.5z"/>',
        calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
        logout: '<path d="M10 20.5H5.5a2 2 0 01-2-2v-13a2 2 0 012-2H10M15.5 16.5L20 12l-4.5-4.5M20 12H9.5"/>',
        close: '<path d="M6 6l12 12M18 6L6 18"/>',
        back: '<path d="M14.5 5.5L8 12l6.5 6.5"/>',
        next: '<path d="M9.5 5.5L16 12l-6.5 6.5"/>',
        user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c.6-4 3.5-6 7.5-6s6.9 2 7.5 6"/>',
        users: '<circle cx="9" cy="8.5" r="3.5"/><path d="M2.5 19.5c.5-3.5 3-5.3 6.5-5.3s6 1.8 6.5 5.3M16 5.3a3.5 3.5 0 010 6.4M18 14.7c2 .7 3.2 2.3 3.5 4.8"/>',
        phone: '<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18.5h2"/>',
        pin: '<path d="M12 21.5s7-6.3 7-11.7a7 7 0 10-14 0c0 5.4 7 11.7 7 11.7z"/><circle cx="12" cy="9.8" r="2.5"/>',
        clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5.3l3.5 2"/>',
        check: '<path d="M5 12.5l4.7 4.7L19 7.5"/>',
        alert: '<path d="M12 4L2.8 20h18.4L12 4zM12 10v4.5M12 17.2v.1"/>',
        list: '<path d="M8.5 6.5H20M8.5 12H20M8.5 17.5H20M4 6.5h.1M4 12h.1M4 17.5h.1"/>',
        scan: '<path d="M4 8V5.5A1.5 1.5 0 015.5 4H8M16 4h2.5A1.5 1.5 0 0120 5.5V8M20 16v2.5a1.5 1.5 0 01-1.5 1.5H16M8 20H5.5A1.5 1.5 0 014 18.5V16M4 12h16"/>',
        sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
        log: '<path d="M6 3.5h9l4 4v13H6zM9.5 11h6M9.5 15h6"/>',
        menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
        refresh: '<path d="M19.5 12a7.5 7.5 0 11-2.2-5.3L20 9.5M20 4.5v5h-5"/>',
        bell: '<path d="M6 16.5V11a6 6 0 1112 0v5.5l1.5 2h-15zM10 21h4"/>',
        // service icons, same keys as services.image_url
        nail: '<path d="M14 6h-4a2 2 0 00-2 2v9a4 4 0 008 0V8a2 2 0 00-2-2zM10 12.5h4"/>',
        sparkle: '<path d="M12 3c.7 5.3 3.7 8.3 9 9-5.3.7-8.3 3.7-9 9-.7-5.3-3.7-8.3-9-9 5.3-.7 8.3-3.7 9-9z"/>',
        gem: '<path d="M7 4h10l4 5.5L12 20.5 3 9.5zM3 9.5h18M9 9.5l3 11 3-11"/>',
        drop: '<path d="M12 3l5.5 6.3a7.5 7.5 0 11-11 0z"/>',
        heart: '<path d="M20.5 5.6a5 5 0 00-7.1 0L12 7l-1.4-1.4a5 5 0 00-7.1 7.1L12 21l8.5-8.3a5 5 0 000-7.1z"/>',
        circle: '<circle cx="12" cy="12" r="8.5"/>',
        square: '<rect x="4" y="4" width="16" height="16" rx="4"/>'
    },
    service: ['sparkle', 'nail', 'gem', 'drop', 'heart', 'circle', 'square'],

    svg(name) {
        return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${this.paths[name] || ''}</svg>`;
    },
    forService(key) { return this.svg(this.service.includes(key) ? key : 'sparkle'); },
    fill(root = document) {
        root.querySelectorAll('[data-icon]').forEach(el => {
            if (!el.firstChild) el.innerHTML = this.svg(el.dataset.icon);
        });
    }
};

// ---- drawn nails, used on the wheel, the services and the panel ----
// nail colour, colour of the drawing, deep shade for the page, light shade for the dark page, names
const Polish = [
    ['#7B1632', '#F0C3B2', '#5F1028', '#F2B6C0', 'Wine', 'عنابي'],
    ['#E8604C', '#FFE9DF', '#9A2E20', '#FFB4A5', 'Coral', 'مرجاني'],
    ['#F0B7BC', '#FFFFFF', '#85394B', '#F6C3CB', 'Blush', 'وردي'],
    ['#1F8A8C', '#D8F3EE', '#0C5054', '#8FD8D6', 'Sea green', 'أخضر بحري'],
    ['#D9AE8C', '#FFF6EC', '#6E4328', '#E8C3A4', 'Nude', 'بيج'],
    ['#24386E', '#C9D7FF', '#1D2C58', '#AFC2F7', 'Navy', 'كحلي'],
    ['#E0A030', '#6A3410', '#6F4A08', '#F0C56A', 'Mustard', 'خردلي'],
    ['#C3152B', '#FFFFFF', '#8E0E1F', '#FFAFB2', 'Red', 'أحمر'],
    ['#B7A0DC', '#FFFFFF', '#553D82', '#D3C2F2', 'Lilac', 'ليلكي'],
    ['#77803A', '#F3EBC2', '#4A5020', '#CBD48C', 'Olive', 'زيتي'],
    ['#5A2350', '#F0B8DC', '#4A1A42', '#EBB4DA', 'Plum', 'برقوقي'],
    ['#34302F', '#E9CB93', '#2E2A29', '#E4DDD8', 'Charcoal', 'فحمي']
];
const Nails = {
    n: 0,
    shape: 'M20 2C30 2 36 15 37 33V51C37 59 30 62 20 62S3 59 3 51V33C4 15 10 2 20 2Z',
    // same keys as services.image_url, so the icon picked in the panel decides the drawing
    art: {
        nail: () => '',
        circle: c => `<circle cx="20" cy="64" r="15" fill="${c}"/>`,
        square: c => `<path d="M0 0H40V17Q20 30 0 17Z" fill="${c}"/>`,
        drop: c => `<g fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round"><path d="M-2 30q5.5-6 11 0t11 0 11 0 11 0M-2 39q5.5-6 11 0t11 0 11 0 11 0M-2 48q5.5-6 11 0t11 0 11 0 11 0"/></g>`,
        gem: c => `<g fill="${c}" transform="translate(0 -12)"><path d="M20 38l6 7-6 8-6-8z"/><circle cx="11" cy="54" r="2"/><circle cx="29" cy="54" r="2"/><circle cx="20" cy="32" r="1.6"/><circle cx="20" cy="26" r="1.1"/></g>`,
        heart: c => `<path d="M20 43c-10-7-9-15-4.500-15 2.500 0 4 2 4.500 3.500 .5-1.500 2-3.500 4.500-3.500 4.500 0 5.500 8-4.500 15z" fill="${c}"/>`,
        sparkle: c => `<g fill="${c}"><path d="M23 24c.8 6 3 8.200 9 9-6 .8-8.200 3-9 9-.8-6-3-8.200-9-9 6-.8 8.200-3 9-9z"/><path d="M12 43c.5 3.300 1.700 4.500 5 5-3.300 .5-4.500 1.700-5 5-.5-3.300-1.700-4.500-5-5 3.300-.5 4.500-1.700 5-5z"/><circle cx="19" cy="16" r="1.400"/></g>`
    },
    svg(key, color) {
        const [base, ink] = Polish[color % Polish.length], id = `nail${++this.n}`, draw = this.art[key] || this.art.sparkle;
        return `<svg class="nail" viewBox="0 0 40 64" aria-hidden="true" focusable="false"><clipPath id="${id}"><path d="${this.shape}"/></clipPath><g clip-path="url(#${id})"><path d="M0 0H40V64H0z" fill="${base}"/>${draw(ink)}<path d="M33 8Q42 34 31 64H40V8z" fill="#000" opacity=".13"/><path d="M12 14Q7.500 25 8 43" fill="none" stroke="#fff" stroke-width="3.400" stroke-linecap="round" opacity=".55"/></g></svg>`;
    },
    // three nails side by side, the middle one has the drawing
    fan(key, color) { return `<span class="fan">${this.svg('nail', color + 2)}${this.svg(key, color)}${this.svg('nail', color + 4)}</span>`; }
};

// ---- screen helpers ----
const UI = {
    stack: [], // open layers, last one is on top

    // open a modal or the wizard. everything behind it is inert, so Tab stays inside
    open(id, focusEl) {
        const el = document.getElementById(id);
        if (this.stack.some(s => s.el === el)) return;
        this.stack.push({ el, opener: document.activeElement });
        el.classList.add('active');
        this.sync();
        const first = focusEl || el.querySelector('[autofocus], input:not([type=hidden]), select, button');
        first?.focus({ preventScroll: true });
    },

    close(id) {
        const i = this.stack.findIndex(s => s.el.id === id);
        if (i < 0) return;
        const [s] = this.stack.splice(i, 1);
        s.el.classList.remove('active');
        this.sync();
        s.el.dispatchEvent(new Event('ui:close'));
        if (s.opener?.isConnected) s.opener.focus({ preventScroll: true });
    },

    sync() {
        const top = this.stack[this.stack.length - 1]?.el;
        document.querySelectorAll('[data-layer]').forEach(l => { l.inert = !!top && l !== top; });
        document.body.style.overflow = top ? 'hidden' : '';
    },

    // small question box. resolves true only when the person presses the confirm button
    ask({ title, body = '', ok, cancel, danger = false, word = '' }) {
        let box = document.getElementById('ask-modal');
        if (!box) {
            box = document.createElement('div');
            box.id = 'ask-modal';
            box.className = 'modal-overlay ask';
            box.dataset.layer = '';
            box.innerHTML = `
                <div class="modal" role="alertdialog" aria-modal="true" aria-labelledby="ask-title" aria-describedby="ask-body">
                    <h2 class="modal-title" id="ask-title"></h2>
                    <div class="ask-body" id="ask-body"></div>
                    <div class="form-group" id="ask-word-wrap"><label class="form-label" for="ask-word" id="ask-word-label"></label>
                        <input class="form-input" id="ask-word" autocomplete="off"></div>
                    <div class="modal-actions"><button type="button" class="btn btn-outline" id="ask-cancel"></button><button type="button" class="btn" id="ask-ok"></button></div>
                </div>`;
            document.body.appendChild(box);
        }
        const $ = id => document.getElementById(id);
        $('ask-title').textContent = title;
        $('ask-body').innerHTML = body;
        $('ask-cancel').textContent = cancel || I18n.t('cancelBtn');
        $('ask-ok').textContent = ok || I18n.t('confirmBtn');
        $('ask-ok').className = `btn ${danger ? 'btn-danger' : 'btn-gold'}`;
        $('ask-word-wrap').classList.toggle('hidden', !word);
        $('ask-word').value = '';
        if (word) $('ask-word-label').textContent = I18n.t('typeWord').replace('{w}', word);
        const check = () => { $('ask-ok').disabled = !!word && $('ask-word').value.trim() !== word; };
        check();

        return new Promise(resolve => {
            let answer = false;
            $('ask-word').oninput = check;
            $('ask-ok').onclick = () => { answer = true; this.close('ask-modal'); };
            $('ask-cancel').onclick = () => this.close('ask-modal');
            box.onclick = e => { if (e.target === box) this.close('ask-modal'); };
            box.addEventListener('ui:close', () => resolve(answer), { once: true });
            this.open('ask-modal', word ? $('ask-word') : $('ask-cancel'));
        });
    },

    // disable a button while its request runs, then put it back
    async busy(btn, work) {
        if (!btn) return work();
        if (btn.disabled) return;
        const html = btn.innerHTML;
        btn.disabled = true;
        btn.setAttribute('aria-busy', 'true');
        btn.innerHTML = `<span class="spinner spinner-sm" aria-hidden="true"></span><span class="sr-only">${esc(I18n.t('working'))}</span>`;
        try { return await work(); }
        finally {
            btn.disabled = false;
            btn.removeAttribute('aria-busy');
            btn.innerHTML = html;
        }
    },

    toast(msg, type = 'success') {
        const t = document.createElement('div');
        t.className = `toast toast-${type}`;
        t.innerHTML = `${Icons.svg(type === 'success' ? 'check' : type === 'error' ? 'alert' : 'bell')}<span>${esc(msg)}</span>`;
        document.getElementById('toast-container').appendChild(t);
        // errors stay longer, people need time to read them
        setTimeout(() => t.remove(), type === 'success' ? 4200 : 8000);
    },

    loading() { return `<div class="loading-state" role="status"><span class="spinner"></span><span class="sr-only">${esc(I18n.t('loading'))}</span></div>`; },
    empty(text, extra = '') { return `<div class="empty-state"><p>${esc(text)}</p>${extra}</div>`; },
    // failed load: never looks like "nothing here"
    failed(text, action) {
        return `<div class="empty-state failed" role="alert">${Icons.svg('alert')}<p>${esc(text)}</p><button type="button" class="btn btn-outline" data-act="${action}">${esc(I18n.t('retry'))}</button></div>`;
    },

    fieldError(input, msg) {
        const wrap = input.closest('.form-group');
        let p = wrap.querySelector('.field-error');
        if (!msg) { p?.remove(); input.removeAttribute('aria-invalid'); input.removeAttribute('aria-describedby'); return; }
        if (!p) { p = document.createElement('p'); p.className = 'field-error'; p.id = input.id + '-err'; wrap.appendChild(p); }
        p.textContent = msg;
        input.setAttribute('aria-invalid', 'true');
        input.setAttribute('aria-describedby', p.id);
    },

    // six code boxes. calls done() when all are filled
    otp(id, done) {
        const boxes = [...document.querySelectorAll(`#${id} .otp-box`)];
        const fill = (from, text) => {
            [...text].slice(0, boxes.length - from).forEach((c, i) => { boxes[from + i].value = c; });
            boxes[Math.min(from + text.length, boxes.length - 1)].focus();
            if (boxes.every(b => b.value)) done();
        };
        boxes.forEach((box, i) => {
            box.setAttribute('aria-label', `${i + 1} / ${boxes.length}`);
            box.addEventListener('input', () => {
                const v = box.value.replace(/\D/g, '');
                box.value = '';
                if (v) fill(i, v);
            });
            box.addEventListener('keydown', e => { if (e.key === 'Backspace' && !box.value && i) boxes[i - 1].focus(); });
            box.addEventListener('paste', e => {
                e.preventDefault();
                const v = (e.clipboardData.getData('text') || '').replace(/\D/g, '').slice(0, boxes.length);
                if (v) fill(0, v);
            });
        });
    },
    otpValue(id) { return [...document.querySelectorAll(`#${id} .otp-box`)].map(b => b.value).join(''); },
    otpClear(id) { document.querySelectorAll(`#${id} .otp-box`).forEach(b => { b.value = ''; }); },
    // wrong code: empty the boxes and start again from the first one
    otpAgain(id) { this.otpClear(id); document.querySelector(`#${id} .otp-box`).focus(); },

    toggleTheme() {
        const n = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
        document.documentElement.dataset.theme = n;
        localStorage.setItem('ency_theme', n);
    },

    // clicks on [data-act="name"] run handlers[name](element)
    actions(handlers) {
        document.addEventListener('click', e => {
            const el = e.target.closest('[data-act]');
            if (el && handlers[el.dataset.act]) { e.preventDefault(); handlers[el.dataset.act](el); }
        });
    }
};

document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && UI.stack.length) UI.close(UI.stack[UI.stack.length - 1].el.id);
});
document.addEventListener('DOMContentLoaded', () => Icons.fill());
