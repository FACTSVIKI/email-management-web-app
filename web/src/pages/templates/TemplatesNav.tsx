import { useLocation, useSearchParams } from 'react-router'
import { FolderSimpleIcon, PackageIcon, SquaresFourIcon, UserIcon } from '@phosphor-icons/react'
import { fromAddress, intoAddress } from '@/lib/address'
import { useTemplates } from '@/lib/templates'
import { SideItem } from '@/shell/SideItem'

export function TemplatesNav() {
  const { data = [] } = useTemplates()
  const params = useSearchParams()[0]
  const home = useLocation().pathname === '/templates'
  const show = home ? (params.get('show') ?? 'all') : ''
  const category = fromAddress(params.get('category'))
  const mine = data.filter((t) => t.owner === 'me')
  const ready = data.filter((t) => t.owner === 'library')
  const categories = [...new Set(data.map((t) => t.category).filter(Boolean))]
  return (
    <>
      <SideItem to="/templates" group="templates" on={show === 'all' && !category} icon={<SquaresFourIcon size={19} />} label="All templates" count={data.length} />
      <SideItem to="/templates?show=mine" group="templates" on={show === 'mine'} icon={<UserIcon size={19} />} label="Yours" count={mine.length} />
      <SideItem to="/templates?show=ready" group="templates" on={show === 'ready'} icon={<PackageIcon size={19} />} label="Ready-made" count={ready.length} />
      {categories.length > 0 && <div className="side-title">Categories</div>}
      {categories.map((c) => <SideItem key={c} to={`/templates?category=${intoAddress(c)}`} group="templates" on={home && category === c} icon={<FolderSimpleIcon size={19} />} label={c} />)}
    </>
  )
}
