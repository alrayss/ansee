// Admin panel: today, arrival, bookings, customers, services, audit log and login.
// Settings live in admin-settings.js
const fill = (key, values) => Object.entries(values).reduce((s, [k, v]) => s.replace(`{${k}}`, v), I18n.t(key));

// A returned row count can be a PostgREST page size. Never use it as the
// full total until the distinct rows match the server's exact visible count.
const Directory = {
    async read(makeQuery, current) {
        const ids = new Set(), rows = [];
        let total;
        for (let page = 0; page < 20 && current(); page++) {
            const result = await Api.read(makeQuery().order('id').range(rows.length, rows.length + 499));
            const { data, count } = result;
            if (!current() || !result.ok || !Array.isArray(data) || !Number.isSafeInteger(count) ||
                count < 0 || count > 10000 || (page && total !== count)) return null;
            total = count;
            for (const item of data) {
                const id = String(item?.id ?? '');
                if (!id.trim() || ids.has(id)) return null;
                ids.add(id);
                rows.push(item);
            }
            if (rows.length === total) return rows;
            if (!data.length || rows.length > total) return null;
        }
        return null;
    },

    digits(value) {
        return String(value || '').replace(/[٠-٩۰-۹]/g, c => c.charCodeAt(0) % 16).replace(/\D/g, '');
    },
    // A booking contact can differ from the account holder. Only IDs join.
    group(customers, bookings, day, now) {
        const groups = new Map(customers.map(person => [String(person.id),
            { person, records: 0, volume: 0, attended: 0, canceled: 0, next: '', last: '' }]));
        let missing = 0, invalid = 0;
        for (const b of bookings) {
            const date = Venue.isDate(b.booking_date);
            const clock = /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?$/.test(b.slot_time);
            const recognized = ['confirmed','pending','attended','canceled'].includes(b.status);
            if (!date || !clock || !recognized) invalid++;
            if (day && b.booking_date !== day) continue;
            const group = groups.get(String(b.user_id ?? ''));
            if (!group) { missing++; continue; }
            group.records++;
            if (!recognized) continue;
            if (b.status === 'canceled') { group.canceled++; continue; }
            group.volume++;
            if (b.status === 'attended') group.attended++;
            if (!date || !clock) continue;
            const when = b.booking_date + 'T' + b.slot_time.slice(0, 5);
            if (b.status === 'attended') {
                if (when > group.last) group.last = when;
            } else if (when >= now && (!group.next || when < group.next)) {
                group.next = when;
            }
        }
        return { groups: [...groups.values()], missing, invalid };
    },
    dateText(when) {
        if (!when) return '—';
        const [date, time] = when.split('T');
        return esc(I18n.fmtDate(date)) + '<span class="owner-dot">' + I18n.t('comma') + '</span> <bdi>' + esc(I18n.fmtTime(time)) + '</bdi>';
    },
    blockLabel(c) {
        const attr = `data-block-state="${esc(c.id)}"`;
        const write = Admin.blocking.get(String(c.id));
        if (write?.kind === 'block' || write?.blockUnresolved || typeof c.is_blocked !== 'boolean')
            return `<span ${attr} class="text-caption">${esc(I18n.t('blockStatusUnknown'))}</span>`;
        return c.is_blocked === true
            ? `<span ${attr} class="status status-canceled">${esc(I18n.t('blocked'))}</span>`
            : `<span ${attr} hidden></span>`;
    },
    row({ person: c, volume, last, next }, verified) {
        const fact = (key, value, cls = '') =>
            `<span class="owner-fact ${cls}"><small>${esc(I18n.t(key))}</small><strong>${value}</strong></span>`;
        return `<li><button type="button" class="owner-row" data-act="open-customer" data-id="${esc(c.id)}">
            <span class="owner-person"><strong dir="auto">${esc(c.full_name || I18n.t('noName'))}</strong>
            <bdi dir="ltr" class="text-caption num">${esc(c.phone || '—')}</bdi>
            ${Directory.blockLabel(c)}</span>
            ${verified ? fact('ownerBookings', volume, 'owner-volume') + fact('lastVisit', this.dateText(last)) +
                fact('nextBooking', this.dateText(next)) : ''}
            <span class="flip chevron">${Icons.svg('next')}</span></button></li>`;
    }
};

const Admin = {
    currentTab: 'dashboard',
    scanner: null,
    rows: {},        // bookings on screen, by id
    customers: [],
    services: [],
    customer: null,  // open in the customer window
    editingCustomer: null,
    service: null,   // open in the service form, null = new
    runs: {},

    start() {
        document.getElementById('admin-login').classList.add('hidden');
        document.getElementById('admin-panel').classList.remove('hidden');
        if ('Notification' in window && Notification.permission === 'granted') document.getElementById('enable-alerts-btn').classList.add('hidden');
        this.applyTheme();
        this.refresh();

        db.channel('custom-all-channel').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'bookings' }, () => {
            this.sound(1);
            if (navigator.vibrate) navigator.vibrate([200, 100, 200, 100, 200]);
            if ('Notification' in window && Notification.permission === 'granted') {
                try { new Notification(I18n.t('newBookingAlert')); } catch (e) {} // some phones only allow this from a service worker
            }
            UI.toast(I18n.t('newBookingAlert'), 'info');
            if (['dashboard', 'bookings'].includes(this.currentTab)) this.refresh();
        }).subscribe();

        // the panel stays open for hours, so catch up when staff come back to it
        document.addEventListener('visibilitychange', () => { if (!document.hidden && this.currentTab === 'dashboard') this.refresh(); });
    },

    async applyTheme() {
        const r = await Api.read(db.from('settings').select('key, value').in('key', ['theme_color', 'theme_texture']));
        if (!r.ok || Settings.ready()) return;
        const m = Object.fromEntries(r.data.map(s => [s.key, s.value]));
        document.documentElement.dataset.themeColor = m.theme_color || 'signature';
        document.documentElement.dataset.texture = m.theme_texture || 'noise';
    },

    // ====== NAVIGATION ======
    tab(name) {
        if (name !== 'scanner' && this.scanner) this.toggleScanner();
        this.currentTab = name;
        document.querySelectorAll('.admin-nav button').forEach(b => {
            if (b.dataset.tab === name) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
        });
        document.querySelectorAll('.admin-tab').forEach(t => t.classList.toggle('active', t.id === `tab-${name}`));
        this.menu(false);
        window.scrollTo(0, 0);
        document.querySelector(`#tab-${name} .page-title`).focus({ preventScroll: true });
        this.refresh();
    },
    menu(open) {
        document.getElementById('admin-sidebar').classList.toggle('open', open);
        document.getElementById('menu-btn').setAttribute('aria-expanded', open);
        if (open) document.querySelector('.admin-nav button').focus();
    },
    refresh() {
        const load = { dashboard: 'loadToday', bookings: 'loadBookings', customers: 'loadCustomers', services: 'loadServices', audit: 'loadAudit' }[this.currentTab];
        if (load) return this[load]();
        if (this.currentTab === 'settings') return Settings.load();
    },

    // load into a box: spinner, error with retry, or the list. old answers are dropped
    async into(id, query, render) {
        const el = document.getElementById(id), run = this.runs[id] = (this.runs[id] || 0) + 1;
        if (!el.children.length) el.innerHTML = UI.loading();
        el.setAttribute('aria-busy', 'true');
        const r = await Api.read(query);
        if (run !== this.runs[id]) return null;
        el.removeAttribute('aria-busy');
        el.innerHTML = r.ok ? render(r.data || [], r) : UI.failed(I18n.t('loadFailed'), 'refresh');
        return r;
    },

    // ====== TODAY ======
    async loadToday() {
        const today = Venue.today(); // the salon's day, whatever device the staff use
        const day = `${I18n.t(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][Venue.weekday(today)])} ${I18n.fmtDate(today)}`;
        const [list, all] = await Promise.all([
            this.into('today-list', db.from('bookings').select('*, services(name_en, name_ar), profiles(full_name, phone)').eq('booking_date', today).order('slot_time'),
                rows => this.bookingTable(rows, false)),
            Api.read(db.from('bookings').select('id', { count: 'exact', head: true }).neq('status', 'canceled'))
        ]);
        if (!list) return;
        document.getElementById('admin-today').textContent = `${day}${list.ok ? `${I18n.t('comma')}${fill('updatedAt', { t: Venue.clock() })}` : ''}`;

        const n = f => list.ok ? list.data.filter(f).length : '–';
        document.getElementById('stats-grid').innerHTML = [
            ['statToday', n(b => b.status !== 'canceled')],
            ['statWaiting', n(b => ['pending', 'confirmed'].includes(b.status))],
            ['statArrived', n(b => b.status === 'attended')],
            ['statAll', all.ok ? all.count ?? '–' : '–']
        ].map(([k, v]) => `<div><dt>${esc(I18n.t(k))}</dt><dd>${esc(v)}</dd></div>`).join('');
    },

    // ====== BOOKINGS ======
    loadBookings() {
        const date = document.getElementById('f-date').value, status = document.getElementById('f-status').value;
        let q = db.from('bookings').select('*, services(name_en, name_ar), profiles(full_name, phone)').order('booking_date', { ascending: false }).order('slot_time').limit(200);
        if (date) q = q.eq('booking_date', date);
        if (status) q = q.eq('status', status);
        return this.into('all-list', q, rows => this.bookingTable(rows, true) + (rows.length === 200 ? `<p class="text-caption">${esc(I18n.t('moreRows'))}</p>` : ''));
    },
    clearFilters() {
        document.getElementById('f-date').value = '';
        document.getElementById('f-status').value = '';
        this.loadBookings();
    },

    svcName(s) { return (I18n.current === 'ar' ? s?.name_ar : s?.name_en) || s?.name_en || s?.name_ar || I18n.t('retiredService'); },
    statusTag(s) { return `<span class="status status-${esc(s)}">${esc(I18n.t(s))}</span>`; },

    table(heads, rows) {
        return `<div class="table-wrap"><table><thead><tr>${heads.map(h => `<th scope="col">${esc(I18n.t(h))}</th>`).join('')}</tr></thead><tbody>${
            rows.map(cells => `<tr>${cells.map((c, i) => `<td data-label="${esc(I18n.t(heads[i]))}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    },

    bookingTable(rows, full) {
        this.rows = Object.fromEntries(rows.map(b => [b.id, b]));
        if (!rows.length) return UI.empty(I18n.t(full ? 'noResults' : 'noToday'));
        const heads = full ? ['date', 'time', 'customer', 'phone', 'service', 'status', 'actions'] : ['time', 'customer', 'phone', 'service', 'status', 'actions'];
        return this.table(heads, rows.map(b => {
            const name = b.customer_name || b.profiles?.full_name || '—', phone = b.customer_phone || b.profiles?.phone || '—';
            const act = (s, label, cls) => `<button type="button" class="btn btn-sm ${cls}" data-act="status" data-id="${esc(b.id)}" data-status="${s}">${esc(I18n.t(label))}<span class="sr-only"> ${esc(name)}</span></button>`;
            const acts = [];
            if (b.status === 'pending') acts.push(act('confirmed', 'confirmBookingBtn', 'btn-outline'));
            if (['pending', 'confirmed'].includes(b.status)) acts.push(act('attended', 'attendBtn', 'btn-outline'), act('canceled', 'cancelBtnShort', 'btn-ghost quiet-danger'));
            const cells = [
                `<strong class="num">${I18n.fmtTime(b.slot_time)}</strong>`, `<strong>${esc(name)}</strong>`, `<bdi dir="ltr" class="num">${esc(phone)}</bdi>`,
                esc(this.svcName(b.services)), this.statusTag(b.status), `<div class="row-acts">${acts.join('')}</div>`
            ];
            return full ? [`<span class="num">${I18n.fmtDate(b.booking_date)}</span>`, ...cells] : cells;
        }));
    },

    // change a status only if the booking is still in a state that allows it.
    // the log entry is written after the change is confirmed
    async applyStatus(id, status) {
        const from = status === 'confirmed' ? ['pending'] : ['pending', 'confirmed'];
        const r = await Api.change(db.from('bookings').update({ status, updated_at: new Date().toISOString() }).eq('id', id).in('status', from).select('id, status'));
        if (!r.ok) return r;
        const log = await Api.read(db.from('audit_logs').insert({ actor_id: Auth.getId(), action: `booking_${status}`, entity_type: 'booking', entity_id: id }));
        return { ok: true, logged: log.ok };
    },

    async setStatus(btn) {
        const { id, status } = btn.dataset, b = this.rows[id];
        if (!b) return;
        if (status === 'canceled' && !await UI.ask({
            title: I18n.t('cancelAsk'), danger: true, ok: I18n.t('cancelBooking'), cancel: I18n.t('keepBooking'),
            body: `<p>${esc(b.customer_name || b.profiles?.full_name || '')}<br>${esc(this.svcName(b.services))}<br>${I18n.fmtDate(b.booking_date)}${I18n.t('comma')}${I18n.fmtTime(b.slot_time)}</p>`
        })) return;
        const r = await UI.busy(btn, () => this.applyStatus(id, status));
        if (!r) return;
        if (!r.ok) UI.toast(r.kind === 'network' ? I18n.t('statusUnknown') : Api.text(r), 'error');
        else if (!r.logged) UI.toast(I18n.t('auditMissed'), 'error');
        else UI.toast(fill('statusSaved', { s: I18n.t(status) }));
        this.refresh();
    },

    // ====== ARRIVAL ======
    arrivalBox(box, ok, title, text = '') {
        box.innerHTML = `<div class="scan-result ${ok ? 'ok' : 'fail'}">${Icons.svg(ok ? 'check' : 'alert')}<p><strong>${esc(title)}</strong>${text ? `<br>${esc(text)}` : ''}</p></div>`;
    },

    // the camera and the typed code both end here, so both give the same result
    async checkInToken(token, box) {
        const r = await Api.rpc('scan_qr', { p_qr_token: token, p_admin_id: Auth.getId() });
        if (r.ok) this.arrivalBox(box, true, I18n.t('arrivalDone'), [r.data.customer_name, r.data.service].filter(Boolean).join(I18n.t('comma')));
        else this.arrivalBox(box, false, r.kind === 'network' ? I18n.t('arrivalUnknown') : (r.message || I18n.t('scanInvalid')));
        if (this.currentTab === 'dashboard') this.loadToday();
        return r.ok;
    },

    async codeCheckin(form) {
        const input = form.querySelector('input'), box = form.querySelector('.arrival-result'), code = input.value.toUpperCase().trim();
        if (!code) { this.arrivalBox(box, false, I18n.t('codeEmpty')); input.focus(); return; }
        box.innerHTML = '';
        await UI.busy(form.querySelector('button'), async () => {
            const r = await Api.read(db.from('bookings').select('*, services(name_en, name_ar)').eq('short_code', code).limit(2));
            if (!r.ok) { this.arrivalBox(box, false, Api.text(r)); return; }
            if (!Array.isArray(r.data)) { this.arrivalBox(box, false, I18n.t('loadFailed')); return; }
            if (r.data.length > 1) {
                this.arrivalBox(box, false, I18n.current === 'ar' ? 'هذا الكود مرتبط بأكثر من حجز. امسح رمز QR للحجز.' : 'Multiple bookings have this code. Scan the booking QR instead.');
                return;
            }
            const b = r.data[0];
            if (!b) { this.arrivalBox(box, false, I18n.t('codeNotFound'), code); return; }
            const who = `${b.customer_name || ''}${I18n.t('comma')}${this.svcName(b.services)}${I18n.t('comma')}${I18n.fmtDate(b.booking_date)} ${I18n.fmtTime(b.slot_time)}`;
            if (b.status === 'canceled') { this.arrivalBox(box, false, I18n.t('codeCanceled'), who); return; }
            if (b.status === 'attended') { this.arrivalBox(box, false, I18n.t('codeUsed'), who); return; }
            if (b.booking_date !== Venue.today() && !await UI.ask({ title: I18n.t('otherDayQ'), ok: I18n.t('checkIn'), body: `<p>${esc(who)}</p><p>${esc(fill('otherDayText', { d: I18n.fmtDate(b.booking_date) }))}</p>` })) return;
            if (await this.checkInToken(b.qr_token, box)) input.value = '';
        });
        input.focus();
    },

    toggleScanner() {
        const btn = document.getElementById('scan-btn');
        if (this.scanner) {
            Promise.resolve(this.scanner.clear()).catch(() => {});
            this.scanner = null;
            btn.textContent = I18n.t('startScanner');
            return;
        }
        const box = document.getElementById('scan-result');
        if (typeof Html5QrcodeScanner === 'undefined') { this.arrivalBox(box, false, I18n.t('scannerMissing')); return; }
        const scanner = this.scanner = new Html5QrcodeScanner('qr-reader', { fps: 10, qrbox: { width: 250, height: 250 }, aspectRatio: 1 }, false);
        btn.textContent = I18n.t('stopScanner');
        let working = false;
        scanner.render(async text => {
            if (working) return;
            working = true;
            try { scanner.pause(); } catch (e) {}
            box.innerHTML = UI.loading();
            await this.checkInToken(text, box);
            setTimeout(() => { working = false; try { if (this.scanner === scanner) scanner.resume(); } catch (e) {} }, 3000);
        }, () => {});
    },

    // ====== CUSTOMERS ======
    async loadCustomers() {
        const currentRun = this.directoryRun = (this.directoryRun || 0) + 1;
        const current = () => this.directoryRun === currentRun;
        const box = document.getElementById('customers-list');
        this.customers = [];
        this.directoryReady = false;
        this.directoryBookings = null;
        document.getElementById('customer-count').textContent = '';
        document.getElementById('customer-summary').replaceChildren();
        box.innerHTML = UI.loading();
        box.setAttribute('aria-busy', 'true');
        const people = await Directory.read(() => db.from('profiles')
            .select('id,full_name,phone,is_blocked,created_at', { count: 'exact' })
            .eq('role', 'customer').order('created_at', { ascending: false }), current);
        if (!current()) return;
        if (!people) {
            box.removeAttribute('aria-busy');
            box.innerHTML = UI.failed(I18n.t('ownerPartial'), 'refresh');
            return;
        }
        const items = await Directory.read(() => db.from('bookings')
            .select('id,user_id,booking_date,slot_time,status', { count: 'exact' }), current);
        if (!current()) return;
        box.removeAttribute('aria-busy');
        this.customers = people;
        this.directoryBookings = items;
        this.directoryReady = true;
        this.searchCustomers();
    },
    customerDay(day) {
        document.getElementById('customer-date').value = day;
        this.searchCustomers();
    },
    searchCustomers(more = false) {
        if (!this.directoryReady) return;
        const date = document.getElementById('customer-date'), day = date.value;
        const summary = document.getElementById('customer-summary'), box = document.getElementById('customers-list');
        const header = document.getElementById('customer-count');
        const order = document.getElementById('customer-sort').value;
        const q = document.getElementById('customer-search').value.toLowerCase().trim();
        const digits = /^[\d٠-٩۰-۹+().\s-]+$/.test(q) ? Directory.digits(q).replace(/^0+/, '') : '';
        const stamp = new Date(), today = Venue.today(stamp);
        document.querySelector('[data-act="customer-today"]').setAttribute('aria-pressed', String(day === today));
        document.querySelector('[data-act="customer-all"]').setAttribute('aria-pressed', String(!day));
        if (date.validity.badInput || (day && !Venue.isDate(day))) {
            header.textContent = I18n.t('ownerDateError');
            summary.replaceChildren();
            box.replaceChildren();
            return;
        }
        const verified = this.directoryBookings !== null;
        const { groups, missing, invalid } = Directory.group(this.customers, this.directoryBookings || [], day, today + 'T' + Venue.clock(stamp));
        const list = groups.filter(({ person: c, records }) => (!day || records) &&
            (!q || (c.full_name || '').toLowerCase().includes(q) || (digits && Directory.digits(c.phone).includes(digits))));
        if (order === 'bookings') list.sort((a, b) => b.volume - a.volume);
        if (order === 'next') list.sort((a, b) => (a.next || '~') > (b.next || '~') ? 1 : (a.next || '~') < (b.next || '~') ? -1 : 0);
        header.textContent = !verified && day ? '' : fill('ownerShown', {
            n: list.length, total: this.customers.length, date: day ? I18n.fmtDate(day) : I18n.t('allDates')
        });
        const sum = field => list.reduce((n, item) => n + item[field], 0);
        const warn = text => `<p class="text-caption owner-warning" role="status">${esc(text)}</p>`;
        if (verified) {
            const stats = [['ownerAccounts',list.length], ['ownerBookings',sum('volume')],
                ['ownerAttended',sum('attended')], ['ownerCanceled',sum('canceled')]];
            summary.innerHTML = `<dl class="stats">${stats.map(([key, n]) =>
                `<div><dt>${esc(I18n.t(key))}</dt><dd>${n}</dd></div>`).join('')}</dl>
                <p class="text-caption">${esc(I18n.t('ownerScope'))}</p>` +
                (!q && missing ? warn(fill('ownerMissing', { n: missing })) : '') +
                (invalid ? warn(fill('ownerInvalid', { n: invalid })) : '');
        } else {
            summary.innerHTML = warn(I18n.t('ownerIncomplete'));
            if (day) { box.replaceChildren(); return; }
        }
        this.directoryLimit = more ? this.directoryLimit + 50 : 50;
        box.innerHTML = list.length ? `<ul class="rows card-rows">${list.slice(0, this.directoryLimit)
            .map(row => Directory.row(row, verified)).join('')}</ul>` +
            (list.length > this.directoryLimit ? `<button type="button" class="btn btn-outline owner-more" data-act="customer-more">${esc(I18n.t('ownerMore'))}</button>` : '')
            : UI.empty(I18n.t(q || day ? 'ownerEmpty' : 'noCustomers'));
        if (more) box.querySelectorAll('[data-act="open-customer"]')[this.directoryLimit - 50]?.focus();
    },

    // The timer changes only what is displayed. The request and its lock stay in place.
    slowNotice(key) {
        return `<p class="form-hint" role="status" data-waiting>${esc(I18n.t(key))}</p>`;
    },
    async openCustomer(id) {
        // A new request or a closed modal makes any earlier response stale.
        const pending = this.customer = { id };
        const body = document.getElementById('cust-modal-body');
        document.getElementById('cust-modal-title').textContent = this.customers.find(c => String(c.id) === String(id))?.full_name || I18n.t('customer');
        body.innerHTML = UI.loading();
        UI.open('customer-modal');
        // A pending write will refresh this profile when it settles.
        const write = this.blocking.get(String(id));
        const uncertain = write?.kind === 'uncertain';
        const warning = write?.blockUnresolved ? 'blockUnresolved' : 'customerUnverified';
        if (write && !uncertain) {
            if (write.kind !== 'block') body.innerHTML = this.slowNotice(write.kind === 'delete' ? 'deleteWaiting' : 'editWaiting');
            else if (write.slow) body.innerHTML = this.slowNotice('blockWaiting');
            return;
        }
        const delay = setTimeout(() => {
            if (this.customer === pending) body.innerHTML = this.slowNotice('profileWaiting');
        }, 12000);
        const [p, rows] = await Promise.all([
            Api.read(db.from('profiles').select('*').eq('id', id).limit(1)),
            Directory.read(() => db.from('bookings').select('id,user_id,booking_date,slot_time,status,services(name_en,name_ar)', { count: 'exact' })
                .eq('user_id', id).order('booking_date', { ascending: false }).order('slot_time', { ascending: false }),
                () => this.customer === pending)
        ]);
        clearTimeout(delay);
        if (this.customer !== pending) return;
        const c = p.data?.[0];
        if (!p.ok || !rows || !c || String(c.id) !== String(id) || rows.some(b => String(b.user_id) !== String(id))) { body.innerHTML = UI.failed(I18n.t(uncertain ? warning : 'loadFailed'), 'reload-customer'); return; }
        this.customer = c;
        document.getElementById('cust-modal-title').textContent = c.full_name || I18n.t('customer');
        const n = s => rows.filter(x => x.status === s).length;
        body.innerHTML = `
            <p><bdi dir="ltr" class="num">${esc(c.phone || '—')}</bdi> ${Directory.blockLabel(c)}</p>
            <p class="text-caption">${esc(I18n.t('joined'))}: ${I18n.fmtDate((c.created_at || '').slice(0, 10))}${c.date_of_birth ? `${I18n.t('comma')}${esc(I18n.t('dateOfBirth'))}: ${I18n.fmtDate(c.date_of_birth)}` : ''}</p>
            <dl class="stats small"><div><dt>${esc(I18n.t('ownerRecords'))}</dt><dd>${rows.length}</dd></div><div><dt>${esc(I18n.t('attended'))}</dt><dd>${n('attended')}</dd></div><div><dt>${esc(I18n.t('canceled'))}</dt><dd>${n('canceled')}</dd></div></dl>
            <h3 class="block-title">${esc(I18n.t('history'))}</h3>
            <p class="text-caption">${esc(I18n.t('ownerHistory'))}</p>
            ${rows.length ? `<ul class="rows">${rows.map(x => `<li><span class="grow">${esc(this.svcName(x.services))}<br><span class="text-caption">${esc(I18n.fmtDate(x.booking_date))}${I18n.t('comma')}${esc(I18n.fmtTime(x.slot_time))}</span></span>${this.statusTag(x.status)}</li>`).join('')}</ul>` : `<p class="text-caption">${esc(I18n.t('noHistory'))}</p>`}
            ${uncertain ? `${this.slowNotice(warning)}<button type="button" class="btn btn-outline" data-act="reload-customer">${esc(I18n.t('refreshProfile'))}</button>` : `<div class="modal-actions start">
                <button type="button" class="btn btn-gold" data-act="edit-customer">${esc(I18n.t('editCustomer'))}</button>
                ${typeof c.is_blocked === 'boolean' ? `<button type="button" class="btn btn-outline" data-act="block-customer">${esc(I18n.t(c.is_blocked === true ? 'unblock' : 'block'))}</button>` : ''}
                ${rows.length ? '' : `<button type="button" class="btn btn-danger" data-act="delete-customer">${esc(I18n.t('removeCustomer'))}</button>`}
            </div>`}
            ${rows.length && !uncertain ? `<p class="form-hint">${esc(I18n.t('removeKept'))}</p>` : ''}`;
    },

    // All customer mutations share one page-local guard, including replacement modals.
    blocking: new Map(),
    sameCustomer(id) {
        return this.customer && String(this.customer.id) === String(id);
    },
    async confirmCustomer(c, kind, question) {
        const key = String(c.id);
        if (this.blocking.has(key)) return;
        const write = { kind, slow: false };
        this.blocking.set(key, write);
        if (await UI.ask(question) && this.customer === c) return write;
        this.blocking.delete(key);
        if (this.sameCustomer(key) && this.customer !== c) this.openCustomer(key);
    },
    // Do not treat a request timeout or a coded server error as a definitive refusal.
    customerRefused(r) {
        return !r.ok && r.kind === 'refused' && r.status >= 400 && r.status < 500 && r.status !== 408;
    },
    // An HTTP success alone does not identify the row. Keep unresolved writes read-only.
    async changeCustomer(id, query, expected) {
        const key = String(id);
        const r = await Api.read(query);
        const row = r.ok && Array.isArray(r.data) && r.data.length === 1 && r.data[0];
        if (row && row.id === id && (!expected || (row.full_name === expected.full_name && row.phone === expected.phone))) return r;
        if (this.customerRefused(r)) return r;
        if (r.ok && Array.isArray(r.data) && r.data.length === 0) return { ok: false, kind: 'empty' };
        this.blocking.set(key, { kind: 'uncertain' });
        return { ok: false, kind: 'uncertain' };
    },
    async blockCustomer(btn) {
        const c = this.customer;
        if (!c || c.id == null || this.blocking.has(String(c.id))) return;
        if (typeof c.is_blocked !== 'boolean') { UI.toast(I18n.t('blockUnknown'), 'error'); return; }
        const id = c.id, on = !c.is_blocked;
        if (btn?.disabled) return;
        const key = String(id);
        const write = await this.confirmCustomer(c, 'block', { title: I18n.t(on ? 'blockQ' : 'unblockQ'), body: on ? `<p>${esc(I18n.t('blockText'))}</p>` : '', ok: I18n.t(on ? 'block' : 'unblock'), danger: on });
        if (!write) return;
        document.querySelectorAll('#cust-modal-body [data-act="edit-customer"], #cust-modal-body [data-act="delete-customer"]').forEach(b => { b.disabled = true; });
        for (const label of document.querySelectorAll('[data-block-state]')) {
            if (label.dataset.blockState === key) label.outerHTML = Directory.blockLabel(c);
        }
        const delay = setTimeout(() => {
            write.slow = true;
            if (!this.customer || String(this.customer.id) !== key) return;
            const body = document.getElementById('cust-modal-body');
            const action = body.querySelector('[data-act="block-customer"]');
            if (action) action.outerHTML = this.slowNotice('blockWaiting');
            else body.innerHTML = this.slowNotice('blockWaiting');
        }, 12000);
        let verified;
        try {
            verified = await UI.busy(btn, async () => {
                const r = await Api.read(db.rpc('toggle_block_user', { p_user_id: id, p_block_status: on }));
                if (this.customerRefused(r)) return false;
                // Only the mock's 200/null reply qualifies for status verification.
                // Verify the original target even if the operator has switched profiles.
                if (r.ok && r.status === 200 && r.data === null) {
                    const now = await Api.read(db.from('profiles').select('id,is_blocked', { count: 'exact' }).eq('id', id).limit(2));
                    if (now.ok && now.count === 1 && Array.isArray(now.data) && now.data.length === 1
                        && now.data[0]?.id === id && now.data[0].is_blocked === on) return true;
                }
                // Later snapshots cannot establish how this uncertain operation ended.
                this.blocking.set(key, { kind: 'uncertain', blockUnresolved: true });
                return false;
            });
        } finally {
            clearTimeout(delay);
            if (this.blocking.get(key) === write) this.blocking.delete(key);
        }
        if (verified === undefined) return;
        if (this.customer !== c || write.slow) {
            if (this.customer && String(this.customer.id) === key) this.openCustomer(id);
            this.loadCustomers();
            return;
        }
        if (verified) UI.toast(I18n.t(on ? 'blockDone' : 'unblockDone'));
        else if (this.blocking.get(key)?.blockUnresolved) UI.toast(I18n.t('blockUnresolved'), 'info');
        else UI.toast(I18n.t('blockUnknown'), 'error');
        this.openCustomerAgain(c);
    },
    openCustomerAgain(c) {
        if (this.customer === c) { UI.close('customer-modal'); this.openCustomer(c.id); }
        this.loadCustomers();
    },

    // only accounts with no bookings. one request, so there is nothing to leave half done
    async deleteCustomer(btn) {
        const c = this.customer;
        if (!c || c.id == null || btn?.disabled) return;
        const write = await this.confirmCustomer(c, 'delete', { title: I18n.t('removeQ'), body: `<p>${esc(c.full_name || c.phone)}</p><p>${esc(I18n.t('removeText'))}</p>`, ok: I18n.t('removeCustomer'), danger: true });
        if (!write) return;
        const key = String(c.id), started = Date.now();
        document.getElementById('cust-modal-body').innerHTML = this.slowNotice('deleteWaiting');
        let r;
        try {
            const n = await Api.read(db.from('bookings').select('id', { count: 'exact', head: true }).eq('user_id', c.id));
            if (this.customer === c && n.ok && n.count === 0) {
                r = await this.changeCustomer(c.id, db.from('profiles').delete().eq('id', c.id).eq('role', 'customer').select('id'));
            } else if (this.customer === c) {
                UI.toast(I18n.t(n.ok && n.count > 0 ? 'removeKept' : 'loadFailed'), 'error');
            }
        } finally {
            if (this.blocking.get(key) === write) this.blocking.delete(key);
        }
        if (r && this.customer === c && Date.now() - started < 12000) {
            if (r.ok) UI.toast(I18n.t('removed'));
            else UI.toast(I18n.t(r.code === '23503' ? 'removeKept' : 'customerUnverified'), 'error');
        }
        if (this.sameCustomer(key)) {
            if (r?.ok) UI.close('customer-modal');
            else this.openCustomer(c.id);
        }
        this.loadCustomers();
    },

    setCustomerSaving(saving) {
        // The form is shared. Only its current owner may restore these controls.
        for (const id of ['ce-name', 'ce-phone', 'ce-save']) document.getElementById(id).disabled = saving;
        document.getElementById('ce-save').textContent = I18n.t(saving ? 'working' : 'saveChanges');
    },
    editCustomer() {
        const c = this.customer;
        if (!c || c.id == null || this.blocking.has(String(c.id))) return;
        this.editingCustomer = c;
        this.setCustomerSaving(false);
        document.getElementById('ce-name').value = c.full_name || '';
        document.getElementById('ce-phone').value = c.phone || '';
        document.querySelector('#cust-form .form-error').textContent = '';
        UI.fieldError(document.getElementById('ce-phone'), '');
        UI.close('customer-modal');
        UI.open('cust-edit-modal', document.getElementById('ce-name'));
    },
    async saveCustomer() {
        const c = this.editingCustomer;
        if (!c || c.id == null || this.blocking.has(String(c.id))) return;
        const phoneEl = document.getElementById('ce-phone'), typed = phoneEl.value.trim();
        // the phone is the sign in, so a new one is saved in the same +971 form
        const phone = typed === (c.phone || '') ? c.phone : Auth.fmt(typed);
        UI.fieldError(phoneEl, phone || typed === (c.phone || '') ? '' : I18n.t('phoneBad'));
        if (!phone && typed !== (c.phone || '')) { phoneEl.focus(); return; }
        const key = String(c.id), write = { kind: 'edit' }, started = Date.now();
        this.blocking.set(key, write);
        this.setCustomerSaving(true);
        let r;
        try {
            const fields = { full_name: document.getElementById('ce-name').value.trim(), phone };
            r = await this.changeCustomer(c.id, db.from('profiles')
                .update({ ...fields, updated_at: new Date().toISOString() }).eq('id', c.id).select('id,full_name,phone'), fields);
        } finally {
            if (this.blocking.get(key) === write) this.blocking.delete(key);
            if (this.editingCustomer === c) this.setCustomerSaving(false);
        }
        if (this.editingCustomer === c) {
            if (r.ok) {
                if (Date.now() - started < 12000) UI.toast(I18n.t('customerSaved'));
                UI.close('cust-edit-modal');
            } else {
                if (r.kind === 'uncertain') document.getElementById('ce-save').disabled = true;
                document.querySelector('#cust-form .form-error').textContent = r.code === '23505' ? I18n.t('numberExists')
                    : r.kind === 'refused' ? Api.text(r) : I18n.t('customerUnverified');
            }
        }
        if (this.sameCustomer(key)) this.openCustomer(c.id);
        this.loadCustomers();
    },

    // ====== SERVICES ======
    loadServices() {
        return this.into('svc-list', db.from('services').select('*').order('sort_order'), rows => {
            this.services = rows;
            if (!rows.length) return UI.empty(I18n.t('servicesEmpty'));
            return `<ul class="rows card-rows">${rows.map(s => `<li><span class="service-icon">${Nails.svg(s.image_url, rows.indexOf(s) * 3)}</span>
                <span class="grow"><strong>${esc(this.svcName(s))}</strong><br><span class="text-caption">${esc(s.price)} ${esc(I18n.t('aed'))}${I18n.t('comma')}${esc(I18n.t(s.category === 'pedicure' ? 'seatsPedicure' : 'seatsGeneral'))}${!s.is_active && s.disable_reason ? `${I18n.t('comma')}${esc(s.disable_reason)}` : ''}</span></span>
                <span class="status ${s.is_active ? 'status-confirmed' : 'status-canceled'}">${esc(I18n.t(s.is_active ? 'svcOn' : 'svcOff'))}</span>
                <span class="row-acts"><button type="button" class="btn btn-outline btn-sm" data-act="edit-service" data-id="${esc(s.id)}">${esc(I18n.t('editService'))}<span class="sr-only"> ${esc(this.svcName(s))}</span></button>
                <button type="button" class="btn btn-ghost btn-sm quiet-danger" data-act="delete-service" data-id="${esc(s.id)}">${esc(I18n.t('deleteService'))}<span class="sr-only"> ${esc(this.svcName(s))}</span></button></span></li>`).join('')}</ul>`;
        });
    },

    serviceForm(id) {
        const s = this.service = id ? this.services.find(x => String(x.id) === id) : null;
        const set = (k, v) => { const el = document.getElementById(`svc-${k}`); el.value = v ?? ''; UI.fieldError(el, ''); };
        set('nen', s?.name_en); set('nar', s?.name_ar); set('den', s?.description_en); set('dar', s?.description_ar);
        set('price', s?.price); set('disable-reason', s?.disable_reason); set('disable-eta', s?.disable_eta);
        document.getElementById('svc-category').value = s?.category || 'general';
        document.getElementById('svc-active').checked = s ? !!s.is_active : true;
        const icon = s ? s.image_url : 'sparkle';
        document.getElementById('svc-icons').innerHTML = Icons.service.map(k => `<label title="${k}"><input type="radio" name="svc-icon" value="${k}" aria-label="${k}" ${icon === k ? 'checked' : ''}>${Nails.svg(k, 0)}</label>`).join('');
        document.querySelector('#svc-form .form-error').textContent = '';
        document.getElementById('svc-modal-title').textContent = I18n.t(s ? 'editServiceTitle' : 'newServiceTitle');
        this.toggleOffFields();
        UI.open('svc-modal', document.getElementById('svc-nen'));
    },
    toggleOffFields() { document.getElementById('svc-disable-fields').classList.toggle('hidden', document.getElementById('svc-active').checked); },

    async saveService() {
        const $ = k => document.getElementById(`svc-${k}`), v = k => $(k).value.trim(), id = this.service?.id, price = parseFloat(v('price'));
        const noPrice = !(price >= 0);
        UI.fieldError($('nen'), v('nen') ? '' : I18n.t('namesNeeded'));
        UI.fieldError($('nar'), v('nar') ? '' : I18n.t('namesNeeded'));
        UI.fieldError($('price'), noPrice ? I18n.t('priceNeeded') : '');
        const bad = !v('nen') ? 'nen' : !v('nar') ? 'nar' : noPrice ? 'price' : '';
        if (bad) { $(bad).focus(); return; }

        const p = {
            name_en: v('nen'), name_ar: v('nar'), description_en: v('den'), description_ar: v('dar'), price,
            category: v('category'), is_active: $('active').checked, disable_reason: v('disable-reason'), disable_eta: v('disable-eta'), updated_at: new Date().toISOString()
        };
        const icon = document.querySelector('input[name="svc-icon"]:checked');
        if (icon) p.image_url = icon.value;
        // a new row needs these two. an edit must not reset what the row already has
        if (!id) Object.assign(p, { duration_minutes: 60, capacity_per_slot: 1 });

        const r = await UI.busy($('save'), () => Api.change(id ? db.from('services').update(p).eq('id', id).select('id') : db.from('services').insert(p).select('id')));
        if (!r) return;
        if (!r.ok) { document.querySelector('#svc-form .form-error').textContent = Api.text(r); return; }
        UI.toast(I18n.t('serviceSaved'));
        UI.close('svc-modal');
        this.loadServices();
    },

    async deleteService(btn) {
        const s = this.services.find(x => String(x.id) === btn.dataset.id);
        if (!await UI.ask({ title: I18n.t('deleteServiceQ'), body: `<p>${esc(this.svcName(s))}</p><p>${esc(I18n.t('deleteServiceText'))}</p>`, ok: I18n.t('deleteService'), danger: true })) return;
        const r = await UI.busy(btn, () => Api.change(db.from('services').delete().eq('id', s.id).select('id')));
        if (!r) return;
        if (r.ok) UI.toast(I18n.t('serviceDeleted'));
        else UI.toast(r.code === '23503' ? I18n.t('serviceInUse') : Api.text(r), 'error');
        this.loadServices();
    },

    // ====== AUDIT ======
    loadAudit() {
        const time = s => { const d = new Date(s); return isNaN(d) ? '—' : `${I18n.fmtDate(Venue.today(d))} ${Venue.clock(d)}`; };
        return this.into('audit-list', db.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(50), rows => rows.length
            ? this.table(['time', 'logAction', 'logEntity', 'logDetails'], rows.map(l => [
                `<span class="num">${time(l.created_at)}</span>`, `<strong>${esc(I18n.t(l.action || '—'))}</strong>`, esc(l.entity_type || '—'),
                `<span class="text-caption">${l.details ? esc(JSON.stringify(l.details).slice(0, 120)) : '—'}</span>`]))
            : UI.empty(I18n.t('logEmpty')));
    },

    // ====== ALERTS ======
    sound(volume) {
        const a = new Audio('https://assets.mixkit.co/active_storage/sfx/2869/2869-preview.mp3');
        a.volume = volume;
        a.play().catch(() => {});
    },
    async enableAlerts() {
        this.sound(0); // phones only allow sound after a tap
        if (!('Notification' in window)) return;
        const ok = await Notification.requestPermission() === 'granted';
        UI.toast(I18n.t(ok ? 'alertsReady' : 'alertsBlocked'), ok ? 'success' : 'error');
        document.getElementById('enable-alerts-btn').classList.toggle('hidden', ok);
    },

    toggleLang() {
        I18n.toggle();
        if (document.getElementById('admin-panel').classList.contains('hidden')) return;
        if (this.scanner) document.getElementById('scan-btn').textContent = I18n.t('stopScanner');
        Settings.relabel();
        this.refresh();
    }
};

// ====== LOGIN ======
const AdminPage = {
    async sendOTP() {
        const el = document.getElementById('adm-phone'), ok = !!Auth.fmt(el.value);
        UI.fieldError(el, ok ? '' : I18n.t('phoneBad'));
        if (!ok) { el.focus(); return; }
        const r = await UI.busy(document.getElementById('adm-send-btn'), () => Auth.sendOTP(el.value.trim(), 'adm-send-btn'));
        if (!r) return;
        if (!r.ok) { UI.toast(r.err, 'error'); return; }
        document.getElementById('adm-phone-step').classList.add('hidden');
        document.getElementById('adm-otp-step').classList.remove('hidden');
        document.getElementById('adm-otp-phone').textContent = r.phone;
        document.querySelector('#adm-otp-inputs .otp-box').focus();
        UI.toast(I18n.t('otpSent'));
    },
    async verifyOTP() {
        const code = UI.otpValue('adm-otp-inputs');
        if (code.length !== 6) { UI.toast(I18n.t('codeShort'), 'error'); return; }
        const r = await UI.busy(document.getElementById('adm-verify-btn'), () => Auth.verifyAdmin(code));
        if (!r) return;
        if (r.ok) { Admin.start(); return; }
        UI.otpAgain('adm-otp-inputs');
        UI.toast(r.err === 'access_denied' ? I18n.t('accessDenied') : r.err, 'error');
    },
    reset() {
        document.getElementById('adm-phone-step').classList.remove('hidden');
        document.getElementById('adm-otp-step').classList.add('hidden');
        document.getElementById('adm-phone').value = '';
        UI.otpClear('adm-otp-inputs');
    },
    async logout() {
        if (!await UI.ask({ title: I18n.t('signOutQ'), body: Settings.changed().length ? `<p>${esc(I18n.t('unsaved'))}</p>` : '', ok: I18n.t('signOut') })) return;
        Settings.base = null; // no "leave page" question after she confirmed
        Auth.logout();
        location.reload();    // clears customer names from the page and stops live updates
    }
};

// ====== INSTALL ======
let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    deferredPrompt = e;
    document.getElementById('pwa-block').classList.remove('hidden');
});
async function installApp() {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') document.getElementById('pwa-block').classList.add('hidden');
    deferredPrompt = null;
}

UI.actions({
    lang: () => Admin.toggleLang(),
    theme: () => UI.toggleTheme(),
    logout: () => AdminPage.logout(),
    'login-reset': () => AdminPage.reset(),
    menu: () => Admin.menu(!document.getElementById('admin-sidebar').classList.contains('open')),
    tab: el => Admin.tab(el.dataset.tab),
    refresh: () => Admin.refresh(),
    alerts: () => Admin.enableAlerts(),
    status: el => Admin.setStatus(el),
    scanner: () => Admin.toggleScanner(),
    'clear-filters': () => Admin.clearFilters(),
    'customer-today': () => Admin.customerDay(Venue.today()),
    'customer-all': () => Admin.customerDay(''),
    'customer-more': () => Admin.searchCustomers(true),
    'open-customer': el => Admin.openCustomer(el.dataset.id),
    'reload-customer': () => Admin.openCustomer(Admin.customer.id),
    'edit-customer': () => Admin.editCustomer(),
    'block-customer': el => Admin.blockCustomer(el),
    'delete-customer': el => Admin.deleteCustomer(el),
    'new-service': () => Admin.serviceForm(),
    'edit-service': el => Admin.serviceForm(el.dataset.id),
    'delete-service': el => Admin.deleteService(el),
    'close-modal': el => UI.close(el.closest('.modal-overlay').id),
    set: el => Settings.show(el.dataset.set),
    'reload-settings': () => Settings.load(true),
    'add-closed': () => Settings.addClosed(),
    'remove-closed': el => Settings.removeClosed(+el.dataset.i),
    'add-exception': () => Settings.addException(),
    'remove-exception': el => Settings.removeException(+el.dataset.i),
    'save-settings': () => Settings.save(),
    discard: () => Settings.discard(),
    install: () => installApp(),
    reset: el => Settings.reset(el)
});

document.addEventListener('DOMContentLoaded', () => {
    I18n.apply();
    Auth.init();
    UI.otp('adm-otp-inputs', () => AdminPage.verifyOTP());

    const on = (id, type, fn) => document.getElementById(id).addEventListener(type, e => { if (type === 'submit') e.preventDefault(); fn(e); });
    on('adm-phone-step', 'submit', () => AdminPage.sendOTP());
    on('adm-otp-step', 'submit', () => AdminPage.verifyOTP());
    on('svc-form', 'submit', () => Admin.saveService());
    on('customer-modal', 'ui:close', () => { Admin.customer = null; });
    on('cust-edit-modal', 'ui:close', () => { Admin.editingCustomer = null; });
    on('cust-form', 'submit', () => Admin.saveCustomer());
    on('settings-form', 'submit', () => Settings.save());
    on('settings-form', 'input', () => Settings.edited());
    on('settings-form', 'change', () => Settings.edited());
    on('svc-active', 'change', () => Admin.toggleOffFields());
    on('customer-search', 'input', () => Admin.searchCustomers());
    on('customer-sort', 'change', () => Admin.searchCustomers());
    on('customer-date', 'input', () => Admin.searchCustomers());
    on('customer-date', 'change', () => Admin.searchCustomers());
    on('f-date', 'change', () => Admin.loadBookings());
    on('f-status', 'change', () => Admin.loadBookings());
    document.querySelectorAll('[data-arrival]').forEach(f => f.addEventListener('submit', e => { e.preventDefault(); Admin.codeCheckin(f); }));
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !UI.stack.length) Admin.menu(false); });
    window.addEventListener('beforeunload', e => { if (Settings.changed().length) e.preventDefault(); });

    if (Auth.isLoggedIn() && Auth.isAdmin()) Admin.start();
});
