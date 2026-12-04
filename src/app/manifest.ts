import type { MetadataRoute } from "next";
import { withBase } from "@/basePath";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Fuelme",
    short_name: "Fuelme",
    description: "Nutrition & logistique triathlon",
    start_url: withBase("/"),
    display: "standalone",
    background_color: "#fafafa",
    theme_color: "#16a34a",
    lang: "fr",
    icons: [{ src: withBase("/icon.svg"), sizes: "any", type: "image/svg+xml", purpose: "any" }],
  };
}
