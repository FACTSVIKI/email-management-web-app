import { hasChildren, isTag, isText, Text, type ChildNode, type Document, type Element, type ParentNode, type ProcessingInstruction } from 'domhandler'
import { html as names, Parser, serializeOuter } from 'parse5'
import { adapter, type Htmlparser2TreeAdapterMap } from 'parse5-htmlparser2-tree-adapter'

/**
 * Reads and writes HTML exactly the way browsers do. Much of it comes from strangers, so a page may
 * only be so deep and so large. Within these limits, the time needed grows evenly with the size.
 */
export class TooComplex extends Error {}
// Browsers themselves stop at 512 levels. Ordinary messages have a few dozen, and a few thousand elements.
const MAX_DEPTH = 1000
const MAX_NODES = 250_000

class LimitedParser extends Parser<Htmlparser2TreeAdapterMap> {
  override onItemPush(node: ParentNode, id: number, isTop: boolean): void {
    super.onItemPush(node, id, isTop)
    if (this.openElements.stackTop > MAX_DEPTH) throw new TooComplex('nested too deeply')
  }
}

function options() {
  let nodes = 0
  const count = <T>(node: T): T => {
    if (++nodes > MAX_NODES) throw new TooComplex('too many elements')
    return node
  }
  return {
    treeAdapter: {
      ...adapter,
      createElement: (...args: Parameters<typeof adapter.createElement>) => count(adapter.createElement(...args)),
      createCommentNode: (data: string) => count(adapter.createCommentNode(data)),
    },
  }
}

/** A whole page. What is missing of <html>, <head> and <body> is added, as in a browser. */
export const readPage = (html: string): Document => LimitedParser.parse<Htmlparser2TreeAdapterMap>(html.toWellFormed(), options())

/** A piece of a page, without anything added around it. */
export function readFragment(html: string): Document {
  const parser = LimitedParser.getFragmentParser<Htmlparser2TreeAdapterMap>(null, options())
  parser.tokenizer.write(html.toWellFormed(), true)
  return parser.getFragment()
}

/** The HTML of everything inside `root`. The document type stays as it was, because it decides how a page is laid out. */
export const write = (root: ParentNode): string =>
  root.children.map((node) => (adapter.isDocumentTypeNode(node) ? `<${(node as ProcessingInstruction).data}>` : serializeOuter(node, { treeAdapter: adapter }))).join('')

/** Every node, in the order in which it stands in the page. */
export function allNodes(root: ParentNode): ChildNode[] {
  const found: ChildNode[] = []
  const visit = (parent: ParentNode) => {
    for (const child of parent.children) {
      found.push(child)
      if (hasChildren(child)) visit(child)
    }
  }
  visit(root)
  return found
}
export const elements = (root: ParentNode): Element[] => allNodes(root).filter(isTag)
export const textOf = (root: ParentNode): string => allNodes(root).filter(isText).map((node) => node.data).join('')
export const bodyOf = (page: Document): ParentNode => elements(page).find((el) => el.name === 'body') ?? page
export const headOf = (page: Document): Element | undefined => elements(page).find((el) => el.name === 'head')

function setChildren(parent: ParentNode, children: ChildNode[]): void {
  parent.children = children
  for (const [i, child] of children.entries()) {
    child.parent = parent
    child.prev = children[i - 1] ?? null
    child.next = children[i + 1] ?? null
  }
}
export const prepend = (parent: ParentNode, ...nodes: ChildNode[]): void => setChildren(parent, [...nodes, ...parent.children])

/** Takes nodes out, or puts others in their place, going over each parent only once. */
export function replaceAll(changes: Map<ChildNode, ChildNode | null>): void {
  for (const parent of new Set([...changes.keys()].map((node) => node.parent)))
    if (parent) setChildren(parent, parent.children.map((child) => (changes.has(child) ? changes.get(child)! : child)).filter(Boolean))
}
export const drop = (gone: Iterable<ChildNode>): void => replaceAll(new Map([...gone].map((node) => [node, null])))

export const create = (name: string, attributes: Record<string, string> = {}): Element =>
  adapter.createElement(name, names.NS.HTML, Object.entries(attributes).map(([key, value]) => ({ name: key, value })))

/** Style sheets are written out as they are, so the text itself must not be able to end the element. */
export const setStyleSheet = (style: Element, css: string): void => setChildren(style, [new Text(css.replace(/<\/(?=style)/gi, '<\\/'))])

/** The words of a page that is too tangled to take apart. Goes through it once and never looks back. */
export function roughText(html: string): string {
  const out: string[] = []
  for (let at = 0; at < html.length; ) {
    const open = html.indexOf('<', at)
    out.push(html.slice(at, open < 0 ? undefined : open))
    const close = open < 0 ? -1 : html.indexOf('>', open)
    if (close < 0) break
    at = close + 1
  }
  return out.map((piece) => piece.trim()).filter(Boolean).join('\n').slice(0, 200_000)
}
