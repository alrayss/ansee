const CustomConfirm = {
    callback: null,
    init() {
        if(document.getElementById('custom-confirm-modal')) return;
        const div = document.createElement('div');
        div.innerHTML = `
        <div id="custom-confirm-modal" class="modal-overlay" style="z-index: 99999;" onclick="if(event.target===this)CustomConfirm.cancel()">
            <div class="modal" style="max-width: 360px; text-align: center; padding: 32px 24px;">
                <div style="font-size: 3.5rem; margin-bottom: 16px;">⚠️</div>
                <h3 id="custom-confirm-msg" style="font-size: 1.1rem; font-weight: 500; line-height: 1.6; margin-bottom: 28px;"></h3>
                <div style="display: flex; gap: 12px;">
                    <button class="btn btn-ghost" style="flex: 1;" onclick="CustomConfirm.cancel()" id="custom-confirm-cancel">إلغاء</button>
                    <button class="btn btn-danger" style="flex: 1;" onclick="CustomConfirm.ok()" id="custom-confirm-ok">تأكيد</button>
                </div>
            </div>
        </div>`;
        document.body.appendChild(div);
    },
    show(msg, onOk) {
        this.init();
        this.callback = onOk;
        document.getElementById('custom-confirm-msg').textContent = msg;
        document.getElementById('custom-confirm-cancel').textContent = I18n.current === 'ar' ? 'إلغاء' : 'Cancel';
        document.getElementById('custom-confirm-ok').textContent = I18n.current === 'ar' ? 'تأكيد' : 'Confirm';
        document.getElementById('custom-confirm-modal').classList.add('active');
    },
    cancel() { document.getElementById('custom-confirm-modal').classList.remove('active'); this.callback = null; },
    ok() { document.getElementById('custom-confirm-modal').classList.remove('active'); if(this.callback) this.callback(); this.callback = null; }
};


const Admin = {
    currentTab: 'dashboard',
    scanner: null,
    scanning: false,
    allCustomers: [],
    scheduleExceptions: [],
    init() {
        document.getElementById('admin-today').textContent = new Date().toLocaleDateString(I18n.current === 'ar' ? 'ar-AE' : 'en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
        I18n.apply();
        this.loadDashboard();
        
        // فك قفل الصوت (Browser Audio Unlock)
        document.body.addEventListener('click', function unlockAudio() {
            const silentAudio = new Audio('https://assets.mixkit.co/active_storage/sfx/2869/2869-preview.mp3');
            silentAudio.volume = 0; silentAudio.play().catch(()=>{});
            document.body.removeEventListener('click', unlockAudio);
        }, { once: true });
        // --- تفعيل الإشعارات الصوتية واللحظية للأدمن ---
        if ("Notification" in window) Notification.requestPermission();
        db.channel('custom-all-channel')
          .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'bookings' }, payload => {
              // الصوت اللي يشتغل وقت الحجز
              const alertSound = new Audio('https://assets.mixkit.co/active_storage/sfx/2869/2869-preview.mp3');
              alertSound.play().catch(e=>console.log(e));
              
              if (navigator.vibrate) navigator.vibrate([200, 100, 200, 100, 200]); // اهتزاز قوي
              
              if (Notification.permission === "granted") {
                  new Notification("حجز جديد! 💅", { body: `تم استلام حجز جديد في النظام.` });
              }
              
              AdminPage.toast('🔔 حجز جديد وصل الآن!', 'success');
              if (this.currentTab === 'dashboard') this.loadDashboard();
          }).subscribe();
    },

    tab(n, el) {
        document.querySelectorAll('.admin-nav-item').forEach(x => x.classList.remove('active'));
        if (el) el.classList.add('active');
        document.querySelectorAll('.admin-tab').forEach(x => x.classList.remove('active'));
        document.getElementById(`tab-${n}`).classList.add('active');
        this.currentTab = n;
        document.getElementById('admin-sidebar').classList.remove('open');
        this.refresh();
    },

    refresh() {
        I18n.apply();
        switch (this.currentTab) {
            case 'dashboard': this.loadDashboard(); break;
            case 'bookings': this.loadBookings(); break;
            case 'customers': this.loadCustomers(); break;
            case 'services': this.loadServices(); break;
            case 'settings': this.loadSettings(); break;
            case 'audit': this.loadAudit(); break;
        }
    },

    enableAlerts() {
        // تشغيل ملف صوتي صامت لفك قفل المتصفح (iOS & Android)
        const silentAudio = new Audio('data:audio/mp3;base64,//NExAAAAANIAAAAAExBTUUzLjEwMKqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq');
        silentAudio.play().catch(e => console.log(e));

        // طلب صلاحية إرسال إشعارات (Push Notifications)
        if ("Notification" in window) {
            Notification.requestPermission().then(permission => {
                if (permission === "granted") {
                    AdminPage.toast('تم تفعيل الصوت والإشعارات ✅', 'success');
                    document.getElementById('enable-alerts-btn').style.display = 'none';
                } else {
                    AdminPage.toast('يرجى السماح بالإشعارات من إعدادات المتصفح', 'error');
                }
            });
        }
    },

    renderWeeklyScheduleUI() {
    const container = document.getElementById('weekly-schedule-container');
    const days = [
        {k: 'mon', n: 'الاثنين'}, {k: 'tue', n: 'الثلاثاء'}, {k: 'wed', n: 'الأربعاء'},
        {k: 'thu', n: 'الخميس'}, {k: 'fri', n: 'الجمعة'}, {k: 'sat', n: 'السبت'}, {k: 'sun', n: 'الأحد'}
    ];
    
    container.innerHTML = days.map(day => `
        <div class="svc-form-grid" style="align-items: center; border-bottom: 1px solid var(--border); padding: 10px 0;">
            <div style="font-weight: 600;">${day.n}</div>
            <div style="display: flex; gap: 8px;">
                <input type="time" id="sched-${day.k}-open" class="form-input" style="padding: 8px;">
                <span style="align-self: center;">إلى</span>
                <input type="time" id="sched-${day.k}-close" class="form-input" style="padding: 8px;">
            </div>
        </div>
    `).join('');
},


    addScheduleException() {
        const start = document.getElementById('exc-start').value;
        const end = document.getElementById('exc-end').value;
        const open = document.getElementById('exc-open').value;
        const close = document.getElementById('exc-close').value;
        
        if(!start || !end || !open || !close) { AdminPage.toast('يرجى تعبئة جميع الحقول', 'error'); return; }
        if(start > end) { AdminPage.toast('تاريخ البداية يجب أن يكون قبل أو نفس تاريخ النهاية', 'error'); return; }
        
        this.scheduleExceptions.push({ start, end, open, close });
        this.renderExceptions();
        
        document.getElementById('exc-start').value = '';
        document.getElementById('exc-end').value = '';
        document.getElementById('exc-open').value = '';
        document.getElementById('exc-close').value = '';
    },
    
    removeScheduleException(index) {
        this.scheduleExceptions.splice(index, 1);
        this.renderExceptions();
    },
    
    renderExceptions() {
        const list = document.getElementById('exceptions-list');
        if(!this.scheduleExceptions || !this.scheduleExceptions.length) {
            list.innerHTML = '<p class="text-caption text-center">لا توجد أوقات استثنائية مسجلة.</p>';
            return;
        }
        
        list.innerHTML = this.scheduleExceptions.map((exc, i) => `
            <div style="display:flex; justify-content:space-between; align-items:center; padding:12px; border:1px solid var(--border); border-radius:var(--radius-sm); background:var(--bg-surface);">
                <div>
                    <strong class="text-gold" dir="ltr">${exc.start} ➔ ${exc.end}</strong><br>
                    <span class="text-caption">الوقت المخصص: ${exc.open} إلى ${exc.close}</span>
                </div>
                <button class="btn btn-danger btn-sm" onclick="Admin.removeScheduleException(${i})">حذف</button>
            </div>
        `).join('');
    },

    // ====== DASHBOARD ======
    async loadDashboard() {
        const today = new Date().toISOString().split('T')[0];
        const [t, a, s, att, cust] = await Promise.all([
            db.from('bookings').select('id', { count: 'exact', head: true }).eq('booking_date', today).neq('status', 'canceled'),
            db.from('bookings').select('id', { count: 'exact', head: true }).neq('status', 'canceled'),
            db.from('services').select('id', { count: 'exact', head: true }).eq('is_active', true),
            db.from('bookings').select('id', { count: 'exact', head: true }).eq('booking_date', today).eq('status', 'attended'),
            db.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'customer')
        ]);
        document.getElementById('stats-grid').innerHTML = `
            <div class="stat-card"><div class="stat-label" data-i18n="todayBookings">${I18n.t('todayBookings')}</div><div class="stat-value">${t.count || 0}</div></div>
            <div class="stat-card"><div class="stat-label" data-i18n="totalBookings">${I18n.t('totalBookings')}</div><div class="stat-value">${a.count || 0}</div></div>
            <div class="stat-card"><div class="stat-label" data-i18n="customers">${I18n.t('customers')}</div><div class="stat-value">${cust.count || 0}</div></div>
            <div class="stat-card"><div class="stat-label" data-i18n="activeServices">${I18n.t('activeServices')}</div><div class="stat-value">${s.count || 0}</div></div>
            <div class="stat-card"><div class="stat-label" data-i18n="attendedToday">${I18n.t('attendedToday')}</div><div class="stat-value">${att.count || 0}</div></div>`;
        I18n.apply();
        const { data } = await db.from('bookings').select('*, services(name_en, name_ar), profiles(full_name, phone)').eq('booking_date', today).order('slot_time');
        this.fillTable('today-tbody', data || [], false);
    },

    // ====== BOOKINGS ======
    async loadBookings() {
        const df = document.getElementById('f-date').value, sf = document.getElementById('f-status').value;
        let q = db.from('bookings').select('*, services(name_en, name_ar), profiles(full_name, phone)').order('booking_date', { ascending: false }).order('slot_time').limit(200);
        if (df) q = q.eq('booking_date', df);
        if (sf) q = q.eq('status', sf);
        const { data } = await q;
        this.fillTable('all-tbody', data || [], true);
    },

    fillTable(id, rows, full) {
        const tbody = document.getElementById(id), l = I18n.current;
        if (!rows.length) { tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:32px;" class="text-caption">${I18n.t('noResults')}</td></tr>`; return; }
        tbody.innerHTML = rows.map(b => {
            const nm = b.customer_name || b.profiles?.full_name || '—';
            const ph = b.customer_phone || b.profiles?.phone || '';
            const svc = l === 'ar' ? b.services?.name_ar : b.services?.name_en;
            const st = b.status;
            const acts = [];
            if (st === 'pending') acts.push(`<button class="btn btn-sm" style="background:var(--success-bg);color:var(--success);border:1px solid rgba(16,185,129,.15);" onclick="Admin.setStatus('${b.id}','confirmed')" title="Confirm">✓</button>`);
            if (['pending', 'confirmed'].includes(st)) {
                acts.push(`<button class="btn btn-sm" style="background:var(--info-bg);color:var(--info);border:1px solid rgba(59,130,246,.15);" onclick="Admin.setStatus('${b.id}','attended')" title="Attended">📋</button>`);
                acts.push(`<button class="btn btn-danger btn-sm" onclick="Admin.setStatus('${b.id}','canceled')" title="Cancel">✕</button>`);
            }
            return `<tr><td><strong>${nm}</strong></td>${full ? `<td dir="ltr" style="font-size:.75rem;">${ph}</td>` : ''}<td class="text-gold">${svc}</td>${full ? `<td>${I18n.fmtDate(b.booking_date)}</td>` : ''}<td>${I18n.fmtTime(b.slot_time)}</td><td><span class="status status-${st}">${I18n.t(st)}</span></td><td><div style="display:flex;gap:4px;">${acts.join('')}</div></td></tr>`;
        }).join('');
    },

    async setStatus(id, status) {
        if (status === 'canceled' && !confirm(I18n.t('cancelConfirm') || 'Cancel?')) return;
        await db.from('bookings').update({ status, updated_at: new Date().toISOString() }).eq('id', id);
        await db.from('audit_logs').insert({ actor_id: Auth.getId(), action: `booking_${status}`, entity_type: 'booking', entity_id: id });
        AdminPage.toast(`→ ${I18n.t(status)}`, 'success');
        this.refresh();
    },

    // ====== CUSTOMERS ======
    async loadCustomers() {
        const { data, count } = await db.from('profiles').select('*', { count: 'exact' }).eq('role', 'customer').order('created_at', { ascending: false });
        this.allCustomers = data || [];
        document.getElementById('customer-count').textContent = `${count || 0} customers`;
        this.renderCustomers(this.allCustomers);
    },

    searchCustomers(q) {
        const query = q.toLowerCase().trim();
        if (!query) { this.renderCustomers(this.allCustomers); return; }
        const filtered = this.allCustomers.filter(c =>
            (c.full_name || '').toLowerCase().includes(query) ||
            (c.phone || '').includes(query)
        );
        this.renderCustomers(filtered);
    },

    renderCustomers(list) {
        const el = document.getElementById('customers-list');
        if (!list.length) { el.innerHTML = '<div class="empty-state"><div class="empty-state-icon">👥</div><p>No customers</p></div>'; return; }
        el.innerHTML = list.map(c => `
            <div class="customer-card" onclick="Admin.viewCustomer('${c.id}')" style="cursor:pointer;">
                <div class="customer-info">
                    <h4>${c.full_name || 'No name'}</h4>
                    <p dir="ltr">${c.phone || '—'} ${c.date_of_birth ? ' · 🎂 ' + I18n.fmtDate(c.date_of_birth) : ''}</p>
                    <p style="font-size:.65rem;color:var(--text-muted);">Joined: ${new Date(c.created_at).toLocaleDateString()}</p>
                </div>
                <div style="color:var(--gold);font-size:1.2rem;">→</div>
            </div>
        `).join('');
    },

    async viewCustomer(id) {
        const { data: profile } = await db.from('profiles').select('*').eq('id', id).single();
        const { data: bookings } = await db.from('bookings').select('*, services(name_en, name_ar)').eq('user_id', id).order('booking_date', { ascending: false });
        if (!profile) return;

        const l = I18n.current;
        const total = bookings?.length || 0;
        const attended = bookings?.filter(b => b.status === 'attended').length || 0;
        const canceled = bookings?.filter(b => b.status === 'canceled').length || 0;

        document.getElementById('cust-modal-title').textContent = profile.full_name || 'Customer';
        document.getElementById('cust-modal-body').innerHTML = `
            <div style="display:flex;gap:20px;margin-bottom:20px;flex-wrap:wrap;">
                <div><span class="text-caption">${I18n.t('phone')}</span><p dir="ltr" style="font-weight:600;">${profile.phone}</p></div>
                <div><span class="text-caption">Joined</span><p style="font-weight:600;">${new Date(profile.created_at).toLocaleDateString()}</p></div>
            </div>
            <div class="customer-stats" style="margin-bottom:20px;">
                <div class="customer-stat"><div class="customer-stat-val">${total}</div><div class="customer-stat-label">Total</div></div>
                <div class="customer-stat"><div class="customer-stat-val" style="color:var(--success)">${attended}</div><div class="customer-stat-label">Attended</div></div>
                <div class="customer-stat"><div class="customer-stat-val" style="color:var(--danger)">${canceled}</div><div class="customer-stat-label">Canceled</div></div>
            </div>
            <h4 style="font-size:.875rem;margin-bottom:12px;">${I18n.t('bookings')}</h4>
            ${bookings && bookings.length ? bookings.map(b => {
            const sn = l === 'ar' ? b.services?.name_ar : b.services?.name_en;
            return `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--border);font-size:.8125rem;">
                    <div><span class="text-gold">${sn}</span><br><span class="text-caption">${I18n.fmtDate(b.booking_date)} · ${I18n.fmtTime(b.slot_time)}</span></div>
                    <span class="status status-${b.status}">${I18n.t(b.status)}</span>
                </div>`;
        }).join('') : '<p class="text-caption">No bookings</p>'}
        
        <div style="margin-top:24px; display:flex; gap:12px;">
            <button class="btn btn-outline" style="flex:1;" onclick="Admin.editCustomer('${id}')">✏️ تعديل بياناته</button>
            <button class="btn btn-danger" style="flex:1;" onclick="Admin.deleteCustomer('${id}')">🗑️ حذف الحساب</button>
        </div>
        `;
        this.openModal('customer-modal');
    },

    async editCustomer(id) {
        const { data } = await db.from('profiles').select('*').eq('id', id).single();
        if (!data) return;
        
        document.getElementById('ce-id').value = data.id;
        document.getElementById('ce-name').value = data.full_name || '';
        document.getElementById('ce-phone').value = data.phone || '';
        
        this.closeModal('customer-modal');
        this.openModal('cust-edit-modal');
    },

    async saveCustomer() {
        const id = document.getElementById('ce-id').value;
        const updates = {
            full_name: document.getElementById('ce-name').value,
            phone: document.getElementById('ce-phone').value,
            updated_at: new Date().toISOString()
        };
        
        const { error } = await db.from('profiles').update(updates).eq('id', id);
        if (error) { 
            AdminPage.toast(error.message, 'error'); 
            return; 
        }
        
        AdminPage.toast('تم تحديث بيانات الزبون!', 'success');
        this.closeModal('cust-edit-modal');
        this.loadCustomers(); // تحديث القائمة فوراً
    },

    async deleteCustomer(id) {
        if (!confirm('هل أنت متأكد من حذف هذا الزبون؟ (سيتم حذف جميع حجوزاته السابقة والقادمة أيضاً) الإجراء لا يمكن التراجع عنه!')) return;
        
        // 1. حذف حجوزات الزبون أولاً (لتجنب أخطاء الربط Foreign Key)
        await db.from('bookings').delete().eq('user_id', id);
        
        // 2. حذف الزبون نفسه
        const { error } = await db.from('profiles').delete().eq('id', id);
        
        if (error) { 
            AdminPage.toast('حدث خطأ أثناء الحذف', 'error'); 
        } else {
            AdminPage.toast('تم حذف الزبون نهائياً', 'success');
            this.closeModal('customer-modal');
            this.loadCustomers();
        }
    },

    // ====== SERVICES ======
    async loadServices() {
        const { data } = await db.from('services').select('*').order('sort_order');
        const el = document.getElementById('svc-list'), l = I18n.current;
        if (!data?.length) { el.innerHTML = '<div class="empty-state"><div class="empty-state-icon">💅</div><p>No services</p></div>'; return; }
        el.innerHTML = `<div class="services-grid">${data.map(s => {
            const nm = l === 'ar' ? s.name_ar : s.name_en;
           // استبدل قسم return `<div class="card... إلى نهاية الكرت بهذا:
return `<div class="card" style="cursor:default; padding: 20px;">
    <div style="display:flex;justify-content:space-between; align-items:center; margin-bottom:12px;">
        <h3 class="card-title" style="margin:0;">${nm}</h3>
        <span class="status ${s.is_active ? 'status-confirmed' : 'status-canceled'}">${s.is_active ? 'On' : 'Off'}</span>
    </div>
    <div style="color:var(--gold); font-weight:bold; margin-bottom: 12px;">${s.price} AED</div>
    <div style="display:flex;gap:8px;"><button class="btn btn-outline btn-sm" style="flex:1;" onclick="Admin.editSvc('${s.id}')">Edit</button><button class="btn btn-danger btn-sm" onclick="Admin.delSvc('${s.id}')">Del</button></div>
</div>`;
        }).join('')}</div>`;
    },

    svcForm(s) {
        document.getElementById('svc-id').value = s?.id || '';
        document.getElementById('svc-category').value = s?.category || 'general';
        document.getElementById('svc-nen').value = s?.name_en || '';
        document.getElementById('svc-nar').value = s?.name_ar || '';
        document.getElementById('svc-den').value = s?.description_en || '';
        document.getElementById('svc-dar').value = s?.description_ar || '';
        document.getElementById('svc-price').value = s?.price || '';
        document.getElementById('svc-disable-reason').value = s?.disable_reason || '';
document.getElementById('svc-disable-eta').value = s?.disable_eta || '';
document.getElementById('svc-disable-fields').classList.toggle('hidden', s ? s.is_active : true);
        // استخدام حقل الأيقونة الجديد بدلاً من رابط الصورة
        document.getElementById('svc-icon').value = s?.image_url || 'sparkle';
        document.getElementById('svc-active').checked = s ? s.is_active : true;
        document.getElementById('svc-modal-title').textContent = s ? 'Edit Service' : 'New Service';
        this.openModal('svc-modal');
    },

    async editSvc(id) { const { data } = await db.from('services').select('*').eq('id', id).single(); if (data) this.svcForm(data); },

    async handleImageUpload(input) {
        const file = input.files[0];
        if (!file) return;
        if (file.size > 2 * 1024 * 1024) { AdminPage.toast('Max 2MB', 'error'); return; }
        const reader = new FileReader();
        reader.onload = async (e) => {
            const base64 = e.target.result;
            document.getElementById('svc-img-preview').innerHTML = `<img src="${base64}" class="img-preview">`;
            // Upload to Supabase Storage
            const fileName = `service_${Date.now()}_${file.name}`;
            const { data, error } = await db.storage.from('service-images').upload(fileName, file, { contentType: file.type });
            if (error) {
                // If storage bucket doesn't exist, use base64 as data URL
                document.getElementById('svc-img').value = base64;
                AdminPage.toast('Saved as embedded image', 'info');
            } else {
                const { data: urlData } = db.storage.from('service-images').getPublicUrl(fileName);
                document.getElementById('svc-icon').value = s?.image_url || 'sparkle';
                AdminPage.toast('Image uploaded!', 'success');
            }
        };
        reader.readAsDataURL(file);
    },

    async saveSvc() {
        const id = document.getElementById('svc-id').value;
        const p = {
            name_en: document.getElementById('svc-nen').value.trim(),
            category: document.getElementById('svc-category').value,
            name_ar: document.getElementById('svc-nar').value.trim(),
            description_en: document.getElementById('svc-den').value.trim(),
            description_ar: document.getElementById('svc-dar').value.trim(),
            price: parseFloat(document.getElementById('svc-price').value) || 0,
            image_url: document.getElementById('svc-icon').value,
            is_active: document.getElementById('svc-active').checked,
            // نرسل قيم افتراضية لأننا صرنا نعتمد على الإعدادات العامة في الحجز
            duration_minutes: 60,
            capacity_per_slot: 1,
            disable_reason: document.getElementById('svc-disable-reason').value.trim(),
disable_eta: document.getElementById('svc-disable-eta').value.trim(),
            updated_at: new Date().toISOString()
        };
        if (!p.name_en || !p.name_ar) { AdminPage.toast('Names required', 'error'); return; }
        const { error } = id ? await db.from('services').update(p).eq('id', id) : await db.from('services').insert(p);
        if (error) AdminPage.toast(error.message, 'error');
        else { AdminPage.toast('Saved!', 'success'); this.closeModal('svc-modal'); this.loadServices(); }
    },

    async delSvc(id) { if (!confirm('Delete?')) return; await db.from('services').delete().eq('id', id); AdminPage.toast('Deleted', 'success'); this.loadServices(); },

    // ====== SCANNER ======
    toggleScanner() {
        const btn = document.getElementById('scan-btn');
        if (this.scanning) { if (this.scanner) { this.scanner.clear(); this.scanner = null; } this.scanning = false; btn.textContent = I18n.t('startScanner'); return; }
        this.scanning = true; btn.textContent = I18n.t('stopScanner');
        this.scanner = new Html5QrcodeScanner("qr-reader", { fps: 10, qrbox: { width: 250, height: 250 }, aspectRatio: 1 }, false);
        this.scanner.render(async (text) => {
            this.scanner.pause();
            const res = document.getElementById('scan-result'); res.classList.remove('hidden');
            res.innerHTML = '<div class="scan-result" style="background:var(--bg-surface);border:1px solid var(--border);"><div class="spinner" style="margin:0 auto;"></div></div>';
            const { data } = await db.rpc('scan_qr', { p_qr_token: text, p_admin_id: Auth.getId() });
            if (!data?.success) res.innerHTML = `<div class="scan-result fail"><div style="font-size:2rem;">✕</div><p style="font-weight:600;margin-top:8px;">${data?.error || I18n.t('scanInvalid')}</p></div>`;
            else res.innerHTML = `<div class="scan-result ok"><div style="font-size:2rem;">✓</div><p style="font-weight:600;margin-top:8px;">${I18n.t('scanSuccess')}</p><p class="mt-2">${data.customer_name} · ${data.service}</p></div>`;
            setTimeout(() => { try { this.scanner.resume(); } catch (e) {} }, 3000);
        }, () => {});
    },

    async manualCheckin() {
        const code = document.getElementById('manual-code-input').value.toUpperCase().trim();
        if (!code) return;
        
        // البحث عن الحجز بالكود المختصر بدلاً من التوكن
        const { data: b } = await db.from('bookings').select('*, services(name_en)').eq('short_code', code).single();
        if (!b) { AdminPage.toast('الكود غير صحيح', 'error'); return; }
        
        const res = document.getElementById('scan-result'); res.classList.remove('hidden');
        if (b.status === 'canceled') { res.innerHTML = `<div class="scan-result fail">✕<p>هذا الحجز ملغي مسبقاً</p></div>`; return; }
        if (b.status === 'attended') { res.innerHTML = `<div class="scan-result fail">✕<p>تم حضور هذا الحجز مسبقاً</p></div>`; return; }
        
        await db.from('bookings').update({ status: 'attended' }).eq('id', b.id);
        res.innerHTML = `<div class="scan-result ok">✓<p>تم تسجيل الدخول بنجاح!</p><p>${b.customer_name} · ${b.services.name_en}</p></div>`;
        AdminPage.toast('تم الحضور!', 'success');
        document.getElementById('manual-code-input').value = '';
    },

    async toggleBlockCustomer(id, currentStatus) {
        if (!confirm(currentStatus ? 'هل أنت متأكد من فك الحظر؟' : 'هل أنت متأكد من حظر هذا المستخدم؟ لن يتمكن من الحجز أو تسجيل الدخول.')) return;
        await db.rpc('toggle_block_user', { p_user_id: id, p_block_status: !currentStatus });
        AdminPage.toast(!currentStatus ? '🚫 تم حظر المستخدم' : '✅ تم فك الحظر', 'success');
        this.viewCustomer(id); // تحديث النافذة
        this.loadCustomers();
    },

    // ====== SETTINGS ======
    async loadSettings() {
        this.savedForm = null;
        const { data } = await db.from('settings').select('*');
        if (!data?.length) return;
        const m = {}; data.forEach(s => m[s.key] = s.value);
this.renderWeeklyScheduleUI();
const schedule = JSON.parse(m.weekly_schedule_json || '{}');
this.scheduleExceptions = JSON.parse(m.schedule_exceptions_json || '[]');
this.renderExceptions();
Object.keys(schedule).forEach(day => {
    if(document.getElementById(`sched-${day}-open`)) {
        document.getElementById(`sched-${day}-open`).value = schedule[day].open;
        document.getElementById(`sched-${day}-close`).value = schedule[day].close;
    }
});

        document.getElementById('s-open').value = m.open_time || '10:00';
        document.getElementById('s-close').value = m.close_time || '23:59';
        document.getElementById('s-interval').value = m.slot_interval_minutes || '30';
        document.getElementById('s-days').value = m.booking_days_ahead || '14';
        document.getElementById('s-wa').value = m.whatsapp_trigger_hours || '24';
        document.getElementById('s-loc-en').value = m.salon_location_name_en || '';
        document.getElementById('s-loc-ar').value = m.salon_location_name_ar || '';
        document.getElementById('s-loc-url').value = m.salon_location_url || '';
        document.getElementById('s-loc-lat').value = m.salon_location_lat || '';
        document.getElementById('s-loc-lng').value = m.salon_location_lng || '';
        document.getElementById('s-booking-mode').value = m.booking_mode || 'rolling';
        document.getElementById('s-custom-start').value = m.custom_range_start || '';
        document.getElementById('s-custom-end').value = m.custom_range_end || '';
        document.getElementById('s-blackout').value = m.blackout_dates || '';
        document.getElementById('s-booking-mode').dispatchEvent(new Event('change'));
        document.getElementById('s-theme-color').value = m.theme_color || 'signature';
        document.getElementById('s-theme-texture').value = m.theme_texture || 'noise';
        document.documentElement.setAttribute('data-theme-color', m.theme_color || 'signature');
        document.documentElement.setAttribute('data-texture', m.theme_texture || 'noise');
        document.getElementById('s-global-dur').value = m.global_duration || '60';
        document.getElementById('s-cap-ped').value = m.cap_pedicure || '5';
document.getElementById('s-cap-gen').value = m.cap_general || '3';
        document.getElementById('s-banner-text').value = m.banner_text || '';
document.getElementById('s-banner-type').value = m.banner_type || 'info';
document.getElementById('s-banner-active').value = m.banner_active || 'false';
        // Snapshot the form, including its defaults. Missing keys are not edits.
        this.savedForm = new Map(this.settingsFields().map(s => [s.key, s.value]));
    },

    async factoryReset() {
        if (!confirm('⚠️ تحذير خطير: هل أنت متأكد 100% من مسح جميع الحجوزات والعملاء؟ لا يمكن التراجع عن هذا الإجراء!')) return;
        
        // طبقة حماية ثانية عشان ما ينضغط بالغلط
        const promptVal = prompt('اكتب كلمة "مسح" لتأكيد العملية:');
        if (promptVal !== 'مسح') {
            AdminPage.toast('تم إلغاء العملية', 'info');
            return;
        }

        const { data, error } = await db.rpc('reset_launch_data');
        if (error) { AdminPage.toast(error.message, 'error'); return; }
        
        AdminPage.toast('تم تصفير النظام بنجاح للإطلاق! 🚀', 'success');
        this.refresh();
    },

    settingsFields() {

        const schedule = {};
['mon','tue','wed','thu','fri','sat','sun'].forEach(day => {
    schedule[day] = {
        open: document.getElementById(`sched-${day}-open`).value,
        close: document.getElementById(`sched-${day}-close`).value
    };
});

        const updates = [
            { key: 'open_time', value: document.getElementById('s-open')?.value || '10:00' },
            { key: 'schedule_exceptions_json', value: JSON.stringify(this.scheduleExceptions) },
            { key: 'cap_pedicure', value: document.getElementById('s-cap-ped').value },
{ key: 'cap_general', value: document.getElementById('s-cap-gen').value },
            { key: 'close_time', value: document.getElementById('s-close')?.value || '23:59' },
            { key: 'slot_interval_minutes', value: document.getElementById('s-interval')?.value || '30' },
            { key: 'booking_days_ahead', value: document.getElementById('s-days')?.value || '14' },
            { key: 'whatsapp_trigger_hours', value: document.getElementById('s-wa')?.value || '24' },
            { key: 'weekly_schedule_json', value: JSON.stringify(schedule) },
            { key: 'salon_location_name_en', value: document.getElementById('s-loc-en')?.value || '' },
            { key: 'salon_location_name_ar', value: document.getElementById('s-loc-ar')?.value || '' },
            { key: 'salon_location_url', value: document.getElementById('s-loc-url')?.value || '' },
            { key: 'salon_location_lat', value: document.getElementById('s-loc-lat')?.value || '' },
            { key: 'salon_location_lng', value: document.getElementById('s-loc-lng')?.value || '' },
            { key: 'booking_mode', value: document.getElementById('s-booking-mode')?.value || 'rolling' },
            { key: 'custom_range_start', value: document.getElementById('s-custom-start')?.value || '' },
            { key: 'custom_range_end', value: document.getElementById('s-custom-end')?.value || '' },
            { key: 'blackout_dates', value: document.getElementById('s-blackout')?.value || '' },
            { key: 'theme_color', value: document.getElementById('s-theme-color')?.value || 'signature' },
            { key: 'global_duration', value: document.getElementById('s-global-dur')?.value || '60' },
            { key: 'banner_text', value: document.getElementById('s-banner-text').value },
{ key: 'banner_type', value: document.getElementById('s-banner-type').value },
{ key: 'banner_active', value: document.getElementById('s-banner-active').value },
            { key: 'theme_texture', value: document.getElementById('s-theme-texture')?.value || 'noise' }
        ];
        return updates;
    },

    async saveSettings() {
        const saved = this.savedForm;
        const failed = () => AdminPage.toast(I18n.current === 'ar' ? 'تعذّر التحقق من الحفظ. راجع الإعدادات.' : 'Could not verify the save. Review settings.', 'error');
        if (this.savingSettings) return;
        if (!saved) return failed();
        const changed = this.settingsFields().filter(s => saved.get(s.key) !== s.value);
        if (!changed.length) return;
        this.savingSettings = true;
        try {
            const now = new Date().toISOString();
            const { data, error } = await db.from('settings').upsert(
                changed.map(s => ({ ...s, updated_at: now })), { onConflict: 'key' }
            ).select('key, value');
            if (error || saved !== this.savedForm || data?.length !== changed.length ||
                !changed.every(s => data.some(row => row.key === s.key && row.value === s.value))) return failed();
            changed.forEach(s => saved.set(s.key, s.value));
            AdminPage.toast(I18n.t('settingsSaved'), 'success');
        } catch { failed(); }
        finally { this.savingSettings = false; }
    },

    // ====== AUDIT ======
    async loadAudit() {
        const { data } = await db.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(50);
        const tbody = document.getElementById('audit-tbody');
        if (!data?.length) { tbody.innerHTML = '<tr><td colspan="4" class="text-caption" style="text-align:center;padding:32px;">No records</td></tr>'; return; }
        tbody.innerHTML = data.map(l => `<tr>
            <td><span class="status ${l.action.includes('cancel') ? 'status-canceled' : l.action.includes('confirm') ? 'status-confirmed' : l.action.includes('scan') ? 'status-attended' : 'status-pending'}">${l.action}</span></td>
            <td>${l.entity_type || '—'}</td>
            <td class="text-caption" style="max-width:180px;overflow:hidden;text-overflow:ellipsis;">${l.details ? JSON.stringify(l.details).substring(0, 60) : '—'}</td>
            <td class="text-caption">${new Date(l.created_at).toLocaleString()}</td></tr>`).join('');
    },

    openModal(id) { document.getElementById(id).classList.add('active'); },
    closeModal(id) { document.getElementById(id).classList.remove('active'); }

    
};

let deferredPrompt;
window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    const installBtn = document.getElementById('pwa-install-btn');
    if (installBtn) installBtn.classList.remove('hidden');
});

// دالة تثبيت البرنامج
async function installApp() {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
        document.getElementById('pwa-install-btn').classList.add('hidden');
    }
    deferredPrompt = null;
}
document.getElementById('pwa-install-btn')?.addEventListener('click', installApp);