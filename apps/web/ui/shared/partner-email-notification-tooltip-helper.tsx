import { Tooltip } from "@dub/ui";
import { BRAND_PARTNERS_URL } from "@dub/utils";

export const PartnerEmailNotificationTooltipHelper = ({
  text = "notified via email",
}: {
  text?: string;
}) => {
  return (
    <Tooltip
      content={`Only partners who have previously created an account on [the partner portal](${BRAND_PARTNERS_URL}) will receive an email notification.`}
    >
      <span className="cursor-help underline decoration-dotted underline-offset-2">
        {text}
      </span>
    </Tooltip>
  );
};
