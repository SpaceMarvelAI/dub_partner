import { Metadata } from "next";
import {
  ASSETS_BASE_URL,
  BRAND_DESCRIPTION,
  BRAND_DOMAIN,
  BRAND_FAVICON_URL,
  BRAND_NAME,
  BRAND_TAGLINE,
  BRAND_TWITTER,
} from "../constants/brand";

export function constructMetadata({
  title,
  fullTitle,
  description = BRAND_DESCRIPTION,
  image = `${ASSETS_BASE_URL}/thumbnail.jpg`,
  video,
  icons = BRAND_FAVICON_URL
    ? [{ rel: "icon", url: BRAND_FAVICON_URL }]
    : [
    {
      rel: "apple-touch-icon",
      sizes: "32x32",
      url: `${ASSETS_BASE_URL}/favicons/apple-touch-icon.png`,
    },
    {
      rel: "icon",
      type: "image/png",
      sizes: "32x32",
      url: `${ASSETS_BASE_URL}/favicons/favicon-32x32.png`,
    },
    {
      rel: "icon",
      type: "image/png",
      sizes: "16x16",
      url: `${ASSETS_BASE_URL}/favicons/favicon-16x16.png`,
    },
  ],
  url,
  canonicalUrl,
  noIndex = false,
  manifest,
}: {
  title?: string;
  fullTitle?: string;
  description?: string;
  image?: string | null;
  video?: string | null;
  icons?: Metadata["icons"];
  url?: string;
  canonicalUrl?: string;
  noIndex?: boolean;
  manifest?: string | URL | null;
} = {}): Metadata {
  return {
    title:
      fullTitle ||
      (title ? `${title} | ${BRAND_NAME}` : `${BRAND_NAME} - ${BRAND_TAGLINE}`),
    description,
    openGraph: {
      title,
      description,
      ...(image && {
        images: image,
      }),
      url,
      ...(video && {
        videos: video,
      }),
    },
    twitter: {
      title,
      description,
      ...(image && {
        card: "summary_large_image",
        images: [image],
      }),
      ...(video && {
        player: video,
      }),
      creator: BRAND_TWITTER,
    },
    icons,
    metadataBase: new URL(`https://${BRAND_DOMAIN}`),
    ...((url || canonicalUrl) && {
      alternates: {
        canonical: url || canonicalUrl,
      },
    }),
    ...(noIndex && {
      robots: {
        index: false,
        follow: false,
      },
    }),
    ...(manifest && {
      manifest,
    }),
  };
}
