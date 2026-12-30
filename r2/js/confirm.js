// Page behind the confirm / cancel links. Opening or reloading it only reads.
// The booking changes only after the person presses the button.
const ConfirmPage = {
    // only these two actions exist, anything else is an invalid link
    calls: { confirm: 'confirm_via_link', cancel: 'cancel_via_link' },
    token: '',
    action: '',
    booking: null,
    view: 'loading',
    serverText: '',
    submitting: false,

    init() {
        const p = new URLSearchParams(location.search);
        this.token = p.get('token') || '';
        this.action = p.get('action') || '';
        I18n.apply();
        if (p.getAll('token').length !== 1 || p.getAll('action').length !== 1 || !this.token.trim() || !Object.hasOwn(this.calls, this.action)) { this.show('invalid'); return; }
        this.load();
    },

    async load() {
        this.show('loading');
        const r = await Api.read(db.from('bookings').select('status, booking_date, slot_time, short_code, services(name_en, name_ar)').eq('qr_token', this.token).limit(2));
        if (r.ok && r.data?.length > 1) { this.booking = null; this.show('invalid'); return; }
        this.booking = r.ok ? r.data?.[0] || null : null;
        this.show({ canceled: 'canceled', attended: 'attended' }[this.booking?.status]
            || (this.booking?.status === 'confirmed' && this.action === 'confirm' ? 'done' : 'question'));
    },

    async submit(btn) {
        // A language switch replaces the button. Keep the lock on the action.
        if (this.submitting || this.view !== 'question') return;
        this.submitting = true;
        let r;
        try {
            r = await UI.busy(btn, () => Api.rpc(this.calls[this.action], { p_qr_token: this.token }));
        } finally {
            this.submitting = false;
        }
        if (!r) return;
        if (r.ok) {
            if (this.booking) this.booking.status = this.action === 'confirm' ? 'confirmed' : 'canceled';
            this.show(this.action === 'confirm' ? 'done' : 'canceled');
        } else {
            this.serverText = r.message;
            this.show(r.kind === 'network' ? 'unknown' : 'handled');
        }
    },

    summary() {
        const b = this.booking;
        if (!b) return `<p class="text-caption">${esc(I18n.t('cfNoDetails'))}</p>`;
        const s = b.services, name = (I18n.current === 'ar' ? s?.name_ar : s?.name_en) || I18n.t('retiredService');
        return `<p class="done-line"><strong>${esc(name)}</strong><br>${I18n.fmtDate(b.booking_date)}${I18n.t('comma')}${I18n.fmtTime(b.slot_time)}</p>`;
    },

    show(view) {
        this.view = view;
        const t = k => esc(I18n.t(k)), h = (k, text) => `<h1 class="wizard-title" tabindex="-1">${t(k)}</h1>${text ? `<p class="wizard-sub">${text}</p>` : ''}`;
        const home = `<a href="index.html" class="btn btn-outline btn-block">${t('cfVisit')}</a>`;
        const recheck = `<button type="button" class="btn btn-gold btn-block" data-act="recheck">${t('cfRecheck')}</button>`;
        const isCancel = this.action === 'cancel';
        const html = {
            loading: () => UI.loading(),
            invalid: () => h('cfInvalid', t('cfInvalidText')) + home,
            question: () => h(isCancel ? 'cfCancelQ' : 'cfConfirmQ', t('cfNothing')) + this.summary()
                + `<button type="button" class="btn ${isCancel ? 'btn-danger' : 'btn-gold'} btn-block btn-lg" data-act="submit" ${this.submitting ? 'disabled aria-busy="true"' : ''}>${t(isCancel ? 'cfCancelBtn' : 'cfConfirmBtn')}</button>`,
            done: () => h('cfDone', t('cfDoneText')) + (this.booking ? this.summary() : '')
                + `<div class="pass"><div class="pass-qr" id="cqr"></div>${this.booking?.short_code ? `<p class="text-caption">${t('quickCode')}</p><p class="pass-code" dir="ltr">${esc(this.booking.short_code)}</p>` : ''}</div><p class="text-caption center">${t('screenshotHint')}</p>`,
            canceled: () => h('cfCanceled', t('cfCanceledText')) + (this.booking ? this.summary() : '') + home,
            attended: () => h('cfAttended') + this.summary() + home,
            handled: () => h('cfHandled', this.serverText ? esc(this.serverText) : t('cfHandledText')) + recheck + home,
            unknown: () => h('cfUnknown', t('cfUnknownText')) + recheck
        }[view]();
        const card = document.getElementById('cc');
        card.innerHTML = html;
        if (view === 'done') {
            new QRCode(document.getElementById('cqr'), { text: this.token, width: 200, height: 200, colorDark: '#0A0A0A', colorLight: '#FFFFFF', correctLevel: QRCode.CorrectLevel.H });
        }
        if (view !== 'loading') card.querySelector('h1').focus({ preventScroll: true });
    }
};

UI.actions({
    lang: () => { I18n.toggle(); ConfirmPage.show(ConfirmPage.view); },
    submit: el => ConfirmPage.submit(el),
    recheck: () => ConfirmPage.load()
});
document.addEventListener('DOMContentLoaded', () => ConfirmPage.init());
