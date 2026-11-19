/** HRs are hidden in card mode, so their own rectangles cannot locate a break. */
export function separatorOffsets(container: HTMLElement, height: number): number[] {
  const origin = container.getBoundingClientRect().top;
  const offsets = new Set([0, height]);
  for (const hr of Array.from(container.querySelectorAll('hr'))) {
    let current: Element | null = hr;
    let following: Element | null = null;
    while (current && current !== container) {
      if (current.nextElementSibling) { following = current.nextElementSibling; break; }
      current = current.parentElement;
    }
    // Adjacent separators belong to one break; the final separator finds content.
    if (!following || following.tagName === 'HR') continue;
    const rect = following.getBoundingClientRect();
    const offset = rect.top - origin;
    if (rect.height > 0 && offset > 0 && offset < height - 10) offsets.add(offset);
  }
  return Array.from(offsets).sort((a, b) => a - b);
}

/** Keep fitting images (and short figure captions) intact inside nested embeds. */
export function avoidImageSplit(container: HTMLElement, split: number, top: number, pageHeight: number, calibration: number): number {
  for (const image of Array.from(container.querySelectorAll('img'))) {
    const figure = image.closest('figure');
    const figureRect = figure?.getBoundingClientRect();
    const rect = figureRect && figureRect.height > 0 && figureRect.height <= pageHeight ? figureRect : image.getBoundingClientRect();
    const start = rect.top + calibration;
    const end = rect.bottom + calibration;
    if (rect.height > 0 && rect.height <= pageHeight && start > top && start < split && end > split) split = start;
  }
  return split;
}
