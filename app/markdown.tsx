import { lazy, memo, Suspense } from "react";

// Keep math and Markdown processing out of the initial page load. Show readable
// text straight away even when the formatter is still downloading.
const FormattedText = lazy(() => import("./formatted-text"));

export const RichText = memo(function RichText({ text }: { text: string }) {
  return (
    <Suspense fallback={<div className="prose reading">{text}</div>}>
      <FormattedText text={text} />
    </Suspense>
  );
});
