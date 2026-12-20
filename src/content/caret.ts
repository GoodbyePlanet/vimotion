import type { Field } from './field';

// Styles that affect how text wraps inside a textarea.
const COPIED = [
  'boxSizing',
  'width',
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'borderStyle',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'fontStyle',
  'fontVariant',
  'fontWeight',
  'fontStretch',
  'fontSize',
  'lineHeight',
  'fontFamily',
  'textAlign',
  'textTransform',
  'textIndent',
  'letterSpacing',
  'wordSpacing',
  'tabSize',
  'whiteSpace',
  'overflowWrap',
  'wordBreak',
  'direction',
] as const;

/**
 * Vertical position of offset `pos` inside a textarea's content, measured
 * with an invisible copy of the textarea.
 */
export function caretTop(el: HTMLTextAreaElement, pos: number): number {
  const doc = el.ownerDocument;
  const cs = getComputedStyle(el);
  const mirror = doc.createElement('div');
  const st = mirror.style;

  for (const prop of COPIED) {
    st[prop] = cs[prop];
  }

  st.position = 'absolute';
  st.visibility = 'hidden';
  st.top = '0';
  st.left = '-99999px';
  st.height = 'auto';
  st.overflowY = el.scrollHeight > el.clientHeight ? 'scroll' : 'hidden';

  if (cs.whiteSpace === 'normal') {
    st.whiteSpace = 'pre-wrap';
  }

  mirror.textContent = el.value.slice(0, pos);
  const marker = doc.createElement('span');

  marker.textContent = el.value.slice(pos, pos + 1) || '.';
  mirror.appendChild(marker);
  (doc.body ?? doc.documentElement).appendChild(mirror);
  const top = marker.offsetTop;

  mirror.remove();

  return top;
}

/** Scroll a textarea so the line holding `pos` is visible. */
export function scrollIntoView(el: Field, pos: number, lineHeight: number): void {
  if (el.tagName !== 'TEXTAREA' || el.scrollHeight <= el.clientHeight) {
    return;
  }

  const top = caretTop(el as HTMLTextAreaElement, pos);

  if (top < el.scrollTop) {
    el.scrollTop = Math.max(0, top - lineHeight / 2);
  } else if (top + lineHeight > el.scrollTop + el.clientHeight) {
    el.scrollTop = top + lineHeight * 1.5 - el.clientHeight;
  }
}
