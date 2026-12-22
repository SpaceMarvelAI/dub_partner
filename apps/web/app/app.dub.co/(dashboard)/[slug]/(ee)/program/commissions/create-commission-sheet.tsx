import { constructRewardAmount } from "@/lib/api/sales/construct-reward-amount";
import { handleMoneyKeyDown } from "@/lib/form-utils";
import { mutatePrefix } from "@/lib/swr/mutate";
import { useApiMutation } from "@/lib/swr/use-api-mutation";
import useGroup from "@/lib/swr/use-group";
import usePartner from "@/lib/swr/use-partner";
import useRewards from "@/lib/swr/use-rewards";
import useWorkspace from "@/lib/swr/use-workspace";
import {
  createCommissionResponseSchema,
  createManualCommissionBodySchema,
} from "@/lib/zod/schemas/commissions";
import { CustomerSelector } from "@/ui/customers/customer-selector";
import { PartnerLinkSelector } from "@/ui/partners/partner-link-selector";
import { PartnerSelector } from "@/ui/partners/partner-selector";
import { Callout } from "@/ui/shared/callout";
import { X } from "@/ui/shared/icons";
import { MaxCharactersCounter } from "@/ui/shared/max-characters-counter";
import { Button, DatePicker, Sheet, ToggleGroup } from "@dub/ui";
import { cn, currencyFormatter, OG_AVATAR_URL } from "@dub/utils";
import { CommissionType } from "@prisma/client";
import { Info } from "lucide-react";
import { useParams } from "next/navigation";
import { Dispatch, ReactNode, SetStateAction, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import useSWR from "swr";
import { useDebounce } from "use-debounce";
import * as z from "zod/v4";

interface CreateCommissionSheetProps {
  setIsOpen: Dispatch<SetStateAction<boolean>>;
}

// Flatten the discriminated union for react-hook-form compatibility.
// The form renders all possible fields; onSubmit builds the correct variant.
type CreateCommissionBody = z.infer<typeof createManualCommissionBodySchema>;
type CustomBody = Extract<CreateCommissionBody, { type: "custom" }>;
type LeadBody = Extract<CreateCommissionBody, { type: "lead" }>;
type SaleBody = Extract<CreateCommissionBody, { type: "sale" }>;

type FormData = {
  partnerId: CustomBody["partnerId"];
  amount: CustomBody["amount"] | null;
  date: CustomBody["date"];
  description: CustomBody["description"];
  customerId: LeadBody["customerId"];
  linkId: LeadBody["linkId"];
  leadEventDate: LeadBody["leadEventDate"];
  saleAmount: SaleBody["saleAmount"];
  saleEventDate: SaleBody["saleEventDate"];
};

function CreateCommissionSheetContent({
  setIsOpen,
}: CreateCommissionSheetProps) {
  const { id: workspaceId, defaultProgramId } = useWorkspace();
  const [commissionType, setCommissionType] = useState<CommissionType>("sale");

  const params = useParams() as { partnerId?: string };

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
    control,
  } = useForm<FormData>({
    defaultValues: {
      partnerId: params.partnerId,
    },
  });

  const [partnerId, amount, linkId, customerId, saleAmount] = watch([
    "partnerId",
    "amount",
    "linkId",
    "customerId",
    "saleAmount",
  ]);
  const [saleEventDate, leadEventDate] = watch([
    "saleEventDate",
    "leadEventDate",
  ]);

  const { rewards } = useRewards();
  const hasLeadRewards = rewards?.some((reward) => reward.event === "lead");

  // Display only: the commission itself is resolved and calculated server-side
  const { partner } = usePartner({ partnerId: partnerId || null });
  const { group: fetchedGroup } = useGroup(
    { groupIdOrSlug: partner?.groupId ?? undefined },
    { keepPreviousData: false },
  );
  const group =
    fetchedGroup && fetchedGroup.id === partner?.groupId
      ? fetchedGroup
      : undefined;

  const reward =
    commissionType === "lead" ? group?.leadReward : group?.saleReward;

  // Conditional rewards depend on server-side context, so don't quote a rate
  const rewardRate = !reward
    ? null
    : Array.isArray(reward.modifiers) && reward.modifiers.length > 0
      ? "Varies by conditions"
      : constructRewardAmount(reward);

  const rewardSummary = !rewardRate
    ? null
    : reward?.event === "lead"
      ? `${rewardRate} per lead`
      : `${rewardRate} ${reward?.maxDuration === 0 ? "first sale" : "recurring"}`;

  const commissionTypeOptions = [
    { value: "sale", label: "Sale" },
    ...(hasLeadRewards ? [{ value: "lead", label: "Lead" }] : []),
    { value: "custom", label: "Custom" },
  ];

  // The server works out what will be created, with the same code that creates it
  const previewBody =
    workspaceId &&
    partnerId &&
    customerId &&
    commissionType !== "custom" &&
    (commissionType === "lead" || saleAmount)
      ? JSON.stringify({
          type: commissionType,
          partnerId,
          customerId,
          ...(commissionType === "sale"
            ? {
                amount: Math.round((saleAmount || 0) * 100),
                date: saleEventDate ?? null,
              }
            : { date: leadEventDate ?? null }),
        })
      : null;

  const [debouncedPreviewBody] = useDebounce(previewBody, 300);

  const { data: preview, error: previewError } = useSWR<{
    earnings: number;
    reason?: string;
  }>(
    debouncedPreviewBody && [
      `/api/commissions/preview?workspaceId=${workspaceId}`,
      debouncedPreviewBody,
    ],
    async ([url, body]: [string, string]) => {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
      });
      if (!res.ok) throw new Error("Failed to calculate the commission");
      return res.json();
    },
  );

  // never show an amount calculated for different inputs
  const previewIsCurrent = previewBody === debouncedPreviewBody;

  const { makeRequest, isSubmitting } =
    useApiMutation<z.infer<typeof createCommissionResponseSchema>>();

  const onSubmit = async (data: FormData) => {
    if (!workspaceId || !defaultProgramId || submitDisabledMessage) {
      toast.error(submitDisabledMessage || "Please fill all required fields.");
      return;
    }

    let body: Record<string, unknown>;

    if (commissionType === "custom") {
      body = {
        type: "custom",
        partnerId,
        amount: data.amount ? Math.round(data.amount * 100) : 0,
        date: data.date ? data.date.toISOString() : null,
        description: data.description || null,
      };
    } else if (commissionType === "lead") {
      body = {
        type: "lead",
        partnerId,
        customerId: data.customerId,
        linkId: data.linkId,
        leadEventDate: data.leadEventDate
          ? data.leadEventDate.toISOString()
          : null,
        description: data.description || null,
      };
    } else {
      body = {
        type: "sale",
        partnerId,
        customerId: data.customerId,
        linkId: data.linkId,
        saleAmount: data.saleAmount ? Math.round(data.saleAmount * 100) : null,
        saleEventDate: data.saleEventDate
          ? data.saleEventDate.toISOString()
          : null,
        description: data.description || null,
      };
    }

    await makeRequest("/api/commissions", {
      method: "POST",
      body,
      onSuccess: async ({ message }) => {
        toast.success(message);
        setIsOpen(false);
        await mutatePrefix("/api/commissions");
      },
    });
  };

  const submitDisabledMessage = (() => {
    if (!partnerId) {
      return "You need to select a partner first before you can create a commission.";
    }

    if (commissionType === "custom") {
      return !amount
        ? "You need to enter an amount for the commission."
        : undefined;
    }

    if (!linkId || !customerId) {
      return "You need to select a customer and a link first before you can create a commission.";
    }

    if (commissionType === "sale" && !saleAmount) {
      return "You need to enter a sale amount for the commission.";
    }

    return undefined;
  })();

  const partnerCard = partner && (
    <div className="flex items-center gap-3 rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-3">
      <img
        src={partner.image || `${OG_AVATAR_URL}${partner.name}`}
        alt=""
        className="size-8 shrink-0 rounded-full object-cover"
      />
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-neutral-900">
          {partner.name}
        </p>
        <p className="truncate text-[13px] text-neutral-500">
          {[group?.name, rewardSummary].filter(Boolean).join(" · ")}
        </p>
      </div>
    </div>
  );

  const dateField = (
    name: "date" | "saleEventDate" | "leadEventDate",
    label: string,
  ) => (
    <div>
      <p id={`${name}-label`} className={labelClassName}>
        {label}
      </p>
      <Controller
        name={name}
        control={control}
        render={({ field }) => (
          <DatePicker
            value={field.value ?? null}
            onChange={(date) => field.onChange(date ?? null)}
            placeholder="Today"
            aria-labelledby={`${name}-label`}
            className="mt-2 w-full"
          />
        )}
      />
    </div>
  );

  const amountField = (name: "amount" | "saleAmount", label: string) => (
    <div>
      <label htmlFor={name} className={labelClassName}>
        {label}
      </label>
      <div className="relative mt-2">
        <span className="absolute inset-y-0 left-0 flex items-center pl-3 text-sm text-neutral-400">
          $
        </span>
        <Controller
          name={name}
          control={control}
          rules={name === "amount" ? { required: true, min: 0 } : { min: 0 }}
          render={({ field }) => (
            <input
              {...field}
              id={name}
              type="number"
              step="any"
              onWheel={(e) => e.currentTarget.blur()}
              className={cn(
                inputClassName,
                "h-10 pl-7 pr-12",
                errors[name] &&
                  "border-red-600 focus:border-red-500 focus:ring-red-600",
              )}
              value={
                field.value == null || isNaN(field.value) ? "" : field.value
              }
              onChange={(e) => {
                const val = e.target.value;
                field.onChange(val === "" ? null : parseFloat(val));
              }}
              onKeyDown={name === "amount" ? handleMoneyKeyDown : undefined}
              placeholder="0.00"
            />
          )}
        />
        <span className="absolute inset-y-0 right-0 flex items-center pr-3 text-xs text-neutral-400">
          USD
        </span>
      </div>
    </div>
  );

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex h-full flex-col">
      <div className="sticky top-0 z-10 border-b border-neutral-200 bg-white">
        <div className="flex h-[76px] items-center justify-between px-8">
          <Sheet.Title className="text-xl font-semibold">
            Create commission
          </Sheet.Title>
          <Sheet.Close asChild>
            <Button
              variant="outline"
              aria-label="Close"
              icon={<X className="size-5" />}
              className="h-auto w-fit p-1"
            />
          </Sheet.Close>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        <div className="flex flex-col gap-6 p-8">
          {!params.partnerId && (
            <div>
              <p className={labelClassName}>Partner</p>
              <div className="mt-2">
                <PartnerSelector
                  selectedPartnerId={partnerId ?? null}
                  setSelectedPartnerId={(id) => {
                    setValue("partnerId", id);
                    // links belong to a single partner
                    if (id !== partnerId) setValue("linkId", null);
                  }}
                />
              </div>
            </div>
          )}

          {partnerCard}

          <div>
            <p className={labelClassName}>Commission type</p>
            <ToggleGroup
              className="mt-2 flex w-full items-center gap-1 rounded-xl border border-neutral-200 bg-neutral-100 p-1"
              optionClassName="h-8 flex items-center justify-center rounded-lg flex-1 text-sm normal-case"
              indicatorClassName="bg-white"
              options={commissionTypeOptions}
              selected={commissionType}
              selectAction={(id: CommissionType) => setCommissionType(id)}
            />
          </div>

          {commissionType === "custom" ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {amountField("amount", "Amount")}
              {dateField("date", "Date")}
            </div>
          ) : (
            <>
              <div>
                <p className={labelClassName}>Customer</p>
                <div className="mt-2">
                  <CustomerSelector
                    showEmail
                    selectedCustomerId={customerId ?? ""}
                    setSelectedCustomerId={(id) => {
                      setValue("customerId", id, { shouldDirty: true });
                    }}
                  />
                </div>
              </div>

              <div>
                <p className={labelClassName}>Link</p>
                <div className="mt-2">
                  <PartnerLinkSelector
                    selectedLinkId={linkId ?? null}
                    showDestinationUrl={false}
                    hideIcon
                    partnerId={partnerId}
                    setSelectedLinkId={(id) =>
                      setValue("linkId", id, { shouldDirty: true })
                    }
                    disabledTooltip={
                      !partnerId
                        ? "You need to select a partner first before you can select a link"
                        : undefined
                    }
                  />
                </div>
              </div>

              {commissionType === "lead" ? (
                dateField("leadEventDate", "Lead date")
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {amountField("saleAmount", "Sale amount")}
                  {dateField("saleEventDate", "Sale date")}
                </div>
              )}
            </>
          )}

          <div>
            <div className="flex items-center justify-between">
              <label htmlFor="description" className={labelClassName}>
                Notes
                <span className="ml-2 font-normal text-neutral-400">
                  Optional
                </span>
              </label>
              <MaxCharactersCounter
                name="description"
                maxLength={190}
                control={control}
              />
            </div>
            <textarea
              id="description"
              rows={3}
              maxLength={190}
              className={cn(
                inputClassName,
                "mt-2",
                errors.description &&
                  "border-red-600 focus:border-red-500 focus:ring-red-600",
              )}
              {...register("description", {
                setValueAs: (value) => (value === "" ? null : value),
              })}
            />
          </div>

          <dl className="flex flex-col gap-2 rounded-xl border border-neutral-200 bg-neutral-50 p-5 text-sm">
            {commissionType === "sale" && (
              <SummaryRow label="Sale amount">
                {currencyFormatter(Math.round((saleAmount || 0) * 100))}
              </SummaryRow>
            )}
            {commissionType !== "custom" && (
              <SummaryRow label="Reward">
                {rewardRate ?? (group ? "None" : "-")}
              </SummaryRow>
            )}
            <div
              className={cn(
                "flex items-center justify-between gap-4 font-semibold text-neutral-900",
                commissionType !== "custom" &&
                  "mt-2 border-t border-neutral-200 pt-4",
              )}
            >
              <dt>Commission</dt>
              <dd className="text-lg">
                {commissionType === "custom"
                  ? currencyFormatter(Math.round((amount || 0) * 100))
                  : previewIsCurrent && preview
                    ? currencyFormatter(preview.earnings)
                    : previewError
                      ? "Unavailable"
                      : "—"}
              </dd>
            </div>
          </dl>

          {commissionType !== "custom" &&
            previewIsCurrent &&
            preview?.reason && (
              <Callout variant="warn" size={2}>
                No commission will be created. {preview.reason}
              </Callout>
            )}

          <p className="flex items-center gap-2 text-[13px] text-neutral-500">
            <Info className="size-4 shrink-0" />
            {group && group.holdingPeriodDays > 0
              ? `Added as Pending and included in a payout after the ${group.holdingPeriodDays}-day holding period.`
              : "Added as Pending and included in the next payout."}
          </p>
        </div>
      </div>

      <div className="sticky bottom-0 z-10 border-t border-neutral-200 bg-white">
        <div className="flex items-center justify-end gap-2 px-8 py-4">
          <Button
            type="button"
            variant="secondary"
            onClick={() => setIsOpen(false)}
            text="Cancel"
            className="w-fit"
            disabled={isSubmitting}
          />

          <Button
            type="submit"
            variant="primary"
            text="Create commission"
            className="w-fit"
            loading={isSubmitting}
            disabledTooltip={submitDisabledMessage}
          />
        </div>
      </div>
    </form>
  );
}

const labelClassName = "block text-sm font-semibold text-neutral-900";

const inputClassName =
  "block w-full rounded-lg border-neutral-200 text-sm text-neutral-900 placeholder-neutral-400 focus:border-neutral-500 focus:outline-none focus:ring-neutral-500";

function SummaryRow({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <dt className="text-neutral-500">{label}</dt>
      <dd className="text-neutral-900">{children}</dd>
    </div>
  );
}

export function CreateCommissionSheet({
  isOpen,
  nested,
  ...rest
}: CreateCommissionSheetProps & {
  isOpen: boolean;
  nested?: boolean;
}) {
  return (
    <Sheet
      open={isOpen}
      onOpenChange={rest.setIsOpen}
      nested={nested}
      contentProps={{ className: "[--sheet-width:504px]" }}
    >
      <CreateCommissionSheetContent {...rest} />
    </Sheet>
  );
}

export function useCreateCommissionSheet(
  props: { nested?: boolean } & Omit<CreateCommissionSheetProps, "setIsOpen">,
) {
  const [isOpen, setIsOpen] = useState(false);

  return {
    createCommissionSheet: (
      <CreateCommissionSheet setIsOpen={setIsOpen} isOpen={isOpen} {...props} />
    ),
    setIsOpen,
  };
}
