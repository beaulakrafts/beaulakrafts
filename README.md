# BeaulaKrafts

The online shop for BeaulaKrafts, handmade soy candles and gifts from Hyderabad: https://beaulakrafts.com

## Technology

| Part | What is used |
|---|---|
| Website and admin | Next.js and React, in TypeScript |
| Styling | Tailwind CSS and `src/app/globals.css`, `src/app/admin/admin.css` |
| Hosting | Netlify, with scheduled functions |
| Database | PostgreSQL on Neon |
| Product photos | Cloudflare R2 |
| Payments | Razorpay |
| Order emails (sending) | Resend, from a send-only address |
| Contact email (receiving) | ImprovMX forwards contact@beaulakrafts.com to the shop's Gmail |
| Admin sign-in | Google, through Auth.js |
| Code | GitHub |

The shop and admin are custom-built, with no CMS or shop platform.

The admin photo editor runs in the browser. Crop, filters and sliders are our own code. The cream background also uses `onnxruntime-web` (MIT) and the IMG.LY `isnet-general-onnx` model (MIT), which the browser downloads from Hugging Face on first use. Photos are not sent to either.

Email works in two separate parts. Resend only sends the shop's emails (order updates, sign-in codes, owner alerts). ImprovMX only receives: the domain's MX and SPF records in Netlify DNS point to ImprovMX, which forwards mail for contact@ to Gmail. To test contact@, send from a different address, because Gmail hides mail forwarded back to the account that sent it.

## Folders

- `src/app`: pages, the admin area and the API
- `src/components`, `src/lib`: shared page parts and shop logic
- `public`: images and catalogue PDFs
- `migrations`: database changes, in order
- `netlify/functions`: scheduled jobs for expired orders and payment checks
- `tests`: automated checks

## Running it locally

Needs Node.js 22.12 or later. Copy `.env.example` to `.env.local`, fill it in, then:

```bash
npm install
npm run dev
```

Before a release, run `npm run lint`, `npx tsc --noEmit`, `npm run build` and the tests.

## Releasing

Pushing to `main` publishes the live site, and each publish uses Netlify credits. Group changes into one release. Back up the live database before applying migrations.
