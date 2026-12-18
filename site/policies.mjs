import { mkdir, writeFile } from 'node:fs/promises';

const pages = {
  terms: {
    title: 'Terms of service',
    intro: 'PaperHarbor is a browser-based LaTeX editor. The editor, PDF compilation and downloads are free.',
    sections: [
      ['Who may use PaperHarbor', 'When you register or subscribe, you agree to these terms. You must be able to enter an agreement under the law where you live. If you are a minor, ask a parent or guardian to consent and take responsibility for the account where the law permits. If you act for an organization, you must have authority to accept these terms for it. Use an email address you control, protect your credentials and report unauthorized use to us.'],
      ['Your local library', 'Your browser compiles LaTeX and saves drafts on this device by default. Opening a paper does not send its contents to a remote compiler. A browser reset, private browsing session or storage cleanup can erase local copies. Export a copy before clearing site data or changing browsers.'],
      ['What Solo includes', 'Solo adds optional encrypted cloud backup for one person. It keeps the latest five backups. Each backup includes the papers and attachments in your local library, up to 16 MiB in total per backup. Collaborators cannot edit a shared copy through Solo.'],
      ['Starting a backup', 'Open Backups, save your backup key and choose Back up now. You can also enable automatic backups while the tab stays open. Keep your key somewhere you can reach from another device.'],
      ['Monthly subscription', 'Where checkout is available, sign in and verify your email to subscribe. Solo is offered at USD 7 per month and renews automatically each month. Review the final price, renewal and cancellation details shown at checkout before paying. By confirming a subscription, you authorize monthly charges to your selected payment method until you cancel renewal.'],
      ['Cancellation and refunds', 'Open Backups → Cloud backup → Manage subscription to cancel renewal in the buyer portal. Access continues through the paid period. To request a refund, select the charge in the portal. Each request is reviewed separately. For step-by-step instructions, see <a href="/refunds/">Cancellations and refunds</a>. Your statutory consumer rights still apply.'],
      ['Ownership and permitted use', 'You keep your rights to your writing and attachments. You give PaperHarbor permission to process your material only as needed to deliver the functions you choose. Upload only material you have permission to use. PaperHarbor and its licensors retain their rights in the software and branding. Third-party software remains subject to its own licenses.'],
      ['Compilation and AI', 'PaperHarbor compiles your LaTeX source into a PDF. The editor and Solo backup do not use generative AI to write text, produce AI-generated content or send your manuscripts to a model.'],
      ['Misuse and termination', 'Do not use the service for unlawful activity, infringe others’ rights, access another account without permission, bypass service limits or disrupt the service. We may restrict or terminate access to address a breach, an ongoing security risk or a legal requirement. Contact us if you believe we restricted your account in error. To close your account, export your work, cancel renewal in the buyer portal and email us to request deletion.'],
      ['Availability and liability', 'Keep an independent copy of important work. Where permitted by law, the service is provided as available, without a warranty of uninterrupted access or recovery of lost data. For liability that the law allows us to limit, our liability is limited to the minimum amount applicable law permits. No limit applies to liability that applicable law makes non-excludable or non-limitable.'],
      ['Changes and contact', 'We publish revised terms here with an updated date and will give notice of material changes where required. Contact hello@paperharbor.org about these terms, your account or a billing dispute. Our <a href="/privacy/">privacy policy</a> explains how we handle your information.']
    ]
  },
  privacy: {
    title: 'Privacy policy',
    intro: 'Your drafts stay in the browser until you choose to back them up or export them. Signing in on another device does not transfer your library.',
    sections: [
      ['Account and billing data', 'PaperHarbor stores your email address, email verification status and session records. For password sign-in we store a salted password verifier. A secure session cookie keeps you signed in for up to seven days. When you continue to checkout, we share your verified account email with Waffo Pancake to prefill the receipt address. You can change that address at checkout. Solo stays with the account you signed in to. We use a random buyer reference, subscription identifiers, payment status and the access end date to manage Solo.'],
      ['Google sign-in', 'If you choose Google, Google receives your sign-in request and shares an account identifier, email address and verification details with us. We use these details to create or find your account and store the identifier until the account is deleted. A temporary security cookie expires within ten minutes. We do not request access to Gmail, Drive or your documents. You can revoke access in your <a href="https://myaccount.google.com/connections">Google Account</a>. Contact us to remove your PaperHarbor account.'],
      ['What a backup contains', 'Your browser encrypts your papers and attachments before upload. PaperHarbor stores the encrypted backup with account-linked records such as its creation time, size and identifier. Your backup key stays with you. Resetting your password cannot recover it.'],
      ['Downloads and deletion', 'You can review, restore or delete saved backups from Backups. An exported .paperharbor library file contains readable documents. Store it somewhere private. People with access to this browser profile may also be able to read local drafts.'],
      ['Requests and support', 'If you join a waitlist or ask about a plan, we record your email, plan, date and stated interest, along with available referral, campaign and offer details. We use these to respond and understand demand. Optional in-editor feedback records your selected answer. Support correspondence includes the address and details you choose to send.'],
      ['Our providers', 'Cloudflare hosts the service and provides request processing, database storage, encrypted backup storage and site statistics. Network requests can expose information such as your IP address and browser to the host. Postmark receives your email address and message contents to deliver verification and account recovery codes. Waffo Pancake processes your card and billing details. PaperHarbor does not store full card numbers. We receive identifiers and payment, dispute or refund records needed to administer access and resolve billing questions. We do not sell your personal information.'],
      ['Usage information', 'We count visits and Solo offer interactions with a random browser code that rotates after 28 days. Our activity database stores a hash of this code separately from accounts. We exclude draft text, attachment names and email addresses from usage events.'],
      ['Referral sites', 'For up to 28 days, your browser remembers the first source from a campaign tag or referring website. We use a site name or broad category, never the referring page, its search terms or URL parameters. When you create an account, we keep this label with your account until deletion to count registrations and first purchases by source, including purchases on another device. The account record does not contain the browser code.'],
      ['Solo conversions', 'To learn which offer leads to a first payment, we send Waffo a random checkout reference. We temporarily match it with the offer and a short-lived analytics alias. This link expires after seven days and is cleared during subsequent billing activity. We retain the offer source and payment status with billing records.'],
      ['Analytics provider', 'PVUV.ai receives selected events, including offer views, clicks and confirmed first purchases, with random identifiers, device category, page, time, referral site and campaign information. We skip usage tracking and new referral collection when your browser sends Do Not Track or Global Privacy Control. We still process payments and keep necessary billing records. Hosting statistics are managed separately.'],
      ['How long information is kept', 'Drafts stay in your browser until removed. Account and waitlist records have no fixed automatic expiry. Contact us to request removal. Solo keeps the five most recent backups until replaced or deleted. Expiration of paid access pauses uploads and does not automatically erase existing backups. Physical cleanup can take longer than removal from the list. Detailed first-party journey events use a 35-day window, with deletion in batches on later visits. Aggregate statistics, support, billing and third-party records have separate retention periods driven by their purpose, provider policies and applicable recordkeeping requirements.'],
      ['Security and international processing', 'Account access controls, protected credentials and browser-side backup encryption help protect data. Anyone with access to your device or an exported library may be able to read your work. Providers may process information in countries other than yours. Applicable transfer and privacy requirements depend on the provider, location and processing involved.'],
      ['Your choices and rights', 'Email hello@paperharbor.org to request access, correction, deletion, a copy of your personal data or removal from the waitlist. You may also ask us to restrict processing, object to it or withdraw consent where applicable. We may need to verify your identity. Records needed for billing disputes or legal obligations may be retained. You can log out to end your session, delete backups in the editor and manage local storage in your browser. Export your work before clearing site data. You may contact your local privacy authority where applicable.'],
      ['Children and policy changes', 'A minor who requires parental consent under local law should use the service only with that consent. A parent or guardian can contact us to review or remove a child’s information. We publish updates on this page with the revision date and give further notice where required.']
    ]
  },
  refunds: {
    title: 'Cancellations and refunds',
    intro: 'You can cancel at any time. Canceling stops the next renewal. To request a refund for a past payment, select that charge in your billing portal.',
    sections: [
      ['Cancel a renewal', 'Sign in to the PaperHarbor account you used at checkout. Open Backups → Cloud backup → Manage subscription. In the buyer portal, cancel renewal and confirm your choice. Solo stays active through the paid period. Check the effective date shown for your subscription.'],
      ['Request a refund', 'In the buyer portal, select the relevant purchase and submit your request. Eligibility depends on the purchase terms and your consumer rights. A full refund of the current payment ends new uploads for that period. If you also want to stop future charges, cancel renewal separately.'],
      ['When Solo access ends', 'New cloud uploads pause. You can still sign in to retrieve or delete existing backups. To read or restore a backup, you need its key. Local editing, compiling and exporting remain available.'],
      ['If you need help', 'If your subscription has ended or the portal is unavailable, email <a href="mailto:hello@paperharbor.org">hello@paperharbor.org</a> from your account address to request a refund. Include the order reference so we can locate the charge. Keep your password, backup key and card details private.']
    ]
  }
};

const css = `
*{box-sizing:border-box}body{margin:0;color:#102346;background:#fff;font:1.05rem/1.65 system-ui,sans-serif}
header,main,footer{max-width:48rem;margin:auto;padding:1.3rem clamp(1rem,5vw,3rem)}
header{border-bottom:1px solid #dce4f0}.brand{display:inline-flex;gap:.5rem;align-items:center;font-weight:700;color:#102346;text-decoration:none}
main{padding-block:2.5rem}h1,h2{line-height:1.15;margin:0;font-family:Georgia,serif;font-weight:500}h1{font-size:clamp(2.4rem,7vw,3.7rem)}
h2{font-size:1.55rem;margin-top:2rem}p{margin:.65rem 0;color:#425270}.intro{font-size:1.2rem}
footer{border-top:1px solid #dce4f0}nav{display:flex;flex-wrap:wrap;gap:.3rem 1.1rem}a{color:#144fd7;text-underline-offset:.18em}
:root{color-scheme:light dark}a{transition:color var(--ph-fast) var(--ph-ease),text-decoration-color var(--ph-fast) var(--ph-ease)}
a:hover{text-decoration-thickness:.13em}a:focus-visible{outline:2px solid currentColor;outline-offset:4px}
@media(prefers-color-scheme:dark){body{background:#101927;color:#f3f6fc}header,footer{border-color:#334255}.brand{color:#f3f6fc}p{color:#c4d2e7}a{color:#94bcff}}
`;

export async function buildPolicies(dist, origin, motion='') {
  await mkdir(new URL('assets/', dist), { recursive: true });
  await writeFile(new URL('assets/policies.css', dist), css + motion);
  for (const [slug, page] of Object.entries(pages)) {
    const nav = Object.entries(pages).map(([path, { title }]) =>
      `<a href="/${path}/"${slug === path ? ' aria-current="page"' : ''}>${title}</a>`).join('\n');
    const sections = page.sections.map(([title, copy]) =>
      `<section><h2>${title}</h2><p>${copy}</p></section>`).join('\n');
    const canonical = origin ? `<link rel="canonical" href="${new URL('/' + slug + '/', origin).href}">` : '';
    const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'">
<title>${page.title} | PaperHarbor</title>${canonical}<link rel="stylesheet" href="/assets/policies.css"><link rel="icon" href="/assets/mark.svg"></head>
<body><header><a class="brand" href="/"><img src="/assets/mark.svg" alt="" width="39" height="36">PaperHarbor</a></header>
<main><h1>${page.title}</h1><p>${page===pages.privacy?'Version 1.4 · Effective <time datetime="2026-12-18">December 18, 2026</time>':'Version 1.0 · Effective <time datetime="2026-12-16">December 16, 2026</time>'}</p><p class="intro">${page.intro}</p>${sections}</main>
<footer><nav aria-label="Policies">${nav}</nav><p>Customer support · <!--email_off--><a href="mailto:hello@paperharbor.org">hello@paperharbor.org</a><!--/email_off--></p></footer></body></html>`;
    const directory = new URL(slug + '/', dist);
    await mkdir(directory, { recursive: true });
    await writeFile(new URL('index.html', directory), html);
  }
}
