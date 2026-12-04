# V3 navigation and people entry — batch 1

- One role-filtered business menu; desktop compact, native disclosure groups, local UI-only preferences, mobile menu and CSRF logout.
- Former admin dashboard redirects to school home; published announcements remain first and existing authorized reminder sources are retained. No data removed.
- Course/student management and teaching directory have one sidebar entry per role, with explicit reciprocal links. Original URLs and authorization remain. They have not been merged into one full table/controller.
- `/employee` reads only the authenticated user's own teacher and effective work policy; `/admin/hr` reads administrator-only existing pending and payroll reminder services. Existing forms are linked and grouped via section tabs, not duplicated.
- Employee list shows configured effective salary agreements by scope, not actual entitlement; future and retired versions are ignored; course monthly coverage is distinct. Filtering is before pagination. No compensation calculation rules changed.
- Existing personal clock endpoint remains usable (including teaching-only mode); actual-work-time capture, quick clock action, separate publication state, full role-specific HR tabs, global schedule and approval redesign, individual salary edit and history, and full per-view integration acceptance are pending. No exception to self-review introduced.
- No migrations, package dependencies, payment or attendance calculation changes. User must run real Express/Handlebars/MySQL verification including employee query filters. Browser fixture testing is not server-rendered integration.
