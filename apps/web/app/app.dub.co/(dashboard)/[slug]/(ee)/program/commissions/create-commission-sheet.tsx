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
import { StripeCustomerInvoiceSchema } from "@/lib/zod/schemas/customers";
import { CustomerSelector } from "@/ui/customers/customer-selector";
import { PartnerLinkSelector } from "@/ui/partners/partner-link-selector";
import { PartnerSelector } from "@/ui/partners/partner-selector";
import { Callout } from "@/ui/shared/callout";
import { X } from "@/ui/shared/icons";
import { MaxCharactersCounter } from "@/ui/shared/max-characters-counter";
import {
  Button,
  DatePicker,
  LoadingSpinner,
  Sheet,
  Switch,
  ToggleGroup,
} from "@dub/ui";
import {
  cn,
  currencyFormatter,
  formatDate,
  OG_AVATAR_URL,
  pluralize,
} from "@dub/utils";
import { CommissionType } from "@prisma/client";
import { Info } from "lucide-react";
import { useParams } from "next/navigation";
import { Dispatch, ReactNode, SetStateAction, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import useSWR from "swr";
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
  invoiceId: SaleBody["invoiceId"];
  productId: SaleBody["productId"];
};

type StripeInvoiceFromApi = z.infer<typeof StripeCustomerInvoiceSchema>;

async function fetcherStripeInvoices(url: string): Promise<{
  invoices: StripeInvoiceFromApi[];
  noStripeCustomerId?: boolean;
  message?: string;
}> {
  const res = await fetch(url);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 400 && body?.error?.message) {
      return {
        invoices: [],
        noStripeCustomerId: true,
        message: body.error.message,
      };
    }
    throw new Error(body?.error?.message ?? "Failed to load invoices");
  }
  return { invoices: Array.isArray(body) ? body : [] };
}

function CreateCommissionSheetContent({
  setIsOpen,
}: CreateCommissionSheetProps) {
  const { id: workspaceId, defaultProgramId, slug } = useWorkspace();
  const [importStripeInvoices, setImportStripeInvoices] = useState(false);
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

  // Fetch Stripe invoices when customer is selected and we're using existing events
  const {
    data: stripeInvoicesData,
    isLoading: isStripeInvoicesLoading,
    error: stripeInvoicesError,
  } = useSWR(
    customerId &&
      importStripeInvoices &&
      commissionType === "sale" &&
      workspaceId
      ? `/api/customers/${customerId}/stripe-invoices?workspaceId=${workspaceId}`
      : null,
    fetcherStripeInvoices,
  );

  const stripeInvoices = stripeInvoicesData?.invoices ?? [];
  const unimportedStripeInvoices = stripeInvoices.filter(
    (inv) => !inv.dubCommissionId,
  );
  const noStripeCustomerId = stripeInvoicesData?.noStripeCustomerId ?? false;
  const noStripeCustomerMessage = stripeInvoicesData?.message;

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
      };
    } else {
      body = {
        type: "sale",
        partnerId,
        customerId: data.customerId,
        linkId: data.linkId,
        importStripeInvoices,
        ...(importStripeInvoices
          ? {
              saleAmount: null,
              saleEventDate: null,
              invoiceId: null,
              productId: null,
            }
          : {
              saleAmount: data.saleAmount
                ? Math.round(data.saleAmount * 100)
                : null,
              saleEventDate: data.saleEventDate
                ? data.saleEventDate.toISOString()
                : null,
              invoiceId: data.invoiceId || null,
              productId: data.productId || null,
            }),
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

    if (commissionType === "sale") {
      if (importStripeInvoices) {
        if (isStripeInvoicesLoading) {
          return "Loading Stripe invoices...";
        }

        if (noStripeCustomerId) {
          return "This customer doesn't have a Stripe customer ID. Add one in the customer profile before proceeding.";
        }

        if (unimportedStripeInvoices.length === 0) {
          return "No unimported Stripe invoices found for this customer.";
        }
      } else if (!saleAmount) {
        return "You need to enter a sale amount for the commission.";
      }
    }

    return undefined;
  })();

  const isImporting = commissionType === "sale" && importStripeInvoices;

  const saleTotalCents = isImporting
    ? unimportedStripeInvoices.reduce((sum, inv) => sum + inv.amount, 0)
    : Math.round((saleAmount || 0) * 100);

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
                <>
                  {!importStripeInvoices && (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      {amountField("saleAmount", "Sale amount")}
                      {dateField("saleEventDate", "Sale date")}
                    </div>
                  )}

                  {/* Keeps the duplicate-commission protections reachable */}
                  <details className="group">
                    <summary className="cursor-pointer text-sm font-medium text-neutral-500 hover:text-neutral-800">
                      Advanced options
                    </summary>
                    <div className="mt-4 flex flex-col gap-4">
                      <label className="flex items-center gap-3 text-sm font-medium text-neutral-700">
                        <Switch
                          fn={setImportStripeInvoices}
                          checked={importStripeInvoices}
                        />
                        Import paid invoices from Stripe
                      </label>

                      {!importStripeInvoices && (
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                          {(
                            [
                              ["invoiceId", "Invoice ID"],
                              ["productId", "Product ID"],
                            ] as const
                          ).map(([name, label]) => (
                            <div key={name}>
                              <label htmlFor={name} className={labelClassName}>
                                {label}
                              </label>
                              <input
                                id={name}
                                type="text"
                                className={cn(inputClassName, "mt-2 h-10")}
                                {...register(name, {
                                  setValueAs: (value) => value || null,
                                })}
                              />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </details>

                  {importStripeInvoices && customerId && (
                    <div>
                      {isStripeInvoicesLoading ? (
                        <div className="flex h-40 items-center justify-center rounded-lg border border-neutral-200 bg-neutral-50/50">
                          <LoadingSpinner />
                        </div>
                      ) : noStripeCustomerId ? (
                        <Callout variant="warn" size={2}>
                          <p className="font-medium">No Stripe customer ID</p>
                          <p className="mt-1">
                            {noStripeCustomerMessage ??
                              "This customer doesn't have a Stripe customer ID. Add one in the customer profile to use paid Stripe invoices here."}
                          </p>
                          <a
                            href={`/${slug}/program/customers/${customerId}`}
                            target="_blank"
                            className="mt-2 inline-block font-medium underline hover:no-underline"
                          >
                            Open customer profile →
                          </a>
                        </Callout>
                      ) : stripeInvoicesError ? (
                        <Callout variant="error" size={2}>
                          Failed to load invoices. Try again.
                        </Callout>
                      ) : stripeInvoices.length === 0 ? (
                        <div className="flex h-24 flex-col items-center justify-center rounded-lg border border-neutral-200 bg-neutral-50/30 text-center">
                          <p className="text-sm font-medium text-neutral-600">
                            No paid invoices found
                          </p>
                          <p className="mt-0.5 text-xs text-neutral-500">
                            This customer has no paid invoices in Stripe.
                          </p>
                        </div>
                      ) : (
                        <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white shadow-sm">
                          <div className="border-b border-neutral-100 bg-neutral-50/80 px-3 py-2">
                            <p className="text-xs font-medium text-neutral-500">
                              Paid invoices ({stripeInvoices.length})
                            </p>
                          </div>
                          <div className="max-h-96 overflow-y-auto p-1.5">
                            {stripeInvoices.map((inv) => (
                              <div
                                key={inv.id}
                                className={cn(
                                  "flex items-center justify-between gap-3 rounded-md px-3 py-2.5",
                                  inv.dubCommissionId &&
                                    "bg-neutral-50/80 opacity-75",
                                )}
                              >
                                <div className="min-w-0 flex-1">
                                  <a
                                    href={`https://dashboard.stripe.com/invoices/${inv.id}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className={cn(
                                      "cursor-alias font-mono text-sm font-medium decoration-dotted underline-offset-2 hover:underline",
                                      inv.dubCommissionId
                                        ? "text-neutral-500"
                                        : "text-neutral-800",
                                    )}
                                  >
                                    {inv.id}
                                  </a>
                                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-neutral-500">
                                    {formatDate(inv.createdAt)}
                                    {inv.refunded ? (
                                      <span className="rounded-md bg-neutral-200/80 px-1.5 py-0.5 text-xs text-neutral-500">
                                        Refunded
                                      </span>
                                    ) : inv.dubCommissionId ? (
                                      <a
                                        href={`/${slug}/program/commissions?partnerId=${partnerId}&customerId=${customerId}`}
                                        target="_blank"
                                        className="rounded bg-neutral-200/80 px-1.5 py-0.5 text-neutral-500 hover:bg-neutral-200 hover:text-neutral-900"
                                      >
                                        Already imported
                                      </a>
                                    ) : null}
                                  </p>
                                </div>
                                <span
                                  className={cn(
                                    "shrink-0 text-sm font-medium",
                                    inv.dubCommissionId
                                      ? "text-neutral-500"
                                      : "text-neutral-700",
                                  )}
                                >
                                  {currencyFormatter(inv.amount)}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </>
          )}

          {/* The server only stores a description for custom commissions */}
          {commissionType === "custom" && (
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
          )}

          <dl className="flex flex-col gap-2 rounded-xl border border-neutral-200 bg-neutral-50 p-5 text-sm">
            {commissionType === "sale" && (
              <SummaryRow
                label={
                  isImporting
                    ? `Sale amount (${unimportedStripeInvoices.length} ${pluralize("invoice", unimportedStripeInvoices.length)})`
                    : "Sale amount"
                }
              >
                {currencyFormatter(saleTotalCents)}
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
              {/* Only a custom amount is exactly what gets created; sale/lead earnings depend on server-side rules */}
              {commissionType === "custom" ? (
                <dd className="text-lg">
                  {currencyFormatter(Math.round((amount || 0) * 100))}
                </dd>
              ) : (
                <dd className="font-medium text-neutral-500">
                  Calculated on creation
                </dd>
              )}
            </div>
          </dl>

          {commissionType !== "custom" && group && !reward && (
            <Callout variant="warn" size={2}>
              This partner's group has no {commissionType} reward, so no
              commission will be created.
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
            text={`Create commission${isImporting && unimportedStripeInvoices.length > 1 ? "s" : ""}`}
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
