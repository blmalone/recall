import Link from "next/link";

export const metadata = { title: "Terms · Baseline" };

export default function Terms() {
  return (
    <main className="policy">
      <Link href="/">← Baseline</Link>
      <h1>Terms of service</h1>
      <small>December 23, 2026</small>
      <p>
        Baseline is a personal, noncommercial dashboard operated by and for its
        owner. It offers no public registration or paid service. Access is
        limited to the owner’s authorized account and the owner’s own data.
      </p>
      <h2>Using the dashboard</h2>
      <p>
        Connect only accounts you control. Keep credentials and devices secure.
        Use information only for personal tracking. Do not share credentials,
        redistribute readings, feed Oura data to AI services or try to bypass
        access controls.
      </p>
      <p>
        Connections are optional. Provider terms, including the{" "}
        <a
          href="https://cloud.ouraring.com/legal/api-agreement"
          rel="noreferrer"
        >
          Oura API agreement
        </a>
        , continue to apply. Baseline is independent and is not endorsed by any
        of the connected services.
      </p>
      <h2>Interpreting results</h2>
      <p>
        Readings can be incomplete, delayed or inaccurate. Comparisons describe
        associations and cannot establish what caused a change. This dashboard
        is for personal information only. It does not provide medical advice,
        diagnosis, treatment or emergency monitoring.
      </p>
      <h2>Stopping access</h2>
      <p>
        Availability depends on the hosting and data providers. You can remove a
        connection at any time in <Link href="/#settings">Settings</Link>.
        Revoke access at the provider as well when you stop using the
        integration. Remove the connections before retiring the dashboard.
      </p>
      <Link href="/privacy">Privacy policy →</Link>
    </main>
  );
}
