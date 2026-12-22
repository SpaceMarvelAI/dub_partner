import { parseActionError } from "@/lib/actions/parse-action-errors";
import { invitePartnerAction } from "@/lib/actions/partners/invite-partner";
import useGroup from "@/lib/swr/use-group";
import usePartnerGroupDefaultLinks from "@/lib/swr/use-partner-group-default-links";
import useProgram from "@/lib/swr/use-program";
import useWorkspace from "@/lib/swr/use-workspace";
import { invitePartnerSchema } from "@/lib/zod/schemas/partners";
import { formatRewardDescription } from "@/ui/partners/format-reward-description";
import { GroupSelector } from "@/ui/partners/groups/group-selector";
import { X } from "@/ui/shared/icons";
import { Button, Sheet, Switch, useMediaQuery } from "@dub/ui";
import slugify from "@sindresorhus/slugify";
import { useAction } from "next-safe-action/hooks";
import { Dispatch, SetStateAction, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { ShortLinkInput } from "./invite-sheet-ui";

interface InvitePartnerSheetProps {
  setIsOpen: Dispatch<SetStateAction<boolean>>;
}

type InvitePartnerFormData = {
  name: string;
  email: string;
  username: string;
  groupId: string;
  message: string;
  sendInviteEmail: boolean;
};

const labelClassName = "block text-sm font-semibold text-neutral-900";
const inputClassName =
  "mt-2 block w-full rounded-lg border-neutral-300 text-neutral-900 placeholder-neutral-400 focus:border-neutral-500 focus:outline-none focus:ring-neutral-500 disabled:cursor-not-allowed disabled:bg-neutral-50 disabled:text-neutral-400 sm:text-sm";

function InvitePartnerSheetContent({ setIsOpen }: InvitePartnerSheetProps) {
  const { program } = useProgram();
  const { isMobile } = useMediaQuery();
  const { id: workspaceId } = useWorkspace();

  const {
    register,
    handleSubmit,
    formState: { isSubmitting },
    watch,
    setValue,
  } = useForm<InvitePartnerFormData>({
    defaultValues: {
      name: "",
      email: "",
      username: "",
      groupId: program?.defaultGroupId || "",
      message: "",
      sendInviteEmail: true,
    },
  });

  const [name, email, groupId, sendInviteEmail] = watch([
    "name",
    "email",
    "groupId",
    "sendInviteEmail",
  ]);

  const selectedGroupId = groupId || program?.defaultGroupId || "";

  const { group } = useGroup({ groupIdOrSlug: selectedGroupId });
  const { defaultLinks } = usePartnerGroupDefaultLinks(selectedGroupId);

  // No default links on the group means no link gets created, so hide the field
  const hasReferralLink = defaultLinks?.length !== 0;
  const linkDomain = defaultLinks?.[0]?.domain ?? program?.domain;

  const rewardSummary =
    group && group.id === selectedGroupId
      ? [
          group.saleReward,
          group.leadReward,
          group.clickReward,
          group.customReward,
          group.referralReward,
        ]
          .flatMap((reward) =>
            reward
              ? formatRewardDescription(reward, { includeEarnPrefix: false })
              : [],
          )
          .join(" · ")
      : "";

  const { executeAsync: invitePartner, isPending } = useAction(
    invitePartnerAction,
    {
      onSuccess: ({ input }) => {
        toast.success(
          input.sendInviteEmail === false
            ? "Partner invited without an email."
            : "Invitation sent to partner!",
        );
        setIsOpen(false);
      },
      onError({ error }) {
        toast.error(parseActionError(error, "Failed to invite partner"));
      },
    },
  );

  const onSubmit = async (data: InvitePartnerFormData) => {
    if (!workspaceId || !program?.id) {
      return;
    }

    const parsed = invitePartnerSchema.safeParse({
      workspaceId,
      email: data.email.trim().toLowerCase(),
      name: data.name.trim() || undefined,
      username: (hasReferralLink && data.username.trim()) || undefined,
      groupId: data.groupId || null,
      message: (data.sendInviteEmail && data.message.trim()) || undefined,
      sendInviteEmail: data.sendInviteEmail,
    });

    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message ?? "Invalid input");
      return;
    }

    await invitePartner(parsed.data);
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex h-full flex-col">
      <div className="sticky top-0 z-10 flex h-16 shrink-0 items-center justify-between border-b border-neutral-200 bg-white px-6">
        <Sheet.Title className="text-lg font-semibold">
          Invite partner
        </Sheet.Title>
        <Sheet.Close asChild>
          <button
            type="button"
            aria-label="Close"
            className="rounded-md p-1 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900"
          >
            <X className="size-5" />
          </button>
        </Sheet.Close>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto p-6">
        <div>
          <label htmlFor="name" className={labelClassName}>
            Name
          </label>
          <input
            {...register("name")}
            id="name"
            type="text"
            maxLength={100}
            autoComplete="off"
            autoFocus={!isMobile}
            placeholder="John Doe"
            className={inputClassName}
          />
        </div>

        <div>
          <label htmlFor="email" className={labelClassName}>
            Email
          </label>
          <input
            {...register("email")}
            id="email"
            type="email"
            required
            maxLength={100}
            autoComplete="off"
            placeholder="panic@thedis.co"
            className={inputClassName}
          />
        </div>

        <div>
          <span className={labelClassName}>Group</span>
          <div className="mt-2">
            <GroupSelector
              selectedGroupId={selectedGroupId || null}
              setSelectedGroupId={(id) =>
                setValue("groupId", id, { shouldDirty: true })
              }
            />
          </div>
          {rewardSummary && (
            <p className="mt-2 text-xs text-neutral-500">{rewardSummary}</p>
          )}
        </div>

        {hasReferralLink && (
          <div>
            <label htmlFor="username" className={labelClassName}>
              Referral link
            </label>
            <div className="mt-2">
              <ShortLinkInput
                domain={linkDomain ? `${linkDomain}/` : undefined}
                registration={register("username")}
                placeholder={slugify(name || email.split("@")[0]) || "johndoe"}
              />
            </div>
          </div>
        )}

        <div>
          <label htmlFor="message" className={labelClassName}>
            Message{" "}
            <span className="font-normal text-neutral-400">Optional</span>
          </label>
          <textarea
            {...register("message")}
            id="message"
            rows={4}
            maxLength={1000}
            disabled={!sendInviteEmail}
            placeholder="Add a personal note to the invite email"
            className={inputClassName}
          />
        </div>

        <div className="flex items-center justify-between gap-4 rounded-xl border border-neutral-200 bg-neutral-50 p-4">
          <label htmlFor="send-invite-email" className="cursor-pointer">
            <span className={labelClassName}>Send invite email</span>
            <span className="mt-1 block text-xs text-neutral-500">
              {sendInviteEmail
                ? `${name.trim() ? `${name.trim().split(/\s+/)[0]} gets` : "They get"} an email with a link to accept the invite.`
                : "No email is sent. You can resend the invite after 24 hours."}
            </span>
          </label>
          <Switch
            id="send-invite-email"
            checked={sendInviteEmail}
            fn={(checked: boolean) =>
              setValue("sendInviteEmail", checked, { shouldDirty: true })
            }
            trackDimensions="h-6 w-10 radix-state-checked:bg-neutral-900"
            thumbDimensions="size-5"
            thumbTranslate="translate-x-4"
          />
        </div>
      </div>

      <div className="sticky bottom-0 z-10 flex shrink-0 justify-end gap-2 border-t border-neutral-200 bg-white p-5">
        <Button
          type="button"
          variant="secondary"
          onClick={() => setIsOpen(false)}
          text="Cancel"
          className="w-fit"
          disabled={isPending}
        />
        <Button
          type="submit"
          variant="primary"
          text={sendInviteEmail ? "Send invite" : "Invite without email"}
          className="w-fit"
          loading={isPending || isSubmitting}
          disabled={isPending || isSubmitting}
        />
      </div>
    </form>
  );
}

export function InvitePartnerSheet({
  isOpen,
  ...rest
}: InvitePartnerSheetProps & {
  isOpen: boolean;
}) {
  return (
    <Sheet
      open={isOpen}
      onOpenChange={rest.setIsOpen}
      contentProps={{ className: "[--sheet-width:504px]" }}
    >
      <InvitePartnerSheetContent {...rest} />
    </Sheet>
  );
}

export function useInvitePartnerSheet() {
  const [isOpen, setIsOpen] = useState(false);

  return {
    invitePartnerSheet: (
      <InvitePartnerSheet setIsOpen={setIsOpen} isOpen={isOpen} />
    ),
    setIsOpen,
  };
}
