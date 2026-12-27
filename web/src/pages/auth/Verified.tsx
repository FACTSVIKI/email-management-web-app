import { useParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { SealQuestionIcon } from '@phosphor-icons/react'
import { api } from '@/lib/api'
import { shortDate } from '@/lib/format'
import { useSite, useTitle } from '@/lib/site'
import { Empty, Loading, Problem, Tick } from '@/ui'
import { AuthCard } from './AuthCard'

/** The page behind the badge in a signature. Anyone can open it. */
export default function Verified() {
  const { code = '' } = useParams()
  const name = useSite((s) => s.brand.name)
  useTitle('Verified address')
  const check = useQuery({ queryKey: ['verified', code], queryFn: () => api.get<{ valid: boolean; email?: string; name?: string; since?: string }>(`/public/verified/${encodeURIComponent(code)}`) })
  if (check.isPending) return <AuthCard title="Checking this address"><Loading /></AuthCard>
  if (check.error) return <AuthCard title="Verified address"><Problem error={check.error} retry={() => void check.refetch()} /></AuthCard>
  const { valid, email, name: holder, since } = check.data
  if (!valid)
    return (
      <AuthCard title="Not verified">
        <Empty icon={<SealQuestionIcon size={38} />} title="No verified address has this code">
          The blue tick was removed, or the link was copied incorrectly. Don’t rely on it to know who a message is from.
        </Empty>
      </AuthCard>
    )
  return (
    <AuthCard title="This address is verified">
      <div className="notice" style={{ alignItems: 'center', gap: 16, padding: 18 }}>
        <Tick size={46} />
        <div className="grow">
          <h2 className="cut">{holder}</h2>
          <p className="dim" style={{ overflowWrap: 'anywhere' }}>{email}</p>
        </div>
      </div>
      <p className="dim">An administrator of {name} checked who runs this address{since ? ` on ${shortDate(since)}` : ''}.</p>
      <p className="dim">Compare it with the address you received a message from, letter by letter. The badge in a signature can be copied, but this page only shows the real address.</p>
    </AuthCard>
  )
}
