// What the user can see of a field, and how to bring more of it into view.
//
// An editor in a scrolling composer is as tall as its whole text; the element
// that clips and scrolls it is one of its ancestors.

/** The parent as laid out on the page, looking through slots and out of shadow roots. */
function layoutParent(el: Element): Element | null {
  if (el.assignedSlot) {
    return el.assignedSlot;
  }

  const parent = el.parentNode;

  return parent instanceof ShadowRoot ? parent.host : el.parentElement;
}

/** The ancestors whose overflow clips `el`, innermost first. The page itself is not one of them. */
function* clippingAncestors(el: Element): Generator<{ node: Element; style: CSSStyleDeclaration }> {
  const doc = el.ownerDocument;
  let position = getComputedStyle(el).position;

  for (let node = layoutParent(el); node && position !== 'fixed'; node = layoutParent(node)) {
    // Overflow on these two scrolls the viewport.
    if (node === doc.body || node === doc.documentElement) {
      return;
    }

    const style = getComputedStyle(node);

    // An absolutely positioned box is not clipped by its static ancestors.
    if (position === 'absolute' && style.position === 'static') {
      continue;
    }

    position = style.position;

    if (style.display !== 'contents' && (style.overflowX !== 'visible' || style.overflowY !== 'visible')) {
      yield { node, style };
    }
  }
}

/** The part of the field its scroll containers let through. */
export function visibleRect(el: HTMLElement): { top: number; right: number; bottom: number } {
  let { top, right, bottom } = el.getBoundingClientRect();

  for (const { node, style } of clippingAncestors(el)) {
    const box = node.getBoundingClientRect();

    if (style.overflowY !== 'visible') {
      top = Math.min(Math.max(top, box.top), box.bottom);
      bottom = Math.max(Math.min(bottom, box.bottom), box.top);
    }

    if (style.overflowX !== 'visible') {
      right = Math.max(Math.min(right, box.right), box.left);
    }
  }

  return { top, right, bottom };
}

/** How far to scroll so that top..bottom fits in min..max, with some room to spare. */
function overshoot(top: number, bottom: number, min: number, max: number, room: number): number {
  if (top < min) {
    return top - min - room;
  }

  return bottom > max ? bottom - max + room : 0;
}

/**
 * Scroll the field, the containers around it and the page, each only as far
 * as needed to show the line at `line` (in viewport coordinates).
 */
export function revealLine(el: HTMLElement, line: { top: number; bottom: number }, lineHeight: number): void {
  let { top, bottom } = line;

  const scroll = (node: Element) => {
    if (node.scrollHeight <= node.clientHeight) {
      return;
    }

    const box = node.getBoundingClientRect();
    const by = overshoot(top, bottom, box.top, box.bottom, lineHeight / 2);

    if (by) {
      const before = node.scrollTop;

      // Instant even under scroll-behavior: smooth, so the next container sees the result.
      node.scrollBy({ top: by, behavior: 'instant' });
      const moved = node.scrollTop - before;

      top -= moved;
      bottom -= moved;
    }
  };

  scroll(el);

  for (const { node, style } of clippingAncestors(el)) {
    if (style.overflowY === 'auto' || style.overflowY === 'scroll') {
      scroll(node);
    }
  }

  const win = el.ownerDocument.defaultView;
  const by = win ? overshoot(top, bottom, 0, win.innerHeight, lineHeight) : 0;

  if (by) {
    win?.scrollBy(0, by);
  }
}
