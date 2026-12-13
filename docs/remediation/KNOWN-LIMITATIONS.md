# Known Limitations (post-remediation bachi hui cheezein)

- **Live systems unverified:** Appwrite/Razorpay/Stream/Upstash live calls is program me test nahi hue (koi credentials/staging nahi). Build green ≠ runtime correct.
- **DB-03 deferred:** Dashboard fetch-all query pattern rework nahi hua (sirf logging/partial improvements). Scale se pehle karna hoga.
- **DB-02 partial:** Types align hue hain phantom columns ke liye; poora generated-types migration nahi hua, AnyRow hybrids baki hain.
- **PERF-03 deferred:** Decorative client JS lazy islands abhi nahi hue.
- **PAY-03 partial:** Webhook event persistence table nahi bani; ignored-transition logging + failed-recovery implemented hai. Poora event store + reconciliation job future hai.
- **ADM-12 deferred:** Admin controls (block/delete user, payouts, coupon edit, plan CRUD, notification targeting) Phase 5 program hain.
- **LMS-10 partial:** Comments pe server limits lagi hain; community pagination/edit-delete poora nahi hua.
- **LMS-11:** Paid notes publishing block hai jab tak purchase flow na bane (intentional, documented).
- **Minors/DPDP (21):** Product/legal decisions pending — code fixes se production launch ready claim nahi banta.
- **CSP:** `unsafe-inline` abhi bhi hai (nonce migration future).
- **Proxy during Appwrite outage:** fail-closed lockout intentional rehta hai.
