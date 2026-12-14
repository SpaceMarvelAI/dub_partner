import { Receiver, SignatureError } from "@upstash/qstash";
import { DubApiError } from "../api/errors";

// Lazily constructed: Receiver() reads QSTASH_CURRENT_SIGNING_KEY and
// QSTASH_NEXT_SIGNING_KEY from the environment and throws when they are
// absent. At module scope that would break importing this file at all in a
// developer environment with no QStash keys, rather than only at call time.
let receiver: Receiver | undefined;
const getReceiver = () => (receiver ??= new Receiver());

const hasSigningKeys = !!(
  process.env.QSTASH_CURRENT_SIGNING_KEY && process.env.QSTASH_NEXT_SIGNING_KEY
);

export const verifyQstashSignature = async ({
  req,
  rawBody,
}: {
  req: Request;
  rawBody: string; // Make sure to pass the raw body not the parsed JSON
}) => {
  // Deliberately NOT conditional on running on Vercel. This deployment runs
  // on EC2, where the previous `if (process.env.VERCEL !== "1") return;`
  // meant every POST cron route accepted unsigned requests from anyone on the
  // internet — and those routes are the workers that create commissions and
  // move payout state, not read-only jobs.
  //
  // Mirrors lib/cron/verify-vercel.ts: unauthenticated only while no signing
  // keys are configured (local development), and fails closed in production
  // rather than silently accepting everything.
  if (!hasSigningKeys) {
    if (process.env.NODE_ENV === "production") {
      throw new DubApiError({
        code: "internal_server_error",
        message:
          "QSTASH_CURRENT_SIGNING_KEY / QSTASH_NEXT_SIGNING_KEY are not set.",
      });
    }
    return;
  }

  const signature = req.headers.get("Upstash-Signature");

  if (!signature) {
    throw new DubApiError({
      code: "bad_request",
      message: "Upstash-Signature header is required.",
    });
  }

  let isValid: boolean;

  try {
    isValid = await getReceiver().verify({
      signature,
      body: rawBody,
      // Pass the region header for multi-region support
      upstashRegion: req.headers.get("upstash-region") ?? undefined,
    });
  } catch (error) {
    if (error instanceof SignatureError) {
      throw new DubApiError({
        code: "unauthorized",
        message: "Invalid Upstash-Signature header.",
      });
    }

    throw error;
  }

  if (!isValid) {
    throw new DubApiError({
      code: "unauthorized",
      message: "Invalid Upstash-Signature header.",
    });
  }
};
