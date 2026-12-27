export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** Plain text as HTML: line breaks stay, and addresses become links. */
export const textToHtml = (text: string) =>
  text
    .replace(/\r\n?/g, '\n')
    .split(/(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]'])/g)
    .map((piece, i) => (i % 2 ? `<a href="${escapeHtml(piece)}">${escapeHtml(piece)}</a>` : escapeHtml(piece).replace(/\n/g, '<br>')))
    .join('')
