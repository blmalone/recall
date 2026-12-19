import type { MetadataRoute } from "next";
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Recall",
    short_name: "Recall",
    start_url: "/",
    display: "standalone",
    background_color: "#fafaf9",
    theme_color: "#335fd9",
    icons: [192, 512].map((n) => ({
      src: "/icon-" + n + ".png",
      sizes: n + "x" + n,
      type: "image/png",
    })),
  };
}
