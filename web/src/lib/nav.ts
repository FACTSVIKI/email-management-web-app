/** Lets code outside the page tree, such as a note at the bottom, go to another screen. */
export const nav: { go: (path: string) => void } = { go: (path) => location.assign(path) }

/*
 * Many people double-click everything. The second half of a double click belongs to what was there at the first. By
 * then, that may have opened something else, or be gone, so that the next thing has moved up. The second half would hit
 * something nobody meant, so it is dropped.
 */
let first: Element | null = null
addEventListener('click', (event) => {
  const target = event.target as Element
  if (event.detail > 1 && first && !first.contains(target)) {
    event.preventDefault()
    event.stopPropagation()
    return
  }
  first = target.closest('a,button,label,tr,[role="button"]') ?? target
}, true)
