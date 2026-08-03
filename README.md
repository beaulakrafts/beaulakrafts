# Beaulakrafts website

A single-page product catalogue: a short header band, a searchable/filterable product grid,
and a footer with WhatsApp/Instagram/contact links — plus an admin panel (`/admin`) so products
can be added or edited from a browser, no code required.

Everything is placeholder content right now (fragrance names, prices, SVG product "photos").
Swap it out once real photos and copy are ready — see **"Replacing placeholder content"** below.

## Before you deploy — 2 things to replace

1. **WhatsApp number.** Search for `91XXXXXXXXXX` in `index.html` and `products.js` and replace
   all four occurrences with the real number (country code + number, digits only, no `+` or spaces).
2. **Instagram handle.** Search for `beaulakrafts` in the Instagram links in `index.html` if the
   real handle is different.

## Step 1: Put this on GitHub

1. Create a new repository (e.g. `beaulakrafts-site`) at github.com — keep it **public** (Netlify's
   free tier needs that for Git Gateway to work smoothly; the code itself has no secrets in it).
2. Upload every file and folder here into the repository root — `index.html` should sit directly
   in the root, not inside a subfolder.

## Step 2: Deploy on Netlify (not GitHub Pages)

This is the one place we're deliberately deviating from a plain GitHub Pages setup: the admin
panel (Decap CMS) needs to authenticate whoever logs in to edit the catalogue, and that requires
a small login backend. GitHub Pages can't run one — you'd have to stand up a separate OAuth
server yourself. Netlify has this built in for free, so we're using it instead.

1. Go to [app.netlify.com](https://app.netlify.com) and sign up (free plan is enough).
2. Click **Add new site → Import an existing project → GitHub**, and pick the repository.
3. Build settings: leave the build command blank and the publish directory as `/` (this is a
   static site, nothing to build). Click **Deploy**.
4. Netlify gives the site a URL like `https://random-name-123.netlify.app`. That's the live site.
   (You can rename it under **Site settings → General → Change site name**, or attach a real
   domain later under **Domain management**.)

## Step 3: Turn on the admin panel

1. In the Netlify dashboard for this site: **Site settings → Identity → Enable Identity**.
2. Under **Registration**, set it to **Invite only** (so random people can't sign up as an editor).
3. Scroll to **Services → Git Gateway → Enable Git Gateway**. This is what lets the admin panel
   save changes back to GitHub without needing a personal GitHub login or token.
4. Go to the **Identity** tab for the site and click **Invite users** — enter Beaula's email.
   She'll get an email with a link to set a password.
5. Visit `https://<your-site>.netlify.app/admin/` — that's the catalogue editor. Log in with the
   invited email, and the product list from `content/products.json` will be there to edit.

From here on, adding a candle means: open `/admin`, click **Products → Catalogue**, add an entry
to the list, fill in the fields, upload a photo, and publish. No GitHub, no code.

## Replacing placeholder content

- **Product photos:** the SVG illustrations in `/images` are stand-ins. Once real photos exist,
  either upload them straight through `/admin` (they'll land in `images/uploads/`), or replace
  the files in `/images` directly and update the `image` field for each product in
  `content/products.json`.
- **Tagline copy:** the one-line tagline under the logo (`index.html`, search for
  `page-header-tagline`) is written to be genuinely usable, but adjust freely once there's a
  settled brand voice.

## What's intentionally left out (next steps, not urgent)

- **Real checkout/payments.** Right now every "Enquire on WhatsApp" button just opens a
  pre-filled WhatsApp message — appropriate for a small, personally-fulfilled operation. If
  order volume grows, worth revisiting a proper cart (e.g. Shopify or Instamojo) rather than
  bolting payments onto this.
- **Live Instagram feed.** The Instagram section currently just links out to the profile.
  A live embedded feed needs Instagram's Graph API and a Meta developer app — more setup than
  is worth it before there's a real content backlog to show.
- **Custom domain.** Netlify supports this for free under Domain management, whenever a domain
  is bought.

## File structure

```
index.html            The single page: header band + product catalogue + footer
style.css              All styling
products.js             Fetches content/products.json and renders the catalogue
content/products.json   The product data — edited by hand or through /admin
admin/index.html         Decap CMS entry point
admin/config.yml         Decap CMS configuration (defines the catalogue editing form)
images/                 Placeholder SVG product photos and the logo mark
```
