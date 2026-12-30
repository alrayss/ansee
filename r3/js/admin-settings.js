// Settings page. Only changed values are sent, in one request, then read back before we say "saved".
const Settings = {
    // setting key -> [field id, default, section, type]
    fields: {
        open_time: ['s-open', '10:00', 'hours'], close_time: ['s-close', '23:59', 'hours'],
        slot_interval_minutes: ['s-interval', '30', 'hours', 'int'], global_duration: ['s-global-dur', '60', 'hours', 'int'],
        cap_pedicure: ['s-cap-ped', '5', 'hours', 'int'], cap_general: ['s-cap-gen', '3', 'hours', 'int'],
        booking_mode: ['s-booking-mode', 'rolling', 'dates'], booking_days_ahead: ['s-days', '14', 'dates', 'int'],
        custom_range_start: ['s-custom-start', '', 'dates'], custom_range_end: ['s-custom-end', '', 'dates'],
        banner_text: ['s-banner-text', '', 'notice'], banner_type: ['s-banner-type', 'info', 'notice'], banner_active: ['s-banner-active', 'false', 'notice'],
        theme_color: ['s-theme-color', 'signature', 'look'], theme_texture: ['s-theme-texture', 'noise', 'look'],
        salon_location_url: ['s-loc-url', '', 'place'], whatsapp_trigger_hours: ['s-wa', '24', 'place', 'int']
    },
    // these three are lists, not single fields
    lists: { weekly_schedule_json: 'hours', schedule_exceptions_json: 'dates', blackout_dates: 'dates' },
    days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],

    base: null,      // values as the server last confirmed them
    exceptions: [],
    closed: [],
    section: 'hours',
    note: '',

    el(id) { return document.getElementById(id); },
    ready() { return !!this.base; },
    sectionOf(key) { return this.fields[key]?.[2] || this.lists[key]; },

    // ====== LOAD ======
    async load(force) {
        if (this.el('save-btn').hasAttribute('aria-busy')) return;
        // never throw away edits that are not saved
        if (!force && this.ready() && this.changed().length) { this.refresh(); return; }
        const run = this.run = (this.run || 0) + 1;
        if (!this.ready()) { this.lock(true); this.el('set-state').innerHTML = UI.loading(); }

        const r = await Api.read(db.from('settings').select('key, value'));
        if (run !== this.run) return;
        if (!r.ok) {
            if (this.ready()) { UI.toast(I18n.t('loadFailed'), 'error'); return; }
            this.el('set-state').innerHTML = UI.failed(I18n.t('settingsFailed'), 'reload-settings');
            return;
        }

        const m = {};
        (r.data || []).forEach(s => { m[s.key] = s.value; });
        let week, exceptions;
        try {
            week = JSON.parse(m.weekly_schedule_json || '{}');
            exceptions = JSON.parse(m.schedule_exceptions_json || '[]');
            if (!week || typeof week !== 'object' || !Array.isArray(exceptions)) throw new Error('shape');
        } catch (e) {
            this.base = null;
            this.lock(true);
            this.el('set-state').innerHTML = UI.failed(I18n.t('settingsBroken'), 'reload-settings');
            return;
        }

        Object.entries(this.fields).forEach(([key, [id, def]]) => { this.el(id).value = m[key] || def; });
        this.exceptions = exceptions;
        this.closed = (m.blackout_dates || '').split(',').map(d => d.trim()).filter(Boolean);
        this.renderWeek(week);
        this.el('set-state').innerHTML = '';
        this.lock(false);
        this.base = this.values();
        this.clearErrors();
        this.refresh();
    },

    lock(on) {
        this.el('settings-form').classList.toggle('hidden', on || this.section === 'care');
        this.el('save-bar').classList.toggle('hidden', on || this.section === 'care');
    },

    // ====== VALUES ======
    values() {
        const v = {};
        Object.entries(this.fields).forEach(([key, [id]]) => { v[key] = this.el(id).value.trim(); });
        const week = {};
        this.days.forEach(d => {
            const on = this.el(`sched-${d}-on`).checked;
            week[d] = { open: on ? this.el(`sched-${d}-open`).value : '', close: on ? this.el(`sched-${d}-close`).value : '' };
        });
        v.weekly_schedule_json = JSON.stringify(week);
        v.schedule_exceptions_json = JSON.stringify(this.exceptions);
        v.blackout_dates = this.closed.join(', ');
        return v;
    },
    changed() {
        if (!this.ready()) return [];
        const now = this.values();
        return Object.keys(now).filter(k => now[k] !== this.base[k]);
    },

    // ====== RENDER ======
    renderWeek(week) {
        this.el('weekly-schedule-container').innerHTML = this.days.map(d => {
            const o = week[d]?.open || '', c = week[d]?.close || '', on = !!(o || c), name = `<span data-i18n="${d}">${esc(I18n.t(d))}</span>`;
            return `<div class="week-row form-group"><label class="check"><input type="checkbox" id="sched-${d}-on" ${on ? 'checked' : ''}>${name}</label>
                <div class="week-times ${on ? '' : 'hidden'}"><input type="time" id="sched-${d}-open" class="form-input" value="${esc(o)}" aria-label="${esc(`${I18n.t(d)} ${I18n.t('openTime')}`)}"><span data-i18n="to">${esc(I18n.t('to'))}</span><input type="time" id="sched-${d}-close" class="form-input" value="${esc(c)}" aria-label="${esc(`${I18n.t(d)} ${I18n.t('closeTime')}`)}"></div>
                <span class="week-off text-caption ${on ? 'hidden' : ''}" data-i18n="dayClosed">${esc(I18n.t('dayClosed'))}</span></div>`;
        }).join('');
    },

    show(name) {
        this.section = name;
        document.querySelectorAll('#set-nav button').forEach(b => b.setAttribute('aria-pressed', b.dataset.set === name));
        document.querySelectorAll('#tab-settings [data-panel]').forEach(p => p.classList.toggle('hidden', p.dataset.panel !== name));
        this.lock(!this.ready());
    },

    // redraw everything that depends on the current values
    refresh() {
        if (!this.ready()) return;
        const v = this.values(), list = this.changed(), t = (k, o) => Object.entries(o).reduce((s, [a, b]) => s.replace(`{${a}}`, b), I18n.t(k));

        document.querySelectorAll('[data-mode]').forEach(e => e.classList.toggle('hidden', e.dataset.mode !== v.booking_mode));
        this.days.forEach(d => {
            const on = this.el(`sched-${d}-on`).checked, row = this.el(`sched-${d}-on`).closest('.week-row');
            row.querySelector('.week-times').classList.toggle('hidden', !on);
            row.querySelector('.week-off').classList.toggle('hidden', on);
        });

        this.el('blackout-list').innerHTML = this.closed.length ? this.closed.map((d, i) => `<li>${esc(Venue.isDate(d) ? I18n.fmtDate(d) : d)}
            <button type="button" class="nav-btn" data-act="remove-closed" data-i="${i}" aria-label="${esc(`${I18n.t('remove')} ${d}`)}">${Icons.svg('close')}</button></li>`).join('') : `<li class="none">${esc(I18n.t('noClosed'))}</li>`;
        this.el('exceptions-list').innerHTML = this.exceptions.length ? this.exceptions.map((x, i) => `<li><span><strong>${I18n.fmtDate(x.start)} – ${I18n.fmtDate(x.end)}</strong><br>${I18n.fmtTime(x.open)} ${esc(I18n.t('to'))} ${I18n.fmtTime(x.close)}</span>
            <button type="button" class="btn btn-ghost btn-sm" data-act="remove-exception" data-i="${i}">${esc(I18n.t('remove'))}</button></li>`).join('') : `<li class="none">${esc(I18n.t('noExceptions'))}</li>`;

        const days = bookableDates(v);
        this.el('dates-preview').textContent = days.length ? t('datesPreview', { n: days.length, a: I18n.fmtDate(days[0]), b: I18n.fmtDate(days[days.length - 1]) }) : I18n.t('datesNone');

        const live = v.banner_active === 'true' && v.banner_text;
        this.el('banner-preview').className = `global-banner banner-${v.banner_type} active`;
        this.el('banner-preview').textContent = live ? v.banner_text : I18n.t('bannerHidden');
        document.documentElement.dataset.themeColor = v.theme_color;
        document.documentElement.dataset.texture = v.theme_texture;

        document.querySelectorAll('#set-nav button').forEach(b => b.querySelector('.dot')?.classList.toggle('hidden', !list.some(k => this.sectionOf(k) === b.dataset.set)));
        this.el('settings-dot').classList.toggle('hidden', !list.length);
        this.el('save-state').textContent = list.length ? (this.note || t('changesCount', { n: list.length })) : (this.note || I18n.t('noChanges'));
        this.el('save-state').classList.toggle('bad', !!list.length && !!this.note);
        this.el('save-btn').disabled = this.el('discard-btn').disabled = !list.length || this.el('save-btn').hasAttribute('aria-busy');
    },
    edited() { this.note = ''; this.refresh(); },

    // ====== LISTS ======
    addClosed() {
        const el = this.el('s-blackout-add');
        if (!Venue.isDate(el.value)) { UI.fieldError(el, I18n.t('needDates')); return; }
        UI.fieldError(el, '');
        if (!this.closed.includes(el.value)) this.closed = [...this.closed, el.value].sort();
        el.value = '';
        this.edited();
    },
    removeClosed(i) { this.closed.splice(i, 1); this.edited(); },

    addException() {
        const f = ['start', 'end', 'open', 'close'], v = {};
        f.forEach(k => { v[k] = this.el(`exc-${k}`).value; });
        const missing = f.find(k => !v[k]);
        f.forEach(k => UI.fieldError(this.el(`exc-${k}`), ''));
        if (missing) { UI.fieldError(this.el(`exc-${missing}`), I18n.t('needAll')); this.el(`exc-${missing}`).focus(); return; }
        if (v.start > v.end) { UI.fieldError(this.el('exc-end'), I18n.t('needRange')); return; }
        this.exceptions = [...this.exceptions, v];
        f.forEach(k => { this.el(`exc-${k}`).value = ''; });
        this.edited();
    },
    removeException(i) { this.exceptions = this.exceptions.filter((_, x) => x !== i); this.edited(); },

    // ====== SAVE ======
    clearErrors() { document.querySelectorAll('#settings-form [aria-invalid]').forEach(i => UI.fieldError(i, '')); },

    // only changed fields are checked, old saved values are left alone
    invalid(keys, v) {
        this.clearErrors();
        const bad = [], mark = (id, msg, section) => { UI.fieldError(this.el(id), I18n.t(msg)); bad.push([id, section]); };
        keys.forEach(k => {
            const [id, , section, type] = this.fields[k] || [];
            if (type === 'int' && !/^[1-9]\d*$/.test(v[k])) mark(id, 'needNumber', section);
        });
        if ((keys.includes('open_time') && !v.open_time) || (keys.includes('close_time') && !v.close_time)) mark(v.open_time ? 's-close' : 's-open', 'needTime', 'hours');
        if (keys.includes('weekly_schedule_json')) {
            const week = JSON.parse(v.weekly_schedule_json);
            this.days.forEach(d => { if (this.el(`sched-${d}-on`).checked && !(week[d].open && week[d].close)) mark(`sched-${d}-${week[d].open ? 'close' : 'open'}`, 'needTime', 'hours'); });
        }
        if (v.booking_mode === 'custom' && keys.some(k => ['booking_mode', 'custom_range_start', 'custom_range_end'].includes(k))) {
            if (!v.custom_range_start || !v.custom_range_end) mark(v.custom_range_start ? 's-custom-end' : 's-custom-start', 'needDates', 'dates');
            else if (v.custom_range_start > v.custom_range_end) mark('s-custom-end', 'needRange', 'dates');
        }
        if (keys.includes('salon_location_url') && v.salon_location_url && !safeUrl(v.salon_location_url)) mark('s-loc-url', 'needUrl', 'place');
        return bad;
    },

    async save() {
        const keys = this.changed(), v = this.values();
        if (!keys.length) return;
        const bad = this.invalid(keys, v);
        if (bad.length) {
            this.show(bad[0][1]);
            this.el(bad[0][0]).focus();
            this.note = I18n.t('fixFields');
            this.refresh();
            return;
        }

        const btn = this.el('save-btn');
        await UI.busy(btn, async () => {
            this.el('discard-btn').disabled = true;
            const now = new Date().toISOString();
            // one request for all rows, so the database takes all of them or none
            const write = await Api.change(db.from('settings').upsert(keys.map(k => ({ key: k, value: v[k], updated_at: now })), { onConflict: 'key' }).select('key'), keys.length);
            // A hidden or missing row cannot confirm a cleared field.
            // Require an explicit readback of every changed key.
            const fail = key => { this.note = I18n.t(key); UI.toast(this.note, 'error'); };
            const complete = rows => Array.isArray(rows) && rows.length === keys.length
                && keys.every(k => rows.some(row => row.key === k));
            if (!write.ok && write.kind === 'refused') return fail('notSaved');
            const back = await Api.read(db.from('settings').select('key, value').in('key', keys));
            if (!back.ok || !complete(back.data) || back.data.some(row => row.value == null)) return fail('saveUnknown');

            const stored = Object.fromEntries(back.data.map(s => [s.key, s.value]));
            const good = keys.filter(k => String(stored[k]) === v[k]);
            // A lost reply does not require a second write when every value is visible and exact.
            const recovered = write.kind === 'network' && good.length === keys.length;
            if (!recovered && (!write.ok || !complete(write.data))) return fail(good.length ? 'saveUnknown' : 'notSaved');
            good.forEach(k => { this.base[k] = v[k]; });
            // Edits made after this request began still need their own save.
            if (good.length === keys.length && this.changed().length) { this.note = ''; return; }
            this.note = good.length === keys.length ? I18n.t('savedAt').replace('{t}', Venue.clock())
                : good.length ? I18n.t('partSaved').replace('{a}', good.length).replace('{n}', keys.length) : I18n.t('notSaved');
            UI.toast(good.length === keys.length ? I18n.t('settingsSaved') : this.note, good.length === keys.length ? 'success' : 'error');
        });
        this.refresh();
    },

    discard() {
        if (this.el('save-btn').hasAttribute('aria-busy')) return;
        this.note = '';
        this.load(true);
    },

    relabel() {
        if (!this.ready()) return;
        const week = JSON.parse(this.values().weekly_schedule_json);
        const open = this.days.filter(d => this.el(`sched-${d}-on`).checked);
        this.renderWeek(week);
        open.forEach(d => { this.el(`sched-${d}-on`).checked = true; });
        this.note = '';
        this.refresh();
    },

    // ====== MAINTENANCE ======
    async counts() {
        const n = (t, f = q => q) => Api.read(f(db.from(t).select('id', { count: 'exact', head: true })));
        const [b, c, l] = await Promise.all([n('bookings'), n('profiles', q => q.eq('role', 'customer')), n('audit_logs')]);
        return [b, c, l].every(x => x.ok && x.count !== null) ? { b: b.count, c: c.count, l: l.count } : null;
    },

    async reset(btn) {
        const fill = (k, o) => Object.entries(o).reduce((s, [a, x]) => s.replace(`{${a}}`, x), I18n.t(k));
        const before = await UI.busy(btn, () => this.counts());
        if (!before) { UI.toast(I18n.t('countFailed'), 'error'); return; }
        const yes = await UI.ask({
            title: I18n.t('resetQ'), danger: true, ok: I18n.t('resetOk'), word: I18n.t('resetWord'),
            body: `<p>${esc(fill('resetText', before))}</p><p>${esc(I18n.t('resetBackup'))}</p>`
        });
        if (!yes) return;
        await UI.busy(btn, async () => {
            const r = await Api.read(db.rpc('reset_launch_data'));
            if (!r.ok || r.data?.success === false) { UI.toast(r.data?.error || Api.text(r), 'error'); return; }
            const after = await this.counts();
            if (!after) UI.toast(I18n.t('saveUnknown'), 'error');
            else if (after.b || after.c) UI.toast(fill('resetCheck', after), 'error');
            else UI.toast(I18n.t('resetDone'));
        });
    }
};
