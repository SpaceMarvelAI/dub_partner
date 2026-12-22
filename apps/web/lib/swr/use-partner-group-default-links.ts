import { fetcher } from "@dub/utils";
import { useParams } from "next/navigation";
import useSWR from "swr";
import { PartnerGroupDefaultLink } from "../types";
import useWorkspace from "./use-workspace";

export default function usePartnerGroupDefaultLinks(groupIdOrSlug?: string) {
  const { id: workspaceId } = useWorkspace();
  const params = useParams<{ groupSlug: string }>();
  const groupSlug = groupIdOrSlug ?? params.groupSlug;

  const { data, error } = useSWR<PartnerGroupDefaultLink[]>(
    workspaceId && groupSlug
      ? `/api/groups/${groupSlug}/default-links?workspaceId=${workspaceId}`
      : undefined,
    fetcher,
    {
      dedupingInterval: 60000,
      keepPreviousData: true,
    },
  );

  return {
    defaultLinks: data,
    loading: !data && !error,
    error,
  };
}
