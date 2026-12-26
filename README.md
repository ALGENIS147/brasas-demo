# Brasas Reservas

**A reservation and service-management system for hotel restaurants**, in daily use at **Brasas · Mixology Bar** in the **Wyndham Alltra Punta Cana** resort. It replaced the Excel sheet the team used to run the night.

**[▶ Try the live demo](https://algenis147.github.io/brasas-demo/)** · demo mode with fictitious data, nothing you do affects the real restaurant.

![Guest site on laptop and phone](docs/hero.jpg)

---

## What it does

Hotel guests book from a **QR code** in their room, with no account. The restaurant team runs the whole night from **one panel**: arrivals, tables, walk-ins, orders, the nightly close-out and reports for management.

### For the guest
- Editorial, bilingual (ES/EN) site with a 4-step booking flow: experience → time → details → confirm.
- Live availability per time slot, occasion and allergy notes, and add-to-calendar.
- "My booking": view, change or cancel using **booking code + room number**, with rate limiting.
- Downloadable confirmation (image / PDF) in the guest's language.

### For the restaurant team
- **Four restaurants in one system** (Brasas, Umi, Bella, Agave) with a restaurant switcher. Guest profiles are shared across the hotel.
- **Service view** focused on precision: who is arriving, who is late, allergies and celebrations in plain words.
- **Walk-in mode with a live table map:** free / reserved soon / occupied. It discounts the current slot's capacity so the restaurant is never oversold.
- **Table orders:** product search with prices (the wine list is preloaded). Orders are saved to the guest profile, so next time staff see "Ordered before: …".
- **Nightly close-out:** no-shows and late cancellations charged by policy, waivers with a required reason, certified nights.
- **Reports for management:** revenue recovered by policy, occupancy by slot, booking sources, comparison with the previous period, plus Excel / PDF / CSV export.
- **Everything editable by an admin:** restaurants, tables and zones, products and prices, schedules, capacities, rules, and the guest site texts and colors.
- Role-based access (Reception, Butler/Amaná, Admin) with per-restaurant permissions.

---

## Screenshots

| Service of the day | Walk-in with table map |
| --- | --- |
| ![Service view](docs/laptop-servicio.jpg) | ![Walk-in table map](docs/laptop-registro.jpg) |

| Reports for management | Tables by zone (admin) |
| --- | --- |
| ![Reports](docs/laptop-reportes.jpg) | ![Tables configuration](docs/laptop-config.jpg) |

**Guest booking flow**

![Booking flow](docs/laptop-reserva.jpg)

**On the phone:** guest site, booking and the reception panel

![Phone screens](docs/phones.jpg)

---

## How it's built

| Layer | Choice |
| --- | --- |
| Front end | Vanilla JavaScript single-page app: no framework, no build step, fast on hotel Wi-Fi. |
| Data & auth | **Supabase** (Postgres) with **Row Level Security**, staff accounts and realtime sync between devices. |
| Guest bookings | Server-side Postgres functions. The guest never reads the data table: rules for capacity, booking window, one booking per room per day, rates and rate limiting run in the database. |
| Hosting | **Cloudflare Workers** (static assets), split into two sites: a public one for the QR and a private one for staff, with security headers. |
| Tests | 100+ database checks running the full schema in an in-memory Postgres (PGlite), plus a Supabase simulator for end-to-end testing in the browser. |

### Engineering decisions worth mentioning
- **No overbooking under concurrency:** a short per-day lease around read → validate → write; tested with two clients booking at the same time.
- **Hotel time, not device time:** every rule uses Punta Cana time (UTC−4), and the service night ends at 5:00 AM, not at midnight.
- **Security by default:** staff permissions enforced by the database, guest lookups that never expose other guests, data sanitized on read, and sessions that close after 20 minutes of inactivity.
- **Built for real use:** keyboard and screen-reader friendly, 44 px touch targets, light and dark themes, and printable service sheets.

---

## About this repository

This repository is the **public demo build**: the full app running in demo mode with fictitious guests and reservations. The production code (database schema, Supabase integration, deployment scripts and tests) lives in a private repository.

Built by **Algenis E. Cedeño**.
