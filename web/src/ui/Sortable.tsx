import type { ReactNode } from 'react'
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type Modifier } from '@dnd-kit/core'
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { DotsSixVerticalIcon } from '@phosphor-icons/react'

const upAndDown: Modifier = ({ transform }) => ({ ...transform, x: 0 })

/** A list people put in order by dragging, or with the keyboard: space, arrows, space. */
export function Sortable<T>({ items, idOf, onOrder, children, label }: { items: T[]; idOf: (item: T) => string; onOrder: (items: T[]) => void; children: (item: T, handle: ReactNode, index: number) => ReactNode; label: string }) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))
  const ids = items.map(idOf)
  return (
    <DndContext
      sensors={sensors} collisionDetection={closestCenter} modifiers={[upAndDown]}
      onDragEnd={({ active, over }) => over && active.id !== over.id && onOrder(arrayMove(items, ids.indexOf(String(active.id)), ids.indexOf(String(over.id))))}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        {items.map((item, i) => <SortableItem key={ids[i]} id={ids[i]!} label={label}>{(handle) => children(item, handle, i)}</SortableItem>)}
      </SortableContext>
    </DndContext>
  )
}

function SortableItem({ id, label, children }: { id: string; label: string; children: (handle: ReactNode) => ReactNode }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id })
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition, position: 'relative', zIndex: isDragging ? 2 : undefined, opacity: isDragging ? 0.75 : 1 }}>
      {children(
        <button ref={setActivatorNodeRef} type="button" className="grip" {...attributes} {...listeners} aria-label={label}>
          <DotsSixVerticalIcon size={18} weight="bold" />
        </button>,
      )}
    </div>
  )
}
