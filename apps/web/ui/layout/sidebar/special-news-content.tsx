import { ASSETS_BASE_URL } from "@dub/utils";
import { News } from "./news";

export function SpecialNewsContent() {
  return (
    <News
      articles={[
        {
          href: "https://dub.co/startups",
          title: "SpaceMarvel Startup Program 🚀",
          summary:
            "50% off our yearly Advanced plan – our biggest discount ever.",
          image: `${ASSETS_BASE_URL}/og/startups.jpg`,
        },
      ]}
    />
  );
}
