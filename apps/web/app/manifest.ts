import { ASSETS_BASE_URL, BRAND_NAME, BRAND_TAGLINE } from "@dub/utils";
import { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: BRAND_NAME,
    short_name: BRAND_NAME,
    description: `${BRAND_NAME} - ${BRAND_TAGLINE}`,
    start_url: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#ffffff",
    icons: [
      {
        src: `${ASSETS_BASE_URL}/favicons/android-chrome-192x192.png`,
        sizes: "192x192",
        type: "image/png",
        purpose: "maskable",
      },
      {
        src: `${ASSETS_BASE_URL}/favicons/android-chrome-512x512.png`,
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
