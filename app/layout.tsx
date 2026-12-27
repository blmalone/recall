import type { Metadata, Viewport } from "next";
import "./style.css";
import "./personal.css";
import "./activities.css";
import "./settings.css";
import "./overview.css";
import "./daily-brief.css";
import "./discoveries.css";
export const metadata: Metadata = {
  title: "Baseline",
  description: "Personal health and performance",
  icons: { icon: "/mark.svg", apple: "/icon-180.png" },
  appleWebApp: { capable: true, title: "Baseline" },
  robots: { index: false, follow: false },
};
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0e1013",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
