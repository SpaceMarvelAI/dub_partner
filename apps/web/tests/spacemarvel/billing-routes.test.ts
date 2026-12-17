import { syncSpaceMarvelPlanClaims } from "@/lib/auth/spacemarvel-profile";
import {
  SpaceMarvelReconnectError,
  dashboardFetch,
} from "@/lib/auth/spacemarvel-tokens";
import { spaceMarvelBillingMoved } from "@/lib/spacemarvel/billing";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as postCancel } from "../../app/api/spacemarvel/billing/cancel/route";
import { POST as postCheckout } from "../../app/api/spacemarvel/billing/checkout/route";
import { GET as getInvoice } from "../../app/api/spacemarvel/billing/invoices/[id]/route";
import { GET as getPayments } from "../../app/api/spacemarvel/billing/payments/route";
import { GET as getPlans } from "../../app/api/spacemarvel/billing/plans/route";
import { POST as postPortal } from "../../app/api/spacemarvel/billing/portal/route";
import { GET as getStatus } from "../../app/api/spacemarvel/billing/status/route";
import { POST as postUpgrade } from "../../app/api/workspaces/[idOrSlug]/billing/upgrade/route";

vi.mock("server-only", () => ({}));

vi.mock("@/lib/auth", () => ({
  withSession:
    (handler: any) =>
    async (req: any, ctx: any = {}) => {
      const params = ctx.params ? await ctx.params : {};
      return handler({
        req,
        params,
        searchParams: Object.fromEntries(new URL(req.url).searchParams),
        session: { user: { id: "user-1" } },
      });
    },
  withWorkspace:
    (handler: any) =>
    async (req: any, ctx: any = {}) =>
      handler({
        req,
        params: {},
        searchParams: {},
        session: { user: { id: "user-1" } },
        workspace: {
          id: "ws-1",
          stripeId: null,
          plan: "enterprise",
          users: [{ role: "owner" }],
        },
        permissions: [],
      }),
}));

vi.mock("@/lib/auth/spacemarvel-tokens", () => {
  class SpaceMarvelReconnectError extends Error {
    constructor(message = "reconnect") {
      super(message);
      this.name = "SpaceMarvelReconnectError";
    }
  }

  return { dashboardFetch: vi.fn(), SpaceMarvelReconnectError };
});

vi.mock("@/lib/auth/spacemarvel-profile", () => ({
  syncSpaceMarvelPlanClaims: vi.fn(),
}));

vi.mock("@/lib/auth/spacemarvel-oidc", () => ({
  spaceMarvelOidcSettings: {
    dashboardBaseUrl: "https://dashboard.example",
    issuer: "https://dashboard.example/o",
  },
}));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const request = (
  url: string,
  init?: ConstructorParameters<typeof NextRequest>[1],
) => new NextRequest(`http://localhost${url}`, init);

const postJson = (url: string, body: unknown) =>
  request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

// Route handlers wrapped by withSession take (req, ctx); the mock only needs
// the request, so provide an empty context.
const call = (handler: any, req: NextRequest, ctx?: any) =>
  handler(req, ctx ?? { params: Promise.resolve({}) });

function mockFetch(handler: () => Response) {
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return handler();
    }),
  );
  return calls;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("GET /api/spacemarvel/billing/plans", () => {
  it("proxies the public dashboard catalogue", async () => {
    const calls = mockFetch(() =>
      json({ status: "success", data: { personal: [], company: [] } }),
    );

    const response = await call(
      getPlans,
      request("/api/spacemarvel/billing/plans"),
    );

    expect(response.status).toBe(200);
    expect(calls[0].url).toBe(
      "https://dashboard.example/api/v1/subscriptions/plans/",
    );
  });
});

describe("GET /api/spacemarvel/billing/status", () => {
  it("calls the dashboard with the JWT and mirrors the plan", async () => {
    vi.mocked(dashboardFetch).mockResolvedValue(
      json({
        plan: "business",
        subscription_workspace_id: "ws-9",
        status: "active",
      }),
    );

    const response = await call(
      getStatus,
      request("/api/spacemarvel/billing/status?subscription_workspace_id=ws-9"),
    );

    expect(response.status).toBe(200);
    expect(dashboardFetch).toHaveBeenCalledWith(
      "user-1",
      "/api/v1/subscriptions/status/?subscription_workspace_id=ws-9",
      { method: "GET" },
      { requireJwt: true, subscriptionWorkspaceId: "ws-9" },
    );
    expect(syncSpaceMarvelPlanClaims).toHaveBeenCalledWith(
      "user-1",
      { plan: "business", subscription_workspace_id: "ws-9" },
      { mapWorkspaces: false },
    );
  });

  it("ignores the retired names workspace_id and org_id", async () => {
    vi.mocked(dashboardFetch).mockResolvedValue(
      json({ plan: "business", org_id: "ws-9", status: "active" }),
    );

    await call(
      getStatus,
      request("/api/spacemarvel/billing/status?workspace_id=ws-1&org_id=ws-2"),
    );

    expect(dashboardFetch).toHaveBeenCalledWith(
      "user-1",
      "/api/v1/subscriptions/status/",
      { method: "GET" },
      { requireJwt: true, subscriptionWorkspaceId: undefined },
    );
    expect(syncSpaceMarvelPlanClaims).toHaveBeenCalledWith(
      "user-1",
      { plan: "business", subscription_workspace_id: undefined },
      { mapWorkspaces: false },
    );
  });

  it("maps a dead dashboard credential to spacemarvel_reconnect", async () => {
    vi.mocked(dashboardFetch).mockRejectedValue(
      new SpaceMarvelReconnectError(),
    );

    const response = await call(
      getStatus,
      request("/api/spacemarvel/billing/status"),
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({
      error: "spacemarvel_reconnect",
    });
  });
});

describe("POST /api/spacemarvel/billing/checkout", () => {
  it("forwards the dashboard tier/billing fields and returns checkout_url", async () => {
    vi.mocked(dashboardFetch).mockResolvedValue(
      json({ status: "success", checkout_url: "https://checkout.dodo/x" }),
    );

    const response = await call(
      postCheckout,
      postJson("/api/spacemarvel/billing/checkout", {
        plan: "business",
        interval: "yearly",
      }),
    );

    expect(dashboardFetch).toHaveBeenCalledWith(
      "user-1",
      "/api/v1/subscriptions/activate/",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          tier: "business",
          billing_period: "yearly",
        }),
      }),
      { requireJwt: true, subscriptionWorkspaceId: undefined },
    );
    await expect(response.json()).resolves.toMatchObject({
      checkout_url: "https://checkout.dodo/x",
    });
  });

  it("requires a plan", async () => {
    const response = await call(
      postCheckout,
      postJson("/api/spacemarvel/billing/checkout", {}),
    );

    expect(response.status).toBe(400);
  });
});

describe("POST /api/spacemarvel/billing/portal", () => {
  it("returns the portal URL", async () => {
    vi.mocked(dashboardFetch).mockResolvedValue(
      json({ status: "success", portal_url: "https://dodo/portal" }),
    );

    const response = await call(
      postPortal,
      postJson("/api/spacemarvel/billing/portal", {
        subscription_workspace_id: "ws-1",
      }),
    );

    await expect(response.json()).resolves.toEqual({
      url: "https://dodo/portal",
    });
    expect(dashboardFetch).toHaveBeenCalledWith(
      "user-1",
      "/api/v1/subscriptions/customer-portal/",
      { method: "POST" },
      { requireJwt: true, subscriptionWorkspaceId: "ws-1" },
    );
  });
});

describe("POST /api/spacemarvel/billing/cancel", () => {
  it("forwards the subscription workspace and cancellation reason", async () => {
    vi.mocked(dashboardFetch).mockResolvedValue(
      json({ status: "success", message: "cancelled" }),
    );

    const response = await call(
      postCancel,
      postJson("/api/spacemarvel/billing/cancel", {
        subscription_workspace_id: "ws-1",
        reason: "too_expensive",
        reason_detail: "budget",
      }),
    );

    expect(response.status).toBe(200);
    const body = JSON.parse(
      String(vi.mocked(dashboardFetch).mock.calls[0][2]?.body),
    );
    expect(body).toEqual({
      subscription_workspace_id: "ws-1",
      reason: "too_expensive",
      reason_detail: "budget",
    });
  });
});

describe("GET /api/spacemarvel/billing/payments", () => {
  it("forwards pagination and workspace", async () => {
    vi.mocked(dashboardFetch).mockResolvedValue(
      json({ status: "success", data: [] }),
    );

    await call(
      getPayments,
      request(
        "/api/spacemarvel/billing/payments?subscription_workspace_id=ws-1&page_number=2&page_size=5",
      ),
    );

    expect(dashboardFetch).toHaveBeenCalledWith(
      "user-1",
      "/api/v1/subscriptions/payments/?page_number=2&page_size=5&subscription_workspace_id=ws-1",
      { method: "GET" },
      { requireJwt: true, subscriptionWorkspaceId: "ws-1" },
    );
  });

  it("passes a dashboard 4xx through with its message", async () => {
    vi.mocked(dashboardFetch).mockResolvedValue(
      json({ error: "Only admins can view these payments." }, 403),
    );

    const response = await call(
      getPayments,
      request("/api/spacemarvel/billing/payments"),
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      error: "Only admins can view these payments.",
    });
  });
});

describe("GET /api/spacemarvel/billing/invoices/[id]", () => {
  it("streams the dashboard PDF back", async () => {
    const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
    vi.mocked(dashboardFetch).mockResolvedValue(
      new Response(pdf, {
        status: 200,
        headers: { "content-type": "application/pdf" },
      }),
    );

    const response = await getInvoice(
      request("/api/spacemarvel/billing/invoices/pay_1"),
      { params: Promise.resolve({ id: "pay_1" }) },
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(Buffer.from(await response.arrayBuffer()).toString("latin1")).toBe(
      "%PDF",
    );
    expect(dashboardFetch).toHaveBeenCalledWith(
      "user-1",
      "/api/v1/subscriptions/payments/pay_1/invoice/",
      { method: "GET" },
      { requireJwt: true, subscriptionWorkspaceId: undefined },
    );
  });
});

describe("SPACEMARVEL_BILLING gate", () => {
  it("is off by default", () => {
    expect(spaceMarvelBillingMoved()).toBeNull();
  });

  it("returns 410 billing_moved when enabled", async () => {
    vi.stubEnv("SPACEMARVEL_BILLING", "true");

    const response = spaceMarvelBillingMoved();
    expect(response?.status).toBe(410);
    await expect(response?.json()).resolves.toEqual({
      error: "billing_moved",
      use: "/api/spacemarvel/billing",
    });
  });

  it("short-circuits the Stripe upgrade route", async () => {
    vi.stubEnv("SPACEMARVEL_BILLING", "true");

    const response = await call(
      postUpgrade,
      postJson("/api/workspaces/ws-1/billing/upgrade", {}),
    );

    expect(response.status).toBe(410);
    await expect(response.json()).resolves.toEqual({
      error: "billing_moved",
      use: "/api/spacemarvel/billing",
    });
  });
});
