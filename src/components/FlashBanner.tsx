"use client";

import { useEffect, useState } from "react";

export function FlashBanner({ message }: { message: string }) {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    document.cookie = "fuelme_flash=; Max-Age=0; path=/";
    const t = setTimeout(() => setVisible(false), 6000);
    return () => clearTimeout(t);
  }, [message]);
  if (!visible) return null;
  return (
    <div role="status" className="sticky top-2 z-10 rounded-xl bg-zinc-900 px-4 py-3 text-sm text-white shadow-lg dark:bg-zinc-100 dark:text-zinc-900" onClick={() => setVisible(false)}>
      {message}
    </div>
  );
}
