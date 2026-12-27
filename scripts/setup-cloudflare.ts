// One-time Cloudflare setup for the `qr` Pages project.
//
//   · ensures the `qr` Pages project exists (production branch: main)
//   · points qr.coobyk.com at the project's pages.dev subdomain with a proxied CNAME
//   · attaches qr.coobyk.com as a custom domain on the Pages project
//
// Usage:
//   CLOUDFLARE_API_TOKEN=... bun scripts/setup-cloudflare.ts [--account <id>] [--zone <id>] [--dry-run]
//
// The token needs Account → Cloudflare Pages: Edit, Zone → DNS: Edit and
// Zone → Zone: Read for the coobyk.com zone.

const API = "https://api.cloudflare.com/client/v4";
const PROJECT_NAME = "qr";
const PRODUCTION_BRANCH = "main";
const ZONE_NAME = "coobyk.com";
const HOSTNAME = "qr.coobyk.com";
const FALLBACK_PAGES_HOSTNAME = "qr.pages.dev";

interface CloudflareError {
  code: number;
  message: string;
}

interface CloudflareResponse<T> {
  success: boolean;
  errors: CloudflareError[];
  result: T;
}

interface PagesProject {
  name: string;
  subdomain?: string;
}

const token = process.env.CLOUDFLARE_API_TOKEN ?? "";
const dryRun = process.argv.includes("--dry-run");

function cliFlag(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

if (token.length === 0) {
  console.error("CLOUDFLARE_API_TOKEN is not set.");
  process.exit(1);
}

async function api<T>(path: string, init: RequestInit = {}): Promise<CloudflareResponse<T>> {
  const response = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      ...(init.headers ?? {}),
    },
  });

  return (await response.json()) as CloudflareResponse<T>;
}

function fail(action: string, response: CloudflareResponse<unknown>): never {
  const details = response.errors.map((error) => `${error.code}: ${error.message}`).join("; ");
  throw new Error(`${action} failed (${details || "no error details"})`);
}

async function resolveAccountId(): Promise<string> {
  const configured = cliFlag("--account") ?? process.env.CLOUDFLARE_ACCOUNT_ID ?? "";

  if (configured.length > 0) {
    return configured;
  }

  const accounts = await api<Array<{ id: string; name: string }>>("/accounts");

  if (!accounts.success) {
    fail("Looking up the account id", accounts);
  }

  const account = accounts.result[0];

  if (account === undefined) {
    throw new Error("The token has no accessible Cloudflare accounts. Pass --account <account-id>.");
  }

  console.log(`Account: ${account.name} (${account.id})`);
  return account.id;
}

async function ensurePagesProject(accountId: string): Promise<string> {
  const projectPath = `/accounts/${accountId}/pages/projects/${PROJECT_NAME}`;
  const existing = await api<PagesProject>(projectPath);

  if (existing.success) {
    const subdomain = existing.result.subdomain ?? FALLBACK_PAGES_HOSTNAME;
    console.log(`Pages project "${PROJECT_NAME}" already exists (${subdomain}).`);
    return subdomain;
  }

  if (dryRun) {
    console.log(`[dry-run] Would create Pages project "${PROJECT_NAME}".`);
    return FALLBACK_PAGES_HOSTNAME;
  }

  const created = await api<PagesProject>(`/accounts/${accountId}/pages/projects`, {
    method: "POST",
    body: JSON.stringify({ name: PROJECT_NAME, production_branch: PRODUCTION_BRANCH }),
  });

  if (!created.success) {
    fail(`Creating Pages project "${PROJECT_NAME}"`, created);
  }

  const subdomain = created.result.subdomain ?? FALLBACK_PAGES_HOSTNAME;
  console.log(`Created Pages project "${PROJECT_NAME}" (${subdomain}).`);
  return subdomain;
}

async function resolveZoneId(): Promise<string> {
  const configured = cliFlag("--zone") ?? process.env.CLOUDFLARE_ZONE_ID ?? "";

  if (configured.length > 0) {
    return configured;
  }

  const zones = await api<Array<{ id: string; name: string }>>(`/zones?name=${encodeURIComponent(ZONE_NAME)}`);

  if (!zones.success) {
    fail(`Looking up the ${ZONE_NAME} zone (the token needs Zone → Zone: Read)`, zones);
  }

  const zone = zones.result[0];

  if (zone === undefined) {
    throw new Error(`Zone ${ZONE_NAME} was not found. Pass --zone <zone-id>.`);
  }

  console.log(`Zone: ${zone.name} (${zone.id})`);
  return zone.id;
}

async function ensureDnsRecord(zoneId: string, pagesHostname: string): Promise<void> {
  const records = await api<Array<{ id: string; content: string; proxied: boolean }>>(
    `/zones/${zoneId}/dns_records?type=CNAME&name=${encodeURIComponent(HOSTNAME)}`,
  );

  if (!records.success) {
    fail(`Reading DNS records for ${HOSTNAME}`, records);
  }

  const existing = records.result[0];

  if (existing !== undefined) {
    if (existing.content === pagesHostname && existing.proxied) {
      console.log(`DNS: ${HOSTNAME} already CNAMEs to ${pagesHostname} (proxied).`);
      return;
    }

    if (dryRun) {
      console.log(`[dry-run] Would update the ${HOSTNAME} CNAME to ${pagesHostname} (proxied).`);
      return;
    }

    const updated = await api(`/zones/${zoneId}/dns_records/${existing.id}`, {
      method: "PATCH",
      body: JSON.stringify({ type: "CNAME", name: HOSTNAME, content: pagesHostname, proxied: true, ttl: 1 }),
    });

    if (!updated.success) {
      fail(`Updating the ${HOSTNAME} CNAME`, updated);
    }

    console.log(`Updated DNS: ${HOSTNAME} → ${pagesHostname} (proxied).`);
    return;
  }

  if (dryRun) {
    console.log(`[dry-run] Would create DNS CNAME ${HOSTNAME} → ${pagesHostname} (proxied).`);
    return;
  }

  const created = await api(`/zones/${zoneId}/dns_records`, {
    method: "POST",
    body: JSON.stringify({
      type: "CNAME",
      name: HOSTNAME,
      content: pagesHostname,
      proxied: true,
      ttl: 1,
      comment: `Cloudflare Pages project ${PROJECT_NAME}`,
    }),
  });

  if (!created.success) {
    fail(`Creating the ${HOSTNAME} CNAME`, created);
  }

  console.log(`Created DNS: ${HOSTNAME} → ${pagesHostname} (proxied).`);
}

async function ensureCustomDomain(accountId: string): Promise<void> {
  const domainsPath = `/accounts/${accountId}/pages/projects/${PROJECT_NAME}/domains`;
  const domains = await api<Array<{ name: string; status?: string }>>(domainsPath);

  if (!domains.success) {
    fail(`Listing custom domains for "${PROJECT_NAME}"`, domains);
  }

  const existing = domains.result.find((domain) => domain.name === HOSTNAME);

  if (existing !== undefined) {
    console.log(`Custom domain ${HOSTNAME} is already attached (status: ${existing.status ?? "unknown"}).`);
    return;
  }

  if (dryRun) {
    console.log(`[dry-run] Would attach ${HOSTNAME} to the "${PROJECT_NAME}" Pages project.`);
    return;
  }

  const attached = await api<{ name: string }>(domainsPath, {
    method: "POST",
    body: JSON.stringify({ name: HOSTNAME }),
  });

  if (!attached.success) {
    fail(`Attaching ${HOSTNAME} to the "${PROJECT_NAME}" Pages project`, attached);
  }

  console.log(`Attached custom domain ${HOSTNAME} to the "${PROJECT_NAME}" Pages project.`);
}

const accountId = await resolveAccountId();
const pagesHostname = await ensurePagesProject(accountId);
const zoneId = await resolveZoneId();
await ensureDnsRecord(zoneId, pagesHostname);
await ensureCustomDomain(accountId);
console.log("Cloudflare setup complete.");

export {};
