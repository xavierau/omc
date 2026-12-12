import type { NextConfig } from "next";
import createNextIntlPlugin from 'next-intl/plugin';
import path from 'node:path';
import { bookingHeaderRules } from './src/app/b/booking-security-headers';
import { eats365CrmHostRewrites } from './src/app/api/integrations/eats365/crm-host-rewrites';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const nextConfig: NextConfig = {
  turbopack: {
    root: path.resolve(__dirname),
  },
  output: 'standalone',
  // BOOK-001 R7: no caching, no Referer, no indexing for tokenized booking links.
  async headers() {
    return bookingHeaderRules();
  },
  // EATS-001: bare Eats365 CRM paths, only on the hosts in EATS365_CRM_HOSTS.
  async rewrites() {
    return { beforeFiles: eats365CrmHostRewrites(process.env.EATS365_CRM_HOSTS), afterFiles: [], fallback: [] };
  },
};

export default withNextIntl(nextConfig);
