# Database Migrations

Source of truth: `tooling/scripts/setup-appwrite.mjs` (idempotent). **Live DB pe apply karne se pehle explicit approval chahiye — is program me sirf repo schema badla gaya hai, production migrate nahi hua.**

## Changes in this program (pending live apply checklist)
- DB-01: `payments` + `refundId` varchar(100), `refundAmount` int; `subscriptions` + `planName` varchar(200).
- DB-05 compound indexes (setup script): progress(userId,courseId), notifications(userId,isRead), quiz_attempts(userId,quizId), lessons(courseId,order), modules(courseId,order), live_sessions(status,scheduledAt), blog_posts(isPublished,publishedAt), courses(enrollmentCount), forum_threads(lastReplyAt), standalone_resources(createdAt). Exact list setup script diff me check karo.
- AUTH-07 backfill note: rows jinke paas `courses.isPublished` missing hai unko explicit true/false set karna hoga (fail-closed predicate ki wajah se missing = unpublished).

## Pre-apply checklist
1. Appwrite console backup snapshot lo.
2. Staging/disposable project pe `npm run setup:appwrite` chalao, table/attribute/index counts verify karo (script partial schema pe bhi exit 0 karta hai — counts manually check karo).
3. Live apply ke baad: payments refund flow, subscription create, dashboard queries smoke test.
4. Rollback: attributes/indexes Appwrite me manually drop (script down-migration nahi banata).
