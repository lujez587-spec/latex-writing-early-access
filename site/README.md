# PaperHarbor landing site

PaperHarbor is a working name for a proposed LaTeX workspace. This directory contains a static English homepage and the article *Open-source Overleaf Alternatives in 2026 (Self-Hosted)*.

## Build and preview

Requires Node.js 22.9+ and Python 3 for this preview command. The build has no runtime dependencies.

```sh
npm run build
python3 -m http.server 8315 --directory dist
```

Open [the local homepage](http://localhost:8315/) and [the local guide](http://localhost:8315/overleaf-alternatives/). A static host can serve `dist/` with directory indexes. The full visible FAQ and its `FAQPage` JSON-LD share one source in `build.mjs`.

## Build configuration

Set values in your shell or copy `.env.example` to `.env` and edit it, then rebuild. Every value is optional. All configured values can be seen in the public build. Use public IDs and URLs.

| Variable | Purpose |
| --- | --- |
| `SITE_URL` | Final HTTPS origin. Enables absolute canonical and Open Graph URLs, sitemap generation, and a sitemap reference in `robots.txt`. |
| `FORMSPREE_ENDPOINT` | A Formspree form endpoint matching `https://formspree.io/f/<form-id>`. Enables waitlist sign-ups. |
| `UMAMI_SCRIPT_URL` and `UMAMI_WEBSITE_ID` | The HTTPS URL and website UUID in your Umami installation’s tracker snippet. Both are required to enable analytics. |
| `UMAMI_HOST_URL` | Optional HTTPS collector origin if it differs from the script origin. |
| `PAYMENT_LINK_SOLO` and `PAYMENT_LINK_TEAM` | Optional public HTTPS checkout links for a Solo or Team offer. Only configure links once the actual offers and terms match the published copy and you intend to accept payment. |

Awaiting Formspree keeps the form disabled. Plans with no checkout link show waitlist interest CTAs. Private is an inquiry via the waitlist with the Private plan preselected. The conditional integrations make no third-party calls in an unconfigured build. An enabled form supports native POST without JavaScript and uses AJAX for inline submission, success, and error states with JavaScript. Optional fonts are served locally under their included OFL license files.

Formspree and Umami integration references are available in the [Formspree AJAX docs](https://help.formspree.io/articles/building-your-form/submit-forms-with-javascript-ajax/) and [Umami tracker configuration docs](https://docs.umami.is/docs/tracker-configuration).

## Events

| Umami event | Trigger |
| --- | --- |
| `waitlist_submit` | The AJAX form receives a successful Formspree response. Sends the selected `plan` when present. |
| `pricing_click` | A visitor activates a Pricing navigation link or a pricing card CTA. Sends its `placement` and, for plan CTAs, the `plan`. |
| `payment_link_click` | A visitor opens a configured checkout link. Sends the `plan`. This measures clicks to checkout. |
| `article_read` | The viewport reaches the midpoint of the visible article body, once per document load. Sends the article `slug`. |

Custom tracking sends no submitted email address to Umami. Umami’s default pageviews can serve as the funnel denominator. No analytics script is loaded until configured.

## Local verification

- In the default build, verify the disabled form and its status, the five pricing cards, the guide links, the FAQ disclosures, and the absence of payment links.
- With locally intercepted Formspree and Umami requests, exercise pending, success, validation, retry, and rate-limit states. Check that analytics records only the expected events and that a configured checkout opens in a new tab.
- Before enabling external integrations publicly, verify the intended Formspree inbox, check the Umami dashboard from the deployed hostname, and validate the destination and terms for each real checkout link.
