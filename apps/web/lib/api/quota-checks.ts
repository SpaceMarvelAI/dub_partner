// Pure quota comparisons shared by the create routes (and tested at their boundaries).

// Creating one more resource is blocked once usage has reached the limit.
export const isAtQuota = (usage: number, limit: number) => usage >= limit;

// Adding `adding` resources is blocked if the total would go over the limit.
export const wouldExceedQuota = (usage: number, adding: number, limit: number) =>
  usage + adding > limit;
