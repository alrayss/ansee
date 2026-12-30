// Customer site: home page, sign in and "my appointments". Booking steps are in wizard.js
const App = {
    services: [],
    servicesState: 'loading', // loading | ready | failed
    settings: {},
    settingsReady: false,
    bookings: [],
    signUpName: '',
    pendingBooking: null, // service picked before sign in

    async init() {
        I18n.apply();
        Auth.init();
        this.bindForms();
        this.renderWheel();
        // with the keyboard a nail behind the edge comes up first
        document.getElementById('wheel').addEventListener('focusin', e => { if (e.target.matches('.tip:focus-visible')) this.turnTo(+e.target.dataset.i); });
        this.renderServices();
        await Promise.all([this.loadServices(), this.loadSettings()]);
        this.renderServices();
        this.listen();
    },

    // ====== DATA ======
    async loadServices() {
        const r = await Api.read(db.from('services').select('*').order('sort_order'));
        // keep the last good list if a refresh fails
        if (r.ok) { this.services = r.data || []; this.servicesState = 'ready'; }
        else if (this.servicesState !== 'ready') this.servicesState = 'failed';
    },

    async loadSettings() {
        const r = await Api.read(db.from('settings').select('*'));
        if (!r.ok) return false;
        (r.data || []).forEach(s => { this.settings[s.key] = s.value; });
        this.settingsReady = true;
        this.applySettings();
        return true;
    },

    applySettings() {
        const root = document.documentElement, s = this.settings;
        root.dataset.themeColor = s.theme_color || 'signature';
        root.dataset.texture = s.theme_texture || 'noise';
        if (this.polish === null) this.renderWheel();
        document.getElementById('home-directions').href = safeUrl(s.salon_location_url, SALON_MAP_URL);

        const banner = document.getElementById('global-banner'), text = this.announcement();
        const type = ['info', 'gold', 'dark'].includes(s.banner_type) ? s.banner_type : 'info';
        banner.className = `global-banner${text ? ` banner-${type} active` : ''}`;
        banner.textContent = text;
    },

    announcement() { return this.settings.banner_active === 'true' ? (this.settings.banner_text || '') : ''; },

    // changes made in the admin panel show up without a reload
    listen() {
        db.channel('public:settings').on('postgres_changes', { event: '*', schema: 'public', table: 'settings' }, async () => {
            await this.loadSettings();
            this.renderServices();
        }).subscribe();
        db.channel('public:services').on('postgres_changes', { event: '*', schema: 'public', table: 'services' }, async () => {
            await this.loadServices();
            this.renderServices();
        }).subscribe();
    },

    // ====== SERVICES ======
    svcName(s) { return (I18n.current === 'ar' ? s?.name_ar : s?.name_en) || s?.name_en || s?.name_ar || I18n.t('retiredService'); },

    // ====== COLOUR WHEEL ======
    // only changes how this page looks, nothing is saved
    wheelArt: ['sparkle', 'square', 'heart', 'drop', 'circle', 'gem', 'nail'],
    turn: 0,
    polish: null,
    themePolish: { signature: 0, rose: 2, pearl: 3 },

    renderWheel() {
        const box = document.getElementById('wheel'), on = this.polish ?? this.themePolish[document.documentElement.dataset.themeColor] ?? 0;
        if (!box.children.length) box.innerHTML = Polish.map((p, i) => `<button type="button" class="tip" data-act="polish" data-i="${i}" style="--i:${i}">${Nails.svg(this.wheelArt[i % 7], i)}</button>`).join('');
        [...box.children].forEach((b, i) => {
            b.setAttribute('aria-label', Polish[i][I18n.current === 'ar' ? 5 : 4]);
            b.setAttribute('aria-pressed', i === on);
        });
        this.turnTo(on);
    },
    // the short way round
    turnTo(i) {
        const step = 360 / Polish.length, want = -i * step;
        this.turn += ((want - this.turn) % 360 + 540) % 360 - 180;
        document.getElementById('wheel').style.setProperty('--turn', `${this.turn}deg`);
    },
    pickPolish(i) {
        this.polish = i;
        const [, , deep, light] = Polish[i], root = document.documentElement;
        root.style.setProperty('--lac', deep);
        root.style.setProperty('--pick-deep', deep);
        root.style.setProperty('--pick-light', light);
        root.dataset.picked = '';
        this.renderWheel();
    },

    // one service row, used on the home page and in the wizard
    serviceRow(s, act, selected) {
        const desc = I18n.current === 'ar' ? s.description_ar : s.description_en;
        const off = !s.is_active;
        const note = off ? `<span class="service-off"><strong>${esc(I18n.t('unavailable'))}</strong>${[s.disable_reason, s.disable_eta].filter(Boolean).map(x => `${I18n.t('comma')}${esc(x)}`).join('')}</span>` : '';
        return `<li><button type="button" class="service-option" data-act="${act}" data-id="${esc(s.id)}" ${off ? 'disabled' : ''} ${act === 'pick-service' ? `aria-pressed="${!!selected}"` : ''}>
            <span class="service-icon">${act === 'book-service' ? Nails.fan(s.image_url, this.colorOf(s)) : Nails.svg(s.image_url, this.colorOf(s))}</span>
            <span class="service-info"><span class="service-name">${esc(this.svcName(s))}</span>${note || (desc ? `<span class="service-desc">${esc(desc)}</span>` : '')}</span>
            <span class="service-meta"><span class="service-price">${esc(s.price)} ${esc(I18n.t('aed'))}</span><span class="service-dur">${esc(this.settings.global_duration || 60)} ${esc(I18n.t('minutes'))}</span></span>
        </button></li>`;
    },

    colorOf(s) { return [0, 3, 1, 8, 6, 5, 7, 9, 2, 10, 4, 11][this.services.indexOf(s) % 12]; },

    servicesHtml(act, selectedId) {
        if (this.servicesState === 'loading') return UI.loading();
        if (this.servicesState === 'failed') return UI.failed(I18n.t('servicesFailed'), 'reload-services');
        if (!this.services.length) return UI.empty(I18n.t('servicesEmpty'));
        return `<ul>${this.services.map(s => this.serviceRow(s, act, s.id === selectedId)).join('')}</ul>`;
    },

    renderServices() { document.getElementById('services-grid').innerHTML = this.servicesHtml('book-service'); },

    async reloadServices() {
        this.servicesState = 'loading';
        this.refreshViews();
        await Promise.all([this.loadServices(), this.settingsReady || this.loadSettings()]);
        this.refreshViews();
    },

    refreshViews() {
        this.renderServices();
        if (Wizard.isOpen()) Wizard.render();
    },

    // ====== VIEWS ======
    showView(v) {
        document.getElementById('view-home').classList.toggle('hidden', v !== 'home');
        document.getElementById('view-dashboard').classList.toggle('hidden', v !== 'dashboard');
        window.scrollTo(0, 0);
        if (v === 'dashboard') {
            document.getElementById('dashboard-title').focus({ preventScroll: true });
            this.renderDashboard();
        }
    },
    onDashboard() { return !document.getElementById('view-dashboard').classList.contains('hidden'); },

    toggleLang() {
        I18n.toggle();
        this.renderServices();
        this.renderWheel();
        this.authTitle();
        if (this.onDashboard()) this.renderDashboard();
    },

    // ====== MY APPOINTMENTS ======
    async renderDashboard() {
        const list = document.getElementById('bookings-list');
        const run = this.dashRun = (this.dashRun || 0) + 1;
        list.innerHTML = UI.loading();

        const [profile, rows] = await Promise.all([
            Api.read(db.from('profiles').select('is_blocked').eq('id', Auth.getId()).limit(1)),
            Api.read(db.from('bookings').select('*, services(name_en, name_ar)').eq('user_id', Auth.getId()).order('booking_date', { ascending: false }).order('slot_time', { ascending: false }))
        ]);
        if (run !== this.dashRun) return;

        if (profile.ok && profile.data?.[0]?.is_blocked) {
            list.innerHTML = `<div class="empty-state"><h2>${esc(I18n.t('blockedTitle'))}</h2><p>${esc(I18n.t('blockedText'))}</p></div>`;
            return;
        }
        if (!rows.ok) { list.innerHTML = UI.failed(I18n.t('dashFailed'), 'bookings'); return; }

        this.bookings = rows.data || [];
        if (!this.bookings.length) {
            list.innerHTML = UI.empty(I18n.t('dashEmpty'), `<button type="button" class="btn btn-outline" data-act="book">${esc(I18n.t('heroCTA'))}</button>`);
            return;
        }
        list.innerHTML = `<p class="text-caption dash-hint">${esc(I18n.t('dashboardHint'))}</p><ul class="booking-list">${this.bookings.map(b => `
            <li><button type="button" class="booking-card" data-act="open-booking" data-id="${esc(b.id)}">
                <span class="day-nail" aria-hidden="true"><strong>${esc(+b.booking_date.slice(8, 10))}</strong>${esc(I18n.month(+b.booking_date.slice(5, 7) - 1))}</span>
                <span class="booking-main"><span class="service-name">${esc(this.svcName(b.services))}</span>
                <span class="booking-time"><span class="nowrap">${I18n.fmtDate(b.booking_date)}${I18n.t('comma')}</span><wbr><span class="nowrap">${I18n.fmtTime(b.slot_time)}</span></span></span>
                <span class="status status-${esc(b.status)}">${esc(I18n.t(b.status))}</span>
                <span class="flip chevron">${Icons.svg('next')}</span>
            </button></li>`).join('')}</ul>`;
    },

    openBooking(id) {
        const b = this.bookings.find(x => String(x.id) === id);
        if (!b) return;
        const live = b.status !== 'canceled';
        document.getElementById('booking-modal-title').textContent = this.svcName(b.services);
        document.getElementById('booking-modal-body').innerHTML = `
            <p class="booking-time">${I18n.fmtDate(b.booking_date)}${I18n.t('comma')}${I18n.fmtTime(b.slot_time)} <span class="status status-${esc(b.status)}">${esc(I18n.t(b.status))}</span></p>
            ${live ? this.passHtml('modal-qr', b.short_code) : ''}
            <div class="stack">
                <a href="${esc(safeUrl(this.settings.salon_location_url, SALON_MAP_URL))}" target="_blank" rel="noopener" class="btn btn-outline btn-block">${esc(I18n.t('getDirections'))}</a>
                ${['pending', 'confirmed'].includes(b.status) ? `<button type="button" class="btn btn-danger btn-block" data-act="cancel-booking" data-id="${esc(b.id)}">${esc(I18n.t('cancelBooking'))}</button>` : ''}
            </div>`;
        UI.open('booking-modal');
        if (live) this.drawQr('modal-qr', b.qr_token);
    },

    passHtml(id, code) {
        return `<div class="pass"><div class="pass-qr" id="${id}"></div>
            <p class="text-caption">${esc(I18n.t('quickCode'))}</p><p class="pass-code" dir="ltr">${esc(code || '---')}</p></div>`;
    },
    drawQr(id, text) {
        const el = document.getElementById(id);
        if (!el || !text || typeof QRCode === 'undefined') return;
        el.innerHTML = '';
        new QRCode(el, { text, width: 176, height: 176, colorDark: '#1A1A19', colorLight: '#FFFFFF', correctLevel: QRCode.CorrectLevel.H });
    },

    async cancelBooking(btn) {
        const b = this.bookings.find(x => String(x.id) === btn.dataset.id);
        const yes = await UI.ask({
            title: I18n.t('cancelAsk'), danger: true, ok: I18n.t('cancelBooking'), cancel: I18n.t('keepBooking'),
            body: `<p>${esc(this.svcName(b.services))}<br>${I18n.fmtDate(b.booking_date)}${I18n.t('comma')}${I18n.fmtTime(b.slot_time)}</p>`
        });
        if (!yes) return;
        const r = await UI.busy(btn, () => Api.rpc('cancel_booking', { p_booking_id: b.id, p_actor_id: Auth.getId() }));
        if (r.ok) this.toast(I18n.t('toastCancel'));
        else this.toast(r.kind === 'network' ? I18n.t('cancelUnknown') : Api.text(r), 'error');
        UI.close('booking-modal');
        this.renderDashboard();
    },

    // ====== BOOKING ENTRY ======
    startBooking(serviceId) {
        if (!Auth.isLoggedIn()) {
            this.pendingBooking = { serviceId: serviceId || null };
            this.toast(I18n.t('toastLoginReq'), 'info');
            this.openAuth();
            return;
        }
        Wizard.start(serviceId);
    },

    // ====== SIGN IN / SIGN UP ======
    onAuthChange(user) {
        document.getElementById('nav-login-btn').classList.toggle('hidden', !!user);
        document.getElementById('nav-user-menu').classList.toggle('hidden', !user);
        document.getElementById('nav-user-name').textContent = user?.full_name || '';
    },

    openAuth(mode = 'signin') { this.switchAuth(mode); UI.open('auth-modal', document.getElementById(`${mode}-${mode === 'signin' ? 'phone' : 'name'}`)); },

    switchAuth(mode) {
        this.authMode = mode;
        ['signin', 'signup'].forEach(m => {
            document.getElementById(`tab-${m}`).classList.toggle('active', m === mode);
            document.getElementById(`tab-${m}`).setAttribute('aria-pressed', m === mode);
            document.getElementById(`auth-${m}`).classList.toggle('hidden', m !== mode);
        });
        this.authTitle();
    },
    authTitle() {
        const k = this.authMode === 'signup' ? 'signUp' : 'signIn';
        [['auth-title', 'Title'], ['auth-sub', 'Sub']].forEach(([id, part]) => {
            const el = document.getElementById(id);
            el.dataset.i18n = k + part;
            el.textContent = I18n.t(k + part);
        });
    },

    bindForms() {
        const on = (id, fn) => document.getElementById(id).addEventListener('submit', e => { e.preventDefault(); fn.call(this); });
        on('signin-phone-step', this.sendSignIn);
        on('signin-otp-step', this.verifySignIn);
        on('signup-info-step', this.sendSignUp);
        on('signup-otp-step', this.verifySignUp);
        UI.otp('signin-otp-inputs', () => this.verifySignIn());
        UI.otp('signup-otp-inputs', () => this.verifySignUp());
        document.getElementById('auth-modal').addEventListener('ui:close', () => { if (!Auth.isLoggedIn()) this.pendingBooking = null; });
    },

    validPhone(id) {
        const el = document.getElementById(id), ok = !!Auth.fmt(el.value);
        UI.fieldError(el, ok ? '' : I18n.t('phoneBad'));
        if (!ok) el.focus();
        return ok ? el.value.trim() : null;
    },

    async sendCode(mode, raw) {
        const r = await Auth.sendOTP(raw, `${mode}-send-btn`);
        if (!r.ok) { this.toast(r.err, 'error'); return; }
        document.getElementById(mode === 'signin' ? 'signin-phone-step' : 'signup-info-step').classList.add('hidden');
        document.getElementById(`${mode}-otp-step`).classList.remove('hidden');
        document.getElementById(`${mode}-otp-phone`).textContent = r.phone;
        document.querySelector(`#${mode}-otp-inputs .otp-box`).focus();
        this.toast(I18n.t('otpSent'));
    },

    async sendSignIn() {
        const raw = this.validPhone('signin-phone');
        if (!raw) return;
        await UI.busy(document.getElementById('signin-send-btn'), async () => {
            const found = await Auth.phoneExists(raw);
            if (!found.ok) { this.toast(I18n.t('phoneCheckFailed'), 'error'); return; }
            if (!found.exists) {
                this.toast(I18n.t('numberNew'), 'info');
                this.switchAuth('signup');
                document.getElementById('signup-phone').value = raw;
                document.getElementById('signup-name').focus();
                return;
            }
            await this.sendCode('signin', raw);
        });
    },

    async sendSignUp() {
        const nameEl = document.getElementById('signup-name'), name = nameEl.value.trim();
        UI.fieldError(nameEl, name.length < 2 ? I18n.t('nameShort') : '');
        const raw = this.validPhone('signup-phone');
        if (name.length < 2) { nameEl.focus(); return; }
        if (!raw) return;
        await UI.busy(document.getElementById('signup-send-btn'), async () => {
            const found = await Auth.phoneExists(raw);
            if (!found.ok) { this.toast(I18n.t('phoneCheckFailed'), 'error'); return; }
            if (found.exists) {
                this.toast(I18n.t('numberExists'), 'info');
                this.switchAuth('signin');
                document.getElementById('signin-phone').value = raw;
                return;
            }
            this.signUpName = name;
            await this.sendCode('signup', raw);
        });
    },

    async verifySignIn() {
        const code = UI.otpValue('signin-otp-inputs');
        if (code.length !== 6) { this.toast(I18n.t('codeShort'), 'error'); return; }
        await UI.busy(document.getElementById('signin-verify-btn'), async () => {
            const r = await Auth.verifySignIn(code);
            if (r.ok) { this.signedIn('welcomeBack'); return; }
            UI.otpAgain('signin-otp-inputs');
            if (r.err !== 'no_account') { this.toast(r.err, 'error'); return; }
            this.toast(I18n.t('numberNew'), 'info');
            this.resetSignIn();
            this.switchAuth('signup');
            if (r.phone) document.getElementById('signup-phone').value = r.phone.replace('+971', '');
        });
    },

    async verifySignUp() {
        const code = UI.otpValue('signup-otp-inputs');
        if (code.length !== 6) { this.toast(I18n.t('codeShort'), 'error'); return; }
        await UI.busy(document.getElementById('signup-verify-btn'), async () => {
            const r = await Auth.verifySignUp(code, this.signUpName);
            if (r.ok) { this.signedIn('welcome'); return; }
            UI.otpAgain('signup-otp-inputs');
            this.toast(r.err, 'error');
        });
    },

    // go back to the service she picked before signing in
    signedIn(msg) {
        const next = this.pendingBooking;
        this.pendingBooking = null;
        UI.close('auth-modal');
        this.resetSignIn();
        this.resetSignUp();
        this.toast(I18n.t(msg));
        if (next) Wizard.start(next.serviceId);
    },

    resetSignIn() {
        document.getElementById('signin-phone-step').classList.remove('hidden');
        document.getElementById('signin-otp-step').classList.add('hidden');
        document.getElementById('signin-phone').value = '';
        UI.otpClear('signin-otp-inputs');
    },
    resetSignUp() {
        document.getElementById('signup-info-step').classList.remove('hidden');
        document.getElementById('signup-otp-step').classList.add('hidden');
        document.getElementById('signup-name').value = '';
        document.getElementById('signup-phone').value = '';
        UI.otpClear('signup-otp-inputs');
    },

    async signOut() {
        if (!await UI.ask({ title: I18n.t('signOutQ'), ok: I18n.t('signOut') })) return;
        Auth.logout();
        this.bookings = [];
        this.showView('home');
        this.toast(I18n.t('signedOut'), 'info');
    },

    toast(msg, type) { UI.toast(msg, type); }
};

UI.actions({
    home: () => App.showView('home'),
    lang: () => App.toggleLang(),
    theme: () => UI.toggleTheme(),
    signin: () => App.openAuth(),
    signout: () => App.signOut(),
    bookings: () => App.showView('dashboard'),
    book: () => App.startBooking(),
    polish: el => App.pickPolish(+el.dataset.i),
    'book-service': el => App.startBooking(el.dataset.id),
    'reload-services': () => App.reloadServices(),
    'open-booking': el => App.openBooking(el.dataset.id),
    'cancel-booking': el => App.cancelBooking(el),
    'close-booking': () => UI.close('booking-modal'),
    'close-auth': () => UI.close('auth-modal'),
    'tab-signin': () => App.switchAuth('signin'),
    'tab-signup': () => App.switchAuth('signup'),
    'reset-signin': () => App.resetSignIn(),
    'reset-signup': () => App.resetSignUp(),
    'wizard-back': () => Wizard.back(),
    'wizard-close': () => Wizard.close(),
    'pick-service': el => Wizard.pickService(el.dataset.id),
    'pick-date': el => Wizard.pickDate(el.dataset.date),
    'pick-time': el => Wizard.pickTime(el.dataset.time),
    'retry-dates': () => Wizard.retryDates(),
    'retry-slots': () => Wizard.pickDate(Wizard.w.date),
    'go-step': el => Wizard.go(+el.dataset.step),
    'check-bookings': () => { Wizard.close(); App.showView('dashboard'); },
    'wizard-home': () => { Wizard.close(); App.showView('home'); },
    'wizard-again': () => Wizard.start()
});

document.addEventListener('DOMContentLoaded', () => App.init());
