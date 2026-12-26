import { useSession } from "next-auth/react";
import { useEffect, useRef, useState } from "react";

export default function useRefreshSession(sessionUserAttribute: string) {
  const { data: session, update, status } = useSession();

  const attempted = useRef(false);
  const [refreshed, setRefreshed] = useState(false);

  useEffect(() => {
    const refreshSession = async () => {
      // once only: the attribute may not exist yet, e.g. before onboarding
      if (
        !attempted.current &&
        session?.user &&
        !session.user[sessionUserAttribute]
      ) {
        attempted.current = true;
        await update();
        setRefreshed(true);
      }
    };
    refreshSession();
  }, [session]);

  return {
    session,
    update,
    loading: status === "loading",
    missing: refreshed && !session?.user?.[sessionUserAttribute],
  };
}
