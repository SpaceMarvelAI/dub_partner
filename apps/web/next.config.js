const { withPlausibleProxy } = require("next-plausible");

// Suppress specific external package warnings
const originalConsoleWarn = console.warn;
console.warn = (...args) => {
  const message = args.join(" ");
  if (
    message.includes("Package mongodb can't be external") ||
    message.includes("Package pg can't be external") ||
    message.includes("Package sqlite3 can't be external") ||
    message.includes("Package typeorm can't be external") ||
    message.includes("matches serverExternalPackages") ||
    message.includes("Try to install it into the project directory")
  ) {
    return; // Suppress these warnings
  }
  originalConsoleWarn.apply(console, args);
};

// Brand hosts for redirects (DP-16.2). next.config.js is CommonJS and cannot
// import the TS brand constants, so mirror brand.ts defaults here.
const BRAND_DOMAIN = process.env.NEXT_PUBLIC_BRAND_DOMAIN || "dub.co";
const SHORT_DOMAIN = process.env.NEXT_PUBLIC_SHORT_DOMAIN || "dub.sh";

/** @type {import('next').NextConfig} */
module.exports = withPlausibleProxy({
  src: "https://plausible.io/js/pa-T9BPIqC3D0XQFZnP1vHfN.js",
  scriptPath: "/_proxy/plausible/script.js",
  apiPath: "/_proxy/plausible/event",
})({
  reactStrictMode: false,
  env: {
    // free .link domains are bought through Dynadot, so hide them without a key
    NEXT_PUBLIC_DOT_LINK_ENABLED: process.env.DYNADOT_API_KEY ? "true" : "",
  },
  transpilePackages: [
    "prettier",
    "shiki",
    "@dub/email",
    "@boxyhq/saml-jackson",
  ],
  outputFileTracingIncludes: {
    "/api/auth/saml/token": [
      "./node_modules/jose/**/*",
      "./node_modules/openid-client/**/*",
    ],
  },
  experimental: {
    optimizePackageImports: [
      "@dub/email",
      "@dub/ui",
      // Disabled: causes "Module not found: chunk-WKSJXYEU.mjs" on Vercel due to tsup's chunked output
      // "@dub/utils",
      "@team-plain/typescript-sdk",
    ],
    serverActions: {
      bodySizeLimit: "4mb",
    },
  },
  webpack: (config, { webpack, isServer }) => {
    if (isServer) {
      config.plugins.push(
        // mute errors for unused typeorm deps
        new webpack.IgnorePlugin({
          resourceRegExp:
            /(^@google-cloud\/spanner|^@mongodb-js\/zstd|^aws-crt|^aws4$|^pg-native$|^mongodb-client-encryption$|^@sap\/hana-client$|^@sap\/hana-client\/extension\/Stream$|^snappy$|^react-native-sqlite-storage$|^bson-ext$|^cardinal$|^kerberos$|^hdb-pool$|^sql.js$|^sqlite3$|^better-sqlite3$|^ioredis$|^typeorm-aurora-data-api-driver$|^pg-query-stream$|^oracledb$|^mysql$|^snappy\/package\.json$|^cloudflare:sockets$)/,
        }),
      );
    }

    config.module = {
      ...config.module,
      exprContextCritical: false,
    };

    return config;
  },
  images: {
    remotePatterns: [
      {
        hostname: process.env.NEXT_PUBLIC_ASSETS_URL
          ? new URL(process.env.NEXT_PUBLIC_ASSETS_URL).hostname
          : "assets.dub.co", // for static assets (brand-configurable)
      },
      // uploaded logos and avatars live in our own buckets. Listed here because
      // the Docker image is built once, without any environment's STORAGE_BASE_URL.
      { hostname: "spacemarvel-affiliate.s3.ap-south-1.amazonaws.com" },
      { hostname: "spacemarvel-affiliate-dev.s3.ap-south-1.amazonaws.com" },
      ...(process.env.STORAGE_BASE_URL
        ? [{ hostname: new URL(process.env.STORAGE_BASE_URL).hostname }]
        : []),
      {
        hostname: "dubassets.com", // for Dub's user generated images
      },
      {
        hostname: "dev.dubassets.com", // dev bucket
      },
      {
        hostname: "www.google.com",
      },
      {
        hostname: "avatar.vercel.sh",
      },
      {
        hostname: "faisalman.github.io",
      },
      {
        hostname: "api.dicebear.com",
      },
      {
        hostname: "pbs.twimg.com",
      },
      {
        hostname: "lh3.googleusercontent.com",
      },
      {
        hostname: "avatars.githubusercontent.com",
      },
      {
        hostname: "media.cleanshot.cloud", // only for staging purposes
      },
    ],
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          {
            key: "Referrer-Policy",
            value: "no-referrer-when-downgrade",
          },
          {
            key: "X-DNS-Prefetch-Control",
            value: "on",
          },
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
        ],
      },
      {
        source: "/embed/:path*",
        headers: [
          {
            key: "Content-Security-Policy",
            value: "frame-ancestors *",
          },
        ],
      },
    ];
  },
  async redirects() {
    return [
      {
        source: "/",
        has: [
          {
            type: "host",
            value: `app.${SHORT_DOMAIN}`,
          },
        ],
        destination: `https://app.${BRAND_DOMAIN}`,
        permanent: true,
        statusCode: 301,
      },
      {
        source: "/:path*",
        has: [
          {
            type: "host",
            value: `app.${SHORT_DOMAIN}`,
          },
        ],
        destination: `https://app.${BRAND_DOMAIN}/:path*`,
        permanent: true,
        statusCode: 301,
      },
      {
        source: "/",
        has: [
          {
            type: "host",
            value: `staging.${SHORT_DOMAIN}`,
          },
        ],
        destination: `https://${BRAND_DOMAIN}`,
        permanent: true,
        statusCode: 301,
      },
      {
        source: "/",
        has: [
          {
            type: "host",
            value: `preview.${SHORT_DOMAIN}`,
          },
        ],
        destination: `https://preview.${BRAND_DOMAIN}`,
        permanent: true,
        statusCode: 301,
      },
      {
        source: "/",
        has: [
          {
            type: "host",
            value: `admin.${SHORT_DOMAIN}`,
          },
        ],
        destination: `https://admin.${BRAND_DOMAIN}`,
        permanent: true,
        statusCode: 301,
      },
    ];
  },
  async rewrites() {
    return [
      // for dub proxy
      {
        source: "/_proxy/dub/script.js",
        destination: "https://www.dubcdn.com/analytics/script.js",
      },
      {
        source: "/_proxy/dub/track/:path*",
        destination: "https://api.dub.co/track/:path*",
      },
    ];
  },
});
