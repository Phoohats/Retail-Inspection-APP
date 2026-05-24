# Flowbuilt Tenant Template Workflow

## Goal

Header, footer, UI branding, PDF exports, Excel exports, and future emails must all read from one tenant-scoped source of truth:

`/tenants/{orgId}/config/branding`

The app has two tenant concepts for developer testing:

- **Data tenant**: where rooms, inspections, defects, photos, and audit logs are read/written.
- **Brand tenant**: which logo, header, footer, report title, and email template are rendered.

Normal users use the same tenant for both. Developers can use Shadow mode to render a client brand while writing test records into a sandbox tenant.

## Branding Schema

```js
{
  companyNameEn: "Anvinest Co.,Ltd",
  companyNameTh: "แอนวิเนสท์",
  subtitle: "Development Partners",
  reportTitle: "Inspection Report",
  footerText: "{companyNameEn} · {subtitle}",
  emailFooterHtml: "<p>{companyNameEn} · {subtitle}</p>",
  logoDataUrl: "data:image/png;base64,...",
  primary: "#2C7D7B",
  secondary: "#0D1D3D",
  gold: "#D4AF37"
}
```

Allowed template tokens:

- `{companyNameEn}`
- `{companyNameTh}`
- `{subtitle}`
- `{appName}`
- `{reportTitle}`
- `{organizationId}`
- `{activeOrganizationId}`
- `{documentId}`
- `{page}`
- `{pages}`
- `{generatedAt}`

## Implementation Contract

Use `window.AnvBranding.read()` to get tenant branding.

Use `window.AnvBranding.renderTemplate(template, context)` to render all footer/header text. Do not concatenate footer strings directly in PDF, Excel, email, or UI code.

Example:

```js
const brand = window.AnvBranding.read();
const ctx = window.AnvBranding.templateContext(brand, {
  documentId: inspection.id,
  page: currentPage,
  pages: pageCount
});
const footer = window.AnvBranding.renderTemplate(brand.footerText, ctx);
```

## Where It Is Used

- UI theme: `assets/js/anvinest-branding.js`
- PDF report: `src/print/pdfDocDef.js`
- Excel export: `inspect.html` `exportThisInspection()`
- Future emails: render `brand.emailFooterHtml` on the server with the same token replacement rules.

## Email Developer Workflow

1. Add or update the client brand in Manager > Brand Settings.
2. Keep email header and footer tokenized, never hard-code a company name.
3. For backend emails, fetch `/tenants/{orgId}/config/branding` first.
4. Render `emailFooterHtml` with the same context used by the email body.
5. Send a preview for at least two tenants before production release.

## Tenant Isolation Rules

All tenant data must have a non-empty `organizationId`. Reads and writes must include one of these protections:

- Firestore rules: `sameOrg(resource.data)` and `requestOrgMatches()`
- Cloud Functions: derive tenant from verified custom claims, not request body
- Client queries: always apply `where("organizationId", "==", activeOrgId)`

Run:

```powershell
npm run check:rules
npm run check:functions
npm run audit:tenants -- --org=org_anvinest --project=retail-inspection-app-9783d
```

## Shadow Testing Workflow

In `manager.html`, developer users can click:

- **Use**: data tenant = brand tenant. Useful for real client review.
- **Shadow**: brand tenant = selected client, data tenant = developer sandbox. Useful for print/export/sign-off testing without polluting client data.

Production guidance:

- Never use the client tenant as the data tenant for fake records.
- Keep developer test rooms named with a clear prefix like `DEV-` or `SANDBOX-`.
- Audit before demo and before deploy with `npm run audit:tenants`.

## Migration Workflow

Existing unassigned sandbox records should be assigned to Anvinest:

```powershell
node scripts/migrate-add-orgid.js --org=org_anvinest --dry-run
node scripts/migrate-add-orgid.js --org=org_anvinest
```

The script skips every record that already has a non-empty `organizationId`.

Use `--overwrite` only after a backup and only when deliberately moving records between tenant buckets.
