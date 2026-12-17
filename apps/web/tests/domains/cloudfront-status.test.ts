import {
  isCertificateAtRisk,
  mapCertificateState,
  mapCloudFrontStatus,
} from "@/lib/api/domains/provider/cloudfront-status";
import { describe, expect, it } from "vitest";

describe("mapCloudFrontStatus", () => {
  it("maps a healthy tenant", () => {
    expect(
      mapCloudFrontStatus({
        domainStatus: "active",
        dnsStatus: "valid-configuration",
        certStatus: "issued",
      }),
    ).toEqual({
      exists: true,
      ownershipVerified: true,
      dnsMisconfigured: false,
      certificate: "issued",
    });
  });

  it("keeps ownership and DNS independent", () => {
    const s = mapCloudFrontStatus({
      domainStatus: "active",
      dnsStatus: "invalid-configuration",
      certStatus: "issued",
    });
    expect(s.ownershipVerified).toBe(true);
    expect(s.dnsMisconfigured).toBe(true);

    const t = mapCloudFrontStatus({
      domainStatus: "inactive",
      dnsStatus: "valid-configuration",
    });
    expect(t.ownershipVerified).toBe(false);
    expect(t.dnsMisconfigured).toBe(false);
  });

  it("treats a missing tenant as non-existent", () => {
    expect(mapCloudFrontStatus({}).exists).toBe(false);
  });
});

describe("mapCertificateState", () => {
  it("maps cert statuses", () => {
    expect(mapCertificateState("issued")).toBe("issued");
    expect(mapCertificateState("pending-validation")).toBe("pending");
    expect(mapCertificateState("validation-timed-out")).toBe("failed");
    expect(mapCertificateState("expired")).toBe("failed");
    expect(mapCertificateState(undefined)).toBe("none");
  });
});

describe("isCertificateAtRisk", () => {
  it("flags failed certs and issued certs with broken DNS", () => {
    expect(
      isCertificateAtRisk({
        exists: true,
        ownershipVerified: true,
        dnsMisconfigured: false,
        certificate: "failed",
      }),
    ).toBe(true);
    expect(
      isCertificateAtRisk({
        exists: true,
        ownershipVerified: true,
        dnsMisconfigured: true,
        certificate: "issued",
      }),
    ).toBe(true);
  });

  it("does not flag healthy, pending or missing", () => {
    const base = {
      exists: true,
      ownershipVerified: true,
      dnsMisconfigured: false,
    };
    expect(isCertificateAtRisk({ ...base, certificate: "issued" })).toBe(false);
    expect(isCertificateAtRisk({ ...base, certificate: "pending" })).toBe(
      false,
    );
    expect(
      isCertificateAtRisk({ ...base, exists: false, certificate: "failed" }),
    ).toBe(false);
  });
});
