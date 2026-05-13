const Auth = {
    fbApp: null,
    fbAuth: null,
    recaptcha: null,
    confirmation: null,
    user: null,

    init() {
        if (!this.fbApp) {
            this.fbApp = firebase.initializeApp(firebaseConfig);
            this.fbAuth = firebase.auth();
        }
        this.fbAuth.languageCode = I18n.current === 'ar' ? 'ar' : 'en';
        this.loadSession();
    },
//عz
    loadSession() {
        try {
            const s = localStorage.getItem('ency_user');
            if (s) {
                this.user = JSON.parse(s);
                if (typeof App !== 'undefined' && App.onAuthChange) {
                    App.onAuthChange(this.user);
                }
            }
        } catch (e) {
            localStorage.removeItem('ency_user');
        }
    },

    saveUser(u) {
        this.user = u;
        localStorage.setItem('ency_user', JSON.stringify(u));
        if (typeof App !== 'undefined' && App.onAuthChange) {
            App.onAuthChange(u);
        }
    },

    logout() {
        this.user = null;
        localStorage.removeItem('ency_user');
        try { if (this.fbAuth) this.fbAuth.signOut(); } catch (e) {}
        if (typeof App !== 'undefined' && App.onAuthChange) {
            App.onAuthChange(null);
        }
    },

    fmt(raw) {
        if (!raw) return null;
        let p = raw.replace(/[^0-9]/g, '');
        if (p.startsWith('00971')) p = p.substring(5);
        else if (p.startsWith('971') && p.length > 9) p = p.substring(3);
        if (p.startsWith('0')) p = p.substring(1);
        if (p.length < 7 || p.length > 10) return null;
        return '+971' + p;
    },

    initRecaptcha(btnId) {
        try {
            if (this.recaptcha) {
                this.recaptcha.clear();
                this.recaptcha = null;
            }
        } catch (e) {}

        try {
            this.recaptcha = new firebase.auth.RecaptchaVerifier(btnId, {
                size: 'invisible',
                callback: function () {},
                'expired-callback': function () {}
            });
        } catch (e) {
            console.error('Recaptcha init error:', e);
        }
    },

    async sendOTP(phoneRaw, btnId) {
        const phone = this.fmt(phoneRaw);
        if (!phone) {
            return { ok: false, err: I18n.current === 'ar' ? 'رقم غير صالح' : 'Invalid phone number' };
        }

        try {
            this.initRecaptcha(btnId);

            if (!this.recaptcha) {
                return { ok: false, err: 'Recaptcha failed to initialize' };
            }

            this.confirmation = await this.fbAuth.signInWithPhoneNumber(phone, this.recaptcha);
            return { ok: true, phone: phone };
        } catch (e) {
            console.error('OTP Error:', e);

            try {
                if (this.recaptcha) {
                    this.recaptcha.clear();
                    this.recaptcha = null;
                }
            } catch (x) {}

            return { ok: false, err: this.errMsg(e.code) };
        }
    },

    async verifySignIn(otp) {
        if (!this.confirmation) {
            return { ok: false, err: 'Send OTP first' };
        }

        try {
            const result = await this.confirmation.confirm(otp);
            const phone = result.user.phoneNumber;

            const { data: profile, error } = await db
                .from('profiles')
                .select('*')
                .eq('phone', phone)
                .single();

            if (error || !profile) {
                await this.fbAuth.signOut();
                return { ok: false, err: 'no_account', phone: phone };
            }

            this.saveUser(profile);
            return { ok: true, user: profile };
        } catch (e) {
            console.error('Verify error:', e);
            return { ok: false, err: this.errMsg(e.code) };
        }
    },

    async verifySignUp(otp, name, dob) {
        if (!this.confirmation) {
            return { ok: false, err: 'Send OTP first' };
        }

        try {
            const result = await this.confirmation.confirm(otp);
            const phone = result.user.phoneNumber;
            const uid = result.user.uid;

            // Check if already exists
            const { data: existing } = await db
                .from('profiles')
                .select('*')
                .eq('phone', phone)
                .single();

            if (existing) {
                this.saveUser(existing);
                return { ok: true, user: existing };
            }

            // Create new profile
            const { data: profile, error } = await db
                .from('profiles')
                .insert({
                    id: uid,
                    phone: phone,
                    full_name: name || '',
                    date_of_birth: dob || null,
                    role: 'customer',
                    created_at: new Date().toISOString(),
                    updated_at: new Date().toISOString()
                })
                .select()
                .single();

            if (error) {
                console.error('Create profile error:', error);
                const { data: retry } = await db
                    .from('profiles')
                    .select('*')
                    .eq('phone', phone)
                    .single();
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

    async phoneExists(phoneRaw) {
        const phone = this.fmt(phoneRaw);
        if (!phone) return false;
        const { data } = await db
            .from('profiles')
            .select('id')
            .eq('phone', phone)
            .single();
        return !!data;
    },

    async verifyAdmin(otp) {
        if (!this.confirmation) {
            return { ok: false, err: 'Send OTP first' };
        }

        try {
            const result = await this.confirmation.confirm(otp);
            const phone = result.user.phoneNumber;

            const { data: profile } = await db
                .from('profiles')
                .select('*')
                .eq('phone', phone)
                .single();

            if (!profile || !['admin', 'super_admin'].includes(profile.role)) {
                await this.fbAuth.signOut();
                return { ok: false, err: 'access_denied' };
            }

            this.saveUser(profile);
            return { ok: true, user: profile };
        } catch (e) {
            console.error('Admin verify error:', e);
            return { ok: false, err: this.errMsg(e.code) };
        }
    },

    isLoggedIn() { return !!this.user; },
    isAdmin() { return this.user && ['admin', 'super_admin'].includes(this.user.role); },
    getId() { return this.user ? this.user.id : ''; },
    getPhone() { return this.user ? this.user.phone : ''; },
    getName() { return this.user ? (this.user.full_name || '') : ''; },

    errMsg(code) {
        const ar = I18n.current === 'ar';
        const msgs = {
            'auth/invalid-phone-number': ar ? 'رقم هاتف غير صالح' : 'Invalid phone number',
            'auth/too-many-requests': ar ? 'محاولات كثيرة. انتظري' : 'Too many attempts. Wait',
            'auth/invalid-verification-code': ar ? 'رمز غير صحيح' : 'Invalid code',
            'auth/code-expired': ar ? 'انتهت صلاحية الرمز' : 'Code expired',
            'auth/quota-exceeded': ar ? 'تجاوز الحد' : 'SMS quota exceeded',
            'auth/captcha-check-failed': ar ? 'فشل التحقق' : 'Captcha failed',
            'auth/internal-error': ar ? 'خطأ داخلي' : 'Internal error. Check Firebase settings',
            'auth/billing-not-enabled': ar ? 'فعّل خطة Blaze في Firebase' : 'Enable Blaze plan in Firebase Console',
            'auth/network-request-failed': ar ? 'مشكلة بالاتصال' : 'Network error',
        };
        return msgs[code] || (ar ? 'حدث خطأ: ' + (code || '') : 'Error: ' + (code || ''));
    }
};