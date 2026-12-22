import { bulkInvitePartnersAction } from "@/lib/actions/partners/bulk-invite-partners";
import {
  MAX_PARTNERS_INVITES_PER_REQUEST,
  PROGRAM_IMPORT_SOURCES,
} from "@/lib/constants/program";
import { mutatePrefix } from "@/lib/swr/mutate";
import useGroups from "@/lib/swr/use-groups";
import useProgram from "@/lib/swr/use-program";
import useWorkspace from "@/lib/swr/use-workspace";
import { X } from "@/ui/shared/icons";
import { Button, FileUpload, Modal, useRouterStuff } from "@dub/ui";
import { pluralize } from "@dub/utils";
import { ChevronRight, FileText, Upload } from "lucide-react";
import { useAction } from "next-safe-action/hooks";
import Papa from "papaparse";
import {
  Dispatch,
  SetStateAction,
  useCallback,
  useMemo,
  useState,
} from "react";
import { toast } from "sonner";
import * as z from "zod/v4";
import { useImportModalParam } from "./use-import-modal-param";

// The other platforms are tucked behind "More platforms"
const PRIMARY_SOURCE_IDS = ["rewardful", "partnerstack", "firstpromoter"];

type CsvRow = { email: string; group: string };

function ImportPartnersModal({
  showImportPartnersModal,
  setShowImportPartnersModal,
}: {
  showImportPartnersModal: boolean;
  setShowImportPartnersModal: Dispatch<SetStateAction<boolean>>;
}) {
  const { queryParams } = useRouterStuff();

  return (
    <Modal
      showModal={showImportPartnersModal}
      setShowModal={setShowImportPartnersModal}
      className="max-h-[95dvh] max-w-[540px]"
      onClose={() => queryParams({ del: "import" })}
    >
      {/* Content is a child so its state resets every time the modal closes */}
      <ImportPartnersContent
        onClose={() => {
          setShowImportPartnersModal(false);
          queryParams({ del: "import" });
        }}
      />
    </Modal>
  );
}

function ImportPartnersContent({ onClose }: { onClose: () => void }) {
  const { queryParams } = useRouterStuff();
  const { id: workspaceId } = useWorkspace();
  const { program } = useProgram();
  const { groups } = useGroups();

  const [fileName, setFileName] = useState<string | null>(null);
  const [rows, setRows] = useState<CsvRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [showAllSources, setShowAllSources] = useState(false);
  const [isImporting, setIsImporting] = useState(false);

  const { executeAsync } = useAction(bulkInvitePartnersAction);

  const parseFile = (file: File) => {
    setFileName(file.name);
    setRows([]);
    setError(null);

    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: "greedy",
      transformHeader: (header) => header.trim().toLowerCase(),
      complete: ({ data, meta }) => {
        if (!meta.fields?.includes("email")) {
          setError('The CSV file needs an "email" column.');
          return;
        }

        const parsed = data.map((row) => ({
          email: (row.email ?? "").trim(),
          group: (row.group ?? "").trim(),
        }));

        if (!parsed.length) {
          setError("The CSV file has no rows.");
        } else if (parsed.length > MAX_PARTNERS_INVITES_PER_REQUEST) {
          setError(
            `The CSV file has ${parsed.length.toLocaleString()} rows. The maximum is ${MAX_PARTNERS_INVITES_PER_REQUEST}.`,
          );
        } else {
          const invalid = parsed.findIndex(
            ({ email }) => !z.email().max(100).safeParse(email).success,
          );
          if (invalid !== -1) {
            // +2: header row, and rows are 1-indexed
            setError(`Row ${invalid + 2} has a missing or invalid email.`);
          } else {
            setRows(parsed);
          }
        }
      },
      error: () => setError("Failed to read the CSV file."),
    });
  };

  const handleImport = async () => {
    if (!workspaceId || !rows.length) return;

    // The invite action takes one group per request, so batch emails by group
    const batches = new Map<string | null, string[]>();

    for (const { email, group } of rows) {
      let groupId: string | null = null;

      if (group) {
        const match = groups?.find((g) =>
          [g.name.toLowerCase(), g.slug].includes(group.toLowerCase()),
        );
        if (!match) {
          setError(`Group "${group}" doesn't exist in this program.`);
          return;
        }
        groupId = match.id;
      }

      batches.set(groupId, [...(batches.get(groupId) ?? []), email]);
    }

    setIsImporting(true);

    let invited = 0;
    let skipped = 0;
    let serverError: string | undefined;

    for (const [groupId, emails] of batches) {
      const result = await executeAsync({ workspaceId, groupId, emails });

      if (!result?.data) {
        serverError = result?.serverError ?? "Failed to import partners.";
        break;
      }

      invited += result.data.invitedCount;
      skipped += result.data.skippedCount;
    }

    setIsImporting(false);

    if (invited > 0) {
      await mutatePrefix("/api/partners");
    }

    if (serverError) {
      toast.error(
        invited > 0
          ? `Invited ${invited} ${pluralize("partner", invited)} before an error: ${serverError}`
          : serverError,
      );
      return;
    }

    toast.success(
      [
        `Invited ${invited} ${pluralize("partner", invited)}.`,
        skipped > 0 &&
          `Skipped ${skipped} already enrolled or previously invited.`,
      ]
        .filter(Boolean)
        .join(" "),
    );
    onClose();
  };

  const downloadTemplate = () => {
    const url = URL.createObjectURL(
      new Blob(["email,group\n"], { type: "text/csv" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "partners-template.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  const sources = PROGRAM_IMPORT_SOURCES.filter(
    ({ id }) => showAllSources || PRIMARY_SOURCE_IDS.includes(id),
  );

  return (
    <>
      <div className="relative px-6 pt-6">
        <h3 className="text-lg font-semibold text-neutral-900">
          Import partners
        </h3>
        <p className="mt-1 text-sm text-neutral-500">
          Bring your existing partners and their links into{" "}
          {program?.name ?? "your program"}.
        </p>
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="absolute right-6 top-6 rounded-md p-1 text-neutral-500 hover:bg-neutral-100"
        >
          <X className="size-5" />
        </button>
      </div>

      <div className="px-6 pb-7 pt-5">
        <FileUpload
          accept="csv"
          maxFileSizeMB={1}
          onChange={({ file }) => parseFile(file)}
          accessibilityLabel="Upload CSV file"
          className="aspect-auto h-36 rounded-xl border border-dashed border-neutral-300"
          iconClassName="hidden"
          content={
            <div className="flex flex-col items-center px-4">
              <div className="flex size-10 items-center justify-center rounded-lg border border-neutral-200 bg-white">
                <Upload className="size-4 text-neutral-800" />
              </div>
              <p className="mt-3 text-sm text-neutral-900">
                {fileName ?? "Drop a CSV file here, or click to browse"}
              </p>
              <p className="mt-1.5 text-xs text-neutral-500">
                Columns: email, group (optional) · Max{" "}
                {MAX_PARTNERS_INVITES_PER_REQUEST} rows
              </p>
            </div>
          }
        />

        <div aria-live="polite">
          {error ? (
            <p className="mt-2 text-sm text-red-600">{error}</p>
          ) : rows.length ? (
            <p className="mt-2 text-sm text-neutral-600">
              {rows.length} {pluralize("partner", rows.length)} found. Continue
              to email each of them an invite.
            </p>
          ) : null}
        </div>

        <button
          type="button"
          onClick={downloadTemplate}
          className="mt-4 flex items-center gap-2 text-sm text-violet-700 hover:underline"
        >
          <FileText className="size-4 text-neutral-500" />
          Download CSV template
        </button>

        <div className="mt-5 border-t border-neutral-200 pt-5">
          <h4 className="text-sm font-semibold text-neutral-900">
            Or import from another platform
          </h4>
          <div className="mt-3 flex flex-col gap-2">
            {sources.map((source) => (
              <button
                key={source.id}
                type="button"
                onClick={() => queryParams({ set: { import: source.id } })}
                className="flex items-center gap-3 rounded-xl border border-neutral-200 px-3 py-2 text-left hover:bg-neutral-50"
              >
                <span
                  aria-hidden
                  className="flex size-7 items-center justify-center rounded-md bg-neutral-100 text-sm font-semibold text-neutral-900"
                >
                  {source.value[0]}
                </span>
                <span className="flex-1 text-sm text-neutral-900">
                  {source.value}
                </span>
                <span className="flex items-center gap-1 text-sm text-neutral-500">
                  Connect
                  <ChevronRight className="size-4" />
                </span>
              </button>
            ))}
          </div>
          {!showAllSources && (
            <button
              type="button"
              onClick={() => setShowAllSources(true)}
              className="mt-2 text-sm text-neutral-500 hover:text-neutral-800"
            >
              More platforms
            </button>
          )}
        </div>
      </div>

      <div className="flex justify-end gap-2 border-t border-neutral-200 px-6 py-4">
        <Button
          type="button"
          variant="secondary"
          text="Cancel"
          className="h-9 w-24"
          onClick={onClose}
        />
        <Button
          type="button"
          text="Continue"
          className="h-9 w-24"
          loading={isImporting}
          disabled={!rows.length || !!error || !groups}
          onClick={handleImport}
        />
      </div>
    </>
  );
}

export function useImportPartnersModal() {
  const [showImportPartnersModal, setShowImportPartnersModal] =
    useImportModalParam("partners");

  const ImportPartnersModalCallback = useCallback(() => {
    return (
      <ImportPartnersModal
        showImportPartnersModal={showImportPartnersModal}
        setShowImportPartnersModal={setShowImportPartnersModal}
      />
    );
  }, [showImportPartnersModal, setShowImportPartnersModal]);

  return useMemo(
    () => ({
      setShowImportPartnersModal,
      ImportPartnersModal: ImportPartnersModalCallback,
    }),
    [setShowImportPartnersModal, ImportPartnersModalCallback],
  );
}
