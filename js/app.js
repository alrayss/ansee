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
                    <button class="btn btn-ghost" style="flex: 1;" onclick="CustomConfirm.cancel()" id="custom-confirm-cancel"></button>
                    <button class="btn btn-danger" style="flex: 1;" onclick="CustomConfirm.ok()" id="custom-confirm-ok"></button>
                </div>
            </div>
        </div>`;
        document.body.appendChild(div);
    },
    show(msg, onOk) {
        this.init();
        this.callback = onOk;
        document.getElementById('custom-confirm-msg').innerHTML = msg;
        document.getElementById('custom-confirm-cancel').textContent = I18n.t('cancelBtn');
        document.getElementById('custom-confirm-ok').textContent = I18n.t('confirmBtn');
        document.getElementById('custom-confirm-modal').classList.add('active');
    },
    cancel() { document.getElementById('custom-confirm-modal').classList.remove('active'); this.callback = null; },
    ok() { document.getElementById('custom-confirm-modal').classList.remove('active'); if(this.callback) this.callback(); this.callback = null; }
};

const App = {
    services: [],
    slots: [],
    signUpCache: {},
    wiz: {},

    async init() {
        this.initTheme();
    I18n.apply();
    Auth.init();
    await this.loadServices();
    await this.loadSettings(); // أضف هذا
    this.renderServices();
    this.setupOTP();
    },

	settings: {}, // أضف هذا في أعلى App object

async loadSettings() {
        try {
            const { data } = await db.from('settings').select('*');
            if (data) data.forEach(s => this.settings[s.key] = s.value);
            
            const tc = this.settings.theme_color || 'signature';
            const tt = this.settings.theme_texture || 'noise';
            document.documentElement.setAttribute('data-theme-color', tc);
            document.documentElement.setAttribute('data-texture', tt);


            // تفعيل شريط الإعلانات
            const banner = document.getElementById('global-banner');
            if (banner) {
                if (this.settings.banner_active === 'true' && this.settings.banner_text) {
                    banner.className = `global-banner banner-${this.settings.banner_type || 'info'} active`;
                    banner.innerHTML = this.settings.banner_text;
                } else {
                    banner.className = 'global-banner';
                }
            }

            // تفعيل الصندوق الإعلاني الكبير (قبل الحجز)
            const bookAlert = document.getElementById('booking-alert-box');
            if (bookAlert) {
                if (this.settings.banner_active === 'true' && this.settings.banner_text) {
                    bookAlert.classList.add('active');
                    document.getElementById('booking-alert-text').innerHTML = this.settings.banner_text;
                } else {
                    bookAlert.classList.remove('active');
                }
            }

            if (!this.realtimeSetup) {
                this.realtimeSetup = true;
                db.channel('public:settings').on('postgres_changes', { event: '*', schema: 'public', table: 'settings' }, payload => {
                    if (payload.new && payload.new.key.includes('theme')) {
                        document.documentElement.setAttribute(payload.new.key === 'theme_color' ? 'data-theme-color' : 'data-texture', payload.new.value);
                    } else { App.loadSettings(); } // تحديث الإعلانات فوراً
                }).subscribe();

                db.channel('public:services').on('postgres_changes', { event: '*', schema: 'public', table: 'services' }, async payload => {
                    await App.loadServices();
                    App.renderServices();
                }).subscribe();
            }
        } catch(e) {}
    },

    // ====== AUTH CALLBACK ======
    onAuthChange(user) {
        const lb = document.getElementById('nav-login-btn');
        const um = document.getElementById('nav-user-menu');
        const un = document.getElementById('nav-user-name');
        if (user) {
            lb?.classList.add('hidden');
            um?.classList.remove('hidden');
            if (un) un.textContent = user.full_name || '';
        } else {
            lb?.classList.remove('hidden');
            um?.classList.add('hidden');
            if (un) un.textContent = '';
        }
    },

    // ====== THEME ======
    initTheme() {
        const s = localStorage.getItem('ency_theme');
        if (s) document.documentElement.setAttribute('data-theme', s);
        else if (window.matchMedia('(prefers-color-scheme: light)').matches) document.documentElement.setAttribute('data-theme', 'light');
    },
    toggleTheme() {
        const n = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
        document.documentElement.setAttribute('data-theme', n);
        localStorage.setItem('ency_theme', n);
    },

    // ====== AUTH UI ======
    switchAuthTab(mode) {
        const ti = document.getElementById('tab-signin'), tu = document.getElementById('tab-signup');
        const si = document.getElementById('auth-signin'), su = document.getElementById('auth-signup');
        const ht = document.getElementById('auth-header-text');
        if (mode === 'signin') {
            ti.classList.add('active'); tu.classList.remove('active');
            si.classList.remove('hidden'); su.classList.add('hidden');
            ht.innerHTML = `<h3 class="modal-title">${I18n.t('signInTitle')}</h3><p class="text-caption mt-1">${I18n.t('signInSub')}</p>`;
        } else {
            tu.classList.add('active'); ti.classList.remove('active');
            su.classList.remove('hidden'); si.classList.add('hidden');
            ht.innerHTML = `<h3 class="modal-title">${I18n.t('signUpTitle')}</h3><p class="text-caption mt-1">${I18n.t('signUpSub')}</p>`;
        }
    },

    // ====== SIGN IN ======
    async handleSignInSend() {
        const raw = document.getElementById('signin-phone').value.trim();
        if (!raw || raw.length < 7) { document.getElementById('signin-phone-wrap').classList.add('error'); return; }
        document.getElementById('signin-phone-wrap').classList.remove('error');

        const btn = document.getElementById('signin-send-btn');
        this.btnLoad(btn, true);

        const exists = await Auth.phoneExists(raw);
        if (!exists) {
            this.btnLoad(btn, false, I18n.t('sendCode'));
            this.toast(I18n.current === 'ar' ? 'الرقم غير مسجل. يرجى إنشاء حساب جديد أولاً.' : 'Number not registered. Please sign up first.', 'error');
            this.switchAuthTab('signup');
            document.getElementById('signup-phone').value = raw;
            return;
        }

        const r = await Auth.sendOTP(raw, 'signin-send-btn');
        this.btnLoad(btn, false, I18n.t('sendCode'));

        if (!r.ok) { this.toast(r.err, 'error'); return; }
        this.toast(I18n.t('otpSent'), 'success');

        document.getElementById('signin-phone-step').classList.add('hidden');
        document.getElementById('signin-otp-step').classList.remove('hidden');
        document.getElementById('signin-otp-phone').textContent = r.phone;
        document.querySelector('#signin-otp-inputs .otp-box').focus();
    },

    async handleSignInVerify() {
        const otp = this.getOTP('signin-otp-inputs');
        if (otp.length !== 6) return;

        const btn = document.getElementById('signin-verify-btn');
        this.btnLoad(btn, true);

        const r = await Auth.verifySignIn(otp);
        this.btnLoad(btn, false, I18n.t('verifyCode'));

        if (!r.ok) {
            if (r.err === 'no_account') {
                this.toast(I18n.current === 'ar' ? 'ما عندك حساب. أنشئي حساب جديد' : "No account found. Please sign up.", 'info');
                this.resetSignIn();
                this.switchAuthTab('signup');
                if (r.phone) document.getElementById('signup-phone').value = r.phone.replace('+971', '');
            } else {
                this.toast(r.err, 'error');
            }
            return;
        }
        this.closeModal('auth-modal');
        this.toast(I18n.t('welcomeBack'), 'success');
        this.resetSignIn();
    },

    resetSignIn() {
        document.getElementById('signin-phone-step').classList.remove('hidden');
        document.getElementById('signin-otp-step').classList.add('hidden');
        document.getElementById('signin-phone').value = '';
        this.clearOTP('signin-otp-inputs');
    },

    // ====== SIGN UP ======
    async handleSignUpSend() {
        const name = document.getElementById('signup-name').value.trim();
        const raw = document.getElementById('signup-phone').value.trim();

        let err = false;
        if (!name || name.length < 2) { document.getElementById('signup-name').classList.add('error'); err = true; }
        else document.getElementById('signup-name').classList.remove('error');
        if (!raw || raw.length < 7) { document.getElementById('signup-phone-wrap').classList.add('error'); err = true; }
        else document.getElementById('signup-phone-wrap').classList.remove('error');
        if (err) return;

        const exists = await Auth.phoneExists(raw);
        if (exists) {
            this.toast(I18n.current === 'ar' ? 'عندك حساب. سجلي دخول' : 'Account exists. Please sign in.', 'info');
            this.switchAuthTab('signin');
            document.getElementById('signin-phone').value = raw;
            return;
        }

        this.signUpCache = { name };
        const btn = document.getElementById('signup-send-btn');
        this.btnLoad(btn, true);

        const r = await Auth.sendOTP(raw, 'signup-send-btn');
        this.btnLoad(btn, false, I18n.t('sendCode'));

        if (!r.ok) { this.toast(r.err, 'error'); return; }
        this.toast(I18n.t('otpSent'), 'success');

        document.getElementById('signup-info-step').classList.add('hidden');
        document.getElementById('signup-otp-step').classList.remove('hidden');
        document.getElementById('signup-otp-phone').textContent = r.phone;
        document.querySelector('#signup-otp-inputs .otp-box').focus();
    },

    async handleSignUpVerify() {
        const otp = this.getOTP('signup-otp-inputs');
        if (otp.length !== 6) return;

        const btn = document.getElementById('signup-verify-btn');
        this.btnLoad(btn, true);

        const r = await Auth.verifySignUp(otp, this.signUpCache.name);
        this.btnLoad(btn, false, I18n.t('verifyCode'));

        if (!r.ok) { this.toast(r.err, 'error'); return; }
        this.closeModal('auth-modal');
        this.toast(I18n.t('welcome'), 'success');
        this.resetSignUp();
    },

    async verifySignUp(otp, name) {
        if (!this.confirmation) {
            return { ok: false, err: 'Send OTP first' };
        }

        try {
            const result = await this.confirmation.confirm(otp);
            const phone = result.user.phoneNumber;
            const uid = result.user.uid;

            const { data: existing } = await db.from('profiles').select('*').eq('phone', phone).single();

            if (existing) {
                this.saveUser(existing);
                return { ok: true, user: existing };
            }

            const { data: profile, error } = await db.from('profiles').insert({
                    id: uid,
                    phone: phone,
                    full_name: name || '',
                    role: 'customer',
                    created_at: new Date().toISOString(),
                    updated_at: new Date().toISOString()
                }).select().single();

            if (error) {
                console.error('Create profile error:', error);
                const { data: retry } = await db.from('profiles').select('*').eq('phone', phone).single();
                if (retry) {
                    this.saveUser(retry);
                    return { ok: true, user: retry };
                }
                return { ok: false, err: error.message };
            }

            this.saveUser(profile);
            return { ok: true, user: profile };
        } catch (e) {
            console.error('Verify signup error:', e);
            return { ok: false, err: this.errMsg(e.code) };
        }
    },

    resetSignUp() {
        document.getElementById('signup-info-step').classList.remove('hidden');
        document.getElementById('signup-otp-step').classList.add('hidden');
        document.getElementById('signup-name').value = '';
        document.getElementById('signup-phone').value = '';
        this.clearOTP('signup-otp-inputs');
    },

    signOut() {
        // رسالة التأكيد الفخمة بدلاً من المتصفح العادي
        const msg = I18n.current === 'ar' ? 'هل أنت متأكد من تسجيل الخروج؟' : 'Are you sure you want to log out?';
        
        CustomConfirm.show(msg, () => {
            // هذا الكود يتنفذ فقط إذا ضغط الزبون "تأكيد"
            Auth.logout();
            this.showView('home');
            this.toast(I18n.current === 'ar' ? 'تم تسجيل الخروج' : 'Logged out successfully', 'info');
        });
    },

    // ====== OTP HELPERS ======
    getOTP(id) { let v = ''; document.querySelectorAll(`#${id} .otp-box`).forEach(b => v += b.value); return v; },
    clearOTP(id) { document.querySelectorAll(`#${id} .otp-box`).forEach(b => b.value = ''); },

    setupOTP() {
        ['signin-otp-inputs', 'signup-otp-inputs'].forEach(id => {
            const boxes = document.querySelectorAll(`#${id} .otp-box`);
            boxes.forEach((box, i) => {
                box.addEventListener('input', e => {
                    const v = e.target.value.replace(/\D/g, '');
                    e.target.value = v;
                    if (v && i < boxes.length - 1) boxes[i + 1].focus();
                    if (v && i === boxes.length - 1) {
                        if (id.includes('signin')) this.handleSignInVerify();
                        else this.handleSignUpVerify();
                    }
                });
                box.addEventListener('keydown', e => {
                    if (e.key === 'Backspace' && !box.value && i > 0) boxes[i - 1].focus();
                });
                box.addEventListener('paste', e => {
                    e.preventDefault();
                    const p = (e.clipboardData.getData('text') || '').replace(/\D/g, '').slice(0, 6);
                    p.split('').forEach((c, idx) => { if (boxes[idx]) boxes[idx].value = c; });
                    if (p.length === 6) {
                        if (id.includes('signin')) this.handleSignInVerify();
                        else this.handleSignUpVerify();
                    }
                });
            });
        });
    },

    btnLoad(btn, loading, text) {
        if (loading) { btn.disabled = true; btn.innerHTML = '<div class="spinner" style="width:18px;height:18px;border-width:2px;"></div>'; }
        else { btn.disabled = false; btn.innerHTML = `<span>${text || ''}</span>`; }
    },

    // ====== DATA (uses `db` not `supabase`) ======
    async loadServices() {
        try {
            const { data } = await db.from('services').select('*').order('sort_order');
            if (data) this.services = data;
        } catch(e) { console.error('Load services error:', e); }
        const el = document.getElementById('stat-svc');
        if (el) el.textContent = this.services.filter(s => s.is_active).length || '0';
    },

    async loadSlots(svcId, date) {
        const { data } = await db.rpc('get_available_slots', { p_service_id: svcId, p_date: date });
        this.slots = data || [];
        return this.slots;
    },

    async loadBookings() {
        if (!Auth.isLoggedIn()) return [];
        const { data } = await db.from('bookings').select('*, services(name_en, name_ar)').eq('user_id', Auth.getId()).order('booking_date', { ascending: false });
        return data || [];
    },

    // ====== RENDER SERVICES ======
    renderServices() {
        const grid = document.getElementById('services-grid');
        if (!grid || !this.services.length) return;
        const l = I18n.current;
        const duration = this.settings.global_duration || 60;
        
        // مكتبة الأيقونات الفخمة المدمجة (Vectors)
        const icons = {
            'nail': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M14 6h-4a2 2 0 00-2 2v9a5 5 0 0010 0V8a2 2 0 00-2-2z"/><path d="M10 13h4"/></svg>',
            'sparkle': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M12 3v18m9-9H3m15.364-6.364l-12.728 12.728m0-12.728l12.728 12.728"/></svg>',
            'gem': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><polygon points="12 2 2 7 12 22 22 7 12 2"/></svg>',
            'drop': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M12 2.69l5.66 5.66a8 8 0 11-11.31 0z"/></svg>',
            'heart': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 000-7.78z"/></svg>',
            'circle': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="10"/></svg>',
            'square': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="4"/></svg>'
        };

        // الألوان الرايقة والفخمة (باستيل: وردي، أزرق، أصفر ذهبي، لؤلؤي، أخضر نعناعي)
        const colors = ['#D4A373', '#B56576', '#A0C4FF', '#E5989B', '#F4D06F', '#83C5BE'];
        
        grid.innerHTML = this.services.map((s, index) => {
            const nm = l === 'ar' ? s.name_ar : s.name_en;
            const ds = l === 'ar' ? s.description_ar : s.description_en;
            const iconKey = s.image_url && icons[s.image_url] ? s.image_url : 'sparkle';
            const color = colors[index % colors.length];
            const duration = this.settings.global_duration || 60;
            const isDisabled = !s.is_active;

            const overlay = isDisabled ? `
                <div class="service-disabled-overlay">
                    <div class="disabled-badge">🔒 غير متوفر حالياً</div>
                    ${s.disable_reason ? `<div class="disabled-reason">${s.disable_reason}</div>` : ''}
                    ${s.disable_eta ? `<div class="disabled-eta">⏱ ${s.disable_eta}</div>` : ''}
                </div>
            ` : '';

            return `<div class="service-option ${isDisabled ? 'disabled' : ''}" ${isDisabled ? '' : `onclick="App.startBooking('${s.id}')"`} style="margin-bottom:16px;">
                ${overlay}
                <div class="service-icon-box" style="background-color: ${color}15; color: ${color}; border: 1px solid ${color}40;">
                    <div style="width:32px; height:32px;">${icons[iconKey]}</div>
                </div>
                <div class="service-option-info">
                    <div class="service-option-name">${nm}</div>
                    <div class="service-option-desc">${ds}</div>
                </div>
                <div class="service-option-meta">
                    <div class="service-option-price">${s.price} ${I18n.t('aed')}</div>
                    <div class="service-option-dur">⏱ ${duration} ${I18n.t('minutes')}</div>
                </div>
            </div>`;
        }).join('');
    },

    // ====== VIEWS ======
    showView(v) {
        document.getElementById('view-home').classList.toggle('hidden', v !== 'home');
        document.getElementById('view-dashboard').classList.toggle('hidden', v !== 'dashboard');
        if (v === 'dashboard') this.renderDashboard();
        if (v === 'home') window.scrollTo({ top: 0, behavior: 'smooth' });
    },

    // ====== DASHBOARD ======
    async renderDashboard() {
        const list = document.getElementById('bookings-list');
        list.innerHTML = '<div class="loading-state"><div class="spinner"></div></div>';
        
        // فحص إذا كان محظور
        const { data: profile } = await db.from('profiles').select('is_blocked').eq('id', Auth.getId()).single();
        if (profile?.is_blocked) {
            list.innerHTML = `<div class="empty-state"><div style="font-size:3rem;margin-bottom:16px;">🚫</div><h3 style="color:var(--danger)">حسابك محظور</h3><p class="text-caption mt-2">يرجى التواصل مع إدارة إنسي صالون.</p></div>`;
            return;
        }

        const bookings = await this.loadBookings();
        const l = I18n.current;

        if (!bookings.length) {
            list.innerHTML = `<div class="empty-state"><div class="empty-state-icon">💅</div><p class="empty-state-text">${I18n.t('dashEmpty')}</p><button class="btn btn-outline mt-4" onclick="App.startBooking()">${I18n.t('heroCTA')}</button></div>`;
            return;
        }

        // الرسالة التوضيحية للزبون
        list.innerHTML = `
            <div style="background: var(--info-bg); color: var(--info); padding: 12px 16px; border-radius: 8px; margin-bottom: 16px; font-size: 0.8125rem; display: flex; align-items: center; gap: 10px; border: 1px solid rgba(59,130,246,0.2);">
                <span style="font-size: 1.2rem;">💡</span> 
                <span>${I18n.t('dashboardHint')}</span>
            </div>
        `;
        
        bookings.forEach(b => {
            const sn = l === 'ar' ? b.services.name_ar : b.services.name_en;
            const card = document.createElement('div');
            card.className = 'booking-card';
            card.style.cursor = 'pointer';
            card.style.position = 'relative'; 
            
            card.onclick = () => App.showBookingDetails(b, sn);
            
            card.innerHTML = `
                <div class="booking-card-info" style="padding-inline-end: 32px;">
                    <div class="booking-card-service" style="font-size: 1.05rem;">${sn}</div>
                    <div class="booking-card-time">📅 ${I18n.fmtDate(b.booking_date)} · ⏱ ${I18n.fmtTime(b.slot_time)}</div>
                    <div class="booking-card-actions mt-2">
                        <span class="status status-${b.status}">${I18n.t(b.status)}</span>
                        ${b.status !== 'canceled' ? `<span style="background: var(--gold-glow); color: var(--gold); padding: 4px 8px; border-radius: 4px; font-size: 0.75rem; font-weight: bold; letter-spacing: 1px;"># ${b.short_code || ''}</span>` : ''}
                    </div>
                </div>
                <div style="position: absolute; ${l === 'ar' ? 'left: 16px;' : 'right: 16px;'} top: 50%; transform: translateY(-50%); color: var(--gold); opacity: 0.6;">
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="${l === 'ar' ? '15 18 9 12 15 6' : '9 18 15 12 9 6'}"></polyline>
                    </svg>
                </div>`;
            list.appendChild(card);
        });
    },

    showBookingDetails(b, svcName) {
        const cc = ['pending', 'confirmed'].includes(b.status);
        const loc = this.settings.salon_location_url || '#';
        const msg = `
            <div style="background: var(--bg-elevated); border: 1px solid var(--border-gold); border-radius: 16px; padding: 24px 16px; margin-bottom: 20px; box-shadow: var(--shadow-sm);">
                <h3 style="color:var(--gold); font-size: 1.3rem; margin-bottom: 4px;">${svcName}</h3>
                <p class="text-caption" style="font-size: 0.9rem;">📅 ${I18n.fmtDate(b.booking_date)} · ⏱ ${I18n.fmtTime(b.slot_time)}</p>
                <div style="margin: 16px 0;"><span class="status status-${b.status}">${I18n.t(b.status)}</span></div>
                
                ${b.status !== 'canceled' ? `
                <div style="background: white; padding: 16px; border-radius: 12px; display: inline-block; margin: 10px auto; box-shadow: 0 4px 12px rgba(0,0,0,0.05);">
                    <div id="modal-qr-${b.id}"></div>
                </div>
                <div style="margin-top: 12px;">
                    <p class="text-caption" style="color: var(--text-muted); margin-bottom: 4px;">${I18n.t('quickCode')}</p>
                    <h2 style="letter-spacing: 6px; margin: 0; color: var(--text-primary); background: var(--bg-surface-hover); display: inline-block; padding: 8px 24px; border-radius: 8px; border: 1px dashed var(--border); font-family: monospace;">${b.short_code || '---'}</h2>
                </div>` : ''}
            </div>

            <div style="display: flex; gap: 8px; flex-direction: column;">
                <a href="${loc}" target="_blank" class="btn btn-outline btn-block">📍 ${I18n.t('getDirections')}</a>
                ${cc ? `<button class="btn btn-danger btn-block" onclick="App.cancelBooking('${b.id}'); CustomConfirm.cancel();">✕ ${I18n.t('cancelBooking')}</button>` : ''}
            </div>
        `;
        
        CustomConfirm.show(msg, null); 
        document.getElementById('custom-confirm-msg').innerHTML = msg;
        document.getElementById('custom-confirm-cancel').style.display = 'none'; 
        document.getElementById('custom-confirm-ok').textContent = I18n.t('closeBtn');

        if (b.status !== 'canceled') {
            setTimeout(() => {
                new QRCode(document.getElementById(`modal-qr-${b.id}`), { text: b.qr_token, width: 150, height: 150, colorDark: '#1A1A19', colorLight: '#FFFFFF' });
            }, 100);
        }
    },

    async cancelBooking(id) {
        if (!confirm(I18n.t('cancelConfirm'))) return;
        const { data } = await db.rpc('cancel_booking', { p_booking_id: id, p_actor_id: Auth.getId() });
        if (data?.success) { this.toast(I18n.t('toastCancel'), 'success'); this.renderDashboard(); }
        else this.toast(data?.error || I18n.t('toastError'), 'error');
    },

    // ====== BOOKING WIZARD ======
    startBooking(svcId) {
        if (!Auth.isLoggedIn()) { this.toast(I18n.t('toastLoginReq'), 'error'); this.openModal('auth-modal'); return; }
        this.wiz = { step: 1, svcId: svcId || null, svcName: '', svcPrice: 0, svcDur: 0, date: null, time: null, timeEnd: null, name: Auth.getName(), phone: Auth.getPhone(), phone2: '', qr: '', bookingId: '' };
        if (svcId) {
            const s = this.services.find(x => x.id === svcId);
            if (s) {
                this.wiz.svcName = I18n.current === 'ar' ? s.name_ar : s.name_en;
                this.wiz.svcPrice = s.price;
                this.wiz.svcDur = s.duration_minutes;
                this.wiz.step = 2;
            }
        }
        document.getElementById('wizard-overlay').classList.add('active');
        document.body.style.overflow = 'hidden';
        this.renderWiz();
    },

    closeWizard() { document.getElementById('wizard-overlay').classList.remove('active'); document.body.style.overflow = ''; },
    wizardBack() { if (this.wiz.step > 1 && this.wiz.step < 5) { this.wiz.step--; this.renderWiz(); } },

    renderWiz() {
        const c = document.getElementById('wizard-content');
        const bars = document.getElementById('wizard-steps-bar');
        const back = document.getElementById('wizard-back-btn');
        bars.innerHTML = '';
        for (let i = 1; i <= 5; i++) {
            const b = document.createElement('div');
            b.className = `wizard-step-bar${i < this.wiz.step ? ' completed' : ''}${i === this.wiz.step ? ' active' : ''}`;
            bars.appendChild(b);
        }
        back.classList.toggle('hidden', this.wiz.step <= 1 || this.wiz.step === 5);
        c.style.animation = 'none'; c.offsetHeight; c.style.animation = 'fadeSlideUp 0.4s var(--ease)';

        const w = this.wiz;
        const l = I18n.current;

        switch (w.step) {
            case 1:
            // 1. تجهيز التنبيه إذا كان مفعل في الإعدادات
            let alertHtml = '';
            if (this.settings.banner_active === 'true' && this.settings.banner_text) {
                alertHtml = `
                    <div class="wizard-alert-card">
                        <div class="wizard-alert-icon">✨</div>
                        <div class="wizard-alert-info">
                            <strong>${I18n.current === 'ar' ? 'ملاحظة هامة' : 'Important Note'}</strong>
                            <p>${this.settings.banner_text}</p>
                        </div>
                    </div>
                `;
            }

            const icons = {
                'nail': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M14 6h-4a2 2 0 00-2 2v9a5 5 0 0010 0V8a2 2 0 00-2-2z"/><path d="M10 13h4"/></svg>',
                'sparkle': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M12 3v18m9-9H3m15.364-6.364l-12.728 12.728m0-12.728l12.728 12.728"/></svg>',
                'gem': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><polygon points="12 2 2 7 12 22 22 7 12 2"/></svg>',
                'drop': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M12 2.69l5.66 5.66a8 8 0 11-11.31 0z"/></svg>',
                'heart': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 000-7.78z"/></svg>',
                'circle': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="10"/></svg>',
                'square': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="4"/></svg>'
            };
            const colors = ['#D4A373', '#B56576', '#A0C4FF', '#E5989B', '#F4D06F', '#83C5BE'];
            
            // 2. دمج التنبيه مع قائمة الخدمات
            c.innerHTML = `
                <h3 class="wizard-step-title">${I18n.t('step1Title')}</h3>
                <p class="wizard-step-subtitle">${I18n.t('step1Sub')}</p>
                ${alertHtml}
                ` +
                this.services.map((s, idx) => {
                    const n = l === 'ar' ? s.name_ar : s.name_en, d = l === 'ar' ? s.description_ar : s.description_en;
                    const iconKey = s.image_url && icons[s.image_url] ? s.image_url : 'sparkle';
                    const color = colors[idx % colors.length];
                    const duration = this.settings.global_duration || 60;
                    
                    // التحقق من حالة الخدمة (موقوفة أو نشطة)
                    const isDisabled = !s.is_active;
                    const overlay = isDisabled ? `
                        <div class="service-disabled-overlay" style="border-radius:12px;">
                            <div class="disabled-badge">🔒 ${I18n.current === 'ar' ? 'غير متوفر حالياً' : 'Currently Unavailable'}</div>
                            ${s.disable_reason ? `<div class="disabled-reason" style="font-size:0.8rem; margin-top:4px;">${s.disable_reason}</div>` : ''}
                        </div>
                    ` : '';

                    return `<div class="service-option ${w.svcId === s.id ? 'selected' : ''} ${isDisabled ? 'disabled' : ''}" ${isDisabled ? '' : `onclick="App.pickSvc('${s.id}')"`}>
                        ${overlay}
                        <div class="service-icon-box" style="background-color: ${color}15; color: ${color}; border: 1px solid ${color}40; width:56px; height:56px; border-radius:12px;">
                            <div style="width:26px; height:26px;">${icons[iconKey]}</div>
                        </div>
                        <div class="service-option-info">
                            <div class="service-option-name">${n}</div>
                            <div class="service-option-desc">${d}</div>
                        </div>
                        <div class="service-option-meta">
                            <div class="service-option-price">${s.price} ${I18n.t('aed')}</div>
                            <div class="service-option-dur">⏱ ${duration} ${I18n.t('minutes')}</div>
                        </div>
                    </div>`;
                }).join('');
            break;

            case 2:
                let dh = `<h3 class="wizard-step-title">${I18n.t('step2Title')}</h3><p class="wizard-step-subtitle">${I18n.t('step2Sub')}</p><div class="date-scroll">`;
                
                let datesToRender = [];
                const mode = App.settings.booking_mode || 'rolling';
                const blackout = (App.settings.blackout_dates || '').split(',').map(d => d.trim()).filter(d => d);
                const today = new Date();
                today.setHours(0,0,0,0);

                // 🛠️ دالة مساعدة جديدة لاستخراج التاريخ بصيغة محلية صحيحة لحل مشكلة فرق التوقيت
                const getLocalDateStr = (dateObj) => {
                    return dateObj.getFullYear() + '-' + String(dateObj.getMonth() + 1).padStart(2, '0') + '-' + String(dateObj.getDate()).padStart(2, '0');
                };

                if (mode === 'custom') {
                    const start = new Date(App.settings.custom_range_start || today);
                    const end = new Date(App.settings.custom_range_end || today);
                    start.setHours(0,0,0,0); end.setHours(23,59,59,999);
                    
                    if (start < today) start.setTime(today.getTime()); // منع عرض تواريخ قديمة
                    
                    let temp = new Date(start);
                    while(temp <= end && datesToRender.length < 60) {
                        const ds = getLocalDateStr(temp); // استخدام التوقيت المحلي
                        if (!blackout.includes(ds)) datesToRender.push(new Date(temp));
                        temp.setDate(temp.getDate() + 1);
                    }
                } else {
                    const daysAhead = parseInt(App.settings.booking_days_ahead) || 14;
                    for (let i = 0; i < daysAhead; i++) {
                        const d = new Date(today); d.setDate(d.getDate() + i);
                        const ds = getLocalDateStr(d); // استخدام التوقيت المحلي
                        if (!blackout.includes(ds)) datesToRender.push(d);
                    }
                }

                if (datesToRender.length === 0) {
                    dh += `<div class="empty-state" style="width:100%"><p class="empty-state-text">لا توجد تواريخ متاحة حالياً</p></div>`;
                } else {
                    datesToRender.forEach((d) => {
                        const ds = getLocalDateStr(d);
                        const isToday = ds === getLocalDateStr(new Date());
                        dh += `<div class="date-chip${w.date === ds ? ' selected' : ''}${isToday ? ' today' : ''}" onclick="App.pickDate('${ds}')"><span class="date-chip-day">${I18n.day(d.getDay())}</span><span class="date-chip-num">${d.getDate()}</span><span class="date-chip-month">${I18n.month(d.getMonth())}</span></div>`;
                    });
                }
                c.innerHTML = dh + '</div>';
                break;

            case 3:
                let th = `<h3 class="wizard-step-title">${I18n.t('step3Title')}</h3><p class="wizard-step-subtitle">${I18n.t('step3Sub')}</p>`;
                if (!this.slots.length) {
                    th += `<div class="empty-state"><div class="empty-state-icon">📅</div><p class="empty-state-text">${I18n.t('noSlots')}</p></div>`;
                } else {
                    th += '<div class="time-grid">';
                    this.slots.forEach(sl => {
                        const av = sl.available, rem = sl.capacity - sl.booked;
                        th += `<div class="time-slot${w.time === sl.slot_time ? ' selected' : ''}${!av ? ' disabled' : ''}" onclick="${av ? `App.pickTime('${sl.slot_time}','${sl.slot_end}')` : ''}"><div>${I18n.fmtTime(sl.slot_time)}</div><div class="time-slot-cap">${av ? `${rem} ${I18n.t('spotsLeft')}` : I18n.t('fullBooked')}</div></div>`;
                    });
                    th += '</div>';
                }
                c.innerHTML = th;
                break;

            case 4:
                c.innerHTML = `
                    <h3 class="wizard-step-title">${I18n.t('step4Title')}</h3>
                    <p class="wizard-step-subtitle">${I18n.t('step4Sub')}</p>
                    <div class="form-group"><label class="form-label">${I18n.t('fullName')}</label>
                        <div class="form-input-icon"><span class="icon"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/></svg></span>
                        <input type="text" id="wz-name" class="form-input" value="${w.name}" placeholder="${I18n.t('namePlaceholder')}"></div></div>
                    <div class="form-group"><label class="form-label">${I18n.t('phoneNumber')}</label>
                        <div class="phone-input-wrap"><div class="phone-prefix"><span class="phone-prefix-flag">🇦🇪</span><span>+971</span></div>
                        <input type="tel" id="wz-phone" class="phone-input-field" value="${w.phone.replace('+971', '')}" placeholder="50 123 4567" dir="ltr" inputmode="numeric"></div></div>
                    <div class="form-group"><label class="form-label">${I18n.t('secondaryPhone')}</label>
                        <div class="phone-input-wrap"><div class="phone-prefix"><span class="phone-prefix-flag">🇦🇪</span><span>+971</span></div>
                        <input type="tel" id="wz-phone2" class="phone-input-field" value="${w.phone2}" placeholder="55 987 6543" dir="ltr" inputmode="numeric"></div></div>
                    <div class="confirm-details">
                        <div class="confirm-row"><span class="confirm-row-label">${I18n.t('service')}</span><span class="confirm-row-value">${w.svcName}</span></div>
                        <div class="confirm-row"><span class="confirm-row-label">${I18n.t('date')}</span><span class="confirm-row-value">${I18n.fmtDate(w.date)}</span></div>
                        <div class="confirm-row"><span class="confirm-row-label">${I18n.t('time')}</span><span class="confirm-row-value">${I18n.fmtTime(w.time)}</span></div>
                        <div class="confirm-row"><span class="confirm-row-label">${I18n.t('price')}</span><span class="confirm-row-value text-gold">${w.svcPrice} ${I18n.t('aed')}</span></div>
                    </div>
                    <button class="btn btn-gold btn-block btn-lg mt-4" id="wz-confirm" onclick="App.submitBooking()"><span>${I18n.t('confirm')}</span></button>`;
                break;

            case 5:
                c.innerHTML = `<div class="confirmation">
                    <div class="confirm-icon">✓</div>
                    <h3 class="confirm-title">${I18n.t('confirmTitle')}</h3>
                    <p class="confirm-subtitle">${I18n.t('confirmSub')}</p>
                    
                    <div style="background: white; padding: 16px; border-radius: 12px; display: inline-block; margin: 0 auto; box-shadow: var(--shadow-sm);">
                        <div id="wiz-qr"></div>
                    </div>
                    <div style="margin-top: 12px;">
                        <p class="text-caption" style="color: var(--text-muted); margin-bottom: 4px;">${I18n.t('quickCode')}</p>
                        <h2 style="letter-spacing: 6px; margin: 0; color: var(--text-primary); background: var(--bg-surface-hover); display: inline-block; padding: 8px 24px; border-radius: 8px; border: 1px dashed var(--border); font-family: monospace;">${w.shortCode || '---'}</h2>
                    </div>
                    
                    <div class="screenshot-hint mt-4"><span>${I18n.t('screenshotHint')}</span></div>
                    
                    <div class="luxury-map-wrapper mt-4" style="height: 180px;">
                        <iframe src="https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3605.848474243834!2d56.35065122457043!3d25.342865177617547!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x3ef44f98da1f92e9%3A0x3c4e45b2d07a3f2f!2z2LXYp9mE2YjZhiDYotmG2LPZiiDZhNmE2LnZhtin2YrYqSDYqNin2YTYo9i42KfZgdix!5e0!3m2!1sar!2sae!4v1771937244653!5m2!1sar!2sae" height="100%" style="border:0;" allowfullscreen="" loading="lazy" referrerpolicy="no-referrer-when-downgrade"></iframe>
                    </div>
                    <a href="https://maps.app.goo.gl/UVvAZWYMD4hHtUmM7" target="_blank" class="btn btn-outline btn-block mt-3">📍 ${I18n.t('getDirections')}</a>
                    
                    <div style="display:flex;gap:12px;margin-top:24px;">
                        <button class="btn btn-outline" style="flex:1;" onclick="App.closeWizard();App.showView('home');">${I18n.t('goHome')}</button>
                        <button class="btn btn-gold" style="flex:1;" onclick="App.closeWizard();App.startBooking();">${I18n.t('bookAnother')}</button>
                    </div></div>`;
                setTimeout(() => {
                    const el = document.getElementById('wiz-qr');
                    if (el && w.qr) new QRCode(el, { text: w.qr, width: 160, height: 160, colorDark: '#1A1A19', colorLight: '#FFFFFF', correctLevel: QRCode.CorrectLevel.H });
                }, 100);
                break;
        }
        I18n.apply();
    },

    pickSvc(id) {
        const s = this.services.find(x => x.id === id);
        if (!s) return;
        this.wiz.svcId = id;
        this.wiz.svcName = I18n.current === 'ar' ? s.name_ar : s.name_en;
        this.wiz.svcPrice = s.price;
        this.wiz.svcDur = s.duration_minutes;
        this.wiz.step = 2;
        this.renderWiz();
    },

    async pickDate(ds) {
        this.wiz.date = ds;
        this.wiz.step = 3;
        document.getElementById('wizard-content').innerHTML = '<div class="loading-state"><div class="spinner"></div></div>';
        await this.loadSlots(this.wiz.svcId, ds);
        this.renderWiz();
    },

    pickTime(t, te) { this.wiz.time = t; this.wiz.timeEnd = te; this.wiz.step = 4; this.renderWiz(); },

    async submitBooking() {
        const nm = document.getElementById('wz-name').value.trim();
        const phRaw = document.getElementById('wz-phone').value.trim();
        const ph2Raw = document.getElementById('wz-phone2').value.trim();

        if (!nm || nm.length < 2) { document.getElementById('wz-name').classList.add('error'); return; }
        if (!phRaw || phRaw.length < 7) return;

        const ph = Auth.fmt(phRaw);
        const ph2 = ph2Raw ? Auth.fmt(ph2Raw) : null;
        this.wiz.name = nm;
        this.wiz.phone = ph;
        this.wiz.phone2 = ph2 || '';

        const btn = document.getElementById('wz-confirm');
        this.btnLoad(btn, true);

        const { data, error } = await db.rpc('create_booking', {
            p_user_id: Auth.getId(),
            p_service_id: this.wiz.svcId,
            p_date: this.wiz.date,
            p_slot_time: this.wiz.time,
            p_name: nm,
            p_phone: ph,
            p_phone2: ph2
        });

        if (error || !data?.success) {
            this.toast(data?.error || error?.message || I18n.t('toastError'), 'error');
            this.btnLoad(btn, false, I18n.t('confirm'));
            return;
        }

        this.wiz.qr = data.qr_token;
        this.wiz.shortCode = data.short_code;
        this.wiz.bookingId = data.booking_id;
        this.wiz.step = 5;
        this.renderWiz();
        this.toast(I18n.t('toastSuccess'), 'success');
    },

    // ====== UTILITIES ======
    reRender() { this.renderServices(); if (!document.getElementById('view-dashboard').classList.contains('hidden')) this.renderDashboard(); },
    openModal(id) { document.getElementById(id).classList.add('active'); document.body.style.overflow = 'hidden'; },
    closeModal(id) { document.getElementById(id).classList.remove('active'); document.body.style.overflow = ''; },

    toast(msg, type = 'success') {
        const c = document.getElementById('toast-container');
        const t = document.createElement('div');
        t.className = `toast toast-${type}`;
        t.innerHTML = `<span>${type === 'success' ? '✓' : type === 'error' ? '✕' : 'ℹ'}</span><span>${msg}</span>`;
        c.appendChild(t);
        setTimeout(() => t.remove(), 4200);
    }
};

document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
        document.querySelectorAll('.modal-overlay.active').forEach(m => App.closeModal(m.id));
        if (document.getElementById('wizard-overlay').classList.contains('active')) App.closeWizard();
    }
});

document.addEventListener('DOMContentLoaded', () => App.init());



