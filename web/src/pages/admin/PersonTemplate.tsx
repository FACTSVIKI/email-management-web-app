import { useParams } from 'react-router'
import { TemplateEditor } from '@/pages/templates/TemplateEditor'
import { personScope } from './User'

/** The template editor, working on a template that belongs to someone else. */
export default function PersonTemplate() {
  const { id = '' } = useParams()
  return <TemplateEditor scope={personScope(id)} />
}
