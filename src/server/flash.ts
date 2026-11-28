import { cookies } from "next/headers";

export const FLASH_COOKIE = "fuelme_flash";

/** Message court affiché une fois en haut du tableau de bord (effacé côté client à l'affichage). */
export async function setFlash(message: string): Promise<void> {
  (await cookies()).set(FLASH_COOKIE, encodeURIComponent(message.slice(0, 200)), {
    path: "/",
    maxAge: 30,
    sameSite: "lax",
    httpOnly: false,
  });
}

export async function readFlash(): Promise<string | null> {
  const v = (await cookies()).get(FLASH_COOKIE)?.value;
  if (!v) return null;
  try {
    return decodeURIComponent(v);
  } catch {
    return null;
  }
}
