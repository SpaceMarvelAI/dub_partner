import { DubApiError } from "../api/errors";

const cronSecret = process.env.CRON_SECRET;

// Authenticates scheduled GET invocations of the cron routes.
//
// Named for Vercel Cron, which is what calls these upstream, but the check is
// deliberately NOT conditional on running on Vercel: this deployment runs on
// EC2 and its scheduler (EventBridge) sends the same `Authorization: Bearer
// $CRON_SECRET` header. The previous `if (process.env.VERCEL !== "1") return;`
// made every cron route publicly callable off Vercel.
//
// Local development stays unauthenticated only while CRON_SECRET is unset;
// in production a missing secret fails closed rather than opening the routes.
export const verifyVercelSignature = async (req: Request) => {
  if (!cronSecret) {
    if (process.env.NODE_ENV === "production") {
      throw new DubApiError({
        code: "internal_server_error",
        message: "CRON_SECRET environment variable is not set.",
      });
    }
    return;
  }

  const authHeader = req.headers.get("authorization");

  if (!authHeader) {
    throw new DubApiError({
      code: "unauthorized",
      message: "Authorization header is required.",
    });
  }

  if (authHeader !== `Bearer ${cronSecret}`) {
    throw new DubApiError({
      code: "unauthorized",
      message: "Invalid Authorization header.",
    });
  }
};
