import "dotenv-flow/config";

import { qstash } from "@/lib/cron";
import { crawlSitemapUrls } from "@/lib/sitemaps/import-tracked-sitemaps";
import { APP_DOMAIN_WITH_NGROK } from "@dub/utils";

const DOCS_SITEMAP_URL = "https://dub.co/docs/sitemap.xml";
const FLOW_CONTROL_KEY = "sync-docs-embeddings";

// script to trigger a sync of all docs/help articles
async function main() {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    throw new Error("CRON_SECRET is not set");
  }

  console.log(`Fetching sitemap from ${DOCS_SITEMAP_URL}...`);
  const { urls, hadErrors } = await crawlSitemapUrls(DOCS_SITEMAP_URL);

  if (hadErrors) {
    throw new Error(`Failed to fetch sitemap ${DOCS_SITEMAP_URL}`);
  }

  console.log(`Found ${urls.length} URLs to sync`);

  for (const url of urls) {
    const normalizedUrl = new URL(url).toString();

    const response = await qstash.publishJSON({
      // DP-2.4: was hardcoded to https://app.dub.co, which published this
      // fan-out — and our CRON_SECRET in the Authorization header — to Dub's
      // production app rather than ours. Every other publishJSON call site in
      // the codebase already builds its URL from APP_DOMAIN_WITH_NGROK.
      url: `${APP_DOMAIN_WITH_NGROK}/api/ai/sync-embeddings`,
      method: "POST",
      headers: { Authorization: `Bearer ${secret}` },
      body: { url: normalizedUrl },
      flowControl: {
        key: FLOW_CONTROL_KEY,
        rate: 1,
      },
    });

    console.log(
      `Queued sync for ${normalizedUrl} (messageId: ${response.messageId})`,
    );
  }

  console.log(`Queued ${urls.length} embedding sync jobs`);
}

main();
