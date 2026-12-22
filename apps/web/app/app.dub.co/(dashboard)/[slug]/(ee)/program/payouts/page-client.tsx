"use client";

import { clientAccessCheck } from "@/lib/client-access-check";
import { usePayoutsCount } from "@/lib/swr/use-payouts-count";
import useWorkspace from "@/lib/swr/use-workspace";
import { PageContent } from "@/ui/layout/page-content";
import { PageWidthWrapper } from "@/ui/layout/page-width-wrapper";
import { useExportPayoutsModal } from "@/ui/modals/export-payouts-modal";
import { ConfirmPayoutsSheet } from "@/ui/partners/confirm-payouts-sheet";
import { Button, useKeyboardShortcut, useRouterStuff } from "@dub/ui";
import { currencyFormatter, pluralize } from "@dub/utils";
import { useState } from "react";
import { PayoutSelection, PayoutTable } from "./payout-table";

export function ProgramPayoutsPageClient() {
  const { role } = useWorkspace();
  const { queryParams, searchParamsObj } = useRouterStuff();
  const [selection, setSelection] = useState<PayoutSelection>({
    ids: [],
    amount: 0,
    all: false,
  });

  const permissionsError = clientAccessCheck({
    action: "payouts.write",
    role,
  }).error;

  const { payoutsCount: eligible } = usePayoutsCount({
    groupBy: "status",
    eligibility: "eligible",
    ignoreParams: true,
  });
  const { payoutsCount: eligibleOrAll } = usePayoutsCount({
    groupBy: "status",
    ignoreParams: true,
  });
  const allEligible = eligible?.find((p) => p.status === "pending");

  const status = searchParamsObj.status ?? "pending";
  const isPendingTab = status === "pending";
  const { setShowExportPayoutsModal, ExportPayoutsModal } =
    useExportPayoutsModal();
  const failed = eligibleOrAll?.find((p) => p.status === "failed")?.count ?? 0;
  const count = selection.all ? allEligible?.count ?? 0 : selection.ids.length;
  const amount = selection.all ? allEligible?.amount ?? 0 : selection.amount;

  const confirm = () => {
    if (permissionsError || !isPendingTab || count === 0) return;
    queryParams({
      set: {
        confirmPayouts: "true",
        ...(!selection.all && {
          selectedPayoutIds: selection.ids.join(","),
        }),
      },
      del: ["selectedPayoutId", "excludedPayoutIds"],
    });
  };

  useKeyboardShortcut("c", confirm);

  return (
    <PageContent
      title="Payouts"
      controls={
        isPendingTab ? (
          <Button
            text={
              count
                ? `Confirm ${count} ${pluralize("payout", count)} · ${currencyFormatter(amount)}`
                : "Confirm payouts"
            }
            className="h-9 w-fit rounded-lg px-4"
            onClick={confirm}
            disabled={count === 0}
            disabledTooltip={permissionsError || undefined}
          />
        ) : status === "failed" ? (
          <Button
            text={`Retry ${failed} ${pluralize("payout", failed)}`}
            className="h-9 w-fit rounded-lg px-4"
            disabledTooltip="Only partners can retry failed payouts, from their partner portal."
          />
        ) : (
          <Button
            variant="secondary"
            text="Export"
            className="h-9 w-fit rounded-lg px-4"
            onClick={() => setShowExportPayoutsModal(true)}
          />
        )
      }
    >
      <ConfirmPayoutsSheet />
      <ExportPayoutsModal />
      <PageWidthWrapper className="mb-10">
        <PayoutTable onSelectionChange={setSelection} />
      </PageWidthWrapper>
    </PageContent>
  );
}
