import { CodeIcon, SquaresFourIcon, UploadSimpleIcon } from '@phosphor-icons/react'
import type { TemplateScope } from '@/lib/templates'
import { openMenu } from '@/ui'

/** The three ways to begin a template, for whoever it is meant for. */
export const newTemplateMenu = (anchor: Element, scope: TemplateScope, go: (path: string) => unknown, startImport: () => void) =>
  openMenu(anchor, [
    { label: 'Build it from blocks', icon: <SquaresFourIcon size={18} />, onSelect: () => void go(`${scope.home}/new?kind=blocks`) },
    { label: 'Write your own HTML', icon: <CodeIcon size={18} />, onSelect: () => void go(`${scope.home}/new?kind=html`) },
    { label: 'Import one', icon: <UploadSimpleIcon size={18} />, onSelect: startImport },
  ], { align: 'end', label: 'New template' })
