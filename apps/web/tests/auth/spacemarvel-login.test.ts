import { SpaceMarvelLoginButton } from "@/ui/auth/spacemarvel-button";
import {
  SPACEMARVEL_LOGIN_PATH,
  getSpaceMarvelLoginHref,
  getSpaceMarvelLoginOnlyRedirect,
  getSpaceMarvelLoginRedirect,
  getSpaceMarvelPortalLoginHref,
} from "@/ui/auth/spacemarvel-login";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

const APP_URL = "https://app.example.com";

describe("getSpaceMarvelLoginHref", () => {
  it("keeps a same-origin path as return_to", () => {
    expect(
      getSpaceMarvelLoginHref({
        returnTo: "/links?page=2",
        currentUrl: APP_URL,
      }),
    ).toBe(`${SPACEMARVEL_LOGIN_PATH}?return_to=%2Flinks%3Fpage%3D2`);
  });

  it("normalizes an absolute same-origin URL to a path", () => {
    expect(
      getSpaceMarvelLoginHref({
        returnTo: `${APP_URL}/settings?tab=billing#plan`,
        currentUrl: APP_URL,
      }),
    ).toBe(
      `${SPACEMARVEL_LOGIN_PATH}?return_to=%2Fsettings%3Ftab%3Dbilling%23plan`,
    );
  });

  it("drops absolute URLs on another host", () => {
    expect(
      getSpaceMarvelLoginHref({
        returnTo: "https://evil.example.com/steal",
        currentUrl: APP_URL,
      }),
    ).toBe(SPACEMARVEL_LOGIN_PATH);
  });

  it("drops protocol-relative and backslash tricks", () => {
    for (const returnTo of ["//evil.example.com", "/\\evil.example.com"]) {
      expect(getSpaceMarvelLoginHref({ returnTo, currentUrl: APP_URL })).toBe(
        SPACEMARVEL_LOGIN_PATH,
      );
    }
  });

  it("omits return_to when there is nothing to return to", () => {
    expect(getSpaceMarvelLoginHref({ currentUrl: APP_URL })).toBe(
      SPACEMARVEL_LOGIN_PATH,
    );
    expect(
      getSpaceMarvelLoginHref({ returnTo: null, currentUrl: APP_URL }),
    ).toBe(SPACEMARVEL_LOGIN_PATH);
  });
});

describe("getSpaceMarvelLoginRedirect", () => {
  const href = `${SPACEMARVEL_LOGIN_PATH}?return_to=%2Flinks`;

  it("redirects only when login-only mode is on", () => {
    expect(getSpaceMarvelLoginRedirect({ loginOnly: true, href })).toBe(href);
    expect(getSpaceMarvelLoginRedirect({ loginOnly: false, href })).toBeNull();
  });

  it("does not redirect when SSO is not configured", () => {
    expect(
      getSpaceMarvelLoginRedirect({ loginOnly: true, href: undefined }),
    ).toBeNull();
  });
});

describe("getSpaceMarvelLoginOnlyRedirect (middleware)", () => {
  it("redirects /login and /register in login-only mode, keeping return_to", () => {
    expect(
      getSpaceMarvelLoginOnlyRedirect({
        loginOnly: true,
        pathname: "/login",
        returnTo: "/links",
        currentUrl: APP_URL,
      }),
    ).toBe(`${SPACEMARVEL_LOGIN_PATH}?return_to=%2Flinks`);

    expect(
      getSpaceMarvelLoginOnlyRedirect({
        loginOnly: true,
        pathname: "/register",
        returnTo: "/settings",
        currentUrl: APP_URL,
      }),
    ).toBe(`${SPACEMARVEL_LOGIN_PATH}?return_to=%2Fsettings`);
  });

  it("does nothing when login-only mode is off", () => {
    expect(
      getSpaceMarvelLoginOnlyRedirect({
        loginOnly: false,
        pathname: "/login",
        currentUrl: APP_URL,
      }),
    ).toBeNull();
  });

  it("does not touch other paths", () => {
    expect(
      getSpaceMarvelLoginOnlyRedirect({
        loginOnly: true,
        pathname: "/dashboard",
        currentUrl: APP_URL,
      }),
    ).toBeNull();
  });

  it("sanitizes return_to", () => {
    expect(
      getSpaceMarvelLoginOnlyRedirect({
        loginOnly: true,
        pathname: "/login",
        returnTo: "https://evil.example.com",
        currentUrl: APP_URL,
      }),
    ).toBe(SPACEMARVEL_LOGIN_PATH);
  });
});

describe("SpaceMarvelLoginButton", () => {
  it("renders the button with the SSO href", () => {
    const html = renderToStaticMarkup(
      createElement(SpaceMarvelLoginButton, {
        href: `${SPACEMARVEL_LOGIN_PATH}?return_to=%2Flinks`,
      }),
    );

    expect(html).toContain(
      `href="${SPACEMARVEL_LOGIN_PATH}?return_to=%2Flinks"`,
    );
    expect(html).toContain("Continue with SpaceMarvel");
  });

  it("renders nothing when the provider is not configured", () => {
    expect(
      renderToStaticMarkup(createElement(SpaceMarvelLoginButton, {})),
    ).toBe("");
  });
});

describe("getSpaceMarvelPortalLoginHref", () => {
  const currentUrl = "https://portal.example.com";
  const href = (pathname: string, next?: string) =>
    getSpaceMarvelPortalLoginHref({ pathname, next, currentUrl });
  const to = (path: string) =>
    `/api/auth/sso/oidc/login?return_to=${encodeURIComponent(path)}`;

  it("sends login and register pages to SSO", () => {
    expect(href("/login")).toBe(to("/"));
    expect(href("/register")).toBe(to("/"));
    expect(href("/acme/register")).toBe(to("/programs/acme"));
    expect(href("/login", "/payouts")).toBe(to("/payouts"));
  });

  it("leaves other pages alone", () => {
    expect(href("/acme")).toBeNull();
    expect(href("/acme/apply")).toBeNull();
    expect(href("/programs/acme/invite")).toBeNull();
  });
});
