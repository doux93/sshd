import { useEffect, useState } from "react";

import { getMode } from "../api/client";

// At high Windows scaling a narrow local desktop window still has a keyboard.
// Keep the existing passive mode for narrow remote clients and touch devices.
function query() {
  return getMode() === "local"
    ? "(max-width: 579px), (max-width: 768px) and (pointer: coarse)"
    : "(max-width: 768px)";
}
export function useIsMobile(): boolean {
  const [mobile, setMobile] = useState(
    typeof window !== "undefined" && window.matchMedia(query()).matches,
  );
  useEffect(() => {
    const mq = window.matchMedia(query());
    const handler = (e: MediaQueryListEvent) => setMobile(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);
  return mobile;
}
