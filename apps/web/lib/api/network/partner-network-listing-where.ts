import { PlatformType, Prisma } from "@prisma/client";

/** Query params shared by `/api/network/partners` and `/count` for listing. */
export type PartnerNetworkListingParams = {
  partnerIds?: string[];
  country?: string;
  platform?: PlatformType;
  segment?: "saas" | "newsletters" | "youtube" | "agencies";
};

const SEGMENT_WHERE = {
  saas: { industryInterests: { some: { industryInterest: "SaaS" } } },
  newsletters: { salesChannels: { some: { salesChannel: "Newsletters" } } },
  youtube: {
    platforms: { some: { type: "youtube", verifiedAt: { not: null } } },
  },
  agencies: { profileType: "company" },
} satisfies Record<string, Prisma.PartnerWhereInput>;

export type PartnerNetworkListingParts = {
  listingPartnerBase: Omit<Prisma.PartnerWhereInput, "platforms">;
  listingPlatformSome?: Prisma.PartnerPlatformWhereInput;
};

function listingPlatformSomeFromParams({
  platform,
}: Pick<PartnerNetworkListingParams, "platform">):
  | Prisma.PartnerPlatformWhereInput
  | undefined {
  return platform
    ? {
        verifiedAt: { not: null },
        ...(platform && { type: platform }),
      }
    : undefined;
}

export function partnerNetworkListingParts(
  params: PartnerNetworkListingParams,
): PartnerNetworkListingParts {
  const listingPlatformSome = listingPlatformSomeFromParams(params);

  return {
    listingPartnerBase: {
      networkStatus: { in: ["approved", "trusted"] },
      ...(params.partnerIds && {
        id: { in: params.partnerIds },
      }),
      ...(params.country && {
        country: params.country,
      }),
      // AND so it can't overwrite the platform filter below
      ...(params.segment && { AND: [SEGMENT_WHERE[params.segment]] }),
    },
    listingPlatformSome,
  };
}

export function partnerWhereFromListingParts(
  parts: PartnerNetworkListingParts,
): Prisma.PartnerWhereInput {
  return {
    ...parts.listingPartnerBase,
    ...(parts.listingPlatformSome && {
      platforms: {
        some: parts.listingPlatformSome,
      },
    }),
  };
}

export function partnerNetworkListingWhere(
  params: PartnerNetworkListingParams,
): Prisma.PartnerWhereInput {
  return partnerWhereFromListingParts(partnerNetworkListingParts(params));
}
