// Runs in Chrome's isolated world in the active tab only on a toolbar click.
// Return an editable preview. Never read form fields, frames or the page URL.
(() => {
  const title = document.title.trim().slice(0, 140);
  const problem = (error) => ({ title, error, text: "", kind: "page" });
  if (
    !["http:", "https:"].includes(location.protocol) ||
    location.hostname === "chatgpt.com" ||
    document.contentType === "application/pdf"
  )
    return problem("restricted");

  const controls =
    "input,textarea,select,button,form,iframe,[contenteditable]:not([contenteditable=false]),[role=textbox]";
  if (document.activeElement?.closest(controls)) return problem("selection");
  const selection = window.getSelection();
  const selected = selection && !selection.isCollapsed && selection.rangeCount;
  const range = selected ? selection.getRangeAt(0) : null;
  const skip =
    controls +
    ",[hidden],[inert],[aria-hidden=true],script,style,noscript,svg,canvas,template,dialog,[role=dialog]";
  const block = "p,li,h1,h2,h3,h4,h5,h6,pre,div,section,tr,blockquote";
  const region =
    range?.commonAncestorContainer ??
    [...document.querySelectorAll("article,main,[role=main]")].find(
      (node) => node.getClientRects().length && !node.closest(skip),
    ) ??
    document.body;
  const root =
    region.nodeType === Node.TEXT_NODE ? region.parentElement : region;
  if (!root) return problem("empty");
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let text = "",
    lastBlock;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (range && !range.intersectsNode(node)) continue;
    const parent = node.parentElement;
    if (
      !parent ||
      parent.closest(skip) ||
      (!range &&
        parent.closest(
          "nav,aside,footer,[role=navigation],[role=banner],body > header",
        ))
    )
      continue;
    if (
      !parent.checkVisibility({
        visibilityProperty: true,
        opacityProperty: true,
      })
    )
      continue;
    const line = node.textContent.slice(
      node === range?.startContainer ? range.startOffset : 0,
      node === range?.endContainer ? range.endOffset : undefined,
    );
    if (!line.length) continue;
    const group = parent.closest(block);
    if (group !== lastBlock && text) text += "\n\n";
    lastBlock = group;
    text += parent.closest("pre") ? line : line.replace(/\s+/g, " ");
    if (text.length > 90000) return problem("long");
  }
  text = text.replace(/ *\n{2,} */g, "\n\n").trim();
  return text
    ? { title, text, kind: range ? "selection" : "page" }
    : problem("empty");
})();
