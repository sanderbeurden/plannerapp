# MVP To-Do

## Deployment
- [x] Run the SPA and API on one Cloudflare Worker with D1.
- [x] Exercise authentication, tenant isolation and scheduling in the Workers runtime.
- [ ] Verify production email delivery to a controlled inbox after DNS activation.

## Frontend (React SPA)
- [x] Add router and protected routes
- [x] Build login page and session check
- [x] Build calendar page (day/week view)
- [x] Build appointment modal form
- [x] Build customers management page
- [x] Build services management page
- [x] Wire API client (fetch wrapper, error handling)
- [x] Convert UTC from API to local time for display
- [ ] Replace landing page placeholders (pricing, testimonials, demo copy) with real content

## QA / UX
- [x] Verify no overlapping appointments can be saved
- [ ] Verify UTC storage and local display are correct
- [ ] Handle empty states (no customers/services/appointments)
- [ ] Add basic loading and error states

## Launch
- [x] Document setup and run commands in README
- [x] Smoke test locally with seed data
- [x] Decide hosting target and deploy
