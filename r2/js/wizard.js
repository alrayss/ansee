// Booking steps: 1 service, 2 day, 3 time, 4 details, 5 done
const Wizard = {
    w: {},
    slots: [],
    slotsState: 'idle', // loading | ready | failed
    request: 0,         // number of the last lookup, older answers are ignored

    isOpen() { return document.getElementById('wizard-overlay').classList.contains('active'); },

    start(serviceId) {
        const s = App.services.find(x => String(x.id) === String(serviceId) && x.is_active);
        this.request++;
        this.slots = [];
        this.slotsState = 'idle';
        this.w = { step: s ? 2 : 1, service: s || null, date: null, time: null, name: Auth.getName(), phone: Auth.getPhone().replace('+971', ''), phone2: '' };
        UI.open('wizard-overlay');
        this.render();
    },

    close() { this.request++; UI.close('wizard-overlay'); },

    back() { if (this.w.step > 1 && this.w.step < 5) this.go(this.w.step - 1); },

    go(step) {
        this.keepDetails();
        this.request++; // an answer for the old step must not touch the new one
        // times can change while she types, so look them up again
        if (step === 3) { this.pickDate(this.w.date); return; }
        this.w.step = step;
        this.render();
    },

    keepDetails() {
        const v = id => document.getElementById(id)?.value;
        if (v('wz-name') === undefined) return;
        Object.assign(this.w, { name: v('wz-name'), phone: v('wz-phone'), phone2: v('wz-phone2') });
    },

    // ====== CHOICES ======
    pickService(id) {
        this.w.service = App.services.find(x => String(x.id) === id);
        this.go(2);
    },

    async retryDates() {
        document.getElementById('wizard-body').innerHTML = UI.loading();
        await App.loadSettings();
        this.render();
    },

    async pickDate(date) {
        const mine = ++this.request;
        Object.assign(this.w, { date, step: 3 });
        this.slotsState = 'loading';
        this.render();

        const r = await Api.read(db.rpc('get_available_slots', { p_service_id: this.w.service.id, p_date: date }));
        if (mine !== this.request || !this.isOpen()) return;

        this.slotsState = r.ok ? 'ready' : 'failed';
        this.slots = r.ok ? (r.data || []) : [];
        this.render(false);
    },

    pickTime(time) { this.w.time = time; this.w.step = 4; this.render(); },

    // ====== SAVE ======
    async submit() {
        this.keepDetails();
        const w = this.w, $ = id => document.getElementById(id);
        const name = w.name.trim(), phone = Auth.fmt(w.phone), phone2 = w.phone2.trim() ? Auth.fmt(w.phone2) : null;
        const bad = [
            [name.length < 2, 'wz-name', 'nameShort'],
            [!phone, 'wz-phone', 'phoneBad'],
            [w.phone2.trim() && !phone2, 'wz-phone2', 'phoneBad']
        ].filter(([no, id, msg]) => { UI.fieldError($(id), no ? I18n.t(msg) : ''); return no; });
        if (bad.length) { $(bad[0][1]).focus(); return; }

        $('wz-error').innerHTML = '';
        const mine = this.request;
        const r = await UI.busy($('wz-confirm'), () => Api.rpc('create_booking', {
            p_user_id: Auth.getId(), p_service_id: w.service.id, p_date: w.date, p_slot_time: w.time,
            p_name: name, p_phone: phone, p_phone2: phone2
        }));
        if (!r) return;

        // she closed the window or changed step while it was saving, so tell her in a message
        if (mine !== this.request) {
            if (r.ok) { UI.toast(I18n.t('toastSuccess')); if (App.onDashboard()) App.renderDashboard(); }
            else UI.toast(r.kind === 'network' ? I18n.t('bookingUnknown') : `${I18n.t('bookingRefused')} ${r.message}`, 'error');
            return;
        }

        if (!r.ok) {
            const unknown = r.kind === 'network';
            $('wz-error').innerHTML = `<div class="notice notice-error"><p>${esc(unknown ? I18n.t('bookingUnknown') : `${I18n.t('bookingRefused')} ${r.message || I18n.t('errRefused')}`)}</p>
                <button type="button" class="btn btn-outline btn-sm" ${unknown ? 'data-act="check-bookings"' : 'data-act="go-step" data-step="3"'}>${esc(I18n.t(unknown ? 'checkBookings' : 'step3Title'))}</button></div>`;
            return;
        }
        Object.assign(w, { step: 5, qr: r.data.qr_token, code: r.data.short_code });
        this.render();
    },

    // ====== RENDER ======
    render(moveFocus = true) {
        const { step } = this.w, done = step === 5;
        document.getElementById('wizard-back-btn').classList.toggle('invisible', step === 1 || done);
        document.getElementById('wizard-step').textContent = done ? '' : I18n.t('stepOf').replace('{n}', step);
        document.getElementById('wizard-steps-bar').innerHTML = [1, 2, 3, 4].map(i => `<i class="${i <= step ? 'on' : ''}"></i>`).join('');

        const title = done ? 'confirmTitle' : `step${step}Title`, sub = done ? 'confirmSub' : `step${step}Sub`;
        document.getElementById('wizard-content').innerHTML = `
            <h2 class="wizard-title" id="wizard-title" tabindex="-1">${esc(I18n.t(title))}</h2>
            <p class="wizard-sub">${esc(I18n.t(sub))}</p>
            ${step > 1 && !done ? this.choices() : ''}
            <div id="wizard-body">${this[['', 'services', 'dates', 'times', 'details', 'done'][step]]()}</div>`;

        if (step === 4) document.getElementById('wz-form').addEventListener('submit', e => { e.preventDefault(); this.submit(); });
        if (done) App.drawQr('wiz-qr', this.w.qr);
        if (moveFocus) {
            document.getElementById('wizard-overlay').scrollTop = 0;
            document.getElementById('wizard-title').focus({ preventScroll: true });
        }
    },

    // what she picked so far, each one can be changed
    choices() {
        const w = this.w, row = (label, value, step) => `<div><dt>${esc(I18n.t(label))}</dt><dd><span>${value}</span><button type="button" class="link" data-act="go-step" data-step="${step}">${esc(I18n.t('change'))}<span class="sr-only"> ${esc(I18n.t(label))}</span></button></dd></div>`;
        return `<dl class="choices">
            ${row('service', `${esc(App.svcName(w.service))}${I18n.t('comma')}${esc(w.service.price)} ${esc(I18n.t('aed'))}`, 1)}
            ${w.step > 2 ? row('date', `${esc(I18n.day(Venue.weekday(w.date)))} ${I18n.fmtDate(w.date)}`, 2) : ''}
            ${w.step > 3 ? row('time', I18n.fmtTime(w.time), 3) : ''}
        </dl>`;
    },

    services() {
        const note = App.announcement();
        return `${note ? `<div class="notice"><strong>${esc(I18n.t('announcement'))}</strong><p>${esc(note)}</p></div>` : ''}
            <div class="service-list">${App.servicesHtml('pick-service', this.w.service?.id)}</div>`;
    },

    dates() {
        // without the saved settings we would offer days the salon closed
        if (!App.settingsReady) return UI.failed(I18n.t('datesFailed'), 'retry-dates');
        const today = Venue.today(), days = bookableDates(App.settings, today);
        if (!days.length) return UI.empty(I18n.t('noDates'));
        return `<div class="date-grid">${days.map(d => {
            const [, m, n] = d.split('-').map(Number), day = I18n.day(Venue.weekday(d)), mon = I18n.month(m - 1);
            return `<button type="button" class="date-chip" data-act="pick-date" data-date="${d}" aria-pressed="${this.w.date === d}" aria-label="${esc(`${day} ${n} ${mon}${d === today ? `, ${I18n.t('today')}` : ''}`)}">
                <span>${esc(d === today ? I18n.t('today') : day)}</span><strong>${n}</strong><span>${esc(mon)}</span></button>`;
        }).join('')}</div>`;
    },

    times() {
        if (this.slotsState === 'loading') return UI.loading();
        const other = `<button type="button" class="btn btn-ghost" data-act="go-step" data-step="2">${esc(I18n.t('otherDate'))}</button>`;
        if (this.slotsState === 'failed') return UI.failed(I18n.t('slotsFailed'), 'retry-slots') + `<div class="center">${other}</div>`;
        if (!this.slots.length) return UI.empty(I18n.t('noSlots'), other);
        return `<div class="time-grid">${this.slots.map(s => `
            <button type="button" class="time-slot" data-act="pick-time" data-time="${esc(s.slot_time)}" aria-pressed="${this.w.time === s.slot_time}" ${s.available ? '' : 'disabled'}>
                <strong>${I18n.fmtTime(s.slot_time)}</strong><span>${s.available ? `${esc(s.capacity - s.booked)} ${esc(I18n.t('spotsLeft'))}` : esc(I18n.t('fullBooked'))}</span></button>`).join('')}</div>`;
    },

    details() {
        const w = this.w;
        const phone = (id, label, value, hint, ac) => `<div class="form-group"><label class="form-label" for="${id}">${esc(I18n.t(label))}</label>
            <div class="phone-input-wrap"><span class="phone-prefix" dir="ltr">+971</span><input type="tel" id="${id}" class="phone-input-field" value="${esc(value)}" placeholder="${hint}" autocomplete="${ac}" dir="ltr"></div></div>`;
        return `<form id="wz-form" novalidate>
            <div class="form-group"><label class="form-label" for="wz-name">${esc(I18n.t('fullName'))}</label>
                <input type="text" id="wz-name" class="form-input" value="${esc(w.name)}" autocomplete="name"></div>
            ${phone('wz-phone', 'phoneNumber', w.phone, '50 123 4567', 'tel-national')}
            ${phone('wz-phone2', 'secondaryPhone', w.phone2, '55 987 6543', 'off')}
            <div id="wz-error" role="alert"></div>
            <button type="submit" class="btn btn-gold btn-block btn-lg" id="wz-confirm">${esc(I18n.t('confirm'))}</button>
        </form>`;
    },

    done() {
        const w = this.w;
        return `<div class="done"><p class="done-line"><strong>${esc(App.svcName(w.service))}</strong><br>${I18n.fmtDate(w.date)}${I18n.t('comma')}${I18n.fmtTime(w.time)}</p>
            ${App.passHtml('wiz-qr', w.code)}
            <div class="stack">
                <a href="${esc(safeUrl(App.settings.salon_location_url, SALON_MAP_URL))}" target="_blank" rel="noopener" class="btn btn-outline btn-block">${esc(I18n.t('getDirections'))}</a>
                <button type="button" class="btn btn-gold btn-block" data-act="wizard-home">${esc(I18n.t('goHome'))}</button>
                <button type="button" class="btn btn-ghost btn-block" data-act="wizard-again">${esc(I18n.t('bookAnother'))}</button>
            </div></div>`;
    }
};
